// Current conditions (spec 0025 §4): two cards, Sea and Land, and nothing else.
//
// The two realms (spec 0013) are two sources that fail independently, so each card answers for its
// own: its tag, its hour, its values. Every card has the same three parts, a hero value, a dial and
// a short list, and only their arrangement changes with the card's WIDTH (a container query, never
// the viewport): on a phone and on a small desktop column the hero leads and the list is a row of
// three or four, on a wide card the dial leads and the list is a column.
//
// It stays a pure REAL-TIME snapshot (spec 0015): no trends, no history. And it makes no claim its
// sources cannot back (spec 0024): a silent realm is a dated record, without a dial or a verdict.

import { useState, type ReactNode } from 'react';
import { useLocale, type Locale, type MessageKey } from '@/lib/i18n';
import { m } from '@/paraglide/messages';
import { cn } from '@/lib/utils';
import { lastValue, latestTimestamp, type Manifest, type Series, type WindData } from '../lib/data';
import { compass, fmtNumber, fmtSilence, fmtStamp, fmtTimeOfDay, freshness, relativeAgo, FRESH_MAX_MS, type Freshness } from '../lib/format';
import { shoreRelation, shoreColorVar } from '../lib/wind';
import { STEEPNESS_CLASSES, steepnessClassIndex, steepnessPct } from '../lib/steepness';
import { useUnits, formatKeyValue, keySuffix } from '../lib/units';
import { useNow } from '../lib/useNow';
import { openGlossary } from '../lib/glossary';
import { AlertIcon } from './icons';
import Compass from './Compass';
import InfoPopover from './InfoPopover';
import { CardBodySkeleton } from './Skeletons';
import StationPicker from './StationPicker';
import SteepnessScale from './SteepnessScale';
import Term from './Term';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

type Realm = 'sea' | 'air';
type Value = { value: number; at: number } | null;

const CARD: Record<Realm, string> = {
  sea: 'border-[color-mix(in_oklab,var(--accent)_30%,var(--hairline))] bg-[color-mix(in_oklab,var(--accent)_7%,var(--surface))]',
  air: 'border-[color-mix(in_oklab,var(--c-wind)_32%,var(--hairline))] bg-[color-mix(in_oklab,var(--c-wind)_8%,var(--surface))]',
};
// A realm whose source has stopped reporting gives up its realm identity: neutral, dashed, hatched
// (spec 0015 §8). Its values are not dimmed, they must stay readable.
const CARD_OFF = 'cc-dormant border-dashed border-[color-mix(in_oklab,var(--text-3)_45%,var(--hairline))] bg-surface-2';
const CARD_BASE = '@container/card flex min-w-0 flex-col gap-3.5 rounded-[1.1rem] border px-4 py-3.5';

/** The realm's name, filled with its colour; hollow once the realm is silent. */
export function RealmTag({ realm, off = false }: { realm: Realm; off?: boolean }) {
  return (
    <h2
      className={cn(
        'm-0 inline-flex items-center rounded-[0.45rem] px-2.5 py-[0.2rem] font-display text-[0.86rem] font-bold leading-tight',
        off ? 'text-muted ring-1 ring-inset ring-[color-mix(in_oklab,var(--text-3)_70%,transparent)]' : 'text-[color:var(--on-realm)]',
      )}
      style={off ? undefined : { background: realm === 'sea' ? 'var(--accent-ink)' : 'var(--c-wind)' }}
    >
      {realm === 'sea' ? m.cc_realm_sea() : m.cc_realm_air()}
    </h2>
  );
}

/** One stamp per card, and it is the hour of the MEASUREMENT (spec 0015 §9), in plain words. It
 *  opens what the words leave out: how old, how often this source reports, and when Olatu last
 *  rebuilt its data. A silent source says so, in amber, and for how long. */
