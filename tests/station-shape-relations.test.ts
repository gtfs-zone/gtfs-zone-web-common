/**
 * A stop is within a shape only by its published position and an equal level
 * number; and of shapes in the same place the smallest is meant (ADR 0006 of gtfs-zone-stations).
 */

import { expect, test } from 'vitest';
import {
  bySize,
  pickShape,
  shapesTouching,
  stopsWithin,
} from '../src/gtfs/station/shape-relations';
import type { LevelRow, StopRow } from '../src/gtfs/station/station-rows';
import { buildGraph } from '../src/gtfs/station/station-graph';
import {
  drawnShapes,
  type StationShape,
} from '../src/gtfs/station/station-shapes';
import { stationOf } from './station-fixture';

const [LAT, LON] = [52, 13];
const NORTH = 1 / 111_320;
const EAST = NORTH / Math.cos((LAT / 180) * Math.PI);
type Xy = [x: number, y: number];
const at = ([x, y]: Xy) => [LON + x * EAST, LAT + y * NORTH];
const place = (x: number, y: number) => {
  const [lon, lat] = at([x, y]);
  return { lon, lat };
};

const box = (x: number, y: number, size: number): Xy[] => [
  [x, y],
  [x + size, y],
  [x + size, y + size],
  [x, y + size],
  [x, y],
];

const area = (
  id: string,
  levels: number[],
  ...rings: Xy[][]
): StationShape => ({
  id,
  kind: 'room',
  form: 'area',
  osmLevels: levels,
  levels,
  tags: {},
  geometry: { type: 'Polygon', coordinates: rings.map((ring) => ring.map(at)) },
});

const line = (id: string, levels: number[], ...points: Xy[]): StationShape => ({
  ...area(id, levels),
  form: 'line',
  geometry: { type: 'LineString', coordinates: points.map(at) },
});

const stop = (stop_id: string, level_id: string, position?: Xy) => {
  const [lon, lat] = position ? at(position) : ['', ''];
  return {
    stop_id,
    level_id,
    parent_station: 'S',
    stop_lon: String(lon),
    stop_lat: String(lat),
  } as StopRow;
};

const graph = buildGraph(
  stationOf({
    stops: [
      { stop_id: 'S', location_type: '1' } as unknown as StopRow,
      stop('in', 'low', [2, 2]),
      stop('at the edge', 'low', [-0.8, 2]),
      stop('out', 'low', [-3, 2]),
      stop('in the hole', 'low', [5, 5]),
      stop('above', 'street', [2, 2]),
      stop('no level', '', [2, 2]),
      stop('estimated', 'low'),
    ],
    levels: [
      { level_id: 'street', level_index: '0' },
      { level_id: 'low', level_index: '-1.0' },
    ] as LevelRow[],
    pathways: [],
  })
);

const within = (shape: StationShape) =>
  stopsWithin(graph, shape).map(({ stop_id }) => stop_id);

test('stops are within by position and equal level number', () => {
  const rings = [box(0, 0, 10), box(3.5, 3.5, 3)];
  expect(within(area('a', [-1], ...rings))).toEqual(['in', 'at the edge']);
  expect(within(area('a', [0, -1], ...rings))).toContain('above');
  expect(within(area('a', [-2], ...rings))).toEqual([]);
  expect(within(area('a', [], ...rings))).toEqual([]);
  expect(within(line('a', [-1], [0, 2.5], [9, 2.5]))).toEqual([
    'in',
    'at the edge',
  ]);
});

test('shapes touch where they share a corner, on a level of both', () => {
  const room = area('room', [0], box(0, 0, 10));
  const door = line('path', [0, 1], [10, 10], [20, 20]);
  const over = area('over', [1], box(0, 0, 10));
  const outline = area('building', [], box(10, 0, 30));
  const inside = area('inside', [0], box(2, 2, 3));
  expect(shapesTouching(room, [room, door, over, outline, inside])).toEqual([
    door,
    outline,
  ]);
});

test('the smallest shape at a place is meant', () => {
  const hall = area('hall', [0], box(0, 0, 100));
  const room = area('room', [0], box(10, 10, 5));
  const stairs = line('stairs', [0], [12, 12], [80, 80]);
  const ring = area('ring', [0], box(0, 0, 9), box(0.1, 0.1, 8.8));
  expect([hall, room, stairs, ring].sort(bySize)).toEqual([
    stairs,
    ring,
    room,
    hall,
  ]);
  const pick = (...shapes: StationShape[]) =>
    pickShape(shapes, place(12, 12), null);
  expect(pick(hall, room)).toBe(room);
  expect(pick(hall, room, stairs)).toBe(stairs);
  expect(pick()).toBeNull();
});

test('a shape beside the pointer gives way to the one under it', () => {
  const hall = area('hall', [0], box(0, 0, 100));
  const kiosk = area('kiosk', [0], box(101, 0, 5));
  expect(pickShape([hall, kiosk], place(99, 1), null)).toBe(hall);
  expect(pickShape([kiosk], place(99, 1), null)).toBe(kiosk);
});

test('on a focused level its own shapes are meant first', () => {
  const hall = area('hall', [0], box(0, 0, 100));
  const below = area('below', [-1], box(0, 0, 5));
  const pick = (level: number | null) =>
    pickShape([hall, below], place(1, 1), level);
  expect(pick(null)).toBe(below);
  expect(pick(0)).toBe(hall);
  expect(pick(-1)).toBe(below);
});

test('hidden shapes leave the focused one, as the same object each time', () => {
  const room = area('room', [0], box(0, 0, 10));
  const all = {
    id: 'S',
    shapes: [room, area('other', [0], box(0, 0, 5))],
    kinds: [room.kind],
    floors: new Map(),
  };
  expect(drawnShapes(all, true, room)).toBe(all);
  expect(drawnShapes(all, false, null)).toBeNull();
  expect(drawnShapes(null, true, null)).toBeNull();
  expect(drawnShapes(all, false, room)?.shapes).toEqual([room]);
  expect(drawnShapes(all, false, room)).toBe(drawnShapes(all, false, room));
});
