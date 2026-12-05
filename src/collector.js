import fs   from 'fs';
import path from 'path';

const DATA_DIR  = path.resolve('./data');
const DATA_FILE = path.join(DATA_DIR, 'rounds.jsonl');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

export function recordRound({ gameId, rate, endTs, duration }) {
  const d   = new Date(endTs);
  const row = {
    gameId,
    rate,
    ts:       endTs,
    duration, // ms the round was flying (st → ed)
    hour:     d.getHours(),
    minute:   d.getMinutes(),
    dow:      d.getDay(),   // 0=Sun … 6=Sat
    date:     d.toISOString().slice(0, 10),
  };
  fs.appendFileSync(DATA_FILE, JSON.stringify(row) + '\n');
}

export function stats() {
  if (!fs.existsSync(DATA_FILE)) return { rounds: 0, size: '0 B' };
  const lines = fs.readFileSync(DATA_FILE, 'utf8').trim().split('\n').filter(Boolean);
  const bytes = fs.statSync(DATA_FILE).size;
  const kb    = (bytes / 1024).toFixed(1);
  const mb    = (bytes / 1024 / 1024).toFixed(2);
  return {
    rounds: lines.length,
    size:   bytes < 1024 * 100 ? `${kb} KB` : `${mb} MB`,
  };
}
