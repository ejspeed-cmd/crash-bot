import test from 'node:test';
import assert from 'node:assert/strict';
import { assertLiveBettingEnabled } from '../src/safety.js';

test('live betting is disabled when mode is omitted', () => {
  assert.throws(() => assertLiveBettingEnabled(), /Live betting is disabled/);
});

test('demo mode cannot authorize the live betting socket', () => {
  assert.throws(
    () => assertLiveBettingEnabled({ mode: 'demo', allowLiveBets: false }),
    /Live betting is disabled/
  );
});

test('live mode alone is insufficient without the second opt-in', () => {
  assert.throws(
    () => assertLiveBettingEnabled({ mode: 'live', allowLiveBets: false }),
    /Live betting is disabled/
  );
});

test('only explicit live mode plus explicit opt-in passes the guard', () => {
  assert.doesNotThrow(
    () => assertLiveBettingEnabled({ mode: 'live', allowLiveBets: true })
  );
});
