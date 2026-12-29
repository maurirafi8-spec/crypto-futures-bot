// ==============================================================
// BLOFIN DCA MODULE — ESCALONADO EM 3 LOTES (40% / 30% / 30%)
// Isolado, desligado por padrão (feature flag BLOFIN_DCA_ENABLED)
// Idempotente: clientOrderId determinístico por tradeKey + lote
// ==============================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getBlofinRuntimeSettings, getBlofinRuntimeStatePath } from './blofin-runtime.js';

export const DCA_WEIGHTS = Object.freeze([0.40, 0.30, 0.30]);

let cachedPlans = null;
let cachedPlansPath = null;

function dcaStatePath() {
  if (process.env.BLOFIN_DCA_STATE_PATH) {
    return path.resolve(process.env.BLOFIN_DCA_STATE_PATH);
  }
  const baseDir = path.dirname(getBlofinRuntimeStatePath());
  return path.join(baseDir, 'blofin-dca-state.json');
}

export function getDcaStatePath() {
  return dcaStatePath();
}

function loadPlans() {
  const file = dcaStatePath();
  if (cachedPlans && cachedPlansPath === file) return cachedPlans;
  cachedPlansPath = file;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    cachedPlans = Array.isArray(parsed?.plans) ? parsed.plans : [];
  } catch {
    cachedPlans = [];
  }
  return cachedPlans;
}

function persistPlans(plans) {
  const file = dcaStatePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const trimmed = plans.slice(0, 100);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ plans: trimmed }, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
  cachedPlansPath = file;
  cachedPlans = trimmed;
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

