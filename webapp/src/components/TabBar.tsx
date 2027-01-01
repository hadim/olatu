// The phone's three tabs (spec 0025 §2): what is happening, how it got there, what the water will
// do. They are links to hash routes, so the system's back gesture undoes a tab and a tab can be
// shared. Each keeps its own scroll position, the way tabs do everywhere else on a phone.

import { useLayoutEffect, useRef } from 'react';
import { useLocale } from '@/lib/i18n';
import { m } from '@/paraglide/messages';
import { cn } from '@/lib/utils';
import { routeHref, type Route } from '../lib/route';
import { ChartIcon, TideIcon, WaveHeightIcon } from './icons';

const TABS = [
  { route: 'home', label: () => m.nav_now(), Icon: WaveHeightIcon },
  { route: 'charts', label: () => m.nav_charts(), Icon: ChartIcon },
  { route: 'tides', label: () => m.nav_tides(), Icon: TideIcon },
] as const;

export default function TabBar({ route }: { route: Route }) {
  useLocale();
  const scroll = useRef<Partial<Record<Route, number>>>({});
  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (mounted.current) window.scrollTo(0, scroll.current[route] ?? 0);
    mounted.current = true;
  }, [route]);

  return (
    <nav
      aria-label={m.nav_sections()}
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t border-line bg-[color-mix(in_oklab,var(--surface)_96%,transparent)] pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      {TABS.map(({ route: to, label, Icon }) => {
        const on = to === route;
        return (
          <a
            key={to}
            href={routeHref(to)}
            aria-current={on ? 'page' : undefined}
            onClick={(e) => {
              if (on) {
                // The tab you are on: back to its top, not a navigation.
                e.preventDefault();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              } else {
                // Read before the link is followed: "#" itself scrolls the page to the top.
                scroll.current[route] = window.scrollY;
              }
            }}
            className={cn(
              'flex h-[3.5rem] flex-col items-center justify-center gap-0.5 text-[0.74rem] no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
              on ? 'font-semibold text-[color:var(--accent-ink)]' : 'text-muted',
            )}
          >
            <Icon size={22} />
            {label()}
          </a>
        );
      })}
    </nav>
  );
}
