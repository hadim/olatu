// When did each buoy last report? (spec 0024 §3)
//
// The switcher offers three buoys, and until now only the selected one said whether it was alive:
// switching was the only way to find out that the other two were just as silent. Each buoy's
// manifest carries `span.end`, its newest reading, so the answer costs one small file per buoy.
// Best-effort: an unknown buoy stays absent from the map and is drawn neutral, never "silent".

import { useEffect, useState } from 'react';
import { BUOYS } from './buoys';
import { loadManifest } from './data';

const POLL_MS = 5 * 60_000;

/** Newest reading per campaign (epoch ms), for the buoys whose manifest could be read. */
export function useBuoyActivity(): Record<string, number> {
  const [ends, setEnds] = useState<Record<string, number>>({});
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      for (const { campaign_id } of BUOYS) {
        loadManifest(campaign_id)
          .then((manifest) => {
            const end = Date.parse(manifest.span.end);
            if (cancelled || !Number.isFinite(end)) return;
            setEnds((prev) => (prev[campaign_id] === end ? prev : { ...prev, [campaign_id]: end }));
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
  return ends;
}
