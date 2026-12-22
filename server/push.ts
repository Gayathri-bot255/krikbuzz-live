import * as webpush from 'web-push';
import type { Db } from './db.ts';
import { config } from './config.ts';
import { HttpError } from './errors.ts';
import type { Ball } from '../shared/types.ts';

// Only real browser push services, so a subscription can't point this server at an internal address.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;

/** Wicket alerts through the Web Push standard. */
export class Push {
  publicKey = '';
  private db: Db;
  constructor(db: Db) { this.db = db; }

  async init() {
    // Keys are made once and kept in the database, so subscriptions survive a redeploy.
    const fresh = webpush.generateVAPIDKeys();
    await this.db.query(`INSERT INTO settings VALUES ('vapid', $1) ON CONFLICT DO NOTHING`, [JSON.stringify(fresh)]);
    const [{ value }] = await this.db.query(`SELECT value FROM settings WHERE key = 'vapid'`);
    webpush.setVapidDetails(config.vapidSubject, value.publicKey, value.privateKey);
    this.publicKey = value.publicKey;
  }

  async subscribe(userId: string, matchId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
    const url = new URL(sub.endpoint);
    if (url.protocol !== 'https:' || !PUSH_HOSTS.test(url.hostname)) throw new HttpError(400, 'bad_endpoint', 'That is not a browser push address.');
    await this.db.query(
      `INSERT INTO wicket_alerts (endpoint, user_id, match_id, keys) VALUES ($1,$2,$3,$4)
       ON CONFLICT (endpoint, match_id) DO UPDATE SET user_id = excluded.user_id, keys = excluded.keys`,
      [sub.endpoint, userId, matchId, JSON.stringify(sub.keys)]);
  }

  async isOn(matchId: string, endpoint: string) {
    return (await this.db.query('SELECT 1 FROM wicket_alerts WHERE endpoint = $1 AND match_id = $2', [endpoint, matchId])).length > 0;
  }

  unsubscribe(userId: string, matchId: string, endpoint: string) {
    return this.db.query('DELETE FROM wicket_alerts WHERE endpoint = $1 AND user_id = $2 AND match_id = $3', [endpoint, userId, matchId]);
  }

  async wicket(b: Ball) {
    const subs = await this.db.query('SELECT endpoint, keys FROM wicket_alerts WHERE match_id = $1', [b.matchId]);
    const payload = JSON.stringify({
      title: `Wicket! ${b.battingTeam} ${b.score.runs}/${b.score.wickets}`,
      body: `${b.wicket!.player} ${b.wicket!.kind}, bowler ${b.bowler}. Over ${b.label}.`,
      url: `/#${b.matchId}`, tag: `wicket-${b.matchId}`,
    });
    await Promise.allSettled(subs.map((s: any) => webpush.sendNotification(s, payload, { TTL: 60, urgency: 'high', timeout: 5000 })
      .catch((e: any) => (e.statusCode === 404 || e.statusCode === 410) ? this.db.query('DELETE FROM wicket_alerts WHERE endpoint = $1', [s.endpoint]) : undefined)));
  }
}
