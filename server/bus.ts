import { Redis } from 'ioredis';
import pg from 'pg';
import { config } from './config.ts';
import { keepAlive } from './serverless.ts';

export type Envelope = { origin: string; matchId: string; message: any };
type Handler = (e: Envelope) => void;

/**
 * Carries messages between app instances. Local delivery never depends on Redis:
 * the publishing instance delivers to its own sockets first, so if Redis is down
 * only cross-instance delivery pauses, and the hub repairs the gap from Postgres.
 */
export interface Bus {
  publish(matchId: string, message: unknown): void;
  subscribe(fn: Handler): void;
  redis: Redis | null;
  /** Starts listening to other instances, where that is not always on. */
  listen?(): Promise<void>;
  close(): void;
}

const CHANNEL = 'krikbuzz:events';

export function createBus(origin = config.instanceId, redisUrl = config.redisUrl): Bus {
  const handlers: Handler[] = [];
  const deliver = (e: Envelope) => handlers.forEach((h) => h(e));
  let pub: Redis | null = null;
  let sub: Redis | null = null;
  if (redisUrl) {
    pub = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
    sub = new Redis(redisUrl, { maxRetriesPerRequest: null });
    for (const c of [pub, sub]) c.on('error', (e) => console.error('[redis]', e.message));
    sub.subscribe(CHANNEL).catch(() => {});
    sub.on('message', (_ch, raw) => {
      const e = JSON.parse(raw) as Envelope;
      if (e.origin !== origin) deliver(e);
    });
  }
  return {
    redis: pub,
    publish(matchId, message) {
      const e: Envelope = { origin, matchId, message };
      deliver(e);
      pub?.publish(CHANNEL, JSON.stringify(e)).catch(() => {});
    },
    subscribe: (fn) => void handlers.push(fn),
    close() { pub?.disconnect(); sub?.disconnect(); },
  };
}

/** Postgres refuses a notification of 8000 bytes or more. */
const MAX_NOTICE = 7900;

/** Does what Redis does above, with Postgres LISTEN/NOTIFY. For hosts where instances come and go, so it connects when first needed. */
export function createPgBus(url: string, origin = config.instanceId): Bus {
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
  return {
    redis: null,
    publish(matchId, message) {
      const e: Envelope = { origin, matchId, message };
      deliver(e);
      let payload = JSON.stringify(e);
      // Only a full leaderboard gets this long. Other instances then show its top rows until their page next loads it.
      for (let rows = e.message.rows; Buffer.byteLength(payload) > MAX_NOTICE && rows?.length; payload = JSON.stringify({ ...e, message: { ...e.message, rows } })) rows = rows.slice(0, -5);
      const sent = send(payload).catch((err) => console.error('[bus]', err.message));
      keepAlive(sent);
    },
    subscribe: (fn) => void handlers.push(fn),
    listen: async () => { await connect(); },
    close() { const l = line; line = null; l?.then((c) => c.end()).catch(() => {}); },
  };
}
