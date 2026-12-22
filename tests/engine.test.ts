import { describe, expect, it } from 'vitest';
import { currentOver, isOverOpen, newGame, nextBall, type Sides, type SimState } from '../server/engine.ts';
import { ALL_PLAYERS, FIXTURES, TEAMS, eleven } from '../server/teams.ts';
import { bucketFor, nextOverAfter, oversText, pointsFor, runRate, scorecard } from '../shared/cricket.ts';
import type { Ball } from '../shared/types.ts';

/** Small seeded generator so a failure can be replayed. */
function seeded(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const SIDES: Sides = [eleven(TEAMS.MUM), eleven(TEAMS.DEL)];
function playGame(seed: number): Ball[] {
  const rng = seeded(seed);
  let state = newGame(1);
  const balls: Ball[] = [];
  while (state.game === 1) {
    const step = nextBall(state, SIDES, rng);
    balls.push({ ...step.ball, matchId: 'x', seq: balls.length + 1, at: '' });
    state = step.state;
  }
  return balls;
}

describe('cricket rules, over 300 full matches', () => {
  const games = Array.from({ length: 300 }, (_, i) => playGame(i + 1));

  it('the scorecard rebuilt from balls equals the running score on the last ball', () => {
    for (const g of games) for (const card of scorecard(g)) {
      const last = g.findLast((b) => b.innings === card.innings)!;
      expect(card).toMatchObject({ runs: last.score.runs, wickets: last.score.wickets, overs: last.score.overs, runRate: last.score.runRate });
      expect(card.batting.reduce((n, b) => n + b.runs, 0) + card.extras.total).toBe(card.runs);
      expect(card.bowling.reduce((n, b) => n + b.runs, 0) + card.extras.bye + card.extras.legbye).toBe(card.runs);
      expect(card.overLines.reduce((n, o) => n + o.runs, 0)).toBe(card.runs);
      expect(card.batting.filter((b) => b.out)).toHaveLength(card.wickets);
    }
  });

  it('every completed over has exactly six legal balls, and wides and no-balls are bowled again', () => {
    for (const g of games) for (const card of scorecard(g)) {
      const list = g.filter((b) => b.innings === card.innings);
      for (let o = 1; o < list[list.length - 1].over; o++) expect(list.filter((b) => b.over === o && b.legal)).toHaveLength(6);
      list.forEach((b, i) => { if (!b.legal && list[i + 1]) expect(list[i + 1].label).toBe(b.label); });
    }
  });

  it('no bowler exceeds 4 overs or bowls two in a row, and nobody bats after getting out', () => {
    for (const g of games) for (const card of scorecard(g)) {
      card.bowling.forEach((b) => expect(b.legalBalls).toBeLessThanOrEqual(24));
      card.overLines.slice(1).forEach((o, i) => expect(o.bowler).not.toBe(card.overLines[i].bowler));
      const out = new Set<string>();
      for (const b of g.filter((x) => x.innings === card.innings)) {
        expect(out.has(b.batter) || out.has(b.nonStriker) || b.batter === b.nonStriker).toBe(false);
        if (b.wicket) out.add(b.wicket.player);
      }
    }
  });

  it('innings end at 20 overs, 10 wickets or the target, with the right result', () => {
    for (const g of games) {
      const [first, second] = scorecard(g);
      expect(second.target).toBe(first.runs + 1);
      const end = g[g.length - 1];
      expect(end.gameEnd).toBe(true);
      expect(first.legalBalls === 120 || first.wickets === 10).toBe(true);
      if (second.runs > first.runs) expect(end.result).toBe(`${second.team} won by ${10 - second.wickets} wicket${second.wickets === 9 ? '' : 's'}`);
      else if (second.runs === first.runs) expect(end.result).toBe('Match tied');
      else expect(end.result).toBe(`${first.team} won by ${first.runs - second.runs} run${first.runs - second.runs === 1 ? '' : 's'}`);
      expect(g.filter((b) => b.inningsEnd)).toHaveLength(2);
    }
  });

  it('a free hit follows every no-ball, and only a run out can fall on one', () => {
    for (const g of games) g.forEach((b, i) => {
      if (b.extraType === 'noball' && !b.inningsEnd) expect(g[i + 1].freeHit).toBe(true);
      if (b.freeHit && b.wicket) expect(b.wicket.kind).toBe('run out');
    });
  });
});

describe('overs, run rate and scoring of predictions', () => {
  it('counts overs in legal balls', () => {
    expect([0, 5, 6, 27, 120].map(oversText)).toEqual(['0.0', '0.5', '1.0', '4.3', '20.0']);
    expect(runRate(50, 27)).toBe(11.11);
    expect(runRate(4, 0)).toBe(0);
  });
  it('places runs in the right bucket at the edges', () => {
    expect([0, 5, 6, 10, 11, 36].map(bucketFor)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  });
  it('gives 10 for the right bucket, 3 for the next one, 0 for two away', () => {
    expect(pointsFor('6-10', '6-10')).toBe(10);
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('0-5', '11+')).toBe(0);
  });
  it('locks an over on its first delivery, even a wide', () => {
    let s: SimState = newGame(1);
    expect(isOverOpen(s, { innings: 1, over: 1 })).toBe(true);
    s = nextBall(s, SIDES, Math.random, 'wide').state;
    expect(currentOver(s)).toBe(1);
    expect(isOverOpen(s, { innings: 1, over: 1 })).toBe(false);
    expect(isOverOpen(s, { innings: 1, over: 2 })).toBe(true);
    for (let i = 0; i < 6; i++) s = nextBall(s, SIDES, Math.random, 'dot').state;
    expect(isOverOpen(s, { innings: 1, over: 1 })).toBe(false);
    expect(isOverOpen(s, { innings: 1, over: 2 })).toBe(true);
    expect(isOverOpen({ ...s, innings: 2 }, { innings: 1, over: 20 })).toBe(false);
  });
  it('names the next over to predict', () => {
    const b = { game: 1, innings: 1 as const, over: 7, inningsEnd: false, gameEnd: false };
    expect(nextOverAfter(b)).toEqual({ game: 1, innings: 1, over: 8 });
    expect(nextOverAfter({ ...b, over: 20 })).toEqual({ game: 1, innings: 2, over: 1 });
    expect(nextOverAfter({ ...b, innings: 2, over: 20 })).toBeNull();
    expect(nextOverAfter({ ...b, innings: 2, gameEnd: true, inningsEnd: true })).toEqual({ game: 2, innings: 1, over: 1 });
  });
});

describe('toss, teams and fixtures', () => {
  it('the side that wins the toss bats, or puts the other side in', () => {
    const first = (winner: 0 | 1, decision: 'bat' | 'bowl') => nextBall(newGame(1, { winner, decision }), SIDES).ball.battingTeam;
    expect([first(0, 'bat'), first(0, 'bowl'), first(1, 'bat'), first(1, 'bowl')]).toEqual(['Mumbai Mavericks', 'Delhi Dynamos', 'Delhi Dynamos', 'Mumbai Mavericks']);
  });
  it('every squad has 13 players, one keeper, a captain in the eleven, and enough bowlers', () => {
    expect(Object.keys(TEAMS)).toHaveLength(8);
    for (const t of Object.values(TEAMS)) {
      expect(t.players).toHaveLength(13);
      expect(t.players.filter((p) => p.role === 'Wicketkeeper')).toHaveLength(1);
      expect(t.captain).toBeLessThanOrEqual(11);
      expect(eleven(t).players.filter((p) => p.bowl).length).toBeGreaterThanOrEqual(5);
    }
  });
  it('no two players share a full name or surname, so commentary and questions cannot mix them up', () => {
    expect(new Set(ALL_PLAYERS).size).toBe(104);
    expect(new Set(ALL_PLAYERS.map((n) => n.split(' ')[1].toLowerCase())).size).toBe(104);
  });
  it('fixtures cover every pairing once and no team is in two matches running', () => {
    expect(new Set(FIXTURES.map((f) => [...f].sort().join())).size).toBe(15);
    FIXTURES.forEach((f, i) => expect(f.some((t) => FIXTURES[(i + 1) % 15].includes(t))).toBe(false));
  });
});
