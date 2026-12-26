/**
 * Rows that are wrong or half finished never throw, and never put a value into
 * a drawing that is no number: an editor shows a station while it is made
 * (README.md, Station diagram).
 */

import { describe, expect, test } from 'vitest';
import { graphScene } from '../src/gtfs/station/diagram-graph';
import { layersScene } from '../src/gtfs/station/diagram-layers';
import { layoutStation } from '../src/gtfs/station/diagram-layout';
import {
  legendEntries,
  legendMarkup,
} from '../src/gtfs/station/diagram-legend';
import {
  guessFloors,
  moveShapes,
  withChoices,
} from '../src/gtfs/station/floor-match';
import { shapesOnPlates } from '../src/gtfs/station/plate-shapes';
import type { StationFocus } from '../src/gtfs/station/spotlight';
import {
  buildGraph,
  levelExits,
  linksOf,
  parentOf,
  placeOf,
} from '../src/gtfs/station/station-graph';
import type {
  LevelRow,
  PathwayRow,
  StationRows,
  StopRow,
} from '../src/gtfs/station/station-rows';
import { readShapes } from '../src/gtfs/station/station-shapes';
import { DEEP } from './station-fixture';
import { drawnOf, expectNumbers, WHOLE } from './station-pen';

const S = { stop_id: 'S', location_type: '1' } as unknown as StopRow;
const stop = (stop_id: string, more: Record<string, string> = {}) =>
  ({ stop_id, parent_station: 'S', level_id: 'l', ...more }) as StopRow;
const at = (stop_lat: string, stop_lon: string) => ({ stop_lat, stop_lon });
const way = (from_stop_id: string, to_stop_id: string, more = {}) =>
  ({ pathway_id: 'p', from_stop_id, to_stop_id, ...more }) as PathwayRow;
const level = (level_id: string, level_index: string) =>
  ({ level_id, level_index }) as LevelRow;
const HERE = at('52', '13');

const rowsOf = (more: Partial<StationRows>): StationRows => ({
  station: S,
  stops: [],
  levels: [],
  pathways: [],
  ...more,
});

const STATIONS: Array<[string, StationRows]> = [
  ['nothing but itself', rowsOf({})],
  ['one stop without a level', rowsOf({ stops: [stop('a', HERE)] })],
  ['levels and no stops', rowsOf({ levels: [level('l', '0')] })],
  [
    'rows without any column',
    {
      station: {} as StopRow,
      stops: [{} as StopRow, {} as StopRow],
      levels: [{} as LevelRow],
      pathways: [{} as PathwayRow, {} as PathwayRow],
    },
  ],
  [
    'pathways that lead nowhere, back, or to the station',
    rowsOf({
      stops: [stop('a', HERE), stop('b')],
      pathways: [
        way('a', 'gone'),
        way('gone', 'away'),
        way('', ''),
        way('a', 'a'),
        way('S', 'S'),
        way('S', 'a', { pathway_mode: 'x', is_bidirectional: 'maybe' }),
        way('a', 'b', { pathway_mode: '99' }),
      ],
    }),
  ],
  [
    'ids that are there more than once',
    rowsOf({
      station: { ...S, ...HERE } as StopRow,
      stops: [{ ...S }, S, stop('a', HERE), stop('a'), stop('b', HERE)],
      levels: [level('l', '0'), level('l', '1'), level('m', '1')],
      pathways: [way('a', 'b'), way('a', 'b'), way('b', 'a')],
    }),
  ],
  [
    'parents that go round',
    rowsOf({
      stops: [
        stop('a', { parent_station: 'a' }),
        stop('b', { parent_station: 'c' }),
        stop('c', { parent_station: 'b' }),
      ],
      pathways: [way('b', 'c')],
    }),
  ],
  [
    'coordinates that are none',
    rowsOf({
      stops: [
        stop('a', HERE),
        stop('b', at('', '13')),
        stop('c', at(' ', ' ')),
        stop('d', at('52,1', '13')),
        stop('e', at('0', '0')),
        stop('f', at('1e300', '1e300')),
        stop('g', at('1e999', '13')),
        stop('h', at('95', '13')),
      ],
      levels: [level('l', '0')],
      pathways: [way('a', 'b'), way('g', 'h')],
    }),
  ],
  [
    'level numbers that are none',
    rowsOf({
      stops: [stop('a', HERE), stop('b', { level_id: 'm', ...HERE })],
      levels: [level('l', 'ground'), level('m', '-1e999'), level('n', '')],
      pathways: [way('a', 'b', { pathway_mode: '2' })],
    }),
  ],
];

