// The next high and low water (spec 0027): which comes first, at what time, and in how long. The
// first thing the tide card says, because it is the first thing asked of it. Always the next TWO
// extrema, so both answers are there whatever the state of the tide, and across midnight: today's curve
// stops at 24:00, the next tide does not.

import { useLocale } from '@/lib/i18n';
import { useUnits } from '@/lib/units';
import { m } from '@/paraglide/messages';
import { cn } from '@/lib/utils';
import { fmtCountdown, fmtNumber, fmtTimeOfDay } from '../lib/format';
import type { TideEvent } from '../lib/tides';

export default function NextTides({ events, now, tz, heights = false, className }: {
  events: TideEvent[];
  now: number;
  tz: string;
  /** Also print the water height (the Tides tab). */
  heights?: boolean;
  className?: string;
}) {
  const { locale } = useLocale();
  const { units } = useUnits();
  const i = events.findIndex((e) => e.t > now);
  if (i < 0) return null;

  return (
    <span className={cn('grid grid-cols-2 gap-x-3', className)}>
      {events.slice(i, i + 2).map((e, k) => {
        const high = e.kind === 'high';
        return (
          <span key={e.t} className={cn('flex min-w-0 flex-col', k === 1 && 'border-l border-[color-mix(in_oklab,var(--c-tide)_30%,transparent)] pl-3')}>
            <span className="flex items-baseline gap-1.5 whitespace-nowrap text-[0.84rem] text-muted">
              <span aria-hidden="true" className="text-[0.7em] text-[color:var(--tide-ink)]">{high ? '▲' : '▼'}</span>
              <span>
                {high ? m.tide_high() : m.tide_low()}
                {/* no room for it on the narrowest phones; the calendar has it too */}
                {heights && <span className="max-[359px]:hidden">, {fmtNumber(e.h, locale, 1)} m</span>}
              </span>
            </span>
            <span
              className={cn(
                'whitespace-nowrap font-display font-semibold tabular-nums',
                k === 0 ? 'text-[1.75rem] text-fg max-[359px]:text-[1.45rem]' : 'text-[1.35rem] text-muted max-[359px]:text-[1.2rem]',
                'leading-[2.1rem]',
              )}
            >
              {fmtTimeOfDay(e.t, locale, tz, units.clock)}
            </span>
            <span className={cn('whitespace-nowrap text-[0.9rem]', k === 0 ? 'font-semibold text-[color:var(--tide-ink)]' : 'text-muted')}>
              {m.tide_in()} {fmtCountdown(e.t - now)}
            </span>
          </span>
        );
      })}
    </span>
  );
}
