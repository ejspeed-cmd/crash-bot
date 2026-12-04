import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import WebSocket from 'ws';
import { BotController } from '../src/bot.js';
import { CrashSocket } from '../src/socket.js';

function openFakeSocket() {
  const frames = [];
  return {
    frames,
    ws: {
      readyState: WebSocket.OPEN,
      send: frame => frames.push(frame),
    },
  };
}

test('zero-stake socket mode refuses a positive live bet and sends no frame', () => {
  const fake = openFakeSocket();
  const socket = new CrashSocket({
    cookie: 'not-a-real-cookie',
    zeroStakeOnly: true,
  });

  socket.ws = fake.ws;
  socket.roundPhase = 'betting';
  socket.currentGameId = 42;

  const placed = socket.placeBet({ amount: 100, cashOutMultiplier: 2 });

  assert.equal(placed, false);
  assert.equal(fake.frames.length, 0);
});

test('zero-stake socket mode also refuses a zero-amount placement attempt', () => {
  const fake = openFakeSocket();
  const socket = new CrashSocket({
    cookie: 'not-a-real-cookie',
    zeroStakeOnly: true,
  });

  socket.ws = fake.ws;
  socket.roundPhase = 'betting';
  socket.currentGameId = 42;

  const placed = socket.placeBet({ amount: 0, cashOutMultiplier: 2 });

  assert.equal(placed, false);
  assert.equal(fake.frames.length, 0);
});

test('normal socket mode still sends a bet when not in zero-stake mode', () => {
  const fake = openFakeSocket();
  const socket = new CrashSocket({ cookie: 'not-a-real-cookie' });

  socket.ws = fake.ws;
  socket.roundPhase = 'betting';
  socket.currentGameId = 42;

  const placed = socket.placeBet({ amount: 100, cashOutMultiplier: 2 });

  assert.equal(placed, true);
  assert.equal(fake.frames.length, 1);
});

test('BotController blocks strategy placement before it reaches the socket in zero-stake mode', () => {
  const bot = new BotController({
    strategy: 'capped-recovery',
    zeroStakeOnly: true,
  });

  let socketCalls = 0;
  bot.socket = {
    gameId: 42,
    placeBet() {
      socketCalls += 1;
      return true;
    },
  };

  bot._placeGenBet();
  bot._placeBalanceBet();

  assert.equal(bot.zeroStakeOnly, true);
  assert.equal(socketCalls, 0);
  assert.equal(bot._buildSocket().zeroStakeOnly, true);
});

test('BotController accepts string zero-stake configuration without weakening the guard', () => {
  const bot = new BotController({ zeroStakeOnly: 'true' });
  assert.equal(bot.zeroStakeOnly, true);

  const disabled = new BotController({ zeroStakeOnly: 'false' });
  assert.equal(disabled.zeroStakeOnly, false);
});

test('simulation module has no auth, socket, HTTP, or fetch path', async () => {
  const source = await readFile(
    new URL('../src/simulation.js', import.meta.url),
    'utf8',
  );

  assert.doesNotMatch(source, /from\s+['"](?:\.\/auth|\.\/socket|node:http|node:https|ws)['"]/);
  assert.doesNotMatch(source, /\bfetch\s*\(/);
});
