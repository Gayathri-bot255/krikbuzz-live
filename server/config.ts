import 'dotenv/config';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { cleanSetting } from './clean.ts';

const env = process.env;
for (const [k, v] of Object.entries(env)) if (v?.trim().startsWith(`${k}=`)) env[k] = cleanSetting(k, v);
const num = (key: string, fallback: number) => {
  const n = Number(env[key]);
  return env[key] && Number.isFinite(n) ? n : fallback;
};
const production = env.NODE_ENV === 'production';

if (production && (env.JWT_SECRET ?? '').length < 32) {
  throw new Error('JWT_SECRET must be set to at least 32 characters in production (see .env.example).');
}

// The value is never put in these messages.
if (env.DATABASE_URL && !/^postgres(ql)?:\/\//.test(env.DATABASE_URL)) throw new Error('DATABASE_URL is not a postgres:// address.');
if (env.VERCEL && !env.DATABASE_URL) throw new Error('DATABASE_URL must be set on Vercel: files written there are lost.');
const redisOk = /^rediss?:\/\//.test(env.REDIS_URL ?? '');
if (env.REDIS_URL && !redisOk) console.error('[config] REDIS_URL is not a redis:// address, so Redis is off.');

/** Servers that share a database share this name. Anything else on the same Redis is kept apart, such as a computer running the app next to the live site. */
function namespace() {
  const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);
  if (!env.DATABASE_URL) return `local-${hash(`${hostname()}|${process.cwd()}|${env.DATA_DIR ?? ''}`)}`;
  const u = new URL(env.DATABASE_URL);
  return hash(`${u.hostname.replace('-pooler', '')}${u.pathname}`);
}
/** Push services want a real contact. The site's own address is one, so nobody's email has to be used. */
function contact() {
  const v = env.VAPID_SUBJECT ?? '';
  if (/^(mailto:[^@\s]+@|https:\/\/)[^\s]+\.[^\s]+$/.test(v) && !/[@.]example(\.|$)/.test(v)) return v;
  return env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : 'mailto:admin@example.com';
}

export const config = {
  production,
  port: num('PORT', 8080),
  instanceId: randomUUID(),
  databaseUrl: env.DATABASE_URL || null,
  databaseSsl: env.DATABASE_SSL === 'true',
  dataDir: env.DATA_DIR ?? './data',
  /** A connection that bypasses the pooler. LISTEN and session locks need it. */
  databaseDirectUrl: env.DATABASE_URL_UNPOOLED || env.DATABASE_URL || null,
  /** On Vercel: the match runs while someone is watching, and missed balls are bowled when the next person arrives. */
  serverless: !!env.VERCEL || env.SERVERLESS === 'true',
  /** Tables, teams and accounts are set up once per release instead of on every cold start. */
  release: env.VERCEL_DEPLOYMENT_ID || null,
  redisUrl: redisOk ? env.REDIS_URL! : null,
  namespace: namespace(),
  /** When the logins below were last set, in ms. An older deployment that wakes up cannot put old passwords back. */
  credentialsAt: num('CREDENTIALS_SET_AT', 0),
  // Without a configured secret, dev tokens stop working when the server restarts.
  jwtSecret: env.JWT_SECRET || randomBytes(32).toString('hex'),
  /** An ordinary fan account for reviewers, listed in the README. */
  testFan: { email: env.TEST_FAN_EMAIL || null, password: env.TEST_FAN_PASSWORD || null },
  /** Real live scores. Without a key, only the simulated matches are shown. */
  cricket: {
    key: env.CRICKET_API_KEY || null,
    url: (env.CRICKET_API_URL || 'https://api.cricapi.com/v1').replace(/\/$/, ''),
    /** Used until the service reports the real allowance. */
    dailyCalls: num('CRICKET_DAILY_CALLS', 100),
    fastestMs: num('CRICKET_FASTEST_REFRESH_MS', 60_000),
  },
  /** Real matches with ball-by-ball, from Cricbuzz Cricket on RapidAPI. Without a key this source is off. */
  cricbuzz: {
    key: env.RAPIDAPI_KEY || null,
    host: env.RAPIDAPI_HOST || 'cricbuzz-cricket.p.rapidapi.com',
    url: (env.CRICKET_API_BASE_URL || `https://${env.RAPIDAPI_HOST || 'cricbuzz-cricket.p.rapidapi.com'}`).replace(/\/$/, ''),
    location: env.CRICKET_LOCATION || 'IN',
    timezone: env.CRICKET_TIMEZONE || '+0530',
    /** Below the free plan's hard limit of 200 a month. No request is sent past either number. */
    dailyBudget: num('CRICBUZZ_DAILY_BUDGET', 30),
    monthlyBudget: num('CRICBUZZ_MONTHLY_BUDGET', 190),
    /** A watched match is never asked about more often than this. */
    fastestMs: Math.max(num('CRICBUZZ_FASTEST_POLL_MS', 5 * 60_000), 3000),
    /** The free plan allows one request a second, and has refused requests 1.1 seconds apart. */
    gapMs: Math.max(num('CRICBUZZ_REQUEST_GAP_MS', 2000), 0),
  },
  admin: { email: env.ADMIN_EMAIL || null, password: env.ADMIN_PASSWORD || null },
  /** The brief asks for at least one ball every 3 seconds; 2.5 s leaves headroom for a slow commit. */
  ballIntervalMs: Math.min(num('BALL_INTERVAL_MS', 2500), 3000),
  /** The scheduled fixtures play at a gentler pace than the demo match. */
  fixtureBallMs: Math.max(num('FIXTURE_BALL_INTERVAL_MS', 5000), 50),
  /** Finished demo games kept for replay. ~250 balls each. */
  retainGames: Math.max(num('DEMO_RETAIN_GAMES', 6), 1),
  commentaryIntervalMs: num('COMMENTARY_INTERVAL_MS', 5000),
  /** `watched`: call the LLM only while a fan is connected. `always`: call it for every ball, 24/7. */
  commentaryMode: env.COMMENTARY_MODE === 'always' ? 'always' : 'watched',
  vapidSubject: contact(),
};
