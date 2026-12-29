/**
 * Only level values that the OSM wiki defines are read; anything unclear gives no
 * floor at all (https://wiki.openstreetmap.org/wiki/Key:level). The cases are those
 * of tests/test_levels.py in gtfs-zone-stations.
 */

import { expect, test } from 'vitest';
import { parseLevels } from '../src/gtfs/station/osm-levels';

test.each([
  ['-1', [-1]],
  ['0;1', [0, 1]],
  ['1; 0;1', [0, 1]],
  ['-0.5', [-0.5]],
  ['0-4', [0, 1, 2, 3, 4]],
  ['-2-1', [-2, -1, 0, 1]],
  ['-3--1', [-3, -2, -1]],
  ['-2;-1;0;0.5;1-3;13', [-2, -1, 0, 0.5, 1, 2, 3, 13]],
  ['-0', [0]],
])('%j is read', (value, levels) => {
  expect(parseLevels(value)).toEqual(levels);
});

test.each([
  ...['', '0,5', 'e', '0;e', '0;', '?', '+1'],
  ...['4-1', '1-1', '0.5-2.5', '0-9999', '1e3', '1\n', '\u0661'],
])('%j is unclear', (value) => {
  expect(parseLevels(value)).toEqual([]);
});
