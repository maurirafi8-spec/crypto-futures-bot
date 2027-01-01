// ==============================================================
// BLOFIN EXECUTOR V1.5 — PARTIAL-SYNC + IDEMPOTENT + HEDGE-SAFE
// Suporte nativo a Modo Demo (Sandbox) e Conta Real na BloFin
// Suporta: Criptomoedas (BTC, ETH, SOL, SUI, etc.) e Ações (TSLA, NVDA, AAPL, etc.)
// ==============================================================

import crypto from 'node:crypto';
import { getBlofinRuntimeSettings } from './blofin-runtime.js';
import {
  getDcaConfig,
  planDcaLots,
  roundPriceToTick,
  computeAverageEntryPrice,
  recalculateDcaTpSl,
  registerDcaPlan,
  listActiveDcaPlans,
  updateDcaPlan
} from './blofin-dca.js';
import {
  getGridSettings,
  setGridEnabled,
  getGridByInstId,
  listActiveGrids,
  upsertGrid,
  markGridStopped,
  buildGridPlan,
  stableGridClientOrderId,
  formatGridContractSize
} from './blofin-grid.js';

export const BLOFIN_EXECUTOR_VERSION = 'V1.5 Partial-Sync + Idempotent + Hedge-Safe';

const LIVE_API_URL = 'https://openapi.blofin.com';
const DEMO_API_URL = 'https://demo-trading-openapi.blofin.com';

export const POPULAR_EQUITY_BASES = [
  'TSLA',
  'NVDA',
  'AAPL',
  'MSFT',
  'AMZN',
  'META',
  'COIN',
  'AMD',
  'MSTR'
];

const EQUITY_SET = new Set(POPULAR_EQUITY_BASES);

function boolEnv(name, fallback = false) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  return String(raw).toLowerCase() === 'true';
}

