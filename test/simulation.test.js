import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateCrashPoints,
  runEvaluation,
  simulateCappedRecoveryStrategy,
  simulateFlatStrategy,
} from '../src/simulation.js';

test('crash-point generation is deterministic and stays at or above 1x', () => {
  const a = generateCrashPoints({ rounds: 1000, seed: 12345, houseEdge: 0.01 });
  const b = generateCrashPoints({ rounds: 1000, seed: 12345, houseEdge: 0.01 });
  const c = generateCrashPoints({ rounds: 1000, seed: 54321, houseEdge: 0.01 });

  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.equal(a.every(value => value >= 1), true);
});

test('flat simulation reports wins, losses, stake, PnL and drawdown correctly', () => {
  const result = simulateFlatStrategy({
    outcomes: [2, 1, 3],
    baseBet: 10,
    cashOutAt: 2,
    startingBankroll: 1000,
  });

  assert.equal(result.bets, 3);
  assert.equal(result.wins, 2);
  assert.equal(result.losses, 1);
  assert.equal(result.totalStaked, 30);
  assert.equal(result.netPnl, 10);
  assert.equal(result.endingBankroll, 1010);
  assert.equal(result.maxDrawdown, 10);
  assert.equal(result.longestLossStreak, 1);
  assert.equal(result.busted, false);
});

test('capped-recovery stops escalating after its consecutive-loss limit', () => {
  const result = simulateCappedRecoveryStrategy({
    outcomes: [1, 1, 1, 3],
    baseBet: 10,
    multiplier: 2,
    maxBet: 1000,
    maxConsecutiveLosses: 3,
    cashOutAt: 2,
    startingBankroll: 1000,
  });

  // Stakes: 10, 20, 40, then the cap resets the next stake to 10.
  assert.equal(result.totalStaked, 80);
  assert.equal(result.wins, 1);
  assert.equal(result.losses, 3);
  assert.equal(result.longestLossStreak, 3);
  assert.equal(result.maxStake, 40);
  assert.equal(result.netPnl, -60);
  assert.equal(result.endingBankroll, 940);
});

test('simulation stops before a bet it cannot cover and marks the bust', () => {
  const result = simulateFlatStrategy({
    outcomes: [1, 1],
    baseBet: 10,
    cashOutAt: 2,
    startingBankroll: 15,
  });

  assert.equal(result.bets, 1);
  assert.equal(result.busted, true);
  assert.equal(result.bustRound, 2);
  assert.equal(result.endingBankroll, 5);
});

test('evaluation uses one fixed dataset for both baseline and strategy', () => {
  const result = runEvaluation({
    rounds: 500,
    seed: 7,
    houseEdge: 0.01,
    startingBankroll: 100000,
    cashOutAt: 2,
    baseBet: 100,
    multiplier: 2,
    maxBet: 5000,
    maxConsecutiveLosses: 3,
  });

  assert.equal(result.meta.rounds, 500);
  assert.equal(result.meta.seed, 7);
  assert.equal(result.meta.stakeMode, 'local-simulation');
  assert.equal(result.meta.networkAccess, false);
  assert.equal(result.baseline.datasetRounds, 500);
  assert.equal(result.strategy.datasetRounds, 500);
  assert.equal(result.baseline.params.cashOutAt, result.strategy.params.cashOutAt);
  assert.equal(result.baseline.params.baseBet, result.strategy.params.baseBet);
  assert.equal(
    result.comparison.netPnlDelta,
    result.strategy.netPnl - result.baseline.netPnl,
  );
});
