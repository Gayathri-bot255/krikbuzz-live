/**
 * Checks every setting, and that each service answers: npm run check:env
 * Prints names and results, never values. Asks each AI service only for its list of models, which is free,
 * and CricketData.org for one of its 100 daily calls. RapidAPI is left to `npm run test:provider`.
 *   --offline        check the shape only
 *   --mark-exposed   remember the present secrets as exposed, so they are reported until replaced
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { Redis } from 'ioredis';
import pg from 'pg';
import { cleanSetting, scrub } from '../server/clean.ts';
// @ts-expect-error plain JavaScript, shared with vercel-env.mjs
import { isExposed, markExposed } from './exposed.mjs';

const raw: Record<string, string> = existsSync('.env') ? parse(readFileSync('.env')) : {};
const env = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, cleanSetting(k, v)])) as Record<string, string>;
if (process.argv.includes('--mark-exposed')) { console.log(`Remembered as exposed: ${markExposed(env).join(', ')}`); process.exit(0); }
const offline = process.argv.includes('--offline');

type Test = () => Promise<string>;
const ask = async (url: string, headers: Record<string, string>) => {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(res.status === 401 || res.status === 403 || res.status === 400 ? `refused (${res.status})` : `answered ${res.status}`);
  return (await res.json()) as any;
};
const bearer = (n: string) => ({ authorization: `Bearer ${env[n]}` });
const model = (list: any, want: string) => ((list.data as any[]).some((m) => String(m.id).replace('models/', '') === want) ? 'works, model found' : `key works, but model ${want} is not listed`);
const redis: Test = async () => {
  const set = { maxRetriesPerRequest: 1, connectTimeout: 6000, retryStrategy: () => null };
  const [a, b] = [new Redis(env.REDIS_URL, set), new Redis(env.REDIS_URL, set)];
  for (const c of [a, b]) c.on('error', () => {});
  try {
    const channel = `krikbuzz:check:${randomBytes(6).toString('hex')}`;
    await b.subscribe(channel);
    const heard = new Promise<void>((ok, no) => { b.on('message', () => ok()); setTimeout(() => no(new Error('no message came back')), 5000); });
    const t = performance.now();
    await a.publish(channel, 'x');
    await heard;
    return `works, message back in ${Math.round(performance.now() - t)} ms`;
  } finally { a.disconnect(); b.disconnect(); }
};
const postgres: Test = async () => {
  const c = new pg.Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 8000 });
  await c.connect();
  try { await c.query('SELECT 1'); return 'works'; } finally { await c.end(); }
};

interface Row { name: string; need: 'yes' | 'one of three' | 'for real matches' | 'optional'; ok: RegExp | ((v: string) => boolean); test?: Test; missing: string; note?: string }
const good = (v: string) => v.length >= 12;
const rows: Row[] = [
  { name: 'JWT_SECRET', need: 'yes', ok: (v) => v.length >= 32, missing: 'run npm run env:rotate' },
  { name: 'ADMIN_EMAIL', need: 'yes', ok: /^\S+@\S+\.\S+$/, missing: 'set it' },
  { name: 'ADMIN_PASSWORD', need: 'yes', ok: good, missing: 'run npm run env:rotate' },
  { name: 'TEST_FAN_EMAIL', need: 'yes', ok: /^\S+@\S+\.\S+$/, missing: 'set it' },
  { name: 'TEST_FAN_PASSWORD', need: 'yes', ok: good, missing: 'run npm run env:rotate' },
  { name: 'DATABASE_URL', need: 'optional', ok: /^postgres(ql)?:\/\/\S+@\S+\/\S+/, test: postgres, missing: 'none on this computer: it uses the database in ./data. Vercel has its own' },
  { name: 'REDIS_URL', need: 'optional', ok: /^rediss?:\/\/\S+/, test: redis, missing: 'none on this computer. Vercel has its own' },
  { name: 'GEMINI_API_KEY', need: 'one of three', ok: good, missing: 'create at aistudio.google.com', test: async () => model(await ask('https://generativelanguage.googleapis.com/v1beta/openai/models', bearer('GEMINI_API_KEY')), env.GEMINI_MODEL || 'gemini-3.1-flash-lite') },
  { name: 'GROQ_API_KEY', need: 'one of three', ok: /^gsk_\S{20,}$/, missing: 'create at console.groq.com', test: async () => model(await ask('https://api.groq.com/openai/v1/models', bearer('GROQ_API_KEY')), env.GROQ_MODEL || 'openai/gpt-oss-20b') },
  { name: 'OPENROUTER_API_KEY', need: 'one of three', ok: /^sk-or-\S{20,}$/, missing: 'create at openrouter.ai/keys', test: async () => {
    const [{ data }, list] = await Promise.all([ask('https://openrouter.ai/api/v1/key', bearer('OPENROUTER_API_KEY')), ask('https://openrouter.ai/api/v1/models', {})]);
    return `${model(list, env.OPENROUTER_MODEL || 'google/gemini-3.1-flash-lite')}, ${data.limit === null ? 'NO SPENDING LIMIT on the key' : 'spending limit set'}${data.is_free_tier ? ', no credits bought' : ', has bought credits'}`;
  } },
  { name: 'RAPIDAPI_KEY', need: 'for real matches', ok: /^[0-9a-z]{10}msh[0-9a-z]{22}jsn[0-9a-z]{12}$/i, missing: 'add the key from your RapidAPI app' },
  { name: 'CRICKET_API_KEY', need: 'optional', ok: /^[0-9a-f-]{36}$/i, missing: 'copy it from cricketdata.org', test: async () => {
    const r = await fetch(`https://api.cricapi.com/v1/currentMatches?${new URLSearchParams({ apikey: env.CRICKET_API_KEY, offset: '0' })}`, { signal: AbortSignal.timeout(10_000) }).then((x) => x.json() as any);
    if (r.status !== 'success') throw new Error('refused');
    return `works, ${r.info?.hitsToday} of ${r.info?.hitsLimit} calls used today`;
  } },
  { name: 'VAPID_SUBJECT', need: 'optional', ok: (v) => /^(mailto:[^@\s]+@|https:\/\/)\S+\.\S+$/.test(v) && !/[@.]example(\.|$)/.test(v), missing: 'none: the site address is used' },
];
const DEFAULTS = ['PORT', 'DATABASE_SSL', 'GEMINI_MODEL', 'GROQ_MODEL', 'OPENROUTER_MODEL', 'COMMENTARY_MODE', 'COMMENTARY_INTERVAL_MS', 'CRICKET_FASTEST_REFRESH_MS', 'RAPIDAPI_HOST', 'CRICKET_API_BASE_URL', 'CRICKET_LOCATION', 'CRICKET_TIMEZONE', 'CRICBUZZ_DAILY_BUDGET', 'CRICBUZZ_MONTHLY_BUDGET', 'CRICBUZZ_FASTEST_POLL_MS', 'CRICBUZZ_REQUEST_GAP_MS', 'BALL_INTERVAL_MS', 'FIXTURE_BALL_INTERVAL_MS', 'DEMO_RETAIN_GAMES'];

let open = 0;
const out = await Promise.all(rows.map(async (r) => {
  const v = env[r.name] ?? '';
  if (!v) { if (r.need === 'yes' || r.need === 'for real matches') open++; return [r.name, 'missing', '-', '-', r.missing]; }
  const valid = r.ok instanceof RegExp ? r.ok.test(v) : r.ok(v);
  const todo: string[] = [];
  if (raw[r.name] !== v) todo.push('repair the line in .env');
  if (!valid) todo.push('fix the value');
  if (isExposed(r.name, v)) todo.push('REPLACE: this is the exposed value');
  let result = r.name === 'RAPIDAPI_KEY' ? 'run npm run test:provider' : '-';
  if (r.test && valid && !offline) {
    try { result = await r.test(); } catch (e) { result = `FAILED: ${scrub((e as Error).message || 'no connection', v)}`; todo.push('check the value'); }
  }
  if (todo.length) open++;
  return [r.name, 'configured', valid ? 'valid' : 'INVALID', result, todo.join('; ') || 'none'];
}));
const table = [['Name', 'Set', 'Valid', 'Connection', 'To do'], ...out];
const wide = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
for (const r of table) console.log(r.map((c, i) => c.padEnd(wide[i])).join('  ').trimEnd());
console.log(`\nLeft at their default: ${DEFAULTS.filter((n) => !env[n]).join(', ') || 'none'}`);
const known = new Set([...rows.map((r) => r.name), ...DEFAULTS, 'DATA_DIR', 'CRICKET_API_URL', 'CRICKET_DAILY_CALLS', 'LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL', 'SERVERLESS', 'NODE_ENV']);
const extra = Object.keys(env).filter((n) => !known.has(n));
if (extra.length) console.log(`Not read by the app: ${extra.join(', ')}`);
console.log(open ? `${open} settings need attention.` : 'All settings are ready.');
process.exit(open ? 1 : 0);
