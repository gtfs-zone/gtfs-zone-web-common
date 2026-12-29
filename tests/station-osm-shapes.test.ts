/**
 * At a station is what comes within 30 m of one of its stops, whole and whatever its
 * level, and a platform whose `ref` is a `stop_id` is on the level of that stop
 * (README, "OSM shapes"; ADR 0006 and 0008 of gtfs-zone-stations).
 */

import { expect, test } from 'vitest';
import {
  guessFloors,
  moveShapes,
  withChoices,
} from '../src/gtfs/station/floor-match';
import { shapePlaces, shapesAtStation } from '../src/gtfs/station/osm-shapes';
import { buildGraph } from '../src/gtfs/station/station-graph';
import type { LevelRow, StopRow } from '../src/gtfs/station/station-rows';
import type { OsmShape } from '../src/gtfs/station/station-shapes';
import { stationOf } from './station-fixture';

const [LON, LAT] = [13, 60];
const NORTH = 1 / 111_320;
/** At 60 degrees north a degree of longitude is half as long. */
const EAST = NORTH * 2;

const at = (x: number, y = 0) => [LON + x * EAST, LAT + y * NORTH];

const stop = (stop_id: string, x: number | null, more = {}) => {
  const [lon, lat] = x === null ? ['', ''] : at(x).map(String);
  return {
    stop_id,
    location_type: '0',
    parent_station: 'S',
    stop_lon: lon,
    stop_lat: lat,
    ...more,
  } as unknown as StopRow;
};
const STATION = stop('S', 500, { location_type: '1', parent_station: '' });

const graphOf = (...stops: StopRow[]) =>
  buildGraph(
    stationOf({
      stops: [STATION, ...stops],
      levels: ['-2', '-1', '0', '1', ''].map(
        (index) => ({ level_id: `L${index}`, level_index: index }) as LevelRow
      ),
    })
  );

/** From `x` on, 10 m to the north and as wide as it says. */
const area = (
  id: string,
  x: number,
  properties: Record<string, string>,
  width = 10
): OsmShape => ({
  id: `way/${id}`,
  geometry: {
    type: 'Polygon',
    coordinates: [[at(x), at(x + width), at(x + width, 10), at(x, 10), at(x)]],
  },
  properties,
});

const idsAt = (stops: StopRow[], ...features: OsmShape[]) =>
  shapesAtStation(graphOf(...stops), features).shapes.map(({ id }) => id);

test('what comes within 30 m of a stop is there, measured at its latitude', () => {
  const room = { indoor: 'room' };
  const stops = [stop('a', 0), stop('b', 200)];
  expect(
    idsAt(
      stops,
      area('near', 29, room),
      area('far', 31, room),
      area('at the other', 219, room),
      area('around', -500, room, 1000)
    )
  ).toEqual(['way/near', 'way/at the other', 'way/around']);
});

test('a building is there like anything else, and a part of one is not drawn', () => {
  const read = shapesAtStation(graphOf(stop('a', 0)), [
    area('beside', 20, { building: 'office' }),
    area('part', 0, { 'building:part': 'yes' }),
    area('far', 40, { indoor: 'room' }),
  ]);
  expect(read.shapes.map(({ id }) => id)).toEqual(['way/beside']);
  expect(read.kinds).toEqual(['building']);
});

test('the point of the station counts only where no stop has a position', () => {
  const [lon, lat] = at(0);
  const own = { lon: Number(at(500)[0]), lat: LAT };
  expect(shapePlaces(graphOf(stop('a', 0), stop('b', null)))).toEqual([
    { lon, lat },
  ]);
  expect(shapePlaces(graphOf(stop('b', null)))).toEqual([own]);
  expect(shapePlaces(graphOf())).toEqual([own]);
  const nowhere = stop('S', null, { location_type: '1', parent_station: '' });
  expect(shapePlaces(buildGraph(stationOf({ stops: [nowhere] })))).toEqual([]);
});

test('floors come from `level` and `repeat_on`', () => {
  const { shapes } = shapesAtStation(graphOf(stop('a', 0)), [
    area('1', 0, { indoor: 'room', level: '-1-1', repeat_on: '3;1' }),
    area('2', 0, { indoor: 'room', level: '0,5' }),
  ]);
  expect(shapes.map(({ osmLevels }) => osmLevels)).toEqual([[-1, 0, 1, 3], []]);
});

const PLATFORM = { railway: 'platform' };

/** The levels of one platform, once OSM's floors are on those of the feed. */
function levelsOf(tags: Record<string, string>, ...stops: StopRow[]) {
  const graph = graphOf(...stops);
  const read = shapesAtStation(graph, [area('1', 0, tags)]);
  const guess = guessFloors(graph, read.shapes);
  const levels = new Set([-2, -1, 0, 1]);
  const moved = (choices: Map<number, number | null>) =>
    moveShapes(read, withChoices(guess, choices, levels)).shapes[0];
  return { moved, ...moved(new Map()) };
}

test('a platform takes the level of the stop that its ref names', () => {
  const stops = [
    stop('NEC-1', 0, { level_id: 'L-1' }),
    stop('NEC-2', 5, { level_id: 'L-1' }),
    stop('other', 5, { level_id: 'L1' }),
  ];
  const named = levelsOf({ ...PLATFORM, ref: 'NEC-1; NEC-2' }, ...stops);
  expect(named.levels).toEqual([-1]);
  expect(named.osmLevels).toEqual([]);
  const byKey = { public_transport: 'platform', ref: 'x;NEC-1' };
  expect(levelsOf(byKey, ...stops).levels).toEqual([-1]);
  for (const ref of ['nec-1', 'NEC', 'NEC-1,NEC-2', '']) {
    expect(levelsOf({ ...PLATFORM, ref }, ...stops).levels).toEqual([]);
  }
});

test('stops on different levels put it on each of them', () => {
  const stops = [
    stop('a', 0, { level_id: 'L0' }),
    stop('b', 5, { level_id: 'L-1' }),
    stop('c', 5, { level_id: 'L0' }),
  ];
  const { levels } = levelsOf({ ...PLATFORM, ref: 'a;b;c' }, ...stops);
  expect(levels).toEqual([0, -1]);
});

test('the stop goes before a level tag, and before the choice of a floor', () => {
  const stops = [
    stop('a', 0, { level_id: 'L-2' }),
    ...[1, 2].map((x) => stop(`other ${x}`, x, { level_id: 'L1' })),
  ];
  const tags = { ...PLATFORM, level: '-1', ref: 'a' };
  const { levels, osmLevels, moved } = levelsOf(tags, ...stops);
  expect(levels).toEqual([-2]);
  expect(osmLevels).toEqual([-1]);
  expect(moved(new Map([[-1, 1]])).levels).toEqual([-2]);
  expect(moved(new Map([[-1, null]])).levels).toEqual([-2]);
});

test('a ref says nothing without a platform, a stop that boards and its level', () => {
  const [none, unnumbered, entrance] = [
    stop('1', 0),
    stop('1', 0, { level_id: 'L' }),
    stop('1', 0, { level_id: 'L-1', location_type: '2' }),
  ];
  const tags = { ...PLATFORM, level: '1', ref: '1' };
  for (const each of [none, unnumbered, entrance]) {
    expect(levelsOf(tags, each).levels).toEqual([1]);
  }
  const boards = stop('1', 0, { level_id: 'L-1' });
  const edge = { railway: 'platform_edge', ref: '1' };
  expect(levelsOf(edge, boards).levels).toEqual([]);
  const room = { indoor: 'room', ref: '1' };
  expect(levelsOf(room, boards).levels).toEqual([]);
});
