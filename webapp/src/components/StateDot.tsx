// A source's state as a dot: reporting, late, silent. Hollow when silent, so the state never rides
// on colour alone; `null` = not known yet, drawn neutral (spec 0024 §3).

import { cn } from '@/lib/utils';
import type { Freshness } from '../lib/format';

const DOT: Record<Freshness, string> = {
  fresh: 'bg-calm',
  aging: 'bg-warning',
  stale: 'border-[1.5px] border-warning bg-transparent',
};

export default function StateDot({ state, className }: { state: Freshness | null; className?: string }) {
  return <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', state ? DOT[state] : 'bg-faint', className)} />;
}
