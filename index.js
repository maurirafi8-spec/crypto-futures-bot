import fs from 'node:fs';
try {
  if (fs.existsSync('.env')) {
    for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
      }
    }
  }
} catch {}
import http from 'node:http';
import { scanMarket, signalText } from './scanner.js';
import { sendMessage, getUpdates, deleteWebhook } from './telegram.js';
import {
  analyzeSignalWithAI,
  aiConfigured,
  aiModel,
  aiRescueEnabled,
  aiRescueModel,
  aiToolCallingEnabled,
  aiReasoningMode,
  aiPrimaryMaxTokens,
  aiRescueMaxTokens,
  geminiFallbackConfigured,
  geminiFallbackModel,
  openRouterCircuitStatus
} from './ai.js';
import {
  buildHyperDryRunPlan,
  hyperExecutionEligibility,
  hyperConfig,
  hyperStatusText,
  testHyperliquidConnectivity,
  testHyperliquidAccount,
  getHyperAgentStatus,
  placeSignalSignedTestnet,
  placeManualSignedTestnet
} from './hyperliquid-executor.js';
import {
  blofinConfig,
  testBlofinConnectivity,
  testBlofinAccount,
  getBlofinPositions,
  executeBlofinOrder,
  executeBlofinDcaOrder,
  syncBlofinDcaPlans,
  canChangeBlofinMarginMode,
  startBlofinGrid,
  stopBlofinGrid,
  stopAllBlofinGrids,
  syncBlofinGrids,
  closeBlofinPosition,
  closeBlofinPositionPartial,
  updateBlofinTpSl,
  formatBlofinInstId,
  blofinExecutionHistory,
  validateBlofinMode
} from './blofin-executor.js';
import { getBlofinRuntimeSettings, updateBlofinRuntimeSettings } from './blofin-runtime.js';
import { getDcaConfig, formatDcaConfigText } from './blofin-dca.js';
import { getGridSettings, setGridEnabled, formatGridStatusText } from './blofin-grid.js';
import {
  paperConfig,
  paperEligibilityPreview,
  maybeOpenPaperPosition,
  updatePaperTrading,
  paperStatusText,
  paperPositionsText,
  paperTradesText,
  paperPerformanceText,
  paperPause,
  paperResume,
  paperSetDirection,
  paperReset,
  paperStateInfo,
  paperOpenSymbols,
  paperHasOpenPosition,
  markPaperBlofinEntrySync,
  markPaperBlofinPartialSync
} from './paper-trader.js';
import {
  analyzeHoldPortfolio,
  formatHoldMessages,
  holdHelpText,
  parseHoldBases,
  defaultHoldBases,
  holdConfig
} from './hold.js';
import { futureMarkets } from './binance.js';
import {
  LiquidUniverseManager,
  DEFAULT_LIQUID_UNIVERSE_BASES
} from './universe.js';
import {
  classifyAIEfficiencyCandidate,
  clampDailyUsage
} from './ai-efficiency.js';
import {
  classifyAdaptiveQualityTechnical
} from './adaptive-quality.js';
import {
  ConfirmedEntryManager
} from './confirmed-entry.js';
import {
  paperBlockFeedback
} from './paper-feedback.js';
import {
  googleSyncConfig,
  googleSyncEvent,
  googleSyncStatusText,
  googleSyncStats
} from './google-sync.js';

const cfg = {
  token: process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN,
  chatId: (process.env.TELEGRAM_CHAT_ID && !String(process.env.TELEGRAM_CHAT_ID).includes('seu_chat_id')) ? process.env.TELEGRAM_CHAT_ID : '',
  port: Number(process.env.PORT || 3000),
  intervalMin: Math.max(
    Number(process.env.SCAN_INTERVAL_MINUTES || 1),
    1
  ),
  scanBatchSize: Math.min(
    Math.max(Number(process.env.SCAN_BATCH_SIZE || 4), 2),
    4
  ),
  topMarkets: Math.min(
    Math.max(Number(process.env.V133_TOP_MARKETS || 12), 1),
    12
  ),

  dynamicUniverseSize:
    Math.max(
      40,
      Math.min(
        60,
        Number(process.env.DYNAMIC_UNIVERSE_SIZE || 50)
      )
    ),

  universeRefreshMin:
    Math.max(
      15,
      Math.min(
        120,
        Number(process.env.DYNAMIC_UNIVERSE_REFRESH_MINUTES || 30)
      )
    ),

  pullbackMinVolumeRatio:
    Math.max(
      0.45,
      Math.min(
        1.20,
        Number(process.env.PULLBACK_TRIGGER_MIN_VOLUME_RATIO || 0.55)
      )
    ),

  pullbackMaxDistanceAtrMin:
    Math.max(
      0.70,
      Math.min(
        1.20,
        Number(process.env.PULLBACK_MAX_DISTANCE_ATR_MIN || 1.05)
      )
    ),

  pullbackMaxDistanceAtrMax:
    Math.max(
      1.00,
      Math.min(
        1.60,
        Number(process.env.PULLBACK_MAX_DISTANCE_ATR_MAX || 1.45)
      )
    ),

  minScore: Number(process.env.MIN_SCORE || 80),
  preCandidateMinScore: Number(process.env.PRE_CANDIDATE_MIN_SCORE || 60),
  minVolume: Number(process.env.MIN_QUOTE_VOLUME_USDT || 20_000_000),
  cooldownMin: Number(process.env.COOLDOWN_MINUTES || 90),
  minVolumeRatio: Number(process.env.V122_VOLUME_CONFIRM_RATIO || 0.45),
  minOiPct: Number(process.env.V122_OI_CONFIRM_PCT || 0.05),
  hardMinVolumeRatio: Number(process.env.V122_HARD_MIN_VOLUME_RATIO || 0.45),
  oiRejectPct: Number(process.env.V122_OI_REJECT_PCT || -1.00),
  exceptionScore: Number(process.env.V122_EXCEPTION_SCORE || 85),
  exceptionVolumeRatio: Number(process.env.V122_EXCEPTION_VOLUME_RATIO || 0.90),
  minDirectionEdge:
    Math.max(
      Number(process.env.DIRECTION_MIN_EDGE || 5),
      0
    ),
  require1hConfirmation:
    String(
      process.env.DIRECTION_REQUIRE_1H || 'true'
    ).toLowerCase() !== 'false',

  requireMomentumBundle:
    String(
      process.env.QUALITY_REQUIRE_MOMENTUM_BUNDLE || 'true'
    ).toLowerCase() !== 'false',

  antiChaseEnabled:
    String(
      process.env.QUALITY_ANTI_CHASE_ENABLED || 'true'
    ).toLowerCase() !== 'false',

  btcRegimeGuardEnabled:
    String(
      process.env.QUALITY_BTC_REGIME_GUARD || 'true'
    ).toLowerCase() !== 'false',

  requirePullbackTrigger:
    String(
      process.env.QUALITY_REQUIRE_PULLBACK_TRIGGER || 'false'
    ).toLowerCase() !== 'false',

  requireContextualOi:
    String(
      process.env.QUALITY_REQUIRE_CONTEXTUAL_OI || 'false'
    ).toLowerCase() !== 'false',

  pullbackLookback:
    Math.max(
      4,
      Math.min(
        12,
        Number(process.env.QUALITY_PULLBACK_LOOKBACK || 7)
      )
    ),

  pullbackTouchAtr:
    Math.max(
      0.10,
      Math.min(
        1.00,
        Number(process.env.QUALITY_PULLBACK_TOUCH_ATR || 0.35)
      )
    ),

  triggerMinBodyAtr:
    Math.max(
      0.05,
      Math.min(
        1.00,
        Number(process.env.QUALITY_TRIGGER_MIN_BODY_ATR || 0.12)
      )
    ),

  contextualOiMinPct:
    Math.max(
      0,
      Math.min(
        2,
        Number(process.env.QUALITY_CONTEXT_OI_MIN_PCT || 0.05)
      )
    ),

  contextualPriceMinPct:
    Math.max(
      0,
      Math.min(
        1,
        Number(process.env.QUALITY_CONTEXT_PRICE_MIN_PCT || 0.03)
      )
    ),

  momentumMinConfirmations:
    Math.max(
      2,
      Math.min(
        3,
        Number(process.env.QUALITY_MOMENTUM_MIN_CONFIRMATIONS || 2)
      )
    ),

  breakoutEnabled:
    String(
      process.env.QUALITY_BREAKOUT_ENABLED || 'true'
    ).toLowerCase() !== 'false',

  breakoutMinScore:
    Math.max(
      75,
      Math.min(
        100,
        Number(process.env.QUALITY_BREAKOUT_MIN_SCORE || 84)
      )
    ),

  breakoutMinVolumeRatio:
    Math.max(
      0.45,
      Math.min(
        3,
        Number(process.env.QUALITY_BREAKOUT_MIN_VOLUME_RATIO || 1.00)
      )
    ),

  breakoutMinDirectionEdge:
    Math.max(
      5,
      Math.min(
        50,
        Number(process.env.QUALITY_BREAKOUT_MIN_EDGE || 8)
      )
    ),

  breakoutMinBodyAtr:
    Math.max(
      0.10,
      Math.min(
        1.50,
        Number(process.env.QUALITY_BREAKOUT_MIN_BODY_ATR || 0.20)
      )
    ),

  aiEfficiencyGuardEnabled:
    String(process.env.AI_EFFICIENCY_GUARD_ENABLED || 'true')
      .toLowerCase() !== 'false',

  aiHardRejectDistanceAtr:
    Math.max(
      1.30,
      Math.min(
        3.00,
        Number(process.env.AI_HARD_REJECT_DISTANCE_ATR || 1.70)
      )
    ),

  aiTechnicalWatchTtlMin:
    Math.max(
      15,
      Math.min(
        180,
        Number(process.env.AI_TECH_WATCH_TTL_MINUTES || 60)
      )
    ),

  aiTechnicalWatchMax:
    Math.max(
      4,
      Math.min(
        30,
        Number(process.env.AI_TECH_WATCH_MAX || 12)
      )
    ),

  aiEnabled: String(process.env.AI_ENABLED || 'true').toLowerCase() !== 'false',
  aiMinConfidence: Number(process.env.AI_MIN_CONFIDENCE || 76),
  aiFailOpen: String(process.env.AI_FAIL_OPEN || 'false').toLowerCase() === 'true',
  // V1.6.8 HOLD AI: até 2 candidatos por ciclo.
  // O limite diário global continua protegendo a cota.
  aiMaxCandidates: Math.min(
    Math.max(Number(process.env.AI_MAX_CANDIDATES || 3), 1),
    3
  ),
  aiBurstSecondCandidate:
    String(process.env.AI_BURST_SECOND_CANDIDATE || 'true')
      .toLowerCase() !== 'false',
  // Reserva algumas chamadas abaixo do teto diário do plano gratuito.
  aiDailyLimit: Math.min(Math.max(Number(process.env.AI_DAILY_LIMIT || 70), 1), 80),
  // 30 min para candidatos normais.
  aiMinGapMin: Math.max(Number(process.env.AI_MIN_GAP_MINUTES || 8), 1),

  // V1.6.8 HOLD AI: prioridade adaptativa mais agressiva.
  // NORMAL: gap 20 min.
  // SCALP_FORTE: score 85+ / vol 0.50x+ / OI +0.70%+ -> gap 3 min.
  // SUPER_SCALP: score 90+ / vol 0.60x+ / OI +1.50%+ -> gap 1 min.
  aiPriorityEnabled:
    String(process.env.AI_PRIORITY_ENABLED || 'true').toLowerCase() !== 'false',

  aiPriorityScore: Number(process.env.AI_PRIORITY_SCORE || 82),
  aiPriorityVolumeRatio: Number(process.env.AI_PRIORITY_VOLUME_RATIO || 0.60),
  aiPriorityOiPct: Number(process.env.AI_PRIORITY_OI_PCT || 0.20),
  aiPriorityGapMin: Math.max(
    Number(process.env.AI_PRIORITY_GAP_MINUTES || 3),
    1
  ),

  aiSuperScalpScore:
    Number(process.env.AI_SUPER_SCALP_SCORE || 90),
  aiSuperScalpVolumeRatio:
    Number(process.env.AI_SUPER_SCALP_VOLUME_RATIO || 0.65),
  aiSuperScalpOiPct:
    Number(process.env.AI_SUPER_SCALP_OI_PCT || 1.50),
  aiSuperScalpGapMin: Math.max(
    Number(process.env.AI_SUPER_SCALP_GAP_MINUTES || 1),
    1
  ),

  // SCALP_FORTE + SUPER_SCALP compartilham este teto.
  // O limite global de 45 requests/dia continua soberano.
  aiPriorityDailyLimit: Math.min(
    Math.max(Number(process.env.AI_PRIORITY_DAILY_LIMIT || 20), 0),
    30
  ),

  // Cache normal.
  aiCacheMin: Math.max(Number(process.env.AI_CACHE_MINUTES || 15), 1),

  // Cache curto para mercado rápido.
  aiPriorityCacheMin: Math.max(
    Number(process.env.AI_PRIORITY_CACHE_MINUTES || 3),
    1
  ),
  aiSuperScalpCacheMin: Math.max(
    Number(process.env.AI_SUPER_SCALP_CACHE_MINUTES || 1),
    1
  ),

  // V1.3.9: WAIT não é esquecido. O bot observa o próximo candle fechado
  // e só gasta uma nova chamada quando houver mudança útil.
  aiWaitRecheckEnabled:
    String(process.env.AI_WAIT_RECHECK_ENABLED || 'true').toLowerCase() !== 'false',
  aiWaitRecheckGapMin: Math.max(
    Number(process.env.AI_WAIT_RECHECK_GAP_MINUTES || 10),
    5
  ),
  aiWaitRecheckDailyLimit: Math.min(
    Math.max(Number(process.env.AI_WAIT_RECHECK_DAILY_LIMIT || 16), 0),
    30
  ),
  aiWaitRecheckMaxAttempts: Math.min(
    Math.max(Number(process.env.AI_WAIT_RECHECK_MAX_ATTEMPTS || 4), 1),
    6
  ),
  aiWaitRecheckMinConfidence: Math.max(
    Number(process.env.AI_WAIT_RECHECK_MIN_CONFIDENCE || 60),
    0
  ),

  // V1.3.9.2: WAIT 55–59% só entra na watchlist quando o setup
  // técnico já estiver forte o suficiente.
  aiWaitConditionalMinConfidence: Math.max(
    Number(process.env.AI_WAIT_CONDITIONAL_MIN_CONFIDENCE || 55),
    0
  ),
  aiWaitConditionalScore: Math.max(
    Number(process.env.AI_WAIT_CONDITIONAL_SCORE || 80),
    0
  ),
  aiWaitConditionalOiPct: Number(
    process.env.AI_WAIT_CONDITIONAL_OI_PCT || 1.00
  ),
  aiWaitConditionalVolumeRatio: Math.max(
    Number(process.env.AI_WAIT_CONDITIONAL_VOLUME_RATIO || 0.60),
    0
  ),

  // V1.3.9.3: WATCH é uma observação ativa, não entrada.
  // WATCH >= 60% pode ficar na mesma watchlist de recheck.
  aiWatchRecheckMinConfidence: Math.max(
    Number(process.env.AI_WATCH_RECHECK_MIN_CONFIDENCE || 60),
    0
  ),

  aiWaitRecheckStaleMin: Math.max(
    Number(process.env.AI_WAIT_RECHECK_STALE_MINUTES || 20),
    15
  ),
  aiWaitWatchMaxAgeMin: Math.max(
    Number(process.env.AI_WAIT_WATCH_MAX_AGE_MINUTES || 90),
    30
  ),

  adaptiveQualityEnabled:
    String(process.env.ADAPTIVE_QUALITY_ENABLED || 'true')
      .toLowerCase() !== 'false',

  adaptiveLowMinEdge:
    Math.max(
      5,
      Number(process.env.ADAPTIVE_LOW_MIN_EDGE || 8)
    ),

  adaptiveMidMinEdge:
    Math.max(
      5,
      Number(process.env.ADAPTIVE_MID_MIN_EDGE || 6)
    ),

  adaptiveLowMinVolume:
    Math.max(
      0.45,
      Number(process.env.ADAPTIVE_LOW_MIN_VOLUME || 0.60)
    ),

  adaptiveMidMinVolume:
    Math.max(
      0.45,
      Number(process.env.ADAPTIVE_MID_MIN_VOLUME || 0.55)
    ),

  confirmedEntryEnabled:
    String(process.env.CONFIRMED_ENTRY_ENABLED || 'true')
      .toLowerCase() !== 'false',

  confirmedEntryPullbackOnly:
    String(process.env.CONFIRMED_ENTRY_PULLBACK_ONLY || 'true')
      .toLowerCase() !== 'false',

  confirmedEntryMaxWaitBars:
    Math.max(
      4,
      Math.min(
        6,
        Number(process.env.CONFIRMED_ENTRY_MAX_WAIT_BARS || 4)
      )
    ),

  confirmedEntryMinVolumeRatio:
    Math.min(
      0.35,
      Math.max(
        0.20,
        Number(process.env.CONFIRMED_ENTRY_MIN_VOLUME_RATIO || 0.35)
      )
    ),

  confirmedEntryVolumeResumeMultiplier:
    Math.min(
      0.45,
      Math.max(
        0.30,
        Number(process.env.CONFIRMED_ENTRY_VOLUME_RESUME_MULTIPLIER || 0.45)
      )
    ),

  confirmedEntryMaxChaseAtr:
    Math.max(
      1.45,
      Number(process.env.CONFIRMED_ENTRY_MAX_CHASE_ATR || 1.45)
    ),

  confirmedEntryMaxOppositeExcursionAtr:
    Math.max(
      0.85,
      Number(process.env.CONFIRMED_ENTRY_MAX_OPPOSITE_EXCURSION_ATR || 0.85)
    ),

  confirmedEntryNotifyInvalidated:
    String(process.env.CONFIRMED_ENTRY_NOTIFY_INVALIDATED || 'true')
      .toLowerCase() !== 'false',

  confirmedEntrySmartOiEnabled:
    String(process.env.CONFIRMED_ENTRY_SMART_OI_ENABLED || 'true')
      .toLowerCase() !== 'false',

  confirmedEntryAllowSupportiveOi:
    String(process.env.CONFIRMED_ENTRY_ALLOW_SUPPORTIVE_OI || 'true')
      .toLowerCase() !== 'false',

  confirmedEntryAllowNeutralOi:
    String(process.env.CONFIRMED_ENTRY_ALLOW_NEUTRAL_OI || 'true')
      .toLowerCase() !== 'false',

  confirmedEntryNeutralOiMinVolumeRatio:
    Math.max(
      0,
      Number(process.env.CONFIRMED_ENTRY_NEUTRAL_OI_MIN_VOLUME_RATIO || 0)
    ),

  confirmedEntryNeutralOiRequireMacd:
    String(process.env.CONFIRMED_ENTRY_NEUTRAL_OI_REQUIRE_MACD || 'false')
      .toLowerCase() !== 'false',

  confirmedEntryStrongOiContraryPct:
    Math.max(
      0.55,
      Number(process.env.CONFIRMED_ENTRY_STRONG_OI_CONTRARY_PCT || 0.55)
    )
};

if (!cfg.token) throw new Error('BOT_TOKEN não configurado');

let activeChatId = cfg.chatId;
let pendingBlofinModeChange = null;
let updateOffset = 0;
let scanning = false;
const cooldown = new Map();

// Rastreamento em memória. Reinicia quando o serviço é reiniciado/deployado.
const activeSignals = new Map();
const resultHistory = [];
const aiHistory = [];

// V1.4.1: executor Hyperliquid TESTNET em DRY_RUN.
// Nenhuma chave privada é necessária nesta etapa.
const hyperExecutionHistory = [];
const hyperExecutionKeys = new Set();
let hyperExecutionPaused = false;

// Segurança: sempre inicia desarmado após deploy/restart.
// /harm arma somente TESTNET e somente se agent estiver aprovada.
let hyperSignedArmed = false;
let lastAiEvent = null;

// Último candidato que passou 100% pelo filtro técnico,
// mas ficou aguardando a janela gratuita da IA.
// Isso NÃO é sinal de entrada e nunca entra em activeSignals.
let pendingAiCandidate = null;

let lastScanReport = null;


// Controle de orçamento da camada IA para o plano gratuito.
let aiUsageDay = '';
let aiCallsToday = 0;              // tentativas/chamadas consumidas
let aiCompletedToday = 0;          // decisões válidas concluídas
let aiFailedToday = 0;             // análises que terminaram em falha
let aiRescueCallsToday = 0;        // requests extras feitos pelo rescue
let aiPriorityCallsToday = 0;
let aiWaitRecheckCallsToday = 0;
let aiLastCallAt = 0;
let lastAiSkipReason = '';
let lastAiCallMode = 'NORMAL';
const aiDecisionCache = new Map();

// V1.3.9: sinais que receberam WAIT ficam numa watchlist técnica.
// O registro guarda o estado do mercado na hora da decisão para comparar
// com os próximos candles fechados.
const aiWaitWatchlist = new Map();

// V1.7.8: PRE_CANDIDATE deixa de gastar IA.
// Fica numa watchlist puramente técnica até virar STANDARD
// ou expirar / cair em hard reject.
const technicalWatchlist = new Map();

// V1.9.1: IA aprova o primeiro trigger, mas o PAPER só entra
// após confirmação inteligente no próximo candle 5m fechado.
const confirmedEntryManager =
  new ConfirmedEntryManager({
    enabled:
      cfg.confirmedEntryEnabled,
    pullbackOnly:
      cfg.confirmedEntryPullbackOnly,
    maxWaitBars:
      cfg.confirmedEntryMaxWaitBars,
    minVolumeRatio:
      cfg.confirmedEntryMinVolumeRatio,
    volumeResumeMultiplier:
      cfg.confirmedEntryVolumeResumeMultiplier,
    maxChaseAtr:
      cfg.confirmedEntryMaxChaseAtr,
    maxOppositeExcursionAtr:
      cfg.confirmedEntryMaxOppositeExcursionAtr,
    requireTrend: true,
    require4h: false,
    requireOi: true,
    requireBtc: true,
    requireExhaustionOk: true,
    smartOiEnabled:
      cfg.confirmedEntrySmartOiEnabled,
    allowSupportiveOi:
      cfg.confirmedEntryAllowSupportiveOi,
    allowNeutralOi:
      cfg.confirmedEntryAllowNeutralOi,
    neutralOiMinVolumeRatio:
      cfg.confirmedEntryNeutralOiMinVolumeRatio,
    neutralOiRequireMacd:
      cfg.confirmedEntryNeutralOiRequireMacd,
    strongOiContraryPct:
      cfg.confirmedEntryStrongOiContraryPct
  });

const universeManager =
  new LiquidUniverseManager({
    seedBases:
      DEFAULT_LIQUID_UNIVERSE_BASES,
    maxSize:
      cfg.dynamicUniverseSize,
    minQuoteVolume:
      cfg.minVolume,
    coreEveryScans: 4,
    hotEveryScans: 4,
    hotSize: 12
  });

let lastUniverseRefreshAt = 0;
let lastUniverseRefreshError = '';

function baseFromSymbol(symbol) {
  return String(symbol || '')
    .toUpperCase()
    .replace(/[-_/]/g, '')
    .replace(/USDT.*$/, '')
    .replace(/PERP.*$/, '');
}


function technicalWatchKey(
  signal
) {
  return (
    `${String(signal?.symbol || '').toUpperCase()}:` +
    `${String(signal?.side || '').toUpperCase()}`
  );
}

function pruneTechnicalWatchlist() {
  const ttlMs =
    cfg.aiTechnicalWatchTtlMin *
    60_000;

  const now =
    Date.now();

  for (
    const [key, item] of
    technicalWatchlist.entries()
  ) {
    if (
      !item?.updatedAt ||
      now -
        item.updatedAt >
        ttlMs
    ) {
      technicalWatchlist.delete(
        key
      );
    }
  }

  if (
    technicalWatchlist.size >
    cfg.aiTechnicalWatchMax
  ) {
    const ordered =
      [...technicalWatchlist.entries()]
        .sort(
          (a, b) =>
            Number(
              b[1]?.score ||
              0
            ) -
            Number(
              a[1]?.score ||
              0
            )
        );

    technicalWatchlist.clear();

    for (
      const [key, item] of
      ordered.slice(
        0,
        cfg.aiTechnicalWatchMax
      )
    ) {
      technicalWatchlist.set(
        key,
        item
      );
    }
  }
}

function updateTechnicalWatchlist({
  preCandidates = [],
  mathSignals = [],
  snapshots = []
} = {}) {
  if (
    !cfg.aiEfficiencyGuardEnabled
  ) {
    technicalWatchlist.clear();

    return {
      watch: [],
      hardRejected: []
    };
  }

  pruneTechnicalWatchlist();

  for (
    const signal of
    mathSignals
  ) {
    technicalWatchlist.delete(
      technicalWatchKey(
        signal
      )
    );
  }

  const hardRejected = [];
  const watch = [];

  for (
    const signal of
    preCandidates
  ) {
    const assessment =
      classifyAIEfficiencyCandidate(
        {
          ...signal,
          candidateTier:
            'PRE_CANDIDATE'
        },
        {
          preCandidateMinScore:
            cfg.preCandidateMinScore,
          hardMinVolumeRatio:
            cfg.hardMinVolumeRatio,
          hardDistanceAtr:
            cfg.aiHardRejectDistanceAtr,
          contextualOiMinPct:
            cfg.contextualOiMinPct
        }
      );

    const key =
      technicalWatchKey(
        signal
      );

    if (
      assessment.class ===
      'HARD_REJECT'
    ) {
      technicalWatchlist.delete(
        key
      );

      hardRejected.push({
        ...signal,
        aiEfficiency:
          assessment
      });

      continue;
    }

    const item = {
      symbol:
        signal.symbol,
      side:
        signal.side,
      score:
        Number(
          signal.score ||
          0
        ),
      volumeRatio:
        adaptiveVolumeRatio(
          signal
        ),
      oiPct:
        Number(
          signal.oiPct ||
          0
        ),
      reason:
        signal.rejectionReason ||
        signal.rejectionReasons?.[0] ||
        'aguardando melhora técnica',
      updatedAt:
        Date.now(),
      firstSeenAt:
        technicalWatchlist.get(
          key
        )?.firstSeenAt ||
        Date.now()
    };

    technicalWatchlist.set(
      key,
      item
    );

    watch.push({
      ...signal,
      aiEfficiency:
        assessment
    });
  }

  const currentKeys =
    new Set(
      snapshots.map(
        s =>
          technicalWatchKey(
            s
          )
      )
    );

  const validKeys =
    new Set([
      ...preCandidates.map(
        s =>
          technicalWatchKey(
            s
          )
      ),
      ...mathSignals.map(
        s =>
          technicalWatchKey(
            s
          )
      )
    ]);

  for (
    const key of
    currentKeys
  ) {
    if (
      !validKeys.has(
        key
      )
    ) {
      technicalWatchlist.delete(
        key
      );
    }
  }

  pruneTechnicalWatchlist();

  return {
    watch,
    hardRejected
  };
}


