/**
 * QUICK-SCALP.JS — V2.0 OTIMIZADO
 * Cálculo de níveis de Scalp com Payoff Positivo.
 * Corrige o vício matemático anterior (0.20% win vs 0.35% loss) que exigia >63.6% de acerto.
 * Com 1.10% target / 0.75% stop, o payoff é 1.47:1 e o break-even cai para 40.5%.
 */

function n(v, d = 0) {
  const x = Number(v);
  return Number.isFinite(x) ? x : d;
}

function u(v) {
  return String(v || '').toUpperCase();
}

export function quickScalpNetAtReference({
  side,
  entryFill,
  qty,
  entryFee,
  exitReference,
  feeRate = 0.00045,
  slippageBps = 4
} = {}) {
  const e = n(entryFill, NaN);
  const q = n(qty, NaN);
  const ref = n(exitReference, NaN);
  const inFee = Math.max(0, n(entryFee, 0));
  const fee = Math.max(0, n(feeRate, 0));
  const slip = Math.max(0, n(slippageBps, 0)) / 10000;
  const s = u(side);

  if (
    !Number.isFinite(e) || !Number.isFinite(q) ||
    !Number.isFinite(ref) || e <= 0 || q <= 0 || ref <= 0 ||
    !['LONG', 'SHORT'].includes(s)
  ) return null;

  const exitFill =
    s === 'LONG'
      ? ref * (1 - slip)
      : ref * (1 + slip);

  const gross =
    s === 'LONG'
      ? (exitFill - e) * q
      : (e - exitFill) * q;

  const exitFee = exitFill * q * fee;

  return {
    exitReference: ref,
    exitFill,
    gross,
    exitFee,
    net: gross - exitFee - inFee
  };
}

export function referenceForTargetNet({
  side,
  entryFill,
  qty,
  entryFee,
  targetNet,
  feeRate = 0.00045,
  slippageBps = 4
} = {}) {
  const e = n(entryFill, NaN);
  const q = n(qty, NaN);
  const inFee = Math.max(0, n(entryFee, 0));
  const target = n(targetNet, NaN);
  const fee = Math.max(0, n(feeRate, 0));
  const slip = Math.max(0, n(slippageBps, 0)) / 10000;
  const s = u(side);

  if (
    !Number.isFinite(e) || !Number.isFinite(q) ||
    !Number.isFinite(target) || e <= 0 || q <= 0 ||
    !['LONG', 'SHORT'].includes(s)
  ) return null;

  if (s === 'LONG') {
    const exitFill =
      (target + e * q + inFee) /
      (q * (1 - fee));

    return exitFill / (1 - slip);
  }

  const exitFill =
    (e * q - inFee - target) /
    (q * (1 + fee));

  return exitFill / (1 + slip);
}

/**
 * Níveis de recuperação do Quick em múltiplos de R.
 * O alvo final nunca fica mais perto do que o alvo NET já calculado.
 */
export function quickScalpRecoveryLevels({
  side,
  entryFill,
  stopReference,
  existingTargetReference,
  partialAtR = 1.0,
  finalTargetR = 1.5
} = {}) {
  const entry = n(entryFill, NaN);
  const stop = n(stopReference, NaN);
  const existingTarget = n(existingTargetReference, NaN);
  const direction = u(side) === 'SHORT' ? -1 : 1;
  const riskDistance = Math.abs(entry - stop);

  if (!Number.isFinite(entry) || !Number.isFinite(stop) || entry <= 0 || riskDistance <= 0) {
    return null;
  }

  const partialR = Math.max(0.1, n(partialAtR, 1));
  const finalR = Math.max(0.1, n(finalTargetR, 1.5));
  const existingTargetDistance = Number.isFinite(existingTarget)
    ? Math.max(0, direction * (existingTarget - entry))
    : 0;
  const finalTargetDistance = Math.max(existingTargetDistance, riskDistance * finalR);

  return {
    riskDistance,
    partialReference: entry + direction * riskDistance * partialR,
    finalTargetReference: entry + direction * finalTargetDistance,
    partialAtR: partialR,
    finalTargetR: finalTargetDistance / riskDistance,
    extendedExistingTarget: existingTargetDistance < riskDistance * finalR
  };
}

/**
 * Saída temporal inteligente: nunca fecha por tempo se o PnL líquido não for positivo.
 * Também exige pouco progresso atual e deterioração estrutural confirmada.
 */
export function quickScalpTimeExitDecision({
  ageMin,
  maxMinutes = 90,
  progressR,
  maxProgressR = 0.25,
  deteriorationCount,
  minDeteriorationCount = 2,
  structureDeteriorated = false,
  estimatedNet
} = {}) {
  if (n(ageMin, 0) < n(maxMinutes, 90)) {
    return { close: false, reason: 'before_time_checkpoint' };
  }
  if (!(n(estimatedNet, 0) > 0)) {
    return { close: false, reason: 'not_net_profitable' };
  }
  if (n(progressR, Infinity) > n(maxProgressR, 0.25)) {
    return { close: false, reason: 'progress_still_valid' };
  }
  if (n(deteriorationCount, 0) < n(minDeteriorationCount, 2)) {
    return { close: false, reason: 'insufficient_deterioration' };
  }
  if (!structureDeteriorated) {
    return { close: false, reason: 'structure_not_deteriorated' };
  }
  return { close: true, reason: 'net_profit_and_stale_structure' };
}

