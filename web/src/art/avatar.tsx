/** An illustrated portrait for each player, built from their name. No real person is shown. */
import { useId } from 'react';

const SKIN = [['#e0a878', '#c98b5c'], ['#c98a5a', '#ab6d41'], ['#b27548', '#925a33'], ['#96603a', '#784827'], ['#d79a6b', '#bb7d50']];
const HAIR = ['#17120f', '#1f1712', '#2a1d14', '#0f0e10'];
const TOP = [
  'M27 46c-3-22 8-33 24-33s26 10 23 33c-2-8-4-13-9-17-9 4-20 4-29 1-5 4-7 9-9 16z',
  'M26 47c-5-14-2-24 5-29 2-6 10-9 17-7 9-4 21 1 24 9 5 6 6 16 2 27-1-9-3-14-7-19-4 2-8 1-11-1-6 4-14 5-20 2-5 4-8 9-10 18z',
  'M27 44c-2-20 8-30 23-30s25 9 23 30c-2-6-3-10-6-13H34c-4 3-5 7-7 13z',
  'M26 48c-4-23 7-36 25-36 17 0 27 13 23 36-1-10-4-17-10-21-8 3-13 0-18-3-4 6-10 8-15 9-3 4-4 9-5 15z',
];
const BEARD = [
  null,
  'M29 52c1 20 10 29 21 29s20-9 21-29c-3 8-6 11-11 11-4-3-16-3-20 0-5 0-8-3-11-11zm14 15c4-2 10-2 14 0-2 5-12 5-14 0z',
  'M32 58c3 14 10 21 18 21s15-7 18-21c-3 6-6 7-9 7-4-3-14-3-18 0-3 0-6-1-9-7zm12 9c4-1 8-1 12 0-2 4-10 4-12 0z',
  'M41 62c5-4 13-4 18 0-4 1-14 1-18 0z',
];

const hash = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

export function Avatar({ name, colour, size = 32 }: { name: string; colour: string; size?: number }) {
  const id = useId();
  const h = hash(name);
  const [skin, shade] = SKIN[h % SKIN.length];
  const hair = HAIR[(h >>> 3) % HAIR.length];
  const beard = BEARD[(h >>> 7) % BEARD.length];
  return (
    <svg className="avatar" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <defs><clipPath id={id}><circle cx="50" cy="50" r="50" /></clipPath><radialGradient id={`${id}b`} cy=".35"><stop stopColor="#3d4a5e" /><stop offset="1" stopColor="#1c2430" /></radialGradient></defs>
      <g clipPath={`url(#${id})`}>
        <rect width="100" height="100" fill={`url(#${id}b)`} />
        <path d="M8 102c1-17 16-23 32-25h20c16 2 31 8 32 25z" fill={colour} /><path d="M38 76 50 90 62 76l5 3-17 19-17-19z" fill="#fff" opacity=".85" />
        <path d="M40 64h20v13L50 87 40 77z" fill={shade} />
        <ellipse cx="27.500" cy="50" rx="4" ry="6.500" fill={shade} /><ellipse cx="72.500" cy="50" rx="4" ry="6.500" fill={shade} />
        <path d="M28 40c0-17 9-24 22-24s22 7 22 24c0 22-9 37-22 37S28 62 28 40z" fill={skin} />
        <path d="M50 16c13 0 22 7 22 24 0 22-9 37-22 37 9-8 13-18 13-35 0-12-4-22-13-26z" fill={shade} opacity=".35" />
        {beard && <path d={beard} fill={hair} fillRule="evenodd" opacity=".92" />}
        <path d={TOP[(h >>> 5) % TOP.length]} fill={hair} />
        <path d="M34 42c4-3 8-3 12-1M54 41c4-2 8-2 12 1" stroke={hair} strokeWidth="2.600" fill="none" strokeLinecap="round" />
        <g fill="#fff"><ellipse cx="40.500" cy="47.500" rx="4" ry="2.500" /><ellipse cx="59.500" cy="47.500" rx="4" ry="2.500" /></g><circle cx="40.500" cy="47.500" r="2.200" fill="#1a1210" /><circle cx="59.500" cy="47.500" r="2.200" fill="#1a1210" />
        <path d="M50 47c-1 5-3 8-3 10 2 1.500 4 1.500 6 0" stroke={shade} strokeWidth="2" fill="none" strokeLinecap="round" />
        <path d={(h >>> 9) % 2 ? 'M43 67c4 3 10 3 14 0' : 'M43 66.500h14'} stroke="#7a3b30" strokeWidth="2.200" fill="none" strokeLinecap="round" />
      </g>
    </svg>
  );
}