function addAdaptiveQualityWatch(
  signal,
  assessment
) {
  const key =
    technicalWatchKey(
      signal
    );

  const previous =
    technicalWatchlist.get(
      key
    );

  technicalWatchlist.set(
    key,
    {
      symbol:
        signal.symbol,
      side:
        signal.side,
      score:
        Number(
          signal.score ||
          0
        ),
      volumeRatio:
        adaptiveVolumeRatio(
          signal
        ),
      oiPct:
        Number(
          signal.oiPct ||
          0
        ),
      reason:
        `Adaptive ${assessment.tier}: ` +
        (
          assessment.reasons?.[0] ||
          'aguardando setup mais forte'
        ),
      updatedAt:
        Date.now(),
      firstSeenAt:
        previous?.firstSeenAt ||
        Date.now(),
      qualityTier:
        assessment.tier
    }
  );
}

function technicalWatchlistText() {
  pruneTechnicalWatchlist();

  if (
    !technicalWatchlist.size
  ) {
    return (
      '🟡 <b>WATCH TÉCNICA SEM IA</b>\n' +
      'Nenhum pré-candidato aguardando melhora.'
    );
  }

  const items =
    [...technicalWatchlist.values()]
      .sort(
        (a, b) =>
          b.score -
          a.score
      )
      .slice(
        0,
        8
      );

  const lines = [
    `🟡 <b>WATCH TÉCNICA SEM IA</b> · ${technicalWatchlist.size}`,
    '<i>Pré-candidatos são rechecados pelo scanner e só chamam IA quando viram STANDARD.</i>',
    ''
  ];

  for (
    const item of
    items
  ) {
    lines.push(
      `• ${item.symbol} ${item.side} · score ${item.score} · ` +
      `vol ${item.volumeRatio.toFixed(2)}x · ` +
      `OI ${item.oiPct >= 0 ? '+' : ''}${item.oiPct.toFixed(2)}%`
    );
  }

  return lines.join(
    '\n'
  );
}

function urgentScanBases() {
  const values = [];

  for (const symbol of paperOpenSymbols()) {
    const base = baseFromSymbol(symbol);
    if (base) values.push(base);
  }

  for (const base of confirmedEntryManager.bases()) {
    if (base) values.push(base);
  }

  for (const watch of aiWaitWatchlist.values()) {
    const base = baseFromSymbol(watch.symbol);
    if (base) values.push(base);
  }

  pruneTechnicalWatchlist();

  for (
    const watch of
    technicalWatchlist.values()
  ) {
    const base =
      baseFromSymbol(
        watch.symbol
      );

    if (base) {
      values.push(base);
    }
  }

  if (pendingAiCandidate?.symbol) {
    const base = baseFromSymbol(pendingAiCandidate.symbol);
    if (base) values.push(base);
  }

  return [...new Set(values)]
    .filter(base => base && base !== 'USDT');
}

async function refreshDynamicUniverse(
  force = false
) {
  const due =
    force ||
    !lastUniverseRefreshAt ||
    Date.now() -
      lastUniverseRefreshAt >=
      cfg.universeRefreshMin *
        60_000;

  if (!due) {
    return universeManager.status();
  }

  try {
    const markets =
      await futureMarkets();

    universeManager.setAvailableMarkets(
      markets
    );

    lastUniverseRefreshAt =
      Date.now();

    lastUniverseRefreshError = '';
  } catch (error) {
    lastUniverseRefreshError =
      String(
        error?.message ||
        error
      )
        .replace(/\s+/g, ' ')
        .slice(0, 220);

    console.error(
      '[universe] refresh falhou:',
      lastUniverseRefreshError
    );
  }

  return universeManager.status();
}

function nextAutomaticScanBatch() {
  return universeManager.nextBatch({
    size:
      cfg.scanBatchSize,
    urgentBases:
      urgentScanBases()
  });
}

function scanSchedulerText() {
  const urgent =
    urgentScanBases();

  const status =
    universeManager.status();

  return (
    `⏱ <b>Scheduler 1 minuto</b>\n` +
    `Lote: ${cfg.scanBatchSize} moedas por scan\n` +
    `🌐 Universo líquido dinâmico: ${status.size}/${cfg.dynamicUniverseSize} ativos\n` +
    `👀 Volume 24h já observado: ${status.observed} · acima de ${Math.round(cfg.minVolume / 1e6)}M: ${status.liquid}\n` +
    `🔥 Top volume observado: ${status.top.length ? status.top.join(' · ') : 'aprendendo o universo...'}\n` +
    `🔄 Ciclo esperado: ~${Math.ceil(cfg.dynamicUniverseSize / cfg.scanBatchSize)}–${Math.ceil(cfg.dynamicUniverseSize / Math.max(2, cfg.scanBatchSize - 1))} min\n` +
    `₿ BTC/ETH/SOL: revisão periódica, não ocupam slot em todo scan\n` +
    `📌 WATCH/PAPER/ARMED prioritários: ${urgent.length ? urgent.join(', ') : 'nenhum'}\n` +
    `🟠 Confirmed Entry ARMED: ${confirmedEntryManager.size()}\n` +
    `🟡 Watch técnica sem IA: ${technicalWatchlist.size}\n` +
    `Último lote: ${status.lastBatch.length ? status.lastBatch.join(', ') : 'ainda não executado'}` +
    `${lastUniverseRefreshError ? `\n⚠️ Último refresh: ${lastUniverseRefreshError}` : ''}`
  );
}

function aiDayKey(ts = Date.now()) {
  return new Date(ts).toISOString().slice(0, 10);
}

function refreshAIBudgetDay() {
  const today = aiDayKey();
  if (today !== aiUsageDay) {
    aiUsageDay = today;
    aiCallsToday = 0;
    aiCompletedToday = 0;
    aiFailedToday = 0;
    aiRescueCallsToday = 0;
    aiPriorityCallsToday = 0;
    aiWaitRecheckCallsToday = 0;
    aiLastCallAt = 0;
    lastAiSkipReason = '';
    lastAiCallMode = 'NORMAL';
    aiDecisionCache.clear();
  }
}

function aiBudgetStats() {
  refreshAIBudgetDay();
  return {
    used: Math.min(
      aiCallsToday,
      cfg.aiDailyLimit
    ),
    completed: aiCompletedToday,
    failed: aiFailedToday,
    rescueCalls: aiRescueCallsToday,
    limit: cfg.aiDailyLimit,
    remaining: Math.max(
      0,
      cfg.aiDailyLimit -
      Math.min(
        aiCallsToday,
        cfg.aiDailyLimit
      )
    ),
    minGapMin: cfg.aiMinGapMin,
    cacheMin: cfg.aiCacheMin,
    priorityEnabled: cfg.aiPriorityEnabled,
    priorityUsed: aiPriorityCallsToday,
    priorityLimit: cfg.aiPriorityDailyLimit,
    priorityGapMin: cfg.aiPriorityGapMin,
    priorityScore: cfg.aiPriorityScore,
    priorityVolumeRatio: cfg.aiPriorityVolumeRatio,
    priorityOiPct: cfg.aiPriorityOiPct,
    priorityCacheMin: cfg.aiPriorityCacheMin,
    superScalpGapMin: cfg.aiSuperScalpGapMin,
    superScalpScore: cfg.aiSuperScalpScore,
    superScalpVolumeRatio: cfg.aiSuperScalpVolumeRatio,
    superScalpOiPct: cfg.aiSuperScalpOiPct,
    superScalpCacheMin: cfg.aiSuperScalpCacheMin,
    waitRecheckEnabled: cfg.aiWaitRecheckEnabled,
    waitRecheckUsed: aiWaitRecheckCallsToday,
    waitRecheckLimit: cfg.aiWaitRecheckDailyLimit,
    waitRecheckGapMin: cfg.aiWaitRecheckGapMin,
    waitRecheckMaxAttempts: cfg.aiWaitRecheckMaxAttempts,
    waitWatching: aiWaitWatchlist.size
  };
}

function aiCacheKey(signal) {
  return `${signal.symbol}:${signal.side}`;
}

function cacheTtlMin(signal, item = null) {
  const modeNow = aiPriorityClass(signal);
  const modeAtSave = String(item?.priorityClassAtSave || '');

  if (
    modeNow === 'SUPER_SCALP' ||
    modeAtSave === 'SUPER_SCALP'
  ) {
    return Math.min(
      cfg.aiCacheMin,
      cfg.aiSuperScalpCacheMin
    );
  }

  const priorityNow =
    modeNow === 'SCALP_STRONG';

  const priorityAtSave =
    Boolean(item?.priorityAtSave) ||
    modeAtSave === 'SCALP_STRONG';

  return (priorityNow || priorityAtSave)
    ? Math.min(cfg.aiCacheMin, cfg.aiPriorityCacheMin)
    : cfg.aiCacheMin;
}


function waitWatchKey(signal) {
  return `${signal.symbol}:${signal.side}`;
}

function finiteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function directionalRsiHeat(signal) {
  const values = [
    signal?.t5?.rsi,
    signal?.t15?.rsi,
    signal?.t1h?.rsi,
    signal?.t4h?.rsi
  ]
    .map(Number)
    .filter(Number.isFinite);

  if (!values.length) return 50;

  // Quanto maior, mais "esticado" na direção da operação.
  if (signal.side === 'SHORT') {
    return 100 - Math.min(...values);
  }

  return Math.max(...values);
}

function emaStretchPct(signal) {
  const price = finiteNumber(signal?.t5?.price ?? signal?.t15?.price, NaN);
  const ema20 = finiteNumber(signal?.t5?.ema20 ?? signal?.t15?.ema20, NaN);

  if (!Number.isFinite(price) || !Number.isFinite(ema20) || ema20 === 0) {
    return 0;
  }

  return Math.abs((price - ema20) / ema20) * 100;
}

function waitSnapshot(signal) {
  return {
    score: finiteNumber(signal?.score),
    volumeRatio: finiteNumber(signal?.t5?.volumeRatio ?? signal?.t15?.volumeRatio),
    oiPct: finiteNumber(signal?.oiPct),
    rsiHeat: directionalRsiHeat(signal),
    stretchPct: emaStretchPct(signal),
    barTime: finiteNumber(signal?.t5?.openTime ?? signal?.t15?.openTime),
    rsi5: finiteNumber(signal?.t5?.rsi, 50),
    rsi15: finiteNumber(signal?.t15?.rsi, 50),
    rsi1h: finiteNumber(signal?.t1h?.rsi, 50),
    rsi4h: finiteNumber(signal?.t4h?.rsi, 50)
  };
}

function clearWaitWatch(signalOrKey) {
  const key = typeof signalOrKey === 'string'
    ? signalOrKey
    : waitWatchKey(signalOrKey);

  aiWaitWatchlist.delete(key);
}


function waitWatchEligibility(signal, ai) {
  if (!cfg.aiWaitRecheckEnabled) {
    return {
      eligible: false,
      mode: 'OFF',
      reason: 'recheck de observação desativado'
    };
  }

  const decision = String(ai?.decision || '').toUpperCase();

  if (!['WAIT', 'WATCH'].includes(decision)) {
    return {
      eligible: false,
      mode: 'NOT_OBSERVATION',
      reason: `decisão ${decision || 'vazia'}`
    };
  }

  if (signal?.candidateTier === 'PRE_CANDIDATE') {
    return {
      eligible: false,
      mode: 'PRE_CANDIDATE',
      reason: 'pré-candidato não entra na watchlist ativa'
    };
  }

  const confidence = Number(ai?.confidence || 0);
  const score = Number(signal?.score || 0);
  const oiPct = Number(signal?.oiPct || 0);
  const volumeRatio = Number(signal?.t15?.volumeRatio || 0);

  // WATCH: é observação explícita da IA. Não vira entrada,
  // mas WATCH >= 60% fica acompanhado para nova análise.
  if (decision === 'WATCH') {
    if (confidence >= cfg.aiWatchRecheckMinConfidence) {
      return {
        eligible: true,
        mode: 'WATCH',
        reason:
          `WATCH ${Math.round(confidence)}% >= ` +
          `${cfg.aiWatchRecheckMinConfidence}%`
      };
    }

    return {
      eligible: false,
      mode: 'WATCH_LOW_CONFIDENCE',
      reason:
        `WATCH ${Math.round(confidence)}% abaixo de ` +
        `${cfg.aiWatchRecheckMinConfidence}%`
    };
  }

  // WAIT padrão: >=60%.
  if (confidence >= cfg.aiWaitRecheckMinConfidence) {
    return {
      eligible: true,
      mode: 'WAIT_STANDARD',
      reason:
        `WAIT ${Math.round(confidence)}% >= ` +
        `${cfg.aiWaitRecheckMinConfidence}%`
    };
  }

  // WAIT condicional: 55–59% + setup técnico forte.
  const conditional =
    confidence >= cfg.aiWaitConditionalMinConfidence &&
    confidence < cfg.aiWaitRecheckMinConfidence &&
    score >= cfg.aiWaitConditionalScore &&
    oiPct >= cfg.aiWaitConditionalOiPct &&
    volumeRatio >= cfg.aiWaitConditionalVolumeRatio;

  if (conditional) {
    return {
      eligible: true,
      mode: 'WAIT_CONDITIONAL',
      reason:
        `WAIT ${Math.round(confidence)}% aceito por setup forte · ` +
        `score ${score} · vol ${volumeRatio.toFixed(2)}x · ` +
        `OI ${oiPct >= 0 ? '+' : ''}${oiPct.toFixed(2)}%`
    };
  }

  return {
    eligible: false,
    mode: 'WAIT_LOW_CONFIDENCE',
    reason:
      `WAIT ${Math.round(confidence)}% abaixo do mínimo; ` +
      `regra condicional exige ${cfg.aiWaitConditionalMinConfidence}%+ · ` +
      `score ${cfg.aiWaitConditionalScore}+ · ` +
      `vol ${cfg.aiWaitConditionalVolumeRatio.toFixed(2)}x+ · ` +
      `OI +${cfg.aiWaitConditionalOiPct.toFixed(2)}%+`
  };
}

function registerWaitDecision(signal, ai) {
  const eligibility = waitWatchEligibility(signal, ai);
  const key = waitWatchKey(signal);

  if (!eligibility.eligible) {
    clearWaitWatch(key);

    console.log(
      `[wait-recheck] ${signal.symbol}: fora da watchlist — ` +
      `${eligibility.reason}`
    );

    return;
  }

  const previous = aiWaitWatchlist.get(key);
  const wasRecheck = ai.callMode === 'RECHECK';

  aiWaitWatchlist.set(key, {
    symbol: signal.symbol,
    side: signal.side,
    createdAt: previous?.createdAt || Date.now(),
    lastDecisionAt: Date.now(),
    lastBarTime: finiteNumber(signal?.t5?.openTime ?? signal?.t15?.openTime),
    attempts: wasRecheck
      ? Math.min((previous?.attempts || 0) + 1, cfg.aiWaitRecheckMaxAttempts)
      : (previous?.attempts || 0),
    decision: String(ai.decision || 'WAIT').toUpperCase(),
    confidence: Number(ai.confidence || 0),
    reason: String(ai.reason || '').slice(0, 260),
    eligibilityMode: eligibility.mode,
    eligibilityReason: eligibility.reason,
    baseline: waitSnapshot(signal)
  });

  console.log(
    `[wait-recheck] ${signal.symbol}: entrou na watchlist ` +
    `[${eligibility.mode}] — ${eligibility.reason}`
  );
}

function waitRecheckAssessment(signal) {
  if (!cfg.aiWaitRecheckEnabled) {
    return { ready: false, reason: 'recheck de observação desativado' };
  }

  const key = waitWatchKey(signal);
  const watch = aiWaitWatchlist.get(key);

  if (!watch) {
    return { ready: false, reason: 'não está na watchlist de observação' };
  }

  const ageMin = (Date.now() - watch.createdAt) / 60_000;

  if (ageMin > cfg.aiWaitWatchMaxAgeMin) {
    aiWaitWatchlist.delete(key);
    aiDecisionCache.delete(key);

    return {
      ready: false,
      expired: true,
      reason: `${watch.decision || 'OBSERVAÇÃO'} expirou após ${Math.round(ageMin)} min`
    };
  }

  if ((watch.attempts || 0) >= cfg.aiWaitRecheckMaxAttempts) {
    return {
      ready: false,
      exhausted: true,
      reason:
        `máximo de ${cfg.aiWaitRecheckMaxAttempts} rechecks atingido`
    };
  }

  if (aiWaitRecheckCallsToday >= cfg.aiWaitRecheckDailyLimit) {
    return {
      ready: false,
      quota: true,
      reason:
        `cota diária de recheck de observação atingida ` +
        `(${aiWaitRecheckCallsToday}/${cfg.aiWaitRecheckDailyLimit})`
    };
  }

  const nowSnap = waitSnapshot(signal);
  const base = watch.baseline || {};

  if (
    !nowSnap.barTime ||
    !watch.lastBarTime ||
    nowSnap.barTime <= watch.lastBarTime
  ) {
    return {
      ready: false,
      reason: 'aguardando novo candle fechado de 5m'
    };
  }

  const sinceDecisionMin =
    (Date.now() - watch.lastDecisionAt) / 60_000;

  if (sinceDecisionMin < cfg.aiWaitRecheckGapMin) {
    return {
      ready: false,
      reason:
        `novo candle detectado; janela de recheck em ~` +
        `${Math.max(1, Math.ceil(cfg.aiWaitRecheckGapMin - sinceDecisionMin))} min`
    };
  }

  const scoreDelta = nowSnap.score - finiteNumber(base.score);
  const volumeDelta =
    nowSnap.volumeRatio - finiteNumber(base.volumeRatio);
  const oiDelta = nowSnap.oiPct - finiteNumber(base.oiPct);
  const heatReduction =
    finiteNumber(base.rsiHeat, 50) - nowSnap.rsiHeat;
  const stretchReduction =
    finiteNumber(base.stretchPct) - nowSnap.stretchPct;

  const wasHot = finiteNumber(base.rsiHeat, 50) >= 70;
  const cooledBelow70 =
    wasHot && nowSnap.rsiHeat < 70;

  const meaningfulReasons = [];

  if (cooledBelow70) {
    meaningfulReasons.push('RSI saiu da zona esticada');
  } else if (heatReduction >= 2) {
    meaningfulReasons.push(`RSI esfriou ${heatReduction.toFixed(1)} pts`);
  }

  if (scoreDelta >= 5) {
    meaningfulReasons.push(`score melhorou +${scoreDelta.toFixed(0)}`);
  }

  if (volumeDelta >= 0.20) {
    meaningfulReasons.push(`volume melhorou +${volumeDelta.toFixed(2)}x`);
  }

  if (oiDelta >= 0.25) {
    meaningfulReasons.push(`OI melhorou +${oiDelta.toFixed(2)} p.p.`);
  }

  if (stretchReduction >= 0.25) {
    meaningfulReasons.push(
      `distância da EMA20 reduziu ${stretchReduction.toFixed(2)} p.p.`
    );
  }

  // Mesmo sem melhora numérica clara, não deixamos WAIT/WATCH preso para sempre:
  // após 30 min e com novo candle fechado, a IA pode revisar o contexto.
  if (
    !meaningfulReasons.length &&
    sinceDecisionMin >= cfg.aiWaitRecheckStaleMin
  ) {
    meaningfulReasons.push(
      `${watch.decision || 'OBSERVAÇÃO'} com ${Math.round(sinceDecisionMin)} min e novo candle fechado`
    );
  }

  if (!meaningfulReasons.length) {
    return {
      ready: false,
      reason: 'novo candle fechado, mas ainda sem melhora suficiente',
      scoreDelta,
      volumeDelta,
      oiDelta,
      heatReduction,
      stretchReduction
    };
  }

  return {
    ready: true,
    reason: meaningfulReasons.join(' · '),
    scoreDelta,
    volumeDelta,
    oiDelta,
    heatReduction,
    stretchReduction,
    previousConfidence: watch.confidence,
    previousReason: watch.reason,
    attempts: watch.attempts || 0
  };
}

function reconcileWaitWatchlist(snapshots) {
  const bySymbol = new Map(
    (snapshots || []).map(s => [s.symbol, s])
  );

  for (const [key, watch] of [...aiWaitWatchlist.entries()]) {
    const current = bySymbol.get(watch.symbol);

    if (!current) continue;

    // Se a direção mudou ou o filtro técnico deixou de aprovar,
    // aquele WAIT perdeu validade.
    if (
      current.side !== watch.side ||
      !current.gates?.mathApproved
    ) {
      aiWaitWatchlist.delete(key);
      aiDecisionCache.delete(key);

      console.log(
        `[wait-recheck] ${watch.symbol}: removido da watchlist — ` +
        `${current.side !== watch.side ? 'direção mudou' : 'filtro técnico perdeu confirmação'}`
      );
    }
  }
}

function waitWatchlistText() {
  if (!aiWaitWatchlist.size) {
    return '⏳ Nenhum WAIT/WATCH está em observação para recheck.';
  }

  const lines = [
    '🔄 <b>Observações ativas da IA</b>',
    ''
  ];

  for (const watch of [...aiWaitWatchlist.values()].slice(0, 5)) {
    const ageMin = Math.max(
      0,
      Math.floor((Date.now() - watch.lastDecisionAt) / 60_000)
    );

    let entryRule = 'PADRÃO';

    if (watch.eligibilityMode === 'WAIT_CONDITIONAL') {
      entryRule = 'WAIT CONDICIONAL 55–59%';
    } else if (watch.eligibilityMode === 'WAIT_STANDARD') {
      entryRule = 'WAIT PADRÃO 60%+';
    } else if (watch.eligibilityMode === 'WATCH') {
      entryRule = 'WATCH 60%+';
    }

    lines.push(
      `👀 <b>${watch.symbol} ${watch.side}</b> — ` +
      `${watch.decision || 'OBS'} ${Math.round(watch.confidence)}%\n` +
      `🕯 Aguardando novo candle + melhora · ${ageMin} min desde a decisão\n` +
      `🔁 Rechecks: ${watch.attempts}/${cfg.aiWaitRecheckMaxAttempts}\n` +
      `🧷 Entrada na watchlist: ${entryRule}\n` +
      `${watch.reason}`
    );
  }

  return lines.join('\n');
}


function getCachedAI(signal) {
  const key = aiCacheKey(signal);
  const item = aiDecisionCache.get(key);

  if (!item) return null;

  const ttlMin = cacheTtlMin(signal, item);
  const ageMs = Date.now() - item.at;

  // WAIT/WATCH usam uma política especial: permanecem em cache até surgir
  // um gatilho real de recheck. Assim evitamos gastar chamadas apenas
  // porque o TTL comum venceu antes de fechar um candle.
  if (['WAIT', 'WATCH'].includes(item.ai?.decision)) {
    const assessment = waitRecheckAssessment(signal);

    if (assessment.ready) {
      aiDecisionCache.delete(key);
      signal._aiWaitRecheck = assessment;

      console.log(
        `[wait-recheck] ${signal.symbol}: gatilho — ${assessment.reason}`
      );

      return null;
    }

    const watch = aiWaitWatchlist.get(key);

    if (watch) {
      return {
        ...item.ai,
        cached: true,
        cacheAgeMin: ageMs / 60_000,
        cacheTtlMin: cfg.aiWaitWatchMaxAgeMin,
        waitWatching: true,
        waitRecheckReason: assessment.reason
      };
    }
  }

  if (ageMs > ttlMin * 60_000) {
    aiDecisionCache.delete(key);
    return null;
  }

  return {
    ...item.ai,
    cached: true,
    cacheAgeMin: ageMs / 60_000,
    cacheTtlMin: ttlMin
  };
}

function saveCachedAI(signal, ai) {
  aiDecisionCache.set(aiCacheKey(signal), {
    at: Date.now(),
    priorityAtSave: isPriorityAICandidate(signal),
    priorityClassAtSave: aiPriorityClass(signal),
    ai: { ...ai, cached: false }
  });
}

function adaptiveVolumeRatio(signal) {
  return Math.max(
    Number(signal?.t5?.volumeRatio || 0),
    Number(signal?.t15?.volumeRatio || 0)
  );
}

function aiPriorityClass(signal) {
  if (!cfg.aiPriorityEnabled) return 'NORMAL';
  if (!signal || signal.candidateTier !== 'STANDARD') return 'NORMAL';

  const score = Number(signal.score || 0);
  const volumeRatio = adaptiveVolumeRatio(signal);
  const oiPct = Number(signal.oiPct || 0);

  if (
    score >= cfg.aiSuperScalpScore &&
    volumeRatio >= cfg.aiSuperScalpVolumeRatio &&
    oiPct >= cfg.aiSuperScalpOiPct
  ) {
    return 'SUPER_SCALP';
  }

  if (
    score >= cfg.aiPriorityScore &&
    volumeRatio >= cfg.aiPriorityVolumeRatio &&
    oiPct >= cfg.aiPriorityOiPct
  ) {
    return 'SCALP_STRONG';
  }

  return 'NORMAL';
}

function aiPriorityRank(signal) {
  const mode = aiPriorityClass(signal);

  if (mode === 'SUPER_SCALP') return 2;
  if (mode === 'SCALP_STRONG') return 1;
  return 0;
}

function isPriorityAICandidate(signal) {
  return aiPriorityClass(signal) !== 'NORMAL';
}

function aiCallPermission(signal) {
  refreshAIBudgetDay();

  if (aiCallsToday >= cfg.aiDailyLimit) {
    lastAiSkipReason =
      `limite diário gratuito atingido (${aiCallsToday}/${cfg.aiDailyLimit})`;

    return {
      allowed: false,
      mode: 'BLOCKED',
      priorityEligible: isPriorityAICandidate(signal),
      reason: lastAiSkipReason
    };
  }

  const now = Date.now();
  const elapsedMs = aiLastCallAt
    ? now - aiLastCallAt
    : Number.POSITIVE_INFINITY;

  // V1.3.9.3: WAIT/WATCH com novo candle/melhora podem usar uma janela própria.
  if (signal?._aiWaitRecheck?.ready) {
    if (aiWaitRecheckCallsToday >= cfg.aiWaitRecheckDailyLimit) {
      lastAiSkipReason =
        `cota de recheck de observação atingida ` +
        `(${aiWaitRecheckCallsToday}/${cfg.aiWaitRecheckDailyLimit})`;

      return {
        allowed: false,
        mode: 'BLOCKED',
        priorityEligible: isPriorityAICandidate(signal),
        recheckEligible: true,
        reason: lastAiSkipReason
      };
    }

    const recheckGapMs = cfg.aiWaitRecheckGapMin * 60_000;

    if (!aiLastCallAt || elapsedMs >= recheckGapMs) {
      lastAiSkipReason = '';

      return {
        allowed: true,
        mode: 'RECHECK',
        priorityEligible: isPriorityAICandidate(signal),
        recheckEligible: true,
        reason: signal._aiWaitRecheck.reason
      };
    }

    const waitMs = Math.max(0, recheckGapMs - elapsedMs);
    const mins = Math.max(1, Math.ceil(waitMs / 60_000));

    lastAiSkipReason =
      `recheck de observação em ~${mins} min`;

    return {
      allowed: false,
      mode: 'BLOCKED',
      priorityEligible: isPriorityAICandidate(signal),
      recheckEligible: true,
      reason: lastAiSkipReason
    };
  }

  const normalGapMs = cfg.aiMinGapMin * 60_000;

  const priorityClass =
    aiPriorityClass(signal);

  const priorityEligible =
    priorityClass !== 'NORMAL';

  // V1.5.5:
  // Mesmo quando a janela NORMAL também está aberta, preservamos a
  // classificação real do candidato. Assim um SUPER_SCALP aparece e é
  // contabilizado como SUPER_SCALP, e não como NORMAL.
  if (!aiLastCallAt || elapsedMs >= normalGapMs) {
    lastAiSkipReason = '';

    return {
      allowed: true,
      mode: priorityEligible
        ? priorityClass
        : 'NORMAL',
      priorityEligible,
      priorityClass,
      reason: ''
    };
  }

  if (priorityEligible) {
    if (aiPriorityCallsToday >= cfg.aiPriorityDailyLimit) {
      const normalWaitMs = Math.max(0, normalGapMs - elapsedMs);
      const mins = Math.max(1, Math.ceil(normalWaitMs / 60_000));

      lastAiSkipReason =
        `cota rápida da IA atingida ` +
        `(${aiPriorityCallsToday}/${cfg.aiPriorityDailyLimit}); ` +
        `janela normal em ~${mins} min`;

      return {
        allowed: false,
        mode: 'BLOCKED',
        priorityEligible: true,
        priorityClass,
        reason: lastAiSkipReason
      };
    }

    const fastGapMin =
      priorityClass === 'SUPER_SCALP'
        ? cfg.aiSuperScalpGapMin
        : cfg.aiPriorityGapMin;

    const fastGapMs =
      fastGapMin * 60_000;

    if (elapsedMs >= fastGapMs) {
      lastAiSkipReason = '';

      return {
        allowed: true,
        mode: priorityClass,
        priorityEligible: true,
        priorityClass,
        reason: ''
      };
    }

    const priorityWaitMs =
      Math.max(0, fastGapMs - elapsedMs);

    const mins =
      Math.max(
        1,
        Math.ceil(priorityWaitMs / 60_000)
      );

    const label =
      priorityClass === 'SUPER_SCALP'
        ? 'SUPER SCALP'
        : 'SCALP FORTE';

    lastAiSkipReason =
      `${label}: próxima chamada IA em ~${mins} min`;

    return {
      allowed: false,
      mode: 'BLOCKED',
      priorityEligible: true,
      priorityClass,
      reason: lastAiSkipReason
    };
  }

  const waitMs = Math.max(0, normalGapMs - elapsedMs);
  const mins = Math.max(1, Math.ceil(waitMs / 60_000));

  lastAiSkipReason =
    `economia do plano grátis: próxima chamada em ~${mins} min`;

  return {
    allowed: false,
    mode: 'BLOCKED',
    priorityEligible: false,
    reason: lastAiSkipReason
  };
}