function numEnv(name, fallback, min = -Infinity, max = Infinity) {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function isEquitySymbol(symbol = '') {
  const base = String(symbol || '')
    .toUpperCase()
    .replace(/[-_/]/g, '')
    .replace(/USDT.*$/, '')
    .replace(/PERP.*$/, '')
    .trim();
  return EQUITY_SET.has(base);
}

export function formatBlofinInstId(symbol = '') {
  let s = String(symbol || '').toUpperCase().trim();
  s = s.replace(/-SWAP$/i, '')
       .replace(/-PERP$/i, '')
       .replace(/:.*$/, '')
       .trim();

  if (s.endsWith('-USDT')) return s;

  const base = s
    .replace(/[-_/]/g, '')
    .replace(/USDT.*$/, '')
    .trim();

  return `${base}-USDT`;
}

export function blofinConfig(modeOverride = null) {
  const runtime = getBlofinRuntimeSettings();
  const mode = String(modeOverride || runtime.mode || 'DEMO').toUpperCase();
  const isDemo = mode !== 'LIVE';
  // Mesmas três credenciais podem ser usadas em DEMO e REAL (com override opcional por ambiente).
  const clean = v => String(v || '').trim().replace(/^['"]|['"]$/g, '').trim();
  const prefix = isDemo ? 'BLOFIN_DEMO' : 'BLOFIN_LIVE';
  const apiKey = clean(process.env[`${prefix}_API_KEY`] || process.env.BLOFIN_API_KEY);
  const secretKey = clean(process.env[`${prefix}_SECRET_KEY`] || process.env.BLOFIN_SECRET_KEY);
  const passphrase = clean(process.env[`${prefix}_PASSPHRASE`] || process.env.BLOFIN_PASSPHRASE);
  const hasCredentials = Boolean(apiKey && secretKey && passphrase);

  return {
    version: BLOFIN_EXECUTOR_VERSION,
    enabled: boolEnv('BLOFIN_EXECUTION_ENABLED', true),
    isDemo,
    mode: isDemo ? 'DEMO' : 'LIVE',
    apiUrl: isDemo ? DEMO_API_URL : LIVE_API_URL,
    apiKey,
    secretKey,
    passphrase,
    hasCredentials,
    leverage: runtime.leverage,
    marginUsdt: runtime.marginUsdt,
    marginReserveUsdt: numEnv('BLOFIN_MARGIN_RESERVE_USDT', 0.50, 0, 1000),
    marginMode: ['cross', 'isolated'].includes(String(runtime.marginMode || '').toLowerCase())
      ? String(runtime.marginMode).toLowerCase()
      : String(process.env.BLOFIN_MARGIN_MODE || 'cross').toLowerCase(),
    maxOpenPositions: runtime.maxOpenPositions,
    stocksEnabled: boolEnv('BLOFIN_STOCKS_ENABLED', true),
    minAiConfidence: numEnv('BLOFIN_MIN_AI_CONFIDENCE', 75, 0, 100),
    minScore: numEnv('BLOFIN_MIN_SCORE', 80, 0, 100),
    timeoutMs: Math.trunc(numEnv('BLOFIN_TIMEOUT_MS', 15000, 3000, 60000))
  };
}

/**
 * Assina requisição HTTP para a API BloFin.
 * Suporta o modo oficial da documentação (Hex 64 chars -> Base64 88 chars)
 * e o modo direto (HMAC 32 bytes -> Base64 44 chars).
 */
export function getBlofinHeaders(method, requestPath, bodyObj, apiKey, secretKey, passphrase, useDirectBinary = false) {
  const timestamp = Date.now().toString();
  const nonce = crypto.randomUUID();

  let bodyString = '';
  if (bodyObj && (method === 'POST' || method === 'PUT')) {
    bodyString = typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj);
  }

  const prehash = `${requestPath}${method.toUpperCase()}${timestamp}${nonce}${bodyString}`;

  let signature = '';
  if (useDirectBinary) {
    // Formato Direto (HMAC-SHA256 32 bytes em Base64 = 44 caracteres)
    signature = crypto
      .createHmac('sha256', secretKey)
      .update(prehash)
      .digest('base64');
  } else {
    // Formato Oficial BloFin Doc (HMAC-SHA256 64 hex chars em Base64 = 88 caracteres)
    const hexDigest = crypto
      .createHmac('sha256', secretKey)
      .update(prehash)
      .digest('hex');
    signature = Buffer.from(hexDigest, 'utf8').toString('base64');
  }

  return {
    'ACCESS-KEY': apiKey,
    'ACCESS-SIGN': signature,
    'ACCESS-TIMESTAMP': timestamp,
    'ACCESS-NONCE': nonce,
    'ACCESS-PASSPHRASE': passphrase,
    'Content-Type': 'application/json'
  };
}

async function executeSingleRequest(method, pathWithQuery, body, cfg, useDirectBinary) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  const startedAt = Date.now();

  try {
    const headers = getBlofinHeaders(
      method,
      pathWithQuery,
      body,
      cfg.apiKey,
      cfg.secretKey,
      cfg.passphrase,
      useDirectBinary
    );

    const fullUrl = `${cfg.apiUrl.replace(/\/$/, '')}${pathWithQuery}`;

    const res = await fetch(fullUrl, {
      method: method.toUpperCase(),
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });

    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }

    const firstItem = Array.isArray(json?.data) ? json.data[0] : json?.data;
    const nestedCode = firstItem?.sCode ?? firstItem?.code;
    const subCode = nestedCode != null ? String(nestedCode) : null;
    const subMsg = firstItem?.sMsg || firstItem?.msg || '';

    // No BloFin, a operação é sucesso se o código geral for 0 E o sub-código do item for 0 ou ausente
    const isSuccess = res.ok && json && (json.code === '0' || json.code === 0) && (!subCode || subCode === '0' || subCode === '00000');

    // Mensagem descritiva: se subMsg detalhar o erro, expõe para o usuário
    let effectiveMsg = json?.msg || '';
    if (subMsg && subMsg !== json?.msg) {
      effectiveMsg = json?.msg && json.msg !== 'All operations failed'
        ? `${json.msg}: ${subMsg}`
        : subMsg;
    }

    return {
      ok: isSuccess,
      status: res.status,
      code: subCode || json?.code || null,
      topCode: json?.code || null,
      subCode,
      msg: effectiveMsg || text,
      data: json?.data ?? null,
      raw: text,
      latencyMs: Date.now() - startedAt,
      signMode: useDirectBinary ? 'DIRECT_44' : 'HEX_BASE64_88'
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      code: 'NETWORK_ERROR',
      msg: error?.name === 'AbortError' ? 'timeout excedido' : error.message,
      data: null,
      raw: '',
      latencyMs: Date.now() - startedAt,
      signMode: useDirectBinary ? 'DIRECT_44' : 'HEX_BASE64_88'
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Faz requisição HTTP à BloFin com DUAL-SIGNATURE ENGINE:
 * Tenta o formato oficial (Hex 88 chars). Se falhar com erro de assinatura, retenta com o formato direto (44 chars).
 */
export async function blofinRequest(method, pathWithQuery, body = null, customConfig = null) {
  const cfg = customConfig || blofinConfig();

  // Tentativa 1: Oficial da documentação
  let res = await executeSingleRequest(method, pathWithQuery, body, cfg, false);

  // Tentativa 2: Fallback automático se a assinatura falhar
  if (!res.ok && (res.code === '50111' || String(res.msg || '').toLowerCase().includes('signature'))) {
    const res2 = await executeSingleRequest(method, pathWithQuery, body, cfg, true);
    if (res2.ok) return res2;
    return res2;
  }

  return res;
}

export function extractBlofinError(res) {
  if (!res) return 'Sem resposta da API BloFin';
  const first = Array.isArray(res.data) ? res.data[0] : (res.data || {});
  const subMsg = first?.sMsg || first?.msg;
  const subCode = first?.sCode || first?.code;

  if (subMsg && subMsg !== res.msg) {
    return `${subMsg}${subCode && subCode !== '0' ? ` (código: ${subCode})` : ''}`;
  }
  if (res.msg && res.msg !== 'All operations failed') {
    return `${res.msg}${res.code ? ` (código: ${res.code})` : ''}`;
  }
  if (subMsg) {
    return `${subMsg}${subCode && subCode !== '0' ? ` (código: ${subCode})` : ''}`;
  }
  return res.msg || res.raw || `HTTP ${res.status || 'erro'}`;
}

let cachedPositionMode = null;
let cachedMultiPosition = null;
let lastPositionModeFetch = 0;

export async function getBlofinPositionModeDetails() {
  const now = Date.now();
  if (cachedPositionMode && now - lastPositionModeFetch < 5 * 60 * 1000) {
    return { positionMode: cachedPositionMode, multiPosition: cachedMultiPosition === true };
  }
  const cfg = blofinConfig();
  if (!cfg.hasCredentials) return { positionMode: 'unknown', multiPosition: null };
  try {
    const res = await blofinRequest('GET', '/api/v1/account/position-mode');
    if (res.ok && res.data?.positionMode) {
      cachedPositionMode = res.data.positionMode;
      cachedMultiPosition = String(res.data.multiPosition || 'false').toLowerCase() === 'true';
      lastPositionModeFetch = now;
      console.log(`[blofin] Modo de Posição detectado: ${cachedPositionMode} | Multi-Position: ${cachedMultiPosition}`);
      return { positionMode: cachedPositionMode, multiPosition: cachedMultiPosition };
    }
  } catch (e) {
    console.warn('[blofin] Aviso ao consultar position-mode:', e?.message || e);
  }
  return { positionMode: cachedPositionMode || 'unknown', multiPosition: cachedMultiPosition };
}

export async function getBlofinPositionMode() {
  return (await getBlofinPositionModeDetails()).positionMode;
}

const instrumentsCache = new Map();
let lastInstrumentsRefresh = 0;

export async function refreshBlofinInstruments() {
  const now = Date.now();
  if (instrumentsCache.size > 0 && now - lastInstrumentsRefresh < 60 * 60 * 1000) {
    return instrumentsCache;
  }

  try {
    const cfg = blofinConfig();
    const endpoint = `${cfg.apiUrl.replace(/\/$/, '')}/api/v1/market/instruments?instType=SWAP`;
    const res = await fetch(endpoint);
    const json = await res.json();
    if (json?.code === '0' && Array.isArray(json?.data)) {
      instrumentsCache.clear();
      for (const inst of json.data) {
        if (inst?.instId) {
          instrumentsCache.set(inst.instId, {
            instId: inst.instId,
            baseCurrency: inst.baseCurrency,
            quoteCurrency: inst.quoteCurrency,
            contractValue: Number(inst.contractValue || 1),
            maxLeverage: Number(inst.maxLeverage || 20),
            assetClass: inst.assetClass || 'Crypto',
            minSize: Number(inst.minSize || 1),
            lotSize: Number(inst.lotSize || 1),
            tickSize: Number(inst.tickSize || 0.01)
          });
        }
      }
      lastInstrumentsRefresh = now;
    }
  } catch {}

  return instrumentsCache;
}

export async function testBlofinConnectivity() {
  const cfg = blofinConfig();
  const startedAt = Date.now();

  try {
    const res = await fetch('https://openapi.blofin.com/api/v1/market/tickers');
    const json = await res.json();
    const latencyMs = Date.now() - startedAt;

    if (json?.code === '0' && Array.isArray(json?.data)) {
      const cryptos = json.data.filter(x => !isEquitySymbol(x.instId)).length;
      const stocks = json.data.filter(x => isEquitySymbol(x.instId)).length;

      return {
        ok: true,
        mode: cfg.mode,
        latencyMs,
        totalTickers: json.data.length,
        cryptosAvailable: cryptos,
        stocksAvailable: stocks,
        message: `Conectividade pública BloFin OK (${latencyMs}ms) · ${cryptos} criptos · ${stocks} ações tokenizadas`
      };
    }

    return {
      ok: false,
      mode: cfg.mode,
      latencyMs,
      message: `BloFin respondeu com código: ${json?.code || 'sem código'}`
    };
  } catch (err) {
    return {
      ok: false,
      mode: cfg.mode,
      latencyMs: Date.now() - startedAt,
      message: `Falha na conexão: ${err.message}`
    };
  }
}

function parseBlofinBalanceData(data) {
  const details = Array.isArray(data)
    ? data
    : (Array.isArray(data?.details) ? data.details : []);
  const usdt = details.find(d => String(d?.currency || '').toUpperCase() === 'USDT');
  if (!usdt) return null;

  const totalEquity = Number(data?.totalEquity || usdt.equity || usdt.balance || 0);
  const availableRaw = usdt.available ?? usdt.availableEquity ?? data?.availableBalance;
  const availableUsdt = availableRaw == null ? NaN : Number(availableRaw);
  const balanceUsdt = Number(usdt.equity || usdt.balance || totalEquity || 0);

  return {
    balanceUsdt,
    availableUsdt,
    frozenUsdt: Number(usdt.frozen || 0),
    orderFrozenUsdt: Number(usdt.orderFrozen || 0),
    totalEquityUsdt: totalEquity,
    availableKnown: Number.isFinite(availableUsdt)
  };
}

export function normalizeBlofinPosition(p, leverageFallback = 5) {
  const qty = Number(p?.positions ?? p?.contracts ?? 0);
  const rawPositionSide = String(p?.positionSide || 'net').toLowerCase();
  if (!Number.isFinite(qty) || qty === 0) return null;

  const side = rawPositionSide === 'long'
    ? 'LONG'
    : rawPositionSide === 'short'
      ? 'SHORT'
      : (qty >= 0 ? 'LONG' : 'SHORT');

  const contracts = Math.abs(qty);
  const availablePositionsRaw = p?.availablePositions == null || p?.availablePositions === ''
    ? NaN
    : Number(p.availablePositions);

  return {
    instId: p.instId,
    positionId: p.positionId || null,
    positionSide: rawPositionSide,
    attachTpsls: p.attachTpsls || null,
    side,
    contracts,
    availableContracts: Number.isFinite(availablePositionsRaw)
      ? Math.max(0, Math.abs(availablePositionsRaw))
      : contracts,
    availableContractsKnown: Number.isFinite(availablePositionsRaw),
    avgPrice: Number(p.averagePrice || p.avgPrice || p.openAvgPrice || 0),
    markPrice: Number(p.markPrice || 0),
    unrealizedPnl: Number(p.unrealizedPnl || p.upl || 0),
    initialMarginUsdt: Number(p.initialMargin || 0),
    maintenanceMarginUsdt: Number(p.maintenanceMargin || 0),
    liquidationPrice: Number(p.liquidationPrice || 0),
    marginRatio: Number(p.marginRatio || 0),
    leverage: Number(p.leverage || leverageFallback),
    marginMode: p.marginMode || 'cross'
  };
}

function decimalPlaces(value) {
  const text = String(Number(value)).toLowerCase();
  if (!text.includes('e')) return (text.split('.')[1] || '').length;
  const [mantissa, exponentText] = text.split('e');
  const exponent = Number(exponentText || 0);
  const fractionDigits = (mantissa.split('.')[1] || '').length;
  return Math.max(0, fractionDigits - exponent);
}

export function roundContractsDown(rawContracts, lotSize, minSize) {
  const raw = Number(rawContracts);
  const lot = Number(lotSize) > 0 ? Number(lotSize) : 1;
  const minimum = Number(minSize) > 0 ? Number(minSize) : lot;
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  const precision = decimalPlaces(lot);
  const rounded = Math.floor((raw + lot * 1e-10) / lot) * lot;
  const normalized = Number(rounded.toFixed(Math.min(12, precision + 2)));
  return normalized >= minimum ? normalized : 0;
}

async function getBlofinFuturesBalance(cfg = blofinConfig()) {
  let res = await blofinRequest(
    'GET',
    '/api/v1/account/balance?productType=USDT-FUTURES',
    null,
    cfg
  );
  let parsed = res.ok ? parseBlofinBalanceData(res.data) : null;

  // Fallback para a rota de ativos; nunca substitui available ausente por equity total.
  if (!parsed || !parsed.availableKnown) {
    const fallback = await blofinRequest(
      'GET',
      '/api/v1/asset/balances?accountType=futures',
      null,
      cfg
    );
    const fallbackParsed = fallback.ok ? parseBlofinBalanceData(fallback.data) : null;
    if (fallbackParsed?.availableKnown) {
      res = fallback;
      parsed = fallbackParsed;
    }
  }

  if (!res.ok) {
    return { ok: false, response: res, message: res?.msg || 'Não foi possível consultar o saldo Futures.' };
  }
  if (!parsed) {
    return { ok: false, response: res, message: 'A API respondeu, mas não retornou o detalhe do saldo USDT Futures.' };
  }
  if (!parsed.availableKnown) {
    return { ok: false, response: res, message: 'A API não retornou saldo disponível confiável; ordem não enviada.' };
  }
  return { ok: true, ...parsed, latencyMs: res.latencyMs, response: res };
}

/**
 * Consulta saldo autenticado com auto-detecção de ambiente (DEMO vs LIVE)
 */
export async function testBlofinAccount() {
  const cfg = blofinConfig();

  if (!cfg.hasCredentials) {
    return {
      ok: false,
      configured: false,
      mode: cfg.mode,
      message: `Credenciais ${cfg.mode} da BloFin ainda não configuradas no Render. Configure BLOFIN_API_KEY, BLOFIN_SECRET_KEY e BLOFIN_PASSPHRASE.`
    };
  }

  let account = await getBlofinFuturesBalance(cfg);

  // Detecta se a chave pertence ao ambiente oposto sem enviar ordens.
  if (!account.ok && cfg.isDemo) {
    const liveCfg = blofinConfig('LIVE');
    const liveAccount = liveCfg.hasCredentials
      ? await getBlofinFuturesBalance(liveCfg)
      : { ok: false };
    if (liveAccount.ok) {
      return {
        ok: false,
        configured: true,
        mode: cfg.mode,
        message: 'Conta REAL detectada. Use /real seguido de /confirmreal para alternar para o ambiente REAL.'
      };
    }
  }

  if (!account.ok && !cfg.isDemo) {
    const demoCfg = blofinConfig('DEMO');
    const demoAccount = demoCfg.hasCredentials
      ? await getBlofinFuturesBalance(demoCfg)
      : { ok: false };
    if (demoAccount.ok) {
      return {
        ok: false,
        configured: true,
        mode: cfg.mode,
        message: 'Conta DEMO detectada. Use /demo seguido de /confirmdemo para voltar ao ambiente DEMO.'
      };
    }
  }

  if (!account.ok) {
    return {
      ok: false,
      configured: true,
      mode: cfg.mode,
      status: account.response?.status,
      code: account.response?.code,
      message: `Falha ao consultar saldo BloFin (${cfg.mode}): ${account.message}`
    };
  }

  const positions = await getBlofinPositions();
  const marginUsedUsdt = positions.reduce(
    (sum, position) => sum + Math.max(0, Number(position.initialMarginUsdt || 0)),
    0
  );

  return {
    ok: true,
    configured: true,
    mode: cfg.mode,
    balanceUsdt: account.balanceUsdt,
    availableUsdt: account.availableUsdt,
    frozenUsdt: account.frozenUsdt,
    orderFrozenUsdt: account.orderFrozenUsdt,
    marginUsedUsdt,
    openPositions: positions.length,
    latencyMs: account.latencyMs,
    message: `Conta BloFin ${cfg.mode} autenticada. Disponível: ${account.availableUsdt.toFixed(2)} USDT`
  };
}

async function fetchNormalizedBlofinPositions(instId = null, customCfg = null) {
  const cfg = customCfg || blofinConfig();
  if (!cfg.hasCredentials) {
    return { ok: false, positions: [], reason: 'credenciais BloFin não configuradas' };
  }

  const path = instId
    ? `/api/v1/account/positions?instId=${encodeURIComponent(instId)}`
    : '/api/v1/account/positions';
  const res = await blofinRequest('GET', path, null, cfg);
  if (!res.ok || !Array.isArray(res.data)) {
    return { ok: false, positions: [], reason: extractBlofinError(res), response: res };
  }

  return {
    ok: true,
    positions: res.data.map(p => normalizeBlofinPosition(p, cfg.leverage)).filter(Boolean)
  };
}

export async function getBlofinPositions(instId = null) {
  const result = await fetchNormalizedBlofinPositions(instId);
  return result.ok ? result.positions : [];
}

export async function validateBlofinMode(mode) {
  const targetMode = String(mode || '').toUpperCase();
  if (!['DEMO', 'LIVE'].includes(targetMode)) {
    return { ok: false, mode: targetMode, message: 'Modo inválido.' };
  }
  const targetCfg = blofinConfig(targetMode);
  if (!targetCfg.hasCredentials) {
    return {
      ok: false,
      mode: targetMode,
      message: `Credenciais ${targetMode} ausentes. Configure BLOFIN_API_KEY, BLOFIN_SECRET_KEY e BLOFIN_PASSPHRASE no Render.`
    };
  }
  const account = await getBlofinFuturesBalance(targetCfg);
  if (!account.ok) {
    return { ok: false, mode: targetMode, message: `Não foi possível validar a conta ${targetMode}: ${account.message}` };
  }
  const positionResult = await fetchNormalizedBlofinPositions(null, targetCfg);
  if (!positionResult.ok) {
    return { ok: false, mode: targetMode, message: `Não foi possível confirmar as posições da conta ${targetMode}: ${positionResult.reason}` };
  }
  return {
    ok: true,
    mode: targetMode,
    openPositions: positionResult.positions.length,
    availableUsdt: account.availableUsdt,
    message: `Conta ${targetMode} autenticada; ${positionResult.positions.length} posição(ões) aberta(s).`
  };
}

export const blofinExecutionHistory = [];

export async function executeBlofinOrder(signal, options = {}) {
  const cfg = blofinConfig();

  if (!cfg.enabled) {
    return { ok: false, reason: 'executor BloFin desabilitado no .env' };
  }

  if (!cfg.hasCredentials) {
    return { ok: false, reason: `credenciais BloFin ${cfg.mode} não configuradas` };
  }

  const rawSymbol = String(signal?.symbol || signal?.dataSymbol || '').toUpperCase();
  const instId = formatBlofinInstId(rawSymbol);
  const isStock = isEquitySymbol(rawSymbol);

  if (isStock && !cfg.stocksEnabled) {
    return { ok: false, reason: 'negociação de ações tokenizadas desativada em BLOFIN_STOCKS_ENABLED' };
  }

  const positionsPath = '/api/v1/account/positions';
  const positionsResponse = await blofinRequest('GET', positionsPath);
  if (!positionsResponse.ok || !Array.isArray(positionsResponse.data)) {
    return {
      ok: false,
      reason: 'não foi possível confirmar as posições atuais da BloFin; ordem não enviada para evitar ultrapassar o limite'
    };
  }
  const currentPositions = positionsResponse.data
    .map(p => normalizeBlofinPosition(p, cfg.leverage))
    .filter(Boolean);
  const side = String(signal?.side || '').toUpperCase();
  if (!['LONG', 'SHORT'].includes(side)) {
    return { ok: false, reason: 'lado da ordem inválido; use LONG ou SHORT' };
  }
  const positionModeDetails = await getBlofinPositionModeDetails();
  const posMode = positionModeDetails.positionMode;
  const multiPosition = positionModeDetails.multiPosition;
  if (!['net_mode', 'long_short_mode'].includes(posMode) || multiPosition == null) {
    return {
      ok: false,
      instId,
      reason: 'não foi possível confirmar o modo de posição da BloFin; ordem não enviada para evitar misturar LONG/SHORT'
    };
  }
  const sameInstrumentPositions = currentPositions.filter(p => p.instId === instId);
  const conflictingPosition = posMode === 'net_mode'
    ? sameInstrumentPositions.length > 0
    : sameInstrumentPositions.some(p => p.side === side);
  if (conflictingPosition) {
    return {
      ok: false,
      instId,
      reason: posMode === 'net_mode'
        ? `já existe posição aberta em ${instId} no modo NET; não vou misturar a ordem do bot com posição preexistente`
        : `já existe posição ${side} aberta em ${instId}; não vou misturar a execução do bot com posição preexistente`
    };
  }
  if (currentPositions.length >= cfg.maxOpenPositions) {
    return {
      ok: false,
      reason: `limite máximo de posições (${currentPositions.length}/${cfg.maxOpenPositions}) atingido na BloFin`
    };
  }

  const accountBalance = await getBlofinFuturesBalance(cfg);
  if (!accountBalance.ok || !Number.isFinite(accountBalance.availableUsdt)) {
    return {
      ok: false,
      reason: `saldo disponível não confirmado: ${accountBalance.message || 'consulta indisponível'}; ordem não enviada`
    };
  }

  await refreshBlofinInstruments();
  if (instrumentsCache.size > 0 && !instrumentsCache.has(instId)) {
    const reason = cfg.isDemo
      ? `Par ${instId} não está disponível na Sandbox DEMO da BloFin (Demo possui 87 pares; ativo na conta REAL)`
      : `Par ${instId} não encontrado nos instrumentos perpétuos da BloFin`;
    return {
      ok: false,
      instId,
      mode: cfg.mode,
      error: reason,
      reason
    };
  }

  const inst = instrumentsCache.get(instId) || {
    contractValue: isStock ? 0.01 : (instId.startsWith('BTC') ? 0.001 : 1),
    lotSize: 1,
    minSize: 1,
    tickSize: 0,
    maxLeverage: isStock ? 20 : 50
  };

  const isLong = side === 'LONG';
  const orderSide = isLong ? 'buy' : 'sell';

  const entryPrice = Number(signal?.entry || signal?.t5?.price || 0);
  const rawStopLoss = Number(signal?.quickScalpStopReference || signal?.stop || 0);
  const rawTakeProfit = Number(signal?.quickScalpTargetReference || signal?.tp1 || signal?.tp2 || 0);
  const tickSize = Number(inst.tickSize || 0);
  const stopLoss = rawStopLoss > 0 ? roundPriceToTick(rawStopLoss, tickSize) : 0;
  const takeProfit = rawTakeProfit > 0 ? roundPriceToTick(rawTakeProfit, tickSize) : 0;

  if (entryPrice <= 0) {
    return { ok: false, reason: 'preço de entrada inválido' };
  }

  const appliedLeverage = Math.min(cfg.leverage, inst.maxLeverage);
  const notional = cfg.marginUsdt * appliedLeverage;
  const contractVal = inst.contractValue > 0 ? inst.contractValue : 1;
  const rawContracts = notional / (entryPrice * contractVal);

  const lotSize = inst.lotSize > 0 ? inst.lotSize : 1;
  const minSize = inst.minSize > 0 ? inst.minSize : 1;
  let contracts = roundContractsDown(rawContracts, lotSize, minSize);

  if (!(contracts > 0)) {
    return {
      ok: false,
      instId,
      reason: `notional-alvo gera ${rawContracts.toFixed(8)} contratos, abaixo do mínimo ${minSize} da BloFin`
    };
  }

  const feeReserveRate = 0.0006;
  const reserve = cfg.marginReserveUsdt;
  const maxAffordableNotional =
    Math.max(0, accountBalance.availableUsdt - reserve) /
    (1 / appliedLeverage + feeReserveRate);
  const maxAffordableContracts = roundContractsDown(
    maxAffordableNotional / (entryPrice * contractVal),
    lotSize,
    minSize
  );
  const sizedDown = maxAffordableContracts > 0 && maxAffordableContracts < contracts;
  if (maxAffordableContracts > 0) {
    contracts = Math.min(contracts, maxAffordableContracts);
  }

  if (!(contracts > 0)) {
    return {
      ok: false,
      instId,
      reason: `saldo disponível ${accountBalance.availableUsdt.toFixed(2)} USDT não cobre nem o lote mínimo ${minSize} com reserva de ${reserve.toFixed(2)} USDT`
    };
  }

  const decimals = (lotSize.toString().split('.')[1] || '').length;
  const formattedSize = decimals > 0 ? contracts.toFixed(decimals) : String(Math.floor(contracts));
  const actualNotional = contracts * contractVal * entryPrice;
  const requiredMargin = actualNotional / appliedLeverage;
  const estimatedFeeReserve = actualNotional * feeReserveRate;
  const requiredAvailable = requiredMargin + estimatedFeeReserve + reserve;

  if (accountBalance.availableUsdt + 1e-9 < requiredAvailable) {
    return {
      ok: false,
      instId,
      reason: `saldo disponível ${accountBalance.availableUsdt.toFixed(2)} USDT abaixo do necessário ${requiredAvailable.toFixed(2)} USDT após ajuste por lote; ordem não enviada`
    };
  }

  try {
    await blofinRequest('POST', '/api/v1/account/set-leverage', {
      instId,
      leverage: String(appliedLeverage),
      marginMode: cfg.marginMode,
      positionSide: isLong ? 'long' : 'short'
    });
  } catch {}

  const isNetMode = posMode === 'net_mode';
  const detectedPosSide = isNetMode ? 'net' : (isLong ? 'long' : 'short');

  const primaryPayload = {
    instId,
    marginMode: cfg.marginMode,
    side: orderSide,
    orderType: 'market',
    size: formattedSize,
    positionSide: detectedPosSide
  };
  if (takeProfit > 0) {
    primaryPayload.tpTriggerPrice = String(takeProfit);
    primaryPayload.tpOrderPrice = '-1';
  }
  if (stopLoss > 0) {
    primaryPayload.slTriggerPrice = String(stopLoss);
    primaryPayload.slOrderPrice = '-1';
  }

  let res = await blofinRequest('POST', '/api/v1/trade/order', primaryPayload);
  let finalPosSide = detectedPosSide;
  let placedWithTpSl = res.ok;
  let protectionConfirmed = Boolean(res.ok && stopLoss > 0);
  let tpslErrorReason = null;
  let linkedPosition = null;
  let orderData = Array.isArray(res.data) ? res.data[0] : res.data;

  const getErrorText = value => `${value?.code || ''} ${value?.msg || ''}`.toLowerCase();
  const isAmbiguousResponse = value => {
    const text = getErrorText(value);
    return value?.code === 'NETWORK_ERROR' ||
      !value?.status ||
      Number(value?.status) >= 500 ||
      /timeout|timed out|abort|network|socket|connection reset/.test(text);
  };
  const errorText = getErrorText(res);
  const isAmbiguousOrderResult = isAmbiguousResponse(res);

  // Nunca repete uma ordem quando a resposta é ambígua ou quando a corretora diz falta de margem.
  const isMarginRejection =
    /insufficient margin|margin insufficient|not enough margin|insufficient balance|available balance/.test(errorText);

  if (!res.ok && !isAmbiguousOrderResult && !isMarginRejection) {
    const isPositionModeError =
      /positionside|position side|position mode|hedge mode|net mode/.test(errorText);
    const isTpSlError =
      /trigger price|tptriggerprice|sltriggerprice|take.?profit|stop.?loss|tpsl/.test(errorText);

    if (isPositionModeError) {
      const alternateSide = detectedPosSide === 'net'
        ? (isLong ? 'long' : 'short')
        : 'net';
      const retryPayload = { ...primaryPayload, positionSide: alternateSide };
      res = await blofinRequest('POST', '/api/v1/trade/order', retryPayload);
      if (res.ok) {
        finalPosSide = alternateSide;
        placedWithTpSl = true;
      }
    } else if (isTpSlError) {
      const { tpTriggerPrice, tpOrderPrice, slTriggerPrice, slOrderPrice, ...marketOnlyPayload } = primaryPayload;
      res = await blofinRequest('POST', '/api/v1/trade/order', marketOnlyPayload);
      if (res.ok) {
        placedWithTpSl = false;
      }
    }
  }

  if (!res.ok && isAmbiguousResponse(res)) {
    const uncertain = {
      ok: false,
      instId,
      mode: cfg.mode,
      executionUncertain: true,
      reason: 'resposta ambígua da API após envio da ordem; não houve retentativa para evitar duplicação. Confira /bpos e /bexecs antes de reenviar.'
    };
    const executionRecord = {
      id: `BLF_UNCERTAIN_${Date.now()}`,
      timestamp: Date.now(),
      instId,
      assetClass: isStock ? 'Stock' : 'Crypto',
      side,
      entryPrice,
      stopLoss,
      takeProfit,
      contracts,
      notionalUsdt: Number(actualNotional.toFixed(2)),
      marginUsdt: requiredMargin,
      leverage: appliedLeverage,
      mode: cfg.mode,
      score: Number(signal?.score || 0),
      aiConfidence: Number(signal?.ai?.confidence || 0),
      success: false,
      error: uncertain.reason
    };
    blofinExecutionHistory.unshift(executionRecord);
    if (blofinExecutionHistory.length > 50) blofinExecutionHistory.pop();
    return uncertain;
  }

  // Resolve a posição recém-aberta antes de anexar/alterar proteção (necessário no Multi-Position).
  orderData = Array.isArray(res.data) ? res.data[0] : res.data;
  if (res.ok) {
    const afterOpen = await fetchNormalizedBlofinPositions(instId);
    if (afterOpen.ok) {
      const sameSide = afterOpen.positions.filter(p => p.side === side);
      if (sameSide.length === 1) linkedPosition = sameSide[0];
    }
    if (!linkedPosition) {
      for (const waitMs of [350, 750]) {
        await new Promise(resolve => setTimeout(resolve, waitMs));
        const retryRead = await fetchNormalizedBlofinPositions(instId);
        if (retryRead.ok) {
          const sameSide = retryRead.positions.filter(p => p.side === side);
          if (sameSide.length === 1) {
            linkedPosition = sameSide[0];
            break;
          }
        }
      }
    }
  }

  // Se a ordem a mercado abriu mas sem TP/SL embutido, anexa TP/SL via endpoint dedicado.
  if (res.ok && !placedWithTpSl && (takeProfit > 0 || stopLoss > 0)) {
    try {
      const tpslPayload = {
        instId,
        marginMode: cfg.marginMode,
        side: isLong ? 'sell' : 'buy', // Lado de encerramento da posição
        size: '-1' // Protege a posição inteira
      };
      const tpslPositionId = linkedPosition?.positionId || orderData?.positionId || null;
      if (multiPosition && !tpslPositionId) {
        throw new Error('Multi-Position ativo, mas a posição recém-aberta ainda não retornou positionId; proteção não enviada.');
      }
      if (multiPosition && tpslPositionId) tpslPayload.positionId = String(tpslPositionId);
      if (isNetMode) tpslPayload.reduceOnly = 'true';
      tpslPayload.clientOrderId = stableRequestId('P', `${orderData?.orderId || Date.now()}:${instId}:protect`);
      if (finalPosSide) {
        tpslPayload.positionSide = finalPosSide;
      }
      if (takeProfit > 0) {
        tpslPayload.tpTriggerPrice = String(takeProfit);
        tpslPayload.tpOrderPrice = '-1';
      }
      if (stopLoss > 0) {
        tpslPayload.slTriggerPrice = String(stopLoss);
        tpslPayload.slOrderPrice = '-1';
      }
      const tpslRes = await blofinRequest('POST', '/api/v1/trade/order-tpsl', tpslPayload);
      if (responseBusinessOk(tpslRes) && stopLoss > 0) {
        protectionConfirmed = true;
        console.log(`[blofin] TP/SL anexado com sucesso via order-tpsl para ${instId} (TP: ${takeProfit}, SL: ${stopLoss})`);
      } else {
        tpslErrorReason = extractBlofinError(tpslRes);
        console.warn('[blofin] order-tpsl aviso:', tpslErrorReason);
      }
    } catch (e) {
      tpslErrorReason = e?.message || String(e);
      console.warn('[blofin] Falha ao enviar TP/SL pós-ordem:', tpslErrorReason);
    }
  }

  // Não mantém posição nova sem stop confirmado. Se a proteção falhou, tenta zerar a posição.
  if (res.ok && stopLoss > 0 && !protectionConfirmed) {
    const emergencyClose = await closeBlofinPosition(instId, {
      side,
      positionId: linkedPosition?.positionId || orderData?.positionId || null,
      clientOrderId: stableRequestId('E', `${orderData?.orderId || Date.now()}:${instId}:${side}`)
    });
    const emergencyClosed = Boolean(emergencyClose.ok);
    const detailSuffix = tpslErrorReason ? ` (API: ${tpslErrorReason})` : '';
    const reason = `BloFin aceitou a entrada, mas não confirmou o stop loss${detailSuffix}. ${emergencyClosed ? 'A posição foi encerrada por segurança.' : `Não consegui confirmar o encerramento: ${emergencyClose.reason || emergencyClose.error || 'resultado incerto'}. Confira /bpos imediatamente.`}`;
    return {
      ok: false,
      instId,
      mode: cfg.mode,
      emergencyClosed,
      executionUncertain: !emergencyClosed,
      positionLinkPending: !linkedPosition,
      reason
    };
  }

  const detailedError = responseBusinessOk(res) ? null : extractBlofinError(res);

  const positionLinked = Boolean(linkedPosition);
  const executionRecord = {
    id: orderData?.orderId || `BLF_${Date.now()}`,
    timestamp: Date.now(),
    instId,
    assetClass: isStock ? 'Stock' : 'Crypto',
    side,
    entryPrice,
    stopLoss,
    takeProfit,
    contracts,
    positionId: linkedPosition?.positionId || orderData?.positionId || null,
    positionLinked,
    protectionConfirmed,
    notionalUsdt: Number(actualNotional.toFixed(2)),
    requestedNotionalUsdt: Number(notional.toFixed(2)),
    marginUsdt: Number(requiredMargin.toFixed(4)),
    sizedDown,
    leverage: appliedLeverage,
    mode: cfg.mode,
    score: Number(signal?.score || 0),
    aiConfidence: Number(signal?.ai?.confidence || 0),
    success: responseBusinessOk(res),
    error: detailedError
  };

  blofinExecutionHistory.unshift(executionRecord);
  if (blofinExecutionHistory.length > 50) blofinExecutionHistory.pop();

  return {
    ok: responseBusinessOk(res),
    instId,
    mode: cfg.mode,
    isStock,
    contracts,
    positionId: executionRecord.positionId,
    positionLinked: executionRecord.positionLinked,
    protectionConfirmed: executionRecord.protectionConfirmed,
    notional: executionRecord.notionalUsdt,
    marginRequired: executionRecord.marginUsdt,
    requestedNotional: executionRecord.requestedNotionalUsdt,
    sizedDown: executionRecord.sizedDown,
    entryPrice,
    stopLoss,
    takeProfit,
    response: res.data,
    error: detailedError,
    reason: detailedError,
    positionLinkPending: responseBusinessOk(res) && !positionLinked
  };
}

function matchingBlofinPositions(positions, instId, side = null, positionId = null) {
  let matches = (Array.isArray(positions) ? positions : []).filter(p => p.instId === instId);
  if (side) matches = matches.filter(p => p.side === String(side).toUpperCase());
  if (positionId) matches = matches.filter(p => String(p.positionId || '') === String(positionId));
  return matches;
}

export function selectBlofinPosition(positions, { instId = null, side = null, positionId = null } = {}) {
  const matches = matchingBlofinPositions(positions, instId || positions?.[0]?.instId, side, positionId);
  if (!matches.length) return { ok: false, reason: 'no_position', position: null };
  if (matches.length > 1) return { ok: false, reason: 'ambiguous_position', position: null, matches: matches.length };
  return { ok: true, position: matches[0] };
}

export function partialContractsForPosition(position, closePercent = 50, instrument = {}) {
  const pct = Math.max(1, Math.min(99, Number(closePercent) || 50));
  const total = Math.max(0, Number(position?.contracts || 0));
  const available = position?.availableContractsKnown
    ? Math.max(0, Number(position.availableContracts || 0))
    : Number(position?.availableContracts) > 0
      ? Number(position.availableContracts)
      : total;
  const target = total * pct / 100;
  const lotSize = Number(instrument?.lotSize) > 0 ? Number(instrument.lotSize) : 1;
  const minSize = Number(instrument?.minSize) > 0 ? Number(instrument.minSize) : lotSize;
  // Não reduz a percentagem pretendida para caber na quantidade disponível.
  if (!(target > 0) || available + lotSize * 1e-9 < target) return 0;
  return roundContractsDown(target, lotSize, minSize);
}

function formatContractSize(contracts, lotSize) {
  const decimals = decimalPlaces(lotSize || 1);
  return decimals > 0 ? Number(contracts).toFixed(decimals) : String(Math.floor(contracts));
}

function responseItem(res) {
  return Array.isArray(res?.data) ? res.data[0] : (res?.data || null);
}

function responseBusinessOk(res) {
  if (!res?.ok) return false;
  const item = responseItem(res);
  const code = item?.code ?? item?.sCode;
  return code == null || String(code) === '0' || String(code) === '00000';
}

function orderFillSummary(order) {
  if (!order || typeof order !== 'object') return null;
  const filled = Number(order.filledSize ?? order.filled_amount ?? order.filledAmount ?? 0);
  const size = Number(order.size || 0);
  const state = String(order.state || '').toLowerCase();
  if (filled > 0 || state === 'filled' || state === 'partially_canceled') {
    return {
      filledContracts: filled > 0 ? filled : size,
      orderId: order.orderId || null,
      positionId: order.positionId || null,
      state
    };
  }
  if (['live', 'partially_filled', 'effective'].includes(state)) {
    return { pending: true, filledContracts: Math.max(0, filled), orderId: order.orderId || null, positionId: order.positionId || null, state };
  }
  return { rejected: true, filledContracts: 0, orderId: order.orderId || null, state };
}

async function findOrderByClientId(instId, clientOrderId) {
  const path = `/api/v1/trade/order-detail?instId=${encodeURIComponent(instId)}&clientOrderId=${encodeURIComponent(clientOrderId)}`;
  const res = await blofinRequest('GET', path);
  const order = responseItem(res);
  if (res.ok && order && (order.orderId || order.clientOrderId)) {
    return { ok: true, order, summary: orderFillSummary(order), response: res };
  }
  const message = String(res?.msg || '').toLowerCase();
  const isNotFound = /not found|does not exist|no order|order not exist|order does not exist/.test(message) ||
    [404, 410].includes(Number(res?.status));
  if (isNotFound || (res.ok && !order)) return { ok: true, order: null, summary: null, response: res };
  return { ok: false, order: null, summary: null, response: res, reason: extractBlofinError(res) };
}

export async function closeBlofinPosition(instId, {
  side = null,
  positionId = null,
  clientOrderId = null,
  attempts = 0
} = {}) {
  const cfg = blofinConfig();
  if (!cfg.enabled || !cfg.hasCredentials) {
    return { ok: false, mode: cfg.mode, reason: 'executor BloFin desabilitado ou sem credenciais' };
  }
  const clientId = String(clientOrderId || `X${crypto.randomUUID().replace(/-/g, '')}`)
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 32);

  if (Number(attempts || 0) > 0) {
    const prior = await findOrderByClientId(instId, clientId);
    if (!prior.ok) {
      return { ok: false, mode: cfg.mode, retryable: true, executionUncertain: true, reason: `não foi possível reconciliar o fechamento: ${prior.reason}` };
    }
    if (prior.order) {
      if (prior.summary?.filledContracts > 0) {
        return {
          ok: true,
          mode: cfg.mode,
          alreadyExecuted: true,
          instId,
          positionId: prior.summary.positionId || positionId || null,
          orderId: prior.summary.orderId,
          contracts: prior.summary.filledContracts
        };
      }
      if (prior.summary?.pending) {
        return { ok: false, mode: cfg.mode, retryable: true, executionUncertain: true, reason: `fechamento ${clientId} ainda está ${prior.summary.state}` };
      }
      return { ok: false, mode: cfg.mode, retryable: false, reason: `fechamento ${clientId} já terminou sem execução; não será reenviado` };
    }
  }

  const fetched = await fetchNormalizedBlofinPositions(instId);
  if (!fetched.ok) {
    return { ok: false, mode: cfg.mode, retryable: true, reason: `não foi possível confirmar a posição: ${fetched.reason}` };
  }
  const selected = selectBlofinPosition(fetched.positions, { instId, side, positionId });
  if (!selected.ok) {
    return {
      ok: false,
      mode: cfg.mode,
      noPosition: selected.reason === 'no_position',
      reason: selected.reason === 'ambiguous_position'
        ? `mais de uma posição ${side || ''} em ${instId}; informe positionId para não fechar a posição errada`
        : `nenhuma posição aberta para ${instId}${side ? ` ${side}` : ''}`
    };
  }

  const pos = selected.position;
  const positionSide = pos.positionSide || (pos.side === 'LONG' ? 'long' : 'short');
  const { multiPosition: closeMultiPos } = await getBlofinPositionModeDetails();
  const closePayload = {
    instId,
    marginMode: pos.marginMode || cfg.marginMode,
    positionSide,
    clientOrderId: clientId
  };
  if (closeMultiPos && pos.positionId) closePayload.positionId = String(pos.positionId);

  const res = await blofinRequest('POST', '/api/v1/trade/close-position', closePayload);
  if (responseBusinessOk(res)) {
    return {
      ok: true,
      mode: cfg.mode,
      instId,
      positionId: pos.positionId || null,
      positionSide,
      clientOrderId: clientId,
      response: res.data
    };
  }

  const errorText = `${res?.code || ''} ${res?.msg || ''}`.toLowerCase();
  const ambiguous = res?.code === 'NETWORK_ERROR' || !res?.status || Number(res?.status) >= 500 ||
    /timeout|timed out|network|socket|connection reset|duplicate|already exist/.test(errorText);
  if (ambiguous) {
    const after = await findOrderByClientId(instId, clientId);
    if (after.ok && after.summary?.filledContracts > 0) {
      return {
        ok: true,
        mode: cfg.mode,
        alreadyExecuted: true,
        instId,
        positionId: after.summary.positionId || pos.positionId || null,
        clientOrderId: clientId,
        orderId: after.summary.orderId
      };
    }
    return {
      ok: false,
      mode: cfg.mode,
      retryable: true,
      executionUncertain: true,
      positionId: pos.positionId || null,
      clientOrderId: clientId,
      reason: `resposta ambígua no fechamento (${extractBlofinError(res)}); será reconciliado pelo mesmo clientOrderId`
    };
  }

  return {
    ok: false,
    mode: cfg.mode,
    positionId: pos.positionId || null,
    clientOrderId: clientId,
    reason: extractBlofinError(res)
  };
}

/**
 * Fecha uma fração da posição BloFin. Usa clientOrderId estável e consulta
 * order-detail antes de enviar/repetir, evitando duplicar a parcial após restart.
 */
export async function closeBlofinPositionPartial(instId, {
  side = 'LONG',
  closePercent = 50,
  clientOrderId,
  positionId = null,
  attempts = 0
} = {}) {
  const cfg = blofinConfig();
  if (!cfg.enabled || !cfg.hasCredentials) {
    return { ok: false, retryable: true, reason: 'executor BloFin desabilitado ou sem credenciais' };
  }
  const clientId = String(clientOrderId || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 32);
  if (!clientId) return { ok: false, retryable: false, reason: 'clientOrderId estável é obrigatório para parcial segura' };

  // Na primeira tentativa, envia com ID único. Em qualquer retry, consulta antes;
  // se o processo cair após o envio, o mesmo clientOrderId impede uma segunda execução.
  if (Number(attempts || 0) > 0) {
    const prior = await findOrderByClientId(instId, clientId);
    if (!prior.ok) {
      return { ok: false, retryable: true, executionUncertain: true, reason: `não foi possível reconciliar a ordem parcial: ${prior.reason}` };
    }
    if (prior.order) {
      if (prior.summary?.filledContracts > 0) {
        return {
          ok: true,
          alreadyExecuted: true,
          contractsClosed: prior.summary.filledContracts,
          orderId: prior.summary.orderId,
          positionId: prior.summary.positionId || positionId || null,
          state: prior.summary.state
        };
      }
      if (prior.summary?.pending) {
        return {
          ok: false,
          retryable: true,
          executionUncertain: true,
          reason: `ordem parcial ${prior.summary.orderId || clientId} ainda está ${prior.summary.state}; aguardando confirmação`
        };
      }
      return {
        ok: false,
        retryable: false,
        reason: `a BloFin já registrou ${clientId}, mas a ordem terminou sem execução (${prior.summary?.state || 'sem status'}); não será reenviada`
      };
    }
  }

  const fetched = await fetchNormalizedBlofinPositions(instId);
  if (!fetched.ok) {
    return { ok: false, retryable: true, reason: `consulta de posição falhou: ${fetched.reason}` };
  }
  const selected = selectBlofinPosition(fetched.positions, { instId, side, positionId });
  if (!selected.ok) {
    return {
      ok: false,
      noPosition: selected.reason === 'no_position',
      retryable: selected.reason !== 'ambiguous_position',
      reason: selected.reason === 'ambiguous_position'
        ? `mais de uma posição ${side} em ${instId}; não vou escolher uma posição aleatória`
        : `nenhuma posição BloFin ${side} aberta em ${instId}`
    };
  }
  const pos = selected.position;

  await refreshBlofinInstruments();
  const instrument = instrumentsCache.get(instId) || { lotSize: 1, minSize: 1 };
  const contractsToClose = partialContractsForPosition(pos, closePercent, instrument);
  if (!(contractsToClose > 0)) {
    const targetContracts = Number(pos.contracts || 0) * Math.max(1, Math.min(99, Number(closePercent) || 50)) / 100;
    const availableContracts = pos.availableContractsKnown
      ? Number(pos.availableContracts || 0)
      : Number(pos.availableContracts || pos.contracts || 0);
    const reason = availableContracts + 1e-12 < targetContracts
      ? `quantidade disponível (${availableContracts}) é menor que os ${targetContracts} contratos necessários para fechar ${closePercent || 50}% da posição; parcial não enviada`
      : `parcial calculada abaixo do lote mínimo ${instrument.minSize || instrument.lotSize || 1}; parcial não enviada`;
    return { ok: false, retryable: false, reason };
  }

  const positionSide = pos.positionSide || (pos.side === 'LONG' ? 'long' : 'short');
  const { multiPosition: partialMultiPos } = await getBlofinPositionModeDetails();
  const payload = {
    instId,
    marginMode: pos.marginMode || cfg.marginMode,
    positionSide,
    side: pos.side === 'LONG' ? 'sell' : 'buy',
    orderType: 'market',
    size: formatContractSize(contractsToClose, instrument.lotSize || 1),
    clientOrderId: clientId
  };
  if (partialMultiPos && pos.positionId) payload.positionId = String(pos.positionId);
  if (positionSide === 'net') payload.reduceOnly = 'true';

  const res = await blofinRequest('POST', '/api/v1/trade/order', payload);
  if (responseBusinessOk(res)) {
    const item = responseItem(res);
    return {
      ok: true,
      instId,
      side: pos.side,
      positionSide,
      positionId: pos.positionId || item?.positionId || null,
      contractsBefore: pos.contracts,
      contractsClosed: contractsToClose,
      contractsRemainingEstimate: Math.max(0, pos.contracts - contractsToClose),
      orderId: item?.orderId || null,
      clientOrderId: clientId,
      response: res.data
    };
  }

  const errorText = `${res?.code || ''} ${res?.msg || ''}`.toLowerCase();
  const ambiguous = res?.code === 'NETWORK_ERROR' || !res?.status || Number(res?.status) >= 500 ||
    /timeout|timed out|network|socket|connection reset|duplicate|already exist/.test(errorText);
  if (ambiguous) {
    const after = await findOrderByClientId(instId, clientId);
    if (after.ok && after.summary?.filledContracts > 0) {
      return {
        ok: true,
        alreadyExecuted: true,
        instId,
        side: pos.side,
        positionSide,
        positionId: after.summary.positionId || pos.positionId || null,
        contractsBefore: pos.contracts,
        contractsClosed: after.summary.filledContracts,
        orderId: after.summary.orderId,
        clientOrderId: clientId,
        response: after.order
      };
    }
    return {
      ok: false,
      retryable: true,
      executionUncertain: true,
      instId,
      positionId: pos.positionId || null,
      clientOrderId: clientId,
      reason: `resposta ambígua da parcial (${extractBlofinError(res)}); a mesma clientOrderId será reconciliada antes de qualquer nova ordem`
    };
  }

  return {
    ok: false,
    retryable: false,
    instId,
    positionId: pos.positionId || null,
    clientOrderId: clientId,
    reason: extractBlofinError(res)
  };
}

function stableRequestId(prefix, value) {
  return `${prefix}${crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 30)}`.slice(0, 32);
}

export async function updateBlofinTpSl(instId, {
  takeProfit = 0,
  stopLoss = 0,
  side = 'LONG',
  positionId = null
} = {}) {
  await refreshBlofinInstruments();
  const _instTick = Number(instrumentsCache.get(instId)?.tickSize || 0);
  if (Number(takeProfit) > 0 && _instTick > 0) takeProfit = roundPriceToTick(takeProfit, _instTick);
  if (Number(stopLoss) > 0 && _instTick > 0) stopLoss = roundPriceToTick(stopLoss, _instTick);
  const cfg = blofinConfig();
  if (!cfg.enabled || !cfg.hasCredentials) {
    return { ok: false, reason: 'executor BloFin desabilitado ou sem credenciais' };
  }

  const fetched = await fetchNormalizedBlofinPositions(instId);
  if (!fetched.ok) return { ok: false, retryable: true, reason: `consulta de posição falhou: ${fetched.reason}` };
  const selected = selectBlofinPosition(fetched.positions, { instId, side, positionId });
  if (!selected.ok) {
    return {
      ok: false,
      noPosition: selected.reason === 'no_position',
      reason: selected.reason === 'ambiguous_position'
        ? `mais de uma posição ${side} em ${instId}; informe positionId para atualizar o stop com segurança`
        : `nenhuma posição ${side} aberta em ${instId}`
    };
  }
  const pos = selected.position;
  const isLong = pos.side === 'LONG';
  const closeSide = isLong ? 'sell' : 'buy';
  const positionSide = pos.positionSide || (isLong ? 'long' : 'short');
  const effectivePositionId = positionId || pos.positionId || null;

  const pendingPath = `/api/v1/trade/orders-tpsl-pending?instId=${encodeURIComponent(instId)}`;
  const algoPath = `/api/v1/trade/orders-algo-pending?instId=${encodeURIComponent(instId)}&orderType=trigger`;
  const [pendingRes, algoRes] = await Promise.all([
    blofinRequest('GET', pendingPath),
    blofinRequest('GET', algoPath)
  ]);
  if (!pendingRes.ok || !Array.isArray(pendingRes.data)) {
    return { ok: false, retryable: true, reason: `não foi possível localizar TP/SL standalone ativo: ${extractBlofinError(pendingRes)}` };
  }
  if (!algoRes.ok || !Array.isArray(algoRes.data)) {
    return { ok: false, retryable: true, reason: `não foi possível localizar TP/SL anexado ativo: ${extractBlofinError(algoRes)}` };
  }

  const { multiPosition: tpslMultiPos } = await getBlofinPositionModeDetails();
  const matchesPosition = order => {
    const sameSide = String(order?.positionSide || 'net').toLowerCase() === String(positionSide).toLowerCase();
    const sameOrderSide = String(order?.side || '').toLowerCase() === closeSide;
    const samePosition = !tpslMultiPos
      ? true
      : effectivePositionId
        ? String(order?.positionId || '') === String(effectivePositionId)
        : !order?.positionId;
    return sameSide && sameOrderSide && samePosition && String(order?.state || 'live').toLowerCase() === 'live';
  };

  const activeTpslOrders = pendingRes.data.filter(matchesPosition);
  const activeAlgoOrders = algoRes.data.filter(order =>
    matchesPosition(order) && String(order?.orderType || 'trigger').toLowerCase() === 'trigger'
  );
  const amendResults = [];

  // Entradas com TP/SL anexado ao order usam amend-algo (não amend-tpsl).
  for (const order of activeAlgoOrders) {
    if (!order.algoId) {
      amendResults.push({ ok: false, reason: 'ordem algo ativa sem algoId' });
      continue;
    }
    const attachedRaw = Array.isArray(order.attachAlgoOrders)
      ? order.attachAlgoOrders[0]
      : (order.attachAlgoOrders || {});
    const attached = {};
    const existingTp = Number(attachedRaw.tpTriggerPrice || 0);
    const existingSl = Number(attachedRaw.slTriggerPrice || 0);

    if (takeProfit > 0) {
      attached.newTpTriggerPrice = String(takeProfit);
      attached.newTpOrderPrice = '-1';
      attached.newTpTriggerPriceType = attachedRaw.tpTriggerPriceType || 'last';
    } else if (existingTp > 0) {
      attached.newTpTriggerPrice = String(existingTp);
      attached.newTpOrderPrice = attachedRaw.tpOrderPrice || '-1';
      attached.newTpTriggerPriceType = attachedRaw.tpTriggerPriceType || 'last';
    }

    if (stopLoss > 0) {
      attached.newSlTriggerPrice = String(stopLoss);
      attached.newSlOrderPrice = '-1';
      attached.newSlTriggerPriceType = attachedRaw.slTriggerPriceType || 'last';
    } else if (existingSl > 0) {
      attached.newSlTriggerPrice = String(existingSl);
      attached.newSlOrderPrice = attachedRaw.slOrderPrice || '-1';
      attached.newSlTriggerPriceType = attachedRaw.slTriggerPriceType || 'last';
    }

    if (!Object.keys(attached).length) {
      amendResults.push({ ok: false, reason: 'TP/SL anexado sem parâmetros para preservar/alterar' });
      continue;
    }
    const amendPayload = {
      instId,
      algoId: String(order.algoId),
      orderType: 'trigger',
      requestId: stableRequestId('G', `${order.algoId}:${takeProfit}:${stopLoss}`),
      attachAlgoOrders: [attached]
    };
    const amended = await blofinRequest('POST', '/api/v1/trade/amend-algo', amendPayload);
    amendResults.push({ ok: responseBusinessOk(amended), response: amended });
  }

  // TP/SL criados pelo endpoint dedicado são alterados pelo amend-tpsl.
  for (const order of activeTpslOrders) {
    if (!order.tpslId) {
      amendResults.push({ ok: false, reason: 'TP/SL standalone ativo sem tpslId' });
      continue;
    }
    const amendPayload = {
      instId,
      tpslId: String(order.tpslId),
      requestId: stableRequestId('A', `${order.tpslId}:${takeProfit}:${stopLoss}`)
    };
    if (takeProfit > 0) amendPayload.newTpTriggerPrice = String(takeProfit);
    if (stopLoss > 0) amendPayload.newSlTriggerPrice = String(stopLoss);
    if (takeProfit > 0) amendPayload.newTpOrderPrice = '-1';
    if (stopLoss > 0) amendPayload.newSlOrderPrice = '-1';
    const amended = await blofinRequest('POST', '/api/v1/trade/amend-tpsl', amendPayload);
    amendResults.push({ ok: responseBusinessOk(amended), response: amended });
  }

  if (amendResults.length) {
    const allOk = amendResults.every(item => item.ok);
    return {
      ok: allOk,
      instId,
      stopLoss,
      takeProfit,
      positionId: effectivePositionId,
      amendedOrders: amendResults.length,
      error: allOk ? null : amendResults.filter(item => !item.ok).map(item => extractBlofinError(item.response) || item.reason).join(' | '),
      reason: allOk ? null : 'não foi possível alterar todos os TP/SL ativos'
    };
  }

  // Sem TP/SL pendente: cria uma proteção nova vinculada à posição exata.
  const createPayload = {
    instId,
    marginMode: pos.marginMode || cfg.marginMode,
    side: closeSide,
    positionSide,
    size: '-1'
  };
  if (tpslMultiPos && effectivePositionId) createPayload.positionId = String(effectivePositionId);
  if (positionSide === 'net') createPayload.reduceOnly = 'true';
  if (takeProfit > 0) {
    createPayload.tpTriggerPrice = String(takeProfit);
    createPayload.tpOrderPrice = '-1';
  }
  if (stopLoss > 0) {
    createPayload.slTriggerPrice = String(stopLoss);
    createPayload.slOrderPrice = '-1';
  }
  createPayload.clientOrderId = stableRequestId('T', `${instId}:${positionSide}:${effectivePositionId || 'single'}:${takeProfit}:${stopLoss}`);
  const created = await blofinRequest('POST', '/api/v1/trade/order-tpsl', createPayload);
  const ok = responseBusinessOk(created);
  return {
    ok,
    instId,
    stopLoss,
    takeProfit,
    positionId: effectivePositionId,
    created: ok,
    error: ok ? null : extractBlofinError(created),
    reason: ok ? null : extractBlofinError(created)
  };
}


export async function getBlofinPendingOrders(instId = null) {
  const cfg = blofinConfig();
  if (!cfg.hasCredentials) {
    return { ok: false, orders: [], reason: 'credenciais BloFin não configuradas' };
  }
  const qs = instId ? `?instId=${encodeURIComponent(instId)}` : '';
  const algoQs = instId
    ? `?instId=${encodeURIComponent(instId)}&orderType=trigger`
    : '?orderType=trigger';

  const [pendingRes, algoRes, tpslRes] = await Promise.all([
    blofinRequest('GET', `/api/v1/trade/orders-pending${qs}`),
    blofinRequest('GET', `/api/v1/trade/orders-algo-pending${algoQs}`),
    blofinRequest('GET', `/api/v1/trade/orders-tpsl-pending${qs}`)
  ]);

  if (!pendingRes.ok || !Array.isArray(pendingRes.data)) {
    return { ok: false, orders: [], reason: `falha ao consultar ordens pendentes: ${extractBlofinError(pendingRes)}` };
  }
  if (!algoRes.ok || !Array.isArray(algoRes.data)) {
    return { ok: false, orders: [], reason: `falha ao consultar ordens algo pendentes: ${extractBlofinError(algoRes)}` };
  }
  if (!tpslRes.ok || !Array.isArray(tpslRes.data)) {
    return { ok: false, orders: [], reason: `falha ao consultar ordens TP/SL pendentes: ${extractBlofinError(tpslRes)}` };
  }

  const orders = [
    ...pendingRes.data.map(o => ({ ...o, _kind: 'limit' })),
    ...algoRes.data.map(o => ({ ...o, _kind: 'algo' })),
    ...tpslRes.data.map(o => ({ ...o, _kind: 'tpsl' }))
  ];
  return { ok: true, orders, count: orders.length };
}

export async function canChangeBlofinMarginMode(targetMode, instId = null) {
  const normalized = String(targetMode || '').trim().toLowerCase();
  if (!['cross', 'isolated'].includes(normalized)) {
    return { ok: false, reason: 'Modo inválido. Use cross ou isolated.' };
  }
  const cfg = blofinConfig();
  if (!cfg.hasCredentials) {
    return { ok: false, reason: `Credenciais BloFin (${cfg.mode}) não configuradas.` };
  }

  const posRes = await fetchNormalizedBlofinPositions(instId, cfg);
  if (!posRes.ok) {
    return {
      ok: false,
      reason: `Não foi possível confirmar posições abertas na BloFin (${cfg.mode}): ${posRes.reason}`
    };
  }
  if (posRes.positions.length > 0) {
    const pairs = [...new Set(posRes.positions.map(p => p.instId))].join(', ');
    return {
      ok: false,
      openPositions: posRes.positions.length,
      reason: `Troca bloqueada: há ${posRes.positions.length} posição(ões) aberta(s) (${pairs}). Feche-as antes de mudar para ${normalized.toUpperCase()}.`
    };
  }

  const pendingRes = await getBlofinPendingOrders(instId);
  if (!pendingRes.ok) {
    return {
      ok: false,
      reason: `Não foi possível confirmar ordens pendentes na BloFin (${cfg.mode}): ${pendingRes.reason}`
    };
  }
  if (pendingRes.count > 0) {
    const pairs = [...new Set(pendingRes.orders.map(o => o.instId).filter(Boolean))].join(', ') || 'conta';
    return {
      ok: false,
      pendingOrders: pendingRes.count,
      reason: `Troca bloqueada: há ${pendingRes.count} ordem(ns) pendente(s) (${pairs}). Cancele-as antes de mudar para ${normalized.toUpperCase()}.`
    };
  }

  return { ok: true, mode: cfg.mode, marginMode: normalized, instId: instId || null };
}

export async function executeBlofinDcaOrder(signal, options = {}) {
  const dcaCfg = getDcaConfig();
  if (!dcaCfg.enabled) {
    return executeBlofinOrder(signal, options);
  }

  const cfg = blofinConfig();
  if (!cfg.enabled) {
    return { ok: false, reason: 'executor BloFin desabilitado no .env' };
  }
  if (!cfg.hasCredentials) {
    return { ok: false, reason: `credenciais BloFin ${cfg.mode} não configuradas` };
  }

  const rawSymbol = String(signal?.symbol || signal?.dataSymbol || '').toUpperCase();
  const instId = formatBlofinInstId(rawSymbol);
  const side = String(signal?.side || '').toUpperCase();
  if (!['LONG', 'SHORT'].includes(side)) {
    return { ok: false, reason: 'lado da ordem inválido; use LONG ou SHORT' };
  }
  const isLong = side === 'LONG';
  const entryPrice = Number(signal?.entry || signal?.t5?.price || 0);
  const stopLoss = Number(signal?.quickScalpStopReference || signal?.stop || 0);
  const takeProfit = Number(signal?.quickScalpTargetReference || signal?.tp1 || signal?.tp2 || 0);
  const atr = Number(signal?.atr || signal?.t5?.atr || 0);

  if (entryPrice <= 0) {
    return { ok: false, reason: 'preço de entrada inválido' };
  }

  await refreshBlofinInstruments();
  if (instrumentsCache.size > 0 && !instrumentsCache.has(instId)) {
    const reason = cfg.isDemo
      ? `Par ${instId} não está disponível na Sandbox DEMO da BloFin`
      : `Par ${instId} não encontrado nos instrumentos perpétuos da BloFin`;
    return { ok: false, instId, mode: cfg.mode, error: reason, reason };
  }

  const isStock = isEquitySymbol(rawSymbol);
  if (isStock && !cfg.stocksEnabled) {
    return { ok: false, reason: 'negociação de ações tokenizadas desativada em BLOFIN_STOCKS_ENABLED' };
  }

  const inst = instrumentsCache.get(instId) || {
    contractValue: isStock ? 0.01 : (instId.startsWith('BTC') ? 0.001 : 1),
    lotSize: 1,
    minSize: 1,
    tickSize: 0.01,
    maxLeverage: isStock ? 20 : 50
  };

  const accountBalance = await getBlofinFuturesBalance(cfg);
  if (!accountBalance.ok || !Number.isFinite(accountBalance.availableUsdt)) {
    return { ok: false, instId, reason: `saldo disponível não confirmado: ${accountBalance.message || 'consulta indisponível'}` };
  }

  const appliedLeverage = Math.min(cfg.leverage, inst.maxLeverage);
  const tradeKey = String(options.tradeKey || `${instId}:${side}:${Date.now()}`);
  const plan = planDcaLots({
    totalMarginUsdt: cfg.marginUsdt,
    leverage: appliedLeverage,
    entryPrice,
    side,
    atr,
    instrument: inst,
    availableUsdt: accountBalance.availableUsdt,
    marginReserveUsdt: cfg.marginReserveUsdt,
    config: dcaCfg,
    tradeKey
  });

  if (!plan.ok && plan.fallbackToNormal) {
    console.warn(`[blofin-dca] ${instId}: fallback para entrada normal — ${plan.reason}`);
    const fallbackRes = await executeBlofinOrder(signal, options);
    return {
      ...fallbackRes,
      dcaFallback: true,
      dcaFallbackReason: plan.reason
    };
  }

  const positionsResponse = await fetchNormalizedBlofinPositions(null, cfg);
  if (!positionsResponse.ok) {
    return { ok: false, instId, reason: 'não foi possível confirmar posições atuais da BloFin para DCA' };
  }
  const positionModeDetails = await getBlofinPositionModeDetails();
  const posMode = positionModeDetails.positionMode;
  if (!['net_mode', 'long_short_mode'].includes(posMode)) {
    return { ok: false, instId, reason: 'não foi possível confirmar o modo de posição da BloFin para DCA' };
  }
  const sameInst = positionsResponse.positions.filter(p => p.instId === instId);
  const conflict = posMode === 'net_mode'
    ? sameInst.length > 0
    : sameInst.some(p => p.side === side);
  if (conflict) {
    return { ok: false, instId, reason: `já existe posição ${posMode === 'net_mode' ? '' : `${side} `}aberta em ${instId}; DCA não enviado` };
  }
  if (positionsResponse.positions.length >= cfg.maxOpenPositions) {
    return { ok: false, instId, reason: `limite máximo de posições (${positionsResponse.positions.length}/${cfg.maxOpenPositions}) atingido na BloFin` };
  }

  const isNetMode = posMode === 'net_mode';
  const positionSide = isNetMode ? 'net' : (isLong ? 'long' : 'short');
  const orderSide = isLong ? 'buy' : 'sell';

  try {
    await blofinRequest('POST', '/api/v1/account/set-leverage', {
      instId,
      leverage: String(appliedLeverage),
      marginMode: cfg.marginMode,
      positionSide: isLong ? 'long' : 'short'
    });
  } catch {}

  // Lote 1 (40%, a mercado) — com checagem idempotente
  const lot1 = plan.lots[0];
  const prior1 = await findOrderByClientId(instId, lot1.clientOrderId);
  let res1;
  if (prior1.ok && prior1.order) {
    lot1.orderId = prior1.summary?.orderId || prior1.order.orderId || null;
    lot1.filledContracts = prior1.summary?.filledContracts || lot1.contracts;
    lot1.avgFillPrice = Number(prior1.order.averagePrice || lot1.price);
    lot1.status = lot1.filledContracts > 0 ? 'FILLED' : 'PENDING';
    res1 = { ok: true, alreadyExecuted: true, data: prior1.order };
  } else {
    const payload1 = {
      instId,
      marginMode: cfg.marginMode,
      side: orderSide,
      orderType: 'market',
      size: lot1.formattedSize,
      positionSide,
      clientOrderId: lot1.clientOrderId
    };
    res1 = await blofinRequest('POST', '/api/v1/trade/order', payload1);
    if (!responseBusinessOk(res1)) {
      return {
        ok: false,
        instId,
        mode: cfg.mode,
        dca: true,
        error: extractBlofinError(res1),
        reason: `Falha no Lote 1 (40%) do DCA: ${extractBlofinError(res1)}`
      };
    }
    const item1 = responseItem(res1);
    lot1.orderId = item1?.orderId || null;
    lot1.filledContracts = lot1.contracts;
    lot1.avgFillPrice = Number(item1?.averagePrice || lot1.price);
    lot1.status = 'FILLED';
  }

  let linkedPosition = null;
  for (const waitMs of [0, 350, 750, 1200]) {
    if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
    const afterOpen = await fetchNormalizedBlofinPositions(instId, cfg);
    if (afterOpen.ok) {
      const sameSide = afterOpen.positions.filter(p => p.side === side);
      if (sameSide.length === 1) {
        linkedPosition = sameSide[0];
        break;
      }
    }
  }
  if (linkedPosition?.avgPrice > 0) {
    lot1.avgFillPrice = linkedPosition.avgPrice;
  }

  // Proteção inicial global (TP/SL baseado no preço preenchido do Lote 1)
  const initialTpSl = recalculateDcaTpSl({
    side,
    avgEntryPrice: lot1.avgFillPrice || entryPrice,
    originalEntryPrice: entryPrice,
    originalTakeProfit: takeProfit,
    originalStopLoss: stopLoss,
    tickSize: inst.tickSize
  });

  let protectionConfirmed = false;
  let dcaTpslError = null;
  if (initialTpSl.takeProfit > 0 || initialTpSl.stopLoss > 0) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 600));
      const tpslRes = await updateBlofinTpSl(instId, {
        takeProfit: initialTpSl.takeProfit,
        stopLoss: initialTpSl.stopLoss,
        side,
        positionId: linkedPosition?.positionId || null
      });
      if (tpslRes.ok && initialTpSl.stopLoss > 0) {
        protectionConfirmed = true;
        dcaTpslError = null;
        break;
      }
      dcaTpslError = tpslRes.error || tpslRes.reason || 'sem detalhe';
      if (!tpslRes.noPosition && !tpslRes.retryable) break;
    }
  }

  if (initialTpSl.stopLoss > 0 && !protectionConfirmed) {
    const emergencyClose = await closeBlofinPosition(instId, {
      side,
      positionId: linkedPosition?.positionId || null,
      clientOrderId: stableRequestId('E', `${tradeKey}:${instId}:${side}`)
    });
    const detail = dcaTpslError ? ` (API: ${dcaTpslError})` : '';
    return {
      ok: false,
      instId,
      mode: cfg.mode,
      dca: true,
      emergencyClosed: Boolean(emergencyClose.ok),
      reason: `DCA Lote 1 aberto, mas não confirmou stop loss global${detail}; encerrado por segurança.`
    };
  }

  // Lotes 2 e 3 (30% / 30%, ordens limite idempotentes)
  const limitErrors = [];
  for (const idx of [1, 2]) {
    const lot = plan.lots[idx];
    const prior = await findOrderByClientId(instId, lot.clientOrderId);
    if (prior.ok && prior.order) {
      lot.orderId = prior.summary?.orderId || prior.order.orderId || null;
      lot.status = prior.summary?.filledContracts > 0 ? 'FILLED' : 'PLACED';
      if (prior.summary?.filledContracts > 0) {
        lot.filledContracts = prior.summary.filledContracts;
        lot.avgFillPrice = Number(prior.order.averagePrice || lot.price);
      }
      continue;
    }
    const payload = {
      instId,
      marginMode: cfg.marginMode,
      side: orderSide,
      orderType: 'limit',
      price: String(lot.price),
      size: lot.formattedSize,
      positionSide,
      clientOrderId: lot.clientOrderId
    };
    const res = await blofinRequest('POST', '/api/v1/trade/order', payload);
    if (responseBusinessOk(res)) {
      const item = responseItem(res);
      lot.orderId = item?.orderId || null;
      lot.status = 'PLACED';
    } else {
      lot.status = 'FAILED';
      limitErrors.push(`Lote ${lot.lotIndex}: ${extractBlofinError(res)}`);
    }
  }

  const savedPlan = registerDcaPlan({
    tradeKey,
    instId,
    side,
    positionId: linkedPosition?.positionId || null,
    mode: cfg.mode,
    effectiveMode: plan.effectiveMode,
    originalEntryPrice: entryPrice,
    originalTakeProfit: takeProfit,
    originalStopLoss: stopLoss,
    tickSize: inst.tickSize || 0,
    avgEntryPrice: lot1.avgFillPrice || entryPrice,
    lastTp: initialTpSl.takeProfit,
    lastSl: initialTpSl.stopLoss,
    lots: plan.lots,
    active: true,
    createdAt: Date.now()
  });

  blofinExecutionHistory.unshift({
    id: lot1.orderId || `DCA_${Date.now()}`,
    timestamp: Date.now(),
    instId,
    assetClass: isStock ? 'Stock' : 'Crypto',
    side,
    entryPrice: savedPlan.avgEntryPrice,
    stopLoss: initialTpSl.stopLoss,
    takeProfit: initialTpSl.takeProfit,
    contracts: plan.totalContracts,
    positionId: linkedPosition?.positionId || null,
    positionLinked: Boolean(linkedPosition),
    protectionConfirmed,
    notionalUsdt: plan.totalNotionalUsdt,
    marginUsdt: plan.totalMarginUsdt,
    leverage: appliedLeverage,
    mode: cfg.mode,
    score: Number(signal?.score || 0),
    aiConfidence: Number(signal?.ai?.confidence || 0),
    success: true,
    dca: true,
    error: limitErrors.length ? limitErrors.join(' | ') : null
  });
  if (blofinExecutionHistory.length > 50) blofinExecutionHistory.pop();

  return {
    ok: true,
    dca: true,
    dcaPlan: savedPlan,
    dcaLimitErrors: limitErrors,
    instId,
    mode: cfg.mode,
    isStock,
    contracts: lot1.contracts,
    totalPlannedContracts: plan.totalContracts,
    positionId: linkedPosition?.positionId || null,
    positionLinked: Boolean(linkedPosition),
    protectionConfirmed,
    notional: lot1.notionalUsdt,
    marginRequired: lot1.marginUsdt,
    entryPrice: savedPlan.avgEntryPrice,
    stopLoss: initialTpSl.stopLoss,
    takeProfit: initialTpSl.takeProfit
  };
}

