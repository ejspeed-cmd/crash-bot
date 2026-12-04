import test from 'node:test';
import assert from 'node:assert/strict';
import { createStrategy, CappedRecoveryStrategy } from '../src/strategy.js';

test('capped-recovery starts at the base bet and resets after a winning round', () => {
  const strategy = new CappedRecoveryStrategy({
    baseBet: 100,
    multiplier: 2,
    maxBet: 5000,
    maxConsecutiveLosses: 3,
  });

  assert.equal(strategy.computeBet(), 100);
  assert.equal(strategy.nextBet(false), 200);
  assert.equal(strategy.nextBet(true), 100);
  assert.equal(strategy.consecutiveLosses, 0);
});

test('capped-recovery escalates on losses and resets when the loss-run cap is reached', () => {
  const strategy = new CappedRecoveryStrategy({
    baseBet: 100,
    multiplier: 2,
    maxBet: 5000,
    maxConsecutiveLosses: 3,
  });

  assert.equal(strategy.nextBet(false), 200);
  assert.equal(strategy.nextBet(false), 400);
  // Third consecutive loss reaches the cap: next round goes back to base.
  assert.equal(strategy.nextBet(false), 100);
  assert.equal(strategy.consecutiveLosses, 0);
  assert.equal(strategy.nextBet(false), 200);
});

test('capped-recovery never exceeds maxBet', () => {
  const strategy = new CappedRecoveryStrategy({
    baseBet: 100,
    multiplier: 10,
    maxBet: 300,
    maxConsecutiveLosses: 5,
  });

  assert.equal(strategy.nextBet(false), 300);
  assert.equal(strategy.nextBet(false), 300);
  assert.equal(strategy.computeBet(), 300);
});

test('capped-recovery reset clears progression state', () => {
  const strategy = new CappedRecoveryStrategy({
    baseBet: 50,
    multiplier: 2,
    maxBet: 1000,
    maxConsecutiveLosses: 4,
  });

  strategy.nextBet(false);
  strategy.nextBet(false);
  strategy.reset();

  assert.equal(strategy.computeBet(), 50);
  assert.equal(strategy.consecutiveLosses, 0);
});

test('capped-recovery rejects invalid configuration', () => {
  assert.throws(() => new CappedRecoveryStrategy({ baseBet: 0 }), /baseBet/);
  assert.throws(() => new CappedRecoveryStrategy({ baseBet: 100, multiplier: 0.5 }), /multiplier/);
  assert.throws(() => new CappedRecoveryStrategy({ baseBet: 100, maxBet: 0 }), /maxBet/);
  assert.throws(
    () => new CappedRecoveryStrategy({ baseBet: 100, maxConsecutiveLosses: 1.5 }),
    /maxConsecutiveLosses/,
  );
});

test('createStrategy wires capped-recovery into the shared strategy interface', () => {
  const strategy = createStrategy({
    type: 'capped-recovery',
    baseBet: 100,
    multiplier: 2,
    maxBet: 5000,
    maxConsecutiveLosses: 2,
  });

  assert.equal(strategy.computeBet(), 100);
  assert.equal(strategy.nextBet(false), 200);
  assert.equal(strategy.nextBet(false), 100);
  strategy.reset();
  assert.equal(strategy.computeBet(), 100);
});
