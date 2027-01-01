// The one breakpoint between the two page layouts (spec 0025 §2): below Tailwind's `md` the page
// is three tabs, from `md` up it is a single scroll. Kept in JS as well as CSS because the charts
// must not be built inside a hidden tab.

import { useSyncExternalStore } from 'react';

const QUERY = '(max-width: 767px)';

function subscribe(listener: () => void): () => void {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener('change', listener);
  return () => mq.removeEventListener('change', listener);
}

export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
