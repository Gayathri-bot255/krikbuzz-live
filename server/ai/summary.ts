/** Innings summary with exactly 3 highlights, written when an innings ends. */
import { scorecard } from '../../shared/cricket.ts';
import type { Ball, InningsSummary } from '../../shared/types.ts';
import { namesAreGrounded, numbersAreGrounded } from './guard.ts';
import { llmJson } from './llm.ts';

export function summaryFacts(balls: Ball[], innings: 1 | 2) {
  const c = scorecard(balls).find((x) => x.innings === innings)!;
  const by = <T>(l: T[], f: (x: T) => number) => [...l].sort((a, b) => f(b) - f(a));
  return {
    team: c.team, against: c.bowlingTeam, total: `${c.runs}/${c.wickets}`, overs: c.overs, run_rate: c.runRate, target: c.target,
    result: balls.findLast((b) => b.result)?.result ?? null,
    top_batters: by(c.batting, (b) => b.runs).slice(0, 3).map(({ name, runs, balls, fours, sixes }) => ({ name, runs, balls, fours, sixes })),
    top_bowlers: by(c.bowling, (b) => b.wickets * 100 - b.runs).slice(0, 2).map(({ name, wickets, runs, overs }) => ({ name, figures: `${wickets}/${runs}`, overs })),
    biggest_over: by(c.overLines, (o) => o.runs)[0],
  };
}

export function summaryFromData(balls: Ball[], innings: 1 | 2): Omit<InningsSummary, 'game' | 'innings'> {
  const f = summaryFacts(balls, innings);
  const [bat] = f.top_batters;
  const [bowl] = f.top_bowlers;
  return {
    summary: `${f.team} finished on ${f.total} in ${f.overs} overs against ${f.against}, scoring at ${f.run_rate} an over.${f.result ? ` ${f.result}.` : ''}`,
    highlights: [
      `${bat.name} led the batting with ${bat.runs} off ${bat.balls} (${bat.fours}x4, ${bat.sixes}x6).`,
      `${bowl.name} was the pick of the bowlers with ${bowl.figures} from ${bowl.overs} overs.`,
      `Over ${f.biggest_over.over} was the biggest, with ${f.biggest_over.runs} runs off ${f.biggest_over.bowler}.`,
    ],
    source: 'data',
  };
}

const SYSTEM = `Write a short summary of one cricket innings from the JSON facts, for fans who missed it.
Use only those facts. Do not calculate, estimate or add any number. Name only players in the facts.
Reply with JSON only: {"summary":"<2 sentences>","highlights":["<under 18 words>","<under 18 words>","<under 18 words>"]}`;

export async function summarise(balls: Ball[], innings: 1 | 2): Promise<InningsSummary> {
  const facts = summaryFacts(balls, innings);
  const game = balls[0].game;
  const out = await llmJson<{ summary?: string; highlights?: string[] }>(SYSTEM, JSON.stringify(facts), { timeoutMs: 10_000, maxTokens: 700 });
  const ok = typeof out?.summary === 'string' && Array.isArray(out.highlights) && out.highlights.length === 3
    && [out.summary, ...out.highlights].every((t) => typeof t === 'string' && t.length < 400 && numbersAreGrounded(t, facts) && namesAreGrounded(t, facts));
  return ok ? { game, innings, summary: out!.summary!, highlights: out!.highlights!, source: 'ai' } : { game, innings, ...summaryFromData(balls, innings) };
}
