/**
 * Builds shared/win-model.json: how many more runs a side makes, on average and in spread,
 * from every combination of balls left and wickets down. Measured by playing the simulator.
 * Run again after changing the simulator:  npx tsx scripts/fit-win-model.ts
 */
import { writeFileSync } from 'node:fs';
import { newGame, nextBall, type Sides } from '../server/engine.ts';
import { TEAMS, eleven } from '../server/teams.ts';

const N = 700;
const list = Object.values(TEAMS).map(eleven);
const mean: number[][] = [];
const sd: number[][] = [];
for (let overs = 1; overs <= 20; overs++) {
  mean.push([]); sd.push([]);
  for (let down = 0; down < 10; down++) {
    let sum = 0; let squares = 0;
    for (let i = 0; i < N; i++) {
      const sides: Sides = [list[i % 8], list[(i + 3) % 8]];
      let s = { ...newGame(1), legalBalls: 120 - overs * 6, wickets: down, striker: down, nonStriker: down + 1, nextBatter: down + 2 };
      let runs = 0;
      for (;;) { const step = nextBall(s, sides); runs += step.ball.runs; if (step.ball.inningsEnd) break; s = step.state; }
      sum += runs; squares += runs * runs;
    }
    const m = sum / N;
    mean[overs - 1].push(Math.round(m * 10) / 10);
    sd[overs - 1].push(Math.round(Math.sqrt(squares / N - m * m) * 10) / 10);
  }
}
writeFileSync('shared/win-model.json', JSON.stringify({ note: 'Rows: overs left 1 to 20. Columns: wickets down 0 to 9. Made by scripts/fit-win-model.ts', mean, sd }));
console.log('20 overs, none down:', mean[19][0], '+/-', sd[19][0]);
