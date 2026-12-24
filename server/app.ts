import { createServer, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { ask, pickGame, toHindi } from './ai/ask.ts';
import { Commentator, dataLine } from './ai/commentary.ts';
import { llmAvailable, llmProviders } from './ai/llm.ts';
import { moderate } from './ai/moderation.ts';
import { summarise, summaryFromData } from './ai/summary.ts';
import { Auth } from './auth.ts';
import { createBus, createFallbackBus, createPgBus } from './bus.ts';
import { config } from './config.ts';
import { CricbuzzClient, type Settings } from './cricbuzz/client.ts';
import { RealFeed, combine } from './cricbuzz/feed.ts';
import type { Db } from './db.ts';
import { FORCEABLE } from './engine.ts';
import { HttpError } from './errors.ts';
import { Hub } from './hub.ts';
import { Push } from './push.ts';
import { RealScores } from './real.ts';
import { RateLimiter } from './ratelimit.ts';
import { keepAlive } from './serverless.ts';
import { Simulator } from './simulator.ts';
import { Store, isRealId } from './store.ts';
import { OVERS_PER_INNINGS, bucketFor } from '../shared/cricket.ts';
import { BUCKETS, REACTIONS, type Ball, type MatchInfo } from '../shared/types.ts';

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.').max(200));
const Signup = z.object({ email, password: z.string().min(6, 'Use at least 6 characters for the password.').max(200), name: z.string().trim().min(1, 'Enter your name.').max(40) });
const Login = z.object({ email, password: z.string().min(1, 'Enter your password.').max(200) });
const Predict = z.object({ innings: z.union([z.literal(1), z.literal(2)]), over: z.int().min(1).max(OVERS_PER_INNINGS), bucket: z.enum(BUCKETS) });
const Chat = z.object({ text: z.string().trim().min(1, 'Write a message first.').max(280, 'Keep messages under 280 characters.') });
const Ask = z.object({ question: z.string().trim().min(1, 'Ask a question first.').max(300, 'Keep questions under 300 characters.'), game: z.int().min(1).optional(), language: z.enum(['en', 'hi']).default('en') });
const React = z.object({ kind: z.enum(REACTIONS) });
const Simulate = z.object({ event: z.enum(FORCEABLE).default('auto'), balls: z.int().min(1).max(6).default(1) });
const Subscription = z.object({ endpoint: z.url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body ?? {});
  if (r.success) return r.data;
  const [issue] = r.error.issues;
  throw new HttpError(400, 'invalid_input', issue.path.length && /^Invalid/.test(issue.message) ? `${issue.path.join('.')}: ${issue.message}` : issue.message);
}

export interface Running { server: Server; store: Store; simulator: Simulator; hub: Hub; feed: RealFeed; close(): Promise<void> }

export async function createApp(db: Db, opts: { simulate?: boolean; serverless?: boolean; cricbuzz?: Settings } = {}): Promise<Running> {
  const store = new Store(db);
  const auth = new Auth(db);
  const push = new Push(db);
  const real = new RealScores(db);
  const serverless = opts.serverless ?? config.serverless;
  if (!db.prepared) {
    await store.seed();
    await auth.ensureAccounts();
    if (config.release) await db.query(`INSERT INTO settings VALUES ('release', to_jsonb($1::text)) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [config.release]);
  }
  await push.init();

  const pgBus = serverless && config.databaseDirectUrl ? createPgBus(config.databaseDirectUrl) : null;
  const bus = pgBus && config.redisUrl ? createFallbackBus(createBus(), pgBus) : pgBus ?? createBus();
  const hub = new Hub(store, bus, !serverless ? undefined : {
    before: async () => { await Promise.all([advance(), bus.listen?.().catch((e) => console.error('[bus]', e.message))]); },
    active: (yes) => {
      if (yes) { void simulator.start(announce); void bus.listen?.().catch((e) => console.error('[bus]', e.message)); }
      else { simulator.stop(); bus.rest?.(); }
    },
  });
  const commentator = new Commentator(store, bus, (id) => hub.fans(id));
  /** Real matches. Everything after the balls are published runs behind the feed. */
  const feed: RealFeed = new RealFeed(db, bus, new CricbuzzClient(db, opts.cricbuzz), {
    onBalls: (fresh, opened) => {
      if (llmAvailable()) fresh.forEach((b) => commentator.add(b)); // each already has a plain line; this one may replace it
      const wicket = fresh.findLast((b) => b.wicket);
      // An alert for something that happened long ago would mislead.
      if (wicket && !opened && Date.now() - Date.parse(wicket.at) < 15 * 60_000) keepAlive(push.wicket(wicket).catch((e) => console.error('[push]', e.message)));
    },
    backup: () => real.list(),
    onChange: (id) => keepAlive(afterPoll(id).catch((e) => console.error('[real match]', e.message))),
  });
  store.real = feed;
  const afterPoll = async (id: string) => {
    const match = await store.match(id);
    bus.publish(id, { type: 'match', match });
    const have = await store.summaries(id);
    for (const card of match.real!.cards) {
      const done = match.status === 'completed' || match.real!.cards.length > card.innings;
      if (!done || !card.legalBalls || !card.bowling.length || have.some((s) => s.innings === card.innings)) continue;
      const summary = await summarise([], card.innings, { cards: match.real!.cards, result: match.result });
      await store.saveSummary(id, summary);
      bus.publish(id, { type: 'summary', summary });
    }
  };
  /** While the first service is behind, open pages are told when the second one has a newer score. */
  const backups = new Map<string, string>();
  let ticks = 0;
  const offerBackup = async (id: string) => {
    const match = await store.match(id);
    const at = match.real?.backup?.at ?? '';
    if (at !== (backups.get(id) ?? '')) bus.publish(id, { type: 'match', match });
    backups.set(id, at);
  };
  const watching = setInterval(() => {
    ticks++;
    for (const id of hub.watched()) if (isRealId(id)) {
      keepAlive(feed.touch(id));
      if (ticks % 20 === 0) keepAlive(offerBackup(id).catch((e) => console.error('[backup score]', e.message)));
    }
  }, 3000);
  const limiter = new RateLimiter(bus.redis, serverless ? db : null);

  /** At most one leaderboard broadcast a second per match, however many fans predict at once. */
  const boardTimers = new Map<string, NodeJS.Timeout>();
  const publishLeaderboard = (matchId: string) => {
    if (boardTimers.has(matchId)) return;
    keepAlive(new Promise<void>((done) => {
      boardTimers.set(matchId, setTimeout(() => {
        boardTimers.delete(matchId);
        store.leaderboard(matchId).then((rows) => bus.publish(matchId, { type: 'leaderboard', rows })).catch((e) => console.error('[leaderboard]', e.message)).finally(done);
      }, 1000));
    }));
  };

  /** The match list is asked for by every open page, so it is read once and reused until a ball or a match changes it. */
  let listing: { at: number; matches: Promise<MatchInfo[]> } | null = null;
  bus.subscribe((e) => { if (e.message.type === 'ball' || e.message.type === 'match') listing = null; });
  const matchList = () => {
    if (!listing || Date.now() - listing.at > 1000) {
      const matches = store.matches();
      matches.catch(() => { listing = null; });
      listing = { at: Date.now(), matches };
    }
    return listing.matches;
  };
  /** Tells everyone in a match that its toss, status or result changed. */
  const publishMatch = async (matchId: string) => bus.publish(matchId, { type: 'match', match: await store.match(matchId) });

  const announce = (ids: string[]) => ids.forEach((id) => void publishMatch(id).catch((e) => console.error('[fixtures]', e.message)));

  /** Serverless only: plays whatever was due since the last instance went to sleep. Shared by requests that arrive together. */
  let advancing: { at: number; done: Promise<void> } | null = null;
  let fixturesAt = 0;
  const advance = () => {
    if (!serverless || opts.simulate === false) return Promise.resolve();
    if (advancing && Date.now() - advancing.at < 900) return advancing.done;
    const run = async () => {
      if (Date.now() - fixturesAt > 3000) { announce(await store.keepFixtures()); fixturesAt = Date.now(); }
      await Promise.all((await store.liveMatches()).map(async ({ id, loops }) => {
        const out = await store.catchUp(id, loops ? config.ballIntervalMs : config.fixtureBallMs, dataLine);
        if (!out) return;
        for (const i of out.innings) {
          const balls = await store.ballsOfGame(id, i.game);
          if (balls.length) await store.saveSummary(id, { ...i, ...summaryFromData(balls, i.innings) });
        }
        for (const g of out.games) await store.saveResult(await store.ballsOfGame(id, g.game), await store.match(id), g.toss);
        if (out.games.length && loops) await store.prune(out.last.game);
        // The hub sees the jump in seq and sends everyone the balls in between.
        bus.publish(id, out.last);
        if (out.games.length) announce([id]);
      }));
    };
    const mine = { at: Date.now(), done: run().catch((e) => console.error('[catch-up]', (e as Error).message)) };
    advancing = mine;
    return mine.done;
  };

  /** For the demo match, its last game; for a fixture, the last match anywhere. */
  const previousGame = async (m: MatchInfo) => (await store.results({ limit: 10, before: m.id === 'demo' ? undefined : m.startsAt ?? undefined }))
    .find((r) => (m.id === 'demo' ? r.matchId === 'demo' && r.game < m.game : r.matchId !== m.id)) ?? null;

  /** Runs after a ball is committed. Publishing comes first; nothing below can hold it up. */
  const simulator = new Simulator(store, ({ ball, overDone, toss }) => {
    bus.publish(ball.matchId, ball);
    commentator.add(ball);
    const background = async () => {
      if (overDone) {
        bus.publish(ball.matchId, { type: 'over_result', ...overDone, bucket: bucketFor(overDone.runs) });
        bus.publish(ball.matchId, { type: 'leaderboard', rows: await store.leaderboard(ball.matchId) });
      }
      if (ball.gameEnd) {
        const balls = await store.ballsOfGame(ball.matchId, ball.game);
        await store.saveResult(balls, await store.match(ball.matchId), toss);
        await publishMatch(ball.matchId);
      }
      if (ball.wicket) await push.wicket(ball);
      if (ball.inningsEnd) {
        const summary = await summarise(await store.ballsOfGame(ball.matchId, ball.game), ball.innings);
        await store.saveSummary(ball.matchId, summary);
        bus.publish(ball.matchId, { type: 'summary', summary });
      }
      if (ball.gameEnd && ball.matchId === 'demo') { await store.prune(ball.game + 1); await real.prune(); }
    };
    keepAlive(background().catch((e) => console.error('[after ball]', (e as Error).message)));
  });

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'",
      // Safe to open up: auth is a bearer token, never a cookie.
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    });
    if (req.method === 'OPTIONS') return void res.sendStatus(204);
    next();
  });
  app.use(compression());

  const api = express.Router();
  api.use(express.json({ limit: '16kb' }));
  api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  api.get('/health', (_req, res) => void res.json({ status: 'ok' }));

  // --- Auth
  api.post('/auth/signup', async (req, res) => {
    await limiter.check(`signup:${req.ip}`, 120, 60_000, 'Too many sign-ups from this network.');
    const b = parse(Signup, req.body);
    res.status(201).json(await auth.signup(b.email, b.password, b.name));
  });
  api.post('/auth/login', async (req, res) => {
    const b = parse(Login, req.body);
    await limiter.check(`login:${req.ip}:${b.email}`, 15, 60_000, 'Too many login attempts.');
    res.json(await auth.login(b.email, b.password));
  });
  api.get('/auth/me', auth.required, (req, res) => void res.json({ user: req.user }));

  // --- Match data
  api.use(['/matches', '/results'], async (_req, _res, next) => { await advance(); next(); });
  api.get('/matches', async (_req, res) => void res.json({ matches: await matchList() }));
  api.get('/results', async (req, res) => {
    const before = String(req.query.before ?? '');
    const team = String(req.query.team ?? '').slice(0, 60);
    if (before && Number.isNaN(Date.parse(before))) throw new HttpError(400, 'invalid_input', '`before` must be a date.');
    res.json({ results: await store.results({ before: before || undefined, team: team || undefined }), standings: await store.standings() });
  });
  // Real cricket. Kept apart from /matches, which the simulated matches and the contract own.
  api.get('/real', async (_req, res) => { const [other, mine] = await Promise.all([real.list(), feed.list()]); res.json(combine(other, mine)); });
  api.get('/real/:id', async (req, res) => {
    await limiter.check(`real:${req.ip}`, 60, 60_000, 'Too many requests from this network.');
    res.json(req.params.id.startsWith('r-cb') ? await feed.detail(req.params.id) : await real.detail(req.params.id));
  });
  // A real match is fetched the first time anyone opens it.
  api.use('/matches/:id', async (req, _res, next) => { if (isRealId(req.params.id)) await feed.open(req.params.id, keepAlive); next(); });
  api.get('/matches/:id', async (req, res) => {
    const match = await store.match(req.params.id);
    res.json({ match, squads: await store.squads(match.id), summaries: await store.summaries(match.id), fans: hub.fans(match.id) });
  });
  api.get('/matches/:id/balls', async (req, res) => {
    const since = String(req.query.since ?? '0');
    if (!/^\d{1,9}$/.test(since)) throw new HttpError(400, 'invalid_input', '`since` must be a ball sequence number.');
    if (!(await store.seqRange(req.params.id))) throw new HttpError(404, 'match_not_found', 'No match with that id.');
    res.json({ balls: await store.ballsSince(req.params.id, Number(since)) });
  });

  // --- Predictions
  api.post('/matches/:id/predictions', auth.required, async (req, res) => {
    const b = parse(Predict, req.body);
    const id = String(req.params.id);
    const prediction = await store.predict(id, req.user!.id, b.innings as 1 | 2, b.over, b.bucket);
    res.status(201).json({ prediction });
    publishLeaderboard(id);
  });
  api.get('/matches/:id/predictions/me', auth.required, async (req, res) =>
    void res.json({ predictions: await store.myPredictions(String(req.params.id), req.user!.id) }));
  api.get('/matches/:id/leaderboard', async (req, res) => {
    await store.match(req.params.id);
    res.json({ leaderboard: await store.leaderboard(req.params.id) });
  });

  // --- Chat
  api.get('/matches/:id/chat', async (req, res) => void res.json({ messages: await store.recentChat(req.params.id) }));
  api.post('/matches/:id/chat', auth.required, async (req, res) => {
    const id = String(req.params.id);
    const { text } = parse(Chat, req.body);
    if (!(await store.seqRange(id))) throw new HttpError(404, 'match_not_found', 'No match with that id.');
    await limiter.check(`chat:${req.user!.id}`, 5, 10_000, 'You can send 5 messages every 10 seconds.');
    const verdict = await moderate(text);
    if (!verdict.ok) throw new HttpError(422, 'message_blocked', `Not sent: ${verdict.reason}. Keep it about the cricket.`);
    const message = await store.addChat(id, req.user!, text);
    bus.publish(id, { type: 'chat', message });
    res.status(201).json({ message });
  });

  // --- Ask the match
  api.post('/matches/:id/ask', async (req, res) => {
    const { question, game, language } = parse(Ask, req.body);
    await limiter.check(`ask:${req.ip}`, 30, 60_000, 'Too many questions from this network.');
    const match = await store.match(req.params.id);
    const squads = await store.squads(match.id);
    // Only the demo match has earlier games of its own. A game named in the question beats the one chosen on the page.
    const named = match.id === 'demo' ? pickGame(question, match.game) : null;
    const wanted = named?.game ?? game ?? match.game;
    let data = { match, squads, previous: match.real ? null : await previousGame(match), balls: [] as Ball[] };
    let about = '';
    if (wanted === match.game) data.balls = await store.ballsOfGame(match.id, match.game);
    else {
      const past = await store.pastGame(match.id, wanted);
      if (!past) return void res.json({ answer: `The balls of match ${wanted} are not stored, so I can't answer that.`, answerable: false, lookups: [], readBy: 'rules' });
      about = `Match ${wanted}: `;
      data = { ...data, balls: past.balls, match: { ...match, game: wanted, status: 'completed', toss: past.result.toss, result: past.result.result } };
    }
    const reply = await ask(data, named?.question || question);
    const answer = reply.answerable ? about + reply.answer : reply.answer;
    const hindi = language === 'hi' ? await toHindi(answer, squads.flatMap((s) => s.players.map((p) => p.name))) : null;
    res.json({ ...reply, answer: hindi ?? answer, language: hindi ? 'hi' : 'en', ...(about ? { game: wanted } : {}) });
  });

  // --- Looking back, and reacting
  api.get('/matches/:id/games/:game', async (req, res) => {
    const past = /^\d{1,7}$/.test(req.params.game) ? await store.pastGame(req.params.id, Number(req.params.game)) : null;
    if (!past) throw new HttpError(404, 'game_not_found', 'The balls of that match are no longer kept.');
    res.json(past);
  });
  api.post('/matches/:id/reactions', async (req, res) => {
    const { kind } = parse(React, req.body);
    await limiter.check(`react:${req.ip}`, 20, 10_000, 'That is a lot of reactions.');
    if (!(await store.seqRange(req.params.id))) throw new HttpError(404, 'match_not_found', 'No match with that id.');
    bus.publish(req.params.id, { type: 'reaction', kind });
    res.status(202).json({ sent: true });
  });

  // --- Admin
  api.post('/matches/:id/simulate', auth.required, auth.adminOnly, async (req, res) => {
    const { event, balls } = parse(Simulate, req.body);
    res.json({ balls: await simulator.bowlNow(String(req.params.id), balls, event) });
    keepAlive(commentator.flush());
  });

  /** How much of the score service's allowance is used. Never includes the key. */
  api.get('/admin/provider', auth.required, auth.adminOnly, async (_req, res) => void res.json(await feed.api.usage()));
  /** Fetches every ball of a real match, back to the first. Costs about one request for 18 balls. */
  api.post('/matches/:id/load-balls', auth.required, auth.adminOnly, async (req, res) => {
    const id = String(req.params.id);
    if (!isRealId(id)) throw new HttpError(409, 'not_real', 'Only real matches are loaded from the score service.');
    res.json(await feed.loadAll(id));
  });

  // --- Wicket alerts
  api.get('/push/key', (_req, res) => void res.json({ publicKey: push.publicKey }));
  api.post('/matches/:id/push/status', async (req, res) => void res.json({ subscribed: await push.isOn(req.params.id, String(req.body?.endpoint ?? '')) }));
  api.post('/matches/:id/push', auth.required, async (req, res) => {
    await store.match(String(req.params.id));
    await push.subscribe(req.user!.id, String(req.params.id), parse(Subscription, req.body));
    res.status(201).json({ subscribed: true });
  });
  api.delete('/matches/:id/push', auth.required, async (req, res) => {
    await push.unsubscribe(req.user!.id, String(req.params.id), String(req.body?.endpoint ?? ''));
    res.json({ subscribed: false });
  });

  api.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'No such endpoint.')));
  app.use('/api', api);

  // --- Website
  const dist = path.resolve('dist');
  if (existsSync(dist)) {
    app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(dist, { maxAge: 0 }));
    app.get('/{*path}', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) return void res.status(err.status).set(err.headers).json({ error: err.message, code: err.code });
    if (err?.type === 'entity.parse.failed') return void res.status(400).json({ error: 'The request body is not valid JSON.', code: 'invalid_json' });
    if (err?.status >= 400 && err.status < 500) return void res.status(err.status).json({ error: 'Bad request.', code: 'bad_request' });
    console.error('[api]', err);
    res.status(500).json({ error: 'The server hit an error. Try again.', code: 'server_error' });
  });

  const server = createServer(app);
  hub.attach(server);
  if (opts.simulate !== false && !serverless) await simulator.start(announce);
  console.log(`[ai] ${llmProviders.length ? llmProviders.join(', ') : 'no LLM key set: commentary, Q&A and moderation use the rule-based fallback'}`);

  return {
    server, store, simulator, hub, feed,
    async close() {
      clearInterval(watching);
      boardTimers.forEach(clearTimeout);
      simulator.stop();
      commentator.close();
      hub.close();
      bus.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
