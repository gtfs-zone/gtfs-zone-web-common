#!/usr/bin/env tsx
/**
 * Reads the colours of the areas under the marks from the basemap styles in
 * fixtures/basemap/, for tests/marks-contrast.test.ts.
 *
 * Run with: pnpm fixtures:grounds (after pnpm fixtures:basemap)
 *
 * Writes fixtures/basemap-grounds.json.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES_DIR } from './checksums';

/** Where the marks of a station are seen. */
const ZOOM = 16;

/** Layers that cover an area or a road; the thin edges of roads are none. */
const AREAS: Record<string, readonly string[]> = {
  park: ['park', 'landuse_park'],
  water: ['water'],
  wood: ['landcover_wood'],
  building: ['building'],
  'minor road': ['highway_minor'],
  'major road': ['highway_major_inner'],
};

/** Colours of a theme's `--color-primary`, which marks what is selected. */
const ACCENTS = {
  light: '#422ad5',
  dark: '#605dff',
  cupcake: '#44ebd3',
  night: '#3abdf7',
};

type Paint = Record<string, unknown>;
interface Layer {
  id: string;
  type: string;
  minzoom?: number;
  maxzoom?: number;
  paint?: Paint;
}

/** `[r, g, b, a]` of the colours that the two styles use. */
function parseColor(color: string): [number, number, number, number] {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (short || long) {
    const [r, g, b] = (short ?? long)!
      .slice(1)
      .map((part) => parseInt(short ? part + part : part, 16));
    return [r, g, b, 1];
  }
  const call = /^(rgb|hsl)a?\(([^)]+)\)$/.exec(color.replace(/\s/g, ''));
  if (!call) {
    throw new Error(`Cannot read the color ${color}`);
  }
  const [x, y, z, a = 1] = call[2].split(',').map(parseFloat);
  if (call[1] === 'rgb') {
    return [x, y, z, a];
  }
  const [s, l] = [y / 100, z / 100];
  const channel = (n: number) => {
    const k = (n + x / 30) % 12;
    const c = s * Math.min(l, 1 - l);
    return 255 * (l - c * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [channel(0), channel(8), channel(4), a];
}

/** A number at ZOOM; a curve between two stops is taken as straight. */
function numberAt(value: unknown): number {
  if (typeof value === 'number') {
    return value;
  }
  if (!Array.isArray(value) || value[0] !== 'interpolate') {
    return 1;
  }
  const stops = value.slice(3) as number[];
  for (let i = 0; i + 3 < stops.length; i += 2) {
    const [z0, a, z1, b] = stops.slice(i, i + 4);
    if (ZOOM <= z1) {
      return a + (Math.max(0, ZOOM - z0) / (z1 - z0)) * (b - a);
    }
  }
  return stops[stops.length - 1];
}

function areasOf(flavor: 'light' | 'dark'): Record<string, string> {
  const path = join(FIXTURES_DIR, 'basemap', `style-${flavor}.json`);
  const { layers } = JSON.parse(readFileSync(path, 'utf-8')) as {
    layers: Layer[];
  };
  const background = layers.find(({ type }) => type === 'background');
  const land = parseColor(background?.paint?.['background-color'] as string);
  const hex = (color: number[]) =>
    `#${color
      .slice(0, 3)
      .map((v) => Math.round(v).toString(16).padStart(2, '0'))
      .join('')}`;
  const areas: Record<string, string> = { land: hex(land) };
  for (const [name, ids] of Object.entries(AREAS)) {
    const layer = layers.find(({ id }) => ids.includes(id));
    if (!layer) {
      throw new Error(`${flavor} has none of the layers ${ids.join(', ')}`);
    }
    const { type, minzoom = 0, maxzoom = 24, paint = {} } = layer;
    if (ZOOM < minzoom || ZOOM >= maxzoom) {
      continue;
    }
    const color = parseColor(paint[`${type}-color`] as string);
    const opacity = color[3] * numberAt(paint[`${type}-opacity`]);
    areas[name] = hex(
      land.map((under, i) => color[i] * opacity + under * (1 - opacity))
    );
  }
  return areas;
}

const out = join(FIXTURES_DIR, 'basemap-grounds.json');
const grounds = { light: areasOf('light'), dark: areasOf('dark') };
writeFileSync(
  out,
  `${JSON.stringify({ grounds, accents: ACCENTS }, null, 2)}\n`
);
console.log(`[basemap-grounds] ${out}`);
