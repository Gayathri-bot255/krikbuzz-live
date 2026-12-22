/** Team crests, drawn for this app. Two animal heads for the demo match, plain shields for the other sides. */
import { useId, type CSSProperties } from 'react';

function Eagle() {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <g stroke="#0a1a33" strokeWidth="3" strokeLinejoin="round">
        <path fill="#1e7fe0" d="M24 6 44 22 38 6 60 18 58 4 78 18 98 28 108 46 112 62 98 60 84 66 78 80 88 92 84 104 72 98 72 114 60 102 52 116 46 100 34 110 36 94 20 98 28 84 8 82 24 70 4 60 24 56 8 38 28 42 14 20 34 28z" />
        <path fill="#fff" d="M36 18 52 30 50 16 66 28 84 26 98 38 104 52 92 52 78 58 68 70 70 84 62 92 54 84 48 94 44 80 32 84 38 72 22 70 36 62 20 52 36 52 24 34 40 40z" />
        <path fill="#9fd0ff" strokeWidth="0" d="M40 40 54 48 44 50 56 58 40 58 52 68 42 70 54 78 48 82 44 78 38 72 30 68 38 62 28 54 38 52 32 42z" />
        <path fill="#ffb21c" d="M88 40c16-2 27 9 27 24 0 6-2 11-5 15 0-9-5-14-13-15l-16 2-7-9z" />
        <path fill="#d97a00" strokeWidth="0" d="M81 63l16-1c9 1 13 7 13 15 2-4 3-8 2-12-5-6-13-8-31-2z" />
        <path fill="#ffb21c" d="M78 68 95 69 101 78 84 80 74 76z" />
        <path fill="#0a1a33" strokeWidth="0" d="M58 36 86 42 80 50 64 47z" />
      </g>
      <path fill="#ffd34d" d="M68 43 80 45.500 77 49 69 47z" /><circle cx="74.500" cy="46" r="1.900" fill="#0a1a33" />
      <path fill="#fff" d="M58 33 88 38 86 41 60 37z" /><path fill="#0a1a33" d="M97 50l5 1.500-3 2z" />
    </svg>
  );
}

function Tiger() {
  const half = (
    <>
      <path fill="#ff7a14" d="M60 14 44 12 34 18 22 8 14 20 18 36 10 50 14 64 8 74 22 84 28 98 44 106 60 112z" />
      <path fill="#ffd9b0" stroke="none" d="M22 15 18 22 21 33 31 24z" />
      <path fill="#fff" stroke="none" d="M59 74 46 70 34 76 22 72 26 84 34 96 46 103 59 107zM54 46 38 42 34 48 46 54z" />
      <g fill="#14161d" stroke="none">
        <path d="M59 14v17l-5-9-8-6zM42 15l9 17-14-9-3-5zM17 38l16 5-15 2zM12 51l17 4-16 4zM12 65l18-3-13 8zM30 27l14 10-17-4zM24 85l14-6-9 10zM31 97l13-10-5 13zM56 34l3 12-8-7z" />
        <path d="M33 50 52 55 49 62 38 59z" />
      </g>
      <path fill="#ffe14a" stroke="none" d="M38 53 49.500 57 46 60 40 58z" /><circle cx="45" cy="57.300" r="1.800" fill="#14161d" stroke="none" />
      <path fill="#ff9d4a" stroke="none" d="M59 50v22l-7-3 2-14z" />
    </>
  );
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <g stroke="#14161d" strokeWidth="3" strokeLinejoin="round">
        {half}<g transform="translate(120) scale(-1 1)">{half}</g>
        <path fill="#ff9d4a" stroke="none" d="M57 33h6l1 37h-8z" />
        <path fill="#14161d" d="M48 71h24l-7 9H55z" />
        <path fill="#8f1420" d="M42 86c5-5 12-3 18-6 6 3 13 1 18 6l-5 15-13 5-13-5z" />
        <path fill="#ff8a94" stroke="none" d="M52 99c4-4 12-4 16 0l-8 4z" />
        <path fill="#fff" strokeWidth="1.500" d="M45 86l5-1.500 1 11zM75 86l-5-1.500-1 11zM53 101l2-7 3 8zM67 101l-2-7-3 8z" />
      </g>
    </svg>
  );
}

const SHIELD: Record<string, [string, string]> = {
  BLM: ['#6d5bd0', '#b9aefc'], CHM: ['#0f8f7e', '#7fe3d3'], KLF: ['#7b3fb0', '#d9aefc'], HYP: ['#1f8a4c', '#93e6b2'], JPD: ['#c2487c', '#ffb0d0'], LKK: ['#2f6fb5', '#a5d0ff'],
};

function Shield({ short }: { short: string }) {
  const id = useId();
  const [deep, light] = SHIELD[short] ?? ['#4a5568', '#cbd5e1'];
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <defs><linearGradient id={id} x2="0" y2="1"><stop stopColor={light} /><stop offset="1" stopColor={deep} /></linearGradient></defs>
      <path d="M60 6 106 20v38c0 28-18 46-46 56C32 104 14 86 14 58V20z" fill={`url(#${id})`} stroke="#fff" strokeWidth="4" />
      <path d="M60 16 97 27v31c0 22-13 36-37 45-24-9-37-23-37-45V27z" fill={deep} />
      <text x="60" y="70" textAnchor="middle" fontSize="32" fontWeight="800" fontStyle="italic" fill="#fff" fontFamily="Inter Variable, sans-serif">{short.slice(0, 3)}</text>
    </svg>
  );
}

export function Crest({ short, size = 28 }: { short: string; size?: number }) {
  return <span className="crest" style={{ '--size': `${size}px` } as CSSProperties}>{short === 'MUM' ? <Eagle /> : short === 'DEL' ? <Tiger /> : <Shield short={short} />}</span>;
}