function registerAICall(mode = 'NORMAL') {
  refreshAIBudgetDay();

  const usage =
    clampDailyUsage(
      aiCallsToday,
      1,
      cfg.aiDailyLimit
    );

  aiCallsToday =
    usage.nextUsed;

  aiLastCallAt = Date.now();
  lastAiCallMode = mode;

  if (
    mode === 'SCALP_STRONG' ||
    mode === 'SUPER_SCALP' ||
    mode === 'PRIORITY'
  ) {
    aiPriorityCallsToday += 1;
  }

  if (mode === 'RECHECK') {
    aiWaitRecheckCallsToday += 1;
  }

  lastAiSkipReason = '';
}

function registerAIExtraRequests(
  extraRequests,
  meta = null
) {
  const extra =
    Math.max(
      0,
      Number(
        extraRequests ||
        0
      )
    );

  if (!extra) {
    return {
      counted: 0,
      overflow: 0
    };
  }

  const usage =
    clampDailyUsage(
      aiCallsToday,
      extra,
      cfg.aiDailyLimit
    );

  aiCallsToday =
    usage.nextUsed;

  aiRescueCallsToday +=
    extra;

  if (meta) {
    meta.apiCalls +=
      usage.counted;

    meta.rescueCalls +=
      extra;
  }

  if (
    usage.overflow >
    0
  ) {
    console.warn(
      `[ai] cap lógico protegido: ${usage.overflow} request(s) extra não elevaram o contador além de ${cfg.aiDailyLimit}`
    );
  }

  return usage;
}

function aiWaitInfo(signal = null) {
  refreshAIBudgetDay();

  if (aiCallsToday >= cfg.aiDailyLimit) {
    return {
      blocked: true,
      minutes: null,
      mode: 'BLOCKED',
      priority: Boolean(signal && isPriorityAICandidate(signal)),
      text: `limite diário gratuito atingido (${aiCallsToday}/${cfg.aiDailyLimit})`
    };
  }

  if (!aiLastCallAt) {
    return {
      blocked: false,
      minutes: 0,
      mode: 'NORMAL',
      priority: Boolean(signal && isPriorityAICandidate(signal)),
      text: 'IA disponível agora'
    };
  }

  const elapsedMs = Date.now() - aiLastCallAt;
  const normalWaitMs =
    cfg.aiMinGapMin * 60_000 - elapsedMs;

  if (normalWaitMs <= 0) {
    return {
      blocked: false,
      minutes: 0,
      mode: 'NORMAL',
      priority: Boolean(signal && isPriorityAICandidate(signal)),
      text: 'IA disponível agora'
    };
  }

  const priorityClass =
    signal
      ? aiPriorityClass(signal)
      : 'NORMAL';

  const priority =
    priorityClass !== 'NORMAL' &&
    aiPriorityCallsToday < cfg.aiPriorityDailyLimit;

  if (priority) {
    const fastGapMin =
      priorityClass === 'SUPER_SCALP'
        ? cfg.aiSuperScalpGapMin
        : cfg.aiPriorityGapMin;

    const priorityWaitMs =
      fastGapMin * 60_000 - elapsedMs;

    const label =
      priorityClass === 'SUPER_SCALP'
        ? '🚀 SUPER SCALP'
        : '⚡ SCALP FORTE';

    if (priorityWaitMs <= 0) {
      return {
        blocked: false,
        minutes: 0,
        mode: priorityClass,
        priority: true,
        text: `${label}: IA disponível agora`
      };
    }

    const minutes = Math.max(
      1,
      Math.ceil(priorityWaitMs / 60_000)
    );

    return {
      blocked: true,
      minutes,
      mode: priorityClass,
      priority: true,
      text: `${label}: janela IA em ~${minutes} min`
    };
  }

  const minutes = Math.max(
    1,
    Math.ceil(normalWaitMs / 60_000)
  );

  return {
    blocked: true,
    minutes,
    mode: 'NORMAL',
    priority: false,
    text: `próxima chamada normal em ~${minutes} min`
  };
}

function setPendingAI(signal, reason = '') {
  const wait = aiWaitInfo(signal);

  pendingAiCandidate = {
    symbol: signal.symbol,
    dataSymbol: signal.dataSymbol,
    exchange: signal.exchange,
    side: signal.side,
    score: signal.score,
    entry: signal.entry,
    stop: signal.stop,
    tp1: signal.tp1,
    tp2: signal.tp2,
    tp3: signal.tp3,
    volumeRatio: adaptiveVolumeRatio(signal),
    oiPct: Number(signal.oiPct || 0),
    fundingRate: Number(signal.fundingRate || 0),
    quoteVolume: Number(signal.quoteVolume || 0),
    confirmation: signal.confirmation?.label || '',
    priorityEligible: isPriorityAICandidate(signal),
    waitMode: wait.mode,
    reason: reason || wait.text,
    lastAttemptError: null,
    lastAttemptAt: null,
    createdAt: Date.now()
  };
}

function clearPendingAI() {
  pendingAiCandidate = null;
}

function alertKey(s) {
  return `${s.symbol}:${s.side}`;
}

function trackKey(s) {
  return s.dataSymbol || s.symbol;
}

function canAlert(s) {
  const prev = cooldown.get(alertKey(s)) || 0;
  return Date.now() - prev >= cfg.cooldownMin * 60_000;
}

function markAlert(s) {
  cooldown.set(alertKey(s), Date.now());
}

function digitsFor(price) {
  const value = Math.abs(Number(price));
  if (!Number.isFinite(value) || value === 0) return 8;
  if (value >= 1000) return 2;
  if (value >= 1) return 4;
  if (value >= 0.1) return 5;
  if (value >= 0.01) return 6;
  if (value >= 0.001) return 7;
  if (value >= 0.0001) return 8;
  if (value >= 0.00001) return 9;
  if (value >= 0.000001) return 10;
  if (value >= 0.0000001) return 11;
  return 12;
}

function fmt(price, refPrice = price) {
  return Number(price).toFixed(digitsFor(refPrice));
}

function stageName(stage) {
  if (stage >= 3) return 'TP3';
  if (stage === 2) return 'TP2';
  if (stage === 1) return 'TP1';
  return 'sem alvo';
}

function addHistory(state, outcome) {
  const s = state.signal;
  const ai = s.ai || null;

  resultHistory.unshift({
    symbol: s.symbol,
    side: s.side,
    outcome,
    openedAt: state.openedAt,
    closedAt: Date.now(),

    // V1.3.6: guarda contexto do sinal para medir qualidade depois.
    score: Number(s.score || 0),
    aiDecision: ai?.decision || '—',
    aiConfidence: Number(ai?.confidence ?? NaN),
    aiModel: ai?.model || '—',
    aiCached: Boolean(ai?.cached),
    aiStyle: ai?.style || '—',
    aiRisk: ai?.risk || '—',

    entry: Number(s.entry || 0),
    stop: Number(s.stop || 0),
    tp1: Number(s.tp1 || 0),
    tp2: Number(s.tp2 || 0),
    tp3: Number(s.tp3 || 0)
  });

  if (resultHistory.length > 50) {
    resultHistory.length = 50;
  }
}

async function notify(text) {
  if (!activeChatId) return;
  await sendMessage(cfg.token, activeChatId, text);
}

async function closeTracked(state, outcome, text) {
  activeSignals.delete(trackKey(state.signal));
  addHistory(state, outcome);
  await notify(text);
}

async function updateTrackedSignals(snapshots) {
  if (!activeSignals.size) return;

  const snapBySymbol = new Map(
    snapshots.map(s => [s.dataSymbol, s])
  );

  for (const state of [...activeSignals.values()]) {
    const s = state.signal;
    const snap = snapBySymbol.get(s.dataSymbol);
    if (!snap) continue;

    // Não usa o mesmo candle de 15m em que o sinal nasceu,
    // evitando contar movimento anterior à entrada como TP/STOP.
    if (snap.t15.openTime <= state.openBarTime) {
      continue;
    }

    const high = snap.t15.high;
    const low = snap.t15.low;

    const isLong = s.side === 'LONG';

    const hitStop = isLong
      ? low <= s.stop
      : high >= s.stop;

    const hitTp1 = isLong
      ? high >= s.tp1
      : low <= s.tp1;

    const hitTp2 = isLong
      ? high >= s.tp2
      : low <= s.tp2;

    const hitTp3 = isLong
      ? high >= s.tp3
      : low <= s.tp3;

    const highestNow = hitTp3 ? 3 : hitTp2 ? 2 : hitTp1 ? 1 : 0;

    // Se STOP e um alvo novo aparecem pela primeira vez no mesmo candle,
    // não inventamos a ordem intrabar.
    if (hitStop && highestNow > state.stage) {
      const known = state.stage > 0
        ? ` Já havia confirmado ${stageName(state.stage)} antes.`
        : '';

      await closeTracked(
        state,
        `AMBÍGUO após ${stageName(state.stage)}`,
        `⚠️ <b>${s.symbol} ${s.side}</b> — candle tocou STOP e ` +
        `${stageName(highestNow)} no mesmo período.${known}\n` +
        `Não é possível saber a ordem intrabar com segurança.`
      );
      continue;
    }

    if (hitStop) {
      const suffix = state.stage > 0
        ? ` após ${stageName(state.stage)}`
        : '';

      await closeTracked(
        state,
        `STOP${suffix}`,
        `🛑 <b>${s.symbol} ${s.side}</b> — STOP atingido${suffix}.\n` +
        `Entrada: ${fmt(s.entry)} | Stop: ${fmt(s.stop, s.entry)}`
      );
      continue;
    }

    if (highestNow > state.stage) {
      state.stage = highestNow;

      if (highestNow === 3) {
        await closeTracked(
          state,
          'TP3',
          `🏆 <b>${s.symbol} ${s.side}</b> — TP3 atingido!\n` +
          `🎯 ${fmt(s.tp3, s.entry)} | Sinal encerrado no alvo máximo.`
        );
        continue;
      }

      await notify(
        `🎯 <b>${s.symbol} ${s.side}</b> — ${stageName(highestNow)} atingido!\n` +
        `${stageName(highestNow) === 'TP1'
          ? fmt(s.tp1, s.entry)
          : fmt(s.tp2, s.entry)}\n` +
        `O acompanhamento continua para os próximos níveis.`
      );
    }
  }
}

function detachTrackerForPaper(s) {
  const k = trackKey(s);
  const existing = activeSignals.get(k);

  if (
    existing &&
    existing.signal?.side === s.side
  ) {
    activeSignals.delete(k);
    addHistory(
      existing,
      'GESTÃO TRANSFERIDA AO PAPER'
    );

    console.log(
      `[track] ${s.symbol} ${s.side}: tracker legado removido — ` +
      `PAPER assumiu a gestão de STOP/TP`
    );
  }
}

async function trackSignal(s) {
  // Se existe posição PAPER para este sinal, não cria acompanhamento
  // paralelo. O PAPER é a fonte de verdade para TP/STOP e evita mensagens
  // como "TP2/TP3 atingido" depois de a posição já ter sido encerrada.
  if (
    paperHasOpenPosition(
      s.symbol,
      s.side
    )
  ) {
    console.log(
      `[track] ${s.symbol} ${s.side}: não rastreado em paralelo — ` +
      `posição PAPER ativa`
    );
    return;
  }

  const k = trackKey(s);
  const existing = activeSignals.get(k);

  if (existing) {
    // Não duplica acompanhamento do mesmo ativo.
    if (existing.signal.side === s.side) return;

    activeSignals.delete(k);
    addHistory(existing, 'REVERSÃO');

    await notify(
      `🔄 <b>${s.symbol}</b> — direção mudou de ` +
      `${existing.signal.side} para ${s.side}. ` +
      `O acompanhamento anterior foi encerrado como reversão.`
    );
  }

  activeSignals.set(k, {
    signal: { ...s },
    openedAt: Date.now(),
    openBarTime: s.t15.openTime,
    stage: 0
  });
}


function hyperExecutionKey(signal) {
  return `${signal.symbol}:${signal.side}:${signal.t15?.openTime || 0}`;
}

function hyperExecutionHistoryText() {
  if (!hyperExecutionHistory.length) {
    return '🧪 Nenhuma execução Hyperliquid registrada desde o último deploy.';
  }

  const lines = [
    '🟣 <b>Hyperliquid Testnet — execuções</b>',
    ''
  ];

  for (const e of hyperExecutionHistory.slice(0, 10)) {
    const icon =
      e.mode === 'SIGNED_TESTNET'
        ? '🧾'
        : '🧪';

    lines.push(
      `${icon} <b>${e.coin || e.symbol} ${e.side}</b>\n` +
      `Modo: ${e.mode}\n` +
      `🤖 IA ${Math.round(e.aiConfidence || 0)}% · ⭐ Score ${e.score || 0}\n` +
      `📦 Notional ~${Number(e.notionalUsdc || 0).toFixed(2)} USDC\n` +
      `${e.quantity ? `Qty: ${e.quantity}\n` : ''}` +
      `${e.entryLimit ? `Entrada IOC: ${e.entryLimit}\n` : `Entrada ref.: ${e.entry ?? '—'}\n`}` +
      `${e.stop ? `STOP: ${e.stop}\n` : ''}` +
      `${e.tp ? `TP: ${e.tp}\n` : ''}` +
      `${e.resultSummary?.oid ? `OID: ${e.resultSummary.oid}` : ''}`
    );
  }

  return lines.join('\n\n');
}

async function maybeExecuteHyper(signal) {
  // V1.4.3: paper trading é o executor padrão.
  // Hyperliquid só participa se o usuário habilitar explicitamente no ENV.
  if (
    String(process.env.HYPERLIQUID_EXECUTION_ENABLED || 'false')
      .toLowerCase() !== 'true'
  ) {
    return null;
  }

  const key = hyperExecutionKey(signal);

  if (hyperExecutionPaused) {
    console.log(
      `[hyper] ${signal.symbol}: ignorado — executor pausado`
    );
    return null;
  }

  if (hyperExecutionKeys.has(key)) {
    console.log(
      `[hyper] ${signal.symbol}: execução já registrada neste candle`
    );
    return null;
  }

  const eligibility =
    hyperExecutionEligibility(signal);

  if (!eligibility.ok) {
    console.log(
      `[hyper] ${signal.symbol}: não executado — ${eligibility.reason}`
    );
    return null;
  }

  const cfgHyper =
    hyperConfig();

  try {
    // Se estiver explicitamente habilitado no ENV + armado via Telegram,
    // executa ordem REAL apenas na TESTNET.
    if (
      cfgHyper.signedTestnetEnabled &&
      hyperSignedArmed
    ) {
      const result =
        await placeSignalSignedTestnet(signal);

      const record = {
        ...result,
        mode: 'SIGNED_TESTNET',
        symbol: signal.symbol,
        aiConfidence:
          Number(signal.ai?.confidence || 0),
        score:
          Number(signal.score || 0)
      };

      hyperExecutionKeys.add(key);
      hyperExecutionHistory.unshift(record);

      if (hyperExecutionHistory.length > 50) {
        hyperExecutionHistory.length = 50;
      }

      console.log(
        `[hyper][SIGNED_TESTNET] ${record.coin} ${record.side} · ` +
        `notional ${record.notionalUsdc} USDC · qty ${record.quantity} · ` +
        `status ${record.resultSummary?.status || '—'}`
      );

      await notify(
        `🧾 <b>HYPERLIQUID TESTNET — ORDEM ASSINADA</b>\n` +
        `${record.side === 'LONG' ? '🟢' : '🔴'} ` +
        `<b>${record.coin}-PERP ${record.side}</b>\n` +
        `🤖 IA ${Math.round(record.aiConfidence)}% · ⭐ Score ${record.score}\n` +
        `📦 Notional: ${Number(record.notionalUsdc).toFixed(2)} USDC\n` +
        `⚙️ Alavancagem: ${record.leverage}x\n` +
        `📐 Qty: ${record.quantity}\n` +
        `💰 Entrada IOC: ${record.entryLimit}\n` +
        `🛑 STOP: ${record.stop} (${record.stopPct}%)\n` +
        `🎯 TP: ${record.tp} (${record.tpPct}%)\n` +
        `${record.resultSummary?.oid ? `🆔 OID: ${record.resultSummary.oid}\n` : ''}` +
        `✅ Resposta: ${record.resultSummary?.status || 'ok'}\n\n` +
        `<i>TESTNET — sem dinheiro real.</i>`
      );

      return record;
    }

    // Caso ainda não esteja armado, continua registrando DRY-RUN.
    const plan = {
      ...buildHyperDryRunPlan(signal),
      mode: 'TESTNET_DRY_RUN'
    };

    hyperExecutionKeys.add(key);
    hyperExecutionHistory.unshift(plan);

    if (hyperExecutionHistory.length > 50) {
      hyperExecutionHistory.length = 50;
    }

    console.log(
      `[hyper][TESTNET_DRY_RUN] ${plan.coin}-PERP ${plan.side} · ` +
      `notional ${plan.notionalUsdc} USDC`
    );

    await notify(
      `🧪 <b>HYPERLIQUID TESTNET — DRY-RUN</b>\n` +
      `${plan.side === 'LONG' ? '🟢' : '🔴'} ` +
      `<b>${plan.coin}-PERP ${plan.side}</b>\n` +
      `🤖 IA ${Math.round(plan.aiConfidence)}% · ⭐ Score ${plan.score}\n` +
      `📦 Notional simulado: ${Number(plan.notionalUsdc).toFixed(2)} USDC\n` +
      `💰 Entrada ref.: ${plan.entry}\n` +
      `🛑 STOP ref.: ${plan.stop}\n` +
      `🎯 TP1 ref.: ${plan.tp1}\n\n` +
      `<i>Assinatura testnet não está armada.</i>`
    );

    return plan;
  } catch (error) {
    console.error(
      `[hyper] falha em ${signal.symbol}:`,
      error
    );

    await notify(
      `⚠️ <b>Falha no executor Hyperliquid Testnet</b>\n` +
      `${signal.symbol} ${signal.side}\n` +
      `${String(error.message || error).slice(0, 700)}`
    );

    return null;
  }
}


function activeSignalsText() {
  if (!activeSignals.size) {
    return '📭 Nenhum sinal está em acompanhamento agora.';
  }

  const lines = ['📡 <b>Sinais em acompanhamento</b>', ''];

  for (const state of activeSignals.values()) {
    const s = state.signal;
    const ai = s.ai || null;
    const aiSource = ai
      ? (
          ai.cached
            ? `♻️ CACHE ${Number.isFinite(ai.cacheAgeMin) ? `${ai.cacheAgeMin.toFixed(0)}m` : ''}`.trim()
            : ai.rescueUsed
              ? '🛟 RESCUE OPENROUTER'
              : ai.callMode === 'RECHECK'
                ? '🔄 RECHECK INTELIGENTE'
                : ai.callMode === 'PRIORITY'
                  ? '⚡ NOVA ANÁLISE PRIORITÁRIA'
                  : '🧠 NOVA ANÁLISE NORMAL'
        )
      : '—';

    lines.push(
      `${s.side === 'LONG' ? '🟢' : '🔴'} <b>${s.symbol} ${s.side}</b> — ` +
      `${stageName(state.stage)}\n` +
      `⭐ Score ${s.score}/100\n` +
      (ai
        ? `🤖 IA ${ai.decision} ${Math.round(ai.confidence)}% · ${aiSource}\n`
        : '') +
      `Entrada ${fmt(s.entry)} | Stop ${fmt(s.stop, s.entry)} | ` +
      `TP3 ${fmt(s.tp3, s.entry)}`
    );
  }

  return lines.join('\n');
}

function resultClass(outcome) {
  if (outcome === 'TP3') return 'WIN';
  if (outcome === 'STOP') return 'LOSS';
  if (outcome.startsWith('STOP após')) return 'MIXED';
  return 'OTHER';
}

function confidenceBucket(confidence) {
  if (!Number.isFinite(confidence)) return null;
  if (confidence >= 85) return '85–100%';
  if (confidence >= 75) return '75–84%';
  return '65–74%';
}

function confidenceStatsText() {
  const stats = new Map();

  for (const r of resultHistory) {
    if (!Number.isFinite(r.aiConfidence)) continue;

    const bucket = confidenceBucket(r.aiConfidence);
    if (!bucket) continue;

    if (!stats.has(bucket)) {
      stats.set(bucket, {
        total: 0,
        win: 0,
        loss: 0,
        mixed: 0,
        other: 0
      });
    }

    const st = stats.get(bucket);
    st.total += 1;

    const cls = resultClass(r.outcome);
    if (cls === 'WIN') st.win += 1;
    else if (cls === 'LOSS') st.loss += 1;
    else if (cls === 'MIXED') st.mixed += 1;
    else st.other += 1;
  }

  if (!stats.size) {
    return '📐 Ainda não há amostra suficiente para comparar confiança da IA × resultado.';
  }

  const order = ['65–74%', '75–84%', '85–100%'];
  const lines = ['🧪 <b>Confiança IA × resultados</b>'];

  for (const bucket of order) {
    const st = stats.get(bucket);
    if (!st) continue;

    lines.push(
      `• ${bucket}: ${st.total} encerrado(s) · ` +
      `🏆 ${st.win} · 🛑 ${st.loss} · 🟡 ${st.mixed} · ⚪ ${st.other}`
    );
  }

  lines.push(
    '<i>TP3=🏆; STOP direto=🛑; STOP após alvo=🟡; ambíguo/reversão=⚪.</i>'
  );

  return lines.join('\n');
}

function resultsText() {
  if (!resultHistory.length) {
    return '📊 Ainda não há resultados encerrados nesta execução do bot.';
  }

  const lines = [
    '📊 <b>Últimos resultados</b>',
    '',
    confidenceStatsText(),
    ''
  ];

  for (const r of resultHistory.slice(0, 10)) {
    const icon = r.outcome === 'TP3'
      ? '🏆'
      : r.outcome.startsWith('STOP')
        ? '🛑'
        : r.outcome.startsWith('AMBÍGUO')
          ? '⚠️'
          : '🔄';

    const aiText = Number.isFinite(r.aiConfidence)
      ? ` · 🤖 ${Math.round(r.aiConfidence)}%`
      : '';

    const source = r.aiDecision !== '—'
      ? (r.aiCached ? '♻️' : '🧠')
      : '';

    lines.push(
      `${icon} <b>${r.symbol} ${r.side}</b> — ${r.outcome}\n` +
      `⭐ Score ${r.score}/100${aiText} ${source}`
    );
  }

  lines.push(
    '',
    '<i>Histórico reinicia quando o serviço reinicia ou recebe novo deploy. ' +
    'As estatísticas acima são descritivas e ficam mais úteis com uma amostra maior.</i>'
  );

  return lines.join('\n');
}


function aiEnabledNow() {
  return cfg.aiEnabled && aiConfigured();
}

function aiDecisionIcon(decision) {
  if (decision === 'APPROVE') return '✅';
  if (decision === 'WATCH') return '👀';
  if (decision === 'WAIT') return '⏳';
  return '🚫';
}

function validAIConfidence(value) {
  if (
    value === null ||
    value === undefined ||
    String(value).trim() === ''
  ) {
    return false;
  }

  const n =
    Number(value);

  return (
    Number.isFinite(n) &&
    n > 0 &&
    n <= 100
  );
}

function aiConfidenceText(aiOrValue) {
  const value =
    aiOrValue &&
    typeof aiOrValue === 'object'
      ? aiOrValue.confidence
      : aiOrValue;

  const explicitInvalid =
    aiOrValue &&
    typeof aiOrValue === 'object' &&
    aiOrValue.confidenceValid === false;

  if (
    explicitInvalid ||
    !validAIConfidence(value)
  ) {
    return '—';
  }

  return `${Math.round(Number(value))}%`;
}

function enforceAIConfidenceGuard(ai) {
  if (!ai || typeof ai !== 'object') {
    return ai;
  }

  const valid =
    validAIConfidence(
      ai.confidence
    );

  const confidence =
    valid
      ? Number(ai.confidence)
      : null;

  const decision =
    String(
      ai.decision ||
      ''
    ).toUpperCase();

  if (
    decision === 'APPROVE' &&
    !valid
  ) {
    return {
      ...ai,
      decision: 'WAIT',
      originalDecision:
        ai.originalDecision ||
        'APPROVE',
      confidence: null,
      confidenceValid: false,
      confidenceGuarded: true,
      reason: String(
        ai.reason || ''
      ).startsWith('APPROVE bloqueado:')
        ? ai.reason
        : (
            'APPROVE bloqueado: confidence ausente/inválida/0%. ' +
            String(ai.reason || 'Sem justificativa')
          ).slice(0, 240)
    };
  }

  if (!valid) {
    return {
      ...ai,
      confidence: null,
      confidenceValid: false,
      confidenceGuarded:
        Boolean(
          ai.confidenceGuarded
        )
    };
  }

  return {
    ...ai,
    confidence,
    confidenceValid: true
  };
}

