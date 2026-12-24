/**
 * The relations are the published rows and nothing else: each row is reachable,
 * its direction is told from where the reader stands, and an end that the
 * bundle lacks is kept as an id.
 */

import { expect, test } from 'vitest';
import type { StopRow } from '../src/gtfs/station/station-rows';
import {
  buildGraph,
  levelExits,
  linksOf,
  pairPathways,
  parentOf,
  pathwayRow,
} from '../src/gtfs/station/station-graph';
import { DEEP, stationOf } from './station-fixture';

const way = (id: string, from: string, to: string, both = '0', mode = '1') => ({
  pathway_id: id,
  from_stop_id: from,
  to_stop_id: to,
  pathway_mode: mode,
  is_bidirectional: both,
});

const stop = (stop_id: string, level_id = '', parent_station = 'S') =>
  ({ stop_id, level_id, parent_station }) as StopRow;

function graphOf(stops: StopRow[], pathways: ReturnType<typeof way>[]) {
  return buildGraph(
    stationOf({
      stops: [stop('S', '', ''), ...stops],
      levels: [{ level_id: 'top' }, { level_id: 'low' }],
      pathways,
    })
  );
}

const seen = (graph: ReturnType<typeof graphOf>, id: string) =>
  linksOf(graph, id).map(({ connection, direction, otherId }) => [
    connection.row.pathway_id,
    direction,
    otherId,
  ]);

test('a one-way row is out of one end and into the other', () => {
  const graph = graphOf(
    [stop('a'), stop('b')],
    [way('p', 'a', 'b'), way('q', 'b', 'a', '1', '2')]
  );
  expect(seen(graph, 'a')).toEqual([
    ['p', 'out', 'b'],
    ['q', 'both', 'b'],
  ]);
  expect(seen(graph, 'b')).toEqual([
    ['p', 'in', 'a'],
    ['q', 'both', 'a'],
  ]);
});

test('two one-way rows of a mode are one connection with both rows', () => {
  const rows = [way('there', 'a', 'b'), way('back', 'b', 'a')];
  const graph = graphOf([stop('a'), stop('b')], rows);
  expect(graph.connections).toEqual([{ row: rows[0], back: rows[1] }]);
  expect(seen(graph, 'b')).toEqual([['there', 'both', 'a']]);
  expect(graph.pathways.get('back')).toBe(graph.pathways.get('there'));
  expect(pathwayRow(graph, 'there')).toBe(rows[0]);
  expect(pathwayRow(graph, 'back')).toBe(rows[1]);
  expect(pathwayRow(graph, 'none')).toBeNull();
});

test('rows that are not a pair stand alone', () => {
  const rows = [
    way('1', 'a', 'b'),
    way('2', 'a', 'b'),
    way('3', 'b', 'a', '0', '2'),
    way('4', 'b', 'a', '1'),
    way('5', 'c', 'c'),
    way('6', 'c', 'c'),
  ];
  expect(pairPathways(rows)).toEqual(rows.map((row) => ({ row, back: null })));
});

test('each row is in one pair at most', () => {
  const rows = [
    way('1', 'a', 'b'),
    way('2', 'a', 'b'),
    way('3', 'b', 'a'),
    way('4', 'b', 'a'),
    way('5', 'b', 'a'),
  ];
  expect(
    pairPathways(rows).map(({ row, back }) => [
      row.pathway_id,
      back?.pathway_id,
    ])
  ).toEqual([
    ['1', '3'],
    ['2', '4'],
    ['5', undefined],
  ]);
});

test('a pathway from a node to itself is listed there once', () => {
  const graph = graphOf([stop('a')], [way('p', 'a', 'a')]);
  expect(seen(graph, 'a')).toEqual([['p', 'loop', 'a']]);
});

test('an end the bundle lacks keeps its id', () => {
  const graph = graphOf([stop('a', 'top')], [way('p', 'a', 'gone')]);
  expect(linksOf(graph, 'a')).toMatchObject([
    { direction: 'out', otherId: 'gone', other: null },
  ]);
  expect(levelExits(graph, 'top')).toMatchObject([
    { hereId: 'a', otherId: 'gone', otherLevel: '' },
  ]);
});

test('a level is left by the pathways with one end on it', () => {
  const graph = graphOf(
    [stop('a', 'top'), stop('b', 'top'), stop('c', 'low'), stop('d')],
    [
      way('same', 'a', 'b'),
      way('down', 'a', 'c', '0', '2'),
      way('up', 'c', 'b', '0', '4'),
      way('none', 'd', 'a', '1'),
    ]
  );
  const exits = (level: string) =>
    levelExits(graph, level).map(
      ({ connection, direction, hereId, otherLevel }) => [
        connection.row.pathway_id,
        direction,
        hereId,
        otherLevel,
      ]
    );
  expect(exits('top')).toEqual([
    ['down', 'out', 'a', 'low'],
    ['up', 'in', 'b', 'low'],
    ['none', 'both', 'a', ''],
  ]);
  expect(exits('low')).toEqual([
    ['down', 'in', 'c', 'top'],
    ['up', 'out', 'c', 'top'],
  ]);
});

test('a boarding area and its platform know each other', () => {
  const area = stop('area', '', 'platform');
  const platform = stop('platform');
  const graph = graphOf([platform, area], []);
  expect(parentOf(graph, area)).toBe(platform);
  expect(graph.children.get('platform')).toEqual([area]);
  expect(parentOf(graph, platform)).toBeNull();
});

test('every published row can be reached', () => {
  const graph = buildGraph(DEEP);
  for (const row of DEEP.pathways) {
    expect(pathwayRow(graph, row.pathway_id)).toEqual(row);
    expect(
      linksOf(graph, row.from_stop_id).some(
        ({ connection }) => connection.row.pathway_id === row.pathway_id
      )
    ).toBe(true);
  }
});
