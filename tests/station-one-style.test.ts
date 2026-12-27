/**
 * The map and the layers show the same objects of a station: the same nodes at
 * the same places, the same numbers and lines per level, every pathway with its
 * icon, the station with its lines, and whatever a host marks over them
 * (AGENTS.md, README.md, Station diagram).
 */

import { expect, test } from 'vitest';
import { buildStationInternals } from '../src/map/station-internals';
import { buildStopCoordResolver } from '../src/gtfs/stop-coords';
import { layersScene } from '../src/gtfs/station/diagram-layers';
import { layersLayout } from '../src/gtfs/station/diagram-layout';
import { asideOf, joinedIn } from '../src/gtfs/station/diagram-lines';
import type { DiagramOverlay } from '../src/gtfs/station/diagram-overlay';
import type { StationFocus } from '../src/gtfs/station/spotlight';
import { buildGraph } from '../src/gtfs/station/station-graph';
import type { StationRows, StopRow } from '../src/gtfs/station/station-rows';
import { stationOf } from './station-fixture';
import { drawnOf, WHOLE } from './station-pen';

const stop = (
  stop_id: string,
  level_id: string,
  at: [number, number] | null,
  location_type = '3'
) =>
  ({
    stop_id,
    stop_name: stop_id,
    level_id,
    location_type,
    parent_station: location_type === '1' ? '' : 'S',
    stop_lat: at ? String(at[0]) : '',
    stop_lon: at ? String(at[1]) : '',
  }) as StopRow;
const way = (pathway_id: string, from: string, to: string, mode = '1') => ({
  pathway_id,
  from_stop_id: from,
  to_stop_id: to,
  pathway_mode: mode,
  is_bidirectional: '1',
});

const [HERE, HAIR, EAST]: Array<[number, number]> = [
  [52, 13],
  [52, 13.0000001],
  [52, 13.001],
];
const ROWS: StationRows = stationOf({
  stops: [
    stop('S', '', [52.0005, 13], '1'),
    stop('a', 'up', HERE),
    stop('b', 'up', HERE),
    stop('c', 'down', HERE),
    stop('hair', 'up', HAIR),
    stop('east', 'up', EAST, '0'),
    stop('guess', 'down', null),
    stop('guess2', 'down', null),
  ],
  levels: [
    { level_id: 'up', level_index: '0', level_name: 'Up' },
    { level_id: 'down', level_index: '-1', level_name: 'Down' },
  ],
  pathways: [
    way('ab', 'a', 'b', '6'),
    way('ac', 'a', 'c', '5'),
    way('loop', 'c', 'c'),
    way('east1', 'a', 'east'),
    way('east2', 'east', 'b', '2'),
    way('hair', 'a', 'hair'),
    way('guess', 'c', 'guess'),
    way('guess2', 'guess', 'guess2', '7'),
  ],
});

const graph = buildGraph(ROWS);
const drawn = (
  more: { badges?: string; overlay?: DiagramOverlay } = {},
  focus: StationFocus = { type: 'station' }
) =>
  drawnOf(
    layersScene(
      graph,
      layersLayout(graph, more.overlay?.extra ?? null),
      focus,
      {
        width: 1000,
        height: 700,
        top: 0,
        orbit: null,
        gap: 1,
        look: WHOLE,
        shapes: null,
        ...more,
      }
    )
  );
const keysOf = (targets: ReadonlyArray<{ key: string }>) =>
  targets.map(({ key }) => key);

test('every node is where the map has it, a guess too', () => {
  const layout = layersLayout(graph, null);
  const resolve = buildStopCoordResolver(ROWS.stops, ROWS.pathways);
  expect([...layout.nodes.keys()].sort()).toEqual(
    ROWS.stops.map(({ stop_id }) => stop_id).sort()
  );
  for (const node of layout.nodes.values()) {
    const { lon, lat } = layout.toPlace!(node);
    const [x, y] = resolve(node.id)!;
    expect(lon).toBeCloseTo(x, 9);
    expect(lat).toBeCloseTo(y, 9);
  }
});

test('only equal coordinates are one place: of all levels, or of each', () => {
  const { stacks } = buildStationInternals(ROWS.stops, ROWS.pathways);
  expect(
    stacks.features.map(({ properties }) => [
      properties.stop_ids,
      properties.pathway_ids,
    ])
  ).toEqual([['["a","b","c"]', '["ab","ac","loop"]']]);
  const joined = joinedIn(graph, layersLayout(graph, null));
  expect(
    joined.stacks.map(({ nodes, pathway_ids, count }) => [
      nodes.map(({ id }) => id),
      pathway_ids,
      count,
    ])
  ).toEqual([
    [['a', 'b'], ['ab'], 2],
    [['c'], ['loop'], 1],
  ]);
});