function rememberAI(signal, ai) {
  const item = {
    symbol: signal.symbol,
    side: signal.side,
    score: signal.score,
    tier: signal.candidateTier || 'STANDARD',
    decision: ai.decision,
    confidence: ai.confidence,
    confidenceValid:
      ai.confidenceValid !== false &&
      validAIConfidence(ai.confidence),
    confidenceGuarded:
      Boolean(ai.confidenceGuarded),
    originalDecision:
      ai.originalDecision || null,
    geminiFallbackUsed:
      Boolean(ai.geminiFallbackUsed),
    provider:
      ai.provider || null,
    model:
      ai.model || null,
    reason: ai.reason,
    model: ai.model,
    provider: ai.provider || null,
    cached: Boolean(ai.cached),
    source: ai.cached ? 'CACHE' : 'NEW',
    callMode: ai.callMode || 'NORMAL',
    rescueUsed: Boolean(ai.rescueUsed),
    responseMode: ai.responseMode || null,
    at: Date.now()
  };

  // V1.3.6: não duplica no histórico uma decisão que veio do cache
  // se a mesma análise original já estiver registrada.
  if (item.cached) {
    const duplicate = aiHistory.find(r =>
      r.symbol === item.symbol &&
      r.side === item.side &&
      r.decision === item.decision &&
      aiConfidenceText(r) === aiConfidenceText(item) &&
      r.reason === item.reason &&
      r.model === item.model
    );

    if (duplicate) {
      lastAiEvent = {
        type: 'CACHE_HIT',
        ...item,
        message: `${item.symbol} ${item.side}: decisão reaproveitada do cache`
      };
      return;
    }
  }

  aiHistory.unshift(item);
  lastAiEvent = {
    type: item.cached ? 'CACHE_HIT' : 'NEW_ANALYSIS',
    ...item
  };

  if (aiHistory.length > 30) aiHistory.length = 30;
}

function aiHistoryText() {
  if (!aiEnabledNow()) {
    return '🤖 Analista IA está desativado ou sem OPENROUTER_API_KEY.';
  }

  const budget = aiBudgetStats();
  const lines = [];

  if (pendingAiCandidate) {
    lines.push(
      '⏳ <b>PENDENTE DE IA</b>',
      `${pendingAiCandidate.symbol} ${pendingAiCandidate.side}`,
      `⭐ Score: ${pendingAiCandidate.score}/100`,
      `📊 Volume: ${pendingAiCandidate.volumeRatio.toFixed(2)}x`,
      `📈 OI: ${pendingAiCandidate.oiPct >= 0 ? '+' : ''}${pendingAiCandidate.oiPct.toFixed(2)}%`,
      ...(pendingAiCandidate.priorityEligible
        ? ['⚡ PRIORIDADE IA ATIVA']
        : []),
      ...(pendingAiCandidate.lastAttemptError
        ? [`⚠️ Última tentativa: ${pendingAiCandidate.lastAttemptError}`]
        : []),
      `🤖 ${aiWaitInfo({
        score: pendingAiCandidate.score,
        oiPct: pendingAiCandidate.oiPct,
        candidateTier: 'STANDARD',
        t5: { volumeRatio: pendingAiCandidate.volumeRatio },
        t15: { volumeRatio: pendingAiCandidate.volumeRatio }
      }).text}`,
      '',
      '<i>Este candidato passou no filtro técnico, mas ainda NÃO é entrada.</i>'
    );
  }

  if (aiWaitWatchlist.size) {
    lines.push(
      ...(lines.length ? ['', '────────────'] : []),
      waitWatchlistText()
    );
  }

  pruneTechnicalWatchlist();

  if (technicalWatchlist.size) {
    lines.push(
      ...(lines.length ? ['', '────────────'] : []),
      technicalWatchlistText()
    );
  }

  if (!aiHistory.length) {
    const extra = lastAiEvent?.message
      ? `Último evento: ${lastAiEvent.message}`
      : 'Nenhuma decisão concluída desde o último deploy.';

    lines.push(
      ...(lines.length ? ['', '────────────'] : []),
      '🤖 <b>Histórico da IA</b>',
      extra,
      `🟦 Gemini fallback: ${geminiFallbackConfigured() ? 'CONFIGURADO' : 'NÃO CONFIGURADO'} · ${geminiFallbackModel()}`,
      `🆓 Tentativas IA hoje: ${budget.used}/${budget.limit}` +
        `${budget.remaining === 0 ? ' · 🛑 CAP ATINGIDO' : ''}`,
      `✅ Concluídas: ${budget.completed} · ⚠️ Falhas: ${budget.failed} · 🛟 Rescue: ${budget.rescueCalls}`
    );

    return lines.join('\n');
  }

  lines.push(
    ...(lines.length ? ['', '────────────'] : []),
    `🤖 <b>Histórico da IA desde o último deploy</b>`,
    `OpenRouter: <code>${aiModel()}</code>`,
    `🟦 Gemini fallback: ${geminiFallbackConfigured() ? 'CONFIGURADO' : 'NÃO CONFIGURADO'} · <code>${geminiFallbackModel()}</code>`,
    `🆓 Tentativas IA hoje: ${budget.used}/${budget.limit} (${budget.remaining} restantes)` +
      `${budget.remaining === 0 ? ' · 🛑 CAP ATINGIDO' : ''}`,
    `✅ Análises concluídas: ${budget.completed} · ⚠️ Falhas: ${budget.failed}`,
    `🛟 Requests de rescue: ${budget.rescueCalls}`,
    `⚡ Scalp rápido hoje: ${budget.priorityUsed}/${budget.priorityLimit}`,
    `🚀 SUPER: score ${budget.superScalpScore}+ · vol ${budget.superScalpVolumeRatio.toFixed(2)}x+ · OI +${budget.superScalpOiPct.toFixed(2)}%+ · gap ${budget.superScalpGapMin} min`,
    `⚡ FORTE: score ${budget.priorityScore}+ · vol ${budget.priorityVolumeRatio.toFixed(2)}x+ · OI +${budget.priorityOiPct.toFixed(2)}%+ · gap ${budget.priorityGapMin} min`,
    `⏳ Normal: ${budget.minGapMin} min`,
    `♻️ Cache: normal ${budget.cacheMin}m · forte ${budget.priorityCacheMin}m · super ${budget.superScalpCacheMin}m`,
    ''
  );

  for (const r of aiHistory.slice(0, 10)) {
    const source = r.cached
      ? '♻️ <b>CACHE</b>'
      : r.geminiFallbackUsed
        ? '🟦 <b>GEMINI FALLBACK</b>'
        : r.rescueUsed
          ? '🛟 <b>RESCUE OPENROUTER</b>'
        : r.callMode === 'RECHECK'
          ? '🔄 <b>RECHECK INTELIGENTE DE WAIT</b>'
          : r.callMode === 'SUPER_SCALP'
            ? '🚀 <b>NOVA ANÁLISE SUPER SCALP</b>'
            : r.callMode === 'SCALP_STRONG' ||
              r.callMode === 'PRIORITY'
              ? '⚡ <b>NOVA ANÁLISE SCALP FORTE</b>'
              : '🧠 <b>NOVA ANÁLISE NORMAL</b>';

    lines.push(
      `${aiDecisionIcon(r.decision)} <b>${r.symbol} ${r.side}</b> — ` +
      `${r.tier === 'PRE_CANDIDATE' ? 'PRÉ · ' : ''}` +
      `${r.decision} ${aiConfidenceText(r)}\n` +
      `${r.confidenceGuarded ? '🛡 <b>CONFIDENCE GUARD</b>\n' : ''}` +
      `${source}\n` +
      `${r.reason}`
    );
  }

  return lines.join('\n');
}


function formatMillions(value) {
  if (!Number.isFinite(Number(value))) return '—';
  return `${(Number(value) / 1e6).toFixed(1)}M`;
}

function pendingAIText(pending = pendingAiCandidate) {
  if (!pending) {
    return '✅ Nenhum sinal técnico está aguardando validação da IA.';
  }

  const pseudoSignal = {
    symbol: pending.symbol,
    side: pending.side,
    score: pending.score,
    oiPct: pending.oiPct,
    candidateTier: 'STANDARD',
    t5: { volumeRatio: pending.volumeRatio },
    t15: { volumeRatio: pending.volumeRatio }
  };

  const wait = aiWaitInfo(pseudoSignal);

  const oi = Number.isFinite(pending.oiPct)
    ? `${pending.oiPct >= 0 ? '+' : ''}${pending.oiPct.toFixed(2)}%`
    : '—';

  const vol = Number.isFinite(pending.volumeRatio)
    ? `${pending.volumeRatio.toFixed(2)}x`
    : '—';

  const price = Number(pending.entry);
  const entryText = Number.isFinite(price)
    ? fmt(price)
    : '—';

  return (
    `🟠 <b>SINAL TÉCNICO APROVADO</b>\n` +
    `🤖 <b>AGUARDANDO VALIDAÇÃO DA IA</b>\n\n` +
    `${pending.side === 'LONG' ? '🟢' : '🔴'} ` +
    `<b>${pending.symbol} ${pending.side}</b>\n` +
    `⭐ Score: <b>${pending.score}/100</b>\n` +
    `📊 Volume relativo: ${vol}\n` +
    `📈 OI: ${oi}\n` +
    `💵 Volume 24h: ${formatMillions(pending.quoteVolume)}\n` +
    `💰 Entrada técnica: ${entryText}\n` +
    (pending.priorityEligible
      ? `⚡ <b>PRIORIDADE IA ADAPTATIVA</b> — score/volume/OI fortes\n`
      : '') +
    (pending.lastAttemptError
      ? `⚠️ Última tentativa: ${pending.lastAttemptError}\n`
      : '') +
    `⏳ ${wait.text}\n\n` +
    `<i>Não é entrada ainda. O sinal só será liberado se passar pela camada IA.</i>`
  );
}

function escapeTelegramHtml(
  value
) {
  return String(
    value ?? ''
  )
    .replace(
      /&/g,
      '&amp;'
    )
    .replace(
      /</g,
      '&lt;'
    )
    .replace(
      />/g,
      '&gt;'
    );
}

function debugCandidateText(r) {
  if (!r) return 'Nenhum candidato disponível.';

  const score = Number.isFinite(r.score) ? `${r.score}/100` : '—';
  const vol = Number.isFinite(r.volumeRatio) ? `${r.volumeRatio.toFixed(2)}x` : '—';
  const oi = Number.isFinite(r.oiPct)
    ? `${r.oiPct >= 0 ? '+' : ''}${r.oiPct.toFixed(2)}%`
    : '—';

  const reasons = Array.isArray(r.reasons) && r.reasons.length
    ? r.reasons
    : [r.reason || 'não informado'];

  const badge = r.nearApproved
    ? `🟡 <b>QUASE APROVADO — apenas 1 filtro faltou</b>\n`
    : '';

  return (
    `${badge}` +
    `<b>${escapeTelegramHtml(r.symbol)} ${escapeTelegramHtml(r.side || '')}</b>\n` +
    `⭐ Score: ${score}\n` +
    `📊 Volume relativo: ${vol}\n` +
    `📈 OI: ${oi}\n` +
    `💵 Volume 24h: ${formatMillions(r.quoteVolume)}\n` +
    `❌ Motivos:\n` +
    reasons
      .map(
        x =>
          `• ${escapeTelegramHtml(x)}`
      )
      .join('\n')
  );
}

function lastScanDebugText() {
  if (!lastScanReport) {
    return '🧪 Ainda não existe diagnóstico. Rode /scan primeiro.';
  }

  const m = lastScanReport.math;
  const a = lastScanReport.ai;
  const rejected = m?.rejected || [];
  const best = rejected[0] || null;

  const lines = [
    '🧪 <b>Diagnóstico do último scan</b>',
    '',
    `📊 Mercados selecionados: ${m?.selectedMarkets ?? 0}`,
    `🔬 Mercados analisados: ${m?.analyzedMarkets ?? 0}`,
    `✅ Passaram filtro técnico: ${m?.mathApproved ?? 0}`,
    `🕯 Indicadores: somente candles fechados`,
    `🟡 Quase aprovados: ${m?.nearApproved?.length ?? 0}`,
    `👀 Pré-candidatos ${m?.preCandidateMinScore ?? cfg.preCandidateMinScore}–${cfg.minScore - 1}: ${m?.preCandidates?.length ?? 0}`,
    `🤖 Candidatos selecionados para IA: ${a?.selected ?? 0}`,
    `📡 Requests novos à IA: ${a?.apiCalls ?? 0}`,
    `🛟 Requests de rescue: ${a?.rescueCalls ?? 0}`,
    `✅ Análises concluídas: ${a?.completed ?? 0}`,
    `⚠️ Falhas/timeout/parser: ${a?.errors ?? 0}`,
    `⚡ Candidatos prioritários chamados: ${a?.priorityCalls ?? 0}`,
    `🔄 Rechecks inteligentes de WAIT: ${a?.waitRecheckCalls ?? 0}`,
    `♻️ Respostas vindas do cache: ${a?.cacheHits ?? 0}`,
    `⏸ Sem vaga nova neste scan: ${a?.freshDeferred ?? 0}`,
    `🎯 Sinais liberados: ${lastScanReport.finalSignals ?? 0}`,
    `🟠 ARMED aguardando confirmação 1x5m: ${lastScanReport.confirmedEntryArmed ?? confirmedEntryManager.size()}`,
    `✅ Confirmed Entry abertas neste scan: ${lastScanReport.confirmedEntryOpened ?? 0}`,
    `❌ ARMED invalidados neste scan: ${lastScanReport.confirmedEntryInvalidated ?? 0}`
  ];

  if (
    (a?.watch || 0) > 0 ||
    (a?.wait || 0) > 0 ||
    (a?.rejected || 0) > 0 ||
    (a?.lowConfidence || 0) > 0
  ) {
    lines.push(
      `🤖 IA — APPROVE: ${a?.approved ?? 0} | WATCH: ${a?.watch ?? 0} | ` +
      `WAIT: ${a?.wait ?? 0} | REJECT: ${a?.rejected ?? 0} | ` +
      `confiança baixa: ${a?.lowConfidence ?? 0}`
    );
  }

  if (a?.skipReason) {
    lines.push(`⏳ IA não chamada: ${a.skipReason}`);
  }

  const audit =
    m?.directionAudit;

  if (
    audit?.LONG ||
    audit?.SHORT
  ) {
    const auditLine = (
      side,
      icon
    ) => {
      const x =
        audit?.[side] || {};

      const r =
        x.rejections || {};

      return (
        `${icon} ${side}: analisados ${x.analyzed || 0} · ` +
        `aprovados ${x.approved || 0} · pré ${x.preCandidates || 0}\n` +
        `   bloqueios: score ${r.score || 0} · 1H ${r.oneHour || 0} · ` +
        `momentum ${r.momentum || 0} · setup ${r.entrySetup || 0} · ` +
        `anti-chase ${r.antiChase || 0} · BTC ${r.btcRegime || 0}`
      );
    };

    lines.push(
      '',
      '⚖️ <b>Directional Audit</b>',
      auditLine(
        'LONG',
        '🟢'
      ),
      auditLine(
        'SHORT',
        '🔴'
      )
    );
  }

  if (lastScanReport?.pendingAI) {
    lines.push(
      '',
      '🟠 <b>Sinal técnico aprovado — pendente de IA</b>',
      pendingAIText(lastScanReport.pendingAI)
    );
  }

  const bestNear = m?.nearApproved?.[0] || null;
  const bestPre = m?.preCandidates?.[0] || null;

  if (bestNear) {
    lines.push(
      '',
      '🟡 <b>Mais perto de liberar sinal</b>',
      debugCandidateText(bestNear)
    );
  }

  if (bestPre) {
    lines.push(
      '',
      '👀 <b>Melhor pré-candidato para observação</b>',
      debugCandidateText(bestPre)
    );
  }

  if (best) {
    lines.push('', '🥈 <b>Melhor candidato rejeitado</b>', debugCandidateText(best));
  }

  if (rejected.length > 1) {
    lines.push('', '📋 <b>Outros rejeitados</b>');
    for (const r of rejected.slice(1, 4)) {
      const score = Number.isFinite(r.score) ? r.score : '—';
      lines.push(
        `• ${escapeTelegramHtml(r.symbol)} — score ${score} — ${escapeTelegramHtml(r.reason)}`
      );
    }
  }

  lines.push(
    '',
    `⏱ Duração: ${(lastScanReport.durationMs / 1000).toFixed(1)}s`,
    '<i>Use este diagnóstico para ajustar filtros sem adivinhar.</i>'
  );

  return lines.join('\n');
}

function scanNoSignalText(report) {
  const m = report.math;
  const a = report.ai;
  const best = (m?.rejected || [])[0];

  const lines = [
    '🔎 <b>Scan concluído</b>',
    '',
    `📊 ${m?.selectedMarkets ?? 0} mercados selecionados`,
    `✅ ${m?.mathApproved ?? 0} passaram pelo filtro técnico`,
    `🕯 Volume/indicadores: candles fechados`,
    `🟡 ${m?.nearApproved?.length ?? 0} quase aprovado(s)`,
    `👀 ${m?.preCandidates?.length ?? 0} pré-candidato(s) ${m?.preCandidateMinScore ?? cfg.preCandidateMinScore}–${cfg.minScore - 1}`,
    `📡 ${a?.apiCalls ?? 0} request(s) novo(s) à IA`,
    ...(a?.rescueCalls
      ? [`🛟 ${a.rescueCalls} request(s) de rescue`]
      : []),
    `✅ ${a?.completed ?? 0} análise(s) concluída(s)`,
    ...(a?.errors
      ? [`⚠️ ${a.errors} falha(s) de IA`]
      : []),
    ...(a?.priorityCalls
      ? [`⚡ ${a.priorityCalls} chamada(s) prioritária(s)`]
      : []),
    ...(a?.waitRecheckCalls
      ? [`🔄 ${a.waitRecheckCalls} recheck(s) inteligente(s) de WAIT`]
      : []),
    ...(a?.technicalWatch
      ? [`🟡 ${a.technicalWatch} pré-candidato(s) em WATCH TÉCNICA sem gastar IA`]
      : []),
    ...(a?.technicalHardReject
      ? [`🧱 ${a.technicalHardReject} hard reject(s) antes da IA`]
      : []),
    `🟠 ARMED aguardando confirmação 1x5m: ${report.confirmedEntryArmed ?? confirmedEntryManager.size()}`,
    `🎯 0 sinais liberados`
  ];

  if ((a?.selected || 0) > 0) {
    if ((a?.watch || 0) > 0) lines.push(`👀 IA colocou ${a.watch} candidato(s) em WATCH`);
    if ((a?.wait || 0) > 0) lines.push(`⏳ IA marcou WAIT em ${a.wait}`);
    if ((a?.rejected || 0) > 0) lines.push(`🚫 IA rejeitou ${a.rejected}`);
    if ((a?.lowConfidence || 0) > 0) {
      lines.push(`📉 ${a.lowConfidence} APPROVE abaixo da confiança mínima`);
    }
    if (a?.skipReason) lines.push(`🆓 IA economizada: ${a.skipReason}`);
  }

  if (report.pendingAI) {
    lines.push(
      '',
      pendingAIText(report.pendingAI)
    );

    lines.push('', 'Use /ia para acompanhar o candidato pendente.');
    return lines.join('\n');
  }

  const bestNear = m?.nearApproved?.[0] || null;

  if (bestNear) {
    lines.push(
      '',
      '🟡 <b>Mais perto de liberar sinal</b>',
      debugCandidateText(bestNear)
    );
  } else if (best) {
    lines.push('', '🥈 <b>Melhor rejeitado no filtro técnico</b>', debugCandidateText(best));
  }

  lines.push('', 'Use /debug para ver os demais motivos.');
  return lines.join('\n');
}

function countAiDecision(meta, ai) {
  if (ai.decision === 'WATCH') {
    meta.watch += 1;
  } else if (ai.decision === 'WAIT') {
    meta.wait += 1;
  } else if (ai.decision === 'REJECT') {
    meta.rejected += 1;
  } else if (ai.decision === 'APPROVE') {
    if (ai.confidence >= cfg.aiMinConfidence) meta.approved += 1;
    else meta.lowConfidence += 1;
  }
}

async function validateSignalsWithAI(signals) {
  const meta = {
    input: signals.length,
    selected: 0,
    apiCalls: 0,
    rescueCalls: 0,
    priorityCalls: 0,
    waitRecheckCalls: 0,
    priorityEligible: 0,
    cacheHits: 0,
    freshDeferred: 0,
    skipped: 0,
    approved: 0,
    watch: 0,
    wait: 0,
    rejected: 0,
    lowConfidence: 0,
    errors: 0,
    completed: 0,
    technicalWatch: 0,
    technicalHardReject: 0,
    skipReason: ''
  };

  if (!cfg.aiEnabled) {
    const approved = signals.map(s => ({
      ...s,
      ai: {
        decision: 'APPROVE',
        confidence: 0,
        risk: 'MEDIUM',
        style: 'NORMAL',
        reason: 'Validação IA desativada por AI_ENABLED=false',
        model: 'OFF'
      }
    }));

    meta.selected = signals.length;
    meta.approved = approved.length;

    return {
      approved,
      meta,
      pending: null
    };
  }

  if (!aiConfigured()) {
    if (cfg.aiFailOpen) {
      console.log('[ai] OPENROUTER_API_KEY ausente; fail-open ativo');

      const approved = signals.map(s => ({
        ...s,
        ai: {
          decision: 'APPROVE',
          confidence: 0,
          risk: 'MEDIUM',
          style: 'NORMAL',
          reason: 'IA indisponível; aprovado pelo filtro matemático (fail-open)',
          model: 'OFF'
        }
      }));

      meta.selected = signals.length;
      meta.approved = approved.length;

      return {
        approved,
        meta,
        pending: null
      };
    }

    console.log('[ai] OPENROUTER_API_KEY ausente; sinais bloqueados');

    meta.selected = signals.length;
    meta.skipped = signals.length;
    meta.skipReason = 'OPENROUTER_API_KEY ausente';

    const pendingSignal = signals.find(
      s => s.candidateTier === 'STANDARD'
    ) || null;

    return {
      approved: [],
      meta,
      pending: pendingSignal
        ? {
            signal: pendingSignal,
            reason: meta.skipReason
          }
        : null
    };
  }

  // V1.5.7:
  // Analisa toda a fila para aproveitar TODOS os caches válidos.
  // Permite até DUAS chamadas novas por scan no FAST PAPER.
  meta.selected = signals.length;

  const approved = [];
  let freshCallsUsed = 0;
  let pending = null;

  for (const s of signals) {
    const cachedRaw =
      getCachedAI(s);

    const cached =
      cachedRaw
        ? enforceAIConfidenceGuard(cachedRaw)
        : null;

    if (cached) {
      if (
        pendingAiCandidate &&
        pendingAiCandidate.symbol === s.symbol &&
        pendingAiCandidate.side === s.side
      ) {
        clearPendingAI();
      }

      meta.cacheHits += 1;

      console.log(
        `[ai] cache ${s.symbol}: ${cached.decision} ` +
        `${aiConfidenceText(cached)} · ` +
        `${cached.cacheAgeMin.toFixed(1)}/${cached.cacheTtlMin} min`
      );

      rememberAI(s, cached);
      countAiDecision(meta, cached);

      if (
        s.candidateTier !== 'PRE_CANDIDATE' &&
        cached.decision === 'APPROVE' &&
        cached.confidence >= cfg.aiMinConfidence
      ) {
        approved.push({ ...s, ai: cached });
      }

      // Cache não consome a vaga da chamada nova.
      continue;
    }

    if (isPriorityAICandidate(s)) {
      meta.priorityEligible += 1;
    }

    // Já usamos o máximo de chamadas novas permitido neste scan.
    // Continuamos o loop apenas para aproveitar caches posteriores.
    if (freshCallsUsed >= cfg.aiMaxCandidates) {
      meta.freshDeferred += 1;
      continue;
    }

    let permission = aiCallPermission(s);

    // V1.6.8 HOLD AI:
    // se já analisamos 1 candidato neste scan, permitimos um segundo
    // candidato imediatamente (até o máximo de 2), sem esperar o gap
    // entre chamadas. Isso é apenas a fila de IA; os limites diário,
    // de prioridade e de PAPER continuam valendo.
    if (
      !permission.allowed &&
      cfg.aiBurstSecondCandidate &&
      freshCallsUsed > 0 &&
      freshCallsUsed < cfg.aiMaxCandidates &&
      aiCallsToday < cfg.aiDailyLimit
    ) {
      const burstClass =
        aiPriorityClass(s);

      const fastQuotaOk =
        burstClass === 'NORMAL' ||
        aiPriorityCallsToday < cfg.aiPriorityDailyLimit;

      if (fastQuotaOk) {
        permission = {
          allowed: true,
          mode:
            burstClass === 'NORMAL'
              ? 'BURST_NORMAL'
              : burstClass,
          priorityEligible:
            burstClass !== 'NORMAL',
          priorityClass:
            burstClass,
          reason:
            'segunda análise do mesmo scan (FAST PAPER)'
        };

        console.log(
          `[ai] ${s.symbol}: BURST liberado como ${permission.mode} ` +
          `(${freshCallsUsed + 1}/${cfg.aiMaxCandidates} neste scan)`
        );
      }
    }

    if (!permission.allowed) {
      meta.skipped += 1;

      if (!meta.skipReason) {
        meta.skipReason =
          permission.reason ||
          lastAiSkipReason;
      }

      // Guardamos o melhor STANDARD sem cache como pendente.
      if (
        !pending &&
        s.candidateTier === 'STANDARD'
      ) {
        pending = {
          signal: s,
          reason:
            permission.reason ||
            lastAiSkipReason ||
            'Aguardando janela da IA'
        };
      }

      lastAiEvent = {
        type: 'SKIP',
        at: Date.now(),
        message:
          `${s.symbol}: ` +
          `${permission.reason || lastAiSkipReason}`
      };

      console.log(
        `[ai] ${s.symbol}: chamada pulada — ` +
        `${permission.reason || lastAiSkipReason}`
      );

      // Se a janela global bloqueou este candidato, não gastamos a vaga.
      // Um candidato posterior prioritário ainda pode ser elegível,
      // então seguimos percorrendo a fila.
      continue;
    }

    try {
      console.log(
        `[ai] avaliando ${s.symbol} ${s.side} ` +
        `com ${aiModel()} [${permission.mode}]` +
        (permission.mode === 'RECHECK'
          ? ` · ${s._aiWaitRecheck?.reason || 'recheck WAIT'}`
          : '')
      );

      const budgetRemainingBefore =
        Math.max(
          0,
          cfg.aiDailyLimit -
          aiCallsToday
        );

      registerAICall(permission.mode);
      freshCallsUsed += 1;
      meta.apiCalls += 1;

      if (
        permission.mode === 'SCALP_STRONG' ||
        permission.mode === 'SUPER_SCALP' ||
        permission.mode === 'PRIORITY'
      ) {
        meta.priorityCalls += 1;
      }

      if (permission.mode === 'RECHECK') {
        meta.waitRecheckCalls += 1;
      }

      // O primeiro request já foi contabilizado por registerAICall().
      // Rescue só é permitido se ainda houver pelo menos 1 vaga na cota diária.
      const openRouterCircuit =
        openRouterCircuitStatus();

      const directGeminiRoute =
        Boolean(
          openRouterCircuit?.blocked &&
          geminiFallbackConfigured()
        );

      const allowRescue =
        budgetRemainingBefore >= 2;

      const allowGeminiFallback =
        directGeminiRoute
          ? budgetRemainingBefore >= 1
          : budgetRemainingBefore >= 2;

      const aiRaw = await analyzeSignalWithAI(s, {
        allowRescue,
        allowGeminiFallback,
        maxApiRequests:
          budgetRemainingBefore,
        callMode: permission.mode
      });

      const extraRequests = Math.max(
        0,
        Number(aiRaw.apiRequestCount || 1) - 1
      );

      if (extraRequests > 0) {
        registerAIExtraRequests(
          extraRequests,
          meta
        );
      }

      const ai =
        enforceAIConfidenceGuard({
          ...aiRaw,
          callMode: permission.mode
        });

      saveCachedAI(s, ai);
      rememberAI(s, ai);
      registerWaitDecision(s, ai);
      countAiDecision(meta, ai);
      aiCompletedToday += 1;
      meta.completed += 1;

      if (
        pendingAiCandidate &&
        pendingAiCandidate.symbol === s.symbol &&
        pendingAiCandidate.side === s.side
      ) {
        clearPendingAI();
      }

      console.log(
        `[ai] ${s.symbol}: ${ai.decision} ` +
        `${aiConfidenceText(ai)} — ${ai.reason}`
      );

      if (
        s.candidateTier !== 'PRE_CANDIDATE' &&
        ai.decision === 'APPROVE' &&
        ai.confidence >= cfg.aiMinConfidence
      ) {
        approved.push({ ...s, ai });
      }
    } catch (error) {
      freshCallsUsed += 1;
      meta.errors += 1;
      aiFailedToday += 1;

      const extraRequests = Math.max(
        0,
        Number(error?.apiRequestCount || 1) - 1
      );

      if (extraRequests > 0) {
        registerAIExtraRequests(
          extraRequests,
          meta
        );
      }

      const errMsg = String(error?.message || error || 'erro desconhecido')
        .replace(/\s+/g, ' ')
        .slice(0, 180);

      lastAiEvent = {
        type: 'ERROR',
        at: Date.now(),
        message: `${s.symbol}: ${errMsg}`.slice(0, 260)
      };

      // V1.3.8.1: falha NÃO remove o candidato técnico.
      // Mantemos como pendente para tentar novamente na próxima janela.
      if (s.candidateTier === 'STANDARD') {
        if (
          !pendingAiCandidate ||
          pendingAiCandidate.symbol !== s.symbol ||
          pendingAiCandidate.side !== s.side
        ) {
          setPendingAI(s, 'Falha na última tentativa da IA');
        }

        if (pendingAiCandidate) {
          pendingAiCandidate.lastAttemptError = errMsg;
          pendingAiCandidate.lastAttemptAt = Date.now();
        }

        if (!pending) {
          pending = {
            signal: s,
            reason: `Falha na IA: ${errMsg}`
          };
        }
      }

      console.error(`[ai] ${s.symbol}: ${errMsg}`);

      if (cfg.aiFailOpen) {
        const ai = {
          decision: 'APPROVE',
          confidence: 0,
          risk: 'MEDIUM',
          style: 'NORMAL',
          reason:
            `IA falhou; liberado pelo filtro matemático: ` +
            `${error.message}`.slice(0, 220),
          model: 'ERROR'
        };

        approved.push({ ...s, ai });
        meta.approved += 1;
      }
    }
  }

  return {
    approved,
    meta,
    pending
  };
}

