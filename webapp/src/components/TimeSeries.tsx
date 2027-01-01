// Synced multi-panel time-series (uPlot, canvas). One instance per panel, sharing
// the x-axis + crosshair. Theme-aware (re-created when the theme changes).
// Feeds from tiered files: 30-min detail on narrow windows, hourly/daily means on wider.
//
// Spec 0003 batch 1: year-aware x-axis ticks, clipped points, always-present temp panel
// with an empty-state overlay, a discreet hover value card, a visible zoom selection,
// and a Raw/Light/Strong smoother. Batch 2: a unified time navigator — presets +
// per-year/month jumps + a calendar date-range cherry-picker + a heat-ribbon overview.
// Phase 3: the direction track is a custom cyclical-hue arrow-glyph layer with a
// wrap-aware spread band (drawn straight onto the canvas; see drawDirectionLayer).
//
// Spec 0006 (Phase 7): an accessible per-window data summary (visually-hidden <table>)
// makes the canvases readable to assistive tech, and a touch pinch/drag plugin zooms &
// pans on phones with a Reset affordance. A completed drag/pinch zoom commits its window
// (so a finer tier loads); an explicit navigator group (pan ‹ ›, zoom − +, ⟲ Reset) gives
// the same actions as discoverable, labelled buttons.

import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { useTheme } from '../lib/theme';
import { useLocale, type MessageKey } from '@/lib/i18n';
import { m } from '@/paraglide/messages';
import { cn } from '@/lib/utils';
import { compass, dirColor, fmtDay, fmtDayMonth, fmtNumber, fmtDateTime, fmtAxisTick, fmtTimeOfDay, relativeAgo } from '../lib/format';
import { useUnits, measureKind, measureSuffix, formatKeyValue, convertMeasure } from '../lib/units';
import { loadParquetTier, loadWindParquetTier, type Columnar } from '../lib/parquet';
import { reconstructCurve, extremaSeries, tideHeightAt, type TideEvent, type Tides } from '../lib/tides';
import { STEEPNESS_KEY, STEEPNESS_BOUNDS, STEEPNESS_CLASSES, steepnessClassIndex, withSteepness } from '../lib/steepness';
import { openGlossary } from '../lib/glossary';
import { CalendarIcon, iconSvg, SlidersIcon, type IconName } from './icons';
import { touchZoomPlugin } from '../lib/uplotTouch';
import { useNow } from '../lib/useNow';
import HeatRibbon from './HeatRibbon';
import DatePicker from './DatePicker';

const SYNC_KEY = 'olatu-ts';
const DAY = 86_400;
const HOUR = 3_600;
// Tightest window the presets / a drag-zoom may resolve to (sub-day is allowed now — spec 0013 rev).
const MIN_SPAN = HOUR;

// The axis is a CLOCK (spec 0021 §2). It ticks on its own so the "now" rule glides; the window
// itself follows the clock only lazily (see the follow effect) — every slide rebuilds the stack.
const CLOCK_TICK_MS = 60_000;
// A realm whose freshest reading is older than this has stopped reporting: its panels get a
// hatched silence band. Same boundary as `freshness()`'s fresh→aging step, deliberately — the
// chart and the Current-Conditions badges must not disagree about who is alive (spec 0021 §3.3).
const SILENT_AFTER = 2 * HOUR;
// ...and past this one the band is captioned. `freshness()`'s aging→stale step, i.e. the age at
// which Current Conditions dresses the whole realm as dormant (0015 §8).
const SILENT_LABEL_AFTER = 6 * HOUR;
/** How far the right edge may lag the clock before the window slides — and the slack `atEnd`
 *  allows, which must be the same number or the ' >' button reads as disabled between slides.
 *  Proportional to the window (2 % is ~16 px on a desktop plot) with a 5-minute floor, because a
 *  slide destroys and re-creates every uPlot. New DATA bypasses it entirely (spec 0021 §3.2).
 *  Capped at a day so a multi-year window doesn't call itself "at the end" a week short of it. */
const edgeTol = (span: number) => Math.min(Math.max(5 * 60, span * 0.02), DAY);

const CHIP_BASE =
  'inline-flex shrink-0 items-center justify-center font-mono text-[0.78rem] rounded-[0.5rem] border px-[0.7rem] py-[0.32rem] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-35 disabled:cursor-default disabled:pointer-events-none max-md:min-h-11';
// The ranges: one segmented control (spec 0026 §4), and ONE horizontally-scrollable line where it
// does not fit: twelve 44px chips wrapped to three rows pushed the charts a third of a screen down
// (spec 0017 §4). The scrollbar is hidden; the partially-cut last one is the affordance.
const SEGMENTS =
  'flex max-w-full overflow-x-auto rounded-[0.6rem] border border-line bg-surface p-[0.15rem] [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';
const SEGMENT =
  'shrink-0 cursor-pointer whitespace-nowrap rounded-[0.45rem] border-0 bg-transparent px-[0.52rem] py-[0.3rem] text-[0.82rem] font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent max-md:min-h-11 max-md:px-[0.8rem]';
const chipCls = (active: boolean) =>
  cn(CHIP_BASE, active ? 'border-accent bg-accent text-bg' : 'border-line bg-surface text-muted hover:border-accent hover:text-fg');

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const yStart = (y: number) => Date.UTC(y, 0, 1) / 1000;
const yEnd = (y: number) => Date.UTC(y + 1, 0, 1) / 1000 - 1;
const mStart = (y: number, mo: number) => Date.UTC(y, mo, 1) / 1000;
const mEnd = (y: number, mo: number) => Date.UTC(y, mo + 1, 1) / 1000 - 1;
/** Direction arrow glyphs drawn straight onto uPlot's canvas: density-thinned so they
 *  never overlap, each rotated to the swell's travel direction and coloured by its
 *  cyclical from-direction hue (spec 0001 §7.1, 0002 §4.6). Direction is CYCLICAL
 *  (0°≡360°), so it isn't projected onto a linear y-axis (which would print N twice and
 *  make a swell near north leap top↔bottom). Instead every arrow sits on ONE centred
 *  row — rotation + colour carry the direction, both inherently wrap-correct. */
function drawArrowGlyphs(u: uPlot, xs: number[], dir: (number | null)[], dpr: number, color?: string) {
  const ctx = u.ctx;
  const { left, top, width, height } = u.bbox;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();

  const xAt = (i: number) => u.valToPos(xs[i], 'x', true);
  const yc = top + height / 2; // single centred row — no linear direction axis
  const inX = (px: number) => px >= left - 2 && px <= left + width + 2;

  // Arrow glyphs, thinned to a minimum pixel spacing so they never overlap. These are
  // the hero of the panel, so they're drawn large; minGap scales with size to match.
  const minGap = 26 * dpr;
  const s = 7.5 * dpr;
  let lastX = -Infinity;
  for (let i = 0; i < xs.length; i++) {
    const d = dir[i];
    if (d == null) continue;
    const px = xAt(i);
    if (!inX(px) || px - lastX < minGap) continue;
    lastX = px;
    ctx.save();
    ctx.translate(px, yc);
    ctx.rotate(((d + 180) * Math.PI) / 180); // local "up" → the way the swell travels
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(s * 0.66, s * 0.55);
    ctx.lineTo(s * 0.2, s * 0.55);
    ctx.lineTo(s * 0.2, s);
    ctx.lineTo(-s * 0.2, s);
    ctx.lineTo(-s * 0.2, s * 0.55);
    ctx.lineTo(-s * 0.66, s * 0.55);
    ctx.closePath();
    // Both direction rows (swell + wind) carry the cyclical from-direction hue: direction is
    // encoded by cardinal colour, realm by the panel's realm bar/tag (spec 0013 revision). The
    // optional `color` override is kept for callers that want a flat colour.
    ctx.fillStyle = color ?? dirColor(d);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

/** Insert null break-points across real outages so a line never bridges a gap. A "gap" is a
 *  delta far larger than the LOCAL sampling cadence, tracked causally with an EWMA of the normal
 *  deltas — NOT the global minimum. That distinction is the whole point: a source can MIX
 *  cadences. The current-year wind file appends a 6-min live tail to an hourly history, so keying
 *  the threshold off the global-min (6 min) flagged every hourly history step (3600 s ≫ 4×360 s)
 *  as a gap and shattered the line into invisible dots — the reported "wind vanishes when I zoom
 *  into an older window" (at 1Y the uniform hourly-*means* tier loads, so it looked fine; zoomed
 *  in, the mixed-cadence year tier loaded). Because the coarse history always precedes the fine
 *  live tail chronologically, a causal EWMA stays coarse through all of the history and only
 *  sharpens in the tail, so neither regime is ever shattered — now or as the live feed grows.
 *  Returns the gap-aware x + per-key columns the charts and headings read from. Shared by the
 *  buoy and wind-station sources (each has its own x-grid). */
const GAP_FACTOR = 4; // a delta > 4× the local cadence is a real outage → break the line
const GAP_EWMA_ALPHA = 0.15; // cadence tracker responsiveness (~adapts over a handful of samples)
function gapAware(src: Columnar): { gxs: number[]; gcols: Record<string, (number | null)[]> } {
  const sxs = src.t;
  const keys = Object.keys(src).filter((k) => k !== 't');
  const gxs: number[] = [];
  const gcols: Record<string, (number | null)[]> = {};
  for (const k of keys) gcols[k] = [];
  let cadence = 0; // EWMA of normal (non-gap) deltas; seeded from the first positive delta
  for (let i = 0; i < sxs.length; i++) {
    if (i > 0) {
      const d = sxs[i] - sxs[i - 1];
      if (cadence === 0 && d > 0) cadence = d; // seed → the first delta is never itself a gap
      if (cadence > 0 && d > GAP_FACTOR * cadence) {
        // A real outage: break the line with a null just after the last sample, and do NOT fold
        // this (huge) delta into the cadence estimate — that would poison the tracker.
        gxs.push(sxs[i - 1] + cadence);
        for (const k of keys) gcols[k].push(null);
      } else if (d > 0) {
        cadence = GAP_EWMA_ALPHA * d + (1 - GAP_EWMA_ALPHA) * cadence; // track the local cadence
      }
    }
    gxs.push(sxs[i]);
    for (const k of keys) gcols[k].push((src[k] as (number | null)[])[i]);
  }
  return { gxs, gcols };
}

/** "This realm has stopped reporting": a hatched band from its last reading to the right edge
 *  (spec 0021 §3.3). Painted in `drawClear`, so the grid and the series land on top of it — it is
 *  ground, not ink. The texture carries the meaning on every affected panel. */
function drawSilenceBand(u: uPlot, from: number, dpr: number, color: string) {
  const { left, top, width, height } = u.bbox;
  const x0 = Math.max(left, u.valToPos(from, 'x', true));
  const x1 = left + width;
  if (x1 - x0 < 2) return;
  const ctx = u.ctx;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, top, x1 - x0, height);
  ctx.clip();
  ctx.globalAlpha = 0.07;
  ctx.fillStyle = color;
  ctx.fillRect(x0, top, x1 - x0, height);
  // 45° hatch, stepped in DEVICE px so the texture stays even at any dpr.
  ctx.globalAlpha = 0.24;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, dpr * 0.7);
  ctx.beginPath();
  for (let x = x0 - height; x < x1; x += 7 * dpr) {
    ctx.moveTo(x, top + height);
    ctx.lineTo(x + height, top);
  }
  ctx.stroke();
  ctx.restore();
}

/** The band's caption, on ONE panel per realm (the topmost that can hold it), and only when it
 *  fits. Painted in `draw`, on a plate: as ground, a grid line could strike it through. */
function drawSilenceCaption(u: uPlot, from: number, labels: string[], dpr: number, ink: string, plate: string) {
  const { left, top, width, height } = u.bbox;
  const x0 = Math.max(left, u.valToPos(from, 'x', true));
  const x1 = left + width;
  const ctx = u.ctx;
  ctx.save();
  ctx.font = `${11 * dpr}px IBM Plex Mono, monospace`;
  // Longest wording that fits, in order — on a phone the band is ~220 px, which holds the age
  // ("4 days ago") but not the realm-qualified sentence. Never clip or overhang: a band too
  // narrow even for the short form just stays textured.
  const fits = labels.find((t) => ctx.measureText(t).width + 18 * dpr <= x1 - x0);
  if (fits) {
    const w = ctx.measureText(fits).width + 14 * dpr;
    ctx.fillStyle = plate;
    ctx.fillRect((x0 + x1 - w) / 2, top + height / 2 - 10 * dpr, w, 20 * dpr);
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fits, (x0 + x1) / 2, top + height / 2);
  }
  ctx.restore();
}

// Steepness reading scale (spec 0023 §5). The panel's y-domain is FIXED at 0–3 % (it only grows
// for the <1 % of sea states beyond it), so each class band sits at the same height in every
// window: you learn to read the panel by position — low is a long swell, high is a wind sea.
const STEEPNESS_AXIS_TOP = 3;
// ONE neutral ink, more of it per class — sequential, never a traffic light: a steep sea is not
// "bad" (nor a long swell "good": that also takes a quiet local wind, which this cannot see).
const STEEPNESS_BAND_ALPHA = [0, 0.035, 0.07, 0.115, 0.17];

/** Each class as [index, top px, bottom px] on the current y-scale (device px), skipping a class
 *  that starts above the visible scale. Shared by the band fill and the band labels. */
function steepnessBandSpans(u: uPlot): [number, number, number][] {
  const yMax = u.scales.y.max;
  if (yMax == null) return [];
  const out: [number, number, number][] = [];
  let lower = 0;
  STEEPNESS_CLASSES.forEach((c, i) => {
    const from = lower;
    const to = Math.min(c.upTo, yMax);
    lower = c.upTo;
    if (to > from) out.push([i, u.valToPos(to, 'y', true), u.valToPos(from, 'y', true)]);
  });
  return out;
}

/** The class bands, painted in `drawClear` like the silence band: ground, under the grid and the
 *  line. */
function drawSteepnessBands(u: uPlot, ink: string) {
  const { left, top, width, height } = u.bbox;
  const ctx = u.ctx;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  ctx.fillStyle = ink;
  for (const [i, y0, y1] of steepnessBandSpans(u)) {
    if (STEEPNESS_BAND_ALPHA[i] <= 0) continue;
    ctx.globalAlpha = STEEPNESS_BAND_ALPHA[i];
    ctx.fillRect(left, y0, width, y1 - y0);
  }
  ctx.restore();
}

/** Each band named in place, at the LEFT — the newest readings, the ones that matter, are at the
 *  right. Painted in `draw`, i.e. OVER the line, on a translucent plate: as ground the names were
 *  struck through wherever the curve crossed them, and a struck-through label is worse than a
 *  dimmed stretch of the oldest data in the window. The plates may not eat the plot, so
 *  `labelSets` runs from the most to the least generous and the FIRST set that fits is used
 *  whole (never a mix): the full names on a desktop, the short ones on a tablet, and only the two
 *  END bands on a phone — or on any plot whose bands are thinner than a line of type (a short
 *  panel, or a window with a peak that stretched the scale). The two ends are enough to say which
 *  way the scale runs, which is the one thing the panel must not leave to the glossary. */
