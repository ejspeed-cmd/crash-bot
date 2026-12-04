/**
 * Reproducible, local-only crash-game strategy evaluation.
 *
 * Nothing in this module imports auth, HTTP, or socket code. Bets are virtual
 * units used for arithmetic only; no real-money bet can be placed here.
 *
 * Outcome model (documented assumption): crash multipliers are independent.
 * For house edge h, P(crash >= x) = (1 - h) / x for x > 1, and the remaining
 * probability mass lands on an instant 1.00x crash. At any fixed cash-out
 * target this gives an expected return of 1 - h per unit staked.
 */

import { CappedRecoveryStrategy } from './strategy.js';

export const SIMULATION_DEFAULTS = Object.freeze({
  rounds:               100000,
  seed:                 20261204,
  houseEdge:            0.01,
  startingBankroll:     1000000,
  cashOutAt:            2.0,
  baseBet:              100,
  multiplier:           2,
  maxBet:               50000,
  maxConsecutiveLosses: 3,
});

/** Small deterministic PRNG so every report can be regenerated exactly. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function nextRandom() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateCrashPoints({
  rounds = SIMULATION_DEFAULTS.rounds,
  seed = SIMULATION_DEFAULTS.seed,
  houseEdge = SIMULATION_DEFAULTS.houseEdge,
} = {}) {
  if (!Number.isInteger(rounds) || rounds < 1) {
    throw new Error('rounds must be a positive integer');
  }
  if (!Number.isFinite(seed)) throw new Error('seed must be a number');
  if (!Number.isFinite(houseEdge) || houseEdge < 0 || houseEdge >= 1) {
    throw new Error('houseEdge must be in [0, 1)');
  }

  const random = mulberry32(seed);
  const outcomes = new Array(rounds);

  for (let i = 0; i < rounds; i++) {
    // (0, 1] avoids division by zero and keeps the instant-crash mass intact.
    const u = 1 - random();
    outcomes[i] = Math.max(1, (1 - houseEdge) / u);
  }

  return outcomes;
}

function emptyResult(name, params, outcomes, startingBankroll) {
  return {
    name,
    params,
    datasetRounds:  outcomes.length,
    startingBankroll,
    bets:           0,
    wins:           0,
    losses:         0,
    skippedRounds:  0,
    winRate:        0,
    totalStaked:    0,
    netPnl:         0,
    roi:            0,
    endingBankroll: startingBankroll,
    maxDrawdown:    0,
    maxDrawdownPct: 0,
    longestLossStreak: 0,
    longestWinStreak:  0,
    maxStake:       0,
    averageStake:   0,
    busted:         false,
    bustRound:      null,
  };
}

function runSimulation({
  name,
  params,
  outcomes,
  startingBankroll,
  cashOutAt,
  getInitialAmount,
  nextAmount,
}) {
  const result = emptyResult(name, params, outcomes, startingBankroll);

  let bankroll        = startingBankroll;
  let peak            = startingBankroll;
  let maxDrawdown     = 0;
  let maxDrawdownPct  = 0;
  let currentLosses   = 0;
  let currentWins     = 0;
  let amount          = getInitialAmount();

  for (let i = 0; i < outcomes.length; i++) {
    if (!(amount > 0)) {
      result.skippedRounds += 1;
      amount = nextAmount(false);
      continue;
    }

    if (amount > bankroll) {
      result.busted    = true;
      result.bustRound = i + 1;
      break;
    }

    const won  = outcomes[i] >= cashOutAt;
    const stake = amount;

    result.bets += 1;
    result.totalStaked += stake;
    result.maxStake = Math.max(result.maxStake, stake);

    if (won) {
      const pnl = stake * (cashOutAt - 1);
      bankroll += pnl;
      result.netPnl += pnl;
      result.wins += 1;
      currentWins += 1;
      currentLosses = 0;
      result.longestWinStreak = Math.max(result.longestWinStreak, currentWins);
    } else {
      bankroll -= stake;
      result.netPnl -= stake;
      result.losses += 1;
      currentLosses += 1;
      currentWins = 0;
      result.longestLossStreak = Math.max(result.longestLossStreak, currentLosses);
    }

    peak = Math.max(peak, bankroll);
    const drawdown = peak - bankroll;
    if (drawdown > maxDrawdown) {
      maxDrawdown = drawdown;
      maxDrawdownPct = peak > 0 ? drawdown / peak : 0;
    }

    amount = nextAmount(won);
  }

  result.endingBankroll  = bankroll;
  result.netPnl          = bankroll - startingBankroll;
  result.winRate         = result.bets ? result.wins / result.bets : 0;
  result.roi             = result.totalStaked ? result.netPnl / result.totalStaked : 0;
  result.maxDrawdown     = maxDrawdown;
  result.maxDrawdownPct  = maxDrawdownPct;
  result.averageStake    = result.bets ? result.totalStaked / result.bets : 0;

  return result;
}

export function simulateFlatStrategy({
  outcomes,
  baseBet,
  cashOutAt,
  startingBankroll,
}) {
  return runSimulation({
    name: 'flat-fixed',
    params: { baseBet, cashOutAt },
    outcomes,
    startingBankroll,
    cashOutAt,
    getInitialAmount: () => baseBet,
    nextAmount:       () => baseBet,
  });
}

export function simulateCappedRecoveryStrategy({
  outcomes,
  baseBet,
  multiplier,
  maxBet,
  maxConsecutiveLosses,
  cashOutAt,
  startingBankroll,
}) {
  const strategy = new CappedRecoveryStrategy({
    baseBet,
    multiplier,
    maxBet,
    maxConsecutiveLosses,
  });

  return runSimulation({
    name: 'capped-recovery',
    params: {
      baseBet,
      multiplier,
      maxBet,
      maxConsecutiveLosses,
      cashOutAt,
    },
    outcomes,
    startingBankroll,
    cashOutAt,
    getInitialAmount: () => strategy.computeBet(),
    nextAmount:       (won) => strategy.nextBet(won),
  });
}

export function runEvaluation(options = {}) {
  const config = { ...SIMULATION_DEFAULTS, ...options };

  if (!Number.isFinite(config.cashOutAt) || config.cashOutAt <= 1) {
    throw new Error('cashOutAt must be greater than 1');
  }

  const outcomes = generateCrashPoints({
    rounds:    config.rounds,
    seed:      config.seed,
    houseEdge: config.houseEdge,
  });

  const baseline = simulateFlatStrategy({
    outcomes,
    baseBet:          config.baseBet,
    cashOutAt:        config.cashOutAt,
    startingBankroll: config.startingBankroll,
  });

  const strategy = simulateCappedRecoveryStrategy({
    outcomes,
    baseBet:              config.baseBet,
    multiplier:           config.multiplier,
    maxBet:               config.maxBet,
    maxConsecutiveLosses: config.maxConsecutiveLosses,
    cashOutAt:            config.cashOutAt,
    startingBankroll:     config.startingBankroll,
  });

  return {
    meta: {
      seed:         config.seed,
      rounds:       config.rounds,
      houseEdge:    config.houseEdge,
      cashOutAt:    config.cashOutAt,
      startingBankroll: config.startingBankroll,
      stakeMode:    'local-simulation',
      networkAccess: false,
      generator:    'mulberry32 + independent crash distribution',
    },
    parameters: {
      baseBet:              config.baseBet,
      multiplier:           config.multiplier,
      maxBet:               config.maxBet,
      maxConsecutiveLosses: config.maxConsecutiveLosses,
    },
    baseline,
    strategy,
    comparison: {
      netPnlDelta:      strategy.netPnl - baseline.netPnl,
      roiDelta:         strategy.roi - baseline.roi,
      maxDrawdownDelta: strategy.maxDrawdown - baseline.maxDrawdown,
      totalStakedDelta: strategy.totalStaked - baseline.totalStaked,
    },
  };
}

function pct(n) {
  return `${(n * 100).toFixed(2)}%`;
}

function money(n) {
  return `NGN ${n.toFixed(2)}`;
}

export function renderMarkdownReport(result) {
  const { meta, parameters, baseline, strategy, comparison } = result;
  const rows = [
    ['Rounds in fixed dataset', baseline.datasetRounds, baseline.datasetRounds],
    ['Bets placed', baseline.bets, strategy.bets],
    ['Wins', baseline.wins, strategy.wins],
    ['Losses', baseline.losses, strategy.losses],
    ['Win rate', pct(baseline.winRate), pct(strategy.winRate)],
    ['Total staked', money(baseline.totalStaked), money(strategy.totalStaked)],
    ['Average stake', money(baseline.averageStake), money(strategy.averageStake)],
    ['Largest stake', money(baseline.maxStake), money(strategy.maxStake)],
    ['Net PnL', money(baseline.netPnl), money(strategy.netPnl)],
    ['ROI on amount staked', pct(baseline.roi), pct(strategy.roi)],
    ['Ending virtual bankroll', money(baseline.endingBankroll), money(strategy.endingBankroll)],
    ['Max drawdown', money(baseline.maxDrawdown), money(strategy.maxDrawdown)],
    ['Max drawdown %', pct(baseline.maxDrawdownPct), pct(strategy.maxDrawdownPct)],
    ['Longest losing streak', baseline.longestLossStreak, strategy.longestLossStreak],
    ['Longest winning streak', baseline.longestWinStreak, strategy.longestWinStreak],
    ['Busted before dataset end', baseline.busted ? `yes (round ${baseline.bustRound})` : 'no',
      strategy.busted ? `yes (round ${strategy.bustRound})` : 'no'],
  ];

  return [
    '# Capped-recovery strategy evaluation',
    '',
    '> Generated by `npm run simulate`. All stakes are virtual simulation units;',
    '> no network connection, account, or real-money wager is used.',
    '',
    '## Reproducibility',
    '',
    `- Seed: \`${meta.seed}\``,
    `- Fixed dataset size: ${meta.rounds} rounds`,
    `- Assumed house edge: ${pct(meta.houseEdge)}`,
    `- Cash-out target: ${meta.cashOutAt.toFixed(2)}x`,
    `- Starting virtual bankroll: ${money(meta.startingBankroll)}`,
    `- Outcome generator: ${meta.generator}`,
    '',
    '## Strategy parameters',
    '',
    `- Strategy: capped-recovery`,
    `- Base bet: ${money(parameters.baseBet)}`,
    `- Loss multiplier: ${parameters.multiplier}x`,
    `- Maximum bet cap: ${money(parameters.maxBet)}`,
    `- Consecutive-loss cap before reset: ${parameters.maxConsecutiveLosses}`,
    '',
    '## Baseline',
    '',
    `Flat-fixed staking with the same ${money(parameters.baseBet)} base bet and the same ` +
      `${meta.cashOutAt.toFixed(2)}x cash-out target. Only the loss progression differs.`,
    '',
    '## Results',
    '',
    `| Metric | Baseline (flat-fixed) | Strategy (capped-recovery) |`,
    `|---|---:|---:|`,
    ...rows.map(([metric, a, b]) => `| ${metric} | ${a} | ${b} |`),
    '',
    '## Comparison',
    '',
    `- Net PnL difference (strategy - baseline): ${money(comparison.netPnlDelta)}`,
    `- ROI difference: ${pct(comparison.roiDelta)}`,
    `- Total staked difference: ${money(comparison.totalStakedDelta)}`,
    `- Max drawdown difference: ${money(comparison.maxDrawdownDelta)}`,
    '',
    '## Limitations',
    '',
    '- This is a single deterministic sample, not proof of a long-run edge.',
    '- Crash outcomes are modelled as independent, so no staking pattern can',
    '  change the underlying expected value. The assumed 1% house edge makes',
    '  the expected return negative before variance.',
    '- The model does not include site-specific round timing, bet limits,',
    '  currency conversion, or human/API errors.',
    '- Recovery staking can increase total exposure and drawdown even when the',
    '  loss-run cap is active.',
    '- The strategy is not enabled by default. Do not treat any result here as',
    '  a guarantee of profit or low risk.',
    '',
  ].join('\n');
}