export async function syncBlofinDcaPlans() {
  const activePlans = listActiveDcaPlans();
  if (!activePlans.length) return [];
  const cfg = blofinConfig();
  if (!cfg.enabled || !cfg.hasCredentials) return [];

  const events = [];
  const posRes = await fetchNormalizedBlofinPositions(null, cfg);
  if (!posRes.ok) return [];

  for (const plan of activePlans) {
    const pos = posRes.positions.find(p =>
      p.instId === plan.instId &&
      p.side === plan.side &&
      (!plan.positionId || !p.positionId || String(p.positionId) === String(plan.positionId))
    );

    if (!pos) {
      updateDcaPlan(plan.tradeKey, current => ({ ...current, active: false, closedAt: Date.now() }));
      events.push({ tradeKey: plan.tradeKey, instId: plan.instId, type: 'CLOSED' });
      continue;
    }

    let changed = false;
    const nextLots = plan.lots.map(l => ({ ...l }));
    for (const lot of nextLots) {
      if (lot.status !== 'PLACED') continue;
      const found = await findOrderByClientId(plan.instId, lot.clientOrderId);
      if (found.ok && found.summary?.filledContracts > 0) {
        lot.status = 'FILLED';
        lot.filledContracts = found.summary.filledContracts;
        lot.avgFillPrice = Number(found.order?.averagePrice || lot.price);
        changed = true;
      } else if (found.ok && found.summary?.rejected) {
        lot.status = 'CANCELLED';
      }
    }

    if (changed) {
      const avgPrice = pos.avgPrice > 0
        ? pos.avgPrice
        : computeAverageEntryPrice(nextLots);
      const recalc = recalculateDcaTpSl({
        side: plan.side,
        avgEntryPrice: avgPrice,
        originalEntryPrice: plan.originalEntryPrice,
        originalTakeProfit: plan.originalTakeProfit,
        originalStopLoss: plan.originalStopLoss,
        tickSize: plan.tickSize || 0
      });
      const tpSlRes = await updateBlofinTpSl(plan.instId, {
        takeProfit: recalc.takeProfit,
        stopLoss: recalc.stopLoss,
        side: plan.side,
        positionId: pos.positionId || plan.positionId || null
      });
      const allDone = nextLots.every(l => ['FILLED', 'CANCELLED', 'FAILED'].includes(l.status));
      updateDcaPlan(plan.tradeKey, current => ({
        ...current,
        positionId: pos.positionId || current.positionId,
        avgEntryPrice: avgPrice,
        lastTp: recalc.takeProfit,
        lastSl: recalc.stopLoss,
        lots: nextLots,
        active: !allDone
      }));
      events.push({
        tradeKey: plan.tradeKey,
        instId: plan.instId,
        type: 'RECALCULATED',
        avgPrice,
        takeProfit: recalc.takeProfit,
        stopLoss: recalc.stopLoss,
        ok: Boolean(tpSlRes.ok),
        error: tpSlRes.ok ? null : (tpSlRes.error || tpSlRes.reason || null)
      });
    }
  }
  return events;
}