/**
 * Níveis de execução do scalp com alvos fora do ruído de 5 minutos
 */
export function quickScalpLevels({
  side,
  entryFill,
  qty,
  entryFee,
  initialNotional,
  initialMargin,
  targetNetPct = 1.10, // Default otimizado: 1.10% líquido do notional
  stopNetPct = 0.75,   // Default otimizado: 0.75% líquido do notional
  feeRate = 0.00045,
  slippageBps = 4
} = {}) {
  const notional = n(initialNotional, NaN);
  const margin = n(initialMargin, NaN);

  if (
    !Number.isFinite(notional) || !Number.isFinite(margin) ||
    notional <= 0 || margin <= 0
  ) return null;

  const targetNetUsdc =
    notional * Math.max(0, n(targetNetPct, 0)) / 100;

  const stopNetUsdc =
    -notional * Math.max(0, n(stopNetPct, 0)) / 100;

  const targetReference =
    referenceForTargetNet({
      side, entryFill, qty, entryFee,
      targetNet: targetNetUsdc,
      feeRate, slippageBps
    });

  const stopReference =
    referenceForTargetNet({
      side, entryFill, qty, entryFee,
      targetNet: stopNetUsdc,
      feeRate, slippageBps
    });

  if (
    !Number.isFinite(targetReference) ||
    !Number.isFinite(stopReference) ||
    targetReference <= 0 || stopReference <= 0
  ) return null;

  const rewardRisk = targetNetUsdc / Math.abs(stopNetUsdc);
  const breakEvenWinRate = (Math.abs(stopNetUsdc) / (Math.abs(stopNetUsdc) + targetNetUsdc)) * 100;

  return {
    targetReference,
    stopReference,
    targetNetUsdc,
    stopNetUsdc,
    targetNetPct,
    stopNetPct,
    rewardRisk,
    breakEvenWinRate,
    targetRoiMarginPct: (targetNetUsdc / margin) * 100,
    stopRoiMarginPct: (stopNetUsdc / margin) * 100
  };
}


/** Calcula R:R com risco sempre positivo, mesmo quando a perda líquida vem negativa. */
export function safeRewardRiskRatio(rewardNet, riskNet) {
  const reward = Number(rewardNet);
  const risk = Math.abs(Number(riskNet));
  if (!Number.isFinite(reward) || !Number.isFinite(risk) || reward <= 0 || risk <= 0) return 0;
  return reward / risk;
}

/**
 * Guardião Econômico: impede trades onde o R:R ou o break-even sejam matematicamente desvantajosos
 */
export function quickScalpEconomicsGuard({
  initialNotional,
  targetNetPct = 1.10,
  stopNetPct = 0.75,
  minRewardRisk = 1.35,
  maxBreakEvenPct = 48
} = {}) {
  const notional = n(initialNotional, NaN);
  const targetPct = Math.max(0, n(targetNetPct, NaN));
  const stopPct = Math.max(0, n(stopNetPct, NaN));
  const minRR = Math.max(0, n(minRewardRisk, 0));
  const maxBE = Math.max(0, n(maxBreakEvenPct, 100));

  if (
    !Number.isFinite(notional) ||
    !Number.isFinite(targetPct) ||
    !Number.isFinite(stopPct) ||
    notional <= 0 ||
    targetPct <= 0 ||
    stopPct <= 0
  ) {
    return {
      ok: false,
      reason: 'parâmetros Quick inválidos'
    };
  }

  const targetNetUsdc = notional * targetPct / 100;
  const stopNetUsdc = notional * stopPct / 100;
  const rewardRisk = targetNetUsdc / stopNetUsdc;
  const breakEvenPct = stopNetUsdc / (stopNetUsdc + targetNetUsdc) * 100;

  const reasons = [];

  if (rewardRisk < minRR) {
    reasons.push(
      `payoff ${rewardRisk.toFixed(2)} < ${minRR.toFixed(2)}`
    );
  }

  if (breakEvenPct > maxBE) {
    reasons.push(
      `break-even ${breakEvenPct.toFixed(1)}% > ${maxBE.toFixed(1)}%`
    );
  }

  return {
    ok: reasons.length === 0,
    reason:
      reasons.length
        ? reasons.join(' · ')
        : 'economia Quick aprovada com expectativa positiva',
    targetNetUsdc,
    stopNetUsdc,
    rewardRisk,
    breakEvenPct,
    minRewardRisk: minRR,
    maxBreakEvenPct: maxBE
  };
}
