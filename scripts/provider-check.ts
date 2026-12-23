/**
 * Checks the RapidAPI key and that real answers still have the shape this app reads:
 *   npm run test:provider
 * Uses 6 requests at most, counted in the same budget as the server's. Prints no key.
 */
import { config } from '../server/config.ts';
import { CricbuzzClient } from '../server/cricbuzz/client.ts';
import { readCards, readList, readLive, readPage, readSquads } from '../server/cricbuzz/read.ts';
import { openDb } from '../server/db.ts';

if (!config.cricbuzz.key) { console.log('RAPIDAPI_KEY is not set in .env, so nothing was sent.'); process.exit(1); }
const db = await openDb();
const api = new CricbuzzClient(db);
let failed = 0;
const check = (name: string, ok: boolean, note = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };
try {
  const list = readList(await api.get('/matches/v1/recent', 'live'));
  check('Match list', list.length > 0, `${list.length} matches: ${['live', 'upcoming', 'completed'].map((s) => `${list.filter((m) => m.state === s).length} ${s}`).join(', ')}`);
  const m = list.find((x) => x.id.startsWith('c-') && x.state === 'live') ?? list.find((x) => x.id.startsWith('c-') && x.scores.length);
  if (!m) console.log('No T20 or ODI with a score is listed, so the rest was not checked.');
  else {
    const path = `/mcenter/v1/${m.id.slice(2)}`;
    console.log(`Using ${m.name} (${m.state})`);
    const raw = await api.get(`${path}/comm`, 'live');
    const live = readLive(raw, m);
    let page = readPage(raw);
    // After a match the newest pages are interviews.
    for (let i = 0; i < 2 && !page.deliveries.length && page.before !== null; i++) page = readPage(await api.get(`${path}/comm`, 'live', { iid: live.innings.at(-1)?.innings ?? 1, tms: page.before }));
    const { deliveries } = page;
    check('Live score', live.innings.length > 0, live.innings.map((i) => `${i.team} ${i.runs}/${i.wickets}`).join(', '));
    check('Ball by ball', deliveries.length > 0, `${deliveries.length} balls, ${deliveries.filter((d) => !d.sure).length} with wording not known yet`);
    const cards = readCards(await api.get(`${path}/scard`, 'live'), m.teams);
    check('Scorecard', cards.length > 0 && cards.every((c) => c.batting.length > 0), `${cards.length} innings`);
    const squads = readSquads(await api.get(`${path}/teams`, 'live'));
    check('Squads', squads.length === 2, squads.map((s) => `${s.team} ${s.players.length}`).join(', '));
  }
} catch (e) { check('The service answered', false, (e as Error).message); }
const u = await api.usage();
console.log(`Requests: ${u.today} of ${u.dailyBudget} today, ${u.last31Days} of ${u.monthlyBudget} in 31 days${u.planRemaining === null ? '' : `, ${u.planRemaining} left on the plan`}.`);
await db.close();
process.exit(failed ? 1 : 0);