async function fetchBlofinTickerPrice(instId, cfg) {
  try {
    const endpoint = `${cfg.apiUrl.replace(/\/$/, '')}/api/v1/market/tickers?instId=${encodeURIComponent(instId)}`;
    const res = await fetch(endpoint);
    const json = await res.json();
    const item = Array.isArray(json?.data) ? json.data.find(t => t.instId === instId) || json.data[0] : json?.data;
    const price = Number(item?.last || item?.markPrice || 0);
    return Number.isFinite(price) && price > 0 ? price : 0;
  } catch {
    return 0;
  }
}

export async function startBlofinGrid(symbol, overrides = {}) {
  const cfg = blofinConfig();
  if (!cfg.enabled || !cfg.hasCredentials) {
    return { ok: false, reason: 'executor BloFin desabilitado ou sem credenciais' };
  }
  const instId = formatBlofinInstId(symbol);
  const existing = getGridByInstId(instId);
  if (existing?.active) {
    return { ok: false, instId, reason: `Já existe um grid ativo em ${instId}. Use /grid stop ${instId.replace('-USDT', '')} antes de reiniciar.` };
  }

  await refreshBlofinInstruments();
  if (instrumentsCache.size > 0 && !instrumentsCache.has(instId)) {
    return {
      ok: false,
      instId,
      reason: cfg.isDemo
        ? `Par ${instId} não está disponível na BloFin DEMO.`
        : `Par ${instId} não encontrado nos perpétuos da BloFin.`
    };
  }
  const inst = instrumentsCache.get(instId) || { contractValue: 1, lotSize: 1, minSize: 1, tickSize: 0.0001, maxLeverage: 20 };

  const currentPrice = await fetchBlofinTickerPrice(instId, cfg);
  if (!(currentPrice > 0)) {
    return { ok: false, instId, reason: `Não foi possível obter o preço atual de ${instId} na BloFin.` };
  }

  const accountBalance = await getBlofinFuturesBalance(cfg);
  if (!accountBalance.ok || !Number.isFinite(accountBalance.availableUsdt)) {
    return { ok: false, instId, reason: `Saldo disponível não confirmado: ${accountBalance.message || 'indisponível'}` };
  }

  const settings = getGridSettings();
  const d = settings.defaults;
  const marginUsdt = overrides.marginUsdt ?? d.marginUsdt;
  const leverage = Math.min(inst.maxLeverage || 20, overrides.leverage ?? d.leverage);
  const levels = overrides.levels ?? d.levels;
  const rangePct = overrides.rangePct ?? d.rangePct;
  const stopBufferPct = overrides.stopBufferPct ?? d.stopBufferPct;

  const built = buildGridPlan({
    instId,
    currentPrice,
    marginUsdt,
    leverage,
    levels,
    rangePct,
    stopBufferPct,
    instrument: inst,
    availableUsdt: accountBalance.availableUsdt
  });
  if (!built.ok) return { ok: false, instId, reason: built.reason };

  const { positionMode } = await getBlofinPositionModeDetails();
  if (!['net_mode', 'long_short_mode'].includes(positionMode)) {
    return { ok: false, instId, reason: 'Não foi possível confirmar o modo de posição da BloFin.' };
  }
  const isNetMode = positionMode === 'net_mode';
  const gridMarginMode = 'isolated';

  try {
    await blofinRequest('POST', '/api/v1/account/set-leverage', {
      instId,
      leverage: String(leverage),
      marginMode: gridMarginMode,
      positionSide: isNetMode ? 'net' : 'long'
    });
    if (!isNetMode) {
      await blofinRequest('POST', '/api/v1/account/set-leverage', {
        instId,
        leverage: String(leverage),
        marginMode: gridMarginMode,
        positionSide: 'short'
      });
    }
  } catch {}

  const plan = { ...built.plan, marginMode: gridMarginMode, positionMode, mode: cfg.mode };
  let placedCount = 0;
  const errors = [];

  for (const ord of plan.orders) {
    const positionSide = isNetMode ? 'net' : (ord.side === 'buy' ? 'long' : 'short');
    const payload = {
      instId,
      marginMode: gridMarginMode,
      side: ord.side,
      orderType: 'limit',
      price: String(ord.price),
      size: ord.formattedSize,
      positionSide,
      clientOrderId: ord.clientOrderId
    };
    const res = await blofinRequest('POST', '/api/v1/trade/order', payload);
    if (responseBusinessOk(res)) {
      const item = responseItem(res);
      ord.orderId = item?.orderId || null;
      ord.status = 'PLACED';
      placedCount++;
    } else {
      ord.status = 'FAILED';
      errors.push(`${ord.side}@${ord.price}: ${extractBlofinError(res)}`);
    }
  }

  if (placedCount === 0) {
    return { ok: false, instId, reason: `Nenhuma ordem do grid foi aceita pela BloFin. ${errors[0] || ''}` };
  }

  upsertGrid(plan);
  setGridEnabled(true);

  return {
    ok: true,
    instId,
    mode: cfg.mode,
    placedCount,
    totalOrders: plan.orders.length,
    errors,
    plan
  };
}

