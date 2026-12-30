/**
 * Each OSM floor goes to the level where most of its platforms have a stop, the
 * others move like the nearest of those, and their order is kept; a reader's
 * choice is over all of that (ADR 0006 of gtfs-zone-stations).
 */

import { expect, test } from 'vitest';
import {
  chooseFloor,
  floorsOn,
  floorVotes,
  guessFloors,
  moveShapes,
  withChoices,
} from '../src/gtfs/station/floor-match';
import { layoutStation } from '../src/gtfs/station/diagram-layout';
import { shapesOnPlates } from '../src/gtfs/station/plate-shapes';
import type { LevelRow, StopRow } from '../src/gtfs/station/station-rows';
import { buildGraph } from '../src/gtfs/station/station-graph';
import type {
  StationShape,
  StationShapes,
} from '../src/gtfs/station/station-shapes';
import { stationOf } from './station-fixture';

const [LAT, LON] = [52, 13];
const NORTH = 1 / 111_320;
const EAST = NORTH / Math.cos((LAT / 180) * Math.PI);

/** Platforms are 10 m wide and stand 100 m apart, one for each `at`. */
const platform = (
  at: number,
  osmLevels: number[],
  tags: Record<string, string> = { railway: 'platform' }
): StationShape => ({
  id: `way/${at}`,
  kind: 'platform',
  form: 'area',
  osmLevels,
  levels: osmLevels,
  tags,
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ].map(([x, y]) => [LON + (at * 100 + x) * EAST, LAT + y * NORTH]),
    ],
  },
});

const stop = (at: number, level: string, x = 5, location_type = '0') =>
  ({
    stop_id: `${at} ${level} ${x}`,
    location_type,
    level_id: level,
    parent_station: 'S',
    stop_lon: String(LON + (at * 100 + x) * EAST),
    stop_lat: String(LAT + 5 * NORTH),
  }) as StopRow;

const graphOf = (...stops: StopRow[]) =>
  buildGraph(
    stationOf({
      stops: [
        { stop_id: 'S', location_type: '1' } as unknown as StopRow,
        ...stops,
      ],
      levels: ['-3', '-2', '-1', '0', '0.5', '1', '2'].map(
        (index) => ({ level_id: index, level_index: index }) as LevelRow
      ),
      pathways: [],
    })
  );

const setOf = (...shapes: StationShape[]): StationShapes => ({
  shapes,
  kinds: ['platform'],
  floors: new Map(),
});

const guessOf = (stops: StopRow[], ...shapes: StationShape[]) =>
  Object.fromEntries(guessFloors(graphOf(...stops), shapes));

/** A shape that only says which floors OSM has. */
const floors = (...osmLevels: number[]): StationShape =>
  platform(9, osmLevels, { indoor: 'room' });

test('every floor goes where most of its own platforms are', () => {
  const stops = [stop(0, '-3'), stop(1, '-3'), stop(2, '-1'), stop(3, '2')];
  const shapes = [
    platform(0, [-2]),
    platform(1, [-2]),
    platform(2, [-2]),
    platform(3, [1]),
  ];
  expect(guessOf(stops, ...shapes)).toEqual({ '-2': -3, 1: 2 });
});

test('a platform votes once for a level, however many stops it has there', () => {
  const stops = [
    ...[1, 3, 5, 7].map((x) => stop(0, '2', x)),
    stop(1, '0'),
    stop(2, '0'),
  ];
  const shapes = [platform(0, [1]), platform(1, [1]), platform(2, [1])];
  expect(guessOf(stops, ...shapes)).toEqual({ 1: 0 });
  expect(floorVotes(graphOf(...stops), shapes)).toEqual(
    new Map([
      [
        1,
        new Map([
          [2, 1],
          [0, 2],
        ]),
      ],
    ])
  );
});

test('a tie goes to the smallest move, and then down', () => {
  const [near, far] = [platform(0, [0]), platform(1, [0])];
  expect(guessOf([stop(0, '1'), stop(1, '-2')], near, far)).toEqual({ 0: 1 });
  expect(guessOf([stop(0, '2'), stop(1, '0')], near, far)).toEqual({ 0: 0 });
  for (const stops of [
    [stop(0, '1'), stop(1, '-1')],
    [stop(0, '-1'), stop(1, '1')],
  ]) {
    expect(guessOf(stops, near, far)).toEqual({ 0: -1 });
  }
});

