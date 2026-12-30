/**
 * Every shape within reach of a place is in one of the cells that are asked for;
 * a cell that no region lists is not asked for, one that is listed and does not load
 * is a failure and never "nothing", and nothing is loaded twice (README, "OSM shapes";
 * ADR 0008 of gtfs-zone-stations).
 */

import { expect, test } from 'vitest';
import {
  cellsAround,
  OsmCells,
  SHAPE_METRES,
} from '../src/gtfs/station/osm-cells';

const BASE = 'https://data.example/stations/';
const CREDIT = {
  schemaVersion: 1,
  license: { urls: [], spdxIds: ['ODbL-1.0'], flags: {} },
  attribution: '\u00a9 OpenStreetMap contributors',
};

const features = (...ids: string[]) =>
  ids.map((id) => ({
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: [13.01, 52.01] },
    properties: { entrance: 'yes' },
  }));

/** Serves the files, and notes what is asked for; a number is a status. */
function serverOf(files: Record<string, unknown>) {
  const asked: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const path = String(input).slice(`${BASE}osm-cells/`.length);
    asked.push(path);
    const file = files[path] ?? 404;
    return typeof file === 'number'
      ? new Response('', { status: file })
      : Response.json(file);
  };
  return { files, asked, fetcher };
}

const listOf = (regions: Record<string, string[]>) => ({ ...CREDIT, regions });

/** Two regions that overlap, and a cell next to them. */
const twoRegions = () =>
  serverOf({
    'index.json': listOf({
      berlin: ['650_2600', '651_2600'],
      'de/brandenburg': ['650_2600'],
    }),
    'berlin/650_2600.json': { ...CREDIT, features: features('way/1', 'way/2') },
    'berlin/651_2600.json': { ...CREDIT, features: features('way/2', 'way/3') },
    'de/brandenburg/650_2600.json': {
      ...CREDIT,
      features: features('way/2', 'way/4'),
    },
  });

const INSIDE = { lon: 13.01, lat: 52.01 };
const NEXT = { lon: 13.03, lat: 52.01 };
/** 20 m from the edge between the two. */
const EDGE = { lon: 13.02 - 20 / 68_500, lat: 52.01 };

const idsOf = ({ features }: { features: Array<{ id: string }> }) =>
  features.map(({ id }) => id).sort();

test('a place is in one cell, or in those that its reach touches', () => {
  expect([...cellsAround([INSIDE])]).toEqual(['650_2600']);
  expect([...cellsAround([EDGE])]).toEqual(['650_2600', '651_2600']);
  expect([...cellsAround([INSIDE, INSIDE, EDGE])]).toHaveLength(2);
  expect([...cellsAround([{ lon: 13.02, lat: 52.02 }])].sort()).toEqual([
    '650_2600',
    '650_2601',
    '651_2600',
    '651_2601',
  ]);
  expect([...cellsAround([{ lon: -71.055, lat: 42.352 }])]).toEqual([
    '-3553_2117',
  ]);
  expect([...cellsAround([{ lon: 0, lat: -0.01 }])].sort()).toEqual([
    '-1_-1',
    '0_-1',
  ]);
  expect(cellsAround([])).toEqual(new Set());
});

test('the reach is in metres at the latitude of the place', () => {
  const west = (metres: number, lat: number) => ({
    lon: -metres / (111_320 * Math.cos((lat / 180) * Math.PI)),
    lat,
  });
  for (const lat of [0.01, 52.01, 70.01]) {
    expect(cellsAround([west(SHAPE_METRES - 0.1, lat)]).size).toBe(2);
    expect(cellsAround([west(SHAPE_METRES + 0.1, lat)]).size).toBe(1);
  }
});

test('a stop at a pole does not ask for the whole world', () => {
  expect(cellsAround([{ lon: 13, lat: 90 }]).size).toBeLessThan(20);
});

test('all regions that list a cell are read, and an element is there once', async () => {
  const { asked, fetcher } = twoRegions();
  const found = await new OsmCells(BASE, fetcher).load([INSIDE]);
  expect(idsOf(found)).toEqual(['way/1', 'way/2', 'way/4']);
  expect(found.attribution).toBe(CREDIT.attribution);
  expect(found.license).toEqual(CREDIT.license);
  expect(asked).toEqual([
    'index.json',
    'berlin/650_2600.json',
    'de/brandenburg/650_2600.json',
  ]);
});

test('nothing is loaded twice, not even while it is on its way', async () => {
  const { asked, fetcher } = twoRegions();
  const cells = new OsmCells(BASE.slice(0, -1), fetcher);
  const [first, second] = await Promise.all([
    cells.load([INSIDE]),
    cells.load([INSIDE]),
  ]);
  expect(second).toEqual(first);
  expect(asked).toHaveLength(3);
  expect(idsOf(await cells.load([EDGE]))).toHaveLength(4);
  expect(asked.slice(3)).toEqual(['berlin/651_2600.json']);
});

test('a cell that is not listed has nothing, and is not asked for', async () => {
  const { asked, fetcher } = twoRegions();
  const cells = new OsmCells(BASE, fetcher);
  expect((await cells.load([{ lon: 0, lat: 0 }])).features).toEqual([]);
  expect((await cells.load([])).features).toEqual([]);
  expect(asked).toEqual(['index.json']);
});

test('a listed cell that does not load is a failure, and is asked for again', async () => {
  const { files, asked, fetcher } = twoRegions();
  const cells = new OsmCells(BASE, fetcher);
  const path = 'de/brandenburg/650_2600.json';
  const file = files[path];
  for (const broken of [404, 503, { ...(file as object), schemaVersion: 2 }]) {
    files[path] = broken;
    await expect(cells.load([INSIDE])).rejects.toThrow(path);
  }
  files[path] = file;
  asked.length = 0;
  expect((await cells.load([INSIDE])).features).toHaveLength(3);
  // The list too, which could be older than the cells.
  expect(asked).toEqual(['index.json', path]);
});

test('a list that does not load is a failure, and is asked for again', async () => {
  const { files, fetcher } = twoRegions();
  const cells = new OsmCells(BASE, fetcher);
  const list = files['index.json'];
  files['index.json'] = 404;
  await expect(cells.load([INSIDE])).rejects.toThrow('HTTP 404');
  files['index.json'] = list;
  expect((await cells.load([INSIDE])).features).toHaveLength(3);
});

test('a station that is left rejects, and does not take a file from the next', async () => {
  const { asked, fetcher } = twoRegions();
  const cells = new OsmCells(BASE, fetcher);
  const left = new AbortController();
  const first = cells.load([INSIDE], left.signal);
  const second = cells.load([INSIDE]);
  left.abort();
  await expect(first).rejects.toThrow('aborted');
  expect((await second).features).toHaveLength(3);
  asked.length = 0;
  await expect(cells.load([NEXT], left.signal)).rejects.toThrow('aborted');
  expect(asked).toEqual([]);
});
