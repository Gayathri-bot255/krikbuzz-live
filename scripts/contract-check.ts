/**
 * Checks every item of the brief's contract against a running site:
 *   npm run test:contract -- https://your-app.example.com
 * Reads the reviewer logins from .env. It signs up one throwaway fan, makes one prediction,
 * bowls one extra ball and sends one harmless chat message.
 */
import 'dotenv/config';
import { WebSocket } from 'ws';

const base = (process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name: string, ok: boolean, note = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };
const demo = async () => (await call('GET', '/api/matches')).body.matches.find((m: any) => m.id === 'demo');

const health = await call('GET', '/api/health');
check('Health is exactly {"status":"ok"}', JSON.stringify(health.body) === '{"status":"ok"}');

// Accounts and roles
const id = `check-${Date.now()}`;
const account = { email: `${id}@example.com`, password: `pw-${id}`, name: 'Contract check' };
const signup = await call('POST', '/api/auth/signup', { ...account, role: 'admin' });
check('Sign-up gives { token, user }, and never an admin', !!signup.body?.token && signup.body.user?.role === 'fan', `${signup.status}`);
const login = await call('POST', '/api/auth/login', { email: account.email, password: account.password });
check('Login gives { token, user }', !!login.body?.token && !!login.body.user);
check('Wrong password is refused', (await call('POST', '/api/auth/login', { email: account.email, password: 'wrong-one' })).status === 401);
const fan: string = login.body.token;
const admin = (await call('POST', '/api/auth/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD })).body?.token as string;
const sim = '/api/matches/demo/simulate';
const simulated = [await call('POST', sim, {}), await call('POST', sim, {}, fan), await call('POST', sim, {}, admin)].map((r) => r.status);
check('Simulate is admin only', simulated[0] === 401 && simulated[1] === 403 && simulated[2] === 200, `no token ${simulated[0]}, fan ${simulated[1]}, admin ${simulated[2]}`);

// Matches: fixtures, toss, captains, squads
const { matches } = (await call('GET', '/api/matches')).body;
const states = ['live', 'upcoming', 'completed'].map((s) => `${matches.filter((m: any) => m.status === s).length} ${s}`).join(', ');
check('Several matches, with demo live', matches.some((m: any) => m.id === 'demo' && m.status === 'live') && matches.filter((m: any) => m.status === 'live').length > 1 && matches.some((m: any) => m.status === 'upcoming'), states);
check('Toss with decision on every live match, captains on all', matches.every((m: any) => m.teams.every((t: any) => t.captain) && (m.status !== 'live' || (m.toss?.winner && /bat|bowl/.test(m.toss.decision)))));
const squads = (await Promise.all(matches.map((m: any) => call('GET', `/api/matches/${m.id}`)))).map((r) => r.body.squads.reduce((n: number, s: any) => n + s.players.filter((p: any) => p.name).length, 0));
check('26 named players in every match', squads.every((n) => n === 26));

// Balls and the scoreboard, worked out again from nothing but the stored balls
const m = await demo();
const all = (await call('GET', '/api/matches/demo/balls?since=0')).body.balls as any[];
check('Balls after since, in order, no gaps', all.every((b, i) => b.type === 'ball' && (i === 0 || b.seq === all[i - 1].seq + 1)), `${all.length} balls`);
const cut = all.at(-4).seq;
check('since is exclusive', (await call('GET', `/api/matches/demo/balls?since=${cut}`)).body.balls[0].seq === cut + 1);
let wrong = 0; let key = ''; let runs = 0; let wickets = 0; let legal = 0;
// A server that has just started has only one game, stored from its first ball.
const firstWhole = all[0].seq === 1 ? 0 : all.findIndex((b, i) => i > 0 && b.game !== all[i - 1].game);
for (const b of all.slice(firstWhole)) {
  if (key !== `${b.game}.${b.innings}`) { key = `${b.game}.${b.innings}`; runs = wickets = legal = 0; }
  runs += b.runs; if (b.wicket) wickets++; if (b.legal) legal++;
  if (b.score.runs !== runs || b.score.wickets !== wickets || b.score.overs !== `${Math.floor(legal / 6)}.${legal % 6}`) wrong++;
}
check('Runs, wickets and overs right on every ball (legal balls only)', firstWhole >= 0 && wrong === 0, `${all.length - firstWhole} balls added up again`);

// WebSocket: replay first, then live balls and chat
const seen: any[] = [];
const since = (await demo()).lastSeq - 10;
const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`);
ws.on('message', (raw) => seen.push(JSON.parse(String(raw))));
await new Promise((ok, no) => { ws.on('open', ok); ws.on('error', no); });

// Predictions
const next = m.nextOver && (await demo()).nextOver;
if (next) {
  const path = '/api/matches/demo/predictions';
  const mine = { innings: next.innings, over: next.over, bucket: '6-10' };
  check('Prediction needs a login', (await call('POST', path, mine)).status === 401);
  check('A bucket outside the three is refused', (await call('POST', path, { ...mine, bucket: '7-9' }, fan)).status === 400);
  const first = await call('POST', path, mine, fan);
  check('Prediction is accepted', first.status === 201, `innings ${next.innings}, over ${next.over}`);
  check('A second one for the same over is refused', (await call('POST', path, { ...mine, bucket: '0-5' }, fan)).status === 409);
  if (next.over > 1) check('An over already started is locked', (await call('POST', path, { ...mine, over: next.over - 1 }, fan)).status === 409);
  let scored: any;
  for (let i = 0; i < 25 && !scored; i++) {
    await sleep(2500);
    scored = (await call('GET', `${path}/me`, undefined, fan)).body.predictions.find((p: any) => p.over === next.over && p.innings === next.innings && p.points !== null && p.points !== undefined);
  }
  const overRuns = seen.filter((b) => b.type === 'over_result' && b.over === next.over && b.innings === next.innings)[0]?.runs;
  check('Scored after the over: 10 for the right bucket, 3 for the next one', !!scored && overRuns !== undefined && scored.points === (overRuns >= 6 && overRuns <= 10 ? 10 : 3), `the over made ${overRuns}, points ${scored?.points}`);
  const board = (await call('GET', '/api/matches/demo/leaderboard')).body.leaderboard;
  check('Leaderboard answers, and is sent live', Array.isArray(board) && seen.some((x) => x.type === 'leaderboard'), `${board?.length} fans`);
} else console.log('SKIP  Predictions: no over open right now, run again');

// Chat
const chat = '/api/matches/demo/chat';
const sent = performance.now();
const hello = await call('POST', chat, { text: 'Good luck to both teams!' }, fan);
while (!seen.some((x) => x.type === 'chat' && x.message.id === hello.body?.message?.id) && performance.now() - sent < 4000) await sleep(20);
check('Chat arrives over the socket', seen.some((x) => x.type === 'chat' && x.message.id === hello.body?.message?.id), `${Math.round(performance.now() - sent)} ms with moderation`);
const abuse: number[] = [];
for (let i = 0; i < 5; i++) abuse.push((await call('POST', chat, { text: 'you are an idiot' }, fan)).status);
check('Abuse gets 422, the 6th message in 10 seconds gets 429', abuse.slice(0, 4).every((s) => s === 422) && abuse[4] === 429, abuse.join(' '));

// Ask
const asked = await Promise.all(['Who is the top scorer?', 'What is the score?', 'Who will win the next World Cup?', 'What did the captain eat for lunch?'].map((question) => call('POST', '/api/matches/demo/ask', { question })));
check('Ask answers from match data', asked.slice(0, 2).every((r) => r.status === 200 && r.body.answerable), asked[0].body.answer);
check('Ask refuses what the data cannot answer', asked.slice(2).every((r) => r.status === 200 && r.body.answerable === false && typeof r.body.answer === 'string'));

const balls = seen.filter((x) => x.type === 'ball').map((b) => b.seq);
check('Socket replayed missed balls first, then live, in order', balls[0] === since + 1 && balls.every((s, i) => s === since + 1 + i), `${balls.length} balls from ${since + 1}`);
const lines = seen.filter((x) => x.type === 'commentary');
check('Commentary follows the balls', lines.length > 0, `${lines.filter((l) => l.source === 'ai').length} of ${lines.length} written by AI`);
ws.terminate();
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