interface SteepnessLabelSet {
  labels: string[]; // one per class; '' leaves that band unnamed
  max: number; // largest share of the plot width a plate may take
  every: boolean; // names every band (needs room for a line of type in each) vs the two ends only
}
function drawSteepnessLabels(u: uPlot, labelSets: SteepnessLabelSet[], dpr: number, text: string, plate: string) {
  const { left, top, width, height } = u.bbox;
  const ctx = u.ctx;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  ctx.font = `${10 * dpr}px IBM Plex Mono, monospace`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const padX = 4 * dpr;
  const inset = 6 * dpr;
  const spans = steepnessBandSpans(u);
  // The bounded classes are the thin ones (0.5 point each, bar the fourth); the top one is open.
  // 15px, not the 13px a plate needs: at 13 the plates of neighbouring bands touch and the left
  // edge reads as one grey slab.
  const roomy = spans.filter(([i]) => Number.isFinite(STEEPNESS_CLASSES[i].upTo)).every(([, y0, y1]) => y1 - y0 >= 15 * dpr);
  const set = labelSets.find((ls) => (roomy || !ls.every) && Math.max(...ls.labels.map((t) => ctx.measureText(t).width)) + 2 * padX + inset <= width * ls.max);
  if (set) {
    for (const [i, y0, y1] of spans) {
      const label = set.labels[i];
      // A band thinner than a line of type stays unnamed rather than spilling onto its neighbour.
      if (!label || y1 - y0 < 11 * dpr) continue;
      const w = ctx.measureText(label).width;
      const plateH = Math.min(13 * dpr, y1 - y0);
      const yc = (y0 + y1) / 2;
      ctx.globalAlpha = 0.78;
      ctx.fillStyle = plate;
      ctx.fillRect(left + inset, yc - plateH / 2, w + 2 * padX, plateH);
      ctx.globalAlpha = 1;
      ctx.fillStyle = text;
      ctx.fillText(label, left + inset + padX, yc + 0.5 * dpr);
    }
  }
  ctx.restore();
}

// Tide extrema markers: ▲ above each high, ▼ below each low, riding the reconstructed
// water-level curve (spec 0008 §8.3). Density-thinned to a minimum pixel spacing like the
// direction glyphs; drawn only on narrow windows (the wide-window zig-zag already vertices
// at the extrema, so markers there would just clutter).
function drawTideMarkers(u: uPlot, events: TideEvent[], color: string, dpr: number) {
  const ctx = u.ctx;
  const { left, top, width, height } = u.bbox;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  ctx.fillStyle = color;
  const minGap = 20 * dpr;
  const s = 4 * dpr;
  let lastX = -Infinity;
  for (const e of events) {
    const px = u.valToPos(e.t / 1000, 'x', true);
    if (px < left - 2 || px > left + width + 2 || px - lastX < minGap) continue;
    lastX = px;
    const py = u.valToPos(e.h, 'y', true);
    const high = e.kind === 'high';
    ctx.beginPath();
    if (high) {
      ctx.moveTo(px, py - s * 1.9);
      ctx.lineTo(px - s, py - s * 0.4);
      ctx.lineTo(px + s, py - s * 0.4);
    } else {
      ctx.moveTo(px, py + s * 1.9);
      ctx.lineTo(px - s, py + s * 0.4);
      ctx.lineTo(px + s, py + s * 0.4);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** UTC epochs (seconds) of every buoy-local midnight in [xmin, xmax]. Recomputed from
 *  calendar parts per day so DST transitions (a 23/25 h civil day) don't drift the
 *  boundary by an hour. Only meaningful on narrow windows; callers guard the span. */
function dayBoundaries(xmin: number, xmax: number, tz: string): number[] {
  const parts = (ts: number) => {
    const o: Record<string, number> = {};
    for (const x of new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour12: false,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(new Date(ts * 1000))) {
      if (x.type !== 'literal') o[x.type] = +x.value;
    }
    return o;
  };
  // Local midnight of a Y/M/D, as a UTC epoch: guess UTC-midnight, then subtract the
  // tz offset measured at that instant.
  const midnightUTC = (y: number, mo: number, da: number) => {
    const guess = Date.UTC(y, mo - 1, da) / 1000;
    const q = parts(guess);
    const asUTC = Date.UTC(q.year, q.month - 1, q.day, q.hour % 24, q.minute, q.second) / 1000;
    return guess - (asUTC - guess);
  };
  const out: number[] = [];
  const p0 = parts(xmin);
  const cal = new Date(Date.UTC(p0.year, p0.month - 1, p0.day));
  for (let i = 0; i < 400; i++) {
    const m = midnightUTC(cal.getUTCFullYear(), cal.getUTCMonth() + 1, cal.getUTCDate());
    if (m > xmax) break;
    if (m >= xmin) out.push(m);
    cal.setUTCDate(cal.getUTCDate() + 1);
  }
  return out;
}

// Beyond this span, per-day separators are visual noise, so they're skipped.
const DAY_SEP_MAX = 45 * DAY;

/** The card a panel sits in: what the page calls Sea and Land, plus the tide, which is a prediction
 *  and neither of them (spec 0026 §2). */
type Group = 'sea' | 'tide' | 'air';

/** One value of a panel's heading: read at the cursor, or the latest at rest (spec 0026 §3). */
interface HeadValue {
  key: string;
  labelKey?: MessageKey; // left out when the title already says it
  dir?: boolean;
}

interface PanelDef {
  /** Stable id for order/hidden persistence (spec 0013). */
  id: string;
  /** Data realm: `sea` reads the buoy source, `air` reads the paired wind station. */
  realm: 'sea' | 'air';
  titleKey: MessageKey;
  /** The definition behind the title, one tap away. */
  defKey?: MessageKey;
  values?: HeadValue[];
  series: { key: string; colorVar: string; width?: number; fill?: boolean; dash?: number[] }[];
  glyph?: boolean; // direction: single centred arrow row, no linear y-axis
  tide?: boolean; // marée: an external reconstructed curve + PM/BM markers (spec 0008)
  zeroBased?: boolean; // y-axis anchored at 0 (spread magnitude)
  steepness?: boolean; // cambrure: fixed 0–3 % scale + the reading-scale bands (spec 0023)
  glued?: boolean; // no heading: the arrow row of the panel above, which it follows everywhere
  emptyKey?: MessageKey;
}

const groupOf = (p: PanelDef): Group => (p.tide ? 'tide' : p.realm);

// Sea realm (buoy). A direction is the arrow row of the quantity it belongs to, so the eleven units
// are eleven questions: how high, how long and from where, how steep...
const SEA_PANELS: PanelDef[] = [
  {
    id: 'height',
    realm: 'sea',
    titleKey: 'ts_waves',
    defKey: 'def_wave_height',
    values: [
      { key: 'significant_wave_height_m', labelKey: 'cc_wave_short' },
      { key: 'max_wave_height_m', labelKey: 'cc_max_short' },
    ],
    series: [
      { key: 'significant_wave_height_m', colorVar: '--c-height', width: 2, fill: true },
      { key: 'max_wave_height_m', colorVar: '--c-max', width: 1 },
    ],
  },
  {
    id: 'period',
    realm: 'sea',
    titleKey: 'ts_swell',
    defKey: 'def_period',
    values: [
      { key: 'significant_period_s', labelKey: 'cc_period_short' },
      { key: 'peak_direction_deg', labelKey: 'cc_comes_from', dir: true },
    ],
    series: [{ key: 'significant_period_s', colorVar: '--c-period', width: 2 }],
  },
  {
    // Direction: a single row of colour+rotation arrows (see drawArrowGlyphs) — no y-axis.
    id: 'swelldir',
    realm: 'sea',
    titleKey: 'cc_direction',
    series: [{ key: 'peak_direction_deg', colorVar: '--c-dir' }],
    glyph: true,
    glued: true,
  },
  {
    // Steepness (cambrure, spec 0023): height ÷ deep-water wavelength, DERIVED in the browser from
    // the two panels above it (`withSteepness`) — so it sits right under them. Drawn in neutral
    // ink, not a ninth hue: it is a reading OF the measurements, not another measurement, and the
    // palette has no hue left that stays apart from both its neighbours and the Air amber.
    id: 'steepness',
    realm: 'sea',
    titleKey: 'cc_steepness',
    values: [{ key: STEEPNESS_KEY }],
    series: [{ key: STEEPNESS_KEY, colorVar: '--c-steep', width: 2 }],
    steepness: true,
  },
  {
    id: 'seatemp',
    realm: 'sea',
    titleKey: 'cc_sea_temp',
    defKey: 'def_sea_temp',
    values: [{ key: 'sea_temperature_c' }],
    series: [{ key: 'sea_temperature_c', colorVar: '--c-temp', width: 2, fill: true }],
    emptyKey: 'chart_temp_unavailable',
  },
  {
    id: 'spread',
    realm: 'sea',
    titleKey: 'cc_spread',
    defKey: 'def_spread',
    values: [{ key: 'peak_directional_spread_deg' }],
    series: [{ key: 'peak_directional_spread_deg', colorVar: '--c-dir', width: 1.5 }],
    zeroBased: true,
  },
  {
    // Tide (marée): the reconstructed WATER LEVEL (m) over time with ▲ high / ▼ low markers
    // (spec 0008 §8.3), fed from the per-port tides.parquet (external to the wave Columnar).
    // Y is auto min/max (water sits well above chart datum). Empty-state only where there's
    // no tide data.
    id: 'tide',
    realm: 'sea',
    titleKey: 'tide_level',
    defKey: 'def_tide',
    values: [{ key: 'tide' }],
    series: [{ key: 'tide', colorVar: '--c-tide', width: 2, fill: true }],
    tide: true,
    emptyKey: 'tide_chart_empty',
  },
];

// Air realm (the paired wind station) — plotted on the SAME x-axis as the buoy (spec 0013).
const AIR_PANELS: PanelDef[] = [
  {
    id: 'wind',
    realm: 'air',
    titleKey: 'cc_wind',
    defKey: 'def_wind',
    values: [
      { key: 'wind_speed_ms', labelKey: 'ts_mean' },
      { key: 'wind_gust_ms', labelKey: 'cc_gust' },
      { key: 'wind_direction_deg', labelKey: 'cc_comes_from', dir: true },
    ],
    series: [
      { key: 'wind_speed_ms', colorVar: '--c-wind', width: 2, fill: true },
      { key: 'wind_gust_ms', colorVar: '--c-wind', width: 1, dash: [4, 4] },
    ],
    emptyKey: 'cc_wind_unavailable',
  },
  { id: 'winddir', realm: 'air', titleKey: 'cc_wind_dir', series: [{ key: 'wind_direction_deg', colorVar: '--c-wind' }], glyph: true, glued: true },
  { id: 'airtemp', realm: 'air', titleKey: 'cc_air_temp', defKey: 'def_air_temp', values: [{ key: 'air_temperature_c' }], series: [{ key: 'air_temperature_c', colorVar: '--c-airtemp', width: 2, fill: true }], emptyKey: 'cc_wind_unavailable' },
  { id: 'rain', realm: 'air', titleKey: 'cc_rain', defKey: 'def_rain', values: [{ key: 'precipitation_mm' }], series: [{ key: 'precipitation_mm', colorVar: '--c-period', width: 1.5, fill: true }], zeroBased: true, emptyKey: 'cc_wind_unavailable' },
  // Humidity + pressure are NULLABLE (some stations drop them, per spec 0012): their own empty
  // message ("not measured at this station") is honester than the generic wind-unavailable band.
  { id: 'humidity', realm: 'air', titleKey: 'cc_humidity', defKey: 'def_humidity', values: [{ key: 'humidity_pct' }], series: [{ key: 'humidity_pct', colorVar: '--c-tide', width: 1.5 }], emptyKey: 'cc_hp_unavailable' },
  { id: 'pressure', realm: 'air', titleKey: 'cc_pressure', defKey: 'def_pressure', values: [{ key: 'pressure_msl_hpa' }], series: [{ key: 'pressure_msl_hpa', colorVar: '--c-dir', width: 1.5 }], emptyKey: 'cc_hp_unavailable' },
];

// Panel height by kind, shorter on a phone (spec 0017 §4): the stack is ~1700px on a 390px screen,
// and 124px per panel buys nothing there that 100px doesn't. Recomputed on resize, not just on
// build, so a rotation re-derives it.
const NARROW_PX = 560;
/** The time axis, printed once per card, under its last panel. */
const X_AXIS_PX = 30;
function panelHeight(panel: PanelDef, hostWidth: number, axis: boolean): number {
  const narrow = hostWidth > 0 && hostWidth < NARROW_PX;
  return (panel.glyph ? 34 : narrow ? 100 : 124) + (axis ? X_AXIS_PX : 0);
}

const ALL_PANELS: PanelDef[] = [...SEA_PANELS, ...AIR_PANELS];
const WIND_DETAIL_COLUMNS = ['wind_speed_ms', 'wind_gust_ms', 'wind_direction_deg', 'air_temperature_c', 'precipitation_mm', 'humidity_pct', 'pressure_msl_hpa'];
// A card's colour as ground and border, and as ink on its filled tag.
const GROUP_COLOR: Record<Group, string> = { sea: 'var(--accent)', tide: 'var(--c-tide)', air: 'var(--c-wind)' };
const GROUP_INK: Record<Group, string> = { sea: 'var(--accent-ink)', tide: 'var(--tide-ink)', air: 'var(--c-wind)' };
const GROUP_KEY: Record<Group, MessageKey> = { sea: 'cc_realm_sea', tide: 'tide_title', air: 'cc_realm_air' };

// Panel order + hidden set are remembered across sessions (spec 0013). Both are JSON arrays of
// unit ids; unknown/new ids are tolerated (a future panel just appends). The reorder/hide UNIT is
// a non-glued panel — a glued child (spread) always travels with its parent.
const CHARTS_ORDER_STORE = 'olatu.charts.order';
// `.v2` since spec 0026: the first store was written on every load, so an empty list there cannot be
// told from "never chosen", and the directions have left the list of units.
const CHARTS_HIDDEN_STORE = 'olatu.charts.hidden.v2';
const CHARTS_HIDDEN_V1 = 'olatu.charts.hidden';
/** Hidden until asked for: the readings a surfer checks last. Seven of eleven is a page one reads. */
const DEFAULT_HIDDEN = ['spread', 'rain', 'humidity', 'pressure'];
/** The default order up to spec 0025, which every visit stored: it was nobody's choice. */
const ORDER_V1 = 'height,period,steepness,swelldir,tide,seatemp,wind,winddir,airtemp,rain,humidity,pressure';
function storedIds(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function persistIds(key: string, ids: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    /* storage unavailable — the change still applies for this session */
  }
}

function initialOrder(): string[] {
  const stored = storedIds(CHARTS_ORDER_STORE);
  return reconcileOrder(stored.join() === ORDER_V1 ? [] : stored, ALL_PANELS);
}
function initialHidden(): string[] {
  try {
    if (localStorage.getItem(CHARTS_HIDDEN_STORE) != null) return storedIds(CHARTS_HIDDEN_STORE);
  } catch {
    return DEFAULT_HIDDEN;
  }
  const v1 = storedIds(CHARTS_HIDDEN_V1);
  // Someone who hid panels made a choice: it stands. The spread used to go with the swell direction.
  return v1.length ? v1.flatMap((id) => (id === 'swelldir' ? ['spread'] : id === 'winddir' ? [] : [id])) : DEFAULT_HIDDEN;
}

/** Reconcile a stored unit order with the units the app defines. Stored ids keep their place. A
 *  unit the store has never seen goes where it was DESIGNED to sit — right after its nearest
 *  default predecessor of the same realm (else right before its nearest successor) — so a new Sea
 *  panel lands among the Sea panels a returning reader already ordered, not under the whole Air
 *  realm. Only a unit whose realm has nothing placed yet is appended.
 *
 *  Always called with EVERY panel of both realms, whether or not a station is paired right now:
 *  the order is a preference over the whole set, and what is drawable is decided at render time
 *  (`visibleFlat` skips an id with no panel). Reconciling against the panels available at mount
 *  — when the station has not resolved yet — dropped the Air ids from the store on every load,
 *  so a custom Air order never survived a reload. */
function reconcileOrder(stored: string[], panels: PanelDef[]): string[] {
  const units = panels.filter((p) => !p.glued);
  const known = new Set(units.map((p) => p.id));
  const out = stored.filter((id) => known.has(id));
  units.forEach((p, i) => {
    if (out.includes(p.id)) return;
    let at = -1;
    for (let j = i - 1; j >= 0 && at < 0; j--) {
      if (units[j].realm === p.realm && out.includes(units[j].id)) at = out.indexOf(units[j].id) + 1;
    }
    for (let j = i + 1; j < units.length && at < 0; j++) {
      if (units[j].realm === p.realm && out.includes(units[j].id)) at = out.indexOf(units[j].id);
    }
    if (at < 0) out.push(p.id);
    else out.splice(at, 0, p.id);
  });
  return out;
}

// Imperative per-panel header controls (drag handle + hide eye), styled as a literal class string
// so Tailwind's source scanner keeps these utilities.
const TS_CTL =
  'inline-flex h-6 w-6 items-center justify-center rounded-md border border-transparent text-faint transition-colors hover:border-line hover:bg-surface hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

// `days` may be fractional for the sub-day presets (2h/6h/12h — spec 0013 rev). null = All.
const PRESETS: { key: string; labelKey: MessageKey; days: number | null }[] = [
  { key: '2H', labelKey: 'range_2h', days: 2 / 24 },
  { key: '6H', labelKey: 'range_6h', days: 6 / 24 },
  { key: '12H', labelKey: 'range_12h', days: 12 / 24 },
  { key: '1D', labelKey: 'range_1d', days: 1 },
  { key: '2D', labelKey: 'range_2d', days: 2 },
  { key: '5D', labelKey: 'range_5d', days: 5 },
  { key: '10D', labelKey: 'range_10d', days: 10 },
  { key: '1M', labelKey: 'range_1m', days: 30 },
  { key: '6M', labelKey: 'range_6m', days: 182 },
  { key: '1Y', labelKey: 'range_1y', days: 365 },
  { key: '5Y', labelKey: 'range_5y', days: 365 * 5 },
  { key: 'All', labelKey: 'range_all', days: null },
];

// The chosen range preset is remembered across sessions (spec 0006 UX polish). Default
// is 5D — a week-ish of context reads better than a single day on first open.
const RANGE_STORE = 'olatu.range';
const DEFAULT_PRESET = '5D';
function storedPreset(): string {
  try {
    const v = localStorage.getItem(RANGE_STORE);
    if (v && PRESETS.some((p) => p.key === v)) return v;
  } catch {
    /* storage unavailable (private mode) — fall back to the default */
  }
  return DEFAULT_PRESET;
}
function presetRange(key: string, t0: number, tn: number): { min: number; max: number } {
  const days = PRESETS.find((p) => p.key === key)?.days ?? 5;
  return { min: days == null ? t0 : Math.max(t0, tn - days * DAY), max: tn };
}

type Smooth = 'raw' | 'light' | 'strong';
const SMOOTH_RADIUS: Record<Smooth, number> = { raw: 0, light: 2, strong: 7 };

// The chosen smoothing is remembered across sessions, exactly like the range preset above.
const SMOOTH_STORE = 'olatu.smooth';
const DEFAULT_SMOOTH: Smooth = 'raw';
function storedSmooth(): Smooth {
  try {
    const v = localStorage.getItem(SMOOTH_STORE);
    if (v === 'raw' || v === 'light' || v === 'strong') return v;
  } catch {
    /* storage unavailable (private mode) — fall back to the default */
  }
  return DEFAULT_SMOOTH;
}

/** Centred moving average that never crosses a null (a gap break): the window stops
 *  at the first null on each side, so smoothing can't bridge an outage. */
function movingAvg(arr: (number | null)[], radius: number): (number | null)[] {
  if (radius <= 0) return arr;
  const out: (number | null)[] = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] == null) {
      out[i] = null;
      continue;
    }
    let sum = arr[i] as number;
    let n = 1;
    for (let j = i - 1; j >= Math.max(0, i - radius); j--) {
      if (arr[j] == null) break;
      sum += arr[j] as number;
      n += 1;
    }
    for (let j = i + 1; j <= Math.min(arr.length - 1, i + radius); j++) {
      if (arr[j] == null) break;
      sum += arr[j] as number;
      n += 1;
    }
    out[i] = sum / n;
  }
  return out;
}

