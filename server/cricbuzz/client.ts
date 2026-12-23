/**
 * The only place that talks to Cricbuzz Cricket on RapidAPI.
 *
 * Every request is first counted in Postgres, under a lock that all instances share, so the budget
 * and the one-a-second limit hold however many servers run. The key goes in a header and never
 * into an address, a log line or an error.
 */
import { createHash } from 'node:crypto';
import type { Db } from '../db.ts';
import { config } from '../config.ts';

/** How much of the day's budget each kind of request may use up. What is left is kept for matches being played. */
const SHARE = { live: 1, open: 0.75, list: 0.5 } as const;
export type Priority = keyof typeof SHARE;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The plan's month starts on the day it was taken out, so any 31 days in a row are kept inside the monthly budget. */
const WINDOW = 31;
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

interface Book {
  /** Requests sent, by UTC day. */
  days: Record<string, number>;
  /** When the next request may leave. */
  nextAt: number;
  pausedUntil: number;
  reason: string | null;
  failures: number;
  /** What the service itself last reported. */
  limit: number | null;
  remaining: number | null;
  resetAt: number | null;
  /** A short one-way fingerprint of the key this was written with. */
  key: string;
}
const EMPTY: Book = { days: {}, nextAt: 0, pausedUntil: 0, reason: null, failures: 0, limit: null, remaining: null, resetAt: null, key: '' };

export interface Usage {
  configured: boolean;
  today: number; dailyBudget: number; last31Days: number; monthlyBudget: number;
  planLimit: number | null; planRemaining: number | null; planResetsAt: string | null;
  pausedUntil: string | null; reason: string | null; byDay: Record<string, number>;
}

/** No request was sent: the budget is used up, or the service asked for a rest. `until` is when to look again. */
export class NotAllowed extends Error {
  until: number;
  constructor(message: string, until: number) { super(message); this.until = until; }
}

export type Settings = typeof config.cricbuzz;

export class CricbuzzClient {
  private db: Db;
  readonly set: Settings;
  private backoffMs: number;
  constructor(db: Db, set: Settings = config.cricbuzz, backoffMs = 1000) { this.db = db; this.set = set; this.backoffMs = backoffMs; }

  get on() { return !!this.set.key; }

  /** A new key starts without the old one's rest and plan figures. Requests already counted stay counted. */
  private open(value: Partial<Book> | undefined): Book {
    const b: Book = { ...EMPTY, ...value };
    const key = createHash('sha256').update(this.set.key ?? '').digest('hex').slice(0, 12);
    return b.key === key ? b : { ...EMPTY, days: b.days, nextAt: b.nextAt, key };
  }

  /** Change the shared book under a lock. */
  private book<T>(change: (b: Book) => T): Promise<T> {
    return this.db.tx(async (sql) => {
      await sql.query(`INSERT INTO settings VALUES ('cricbuzz', $1) ON CONFLICT DO NOTHING`, [JSON.stringify(EMPTY)]);
      const [{ value }] = await sql.query(`SELECT value FROM settings WHERE key = 'cricbuzz' FOR UPDATE`);
      const b = this.open(value);
      const out = change(b);
      await sql.query(`UPDATE settings SET value = $1 WHERE key = 'cricbuzz'`, [JSON.stringify(b)]);
      return out;
    });
  }

  private async read(): Promise<Book> {
    const [r] = await this.db.query(`SELECT value FROM settings WHERE key = 'cricbuzz'`);
    return this.open(r?.value);
  }

  private counts(b: Book, now: number) {
    const from = day(now - (WINDOW - 1) * DAY);
    return { today: b.days[day(now)] ?? 0, month: Object.entries(b.days).reduce((n, [d, c]) => (d >= from ? n + c : n), 0) };
  }

  private left(b: Book, now: number, priority: Priority) {
    const { today, month } = this.counts(b, now);
    const plan = b.remaining !== null && (b.resetAt ?? 0) > now ? b.remaining : Infinity;
    return Math.max(0, Math.min(Math.floor(this.set.dailyBudget * SHARE[priority]) - today, this.set.monthlyBudget - month, plan));
  }

  /** Requests of this kind that may still be sent today. */
  async allowance(priority: Priority): Promise<number> {
    const now = Date.now();
    const b = await this.read();
    return b.pausedUntil > now ? 0 : this.left(b, now, priority);
  }

  async usage(): Promise<Usage> {
    const now = Date.now();
    const b = await this.read();
    const { today, month } = this.counts(b, now);
    return {
      configured: this.on, today, dailyBudget: this.set.dailyBudget, last31Days: month, monthlyBudget: this.set.monthlyBudget,
      planLimit: b.limit, planRemaining: b.remaining, planResetsAt: b.resetAt ? new Date(b.resetAt).toISOString() : null,
      pausedUntil: b.pausedUntil > now ? new Date(b.pausedUntil).toISOString() : null, reason: b.pausedUntil > now ? b.reason : null, byDay: b.days,
    };
  }

