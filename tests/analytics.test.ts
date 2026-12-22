import { describe, expect, it } from 'vitest';
import { newGame, nextBall, type Sides } from '../server/engine.ts';
import { TEAMS, eleven } from '../server/teams.ts';
import { analyse, catchUp, projected, winChance } from '../shared/analytics.ts';
import { scorecard } from '../shared/cricket.ts';
import type { Ball } from '../shared/types.ts';

const SIDES: Sides = [eleven(TEAMS.CHM), eleven(TEAMS.BLM)];
function play(): Ball[] {
  let s = newGame(1);
  const balls: Ball[] = [];
  while (s.game === 1) { const step = nextBall(s, SIDES); balls.push({ ...step.ball, matchId: 'x', seq: balls.length + 1, at: '' }); s = step.state; }
  return balls;
}
const games = Array.from({ length: 600 }, play);

describe('analytics add up to the scorecard', () => {
  it('in every phase, over, source of runs and ball outcome', () => {
    for (const g of games.slice(0, 100)) for (const card of scorecard(g)) {
      const a = analyse(g, card);
      expect(a.boundaryRuns + a.runningRuns + a.extras).toBe(card.runs);
      expect(a.phases.reduce((n, p) => n + p.runs, 0)).toBe(card.runs);
      expect(a.phases.reduce((n, p) => n + p.wickets, 0)).toBe(card.wickets);
      expect(a.overs.at(-1)).toMatchObject({ total: card.runs, rate: card.runRate });
      expect(a.runningRuns).toBeGreaterThanOrEqual(0);
    }
  });
  it('gives no projection before an over is bowled', () => {
    expect(projected(scorecard(games[0].slice(0, 3))[0])).toBeNull();
    expect(projected(scorecard(games[0].slice(0, 40))[0])).toBeGreaterThan(20);
  });
  it('recaps in whole sentences at any point', () => {
    for (let n = 1; n <= games[0].length; n += 7) for (const line of catchUp(games[0].slice(0, n))) expect(line).not.toMatch(/undefined|NaN|null/);
  });
});

describe('win probability', () => {
  it('is certain once the match is over', () => {
    for (const g of games.slice(0, 50)) {
      const last = g.at(-1)!;
      const second = last.score.runs >= last.score.target!;
      if (last.result !== 'Match tied') expect(winChance(last)).toBe(second ? 1 : 0);
    }
  });
  it('is honest: sides given about 30% win about 30% of the time', () => {
    const bins = Array.from({ length: 5 }, () => ({ said: 0, won: 0, n: 0 }));
    for (const g of games) {
      const winner = /^(.*) won/.exec(g.at(-1)!.result!)?.[1];
      for (const b of [30, 90, 150, 190].map((i) => g[i]).filter((b) => b && !b.gameEnd)) {
        const p = winChance(b);
        const bin = bins[Math.min(4, Math.floor(p * 5))];
        bin.said += p; bin.won += winner === b.battingTeam ? 1 : 0; bin.n++;
      }
    }
    console.log(bins.map((b) => `said ${(b.said / b.n).toFixed(2)} won ${(b.won / b.n).toFixed(2)} (${b.n})`).join(' | '));
    for (const b of bins) if (b.n > 80) expect(Math.abs(b.said - b.won) / b.n).toBeLessThan(0.13);
  });
});
