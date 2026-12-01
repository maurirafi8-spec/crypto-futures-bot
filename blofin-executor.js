// ==============================================================
// BLOFIN EXECUTOR V1.4 — MARGIN-AWARE + HEDGE-SAFE
// Suporte nativo a Modo Demo (Sandbox) e Conta Real na BloFin
// Suporta: Criptomoedas (BTC, ETH, SOL, SUI, etc.) e Ações (TSLA, NVDA, AAPL, etc.)
// ==============================================================

import crypto from 'node:crypto';

export const BLOFIN_EXECUTOR_VERSION = 'V1.4 Margin-Aware + Hedge-Safe';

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

export function blofinConfig() {
  const isDemo = boolEnv('BLOFIN_DEMO', true);
  // Limpa aspas ou espaços acidentais colados no Render
  const clean = v => String(v || '').trim().replace(/^["']|["']$/g, '').trim();
  const apiKey = clean(process.env.BLOFIN_API_KEY);
  const secretKey = clean(process.env.BLOFIN_SECRET_KEY);
  const passphrase = clean(process.env.BLOFIN_PASSPHRASE);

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
    leverage: Math.trunc(numEnv('BLOFIN_LEVERAGE', 5, 1, 50)),
    marginUsdt: numEnv('BLOFIN_MARGIN_USDT', 12, 1, 10000),
    marginReserveUsdt: numEnv('BLOFIN_MARGIN_RESERVE_USDT', 0.50, 0, 1000),
    marginMode: String(process.env.BLOFIN_MARGIN_MODE || 'cross').toLowerCase(),
    maxOpenPositions: Math.trunc(numEnv('BLOFIN_MAX_OPEN_POSITIONS', 4, 1, 20)),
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
    const subCode = firstItem?.sCode != null ? String(firstItem.sCode) : null;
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
let lastPositionModeFetch = 0;

export async function getBlofinPositionMode() {
  const now = Date.now();
  if (cachedPositionMode && now - lastPositionModeFetch < 5 * 60 * 1000) {
    return cachedPositionMode;
  }
  const cfg = blofinConfig();
  if (!cfg.hasCredentials) return 'long_short_mode';
  try {
    const res = await blofinRequest('GET', '/api/v1/account/position-mode');
    if (res.ok && res.data?.positionMode) {
      cachedPositionMode = res.data.positionMode;
      lastPositionModeFetch = now;
      console.log(`[blofin] Modo de Posição detectado da conta: ${cachedPositionMode}`);
      return cachedPositionMode;
    }
  } catch (e) {
    console.warn('[blofin] Aviso ao consultar position-mode:', e?.message || e);
  }
  return cachedPositionMode || 'long_short_mode';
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
  const availablePositionsRaw = Number(p?.availablePositions);

  return {
    instId: p.instId,
    positionId: p.positionId || null,
    positionSide: rawPositionSide,
    side,
    contracts,
    availableContracts: Number.isFinite(availablePositionsRaw)
      ? Math.max(0, availablePositionsRaw)
      : contracts,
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

export function roundContractsDown(rawContracts, lotSize, minSize) {
  const raw = Number(rawContracts);
  const lot = Number(lotSize) > 0 ? Number(lotSize) : 1;
  const minimum = Number(minSize) > 0 ? Number(minSize) : lot;
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  const precision = (String(lot).split('.')[1] || '').length;
  const rounded = Math.floor((raw + 1e-12) / lot) * lot;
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
      message: 'Chaves BLOFIN_API_KEY, BLOFIN_SECRET_KEY e BLOFIN_PASSPHRASE ainda não configuradas no Render.'
    };
  }

  let account = await getBlofinFuturesBalance(cfg);

  // Detecta se a chave pertence ao ambiente oposto sem enviar ordens.
  if (!account.ok && cfg.isDemo) {
    const liveCfg = { ...cfg, isDemo: false, mode: 'LIVE', apiUrl: LIVE_API_URL };
    const liveAccount = await getBlofinFuturesBalance(liveCfg);
    if (liveAccount.ok) {
      return {
        ok: false,
        configured: true,
        mode: cfg.mode,
        message: '⚡ DETECTADO: Sua chave API foi criada na conta REAL (Live), não na Sandbox Demo! Mude no Render: BLOFIN_DEMO=false'
      };
    }
  }

  if (!account.ok && !cfg.isDemo) {
    const demoCfg = { ...cfg, isDemo: true, mode: 'DEMO', apiUrl: DEMO_API_URL };
    const demoAccount = await getBlofinFuturesBalance(demoCfg);
    if (demoAccount.ok) {
      return {
        ok: false,
        configured: true,
        mode: cfg.mode,
        message: '⚡ DETECTADO: Sua chave API é da Sandbox DEMO! Mude no Render: BLOFIN_DEMO=true'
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

export async function getBlofinPositions(instId = null) {
  const cfg = blofinConfig();
  if (!cfg.hasCredentials) return [];

  const path = instId
    ? `/api/v1/account/positions?instId=${encodeURIComponent(instId)}`
    : '/api/v1/account/positions';

  const res = await blofinRequest('GET', path);
  if (!res.ok || !Array.isArray(res.data)) return [];

  return res.data
    .map(p => normalizeBlofinPosition(p, cfg.leverage))
    .filter(Boolean);
}

export const blofinExecutionHistory = [];

export async function executeBlofinOrder(signal, options = {}) {
  const cfg = blofinConfig();

  if (!cfg.enabled) {
    return { ok: false, reason: 'executor BloFin desabilitado no .env' };
  }

  if (!cfg.hasCredentials) {
    return { ok: false, reason: 'chaves BLOFIN_API_KEY não configuradas' };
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
    maxLeverage: isStock ? 20 : 50
  };

  const side = String(signal?.side || '').toUpperCase();
  const isLong = side === 'LONG';
  const orderSide = isLong ? 'buy' : 'sell';

  const entryPrice = Number(signal?.entry || signal?.t5?.price || 0);
  const stopLoss = Number(signal?.quickScalpStopReference || signal?.stop || 0);
  const takeProfit = Number(signal?.quickScalpTargetReference || signal?.tp1 || signal?.tp2 || 0);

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

  const posMode = await getBlofinPositionMode();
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

  // Se a ordem a mercado abriu mas sem TP/SL embutido, anexa TP/SL via endpoint dedicado /api/v1/trade/order-tpsl
  if (res.ok && !placedWithTpSl && (takeProfit > 0 || stopLoss > 0)) {
    try {
      const tpslPayload = {
        instId,
        marginMode: cfg.marginMode,
        side: isLong ? 'sell' : 'buy', // Lado de encerramento da posição
        size: '-1' // Protege a posição inteira
      };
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
      if (tpslRes.ok) {
        console.log(`[blofin] TP/SL anexado com sucesso via order-tpsl para ${instId} (TP: ${takeProfit}, SL: ${stopLoss})`);
      } else {
        console.warn('[blofin] order-tpsl aviso:', extractBlofinError(tpslRes));
      }
    } catch (e) {
      console.warn('[blofin] Falha ao enviar TP/SL pós-ordem:', e?.message || e);
    }
  }

  const detailedError = res.ok ? null : extractBlofinError(res);

  const orderData = Array.isArray(res.data) ? res.data[0] : res.data;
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
    notionalUsdt: Number(actualNotional.toFixed(2)),
    requestedNotionalUsdt: Number(notional.toFixed(2)),
    marginUsdt: Number(requiredMargin.toFixed(4)),
    sizedDown,
    leverage: appliedLeverage,
    mode: cfg.mode,
    score: Number(signal?.score || 0),
    aiConfidence: Number(signal?.ai?.confidence || 0),
    success: res.ok,
    error: detailedError
  };

  blofinExecutionHistory.unshift(executionRecord);
  if (blofinExecutionHistory.length > 50) blofinExecutionHistory.pop();

  return {
    ok: res.ok,
    instId,
    mode: cfg.mode,
    isStock,
    contracts,
    notional: executionRecord.notionalUsdt,
    marginRequired: executionRecord.marginUsdt,
    requestedNotional: executionRecord.requestedNotionalUsdt,
    sizedDown: executionRecord.sizedDown,
    entryPrice,
    stopLoss,
    takeProfit,
    response: res.data,
    error: detailedError,
    reason: detailedError
  };
}

export async function closeBlofinPosition(instId) {
  const cfg = blofinConfig();
  const positions = await getBlofinPositions(instId);
  const pos = positions.find(p => p.instId === instId);

  if (!pos || pos.contracts <= 0) {
    return { ok: false, mode: cfg.mode, reason: `nenhuma posição aberta para ${instId}` };
  }

  const closeSide = pos.side === 'LONG' ? 'sell' : 'buy';
  const posSide = pos.positionSide || (pos.side === 'LONG' ? 'long' : 'short');

  const closePayload = {
    instId,
    marginMode: pos.marginMode || 'cross',
    positionSide: posSide,
    side: closeSide,
    orderType: 'market',
    size: String(pos.availableContracts > 0 ? pos.availableContracts : pos.contracts)
  };
  if (pos.positionId) closePayload.positionId = String(pos.positionId);

  let res = await blofinRequest('POST', '/api/v1/trade/order', closePayload);

  if (!res.ok) {
    const closeError = `${res?.code || ''} ${res?.msg || ''}`.toLowerCase();
    const safeModeRetry =
      res?.code !== 'NETWORK_ERROR' &&
      Number(res?.status || 0) < 500 &&
      !/insufficient margin|insufficient balance|timeout|network|socket/.test(closeError) &&
      /positionside|position side|position mode|hedge mode|net mode/.test(closeError);
    if (safeModeRetry) {
      closePayload.positionSide = closePayload.positionSide === 'net'
        ? (pos.side === 'LONG' ? 'long' : 'short')
        : 'net';
      res = await blofinRequest('POST', '/api/v1/trade/order', closePayload);
    }
  }

  const detailedError = res.ok ? null : extractBlofinError(res);

  return {
    ok: res.ok,
    mode: cfg.mode,
    instId,
    contracts: pos.contracts,
    side: closeSide,
    response: res.data,
    error: detailedError,
    reason: detailedError
  };
}

export async function updateBlofinTpSl(instId, { takeProfit = 0, stopLoss = 0, side = 'LONG' } = {}) {
  const cfg = blofinConfig();
  if (!cfg.enabled || !cfg.hasCredentials) {
    return { ok: false, reason: 'executor BloFin desabilitado ou sem credenciais' };
  }

  const isLong = String(side || '').toUpperCase() === 'LONG';
  const closeSide = isLong ? 'sell' : 'buy';
  const posMode = await getBlofinPositionMode();
  const isNetMode = posMode === 'net_mode';
  const positionSide = isNetMode ? 'net' : (isLong ? 'long' : 'short');

  const payload = {
    instId,
    marginMode: cfg.marginMode,
    side: closeSide,
    positionSide,
    size: '-1' // Protege a posição inteira
  };

  if (takeProfit > 0) {
    payload.tpTriggerPrice = String(takeProfit);
    payload.tpOrderPrice = '-1';
  }
  if (stopLoss > 0) {
    payload.slTriggerPrice = String(stopLoss);
    payload.slOrderPrice = '-1';
  }

  let res = await blofinRequest('POST', '/api/v1/trade/order-tpsl', payload);
  if (!res.ok) {
    payload.positionSide = positionSide === 'net' ? (isLong ? 'long' : 'short') : 'net';
    res = await blofinRequest('POST', '/api/v1/trade/order-tpsl', payload);
  }

  const detailedError = res.ok ? null : extractBlofinError(res);
  return {
    ok: res.ok,
    instId,
    stopLoss,
    takeProfit,
    error: detailedError,
    reason: detailedError
  };
}