async function processConfirmedEntrySnapshots(
  snapshots = []
) {
  const cycle =
    confirmedEntryManager.processSnapshots(
      snapshots
    );

  const openedSignals = [];

  for (const item of cycle.invalidated) {
    console.log(
      `[confirmed-entry] ${item.item.signal.symbol} ${item.item.signal.side}: CANCELADO — ${item.reason}`
    );

    void googleSyncEvent(
      'ARMED_CANCELLED',
      {
        signal: item.item.signal,
        reason: item.reason,
        phase: 'CONFIRMED_ENTRY'
      }
    );

    if (
      cfg.confirmedEntryNotifyInvalidated
    ) {
      await notify(
        `❌ <b>PAPER ARMED CANCELADO — ${item.item.signal.symbol} ${item.item.signal.side}</b>\n` +
        `${item.reason}\n` +
        `Nenhuma entrada foi aberta.`
      );
    }
  }

  for (const item of cycle.confirmed) {
    const signal =
      item.signal;

    void googleSyncEvent(
      'CONFIRMED_ENTRY',
      {
        signal,
        message: item.message,
        phase: 'CONFIRMED_ENTRY'
      }
    );

    const paperOpen =
      maybeOpenPaperPosition(
        signal
      );

    if (paperOpen.opened) {
      console.log(
        `[confirmed-entry] CONFIRMADO ${signal.symbol} ${signal.side} · ` +
        `entrada ${signal.entry} · IA reaproveitada ${Math.round(signal.ai?.confidence || 0)}%`
      );

      await notify(
        item.message
      );

      await notify(
        paperOpen.message
      );

      openedSignals.push(
        signal
      );

      // Hyperliquid, se algum dia estiver explicitamente habilitado,
      // também recebe apenas a entrada já confirmada em 2 etapas.
      // Executa na BloFin (Demo / Real) para Criptos e Ações Tokenizadas
      if (blofinConfig().hasCredentials && blofinConfig().enabled) {
        const blofinSignal = {
          ...signal,
          ...(paperOpen?.position ? {
            quickScalpTargetReference: paperOpen.position.quickScalpTargetReference,
            quickScalpStopReference: paperOpen.position.quickScalpStopReference
          } : {})
        };
        executeBlofinDcaOrder(blofinSignal, { tradeKey: paperOpen?.position?.id || null }).then(res => {
          if (paperOpen?.position?.id) {
            const linkStatus = res.ok && res.positionLinked && res.protectionConfirmed
              ? 'LINKED'
              : res.executionUncertain || res.positionLinkPending || (res.ok && (!res.positionLinked || !res.protectionConfirmed))
                ? 'UNCERTAIN'
                : 'FAILED';
            markPaperBlofinEntrySync(paperOpen.position.id, linkStatus, {
              positionId: res.positionId || null,
              reason: res.reason || res.error || (linkStatus === 'UNCERTAIN' ? 'ordem enviada, mas vínculo com a posição ainda não confirmado' : '')
            });
          }
          if (res.dcaFallback) {
            notify(`ℹ️ <b>BLOFIN DCA — FALLBACK PARA ENTRADA NORMAL</b>\nPar: <b>${escapeTelegramHtml(res.instId)}</b>\nMotivo: <code>${escapeTelegramHtml(res.dcaFallbackReason || 'lote abaixo do minimo')}</code>`);
          }
          if (res.ok) {
            notify(
              `🟢 <b>BLOFIN ${res.mode} — ${res.dca ? 'ORDEM DCA (3 LOTES)' : 'ORDEM EXECUTADA'}</b>\n` +
              `Par: <b>${res.instId}</b> · ${signal.side}\n` +
              `Tipo: ${res.isStock ? 'Ação Tokenizada' : 'Criptomoeda'}\n` +
              `Contratos: <b>${res.contracts}</b> (~${res.notional} USDT)\n` +
              `Entrada: ${res.entryPrice} · Stop: ${res.stopLoss} · TP: ${res.takeProfit}`
            );
            if (!res.positionLinked || !res.protectionConfirmed) {
              notify(
                `⚠️ <b>BLOFIN — VÍNCULO DA POSIÇÃO PENDENTE</b>\n` +
                `A ordem foi aceita, mas a proteção inicial ou o vínculo exato da posição não foi confirmado. ` +
                `A parcial automática ficará suspensa para evitar fechar uma posição diferente. Confira /bpos.`
              );
            }
          } else {
            notify(
              `⚠️ <b>BLOFIN ${res.mode} — FALHA NA EXECUÇÃO</b>\n` +
              `Par: <b>${res.instId}</b> · ${signal.side}\n` +
              `Motivo: <code>${res.reason || res.error || (res.emergencyClosed ? 'Stop não confirmado; posição encerrada por segurança.' : 'Erro desconhecido')}</code>`
            );
          }
        }).catch(err => console.error('[blofin] Erro na execução:', err.message));
      }
      await maybeExecuteHyper(
        signal
      );
    } else {
      console.log(
        `[confirmed-entry] ${signal.symbol}: confirmou candle 5m, ` +
        `mas PAPER bloqueou — ${paperOpen.reason}`
      );

      void googleSyncEvent(
        'PAPER_BLOCKED',
        {
          signal,
          reason: paperOpen.reason,
          phase: 'CONFIRMED_ENTRY'
        }
      );

      if (
        paperConfig().notifyBlockedSignals
      ) {
        await notify(
          paperBlockFeedback(
            signal,
            paperOpen.reason,
            paperConfig(),
            { phase: 'CONFIRMED_ENTRY' }
          )
        );
      }
    }
  }

  return {
    ...cycle,
    openedSignals
  };
}

async function doScan({
  forceReply = false,
  marketBases = null,
  automatic = false
} = {}) {
  if (scanning) {
    if (forceReply && activeChatId) {
      await sendMessage(
        cfg.token,
        activeChatId,
        '⏳ Já existe uma varredura em andamento. Aguarde ela terminar.'
      );
    }
    return [];
  }

  scanning = true;
  const startedAt = Date.now();

  try {
    if (automatic || !(Array.isArray(marketBases) && marketBases.length)) {
      await refreshDynamicUniverse(false);
    }

    const selectedBases =
      Array.isArray(marketBases) && marketBases.length
        ? marketBases
        : nextAutomaticScanBatch();

    console.log(
      `[scan] iniciando ${new Date().toISOString()} · ` +
      `${automatic ? 'AUTO' : 'MANUAL'} · lote: ${selectedBases.join(', ')} / USDT`
    );

    const {
      signals: mathSignals = [],
      preCandidates = [],
      snapshots = [],
      debug = {}
    } = await scanMarket({
      topMarkets: cfg.topMarkets,
      marketBases: selectedBases,
      minQuoteVolume: cfg.minVolume,
      minScore: cfg.minScore,
      preCandidateMinScore: cfg.preCandidateMinScore,
      minVolumeRatio: cfg.minVolumeRatio,
      pullbackMinVolumeRatio: cfg.pullbackMinVolumeRatio,
      minOiPct: cfg.minOiPct,
      hardMinVolumeRatio: cfg.hardMinVolumeRatio,
      oiRejectPct: cfg.oiRejectPct,
      exceptionScore: cfg.exceptionScore,
      exceptionVolumeRatio: cfg.exceptionVolumeRatio,
      minDirectionEdge: cfg.minDirectionEdge,
      require1hConfirmation: cfg.require1hConfirmation,
      requireMomentumBundle: cfg.requireMomentumBundle,
      antiChaseEnabled: cfg.antiChaseEnabled,
      btcRegimeGuardEnabled: cfg.btcRegimeGuardEnabled,
      requirePullbackTrigger: cfg.requirePullbackTrigger,
      requireContextualOi: cfg.requireContextualOi,
      pullbackLookback: cfg.pullbackLookback,
      pullbackTouchAtr: cfg.pullbackTouchAtr,
      pullbackMaxDistanceAtrMin: cfg.pullbackMaxDistanceAtrMin,
      pullbackMaxDistanceAtrMax: cfg.pullbackMaxDistanceAtrMax,
      triggerMinBodyAtr: cfg.triggerMinBodyAtr,
      contextualOiMinPct: cfg.contextualOiMinPct,
      contextualPriceMinPct: cfg.contextualPriceMinPct,
      momentumMinConfirmations: cfg.momentumMinConfirmations,
      breakoutEnabled: cfg.breakoutEnabled,
      breakoutMinScore: cfg.breakoutMinScore,
      breakoutMinVolumeRatio: cfg.breakoutMinVolumeRatio,
      breakoutMinDirectionEdge: cfg.breakoutMinDirectionEdge,
      breakoutMinBodyAtr: cfg.breakoutMinBodyAtr
    });

    // Aprende o volume 24h/atividade sem fazer chamadas extras.
    universeManager.observeSnapshots(
      snapshots
    );

    // Atualiza primeiro as posições paper usando somente candle fechado.
    const paperUpdate =
      updatePaperTrading(snapshots);

    for (const event of paperUpdate.events || []) {
      await notify(event);
    }

    // SINCRONIZAÇÃO PAPER → BLOFIN. Parciais são processadas antes dos fechamentos finais.
    if (blofinConfig().hasCredentials && blofinConfig().enabled) {
      if (getGridSettings().enabled) {
        syncBlofinGrids().then(gridEvents => {
          for (const ev of gridEvents) {
            if (ev.type === 'STOP_GLOBAL') {
              notify(`🛑 <b>GRID STOP GLOBAL - ${escapeTelegramHtml(ev.instId)}</b>\nPreco: ${ev.price} (fora de ${ev.stopLow}-${ev.stopHigh})\nOrdens canceladas: ${ev.cancelled}. Confira /bpos.`);
            } else if (ev.type === 'CYCLE') {
              notify(`🔁 <b>GRID CICLO - ${escapeTelegramHtml(ev.instId)}</b>\nExecutou ${ev.filledSide.toUpperCase()}@${ev.filledPrice} -> repos ${ev.nextSide.toUpperCase()}@${ev.nextPrice} (ciclos: ${ev.completedCycles})`);
            }
          }
        }).catch(err => console.warn('[blofin-grid] sync aviso:', err?.message || err));
      }
      if (getDcaConfig().enabled) {
        syncBlofinDcaPlans().then(dcaEvents => {
          for (const ev of dcaEvents) {
            if (ev.type === 'RECALCULATED') {
              notify(`🔄 <b>BLOFIN DCA — TP/SL RECALCULADO</b>\nPar: <b>${escapeTelegramHtml(ev.instId)}</b>\nPreço médio: <b>${ev.avgPrice}</b>\nNovo TP: ${ev.takeProfit} · Novo SL: ${ev.stopLoss} (${ev.ok ? 'OK' : `FALHA${ev.error ? `: ${escapeTelegramHtml(ev.error)}` : ''}`})`);
            }
          }
        }).catch(err => console.warn('[blofin-dca] sync aviso:', err?.message || err));
      }
      const partialPositionIds = new Map();
      const handledClosedPaperIds = new Set();
      const closedThisCycle = new Set(
        (paperUpdate.closedPositions || []).map(item => String(item.id || ''))
      );

      for (const partial of paperUpdate.pendingPartialCloses || []) {
        const instId = formatBlofinInstId(partial.symbol);
        const paperId = String(partial.paperPositionId || '');
        const willClose = Boolean(partial.paperWillClose || closedThisCycle.has(paperId));
        let canFinalize = false;

        if (partial.blofinSyncStatus === 'FAILED') {
          markPaperBlofinPartialSync(paperId, 'FAILED');
          continue;
        }
        if (partial.blofinSyncStatus !== 'LINKED') {
          console.warn(`[blofin] Parcial ${instId} aguardando vínculo seguro da entrada (${partial.blofinSyncStatus || 'PENDING_ENTRY'}).`);
          continue;
        }

        // Se a parcial já foi confirmada, só falta mover o stop ou fechar o restante.
        if (partial.status === 'PENDING_STOP') {
          const exchangePositionId = partial.blofinPositionId || null;
          if (exchangePositionId) partialPositionIds.set(paperId, exchangePositionId);
          if (willClose) {
            markPaperBlofinPartialSync(paperId, 'PENDING_FINAL_CLOSE', {
              blofinPositionId: exchangePositionId
            });
            canFinalize = true;
          } else {
            const stopRes = await updateBlofinTpSl(instId, {
              stopLoss: partial.stopLoss,
              side: partial.side,
              positionId: exchangePositionId
            });
            if (stopRes.ok) {
              markPaperBlofinPartialSync(paperId, 'SYNCED');
              await notify(
                `🟢 <b>BLOFIN ${blofinConfig().mode} — STOP PROTEGIDO APÓS PARCIAL</b>\n` +
                `Par: <b>${instId} ${partial.side}</b>\n` +
                `🛡 Stop atualizado para <b>${partial.stopLoss}</b> no restante da posição.`
              );
            } else if (stopRes.noPosition) {
              markPaperBlofinPartialSync(paperId, 'NO_POSITION');
              console.log(`[blofin] ${instId}: posição já encerrada antes da atualização do stop.`);
            } else {
              markPaperBlofinPartialSync(paperId, 'PENDING_STOP', {
                blofinPositionId: exchangePositionId,
                lastError: stopRes.reason || stopRes.error || 'falha ao atualizar stop'
              });
              console.warn(`[blofin] Stop pós-parcial pendente ${instId}: ${stopRes.reason || stopRes.error}`);
            }
          }
        } else if (partial.status === 'PENDING_FINAL_CLOSE') {
          canFinalize = true;
        } else {
          const partialRes = await closeBlofinPositionPartial(instId, {
            side: partial.side,
            closePercent: partial.closePercent,
            clientOrderId: partial.clientOrderId,
            positionId: partial.blofinPositionId || null,
            attempts: partial.attempts || 0
          });

          if (partialRes.ok) {
            const exchangePositionId = partialRes.positionId || null;
            if (exchangePositionId) partialPositionIds.set(paperId, exchangePositionId);

            if (willClose) {
              markPaperBlofinPartialSync(paperId, 'PENDING_FINAL_CLOSE', {
                blofinPositionId: exchangePositionId,
                contractsClosed: partialRes.contractsClosed || 0
              });
              canFinalize = true;
            } else {
              markPaperBlofinPartialSync(paperId, 'PENDING_STOP', {
                blofinPositionId: exchangePositionId,
                contractsClosed: partialRes.contractsClosed || 0
              });
              const stopRes = await updateBlofinTpSl(instId, {
                stopLoss: partial.stopLoss,
                side: partial.side,
                positionId: exchangePositionId
              });
              if (stopRes.ok) {
                markPaperBlofinPartialSync(paperId, 'SYNCED');
              } else if (stopRes.noPosition) {
                markPaperBlofinPartialSync(paperId, 'NO_POSITION');
              } else {
                markPaperBlofinPartialSync(paperId, 'PENDING_STOP', {
                  blofinPositionId: exchangePositionId,
                  contractsClosed: partialRes.contractsClosed || 0,
                  lastError: stopRes.reason || stopRes.error || 'falha ao atualizar stop'
                });
                await notify(
                  `⚠️ <b>BLOFIN — PARCIAL EXECUTADA, MAS STOP PENDENTE</b>\n` +
                  `Par: <b>${instId} ${partial.side}</b>\n` +
                  `A parcial foi confirmada; o stop para <b>${partial.stopLoss}</b> ainda não foi confirmado. Vou reconciliar sem reenviar a parcial.`
                );
              }
            }

            await notify(
              `🟢 <b>BLOFIN ${blofinConfig().mode} — PARCIAL ${Number(partial.closePercent || 50).toFixed(0)}% EXECUTADA</b>\n` +
              `Par: <b>${instId} ${partial.side}</b>\n` +
              `Contratos fechados: <b>${partialRes.contractsClosed || 'confirmados'}</b>\n` +
              `${willClose ? 'Fechamento do restante será sincronizado em seguida.' : `🛡 Stop protegido: ${partial.stopLoss}`}`
            );
          } else if (partialRes.noPosition) {
            markPaperBlofinPartialSync(paperId, 'NO_POSITION');
            if (willClose) handledClosedPaperIds.add(paperId);
            console.log(`[blofin] ${instId}: sem posição para parcial; provavelmente já encerrada pelo TP/SL da corretora.`);
          } else if (partialRes.retryable) {
            markPaperBlofinPartialSync(paperId, 'PENDING_CLOSE', {
              lastError: partialRes.reason || 'resultado da parcial ainda não confirmado'
            });
            if (Number(partial.attempts || 0) === 0) {
              await notify(
                `⚠️ <b>BLOFIN — PARCIAL AGUARDANDO RECONCILIAÇÃO</b>\n` +
                `Par: <b>${instId} ${partial.side}</b>\n` +
                `${partialRes.reason || 'A API não confirmou o resultado.'}\n` +
                `Não será enviada uma segunda ordem com outro identificador.`
              );
            }
            console.warn(`[blofin] Parcial pendente ${instId}: ${partialRes.reason}`);
          } else {
            markPaperBlofinPartialSync(paperId, 'FAILED');
            canFinalize = willClose;
            await notify(
              `⚠️ <b>BLOFIN — PARCIAL NÃO EXECUTADA</b>\n` +
              `Par: <b>${instId} ${partial.side}</b>\n` +
              `Motivo: ${partialRes.reason || 'falha não especificada'}\n` +
              `A posição permanece protegida pelos níveis já existentes na corretora.`
            );
          }
        }

        // Se o PAPER já encerrou o trade, fecha também o restante na BloFin,
        // inclusive após reinício do processo (PENDING_FINAL_CLOSE persistido).
        if (canFinalize && !handledClosedPaperIds.has(paperId)) {
          const exchangePositionId = partialPositionIds.get(paperId) || partial.blofinPositionId || null;
          const finalRes = await closeBlofinPosition(instId, {
            side: partial.side,
            positionId: exchangePositionId,
            clientOrderId: partial.finalCloseClientOrderId,
            attempts: partial.attempts || 0
          });
          if (finalRes.ok || finalRes.noPosition) {
            markPaperBlofinPartialSync(paperId, finalRes.ok ? 'SYNCED' : 'NO_POSITION');
            handledClosedPaperIds.add(paperId);
            if (finalRes.ok) {
              await notify(
                `🟢 <b>BLOFIN ${finalRes.mode} — RESTANTE FECHADO</b>\n` +
                `Par: <b>${instId} ${partial.side}</b> · posição encerrada após a parcial.`
              );
            }
          } else {
            markPaperBlofinPartialSync(paperId, 'PENDING_FINAL_CLOSE', {
              blofinPositionId: exchangePositionId,
              lastError: finalRes.reason || finalRes.error || 'falha ao fechar restante'
            });
            console.warn(`[blofin] Restante da parcial pendente ${instId}: ${finalRes.reason || finalRes.error}`);
          }
        }
      }

      // Fechamentos PAPER sem parcial Quick pendente.
      for (const closed of paperUpdate.closedPositions || []) {
        if (handledClosedPaperIds.has(String(closed.id || ''))) continue;
        const instId = formatBlofinInstId(closed.symbol);
        const closeClientOrderId = `F${String(closed.id || '')}`.replace(/[^A-Za-z0-9]/g, '').slice(-31);
        const res = await closeBlofinPosition(instId, {
          side: closed.side,
          positionId: partialPositionIds.get(String(closed.id || '')) || null,
          clientOrderId: closeClientOrderId
        });
        if (res.ok) {
          await notify(
            `🟢 <b>BLOFIN ${res.mode} — POSIÇÃO FECHADA AUTOMATICAMENTE</b>\n` +
            `Par: <b>${instId}</b> · ${closed.side}\n` +
            `Motivo: <code>${closed.outcome}</code>\n` +
            `💵 PnL Paper: ${closed.netPnl >= 0 ? '+' : ''}${closed.netPnl.toFixed(2)} USDC\n` +
            `✅ Posição liquidada na corretora em sincronia com o bot!`
          );
        } else if (!res.noPosition) {
          console.warn(`[blofin] Falha ao fechar ${instId} ${closed.side}: ${res.reason || res.error}`);
        }
      }

      // Trailing Stop e Stop Gain: alterações são feitas por amendment do TP/SL ativo.
      for (const update of paperUpdate.updatedStops || []) {
        if (update.blofinSyncStatus !== 'LINKED') continue;
        const instId = formatBlofinInstId(update.symbol);
        const res = await updateBlofinTpSl(instId, {
          stopLoss: update.newStop,
          side: update.side,
          positionId: update.blofinPositionId || null
        });
        if (res.ok) {
          console.log(`[blofin] Stop loss atualizado na BloFin para ${instId}: ${update.newStop}`);
        } else if (!res.noPosition) {
          console.warn(`[blofin] Erro ao sincronizar stop na BloFin ${instId}: ${res.reason || res.error}`);
        }
      }
    }

    // V1.8.1: resolve primeiro os setups que já estavam ARMED.
    // Essa etapa NÃO chama IA novamente.
    const confirmedEntryCycle =
      await processConfirmedEntrySnapshots(
        snapshots
      );

    // Tracker legado de TP/STOP desativado.
    // O PAPER é a única fonte de verdade para gestão da posição.
    reconcileWaitWatchlist(snapshots);

    const mathSignalsForAI =
      mathSignals.filter(
        signal =>
          !confirmedEntryManager.shouldSkipAi(
            signal
          )
      );

    const aiEfficiency =
      updateTechnicalWatchlist({
        preCandidates,
        mathSignals:
          mathSignalsForAI,
        snapshots
      });

    console.log(
      `[scan] ${mathSignals.length} sinais matemáticos >= ${cfg.minScore}; ` +
      `${mathSignals.length - mathSignalsForAI.length} já ARMED/resolvido neste candle; ` +
      `${preCandidates.length} pré-candidato(s) >= ${cfg.preCandidateMinScore}`
    );

    console.log(
      `[direction] aprovados: ` +
      `LONG ${mathSignals.filter(s => s.side === 'LONG').length} · ` +
      `SHORT ${mathSignals.filter(s => s.side === 'SHORT').length} · ` +
      `edge mín ${cfg.minDirectionEdge} · ` +
      `1H ${cfg.require1hConfirmation ? 'obrigatório' : 'flexível'}`
    );

    if (
      cfg.aiEfficiencyGuardEnabled
    ) {
      console.log(
        `[ai-efficiency] watch técnica ${aiEfficiency.watch.length} · ` +
        `hard reject ${aiEfficiency.hardRejected.length} · ` +
        `IA reservada apenas para STANDARD`
      );

      for (
        const rejected of
        aiEfficiency.hardRejected.slice(
          0,
          3
        )
      ) {
        console.log(
          `[ai-efficiency] ${rejected.symbol} ${rejected.side}: HARD_REJECT — ` +
          rejected.aiEfficiency.reasons.join(' · ')
        );
      }
    }

    // V1.7.8:
    // IA não avalia mais PRE_CANDIDATE.
    // Eles ficam na watch técnica e só gastam cota quando viram STANDARD.

    // Como o plano grátis avalia apenas 1 candidato por janela,
    // primeiro colocamos qualquer setup PRIORITÁRIO no topo.
    // Só depois vêm os candidatos normais, ordenados por score/volume/OI.
    let aiInput;

    const adaptiveQualityWatch = [];

    const standardSignals =
      mathSignalsForAI
        .map(s => ({
          ...s,
          candidateTier:
            'STANDARD'
        }))
        .filter(signal => {
          if (
            !cfg.adaptiveQualityEnabled
          ) {
            return true;
          }

          const assessment =
            classifyAdaptiveQualityTechnical(
              signal,
              {
                lowMinEdge:
                  cfg.adaptiveLowMinEdge,
                midMinEdge:
                  cfg.adaptiveMidMinEdge,
                lowMinVolumeRatio:
                  cfg.adaptiveLowMinVolume,
                midMinVolumeRatio:
                  cfg.adaptiveMidMinVolume
              }
            );

          signal.adaptiveQuality =
            assessment;

          if (
            assessment.aiEligible
          ) {
            // Virou elegível: remove eventual watch anterior.
            technicalWatchlist.delete(
              technicalWatchKey(
                signal
              )
            );

            return true;
          }

          addAdaptiveQualityWatch(
            signal,
            assessment
          );

          adaptiveQualityWatch.push(
            {
              ...signal,
              adaptiveQuality:
                assessment
            }
          );

          return false;
        });

    if (
      cfg.adaptiveQualityEnabled &&
      adaptiveQualityWatch.length
    ) {
      console.log(
        `[adaptive-quality] ${adaptiveQualityWatch.length} STANDARD(s) segurados sem IA`
      );

      for (
        const item of
        adaptiveQualityWatch.slice(
          0,
          3
        )
      ) {
        console.log(
          `[adaptive-quality] ${item.symbol} ${item.side} · ` +
          `${item.adaptiveQuality.tier} — ` +
          item.adaptiveQuality.reasons.join(' · ')
        );
      }
    }

    standardSignals.sort((a, b) => {
      const aPriority =
        aiPriorityRank(a);

      const bPriority =
        aiPriorityRank(b);

      if (
        aPriority !==
        bPriority
      ) {
        return (
          bPriority -
          aPriority
        );
      }

      if (
        b.score !==
        a.score
      ) {
        return (
          b.score -
          a.score
        );
      }

      const bVol =
        Number(
          b.t15?.volumeRatio ||
          0
        );

      const aVol =
        Number(
          a.t15?.volumeRatio ||
          0
        );

      if (
        bVol !==
        aVol
      ) {
        return (
          bVol -
          aVol
        );
      }

      return (
        Number(
          b.oiPct ||
          0
        ) -
        Number(
          a.oiPct ||
          0
        )
      );
    });

    aiInput =
      standardSignals;

    if (aiInput.length) {
      for (const candidate of aiInput.slice(0, cfg.aiMaxCandidates)) {
        const priorityClass =
          aiPriorityClass(candidate);

        const priorityLabel =
          priorityClass === 'SUPER_SCALP'
            ? '🚀 SUPER_SCALP'
            : priorityClass === 'SCALP_STRONG'
              ? '⚡ SCALP_FORTE'
              : 'NORMAL';

        console.log(
          `[ai] candidato TOP: ${candidate.symbol} ${candidate.side} · ` +
          `score ${candidate.score} · vol ${adaptiveVolumeRatio(candidate).toFixed(2)}x · ` +
          `OI ${Number(candidate.oiPct || 0).toFixed(2)}% · ` +
          priorityLabel
        );
      }
    }

    const aiResult = await validateSignalsWithAI(aiInput);

    aiResult.meta.technicalWatch =
      aiEfficiency.watch.length;

    aiResult.meta.technicalHardReject =
      aiEfficiency.hardRejected.length;

    aiResult.meta.adaptiveQualityWatch =
      adaptiveQualityWatch.length;

    const signals = aiResult.approved;

    // V1.3.8:
    // Um cache aprovado pode liberar um sinal e, ao mesmo tempo,
    // outro candidato sem cache pode ficar pendente.
    if (aiResult.pending?.signal) {
      const samePending =
        pendingAiCandidate &&
        pendingAiCandidate.symbol === aiResult.pending.signal.symbol &&
        pendingAiCandidate.side === aiResult.pending.signal.side;

      if (!samePending) {
        setPendingAI(
          aiResult.pending.signal,
          aiResult.pending.reason
        );
      } else if (!pendingAiCandidate.reason) {
        pendingAiCandidate.reason = aiResult.pending.reason;
      }
    } else if (
      !signals.some(sig =>
        pendingAiCandidate &&
        pendingAiCandidate.symbol === sig.symbol &&
        pendingAiCandidate.side === sig.side
      )
    ) {
      clearPendingAI();
    }

    console.log(
      `[scan] ${signals.length} sinais liberados após camada IA`
    );

    const directSignals = [];
    const newlyArmedSignals = [];
    const directPaperBlocks =
      new Map();

    // V1.12.1 PROFIT RECOVERY:
    // Pullback aprovado pela IA NÃO abre imediatamente.
    // Primeiro passa pelo gate PAPER e vira ARMED; a entrada real acontece
    // somente se o próximo candle 5m FECHADO confirmar o rompimento.
    for (const signal of signals) {
      if (
        confirmedEntryManager.shouldArm(
          signal
        )
      ) {
        const paperGate =
          paperEligibilityPreview(
            signal
          );

        if (!paperGate.ok) {
          console.log(
            `[confirmed-entry] ${signal.symbol}: não armou — ${paperGate.reason}`
          );

          void googleSyncEvent(
            'PAPER_BLOCKED',
            {
              signal,
              reason: paperGate.reason,
              phase: 'PRE_ARM'
            }
          );

          const silentBlock =
            String(paperGate.reason || '').includes('já existe posição aberta') ||
            String(paperGate.reason || '').includes('já foi processado') ||
            String(paperGate.reason || '').includes('cooldown');

          // V2.7: Na fase PRE_ARM o sinal apenas não arma silenciosamente.
          // Não envia notificação no Telegram para evitar spam de dezenas de mensagens.
          /* if (
            paperConfig().notifyBlockedSignals &&
            !silentBlock
          ) {
            await notify(
              paperBlockFeedback(
                signal,
                paperGate.reason,
                paperConfig(),
                { phase: 'PRE_ARM' }
              )
            );
          } */

          continue;
        }

        const armed =
          confirmedEntryManager.arm(
            signal
          );

        if (armed.armed) {
          if (armed.created) {
            newlyArmedSignals.push(
              signal
            );

            console.log(
              `[confirmed-entry] ARMED ${signal.symbol} ${signal.side} · ` +
              `triggerBar ${signal.t5?.openTime || 0} · IA já aprovada`
            );

            void googleSyncEvent(
              'ARMED_CREATED',
              {
                signal,
                message: armed.message,
                phase: 'PRE_ARM'
              }
            );

            await notify(
              armed.message
            );
          }

          continue;
        }

        console.log(
          `[confirmed-entry] ${signal.symbol}: falhou ao armar — ${armed.reason}`
        );
        continue;
      }

      directSignals.push(
        signal
      );

      const paperOpen =
        maybeOpenPaperPosition(signal);

      if (paperOpen.opened) {
        console.log(
          `[paper] aberto direto ${signal.symbol} ${signal.side} · ` +
          `setup ${signal.entryMode} · IA ${Math.round(signal.ai?.confidence || 0)}% · score ${signal.score}`
        );

        await notify(
          paperOpen.message
        );

        // Executa na BloFin também em entradas diretas
        if (blofinConfig().hasCredentials && blofinConfig().enabled) {
          const blofinSignal = {
            ...signal,
            ...(paperOpen?.position ? {
              quickScalpTargetReference: paperOpen.position.quickScalpTargetReference,
              quickScalpStopReference: paperOpen.position.quickScalpStopReference
            } : {})
          };
          executeBlofinDcaOrder(blofinSignal, { tradeKey: paperOpen?.position?.id || null }).then(res => {
            if (paperOpen?.position?.id) {
              const linkStatus = res.ok && res.positionLinked && res.protectionConfirmed
                ? 'LINKED'
                : res.executionUncertain || res.positionLinkPending || (res.ok && (!res.positionLinked || !res.protectionConfirmed))
                  ? 'UNCERTAIN'
                  : 'FAILED';
              markPaperBlofinEntrySync(paperOpen.position.id, linkStatus, {
                positionId: res.positionId || null,
                reason: res.reason || res.error || (linkStatus === 'UNCERTAIN' ? 'ordem enviada, mas vínculo com a posição ainda não confirmado' : '')
              });
            }
            if (res.dcaFallback) {
              notify(`ℹ️ <b>BLOFIN DCA — FALLBACK PARA ENTRADA NORMAL</b>\nPar: <b>${escapeTelegramHtml(res.instId)}</b>\nMotivo: <code>${escapeTelegramHtml(res.dcaFallbackReason || 'lote abaixo do minimo')}</code>`);
            }
            if (res.ok) {
              notify(
                `🟢 <b>BLOFIN ${res.mode} — ${res.dca ? 'ORDEM DCA (3 LOTES)' : 'ORDEM EXECUTADA'}</b>\n` +
                `Par: <b>${res.instId}</b> · ${signal.side}\n` +
                `Tipo: ${res.isStock ? 'Ação Tokenizada' : 'Criptomoeda'}\n` +
                `Contratos: <b>${res.contracts}</b> (~${res.notional} USDT)\n` +
                `Entrada: ${res.entryPrice} · Stop: ${res.stopLoss} · TP: ${res.takeProfit}`
              );
              if (!res.positionLinked || !res.protectionConfirmed) {
                notify(
                  `⚠️ <b>BLOFIN — VÍNCULO DA POSIÇÃO PENDENTE</b>\n` +
                  `A ordem foi aceita, mas não consegui identificar uma única posição correspondente. ` +
                  `A parcial automática não será enviada para evitar fechar uma posição diferente. Confira /bpos.`
                );
              }
            } else {
              notify(
                `⚠️ <b>BLOFIN ${res.mode} — FALHA NA EXECUÇÃO</b>\n` +
                `Par: <b>${res.instId}</b> · ${signal.side}\n` +
                `Motivo: <code>${res.reason || res.error || (res.emergencyClosed ? 'Stop não confirmado; posição encerrada por segurança.' : 'Erro desconhecido')}</code>`
              );
            }
          }).catch(err => console.error('[blofin] Erro na execução:', err.message));
        }
      } else {
        console.log(
          `[paper] ${signal.symbol}: ${paperOpen.reason}`
        );

        void googleSyncEvent(
          'PAPER_BLOCKED',
          {
            signal,
            reason: paperOpen.reason,
            phase: 'DIRECT'
          }
        );

        directPaperBlocks.set(
          `${String(signal.symbol || '').toUpperCase()}:${String(signal.side || '').toUpperCase()}`,
          paperOpen.reason
        );
      }
    }

    aiResult.meta.confirmedEntryArmed =
      confirmedEntryManager.size();

    aiResult.meta.confirmedEntryNewArmed =
      newlyArmedSignals.length;

    aiResult.meta.confirmedEntryOpened =
      confirmedEntryCycle.openedSignals.length;

    aiResult.meta.confirmedEntryInvalidated =
      confirmedEntryCycle.invalidated.length;

    lastScanReport = {
      at: Date.now(),
      automatic,
      marketBases: selectedBases,
      quoteAsset: 'USDT',
      durationMs: Date.now() - startedAt,
      math: debug,
      ai: aiResult.meta,
      technicalWatch:
        technicalWatchlist.size,
      confirmedEntryArmed:
        confirmedEntryManager.size(),
      confirmedEntryNewArmed:
        newlyArmedSignals.length,
      confirmedEntryOpened:
        confirmedEntryCycle.openedSignals.length,
      confirmedEntryInvalidated:
        confirmedEntryCycle.invalidated.length,
      finalSignals:
        directSignals.length +
        confirmedEntryCycle.openedSignals.length,
      pendingAI: pendingAiCandidate
        ? { ...pendingAiCandidate }
        : null
    };

    if (activeChatId) {
      const fresh = forceReply
        ? directSignals.slice(0, 5)
        : directSignals.filter(canAlert).slice(0, 5);

      if (
        forceReply &&
        fresh.length === 0 &&
        newlyArmedSignals.length === 0 &&
        confirmedEntryCycle.openedSignals.length === 0
      ) {
        await sendMessage(
          cfg.token,
          activeChatId,
          scanNoSignalText(lastScanReport)
        );
      }

      for (const s of fresh) {
        await sendMessage(cfg.token, activeChatId, signalText(s));
        markAlert(s);

        const paperBlockReason =
          directPaperBlocks.get(
            `${String(s.symbol || '').toUpperCase()}:${String(s.side || '').toUpperCase()}`
          );

        const silentDirectBlock =
          String(paperBlockReason || '').includes('já existe posição aberta') ||
          String(paperBlockReason || '').includes('já foi processado') ||
          String(paperBlockReason || '').includes('cooldown');

        if (
          paperBlockReason &&
          paperConfig().notifyBlockedSignals &&
          !silentDirectBlock
        ) {
          await sendMessage(
            cfg.token,
            activeChatId,
            paperBlockFeedback(
              s,
              paperBlockReason,
              paperConfig(),
              { phase: 'DIRECT' }
            )
          );
        }

        // Tracker legado removido. BREAKOUT direto continua podendo seguir
        // para Hyperliquid somente se o usuário tiver habilitado explicitamente.
        await maybeExecuteHyper(s);
      }
    }

    return [
      ...confirmedEntryCycle.openedSignals,
      ...directSignals
    ];
  } catch (error) {
    console.error('[scan]', error.message);

    lastScanReport = {
      at: Date.now(),
      automatic,
      marketBases:
        Array.isArray(marketBases)
          ? marketBases
          : universeManager.status().lastBatch,
      quoteAsset: 'USDT',
      durationMs: Date.now() - startedAt,
      math: {
        selectedMarkets: 0,
        analyzedMarkets: 0,
        mathApproved: 0,
        rejected: []
      },
      ai: {
        selected: 0,
        apiCalls: 0,
        cacheHits: 0,
        waitRecheckCalls: 0,
        approved: 0,
        watch: 0,
        wait: 0,
        rejected: 0,
        lowConfidence: 0,
        errors: 1,
        skipReason: ''
      },
      finalSignals: 0,
      pendingAI: pendingAiCandidate
        ? { ...pendingAiCandidate }
        : null,
      error: error.message
    };

    if (forceReply && activeChatId) {
      await sendMessage(
        cfg.token,
        activeChatId,
        `⚠️ Falha na varredura: ${error.message}`
      );
    }

    return [];
  } finally {
    scanning = false;
  }
}

