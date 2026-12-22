import type { Ball } from '../shared/types.ts';
import { config } from './config.ts';
import type { Forced } from './engine.ts';
import { HttpError } from './errors.ts';
import { LEASE_SLACK, type Bowled, type Store } from './store.ts';

/**
 * Keeps every live match moving. Every instance runs a loop per live match, but only the holder of a
 * short lease on the match row bowls. If that instance dies, the lease runs out just
 * after its next ball was due and another instance carries on from the stored state.
 */
export class Simulator {
  /** Goes up on every start and stop, so work left over from an earlier run ends itself. */
  private generation = 0;
  private running = false;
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
    if (this.running) return;
    this.running = true;
    const mine = ++this.generation;
    const check = async () => {
      if (mine !== this.generation) return;
      try {
        const changed = await this.store.keepFixtures();
        const live = await this.store.liveMatches();
        if (mine !== this.generation) return;
        for (const m of live) if (!this.loops.has(m.id)) this.run(m.id, m.loops ? config.ballIntervalMs : config.fixtureBallMs);
        if (changed.length) onChange(changed);
      } catch (e) { console.error('[fixtures]', (e as Error).message); }
      if (mine === this.generation) this.keeper = setTimeout(check, 3000);
    };
    await check();
  }

  private run(matchId: string, every: number) {
    const mine = this.generation;
    this.loops.set(matchId, null);
    let due = Date.now();
    const tick = async () => {
      if (mine !== this.generation) return;
      let wait = every;
      try {
        const out = await this.store.bowl(matchId, { owner: this.owner, leaseMs: every + LEASE_SLACK });
        if ('waitMs' in out) { wait = out.waitMs + 20; due = Date.now() + wait; }
        else {
          this.onBall(out);
          // Aim at a fixed beat, so a slow write shortens the next wait instead of adding to it.
          due = Math.max(due + every, Date.now() + every / 2);
          wait = due - Date.now();
        }
        if (mine !== this.generation) return;
        if ('ball' in out && out.ball.gameEnd && !this.demo(matchId)) return void this.loops.delete(matchId);
      } catch (e) {
        if (mine !== this.generation) return;
        if (e instanceof HttpError) return void this.loops.delete(matchId); // finished by another instance
        console.error('[simulator]', (e as Error).message);
        wait = 1000;
        due = Date.now() + wait;
      }
      this.loops.set(matchId, setTimeout(tick, wait));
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

  /** Can be started again. */
  stop() { this.running = false; this.generation++; clearTimeout(this.keeper); this.loops.forEach((t) => t && clearTimeout(t)); this.loops.clear(); }
}
