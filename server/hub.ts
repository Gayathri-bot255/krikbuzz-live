import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { Bus } from './bus.ts';
import type { Store } from './store.ts';
import { config } from './config.ts';
import type { Ball } from '../shared/types.ts';

interface Client {
  ws: WebSocket;
  /** Highest ball seq this fan has been sent. The only thing that decides what they get next. */
  seq: number;
  replaying: boolean;
  alive: boolean;
}
interface Room {
  clients: Set<Client>;
  /** Highest seq this instance has seen, for spotting a ball Redis failed to deliver. */
  seen: number;
  queue: Promise<void>;
}

const PAGE = 500;
const MAX_BUFFER = 2 * 1024 * 1024;

/**
 * WebSocket fan-out. The guarantee, per client: balls arrive in seq order, with no
 * gap and no duplicate, missed ones before live ones.
 */
export class Hub {
  private rooms = new Map<string, Room>();
  private wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  private remote = new Map<string, { fans: number; at: number }>();
  private timers: NodeJS.Timeout[] = [];
  private store: Store;
  private bus: Bus;
  /** Set on serverless hosts: bring the match up to date before a fan joins, and run it only while fans are connected. */
  private onDemand?: { before(): Promise<void>; active(yes: boolean): void };

  constructor(store: Store, bus: Bus, onDemand?: Hub['onDemand']) {
    this.onDemand = onDemand;
    this.store = store;
    this.bus = bus;
    bus.subscribe((e) => {
      if (e.message.type === '_fans') this.remote.set(`${e.matchId}:${e.origin}`, { fans: e.message.fans, at: Date.now() });
      else if (e.message.type === 'ball') this.onBall(e.matchId, e.message);
      else this.send(e.matchId, JSON.stringify(e.message));
    });
  }

  attach(server: Server) {
    server.on('upgrade', async (req, socket, head) => {
      const reject = (line: string) => { socket.write(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); socket.destroy(); };
      socket.on('error', () => {});
      try {
        const url = new URL(req.url ?? '/', 'http://localhost');
        // Vercel may show the function's own path here instead of the one the browser asked for.
        if (url.pathname !== '/ws' && !(this.onDemand && url.pathname === '/api/server')) return reject('404 Not Found');
        const matchId = url.searchParams.get('matchId') ?? '';
        const raw = url.searchParams.get('since');
        if (raw && !/^\d{1,9}$/.test(raw)) return reject('400 Bad Request');
        await this.onDemand?.before();
        const range = await this.store.seqRange(matchId);
        if (!range) return reject('404 Not Found');
        this.wss.handleUpgrade(req, socket, head, (ws) => {
          // No `since`: only live balls. A `since` ahead of us (e.g. after a data reset) is clamped so the fan still gets live balls.
          const since = raw ? Math.min(Number(raw), range.last) : range.last;
          void this.join(ws, matchId, since, range);
        });
      } catch (e) {
        console.error('[ws] upgrade failed:', (e as Error).message);
        reject('503 Service Unavailable');
      }
    });

    this.timers.push(setInterval(() => {
      for (const room of this.rooms.values()) for (const c of room.clients) {
        if (!c.alive) { c.ws.terminate(); continue; }
        c.alive = false;
        c.ws.ping();
      }
    }, 25_000));
    this.timers.push(setInterval(() => {
      for (const [matchId, room] of this.rooms) {
        this.bus.publish(matchId, { type: '_fans', fans: room.clients.size });
        this.send(matchId, JSON.stringify({ type: 'presence', fans: this.fans(matchId) }));
      }
    }, 5000));
  }

  /** Fans watching across all instances. */
  fans(matchId: string) {
    let n = this.rooms.get(matchId)?.clients.size ?? 0;
    for (const [key, r] of this.remote) {
      if (key.startsWith(`${matchId}:`) && !key.endsWith(config.instanceId) && Date.now() - r.at < 15_000) n += r.fans;
    }
    return n;
  }

