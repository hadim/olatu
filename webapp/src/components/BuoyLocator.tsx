// The map-based buoy picker (spec 0005 §5.2): a small interactive map showing every buoy as a
// named marker, the active one highlighted; click another to switch.
//
// MapLibre (~200 KB) is dynamic-imported inside the effect so it code-splits and loads
// AFTER first paint, behind a themed placeholder — the banner-first paint is never
// taxed (spec 0001 §7.3). It lives in the place sheet (spec 0025 §3), beside the list of buoys that
// does the same job for a keyboard or a screen reader.

import { useEffect, useRef } from 'react';
import type { Map as MlMap, Marker as MlMarker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { useTheme } from '../lib/theme';
import { useLocale } from '@/lib/i18n';
import { m } from '@/paraglide/messages';
import { BUOYS } from '../lib/buoys';
import { STATIONS } from '../lib/stations';

// Basemap: Esri Canvas (keyless raster). We were on CARTO's keyless tiles until they began
// stamping "API KEY REQUIRED" diagonally across every one — the tile still returned HTTP 200
// with a valid PNG, so nothing failed loudly, the watermark simply appeared.
//
// Raster on purpose. The keyless world has moved to vector (OpenFreeMap, VersaTiles), and
// OpenFreeMap's styles work perfectly in a bare page — but inside THIS app MapLibre resolves
// the style, the TileJSON and the sprite, paints the background, and then requests no tiles
// at all, from either the vector or the raster source in that same style, with zero console
// errors. Unresolved (suspect: the MapLibre worker not loading under our Vite build). Until
// that is understood, stay on the raster path that has always worked here.
//
// Esri splits base from labels, so this is two layers: a "Base" (land/water only) with a
// "Reference" (place names, road labels) on top. Note the tile path is {z}/{y}/{x} — row
// before column — not the {z}/{x}/{y} every other provider uses.
function rasterStyle(theme: string): unknown {
  const variant = theme === 'dark' ? 'Dark' : 'Light';
  const esri = (service: string) =>
    `https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_${variant}_Gray_${service}/MapServer/tile/{z}/{y}/{x}`;
  const attribution = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, © Esri';
  return {
    version: 8,
    sources: {
      base: { type: 'raster', tiles: [esri('Base')], tileSize: 256, maxzoom: 16, attribution },
      labels: { type: 'raster', tiles: [esri('Reference')], tileSize: 256, maxzoom: 16 },
    },
    layers: [
      { id: 'base', type: 'raster', source: 'base' },
      { id: 'labels', type: 'raster', source: 'labels' },
    ],
  };
}

/** Room a buoy's label takes around its dot, in px: half its height plus a station's, and its width. */
const LABEL_CLEARANCE = 20;
const LABEL_WIDTH = 150;

export default function BuoyLocator({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (campaign: string) => void;
}) {
  const { theme } = useTheme();
  useLocale();
  const mapEl = useRef<HTMLDivElement>(null);
  const markers = useRef<Record<string, HTMLButtonElement>>({});
  // Keep the latest onSelect/selected for the (theme-scoped) marker click handlers
  // without forcing a full map rebuild when only the selection changes.
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // Build the map once per theme (raster tiles differ dark/light), add a marker per buoy.
  useEffect(() => {
    let map: MlMap | undefined;
    const created: MlMarker[] = [];
    let cancelled = false;
    let foldCredits: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      const maplibre = await import('maplibre-gl');
      if (cancelled || !mapEl.current) return;
      // MapLibre derives its worker's URL from its own file name, which bundling changes, so the
      // default one is a 404 in a build. Point it at the copy Vite emits.
      maplibre.setWorkerUrl(maplibreWorkerUrl);
      // Open on all the buoys: the map is there to choose between them, and the one you are on is
      // already named above it.
      const lons = BUOYS.map((b) => b.lon);
      const lats = BUOYS.map((b) => b.lat);
      map = new maplibre.Map({
        container: mapEl.current,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        style: rasterStyle(theme) as any,
        bounds: [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
        fitBoundsOptions: { padding: { top: 24, bottom: 60, left: 40, right: 40 } },
        attributionControl: { compact: true },
        dragRotate: false,
        pitchWithRotate: false,
      });
      // The credits open in full, then fold into their button: unfolded they cover the south coast.
      const credits = mapEl.current.querySelector('.maplibregl-ctrl-attrib');
      foldCredits = setTimeout(() => credits?.classList.remove('maplibregl-compact-show'), 5000);
      // Explore-able: scroll-wheel zoom + on-map +/- controls, no rotation.
      map.touchZoomRotate.disableRotation();
      map.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');

      // Wind/air stations (spec 0013 rev): amber reference markers so you can see where each buoy's
      // paired station sits on land relative to the offshore buoy. Non-interactive — the station
      // picker lives on the Land card; here they're purely for spatial context. Added first, so a
      // buoy's label always sits on top.
      const stationMarkers: { lngLat: [number, number]; marker: MlMarker }[] = [];
      for (const s of STATIONS) {
        const el = document.createElement('div');
        el.className = 'locator-station';
        el.title = s.label; // static registry value (stations.ts), not user input
        const dot = document.createElement('span');
        dot.className = 'locator-station-dot';
        const name = document.createElement('span');
        name.className = 'locator-station-name';
        name.textContent = s.label;
        el.append(dot, name);
        const lngLat: [number, number] = [s.lon, s.lat];
        const marker = new maplibre.Marker({ element: el, anchor: 'center' }).setLngLat(lngLat).addTo(map);
        created.push(marker);
        stationMarkers.push({ lngLat, marker });
      }

      markers.current = {};
      for (const b of BUOYS) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'locator-marker';
        el.setAttribute('aria-label', b.name);
        const dot = document.createElement('span');
        dot.className = 'locator-dot';
        const name = document.createElement('span');
        name.className = 'locator-name';
        name.textContent = b.name; // static registry value (buoys.ts), not user input
        // The label sits on the seaward side, so the dot marks the buoy and nothing covers the coast.
        el.append(name, dot);
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          onSelectRef.current(b.campaign_id);
        });
        markers.current[b.campaign_id] = el;
        created.push(new maplibre.Marker({ element: el, anchor: 'right', offset: [11, 0] }).setLngLat([b.lon, b.lat]).addTo(map));
      }
      // Zoomed out, Socoa sits under its own buoy's label: hang a covered station just below it, and
      // put it back in its exact place as soon as the zoom separates the two.
      const uncover = () => {
        if (!map) return;
        for (const s of stationMarkers) {
          const p = map.project(s.lngLat);
          const over = BUOYS.map((b) => map!.project([b.lon, b.lat])).find(
            (q) => Math.abs(q.y - p.y) < LABEL_CLEARANCE && p.x < q.x + LABEL_CLEARANCE && p.x > q.x - LABEL_WIDTH,
          );
          s.marker.setOffset([0, over ? over.y + LABEL_CLEARANCE - p.y : 0]);
        }
      };
      uncover();
      map.on('zoom', uncover);
      map.on('resize', uncover);
      // initial active state
      for (const b of BUOYS) markers.current[b.campaign_id]?.classList.toggle('locator-marker--active', b.campaign_id === selected);
    })();
    return () => {
      cancelled = true;
      clearTimeout(foldCredits);
      for (const m of created) m.remove();
      map?.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  // Reflect selection changes without rebuilding the map, which already shows every buoy.
  useEffect(() => {
    for (const b of BUOYS) markers.current[b.campaign_id]?.classList.toggle('locator-marker--active', b.campaign_id === selected);
  }, [selected]);

  return (
    <div
      className="relative h-[24rem] w-full overflow-hidden rounded-2xl border border-line bg-surface-2"
      ref={mapEl}
      aria-label={m.picker_map_label()}
      role="group"
    />
  );
}