// The buoy's measurements: the rows of the accessible table, and what the pinned scrub bar picks from.
const CARD_METRICS: { key: string; labelKey: MessageKey; unit?: string; digits?: number; dir?: boolean; pm?: boolean; icon: IconName; colorVar: string }[] = [
  { key: 'significant_wave_height_m', labelKey: 'cc_wave_height', unit: 'm', digits: 1, icon: 'waveHeight', colorVar: '--c-height' },
  { key: 'max_wave_height_m', labelKey: 'cc_max_wave', unit: 'm', digits: 1, icon: 'maxWave', colorVar: '--c-max' },
  { key: 'significant_period_s', labelKey: 'cc_period', unit: 's', digits: 1, icon: 'period', colorVar: '--c-period' },
  { key: STEEPNESS_KEY, labelKey: 'cc_steepness', unit: '%', digits: 1, icon: 'steepness', colorVar: '--c-steep' },
  { key: 'peak_direction_deg', labelKey: 'cc_direction', dir: true, icon: 'direction', colorVar: '--c-dir' },
  { key: 'peak_directional_spread_deg', labelKey: 'cc_spread', unit: '°', digits: 0, pm: true, icon: 'spread', colorVar: '--c-dir' },
  { key: 'sea_temperature_c', labelKey: 'cc_sea_temp', unit: '°C', digits: 1, icon: 'temp', colorVar: '--c-temp' },
];

// The paired station's, same use. Kept to the core four.
const AIR_CARD_METRICS: { key: string; labelKey: MessageKey; dir?: boolean; icon: IconName; colorVar: string }[] = [
  { key: 'wind_speed_ms', labelKey: 'cc_wind', icon: 'wind', colorVar: '--c-wind' },
  { key: 'wind_gust_ms', labelKey: 'cc_gust', icon: 'wind', colorVar: '--c-wind' },
  { key: 'wind_direction_deg', labelKey: 'cc_wind_dir', dir: true, icon: 'wind', colorVar: '--c-dir' },
  { key: 'air_temperature_c', labelKey: 'cc_air_temp', icon: 'temp', colorVar: '--c-airtemp' },
];
// The compact strip in the pinned touch bar (spec 0017 §5): icon + value only, no labels — the
// icons + realm colours already disambiguate, and the bar must stay two lines on a phone.
const SCRUB_SEA_KEYS = ['significant_wave_height_m', 'significant_period_s', 'peak_direction_deg', 'sea_temperature_c'];
const SCRUB_AIR_KEYS = ['wind_speed_ms', 'wind_direction_deg', 'air_temperature_c'];

// Fixed display unit for the non-convertible keys (the convertible speed/temp/pressure keys get
// their unit from `measureSuffix` + the settings, spec 0014). Powers the headings and the
// cursor bubble.
const FIXED_UNIT: Record<string, string> = {
  significant_wave_height_m: 'm',
  max_wave_height_m: 'm',
  significant_period_s: 's',
  [STEEPNESS_KEY]: '%',
  peak_directional_spread_deg: '°',
  precipitation_mm: 'mm/h',
  humidity_pct: '%',
  tide: 'm',
};

// Rain is the one ACCUMULATION here, so its unit depends on the window the tier carries — 1 h on
// the native + hourly tiers, the whole UTC day on the daily one (spec 0018 §3.3). Everything else
// is a state and reads the same at any zoom. `mm/24h` rather than a localised "mm/j" — it is the
// same string in EN/FR/ES and says the window out loud.
const RAIN_DAILY_UNIT = 'mm/24h';
function fixedUnit(key: string, dailyTier: boolean): string {
  if (key === 'precipitation_mm' && dailyTier) return RAIN_DAILY_UNIT;
  return FIXED_UNIT[key] ?? '';
}

const DETAIL_COLUMNS = [
  'significant_wave_height_m',
  'max_wave_height_m',
  'significant_period_s',
  'peak_direction_deg',
  'peak_directional_spread_deg',
  'sea_temperature_c',
];
// Tiered resolution by window span: ≤120 d → per-year 30-min files; ≤~2 yr → per-year
// hourly means; wider → daily means. Finer detail where it reads, lighter loads where it
// doesn't — both fine tiers fetch only the years in view.
const DETAIL_30MIN = 120 * DAY;
const DETAIL_HOURLY = 800 * DAY;

function mergeColumnar(parts: Columnar[], cols: string[]): Columnar {
  const out: Columnar = { t: [] };
  for (const c of cols) out[c] = [];
  for (const p of parts) {
    for (let i = 0; i < p.t.length; i++) out.t.push(p.t[i]);
    for (const c of cols) {
      const a = (p[c] as (number | null)[]) ?? [];
      for (let i = 0; i < p.t.length; i++) out[c].push(a[i] ?? null);
    }
  }
  return out;
}

