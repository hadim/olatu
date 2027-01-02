# CLAUDE.md

Project memory for AI coding sessions. **Stable operating manual — keep it short and current;
don't let it grow into a changelog.** When you ship something, record it in
[docs/HISTORY.md](docs/HISTORY.md) (dated, newest-first) and put the decision in
[specs/](specs/) — *not* here. Edit this file in place when a durable fact changes; only add a
new gotcha when it's a lasting "how not to break things" rule.

## Where things live

- **[specs/](specs/)** — intent & decisions (spec-driven; read [specs/README.md](specs/README.md) first).
- **[docs/HISTORY.md](docs/HISTORY.md)** — what's shipped, per spec (the changelog that grows).
- **[specs/LEARNINGS.md](specs/LEARNINGS.md)** — non-obvious findings that cost real debugging.
- **This file** — the durable "what/where/how-not-to-break-it" that a new session needs up front.

## What this is

**Olatu** — a fully static web app (GitHub Pages, no backend) that visualizes live +
historical data from CANDHIS wave buoys on the French Atlantic coast: **06403
Saint-Jean-de-Luz** (default), **06402 Anglet**, and **03302 Cap Ferret** (full history from
2010). Switchable in the UI (and via a `?buoy=<id>` URL); data tiers are read in the browser
from the HF bucket `hadim/olatu`. Live at **https://olatu.io** (also `hadim.github.io/olatu/`).

> The GitHub repo is **`hadim/olatu`**. The local working directory may still be named
> `wave-buoys-viewer` (cosmetic; rename optional).

## ⚠️ Read the specs first

This project is **spec-driven**. For every request, first ask *"does this merit a spec?"* — if
yes, create/update one (see "When does work need a spec?" in [specs/README.md](specs/README.md));
if unsure, ask the owner. Key specs to read before implementing:

- [specs/README.md](specs/README.md) — the workflow + full spec index.
- [0001 — Foundation](specs/2026-06-27-0001-foundation.md) — vision, **chosen stack**, data-ops, roadmap (7 phases).
- [0002 — Data dictionary](specs/2026-06-27-0002-data-dictionary.md) — canonical schema + every variable defined.
- [0008 — Tides](specs/2026-07-05-0008-tides.md) — the marée feature (fetch, per-port tier, banner + chart).

## Layout

```
ingest/        Python (polars). NOT an installable package. All steps take --campaign.
  schema.py    per-buoy identity (BUOYS) + column mapping/units/sentinel + TIDE_PORTS registry & resolve_tide_port (nearest port)
  candhis_api.py  CANDHIS API v1, the only buoy feed (spec 0022; CANDHIS_API_KEY, shared daily quota): getCampTR -> reel via reel.merge_rows (gap-aware window) + getCampTD -> current-year *_arch.csv once a day
  reel.py      the realtime reel accumulator: validate + coalesce-merge (`merge_rows`) -> per-year reel CSV; FeedError / FeedUnavailable
  tides.py     fetch api-maree.fr water levels -> high/low extrema -> tides/<port>/data/tides.parquet (spec 0008; needs API_MAREE_KEY)
  wind.py      Météo-France wind per station -> buoy-style tiered dataset wind/<station>/ (spec 0012; one-shot hourly history keyless + forward 6-min live needs METEOFRANCE_API_KEY)
  build.py     CSV -> tiered Parquet/JSON (archive-preferred coalesce)
  update.py    pull → feed (CANDHIS API on its slots) → archive (daily) → tides → wind → build → upload to the HF bucket (keyless OIDC in CI) + daily reel snapshot; Typer CLI (-c repeatable)
  outage.py    Outage + EXIT_OUTAGE=75 — the failures that are provably NOT ours (spec 0020)
  ui.py        shared Rich console + helpers (banner/section/step/detail/summary_table); buoys=cyan, tides=blue; CI-safe plain (spec 0009)
  migrate_layout.py  one-shot bucket layout migration <campaign>/ -> buoys/<campaign>/ (copy | delete --yes; spec 0009)
pixi.toml      Python env + frontend tasks (no pyproject; no Python library)
webapp/        the frontend (reads data tiers from the HF bucket at runtime)
specs/         decisions        docs/  HISTORY.md + README assets (logo, screenshot)
.github/workflows/  ci.yml (PR checks) + deploy.yml (Pages, on merge) + refresh-data.yml (data, */15)
.github/scripts/    outage-gate.sh — holds a red run through a short external outage (spec 0020)
```

### Data store (HF bucket, not git)

**Data lives in the HF *bucket* `hadim/olatu`, NOT in git** (spec 0004; migrated from a dataset
repo 2026-06-30 — buckets are mutable/overwrite-in-place, and a *public* bucket's
`resolve/<key>` URLs are anonymous + CORS + range, so the webapp reads them with a plain
`fetch`). Non-versioned, so daily dated reel backups (14-day retention) are the only rollback.

