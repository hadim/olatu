// Today's tide (spec 0025 §5, 0027). On a desktop one strip opens the page: the next high and low
// water, the day's curve, and how big the tide is. On a phone `NextTidesCard` opens it and the curve
// follows the two cards, so the waves and the wind stay on the first screen. Marnage in metres leads, because it is the water HERE; the coefficient follows, a
// national index referenced to Brest (spec 0008 §11). The sun closes the line: it is the other
// thing that decides when to go.
//
// On a phone the strip is the way into the Tides tab; on a desktop the day-by-day view is the
// calendar. Renders nothing for a buoy without tide data.

import { useMemo } from 'react';
import { useLocale, type MessageKey } from '@/lib/i18n';
import { useUnits } from '@/lib/units';
import { m } from '@/paraglide/messages';
import { cn } from '@/lib/utils';
import { fmtNumber, fmtTimeOfDay } from '../lib/format';
import { routeHref } from '../lib/route';
import { useNow } from '../lib/useNow';
import { sunTimes } from '../lib/sun';
import { groupTidesByDay, tidePhase, zonedDayIndex, type TidePhaseLabel, type Tides } from '../lib/tides';
import NextTides from './NextTides';
import Term from './Term';
import TideCalendar from './TideCalendar';
import TideDayCurve from './TideDayCurve';

export const PHASE_KEY: Record<TidePhaseLabel, MessageKey> = {
  rising: 'tide_rising',
  falling: 'tide_falling',
  'near-high': 'tide_near_high',
  'near-low': 'tide_near_low',
};

/** "Marnage 2,7 m, coef. 72": both words open their definition. */
export function TideRange({ range, coef }: { range: number; coef: number | null }) {
  const { locale } = useLocale();
  return (
    <span className="text-[0.84rem] text-muted">
      <Term title={m.tide_marnage()} body={m.def_tide()}>{m.tide_marnage()}</Term>{' '}
      <strong className="font-display font-semibold text-fg">{fmtNumber(range, locale, 1)} m</strong>
      {coef != null && (
        <>
          ,{' '}
          <Term title={m.tide_coef()} body={m.tide_coef_help()} align="end">{m.tide_coef_short()}</Term>{' '}
          <strong className="font-display font-semibold text-fg">{coef}</strong>
        </>
      )}
    </span>
  );
}

export function SunLine({ now, lat, lon, tz }: { now: number; lat: number; lon: number; tz: string }) {
  const { locale } = useLocale();
  const { units } = useUnits();
  const sun = sunTimes(now, lat, lon, tz);
  if (sun.sunrise == null || sun.sunset == null) return null;
  const time = (ms: number) => <span className="font-mono text-[0.8rem] text-fg">{fmtTimeOfDay(ms, locale, tz, units.clock)}</span>;
  return (
    <span className="text-[0.84rem] text-muted">
      {m.sun_title()} {time(sun.sunrise)}<span className="sr-only"> {m.sun_sunrise()}</span> → {time(sun.sunset)}<span className="sr-only"> {m.sun_sunset()}</span>
    </span>
  );
}

/** The tide's own card, the same wherever it leads. */
export const TIDE_CARD =
  'rounded-[1.1rem] border border-[color-mix(in_oklab,var(--c-tide)_26%,var(--hairline))] bg-[color-mix(in_oklab,var(--c-tide)_9%,var(--surface))] px-4 py-3';

/** The phone's first card. The whole of it opens the Tides tab. */
export function NextTidesCard({ tides, tz }: { tides: Tides | null; tz: string }) {
  useLocale();
  const now = useNow(30_000);
  if (!tides || !tidePhase(tides.events, now)) return null;
  return (
    <section className="mb-3">
      <h2 className="sr-only">{m.tide_title()}</h2>
      <a href={routeHref('tides')} className={cn(TIDE_CARD, 'block no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent')}>
        <NextTides events={tides.events} now={now} tz={tz} />
        <span className="sr-only">, {m.nav_tides()}</span>
      </a>
    </section>
  );
}

/** The buoy has a port but its predictions could not be read: say so, in the same room. */
export function TideUnavailable() {
  useLocale();
  return (
    <p role="status" className={cn(TIDE_CARD, 'm-0 mb-3 flex min-h-[6.3rem] items-center md:min-h-32 text-[0.9rem] text-muted')}>{m.tide_unavailable()}</p>
  );
}

export default function TideStrip({ tides, tz, lat, lon, phone }: { tides: Tides | null; tz: string; lat: number; lon: number; phone: boolean }) {
  const { locale } = useLocale();
  const now = useNow(30_000);
  const days = useMemo(() => (tides ? groupTidesByDay(tides.events, tz) : null), [tides, tz]);
  const phase = tides ? tidePhase(tides.events, now) : null;
  if (!tides || !phase) return null;

  const state = m[PHASE_KEY[phase.label]]();
  const di = zonedDayIndex(now, tz);
  // The strip draws the whole day, so it gives the day's tide, the same figures as the Tides tab and
  // the calendar. The half-cycle under way is a little smaller or bigger, and read as a mistake.
  const day = days?.get(di);
  const range = day?.marnage ?? phase.amplitude;
  const coef = day?.coef ?? phase.coef;

  if (phone) {
    return (
      <section aria-label={m.tide_title()} className="mt-4 flex flex-col gap-2 px-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="m-0 font-display text-[1.02rem] font-semibold text-fg">
            {m.tide_title()} <span className="font-normal text-muted">{state.toLocaleLowerCase(locale)}</span>
          </h2>
          <TideRange range={range} coef={coef} />
        </div>
        <a href={routeHref('tides')} aria-label={m.nav_tides()} className="block rounded-lg no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <TideDayCurve events={tides.events} di={di} tz={tz} now={now} className="h-[6.4rem]" />
        </a>
      </section>
    );
  }

  return (
    <section
      aria-label={m.tide_title()}
      className={cn(TIDE_CARD, 'mb-3 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-7')}
    >
      <div className="flex flex-col gap-1">
        <h2 className="m-0 font-display text-[0.95rem] font-semibold text-[color:var(--tide-ink)]">
          {m.tide_title()} <span className="font-normal">{state.toLocaleLowerCase(locale)}</span>
        </h2>
        <NextTides events={tides.events} now={now} tz={tz} />
      </div>
      <TideDayCurve events={tides.events} di={di} tz={tz} now={now} className="h-[5.6rem]" />
      <div className="flex flex-col items-start gap-1.5">
        <TideRange range={range} coef={coef} />
        <SunLine now={now} lat={lat} lon={lon} tz={tz} />
        <TideCalendar tides={tides} tz={tz} now={now} />
      </div>
    </section>
  );
}
