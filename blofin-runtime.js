import fs from 'node:fs';
import path from 'node:path';

let cachedState = null;
let cachedPath = null;

function envNumber(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  return Number.isFinite(value) ? value : fallback;
}

function envBool(name, fallback = false) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  return String(raw).toLowerCase() === 'true';
}

function parseBool(value) {
  if (typeof value === 'boolean') return { ok: true, value };
  const s = String(value ?? '').trim().toLowerCase();
  if (['true', '1', 'on', 'yes'].includes(s)) return { ok: true, value: true };
  if (['false', '0', 'off', 'no'].includes(s)) return { ok: true, value: false };
  return { ok: false };
}

function runtimePath() {
  if (process.env.BLOFIN_RUNTIME_STATE_PATH) {
    return path.resolve(process.env.BLOFIN_RUNTIME_STATE_PATH);
  }
  const paperPath = process.env.PAPER_STATE_PATH;
  const baseDir = paperPath
    ? path.dirname(path.resolve(paperPath))
    : process.cwd();
  return path.join(baseDir, 'blofin-runtime-state.json');
}

export function getBlofinRuntimeStatePath() {
  return runtimePath();
}

function defaults() {
  const rawMarginMode = String(process.env.BLOFIN_MARGIN_MODE || 'cross').toLowerCase();
  const marginMode = ['cross', 'isolated'].includes(rawMarginMode) ? rawMarginMode : 'cross';
  const rawDcaMode = String(process.env.BLOFIN_DCA_STEP_MODE || 'pct').toLowerCase();
  const dcaMode = ['atr', 'pct'].includes(rawDcaMode) ? rawDcaMode : 'pct';

  return {
    mode: String(process.env.BLOFIN_DEMO ?? 'true').toLowerCase() === 'false' ? 'LIVE' : 'DEMO',
    marginMode,
    leverage: Math.trunc(Math.max(1, Math.min(50, envNumber('BLOFIN_LEVERAGE', 5)))),
    marginUsdt: Math.max(1, Math.min(10000, envNumber('BLOFIN_MARGIN_USDT', 12))),
    maxOpenPositions: Math.trunc(Math.max(1, Math.min(20, envNumber('BLOFIN_MAX_OPEN_POSITIONS', 4)))),
    maxTradesPerDay: Math.trunc(Math.max(1, Math.min(100, envNumber('PAPER_MAX_TRADES_PER_DAY', 10)))),
    lossBrakeEnabled: envBool('PAPER_LOSS_BRAKE_ENABLED', false),
    sideProbationEnabled: envBool('PAPER_SIDE_PROBATION_ENABLED', false),
    performanceGuardEnabled: envBool('PAPER_PERFORMANCE_GUARD_ENABLED', false),
    dcaEnabled: envBool('BLOFIN_DCA_ENABLED', false),
    dcaMode,
    dcaStepPct1: Math.max(0.05, Math.min(20, envNumber('BLOFIN_DCA_STEP_PCT_1', 0.6))),
    dcaStepPct2: Math.max(0.1, Math.min(30, envNumber('BLOFIN_DCA_STEP_PCT_2', 1.2))),
    dcaStepAtr1: Math.max(0.1, Math.min(10, envNumber('BLOFIN_DCA_STEP_ATR_1', 0.5))),
    dcaStepAtr2: Math.max(0.2, Math.min(15, envNumber('BLOFIN_DCA_STEP_ATR_2', 1.0))),
    fastTraderEnabled: envBool('FAST_TRADER_ENABLED', false),
    fastTraderTargetNetPct: Math.max(0.2, Math.min(5, envNumber('FAST_TRADER_TARGET_NET_PCT', 0.90))),
    fastTraderStopNetPct: Math.max(0.2, Math.min(5, envNumber('FAST_TRADER_STOP_NET_PCT', 0.65))),
    fastTraderMaxMinutes: Math.trunc(Math.max(5, Math.min(120, envNumber('FAST_TRADER_MAX_MINUTES', 20))))
  };
}

function loadState() {
  const file = runtimePath();
  if (cachedState && cachedPath === file) return cachedState;
  cachedPath = file;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const base = defaults();
    const validated = normalizeBlofinRuntimePatch(parsed);
    cachedState = validated.ok ? { ...base, ...validated.value } : base;
  } catch {
    cachedState = defaults();
  }
  return cachedState;
}

