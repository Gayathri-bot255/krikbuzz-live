import { Redis } from 'ioredis';
import { config } from './config.ts';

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
