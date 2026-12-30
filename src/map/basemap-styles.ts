/**
 * Basemap style configurations for MapLibre GL
 */

import { SATELLITE_BRIGHTNESS } from '../marks/tokens';

/**
 * The deepest zoom the apps' maps allow. Past a source's `maxzoom` MapLibre
 * overzooms its last real tile, so no basemap runs out of imagery before this.
 */
export const MAP_MAX_ZOOM = 20;

/** A MapLibre style spec, or the URL MapLibre fetches one from. */
export type BasemapStyleSource = Record<string, unknown> | string;

export interface BasemapStyle {
  id: string;
  name: string;
  icon: string;
  style: BasemapStyleSource;
  /** Used in place of `style` while the page is in a dark theme. */
  darkStyle?: BasemapStyleSource;
}

const OPENFREEMAP_LIGHT = 'https://tiles.openfreemap.org/styles/positron';
const OPENFREEMAP_DARK = 'https://tiles.openfreemap.org/styles/dark';

/** The basemap a map starts on: OpenFreeMap in the page's theme. */
export const DEFAULT_BASEMAP = 'auto';

export const basemapStyles: BasemapStyle[] = [
  {
    id: 'auto',
    name: 'Auto',
    icon: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-6 h-6">
      <circle cx="12" cy="12" r="8.25" />
      <path fill="currentColor" d="M12 3.75a8.25 8.25 0 0 1 0 16.5z" />
    </svg>`,
    style: OPENFREEMAP_LIGHT,
    darkStyle: OPENFREEMAP_DARK,
  },
  {
    id: 'light',
    name: 'Light',
    icon: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-6 h-6">
      <path stroke-linecap="round" stroke-linejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
    </svg>`,
    style: OPENFREEMAP_LIGHT,
  },
  {
    id: 'dark',
    name: 'Dark',
    icon: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-6 h-6">
      <path stroke-linecap="round" stroke-linejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" />
    </svg>`,
    style: OPENFREEMAP_DARK,
  },
  {
    id: 'standard',
    name: 'Standard',
    icon: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-6 h-6">
      <path stroke-linecap="round" stroke-linejoin="round" d="M9 6.75V15m6-6v8.25m.503 3.498l4.875-2.437c.381-.19.622-.58.622-1.006V4.82c0-.836-.88-1.38-1.628-1.006l-3.869 1.934c-.317.159-.69.159-1.006 0L9.503 3.252a1.125 1.125 0 00-1.006 0L3.622 5.689C3.24 5.88 3 6.27 3 6.695V19.18c0 .836.88 1.38 1.628 1.006l3.869-1.934c.317-.159.69-.159 1.006 0l4.994 2.497c.317.158.69.158 1.006 0z" />
    </svg>`,
    style: {
      version: 8,
      sources: {
        osm: {
          type: 'raster',
          tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
          maxzoom: 19,
          attribution: '© OpenStreetMap contributors',
        },
      },
      layers: [
        {
          id: 'osm',
          type: 'raster',
          source: 'osm',
        },
      ],
    },
  },
  {
    id: 'satellite',
    name: 'Satellite',
    icon: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-6 h-6">
      <path stroke-linecap="round" stroke-linejoin="round" d="M12 3 7 10h3.5L6 17h5v4h2v-4h5l-4.5-7H17L12 3z" />
    </svg>`,
    style: {
      version: 8,
      sources: {
        satellite: {
          type: 'raster',
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 18,
          attribution: '© Esri',
        },
      },
      layers: [
        {
          id: 'satellite',
          type: 'raster',
          source: 'satellite',
          paint: { 'raster-brightness-max': SATELLITE_BRIGHTNESS },
        },
      ],
    },
  },
  {
    id: 'topo',
    name: 'Topographic',
    icon: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-6 h-6">
      <path stroke-linecap="round" stroke-linejoin="round" d="M8.25 21v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21m0 0h4.5V3.545M12.75 21h7.5V10.75M2.25 21h1.5m18 0h-18M2.25 9l4.5-1.636M18.75 3l-1.5.545m0 6.205l3 1m1.5.5l-1.5-.5M6.75 7.364V3h-3v18m3-13.636l10.5-3.819" />
    </svg>`,
    style: {
      version: 8,
      sources: {
        topo: {
          type: 'raster',
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 18,
          attribution: '© Esri',
        },
      },
      layers: [
        {
          id: 'topo',
          type: 'raster',
          source: 'topo',
        },
      ],
    },
  },
];

/**
 * Global a Playwright run sets to a MapLibre style (`testing/basemap-fixture.js`
 * holds the same name); every basemap id then returns that style.
 */
const BASEMAP_OVERRIDE_GLOBAL = '__GTFS_ZONE_BASEMAP_OVERRIDE__';

function basemapOverride(): Record<string, unknown> | undefined {
  return (globalThis as Record<string, unknown>)[BASEMAP_OVERRIDE_GLOBAL] as
    Record<string, unknown> | undefined;
}

export function getBasemapStyle(id: string): BasemapStyle | undefined {
  const found = basemapStyles.find((style) => style.id === id);
  const override = basemapOverride();
  if (found && override) {
    console.log(`[basemap] ${id} replaced by the test override style`);
    return { ...found, style: override, darkStyle: undefined };
  }
  return found;
}

/** The style `basemap` shows in the given theme. */
export function basemapStyleSource(
  basemap: BasemapStyle,
  dark: boolean
): BasemapStyleSource {
  return dark && basemap.darkStyle ? basemap.darkStyle : basemap.style;
}
