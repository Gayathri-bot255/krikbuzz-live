import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { BarChart3 } from 'lucide-react';
import { analyse, type Analysis, type OverPoint } from '../../shared/analytics.ts';
import { oversOf, short, side, useApp } from './ctx.ts';
import { Card, Empty, Seg } from './parts.tsx';

const W = 640;
const H = 250;
const PAD = { l: 38, r: 14, t: 14, b: 28 };
const FLOOR = H - PAD.b;
const along = (overs: number) => (over: number) => PAD.l + (over * (W - PAD.l - PAD.r)) / overs;
const every = (overs: number, step: number) => Array.from({ length: Math.floor(overs / step) }, (_, i) => (i + 1) * step);

function scale(max: number) {
  const step = [2, 3, 4, 5, 10, 20, 25, 40, 50, 100].find((s) => max / s <= 5) ?? 100;
  const top = Math.max(Math.ceil(max / step), 1) * step;
  return { ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step), y: (v: number) => FLOOR - (v * (FLOOR - PAD.t)) / top };
}
const Grid = ({ ticks, y, marks, centre, at }: { at: (over: number) => number; ticks: number[]; y: (v: number) => number; marks: number[]; centre?: boolean }) => (
  <>{ticks.map((t) => <g key={t}><line className="grid" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} /><text x={PAD.l - 10} y={y(t) + 4} textAnchor="end">{t}</text></g>)}
    {marks.map((o) => <text key={o} x={at(o - (centre ? 0.5 : 0))} y={H - 7} textAnchor="middle">{o}</text>)}</>
);
function column(cx: number, w: number, y: number) {
  const h = FLOOR - y;
  const r = Math.min(3, h, w / 2);
  return `M${cx - w / 2} ${FLOOR}V${y + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${FLOOR}z`;
}
/** Pointing at a chart, or the arrow keys, picks an over. */
function usePick(centre: boolean, overs: number) {
  const [over, setOver] = useState<number | null>(null);
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const o = Math.round((((e.clientX - box.left) * W) / box.width - PAD.l) / ((W - PAD.l - PAD.r) / overs) + (centre ? 0.5 : 0));
    setOver(o >= 1 && o <= overs ? o : null);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setOver((o) => Math.min(overs, Math.max(1, (o ?? 0) + (e.key === 'ArrowRight' ? 1 : -1))));
  };
  return { over, props: { tabIndex: 0, onPointerMove: point, onPointerDown: point, onPointerLeave: () => setOver(null), onKeyDown: key, onBlur: () => setOver(null) } };
}

export function useAnalysis(): Analysis[] {
  const { balls, cards, match } = useApp();
  return cards.map((c) => analyse(balls, c, oversOf(match)));
}

const VIEWS = [['overs', 'Runs by over'], ['worm', 'Worm'], ['rate', 'Run rate'], ['spread', 'Distribution']] as const;

