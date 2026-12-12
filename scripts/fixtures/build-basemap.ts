#!/usr/bin/env tsx
/**
 * Builds the local basemap fixture: OpenFreeMap vector tiles around the MBTA
 * demo feed, its positron (light) and dark styles, and the glyphs and sprites
 * they use.
 *
 * Run with: pnpm fixtures:basemap
 *
 * Needs the `pmtiles` CLI (go-pmtiles) on PATH. Writes fixtures/basemap/.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { BASEMAP_HOST } from '../../src/testing/basemap-fixture.js';
import { FIXTURES_DIR } from './checksums';

const OPENFREEMAP = 'https://tiles.openfreemap.org';
// The light and dark styles of the apps' Auto basemap (map/basemap-styles.ts)
const STYLES = { light: 'positron', dark: 'dark' } as const;
// The OpenMapTiles source every OpenFreeMap style draws from
const VECTOR_SOURCE = 'openmaptiles';
const ATTRIBUTION = '© OpenMapTiles © OpenStreetMap contributors';

// Covers every stop in the MBTA demo feed with a margin: west, south, east, north
const BBOX = [-71.9, 41.55, -70.55, 42.85] as const;
const MAX_ZOOM = 10;

// Basic Latin, Latin-1, Latin Extended, general punctuation
const GLYPH_RANGES = ['0-255', '256-511', '8192-8447'];

const OUT_DIR = join(FIXTURES_DIR, 'basemap');

type Flavor = keyof typeof STYLES;
type Style = {
  sources: Record<string, unknown>;
  layers: { source?: string; layout?: Record<string, unknown> }[];
  sprite: string;
  [key: string]: unknown;
};

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`${url}: ${res.status} ${res.statusText}`);
  }
  return res;
}

async function download(url: string, path: string): Promise<void> {
  const res = await fetchOk(url);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.from(await res.arrayBuffer()));
  console.log(`[basemap] ${path}`);
}

/** The x and y range of the tiles covering BBOX at zoom `z`. */
function tileRange(z: number): { x: [number, number]; y: [number, number] } {
  const n = 2 ** z;
  const tx = (lon: number) => Math.floor(((lon + 180) / 360) * n);
  const ty = (lat: number) => {
    const rad = (lat * Math.PI) / 180;
    return Math.floor(
      ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n
    );
  };
  const [west, south, east, north] = BBOX;
  return { x: [tx(west), tx(east)], y: [ty(north), ty(south)] };
}

/**
 * Download the vector tiles covering BBOX up to MAX_ZOOM into an MBTiles
 * database, then convert it to `out` with the pmtiles CLI.
 */
async function buildTiles(out: string): Promise<void> {
  const tilejson = (await (await fetchOk(`${OPENFREEMAP}/planet`)).json()) as {
    tiles: string[];
    vector_layers: unknown[];
  };
  const template = tilejson.tiles[0];

  const work = mkdtempSync(join(tmpdir(), 'basemap-'));
  const mbtiles = join(work, 'boston.mbtiles');
  const db = new DatabaseSync(mbtiles);
  db.exec(`
    CREATE TABLE metadata (name TEXT, value TEXT);
    CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);
  `);
  const meta = db.prepare('INSERT INTO metadata VALUES (?, ?)');
  for (const [name, value] of Object.entries({
    name: 'boston',
    format: 'pbf',
    minzoom: '0',
    maxzoom: String(MAX_ZOOM),
    bounds: BBOX.join(','),
    attribution: ATTRIBUTION,
    json: JSON.stringify({ vector_layers: tilejson.vector_layers }),
  })) {
    meta.run(name, value);
  }

  const insert = db.prepare('INSERT INTO tiles VALUES (?, ?, ?, ?)');
  let count = 0;
  for (let z = 0; z <= MAX_ZOOM; z++) {
    const { x, y } = tileRange(z);
    for (let tx = x[0]; tx <= x[1]; tx++) {
      for (let ty = y[0]; ty <= y[1]; ty++) {
        const url = template
          .replace('{z}', String(z))
          .replace('{x}', String(tx))
          .replace('{y}', String(ty));
        const data = Buffer.from(await (await fetchOk(url)).arrayBuffer());
        // MBTiles rows count from the south (TMS) and hold gzipped tiles
        insert.run(z, tx, 2 ** z - 1 - ty, gzipSync(data));
        count++;
      }
    }
  }
  db.close();
  console.log(`[basemap] ${count} tiles from ${template}`);

  execFileSync('pmtiles', ['convert', mbtiles, out], { stdio: 'inherit' });
  rmSync(work, { recursive: true, force: true });
}

/**
 * The style with its tiles, glyphs and sprite on BASEMAP_HOST, and without
 * the sources no layer draws from.
 */
function fixtureStyle(style: Style): Style {
  const used = new Set(style.layers.map((layer) => layer.source));
  const sources: Style['sources'] = {};
  for (const id of Object.keys(style.sources)) {
    if (!used.has(id)) {
      continue;
    }
    if (id !== VECTOR_SOURCE) {
      throw new Error(`[basemap] a style draws from ${id}`);
    }
    sources[id] = {
      type: 'vector',
      tiles: [`${BASEMAP_HOST}/tiles/{z}/{x}/{y}.mvt`],
      maxzoom: MAX_ZOOM,
      attribution: ATTRIBUTION,
    };
  }
  return {
    ...style,
    sources,
    glyphs: `${BASEMAP_HOST}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${BASEMAP_HOST}/sprites/ofm`,
  };
}

/** Every font a style's labels ask for. */
function fontsOf(style: Style): string[] {
  const fonts = style.layers.flatMap(
    (layer) => (layer.layout?.['text-font'] as unknown[] | undefined) ?? []
  );
  return fonts.map((font) => {
    if (typeof font !== 'string') {
      throw new Error(`[basemap] text-font is an expression: ${font}`);
    }
    return font;
  });
}

async function main(): Promise<void> {
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });

  await buildTiles(join(OUT_DIR, 'boston.pmtiles'));

  const fonts = new Set<string>();
  const sprites = new Set<string>();
  for (const flavor of Object.keys(STYLES) as Flavor[]) {
    const style = (await (
      await fetchOk(`${OPENFREEMAP}/styles/${STYLES[flavor]}`)
    ).json()) as Style;
    sprites.add(style.sprite);
    fontsOf(style).forEach((font) => fonts.add(font));
    writeFileSync(
      join(OUT_DIR, `style-${flavor}.json`),
      JSON.stringify(fixtureStyle(style), null, 2) + '\n'
    );
  }
  if (sprites.size !== 1) {
    throw new Error(`[basemap] the styles use ${sprites.size} sprites`);
  }

  const [sprite] = sprites;
  for (const suffix of ['', '@2x']) {
    for (const ext of ['json', 'png']) {
      await download(
        `${sprite}${suffix}.${ext}`,
        join(OUT_DIR, 'sprites', `ofm${suffix}.${ext}`)
      );
    }
  }

  for (const font of fonts) {
    for (const range of GLYPH_RANGES) {
      await download(
        `${OPENFREEMAP}/fonts/${encodeURIComponent(font)}/${range}.pbf`,
        join(OUT_DIR, 'fonts', font, `${range}.pbf`)
      );
    }
  }
}

main().catch((error) => {
  console.error('[basemap] Failed:', error);
  process.exit(1);
});
