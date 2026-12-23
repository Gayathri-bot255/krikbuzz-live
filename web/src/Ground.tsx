import type { Ball } from '../../shared/types.ts';

/** Direction of each fielding region for a right-hander, seen from behind the bowler (0 = right, 90 = down). */
const ANGLE: Record<string, number> = {
  'square leg': 2, midwicket: 36, 'long-on': 66, 'long-off': 114, 'mid-off': 122, cover: 150, point: 184, third: 236, 'fine leg': 304,
};

function landing(b: Ball) {
  if (!b.region || b.region === 'pitch') return null;
  const spread = ((b.seq * 47) % 19) - 9; // so two balls to the same region do not overlap
  const a = ((ANGLE[b.region] + spread) * Math.PI) / 180;
  const reach = b.batRuns === 6 ? 1.1 : b.batRuns === 4 ? 0.985 : b.wicket?.kind === 'caught' ? 0.8 : b.batRuns >= 2 ? 0.74 : b.batRuns === 1 ? 0.56 : 0.36;
  // Scale the reach to the boundary in that direction, measured from the striker's end, not the centre.
  const [cx, cy, r] = [100, 100, 88];
  const [dx, dy, sy] = [Math.cos(a), Math.sin(a), 80 - cy];
  const t = -dy * sy + Math.sqrt((dy * sy) ** 2 - (sy * sy - r * r));
  return { x: cx + dx * t * reach, y: 80 + dy * t * reach };
}

/** Where this over's balls went. */
export function Ground({ balls }: { balls: Ball[] }) {
  const last = balls.at(-1);
  const known = !!last?.length; // real balls come without a direction
  const text = !known ? 'The score service does not say where the ball went' : last?.region && last.region !== 'pitch' ? `Last ball went to ${last.region}` : 'Last ball stayed near the pitch';
  return (
    <figure className="ground">
      <svg viewBox="-8 -8 216 216" role="img" aria-label={`Map of the ground. ${text}.`}>
        <circle className="outfield" cx="100" cy="100" r="96" />
        <circle className="mow" cx="100" cy="100" r="66" />
        <circle className="rope" cx="100" cy="100" r="88" />
        <circle className="ring" cx="100" cy="100" r="48" />
        <rect className="pitch" x="94" y="76" width="12" height="48" />
        <path className="crease" d="M91 81h18M91 119h18" />
        {balls.map((b) => {
          const p = landing(b);
          if (!p) return null;
          const kind = b.wicket ? 'wicket' : b.batRuns >= 4 ? 'boundary' : 'run';
          const now = b === last;
          return (
            <g key={b.seq} className={`${kind}${now ? ' now' : ''}`}>
              <line x1="100" y1="80" x2={p.x} y2={p.y} pathLength={1} />
              <circle cx={p.x} cy={p.y} r={now ? 5 : 3.2} />
            </g>
          );
        })}
      </svg>
      <figcaption>{!known ? 'The score service does not say where balls went' : last?.region && last.region !== 'pitch' ? `Last ball: ${last.region}` : 'This over, ball by ball'}</figcaption>
    </figure>
  );
}
