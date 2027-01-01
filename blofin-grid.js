// ==============================================================
// BLOFIN FUTURES GRID — MULTI-PAR (ISOLADO, DESLIGADO POR PADRÃO)
// Permite ligar/parar grids simultâneos por moeda via Telegram:
//   /grid SUI
//   /grid SOL 20 3 8 3
//   /grid stop SUI
//   /grid stopall
//   /grid status
// Idempotente: clientOrderId determinístico por par + gridId + nível + ciclo
// ==============================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getBlofinRuntimeStatePath } from './blofin-runtime.js';

let cachedState = null;
let cachedPath = null;

function gridStatePath() {
  if (process.env.BLOFIN_GRID_STATE_PATH) {
    return path.resolve(process.env.BLOFIN_GRID_STATE_PATH);
  }
  const baseDir = path.dirname(getBlofinRuntimeStatePath());
  return path.join(baseDir, 'blofin-grid-state.json');
}

export function getGridStatePath() {
  return gridStatePath();
}

function envNum(name, fallback, min, max) {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function defaultState() {
  return {
    enabled: String(process.env.BLOFIN_GRID_ENABLED || 'false').toLowerCase() === 'true',
    defaults: {
      marginUsdt: envNum('BLOFIN_GRID_MARGIN_USDT', 12, 1, 10000),
      leverage: Math.trunc(envNum('BLOFIN_GRID_LEVERAGE', 3, 1, 20)),
      levels: Math.trunc(envNum('BLOFIN_GRID_LEVELS', 6, 2, 40)),
      rangePct: envNum('BLOFIN_GRID_RANGE_PCT', 2.0, 0.5, 25),
      stopBufferPct: envNum('BLOFIN_GRID_STOP_BUFFER_PCT', 1.5, 0.3, 20)
    },
    grids: {}
  };
}

function loadState() {
  const file = gridStatePath();
  if (cachedState && cachedPath === file) return cachedState;
  cachedPath = file;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const base = defaultState();
    cachedState = {
      enabled: typeof parsed?.enabled === 'boolean' ? parsed.enabled : base.enabled,
      defaults: { ...base.defaults, ...(parsed?.defaults || {}) },
      grids: parsed?.grids && typeof parsed.grids === 'object' ? parsed.grids : {}
    };
  } catch {
    cachedState = defaultState();
  }
  return cachedState;
}

function saveState(next) {
  const file = gridStatePath();
  cachedPath = file;
  cachedState = next;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      reason: `sem permissao para salvar grid em ${file} (${err?.code || err?.message}). Use /tmp/... no Render Free ou monte um Disk em /var/data.`
    };
  }
}

function decimalPlaces(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const text = String(n).toLowerCase();
  if (!text.includes('e')) return (text.split('.')[1] || '').length;
  const [mantissa, expText] = text.split('e');
  const exp = Number(expText || 0);
  const frac = (mantissa.split('.')[1] || '').length;
  return Math.max(0, frac - exp);
}

function roundPriceToTick(price, tickSize) {
  const p = Number(price);
  const tick = Number(tickSize);
  if (!Number.isFinite(p) || p <= 0) return 0;
  if (!Number.isFinite(tick) || tick <= 0) return Number(p.toFixed(6));
  const dec = Math.min(12, decimalPlaces(tick));
  return Number((Math.round(p / tick) * tick).toFixed(dec));
}

function roundContractsDown(rawContracts, lotSize, minSize) {
  const raw = Number(rawContracts);
  const lot = Number(lotSize) > 0 ? Number(lotSize) : 1;
  const minimum = Number(minSize) > 0 ? Number(minSize) : lot;
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  const precision = Math.min(12, decimalPlaces(lot));
  const rounded = Math.floor((raw + lot * 1e-10) / lot) * lot;
  const normalized = Number(rounded.toFixed(precision + 2));
  return normalized >= minimum ? normalized : 0;
}

export function formatGridContractSize(contracts, lotSize) {
  const dec = decimalPlaces(lotSize || 1);
  return dec > 0 ? Number(contracts).toFixed(dec) : String(Math.floor(contracts));
}

