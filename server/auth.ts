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

export class Auth {
  private db: Db;
  constructor(db: Db) { this.db = db; }

  private session(row: any) {
    const user: User = { id: row.id, email: row.email, name: row.name, role: row.role };
    return { token: jwt.sign({ sub: user.id }, config.jwtSecret, { algorithm: 'HS256', expiresIn: '7d' }), user };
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
    await this.ensure(config.admin, 'admin', 'Match admin');
    await this.ensure(config.testFan, 'fan', 'Test fan');
  }

  private async ensure({ email, password }: { email: string | null; password: string | null }, role: 'admin' | 'fan', name: string) {
    if (!email || !password) return;
    await this.db.query(
      `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1,$2,$4,$3,$5)
       ON CONFLICT (email) DO UPDATE SET role = excluded.role, password_hash = excluded.password_hash`,
      [randomUUID(), email.toLowerCase(), await hashPassword(password), name, role]);
  }

  /** The role is read from the database on each request, never from the token. */
  required = async (req: Request, _res: Response, next: NextFunction) => {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new HttpError(401, 'not_logged_in', 'Log in to do that.');
    let id: string;
    try { id = (jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload).sub!; }
    catch { throw new HttpError(401, 'bad_token', 'Your session has expired. Log in again.'); }
    const [row] = await this.db.query('SELECT id, email, name, role FROM users WHERE id = $1', [id]);
    if (!row) throw new HttpError(401, 'bad_token', 'Your session has expired. Log in again.');
    req.user = row;
    next();
  };

  adminOnly = (req: Request, _res: Response, next: NextFunction) => {
    if (req.user?.role !== 'admin') throw new HttpError(403, 'admin_only', 'Only an admin can do that.');
    next();
  };
}
