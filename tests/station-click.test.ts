/**
 * What a click at a station means (src/map/station-click.ts): a badge gives all
 * its stops and pathways, a shared line all its rows, a line of one pathway that
 * pathway, and of several lines the nearest counts. A stop wins over a line only
 * where its marker is hit, and stops count together only when drawn on one spot.
 */

import { describe, expect, it } from 'vitest';
import { Point, type Map as MapLibreMap } from 'maplibre-gl';
import type { StationTarget } from '../src/gtfs/station/station-views';
import { STOP_KIND } from '../src/gtfs/stop-markers';
import { stationClickAt } from '../src/map/station-click';

type Props = Record<string, unknown>;

type At = [Props, number, number] | [Props, [number, number][]];

/** A map whose coordinates are pixels, with these features at every click. */
function mapWith(layers: Record<string, At[]>) {
  return {
    getZoom: () => 17,
    getLayer: (id: string) => id in layers || undefined,
    project: ([x, y]: [number, number]) => new Point(x, y),
    queryRenderedFeatures: (_: Point, { layers: [id] }: { layers: string[] }) =>
      layers[id].map(([properties, x, y]) => ({
        properties,
        layer: { id },
        geometry: Array.isArray(x)
          ? { type: 'LineString', coordinates: x }
          : { type: 'Point', coordinates: [x, y] },
      })),
  } as unknown as MapLibreMap;
}

const click = new Point(0, 0);
const LAYER = 'stops-clickarea';
const targetsAt = (map: MapLibreMap, at = click) =>
  stationClickAt(map, at, LAYER).targets;
const keys = (map: MapLibreMap) =>
  targetsAt(map).map(({ table, key }) => `${table}:${key}`);