export function stableGridClientOrderId(instId, gridId, levelIndex, side, cycle = 0) {
  const s = side === 'buy' ? 'B' : 'S';
  const hash = crypto
    .createHash('sha256')
    .update(`${instId}:${gridId}:L${levelIndex}:${s}:C${cycle}`)
    .digest('hex')
    .slice(0, 28);
  return `G${s}${hash}`.slice(0, 32);
}

export function getGridSettings() {
  const st = loadState();
  return {
    enabled: st.enabled,
    defaults: { ...st.defaults },
    activeCount: Object.values(st.grids).filter(g => g.active).length
  };
}

export function setGridEnabled(enabled) {
  const st = loadState();
  const next = { ...st, enabled: Boolean(enabled) };
  const saved = saveState(next);
  return { ...saved, enabled: next.enabled };
}

export function getGridByInstId(instId) {
  const st = loadState();
  return st.grids[instId] || null;
}

export function listActiveGrids() {
  const st = loadState();
  return Object.values(st.grids).filter(g => g.active);
}

export function upsertGrid(grid) {
  const st = loadState();
  const next = {
    ...st,
    grids: {
      ...st.grids,
      [grid.instId]: { ...grid, updatedAt: Date.now() }
    }
  };
  saveState(next);
  return next.grids[grid.instId];
}

export function markGridStopped(instId, reason = 'manual') {
  const st = loadState();
  const cur = st.grids[instId];
  if (!cur) return null;
  const updated = { ...cur, active: false, stoppedAt: Date.now(), stopReason: reason };
  const next = { ...st, grids: { ...st.grids, [instId]: updated } };
  saveState(next);
  return updated;
}

