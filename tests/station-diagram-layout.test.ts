/**
 * The layout both diagrams share: one row per `level_index`, a position for
 * every node and a mark on those that are estimated, and groups that hold what
 * walkways join on one level. The drawings escape what the data says.
 */

import { expect, test } from 'vitest';
import { graphScene } from '../src/gtfs/station/diagram-graph';
import { layersScene } from '../src/gtfs/station/diagram-layers';
import { layoutStation } from '../src/gtfs/station/diagram-layout';
import type { StationFocus } from '../src/gtfs/station/spotlight';
import type { LevelRow, StopRow } from '../src/gtfs/station/station-rows';
import { buildGraph } from '../src/gtfs/station/station-graph';
import { stationOf } from './station-fixture';
import { drawnOf, expectNumbers, WHOLE } from './station-pen';

const stop = (
  stop_id: string,
  level_id: string,
  at: [lat: number, lon: number] | null,
  location_type = '3'
) =>
  ({
    stop_id,
    level_id,
    location_type,
    parent_station: 'S',
    stop_lat: at ? String(at[0]) : '',
    stop_lon: at ? String(at[1]) : '',
  }) as StopRow;

const way = (from: string, to: string, mode = '1') => ({
  pathway_id: `${from}-${to}-${mode}`,
  from_stop_id: from,
  to_stop_id: to,
  pathway_mode: mode,
  is_bidirectional: '1',
});

const level = (level_id: string, level_index: string) =>
  ({ level_id, level_index, level_name: '' }) as LevelRow;

const LEVELS = [
  level('low', '-1.0'),
  level('street', '0.0000'),
  level('road', '0'),
  level('odd', ''),
];

const graphOf = (
  stops: StopRow[],
  pathways: ReturnType<typeof way>[] = [],
  levels = LEVELS
) =>
  buildGraph(
    stationOf({
      stops: [stop('S', '', [52, 13], '1'), ...stops],
      levels,
      pathways,
    })
  );

const layoutOf = (...args: Parameters<typeof graphOf>) =>
  layoutStation(graphOf(...args));

const HERE: [number, number] = [52, 13];
const NORTH: [number, number] = [52.001, 13];
const EAST: [number, number] = [52, 13.002];

test('levels of one index share a row, and an unknown level comes last', () => {
  const { rows, nodes } = layoutOf([
    stop('a', 'low', HERE),
    stop('b', 'street', HERE),
    stop('c', 'road', HERE),
    stop('d', 'odd', HERE),
    stop('e', 'gone', HERE),
    stop('f', '', HERE),
  ]);
  expect(rows.map(({ index }) => index)).toEqual([0, -1, null]);
  expect(rows[0].levels.map(({ level_id }) => level_id)).toEqual([
    'street',
    'road',
  ]);
  expect(
    ['b', 'c', 'a', 'd', 'e', 'f'].map((id) => nodes.get(id)?.row)
  ).toEqual([0, 0, 1, 2, 2, 2]);
});

test('the station itself is placed only when a pathway ends at it', () => {
  expect(layoutOf([stop('a', 'low', HERE)]).nodes.has('S')).toBe(false);
  expect(
    layoutOf([stop('a', 'low', HERE)], [way('S', 'a')]).nodes.has('S')
  ).toBe(true);
});

test('published positions are metres, east and north', () => {
  const { nodes, extent } = layoutOf([
    stop('a', 'low', HERE),
    stop('n', 'low', NORTH),
    stop('e', 'low', EAST),
  ]);
  const [a, n, e] = ['a', 'n', 'e'].map((id) => nodes.get(id)!);
  expect(n.y - a.y).toBeCloseTo(111, 0);
  expect(n.x).toBeCloseTo(a.x);
  expect(e.x - a.x).toBeCloseTo(137, 0);
  expect(extent).toBeCloseTo(Math.hypot(111, 137), -1);
});

test('nodes without coordinates land between their neighbours, marked', () => {
  const { nodes } = layoutOf(
    [
      stop('a', 'low', HERE),
      stop('x', 'street', null),
      stop('y', 'street', null),
      stop('b', 'low', NORTH),
    ],
    [way('a', 'x', '2'), way('x', 'y'), way('y', 'b', '2')]
  );
  const [a, x, y, b] = ['a', 'x', 'y', 'b'].map((id) => nodes.get(id)!);
  expect([a, x, y, b].map(({ estimated }) => estimated)).toEqual([
    false,
    true,
    true,
    false,
  ]);
  expect(a.y).toBeLessThan(x.y);
  expect(x.y).toBeLessThan(y.y);
  expect(y.y).toBeLessThan(b.y);
});