function blofinExecutionHistoryText() {
  if (!blofinExecutionHistory.length) {
    return (
      '🧪 <b>Histórico BloFin</b>\n\n' +
      'Nenhuma execução registrada desde o último deploy.\n\n' +
      '💡 <i>Dica: Para testar uma ordem imediatamente no Modo Demo, envie:</i>\n' +
      '<code>/btest BTC LONG</code> ou <code>/btest TSLA LONG</code>'
    );
  }
  const lines = [
    '🟢 <b>BloFin — Histórico de Execuções Recentes</b>',
    ''
  ];
  for (const e of blofinExecutionHistory.slice(0, 10)) {
    const icon = e.success ? '✅' : '❌';
    const classIcon = e.assetClass === 'Stock' ? '📈 [AÇÃO]' : '🪙 [CRIPTO]';
    const sideIcon = e.side === 'LONG' ? '🟢' : '🔴';
    const timeStr = e.timestamp ? new Date(e.timestamp).toLocaleTimeString('pt-BR') : '';
    lines.push(
      `${icon} ${classIcon} <b>${e.instId} ${sideIcon} ${e.side}</b> (${e.mode})\n` +
      `⏱ ${timeStr} · ⚙️ ${e.leverage}x · 💵 Notional: ${Number(e.notionalUsdt || 0).toFixed(2)}` +
      `${Number(e.marginUsdt || 0) > 0 ? ` · Margem: ${Number(e.marginUsdt).toFixed(2)}` : ''}` +
      `${e.sizedDown ? ' · ajustada ao saldo disponível' : ''}\n` +
      `🎯 Entrada: ${e.entryPrice ?? '—'}` +
      `${e.takeProfit ? ` · TP: ${e.takeProfit}` : ''}` +
      `${e.stopLoss ? ` · SL: ${e.stopLoss}` : ''}\n` +
      `🤖 IA: ${e.aiConfidence || 0}% · ⭐ Score: ${e.score || 0}\n` +
      `${e.error ? `⚠️ <i>Erro: ${e.error}</i>\n` : ''}` +
      `${e.id ? `🆔 <code>${e.id}</code>` : ''}`
    );
  }
  return lines.join('\n\n');
}

async function blofinPositionsText() {
  const cfg = blofinConfig();
  if (!cfg.hasCredentials) {
    return '⚠️ Credenciais BloFin não configuradas no Render. Impossível consultar posições.';
  }
  const positions = await getBlofinPositions();
  if (!positions.length) {
    return `🟢 <b>BloFin (${cfg.mode}) — Posições Abertas</b>\n\nNenhuma posição aberta no momento.`;
  }
  const lines = [
    `🟢 <b>BloFin (${cfg.mode}) — Posições Abertas (${positions.length})</b>\n`
  ];
  for (const p of positions) {
    const pnlIcon = p.unrealizedPnl >= 0 ? '🟢' : '🔴';
    const sideIcon = p.side === 'LONG' ? '🟢' : '🔴';
    lines.push(
      `${sideIcon} <b>${p.instId} ${p.side}</b> (${p.leverage}x ${p.marginMode})\n` +
      `📦 Contratos: ${p.contracts}\n` +
      `${p.initialMarginUsdt > 0 ? `🔒 Margem inicial: ${p.initialMarginUsdt.toFixed(2)} USDT\n` : ''}` +
      `${p.liquidationPrice > 0 ? `⚠️ Liquidação estimada: ${p.liquidationPrice}\n` : ''}` +
      `🎯 Entrada: ${p.avgPrice} · Mark: ${p.markPrice}\n` +
      `${pnlIcon} PnL Não Realizado: <b>${p.unrealizedPnl >= 0 ? '+' : ''}${p.unrealizedPnl.toFixed(4)} USDT</b>`
    );
  }
  return lines.join('\n\n');
}

async function blofinStatusText() {
  const cfg = blofinConfig();
  const conn = await testBlofinConnectivity();
  const acct = await testBlofinAccount();

  const modeBadge = cfg.isDemo ? '🧪 DEMO (Sandbox)' : '🚀 LIVE (Real)';
  const statusBadge = cfg.enabled ? '🟢 ATIVO' : '⏸ PAUSADO';
  const stocksBadge = cfg.stocksEnabled ? '✅ HABILITADO' : '❌ DESATIVADO';

  let credsText = '';
  if (cfg.hasCredentials) {
    const maskKey = cfg.apiKey ? `${cfg.apiKey.slice(0, 4)}...${cfg.apiKey.slice(-4)} (${cfg.apiKey.length} carac)` : '—';
    const maskSec = cfg.secretKey ? `${cfg.secretKey.slice(0, 3)}...${cfg.secretKey.slice(-3)} (${cfg.secretKey.length} carac)` : '—';
    const maskPass = cfg.passphrase ? `${cfg.passphrase.slice(0, 2)}*** (${cfg.passphrase.length} carac)` : '—';
    credsText =
      `🔑 <b>Credenciais no Render:</b> ✅ Configuradas\n` +
      `  • Key: <code>${maskKey}</code>\n` +
      `  • Secret: <code>${maskSec}</code>\n` +
      `  • Senha (Passphrase): <code>${maskPass}</code>`;
  } else {
    credsText =
      `⚠️ <b>Credenciais:</b> ❌ NÃO configuradas!\n` +
      `<i>Adicione no Environment do Render:</i>\n` +
      `• <code>BLOFIN_API_KEY</code>\n` +
      `• <code>BLOFIN_SECRET_KEY</code>\n` +
      `• <code>BLOFIN_PASSPHRASE</code>`;
  }

  let balanceText = '';
  if (acct.ok) {
    balanceText =
      `💰 <b>Saldo Futuros BloFin:</b>\n` +
      `  • Total: <b>${acct.balanceUsdt.toFixed(2)} USDT</b>\n` +
      `  • Disponível: <b>${acct.availableUsdt.toFixed(2)} USDT</b>\n` +
      `  • Saldo congelado: <b>${Number(acct.frozenUsdt || 0).toFixed(2)} USDT</b>\n` +
      `  • Margem inicial nas posições: <b>${Number(acct.marginUsedUsdt || 0).toFixed(2)} USDT</b>\n` +
      `  • Margem em ordens abertas: <b>${Number(acct.orderFrozenUsdt || 0).toFixed(2)} USDT</b>`;
  } else if (cfg.hasCredentials) {
    balanceText = `⚠️ <b>Saldo:</b> ${acct.message}`;
  } else {
    balanceText = `ℹ️ <i>Configure as chaves no Render para consultar o saldo.</i>`;
  }

  return (
    `🟢 <b>BLOFIN EXECUTOR — STATUS & CONEXÃO</b>\n\n` +
    `⚡ Status: <b>${statusBadge}</b>\n` +
    `🏷 Modo: <b>${modeBadge}</b> · <i>${cfg.version}</i>\n` +
    `📈 Ações Tokenizadas: <b>${stocksBadge}</b> (TSLA, NVDA, AAPL...)\n` +
    `🌐 Conexão API: ${conn.ok ? `✅ OK (${conn.latencyMs}ms)` : `❌ ${conn.message}`}\n` +
    `📊 Mercado: ${conn.totalTickers ? `${conn.cryptosAvailable} criptos · ${conn.stocksAvailable} ações` : '—'}\n\n` +
    `${credsText}\n\n` +
    `${balanceText}\n\n` +
    `⚙️ <b>Parâmetros de Operação:</b>\n` +
    `  • Alavancagem: <b>${cfg.leverage}x</b>\n` +
    `  • Margem por Trade: <b>${cfg.marginUsdt} USDT</b>\n` +
    `  • Modo de Margem: <b>${cfg.marginMode.toUpperCase()}</b>\n` +
    `  • Máx Posições Abertas: <b>${cfg.maxOpenPositions}</b>\n` +
    `  • Execuções nesta sessão: <b>${blofinExecutionHistory.length}</b>\n\n` +
    `📋 <b>Comandos BloFin:</b>\n` +
    `• /blofin — status geral e saldo\n` +
    `• /bexecs — histórico de execuções\n` +
    `• /bpos — ver posições abertas na BloFin\n` +
    `• /btest BTC LONG — testar ordem demo imediata (Cripto)\n` +
    `• /btest TSLA LONG — testar ordem demo imediata (Ação)\n` +
    `• /bclose BTC-USDT — fechar posição a mercado`
  );
}


async function handleBlofinManualTest(argsText, activeChatId) {
  const targetChatId = activeChatId || cfg.chatId;
  const botToken = cfg.token || process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN;

  if (!botToken || !targetChatId) {
    console.error('[btest] Ausente botToken ou targetChatId', { botToken: !!botToken, targetChatId });
    return;
  }

  try {
    const bCfg = blofinConfig();

    if (!bCfg.isDemo) {
      return await sendMessage(botToken, targetChatId, '/btest fica desativado no modo REAL para evitar ordens de teste com dinheiro real.');
    }

    if (!bCfg.hasCredentials) {
      return await sendMessage(
        botToken,
        targetChatId,
        '❌ <b>Chaves BloFin ausentes no Render!</b>\n\n' +
        'Para enviar ordens, adicione as variáveis no Render:\n' +
        '• <code>BLOFIN_API_KEY</code>\n' +
        '• <code>BLOFIN_SECRET_KEY</code>\n' +
        '• <code>BLOFIN_PASSPHRASE</code>\n' +
        '• <code>BLOFIN_DEMO=true</code> (para modo demo seguro)'
      );
    }

    const cleanArgs = String(argsText || '').replace(/^\/btest(?:@[a-zA-Z0-9_]+)?\s*/i, '').trim();
    const parts = cleanArgs ? cleanArgs.split(/\s+/) : [];
    let rawSymbol = parts[0] ? parts[0].toUpperCase() : 'BTC';
    let side = parts[1] ? parts[1].toUpperCase() : 'LONG';
    if (side !== 'SHORT') side = 'LONG';

    const instId = formatBlofinInstId(rawSymbol);

    await sendMessage(
      botToken,
      targetChatId,
      `🧾 Enviando ordem de TESTE (${bCfg.mode}) para <b>${instId} ${side}</b> na BloFin...`
    );

    let refPrice = 100;
    try {
      const res = await fetch(`https://openapi.blofin.com/api/v1/market/tickers?instId=${encodeURIComponent(instId)}`);
      const json = await res.json();
      if (json?.data?.[0]?.last) {
        refPrice = Number(json.data[0].last);
      }
    } catch (e) {
      console.warn('[btest] ticker fetch error:', e?.message);
    }

    const isLong = side === 'LONG';
    const entry = refPrice;
    const slOffset = entry * 0.015;
    const tpOffset = entry * 0.025;
    const precision = entry >= 100 ? 2 : entry >= 1 ? 4 : 6;
    const stop = isLong ? Number((entry - slOffset).toFixed(precision)) : Number((entry + slOffset).toFixed(precision));
    const tp1 = isLong ? Number((entry + tpOffset).toFixed(precision)) : Number((entry - tpOffset).toFixed(precision));

    const testSignal = {
      symbol: instId,
      side,
      entry,
      stop,
      tp1,
      score: 90,
      ai: { confidence: 85 }
    };

    const res = await executeBlofinOrder(testSignal);
    if (res.ok) {
      await sendMessage(
        botToken,
        targetChatId,
        `✅ <b>ORDEM BLOFIN (${res.mode}) EXECUTADA COM SUCESSO!</b>\n\n` +
        `${res.isStock ? '📈 Ação Tokenizada' : '🪙 Criptomoeda'}: <b>${res.instId} ${side}</b>\n` +
        `📦 Contratos: <b>${res.contracts}</b> (~${res.notional} USDT notional)\n` +
        `💰 Preço Ref.: ${res.entryPrice}\n` +
        `🛑 Stop Loss: ${res.stopLoss}\n` +
        `🎯 Take Profit: ${res.takeProfit}\n\n` +
        `<i>Modo: ${res.mode} — consulte a posição com /bpos</i>`
      );
    } else {
      await sendMessage(
        botToken,
        targetChatId,
        `❌ <b>Falha na execução BloFin (${bCfg.mode}):</b>\n\n` +
        `Motivo: <code>${res.error || res.reason || 'Erro desconhecido'}</code>\n\n` +
        `<i>Verifique se o saldo na conta Demo é suficiente para a margem e se as credenciais possuem permissão de Trade.</i>`
      );
    }
  } catch (err) {
    console.error('[btest-error]', err);
    await sendMessage(
      botToken,
      targetChatId,
      `❌ <b>Erro ao executar teste BloFin:</b>\n<code>${String(err?.message || err).replace(/[<>&]/g, '')}</code>`
    ).catch(() => {});
  }
}

async function handleBlofinClose(argsText, activeChatId) {
  const targetChatId = activeChatId || cfg.chatId;
  const botToken = cfg.token || process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN;

  if (!botToken || !targetChatId) return;

  try {
    const cleanArgs = String(argsText || '').replace(/^\/bclose(?:@[a-zA-Z0-9_]+)?\s*/i, '').trim();
    const parts = cleanArgs ? cleanArgs.split(/\s+/) : [];
    if (!parts[0]) {
      return await sendMessage(
        botToken,
        targetChatId,
        'ℹ️ <b>Uso:</b> <code>/bclose BTC-USDT</code> ou <code>/bclose TSLA-USDT</code>\nEnvie /bpos para ver as posições abertas.'
      );
    }
    const instId = formatBlofinInstId(parts[0]);
    await sendMessage(botToken, targetChatId, `⏳ Fechando posição <b>${instId}</b> na BloFin...`);
    const res = await closeBlofinPosition(instId);
    if (res.ok) {
      await sendMessage(
        botToken,
        targetChatId,
        `✅ Posição <b>${instId}</b> fechada com sucesso na BloFin!`
      );
    } else {
      await sendMessage(
        botToken,
        targetChatId,
        `❌ Falha ao fechar posição <b>${instId}</b>: ${res.reason || res.error || 'erro desconhecido'}`
      );
    }
  } catch (e) {
    await sendMessage(botToken, targetChatId, `❌ Erro: ${e.message}`).catch(() => {});
  }
}

async function applyBlofinModeChange(targetMode) {
  const currentMode = blofinConfig().mode;
  const currentAccount = await validateBlofinMode(currentMode);
  if (!currentAccount.ok) {
    return { ok: false, message: `Troca cancelada. Nao foi possivel validar a conta atual (${currentMode}): ${currentAccount.message}` };
  }
  if (currentAccount.openPositions > 0) {
    return { ok: false, message: `Troca bloqueada: ${currentMode} tem ${currentAccount.openPositions} posicao(oes) aberta(s). O bot nao fechara posicoes automaticamente.` };
  }
  if (targetMode !== currentMode) {
    const targetAccount = await validateBlofinMode(targetMode);
    if (!targetAccount.ok) return { ok: false, message: `Troca cancelada: ${targetAccount.message}` };
    if (targetAccount.openPositions > 0) {
      return { ok: false, message: `Troca bloqueada: ${targetMode} ja tem ${targetAccount.openPositions} posicao(oes) aberta(s).` };
    }
  }
  const saved = updateBlofinRuntimeSettings({ mode: targetMode });
  if (!saved.ok) return { ok: false, message: `Nao foi possivel salvar o modo: ${saved.reason}` };
  return { ok: true, message: `Modo BloFin alterado para ${targetMode}. Conta validada e sem posicoes abertas.` };
}

