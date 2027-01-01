// "Change location" (spec 0025 §3): the buoys, the wind stations and the map, in one sheet. It is
// the phone's only way to switch, and what the desktop's Map button opens. The map loads when it is
// asked for: at once on a desktop, where it is the reason the sheet was opened, on a tap on a phone.

import { lazy, Suspense, useState, type ReactNode } from 'react';
import { useLocale } from '@/lib/i18n';
import { m } from '@/paraglide/messages';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { buoyInfo } from '../lib/buoys';
import { BUOYS_NORTH_TO_SOUTH, buoyState } from '../lib/buoyActivity';
import type { Manifest } from '../lib/data';
import { fmtNumber, fmtStamp } from '../lib/format';
import { stationsForBuoy } from '../lib/stations';
import { useUnits } from '../lib/units';
import { useNow } from '../lib/useNow';
import { usePhone } from '../lib/usePhone';
import { RealmTag } from './CurrentConditions';
import { CheckIcon, CloseIcon, MapIcon } from './icons';
import StateDot from './StateDot';
import type { PlaceProps } from './TopBar';

const BuoyLocator = lazy(() => import('./BuoyLocator'));

const ROW =
  'flex min-h-12 w-full items-center gap-3 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-fg transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

function Group({ realm, hint, children }: { realm: 'sea' | 'air'; hint: string; children: ReactNode }) {
  return (
    <section className="mt-5">
      <div className="mb-1.5 flex items-center gap-2.5">
        <RealmTag realm={realm} />
        <span className="text-[0.8rem] text-muted">{hint}</span>
      </div>
      <ul className="m-0 flex list-none flex-col p-0">{children}</ul>
    </section>
  );
}

function Facts({ manifest }: { manifest: Manifest }) {
  const b = manifest.buoy;
  const rows: [string, string][] = [
    [m.station_position(), `${b.lat.toFixed(4)}° N, ${Math.abs(b.lon).toFixed(4)}° W`],
    [m.station_sensor(), b.sensor],
    // Partners, not the network's operator: Candhis credits each campaign to the organisations
    // behind it (spec 0007 §1.7). Falls back for a manifest cached before `partners` shipped.
    [b.partners ? m.station_partners() : m.station_operator(), (b.partners ?? [b.operator]).join(', ')],
  ];
  return (
    <section className="mt-6 border-t border-line pt-4">
      <h3 className="m-0 mb-2 font-display text-[0.95rem] font-semibold text-fg">{m.place_about()}</h3>
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[0.84rem]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="m-0 text-fg">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export default function PlaceSheet({
  open, onOpenChange, campaign, onSelect, activity, manifest, selectedStation, defaultStation, onSelectStation,
}: PlaceProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { locale } = useLocale();
  const { units } = useUnits();
  const now = useNow(30_000);
  const phone = usePhone();
  const [mapAsked, setMapAsked] = useState(false);
  const tz = manifest?.timezone ?? 'Europe/Paris';
  const here = buoyInfo(campaign);

  const map = (
    <Suspense fallback={<div className="skeleton h-[22rem] w-full rounded-2xl" />}>
      <BuoyLocator selected={campaign} onSelect={onSelect} />
    </Suspense>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent aria-describedby={undefined} className="max-md:w-full max-md:border-l-0 max-md:px-4">
        <div className="mb-3 flex items-center justify-between">
          <SheetTitle className="m-0 font-display text-[1.3rem] font-semibold text-fg">{m.place_title()}</SheetTitle>
          <SheetClose asChild>
            <Button variant="outline" size="icon" aria-label={m.a11y_close()}>
              <CloseIcon />
            </Button>
          </SheetClose>
        </div>

        {!phone && map}

        <Group realm="sea" hint={m.place_sea()}>
          {BUOYS_NORTH_TO_SOUTH.map((b) => {
            const state = buoyState(activity, b.campaign_id, now);
            const r = activity[b.campaign_id];
            const on = b.campaign_id === campaign;
            return (
              <li key={b.campaign_id}>
                <button
                  type="button"
                  aria-pressed={on}
                  className={cn(ROW, on && 'bg-[color-mix(in_oklab,var(--accent)_12%,transparent)]')}
                  onClick={() => {
                    onSelect(b.campaign_id);
                    if (phone) onOpenChange(false);
                  }}
                >
                  <StateDot state={state} className="h-2.5 w-2.5" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[1rem] font-semibold leading-tight">{b.name}</span>
                    {state && (
                      <span className="text-[0.78rem] text-muted">
                        {m[`cc_${state}`]()}, {fmtStamp(r.at, now, locale, tz, units.clock).text}
                      </span>
                    )}
                  </span>
                  {state && state !== 'stale' && r.height != null && (
                    <span className="whitespace-nowrap text-[0.84rem] text-muted">
                      {fmtNumber(r.height, locale, 1)} m{r.period != null && `, ${fmtNumber(r.period, locale, 0)} s`}
                    </span>
                  )}
                  <CheckIcon size={18} className={cn('shrink-0 text-accent', !on && 'invisible')} />
                </button>
              </li>
            );
          })}
        </Group>

        <Group realm="air" hint={m.place_land()}>
          {stationsForBuoy(here.lat, here.lon).map((s) => {
            const on = s.id === selectedStation;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  className={cn(ROW, on && 'bg-[color-mix(in_oklab,var(--c-wind)_12%,transparent)]')}
                  onClick={() => onSelectStation(s.id, s.id === defaultStation)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[0.95rem] font-medium leading-tight">{s.label}</span>
                    <span className="text-[0.78rem] text-muted">
                      {fmtNumber(s.distanceKm, locale, 1)} km{s.id === defaultStation && `, ${m.station_nearest()}`}
                    </span>
                  </span>
                  <CheckIcon size={18} className={cn('shrink-0 text-[color:var(--c-wind)]', !on && 'invisible')} />
                </button>
              </li>
            );
          })}
        </Group>

        {phone && (
          <div className="mt-5">
            {mapAsked ? (
              map
            ) : (
              <Button variant="outline" className="h-11 w-full" onClick={() => setMapAsked(true)}>
                <MapIcon size={18} />
                {m.place_show_map()}
              </Button>
            )}
          </div>
        )}

        {manifest && <Facts manifest={manifest} />}
      </SheetContent>
    </Sheet>
  );
}