test('a station without any coordinates still gets distinct places', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const { nodes } = layoutOf(
    ids.map((id) => stop(id, 'low', null)),
    [way('a', 'b')]
  );
  const places = ids.map((id) => nodes.get(id)!);
  expect(places.every(({ x, y }) => Number.isFinite(x + y))).toBe(true);
  expect(new Set(places.map(({ x, y }) => `${x} ${y}`)).size).toBe(4);
});

test('nodes that share a point are moved apart on one row only', () => {
  const { nodes } = layoutOf([
    stop('a', 'low', HERE),
    stop('b', 'low', HERE),
    stop('c', 'street', HERE),
  ]);
  const [a, b, c] = ['a', 'b', 'c'].map((id) => nodes.get(id)!);
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(1);
  expect([c.x, c.y]).toEqual([a.x, a.y]);
  expect(b.estimated).toBe(false);
});

test('walkways group the nodes of a row, named by the platform', () => {
  const { groups, groupLinks, nodes } = layoutOf(
    [
      stop('hall', 'low', HERE),
      stop('door', 'low', HERE, '2'),
      stop('track', 'low', HERE, '0'),
      stop('gate', 'low', HERE),
      stop('up', 'street', HERE),
    ],
    [
      way('hall', 'door'),
      way('door', 'track'),
      way('hall', 'gate', '6'),
      way('gate', 'track', '6'),
      way('hall', 'up'),
    ]
  );
  const group = groups[nodes.get('hall')!.group];
  expect(group.nodes.map(({ id }) => id)).toEqual(['hall', 'door', 'track']);
  expect(group.lead.id).toBe('track');
  expect(groups).toHaveLength(3);
  expect(groupLinks.map(({ links }) => links.length).sort()).toEqual([1, 2]);
});

test('loops and dangling ends are counted, not drawn', () => {
  const { links, loops, dangling } = layoutOf(
    [stop('a', 'low', HERE), stop('b', 'low', NORTH)],
    [way('a', 'a'), way('a', 'gone'), way('gone', 'away'), way('a', 'b')]
  );
  expect(links).toHaveLength(1);
  expect([loops, dangling]).toEqual([1, 2]);
});

test('groups are ordered so that parallel links do not cross', () => {
  const { rows, groups } = layoutOf(
    [
      stop('west', 'street', HERE),
      stop('east', 'street', EAST),
      stop('w', 'low', EAST),
      stop('e', 'low', HERE),
    ],
    [way('west', 'w', '5'), way('east', 'e', '5')]
  );
  const order = rows.map((row) => row.groups.map((g) => groups[g].lead.id));
  const [top, low] = order;
  expect(low).toEqual(top.map((id) => id[0]));
});

const palette = {
  surface: '#fff',
  ground: '#eee',
  text: '#000',
  accent: '#00f',
  onAccent: '#fff',
};

test('both drawings escape the data, for every kind of focus', () => {
  const evil = '"><script>alert(1)</script>';
  const graph = graphOf(
    [
      { ...stop(evil, 'low', HERE, '0'), stop_name: evil },
      { ...stop('b', evil, null), stop_name: evil },
    ],
    [way(evil, 'b', '2')],
    [level('low', '0'), { ...level(evil, '1'), level_name: evil }]
  );
  const layout = layoutStation(graph);
  const states: StationFocus[] = [
    { type: 'station' },
    { type: 'node', id: evil },
    { type: 'pathway', id: `${evil}-b-2` },
    { type: 'level', id: evil },
  ];
  const pane = { width: 800, height: 600, top: 0, palette };
  for (const state of states) {
    for (const scene of [
      layersScene(graph, layout, state, {
        ...pane,
        orbit: null,
        gap: 1,
        look: WHOLE,
        shapes: null,
      }),
      graphScene(graph, layout, state, { ...pane, expanded: new Set() }),
    ]) {
      const { markup } = scene;
      expectNumbers(drawnOf(scene));
      expect(markup).toContain('&lt;script&gt;');
      expect(markup).not.toContain('<script');
      expect(markup).not.toMatch(/NaN|Infinity|undefined/);
    }
  }
});
