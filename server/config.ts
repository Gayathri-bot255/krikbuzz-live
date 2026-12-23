import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';

const env = process.env;
const num = (key: string, fallback: number) => {
  const n = Number(env[key]);
  return env[key] && Number.isFinite(n) ? n : fallback;
};
const production = env.NODE_ENV === 'production';

if (production && (env.JWT_SECRET ?? '').length < 32) {
  throw new Error('JWT_SECRET must be set to at least 32 characters in production (see .env.example).');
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
  redisUrl: env.REDIS_URL || null,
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
    /** The free plan allows one request a second. */
    gapMs: Math.max(num('CRICBUZZ_REQUEST_GAP_MS', 1100), 0),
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
  vapidSubject: env.VAPID_SUBJECT || 'mailto:admin@example.com',
};
