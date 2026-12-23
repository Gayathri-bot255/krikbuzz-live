/**
 * Remembers which secrets have been exposed, as short one-way fingerprints in ./data (never committed),
 * so the tools can say "still the exposed value" without knowing or printing it.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const FILE = 'data/exposed.json';
export const SECRETS = ['JWT_SECRET', 'ADMIN_PASSWORD', 'TEST_FAN_PASSWORD', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'CRICKET_API_KEY', 'RAPIDAPI_KEY', 'REDIS_URL', 'DATABASE_URL'];
const print = (v) => createHash('sha256').update(`krikbuzz:${v}`).digest('hex').slice(0, 16);
const read = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {});

export const isExposed = (name, value) => !!value && (read()[name] ?? []).includes(print(value));
export function markExposed(env) {
  const list = read();
  const names = SECRETS.filter((n) => env[n]);
  for (const n of names) list[n] = [...new Set([...(list[n] ?? []), print(env[n])])];
  mkdirSync('data', { recursive: true });
  writeFileSync(FILE, JSON.stringify(list, null, 1));
  return names;
}
