// A ticking "now" (ms). Drives the relative-time / freshness readouts so "12 minutes
// ago" advances on its own without a manual reload. Keep the interval local to the
// component that displays time so the rest of the tree doesn't re-render on each tick.

import { useEffect, useState } from 'react';

export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    // A phone that slept has missed its ticks: without this the first thing read on waking is the
    // countdown to a tide that has already passed.
    const onShow = () => {
      if (document.visibilityState === 'visible') setNow(Date.now());
    };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('pageshow', onShow);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('pageshow', onShow);
    };
  }, [intervalMs]);
  return now;
}