export async function stopBlofinGrid(symbol, reason = 'manual') {
  const instId = formatBlofinInstId(symbol);
  const grid = getGridByInstId(instId);
  if (!grid || !grid.active) {
    return { ok: false, instId, reason: `Nenhum grid ativo encontrado para ${instId}.` };
  }

  let cancelled = 0;
  const cancelErrors = [];
  for (const ord of grid.orders || []) {
    if (ord.status !== 'PLACED') continue;
    const cancelPayload = { instId };
    if (ord.orderId) cancelPayload.orderId = String(ord.orderId);
    else if (ord.clientOrderId) cancelPayload.clientOrderId = String(ord.clientOrderId);
    const res = await blofinRequest('POST', '/api/v1/trade/cancel-order', cancelPayload);
    if (responseBusinessOk(res)) {
      ord.status = 'CANCELLED';
      cancelled++;
    } else {
      cancelErrors.push(extractBlofinError(res));
    }
  }

  markGridStopped(instId, reason);
  return { ok: true, instId, cancelled, cancelErrors };
}

export async function stopAllBlofinGrids(reason = 'stopall') {
  const active = listActiveGrids();
  const results = [];
  for (const g of active) {
    results.push(await stopBlofinGrid(g.instId, reason));
  }
  return results;
}

export async function syncBlofinGrids() {
  const st = getGridSettings();
  if (!st.enabled) return [];
  const active = listActiveGrids();
  if (!active.length) return [];
  const cfg = blofinConfig();
  if (!cfg.enabled || !cfg.hasCredentials) return [];

  const events = [];
  for (const grid of active) {
    const price = await fetchBlofinTickerPrice(grid.instId, cfg);
    if (price > 0 && (price <= grid.stopLow || price >= grid.stopHigh)) {
      const stopped = await stopBlofinGrid(grid.instId, `stop_global_${price}`);
      events.push({
        type: 'STOP_GLOBAL',
        instId: grid.instId,
        price,
        stopLow: grid.stopLow,
        stopHigh: grid.stopHigh,
        cancelled: stopped.cancelled || 0
      });
      continue;
    }

    const isNetMode = grid.positionMode === 'net_mode';
    let modified = false;

    for (const ord of grid.orders || []) {
      if (ord.status !== 'PLACED') continue;
      const found = await findOrderByClientId(grid.instId, ord.clientOrderId);
      if (!found.ok || !found.summary) continue;
      if (found.summary.filledContracts > 0) {
        ord.status = 'FILLED';
        modified = true;

        const targetIndex = ord.side === 'buy' ? ord.levelIndex + 1 : ord.levelIndex - 1;
        const targetLevel = (grid.gridLevels || []).find(l => l.index === targetIndex);
        if (targetLevel) {
          const nextSide = ord.side === 'buy' ? 'sell' : 'buy';
          const nextCycle = (ord.cycle || 0) + 1;
          const nextClientId = stableGridClientOrderId(grid.instId, grid.gridId, targetLevel.index, nextSide, nextCycle);
          const alreadyExists = (grid.orders || []).some(o => o.clientOrderId === nextClientId);
          if (!alreadyExists) {
            const payload = {
              instId: grid.instId,
              marginMode: grid.marginMode || 'isolated',
              side: nextSide,
              orderType: 'limit',
              price: String(targetLevel.price),
              size: formatGridContractSize(ord.contracts, grid.lotSize || 1),
              positionSide: isNetMode ? 'net' : (nextSide === 'buy' ? 'long' : 'short'),
              clientOrderId: nextClientId
            };
            const placed = await blofinRequest('POST', '/api/v1/trade/order', payload);
            const item = responseItem(placed);
            grid.orders.push({
              levelIndex: targetLevel.index,
              price: targetLevel.price,
              side: nextSide,
              contracts: ord.contracts,
              formattedSize: ord.formattedSize,
              cycle: nextCycle,
              clientOrderId: nextClientId,
              orderId: item?.orderId || null,
              status: responseBusinessOk(placed) ? 'PLACED' : 'FAILED'
            });
            if (nextSide === 'buy') grid.completedCycles = (grid.completedCycles || 0) + 1;
            events.push({
              type: 'CYCLE',
              instId: grid.instId,
              filledSide: ord.side,
              filledPrice: ord.price,
              nextSide,
              nextPrice: targetLevel.price,
              completedCycles: grid.completedCycles || 0
            });
          }
        }
      } else if (found.summary.rejected) {
        ord.status = 'CANCELLED';
        modified = true;
      }
    }

    if (modified) upsertGrid(grid);
  }
  return events;
}
