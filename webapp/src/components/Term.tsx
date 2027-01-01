// A word that explains itself: dotted underline, tap for the definition (spec 0025 §4). It replaces
// the "i" badge beside every label: the label was already there, so it can be the target, and a
// whole word is easier to hit than a 17 px circle.

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import InfoPopover from './InfoPopover';

const TERM =
  'cursor-help rounded-[2px] border-0 bg-transparent p-0 text-left [font:inherit] text-inherit underline decoration-dotted decoration-[color:var(--text-3)] underline-offset-[3px] transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

export default function Term({
  title, body, children, align, className,
}: { title: string; body: string; children: ReactNode; align?: 'start' | 'end'; className?: string }) {
  return (
    <InfoPopover title={title} body={body} align={align} triggerClassName={cn(TERM, className)} triggerLabel={null}>
      {children}
    </InfoPopover>
  );
}
