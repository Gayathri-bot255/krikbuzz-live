/**
 * The brief's realtime test, runnable against any deployment:
 *   npm run test:live -- https://your-app.example.com
 * Opens 50 sockets, checks every ball reaches every client within 1 s, then
 * drops one client and checks its replay.
 */
import { WebSocket } from 'ws';

const base = (process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
const CLIENTS = 50;
const SECONDS = Number(process.argv[3] ?? 20);
const wsUrl = (since: number) => `${base.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`;
const lastSeq = async () => ((await (await fetch(`${base}/api/matches`)).json()) as any).matches.find((m: any) => m.id === 'demo').lastSeq as number;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const since = await lastSeq();
const got: Map<number, number>[] = [];
const order: number[][] = [];
const sockets = await Promise.all(Array.from({ length: CLIENTS }, (_, i) => new Promise<WebSocket>((resolve, reject) => {
  const ws = new WebSocket(wsUrl(since));
  got[i] = new Map();
  order[i] = [];
  ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'ball') { got[i].set(m.seq, performance.now()); order[i].push(m.seq); } });
  ws.on('open', () => resolve(ws));
  ws.on('error', reject);
})));
await sleep(1500);
const from = await lastSeq();
console.log(`${CLIENTS} clients connected to ${base}. Watching for ${SECONDS}s...`);
await sleep(SECONDS * 1000);
const to = Math.min(...got.map((g) => Math.max(...g.keys())));

let worst = 0; let missing = 0;
const spreads: number[] = []; const firsts: number[] = [];
for (let seq = from + 1; seq <= to; seq++) {
  const times = got.map((g) => g.get(seq));
  missing += times.filter((t) => t === undefined).length;
  const seen = times.filter((t): t is number => t !== undefined);
  firsts.push(Math.min(...seen));
  spreads.push(Math.max(...seen) - Math.min(...seen));
  worst = Math.max(worst, spreads.at(-1)!);
}
const gaps = firsts.slice(1).map((t, i) => t - firsts[i]);
const ordered = order.every((o) => o.every((s, i) => i === 0 || s === o[i - 1] + 1));

// Reconnect: drop, miss about 3 balls, come back with the last seq.
const cut = order[0].at(-1)!;
sockets[0].close();
await sleep(8000);
const now = await lastSeq();
const back: any[] = [];
const ws = new WebSocket(wsUrl(cut));
ws.on('message', (raw) => back.push(JSON.parse(String(raw))));
await sleep(3500);
const replay = back.filter((m) => m.type === 'ball').map((m) => m.seq as number);
const replayOk = replay[0] === cut + 1 && replay.every((s, i) => s === cut + 1 + i) && replay.at(-1)! >= now;

const checks: [string, boolean, string][] = [
  ['Every ball reached every client', missing === 0, `${to - from} balls x ${CLIENTS} clients, ${missing} missing`],
  ['Within 1 second of the first client', worst < 1000, `worst ${worst.toFixed(1)} ms`],
  ['In order, no repeats', ordered, ''],
  ['A ball at least every 3 seconds', Math.max(...gaps) <= 3000, `longest gap ${(Math.max(...gaps) / 1000).toFixed(2)} s`],
  ['Reconnect replays missed balls first', replayOk, `missed ${now - cut}, got ${replay.length} from seq ${cut + 1}`],
];
for (const [name, ok, note] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
[...sockets, ws].forEach((s) => s.terminate());
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