export default function TimeSeries({
  campaign,
  data,
  tz,
  yearFiles,
  hourlyFiles,
  lastT,
  windLastT,
  tides,
  windStation = null,
  windHistory = null,
  windHistoryPending = false,
  windYearFiles = {},
  windHourlyFiles = {},
}: {
  campaign: string;
  data: Columnar;
  tz: string;
  yearFiles: Record<number, string>;
  hourlyFiles: Record<number, string>;
  lastT?: number;
  /** The paired station's freshest instant (spec 0021 §3.1) — the Air realm's own clock. */
  windLastT?: number;
  tides: Tides | null;
  windStation?: string | null;
  windHistory?: Columnar | null;
  windHistoryPending?: boolean;
  windYearFiles?: Record<number, string>;
  windHourlyFiles?: Record<number, string>;
}) {
  const { theme } = useTheme();
  const { locale } = useLocale();
  const { units } = useUnits();
  const hostRef = useRef<HTMLDivElement>(null);
  // The instant the headings are read at (spec 0026 §3), written by the render effect.
  const stampRef = useRef<HTMLSpanElement>(null);
  // The pinned touch readout (spec 0016 §2). On a phone a heading is a screen away from the
  // lower panels and, when it is on screen at all, right under your hand — so a touch scrub gets
  // its own compact bar fixed to the top of the VIEWPORT. Desktop never sees it.
  const scrubRef = useRef<HTMLDivElement>(null);
  // Assigned by the render effect (it owns the uPlot instances); called by the bar's dismiss button.
  const dismissScrubRef = useRef<() => void>(() => {});
  const resetCardRef = useRef<() => void>(() => {});
  // Same pattern for the "now" rule: the clock tick repositions it through this handle, WITHOUT
  // rebuilding the stack (spec 0021 §3.2) — the marker glides while the panels stay put.
  const nowLineRef = useRef<() => void>(() => {});
  // Live uPlot instances + their base x-scale (used for immediate visual reset).
  const plotsRef = useRef<uPlot[]>([]);
  const baseScaleRef = useRef<{ min: number; max: number } | null>(null);
  // The window set by the last preset/chip/picker navigation (not a drag/pinch zoom).
  // A drag-zoom commits its window to `range` so a finer tier loads (see the gesture-end
  // handler below); Reset / double-click return here — back to the active preset — which
  // reloads the coarser tier. Seeded lazily from the initial preset on first render.
  const presetBaseRef = useRef<{ min: number; max: number; mode: string } | null>(null);
  const [smooth, setSmooth] = useState<Smooth>(storedSmooth);

  const resetZoom = () => {
    const b = presetBaseRef.current;
    if (b) {
      // Snap the visuals immediately, then commit so the coarser tier reloads.
      for (const p of plotsRef.current) p.setScale('x', { min: b.min, max: b.max });
      apply(b.min, b.max, b.mode);
    } else if (baseScaleRef.current) {
      for (const p of plotsRef.current) p.setScale('x', baseScaleRef.current);
    }
  };

  const xs = data.t;
  const T0 = xs.length ? xs[0] : 0;
  // Four bounds, and conflating any two of them is a bug (spec 0021 §3.1).
  //
  // `seaTN` / `airTN` — each realm's freshest instant. `data` is the daily tier, whose last point
  // is today's *daily bucket* (~00:00 UTC), not the freshest 30-min reading, so the manifest span
  // end (the value the banner uses) is what actually reaches now. These are what the silence
  // bands measure, and they are read PER REALM because the two feeds stall independently.
  // `dataTN` — the max of the two. It invalidates the per-year tile caches (spec 0019 §8), and it
  // takes BOTH realms because a buoy-only trigger froze the station's tiles for a whole session
  // whenever CANDHIS stalled.
  // `TN` — the AXIS, i.e. the clock. The x-window is a clock window: its right edge is now,
  // whatever the feeds did or did not deliver up to it. Pinning it to a feed is what made a dead
  // buoy render exactly like a live one, and put four days of live wind out of reach.
  const seaTN = Math.max(xs.length ? xs[xs.length - 1] : 0, lastT ?? 0);
  const airTN = windLastT ?? 0;
  const dataTN = Math.max(seaTN, airTN);
  const nowSec = Math.floor(useNow(CLOCK_TICK_MS) / 1000);
  const TN = Math.max(nowSec, dataTN);
  // A realm is "silent" once it passes the badges' fresh→aging step. The value is that realm's
  // frozen last instant, or null while it is healthy — both STABLE, which is what lets the render
  // effect depend on these instead of on the clock (it would otherwise rebuild every tick).
  const seaSilentAt = seaTN > 0 && nowSec - seaTN > SILENT_AFTER ? seaTN : null;
  const airSilentAt = airTN > 0 && nowSec - airTN > SILENT_AFTER ? airTN : null;

  const [mode, setMode] = useState<string>(() => `p:${storedPreset()}`);
  const [range, setRange] = useState<{ min: number; max: number }>(() => presetRange(mode.slice(2), T0, TN));
  const [navYear, setNavYear] = useState<number | null>(null);
  const [showJump, setShowJump] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  // What the sticky bar opens sits under the bar's place in the page, not under the bar: from further
  // down, bring it into view, or the button reads as dead.
  const foldRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = foldRef.current;
    if ((showSettings || showJump) && el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
  }, [showSettings, showJump]);
  const [detail, setDetail] = useState<Columnar | null>(null);
  // True while a finer tier (30-min year files / hourly means) is being fetched for the
  // current window — drives a spinner so narrow windows don't read as empty plots while
  // the daily fallback (too coarse to show much at a few days' zoom) is all that's loaded.
  const [detailLoading, setDetailLoading] = useState(false);
  // Accessible per-window summary rows (latest + min/max/range per metric).
  const [summary, setSummary] = useState<{ label: string; latest: string; lo: string; hi: string }[]>([]);
  const detailCache = useRef<Map<number, Columnar>>(new Map());
  const hourlyCache = useRef<Map<number, Columnar>>(new Map());
  // Paired wind station: its own detail tiers (same tiering as the buoy, station-keyed) + caches.
  const [windDetail, setWindDetail] = useState<Columnar | null>(null);
  const [windBusy, setWindBusy] = useState(false); // its tiles are on the way
  const windDetailCache = useRef<Map<number, Columnar>>(new Map());
  const windHourlyCache = useRef<Map<number, Columnar>>(new Map());
  // Sea panels always; the paired station's Air panels only when a station is resolved (spec 0013).
  const allPanels = useMemo(() => (windStation ? [...SEA_PANELS, ...AIR_PANELS] : SEA_PANELS), [windStation]);
  const panelById = useMemo(() => new Map(allPanels.map((p) => [p.id, p])), [allPanels]);

  // Panel order + hidden set (persisted). `order` is the FULL reconciled unit list of BOTH realms
  // (see reconcileOrder), so the drag/hide handlers can splice it directly and it never has to be
  // re-derived when the station resolves.
  const [order, setOrder] = useState<string[]>(initialOrder);
  const [hidden, setHidden] = useState<string[]>(initialHidden);
  // A reorder rebuilds the whole stack, so the focused drag band is destroyed: remember which unit
  // to re-focus afterwards, else keyboard reordering loses focus after a single arrow press.
  const focusBandRef = useRef<string | null>(null);

  useEffect(() => persistIds(CHARTS_ORDER_STORE, order), [order]);
  useEffect(() => persistIds(CHARTS_HIDDEN_STORE, hidden), [hidden]);

  const hideUnit = (id: string) => setHidden((h) => (h.includes(id) ? h : [...h, id]));
  const showUnit = (id: string) => setHidden((h) => h.filter((x) => x !== id));
  const moveUnit = (from: string, to: string, after: boolean) =>
    setOrder((prev) => {
      if (from === to) return prev;
      const list = prev.filter((x) => x !== from);
      const ti = list.indexOf(to);
      if (ti < 0) return prev;
      list.splice(after ? ti + 1 : ti, 0, from);
      return list;
    });

  // The flat, ordered, visible panel list the render effect iterates: each visible unit followed
  // by its glued children (a direction under its quantity).
  const visibleFlat = useMemo(() => {
    const gluedAfter = new Map<string, PanelDef[]>();
    let lastUnit: string | null = null;
    for (const p of allPanels) {
      if (p.glued && lastUnit) gluedAfter.set(lastUnit, [...(gluedAfter.get(lastUnit) ?? []), p]);
      else lastUnit = p.id;
    }
    const hiddenSet = new Set(hidden);
    const flat: PanelDef[] = [];
    for (const id of order) {
      const p = panelById.get(id);
      if (!p || p.glued) continue;
      if (hiddenSet.has(id)) continue;
      flat.push(p);
      for (const g of gluedAfter.get(id) ?? []) flat.push(g);
    }
    return flat;
  }, [allPanels, order, hidden, panelById]);
  // Every unit there is, in the reader's order: the list of the settings panel.
  const unitList = order.flatMap((id) => {
    const p = panelById.get(id);
    return p && !p.glued ? [p] : [];
  });

  const years = useMemo(() => {
    const a: number[] = [];
    for (let y = new Date(T0 * 1000).getUTCFullYear(); y <= new Date(TN * 1000).getUTCFullYear(); y++) a.push(y);
    return a;
  }, [T0, TN]);

  const monthsWithData = useMemo(() => {
    if (navYear == null) return new Set<number>();
    const s = new Set<number>();
    const hsCol = data.significant_wave_height_m as (number | null)[];
    for (let i = 0; i < xs.length; i++) {
      const d = new Date(xs[i] * 1000);
      if (d.getUTCFullYear() === navYear && hsCol[i] != null) s.add(d.getUTCMonth());
    }
    return s;
  }, [navYear, xs, data]);

  // Daily wave height keyed by UTC day-index — lets the calendar mark which days carry
  // data and flag the big-swell ones (it reads the same daily tier the charts plot).
  const dayHs = useMemo(() => {
    const map = new Map<number, number>();
    const hsCol = data.significant_wave_height_m as (number | null)[];
    for (let i = 0; i < xs.length; i++) {
      if (hsCol[i] != null) map.set(Math.floor(xs[i] / DAY), hsCol[i] as number);
    }
    return map;
  }, [xs, data]);

  // `isZoom` marks a window committed by a drag/pinch gesture: it navigates (loads the
  // matching tier) but must NOT become the Reset target — that stays the last preset.
  const apply = (min: number, max: number, mo: string, isZoom = false) => {
    // Clamp into [T0, TN] and guarantee a minimum span (so min<max) — but only MIN_SPAN (1 h),
    // NOT a whole day, so the 2h/6h/12h presets + fine drag-zooms keep their real width.
    let lo = Math.max(T0, Math.min(min, max));
    let hi = Math.min(TN, Math.max(min, max));
    if (hi - lo < MIN_SPAN) {
      if (hi >= TN) lo = Math.max(T0, TN - MIN_SPAN); // anchored to the latest reading
      else hi = Math.min(TN, lo + MIN_SPAN);
    }
    const clamped = { min: lo, max: hi };
    setRange(clamped);
    setMode(mo);
    if (!isZoom) presetBaseRef.current = { ...clamped, mode: mo };
  };

  // Seed the Reset target from the initial preset (once — the guard makes it render-safe).
  if (presetBaseRef.current === null) presetBaseRef.current = { min: range.min, max: range.max, mode };

  // 1. New DATA invalidates the in-memory per-year tiles for the year(s) it crossed — older years
  //    never grow, but the current one just did, so its cached tile stops short of the new
  //    readings (spec 0019 §8). Keyed on `dataTN`, never on the axis: wiring this to a CLOCK
  //    would drop and refetch the current year's tile on every tick. It takes both realms, which
  //    is what unfreezes the station's tiles while the buoy is stalled (spec 0021 §3.1).
  const dataTnRef = useRef(dataTN);
  useEffect(() => {
    const prev = dataTnRef.current;
    dataTnRef.current = dataTN;
    if (dataTN <= prev) return;
    for (let y = new Date(prev * 1000).getUTCFullYear(); y <= new Date(dataTN * 1000).getUTCFullYear(); y++) {
      detailCache.current.delete(y);
      hourlyCache.current.delete(y);
      windDetailCache.current.delete(y);
      windHourlyCache.current.delete(y);
    }
  }, [dataTN]);

  // 2. Follow the right edge (spec 0021 §3.2, revising 0019 §8).
  //
  // `range` is SEEDED from TN at mount and TN keeps moving: the clock ticks, the 5-min poll brings
  // a fresh build, and (spec 0019) the charts mount on the CACHED daily tier, so the very first TN
  // can be as old as your last visit. A window sitting at the edge follows it; a window the reader
  // panned to stays exactly where they put it.
  //
  // New DATA slides it at once — that is the point of the chart. The CLOCK alone slides it only
  // once the drift would actually show (`edgeTol`), which is free to defer: when only the clock is
  // moving, nothing is being withheld by waiting, and a 2-hour window would otherwise destroy and
  // re-create every uPlot once a minute.
  const axisTnRef = useRef(TN);
  const followDataRef = useRef(dataTN);
  useEffect(() => {
    const prevAxis = axisTnRef.current;
    const prevData = followDataRef.current;
    axisTnRef.current = TN;
    followDataRef.current = dataTN;
    if (TN <= prevAxis) return;
    setRange((r) => {
      const tol = edgeTol(r.max - r.min);
      if (r.max < prevAxis - tol) return r; // parked on an older window — don't yank it forward
      if (dataTN <= prevData && TN - r.max < tol) return r; // clock-only drift, not yet worth a rebuild
      // A preset re-derives (so "All" keeps reaching T0); anything else keeps its width and slides.
      const next = mode.startsWith('p:')
        ? presetRange(mode.slice(2), T0, TN)
        : { min: Math.max(T0, Math.min(r.min + (TN - r.max), TN - MIN_SPAN)), max: TN };
      if (next.min === r.min && next.max === r.max) return r;
      // Keep ⟲ Reset pointing at the window it was pointing at, not the one it was pinned to.
      const base = presetBaseRef.current;
      if (base && base.max >= prevAxis - tol) presetBaseRef.current = { ...next, mode: base.mode };
      return next;
    });
  }, [TN, dataTN, T0, mode]);

  // Time-navigation controls: pan by half a window, zoom by ~1.6×, both clamped to the
  // series bounds. They navigate (load the matching tier) but pass isZoom so ⟲ Reset
  // still returns to the chosen preset, not an intermediate pan/zoom.
  const panBy = (frac: number) => {
    const shift = (range.max - range.min) * frac;
    let min = range.min + shift;
    let max = range.max + shift;
    if (min < T0) [min, max] = [T0, max + (T0 - min)];
    if (max > TN) [min, max] = [min - (max - TN), TN];
    apply(min, max, 'custom', true);
  };
  const zoomBy = (factor: number) => {
    const c = (range.min + range.max) / 2;
    const half = ((range.max - range.min) * factor) / 2;
    apply(c - half, c + half, 'custom', true);
  };
  // Back to the present, in the range the reader lives in.
  const goNow = () => {
    const key = storedPreset();
    const next = presetRange(key, T0, TN);
    setNavYear(null);
    apply(next.min, next.max, `p:${key}`);
  };
  const atStart = range.min <= T0 + 1;
  // Same slack as the follow gate above — with a strict test the ' > ' button would light up
  // between two clock-driven slides even though the window IS at the edge.
  const atEnd = range.max >= TN - edgeTol(range.max - range.min);
  // The window starts after the last reading of BOTH realms: measured data cannot be in it. Only
  // reachable when the outage outlasts the window (a 2 h view during a 4-day freeze). The stack
  // says so and offers one tap back — it never rewinds itself, which would put a chart of last
  // Tuesday where the reader asked for the last two hours (spec 0021 §3.4).
  const windowEmpty = dataTN > 0 && range.min > dataTN;
  // Square at every width: with only `min-h-11` from CHIP_BASE these were 44px tall and 28px wide
  // on touch — a tall sliver rather than a target (spec 0017 §6).
  const navBtn = 'grid h-8 w-8 place-items-center px-0 leading-none disabled:opacity-40 disabled:pointer-events-none max-md:h-11 max-md:w-10';

  const monthLabels = useMemo(
    () => Array.from({ length: 12 }, (_, mo) => new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2001, mo, 1)))),
    [locale],
  );

  // Tiered detail: narrow windows plot the per-year 30-min files; mid windows plot the
  // per-year hourly means; wide windows fall back to the daily means passed in. Loaded
  // tiers are cached in memory, one entry per year.
  useEffect(() => {
    const span = range.max - range.min;
    let cancelled = false;

    // Load the per-year tiles (30-min or hourly means) intersecting the window from
    // `files`, caching each year, and set the merged detail. Both fine tiers are chunked
    // per year so only the years actually in view are fetched.
    const loadTiles = async (files: Record<number, string>, cache: Map<number, Columnar>) => {
      const needed: number[] = [];
      for (let y = new Date(range.min * 1000).getUTCFullYear(); y <= new Date(range.max * 1000).getUTCFullYear(); y++) {
        if (files[y]) needed.push(y);
      }
      if (needed.length === 0) {
        if (!cancelled) setDetail(null);
        return;
      }
      // Spin only if something actually has to be fetched (cached tiles are instant).
      if (!cancelled && !needed.every((y) => cache.has(y))) setDetailLoading(true);
      // Stale-while-revalidate per tile (spec 0019): a tile stored on this device plots at
      // once, and the network copy replaces it only if it differs. The stale merge waits for
      // EVERY needed tile — half-old/half-new across a year boundary would be a lie.
      const staged: Record<number, Columnar> = {};
      let mergedStale = false;
      let fresh = false;
      const paintStale = () => {
        if (cancelled || !needed.every((y) => staged[y])) return;
        mergedStale = true;
        setDetail(mergeColumnar(needed.map((y) => staged[y]), DETAIL_COLUMNS));
      };
      const parts: Columnar[] = [];
      for (const y of needed) {
        let c = cache.get(y);
        if (c) {
          fresh = true; // in-memory tile: it was never staged, so the final merge must run
        } else {
          const got = await loadParquetTier(campaign, files[y], DETAIL_COLUMNS, (cols) => {
            staged[y] = cols;
            paintStale();
          });
          if (got) fresh = true; // null = identical to the staged copy already plotted
          c = got ?? staged[y];
          if (!c) {
            // Neither a fresh copy nor a usable cached one — don't poison the cache with it,
            // and leave the coarse daily tier standing rather than merging a hole.
            if (!cancelled) setDetail(null);
            return;
          }
          cache.set(y, c);
        }
        parts.push(c);
      }
      if (!cancelled && (fresh || !mergedStale)) setDetail(mergeColumnar(parts, DETAIL_COLUMNS));
    };

    (async () => {
      try {
        if (span <= DETAIL_30MIN) {
          await loadTiles(yearFiles, detailCache.current);
        } else if (span <= DETAIL_HOURLY) {
          await loadTiles(hourlyFiles, hourlyCache.current);
        } else {
          if (!cancelled) setDetail(null);
        }
      } catch (e) {
        console.error('Failed to load detail tier:', e);
        if (!cancelled) setDetail(null);
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [campaign, range.min, range.max, yearFiles, hourlyFiles]);

  // A station override (no campaign change → no remount) must not read the previous station's
  // per-year cache (both cache under the same year key), so clear it when the station changes.
  useEffect(() => {
    windDetailCache.current.clear();
    windHourlyCache.current.clear();
  }, [windStation]);

  // Wind detail tiers — the same tiering as the buoy (30-min → hourly → daily by span), keyed by
  // station via loadWindParquetTier. Best-effort; no station → no wind detail (daily fallback).
  useEffect(() => {
    if (!windStation) {
      setWindDetail(null);
      setWindBusy(false);
      return;
    }
    const span = range.max - range.min;
    let cancelled = false;
    const loadTiles = async (files: Record<number, string>, cache: Map<number, Columnar>) => {
      const needed: number[] = [];
      for (let y = new Date(range.min * 1000).getUTCFullYear(); y <= new Date(range.max * 1000).getUTCFullYear(); y++) {
        if (files[y]) needed.push(y);
      }
      if (needed.length === 0) {
        if (!cancelled) setWindDetail(null);
        return;
      }
      // Same stale-while-revalidate tiling as the buoy detail above (spec 0019).
      const staged: Record<number, Columnar> = {};
      let mergedStale = false;
      let fresh = false;
      const paintStale = () => {
        if (cancelled || !needed.every((y) => staged[y])) return;
        mergedStale = true;
        setWindDetail(mergeColumnar(needed.map((y) => staged[y]), WIND_DETAIL_COLUMNS));
      };
      const parts: Columnar[] = [];
      for (const y of needed) {
        let c = cache.get(y);
        if (c) {
          fresh = true;
        } else {
          const got = await loadWindParquetTier(windStation, files[y], WIND_DETAIL_COLUMNS, (cols) => {
            staged[y] = cols;
            paintStale();
          });
          if (got) fresh = true;
          c = got ?? staged[y];
          if (!c) {
            if (!cancelled) setWindDetail(null); // see the buoy loader above
            return;
          }
          cache.set(y, c);
        }
        parts.push(c);
      }
      if (!cancelled && (fresh || !mergedStale)) setWindDetail(mergeColumnar(parts, WIND_DETAIL_COLUMNS));
    };
    setWindBusy(true);
    (async () => {
      try {
        if (span <= DETAIL_30MIN) await loadTiles(windYearFiles, windDetailCache.current);
        else if (span <= DETAIL_HOURLY) await loadTiles(windHourlyFiles, windHourlyCache.current);
        else if (!cancelled) setWindDetail(null);
      } catch (e) {
        console.error('Failed to load wind detail tier:', e);
        if (!cancelled) setWindDetail(null);
      } finally {
        if (!cancelled) setWindBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [windStation, range.min, range.max, windYearFiles, windHourlyFiles]);

  // An empty Land panel says "loading" until its files have answered, then why it is empty. Only the
  // text changes: the render effect reads the ref, because depending on the flag would rebuild every
  // uPlot twice per zoom.
  const airLoading = windBusy || windHistoryPending;
  const airLoadingRef = useRef(airLoading);
  airLoadingRef.current = airLoading;
  useEffect(() => {
    hostRef.current?.querySelectorAll<HTMLElement>('.chart-empty[data-air]').forEach((el) => {
      el.textContent = airLoading ? m.cc_wind_loading() : el.dataset.air!;
    });
  }, [airLoading]);

  useEffect(() => {
    const host = hostRef.current;
    // Steepness is derived here, from whichever tier is plotted (spec 0023 §4) — after this line
    // it is one more buoy column: gap-aware, smoothed, hovered and summarised like the others.
    const src = withSteepness(detail ?? data);
    const sxs = src.t;
    if (!host || sxs.length === 0) return;
    // The stack collapses to nothing while it is rebuilt, the document shrinks, and the browser
    // clamps the scroll to the top — a reorder/hide would yank you back up the page. The teardown
    // pins the old height on the host (see the cleanup below, which runs BEFORE this); here we
    // only have to hold it until the panels are back. `prevScroll` covers what still slips through.
    const prevScroll = window.scrollY;
    host.innerHTML = '';

    // The plots' width is a card's CONTENT width, the same in every card. Forgetting the padding built
    // every panel ~2·--ts-pad too wide: the surplus hung off the right, clipped by each wrapper's
    // `overflow-hidden`, quietly eating the last of the x-axis.
    const plotWidth = () => {
      const cs = getComputedStyle(host);
      const pad = parseFloat(cs.getPropertyValue('--ts-pad')) * parseFloat(getComputedStyle(document.documentElement).fontSize);
      return Math.max(120, host.clientWidth - 2 * pad - 2); // 2 = the card's own borders
    };

    // Day separators and the "now" rule (spec 0021 §3.3) live on two layers per CARD, so each reads as
    // a single continuous line through all of a card's panels: a per-canvas line would break at every
    // heading. The day lines sit behind the panels, the "now" rule above them, because it is a
    // reference mark and not background. It is not span-guarded: it draws at every zoom, which is
    // what gives the trailing space a meaning. Both are inset by the card's own padding, `--ts-pad`
    // (spec 0017 §2), so their x lines up with each canvas's valToPos.
    const layers: { day: HTMLElement; now: HTMLElement }[] = [];
    const LAYER = 'pointer-events-none absolute left-[var(--ts-pad)] right-[var(--ts-pad)] top-[0.7rem] bottom-[calc(0.4rem+28px)]'; // 28px: clear of the axis labels
    const makeCard = (group: Group): HTMLElement => {
      const card = document.createElement('section');
      card.className = 'ts-card';
      card.style.setProperty('--realm', GROUP_COLOR[group]);
      const title = m[GROUP_KEY[group]]();
      card.setAttribute('aria-label', title);
      const tag = document.createElement('span');
      tag.className = 'relative z-10 inline-flex items-center rounded-[0.45rem] px-2.5 py-[0.2rem] font-display text-[0.86rem] font-bold leading-tight text-[color:var(--on-realm)]';
      tag.style.background = GROUP_INK[group];
      tag.textContent = title;
      const day = document.createElement('div');
      const now = document.createElement('div');
      day.className = `${LAYER} z-0`;
      now.className = `${LAYER} z-[1]`;
      for (const el of [day, now]) el.setAttribute('aria-hidden', 'true');
      layers.push({ day, now });
      card.append(day, now, tag);
      host.appendChild(card);
      return card;
    };
    const dpr = window.devicePixelRatio || 1;
    const renderNowLine = () => {
      for (const l of layers) l.now.replaceChildren();
      const u0 = plots[0];
      if (!u0) return;
      const t = Date.now() / 1000;
      const mn = u0.scales.x.min;
      const mx = u0.scales.x.max;
      if (mn == null || mx == null || t < mn || t > mx) return;
      const x = u0.valToPos(t, 'x', true) / dpr;
      layers.forEach((l, i) => {
        const line = document.createElement('div');
        line.style.cssText = `position:absolute;top:0;bottom:0;left:${x}px;border-left:1px solid color-mix(in oklab, var(--text-2) 62%, transparent);`;
        if (i === 0) {
          // The caption goes to the LEFT of the rule: the only room on its right is the 4 % scale pad.
          const tag = document.createElement('span');
          tag.textContent = m.nav_now();
          tag.style.cssText = 'position:absolute;top:0;right:7px;white-space:nowrap;font:500 0.76rem/1 var(--font-body);color:var(--text-2);';
          line.appendChild(tag);
        }
        l.now.appendChild(line);
      });
    };
    nowLineRef.current = () => {
      renderNowLine();
      restStamp(); // "Now, 18:04" is a clock too
    };
    const renderDayOverlay = (u0: uPlot) => {
      for (const l of layers) l.day.replaceChildren();
      const mn = u0.scales.x.min;
      const mx = u0.scales.x.max;
      if (mn == null || mx == null || mx - mn > DAY_SEP_MAX) return;
      for (const b of dayBoundaries(mn, mx, tz)) {
        // canvasPixels=true → position from the canvas left (incl. the y-axis gutter),
        // matching the overlay's left edge; /dpr converts device px back to CSS px.
        const x = u0.valToPos(b, 'x', true) / dpr;
        for (const l of layers) {
          const line = document.createElement('div');
          line.style.cssText = `position:absolute;top:0;bottom:0;left:${x}px;border-left:1px dashed var(--divider);`;
          l.day.appendChild(line);
        }
      }
    };

    const xmin = range.min;
    const xmax = range.max;
    const radius = SMOOTH_RADIUS[smooth];
    // Breathing room so the first/last points (and y-extremes) aren't half-clipped at
    // the plot edges — uPlot clips series to the plot rect, so this lives in the SCALE,
    // not the outer padding. x-pad is identical on every panel, so x stays aligned.
    const xpad = Math.max((xmax - xmin) * 0.04, 1);
    const padY = (lo: number, hi: number, f: number): [number, number] => {
      const d = hi - lo || 1;
      return [lo - d * f, hi + d * f];
    };

    // Tide (marée) panel data (spec 0008 §8.3): the reconstructed WATER LEVEL (m) over the
    // window. Adaptive so it reads at every zoom — narrow windows get the smooth 10-min
    // raised-cosine curve (+ ▲/▼ markers), wider ones connect the raw extrema (the cheap
    // envelope zig-zag; undersampling the cosine would alias). Hover shows the level at the
    // cursor; the empty-state shows only where the window has no tide extrema.
    const tideEvents = tides?.events ?? [];
    const tideNarrow = xmax - xmin <= 21 * DAY;
    const tideCurve = tideEvents.length
      ? tideNarrow
        ? reconstructCurve(tideEvents, xmin - xpad, xmax + xpad, 600)
        : extremaSeries(tideEvents, xmin, xmax)
      : { t: [] as number[], h: [] as (number | null)[] };
    const tideColor = cssVar('--c-tide');
    // "Is there a curve here", NOT "is there an EXTREMUM here": a window shorter than half a tide
    // cycle contains no PM/BM at all, and the panel used to claim it had no tide data while
    // plotting a perfectly good curve through it. Now visible on every sub-6 h preset, since those
    // windows end at the clock rather than at the buoy's last point (spec 0021).
    const tideInWindow = tideCurve.h.some((v) => v != null);

    // Silence bands (spec 0021 §3.3). `Date.now()` is read HERE and is deliberately not a
    // dependency of this effect: the band's geometry runs from a frozen realm TN to the plot's
    // right edge, so only the caption's wording drifts between rebuilds — by minutes, on a figure
    // that reads "4 days ago". `seaSilentAt`/`airSilentAt` are the stable deps that do belong.
    const silentNow = Date.now() / 1000;
    const silentAtOf = (realm: 'sea' | 'air') => (realm === 'air' ? airSilentAt : seaSilentAt);
    const labelAge = (at: number) => relativeAgo(at * 1000, locale, silentNow * 1000);
    const wantsLabel = (at: number) => silentNow - at > SILENT_LABEL_AFTER;
    // One caption per realm, on the topmost panel that can hold it — ten of them would be noise.
    const labelled: Record<'sea' | 'air', boolean> = { sea: false, air: false };
    const bandColor = cssVar('--warning');
    const bandInk = cssVar('--warning-ink');
    const steepInk = cssVar('--c-steep');
    const steepPlate = cssVar('--surface'); // the card's ground
    const steepShort = STEEPNESS_CLASSES.map((c) => m[c.shortKey]());
    const steepFull = STEEPNESS_CLASSES.map((c) => m[c.labelKey]());
    const endsOnly = (names: string[]) => names.map((t, i) => (i === 0 || i === names.length - 1 ? t : ''));
    const steepLabels: SteepnessLabelSet[] = [
      { labels: steepFull, max: 0.3, every: true },
      { labels: steepShort, max: 0.3, every: true },
      { labels: endsOnly(steepFull), max: 0.3, every: false },
      { labels: endsOnly(steepShort), max: 0.4, every: false },
    ];

    // Insert null break-points across real outages so the line never bridges a gap
    // (daily.parquet omits empty days). gxs/gcols are the gap-aware arrays the charts AND the
    // headings read from — uPlot's cursor idx indexes into these. The wind station is a
    // SEPARATE source on its own x-grid (spec 0013), so it gets its own gap-aware arrays; Air
    // panels read those while sharing the same x-scale + crosshair sync as the buoy panels.
    const { gxs, gcols } = gapAware(src);
    const windSrc = windStation ? windDetail ?? windHistory : null;
    const windSxs = windSrc?.t ?? [];
    const wind = windSrc ? gapAware(windSrc) : { gxs: [] as number[], gcols: {} as Record<string, (number | null)[]> };
    const windGxs = wind.gxs;
    const windGcols = wind.gcols;

    const axisColor = cssVar('--text-3');
    const gridColor = cssVar('--hairline');
    const DPR = window.devicePixelRatio || 1; // uPlot draws in device px; glyphs match
    const plots: uPlot[] = [];
    const plotPanels: { panel: PanelDef; axis: boolean }[] = [];
    let syncing = false;

    const stampEl = stampRef.current;
    const scrubBar = scrubRef.current;
    const scrubTimeEl = scrubBar?.querySelector<HTMLElement>('.scrub-time') ?? null;
    const scrubStatsEl = scrubBar?.querySelector<HTMLElement>('.scrub-stats') ?? null;
    // Visibility rides on a data attribute so the styling stays in CSS and React never re-renders
    // mid-gesture (this whole effect is imperative by design — a re-render rebuilds every plot).
    const showScrubBar = () => {
      if (scrubBar) scrubBar.dataset.on = '1';
    };
    // Dismiss = hide the bar AND drop the cursor everywhere, since the cursor is deliberately left
    // standing after a scrub ends (spec 0016 §2). Without this there'd be no way to put it away.
    dismissScrubRef.current = () => {
      if (scrubBar) delete scrubBar.dataset.on;
      for (const p of plotsRef.current) p.setCursor({ left: -10, top: -10 }, true);
      resetCardRef.current();
    };
    // Units-aware value string for a metric (spec 0014): direction → compass; a convertible
    // measure (speed/temp/pressure) → converted value + its unit; else a fixed unit.
    const fmtMetric = (cm: { key: string; dir?: boolean; pm?: boolean; unit?: string; digits?: number }, v: number): string => {
      if (cm.dir) return `${compass(v, locale)} · ${Math.round(v)}°`;
      const kind = measureKind(cm.key);
      if (kind) return `${formatKeyValue(cm.key, v, units, locale)} ${measureSuffix(kind, units)}`;
      return `${cm.pm ? '±' : ''}${fmtNumber(v, locale, cm.digits ?? 1)}${cm.unit ? ` ${cm.unit}` : ''}`;
    };
    // Everything is read at a TIME, never at one source's index: the buoy, the station and the tide
    // each have their own grid. Reading the station at the buoy's index put three-day-old wind under
    // the cursor whenever the buoys were silent, because "the nearest buoy reading" was that old.
    const nearest = (ts: number[], t: number): number => {
      if (!ts.length) return -1;
      let lo = 0;
      let hi = ts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (ts[mid] < t) lo = mid + 1;
        else hi = mid;
      }
      if (lo > 0 && Math.abs(ts[lo - 1] - t) < Math.abs(ts[lo] - t)) lo -= 1;
      return lo;
    };
    const winSpan = xmax - xmin;
    // How far a reading may sit from the cursor and still be the reading AT the cursor: one step and
    // a half of the tier on screen. Beyond it there is no value, which is what a gap is.
    const reach = (fine: boolean) => (!fine ? 36 * HOUR : winSpan <= DETAIL_30MIN ? 0.75 * HOUR : 1.5 * HOUR);
    // A gap row (a null point that breaks the line) is no reading: its neighbours are looked at instead.
    const within = (ts: number[], cols: Record<string, (number | null)[]>, t: number, fine: boolean) => {
      const i = nearest(ts, t);
      const all = Object.values(cols);
      const near = [i, i - 1, i + 1]
        .filter((k) => k >= 0 && k < ts.length && Math.abs(ts[k] - t) <= reach(fine) && all.some((c) => c[k] != null))
        .sort((a, b) => Math.abs(ts[a] - t) - Math.abs(ts[b] - t));
      return near[0] ?? -1;
    };
    const seaAt = (t: number) => within(gxs, gcols, t, !!detail);
    const airAt = (t: number) => within(windGxs, windGcols, t, !!windDetail);
    interface At {
      t: number; // the cursor
      stamp: number; // the instant printed: the hour of the reading under the pointer, else the cursor
      sea: number;
      air: number;
    }
    // The panel under the pointer: its reading gives the hour, and its plot alone speaks for the stack
    // (the others only follow its crosshair, each a rounding away).
    let hovered: PanelDef | null = null;
    const at = (t: number): At => {
      const sea = seaAt(t);
      const air = airAt(t);
      const own = !hovered || hovered.tide ? null : hovered.realm === 'air' ? windGxs[air] : gxs[sea];
      return { t, stamp: own ?? t, sea, air };
    };
    // The pinned bar's strip: icon + value, one scrollable line (spec 0017 §5). The bubble under
    // your finger only ever carries ONE panel's value, which is why the bar now carries the set.
    const scrubHTML = (a: At) => {
      const out: string[] = [];
      const cell = (cm: { icon: IconName; colorVar: string }, valueHtml: string) =>
        `<span class="inline-flex shrink-0 items-center gap-[0.3rem]">${iconSvg(cm.icon, { className: 'shrink-0', color: `var(${cm.colorVar})` })}<span class="font-mono text-[0.82rem] text-fg">${valueHtml}</span></span>`;
      for (const cm of CARD_METRICS) {
        if (!SCRUB_SEA_KEYS.includes(cm.key)) continue;
        const v = gcols[cm.key]?.[a.sea];
        if (v != null) out.push(cell(cm, fmtMetric(cm, v)));
      }
      for (const cm of AIR_CARD_METRICS) {
        if (!SCRUB_AIR_KEYS.includes(cm.key)) continue;
        const v = windGcols[cm.key]?.[a.air];
        if (v != null) out.push(cell(cm, fmtMetric(cm, v)));
      }
      return out.join('<span class="h-3 w-px shrink-0 bg-divider" aria-hidden="true"></span>');
    };
    // The instant, beside the pointer: the same one the headings report, written with them.
    const timeTag = document.createElement('div');
    timeTag.setAttribute('aria-hidden', 'true');
    timeTag.style.cssText =
      'position:absolute;z-index:50;pointer-events:none;opacity:0;transition:opacity .08s ease;white-space:nowrap;transform:translate(-50%,0);padding:2px 7px;border-radius:6px;font:500 0.74rem/1.25 var(--font-mono);color:var(--text-2);background:color-mix(in oklab, var(--surface) 92%, transparent);border:1px solid var(--hairline);';

    // The headings (spec 0026 §3). Each value has its own slot, kept at its width when it empties, so
    // moving along a chart never reflows a heading.
    const slots: { v: HeadValue; panel: PanelDef; word: HTMLElement | null; el: HTMLElement }[] = [];
    const slotText = (panel: PanelDef, v: HeadValue, a: At): { text: string; unit: string; raw: number | null } => {
      const raw = panel.tide
        ? tideEvents.length ? tideHeightAt(tideEvents, a.t) : null
        : ((panel.realm === 'air' ? windGcols[v.key]?.[a.air] : gcols[v.key]?.[a.sea]) ?? null);
      if (raw == null) return { text: '—', unit: '', raw };
      if (v.dir) return { text: compass(raw, locale), unit: `${Math.round(raw)}°`, raw };
      const kind = measureKind(v.key);
      if (kind) return { text: formatKeyValue(v.key, raw, units, locale), unit: measureSuffix(kind, units), raw };
      const whole = v.key === 'humidity_pct' || v.key === 'peak_directional_spread_deg';
      const sign = v.key === 'peak_directional_spread_deg' ? '±' : '';
      return { text: `${sign}${fmtNumber(raw, locale, whole ? 0 : 1)}`, unit: fixedUnit(v.key, panel.realm === 'air' && !windDetail), raw };
    };
    const fillSlots = (a: At | null) => {
      for (const sl of slots) {
        const silent = a == null && (sl.panel.tide ? false : silentAtOf(sl.panel.realm) != null);
        const from = a ?? rest;
        const show = from != null && !silent;
        sl.el.parentElement!.style.visibility = show ? '' : 'hidden';
        if (!show) continue;
        const { text, unit, raw } = slotText(sl.panel, sl.v, from);
        sl.el.textContent = text;
        (sl.el.nextElementSibling as HTMLElement).textContent = unit;
        if (sl.v.dir) sl.el.style.setProperty('--hue', raw == null ? 'transparent' : dirColor(raw));
        // "Vient du SO", but "Vient de l'OSO".
        if (sl.v.dir && sl.word) sl.word.textContent = locale === 'fr' && /^[EO]/.test(text) ? m.cc_comes_from_vowel().trim() : m.cc_comes_from();
        if (sl.v.dir && sl.word) sl.word.style.marginRight = sl.word.textContent?.endsWith('’') ? '-0.25rem' : '';
      }
    };
    // At rest the headings say what it is now: each source's newest reading, when the window reaches
    // now and the curve is made of readings (an hourly or daily mean is not "now"). Otherwise nothing
    // stands there until the cursor picks an instant. A silent source says nothing (spec 0024 §1).
    const lastWith = (ts: number[], cols: Record<string, (number | null)[]>, metrics: { key: string }[]) => {
      for (let i = ts.length - 1; i >= 0; i--) if (metrics.some((cm) => cols[cm.key]?.[i] != null)) return i;
      return -1;
    };
    const atNow = xmax >= Date.now() / 1000 - edgeTol(winSpan) && winSpan <= DETAIL_30MIN && !!detail;
    const rest: At | null = atNow
      ? { t: Date.now() / 1000, stamp: 0, sea: lastWith(gxs, gcols, CARD_METRICS), air: lastWith(windGxs, windGcols, AIR_CARD_METRICS) }
      : null;
    // Each panel's value under the crosshair: the same text as its heading, from the same reading.
    const bubbles: { panel: PanelDef; el: HTMLElement }[] = [];
    const fillBubbles = (a: At | null) => {
      for (const { panel, el } of bubbles) {
        const key = panel.series[0].key;
        const got = a && slotText(panel, { key, dir: panel.glyph }, a);
        el.style.opacity = got?.raw == null ? '0' : '1';
        if (got?.raw == null) continue;
        // The one place the class WORD is printed beside the number: under the cursor, where the
        // band it falls in may be hidden by the bubble itself.
        const word = panel.steepness ? ` · ${m[STEEPNESS_CLASSES[steepnessClassIndex(got.raw)].labelKey]()}` : '';
        el.textContent = panel.glyph ? `${got.text} · ${got.unit}` : `${got.text} ${got.unit}${word}`;
      }
    };
    // Rendered instant, so a synced pointer move writes the headings ONCE and not once per panel.
    let shown: string | null = null;
    const restStamp = () => {
      if (shown !== '' || !stampEl) return;
      const sameYear = new Date(xmin * 1000).getUTCFullYear() === new Date(xmax * 1000).getUTCFullYear();
      stampEl.textContent = atNow
        ? `${m.nav_now()}, ${fmtTimeOfDay(Date.now(), locale, tz, units.clock)}`
        : m.ts_from_to({ from: (sameYear ? fmtDayMonth : fmtDay)(xmin * 1000, locale, tz), to: fmtDay(xmax * 1000, locale, tz) });
    };
    const resetCard = () => {
      if (shown === '') return;
      shown = '';
      fillSlots(null);
      fillBubbles(null);
      restStamp();
    };
    resetCardRef.current = () => {
      shown = null; // force the next reset through (the caller wants the readout cleared now)
      resetCard();
    };
    const renderCard = (t: number | null) => {
      if (t == null) {
        resetCard();
        return;
      }
      const a = at(t);
      const key = `${a.sea}|${a.air}|${Math.round(a.t / 60)}|${a.stamp}`;
      if (key === shown) return;
      shown = key;
      // A daily mean has a day, not an hour.
      const stamp = detail || windDetail ? fmtDateTime(a.stamp * 1000, locale, tz, units.clock) : fmtDay(a.stamp * 1000, locale, tz);
      timeTag.textContent = stamp;
      if (stampEl) stampEl.textContent = stamp;
      fillSlots(a);
      fillBubbles(a);
      // The bar shows the same instant + the core values; it is only VISIBLE during/after a scrub.
      if (scrubTimeEl) scrubTimeEl.textContent = stamp;
      if (scrubStatsEl) scrubStatsEl.innerHTML = scrubHTML(a);
    };

    // Accessible summary: latest + window min/max/range per metric (spec 0006 §6).
    const summaryRows = CARD_METRICS.map((cm) => {
      let lo = Infinity;
      let hi = -Infinity;
      let latest: number | null = null;
      for (let i = 0; i < sxs.length; i++) {
        if (sxs[i] < xmin || sxs[i] > xmax) continue;
        const v = (src[cm.key] as (number | null)[])[i];
        if (v == null) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
        latest = v;
      }
      const fmt = (v: number) => fmtMetric(cm, v);
      return {
        label: m[cm.labelKey](),
        latest: latest == null ? '—' : fmt(latest),
        lo: Number.isFinite(lo) ? fmt(lo) : '—',
        hi: Number.isFinite(hi) ? fmt(hi) : '—',
      };
    });
    // Tide row: water level (m) lowest-low / highest-high / current, across the window.
    if (tideInWindow) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const e of tideEvents) {
        const s = e.t / 1000;
        if (s < xmin || s > xmax) continue;
        if (e.h < lo) lo = e.h;
        if (e.h > hi) hi = e.h;
      }
      const latest = tideHeightAt(tideEvents, xmax);
      summaryRows.push({
        label: m.tide_level(),
        latest: latest == null ? '—' : `${fmtNumber(latest, locale, 1)} m`,
        lo: Number.isFinite(lo) ? `${fmtNumber(lo, locale, 1)} m` : '—',
        hi: Number.isFinite(hi) ? `${fmtNumber(hi, locale, 1)} m` : '—',
      });
    }
    // Air (station) rows — latest/min/max per metric within the window, read from the station's
    // own series (its own x-grid), so assistive tech gets the air data too (spec 0013 rev).
    if (windStation && windSrc) {
      const wxs = windSrc.t;
      for (const cm of AIR_CARD_METRICS) {
        const col = windSrc[cm.key] as (number | null)[] | undefined;
        if (!col) continue;
        let lo = Infinity;
        let hi = -Infinity;
        let latest: number | null = null;
        for (let i = 0; i < wxs.length; i++) {
          if (wxs[i] < xmin || wxs[i] > xmax) continue;
          const v = col[i];
          if (v == null) continue;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
          latest = v;
        }
        if (latest == null) continue;
        summaryRows.push({
          label: m[cm.labelKey](),
          latest: fmtMetric(cm, latest),
          lo: Number.isFinite(lo) ? fmtMetric(cm, lo) : '—',
          hi: Number.isFinite(hi) ? fmtMetric(cm, hi) : '—',
        });
      }
    }
    setSummary(summaryRows);

    // ---- Reorder (spec 0013) --------------------------------------------------------------
    // One block per visible unit, in stack order — a glued child (spread) shares its parent's box,
    // so the pair drags as one. Filled by the render loop below.
    const blocks: { id: string; els: HTMLElement[] }[] = [];
    const bandEls = new Map<string, HTMLElement>();
    let unitBox: HTMLDivElement | null = null;
    let cancelDrag = () => {};

    const blockEdges = (b: { els: HTMLElement[] }) => ({
      top: b.els[0].getBoundingClientRect().top,
      bottom: b.els[b.els.length - 1].getBoundingClientRect().bottom,
    });

    // Pointer-based drag: the HTML5 drag-and-drop it replaces was inert on touch and offered only
    // the thin heading strip as a drop target. Here the drag band down the left of each panel is
    // the handle, the dragged unit dims in place, a chip rides the pointer, an accent line marks
    // the landing slot, and the page auto-scrolls near the viewport edges. Escape cancels.
    const beginDrag = (id: string, ev: PointerEvent) => {
      const from = blocks.findIndex((b) => b.id === id);
      if (from < 0) return;
      const def = panelById.get(id);
      const startX = ev.clientX;
      const startY = ev.clientY;
      let x = startX;
      let y = startY;
      let armed = false;
      let target = from;
      let speed = 0;
      let raf = 0;

      const line = document.createElement('div');
      line.setAttribute('aria-hidden', 'true');
      line.style.cssText = 'position:absolute;left:var(--ts-pad);right:var(--ts-pad);height:2px;border-radius:2px;background:var(--accent);box-shadow:0 0 0 4px color-mix(in oklab, var(--accent) 18%, transparent);z-index:40;pointer-events:none;';
      const chipColor = def ? GROUP_COLOR[groupOf(def)] : 'var(--accent)';
      const chip = document.createElement('div');
      chip.setAttribute('aria-hidden', 'true');
      chip.textContent = def ? m[def.titleKey]() : '';
      chip.style.cssText = `position:fixed;z-index:60;pointer-events:none;transform:translate(-50%,-170%);padding:3px 9px;border-radius:999px;font:600 0.72rem/1.2 var(--font-mono);white-space:nowrap;color:${chipColor};background:color-mix(in oklab, var(--surface) 92%, transparent);border:1px solid color-mix(in oklab, ${chipColor} 45%, var(--hairline));box-shadow:0 8px 20px -8px rgba(0,0,0,0.6);`;

      // Landing slot = the first block whose midpoint sits below the pointer (else the end).
      const place = () => {
        const n = blocks.length;
        let idx = n;
        for (let i = 0; i < n; i++) {
          const e = blockEdges(blocks[i]);
          if (y < (e.top + e.bottom) / 2) {
            idx = i;
            break;
          }
        }
        target = idx;
        const at = idx < n ? blockEdges(blocks[idx]).top - 4 : blockEdges(blocks[n - 1]).bottom + 2;
        line.style.top = `${at - host.getBoundingClientRect().top}px`;
        chip.style.left = `${x}px`;
        chip.style.top = `${y}px`;
      };

      const tick = () => {
        if (speed) {
          window.scrollBy(0, speed);
          place();
        }
        raf = requestAnimationFrame(tick);
      };

      const arm = () => {
        armed = true;
        for (const el of blocks[from].els) el.style.opacity = '0.35';
        host.appendChild(line);
        document.body.appendChild(chip);
        document.body.style.userSelect = 'none';
        raf = requestAnimationFrame(tick);
      };

      const move = (e: PointerEvent) => {
        x = e.clientX;
        y = e.clientY;
        // A few pixels of slack so a plain click on the band doesn't flash the drag chrome.
        if (!armed) {
          if (Math.abs(y - startY) < 4 && Math.abs(x - startX) < 4) return;
          arm();
        }
        e.preventDefault(); // touch: keep the page from scrolling under the drag
        const margin = 90;
        speed = y < margin ? -Math.ceil((margin - y) / 6) : y > window.innerHeight - margin ? Math.ceil((y - (window.innerHeight - margin)) / 6) : 0;
        place();
      };

      const end = (commit: boolean) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', abort);
        window.removeEventListener('keydown', esc);
        cancelDrag = () => {};
        cancelAnimationFrame(raf);
        document.body.style.userSelect = '';
        line.remove();
        chip.remove();
        for (const el of blocks[from].els) el.style.opacity = '';
        // `from` and `from + 1` are both the slot it already occupies — neither is a move.
        if (commit && armed && target !== from && target !== from + 1) {
          if (target >= blocks.length) moveUnit(id, blocks[blocks.length - 1].id, true);
          else moveUnit(id, blocks[target].id, false);
        }
      };
      const up = () => end(true);
      const abort = () => end(false);
      const esc = (e: KeyboardEvent) => {
        if (e.key === 'Escape') end(false);
      };

      window.addEventListener('pointermove', move, { passive: false });
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', abort);
      window.addEventListener('keydown', esc);
      cancelDrag = abort;
    };

    let card: HTMLElement = host;
    let cardGroup: Group | null = null;
    visibleFlat.forEach((panel, idx) => {
      const next = visibleFlat[idx + 1];
      // The last panel of its card: it prints the time axis.
      const isLast = !next || groupOf(next) !== groupOf(panel);
      if (cardGroup !== groupOf(panel)) {
        cardGroup = groupOf(panel);
        card = makeCard(cardGroup);
      }
      // Air panels read the wind station's source + x-grid; Sea panels read the buoy's. Both
      // share the x-scale + crosshair sync, so they line up at every zoom (spec 0013).
      const air = panel.realm === 'air';
      const pgxs = air ? windGxs : gxs;
      const pgcols = air ? windGcols : gcols;
      const psrc = air ? windSrc : src;
      const psxs = air ? windSxs : sxs;
      const wrap = document.createElement('div');
      // z-10 keeps the panels (and headings) above the day-separator overlay (z-0).
      wrap.className = 'relative z-10 w-full overflow-hidden';
      const heading = document.createElement('div');
      if (!panel.glued) {
        heading.className = 'ts-head relative z-10 flex flex-wrap items-center gap-x-5 gap-y-0.5 pb-1 pt-2.5';
        const title = document.createElement('h3');
        title.className = 'm-0 font-display text-[1.02rem] font-semibold leading-tight text-fg';
        // The title is its own definition: this is imperative DOM, so it opens the glossary at its
        // entry instead of holding the popover the cards use (spec 0025 §4).
        const word = document.createElement('button');
        word.type = 'button';
        word.className =
          'cursor-help rounded-[2px] border-0 bg-transparent p-0 text-left [font:inherit] text-inherit underline decoration-dotted decoration-[color:var(--text-3)] decoration-1 underline-offset-[3px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
        word.textContent = m[panel.titleKey]();
        word.title = m.a11y_what_is_this();
        word.addEventListener('click', () => openGlossary(panel.defKey ?? panel.id));
        title.appendChild(word);
        heading.appendChild(title);

        const vals = document.createElement('div');
        vals.className = 'ts-vals flex flex-wrap items-baseline gap-x-4 gap-y-0.5 max-md:order-3 max-md:basis-full md:ml-auto md:bg-[var(--ground)] md:px-1';
        vals.setAttribute('aria-hidden', 'true'); // the accessible values are in the summary table
        for (const v of panel.values ?? []) {
          const slot = document.createElement('span');
          slot.className = 'inline-flex items-baseline gap-[0.3rem] whitespace-nowrap';
          const label = v.labelKey ? document.createElement('span') : null;
          if (label) {
            label.className = 'text-[0.8rem] text-muted';
            label.textContent = m[v.labelKey!]();
            slot.appendChild(label);
          }
          const num = document.createElement('span');
          num.className = 'ts-hue font-display text-[1.1rem] font-semibold leading-none tabular-nums';
          if (v.dir) num.classList.add('md:min-w-[2.3em]');
          else num.classList.add('md:min-w-[1.5em]', 'md:text-right');
          const colorVar = panel.series.find((x) => x.key === v.key)?.colorVar;
          num.style.setProperty('--hue', colorVar ? `var(${colorVar})` : 'var(--text)');
          const unit = document.createElement('span');
          unit.className = `text-[0.76rem] text-muted ${v.dir ? 'min-w-[2.1em]' : ''}`;
          slot.append(num, unit);
          vals.appendChild(slot);
          slots.push({ v, panel, word: label, el: num });
        }
        heading.appendChild(vals);

        const eye = document.createElement('button');
        eye.type = 'button';
        eye.className = `${TS_CTL} max-md:ml-auto max-md:h-11 max-md:w-11 max-md:-my-2.5`;
        eye.setAttribute('aria-label', `${m.ts_hide()} · ${m[panel.titleKey]()}`);
        eye.title = m.ts_hide();
        eye.innerHTML = iconSvg('eye', { size: 16, color: 'currentColor' });
        eye.addEventListener('click', () => hideUnit(panel.id));
        heading.appendChild(eye);
      }

      // Each unit lives in its own positioned box so its drag band can span the full height of the
      // panel in the host's left gutter; a glued child (spread) joins its parent's box, so the pair
      // drags — and dims — as one. The band is the ONLY reorder control: a generous pointer target
      // that is also the keyboard one (focusable, ↑/↓ moves the unit), which is why the heading
      // carried a separate grip button only in the first cut.
      if (!panel.glued) {
        unitBox = document.createElement('div');
        unitBox.className = 'ts-unit relative';
        const band = document.createElement('div');
        band.className = 'ts-band';
        band.tabIndex = 0;
        band.setAttribute('role', 'button');
        band.setAttribute('aria-label', `${m.ts_reorder()} · ${m[panel.titleKey]()}`);
        band.title = m.ts_reorder();
        band.style.setProperty('--band', GROUP_COLOR[groupOf(panel)]);
        band.addEventListener('pointerdown', (e) => {
          if (e.button > 0) return;
          e.preventDefault(); // ...which also suppresses the default focus, so do it by hand
          band.focus({ preventScroll: true });
          beginDrag(panel.id, e);
        });
        // Keyboard equivalent — and the reliable way out when a drag feels fiddly.
        band.addEventListener('keydown', (e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const i = blocks.findIndex((b) => b.id === panel.id);
          const j = e.key === 'ArrowUp' ? i - 1 : i + 1;
          if (i < 0 || j < 0 || j >= blocks.length) return;
          focusBandRef.current = panel.id;
          moveUnit(panel.id, blocks[j].id, e.key === 'ArrowDown');
        });
        bandEls.set(panel.id, band);
        unitBox.appendChild(band);
        card.appendChild(unitBox);
        blocks.push({ id: panel.id, els: [unitBox] });
      }
      if (!panel.glued) unitBox?.appendChild(heading);
      unitBox?.appendChild(wrap);

      const inWindow = (key: string) => {
        if (!psrc) return false;
        const col = psrc[key] as (number | null)[];
        let n = 0;
        for (let i = 0; i < psxs.length; i++) {
          if (psxs[i] >= xmin && psxs[i] <= xmax && col[i] != null) n += 1;
          if (n >= 2) return true;
        }
        return false;
      };
      const hasData = panel.tide ? tideInWindow : panel.series.some((srs) => inWindow(srs.key));

      // Convert the plotted values to the chosen display unit (spec 0014); the °C→°F offset is
      // affine so it commutes with the moving-average smoothing above. Non-measures pass through.
      const plotted = (key: string) => {
        const arr = movingAvg(pgcols[key] ?? [], radius);
        const kind = measureKind(key);
        return kind ? arr.map((v) => (v == null ? null : convertMeasure(kind, v, units))) : arr;
      };

      let chartData: uPlot.AlignedData;
      let series: uPlot.Series[];

      if (panel.tide) {
        // External reconstructed water-level curve (already smooth — not run through the
        // Raw/Light/Strong control, which would damp the PM/BM peaks). No tide data anywhere
        // → keep the shared x so it's a framed, empty panel (like temp) and the overlay shows.
        chartData = tideCurve.t.length
          ? [tideCurve.t, tideCurve.h]
          : [gxs, gxs.map(() => null) as (number | null)[]];
        series = [
          {},
          { label: 'tide', stroke: tideColor, width: 2, fill: `${tideColor}22`, value: (_u, v) => (v == null ? '—' : `${v.toFixed(1)} m`) },
        ];
      } else if (panel.glyph) {
        // Direction: no linear y-axis (it's cyclical). A constant series (0.5 on a [0,1]
        // scale) feeds uPlot's cursor index and pins the crosshair dot to the centred
        // row; the arrows themselves are painted in the draw hook. Rotation + colour carry
        // the direction, so the row needs no y-scale of its own.
        const dirArr = pgcols[panel.series[0].key] ?? [];
        chartData = [pgxs, dirArr.map((v) => (v == null ? null : 0.5))];
        series = [
          {},
          { label: panel.series[0].key, stroke: 'transparent', width: 0, points: { show: false }, paths: () => null, value: (_u, _v, _si, di) => (di == null || dirArr[di] == null ? '—' : `${Math.round(dirArr[di]!)}°`) },
        ];
      } else {
        chartData = [pgxs, ...panel.series.map((srs) => plotted(srs.key))];
        series = [
          {},
          ...panel.series.map((srs) => {
            const color = cssVar(srs.colorVar);
            const base: uPlot.Series = { label: srs.key, stroke: color, width: srs.width ?? 2, value: (_u, v) => (v == null ? '—' : v.toFixed(1)) };
            if (srs.fill) base.fill = color + '22';
            if (srs.dash) base.dash = srs.dash;
            return base;
          }),
        ];
      }

      const yAxis: uPlot.Axis = {
        scale: 'y',
        stroke: axisColor,
        grid: { stroke: gridColor, width: 1 },
        ticks: { stroke: gridColor, width: 1 },
        size: 48,
        font: '12px IBM Plex Mono, monospace',
      };
      if (panel.glyph) {
        // Arrow row: reserve the same left gutter (keeps x aligned with the other panels)
        // but print no axis — direction is cyclical, there's nothing linear to label.
        yAxis.splits = () => [];
        yAxis.values = () => [];
        yAxis.grid = { show: false };
        yAxis.ticks = { show: false };
      } else if (panel.zeroBased) {
        // Hide the sub-zero splits the range's bottom sliver introduces (see the scale below).
        yAxis.filter = (_u, splits) => splits.map((v) => (v < 0 ? null : v));
      } else if (panel.steepness) {
        // Ticks ARE the class boundaries, so the only horizontal rules in the panel are the edges
        // of the bands — a second, round-number grid would cut across them and mean nothing.
        yAxis.splits = (_u, _ai, sMin, sMax) => [0, ...STEEPNESS_BOUNDS].filter((v) => v >= sMin && v <= sMax);
        yAxis.values = (u, splits) => {
          // On a short (phone) panel the 0.5-point steps are closer than a line of type: keep the
          // rules, print every other boundary.
          const tight = Math.abs(u.valToPos(0.5, 'y') - u.valToPos(1, 'y')) < 15;
          return splits.map((v) => (tight && !Number.isInteger(v) && v < 2 ? '' : fmtNumber(v, locale, Number.isInteger(v) ? 0 : 1)));
        };
      }

      const xAxis: uPlot.Axis = {
        scale: 'x',
        stroke: axisColor,
        grid: { stroke: gridColor, width: 1 },
        ticks: { stroke: gridColor, width: 1 },
        font: '12px IBM Plex Mono, monospace',
        show: isLast,
        space: 64, // a day label is ~50 px wide; at uPlot's 50 a phone printed "25 Dec26 Dec"
        size: isLast ? 8 + X_AXIS_PX : 8,
        values: (u, splits, _ai, _space, incr) => splits.map((sp) => (u.valToPos(sp, 'x') > u.over.clientWidth - 22 ? '' : fmtAxisTick(sp * 1000, locale, tz, incr, units.clock))), // the last one would be cut by the edge
      };

      // On-plot cursor value: a small pill riding the crosshair (spec 0013 rev). Created after the
      // plot, in its cursor layer; `fillBubbles` writes it, the cursor hook only moves it.
      const cursorVal: { el: HTMLElement | null } = { el: null };

      const hooks: uPlot.Hooks.Arrays = {
        // EVERY panel drives the shared readout (spec 0017 §5), by the TIME under its cursor: each
        // source has its own x-grid, so an index from one means nothing in another.
        setCursor: [
          (u) => {
            const left = u.cursor.left;
            if (left == null || left < 0) {
              renderCard(null);
              return;
            }
            if (cursorVal.el) cursorVal.el.style.left = `${left}px`;
            if (!hovered || hovered === panel) renderCard(u.posToVal(left, 'x'));
          },
        ],
        setScale: [
          (u, key) => {
            if (key !== 'x' || syncing) return;
            syncing = true;
            const { min, max } = u.scales.x;
            for (const o of plots) if (o !== u && min != null && max != null) o.setScale('x', { min, max });
            syncing = false;
            renderDayOverlay(u); // reposition the day lines on zoom/pan
            renderNowLine();
          },
        ],
      };
      if (panel.glyph) {
        const dirArr = pgcols[panel.series[0].key] ?? [];
        hooks.draw = [(u) => drawArrowGlyphs(u, pgxs, dirArr, DPR)];
      }
      if (panel.tide && tideNarrow && tideEvents.length) {
        hooks.draw = [(u) => drawTideMarkers(u, tideEvents, tideColor, DPR)];
      }
      // Everything painted as GROUND shares the one `drawClear` slot, in order: the steepness
      // scale first, the silence band over it (a dead feed outranks a reading scale).
      const ground: ((u: uPlot) => void)[] = [];
      if (panel.steepness) {
        ground.push((u) => drawSteepnessBands(u, steepInk));
        hooks.draw = [(u) => drawSteepnessLabels(u, steepLabels, DPR, axisColor, steepPlate)];
      }
      // The tide panel is never banded — it is a prediction, complete by construction.
      const silentAt = panel.tide ? null : silentAtOf(panel.realm);
      if (silentAt != null) {
        // The arrow row is ~a line tall: it can carry the texture but not the words, so the
        // caption falls through to the next panel of that realm rather than being clipped.
        if (!labelled[panel.realm] && !panel.glyph && wantsLabel(silentAt)) {
          labelled[panel.realm] = true;
          const realm = panel.realm === 'air' ? m.cc_realm_air() : m.cc_realm_sea();
          const age = labelAge(silentAt);
          const captions = [`${realm} · ${m.ts_last_reading()} ${age}`, `${realm} · ${age}`, age];
          hooks.draw = [...(hooks.draw ?? []), (u) => drawSilenceCaption(u, silentAt, captions, DPR, bandInk, steepPlate)];
        }
        // `drawClear`, not `draw`: the band is GROUND. Grid, series and glyphs land on top of it.
        ground.push((u) => drawSilenceBand(u, silentAt, DPR, bandColor));
      }
      if (ground.length) hooks.drawClear = ground;

      const opts: uPlot.Options = {
        width: plotWidth(),
        // Arrow row is a single thin band; the glued spread line is short too — and every kind
        // shrinks below 560px (see panelHeight).
        height: panelHeight(panel, plotWidth(), isLast),
        // Fixed right padding on EVERY panel. Only the last panel shows x-axis labels,
        // and uPlot would otherwise auto-reserve right-edge space for its last tick
        // label on that panel alone — making it narrower than the others, so the same
        // timestamp lands at a different x and the curves look ~1 h misaligned.
        padding: [8, 12, 0, 0],
        scales: {
          x: { time: true, min: xmin - xpad, max: xmax + xpad },
          y: panel.glyph
            ? { range: (): [number, number] => [0, 1] } // arrows sit at 0.5 (centre); axis unused
            : panel.zeroBased
              ? {
                  // Anchored at 0, but with a sliver of scale BELOW it: with the floor exactly on the
                  // plot's bottom edge a flat 0 line (rain: dry) is drawn half-clipped into the axis and
                  // the "0" tick label loses its lower half. The axis filter hides the negative splits.
                  range: (_u: uPlot, _dMin: number, dMax: number): [number, number] => {
                    const top = Math.max(dMax || 0, 1) * 1.12;
                    return [-top * 0.08, top];
                  },
                }
              : panel.steepness
                ? {
                    // Fixed 0–3 % so the bands never move between windows; it only stretches for
                    // the rare sea beyond it. Same sliver under 0 as the zero-based panels.
                    range: (_u: uPlot, _dMin: number, dMax: number): [number, number] => {
                      const top = Math.max(STEEPNESS_AXIS_TOP, (dMax || 0) * 1.08);
                      return [-top * 0.08, top];
                    },
                  }
                : { range: (_u, dMin, dMax) => padY(dMin, dMax, 0.12) },
        },
        // Place ticks on the buoy's timezone boundaries for every visitor (not the
        // browser's), so axis labels stay round regardless of where you open the app.
        tzDate: (ts: number) => uPlot.tzDate(new Date(ts * 1000), tz),
        axes: [xAxis, yAxis],
        series,
        legend: { show: false },
        cursor: {
          sync: { key: SYNC_KEY },
          points: { size: 6 },
          // The dot sits on the reading the values come from, or nowhere: uPlot's own nearest point has
          // no limit, and marked the buoy's last reading from three days away.
          ...(panel.tide ? {} : { dataIdx: (_u: uPlot, _s: number, _i: number, x: number) => (((i) => (i < 0 ? null : i))((air ? airAt : seaAt)(x)) as number) }),
          // Double-click resets to the active preset window (baseScaleRef), not uPlot's
          // default full-data autoscale — same behaviour as the ⟲ Reset control.
          bind: {
            dblclick: () => () => {
              resetZoom();
              return null;
            },
          },
        },
        plugins: [touchZoomPlugin({ onScrubStart: showScrubBar })],
        hooks,
      };

      const u = new uPlot(opts, chartData, wrap);
      // Decorative to assistive tech — the accessible truth is the summary table below.
      u.root.setAttribute('role', 'img');
      u.root.setAttribute('aria-label', m[panel.titleKey]());
      plots.push(u);
      plotPanels.push({ panel, axis: isLast }); // parallel to `plots`: lets the resize observer re-derive heights

      // The on-plot value bubble (see setCursor above): appended into the cursor layer so its left
      // offset lines up with the crosshair; hidden until the cursor enters the plot.
      const bubble = document.createElement('div');
      const bColor = cssVar(panel.series[0].colorVar);
      bubble.setAttribute('aria-hidden', 'true');
      bubble.style.cssText = `position:absolute;top:2px;transform:translateX(-50%);pointer-events:none;opacity:0;transition:opacity .08s ease;white-space:nowrap;z-index:6;padding:3px 7px;border-radius:6px;font:600 0.82rem/1 var(--font-mono);background:color-mix(in oklab, var(--surface) 86%, transparent);color:${bColor};border:1px solid color-mix(in oklab, ${bColor} 42%, var(--hairline));`;
      u.over.appendChild(bubble);
      cursorVal.el = bubble;
      bubbles.push({ panel, el: bubble });
      // Both: a scrub may start on a resting finger, and a rebuild can happen under a still pointer.
      for (const ev of ['pointerenter', 'pointermove'] as const) wrap.addEventListener(ev, () => void (hovered = panel));

      // A panel whose window is entirely inside a silence band is already explained by the band;
      // a second "no data for this period" overlay on top of the caption is just noise.
      const bandCoversWindow = silentAt != null && silentAt <= xmin;
      if (panel.emptyKey && !hasData && !bandCoversWindow) {
        const overlay = document.createElement('div');
        overlay.className = 'chart-empty';
        overlay.style.bottom = isLast ? '38px' : '0';
        const why = m[panel.emptyKey]();
        if (panel.realm === 'air') overlay.dataset.air = why;
        overlay.textContent = panel.realm === 'air' && airLoadingRef.current ? m.cc_wind_loading() : why;
        wrap.appendChild(overlay);
      }
    });

    host.appendChild(timeTag);
    const moveTimeTag = (e: PointerEvent) => {
      const u0 = plots[0];
      if (!u0) return;
      // Every panel shares one x-scale and one width, so plot 0 converts the pointer to a time.
      const pr = u0.over.getBoundingClientRect();
      const px = e.clientX - pr.left;
      if (px < 0 || px > pr.width) {
        timeTag.style.opacity = '0';
        return;
      }
      const hr = host.getBoundingClientRect();
      timeTag.style.left = `${e.clientX - hr.left}px`;
      timeTag.style.top = `${e.clientY - hr.top + 16}px`;
      timeTag.style.opacity = '1';
    };
    const hideTimeTag = () => {
      timeTag.style.opacity = '0';
    };
    host.addEventListener('pointermove', moveTimeTag);
    host.addEventListener('pointerleave', hideTimeTag);

    plotsRef.current = plots;
    resetCard();
    // Release the pin only once the rebuilt stack has been laid out — the panels are still
    // collapsed this tick, so clearing it here would expose a short document and the scroll would
    // clamp (a scrollTo issued against that stale layout is clamped too, which is why we wait).
    const releaseHeight = requestAnimationFrame(() => {
      host.style.minHeight = '';
      if (window.scrollY !== prevScroll) window.scrollTo(window.scrollX, prevScroll);
    });
    if (focusBandRef.current) {
      bandEls.get(focusBandRef.current)?.focus({ preventScroll: true });
      focusBandRef.current = null;
    }
    baseScaleRef.current = { min: xmin - xpad, max: xmax + xpad };
    if (plots[0]) renderDayOverlay(plots[0]);
    renderNowLine();

    // A finished drag/pinch zoom lives only in uPlot's x-scale (transient — see the
    // touch plugin + uPlot's own drag). Commit the narrowed window to `range` so the
    // matching finer tier (30-min / hourly) loads and the chart redraws at full detail.
    // Deferred a frame so uPlot's own zoom has applied the scale before we read it; only
    // a real zoom-IN commits — a plain click leaves the scale at the padded base (wider
    // than the window), so the width test skips it. Reset/preset chips undo it.
    let raf = 0;
    const commitGesture = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const u = plots[0];
        if (!u || u.scales.x.min == null || u.scales.x.max == null) return;
        if (u.scales.x.max - u.scales.x.min >= xmax - xmin - 1) return; // not a zoom-in
        apply(Math.round(u.scales.x.min), Math.round(u.scales.x.max), 'custom', true);
      });
    };
    host.addEventListener('mouseup', commitGesture);
    host.addEventListener('touchend', commitGesture);

    const ro = new ResizeObserver(() => {
      // A hidden tab (spec 0025 §2) measures 0: keep the plots as they are, showing it fires again.
      if (!host.clientWidth) return;
      const w = plotWidth();
      // Height is width-dependent too (panelHeight): a rotation from portrait to landscape must
      // grow the panels back, not just widen them.
      plots.forEach((p, i) => p.setSize({ width: w, height: panelHeight(plotPanels[i].panel, w, plotPanels[i].axis) }));
      if (plots[0]) renderDayOverlay(plots[0]); // widths changed → recompute line x
      renderNowLine();
    });
    ro.observe(host);

    return () => {
      cancelDrag(); // a drag in flight would outlive the elements it dims
      // Destroying the plots empties the host: hold its height so the page doesn't shrink under
      // the reader (the rebuild that follows releases the pin). See the top of this effect.
      cancelAnimationFrame(releaseHeight);
      host.style.minHeight = `${host.offsetHeight}px`;
      cancelAnimationFrame(raf);
      host.removeEventListener('pointermove', moveTimeTag);
      host.removeEventListener('pointerleave', hideTimeTag);
      host.removeEventListener('mouseup', commitGesture);
      host.removeEventListener('touchend', commitGesture);
      ro.disconnect();
      nowLineRef.current = () => {};
      for (const p of plots) p.destroy();
      plotsRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, detail, windHistory, windDetail, windStation, visibleFlat, theme, locale, units, range.min, range.max, smooth, tz, tides, seaSilentAt, airSilentAt]);

  // The clock tick moves only the "now" rule (spec 0021 §3.2) — no rebuild, so a reader's hover
  // and the panels' scroll position survive it.
  useEffect(() => {
    nowLineRef.current();
  }, [nowSec]);

  return (
    <section className="mt-6">
      {/* The bar (spec 0026 §4): the window, how to move it, and the instant being read. It stays on
          top of the charts from md up, where the values it stamps are screens below it; a phone has
          the pinned scrub bar for that, under a place line that is already sticky. */}
      <div className="mb-[0.8rem] flex flex-wrap items-center gap-x-3 gap-y-2 md:sticky md:top-0 md:z-30 md:-mx-2 md:bg-[color-mix(in_oklab,var(--bg)_94%,transparent)] md:px-2 md:py-2">
        <div className={SEGMENTS} role="group" aria-label={m.chart_range()}>
          {PRESETS.map((p) => {
            const key = `p:${p.key}`;
            return (
              <button
                key={p.key}
                type="button"
                aria-pressed={mode === key}
                className={cn(SEGMENT, mode === key ? 'bg-accent text-bg' : 'text-muted hover:text-fg')}
                onClick={() => {
                  setNavYear(null);
                  try {
                    localStorage.setItem(RANGE_STORE, p.key);
                  } catch {
                    /* storage unavailable — the preset still applies for this session */
                  }
                  apply(p.days == null ? T0 : TN - p.days * DAY, TN, key);
                }}
              >
                {m[p.labelKey]()}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-md:gap-x-2">
          <div className="flex items-center gap-1" role="group" aria-label={m.chart_navigate()}>
            <button type="button" disabled={atStart} className={cn(chipCls(false), navBtn)} onClick={() => panBy(-0.5)} aria-label={m.chart_pan_back()} title={m.chart_pan_back()}>
              ‹
            </button>
            <button type="button" disabled={atEnd} className={cn(chipCls(false), navBtn)} onClick={() => panBy(0.5)} aria-label={m.chart_pan_forward()} title={m.chart_pan_forward()}>
              ›
            </button>
            <button type="button" className={cn(chipCls(false), navBtn)} onClick={() => zoomBy(2)} aria-label={m.chart_zoom_out()} title={m.chart_zoom_out()}>
              −
            </button>
            <button type="button" className={cn(chipCls(false), navBtn)} onClick={() => zoomBy(0.5)} aria-label={m.chart_zoom_in()} title={m.chart_zoom_in()}>
              +
            </button>
            <button type="button" className={cn(chipCls(false), navBtn)} onClick={resetZoom} aria-label={m.chart_reset()} title={m.chart_reset()}>
              ⟲
            </button>
            <button type="button" disabled={atEnd} className={cn(chipCls(false), navBtn, 'max-md:hidden')} onClick={goNow} aria-label={m.ts_to_now()} title={m.ts_to_now()}>
              ⇥
            </button>
          </div>
          <div className="flex items-center gap-[0.35rem] max-md:gap-1">
            <button type="button" className={cn(chipCls(showJump), navBtn)} aria-expanded={showJump} aria-label={m.chart_jump_to()} title={m.chart_jump_to()} onClick={() => setShowJump((v) => !v)}>
              <CalendarIcon size={16} />
            </button>
            <button
              type="button"
              className={cn(chipCls(showSettings), 'h-8 gap-1.5 font-body max-md:h-11 max-md:w-10 max-md:px-0')}
              aria-expanded={showSettings}
              aria-label={m.ts_settings()}
              title={m.ts_settings()}
              onClick={() => setShowSettings((v) => !v)}
            >
              <SlidersIcon size={16} />
              <span className="max-md:hidden">{m.nav_charts()}</span>
            </button>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-3 max-md:ml-0 max-md:min-h-9 max-md:w-full max-md:justify-between">
          {/* Written by the render effect, 60 times a second under a moving cursor. */}
          <span ref={stampRef} className="whitespace-nowrap text-[0.86rem] font-medium tabular-nums text-fg" title={`${m.time_buoy_local()} · ${tz}`} aria-hidden="true" />
          {/* A phone has no room for a sixth square: the word, on the line of the instant. */}
          {!atEnd && (
            <button type="button" className={cn(chipCls(false), 'font-body max-md:min-h-9 md:hidden')} onClick={goNow}>
              {m.nav_now()}
            </button>
          )}
        </div>
      </div>

      <div ref={foldRef} className="scroll-mt-[6.5rem] xl:scroll-mt-[4rem]" />
      {showSettings && (
        <div className="mb-[0.9rem] rounded-[0.9rem] border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center gap-[0.4rem]" role="group" aria-label={m.chart_smoothing()}>
            <span className="mr-2 text-[0.86rem] font-semibold text-fg">{m.chart_smoothing()}</span>
            {(['raw', 'light', 'strong'] as Smooth[]).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={smooth === s}
                className={cn(chipCls(smooth === s), 'font-body')}
                onClick={() => {
                  try {
                    localStorage.setItem(SMOOTH_STORE, s);
                  } catch {
                    /* storage unavailable — the choice still applies for this session */
                  }
                  setSmooth(s);
                }}
              >
                {m[`chart_smooth_${s}` as MessageKey]()}
              </button>
            ))}
          </div>
          <p className="m-0 mb-1 mt-4 text-[0.86rem] font-semibold text-fg">
            {m.ts_shown_count({ shown: unitList.filter((p) => !hidden.includes(p.id)).length, total: unitList.length })}
          </p>
          <ul className="m-0 list-none p-0 md:columns-2 md:gap-8">
            {unitList.map((p, i) => {
              const title = m[p.titleKey]();
              const on = !hidden.includes(p.id);
              const step = (to: number, label: string, glyph: string) => (
                <button
                  type="button"
                  disabled={to < 0 || to >= unitList.length}
                  className="grid h-8 w-8 place-items-center rounded-[0.4rem] border-0 bg-transparent text-muted transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-30 max-md:h-11 max-md:w-10"
                  aria-label={`${label} · ${title}`}
                  title={label}
                  onClick={() => moveUnit(p.id, unitList[to].id, to > i)}
                >
                  <span aria-hidden="true">{glyph}</span>
                </button>
              );
              return (
                <li key={p.id} className="flex break-inside-avoid items-center gap-1 border-b border-line py-0.5">
                  <span className="mr-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: GROUP_COLOR[groupOf(p)] }} aria-hidden="true" />
                  <span className={cn('min-w-0 flex-1 text-[0.9rem]', on ? 'text-fg' : 'text-muted')}>{title}</span>
                  {step(i - 1, m.ts_up(), '↑')}
                  {step(i + 1, m.ts_down(), '↓')}
                  <button type="button" aria-pressed={on} aria-label={`${m.ts_on()} · ${title}`} className={cn(chipCls(false), 'w-[5.6rem] font-body', on && 'border-accent text-fg')} onClick={() => (on ? hideUnit(p.id) : showUnit(p.id))}>
                    {on ? m.ts_on() : m.ts_off()}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="m-0 mt-3 text-[0.8rem] leading-normal text-muted">
            <span className="max-md:hidden">
              {m.chart_hover_hint()}. {m.ts_manage_hint()}.
            </span>
            <span className="md:hidden">{m.chart_touch_hint()}.</span>
          </p>
        </div>
      )}

      {showJump && (
        <div className="mb-[0.7rem] flex flex-wrap items-center justify-between gap-x-4 gap-y-[0.6rem]">
          <div className="flex gap-[0.4rem] overflow-x-auto pb-0.5 [scrollbar-width:thin]" role="group" aria-label="Year">
            {years.map((y) => (
              <button
                key={y}
                type="button"
                className={chipCls(navYear === y || mode === `y:${y}`)}
                onClick={() => {
                  setNavYear(y);
                  apply(yStart(y), yEnd(y), `y:${y}`);
                }}
              >
                {y}
              </button>
            ))}
          </div>
          <DatePicker
            min={range.min}
            max={range.max}
            t0={T0}
            tn={TN}
            dayHs={dayHs}
            onChange={(mn, mx) => {
              setNavYear(null);
              apply(mn, mx, 'custom');
            }}
          />
        </div>
      )}

      {showJump && navYear != null && (
        <div className="mb-[0.8rem] flex gap-[0.4rem] overflow-x-auto pb-0.5 [scrollbar-width:thin]" role="group" aria-label={`${navYear}`}>
          {monthLabels.map((label, mo) => (
            <button key={mo} type="button" disabled={!monthsWithData.has(mo)} className={chipCls(mode === `m:${navYear}-${mo}`)} onClick={() => apply(mStart(navYear, mo), mEnd(navYear, mo), `m:${navYear}-${mo}`)}>
              {label}
            </button>
          ))}
        </div>
      )}

      <HeatRibbon
        t={xs}
        tn={TN}
        hs={data.significant_wave_height_m as (number | null)[]}
        min={range.min}
        max={range.max}
        onChange={(min, max) => {
          setNavYear(null);
          apply(min, max, 'ribbon');
        }}
      />

      {windowEmpty && (
        <div
          className="mb-[0.7rem] flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[0.7rem] border border-[color-mix(in_oklab,var(--warning)_50%,var(--hairline))] bg-[color-mix(in_oklab,var(--warning)_10%,var(--surface))] px-[0.85rem] py-[0.5rem] text-[0.82rem] text-warning-ink"
          role="status"
        >
          <span>{m.ts_window_empty()}</span>
          <span className="font-mono text-[0.76rem]">
            {m.ts_last_reading()} {fmtDateTime(dataTN * 1000, locale, tz, units.clock)}
          </span>
          <button type="button" className={cn(chipCls(false), 'ml-auto')} onClick={() => apply(dataTN - (range.max - range.min), dataTN, 'custom')}>
            {m.ts_goto_last()}
          </button>
        </div>
      )}
      <div className="relative">
        {/* Pinned touch readout (spec 0016 §2). Fixed to the VIEWPORT, not sticky inside the section:
          the panel stack is ~1700px tall on a phone, so anything anchored to the section scrolls
          away from the panel you're actually touching. Hidden until a touch scrub starts, and it
          stays up after you lift your finger — that is the whole point, the values under a finger
          are only readable once the finger is gone. Tap it to dismiss. */}
      <div
        ref={scrubRef}
        className="ts-scrub fixed inset-x-0 top-0 z-[70] hidden flex-col gap-[0.15rem] border-b border-line bg-surface/95 px-3 py-[0.35rem] backdrop-blur-sm data-[on]:flex"
        role="status"
        aria-live="polite"
      >
        <div className="flex items-center justify-center gap-3">
          <span className="scrub-time font-mono text-[0.86rem] text-fg" />
          <button
            type="button"
            onClick={() => dismissScrubRef.current()}
            aria-label={m.a11y_close()}
            className="shrink-0 rounded-full border border-line px-2 py-[0.1rem] font-mono text-[0.72rem] leading-none text-faint transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        {/* The core values at the scrubbed instant (spec 0017 §5). The on-plot bubbles carry ONE
            panel's value each, and the headings scroll away with theirs, so the bar carries the
            set. One scrollable line, so the bar stays two lines tall on a phone. */}
        {/* `safe center`: centred while it fits, start-aligned once it overflows — plain `center`
            would push the first values off the left edge where no scroll can reach them. */}
        <div className="scrub-stats flex items-center gap-2.5 overflow-x-auto [justify-content:safe_center] [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" />
      </div>

      {/* Padding comes from `--ts-pad` in styles.css (spec 0017 §2) — the day overlay, the reorder
          drop line and the .ts-band gutter are positioned against it. */}
      <div ref={hostRef} className="charts relative flex flex-col gap-3" />
        {detailLoading && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
            <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/90 px-3.5 py-1.5 font-mono text-[0.76rem] text-muted shadow-[0_2px_12px_-4px_rgba(0,0,0,0.5)] backdrop-blur-sm">
              <svg className="h-4 w-4 text-accent motion-safe:animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
                <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
              </svg>
              {m.state_loading()}
            </span>
          </div>
        )}
      </div>

      {/* Accessible per-window summary — the non-visual truth for the canvas panels. `sr-only` goes
          on a WRAPPER, never on the <table>: a table treats `width: 1px` as a minimum and ignores
          the clip, so the visually-hidden summary was ~420px wide and gave the phone 27px of
          phantom horizontal scroll (spec 0017 §6). */}
      <div className="sr-only">
      <table aria-live="polite">
        <caption>{m.cc_title()}</caption>
        <thead>
          <tr>
            <th scope="col">{m.chart_range()}</th>
            <th scope="col">{m.cc_updated()}</th>
            <th scope="col">min</th>
            <th scope="col">max</th>
          </tr>
        </thead>
        <tbody>
          {summary.map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              <td>{r.latest}</td>
              <td>{r.lo}</td>
              <td>{r.hi}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </section>
  );
}
