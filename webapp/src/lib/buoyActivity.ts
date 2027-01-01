// What did each buoy last report? (spec 0024 §3, spec 0025 §3)
//
// The switcher offers three buoys, and only the selected one used to say whether it was alive.
// Each buoy's `latest.json` carries its newest reading, so the state dot and the quiet height
// beside the name cost one small file per buoy. Best-effort: a buoy whose file could not be read
// stays absent from the map and is drawn neutral, never "silent".

import { useEffect, useState } from 'react';
import { BUOYS } from './buoys';
import { lastValue, latestTimestamp, loadLatest } from './data';
import { FRESH_MAX_MS, freshness, type Freshness } from './format';

const POLL_MS = 5 * 60_000;

export interface BuoyReading {
  /** Newest reading, epoch ms. */
  at: number;
  /** Wave height (m) and period (s) of that reading, null when it carries none. */
  height: number | null;
  period: number | null;
}

export type BuoyActivity = Record<string, BuoyReading>;

/** A buoy's state, or null while it is unknown. */
export const buoyState = (activity: BuoyActivity, campaign: string, now: number): Freshness | null =>
  activity[campaign] ? freshness(now - activity[campaign].at) : null;

/** True only when every buoy has answered and none of them is reporting. */
export const allSilent = (activity: BuoyActivity, now: number): boolean =>
  BUOYS.every((b) => buoyState(activity, b.campaign_id, now) === 'stale');

/** The buoys in the order of the coast, the one order every list of them uses. */
export const BUOYS_NORTH_TO_SOUTH = [...BUOYS].sort((a, b) => b.lat - a.lat);

export function useBuoyActivity(): BuoyActivity {
  const [activity, setActivity] = useState<BuoyActivity>({});
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      for (const { campaign_id } of BUOYS) {
        loadLatest(campaign_id)
          .then((latest) => {
            const at = latestTimestamp(latest);
            if (cancelled || at == null) return;
            setActivity((prev) =>
              prev[campaign_id]?.at === at
                ? prev
                : {
                    ...prev,
                    [campaign_id]: {
                      at,
                      height: lastValue(latest, 'significant_wave_height_m', FRESH_MAX_MS)?.value ?? null,
                      period: lastValue(latest, 'significant_period_s', FRESH_MAX_MS)?.value ?? null,
                    },
                  },
            );
          })
          .catch(() => {
            /* the last known answer stands; the page reports its own load failures */
          });
      }
    };
    load();
    const id = window.setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);
  return activity;
}
