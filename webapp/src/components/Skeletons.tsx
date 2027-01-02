// Ghost/skeleton states (spec 0006 §6 polish): the full data-widget layout is shown on
// first paint, cards and charts, as shimmering placeholders, so the
// page reads as "alive and loading" instead of a bare "Loading…" line. The shimmer
// (.skeleton) is reduced-motion gated. These are purely visual: the wrappers are
// aria-hidden and a single sr-only role=status carries the announcement (see App).

import { cn } from '@/lib/utils';

function Skel({ className }: { className?: string }) {
  return <div className={cn('skeleton', className)} />;
}

/** The tide: two figures on a phone, plus the day's curve where the card has one; the whole strip from 768 px. */
export function TideSkeleton({ curve = false }: { curve?: boolean }) {
  return (
    <div aria-hidden="true" className={cn('flex items-center gap-7 rounded-[1.1rem] border border-line bg-surface px-4 md:h-32', curve ? 'h-[15.5rem]' : 'h-[6.3rem]')}>
      <Skel className="h-16 flex-1 md:w-56 md:flex-none" />
      <Skel className="h-16 flex-1" />
      <Skel className="hidden h-16 w-40 md:block" />
    </div>
  );
}

/** What goes under a card's header: also used alone, by a card whose own source is still loading. */
export function CardBodySkeleton({ items }: { items: number }) {
  return (
    <div aria-hidden="true">
      <div className="mb-4 flex items-center justify-between gap-6">
        <div className="flex flex-col gap-2.5">
          <Skel className="h-3.5 w-36" />
          <Skel className="h-16 w-40" />
        </div>
        <Skel className="h-24 w-24 rounded-full" />
      </div>
      <div className="flex gap-4">
        {Array.from({ length: items - 1 }).map((_, i) => (
          <Skel key={i} className="h-9 flex-1" />
        ))}
      </div>
      <Skel className="mt-4 h-5 w-48" />
    </div>
  );
}

/** The two cards: dial, hero and list, in the arrangement the real ones take at this width. */
export function CardsSkeleton() {
  return (
    <section aria-hidden="true" className="grid gap-3 md:grid-cols-2">
      {[4, 5].map((items) => (
        <div key={items} className="rounded-[1.1rem] border border-line bg-surface px-4 py-3.5">
          <div className="mb-4 flex items-center justify-between">
            <Skel className="h-6 w-16" />
            <Skel className="h-3.5 w-32" />
          </div>
          <CardBodySkeleton items={items} />
        </div>
      ))}
    </section>
  );
}

export function ChartsSkeleton() {
  const cards = [4, 1, 2]; // panels per card: sea, tide, land (spec 0026)
  return (
    <section aria-hidden="true" className="mt-6">
      {/* toolbar */}
      <div className="mb-[0.8rem] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-[0.4rem]">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skel key={i} className="h-8 w-12" />
          ))}
        </div>
        <div className="flex gap-[0.4rem]">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skel key={i} className="h-8 w-14" />
          ))}
        </div>
      </div>
      {/* history ribbon */}
      <Skel className="mb-[0.9rem] h-12 w-full" />
      <div className="flex flex-col gap-3">
        {cards.map((n, c) => (
          <div key={c} className="rounded-2xl border border-line bg-surface px-4 pb-4 pt-3">
            <Skel className="h-6 w-14" />
            {Array.from({ length: n }).map((_, i) => (
              <div key={i}>
                <Skel className="mb-2 mt-4 h-4 w-28" />
                <Skel className="h-[100px] w-full md:h-[124px]" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