export function roundPriceToTick(price, tickSize) {
  const p = Number(price);
  const tick = Number(tickSize);
  if (!Number.isFinite(p) || p <= 0) return 0;
  if (!Number.isFinite(tick) || tick <= 0) return Number(p.toFixed(6));
  const decimals = Math.min(12, decimalPlaces(tick));
  const snapped = Math.round(p / tick) * tick;
  return Number(snapped.toFixed(decimals));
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

function formatContractSize(contracts, lotSize) {
  const decimals = decimalPlaces(lotSize || 1);
  return decimals > 0 ? Number(contracts).toFixed(decimals) : String(Math.floor(contracts));
}

export function stableDcaClientOrderId(tradeKey, lotIndex) {
  const hash = crypto
    .createHash('sha256')
    .update(`${String(tradeKey || 'dca')}:lot${lotIndex}`)
    .digest('hex')
    .slice(0, 29);
  return `D${lotIndex}${hash}`.slice(0, 32);
}

export function getDcaConfig(runtimeOverride = null) {
  const rt = runtimeOverride || getBlofinRuntimeSettings();
  const mode = rt.dcaMode === 'atr' ? 'atr' : 'pct';
  return {
    enabled: Boolean(rt.dcaEnabled),
    mode,
    weights: [...DCA_WEIGHTS],
    stepPct1: Number(rt.dcaStepPct1 || 0.6),
    stepPct2: Math.max(Number(rt.dcaStepPct1 || 0.6) + 0.05, Number(rt.dcaStepPct2 || 1.2)),
    stepAtr1: Number(rt.dcaStepAtr1 || 0.5),
    stepAtr2: Math.max(Number(rt.dcaStepAtr1 || 0.5) + 0.1, Number(rt.dcaStepAtr2 || 1.0))
  };
}

export function computeDcaLotPrices({ side, entryPrice, atr = 0, config = null, tickSize = 0 }) {
  const cfg = config || getDcaConfig();
  const isLong = String(side || '').toUpperCase() === 'LONG';
  const entry = Number(entryPrice || 0);
  const dir = isLong ? -1 : 1;

  const useAtr = cfg.mode === 'atr' && Number(atr) > 0;
  const offset1 = useAtr
    ? Number(atr) * cfg.stepAtr1
    : entry * (cfg.stepPct1 / 100);
  const offset2 = useAtr
    ? Number(atr) * cfg.stepAtr2
    : entry * (cfg.stepPct2 / 100);

  const lot1 = roundPriceToTick(entry, tickSize);
  const lot2 = roundPriceToTick(entry + dir * offset1, tickSize);
  const lot3 = roundPriceToTick(entry + dir * offset2, tickSize);

  return {
    effectiveMode: useAtr ? 'atr' : 'pct',
    prices: [lot1, lot2, lot3],
    offsets: [0, offset1, offset2]
  };
}

export function planDcaLots({
  totalMarginUsdt,
  leverage,
  entryPrice,
  side,
  atr = 0,
  instrument = {},
  availableUsdt = Infinity,
  marginReserveUsdt = 0.5,
  config = null,
  tradeKey = null
}) {
  const cfg = config || getDcaConfig();
  const entry = Number(entryPrice || 0);
  const lev = Math.max(1, Number(leverage || 1));
  const margin = Number(totalMarginUsdt || 0);

  if (!(entry > 0) || !(margin > 0)) {
    return { ok: false, fallbackToNormal: true, reason: 'preço ou margem inválida para DCA' };
  }

  const contractVal = Number(instrument?.contractValue) > 0 ? Number(instrument.contractValue) : 1;
  const lotSize = Number(instrument?.lotSize) > 0 ? Number(instrument.lotSize) : 1;
  const minSize = Number(instrument?.minSize) > 0 ? Number(instrument.minSize) : lotSize;
  const tickSize = Number(instrument?.tickSize) > 0 ? Number(instrument.tickSize) : 0;

  const { effectiveMode, prices } = computeDcaLotPrices({
    side,
    entryPrice: entry,
    atr,
    config: cfg,
    tickSize
  });

  if (prices.some(p => !(p > 0))) {
    return { ok: false, fallbackToNormal: true, reason: 'preços de lote DCA inválidos após ajuste de tickSize' };
  }

  const baseKey = tradeKey || `${side}:${entry}:${Date.now()}`;
  const feeReserveRate = 0.0006;
  const lots = [];
  let totalContracts = 0;
  let totalNotional = 0;
  let totalRequiredMargin = 0;

  for (let i = 0; i < DCA_WEIGHTS.length; i++) {
    const weight = DCA_WEIGHTS[i];
    const lotPrice = prices[i];
    const lotMarginTarget = margin * weight;
    const lotNotionalTarget = lotMarginTarget * lev;
    const rawContracts = lotNotionalTarget / (lotPrice * contractVal);
    const contracts = roundContractsDown(rawContracts, lotSize, minSize);

    if (!(contracts > 0)) {
      return {
        ok: false,
        fallbackToNormal: true,
        reason: `Lote ${i + 1} (${Math.round(weight * 100)}%) gerou ${rawContracts.toFixed(6)} contratos, abaixo do mínimo ${minSize} da BloFin`
      };
    }

    const actualNotional = contracts * contractVal * lotPrice;
    const requiredMargin = actualNotional / lev;
    lots.push({
      lotIndex: i + 1,
      weight,
      orderType: i === 0 ? 'market' : 'limit',
      price: lotPrice,
      contracts,
      formattedSize: formatContractSize(contracts, lotSize),
      notionalUsdt: Number(actualNotional.toFixed(4)),
      marginUsdt: Number(requiredMargin.toFixed(4)),
      clientOrderId: stableDcaClientOrderId(baseKey, i + 1),
      orderId: null,
      status: 'PENDING',
      filledContracts: 0,
      avgFillPrice: 0
    });

    totalContracts += contracts;
    totalNotional += actualNotional;
    totalRequiredMargin += requiredMargin;
  }

  const estimatedFees = totalNotional * feeReserveRate;
  const requiredAvailable = totalRequiredMargin + estimatedFees + Number(marginReserveUsdt || 0);
  if (Number.isFinite(availableUsdt) && availableUsdt + 1e-9 < requiredAvailable) {
    return {
      ok: false,
      fallbackToNormal: true,
      reason: `saldo disponível ${availableUsdt.toFixed(2)} USDT insuficiente para cobrir os 3 lotes DCA (${requiredAvailable.toFixed(2)} USDT com reserva)`
    };
  }

  return {
    ok: true,
    fallbackToNormal: false,
    effectiveMode,
    tradeKey: baseKey,
    totalContracts,
    totalNotionalUsdt: Number(totalNotional.toFixed(2)),
    totalMarginUsdt: Number(totalRequiredMargin.toFixed(4)),
    requiredAvailableUsdt: Number(requiredAvailable.toFixed(4)),
    lots
  };
}

export function computeAverageEntryPrice(lots = []) {
  let qtySum = 0;
  let notionalSum = 0;
  for (const lot of lots) {
    const qty = Number(lot?.filledContracts || 0);
    const price = Number(lot?.avgFillPrice || lot?.price || 0);
    if (qty > 0 && price > 0) {
      qtySum += qty;
      notionalSum += qty * price;
    }
  }
  return qtySum > 0 ? notionalSum / qtySum : 0;
}

export function recalculateDcaTpSl({
  side,
  avgEntryPrice,
  originalEntryPrice,
  originalTakeProfit,
  originalStopLoss,
  tickSize = 0
}) {
  const isLong = String(side || '').toUpperCase() === 'LONG';
  const avg = Number(avgEntryPrice || 0);
  const origEntry = Number(originalEntryPrice || 0);
  if (!(avg > 0) || !(origEntry > 0)) {
    return {
      takeProfit: Number(originalTakeProfit || 0),
      stopLoss: Number(originalStopLoss || 0)
    };
  }

  let takeProfit = 0;
  if (Number(originalTakeProfit) > 0) {
    const tpDistPct = Math.abs(Number(originalTakeProfit) - origEntry) / origEntry;
    const rawTp = isLong ? avg * (1 + tpDistPct) : avg * (1 - tpDistPct);
    takeProfit = roundPriceToTick(rawTp, tickSize);
  }

  let stopLoss = 0;
  if (Number(originalStopLoss) > 0) {
    const slDistPct = Math.abs(origEntry - Number(originalStopLoss)) / origEntry;
    const rawSl = isLong ? avg * (1 - slDistPct) : avg * (1 + slDistPct);
    stopLoss = roundPriceToTick(rawSl, tickSize);
  }

  return { takeProfit, stopLoss };
}

export function registerDcaPlan(plan) {
  const plans = loadPlans().filter(p => p.tradeKey !== plan.tradeKey);
  plans.unshift({ ...plan, updatedAt: Date.now() });
  persistPlans(plans);
  return plans[0];
}

export function getDcaPlan(tradeKey) {
  return loadPlans().find(p => p.tradeKey === tradeKey) || null;
}

export function listActiveDcaPlans() {
  return loadPlans().filter(p => p.active);
}

export function updateDcaPlan(tradeKey, updater) {
  const plans = loadPlans();
  const idx = plans.findIndex(p => p.tradeKey === tradeKey);
  if (idx === -1) return null;
  const next = typeof updater === 'function' ? updater({ ...plans[idx] }) : { ...plans[idx], ...updater };
  next.updatedAt = Date.now();
  plans[idx] = next;
  persistPlans(plans);
  return next;
}

export function formatDcaConfigText(runtime = null) {
  const rt = runtime || getBlofinRuntimeSettings();
  const cfg = getDcaConfig(rt);
  const stepDesc = cfg.mode === 'atr'
    ? `Lote 2: <b>${cfg.stepAtr1} ATR</b> · Lote 3: <b>${cfg.stepAtr2} ATR</b>`
    : `Lote 2: <b>${cfg.stepPct1}%</b> · Lote 3: <b>${cfg.stepPct2}%</b>`;

  return [
    '<b>BLOFIN DCA (3 LOTES)</b>',
    `Status: <b>${cfg.enabled ? 'ATIVO' : 'DESATIVADO'}</b>`,
    `Divisão: <b>40% / 30% / 30%</b> da margem BloFin (${rt.marginUsdt.toFixed(2)} USDT → ${(rt.marginUsdt * 0.4).toFixed(2)} / ${(rt.marginUsdt * 0.3).toFixed(2)} / ${(rt.marginUsdt * 0.3).toFixed(2)} USDT)`,
    `Modo de distância: <b>${cfg.mode.toUpperCase()}</b>`,
    stepDesc,
    'Execução: Lote 1 a mercado · Lotes 2 e 3 limite · TP/SL recalculados no preço médio a cada preenchimento',
    'Segurança: fallback automático para entrada normal se algum lote ficar abaixo do minSize da BloFin',
    'Idempotência: clientOrderId determinístico por trade + lote',
    '',
    '<i>Comandos: /bdca on · /bdca off · /bdca config</i>'
  ].join('\n');
}