function Stamp({ realm, fresh, stampMs, refreshedMs, tz, now }: { realm: Realm; fresh: Freshness; stampMs: number | null; refreshedMs: number | null; tz: string; now: number }) {
  const { locale } = useLocale();
  const { units } = useUnits();
  const off = fresh === 'stale';
  const stamp = stampMs != null ? fmtStamp(stampMs, now, locale, tz, units.clock) : null;
  const refreshed = refreshedMs != null ? fmtStamp(refreshedMs, now, locale, tz, units.clock) : null;
  const help = `${m[`cc_${fresh}_help` as MessageKey]()} ${m[`cc_cadence_${realm}` as MessageKey]()}`;
  const state = m[`cc_${fresh}` as MessageKey]();
  const realmLabel = realm === 'sea' ? m.cc_realm_sea() : m.cc_realm_air();
  const ago = stampMs != null ? relativeAgo(stampMs, locale, now, 'short') : null;
  return (
    <InfoPopover
      title={`${realmLabel} · ${state}`}
      body={refreshed ? `${help} ${m.cc_refreshed_at()} ${refreshed.text}.` : help}
      align="end"
      triggerLabel={null}
      triggerClassName={cn(
        'inline-flex items-center gap-1.5 rounded-md border-0 bg-transparent p-0 text-right text-[0.8rem] leading-snug transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
        off ? 'font-semibold text-warning-ink' : 'text-muted',
      )}
    >
      {off ? (
        <>
          <AlertIcon size={15} className="shrink-0" />
          <span>{stampMs != null ? `${m.cc_silent_for()} ${fmtSilence(now - stampMs, locale)}` : m.cc_stale()}</span>
        </>
      ) : (
        <>
          {fresh === 'aging' && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-warning" />}
          <span>
            {stamp && `${stamp.today ? m.cc_measured_at() : m.cc_measured_on()} ${stamp.text}`}
            {ago && <span className={fresh === 'aging' ? 'text-fg' : 'hidden @[30rem]/card:inline'}>, {ago}</span>}
          </span>
        </>
      )}
    </InfoPopover>
  );
}

/** The hour of ONE value, printed only when it is older than its card's stamp. */
const LagStamp = ({ at }: { at?: string }) =>
  at ? <span className="block text-[0.74rem] text-muted">{`${m.cc_measured_at()} ${at}`.toLowerCase()}</span> : null;

// Sized on the CARD (`cqw`), within bounds set by the widest string each must hold on one line.
const HERO = 'text-[clamp(3.2rem,21cqw,5.6rem)] @[30rem]/card:text-[clamp(3.6rem,13cqw,5rem)]';
const HERO_SMALL = 'text-[clamp(2.7rem,15cqw,3.9rem)] @[30rem]/card:text-[clamp(3.6rem,13cqw,5rem)]';

function Hero({ label, def, value, unit, at, color, small = false, children }: { label: string; def: string; value: string; unit: string; at?: string; color: string; small?: boolean; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-[0.84rem] text-muted">
        <Term title={label} body={def}>{label}</Term>
        <LagStamp at={at} />
      </span>
      <span className={cn(small ? HERO_SMALL : HERO, "whitespace-nowrap font-display font-bold leading-[0.95] tracking-[-0.03em] [font-feature-settings:'tnum']")} style={{ color }}>
        {value}
        {value !== '—' && <span className="ml-[0.12em] text-[0.3em] font-medium tracking-normal text-muted">{unit}</span>}
      </span>
      {children}
    </div>
  );
}

/** A measure of the list. In a row: label over value. In the wide card's column: label left, value
 *  right, a hairline between lines. */
function Item({ label, title, defKey, value, unit, at }: { label: string; title?: string; defKey: MessageKey; value: string; unit?: string | null; at?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 @[30rem]/card:flex-row @[30rem]/card:items-baseline @[30rem]/card:justify-between @[30rem]/card:gap-3 @[30rem]/card:border-t @[30rem]/card:border-[color:color-mix(in_oklab,var(--divider)_70%,transparent)] @[30rem]/card:py-[0.42rem] @[30rem]/card:first:border-t-0">
      <span className="text-[0.8rem] leading-tight text-muted">
        <Term title={title ?? label} body={m[defKey]()}>{label}</Term>
        <LagStamp at={at} />
      </span>
      <Figure value={value} unit={unit} />
    </div>
  );
}

const Figure = ({ value, unit }: { value: string; unit?: string | null }) => (
  <span className="whitespace-nowrap font-display text-[clamp(1.1rem,6.3cqw,1.55rem)] font-semibold leading-none text-fg [font-feature-settings:'tnum'] @[30rem]/card:text-[1.3rem]">
    {value}
    {unit && value !== '—' && <span className="ml-1 text-[0.78rem] font-normal text-muted">{unit}</span>}
  </span>
);

/** "From NNW", under the dial. French elides before a vowel: "Vient du NNO", "Vient de l’O". */
function fromText(deg: number, locale: Locale): { lead: string; point: string } {
  const point = compass(deg, locale);
  return { lead: /^[EO]/.test(point) ? m.cc_comes_from_vowel() : m.cc_comes_from(), point };
}

function Dial({ dir, spread = null, at, title, body, detail }: { dir: Value; spread?: number | null; at?: string; title: string; body: string; detail?: string }) {
  const { locale } = useLocale();
  const from = dir ? fromText(dir.value, locale) : null;
  return (
    <div className="flex flex-col items-center gap-1.5 text-center @max-[34rem]/card:items-end">
      <Compass deg={dir?.value ?? null} spread={spread} className="w-[clamp(4.6rem,23cqw,6.2rem)] @[30rem]/card:w-[6.2rem]" />
      <span className="text-[0.84rem] text-muted">
        <Term title={title} body={detail ? `${detail}. ${body}` : body} align="end">
          {from ? (
            <>
              {from.lead}
              {from.lead.endsWith('’') ? '' : ' '}
              <strong className="font-display font-bold text-fg">{from.point}</strong>
            </>
          ) : (
            `${title} —`
          )}
        </Term>
        <LagStamp at={at} />
      </span>
    </div>
  );
}

/** How organised the swell is (spec 0023 §9): the word, its place among the five, and the figure.
 *  It opens the scale with the current class marked. Neutral ink: a steep sea is not an alarm. */
function SteepnessReadout({ pct, locale }: { pct: number; locale: Locale }) {
  const [open, setOpen] = useState(false);
  const idx = steepnessClassIndex(pct);
  const word = m[STEEPNESS_CLASSES[idx].labelKey]();
  const value = `${fmtNumber(pct, locale, 1)}\u00a0%`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 self-start rounded-md border-0 bg-transparent p-0 text-left text-[0.84rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className="inline-flex gap-[3px]" aria-hidden="true">
            {STEEPNESS_CLASSES.map((c, i) => (
              <span key={c.labelKey} className="h-[6px] w-3 rounded-[2px]" style={{ background: i === idx ? 'var(--text)' : 'color-mix(in oklab, var(--text) 22%, transparent)' }} />
            ))}
          </span>
          <span className="font-semibold text-fg">{word.charAt(0).toLocaleUpperCase(locale) + word.slice(1)}</span>
          <span className="text-muted underline decoration-dotted decoration-[color:var(--text-3)] underline-offset-[3px]">
            {m.cc_steepness().toLocaleLowerCase(locale)} {value}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" role="dialog" aria-label={m.cc_steepness()} className="flex w-[19rem] flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-display text-[0.92rem] font-semibold text-fg">{m.cc_steepness()}</span>
          <span className="font-mono text-[0.82rem] text-muted">{value}</span>
        </div>
        <span className="text-[0.82rem] leading-snug text-muted">{m.def_steepness()}</span>
        <SteepnessScale active={idx} />
        <span className="text-[0.78rem] leading-snug text-faint">{m.steep_hint()}</span>
        <button
          type="button"
          className="self-start rounded-md text-[0.8rem] text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          onClick={() => {
            setOpen(false);
            openGlossary('steepness');
          }}
        >
          {m.steep_more()} →
        </button>
      </PopoverContent>
    </Popover>
  );
}

