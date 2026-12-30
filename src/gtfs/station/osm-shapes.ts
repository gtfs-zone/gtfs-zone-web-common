/**
 * Which of the OSM elements that `osm-cells.ts` loads are at a station, from the
 * rows of any feed. The rule is from ADR 0006 and 0008 of gtfs-zone-stations. No
 * DOM and no fetching.
 */

import { BOARDING, isPlatform } from './floor-match';
import { SHAPE_METRES } from './osm-cells';
import { distanceTo, metresPerDegree } from './shape-relations';
import { levelIndex, placeOf, type StationGraph } from './station-graph';
import type { Place } from './station-rows';
import {
  kindsOf,
  linesOf,
  readShapes,
  type OsmShape,
  type StationShape,
  type StationShapes,
} from './station-shapes';

/**
 * Where to look for shapes: at the stops in the station that have a position, or
 * at the station's own point when none has. Estimated positions do not count.
 */
export function shapePlaces({ rows, station }: StationGraph): Place[] {
  const inside = rows.stops.filter((stop) => stop !== station);
  const placed = inside.flatMap((stop) => placeOf(stop) ?? []);
  return placed.length ? placed : [placeOf(station) ?? []].flat();
}

/**
 * The shapes within `SHAPE_METRES` of a stop, on OSM's own floors: `guessFloors`,
 * `withChoices` and `moveShapes` put them on the feed's levels.
 */
export function shapesAtStation(
  graph: StationGraph,
  features: readonly OsmShape[]
): StationShapes {
  const places = shapePlaces(graph);
  const read = readShapes(features);
  const shapes = read.shapes
    .filter((shape) => isNear(shape, places))
    .map((shape) => {
      const stopLevels = levelsByRef(graph, shape);
      return stopLevels.length ? { ...shape, stopLevels } : shape;
    });
  return { ...read, shapes, kinds: kindsOf(shapes) };
}

function isNear(shape: StationShape, places: readonly Place[]): boolean {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of linesOf(shape.geometry).flat()) {
    west = Math.min(west, lon);
    south = Math.min(south, lat);
    east = Math.max(east, lon);
    north = Math.max(north, lat);
  }
  return places.some((place) => {
    const { lon, lat } = place;
    const metres = metresPerDegree(lat);
    const [x, y] = [SHAPE_METRES / metres.east, SHAPE_METRES / metres.north];
    // Most of a cell is far away. Without this a large station takes a second.
    return (
      lon >= west - x &&
      lon <= east + x &&
      lat >= south - y &&
      lat <= north + y &&
      distanceTo(shape, place) <= SHAPE_METRES
    );
  });
}

/**
 * The levels of the stops whose exact `stop_id` is in the `ref` of an OSM
 * platform, all of them when they differ: it is beside each of those stops.
 */
function levelsByRef(graph: StationGraph, shape: StationShape): number[] {
  if (!shape.tags.ref || !isPlatform(shape)) {
    return [];
  }
  const levels = shape.tags.ref.split(';').flatMap((ref) => {
    const stop = graph.stops.get(ref.trim());
    // An entrance can have a number that is also that of a platform.
    return stop && BOARDING.includes(stop.location_type ?? '')
      ? (levelIndex(graph.levels.get(stop.level_id ?? '')) ?? [])
      : [];
  });
  return [...new Set(levels)];
}
