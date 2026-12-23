/**
 * Puts a new JWT_SECRET, ADMIN_PASSWORD and TEST_FAN_PASSWORD in .env: npm run env:rotate
 * Nothing is printed. Open .env to see the new logins.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const fresh = { JWT_SECRET: randomBytes(32).toString('hex'), ADMIN_PASSWORD: `admin-${randomBytes(9).toString('hex')}`, TEST_FAN_PASSWORD: `fan-${randomBytes(9).toString('hex')}` };
let text = readFileSync('.env', 'utf8');
for (const [name, value] of Object.entries(fresh)) {
  const line = new RegExp(`^\\s*${name}\\s*=.*$`, 'm');
  text = line.test(text) ? text.replace(line, `${name}=${value}`) : `${text.trimEnd()}\n${name}=${value}\n`;
}
writeFileSync('.env.new', text);
renameSync('.env.new', '.env');
console.log(`New values written to .env: ${Object.keys(fresh).join(', ')}. Restart the app to apply them.`);
