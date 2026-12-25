import fs from 'node:fs';
import path from 'node:path';

let cachedState = null;
let cachedPath = null;

function envNumber(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  return Number.isFinite(value) ? value : fallback;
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

function defaults() {
  return {
    mode: String(process.env.BLOFIN_DEMO ?? 'true').toLowerCase() === 'false' ? 'LIVE' : 'DEMO',
    leverage: Math.trunc(Math.max(1, Math.min(50, envNumber('BLOFIN_LEVERAGE', 5)))),
    marginUsdt: Math.max(1, Math.min(10000, envNumber('BLOFIN_MARGIN_USDT', 12))),
    maxOpenPositions: Math.trunc(Math.max(1, Math.min(20, envNumber('BLOFIN_MAX_OPEN_POSITIONS', 4))))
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
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
  cachedPath = file;
  cachedState = next;
  return { ok: true, value: { ...next } };
}
