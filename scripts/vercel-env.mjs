/**
 * Copies the app's settings from .env to the linked Vercel project (production): npm run vercel:env
 * Values are passed through stdin and never printed. JWT_SECRET is made fresh, so it is not shared with this computer.
 * Stops if a secret known to be exposed is still in .env. CREDENTIALS_SET_AT keeps older deployments from restoring old logins.
 * --only NAME,NAME sends just those and changes nothing else, so nobody is logged out.
 * Add --dry-run to see only the names.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { isExposed } from './exposed.mjs';

const NAMES = ['ADMIN_EMAIL', 'ADMIN_PASSWORD', 'TEST_FAN_EMAIL', 'TEST_FAN_PASSWORD', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'CRICKET_API_KEY',
  'RAPIDAPI_KEY', 'RAPIDAPI_HOST', 'CRICKET_API_BASE_URL', 'CRICKET_LOCATION', 'CRICKET_TIMEZONE', 'CRICBUZZ_DAILY_BUDGET', 'CRICBUZZ_MONTHLY_BUDGET', 'CRICBUZZ_FASTEST_POLL_MS', 'CRICBUZZ_REQUEST_GAP_MS', 'VAPID_SUBJECT', 'COMMENTARY_INTERVAL_MS'];
const env = parse(readFileSync('.env'));
const tidy = (n) => { let v = (env[n] ?? '').trim(); while (v.startsWith(`${n}=`)) v = v.slice(n.length + 1).trim(); return v; };
for (const n of NAMES) env[n] = tidy(n);
const only = process.argv.includes('--only') ? (process.argv[process.argv.indexOf('--only') + 1] ?? '').split(',') : null;
if (only?.some((n) => !NAMES.includes(n) || !env[n])) { console.error('Nothing was sent. --only needs names that are set in .env.'); process.exit(1); }
const old = (only ?? NAMES).filter((n) => isExposed(n, env[n]));
if (old.length) { console.error(`Nothing was sent. These still hold the exposed value: ${old.join(', ')}. Replace them in .env first.`); process.exit(1); }
const values = only ? Object.fromEntries(only.map((n) => [n, env[n]])) : { CREDENTIALS_SET_AT: String(Date.now()), JWT_SECRET: randomBytes(32).toString('hex'), ...Object.fromEntries(NAMES.filter((n) => env[n]).map((n) => [n, env[n]])) };
let failed = false;
for (const [name, value] of Object.entries(values)) {
  if (process.argv.includes('--dry-run')) { console.log(`would set ${name}`); continue; }
  const r = spawnSync(`npx -y vercel@latest env add ${name} --environment production --sensitive --force --yes`, { shell: true, input: value, encoding: 'utf8' });
  console.log(`${r.status === 0 ? 'set   ' : 'FAILED'} ${name}`);
  if (r.status !== 0) { failed = true; console.error(r.stderr.replaceAll(value, '***').slice(-400)); }
}
process.exit(failed ? 1 : 0);
