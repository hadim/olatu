// The direction dial (spec 0025 §4): an arrow that crosses the circle the way the water or the air
// travels, its tail marked on the side it comes FROM. The old dial was a 12 px wedge on the far rim,
// which readers took for the bearing itself. The words under it settle any doubt: "From NNW".
//
// The arrow keeps the cyclical direction hue (spec 0013 §6), the same code as the chart panels. The
// four letters do not: in hues they were the brightest thing on the dial and failed AA on light.

import { useLocale } from '@/lib/i18n';
import { compass, dirColor } from '../lib/format';

/** Annular sector centred on "up", half-angle = the swell's spread. Rotated with the arrow. */
function spreadPath(halfDeg: number): string {
  const half = Math.min(Math.max(halfDeg, 2), 80);
  const p = (r: number, deg: number) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return `${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`;
  };
  return `M${p(46, -half)} A46 46 0 0 1 ${p(46, half)} L50 50 Z`;
}

export default function Compass({ deg, spread = null, className }: { deg: number | null; spread?: number | null; className?: string }) {
  const { locale } = useLocale();
  // Light paper washes the pale hues out, so the light theme mixes some ink in (`--dir-ink`).
  const hue = deg != null ? `color-mix(in oklab, ${dirColor(deg)}, var(--text) var(--dir-ink))` : null;
  // A cardinal the arrow or the cone runs over would only be half readable: drop that letter.
  const covered = (at: number) => {
    if (deg == null) return false;
    const gap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
    return gap(at, deg) < 16 || gap(at, deg + 180) < 16;
  };
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <circle cx="50" cy="50" r="46" fill="none" style={{ stroke: 'var(--divider)' }} strokeWidth="1.5" />
      {[0, 90, 180, 270].map((at) => {
        const a = ((at - 90) * Math.PI) / 180;
        return covered(at) ? null : (
          <text key={at} x={50 + 35 * Math.cos(a)} y={50 + 35 * Math.sin(a) + 4} textAnchor="middle" className="font-mono text-[11px]" style={{ fill: 'var(--text-2)' }}>
            {compass(at, locale)}
          </text>
        );
      })}
      {deg != null && hue && (
        <g transform={`rotate(${deg} 50 50)`}>
          {spread != null && <path d={spreadPath(spread)} style={{ fill: hue }} fillOpacity={0.18} />}
          <g>
            <line x1="50" y1="6" x2="50" y2="84" style={{ stroke: hue }} strokeWidth="3.4" strokeLinecap="round" />
            <circle cx="50" cy="6" r="4.6" style={{ fill: hue }} />
            <path d="M50 96 L41.5 76 L50 81 L58.5 76 Z" style={{ fill: hue }} />
          </g>
        </g>
      )}
    </svg>
  );
}