function blofinRuntimeSummary() {
  const c = blofinConfig();
  const p = paperStateInfo();
  return [
    '<b>CONFIGURACOES ATUAIS</b>',
    `Modo BloFin: <b>${c.mode}</b> | credenciais ${c.hasCredentials ? 'configuradas' : 'ausentes'}`,
    `Modo de margem BloFin: <b>${String(c.marginMode || 'cross').toUpperCase()}</b>`,
    `Alavancagem BloFin: <b>${c.leverage}x</b>`,
    `Margem por nova ordem BloFin: <b>${c.marginUsdt.toFixed(2)} USDT</b>`,
    `Limite de posicoes simultaneas BloFin: <b>${c.maxOpenPositions}</b>`,
    `Cap diario de trades (Paper/Sinais + BloFin): <b>${paperConfig().maxTradesPerDay}</b>`,
    `DCA 3 lotes (40/30/30): <b>${getDcaConfig().enabled ? 'ON' : 'OFF'}</b> (${getDcaConfig().mode.toUpperCase()})`,
    `Fast Trader: <b>${getBlofinRuntimeSettings().fastTraderEnabled ? 'ON' : 'OFF'}</b> (+${getBlofinRuntimeSettings().fastTraderTargetNetPct.toFixed(2)}% / -${getBlofinRuntimeSettings().fastTraderStopNetPct.toFixed(2)}% · ${getBlofinRuntimeSettings().fastTraderMaxMinutes}m)`,
    `PAPER: ${p.enabled ? 'ON' : 'OFF'} | LONG ${p.longEnabled ? 'ON' : 'OFF'} | SHORT ${p.shortEnabled ? 'ON' : 'OFF'} | posicoes PAPER abertas ${p.openPositions}`, 
    '',
    '<i>Alavancagem, margem e limite afetam somente novas ordens BloFin. Posicoes abertas e configuracoes PAPER nao mudam.</i>'
  ].join('\n');
}

async function handleMessage(msg) {
  const text = (msg.text || '').trim();
  const plainHoldCommand = /^HOLD(?:\s|$)/i.test(text);
  if (!text.startsWith('/') && !plainHoldCommand) return;

  activeChatId = String(msg.chat.id);
  const senderInfo = msg.from ? (msg.from.username ? `@${msg.from.username}` : (msg.from.first_name || 'user')) : 'user';
  console.log(`[telegram] [chat:${activeChatId}] Mensagem recebida de ${senderInfo}: "${text}"`);

  const commandToken = text.trim().split(/\s+/)[0].split('@')[0].toLowerCase();
  if (['/btest', '/bclose'].includes(commandToken) && (!cfg.chatId || String(msg.chat.id) !== String(cfg.chatId))) {
    await sendMessage(cfg.token, activeChatId, 'Comando restrito ao administrador. Configure TELEGRAM_CHAT_ID no Render com o ID deste chat.');
    return;
  }
  const protectedCommands = new Set(['/mode', '/demo', '/real', '/confirmdemo', '/confirmreal', '/leverage', '/margin', '/maxpos', '/config', '/bmode', '/bcap', '/bguards', '/bdca', '/fasttrader', '/grid']);
  if (protectedCommands.has(commandToken)) {
    if (!cfg.chatId || String(msg.chat.id) !== String(cfg.chatId)) {
      await sendMessage(cfg.token, activeChatId, 'Comando restrito ao administrador. Configure TELEGRAM_CHAT_ID no Render com o ID deste chat.');
      return;
    }
    const parts = text.trim().split(/\s+/);
    const arg = parts[1];
    if (commandToken === '/mode' || commandToken === '/config') {
      await sendMessage(cfg.token, activeChatId, blofinRuntimeSummary());
      return;
    }
    if (commandToken === '/demo' || commandToken === '/real') {
      const target = commandToken === '/demo' ? 'DEMO' : 'LIVE';
      pendingBlofinModeChange = { mode: target, expiresAt: Date.now() + 120000 };
      const prompt = target === 'LIVE'
        ? 'ATENCAO: solicitacao para ativar a conta REAL. Nenhuma ordem foi enviada. Confirme em ate 2 minutos com /confirmreal. As duas contas precisam ser validadas e estar sem posicoes abertas.'
        : 'Solicitacao para voltar a DEMO. Nenhuma ordem foi enviada. Confirme em ate 2 minutos com /confirmdemo. As duas contas precisam ser validadas e estar sem posicoes abertas.';
      await sendMessage(cfg.token, activeChatId, prompt);
      return;
    }
    if (commandToken === '/confirmdemo' || commandToken === '/confirmreal') {
      const target = commandToken === '/confirmdemo' ? 'DEMO' : 'LIVE';
      if (!pendingBlofinModeChange || pendingBlofinModeChange.mode !== target || pendingBlofinModeChange.expiresAt < Date.now()) {
        pendingBlofinModeChange = null;
        await sendMessage(cfg.token, activeChatId, `Nao ha confirmacao pendente para ${target}. Envie /${target.toLowerCase()} primeiro.`);
        return;
      }
      pendingBlofinModeChange = null;
      try {
        const result = await applyBlofinModeChange(target);
        await sendMessage(cfg.token, activeChatId, result.ok
          ? `SUCESSO: ${result.message} Use /mode para conferir. As novas ordens usarao este ambiente.`
          : `BLOQUEADO: ${result.message}`);
      } catch (error) {
        await sendMessage(cfg.token, activeChatId, `Falha ao validar a troca de modo: ${String(error?.message || error).replace(/[<>&]/g, '')}`);
      }
      return;
    }
    if (commandToken === '/bmode') {
      const target = String(arg || '').trim().toLowerCase();
      if (!['cross', 'isolated'].includes(target)) {
        const cur = String(blofinConfig().marginMode || 'cross').toUpperCase();
        await sendMessage(cfg.token, activeChatId, `Modo de margem atual: <b>${cur}</b>\nUso: <code>/bmode cross</code> ou <code>/bmode isolated</code>`);
        return;
      }
      const check = await canChangeBlofinMarginMode(target);
      if (!check.ok) {
        await sendMessage(cfg.token, activeChatId, `BLOQUEADO: ${escapeTelegramHtml(check.reason)}`);
        return;
      }
      const saved = updateBlofinRuntimeSettings({ marginMode: target });
      if (!saved.ok) {
        await sendMessage(cfg.token, activeChatId, `Erro ao salvar marginMode: ${escapeTelegramHtml(saved.reason)}`);
        return;
      }
      await sendMessage(cfg.token, activeChatId, `Salvo. Modo de margem BloFin alterado para <b>${target.toUpperCase()}</b> (persistido para restarts no Render).`);
      return;
    }
    if (commandToken === '/bcap') {
      const cap = Number(arg);
      if (!arg || !Number.isInteger(cap) || cap < 1 || cap > 100) {
        await sendMessage(cfg.token, activeChatId, `Cap diario atual: <b>${paperConfig().maxTradesPerDay}</b> trades/dia\nUso: <code>/bcap 20</code> (inteiro entre 1 e 100)\n<i>Afeta Paper/Sinais e, por consequencia, as novas entradas do executor BloFin.</i>`);
        return;
      }
      const saved = updateBlofinRuntimeSettings({ maxTradesPerDay: cap });
      if (!saved.ok) {
        await sendMessage(cfg.token, activeChatId, `Configuracao invalida: ${escapeTelegramHtml(saved.reason)}`);
        return;
      }
      await sendMessage(cfg.token, activeChatId, `Salvo. Limite diario alterado para <b>${cap} trades/dia</b> (persistido).\n<i>Escopo: afeta o gate de Paper/Sinais e, por consequencia, o executor BloFin.</i>`);
      return;
    }
    if (commandToken === '/bguards') {
      const guardName = String(arg || '').trim().toLowerCase();
      const guardState = String(parts[2] || '').trim().toLowerCase();
      const guardMap = {
        lossbrake: { key: 'lossBrakeEnabled', label: 'Loss Brake' },
        sideprob: { key: 'sideProbationEnabled', label: 'Side Probation' },
        perfguard: { key: 'performanceGuardEnabled', label: 'Performance Guard' }
      };
      if (!guardName) {
        const pCfg = paperConfig();
        await sendMessage(cfg.token, activeChatId, [
          '<b>GUARDS DE RISCO (RUNTIME)</b>',
          `Loss Brake: <b>${pCfg.lossBrakeEnabled ? 'ON' : 'OFF'}</b>`,
          `Performance Guard: <b>${pCfg.performanceGuardEnabled ? 'ON' : 'OFF'}</b>`,
          `Side Probation: <b>${pCfg.sideProbationEnabled ? 'ON' : 'OFF'}</b>${pCfg.sideProbationEnabled && !pCfg.performanceGuardEnabled ? ' (requer Performance Guard ON)' : ''}`,
          '',
          '<i>Uso:</i>',
          '<code>/bguards lossbrake on|off</code>',
          '<code>/bguards sideprob on|off</code>',
          '<code>/bguards perfguard on|off</code>'
        ].join('\n'));
        return;
      }
      const targetGuard = guardMap[guardName];
      if (!targetGuard || !['on', 'off'].includes(guardState)) {
        await sendMessage(cfg.token, activeChatId, 'Uso: <code>/bguards lossbrake|sideprob|perfguard on|off</code>');
        return;
      }
      const enabled = guardState === 'on';
      const saved = updateBlofinRuntimeSettings({ [targetGuard.key]: enabled });
      if (!saved.ok) {
        await sendMessage(cfg.token, activeChatId, `Erro ao salvar guard: ${escapeTelegramHtml(saved.reason)}`);
        return;
      }
      const extraNote = (targetGuard.key === 'sideProbationEnabled' && enabled && !paperConfig().performanceGuardEnabled)
        ? '\n<i>Aviso: Side Probation so atua quando Performance Guard tambem estiver ON.</i>'
        : '';
      await sendMessage(cfg.token, activeChatId, `Salvo. <b>${targetGuard.label}</b>: <b>${enabled ? 'ON' : 'OFF'}</b> (persistido).${extraNote}`);
      return;
    }
    if (commandToken === '/grid') {
      const sub = String(arg || '').trim().toUpperCase();
      if (!sub || sub === 'STATUS' || sub === 'CONFIG') {
        await sendMessage(cfg.token, activeChatId, formatGridStatusText());
        return;
      }
      if (sub === 'ON' || sub === 'OFF') {
        const saved = setGridEnabled(sub === 'ON');
        if (!saved.ok) {
          await sendMessage(cfg.token, activeChatId, `Erro ao salvar grid: ${escapeTelegramHtml(saved.reason)}`);
          return;
        }
        await sendMessage(cfg.token, activeChatId, `Salvo. Sync do Futures Grid: <b>${sub}</b>.\n\n${formatGridStatusText()}`);
        return;
      }
      if (sub === 'STOPALL') {
        const results = await stopAllBlofinGrids('telegram_stopall');
        const totalCancelled = results.reduce((sum, r) => sum + (r.cancelled || 0), 0);
        await sendMessage(cfg.token, activeChatId, `Grid parado em <b>${results.length}</b> par(es). Ordens limite canceladas: <b>${totalCancelled}</b>.\n<i>Posicoes abertas nao foram fechadas automaticamente; confira /bpos.</i>`);
        return;
      }
      if (sub === 'STOP') {
        const sym = parts[2];
        if (!sym) {
          await sendMessage(cfg.token, activeChatId, 'Uso: <code>/grid stop SUI</code>');
          return;
        }
        const stopped = await stopBlofinGrid(sym, 'telegram_stop');
        if (!stopped.ok) {
          await sendMessage(cfg.token, activeChatId, `Nao foi possivel parar: ${escapeTelegramHtml(stopped.reason)}`);
          return;
        }
        await sendMessage(cfg.token, activeChatId, `Grid <b>${escapeTelegramHtml(stopped.instId)}</b> parado. Ordens canceladas: <b>${stopped.cancelled}</b>.\n<i>Se houver posicao aberta, confira /bpos ou feche com /bclose ${escapeTelegramHtml(stopped.instId)}.</i>`);
        return;
      }
      const overrides = {};
      if (parts[2] != null && Number.isFinite(Number(parts[2]))) overrides.marginUsdt = Number(parts[2]);
      if (parts[3] != null && Number.isFinite(Number(parts[3]))) overrides.leverage = Number(parts[3]);
      if (parts[4] != null && Number.isFinite(Number(parts[4]))) overrides.levels = Number(parts[4]);
      if (parts[5] != null && Number.isFinite(Number(parts[5]))) overrides.rangePct = Number(parts[5]);
      await sendMessage(cfg.token, activeChatId, `Montando Futures Grid em <b>${escapeTelegramHtml(sub)}</b>...`);
      const started = await startBlofinGrid(sub, overrides);
      if (!started.ok) {
        await sendMessage(cfg.token, activeChatId, `BLOQUEADO: ${escapeTelegramHtml(started.reason)}`);
        return;
      }
      const p = started.plan;
      await sendMessage(cfg.token, activeChatId, [
        `<b>FUTURES GRID ATIVADO (${started.mode})</b>`,
        `Par: <b>${escapeTelegramHtml(p.instId)}</b> · <b>${p.leverage}x isolated</b>`,
        `Faixa: <code>${p.lowerPrice} - ${p.upperPrice}</code> (+/-${p.rangePct}%, passo ~${p.stepPct}%)`,
        `Stop global fora da faixa: <code>${p.stopLow}</code> / <code>${p.stopHigh}</code>`,
        `Ordens enviadas: <b>${started.placedCount}/${started.totalOrders}</b>`,
        started.errors?.length ? `<i>Avisos: ${escapeTelegramHtml(started.errors.slice(0, 2).join(' | '))}</i>` : '',
        '<i>Use /grid para listar todos os pares ativos ou /grid stop ' + escapeTelegramHtml(sub) + ' para parar.</i>'
      ].filter(Boolean).join('\n'));
      return;
    }
    if (commandToken === '/fasttrader') {
      const sub = String(arg || '').trim().toLowerCase();
      const rt = getBlofinRuntimeSettings();
      const formatFt = c => [
        '<b>FAST TRADER (TIRO CURTO)</b>',
        `Status: <b>${c.fastTraderEnabled ? 'ON' : 'OFF'}</b>`,
        `Alvo liquido: <b>+${Number(c.fastTraderTargetNetPct).toFixed(2)}% NET</b>`,
        `Stop liquido: <b>-${Number(c.fastTraderStopNetPct).toFixed(2)}% NET</b>`,
        `Tempo maximo: <b>${c.fastTraderMaxMinutes} min</b>`,
        '',
        '<i>Quando ON, substitui os parametros do ELITE QUICK SCALP (persistido no Render).</i>',
        '<i>Comandos:</i> <code>/fasttrader on</code> · <code>/fasttrader off</code> · <code>/fasttrader set 0.90 0.65 20</code>'
      ].join('\n');
      if (!sub || sub === 'config') {
        await sendMessage(cfg.token, activeChatId, formatFt(rt));
        return;
      }
      if (sub === 'on' || sub === 'off') {
        const enabled = sub === 'on';
        const saved = updateBlofinRuntimeSettings({ fastTraderEnabled: enabled });
        if (!saved.ok) {
          await sendMessage(cfg.token, activeChatId, `Erro ao salvar Fast Trader: ${escapeTelegramHtml(saved.reason)}`);
          return;
        }
        await sendMessage(cfg.token, activeChatId, `Salvo. <b>Fast Trader: ${enabled ? 'ON' : 'OFF'}</b> (persistido).\n\n${formatFt(saved.value)}`);
        return;
      }
      if (sub === 'set') {
        const t = Number(parts[2]);
        const s = Number(parts[3]);
        const m = Number(parts[4]);
        const saved = updateBlofinRuntimeSettings({
          fastTraderTargetNetPct: t,
          fastTraderStopNetPct: s,
          fastTraderMaxMinutes: m
        });
        if (!saved.ok) {
          await sendMessage(cfg.token, activeChatId, `Uso: <code>/fasttrader set 0.90 0.65 20</code>\nErro: ${escapeTelegramHtml(saved.reason)}`);
          return;
        }
        await sendMessage(cfg.token, activeChatId, `Parametros Fast Trader atualizados e persistidos!\n\n${formatFt(saved.value)}`);
        return;
      }
      await sendMessage(cfg.token, activeChatId, 'Uso: <code>/fasttrader on</code>, <code>/fasttrader off</code>, <code>/fasttrader config</code> ou <code>/fasttrader set &lt;alvo%&gt; &lt;stop%&gt; &lt;min&gt;</code>');
      return;
    }
    if (commandToken === '/bdca') {
      const sub = String(arg || '').trim().toLowerCase();
      if (!sub || sub === 'config') {
        await sendMessage(cfg.token, activeChatId, formatDcaConfigText(getBlofinRuntimeSettings()));
        return;
      }
      if (sub === 'on' || sub === 'off') {
        const enabled = sub === 'on';
        const saved = updateBlofinRuntimeSettings({ dcaEnabled: enabled });
        if (!saved.ok) {
          await sendMessage(cfg.token, activeChatId, `Erro ao salvar DCA: ${escapeTelegramHtml(saved.reason)}`);
          return;
        }
        await sendMessage(cfg.token, activeChatId, `Salvo. DCA 3 lotes (40/30/30): <b>${enabled ? 'ON' : 'OFF'}</b> (persistido).\n\n${formatDcaConfigText(saved.value)}`);
        return;
      }
      await sendMessage(cfg.token, activeChatId, 'Uso: <code>/bdca on</code>, <code>/bdca off</code> ou <code>/bdca config</code>');
      return;
    }
    const n = Number(arg);
    if (!arg || !Number.isFinite(n)) {
      const usage = commandToken === '/leverage' ? 'Uso: /leverage 5 (inteiro de 1 a 50x)' : commandToken === '/margin' ? 'Uso: /margin 15 (de 1 a 10000 USDT)' : 'Uso: /maxpos 3 (inteiro de 1 a 20)';
      await sendMessage(cfg.token, activeChatId, usage);
      return;
    }
    const patch = commandToken === '/leverage' ? { leverage: n } : commandToken === '/margin' ? { marginUsdt: n } : { maxOpenPositions: n };
    const saved = updateBlofinRuntimeSettings(patch);
    if (!saved.ok) {
      await sendMessage(cfg.token, activeChatId, `Configuracao invalida: ${saved.reason}`);
      return;
    }
    const c = blofinConfig();
    const confirmation = commandToken === '/leverage' ? `Novas ordens BloFin usarao ${c.leverage}x de alavancagem.`
      : commandToken === '/margin' ? `Novas ordens BloFin usarao ${c.marginUsdt.toFixed(2)} USDT de margem.`
      : `Limite de posicoes simultaneas BloFin definido para ${c.maxOpenPositions}.`;
    await sendMessage(cfg.token, activeChatId, `Salvo. ${confirmation} Posicoes abertas nao serao alteradas. Use /config para conferir.`);
    return;
  }

  if (/^\/(?:ping|test)(?:\s|@|$)/i.test(text)) {
    const bCfg = blofinConfig();
    await sendMessage(
      cfg.token,
      activeChatId,
      `🏓 <b>PONG! Bot 100% ONLINE e Conectado!</b>\n\n` +
      `⚡ Telegram: Resposta instantânea OK\n` +
      `💼 BloFin Modo: <b>${bCfg.mode}</b> (${bCfg.hasCredentials ? '✅ Credenciais Configuradas' : '⚠️ Credenciais Ausentes'})\n` +
      `🕒 Horário Servidor: ${new Date().toISOString()}\n\n` +
      `<i>Envie /blofin para ver seu saldo ou /btest DOGE LONG para simular uma ordem demo na BloFin.</i>`
    );
  } else if (text.startsWith('/start')) {
    await sendMessage(
      cfg.token,
      activeChatId,
      '🤖 <b>Crypto Futures Scanner V1.12.5 RUNTIME CONTROLS</b>\n\n' +
      'Comandos:\n' +
      '/scan — varrer o próximo lote agora\n' +
      '/scheduler — ver rotação automática de 1 minuto\n' +
      '/status — ver configuração\n' +
      '/top — mostrar os melhores sinais atuais\n' +
      '/armed — Smart ARMED: pendentes + conversão + motivos de cancelamento\n' +
      '/ativos — alias de /armed (tracker legado desativado)\n' +
      '/resultados — últimos resultados acompanhados\n' +
      '/ia — últimas decisões do Analista IA\n' +
      '/debug — diagnóstico do último scan\n' +
      '/hold — analisar BTC ETH SOL LINK AVAX para HOLD\n' +
      '/hold BTC ETH SOL — analisar carteira personalizada\n' +
      '/holdhelp — ajuda do modo HOLD AI\n' +
      '/hyper — testar Hyperliquid Testnet\n' +
      '/hagent — verificar Agent/API Wallet\n' +
      '/harm — armar ordens assinadas TESTNET\n' +
      '/hdisarm — desarmar ordens assinadas\n' +
      '/htest BTC LONG — enviar teste assinado TESTNET\n' +
      '/hexec — status do executor Hyperliquid\n' +
      '/hexecs — histórico Hyperliquid\n' +
      '/paper — dashboard paper trading\n' +
      '/paperpos — posições paper abertas\n' +
      '/papertrades — últimos trades paper\n' +
      '/performance — estatísticas + guards LONG/SHORT/setup\n' +
      '/google — status Google Sheets/Drive\n' +
      '/googletest — testar sincronização Google\n' +
      '/paperpause — pausar novas entradas paper\n' +
      '/paperresume — reativar paper trading\n' +
      '/offlong /onlong — bloquear/liberar LONG\n' +
      '/offshort /onshort — bloquear/liberar SHORT\n' +
      '/mode /config - ver configuracoes BloFin\n' +
      '/demo depois /confirmdemo - trocar para DEMO\n' +
      '/real depois /confirmreal - solicitar modo REAL\n' +
      '/leverage 5 - definir alavancagem BloFin\n' +
      '/margin 15 - definir margem BloFin em USDT\n' +
      '/maxpos 3 - definir limite de posicoes BloFin\n' +
      '/bmode cross|isolated - alternar margem BloFin\n' +
      '/bcap 20 - limite diario de trades (Paper/Sinais + BloFin)\n' +
      '/bguards - status e toggle de lossbrake/sideprob/perfguard\n' +
      '/bdca on|off|config - DCA escalonado 3 lotes (40/30/30)\n' +
      '/fasttrader on|off|config - modo tiro curto (lucro rapido)\n' +
      '/grid SUI [margem] [alav] [niveis] [faixa%] - Futures Grid multi-par\n' +
      '/paperreset CONFIRM — zerar histórico/banca virtual\n' +
      '/kill — pausar e desarmar executor Hyperliquid\n' +
      '/resume — reativar executor Hyperliquid (continua desarmado)\n' +
      '/blofin — status, saldo e conexão BloFin (Demo/Real)\n' +
      '/bexecs — histórico de execuções BloFin (Cripto & Ações)\n' +
      '/bpos — posições abertas na BloFin\n' +
      '/btest BTC LONG — testar ordem demo na BloFin\n' +
      '/bclose BTC-USDT — fechar posição na BloFin'
    );
  } else if (text.startsWith('/scheduler')) {
    await sendMessage(
      cfg.token,
      activeChatId,
      scanSchedulerText()
    );
  } else if (text.startsWith('/status')) {
    await sendMessage(
      cfg.token,
      activeChatId,
      `✅ Online — V1.12.5 RUNTIME CONTROLS\n` +
      `⏱ Scan: ${cfg.intervalMin} min\n` +
      `🛡 Modo: CONFIDENCE GUARD V1.5.9\n` +
      `🤖 APPROVE exige confidence válida; ausente/0% vira WAIT\n` +
      `🔗 Gestão: PAPER é fonte única de TP/STOP · tracker legado DESATIVADO\n` +
      `🧠 Modo: DUAL AI V1.6.0\n` +
      `🟦 Gemini fallback: ${geminiFallbackConfigured() ? 'ATIVO' : 'SEM CHAVE'} · ${geminiFallbackModel()}\n` +
      `🚦 OpenRouter circuit: ${openRouterCircuitStatus().blocked ? `PAUSADO ~${openRouterCircuitStatus().remainingMin}m` : 'NORMAL'}\n` +
      `⏱ Scan automático: a cada ${cfg.intervalMin} min\n` +
      `������ Lote automático: ${cfg.scanBatchSize} moedas · pares /USDT\n` +
      `🔁 Universo: BTC/ETH/SOL prioritários + 30 moedas em rotação\n` +
      `⚡ Modo: SCALP 5m · alvo de duração 15min–3h\n` +
      `🧠 Smart Stop: estrutura 5m + 0.25 ATR · faixa 1.25–2.00 ATR\n` +
      `🎯 TPs-base: 0.90R / 1.40R / 2.10R · Net R/R continua >= 1.50\n` +
      `🪜 Stop Gain Runner: TP1→BE · TP2→TP1 · TP3→TP2 · TP4+ sobe por degraus\n` +
      `⏳ Adaptive Stale: revisão 60m · 2 checks · 2/3 deteriorações · hard 90m · timeout 2h\n` +
      `🧠 Performance Guard: lado/setup ruim pausa 90m · qualidade geral sobe score/IA\n` +
      `🎯 V1.9.6: Quick Entry Quality · Pullback trigger 4/5+ · Breakout anti-exhaustion · Quick Economics Guard próprio\n` +
      `🟠 ARMED: ${confirmedEntryManager.size()} · IA não é chamada novamente enquanto aguarda confirmação\n` +
      `📊 Confirmação: próximo 5m deve fechar além do candle gatilho · vol >= ${cfg.confirmedEntryMinVolumeRatio.toFixed(2)}x · retomada x${cfg.confirmedEntryVolumeResumeMultiplier.toFixed(2)}\n` +
      `🧯 Exaustão: 4H vira peso de score · distância 1H controlada · sem sequência impulsiva extrema\n` +
      `⚖️ Perfil: BALANCED ACTIVE · qualidade antes de quantidade\n` +
      `⭐ Score mínimo para sinal: ${cfg.minScore}\n` +
      `⚖️ Direction Balance: ATIVO · LONG/SHORT simétricos\n` +
      `↔️ Edge direcional mínimo: ${cfg.minDirectionEdge} pontos\n` +
      `🕐 Confirmação 1H: ${cfg.require1hConfirmation ? 'OBRIGATÓRIA' : 'FLEXÍVEL'}\n` +
      `🚦 Momentum: ${cfg.requireMomentumBundle ? `${cfg.momentumMinConfirmations}/3 confirmações · Vol/MACD/OI` : 'flexível'}\n` +
      `↩️ Entrada A: PULLBACK · 4H+1H+15m · trigger V2 → ARMED → confirmação no próximo 5m\n` +
      `🚀 Entrada B: BREAKOUT FORTE · score ${cfg.breakoutMinScore}+ · vol ${cfg.breakoutMinVolumeRatio.toFixed(2)}x+ · edge ${cfg.breakoutMinDirectionEdge}+\n` +
      `📈 OI contextual: analisado no momentum; não bloqueia sozinho\n` +
      `🛑 Anti-chase/reteste: ${cfg.antiChaseEnabled ? 'ATIVO' : 'INATIVO'}\n` +
      `₿ Regime BTC 1H+4H: ${cfg.btcRegimeGuardEnabled ? 'ATIVO' : 'INATIVO'}\n` +
      `₿ Contexto BTC: ajuste simétrico em alts · cache máx 10 min\n` +
      `🤖 Confiança mínima para liberar sinal/PAPER: ${cfg.aiMinConfidence}%\n` +
      `🧠 Máx. candidatos IA por scan: ${cfg.aiMaxCandidates}\n` +
      `👀 Pré-candidato IA: ${cfg.preCandidateMinScore}–${cfg.minScore - 1}\n` +
      `💵 Volume mínimo 24h: ${Math.round(cfg.minVolume / 1e6)}M\n` +
      `📊 Volume base: ${cfg.minVolumeRatio.toFixed(2)}x · Pullback trigger ${cfg.pullbackMinVolumeRatio.toFixed(2)}x · Breakout ${cfg.breakoutMinVolumeRatio.toFixed(2)}x\n` +
      `🚫 Piso absoluto de volume: ${cfg.hardMinVolumeRatio.toFixed(2)}x\n` +
      `📈 OI para confirmar: +${cfg.minOiPct.toFixed(2)}%\n` +
      `🛡 Bloqueio OI: abaixo de ${cfg.oiRejectPct.toFixed(2)}%\n` +
      `⚡ Exceção: score ${cfg.exceptionScore}+ e volume ${cfg.exceptionVolumeRatio.toFixed(2)}x+\n` +
      `🧊 Cooldown: ${cfg.cooldownMin} min\n` +
      `📡 Dados: Coinalyze\n` +
      `🕯 Candles: SOMENTE FECHADOS\n` +
      `🧠 HOLD AI: ATIVO · padrão ${defaultHoldBases().join('/')} · máx ${holdConfig().maxAssets} ativos\n` +
      `📅 HOLD: 4H timing · 1D tendência · 1W contexto · cache ${holdConfig().cacheMin}m\n` +
      `🤖 IA: ${aiEnabledNow() ? 'ATIVA' : 'INATIVA'}\n` +
      `🧠 Modelo: ${aiEnabledNow() ? aiModel() : '—'}\n` +
      `✅ Confiança mínima IA: ${cfg.aiMinConfidence}%\n` +
      `🆓 IA grátis: ${aiBudgetStats().used}/${aiBudgetStats().limit} requests hoje\n` +
      `✅ IA concluídas: ${aiBudgetStats().completed} · ⚠️ falhas: ${aiBudgetStats().failed}\n` +
      `🧠 Modelo principal: ${aiModel()}\n` +
      `🛟 Rescue IA: ${aiRescueEnabled() ? 'ATIVO' : 'INATIVO'} · requests extras ${aiBudgetStats().rescueCalls}\n` +
      `🧱 AI Efficiency: ${cfg.aiEfficiencyGuardEnabled ? 'ATIVO' : 'INATIVO'} · hard reject ${cfg.aiHardRejectDistanceAtr.toFixed(2)} ATR · watch técnica ${technicalWatchlist.size}\n` +
      `🛟 Modelo rescue: ${aiRescueEnabled() ? aiRescueModel() : '—'}\n` +
      `🧰 Tool calling principal: ${aiToolCallingEnabled() ? 'ATIVO (roteamento flexível)' : 'INATIVO'}\n` +
      `🧠 Reasoning explícito: ${aiReasoningMode()}\n` +
      `🧯 Rescue: JSON object sem tool calling\n` +
      `📏 Saída máxima: ${aiPrimaryMaxTokens()} tokens · rescue ${aiRescueMaxTokens()}\n` +
      `⚡ IA adaptativa: ${cfg.aiPriorityEnabled ? 'ATIVA' : 'INATIVA'}\n` +
      `🔁 Failover OpenRouter: ATIVO (modelo rápido → router free)\n` +
      `🚀 SUPER SCALP: score ${cfg.aiSuperScalpScore}+ · vol ${cfg.aiSuperScalpVolumeRatio.toFixed(2)}x+ · OI +${cfg.aiSuperScalpOiPct.toFixed(2)}%+ · gap ${cfg.aiSuperScalpGapMin} min\n` +
      `⚡ SCALP FORTE: score ${cfg.aiPriorityScore}+ · vol ${cfg.aiPriorityVolumeRatio.toFixed(2)}x+ · OI +${cfg.aiPriorityOiPct.toFixed(2)}%+ · gap ${cfg.aiPriorityGapMin} min\n` +
      `⚡ Chamadas rápidas hoje: ${aiBudgetStats().priorityUsed}/${aiBudgetStats().priorityLimit}\n` +
      `⏳ IA normal: 1 chamada nova / mínimo ${cfg.aiMinGapMin} min\n` +
      `♻️ Cache: normal ${cfg.aiCacheMin}m · forte ${cfg.aiPriorityCacheMin}m · super ${cfg.aiSuperScalpCacheMin}m\n` +
      `🔄 Recheck WAIT: ${cfg.aiWaitRecheckEnabled ? 'ATIVO' : 'INATIVO'} · novo candle + melhora · gap ${cfg.aiWaitRecheckGapMin} min\n` +
      `🧷 WAIT padrão: ${cfg.aiWaitRecheckMinConfidence}%+\n` +
      `🧷 WAIT condicional: ${cfg.aiWaitConditionalMinConfidence}–${cfg.aiWaitRecheckMinConfidence - 1}% se score ${cfg.aiWaitConditionalScore}+ · vol ${cfg.aiWaitConditionalVolumeRatio.toFixed(2)}x+ · OI +${cfg.aiWaitConditionalOiPct.toFixed(2)}%+\n` +
      `👀 WATCH ativo: ${cfg.aiWatchRecheckMinConfidence}%+\n` +
      `🔄 Rechecks hoje: ${aiBudgetStats().waitRecheckUsed}/${aiBudgetStats().waitRecheckLimit} · máx ${cfg.aiWaitRecheckMaxAttempts} por setup\n` +
      `⏳ WAIT/WATCH em observação: ${aiWaitWatchlist.size}\n` +
      `🟠 Pendente de IA: ${pendingAiCandidate ? `${pendingAiCandidate.symbol} ${pendingAiCandidate.side}` : 'nenhum'}\n` +
      `🟠 Confirmed Entry ARMED: ${confirmedEntryManager.size()} setup(s)\n` +
      `📡 Tracker legado: DESATIVADO\n` +
      `📚 Resultados registrados: ${resultHistory.length}\n` +
      `🟣 Hyperliquid: ${hyperConfig().enabled ? 'ATIVO' : 'INATIVO'} · TESTNET\n` +
      `🧾 Signed testnet ENV: ${hyperConfig().signedTestnetEnabled ? 'HABILITADO' : 'DESABILITADO'}\n` +
      `🛡 Runtime arm: ${hyperSignedArmed ? 'ARMADO' : 'DESARMADO'}\n` +
      `🔒 Mainnet: NÃO IMPLEMENTADA\n` +
      `⏸ Executor pausado: ${hyperExecutionPaused ? 'SIM' : 'NÃO'}\n` +
      `🧪 Paper trading: ${paperConfig().enabled ? 'ATIVO' : 'INATIVO'} · banca ${paperStateInfo().equity.toFixed(2)} USDC\n` +
      `📌 Paper posições: ${paperStateInfo().openPositions} · fechados ${paperStateInfo().closedTrades}`
    );
  } else if (
    text.startsWith('/armed') ||
    text.startsWith('/ativos')
  ) {
    await sendMessage(
      cfg.token,
      activeChatId,
      confirmedEntryManager.statusText()
    );
  } else if (text.startsWith('/resultados')) {
    await sendMessage(cfg.token, activeChatId, resultsText());
  } else if (text.startsWith('/ia')) {
    await sendMessage(cfg.token, activeChatId, aiHistoryText());
  } else if (text.startsWith('/debug')) {
    await sendMessage(cfg.token, activeChatId, lastScanDebugText());
  } else if (text.startsWith('/holdhelp')) {
    await sendMessage(cfg.token, activeChatId, holdHelpText());
  } else if (text.startsWith('/hold') || plainHoldCommand) {
    const holdBases = parseHoldBases(text);
    await sendMessage(
      cfg.token,
      activeChatId,
      `🧠 <b>HOLD AI analisando...</b>\n${holdBases.join(' · ')}\n\n` +
      `Buscando 4H, 1D e 1W + zonas de compra. Nenhuma ordem será aberta.`
    );
    try {
      const holdResult = await analyzeHoldPortfolio(holdBases);
      const holdMessages = formatHoldMessages(holdResult);
      for (const holdMessage of holdMessages) {
        await sendMessage(cfg.token, activeChatId, holdMessage);
      }
    } catch (error) {
      console.error('[hold]', error);
      await sendMessage(
        cfg.token,
        activeChatId,
        `⚠️ HOLD AI falhou: ${String(error?.message || error).replace(/[<>&]/g, '').slice(0, 500)}`
      );
    }
  } else if (text.startsWith('/paperreset')) {
    const parts = text.trim().split(/\s+/);

    if (String(parts[1] || '').toUpperCase() !== 'CONFIRM') {
      await sendMessage(
        cfg.token,
        activeChatId,
        '⚠️ Para zerar banca virtual, posições e histórico use exatamente:\n/paperreset CONFIRM'
      );
    } else {
      paperReset();

      await sendMessage(
        cfg.token,
        activeChatId,
        `♻️ Paper trading resetado.\nBanca virtual: ${paperConfig().startingBalance.toFixed(2)} USDC`
      );
    }
  } else if (text.startsWith('/googletest')) {
    const result =
      await googleSyncEvent(
        'TEST',
        {
          message: 'Teste manual solicitado pelo Telegram',
          phase: 'MANUAL_TEST',
          paper: paperStateInfo()
        }
      );

    await sendMessage(
      cfg.token,
      activeChatId,
      result.ok
        ? '✅ Google Sync respondeu OK. Confira Events/Dashboard no Google Sheets.'
        : `❌ Google Sync não confirmou: ${result.reason || result.error || 'erro desconhecido'}`
    );
  } else if (text.startsWith('/google')) {
    await sendMessage(
      cfg.token,
      activeChatId,
      googleSyncStatusText()
    );
  } else if (['/offlong', '/onlong', '/offshort', '/onshort'].includes(text.trim().split(/\s+/)[0].toLowerCase())) {
    const command = text.trim().split(/\s+/)[0].toLowerCase();
    const side = command.endsWith('long') ? 'LONG' : 'SHORT';
    const enabled = command.startsWith('/on');
    const directions = paperSetDirection(side, enabled);
    await sendMessage(
      cfg.token,
      activeChatId,
      `Direcao ${side}: ${enabled ? 'LIBERADA' : 'BLOQUEADA'} para novas entradas.\\n` +
      `LONG: ${directions.longEnabled ? 'ON' : 'OFF'} � SHORT: ${directions.shortEnabled ? 'ON' : 'OFF'}\\n` +
      `Posicoes ja abertas continuam sendo gerenciadas normalmente.`
    );
  } else if (text.startsWith('/paperpause')) {
    paperPause();

    await sendMessage(
      cfg.token,
      activeChatId,
      '⏸ Paper trading pausado para NOVAS entradas. Posições já abertas continuam sendo gerenciadas até STOP/TP.'
    );
  } else if (text.startsWith('/paperresume')) {
    paperResume();

    await sendMessage(
      cfg.token,
      activeChatId,
      '▶️ Paper trading reativado.'
    );
  } else if (
    text.startsWith('/performance') ||
    text.startsWith('/perf')
  ) {
    await sendMessage(
      cfg.token,
      activeChatId,
      paperPerformanceText()
    );
  } else if (text.startsWith('/papertrades')) {
    await sendMessage(
      cfg.token,
      activeChatId,
      paperTradesText()
    );
  } else if (text.startsWith('/paperpos')) {
    await sendMessage(
      cfg.token,
      activeChatId,
      paperPositionsText()
    );
  } else if (text.startsWith('/paper')) {
    await sendMessage(
      cfg.token,
      activeChatId,
      paperStatusText() +
      `

🟠 Confirmed Entry ARMED: ${confirmedEntryManager.size()} setup(s)`
    );
  } else if (text.startsWith('/hyper')) {
    await sendMessage(
      cfg.token,
      activeChatId,
      '🟣 Testando conexão com Hyperliquid Testnet...'
    );

    const pub =
      await testHyperliquidConnectivity();

    const account =
      await testHyperliquidAccount();

    const sample = pub.sample
      ? `BTC ${pub.sample.BTC ?? '—'} · ETH ${pub.sample.ETH ?? '—'} · SOL ${pub.sample.SOL ?? '—'}`
      : '—';

    const accountLine = account.skipped
      ? `👛 Conta: ${account.message}`
      : account.ok
        ? `👛 Conta: ✅ OK · valor ${account.accountValue ?? '—'} USDC · ` +
          `withdrawable ${account.withdrawable ?? '—'} · posições ${account.positions}`
        : `👛 Conta: ❌ ${account.message}`;

    await sendMessage(
      cfg.token,
      activeChatId,
      `🟣 <b>Hyperliquid Testnet</b>\n\n` +
      `${pub.ok ? '✅' : '❌'} API pública: ${pub.message}\n` +
      `HTTP: ${pub.status ?? '—'} · latência ${pub.latencyMs ?? '—'}ms\n` +
      `Mercados com mid: ${pub.midsCount ?? 0}\n` +
      `Amostra: ${sample}\n\n` +
      `${accountLine}\n\n` +
      `🧾 Signed testnet ENV: ${hyperConfig().signedTestnetEnabled ? 'HABILITADO' : 'DESABILITADO'}\n` +
      `🛡 Runtime: ${hyperSignedArmed ? 'ARMADO' : 'DESARMADO'}`
    );
  } else if (text.startsWith('/hagent')) {
    const agent =
      await getHyperAgentStatus();

    let expiry = '—';

    if (agent.validUntil) {
      try {
        expiry =
          new Date(agent.validUntil).toISOString();
      } catch {
        expiry = String(agent.validUntil);
      }
    }

    await sendMessage(
      cfg.token,
      activeChatId,
      `🔑 <b>Hyperliquid Agent/API Wallet</b>\n\n` +
      `Agent key: ${agent.configuradas ? '✅ configurada' : '❌ não configurada'}\n` +
      `Agent address: <code>${agent.address || '—'}</code>\n` +
      `Master pública: ${agent.masterConfigured ? '✅ configurada' : '❌ não configurada'}\n` +
      `Aprovação testnet: ${agent.approved ? '✅ ATIVA' : '❌ NÃO ATIVA'}\n` +
      `Nome: ${agent.name || '—'}\n` +
      `Validade: ${expiry}\n\n` +
      `${agent.message}\n\n` +
      `<i>Nunca envie a private key pelo Telegram ou chat.</i>`
    );
  } else if (text.startsWith('/hdisarm')) {
    hyperSignedArmed = false;

    await sendMessage(
      cfg.token,
      activeChatId,
      '🟢 Executor Hyperliquid DESARMADO. O scanner continua ativo e novas execuções ficam em DRY-RUN.'
    );
  } else if (text.startsWith('/harm')) {
    const cfgHyper =
      hyperConfig();

    if (!cfgHyper.signedTestnetEnabled) {
      hyperSignedArmed = false;

      await sendMessage(
        cfg.token,
        activeChatId,
        '🔒 Não foi possível armar. Configure HYPERLIQUID_TESTNET_SIGNED_ENABLED=true no Environment do Render.'
      );
    } else {
      const agent =
        await getHyperAgentStatus();

      const account =
        await testHyperliquidAccount();

      if (!agent.approved) {
        hyperSignedArmed = false;

        await sendMessage(
          cfg.token,
          activeChatId,
          `❌ Agent não aprovada/ativa.\n` +
          `Agent address: <code>${agent.address || '—'}</code>\n` +
          `${agent.message}`
        );
      } else if (!account.ok) {
        hyperSignedArmed = false;

        await sendMessage(
          cfg.token,
          activeChatId,
          `❌ Conta testnet não está pronta: ${account.message}`
        );
      } else if (Number(account.accountValue || 0) <= 0) {
        hyperSignedArmed = false;

        await sendMessage(
          cfg.token,
          activeChatId,
          '❌ Conta Hyperliquid Testnet está sem saldo/equity. Deposite/obtenha fundos testnet antes de armar.'
        );
      } else {
        hyperExecutionPaused = false;
        hyperSignedArmed = true;

        await sendMessage(
          cfg.token,
          activeChatId,
          `🔴 <b>HYPERLIQUID TESTNET ARMADO</b>\n\n` +
          `Agent: <code>${agent.address}</code>\n` +
          `Equity testnet: ${account.accountValue} USDC\n` +
          `Máx posições: ${cfgHyper.maxOpenPositions}\n` +
          `Notional alvo: ~${Math.max(cfgHyper.marginUsdc * cfgHyper.leverage, cfgHyper.minNotionalUsdc).toFixed(2)} USDC\n\n` +
          `<b>Somente TESTNET.</b> Mainnet não existe nesta versão.\n` +
          `Use /hdisarm ou /kill para bloquear novas ordens.`
        );
      }
    }
  } else if (text.startsWith('/htest')) {
    const parts =
      text.trim().split(/\s+/);

    const coin =
      String(parts[1] || 'BTC').toUpperCase();

    const side =
      String(parts[2] || 'LONG').toUpperCase();

    if (!['LONG', 'SHORT'].includes(side)) {
      await sendMessage(
        cfg.token,
        activeChatId,
        'Uso: /htest BTC LONG  ou  /htest ETH SHORT'
      );
    } else if (!hyperSignedArmed) {
      await sendMessage(
        cfg.token,
        activeChatId,
        '🛡 Executor está DESARMADO. Primeiro use /harm.'
      );
    } else {
      await sendMessage(
        cfg.token,
        activeChatId,
        `🧾 Enviando ordem TESTNET assinada para ${coin}-PERP ${side}...`
      );

      try {
        const result =
          await placeManualSignedTestnet({
            coin,
            side
          });

        hyperExecutionHistory.unshift({
          ...result,
          mode: 'SIGNED_TESTNET_MANUAL',
          aiConfidence: 0,
          score: 0
        });

        if (hyperExecutionHistory.length > 50) {
          hyperExecutionHistory.length = 50;
        }

        await sendMessage(
          cfg.token,
          activeChatId,
          `✅ <b>ORDEM TESTNET ENVIADA</b>\n` +
          `${result.side === 'LONG' ? '🟢' : '🔴'} ${result.coin}-PERP ${result.side}\n` +
          `📦 Notional: ${Number(result.notionalUsdc).toFixed(2)} USDC\n` +
          `⚙️ ${result.leverage}x\n` +
          `📐 Qty: ${result.quantity}\n` +
          `💰 IOC: ${result.entryLimit}\n` +
          `🛑 STOP: ${result.stop}\n` +
          `🎯 TP: ${result.tp}\n` +
          `${result.resultSummary?.oid ? `🆔 OID: ${result.resultSummary.oid}\n` : ''}` +
          `Resposta: ${result.resultSummary?.status || 'ok'}\n\n` +
          `<i>TESTNET — sem dinheiro real.</i>`
        );
      } catch (error) {
        await sendMessage(
          cfg.token,
          activeChatId,
          `❌ Falha na ordem TESTNET:\n${String(error.message || error).slice(0, 1200)}`
        );
      }
    }
  } else if (text.startsWith('/hexecs')) {
    await sendMessage(
      cfg.token,
      activeChatId,
      hyperExecutionHistoryText()
    );
  } else if (text.startsWith('/hexec')) {
    await sendMessage(
      cfg.token,
      activeChatId,
      hyperStatusText({
        paused: hyperExecutionPaused,
        signedArmed: hyperSignedArmed,
        totalExecutions:
          hyperExecutionHistory.length
      })
    );
  } else if (text.startsWith('/kill')) {
    hyperExecutionPaused = true;
    hyperSignedArmed = false;

    await sendMessage(
      cfg.token,
      activeChatId,
      '⛔ Executor Hyperliquid pausado e DESARMADO. Scanner e IA continuam funcionando.'
    );
  } else if (text.startsWith('/resume')) {
    hyperExecutionPaused = false;
    hyperSignedArmed = false;

    await sendMessage(
      cfg.token,
      activeChatId,
      '✅ Executor reativado, mas continua DESARMADO. Use /harm apenas quando quiser habilitar ordens TESTNET assinadas.'
    );
  } else if (/^\/blofin(?:\s|@|$)/i.test(text)) {
    const msgText = await blofinStatusText();
    await sendMessage(cfg.token, activeChatId, msgText);
  } else if (/^\/bexecs(?:\s|@|$)/i.test(text)) {
    await sendMessage(cfg.token, activeChatId, blofinExecutionHistoryText());
  } else if (/^\/bpos(?:\s|@|$)/i.test(text)) {
    const msgText = await blofinPositionsText();
    await sendMessage(cfg.token, activeChatId, msgText);
  } else if (/^\/btest(?:\s|@|$)/i.test(text)) {
    await handleBlofinManualTest(text, activeChatId);
  } else if (/^\/bclose(?:\s|@|$)/i.test(text)) {
    await handleBlofinClose(text, activeChatId);
  } else if (text.startsWith('/scan') || text.startsWith('/top')) {
    if (!scanning) {
      await sendMessage(
        cfg.token,
        activeChatId,
        '🔎 Analisando mercado de Futuros...'
      );
    }
    await doScan({ forceReply: true });
  } else if (text.startsWith('/')) {
    await sendMessage(
      cfg.token,
      activeChatId,
      `❓ <b>Comando não reconhecido:</b> <code>${text}</code>\n\n` +
      'Envie /start para ver a lista de comandos ou /blofin para o status da BloFin.'
    );
  }
}

