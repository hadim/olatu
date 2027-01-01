// One local day of tide, midnight to midnight, with its high and low waters named and a marker on
// "now" (spec 0025 §5). The strip used to draw only the half-cycle under way: the next high water
// was there, this morning's was not, and the shape changed every six hours.
//
// The SVG stretches to its box, so text and markers are HTML placed in percent over it.

import { useMemo } from 'react';
import { useLocale } from '@/lib/i18n';
import { useUnits } from '@/lib/units';
import { m } from '@/paraglide/messages';
import { cn } from '@/lib/utils';
import { fmtTimeOfDay } from '../lib/format';
import { reconstructCurve, tideHeightAt, zonedDayStart, type TideEvent } from '../lib/tides';

// Share of the box kept above the highest and below the lowest water, where the hours are printed.
const TOP = 20;
const BOTTOM = 22;

export default function TideDayCurve({ events, di, tz, now, className }: { events: TideEvent[]; di: number; tz: string; now: number; className?: string }) {
  const { locale } = useLocale();
  const { units } = useUnits();

  const day = useMemo(() => {
    const t0 = zonedDayStart(di, tz);
    const t1 = zonedDayStart(di + 1, tz);
    const { t, h } = reconstructCurve(events, t0 / 1000, t1 / 1000, 600);
    const pts = t.map((s, i) => [s * 1000, h[i]] as const).filter((p): p is readonly [number, number] => p[1] != null);
    if (pts.length < 2) return null;
    const lo = Math.min(...pts.map((p) => p[1]));
    const hi = Math.max(...pts.map((p) => p[1]));
    const x = (ms: number) => ((ms - t0) / (t1 - t0)) * 100;
    const y = (v: number) => TOP + (1 - (v - lo) / (hi - lo || 1)) * (100 - TOP - BOTTOM);
    const line = pts.map(([ms, v], i) => `${i ? 'L' : 'M'}${x(ms).toFixed(2)} ${y(v).toFixed(2)}`).join('');
    const area = `${line}L${x(pts[pts.length - 1][0]).toFixed(2)} 100L${x(pts[0][0]).toFixed(2)} 100Z`;
    return { t0, t1, x, y, line, area, marks: events.filter((e) => e.t >= t0 && e.t < t1) };
  }, [events, di, tz]);

  if (!day) return null;
  const today = now >= day.t0 && now < day.t1;
  const level = today ? tideHeightAt(events, now / 1000) : null;
  const next = today ? day.marks.find((e) => e.t > now) : undefined;
  const label = day.marks.map((e) => `${e.kind === 'high' ? m.tide_high() : m.tide_low()} ${fmtTimeOfDay(e.t, locale, tz, units.clock)}`).join(', ');

  return (
    <div className={cn('relative w-full', className)} role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
        <path d={day.area} style={{ fill: 'var(--c-tide)' }} fillOpacity={0.22} />
        <path d={day.line} fill="none" style={{ stroke: 'var(--c-tide)' }} strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
      {day.marks.map((e) => {
        const high = e.kind === 'high';
        const x = day.x(e.t);
        return (
          <span
            key={e.t}
            aria-hidden="true"
            className={cn('absolute whitespace-nowrap font-mono text-[0.76rem] leading-none', e === next ? 'font-semibold text-fg' : 'text-muted')}
            style={{
              left: `${x}%`,
              top: `${day.y(e.h)}%`,
              // Held inside the box at both ends of the day, above a high water and below a low one.
              transform: `translate(${x < 7 ? '0' : x > 93 ? '-100%' : '-50%'}, ${high ? 'calc(-100% - 5px)' : '6px'})`,
            }}
          >
            {fmtTimeOfDay(e.t, locale, tz, units.clock)}
          </span>
        );
      })}
      {level != null && (
        <>
          <span aria-hidden="true" className="absolute bottom-0 top-[8%] w-px bg-[color-mix(in_oklab,var(--text)_55%,transparent)]" style={{ left: `${day.x(now)}%` }} />
          <span
            aria-hidden="true"
            className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg bg-fg"
            style={{ left: `${day.x(now)}%`, top: `${day.y(level)}%` }}
          />
        </>
      )}
    </div>
  );
}
