import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Running } from '../server/app.ts';
import { Auth } from '../server/auth.ts';
import { cleanSetting, scrub } from '../server/clean.ts';
import type { Db } from '../server/db.ts';

vi.hoisted(() => Object.assign(process.env, { ADMIN_EMAIL: 'admin@test.in', ADMIN_PASSWORD: 'admin-old-1', TEST_FAN_EMAIL: 'fan@test.in', TEST_FAN_PASSWORD: 'fan-old-1', DATABASE_URL: '', REDIS_URL: '', CRICKET_API_KEY: '' }));

/** Loads the settings again with other values. Undefined removes one. */
async function configWith(over: Record<string, string>) {
  const before = { ...process.env };
  vi.resetModules();
  Object.assign(process.env, { DATABASE_URL: '', REDIS_URL: '', ...over });
  try { return (await import('../server/config.ts')).config; } finally { process.env = before; }
}

describe('settings', () => {
  it('repairs a line pasted twice, quotes and spaces, and leaves good values alone', () => {
    expect(cleanSetting('REDIS_URL', 'REDIS_URL=redis://u:p@h:1')).toBe('redis://u:p@h:1');
    expect(cleanSetting('REDIS_URL', ' REDIS_URL="REDIS_URL=redis://u:p@h:1" ')).toBe('redis://u:p@h:1');
    expect(cleanSetting('KEY', 'abc=KEY=')).toBe('abc=KEY=');
  });
  it('takes passwords out of messages', () => {
    expect(scrub('connect ENOENT //default:hunter22@host:1')).toBe('connect ENOENT //***@host:1');
    expect(scrub('bad key abcdef123', 'abcdef123', null)).toBe('bad key ***');
  });
  it('uses the repaired Redis address, and turns Redis off without printing a bad one', async () => {
    expect((await configWith({ REDIS_URL: 'REDIS_URL=redis://u:p@h:1' })).redisUrl).toBe('redis://u:p@h:1');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await configWith({ REDIS_URL: 'u:hunter22@h' })).redisUrl).toBeNull();
    expect(log.mock.calls.join()).toContain('REDIS_URL is not');
    expect(log.mock.calls.join()).not.toContain('hunter22');
    log.mockRestore();
  });
  it('refuses to start on Vercel without a database, and never prints a bad address', async () => {
    await expect(configWith({ VERCEL: '1' })).rejects.toThrow('DATABASE_URL must be set');
    await expect(configWith({ DATABASE_URL: 'x:hunter22@h' })).rejects.toThrow(/^DATABASE_URL is not a postgres:\/\/ address\.$/);
  });
  it('keeps a computer apart from the live site on the same Redis, and servers of one site together', async () => {
    const url = (host: string) => ({ DATABASE_URL: `postgres://u:p@${host}/db` });
    const [pooled, direct, other, local] = [await configWith(url('ep-1-pooler.x.tech')), await configWith(url('ep-1.x.tech')), await configWith(url('ep-2.x.tech')), await configWith({})].map((c) => c.namespace);
    expect(pooled).toBe(direct);
    expect(new Set([pooled, other, local]).size).toBe(3);
  });
  it('gives push services a real contact', async () => {
    expect((await configWith({ VAPID_SUBJECT: 'mailto:you@example.com', VERCEL_PROJECT_PRODUCTION_URL: 'site.vercel.app' })).vapidSubject).toBe('https://site.vercel.app');
    expect((await configWith({ VAPID_SUBJECT: 'mailto:me@site.in' })).vapidSubject).toBe('mailto:me@site.in');
  });
});

describe('changing the logins', () => {
  let db: Db; let app: Running; let base = '';
  beforeAll(async () => {
    db = await (await import('../server/db.ts')).openDb({ url: null, dir: 'memory://' });
    app = await (await import('../server/app.ts')).createApp(db, { simulate: false });
    await new Promise<void>((r) => app.server.listen(0, r));
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/api`;
  }, 60_000);
  afterAll(async () => { await app?.close(); await db?.close(); });
  const post = async (path: string, body: unknown, token?: string) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
  const login = (email: string, password: string) => post('/auth/login', { email, password });
  const me = async (token: string) => (await fetch(`${base}/auth/me`, { headers: { authorization: `Bearer ${token}` } })).status;
  const fan = { email: 'fan@test.in', password: 'fan-old-1' };
  const apply = (at: number, admin: { email: string; password: string }, f = fan) => new Auth(db).applyAccounts({ at, admin, fan: f });

  it('leaves sessions alone when nothing changed', async () => {
    const { token } = (await login('admin@test.in', 'admin-old-1')).body;
    await apply(1, { email: 'admin@test.in', password: 'admin-old-1' });
    expect(await me(token)).toBe(200);
  });
  it('replaces the stored password, and ends only that account\'s sessions', async () => {
    const admin = (await login('admin@test.in', 'admin-old-1')).body.token;
    const other = (await login('fan@test.in', 'fan-old-1')).body.token;
    await apply(2, { email: 'admin@test.in', password: 'admin-new-2' });
    expect([await me(admin), await me(other)]).toEqual([401, 200]);
    expect((await post('/matches/demo/simulate', {}, admin)).status).toBe(401);
    expect((await login('admin@test.in', 'admin-old-1')).status).toBe(401);
    const again = (await login('admin@test.in', 'admin-new-2')).body;
    expect([again.user.role, await me(again.token)]).toEqual(['admin', 200]);
    expect(again.user).not.toHaveProperty('token_version');
  });
  it('does not let an older deployment put the old password back', async () => {
    await apply(1, { email: 'admin@test.in', password: 'admin-old-1' });
    expect((await login('admin@test.in', 'admin-old-1')).status).toBe(401);
    expect((await login('admin@test.in', 'admin-new-2')).status).toBe(200);
  });
  it('gives no admin rights to someone who signed up with the admin email first', async () => {
    const early = (await post('/auth/signup', { email: 'boss@test.in', password: 'secret-1', name: 'Early' })).body.token;
    await apply(3, { email: 'boss@test.in', password: 'boss-pass-1' });
    expect(await me(early)).toBe(401);
    expect((await login('boss@test.in', 'secret-1')).status).toBe(401);
  });
  it('locks accounts that are no longer in the settings', async () => {
    expect((await login('admin@test.in', 'admin-new-2')).status).toBe(401);
    await apply(4, { email: 'boss@test.in', password: 'boss-pass-1' }, { email: 'fan2@test.in', password: 'fan-two-1' });
    expect((await login('fan@test.in', 'fan-old-1')).status).toBe(401);
    expect((await login('fan2@test.in', 'fan-two-1')).body.user.role).toBe('fan');
    expect(await db.query(`SELECT email FROM users WHERE role = 'admin'`)).toEqual([{ email: 'boss@test.in' }]);
  });
});
