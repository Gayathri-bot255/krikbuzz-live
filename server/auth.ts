import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Db } from './db.ts';
import { config } from './config.ts';
import { HttpError } from './errors.ts';
import type { User } from '../shared/types.ts';

const derive = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 64)).toString('hex')}`;
}
async function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}
const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(64)}`;

declare global { namespace Express { interface Request { user?: User } } }

type Login = { email: string | null; password: string | null };

export class Auth {
  private db: Db;
  constructor(db: Db) { this.db = db; }

  private session(row: any) {
    const user: User = { id: row.id, email: row.email, name: row.name, role: row.role };
    return { token: jwt.sign({ sub: user.id, v: row.token_version }, config.jwtSecret, { algorithm: 'HS256', expiresIn: '7d' }), user };
  }

  /** Sign-up always creates a fan. A `role` in the request body is ignored. */
  async signup(email: string, password: string, name: string) {
    const rows = await this.db.query(
      `INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING RETURNING *`,
      [randomUUID(), email, name, await hashPassword(password)]);
    if (!rows.length) throw new HttpError(409, 'email_taken', 'That email already has an account. Log in instead.');
    return this.session(rows[0]);
  }

  async login(email: string, password: string) {
    const [row] = await this.db.query('SELECT * FROM users WHERE email = $1', [email]);
    // Hash even when the email is unknown, so timing does not reveal who has an account.
    const ok = await verifyPassword(password, row?.password_hash ?? DUMMY);
    if (!row || !ok) throw new HttpError(401, 'bad_credentials', 'Wrong email or password.');
    return this.session(row);
  }

  /** The admin and the reviewers' test fan both come from the server's own environment. There is no other way to become an admin. */
  async ensureAccounts() {
    await this.applyAccounts({ at: config.credentialsAt, admin: config.admin, fan: config.testFan });
  }

  /**
   * Brings the two accounts in line with the settings. A changed password replaces the stored one and ends the
   * account's sessions; an unchanged one is left alone. An account no longer named in the settings is locked.
   */
  async applyAccounts(want: { at: number; admin: Login; fan: Login }) {
    const [saved] = await this.db.query(`SELECT value FROM settings WHERE key = 'accounts'`);
    const before = (saved?.value ?? {}) as { at?: number; emails?: string[] };
    if ((before.at ?? 0) > want.at) { console.log('[accounts] newer logins are already in place, so these were not applied'); return; }
    await this.ensure(want.admin, 'admin', 'Match admin');
    await this.ensure(want.fan, 'fan', 'Test fan');
    const emails = [want.admin, want.fan].flatMap((a) => (a.email && a.password ? [a.email.toLowerCase()] : []));
    const old = (before.emails ?? []).filter((e) => !emails.includes(e));
    if (want.admin.email && want.admin.password) old.push(...(await this.db.query(`SELECT email FROM users WHERE role = 'admin' AND email <> $1`, [want.admin.email.toLowerCase()])).map((r) => r.email as string));
    for (const email of new Set(old)) {
      await this.db.query(`UPDATE users SET role = 'fan', password_hash = $2, token_version = token_version + 1 WHERE email = $1`, [email, await hashPassword(randomBytes(32).toString('hex'))]);
    }
    await this.db.query(`INSERT INTO settings VALUES ('accounts', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [JSON.stringify({ at: want.at, emails })]);
  }

  private async ensure({ email, password }: Login, role: 'admin' | 'fan', name: string) {
    if (!email || !password) return;
    const [row] = await this.db.query('SELECT role, password_hash FROM users WHERE email = $1', [email.toLowerCase()]);
    if (row?.role === role && await verifyPassword(password, row.password_hash)) return;
    await this.db.query(
      `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1,$2,$4,$3,$5)
       ON CONFLICT (email) DO UPDATE SET role = excluded.role, password_hash = excluded.password_hash, token_version = users.token_version + 1`,
      [randomUUID(), email.toLowerCase(), await hashPassword(password), name, role]);
  }

  /** The role is read from the database on each request, never from the token. */
  required = async (req: Request, _res: Response, next: NextFunction) => {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new HttpError(401, 'not_logged_in', 'Log in to do that.');
    let claims: jwt.JwtPayload;
    try { claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload; }
    catch { throw new HttpError(401, 'bad_token', 'Your session has expired. Log in again.'); }
    const [row] = await this.db.query('SELECT id, email, name, role FROM users WHERE id = $1 AND token_version = $2', [claims.sub, claims.v ?? 0]);
    if (!row) throw new HttpError(401, 'bad_token', 'Your session has expired. Log in again.');
    req.user = row;
    next();
  };

  adminOnly = (req: Request, _res: Response, next: NextFunction) => {
    if (req.user?.role !== 'admin') throw new HttpError(403, 'admin_only', 'Only an admin can do that.');
    next();
  };
}