// Narrow: hero left and dial right, the list across below. Wide: dial, hero, list side by side.
const BODY =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-4 [grid-template-areas:'hero_dial'_'list_list'] @[30rem]/card:grid-cols-[auto_minmax(0,1fr)_minmax(10rem,0.85fr)] @[30rem]/card:gap-x-6 @[30rem]/card:[grid-template-areas:'dial_hero_list']";
const LIST = '[grid-area:list] grid gap-x-3 gap-y-3 @[30rem]/card:flex @[30rem]/card:flex-col @[30rem]/card:gap-0';
const FOOT = 'mt-auto';

export default function CurrentConditions({
  campaign, latest, manifest, wind, windPending, defaultStation, selectedStation, onSelectStation, allBuoysSilent,
}: {
  campaign: string;
  latest: Series;
  manifest: Manifest;
  wind: WindData | null;
  /** The station's first answer is on its way: load, don't say "unavailable". */
  windPending: boolean;
  defaultStation: string | null;
  selectedStation: string | null;
  onSelectStation: (id: string, isDefault: boolean) => void;
  allBuoysSilent: boolean;
}) {
  const { locale } = useLocale();
  const { units } = useUnits();
  const tz = manifest.timezone;
  const now = useNow(30_000);

  // Every value is read through `sea` / `air`, never a bare `lastValue`: a value is shown only
  // while it belongs to its realm's current reading, i.e. measured at most FRESH_MAX_MS before the
  // realm's stamp. A buoy that keeps its wave height and loses its direction otherwise shows a
  // 35 h-old direction (and a verdict built on it) under a fresh stamp.
  const sea = (key: string): Value => lastValue(latest, key, FRESH_MAX_MS);
  const hs = sea('significant_wave_height_m');
  const hmax = sea('max_wave_height_m');
  const period = sea('significant_period_s');
  const dir = sea('peak_direction_deg');
  const spread = sea('peak_directional_spread_deg');
  const seaTemp = sea('sea_temperature_c');
  // Steepness is made of the values printed beside it, and only when both come from the SAME
  // reading. Never smoothed: it would disagree with them and with the chart's last point (0023 §9).
  const steepness = hs && period && hs.at === period.at ? steepnessPct(hs.value, period.value) : null;

  const wl = wind?.latest;
  const air = (key: string): Value => (wl ? lastValue(wl, key, FRESH_MAX_MS) : null);
  const windSpeed = air('wind_speed_ms');
  const windDir = air('wind_direction_deg');
  const gust = air('wind_gust_ms');
  const gustDir = air('wind_gust_direction_deg');
  const airTemp = air('air_temperature_c');
  const rain = air('precipitation_mm');
  const humidity = air('humidity_pct');
  const pressure = air('pressure_msl_hpa');

  const num = (v: Value, digits = 1) => (v ? fmtNumber(v.value, locale, digits) : '—');
  // Units-aware value for speed, temperature and pressure (spec 0014); the unit is `suffix(key)`.
  const fmtU = (v: Value, key: string) => (v ? formatKeyValue(key, v.value, units, locale) : '—');
  const suffix = (key: string) => keySuffix(key, units) ?? '';

  // One stamp PER REALM (spec 0015 §7): the two feeds stall independently.
  const seaStampMs = latestTimestamp(latest);
  const seaFresh = seaStampMs != null ? freshness(now - seaStampMs) : 'stale';
  const airStampMs = wl ? latestTimestamp(wl) : null;
  const airFresh = airStampMs != null ? freshness(now - airStampMs) : 'stale';
  const seaOff = seaFresh === 'stale';
  const airOff = airFresh === 'stale';
  const lagOf = (v: Value, stampMs: number | null) =>
    v && stampMs != null && v.at < stampMs ? fmtTimeOfDay(v.at, locale, tz, units.clock) : undefined;
  const seaLag = (v: Value) => lagOf(v, seaStampMs);
  const airLag = (v: Value) => lagOf(v, airStampMs);
  const lastReading = (ms: number | null) => (ms != null ? `${m.cc_last_reading()} : ${fmtStamp(ms, now, locale, tz, units.clock).text}` : '');
  const from = (v: Value) => (v ? compass(v.value, locale) : '—');
  const degrees = (v: NonNullable<Value>) => `${compass(v.value, locale)} ${Math.round(v.value)}°`;

  // The one cross-realm claim, so it needs both realms reporting (spec 0024 §2).
  const shore = !seaOff && !airOff ? shoreRelation(windDir?.value, dir?.value) : null;

  const period_ = <Item label={m.cc_period_short()} title={m.cc_period()} defKey="def_period" value={num(period)} unit="s" at={seaLag(period)} />;
  const water = <Item label={m.cc_water()} title={m.cc_sea_temp()} defKey="def_sea_temp" value={fmtU(seaTemp, 'sea_temperature_c')} unit={suffix('sea_temperature_c')} at={seaLag(seaTemp)} />;

  const airList = (
    <div className={cn(LIST, 'grid-cols-[repeat(4,auto)] justify-between @max-[19rem]/card:grid-cols-2 @max-[19rem]/card:justify-normal')}>
      <Item label={m.cc_air_short()} title={m.cc_air_temp()} defKey="def_air_temp" value={fmtU(airTemp, 'air_temperature_c')} unit={suffix('air_temperature_c')} at={airLag(airTemp)} />
      <Item label={m.cc_rain()} defKey="def_rain" value={num(rain)} unit="mm/h" at={airLag(rain)} />
      <Item label={m.cc_humidity()} defKey="def_humidity" value={num(humidity, 0)} unit="%" at={airLag(humidity)} />
      <Item label={m.cc_pressure()} defKey="def_pressure" value={fmtU(pressure, 'pressure_msl_hpa')} unit={suffix('pressure_msl_hpa')} at={airLag(pressure)} />
    </div>
  );

  return (
    <section aria-label={`${m.cc_title()} · ${manifest.buoy.name}`} className="grid gap-3 md:grid-cols-2">
      {/* ---- Sea (buoy) ---- */}
      <article className={cn(CARD_BASE, seaOff ? CARD_OFF : CARD.sea)}>
        <header className="flex items-center justify-between gap-3">
          <RealmTag realm="sea" off={seaOff} />
          <Stamp realm="sea" fresh={seaFresh} stampMs={seaStampMs} refreshedMs={Date.parse(manifest.generated_at) || null} tz={tz} now={now} />
        </header>
        {seaOff ? (
          // A silent buoy has no current conditions, so it stops taking the room of one: what
          // happened in a sentence, then its last reading, dated, without a dial (spec 0024 §2).
          <>
            <p className="m-0 text-[0.86rem] leading-snug text-muted">
              {allBuoysSilent ? m.cc_silent_all() : m.cc_silent_one()} {lastReading(seaStampMs)}
            </p>
            <div className="grid grid-cols-3 gap-x-3 gap-y-3.5 @[28rem]/card:grid-cols-5">
              <LastItem label={m.cc_wave_short()} title={m.cc_wave_height()} defKey="def_wave_height" value={num(hs)} unit="m" />
              <LastItem label={m.cc_max_short()} title={m.cc_max_wave()} defKey="def_max_wave" value={num(hmax)} unit="m" />
              <LastItem label={m.cc_period_short()} title={m.cc_period()} defKey="def_period" value={num(period)} unit="s" />
              <LastItem label={dir ? fromText(dir.value, locale).lead.replace('’', ' ') : m.cc_comes_from()} title={m.cc_direction()} defKey="def_direction" value={from(dir)} />
              <LastItem label={m.cc_water()} title={m.cc_sea_temp()} defKey="def_sea_temp" value={fmtU(seaTemp, 'sea_temperature_c')} unit={suffix('sea_temperature_c')} />
            </div>
          </>
        ) : (
          <>
            <div className={BODY}>
              <div className="[grid-area:hero]">
                <Hero label={m.cc_wave_height()} def={m.def_wave_height()} value={num(hs)} unit="m" at={seaLag(hs)} color="var(--accent)" />
              </div>
              <div className="[grid-area:dial]">
                <Dial
                  dir={dir}
                  spread={spread?.value ?? null}
                  at={seaLag(dir)}
                  title={m.cc_direction()}
                  body={m.def_direction()}
                  detail={dir ? `${degrees(dir)}${spread ? `, ${m.cc_spread().toLocaleLowerCase(locale)} ±${Math.round(spread.value)}°` : ''}` : undefined}
                />
              </div>
              <div className={cn(LIST, 'grid-cols-3')}>
                <Item label={m.cc_max_wave()} defKey="def_max_wave" value={num(hmax)} unit="m" at={seaLag(hmax)} />
                {period_}
                {water}
              </div>
            </div>
            {steepness != null && (
              <div className={FOOT}>
                <SteepnessReadout pct={steepness} locale={locale} />
              </div>
            )}
          </>
        )}
      </article>

      {/* ---- Land (station) ---- */}
      <article className={cn(CARD_BASE, wind && airOff ? CARD_OFF : CARD.air)}>
        <header className="flex items-center justify-between gap-3">
          <RealmTag realm="air" off={!!wind && airOff} />
          <div className="flex min-w-0 flex-wrap items-baseline justify-end gap-x-2.5 gap-y-0.5 text-[0.8rem] text-muted">
            <StationPicker campaign={campaign} selected={selectedStation} defaultStation={defaultStation} onSelect={onSelectStation} />
            {wind && <Stamp realm="air" fresh={airFresh} stampMs={airStampMs} refreshedMs={Date.parse(wind.manifest.generated_at) || null} tz={tz} now={now} />}
          </div>
        </header>
        {!wind ? (
          <>
            <p role="status" className={windPending ? 'sr-only' : 'm-0 text-[0.86rem] text-muted'}>
              {windPending ? m.cc_wind_loading() : manifest.wind || selectedStation ? m.cc_wind_unavailable() : m.cc_wind_none()}
            </p>
            {windPending && <CardBodySkeleton items={5} />}
          </>
        ) : airOff ? (
          <>
            <p className="m-0 text-[0.86rem] leading-snug text-muted">{lastReading(airStampMs)}</p>
            <div className="grid grid-cols-3 gap-x-3 gap-y-3.5 @[28rem]/card:grid-cols-5">
              <LastItem label={m.cc_wind()} defKey="def_wind" value={fmtU(windSpeed, 'wind_speed_ms')} unit={suffix('wind_speed_ms')} />
              <LastItem label={m.cc_gusts()} defKey="def_gust" value={fmtU(gust, 'wind_gust_ms')} unit={suffix('wind_gust_ms')} />
              <LastItem label={m.cc_wind_dir()} defKey="def_wind" value={from(windDir)} />
              <LastItem label={m.cc_air_short()} title={m.cc_air_temp()} defKey="def_air_temp" value={fmtU(airTemp, 'air_temperature_c')} unit={suffix('air_temperature_c')} />
              <LastItem label={m.cc_pressure()} defKey="def_pressure" value={fmtU(pressure, 'pressure_msl_hpa')} unit={suffix('pressure_msl_hpa')} />
            </div>
          </>
        ) : (
          <>
            <div className={BODY}>
              <div className="[grid-area:hero]">
                {/* The wind leads the page only when the sea has nothing to say. */}
                <Hero label={m.cc_wind()} def={m.def_wind()} value={fmtU(windSpeed, 'wind_speed_ms')} unit={suffix('wind_speed_ms')} at={airLag(windSpeed)} color="var(--c-wind)" small={!seaOff}>
                  <span className="text-[0.84rem] text-muted">
                    <Term title={m.cc_gust()} body={m.def_gust()}>{m.cc_gusts()}</Term>{' '}
                    <strong className="font-display text-[1.25rem] font-semibold text-fg">{fmtU(gust, 'wind_gust_ms')}</strong>
                    {gust && ` ${suffix('wind_gust_ms')}`}
                    <LagStamp at={airLag(gust)} />
                  </span>
                </Hero>
              </div>
              <div className="[grid-area:dial]">
                <Dial
                  dir={windDir}
                  at={airLag(windDir)}
                  title={m.cc_wind_dir()}
                  body={m.def_wind()}
                  detail={windDir ? `${degrees(windDir)}${gustDir ? `, ${m.cc_gust().toLocaleLowerCase(locale)} ${degrees(gustDir)}` : ''}` : undefined}
                />
              </div>
              {airList}
            </div>
            {shore && (
              <div className={cn(FOOT, 'text-[0.84rem] font-semibold')} style={{ color: `color-mix(in oklab, var(${shoreColorVar(shore)}), var(--text) var(--verdict-ink))` }}>
                <Term title={m.cc_shore()} body={m.def_offshore()}>{m[`shore_${shore}` as MessageKey]()}</Term>
              </div>
            )}
          </>
        )}
      </article>
    </section>
  );
}

/** A value of a silent source's last reading: same size for all, no realm colour. */
function LastItem({ label, title, defKey, value, unit }: { label: string; title?: string; defKey: MessageKey; value: string; unit?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-[0.8rem] leading-tight text-muted">
        <Term title={title ?? label} body={m[defKey]()}>{label}</Term>
      </span>
      <span className="whitespace-nowrap font-display text-[1.5rem] font-semibold leading-none text-fg [font-feature-settings:'tnum']">
        {value}
        {unit && value !== '—' && <span className="ml-1 text-[0.78rem] font-normal text-muted">{unit}</span>}
      </span>
    </div>
  );
}
