import type { Ball } from '../shared/types.ts';
import { config } from './config.ts';
import type { Forced } from './engine.ts';
import { HttpError } from './errors.ts';
import type { Bowled, Store } from './store.ts';

/**
 * Keeps every live match moving. Every instance runs a loop per live match, but only the holder of a
 * short lease on the match row bowls. If that instance dies, the lease runs out just
 * after its next ball was due and another instance carries on from the stored state.
 */
export class Simulator {
  private stopped = false;
  /** One pending timer per match being bowled. */
  private loops = new Map<string, NodeJS.Timeout | null>();
  private keeper?: NodeJS.Timeout;
  private store: Store;
  private onBall: (b: Bowled) => void;
  private owner: string;

  constructor(store: Store, onBall: (b: Bowled) => void, owner = config.instanceId) {
    this.store = store;
    this.onBall = onBall;
    this.owner = owner;
  }

  /** Runs the fixture list, and starts a loop for each match as it goes live. */
  async start(onChange: (matchIds: string[]) => void) {
    const check = async () => {
      if (this.stopped) return;
      try {
        const changed = await this.store.keepFixtures();
        for (const m of await this.store.liveMatches()) if (!this.loops.has(m.id)) this.run(m.id, m.loops ? config.ballIntervalMs : config.fixtureBallMs);
        if (changed.length) onChange(changed);
      } catch (e) { console.error('[fixtures]', (e as Error).message); }
      if (!this.stopped) this.keeper = setTimeout(check, 3000);
    };
    await check();
  }

  private run(matchId: string, every: number) {
    this.loops.set(matchId, null);
    let due = Date.now();
    const tick = async () => {
      if (this.stopped) return;
      let wait = every;
      try {
        const out = await this.store.bowl(matchId, { owner: this.owner, leaseMs: every + 400 });
        if ('waitMs' in out) { wait = out.waitMs + 20; due = Date.now() + wait; }
        else {
          this.onBall(out);
          // Aim at a fixed beat, so a slow write shortens the next wait instead of adding to it.
          due = Math.max(due + every, Date.now() + every / 2);
          wait = due - Date.now();
        }
        if ('ball' in out && out.ball.gameEnd && !this.demo(matchId)) return void this.loops.delete(matchId);
      } catch (e) {
        if (e instanceof HttpError) return void this.loops.delete(matchId); // finished by another instance
        console.error('[simulator]', (e as Error).message);
        wait = 1000;
        due = Date.now() + wait;
      }
      if (!this.stopped) this.loops.set(matchId, setTimeout(tick, wait));
    };
    void tick();
  }

  private demo = (matchId: string) => matchId === 'demo';

  /** Admin control: bowl extra deliveries at once, on top of the automatic ones. */
  async bowlNow(matchId: string, count: number, forced: Forced): Promise<Ball[]> {
    const out: Ball[] = [];
    for (let i = 0; i < count; i++) {
      const b = await this.store.bowl(matchId, { owner: this.owner, forced, manual: true });
      if ('waitMs' in b) break;
      this.onBall(b);
      out.push(b.ball);
    }
    return out;
  }

  stop() { this.stopped = true; clearTimeout(this.keeper); this.loops.forEach((t) => t && clearTimeout(t)); }
}