test('every row is in one line or one number, and each line has its icon', () => {
  const pieces = drawn();
  const rows = (kind: string) =>
    pieces
      .filter(({ thing }) => thing.kind === kind)
      .flatMap(({ thing }) => thing.targets)
      .filter(({ table }) => table === 'pathways');
  const all = new Set([...rows('pathway'), ...rows('stack')].map((r) => r.key));
  expect([...all].sort()).toEqual(
    ROWS.pathways.map(({ pathway_id }) => pathway_id).sort()
  );
  const lines = new Set(rows('pathway').map(({ key }) => key));
  for (const id of lines) {
    const icon = pieces.find(
      ({ thing, marks }) =>
        marks.length > 0 && keysOf(thing.targets).includes(id)
    );
    expect(icon, id).toBeDefined();
  }
});

test('two lines between two places bow apart, whichever way each runs', () => {
  const { lines } = joinedIn(graph, layersLayout(graph, null));
  const pair = lines.filter(({ of }) => of === 2);
  expect(pair.map(({ pathway_ids }) => pathway_ids)).toEqual([
    ['east1'],
    ['east2'],
  ]);
  const sides = pair.map((line) => asideOf(line.from, line.to, line));
  // They run against each other, so the same side of each is another side.
  expect(sides).toEqual([0.5, 0.5]);
});

test('a number and a stop at it mean every stop there', () => {
  const pieces = drawn();
  const number = pieces.find(({ thing }) => thing.kind === 'stack')!;
  const node = pieces.find(({ thing }) => thing.id === 'a')!;
  const stacks = pieces.filter(({ thing }) => thing.kind === 'stack');
  expect(stacks.map(({ thing }) => keysOf(thing.targets))).toContainEqual([
    'a',
    'b',
    'ab',
  ]);
  expect(number.marks).toHaveLength(1);
  expect(keysOf(node.thing.targets)).toEqual(['a', 'b']);
});

test('the station has its marker and its lines, on top without a level', () => {
  const pieces = drawn({ badges: 'Red~DA291C|+2' });
  const name = pieces.find(({ texts }) => texts.includes('S'))!;
  expect(name.marks).toEqual(['lines Red~DA291C|+2']);
  expect(layersLayout(graph, null).nodes.get('S')!.row).toBe(0);
});

test('a pathway in a number lights the number', () => {
  const marks = drawn({}, { type: 'pathway', id: 'ab' }).flatMap(
    (piece) => piece.marks
  );
  expect(marks).toContain('stack 2 focused');
});

test('what a host marks is over all else, gone places included', () => {
  const removed = { table: 'stops', key: 'old', removed: true } as const;
  const look = { color: '#dc2626', sign: 'removed' } as const;
  const overlay: DiagramOverlay = {
    extra: {
      stops: [stop('was old', 'deep', EAST)],
      levels: [{ level_id: 'deep', level_index: '-2', level_name: 'Deep' }],
    },
    stops: [{ ...look, stop_id: 'was old', targets: [removed] }],
    lines: [
      {
        ...look,
        from_stop_id: 'a',
        to_stop_id: 'was old',
        nth: 0,
        of: 1,
        mode: '2',
        isMixed: false,
        count: 1,
        targets: [{ table: 'pathways', key: 'gone', removed: true }],
      },
      {
        ...look,
        from_stop_id: 'a',
        to_stop_id: 'no such stop',
        nth: 0,
        of: 1,
        mode: '2',
        isMixed: false,
        count: 1,
        targets: [],
      },
    ],
    stacks: [
      { ...look, stop_id: 'a', hasStation: false, count: 2, targets: [] },
    ],
  };
  const plain = drawn().length;
  const pieces = drawn({ overlay });
  const own = pieces.filter(({ thing }) => thing.kind === 'mark');
  expect(new Set(own.flatMap(({ thing }) => keysOf(thing.targets)))).toEqual(
    new Set(['old', 'gone'])
  );
  expect(own.flatMap(({ marks }) => marks)).toContain('node node #dc2626');
  expect(pieces.at(-2)!.marks).toEqual(['stack 2 #dc2626']);
  // The extra place is no node of the station.
  expect(pieces.some(({ thing }) => thing.id === 'was old')).toBe(false);
  expect(pieces.length).toBeGreaterThan(plain);
});
