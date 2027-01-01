// Settings (spec 0014, regrouped by spec 0025 §3): language, theme, units and clock format, plus the
// way to the definitions. They used to be four controls in the header, used once in a lifetime and
// seen on every visit. Every choice persists and applies to the page at once.

import { useState } from 'react';
import { m } from '@/paraglide/messages';
import { useLocale, LOCALES, LOCALE_LABELS } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import { openGlossary } from '@/lib/glossary';
import { routeHref } from '@/lib/route';
import { useTheme } from '@/lib/theme';
import { useUnits } from '@/lib/units';
import { BookIcon, CloseIcon, SlidersIcon } from './icons';

const UNIT_ITEM =
  'inline-flex min-h-9 min-w-[3.1rem] max-md:min-h-11 items-center justify-center rounded-md border border-line bg-surface-2 px-3 py-1 font-mono text-[0.82rem] text-muted hover:border-divider hover:text-fg data-[state=on]:border-accent data-[state=on]:bg-[color-mix(in_oklab,var(--accent)_14%,var(--surface-2))] data-[state=on]:text-fg';

function UnitRow<T extends string>({
  label, value, options, onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[0.82rem] font-medium text-fg">{label}</span>
      <ToggleGroup type="single" value={value} onValueChange={(v) => v && onChange(v as T)} aria-label={label}>
        {options.map(([val, lbl]) => (
          <ToggleGroupItem key={val} value={val} className={cn(UNIT_ITEM)}>
            {lbl}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** A link row of the last section. */
const LINK = 'text-muted no-underline underline-offset-2 transition-colors hover:text-accent hover:underline';

export default function Settings({ labelled = false }: { labelled?: boolean }) {
  const { locale, setLocale } = useLocale();
  const { theme, setTheme } = useTheme();
  const { units, setUnit, reset } = useUnits();
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline" size={labelled ? 'default' : 'icon'} aria-label={m.settings_title()} className="shrink-0">
          <SlidersIcon size={18} />
          {labelled && <span className="max-[999px]:hidden">{m.settings_title()}</span>}
        </Button>
      </SheetTrigger>
      <SheetContent aria-describedby={undefined} className="max-md:w-full max-md:border-l-0 max-md:px-4">
        <div className="mb-4 flex items-center justify-between">
          <SheetTitle className="m-0 font-display text-[1.3rem] font-semibold text-fg">{m.settings_title()}</SheetTitle>
          <SheetClose asChild>
            <Button variant="outline" size="icon" aria-label={m.settings_close()}>
              <CloseIcon />
            </Button>
          </SheetClose>
        </div>

        {/* First: the one thing in here that is read rather than set. */}
        <Button
          variant="outline"
          className="mb-5 h-11 w-full justify-start"
          onClick={() => {
            setOpen(false);
            // After this sheet has handed its focus back, or it would take it from the next one.
            window.setTimeout(() => openGlossary(), 0);
          }}
        >
          <BookIcon size={17} />
          {m.glossary_open()}
        </Button>

        <div className="flex flex-col gap-4">
          <UnitRow
            label={m.nav_language()}
            value={locale}
            options={LOCALES.map((l) => [l, LOCALE_LABELS[l]] as const)}
            onChange={setLocale}
          />
          <UnitRow
            label={m.settings_theme()}
            value={theme}
            options={[['dark', m.settings_theme_dark()], ['light', m.settings_theme_light()]] as const}
            onChange={setTheme}
          />
          <UnitRow
            label={m.settings_speed()}
            value={units.speed}
            options={[['kmh', 'km/h'], ['ms', 'm/s'], ['kn', 'kn']] as const}
            onChange={(v) => setUnit('speed', v)}
          />
          <UnitRow
            label={m.settings_temp()}
            value={units.temp}
            options={[['c', '°C'], ['f', '°F']] as const}
            onChange={(v) => setUnit('temp', v)}
          />
          <UnitRow
            label={m.settings_pressure()}
            value={units.pressure}
            options={[['hpa', 'hPa'], ['inhg', 'inHg'], ['mmhg', 'mmHg']] as const}
            onChange={(v) => setUnit('pressure', v)}
          />
          <UnitRow
            label={m.settings_clock()}
            value={units.clock}
            options={[['auto', m.settings_clock_auto()], ['h24', '24 h'], ['h12', '12 h']] as const}
            onChange={(v) => setUnit('clock', v)}
          />
          <button
            type="button"
            onClick={reset}
            className="self-start text-[0.76rem] text-faint underline-offset-2 transition-colors hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {m.settings_reset()}
          </button>
        </div>

        <nav aria-label={m.footer_legal()} className="mt-6 flex flex-wrap gap-x-4 gap-y-2 border-t border-line pt-4 text-[0.84rem]">
          {(['legal', 'privacy', 'contact'] as const).map((r) => (
            <a key={r} href={routeHref(r)} className={LINK} onClick={() => setOpen(false)}>
              {m[`footer_${r}`]()}
            </a>
          ))}
          <a href="https://github.com/hadim/olatu" target="_blank" rel="noopener noreferrer" className={LINK}>
            {m.footer_open_source()}
          </a>
        </nav>
      </SheetContent>
    </Sheet>
  );
}