- **Buoy data** nests under a **`buoys/` root** (spec 0009): `buoys/<campaign>/raw/*.csv`
  (archive + reel accumulator) + `buoys/<campaign>/data/…` (manifest/latest/recent.json,
  year/*.parquet, hourly/*.parquet per year, daily.parquet) + `buoys/<campaign>/backup/<UTC-date>/*_reel.csv`.
- **Tides** are a separate, port-keyed root (spec 0008): `tides/<port>/raw/extrema.csv`
  accumulator + `tides/<port>/data/tides.parquet` tier, shared across buoys (each buoy's
  manifest `tide` block names its nearest port).
- **Wind** is a separate, station-keyed root (spec 0012), each station a **buoy-style tiered
  dataset** (so it plots on the same axes as a buoy): `wind/<station>/raw/<station>_hist.csv`
  (one-shot hourly history) + `<station>_<YEAR>_live.csv` (forward-growing 6-min) → `data/`
  manifest/latest/recent JSON + year/hourly/daily parquet, built by `wind.build_station` (mirrors
  `build.py`). Shared across buoys (each buoy's manifest `wind` **pointer** names its station).
- The webapp fetches `…/buckets/hadim/olatu/resolve/buoys/<campaign>/data/…` (and
  `…/resolve/tides/<port>/data/…`) — public, CORS, range, **no `main` revision**. The **local**
  working mirror stays flat at `hfdata/<campaign>/{raw,data}`; only the bucket nests under
  `buoys/`. `hfdata/` and `webapp/public/data/` are gitignored.

## Commands

```bash
pixi run update                      # pull → feed → archive → tides → wind → build → upload to HF (the usual refresh; keyless OIDC in CI)
pixi run update -c 06403 -c 06402    # refresh several buoys (repeat -c; typer, not argparse nargs)
pixi run migrate copy                # one-shot: copy bucket <campaign>/ -> buoys/<campaign>/ (spec 0009)
pixi run migrate delete --yes        # after the deployed site reads buoys/, drop the old root prefixes
pixi run candhis -c 06403            # lower-level: grow the local reel from the CANDHIS API (gap-aware; prints its request count)
pixi run candhis --all --since 2021-01-01   # realtime history backfill, 1 request/buoy/year (--archive: the TD archive)
pixi run ingest                      # lower-level: build tiers from local raw (hfdata/06403/{raw,data})
pixi run wind --all --seed           # one-time: seed every station's wind history (2010→) to the bucket (spec 0012; keyless)
pixi run wind --live --all           # refresh the 6-min live wind layer (needs METEOFRANCE_API_KEY)
pixi run check                       # ruff format + lint
pixi run webapp                      # frontend dev server (reads data from HF; VITE_DATA_BASE_URL to override)
pixi run webapp-build                # static build for GitHub Pages
```

⚠️ **`pixi run` does NOT read `.env`.** The tide/wind steps then skip on a missing key and the
run still reports success, so a whole feature can silently stop updating (a missing
`CANDHIS_API_KEY` at least fails the run). Export first — `set -a && source .env && set +a && pixi run update …` — and check the
run's Tides/Wind tables say `refreshed`, not `no key`.

One-time seed of the bucket: `pixi run update --campaign 06403 --seed-src /Users/hadim/Data/olatu/06403`.

## Conventions & gotchas

- **Every change lands through a pull request, squash-merged** (since 2026-11-20). Never commit
  or push to `main`: a ruleset refuses it, for everyone — the owner lifts it in the repository
  settings in an emergency. Branch (`feat/…`, `fix/…`, `docs/…`, `ci/…`), then open a PR whose
  **title is the Conventional Commit**: `type(scope): description` (feat/fix/docs/refactor/chore/
  ci/build/perf/test; scope e.g. `webapp`, `ingest`, `ci`). The squash makes that title the one
  commit `main` gets and the PR body its message, so write both for the history, not for the
  review. `ci.yml` checks the title, typechecks + builds the webapp and runs ruff; all three are
  **required** — never path-filter them or rename a job without updating the ruleset, a required
  check that does not report blocks the PR forever. Merging a PR that touches `webapp/**` deploys
  to olatu.io on the spot; the data refresh is untouched (it never commits). **The owner decides
  each merge.** One thing the ruleset closes: `keepalive.yml`'s documented fallback (a dated empty
  commit to `main`) would now be refused — if it is ever needed, it has to go through a PR too.
- **English everywhere** (code, comments, specs, UI source strings); UI translated EN/FR/ES.
- **polars, not pandas.** TypeScript for the webapp. Pixel-perfect data-viz is the bar.
- **Timestamps are UTC**, rendered Europe/Paris. Don't use bare `new Date(value)`.
- **Sentinel `999.999`** (CANDHIS "no data") is nulled at ingest (threshold ≥ 999.99). Don't
  reintroduce it; don't blanket-clip directions (real 0–360°). Realtime **`TempMer` = 0.0** is a
  second "no data" (thousands of rows in the 2021–25 API backfill), nulled in
  `build.read_realtime` — the exact 0.0 only; the raw reel keeps it, like it keeps 999.999.
  A row that is the sentinel in **every** column (dead sensor, live transmitter) is dropped from
  the tiers by `build.drop_empty_readings`: "the last row" is read everywhere as "the last
  reading" (`span.end`, the CC stamp, the silence band), so a bare timestamp must never reach a
  tier. See the 2026-11-18 LEARNINGS entry.
- **43 archive columns are 100% empty for 06403** (QUALITE, NBSYS, S1–S4) → dropped.
- **Sea temperature exists only in the realtime feed** — never in the archive. The API serves
  realtime back to **2021-05/06** (backfilled, spec 0022), so history starts there and there is
  none before; handle missing-temp as a first-class UI state, not an empty chart.
- **CANDHIS comes from its API only (spec 0022; the HTML scraper was removed, §6).**
  `CANDHIS_API_KEY` (ingest-only; GitHub secret + `.env`) is **required**: there is no keyless
  feed, and a run without it fails after refreshing tides/wind (`--no-feed` builds without one).
  The key has a **daily request quota shared by CI and every local run** (150/day as granted,
  500–1000 asked; ~270/day at `*/15` has never drawn a 429) and no response says what is left.
  The API is called on `CANDHIS_API_INTERVAL_MIN` slots (repo variable, default 15 = every run;
  other runs are `feed: off-slot` and keep the reel); a 429 is remembered for the rest of the UTC
  day (`quota_spent_on` in `raw/candhis_api.json`) so later runs don't knock again, and reads as
  `feed: quota`, degraded like an outage. Every realtime row goes through `reel.merge_rows`, never
  a merge of its own. The live window is **gap-aware** (from the newest reading held, never less
  than 2 days), never "the last 48 h". An upstream silence is still a permanent realtime hole:
  CANDHIS republishes only ~2–3 days when it recovers (0022 §6.4); TD may bring the waves back
  later, never the sea temperature. `dateFin` is **exclusive**
  and "no data" is `success: true` + `nbLig 0` (the PDF says otherwise). The current year's
  `*_arch.csv` is refreshed daily from `getCampTD` (state `raw/candhis_api.json`), so it is **no
  longer immutable**: `pull` re-syncs it every run and `upload_archive` pushes it by name — never
  glob-sync `raw/*_arch.csv` up, or CI's cached copies can overwrite newer ones. See the
  2026-09-14 LEARNINGS entry.
- **Series has real gaps** (largest 50 days) → break the line, never interpolate across.
- **Parquet:** Snappy + `row_group_size≈1440` (multi-row-group, CI-asserted) so hyparquet range
  requests + column projection work.
- **GitHub Pages base path:** fetch webapp assets via `import.meta.env.BASE_URL`, never a leading
  `/`. **Data tiers are different** — fetch them via `dataBase(campaign)`
  (`webapp/src/lib/data.ts`) = `DATA_ROOT` + `buoys/<campaign>/data/` (the HF bucket resolve URL,
  no `main` revision), not BASE_URL. `VITE_DATA_BASE_URL` overrides the root.
- **Multi-buoy:** the buoy registry is `ingest/schema.py` `BUOYS` (Python) +
  `webapp/src/lib/buoys.ts` (frontend) — keep lat/lon in sync. Selected campaign is persisted
  (`olatu.campaign`) **and** deep-linked (`?buoy=<id>`, **persisted choice wins on load**; see
  spec 0005). Loaded tiers are tagged with their campaign so a switch never pairs the new buoy
  with the old manifest.
- **Realtime-only buoys:** a campaign with no `*_arch.csv` builds from the realtime reel alone
  (`build.read_archive` returns None, history accumulates forward). Drop archive CSVs into the
  campaign's `raw/` later to backfill (they coalesce) — this is how Cap Ferret went from
  realtime-only to full history from 2010.
- **Attribution is a licence term, not decoration (spec 0007 §1.7).** CANDHIS data is
  **Licence Ouverte / Etalab v2.0** ([conditions](https://candhis.cerema.fr/doc/01_Utilisation.fr.pdf),
  Cerema V1 2025-05-27) — that grant, which names redistribution and commercial use explicitly, is
  what makes the public HF bucket legitimate, *provided* every copy names the source **and the date
  the reused information was last updated**. So: the footer date comes from **`manifest.span.end`**,
  never `generated_at` (the refresh rebuilds every 30 min through an outage — a build-clock date
  would stamp today onto frozen data); and `manifest.source` (`schema.candhis_source`) must keep
  travelling with the tiers, because a webapp footer does not attribute a bucket. **`operator` and
  `partners` are different facts**: `operator` is who runs the *network* (Cerema), `partners` are the
  organisations behind *that campaign* — **06403 is Département 64, with no Cerema** — and the licence
  asks for the latter. Never re-collapse them, and don't put a `©` next to an open-licensed dataset.
- **Analytics/consent (spec 0011)** is consent-gated: `webapp/src/lib/analytics.ts` injects
  gtag (GA4 `G-XWQEVH6TD8`) **only after an explicit Accept** — never load a tracker before
  consent, and keep Consent Mode ad signals denied. The gtag shim pushes the raw `arguments`
  object; don't "clean it up" into a spread array (GA won't parse it). **Legal pages** are
  hash routes (`#/privacy` etc., `webapp/src/lib/route.ts`) — path routing would break the
  relative Vite `base`; keep new static pages on the hash router.
- **Never add an unbounded network call to `ingest/`.** Route every HF bucket call through
  `update._net(label, fn, …)` (watchdog + transport-fault retry) and give network work a
  `ui.watchdog`. A hang is worse than a crash here: the refresh cron is `concurrency:
  cancel-in-progress: false`, so one wedged run queues **every** later refresh behind it and
  the pipeline stops silently. Retry *transport* faults (reset/timeout), not just 5xx.
  See the 2026-07-13 LEARNINGS entry.
- **Tides (marée, spec 0008)** come from **api-maree.fr** — needs `API_MAREE_KEY` (env / GitHub
  secret, **ingest-only, never in the client**). Keyed by **port, not buoy**
  (`schema.TIDE_PORTS` + `resolve_tide_port`: each buoy → nearest curated port ≤ `TIDE_MAX_KM=40`,
  else no tide). Fetched from **`/tide-extrema`** — one request per port for the whole J±30 window,
  PM/BM **and** the coefficient; don't re-derive extrema or recompute the coefficient (spec §11).
  Runtime `webapp/src/lib/tides.ts` reconstructs the raised-cosine curve. **Marnage in metres is the
  primary metric** and the only input to the neap↔spring gauge; the **coefficient** (`c`, high-tide
  rows only, nullable) is a *secondary* readout — a Brest-referenced **national** index, identical at
  every French port, so it says nothing about the water *here*. Null `c` is normal (BM rows, and
  anything older than the API's rolling window — it can't be backfilled), so the webapp reads the
  tier **without a column projection**. A tide-tier schema change needs `pixi run update
  --force-tides`: the horizon gate only asks how far ahead the accumulator runs, so it would
  otherwise skip fetching for ~10 days. Predictions cover ~±30 days → older windows empty-state (like
  temp). Missing key/port is non-fatal (tide step skips). Valid site ids: 06403
  `saint-jean-de-luz`, 06402 `boucau-bayonne-biarritz`, 03302 `cap-ferret`. The **tide calendar**
  (spec 0008 §10, button beside the phase word) is pure UI over the already-loaded extrema — group
  days with `zonedDayIndex`/`groupTidesByDay` (the **buoy's zone**, never UTC: a 23:40 UTC tide is a
  next-day tide in Paris) and take the selectable bounds from the data, never from a ±N-day rule.
- **Wind (vent, spec 0012)** comes from **Météo-France**, keyed by **station**
  (`schema.WIND_STATIONS` + `resolve_wind_station`: each buoy → nearest station ≤
  `WIND_MAX_KM=25`, else no wind). Two layers: **hourly history** from the open bulk files
  (meteo.data.gouv.fr, Licence Ouverte, **no key**, 2010→) and **6-min live** from the DPObs API
  (**`METEOFRANCE_API_KEY`, ingest-only, `apikey` header, 100 req/min**). ⚠️ The DPObs 6-min
  feed's **units differ** from the bulk files — `t` Kelvin, `pmer` Pascal, gust is `raf10` —
  convert on ingest; and **don't swallow its 429s** (retry — see LEARNINGS). humidity/pressure
  are **nullable** (some stations drop them). Station ≠ offshore — the UI must name the station +
  distance, never "wind at the buoy". Non-fatal; `update()` scrapes the 6-min feed + rebuilds
  tiers every run, while the **hourly history is a one-shot seed** (`pixi run wind --seed`), never
  re-fetched — forward growth is 6-min only. ⚠️ **That 6-min window is gap-aware, never "the last
  N minutes" (spec 0012 §3.1).** DPObs serves ONE observation per call, so a fixed window makes
  every pipeline outage a *permanent* hole — CANDHIS republishes ~48 h and self-heals, DPObs does
  not, and that asymmetry cost a 6 h hole on 2026-09-02. `wind.live_targets` re-probes the 66-min
  tail **plus** any slot missing from the last 24 h, newest first, capped at 60/station/run (the
  cap is what keeps a long outage from wedging the cron; successive runs chew backwards). Never
  request past the measured ~96 h DPObs retention — that is the only place a hole is now
  permanent. `pixi run wind --backfill [HOURS] --all` lifts the cap for a manual repair.
- **Rain is an ACCUMULATION, not a state (spec 0018).** `precipitation_mm` is the only cumulative
  variable in the schema (`schema.WIND_ACCUM_VARS`) and it breaks every rule the others follow.
  It **sums** when down-sampling — `mean()` divided the daily rain by 24 (by ~240 in the 6-min era)
  and nothing surfaced it, because rain's normal value is 0. Both Météo-France feeds **end-stamp**
  a total (`RR1` at H covers `(H-1h, H]`, `rr_per` at T covers `(T-6min, T]`), so the bucket is
  `closed='right', label='left'` — that is what makes it exact for the hourly history *and* the
  6-min live layer at once. The native tier carries a **trailing-hour** total, computed **per layer
  before the hist/live coalesce** (a window spanning the seam double-counts an `RR1` with the 6-min
  readings inside it) — that is what keeps the seam flat and makes native == hourly at `:00`.
  Guard every accumulation aggregate against polars' `sum()`-of-nothing = `0.0`. Display unit is
  **tier-aware**: `mm/h` on native/hourly + Current Conditions, `mm/24h` on daily — never label a
  daily total `mm/h`. Adding another cumulative variable (`DRR1`, snow) means adding it to
  `WIND_ACCUM_VARS`, not to the mean path. See the 2026-08-24 LEARNINGS entry.
- **Wind webapp (spec 0013)** = the **Air realm** (amber `--c-wind`) opposite the buoy **Mer realm**
  (teal), one colour+glyph system across selection · current conditions · timeseries so "buoy vs
  station" reads at a glance. The **station picker** is the Land card's caption (and in the place sheet):
  default = the manifest `wind` pointer, override **persisted per buoy** (`olatu.station`). A station
  loads with the **same code path as a buoy** (`data.windBase(station)` + `loadWind*` +
  `loadWindParquetTier`); `App` threads it down race-tagged `{campaign, station}`. Current Conditions
  is two realm **cards**; the Land one closes on the **offshore/onshore** sentence (`lib/wind.ts` — station
  `wind_direction_deg` × buoy `peak_direction_deg`, swell-relative approx). Station timeseries share
  the buoy's x-axis with per-panel **hide/reorder** (persisted `olatu.charts.order` and `olatu.charts.hidden.v2`; four of the eleven are hidden by default, spec 0026). Keep the
  temp/direction disambiguation carried by **zone + glyph + colour**. **§6 revision (2026-07-25):**
  direction is now a **cardinal colour-code** (N teal·E blue·S gold·W pink) on **both** realms — so
  realm is carried by zone/bar/tag/values, *not* the direction hue; an on-plot **cursor bubble** per panel;
  humidity/pressure panels added;
  wind stations show as amber markers on the map; Météo-France is credited and the HF link was dropped.
- **Units (spec 0014)** are **display-only**: the stored tiers stay canonical (wind **m/s**, temp
  **°C**, pressure **hPa**). Convert at the **last moment** via `lib/units` (`useUnits` +
  `convertMeasure`/`formatKeyValue`/`keySuffix`, keyed by **column name**) — Current Conditions, chart
  panels + heading unit tags, hover readout. Default wind = **km/h**; the choice persists in
  `olatu.units`. Never mutate the stored data to change units; the °C→°F map is affine so it commutes
  with the chart smoothing. The **clock format** (Auto · 24 h · 12 h, spec 0014 §6) is a field of the
  same store: pass `units.clock` to `fmtTimeOfDay`/`fmtClock`/`fmtDateTime`/`fmtAxisTick` at every new
  call site. 24 h is `hourCycle: 'h23'`, **not** `hour12: false` (that renders midnight `24:00`).
- **One page, two layouts, one breakpoint (spec 0025).** From 768 px a single scroll; below, three
  tabs (`TabBar`, hash routes `#/charts` `#/tides`) under a sticky place line. `lib/usePhone.ts` is
  that breakpoint and equals Tailwind's `md`: don't introduce another. `TimeSeries` is mounted only
  once its tab has been opened, then kept under `hidden`; a hidden host measures 0, so anything that
  resizes a uPlot must skip that. A tab's scroll position is saved on the **click**, before `href="#"`
  scrolls the page. Settings (language, theme, units) and the place sheet hold what is set rarely;
  `Glossary` has no trigger, `App` must keep it mounted for `openGlossary()`.
- **The tide sits under Sea and Land (specs 0027, 0028)**, on both layouts: the owner tried it on top and
  moved it back. Its first words are the next TWO extrema (`NextTides`: hour + time left), from the whole
  list, never from the day drawn: today's curve ends at midnight, the next tide may not. Keep
  `TideSkeleton` the height of what it stands for, or the charts jump when the tide file lands.
- **Mobile is a layout mode, not a second UI (spec 0017).** Only the **page shell** pays for the
  screen edge on a phone (`px-3 sm:px-5`); cards/zones shrink their own padding instead of stacking
  a third inset, and a chart card's padding is **`--ts-pad`** (styles.css) because the day
  layers, the reorder drop line and the `.ts-band` gutter all position against it — never
  hard-code `1rem` there again. Chart controls **lose nothing** on a phone:
  ranges become one scrollable line and the rest is icons; smoothing, order and hidden panels are in
  the same settings panel at every width (spec 0026 §4). **Never size a
  uPlot from `host.clientWidth`** (it includes padding → plots overflow and the x-axis right edge is
  clipped): use the content width. **Never put `sr-only` on a `<table>`** — a table treats
  `width:1px` as a minimum, so it doesn't hide and it adds phantom horizontal scroll; wrap it.
  See the 2026-08-10 LEARNINGS entry.
- **Current Conditions is a REAL-TIME snapshot (spec 0015).** No trends, deltas, history or forecast
  on that card — a full 24 h sparkline + delta + range pass was built and rejected by the owner as
  too much information. It answers "what now"; the chart stack below answers "how did it get there".
  Two cards, **Sea** and **Land**, each a hero, a dial and a list (spec 0025 §4); the words on a card
  are its definition buttons (`Term`), so degrees, spread and gust direction live one tap away.
  **Freshness is per realm, never per card (spec 0015 §7)** — the stamp lives in each card's header
  (Mer reads the buoy tier, Air the station tier). The two feeds fail independently (CANDHIS froze
  on all three buoys at once on 2026-08-21 while Météo-France kept reporting), so never put a single
  buoy-fed stamp over both. A `stale`
  realm (> 6 h) is **dormant**, not merely desaturated (§8): it drops its realm identity — hatched
  sunken ground, dashed neutral border, hollow tag, no realm colour on the values — and its stamp gets
  **louder** (amber, alert glyph, the state in words). The values are never dimmed: they are the last
  thing the buoy reported and must stay readable (a `.65` dim put them at ~2.2:1 on light). **No synthesis
  without its sources (spec 0024)**: the shore verdict needs both realms reporting, steepness needs
  the buoy, otherwise they are absent, not grey; a dormant Sea zone has no dial. Staleness is
  derived from the DATA's timestamp, never from a pipeline flag. **One hour per zone, the hour of
  the measurement (spec 0015 §9)**: the badge says "Measured at 08:42", and every value is read
  through `lastValue(…, FRESH_MAX_MS)` — at most 2 h behind its zone's newest reading, else "—".
  Never read a card value with an unbounded `lastValue` (a buoy that loses one sensor then shows
  a 35 h-old direction under a fresh stamp); a value older than its zone's stamp prints its own
  hour (`LagStamp`), and Olatu's refresh time stays in the popover. **Cards are laid out by
  container query, never by viewport**: below 30rem of card the list is a row under the hero, above it
  is a column beside it. Type is in `cqw` within a `clamp` whose bounds come from the widest string
  ("102 km/h", "1 020 hPa"); re-tune them if a card gains a value. ⚠️ `cn()` is tailwind-merge: a
  `text-[…]` size **after** a `leading-*` class silently removes it, so put the leading last.
- **Never run `npm audit fix --force` in `webapp/`.** The remaining advisories all sit under
  `@vite-pwa/assets-generator` (whose latest still pins `sharp ^0.33.5`), so `--force` "fixes" them by
  **downgrading `vite-plugin-pwa` 1.3 -> 0.18.2**. They're patched instead via `overrides` in
  `package.json` (`sharp`, `brace-expansion`) — keep those; drop one only when upstream bumps.
- **Tiers are stale-while-revalidate, not fetch-on-load (spec 0019).** Every tier body is cached
  per URL in IndexedDB (`lib/cache.ts`) and painted **immediately** via the `onStale` callback of
  `lib/swr.ts`, while the network copy revalidates; a loader resolving **`null` means "unchanged,
  keep what you painted"**, never "no data" (the tide loader adds `undefined` = unchanged, `null` =
  no tides). Don't "simplify" that null away — re-setting identical data rebuilds every uPlot. Two
  orderings must be kept or the cache silently does nothing offline: **failing is faster than
  reading IndexedDB**, so grouped loads use `Promise.allSettled` (never `all`), and the flag that
  suppresses a late stale paint is set **only when a fresh copy actually replaces it** — never on a
  failure or an unchanged tier. Test the cache path with a *failing* backend, not a slow one. Every
  fetch registers with `lib/progress.ts`, which is what `DataStatus` renders: keep new tier loads
  going through `swr` so the rail/pill stay honest.
- **A cache moved the charts' mount into the past (spec 0019 §8).** `TimeSeries` seeds its x-window
  from **`TN`** (the latest reading) at mount — which now means "on data as old as your last visit".
  `TN` keeps moving after that (the 5-min manifest poll; the network copy replacing the cached
  paint), so **nothing may be seeded from it and then left alone**: the window slides forward, but
  ONLY when it was sitting on the latest reading (a window the user panned to stays put), and the
  in-memory per-year tile caches are dropped for the year(s) `TN` crossed — older years never grow.
  Drop either half and the axis reaches "now" over a line that stops where the last visit did.
  Matching rule one layer down: **"unchanged, keep what you have" may only be said to a caller that
  HAS it** — the stale parquet/tide parse is async while the hash compare is instant, so
  `loadParquetTierFrom`/`loadTidesForManifest` await the stale paint before returning the unchanged
  sentinel. See the 2026-08-27 LEARNINGS entry.
- **The chart x-axis is a CLOCK, not a feed (spec 0021).** Its right edge is `now`, always — pinning
  it to the buoy made a dead feed draw exactly like a live one and put four days of live wind past
  the clamp of every gesture. Four bounds, never conflated: `seaTN`/`airTN` (each realm's freshest
  reading — what the silence bands measure), **`dataTN` = max of the two** (per-year tile-cache
  invalidation; taking one realm froze the other's tiles), and **`TN` = max(now, dataTN)** (the x
  domain). Never key the cache to the clock, never key the axis to the data. A silent realm gets a
  hatched band from its last reading to the edge, keyed to `freshness()`'s own steps (texture at
  2 h, caption at 6 h) so the chart and the CC badges can't disagree; measured from the realm's
  freshest reading, **never from the plotted tier** (it would flicker as tiers swap under a zoom).
  Keep `nowSec` OUT of the render effect's deps (depend on the derived `seaSilentAt`/`airSilentAt`,
  which are stable) and out of the window-follow path: new **data** slides the window at once, the
  **clock** only past `edgeTol` — every slide destroys and re-creates all the uPlots. The window
  never rewinds itself; an empty one gets a notice + a one-tap jump.
- **Rebuilding the chart stack must not move the page.** `TimeSeries`'s render effect destroys every
  uPlot and re-appends the panels, so the host collapses and the browser clamps the scroll to the top.
  The cleanup **pins `host.style.minHeight`** before `destroy()`, and the rebuild releases it in a
  **`requestAnimationFrame`** (the panels aren't laid out in the same tick — releasing synchronously,
  or calling `scrollTo` there, is clamped away). Keep both halves if you touch that effect.
  See the 2026-07-25 LEARNINGS entry.
- **Never `preventDefault()` a one-finger `touchmove` on a chart (spec 0016).** That is what turned
  the ~1700px chart stack into a scroll trap on a phone. The plot hit area sets `touch-action: pan-y`
  so the BROWSER scrolls vertically; a JS axis-lock (8px) then claims only horizontal gestures. One
  finger horizontal = **scrub to read**, two fingers = pan/zoom — don't move pan back to one finger.
  The touch readout bar is **fixed to the viewport** (a heading is under your hand or a screen away) and is deliberately **not cleared on `touchend`**; the ✕ is the only way out, so
  keep it. It also carries the **core values** beside the stamp (spec 0017 §5). The same rule applies
  to the ribbon and any new hit area: `pan-y` + an axis-lock, never `touch-none`.
- **The charts are read at a TIME, never at an index (spec 0026 §3).** Every panel's cursor calls
  `renderCard(time)`, and `at(t)` looks the instant up in each source's own grid within `reach()`
  (45 min · 90 min · 36 h by tier), else "—". Going through the buoy's index printed three-day-old wind
  over a silent buoy. Headings, on-plot bubbles and uPlot's dots (`dataIdx`) all take that one lookup,
  never uPlot's own nearest point, which has no limit. A "buoy panels only" guard is the old "hovering isn't synced" report. The
  values live in each panel's **heading** (`slots`), kept at their size when empty so nothing reflows;
  at rest they show only what is true *now* (window at the clock, native tier, source not silent).
- **Chart cards (spec 0026 §2)** are runs of neighbouring panels of one `groupOf` (sea · tide · air),
  made by `makeCard`; each has its own axis (last panel), day layer and "now" layer. `glued` panels are
  the arrow row of the unit above and have no heading, no band and no place in the stores.
- **Reorder is Pointer Events, never HTML5 drag-and-drop** (spec 0013 §7) — `draggable` does nothing on
  touch. The one control is the per-panel **`.ts-band`** in the card's left gutter: pointer drag *and*
  the accessible/keyboard control (`role=button`, `tabindex`, ↑/↓, re-focused after the rebuild via
  `focusBandRef`). Only the hovered `.ts-unit` lights its band — don't light the whole stack.
- **An external outage is not a bug (spec 0020).** The refresh reads four services we don't
  own, and each of their multi-hour outages used to cost a red run + a notification every
  30 min. `ingest/outage.py`'s `Outage` marks a failure as *theirs*; `update` exits **75**
  (`EX_TEMPFAIL`) when every failure in a run was one, and `.github/scripts/outage-gate.sh`
  keeps the run green until the outage passes `OUTAGE_GRACE_HOURS` (repo variable, default 6;
  `grace_hours` dispatch input for one run; 0 = the old behaviour) — the same number is the
  **re-alarm interval**, so a day-long outage goes red once per window, not every 30 min.
  ⚠️ **Raise `Outage` only
  where the other side is provably at fault** — a transport fault, a timeout, a 5xx/408/429, an
  upstream error page. A 4xx, a changed payload, a renamed column is OURS and must stay red now:
  a wrong grace costs six hours of unnoticed breakage. Test a borderline symptom by what the
  benign reading costs when wrong (spec 0020 §5 walks through one): the grace delays an alarm and
  never cancels it.
  ⚠️ Misclassifying **costs data, not just noise**: a hard `reel.FeedError` abandons the campaign
  before tides/wind/build/upload, so it freezes every *other* source too. The gate's clock is the **marker step**
  `Data refreshed`, never the run conclusion — a held run is green by design, so that clock
  would reset itself every 30 min and never fire (keep the step name and `REFRESH_MARKER` in
  sync). A CANDHIS outage now **degrades** a buoy (`feed: unavailable`, last-good reel kept)
  instead of aborting it before tides/wind/build/upload.
- **Two things keep the refresh cron running that look removable (spec 0020 §6).**
  `keepalive.yml` re-enables it weekly: the refresh never commits, so GitHub's 60-day
  no-activity rule would otherwise disable it, and a "will be disabled soon" email means the
  keepalive is not working. The cached pixi binary in `refresh-data.yml` keeps the run off
  GitHub's release CDN, whose 504s fail the run before the outage gate can hold it. Setting
  `pixi-version`/`pixi-url`/`pixi-bin-path` on `setup-pixi`, or dropping `post-cleanup: false`,
  silently brings that download back.
- **Steepness (cambrure, spec 0023) is derived in the browser, never stored.** `lib/steepness.ts`
  `withSteepness` adds `wave_steepness_pct` = H1/3 ÷ (1.56 × Th1/3²) to whichever tier is plotted;
  don't add it to the ingest or to `DETAIL_COLUMNS`. Deep-water wavelength **on purpose** (a
  property of the swell, comparable between buoys), and it is **not** CANDHIS's
  `significant_steepness` (archive-only, per-wave, ~2.5× larger). The class names
  (`STEEPNESS_CLASSES`: very long swell → wind sea) describe the **swell, never the surface** — the
  number is blind to local chop on a long swell, so no "clean"/"propre" there. Thresholds are
  provisional; it is not a surf score and must not be fused with the wind into one. The panel's
  y-domain is **fixed 0–3 %** (bands are read by position — don't autoscale it) and its ink is
  **neutral** (`--c-steep`): the palette has no ninth hue that stays apart from its neighbours. On
  **Current Conditions** it is a reading in the header row beside the shore verdict, never a fifth
  tile; the whole pill opens the scale (`SteepnessScale`, the one component the glossary uses too —
  keep the note a table and short lists, not paragraphs): computed from the values the tiles print,
  only when height and period come from the **same** reading, and **never smoothed** (a median
  would disagree with the tiles and with the chart's last point — the number sits beside the word
  so a borderline reading reads as borderline). Panel order is reconciled against **all** panels of
  both realms (`reconcileOrder`), never the ones available at mount — that dropped the Air ids from
  the store on every load.
- **Chart gap-breaks:** `TimeSeries.gapAware` must estimate the sampling cadence **causally (an EWMA of
  the normal deltas)**, never the global-minimum delta — a **mixed-cadence** source (the current-year
  wind file = a 6-min live tail on an hourly history) otherwise flags every hourly step as a gap and
  shatters the line into invisible dots. See the 2026-07-25 LEARNINGS entry.

## Status

Shipped and live at **olatu.io** — foundation → PWA → analytics/legal → wind ingest → wind in the
webapp → units/settings + wind-UX polish → Current Conditions density → touch charts → mobile layout
→ rain accumulation → instant load from the local tier cache → CI outage tolerance → chart axis on the clock
→ CANDHIS through its API only, with sea-temperature history from 2021 → wave steepness, on the
charts and in Current Conditions → a silent buoy makes no claims → two cards and phone tabs → charts in three cards → the next tide first, then under Sea and Land (specs 0001–0028). The full feature-by-feature history is in
**[docs/HISTORY.md](docs/HISTORY.md)**; the spec index + statuses are in [specs/README.md](specs/README.md).

**Open owner TODO:** CI is **keyless again** since 2026-09-04 — the bucket's trusted publisher
was recreated, the `/oauth/token` exchange now lands on the first attempt (~2 s), and the
`HF_TOKEN` repo secret was **deleted** (both a `-f keyless=true` and a plain dispatch logged
`auth OIDC` + a green upload). `update.resolve_token` still reads an `HF_TOKEN` env var *before*
OIDC, so **re-adding the secret is the one-step escape hatch** if HF breaks again — that is how
the 2026-09-02 → 09-03 outage was ridden out (**[hub-docs#2757](https://github.com/huggingface/hub-docs/issues/2757)**),
and it needs no code change. ⚠️ **Check the publisher's claims**: it was recreated with
`repository == hadim/olatu` **only** (the `workflow_ref` prefix claim
`hadim/olatu/.github/workflows/refresh-data.yml@` couldn't be added while that endpoint was
500ing), so until it is narrowed *any* workflow in the repo can mint a bucket-scoped token.
Also **revoke the now-unused fine-grained token `olatu-gh-ci`** on huggingface.co/settings/tokens.
`API_MAREE_KEY`, `METEOFRANCE_API_KEY` and `CANDHIS_API_KEY` are set. **CANDHIS quota:** the owner
asked Cerema (2026-09-14) to raise the key's 150 requests/day to 500–1000; meanwhile the API is
called on every `*/15` run (~270/day, no 429 so far). There is no fallback feed any more: if the
quota starts to bind (`feed: quota`, a red run six hours into it), set the repo variable
`CANDHIS_API_INTERVAL_MIN=60`. **Next per roadmap:** settle the steepness thresholds and words against the
webcams (provisional, spec 0023 §3); a combined air+sea temperature chart panel + the
map buoy↔station pairing **line** (station markers already shipped, spec 0013 §6), side-by-side buoy
comparison, per-locale glossary JSON.