export function Insights() {
  const { match } = useApp();
  const all = useAnalysis();
  const [view, setView] = useState<(typeof VIEWS)[number][0]>('overs');
  const bars = view === 'overs';
  const overs = oversOf(match);
  const at = along(overs);
  const thin = 20 / overs; // bars narrow to fit 50 overs
  const { over, props } = usePick(bars, overs);
  const value = (o: OverPoint) => (bars ? o.runs : view === 'worm' ? o.total : o.rate);
  const { ticks, y } = scale(Math.max(...all.flatMap((s) => s.overs.map(value)), 4));
  const most = Math.max(...all.flatMap((s) => s.outcomes.map((o) => o.count)), 1);
  const title = VIEWS.find(([v]) => v === view)![1];
  return (
    <Card icon={BarChart3} title="Match insights" className="insights">
      {!all.length ? <Empty icon={BarChart3}>Charts start with the first over.</Empty> : <>
        <div className="tabs" role="group" aria-label="Choose chart">{VIEWS.map(([v, n]) => <button key={v} aria-pressed={v === view} onClick={() => setView(v)}>{n}</button>)}</div>
        {view === 'spread' ? (
          <table className="spread"><thead className="sr"><tr><th>Ball</th>{all.map((s) => <th key={s.innings}>{s.team}</th>)}</tr></thead><tbody>
            {all[0].outcomes.map((o, i) => <tr key={o.label}><th scope="row">{o.label}</th>{<td>{all.map((s) => <div key={s.innings} className={side(match, s.team)}><i style={{ width: `${(s.outcomes[i].count * 88) / most}%` }} /><span>{s.outcomes[i].count}</span></div>)}</td>}</tr>)}
          </tbody></table>
        ) : (
          <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}, ${all.map((s) => `${s.team} ${s.total}`).join(', ')}. Arrow keys read each over.`} {...props}>
            <Grid ticks={ticks} y={y} marks={every(overs, overs > 20 ? 5 : 2)} centre={bars} at={at} />
            {over !== null && <line className="cross" x1={at(over - (bars ? 0.5 : 0))} x2={at(over - (bars ? 0.5 : 0))} y1={PAD.t} y2={FLOOR} />}
            {all.map((s, k) => (
              <g key={s.innings} className={side(match, s.team)}>
                {bars ? s.overs.map((o) => o.runs > 0 && <path key={o.over} className="bar" d={column(at(o.over - 0.5) + (all.length > 1 ? (k ? 6 : -6) * thin : 0), (all.length > 1 ? 10 : 17) * thin, y(o.runs))} />)
                  : <><polyline className="line" points={(view === 'worm' && s.overs[0]?.over === 1 ? [`${at(0)},${FLOOR}`] : []).concat(s.overs.map((o) => `${at(o.over)},${y(value(o))}`)).join(' ')} />
                      {view === 'worm' && s.overs.filter((o) => o.wickets).map((o) => <circle key={o.over} className="out" cx={at(o.over)} cy={y(o.total)} r="4.500" />)}
                      {s.overs.length > 0 && <circle className="end" cx={at(s.overs.at(-1)!.over)} cy={y(value(s.overs.at(-1)!))} r="5" />}</>}
              </g>
            ))}
          </svg>
        )}
        <p className="legend" aria-live="polite">{over !== null && view !== 'spread' && <b>Over {over}</b>}{all.map((s) => {
          const o = s.overs.find((p) => p.over === over);
          return <span key={s.innings} className={side(match, s.team)}><i />{s.team.split(' ')[0]}{over !== null && view !== 'spread' && ` ${o ? (view === 'rate' ? o.rate.toFixed(2) : value(o)) : '–'}${o?.wickets && view !== 'rate' ? `, ${o.wickets} out` : ''}`}</span>;
        })}</p>
      </>}
    </Card>
  );
}

/** Both innings as filled lines, with a slider that walks through the overs. */
export function Pace({ focus }: { focus: Analysis }) {
  const { match } = useApp();
  const all = useAnalysis();
  const [mode, setMode] = useState<'runs' | 'rate'>('runs');
  const [picked, setPicked] = useState<number | null>(null);
  const total = oversOf(match);
  const at = along(total);
  const id = useId().replace(/\W/g, '');
  const newest = focus.overs.at(-1)?.over ?? 1;
  const over = picked ?? newest;
  const value = (o: OverPoint) => (mode === 'runs' ? o.total : o.rate);
  const { ticks, y } = scale(Math.max(...all.flatMap((s) => s.overs.map(value)), 5));
  const here = focus.overs.find((o) => o.over === over);
  return (
    <div className="pace">
      <div className="row"><p className="legend"><span>Over {over}</span>{all.map((s) => { const o = s.overs.find((p) => p.over === over); return <span key={s.innings} className={`${side(match, s.team)} strong`}><i />{short(match, s.team)} {o ? (mode === 'runs' ? o.total : o.rate.toFixed(2)) : '–'}</span>; })}</p>
        <button className="latest" disabled={picked === null} onClick={() => setPicked(null)}>Latest</button>
        <Seg label="Show" value={mode} options={[['runs', 'Runs'], ['rate', 'Rate']]} onChange={setMode} /></div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Scoring pace: ${all.map((s) => `${s.team} ${s.total}`).join(', ')}`}>
        <defs>{(['a', 'b'] as const).map((k) => <linearGradient key={k} id={`${id}${k}`} x2="0" y2="1" className={k}><stop stopColor="var(--team)" stopOpacity=".38" /><stop offset="1" stopColor="var(--team)" stopOpacity="0" /></linearGradient>)}</defs>
        <Grid ticks={ticks} y={y} marks={total > 20 ? [0, ...every(total, 5)] : [0, 3, 6, 9, 12, 15, 18, 20]} at={at} />
        {all.map((s) => {
          const k = side(match, s.team);
          const pts = (mode === 'runs' && s.overs[0]?.over === 1 ? [[at(0), FLOOR]] : []).concat(s.overs.map((o) => [at(o.over), y(value(o))]));
          if (!pts.length) return null;
          return (
            <g key={s.innings} className={k}>
              <path d={`M${pts.map((p) => p.join(' ')).join('L')}L${pts.at(-1)![0]} ${FLOOR}L${pts[0][0]} ${FLOOR}z`} fill={`url(#${id}${k})`} />
              <polyline className="line" points={pts.map((p) => p.join(',')).join(' ')} />
              {s.overs.filter((o) => o.wickets).map((o) => <circle key={o.over} className="out" cx={at(o.over)} cy={y(value(o))} r="4.500" />)}
            </g>
          );
        })}
        <line className="cross" x1={at(over)} x2={at(over)} y1={PAD.t} y2={FLOOR} />
        {here && <circle className={`end ${side(match, focus.team)}`} cx={at(over)} cy={y(value(here))} r="6" />}
      </svg>
      <input type="range" min={1} max={total} value={over} aria-label="Over" aria-valuetext={`Over ${over}`} onChange={(e) => setPicked(Number(e.target.value))} style={{ '--at': `${((over - 1) * 100) / (total - 1)}%` } as any} />
      <p className="under"><b>{short(match, focus.team)}, over {over}</b><span>{here ? `${here.runs} run${here.runs === 1 ? '' : 's'}, ${here.wickets} wicket${here.wickets === 1 ? '' : 's'}, ${here.balls} ball${here.balls === 1 ? '' : 's'}` : match.real && over * 6 <= focus.bowled ? 'The balls of this over are not stored' : 'Not bowled yet'}</span><span className="key"><i className="out" />Wicket</span></p>
    </div>
  );
}

export function Donut({ parts, size = 132, children }: { parts: { value: number; colour: string }[]; size?: number; children?: React.ReactNode }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  const R = 42;
  const C = 2 * Math.PI * R;
  let from = 0;
  return (
    <div className="donut" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r={R} className="track" />
        {total > 0 && parts.filter((p) => p.value > 0).map((p, i, list) => {
          const len = (p.value / total) * C;
          const gap = list.length > 1 ? 1.6 : 0;
          const el = <circle key={i} cx="50" cy="50" r={R} stroke={p.colour} strokeDasharray={`${Math.max(len - gap, 0.5)} ${C}`} strokeDashoffset={-from} />;
          from += len;
          return el;
        })}
      </svg><div>{children}</div>
    </div>
  );
}