const palette = {
  surface: '#fff',
  ground: '#eee',
  text: '#000',
  accent: '#00f',
  onAccent: '#fff',
};

describe.each(STATIONS)('%s', (_, rows) => {
  const graph = buildGraph(rows);
  const layout = layoutStation(graph);
  const read = readShapes([
    {
      id: 'way/1',
      geometry: { type: 'LineString', coordinates: [[13, 52]] },
      properties: { tags: { highway: 'steps', incline: 'up' }, levels: [0, 1] },
    },
    {
      id: 'way/2',
      geometry: { type: 'Point', coordinates: [13, 52] },
      properties: { tags: { entrance: 'yes' }, levels: [] },
    },
  ]);
  const guess = guessFloors(graph, read.shapes);
  const shapes = moveShapes(read, withChoices(guess, new Map(), new Set()));

  const focuses: StationFocus[] = [
    { type: 'station' },
    ...(['node', 'pathway', 'level', 'shape'] as const).flatMap((type) =>
      ['a', 'S', 'p', 'l', '', 'gone', 'way/1'].map((id) => ({ type, id }))
    ),
  ];

  test('both drawings are made for any focus', () => {
    for (const focus of focuses) {
      for (const width of [390, 1000]) {
        const pane = { width, height: 700, top: 0, palette };
        const shape = shapes.shapes[0];
        const scenes = [
          layersScene(graph, layout, focus, {
            ...pane,
            orbit: null,
            gap: 1,
            look: WHOLE,
            shapes: shapesOnPlates(layout, shapes),
            shape,
          }),
          ...[new Set<string>(), new Set(layout.nodes.keys())].map((expanded) =>
            graphScene(graph, layout, focus, { ...pane, expanded, shape })
          ),
        ];
        for (const scene of scenes) {
          const { markup, bounds } = scene;
          expectNumbers(drawnOf(scene));
          expect(markup).not.toMatch(/NaN|Infinity|undefined/);
          expect(Object.values(bounds).every(Number.isFinite)).toBe(true);
        }
      }
    }
    for (const kind of ['layers', 'graph'] as const) {
      const legend = legendMarkup(legendEntries(layout, kind), palette);
      expect(legend).not.toMatch(/NaN|undefined/);
    }
  });

  test('the relations of every row can be asked for', () => {
    for (const each of rows.stops) {
      linksOf(graph, each.stop_id);
      parentOf(graph, each);
    }
    rows.levels.forEach(({ level_id }) => levelExits(graph, level_id));
    expect(graph.rows.stops).toContain(graph.station);
  });
});

test('the station is known by its id, whether it is among the stops or not', () => {
  const rows = { ...DEEP, station: { ...DEEP.station } };
  const without = { ...DEEP, stops: DEEP.stops.slice(1) };
  for (const graph of [buildGraph(rows), buildGraph(without)]) {
    expect(graph.rows.stops).toHaveLength(DEEP.stops.length);
    expect([...layoutStation(graph).nodes.keys()]).not.toContain('deep');
  }
});

test('only a place on earth other than 0,0 is one', () => {
  expect(placeOf(stop('a', at('52.5', '-13')))).toEqual({
    lat: 52.5,
    lon: -13,
  });
  for (const [lat, lon] of [
    ['', '13'],
    [' ', ' '],
    ['0', '0'],
    ['95', '13'],
    ['52', '181'],
    ['x', '13'],
  ]) {
    expect(placeOf(stop('a', at(lat, lon)))).toBeNull();
  }
});
