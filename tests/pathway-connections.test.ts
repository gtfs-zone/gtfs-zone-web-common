/**
 * Holds: two opposite one-way rows of one mode between the same nodes are one
 * connection, but opposite escalators and moving sidewalks are two; every row is
 * in exactly one connection, the same whatever the order of the rows. Documented
 * in src/gtfs/pathway-connections.ts.
 */
import { expect, test } from 'vitest';

import {
  oppositePathway,
  pathwayConnections,
} from '../src/gtfs/pathway-connections';

const way = (id: string, ends: string, mode = '1', both = '0') => ({
  pathway_id: id,
  from_stop_id: ends[0],
  to_stop_id: ends[1],
  pathway_mode: mode,
  is_bidirectional: both,
});
const ids = (rows: ReturnType<typeof way>[]) =>
  pathwayConnections(rows).map(({ row, back }) =>
    [row, ...(back ? [back] : [])].map(({ pathway_id }) => pathway_id).join()
  );

test('joins a row to the way back, but for what runs one way only', () => {
  for (const mode of ['', '1', '2', '5', '6', '7']) {
    expect(ids([way('1', 'ab', mode), way('2', 'ba', mode)])).toEqual(['1,2']);
  }
  for (const mode of ['3', '4']) {
    expect(ids([way('1', 'ab', mode), way('2', 'ba', mode)])).toEqual([
      '1',
      '2',
    ]);
  }
});

test('joins nothing that is no way back', () => {
  const rows = [
    way('1', 'ab'),
    way('2', 'ab'),
    way('3', 'ba', '2'),
    way('4', 'ba', '1', '1'),
    way('5', 'cc'),
    way('6', 'cc'),
    way('7', 'bc'),
  ];
  expect(ids(rows)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
});

test('puts each row in one connection, whatever their order', () => {
  const rows = ['ab', 'ab', 'ba', 'ba', 'ba'].map((ends, i) =>
    way(String(i + 1), ends)
  );
  expect(ids(rows)).toEqual(['1,3', '2,4', '5']);
  expect(ids([...rows].reverse())).toEqual(['5', '2,4', '1,3']);
});

test('takes rows that are half finished', () => {
  expect(pathwayConnections([{}, { pathway_id: 'p' }])).toHaveLength(2);
});

test('finds the opposite row from either one', () => {
  const rows = [
    way('1', 'ab'),
    way('2', 'ba'),
    way('3', 'bc'),
    way('4', 'ab', '4'),
    way('5', 'ba', '4'),
  ];
  const opposite = (id: string) =>
    oppositePathway(rows, id)?.pathway_id ?? null;
  expect(['1', '2', '3', '4', '5', 'gone'].map(opposite)).toEqual([
    '2',
    '1',
    null,
    null,
    null,
    null,
  ]);
});