export function buildGridPlan({
  instId,
  currentPrice,
  marginUsdt,
  leverage,
  levels,
  rangePct,
  stopBufferPct = 1.5,
  instrument = {},
  availableUsdt = Infinity
}) {
  const price = Number(currentPrice || 0);
  const lev = Math.max(1, Math.min(20, Math.trunc(Number(leverage || 3))));
  const totalLevels = Math.max(2, Math.min(40, Math.trunc(Number(levels || 6))));
  const pct = Math.max(0.5, Math.min(25, Number(rangePct || 2.0)));
  const margin = Math.max(1, Number(marginUsdt || 12));
  if (!(price > 0)) return { ok: false, reason: 'preço atual inválido para montar o grid' };

  const contractVal = Number(instrument?.contractValue) > 0 ? Number(instrument.contractValue) : 1;
  const lotSize = Number(instrument?.lotSize) > 0 ? Number(instrument.lotSize) : 1;
  const minSize = Number(instrument?.minSize) > 0 ? Number(instrument.minSize) : lotSize;
  const tickSize = Number(instrument?.tickSize) > 0 ? Number(instrument.tickSize) : 0;

  const lowerPrice = roundPriceToTick(price * (1 - pct / 100), tickSize);
  const upperPrice = roundPriceToTick(price * (1 + pct / 100), tickSize);
  const stopLow = roundPriceToTick(lowerPrice * (1 - stopBufferPct / 100), tickSize);
  const stopHigh = roundPriceToTick(upperPrice * (1 + stopBufferPct / 100), tickSize);

  const stepSize = (upperPrice - lowerPrice) / totalLevels;
  const stepPct = (stepSize / price) * 100;
  if (!(stepSize > 0)) return { ok: false, reason: 'faixa de preço inválida após arredondar tickSize' };

  const gridId = `GRD${Date.now().toString(36).toUpperCase()}`;
  const perLevelMargin = margin / totalLevels;
  const perLevelNotional = perLevelMargin * lev;

  const gridLevels = [];
  for (let i = 0; i <= totalLevels; i++) {
    const levelPrice = roundPriceToTick(lowerPrice + stepSize * i, tickSize);
    gridLevels.push({ index: i, price: levelPrice });
  }

  // Cria ordens iniciais abaixo do preço (buy) e acima do preço (sell)
  const orders = [];
  let minCheckFailed = null;
  let totalRequiredMargin = 0;

  for (const lv of gridLevels) {
    // Pula o degrau colado ao preço atual (< 0.15%) para evitar execução imediata indesejada
    if (Math.abs(lv.price - price) / price < 0.0015) continue;
    const side = lv.price < price ? 'buy' : 'sell';
    const rawContracts = perLevelNotional / (lv.price * contractVal);
    const contracts = roundContractsDown(rawContracts, lotSize, minSize);
    if (!(contracts > 0)) {
      const minMarginNeeded = ((minSize * contractVal * lv.price) / lev) * totalLevels;
      minCheckFailed = `Degrau ${lv.price} gerou ${rawContracts.toFixed(6)} contratos (mínimo BloFin: ${minSize}). Margem sugerida para ${totalLevels} níveis: ~${minMarginNeeded.toFixed(2)} USDT.`;
      break;
    }
    totalRequiredMargin += (contracts * contractVal * lv.price) / lev;
    orders.push({
      levelIndex: lv.index,
      price: lv.price,
      side,
      contracts,
      formattedSize: formatGridContractSize(contracts, lotSize),
      cycle: 0,
      clientOrderId: stableGridClientOrderId(instId, gridId, lv.index, side, 0),
      orderId: null,
      status: 'PENDING'
    });
  }

  if (minCheckFailed) return { ok: false, reason: minCheckFailed };
  if (orders.length < 2) return { ok: false, reason: 'não foi possível gerar ao menos 2 ordens (1 compra e 1 venda)' };

  if (Number.isFinite(availableUsdt) && availableUsdt + 1e-9 < totalRequiredMargin) {
    return {
      ok: false,
      reason: `saldo disponível ${availableUsdt.toFixed(2)} USDT insuficiente para a margem do grid (${totalRequiredMargin.toFixed(2)} USDT).`
    };
  }

  return {
    ok: true,
    plan: {
      gridId,
      instId,
      active: true,
      anchorPrice: price,
      lowerPrice,
      upperPrice,
      stopLow,
      stopHigh,
      stepPct: Number(stepPct.toFixed(2)),
      marginUsdt: margin,
      leverage: lev,
      levels: totalLevels,
      rangePct: pct,
      stopBufferPct,
      lotSize,
      tickSize,
      gridLevels,
      orders,
      completedCycles: 0,
      createdAt: Date.now()
    }
  };
}

export function formatGridStatusText() {
  const st = loadState();
  const active = Object.values(st.grids).filter(g => g.active);
  const d = st.defaults;

  const lines = [
    '<b>BLOFIN FUTURES GRID (MULTI-PAR)</b>',
    `Sync automático: <b>${st.enabled ? 'ON' : 'OFF'}</b> · Ativos: <b>${active.length}</b>`,
    `Padrão: margem <b>${d.marginUsdt.toFixed(2)} USDT</b> · <b>${d.leverage}x</b> · <b>${d.levels} níveis</b> · faixa <b>±${d.rangePct}%</b>`,
    ''
  ];

  if (!active.length) {
    lines.push('<i>Nenhum grid ativo no momento.</i>');
  } else {
    for (const g of active) {
      const placed = (g.orders || []).filter(o => o.status === 'PLACED').length;
      lines.push(
        `• <b>${g.instId}</b> · ${g.leverage}x · faixa <code>${g.lowerPrice} – ${g.upperPrice}</code> (passo ~${g.stepPct}%) · ordens vivas: ${placed} · ciclos: ${g.completedCycles || 0}`
      );
    }
  }

  lines.push(
    '',
    '<i>Comandos:</i>',
    '<code>/grid SUI</code> — inicia grid com padrão',
    '<code>/grid SOL 20 3 8 3</code> — moeda, margem, alav, níveis, ±%',
    '<code>/grid stop SUI</code> — cancela ordens e para o grid',
    '<code>/grid stopall</code> — para todos os grids',
    '<code>/grid on</code> / <code>/grid off</code> — liga/desliga sync'
  );
  return lines.join('\n');
}
