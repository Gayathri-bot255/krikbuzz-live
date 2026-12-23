import { attachDatabasePool } from '@vercel/functions';
import pg from 'pg';
import { config } from './config.ts';

export interface Sql {
  query<T = any>(text: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Sql {
  tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /** True when this release has already set up its tables, teams and accounts. */
  prepared?: boolean;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Raised when a password changes, which ends every session of that account.
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS teams (
  short text PRIMARY KEY,
  name text NOT NULL,
  home_ground text NOT NULL
);
CREATE TABLE IF NOT EXISTS players (
  team text NOT NULL REFERENCES teams(short),
  squad_no smallint NOT NULL,
  name text NOT NULL,
  role text NOT NULL,
  PRIMARY KEY (team, squad_no)
);
CREATE TABLE IF NOT EXISTS matches (
  id text PRIMARY KEY,
  title text NOT NULL,
  venue text NOT NULL,
  state jsonb NOT NULL,
  last_seq integer NOT NULL DEFAULT 0,
  game_start_seq integer NOT NULL DEFAULT 1,
  sim_owner text,
  sim_lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE matches ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'live' CHECK (status IN ('upcoming','live','completed'));
ALTER TABLE matches ADD COLUMN IF NOT EXISTS loops boolean NOT NULL DEFAULT false;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS home_team text REFERENCES teams(short);
ALTER TABLE matches ADD COLUMN IF NOT EXISTS away_team text REFERENCES teams(short);
ALTER TABLE matches ADD COLUMN IF NOT EXISTS starts_at timestamptz;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS ended_at timestamptz;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS toss_winner text REFERENCES teams(short);
ALTER TABLE matches ADD COLUMN IF NOT EXISTS toss_decision text CHECK (toss_decision IN ('bat','bowl'));
-- 'sim' matches are bowled by the simulator. It must never touch the others.
ALTER TABLE matches ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'sim' CHECK (source IN ('sim','cricbuzz'));
CREATE TABLE IF NOT EXISTS match_squads (
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team text NOT NULL,
  squad_no smallint NOT NULL,
  playing boolean NOT NULL,
  captain boolean NOT NULL,
  keeper boolean NOT NULL,
  PRIMARY KEY (match_id, team, squad_no),
  FOREIGN KEY (team, squad_no) REFERENCES players(team, squad_no)
);
CREATE TABLE IF NOT EXISTS balls (
  match_id text NOT NULL REFERENCES matches(id),
  seq integer NOT NULL,
  game integer NOT NULL,
  innings smallint NOT NULL,
  over_no smallint NOT NULL,
  ball_no smallint NOT NULL,
  legal boolean NOT NULL,
  batting_team text NOT NULL,
  bowling_team text NOT NULL,
  batter text NOT NULL,
  non_striker text NOT NULL,
  bowler text NOT NULL,
  bat_runs smallint NOT NULL,
  extras smallint NOT NULL,
  extra_type text,
  wicket_kind text,
  player_out text,
  fielder text,
  free_hit boolean NOT NULL,
  shot text,
  region text,
  length text NOT NULL,
  score_runs smallint NOT NULL,
  score_wickets smallint NOT NULL,
  score_legal_balls smallint NOT NULL,
  target smallint,
  innings_end boolean NOT NULL,
  game_end boolean NOT NULL,
  result text,
  commentary text,
  commentary_source text,
  bowled_at timestamptz NOT NULL,
  PRIMARY KEY (match_id, seq)
);
-- The score service's own identity for a delivery, so the same one is never stored twice.
ALTER TABLE balls ADD COLUMN IF NOT EXISTS source_id text;
CREATE UNIQUE INDEX IF NOT EXISTS balls_by_source ON balls (match_id, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS balls_by_game ON balls (match_id, game, seq);
CREATE TABLE IF NOT EXISTS predictions (
  match_id text NOT NULL REFERENCES matches(id),
  game integer NOT NULL,
  innings smallint NOT NULL,
  over_no smallint NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  bucket text NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
  points smallint,
  over_runs smallint,
  void boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, game, innings, over_no, user_id)
);
CREATE INDEX IF NOT EXISTS predictions_by_user ON predictions (match_id, user_id);
CREATE TABLE IF NOT EXISTS chat_messages (
  id uuid PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id),
  user_id uuid NOT NULL REFERENCES users(id),
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_recent ON chat_messages (match_id, created_at DESC);
CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id text NOT NULL REFERENCES matches(id),
  game integer NOT NULL,
  innings smallint NOT NULL,
  summary text NOT NULL,
  highlights jsonb NOT NULL,
  source text NOT NULL,
  PRIMARY KEY (match_id, game, innings)
);
DROP TABLE IF EXISTS push_subscriptions;
CREATE TABLE IF NOT EXISTS wicket_alerts (
  endpoint text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  match_id text NOT NULL REFERENCES matches(id),
  keys jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (endpoint, match_id)
);
CREATE TABLE IF NOT EXISTS game_results (
  match_id text NOT NULL,
  game integer NOT NULL,
  title text NOT NULL,
  venue text NOT NULL,
  ended_at timestamptz NOT NULL,
  toss jsonb,
  scores jsonb NOT NULL,
  teams text[] NOT NULL,
  result text NOT NULL,
  winner text,
  top_scorer jsonb NOT NULL,
  best_bowler jsonb NOT NULL,
  PRIMARY KEY (match_id, game)
);
ALTER TABLE game_results ADD COLUMN IF NOT EXISTS boundaries smallint NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS results_recent ON game_results (ended_at DESC);
CREATE TABLE IF NOT EXISTS external_cache (key text PRIMARY KEY, data jsonb, fetched_at timestamptz, claimed_until timestamptz);
CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS rate_limits (key text PRIMARY KEY, hits bigint[] NOT NULL, denied boolean NOT NULL DEFAULT false, at timestamptz NOT NULL DEFAULT now());
`;

/** Real Postgres in production. */
async function openPostgres(url: string): Promise<Db> {
  const pool = new pg.Pool({
    connectionString: url,
    max: config.serverless ? 5 : 10,
    ...(config.serverless ? { idleTimeoutMillis: 5000 } : {}),
    ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  });
  pool.on('error', (e) => console.error('[db] idle client error:', e.message));
  if (config.serverless) attachDatabasePool(pool);
  const prepared = !!config.release && await pool.query(`SELECT 1 FROM settings WHERE key = 'release' AND value = to_jsonb($1::text)`, [config.release])
    .then((r) => r.rows.length > 0, (e) => { if (e.code === '42P01') return false; throw e; }); // 42P01: a new database has no tables yet
  // Two instances may boot together: take a lock so only one creates the schema at a time.
  // Session locks do not work through a pooler, so this uses its own direct connection.
  if (!prepared) {
    const c = new pg.Client({ connectionString: url === config.databaseUrl ? config.databaseDirectUrl! : url, ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined });
    await c.connect();
    try {
      await c.query('SELECT pg_advisory_lock(727001)');
      await c.query(SCHEMA);
      await c.query('SELECT pg_advisory_unlock(727001)');
    } finally { await c.end(); }
  }
  return {
    prepared,
    query: async (text, params) => (await pool.query(text, params as any[])).rows,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({ query: async (t, p) => (await client.query(t, p as any[])).rows as any });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally { client.release(); }
    },
    close: () => pool.end(),
  };
}

/** Embedded Postgres (PGlite), so the project runs and tests pass with nothing installed. */
async function openEmbedded(dir: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir !== 'memory://') (await import('node:fs')).mkdirSync(dir, { recursive: true });
  const lite = new PGlite(dir);
  await lite.exec(SCHEMA);
  return {
    query: async (text, params) => (await lite.query(text, params as any[])).rows as any,
    tx: (fn) => lite.transaction((t) => fn({ query: async (q, p) => (await t.query(q, p as any[])).rows as any })) as any,
    close: () => lite.close(),
  };
}

export async function openDb(opts: { url?: string | null; dir?: string } = {}): Promise<Db> {
  const url = opts.url === undefined ? config.databaseUrl : opts.url;
  if (url) return openPostgres(url);
  return openEmbedded(opts.dir ?? `${config.dataDir}/pg`);
}
