// The wind-station picker, worn by the Land card's own caption (spec 0025 §4). Default = the buoy's
// nearest station (manifest pointer); the user may pin any curated station, remembered per buoy.
// Amber, so "station" (on land) never reads as "buoy" (offshore). Spec 0013.

import { useState } from 'react';
import { useLocale, type MessageKey } from '@/lib/i18n';
import { m } from '@/paraglide/messages';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { buoyInfo } from '../lib/buoys';
import { fmtNumber } from '../lib/format';
import { stationsForBuoy } from '../lib/stations';
import { ChevronDown, StationIcon } from './icons';

interface StationPickerProps {
  campaign: string;
  selected: string | null;
  defaultStation: string | null;
  onSelect: (id: string, isDefault: boolean) => void;
}

export default function StationPicker({ campaign, selected, defaultStation, onSelect }: StationPickerProps) {
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  const buoy = buoyInfo(campaign);
  const choices = stationsForBuoy(buoy.lat, buoy.lon);
  const cur = selected ? choices.find((c) => c.id === selected) : undefined;
  const kindLabel = (kind: string) => m[`station_kind_${kind.replaceAll('-', '_')}` as MessageKey]();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex max-w-full items-center gap-1 rounded-md border-0 bg-transparent p-0 text-left [font:inherit] text-inherit transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--c-wind)]"
        >
          <span className="sr-only">{m.station_change()}: </span>
          {cur ? (
            <span>
              {cur.label}, {fmtNumber(cur.distanceKm, locale, 1)} km
            </span>
          ) : (
            <span>{m.station_change()}</span>
          )}
          <ChevronDown />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" role="listbox" aria-label={m.station_wind_heading()} className="flex w-[20rem] flex-col gap-0.5 p-1.5">
        <div className="px-2 pb-1 pt-1 font-mono text-[0.64rem] uppercase tracking-[0.07em] text-[color:var(--c-wind)]">{m.station_wind_heading()}</div>
        {choices.map((s) => {
          const isDefault = s.id === defaultStation;
          const isSel = s.id === selected;
          return (
            <button
              key={s.id}
              type="button"
              role="option"
              aria-selected={isSel}
              onClick={() => {
                onSelect(s.id, isDefault);
                setOpen(false);
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-2',
                isSel && 'bg-[color-mix(in_oklab,var(--c-wind)_12%,transparent)]',
              )}
            >
              <StationIcon size={16} style={{ color: 'var(--c-wind)' }} className="shrink-0" />
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="font-display text-[0.86rem] font-medium text-fg">
                  {s.label}
                  {isDefault && (
                    <span className="ml-1.5 rounded-[0.3rem] bg-[color-mix(in_oklab,var(--c-wind)_16%,transparent)] px-1 py-[0.05rem] font-mono text-[0.58rem] uppercase tracking-[0.04em] text-[color:var(--c-wind)]">
                      {m.station_nearest()}
                    </span>
                  )}
                </span>
                <span className="font-mono text-[0.64rem] text-faint">
                  {fmtNumber(s.distanceKm, locale, 1)} km · {kindLabel(s.kind)} · {s.altitude_m} m
                </span>
              </span>
              {isSel && (
                <span className="ml-auto shrink-0 text-[0.9rem]" style={{ color: 'var(--c-wind)' }} aria-hidden="true">
                  ✓
                </span>
              )}
            </button>
          );
        })}
        <p className="px-2 pb-1 pt-1.5 text-[0.72rem] leading-snug text-faint">{m.station_pick_help()}</p>
      </PopoverContent>
    </Popover>
  );
}