export function normalizeBlofinRuntimePatch(patch = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, reason: 'configuração inválida' };
  }
  const value = {};
  if (Object.hasOwn(patch, 'mode')) {
    const mode = String(patch.mode).toUpperCase();
    if (!['DEMO', 'LIVE'].includes(mode)) return { ok: false, reason: 'modo deve ser DEMO ou LIVE' };
    value.mode = mode;
  }
  if (Object.hasOwn(patch, 'marginMode')) {
    const marginMode = String(patch.marginMode).trim().toLowerCase();
    if (!['cross', 'isolated'].includes(marginMode)) {
      return { ok: false, reason: 'marginMode deve ser cross ou isolated' };
    }
    value.marginMode = marginMode;
  }
  if (Object.hasOwn(patch, 'leverage')) {
    const n = Number(patch.leverage);
    if (!Number.isInteger(n) || n < 1 || n > 50) return { ok: false, reason: 'alavancagem deve ser um número inteiro entre 1 e 50' };
    value.leverage = n;
  }
  if (Object.hasOwn(patch, 'marginUsdt')) {
    const n = Number(patch.marginUsdt);
    if (!Number.isFinite(n) || n < 1 || n > 10000) return { ok: false, reason: 'margem deve ficar entre 1 e 10000 USDT' };
    value.marginUsdt = Number(n.toFixed(2));
  }
  if (Object.hasOwn(patch, 'maxOpenPositions')) {
    const n = Number(patch.maxOpenPositions);
    if (!Number.isInteger(n) || n < 1 || n > 20) return { ok: false, reason: 'limite de posições deve ser um inteiro entre 1 e 20' };
    value.maxOpenPositions = n;
  }
  if (Object.hasOwn(patch, 'maxTradesPerDay')) {
    const n = Number(patch.maxTradesPerDay);
    if (!Number.isInteger(n) || n < 1 || n > 100) {
      return { ok: false, reason: 'limite diário de trades deve ser um inteiro entre 1 e 100' };
    }
    value.maxTradesPerDay = n;
  }
  for (const key of ['lossBrakeEnabled', 'sideProbationEnabled', 'performanceGuardEnabled', 'dcaEnabled', 'fastTraderEnabled']) {
    if (Object.hasOwn(patch, key)) {
      const b = parseBool(patch[key]);
      if (!b.ok) return { ok: false, reason: `${key} deve ser true/false ou on/off` };
      value[key] = b.value;
    }
  }
  if (Object.hasOwn(patch, 'dcaMode')) {
    const dcaMode = String(patch.dcaMode).trim().toLowerCase();
    if (!['atr', 'pct'].includes(dcaMode)) {
      return { ok: false, reason: 'dcaMode deve ser atr ou pct' };
    }
    value.dcaMode = dcaMode;
  }
  if (Object.hasOwn(patch, 'dcaStepPct1')) {
    const n = Number(patch.dcaStepPct1);
    if (!Number.isFinite(n) || n < 0.05 || n > 20) {
      return { ok: false, reason: 'dcaStepPct1 deve ficar entre 0.05 e 20%' };
    }
    value.dcaStepPct1 = Number(n.toFixed(4));
  }
  if (Object.hasOwn(patch, 'dcaStepPct2')) {
    const n = Number(patch.dcaStepPct2);
    if (!Number.isFinite(n) || n < 0.1 || n > 30) {
      return { ok: false, reason: 'dcaStepPct2 deve ficar entre 0.1 e 30%' };
    }
    value.dcaStepPct2 = Number(n.toFixed(4));
  }
  if (Object.hasOwn(patch, 'dcaStepAtr1')) {
    const n = Number(patch.dcaStepAtr1);
    if (!Number.isFinite(n) || n < 0.1 || n > 10) {
      return { ok: false, reason: 'dcaStepAtr1 deve ficar entre 0.1 e 10 ATR' };
    }
    value.dcaStepAtr1 = Number(n.toFixed(4));
  }
  if (Object.hasOwn(patch, 'dcaStepAtr2')) {
    const n = Number(patch.dcaStepAtr2);
    if (!Number.isFinite(n) || n < 0.2 || n > 15) {
      return { ok: false, reason: 'dcaStepAtr2 deve ficar entre 0.2 e 15 ATR' };
    }
    value.dcaStepAtr2 = Number(n.toFixed(4));
  }
  if (Object.hasOwn(patch, 'fastTraderTargetNetPct')) {
    const n = Number(patch.fastTraderTargetNetPct);
    if (!Number.isFinite(n) || n < 0.2 || n > 5) {
      return { ok: false, reason: 'fastTraderTargetNetPct deve ficar entre 0.2 e 5%' };
    }
    value.fastTraderTargetNetPct = Number(n.toFixed(2));
  }
  if (Object.hasOwn(patch, 'fastTraderStopNetPct')) {
    const n = Number(patch.fastTraderStopNetPct);
    if (!Number.isFinite(n) || n < 0.2 || n > 5) {
      return { ok: false, reason: 'fastTraderStopNetPct deve ficar entre 0.2 e 5%' };
    }
    value.fastTraderStopNetPct = Number(n.toFixed(2));
  }
  if (Object.hasOwn(patch, 'fastTraderMaxMinutes')) {
    const n = Number(patch.fastTraderMaxMinutes);
    if (!Number.isInteger(n) || n < 5 || n > 120) {
      return { ok: false, reason: 'fastTraderMaxMinutes deve ser um inteiro entre 5 e 120' };
    }
    value.fastTraderMaxMinutes = n;
  }
  if (!Object.keys(value).length) return { ok: false, reason: 'nenhuma configuração reconhecida' };
  return { ok: true, value };
}

export function getBlofinRuntimeSettings() {
  return { ...defaults(), ...loadState() };
}

export function updateBlofinRuntimeSettings(patch) {
  const normalized = normalizeBlofinRuntimePatch(patch);
  if (!normalized.ok) return normalized;
  const next = { ...getBlofinRuntimeSettings(), ...normalized.value };
  const file = runtimePath();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err) {
    return {
      ok: false,
      reason: `sem permissao para salvar em ${file} (${err?.code || err?.message}). Use /tmp/... no Render Free ou monte um Disk em /var/data.`
    };
  }
  cachedPath = file;
  cachedState = next;
  return { ok: true, value: { ...next } };
}
