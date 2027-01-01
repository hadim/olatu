// The one line at the top of the page (spec 0025 §3).
//
// Desktop: the logo, the three buoys, the map and the settings. Each buoy carries its state and, in
// small grey, its wave height: enough to compare, not enough to compete with the cards below.
// Phone: the place you are looking at, when it was measured, and the settings. The place opens the
// list of buoys and stations. It sticks, because the charts and tides tabs need to say where they
// are too.

import { useState } from 'react';
import { useLocale } from '@/lib/i18n';
import { m } from '@/paraglide/messages';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { Manifest } from '../lib/data';
import { buoyInfo } from '../lib/buoys';
import { BUOYS_NORTH_TO_SOUTH, buoyState, type BuoyActivity } from '../lib/buoyActivity';
import { fmtNumber, fmtStamp, fmtTimeOfDay, freshness, relativeAgo } from '../lib/format';
import { useUnits } from '../lib/units';
import { useNow } from '../lib/useNow';
import { usePhone } from '../lib/usePhone';
import { Logo } from './brands';
import { ChevronDown, MapIcon } from './icons';
import PlaceSheet from './PlaceSheet';
import Settings from './Settings';
import StateDot from './StateDot';

// Clicking the logo goes back to the app root (a clean load of the persisted buoy). A real <a>, so
// open-in-new-tab works and it is keyboard-focusable.
const HOME = import.meta.env.BASE_URL;

export interface PlaceProps {
  campaign: string;
  onSelect: (campaign: string) => void;
  activity: BuoyActivity;
  manifest: Manifest | null;
  selectedStation: string | null;
  defaultStation: string | null;
  onSelectStation: (id: string, isDefault: boolean) => void;
}

function Brand({ phone = false }: { phone?: boolean }) {
  return (
    <a
      href={HOME}
      aria-label={`Olatu, ${m.nav_home()}`}
      className="flex shrink-0 items-center gap-2.5 rounded-lg no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-4 focus-visible:ring-offset-bg"
    >
      <Logo size={phone ? 32 : 34} className="shrink-0 rounded-[9px]" />
      <h1 className={cn('m-0 font-display text-[1.4rem] font-bold leading-none tracking-[-0.015em] text-fg', phone && 'sr-only')}>Olatu</h1>
    </a>
  );
}

/** Just the brand and the settings, for the legal pages. */
export function PlainTopBar() {
  useLocale();
  return (
    <header className="mb-5 flex items-center justify-between gap-4">
      <Brand />
      <Settings />
    </header>
  );
}

export default function TopBar({ place, seaAt, windAt }: { place: PlaceProps; seaAt: number | null; windAt: number | null }) {
  const { locale } = useLocale();
  const { units } = useUnits();
  const now = useNow(30_000);
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const { campaign, onSelect, activity, manifest } = place;

  if (phone) {
    const tz = manifest?.timezone ?? 'Europe/Paris';
    const silent = seaAt != null && freshness(now - seaAt) === 'stale';
    const windLive = windAt != null && freshness(now - windAt) !== 'stale';
    return (
      <header className="sticky top-0 z-40 -mx-3 mb-3 flex items-center gap-2.5 border-b border-line bg-[color-mix(in_oklab,var(--bg)_94%,transparent)] px-3 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] backdrop-blur">
        <Brand phone />
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center rounded-lg border-0 bg-transparent p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className="flex max-w-full items-center gap-1 font-display text-[1.1rem] font-semibold leading-tight text-fg">
            <span className="truncate">{buoyInfo(campaign).name}</span>
            <ChevronDown size={18} className="shrink-0 text-muted" />
            <span className="sr-only">, {m.place_title()}</span>
          </span>
          {seaAt != null && (
            <span className={cn('max-w-full truncate text-[0.78rem] leading-snug', silent ? 'font-medium text-warning-ink' : 'text-muted')}>
              {silent
                ? `${m.top_sea_silent()}${windLive ? `, ${m.top_wind_at()} ${fmtTimeOfDay(windAt, locale, tz, units.clock)}` : ''}`
                : `${m.cc_measured_at()} ${fmtStamp(seaAt, now, locale, tz, units.clock).text}, ${relativeAgo(seaAt, locale, now, 'short')}`}
            </span>
          )}
        </button>
        <Settings />
        <PlaceSheet open={open} onOpenChange={setOpen} {...place} />
      </header>
    );
  }

  return (
    <header className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-3">
      <Brand />
      <ToggleGroup
        type="single"
        value={campaign}
        onValueChange={(v) => v && onSelect(v)}
        aria-label={m.picker_choose()}
        className="flex-nowrap gap-1 rounded-full border border-line bg-surface p-1"
      >
        {BUOYS_NORTH_TO_SOUTH.map((b) => {
          const state = buoyState(activity, b.campaign_id, now);
          const height = state && state !== 'stale' ? activity[b.campaign_id].height : null;
          return (
            <ToggleGroupItem
              key={b.campaign_id}
              value={b.campaign_id}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border-0 bg-transparent px-3 py-[0.38rem] font-display text-[0.9rem] font-medium text-muted hover:text-fg data-[state=on]:bg-[color-mix(in_oklab,var(--accent)_18%,var(--surface))] data-[state=on]:font-semibold data-[state=on]:text-fg"
            >
              <StateDot state={state} />
              {b.name}
              {state && <span className="sr-only">{m[`cc_${state}`]()}</span>}
              {height != null && <span className="text-[0.78rem] font-normal text-muted max-[899px]:hidden">{fmtNumber(height, locale, 1)} m</span>}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
      <div className="ml-auto flex items-center gap-2">
        <Button variant="outline" onClick={() => setOpen(true)} aria-haspopup="dialog">
          <MapIcon size={17} />
          <span className="max-[999px]:sr-only">{m.nav_map()}</span>
        </Button>
        <Settings labelled />
      </div>
      <PlaceSheet open={open} onOpenChange={setOpen} {...place} />
    </header>
  );
}