describe('what a click means', () => {
  it('is all a badge holds, before the stops under it', () => {
    const map = mapWith({
      'station-stacks': [[{ stop_ids: '["A","B"]' }, 0, 0]],
      'stops-clickarea': [[{ stop_id: 'A' }, 0, 0]],
    });
    expect(keys(map)).toEqual(['stops:A', 'stops:B']);
  });

  it('is every pathway of an icon below its place, but a stop on its marker', () => {
    const icon: At = [
      { stop_ids: '["A","B"]', pathway_ids: '["UP","DOWN"]' },
      0,
      0,
    ];
    const at = (y: number) =>
      mapWith({
        'pathway-spots': [icon],
        'stops-clickarea': [[{ stop_id: 'A' }, 0, y]],
      });
    expect(keys(at(-11))).toEqual(['pathways:UP', 'pathways:DOWN']);
    expect(keys(at(0))).toEqual(['stops:A']);
  });

  it('leaves the directions of an icon to the list, which has them as one', () => {
    const icon: At = [
      { stop_ids: '["A","B"]', pathway_ids: '["UP","DOWN"]', count: 1 },
      0,
      0,
    ];
    expect(keys(mapWith({ 'pathway-spots': [icon] }))).toEqual([
      'pathways:UP',
      'pathways:DOWN',
    ]);
  });

  it('is every stop on the spot of the topmost, once, and no neighbour', () => {
    const map = mapWith({
      'stops-clickarea': [
        [{ stop_id: 'A' }, 10, 10],
        [{ stop_id: 'B' }, 10.2, 10],
        [{ stop_id: 'A' }, 10, 10],
        [{ stop_id: 'NEAR' }, 11, 10],
      ],
    });
    expect(keys(map)).toEqual(['stops:A', 'stops:B']);
  });

  /** A line of these pathways, `y` px below the click. */
  const line = (ids: string[], y: number, more: Props = {}): At => [
    {
      pathway_ids: JSON.stringify(ids),
      stop_ids: '["END1","END2"]',
      count: 1,
      ...more,
    },
    [
      [-30, y],
      [50, y],
    ],
  ];
  const lines = (...features: At[]) =>
    mapWith({ 'pathways-clickarea': features });

  it('is the one pathway of a line', () => {
    expect(keys(lines(line(['P'], 3)))).toEqual(['pathways:P']);
  });

  it.each(['pathways-icons', 'pathways-arrows'])(
    'is the pathway of a mark, whatever line is nearer: %s',
    (layer) => {
      const map = mapWith({
        [layer]: [line(['P'], 6)],
        'pathways-clickarea': [line(['NEARER'], 1), line(['P'], 6)],
      });
      expect(keys(map)).toEqual(['pathways:P']);
    }
  );

  it('is the direction that leaves from the nearer end', () => {
    const map = lines(line(['THERE', 'BACK'], 0));
    const at = (x: number) =>
      targetsAt(map, new Point(x, 0)).map(({ key }) => key);
    expect(at(-20)).toEqual(['THERE']);
    expect(at(40)).toEqual(['BACK']);
  });

  it('is every row of a line that several pathways share', () => {
    expect(keys(lines(line(['P1', 'P2', 'P3'], 0, { count: 3 })))).toEqual([
      'pathways:P1',
      'pathways:P2',
      'pathways:P3',
    ]);
  });

  it('is the nearer of two bowed lines, or both where they are too close', () => {
    const pair = (y1: number, y2: number) =>
      lines(
        line(['P1'], y1, {
          twin_ids: '["P2"]',
          twin_gap_m: (y2 - y1) * 110540,
        }),
        line(['P2'], y2, { twin_ids: '["P1"]', twin_gap_m: (y2 - y1) * 110540 })
      );
    expect(keys(pair(-13, 3))).toEqual(['pathways:P2']);
    expect(keys(pair(-1, 15))).toEqual(['pathways:P1']);
    expect(keys(pair(-3, 3))).toEqual(['pathways:P1', 'pathways:P2']);
    expect(keys(pair(0, 6))).toEqual(['pathways:P1', 'pathways:P2']);
  });

  it('is the nearest of the lines that cross, or all at the crossing', () => {
    expect(keys(lines(line(['P1'], 6), line(['P2'], 1)))).toEqual([
      'pathways:P2',
    ]);
    expect(keys(lines(line(['P1'], 1), line(['P2'], 0)))).toEqual([
      'pathways:P1',
      'pathways:P2',
    ]);
  });

  it('is a stop at the end of a line only on its marker', () => {
    const at = (x: number, kind = 7) =>
      mapWith({
        'stops-clickarea': [[{ stop_id: 'A', kind }, x, 0]],
        'pathways-clickarea': [line(['P'], 2)],
      });
    expect(keys(at(12))).toEqual(['pathways:P']);
    expect(keys(at(5))).toEqual(['stops:A']);
    expect(keys(at(12, STOP_KIND.station))).toEqual(['stops:A']);
  });

  it('is the line whose icon is hit beside a stop, not on it', () => {
    const at = (x: number) =>
      mapWith({
        'stops-clickarea': [[{ stop_id: 'A' }, x, 0]],
        'pathways-icons': [line(['P'], 0)],
        'pathways-clickarea': [line(['P'], 0), line(['OTHER'], 0)],
      });
    expect(keys(at(15))).toEqual(['pathways:P']);
    expect(keys(at(5))).toEqual(['stops:A']);
  });

  it('says when only the area around a marker is hit', () => {
    const near = (x: number) =>
      stationClickAt(
        mapWith({ [LAYER]: [[{ stop_id: 'A' }, x, 0]] }),
        click,
        LAYER
      );
    expect(near(0)).toEqual({
      targets: [{ table: 'stops', key: 'A' }],
      isNear: false,
    });
    expect(near(11)).toEqual({
      targets: [{ table: 'stops', key: 'A' }],
      isNear: true,
    });
    expect(stationClickAt(mapWith({}), click, LAYER)).toEqual({
      targets: [],
      isNear: false,
    });
  });

  describe('with a layer of the host over it', () => {
    const at = (layers: Record<string, At[]>) =>
      stationClickAt<StationTarget>(mapWith(layers), click, LAYER, {
        stacks: 'own-stacks',
        spots: 'own-spots',
        icons: 'own-icons',
        lines: 'own-lines',
        stops: 'own-stops',
        stopOf: ({ stop_id, removed }) => ({
          table: 'stops',
          key: String(stop_id),
          ...(removed && { removed: true }),
        }),
        rowsOf: ({ gone }) =>
          gone ? [{ table: 'pathways', key: gone, removed: true }] : [],
        onlyKeyOf: ({ only }) => only ?? null,
      }).targets.map(({ key, removed }) => (removed ? `${key} gone` : key));

    it('is the row of two directions that the host is about', () => {
      const both = (more: Props) =>
        at({
          'own-lines': [line(['THERE', 'BACK'], 0, more)],
          'pathways-clickarea': [line(['THERE', 'BACK'], 0)],
        });
      expect(both({ only: 'BACK' })).toEqual(['BACK']);
      expect(both({})).toEqual(['THERE']);
    });

    it('is the icon of the host before the stops and icons of the map', () => {
      const icon = (id: string): At[] => [[{ pathway_ids: `["${id}"]` }, 0, 0]];
      const both = { 'own-spots': icon('OWN'), 'pathway-spots': icon('P') };
      expect(at(both)).toEqual(['OWN']);
      const stop: At[] = [[{ stop_id: 'A' }, 0, 0]];
      expect(at({ ...both, 'stops-clickarea': stop })).toEqual(['OWN']);
      expect(at({ ...both, 'own-stops': stop })).toEqual(['A']);
    });

    it('keeps a row that is gone apart from the one still there', () => {
      expect(
        at({
          'own-lines': [line(['P'], 0, { gone: 'P' })],
          'pathways-clickarea': [line(['P'], 0)],
        })
      ).toEqual(['P', 'P gone']);
      expect(
        at({
          'own-stops': [
            [{ stop_id: 'A' }, 0, 0],
            [{ stop_id: 'OLD', removed: true }, 0, 0],
          ],
          [LAYER]: [[{ stop_id: 'A' }, 0, 0]],
        })
      ).toEqual(['A', 'OLD gone']);
    });
  });
});
