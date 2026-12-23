import { Redis } from 'ioredis';
import pg from 'pg';
import { scrub } from './clean.ts';
import { config } from './config.ts';
import { keepAlive } from './serverless.ts';

/** `id` lets an instance drop the second copy of a message that came both ways. */
export type Envelope = { origin: string; matchId: string; message: any; id?: string };
type Handler = (e: Envelope) => void;

/**
 * Carries messages between app instances. Local delivery never depends on Redis:
 * the publishing instance delivers to its own sockets first, so if Redis is down
 * only cross-instance delivery pauses, and the hub repairs the gap from Postgres.
 */
export interface Bus {
  publish(matchId: string, message: unknown): void;
  subscribe(fn: Handler): void;
  /** Sends to the other instances only, and fails if it could not. */
  relay(e: Envelope): Promise<void>;
  redis: Redis | null;
  /** Starts listening to other instances, where that is not always on. */
  listen?(): Promise<void>;
  close(): void;
}

const CHANNEL = `krikbuzz:${config.namespace}:events`;

export function createBus(origin = config.instanceId, redisUrl = config.redisUrl): Bus {
  const handlers: Handler[] = [];
  const deliver = (e: Envelope) => handlers.forEach((h) => h(e));
  let pub: Redis | null = null;
  let sub: Redis | null = null;
  if (redisUrl) {
    pub = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 5000, commandTimeout: 2000 });
    sub = new Redis(redisUrl, { maxRetriesPerRequest: null });
    for (const c of [pub, sub]) c.on('error', (e) => console.error('[redis]', scrub(e.message)));
    sub.subscribe(CHANNEL).catch(() => {});
    sub.on('message', (_ch, raw) => {
      const e = JSON.parse(raw) as Envelope;
      if (e.origin !== origin) deliver(e);
    });
  }
  const relay = async (e: Envelope) => { await pub?.publish(CHANNEL, JSON.stringify(e)); };
  return {
    redis: pub,
    relay,
    publish(matchId, message) {
      const e: Envelope = { origin, matchId, message };
      deliver(e);
      keepAlive(relay(e).catch(() => {}));
    },
    subscribe: (fn) => void handlers.push(fn),
    /** Gives a new instance a moment to connect, so its first messages do not have to go the other way. */
    listen: async () => {
      const ready = (c: Redis | null) => (!c || c.status === 'ready' ? null : new Promise((ok) => c.once('ready', ok)));
      await Promise.race([Promise.all([ready(pub), ready(sub)]), new Promise((ok) => setTimeout(ok, 1000))]);
    },
    close() { pub?.disconnect(); sub?.disconnect(); },
  };
}

/** Postgres refuses a notification of 8000 bytes or more. */
const MAX_NOTICE = 7900;

/** Does what Redis does above, with Postgres LISTEN/NOTIFY. For hosts where instances come and go, so it connects when first needed. */
export function createPgBus(url: string, origin: string = config.instanceId): Bus {
  const handlers: Handler[] = [];
  const deliver = (e: Envelope) => handlers.forEach((h) => h(e));
  let line: Promise<pg.Client> | null = null;
  const connect = () => {
    if (line) return line;
    const c = new pg.Client({ connectionString: url, ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined, keepAlive: true, connectionTimeoutMillis: 5000, query_timeout: 4000 });
    const mine: Promise<pg.Client> = (async () => {
      await c.connect();
      c.on('notification', (n) => {
        const e = JSON.parse(n.payload!) as Envelope;
        if (e.origin !== origin) deliver(e);
      });
      await c.query('LISTEN krikbuzz');
      return c;
    })();
    const drop = () => { if (line === mine) line = null; c.end().catch(() => {}); };
    c.on('error', (e) => { console.error('[bus]', e.message); drop(); });
    c.on('end', drop);
    mine.catch(drop);
    line = mine;
    return mine;
  };
  /** A connection can die while the instance sleeps. The first send then fails, so try once more on a new one. */
  const send = async (payload: string, again = true): Promise<void> => {
    const mine = connect();
    try { await (await mine).query('SELECT pg_notify($1, $2)', ['krikbuzz', payload]); }
    catch (e) {
      if (line === mine) line = null;
      mine.then((c) => c.end()).catch(() => {});
      if (again) return send(payload, false);
      throw e;
    }
  };
  const relay = (e: Envelope) => {
      let payload = JSON.stringify(e);
      // Only a full leaderboard gets this long. Other instances then show its top rows until their page next loads it.
      for (let rows = e.message.rows; Buffer.byteLength(payload) > MAX_NOTICE && rows?.length; payload = JSON.stringify({ ...e, message: { ...e.message, rows } })) rows = rows.slice(0, -5);
      return send(payload);
  };
  return {
    redis: null,
    relay,
    publish(matchId, message) {
      const e: Envelope = { origin, matchId, message };
      deliver(e);
      keepAlive(relay(e).catch((err) => console.error('[bus]', err.message)));
    },
    subscribe: (fn) => void handlers.push(fn),
    listen: async () => { await connect(); },
    close() { const l = line; line = null; l?.then((c) => c.end()).catch(() => {}); },
  };
}

/** A ball has one second to reach every fan, so a slow Redis is given up on well before that, then left alone for a while. */
const SLOW_MS = 400;
const REST_MS = 10_000;
/** How many recent message ids are remembered. The two copies arrive well within a second of each other. */
const KEEP_IDS = 5000;

/**
 * Sends through `main` and `backup` together, and delivers whichever copy arrives first. The sender cannot know that
 * another instance has lost its own Redis connection, so sending through Redis alone would leave that one silent.
 */
export function createFallbackBus(main: Bus, backup: Bus, origin: string = config.instanceId, restMs = REST_MS): Bus {
  const handlers: Handler[] = [];
  let restUntil = 0;
  let sent = 0;
  const heard = new Set<string>();
  const deliver = (e: Envelope) => {
    if (e.id) {
      if (heard.has(e.id)) return;
      heard.add(e.id);
      if (heard.size > KEEP_IDS) heard.delete(heard.values().next().value!);
    }
    handlers.forEach((h) => h(e));
  };
  main.subscribe(deliver);
  backup.subscribe(deliver);
  const relay = async (message: Envelope) => {
    const e = { ...message, id: `${origin}:${++sent}` };
    const copy = backup.relay(e);
    keepAlive(copy.catch((err) => console.error('[bus]', err.message)));
    if (Date.now() < restUntil) return copy;
    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('too slow')), SLOW_MS); });
    try { await Promise.race([main.relay(e), slow]); }
    catch (err) {
      if (Date.now() >= restUntil) console.error('[bus] Redis failed, using Postgres:', (err as Error).message);
      restUntil = Date.now() + restMs;
      await copy;
    } finally { clearTimeout(timer); }
  };
  return {
    redis: main.redis,
    relay,
    publish(matchId, message) {
      const e: Envelope = { origin, matchId, message };
      handlers.forEach((h) => h(e));
      keepAlive(relay(e).catch(() => {})); // relay has already logged it
    },
    subscribe: (fn) => void handlers.push(fn),
    listen: async () => { await Promise.all([main.listen?.(), backup.listen?.()]); },
    close() { main.close(); backup.close(); },
  };
}
