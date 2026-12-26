/**
 * The client reads what gtfs-zone-stations publishes, by paths relative to the
 * index, and refuses a file of another version (its docs/adr/0004). A search by
 * distance gives the stations within the radius, nearest first.
 */

import { describe, expect, test } from 'vitest';
import {
  type OsmShapes,
  type StationBundle,
  StationCatalog,
  type StationEntry,
  stationsNear,
} from '../src/gtfs/station/station-catalog';
import { DEEP } from './station-fixture';

function entryAt(
  name: string,
  lat: number | null,
  lon: number | null
): StationEntry {
  return {
    id: `gtfs:f-1:${name}`,
    path: `gtfs/f-1/${name}.json`,
    name,
    lat,
    lon,
    country: 'CH',
    source: 'gtfs',
    feedId: 'f-1',
    feedName: 'Example Transit',
    counts: {
      platforms: 2,
      entrances: 1,
      genericNodes: 3,
      boardingAreas: 0,
      levels: 4,
      pathways: 6,
    },
    license: { urls: [], spdxIds: ['CC-BY-4.0'], flags: {} },
    near: [],
  };
}

function bundleOf({ id, country, license, counts }: StationEntry) {
  return {
    id,
    country,
    license,
    counts,
    attribution: null,
    stops: [...DEEP.stops],
    levels: [...DEEP.levels],
    pathways: [...DEEP.pathways],
    source: 'gtfs',
    provenance: { feedId: 'f-1', feedName: 'Example Transit' },
  } satisfies StationBundle;
}

const DEEP_SQUARE = entryAt('deep', 46.946, 7.434);
const CENTRAL = entryAt('central', 46.949, 7.44);
const STATIONS = [DEEP_SQUARE, CENTRAL];

const SHAPES: OsmShapes = {
  id: CENTRAL.id,
  license: { urls: [], spdxIds: ['ODbL-1.0'], flags: {} },
  features: [
    {
      id: 'way/1',
      geometry: {
        type: 'LineString',
        coordinates: [
          [7.44, 46.949],
          [7.441, 46.949],
        ],
      },
      properties: { tags: { highway: 'steps' }, levels: [0, -1] },
    },
  ],
};

const files: Record<string, object> = {
  'index.json': { stations: STATIONS },
  ...Object.fromEntries(STATIONS.map((entry) => [entry.path, bundleOf(entry)])),
  'osm-shapes/index.json': { stations: [CENTRAL.id] },
  [`osm-shapes/${CENTRAL.path}`]: SHAPES,
};

const BASE = 'https://data.example/stations/';

const serve: typeof fetch = async (input) => {
  const path = String(input).slice(BASE.length);
  return path in files
    ? Response.json({ schemaVersion: 1, ...files[path] })
    : new Response('', { status: 404 });
};

describe('StationCatalog', () => {
  test('loads the index, then the bundle of every entry', async () => {
    const catalog = new StationCatalog(BASE.slice(0, -1), serve);
    const entries = await catalog.loadIndex();
    expect(entries).toEqual(STATIONS);
    for (const entry of entries) {
      expect(catalog.bundleUrl(entry)).toBe(`${BASE}${entry.path}`);
      const bundle = await catalog.loadBundle(entry);
      expect(bundle.id).toBe(entry.id);
      expect(bundle.counts).toEqual(entry.counts);
    }
  });

  test('a missing file and another version are errors', async () => {
    const missing = new StationCatalog(`${BASE}none/`, serve);
    await expect(missing.loadIndex()).rejects.toThrow('HTTP 404');
    const newer = new StationCatalog(BASE, async () =>
      Response.json({ schemaVersion: 2, stations: [] })
    );
    await expect(newer.loadIndex()).rejects.toThrow('schemaVersion 2');
  });

  test('reads the list of shapes once, and only files that are there', async () => {
    const asked: string[] = [];
    const catalog = new StationCatalog(BASE, (input) => {
      asked.push(String(input).slice(BASE.length));
      return serve(input);
    });
    expect(await catalog.loadShapes(DEEP_SQUARE)).toBeNull();
    expect(await catalog.loadShapes(CENTRAL)).toMatchObject(SHAPES);
    expect(asked).toEqual([
      'osm-shapes/index.json',
      `osm-shapes/${CENTRAL.path}`,
    ]);
    expect(catalog.shapesUrl(CENTRAL)).toBe(
      `${BASE}osm-shapes/${CENTRAL.path}`
    );
  });

  test('a dataset without the list has no shapes; a failed list is read again', async () => {
    const statuses = [503, 404, 200];
    const catalog = new StationCatalog(
      BASE,
      async () => new Response('', { status: statuses.shift() })
    );
    await expect(catalog.loadShapes(CENTRAL)).rejects.toThrow('HTTP 503');
    expect(await catalog.loadShapes(CENTRAL)).toBeNull();
    expect(await catalog.loadShapes(CENTRAL)).toBeNull();
    expect(statuses).toEqual([200]);
  });
});

describe('stationsNear', () => {
  const DEGREE = (6_371_000 * Math.PI) / 180;
  const names = (entries: StationEntry[]) => entries.map(({ name }) => name);

  test('gives the nearest first, whatever the order of the index', () => {
    const index = [
      entryAt('far', 0.003, 0),
      entryAt('here', 0, 0),
      entryAt('outside', 0.01, 0),
      entryAt('close', 0, -0.001),
    ];
    const before = [...index];
    expect(names(stationsNear(index, 0, 0, 500))).toEqual([
      'here',
      'close',
      'far',
    ]);
    expect(index).toEqual(before);
    expect(stationsNear([], 0, 0, 500)).toEqual([]);
  });

  test('ends at the radius', () => {
    const index = [entryAt('north', 1, 0)];
    expect(names(stationsNear(index, 0, 0, DEGREE + 0.01))).toEqual(['north']);
    expect(stationsNear(index, 0, 0, DEGREE - 0.01)).toEqual([]);
    const here = [entryAt('here', 46.949, 7.44)];
    expect(names(stationsNear(here, 46.949, 7.44, 0))).toEqual(['here']);
  });

  test('a degree of longitude is shorter away from the equator', () => {
    const index = [entryAt('east', 60, 1)];
    expect(names(stationsNear(index, 60, 0, DEGREE * 0.501))).toEqual(['east']);
    expect(stationsNear(index, 60, 0, DEGREE * 0.499)).toEqual([]);
  });

  test('leaves out stations without a position, but not those at 0, 0', () => {
    const index = [
      entryAt('nowhere', null, null),
      entryAt('no longitude', 0, null),
      entryAt('no latitude', null, 0),
      entryAt('zero', 0, 0),
    ];
    expect(names(stationsNear(index, 0, 0, Infinity))).toEqual(['zero']);
  });

  test('reaches over the antimeridian, from both sides', () => {
    const index = [
      entryAt('west of it', 0, 179.998),
      entryAt('east of it', 0, -179.999),
    ];
    expect(names(stationsNear(index, 0, 180, 500))).toEqual([
      'east of it',
      'west of it',
    ]);
    expect(names(stationsNear(index, 0, -179.9995, 500))).toEqual([
      'east of it',
      'west of it',
    ]);
  });

  test('the far side of the earth has a distance too', () => {
    const index = STATIONS.map(({ name, lat, lon }) =>
      entryAt(name, -lat!, lon! - 180)
    );
    for (const { lat, lon } of STATIONS) {
      expect(stationsNear(index, lat!, lon!, Infinity)).toHaveLength(2);
    }
  });
});
