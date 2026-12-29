/**
 * OpenStreetMap and a feed number a station's floors on their own. This finds
 * for each OSM floor the `level_index` that it belongs to, and puts a reader's
 * corrections over that. Plain data in and out, no DOM.
 */

import { distanceTo } from './shape-relations';
import { levelIndex, placeOf, type StationGraph } from './station-graph';
import type { StationShape, StationShapes } from './station-shapes';

/** What a reader says of OSM floors: their `level_index`, or null for none. */
export type FloorChoices = ReadonlyMap<number, number | null>;

export interface Landing {
  /** The `level_index`, which the feed need not have; null for no level. */
  to: number | null;
  /** Set by the reader. */
  chosen: boolean;
}

/** Where each OSM floor of a station lands, by OSM's number, the lowest first. */
export type FloorMap = ReadonlyMap<number, Landing>;

/** A stop this close to a platform is compared with it, in metres. */
const NEAR_METRES = 8;

/** Boards passengers: a platform or a boarding area. */
export const BOARDING = ['', '0', '4'];

/** Only what OSM calls a platform, and not the line along its edge. */
export const isPlatform = ({ tags }: StationShape): boolean =>
  tags.railway === 'platform' || tags.public_transport === 'platform';

const ascending = (a: number, b: number) => a - b;

/** The smallest move first, and of two as small the one down. */
const byMove = (a: number, b: number) => Math.abs(a) - Math.abs(b) || a - b;

/** For each OSM floor, how many of its platforms are beside a stop of a level. */
export function floorVotes(
  { rows, levels }: StationGraph,
  shapes: readonly StationShape[]
): Map<number, Map<number, number>> {
  const stops = rows.stops.flatMap((stop) => {
    const index = levelIndex(levels.get(stop.level_id ?? ''));
    const place = placeOf(stop);
    return index !== null &&
      BOARDING.includes(stop.location_type ?? '') &&
      place
      ? [{ index, ...place }]
      : [];
  });
  const votes = new Map<number, Map<number, number>>();
  for (const shape of shapes) {
    if (!shape.osmLevels.length || !isPlatform(shape)) {
      continue;
    }
    const beside = new Set(
      stops
        .filter((stop) => distanceTo(shape, stop) <= NEAR_METRES)
        .map(({ index }) => index)
    );
    for (const floor of beside.size ? shape.osmLevels : []) {
      const counts = votes.get(floor) ?? new Map<number, number>();
      votes.set(floor, counts);
      for (const index of beside) {
        counts.set(index, (counts.get(index) ?? 0) + 1);
      }
    }
  }
  return votes;
}

/** The floors whose platforms say where they land, which keeps their order. */
function comparedFloors(
  votes: ReadonlyMap<number, ReadonlyMap<number, number>>
): Map<number, number> {
  const winners = [...votes].map(([floor, counts]) => {
    const [[to, count]] = [...counts].sort(
      ([a, countA], [b, countB]) =>
        countB - countA || byMove(a - floor, b - floor)
    );
    return { floor, to, count };
  });
  winners.sort(
    (a, b) => b.count - a.count || byMove(a.to - a.floor, b.to - b.floor)
  );
  const compared = new Map<number, number>();
  for (const { floor, to } of winners) {
    const keepsOrder = [...compared].every(([other, landed]) =>
      other < floor ? landed <= to : landed >= to
    );
    if (keepsOrder) {
      compared.set(floor, to);
    }
  }
  return compared;
}

/**
 * Where OSM's floors land by the feed's stops alone. A floor without a platform
 * to compare moves like the nearest one that has, and the street, 0, counts as
 * one that stays. No floor lands below a lower one.
 */
export function guessFloors(
  graph: StationGraph,
  shapes: readonly StationShape[]
): Map<number, number> {
  const compared = comparedFloors(floorVotes(graph, shapes));
  const known = [...new Map([[0, 0], ...compared])]
    .map(([floor, to]) => ({ floor, move: to - floor }))
    // From a mezzanine to a level: that says nothing of whole floors.
    .filter(({ move }) => Number.isInteger(move));
  const moveAt = (floor: number) =>
    known.reduce((a, b) =>
      (Math.abs(a.floor - floor) - Math.abs(b.floor - floor) ||
        byMove(a.move, b.move)) <= 0
        ? a
        : b
    ).move;
  const floors = [...new Set(shapes.flatMap(({ osmLevels }) => osmLevels))];
  const landed = new Map<number, number>();
  let below = -Infinity;
  for (const floor of floors.sort(ascending)) {
    const above = Math.min(
      ...[...compared].flatMap(([other, to]) => (other > floor ? [to] : []))
    );
    below =
      compared.get(floor) ??
      Math.min(above, Math.max(below, floor + (known.length && moveAt(floor))));
    landed.set(floor, below);
  }
  return landed;
}

/** @param levels every `level_index` of the station: no other can be chosen */
export function withChoices(
  guess: ReadonlyMap<number, number>,
  choices: FloorChoices,
  levels: ReadonlySet<number>
): FloorMap {
  return new Map(
    [...guess].map(([floor, guessed]) => {
      const choice = choices.get(floor);
      const chosen =
        choice === null || (choice !== undefined && levels.has(choice));
      return [floor, { to: chosen ? choice : guessed, chosen }];
    })
  );
}

/** The OSM floors that land on a level, the lowest first. */
export const floorsOn = (floors: FloorMap, level: number): number[] =>
  [...floors].flatMap(([floor, { to }]) => (to === level ? [floor] : []));

/**
 * The choices once `floor` alone is on a level, or none is with null. What was
 * there goes to where it is guessed to be, or to no level if that is here. A
 * choice that says the same as the guess is none.
 */
export function chooseFloor(
  floors: FloorMap,
  guess: ReadonlyMap<number, number>,
  level: number,
  floor: number | null
): Map<number, number | null> {
  const choices = new Map<number, number | null>();
  for (const [each, { to, chosen }] of floors) {
    if (chosen && to !== level) {
      choices.set(each, to);
    } else if (guess.get(each) === level) {
      choices.set(each, null);
    }
  }
  if (floor !== null) {
    choices.delete(floor);
    if (guess.get(floor) !== level) {
      choices.set(floor, level);
    }
  }
  return choices;
}

/**
 * A platform whose `ref` names stops stays on their levels, wherever its floors
 * land.
 *
 * @param shapes as `readShapes` gives them, on OSM's own floors
 */
export function moveShapes<S extends StationShapes>(
  shapes: S,
  floors: FloorMap
): S {
  const landing = (floor: number) => floors.get(floor)?.to ?? null;
  return {
    ...shapes,
    floors,
    shapes: shapes.shapes.map(({ ends, ...shape }) => {
      const [first, last] = ends?.map(landing) ?? [null, null];
      return {
        ...shape,
        levels: [
          ...new Set(
            shape.stopLevels ??
              shape.osmLevels.map(landing).filter((level) => level !== null)
          ),
        ],
        ...(first !== null && last !== null && { ends: [first, last] }),
      };
    }),
  };
}