  /** Matches with a fan connected to this instance. */
  watched() { return [...this.rooms].filter(([, r]) => r.clients.size > 0).map(([id]) => id); }

  private tellActive() { this.onDemand?.active([...this.rooms.values()].some((r) => r.clients.size > 0)); }

  private room(matchId: string): Room {
    let r = this.rooms.get(matchId);
    if (!r) this.rooms.set(matchId, (r = { clients: new Set(), seen: 0, queue: Promise.resolve() }));
    return r;
  }

  private async join(ws: WebSocket, matchId: string, since: number, range: { last: number; oldest: number }) {
    const room = this.room(matchId);
    const client: Client = { ws, seq: since, replaying: true, alive: true };
    ws.on('pong', () => { client.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => { room.clients.delete(client); this.tellActive(); });
    // Join before replaying: a ball bowled during the replay is then picked up by the loop below.
    room.clients.add(client);
    this.tellActive();
    room.seen = Math.max(room.seen, range.last);
    ws.send(JSON.stringify({ type: 'hello', matchId, lastSeq: range.last, oldestSeq: range.oldest, since }));
    try {
      await this.catchUp(matchId, client);
    } catch (e) {
      console.error('[ws] replay failed:', (e as Error).message);
      ws.close(1011, 'replay failed'); // the client reconnects with its last seq and nothing is lost
    }
  }

  /** Send everything after client.seq from storage until there is nothing left, then go live. */
  private async catchUp(matchId: string, client: Client) {
    const room = this.room(matchId);
    client.replaying = true;
    const from = client.seq;
    let replayed = 0;
    while (client.ws.readyState === WebSocket.OPEN) {
      const page = await this.store.ballsSince(matchId, client.seq, PAGE);
      for (const b of page) { client.ws.send(JSON.stringify(b)); client.seq = b.seq; replayed++; }
      // No await between this check and leaving replay mode, so no ball can slip in between.
      if (page.length < PAGE && client.seq >= room.seen) break;
      if (!page.length) break;
    }
    client.replaying = false;
    if (client.ws.readyState === WebSocket.OPEN) client.ws.send(JSON.stringify({ type: 'live', seq: client.seq, replayed, from }));
  }

  /** Balls of one match are handled strictly one after another. */
  private onBall(matchId: string, ball: Ball) {
    const room = this.room(matchId);
    room.queue = room.queue.then(async () => {
      if (ball.seq <= room.seen) return;
      const batch = room.seen && ball.seq > room.seen + 1 ? await this.store.ballsSince(matchId, room.seen) : [ball];
      for (const b of batch.length ? batch : [ball]) this.fanOut(matchId, room, b);
    }).catch((e) => console.error('[hub]', (e as Error).message));
  }

  private fanOut(matchId: string, room: Room, ball: Ball) {
    room.seen = Math.max(room.seen, ball.seq);
    const payload = JSON.stringify(ball); // serialised once, whatever the number of fans
    for (const c of room.clients) {
      if (c.replaying || ball.seq <= c.seq || c.ws.readyState !== WebSocket.OPEN) continue;
      if (c.ws.bufferedAmount > MAX_BUFFER) { c.ws.terminate(); continue; } // too slow: let them reconnect and replay
      if (ball.seq > c.seq + 1) { void this.catchUp(matchId, c).catch(() => c.ws.terminate()); continue; }
      c.ws.send(payload);
      c.seq = ball.seq;
    }
  }

  private send(matchId: string, payload: string) {
    for (const c of this.rooms.get(matchId)?.clients ?? []) {
      if (c.ws.readyState === WebSocket.OPEN && c.ws.bufferedAmount < MAX_BUFFER) c.ws.send(payload);
    }
  }

  close() {
    this.timers.forEach(clearInterval);
    for (const room of this.rooms.values()) for (const c of room.clients) c.ws.close(1001, 'server restarting');
    this.wss.close();
  }
}