  /** Counts a request before it is sent, and says how long to wait for its turn. */
  private async reserve(priority: Priority) {
    const wait = await this.book((b): number | NotAllowed => {
      const now = Date.now();
      if (b.pausedUntil > now) return new NotAllowed(b.reason ?? 'The score service is resting.', b.pausedUntil);
      if (this.left(b, now, priority) < 1) {
        const { month } = this.counts(b, now);
        const planOut = b.remaining === 0 && (b.resetAt ?? 0) > now;
        const until = planOut ? b.resetAt! : (Math.floor(now / DAY) + 1) * DAY;
        return new NotAllowed(planOut || month >= this.set.monthlyBudget ? "This month's score requests are used up." : "Today's score requests are used up.", until);
      }
      const from = day(now - (WINDOW - 1) * DAY);
      b.days = Object.fromEntries(Object.entries(b.days).filter(([d]) => d >= from));
      b.days[day(now)] = (b.days[day(now)] ?? 0) + 1;
      if (b.remaining !== null) b.remaining = Math.max(b.remaining - 1, 0);
      const at = Math.max(now, b.nextAt);
      b.nextAt = at + this.set.gapMs;
      return at - now;
    });
    if (wait instanceof NotAllowed) throw wait;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }

  private rest(ms: number, reason: string) {
    return this.book((b) => { b.pausedUntil = Math.max(b.pausedUntil, Date.now() + ms); b.reason = reason; b.failures++; });
  }

  /** The parsed answer, or null when the service has nothing (it says so with 204 and no body). */
  async get(path: string, priority: Priority, params: Record<string, string | number> = {}): Promise<any | null> {
    if (!this.on) throw new NotAllowed('Real ball-by-ball scores are not set up on this server.', Date.now() + DAY);
    const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    const url = `${this.set.url}${path}${query ? `?${query}` : ''}`;
    for (let attempt = 0; ; attempt++) {
      await this.reserve(priority);
      let problem: string;
      try {
        const res = await fetch(url, {
          headers: { 'x-rapidapi-key': this.set.key!, 'x-rapidapi-host': this.set.host, 'CB-Loc': this.set.location, 'CB-TZ': this.set.timezone },
          redirect: 'error', // a redirect would carry the key to another address
          signal: AbortSignal.timeout(8000),
        });
        await this.note(res);
        if (res.status === 204) return null;
        if (res.status === 429) {
          const { failures } = await this.read();
          const after = Number(res.headers.get('retry-after')) * 1000;
          const wait = after > 0 ? after : Math.min(MINUTE * 2 ** Math.min(failures, 8), 6 * 60 * MINUTE);
          await this.rest(wait, 'The score service asked for fewer requests.');
          throw new NotAllowed('The score service asked for fewer requests.', Date.now() + wait);
        }
        if (res.status === 401 || res.status === 403) {
          await this.rest(60 * MINUTE, 'The score service refused the key.');
          throw new NotAllowed('The score service refused the key.', Date.now() + 60 * MINUTE);
        }
        if (res.ok) {
          const text = await res.text();
          if (!text) return null;
          const body = JSON.parse(text);
          return body;
        }
        if (res.status < 500) throw Object.assign(new Error(`${path}: the service answered ${res.status}`), { final: true });
        problem = `the service answered ${res.status}`;
      } catch (e: any) {
        if (e instanceof NotAllowed || e.final) throw e;
        problem = e.name === 'TimeoutError' ? 'no answer in 8 seconds' : e instanceof SyntaxError ? 'an answer that is not JSON' : 'no connection';
      }
      // One retry only: every attempt is paid for out of the same small allowance.
      if (attempt >= 1) {
        const { failures } = await this.read();
        await this.rest(Math.min(MINUTE * 2 ** Math.min(failures, 6), 60 * MINUTE), 'The score service is not answering.');
        throw new Error(`${path}: ${problem}`);
      }
      await new Promise((r) => setTimeout(r, this.backoffMs * (1 + Math.random())));
    }
  }

  private async note(res: Response) {
    const n = (h: string) => { const v = res.headers.get(h); return v !== null && Number.isFinite(Number(v)) ? Number(v) : null; };
    const [limit, remaining, reset] = [n('x-ratelimit-requests-limit'), n('x-ratelimit-requests-remaining'), n('x-ratelimit-requests-reset')];
    await this.book((b) => {
      if (res.ok) { b.failures = 0; b.pausedUntil = 0; b.reason = null; }
      if (limit !== null) b.limit = limit;
      if (remaining !== null) { b.remaining = remaining; b.resetAt = reset !== null ? Date.now() + reset * 1000 : b.resetAt; }
    });
  }
}
