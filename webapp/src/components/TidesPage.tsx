// The phone's Tides tab (spec 0025 §5): one day drawn large, then the days to come as a tide table.
// Tapping a day draws it; the calendar reaches every other day the predictions cover.

import { useMemo, useState } from 'react';
import { useLocale } from '@/lib/i18n';
import { useUnits } from '@/lib/units';
import { m } from '@/paraglide/messages';
import { cn } from '@/lib/utils';
import { DAY_MS } from '../lib/calendar';
import { fmtNumber, fmtTimeOfDay } from '../lib/format';
import { groupTidesByDay, tideMagnitude, tidePhase, zonedDayIndex, zonedDayStart, type Tides } from '../lib/tides';
import { useNow } from '../lib/useNow';
import TideCalendar from './TideCalendar';
import TideDayCurve from './TideDayCurve';
import { PHASE_KEY, SunLine, TideRange } from './TideStrip';

/** Days listed from today: two weeks is one full spring to neap to spring cycle. */
const DAYS_AHEAD = 15;

export default function TidesPage({ tides, tz, lat, lon }: { tides: Tides | null; tz: string; lat: number; lon: number }) {
  const { locale } = useLocale();
  const { units } = useUnits();
  const now = useNow(30_000);
  const today = zonedDayIndex(now, tz);
  const [picked, setPicked] = useState<number | null>(null);
  const days = useMemo(() => (tides ? groupTidesByDay(tides.events, tz) : new Map()), [tides, tz]) as ReturnType<typeof groupTidesByDay>;

  const di = picked ?? today;
  const day = days.get(di);
  if (!tides || !days.size) return <p className="my-10 text-center text-[0.95rem] text-muted">{m.tides_none()}</p>;

  const phase = di === today ? tidePhase(tides.events, now) : null;
  const nextHigh = day?.events.find((e) => e.kind === 'high' && e.t > now);
  const title = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(di * DAY_MS));
  const shortDay = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
  // "08:12 AM" does not fit four to a line on a phone; "08:12" does.
  const wideTimes = fmtTimeOfDay(now, locale, tz, units.clock).length > 5;
  const rows = Array.from({ length: DAYS_AHEAD }, (_, i) => today + i).filter((d) => days.has(d));

  return (
    <div className="flex flex-col gap-5">
      <section aria-label={title} className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="m-0 font-display text-[1.35rem] font-semibold leading-tight text-fg first-letter:uppercase">{title}</h2>
          <TideCalendar tides={tides} tz={tz} now={now} onPick={setPicked} />
        </div>
        <TideDayCurve events={tides.events} di={di} tz={tz} now={now} className="h-[9.5rem]" />
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[0.84rem] text-muted">
          {phase && (
            <span>
              {nextHigh ? (
                <>
                  {m.tides_next_high()} <strong className="font-display font-semibold text-fg">{fmtTimeOfDay(nextHigh.t, locale, tz, units.clock)}, {fmtNumber(nextHigh.h, locale, 2)} m</strong>
                </>
              ) : (
                m[PHASE_KEY[phase.label]]()
              )}
            </span>
          )}
          {day?.marnage != null && <TideRange range={day.marnage} coef={day.coef} />}
          {/* noon of the day shown, not "now": the sun of a picked day is that day's */}
          <SunLine now={zonedDayStart(di, tz) + DAY_MS / 2} lat={lat} lon={lon} tz={tz} />
        </div>
      </section>

      <section aria-label={m.tide_calendar()}>
        <div className="flex items-baseline justify-between gap-3 border-b border-divider pb-2 text-[0.8rem] text-muted">
          <span>{m.tides_legend()}</span>
          <span className="shrink-0">{m.tides_coef_max()}</span>
        </div>
        <ul className="m-0 list-none p-0">
          {rows.map((d) => {
            const row = days.get(d)!;
            const mag = row.marnage != null ? tideMagnitude(row.marnage, tides.rangeRef) : null;
            const name = d === today ? m.tide_today() : shortDay.format(new Date(d * DAY_MS));
            return (
              <li key={d}>
                <button
                  type="button"
                  aria-pressed={d === di}
                  onClick={() => {
                    setPicked(d === today ? null : d);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className={cn(
                    'grid min-h-12 w-full grid-cols-[4.9rem_minmax(0,1fr)_auto] items-center gap-x-2 border-0 border-b border-line bg-transparent px-1 py-1.5 text-left text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    d === di && 'bg-[color-mix(in_oklab,var(--c-tide)_12%,transparent)]',
                  )}
                >
                  <span className={cn('text-[0.86rem]', d === today && 'font-semibold')}>{name}</span>
                  <span className={cn('grid gap-x-1 font-mono text-[0.78rem]', wideTimes ? 'grid-cols-2 gap-y-0.5' : 'grid-cols-4')}>
                    {row.events.map((e) => (
                      <span key={e.t} className={e.kind === 'high' ? 'text-fg' : 'text-faint'}>
                        <span className="sr-only">{e.kind === 'high' ? m.tide_high() : m.tide_low()} </span>
                        {fmtTimeOfDay(e.t, locale, tz, units.clock)}
                      </span>
                    ))}
                  </span>
                  <span className="flex items-center gap-2">
                    {mag && (
                      <span aria-hidden="true" className="h-[5px] w-6 overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--c-tide)_22%,var(--surface-2))]">
                        <span className="block h-full rounded-full" style={{ width: `${Math.round(mag.t * 100)}%`, background: 'var(--c-tide)' }} />
                      </span>
                    )}
                    <span className="w-7 text-right font-display text-[0.95rem] font-semibold">{row.coef ?? ''}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
