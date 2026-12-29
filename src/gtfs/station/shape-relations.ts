/**
 * What an OSM shape has to do with the station's rows and with other shapes,
 * from positions and level numbers alone, OSM's being where `floor-match.ts` has
 * them land. A stop that lies within a shape is only that: nothing here says that
 * the two are the same thing. No DOM.
 */

import type { LevelRow, Place, StopRow } from './station-rows';
import { levelIndex, placeOf, type StationGraph } from './station-graph';
import { linesOf, type ShapeForm, type StationShape } from './station-shapes';

/** This close to a line, a point or an outline counts as on it, in metres. */
export const ON_METRES = 1;

const METRES = 111_320;

/**
 * Metres that a degree takes to the east and to the north at a latitude. Not less
 * than a hundredth at a pole, where a few metres would else be all longitudes.
 */
export const metresPerDegree = (lat: number) => ({
  east: METRES * Math.max(Math.cos((lat / 180) * Math.PI), 0.01),
  north: METRES,
});

/** The lines of a shape in metres around a place. */
function linesAround(shape: StationShape, { lon, lat }: Place) {
  const { east, north } = metresPerDegree(lat);
  return linesOf(shape.geometry).map((line) =>
    line.map(([x, y]) => [(x - lon) * east, (y - lat) * north])
  );
}

/** Metres from a place to the shape, 0 inside an area. */
export function distanceTo(shape: StationShape, place: Place): number {
  let nearest = Infinity;
  let inside = false;
  for (const line of linesAround(shape, place)) {
    let [ax, ay] = line[0];
    nearest = Math.min(nearest, Math.hypot(ax, ay));
    for (const [bx, by] of line.slice(1)) {
      const [dx, dy] = [bx - ax, by - ay];
      const along = -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1);
      const share = Math.min(1, Math.max(0, along));
      nearest = Math.min(nearest, Math.hypot(ax + share * dx, ay + share * dy));
      // Counts what a ray to the east crosses, so that holes are outside.
      if (ay > 0 !== by > 0 && ax - (ay * dx) / dy > 0) {
        inside = !inside;
      }
      [ax, ay] = [bx, by];
    }
  }
  return inside && shape.form === 'area' ? 0 : nearest;
}

const contains = (shape: StationShape, place: Place) =>
  shape.form === 'area' && distanceTo(shape, place) === 0;

const isOn = ({ levels }: StationShape, index: number | null) =>
  index !== null && levels.includes(index);

/**
 * The stops whose published position is in or on the shape, on a level that
 * one of the shape's floors lands on. An estimated
 * position or an unknown level says nothing.
 */
export function stopsWithin(
  { rows, levels }: StationGraph,
  shape: StationShape
): StopRow[] {
  return rows.stops.filter((stop) => {
    const place = placeOf(stop);
    return (
      place !== null &&
      isOn(shape, levelIndex(levels.get(stop.level_id ?? ''))) &&
      distanceTo(shape, place) <= ON_METRES
    );
  });
}

/** The feed's levels with exactly this number. */
export function levelsNumbered(
  { rows }: StationGraph,
  index: number
): LevelRow[] {
  return rows.levels.filter((level) => levelIndex(level) === index);
}

export function shapesOnLevel(
  shapes: readonly StationShape[],
  level: LevelRow | undefined
): StationShape[] {
  const index = levelIndex(level);
  return shapes.filter((shape) => isOn(shape, index));
}

/**
 * The shapes that have a corner in common with this one, which is how OSM joins
 * things. Two that are both on levels have to share one of those too.
 */
export function shapesTouching(
  shape: StationShape,
  shapes: readonly StationShape[]
): StationShape[] {
  const cornersOf = (each: StationShape) =>
    linesOf(each.geometry).flatMap((line) => line.map(String));
  const own = new Set(cornersOf(shape));
  return shapes.filter(
    (other) =>
      other !== shape &&
      (!shape.levels.length ||
        !other.levels.length ||
        shape.levels.some((level) => other.levels.includes(level))) &&
      cornersOf(other).some((corner) => own.has(corner))
  );
}

const FORM_RANKS: Record<ShapeForm, number> = { point: 0, line: 1, area: 2 };

const lengthOf = (line: number[][]) =>
  line
    .slice(1)
    .reduce(
      (sum, [x, y], i) => sum + Math.hypot(x - line[i][0], y - line[i][1]),
      0
    );

const areaOf = (ring: number[][]) =>
  Math.abs(
    ring
      .slice(1)
      .reduce((sum, [x, y], i) => sum + ring[i][0] * y - x * ring[i][1], 0)
  ) / 2;

/** Square metres of an area, metres of a line. */
function extentOf(shape: StationShape): number {
  const { geometry, form } = shape;
  const [[[lon, lat]]] = linesOf(geometry);
  const lines = linesAround(shape, { lon, lat });
  if (form !== 'area') {
    return lines.reduce((sum, line) => sum + lengthOf(line), 0);
  }
  // Of the rings of a polygon the first is around it and the others are holes.
  const outer = new Set(
    geometry.type === 'MultiPolygon'
      ? geometry.coordinates.map(([ring]) => ring)
      : linesOf(geometry).slice(0, 1)
  );
  return linesOf(geometry).reduce(
    (sum, ring, i) => sum + areaOf(lines[i]) * (outer.has(ring) ? 1 : -1),
    0
  );
}

const extents = new WeakMap<StationShape, number>();

/** Sorts the smallest first; a point is smaller than a line, a line than an area. */
export function bySize(a: StationShape, b: StationShape): number {
  const [x, y] = [a, b].map((shape) => {
    let extent = extents.get(shape);
    if (extent === undefined) {
      extents.set(shape, (extent = extentOf(shape)));
    }
    return extent;
  });
  return FORM_RANKS[a.form] - FORM_RANKS[b.form] || x - y;
}

/**
 * Which of the shapes near a place is meant: the smallest one there, so that a
 * stair wins over its hall. Those on the level that is lit come first, and an
 * area only next to the place gives way to what it is in.
 */
export function pickShape(
  shapes: readonly StationShape[],
  place: Place,
  level: number | null
): StationShape | null {
  const prefer = (
    pool: readonly StationShape[],
    test: (shape: StationShape) => boolean
  ) => {
    const preferred = pool.filter(test);
    return preferred.length ? preferred : pool;
  };
  const lit = prefer(
    shapes,
    (shape) => level === null || !shape.levels.length || isOn(shape, level)
  );
  const there = prefer(
    lit,
    (shape) => shape.form !== 'area' || contains(shape, place)
  );
  return [...there].sort(bySize)[0] ?? null;
}