async function pollingLoop() {
  if (!cfg.token) {
    console.error('[telegram] AVISO: BOT_TOKEN não está configurado. Polling inativo.');
    return;
  }

  console.log(`[telegram] Iniciando Telegram Polling... Token: ${String(cfg.token).slice(0, 7)}...`);
  try {
    const delRes = await deleteWebhook(cfg.token);
    if (delRes?.ok) {
      console.log('[telegram] Webhooks anteriores limpos com sucesso. Polling exclusivo ativo.');
    }
  } catch (e) {
    console.warn('[telegram] Aviso ao verificar/limpar webhook:', e?.message || e);
  }

  console.log('[telegram] ✅ Bot online e escutando mensagens no Telegram!');

  while (true) {
    try {
      const data = await getUpdates(cfg.token, updateOffset, 25);

      for (const u of data.result || []) {
        updateOffset = u.update_id + 1;
        const msg = u.message || u.edited_message || u.channel_post;
        if (msg) {
          try {
            await handleMessage(msg);
          } catch (mErr) {
            console.error('[telegram] Erro ao processar mensagem individual:', mErr?.message || mErr);
          }
        }
      }
    } catch (e) {
      const errMsg = String(e?.message || e);
      console.error('[telegram]', errMsg);

      if (errMsg.includes('409')) {
        console.warn('[telegram] Conflito 409 detectado (outra instância ativa ou webhook antigo). Tentando limpar webhook e aguardando 5s...');
        try { await deleteWebhook(cfg.token); } catch {}
      }

      const waitMs = errMsg.includes('409') ? 5000 : 2500;
      await new Promise(r => setTimeout(r, waitMs));
    }
  }
}

http.createServer(async (req, res) => {
  const urlPath = String(req?.url || "/").split("?")[0];
  if (urlPath === "/cron-scan" || urlPath === "/scan-now") {
    if (!scanning) {
      try {
        await doScan({ automatic: true });
      } catch (err) {
        console.error("[cron-scan]", err?.message || err);
      }
    }
  } else if (!scanning && (!lastScanReport?.at || Date.now() - lastScanReport.at > 65000)) {
    doScan({ automatic: true }).catch(console.error);
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({
    ok: true,
    service: 'crypto-futures-scanner',
    version: '1.12.5-runtime-controls',
    scanning,
    activeSignals: 0,
    legacyTrackerEnabled: false,
    confirmedEntryEnabled: cfg.confirmedEntryEnabled,
    confirmedEntryArmed: confirmedEntryManager.size(),
    results: resultHistory.length,
    aiEnabled: aiEnabledNow(),
    aiModel: aiEnabledNow() ? aiModel() : null,
    aiHistory: aiHistory.length,
    aiAttemptedToday: aiCallsToday,
    aiCompletedToday,
    aiFailedToday,
    aiRescueCallsToday,
    aiRescueEnabled: aiRescueEnabled(),
    aiToolCalling: aiToolCallingEnabled(),
    aiReasoningMode: aiReasoningMode(),
    aiPrimaryMaxTokens: aiPrimaryMaxTokens(),
    aiRescueMaxTokens: aiRescueMaxTokens(),
    aiWaitRecheckEnabled: cfg.aiWaitRecheckEnabled,
    aiWaitRecheckToday: aiWaitRecheckCallsToday,
    aiWaitWatching: aiWaitWatchlist.size,
    aiEfficiencyGuardEnabled:
      cfg.aiEfficiencyGuardEnabled,
    aiTechnicalWatching:
      technicalWatchlist.size,
    aiHardRejectDistanceAtr:
      cfg.aiHardRejectDistanceAtr,
    aiWaitStandardMinConfidence: cfg.aiWaitRecheckMinConfidence,
    aiWaitConditionalMinConfidence: cfg.aiWaitConditionalMinConfidence,
    aiWaitConditionalScore: cfg.aiWaitConditionalScore,
    aiWaitConditionalVolumeRatio: cfg.aiWaitConditionalVolumeRatio,
    aiWaitConditionalOiPct: cfg.aiWaitConditionalOiPct,
    aiWatchRecheckMinConfidence: cfg.aiWatchRecheckMinConfidence,
    hyperliquidEnabled: hyperConfig().enabled,
    hyperliquidMode: hyperConfig().mode,
    hyperliquidPaused: hyperExecutionPaused,
    hyperliquidSignedEnvEnabled: hyperConfig().signedTestnetEnabled,
    hyperliquidSignedArmed: hyperSignedArmed,
    hyperliquidExecutions: hyperExecutionHistory.length,
    hyperliquidMainnetUnlocked: false,
    paperTrading: paperStateInfo(),
    googleSync: {
      enabled: googleSyncConfig().enabled,
      configuradas: googleSyncConfig().configuradas,
      stats: googleSyncStats()
    },
    holdAI: {
      enabled: true,
      defaultAssets: defaultHoldBases(),
      maxAssets: holdConfig().maxAssets,
      cacheMinutes: holdConfig().cacheMin
    },
    pendingAI: pendingAiCandidate
      ? `${pendingAiCandidate.symbol}:${pendingAiCandidate.side}`
      : null,
    lastScanAt: lastScanReport?.at ? new Date(lastScanReport.at).toISOString() : null,
    lastScanFinalSignals: lastScanReport?.finalSignals ?? null,
    time: new Date().toISOString()
  }));
}).listen(cfg.port, () => console.log(`HTTP :${cfg.port}`));

console.log('Crypto Futures Scanner V1.12.5 RUNTIME CONTROLS pronto ✅');

// Em rolling deploy o processo antigo do Render pode permanecer vivo por
// alguns segundos. Um pequeno atraso evita duas instâncias consumindo a
// cota da Coinalyze ao mesmo tempo logo após o deploy.
const startupScanDelaySec = Math.max(
  5,
  Number(process.env.SCAN_START_DELAY_SECONDS || 30)
);

console.log(
  `[startup] primeiro scan automático em ${startupScanDelaySec}s`
);

setTimeout(
  () =>
    doScan({ automatic: true })
      .catch(console.error),
  startupScanDelaySec * 1000
);

setInterval(
  () =>
    doScan({ automatic: true })
      .catch(console.error),
  cfg.intervalMin * 60_000
);
pollingLoop();