test('only stops where trains board, within 8 m, are compared', () => {
  const shape = platform(0, [0]);
  expect(guessOf([stop(0, '1', 17.9)], shape)).toEqual({ 0: 1 });
  expect(guessOf([stop(0, '1', 18.1)], shape)).toEqual({ 0: 0 });
  for (const [type, level] of [
    ['', 1],
    ['4', 1],
    ['2', 0],
    ['3', 0],
  ] as const) {
    expect(guessOf([stop(0, '1', 5, type)], shape)).toEqual({ 0: level });
  }
});

test('nothing to compare moves nothing', () => {
  const stops = [stop(0, '1')];
  const same = { '-1.7': -1.7, 0: 0, 3: 3 };
  const none = floors(-1.7, 0, 3);
  expect(guessOf(stops)).toEqual({});
  expect(guessOf(stops, none)).toEqual(same);
  expect(guessOf(stops, none, platform(0, []))).toEqual(same);
  const edge = platform(0, [0], { railway: 'platform_edge' });
  expect(guessOf(stops, none, edge)).toEqual(same);
  const away = { ...stops[0], stop_lat: '' };
  expect(guessOf([away], none, platform(0, [0]))).toEqual(same);
  expect(guessOf([stop(0, 'unknown')], none, platform(0, [0]))).toEqual(same);
});

test('other floors move like the nearest compared one, and the street stays', () => {
  const stops = [stop(0, '-3'), stop(1, '2')];
  const shapes = [platform(0, [-2]), platform(1, [1])];
  expect(
    guessOf(stops, ...shapes, floors(-4, -3, -1.7, -1.3, -1, 0, 0.3, 2))
  ).toEqual({
    '-4': -5,
    '-3': -4,
    '-2': -3,
    '-1.7': -2.7,
    '-1.3': -2.3,
    // As near to the street, which moves less.
    '-1': -1,
    0: 0,
    0.3: 0.3,
    1: 2,
    2: 3,
  });
  // Unless platforms at the street say otherwise.
  expect(guessOf([stop(0, '1')], platform(0, [0]), floors(1))).toEqual({
    0: 1,
    1: 2,
  });
  // The way from a mezzanine to a level is not one from level to level.
  expect(guessOf([stop(0, '1')], platform(0, [0.5]), floors(0, 2))).toEqual({
    0: 0,
    0.5: 1,
    2: 2,
  });
});

test('no floor lands below a lower one', () => {
  // The floor with fewer platforms gives way, and is as good as not compared.
  const crossed = [stop(0, '1'), stop(1, '1'), stop(2, '-1')];
  expect(
    guessOf(crossed, platform(0, [0]), platform(1, [0]), platform(2, [1]))
  ).toEqual({ 0: 1, 1: 2 });

  const numbers = [-3, -2, -1.5, -1, -0.5, 0, 0.5, 1, 2];
  const levels = ['-3', '-2', '-1', '0', '0.5', '1', '2'];
  let seed = 1;
  const pick = <T>(from: readonly T[]): T => {
    seed = (seed * 48271) % 2147483647;
    return from[seed % from.length];
  };
  for (let round = 0; round < 200; round++) {
    const at = [0, 1, 2, 3, 4, 5];
    const landed = guessFloors(
      graphOf(...at.map((each) => stop(each, pick(levels)))),
      [...at.map((each) => platform(each, [pick(numbers)])), floors(...numbers)]
    );
    const all = [...landed.values()];
    expect([...landed.keys()]).toEqual(numbers);
    expect(all).toEqual([...all].sort((a, b) => a - b));
  }
});

const GUESS = new Map([
  [-2, -3],
  [-1, -1],
  [0, 0],
  [1, 2],
]);
const LEVELS = new Set([-3, -2, -1, 0, 1, 2]);

test("the reader's choice wins, for that floor alone", () => {
  const chosen = withChoices(GUESS, new Map([[-1, -2]]), LEVELS);
  expect([...chosen]).toEqual([
    [-2, { to: -3, chosen: false }],
    [-1, { to: -2, chosen: true }],
    [0, { to: 0, chosen: false }],
    [1, { to: 2, chosen: false }],
  ]);
  expect(floorsOn(chosen, -2)).toEqual([-1]);
  const senseless = new Map<number, number | null>([
    [-1, 9],
    [7, 1],
  ]);
  expect(withChoices(GUESS, senseless, LEVELS)).toEqual(
    withChoices(GUESS, new Map(), LEVELS)
  );
});

test('a level has just the floor that is chosen for it', () => {
  const choose = (
    before: Array<[number, number | null]>,
    level: number,
    floor: number | null
  ) =>
    Object.fromEntries(
      chooseFloor(
        withChoices(GUESS, new Map(before), LEVELS),
        GUESS,
        level,
        floor
      )
    );
  expect(choose([], -2, -1)).toEqual({ '-1': -2 });
  // What was there has no other place.
  expect(choose([], 2, 0)).toEqual({ 0: 2, 1: null });
  expect(choose([], 2, null)).toEqual({ 1: null });
  // It goes back to its own.
  expect(choose([[-1, -2]], -2, -2)).toEqual({ '-2': -2 });
  expect(choose([[-1, -2]], -2, null)).toEqual({});
  // Undone by hand, nothing is left of it.
  expect(
    choose(
      [
        [0, 2],
        [1, null],
      ],
      2,
      1
    )
  ).toEqual({});
  expect(choose([[-1, -2]], 0, null)).toEqual({ '-1': -2, 0: null });
});

test('every shape moves, both ends of a flight too, and what OSM says stays', () => {
  const stairs: StationShape = {
    ...platform(1, [-1, 0]),
    kind: 'stairs',
    form: 'line',
    ends: [-1, 0],
    geometry: {
      type: 'LineString',
      coordinates: [
        [LON, LAT],
        [LON + 10 * EAST, LAT],
      ],
    },
  };
  const all = setOf(platform(0, [0]), stairs);
  const moveTo = (first: number | null, last: number | null) =>
    moveShapes(
      all,
      new Map([
        [-1, { to: first, chosen: true }],
        [0, { to: last, chosen: true }],
      ])
    );
  const moved = moveTo(-3, -1);
  expect(moved.shapes.map(({ levels }) => levels)).toEqual([[-1], [-3, -1]]);
  expect(moved.shapes[1].ends).toEqual([-3, -1]);
  expect(moved.shapes.map(({ osmLevels }) => osmLevels)).toEqual([
    [0],
    [-1, 0],
  ]);

  const layout = layoutStation(graphOf(stop(0, '-1'), stop(0, '-3')));
  const drawn = shapesOnPlates(layout, moved);
  expect(drawn.plates.map(({ hits }) => hits.length)).toEqual([1, 0]);
  expect(drawn.plates.map(({ renumbered }) => renumbered)).toEqual([[0], [-1]]);
  expect(drawn.flights.map(({ rows }) => rows)).toEqual([[1, 0]]);

  // Stairs whose two floors land on one level lie on it.
  const flat = shapesOnPlates(layout, moveTo(-1, -1));
  expect(flat.flights).toEqual([]);
  expect(flat.plates[0].hits).toHaveLength(2);
  expect(flat.plates[0].renumbered).toEqual([0]);

  const gone = moveTo(-3, null);
  expect(gone.shapes.map(({ levels }) => levels)).toEqual([[], [-3]]);
  expect(gone.shapes[1].ends).toBeUndefined();
});

test('a platform on the level of a stop has its floor named there alone', () => {
  // OSM's 0 lands on -1; the platform names a stop on -3.
  const named = { ...platform(0, [0]), stopLevels: [-3] };
  const moved = moveShapes(
    setOf(named),
    new Map([[0, { to: -1, chosen: false }]])
  );
  expect(moved.shapes[0].levels).toEqual([-3]);
  const layout = layoutStation(graphOf(stop(0, '-1'), stop(0, '-3')));
  const { plates } = shapesOnPlates(layout, moved);
  expect(plates.map(({ hits }) => hits.length)).toEqual([0, 1]);
  expect(plates.map(({ renumbered }) => renumbered)).toEqual([[], []]);
});
