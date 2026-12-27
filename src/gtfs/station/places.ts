/**
 * What joins the places of a station and what is within one. The one rule for
 * the map and the layers, which only differ in what a place is: on the map all
 * levels are one, in the layers each level has places of its own.
 */

import {
  drawnLines,
  isOneWay,
  pathwayConnections,
  pathwayIds,
  type ConnectedRow,
  type PathwayConnection,
} from '../pathway-connections';

/** One line of the drawing, which runs the way of its first row. */
export interface PlaceLine<R> {
  connections: PathwayConnection<R>[];
  /** Every connection runs the way of the line, and none back. */
  isOneWay: boolean;
}

export interface PlacePair<R> {
  /** Indexes of the two places, the lower one first. */
  a: number;
  b: number;
  /** One, or two side by side, see `drawnLines`. */
  lines: PlaceLine<R>[];
}

/** A place with several stops, or with pathways that start and end there. */
export interface PlaceStack {
  /** Index of the place. */
  place: number;
  /** Sorted, as `pathway_ids`. */
  stop_ids: string[];
  pathway_ids: string[];
  /**
   * Of the stops, without the station: its own marker already opens the page
   * that lists its nodes.
   */
  count: number;
}

/** @param rows a row with an end that is at none of the places is left out */
export function joinPlaces<R extends ConnectedRow>(
  station_id: string,
  places: ReadonlyArray<{ stop_ids: readonly string[] }>,
  rows: readonly R[]
): { pairs: PlacePair<R>[]; stacks: PlaceStack[] } {
  const placeOf = new Map<string, number>();
  places.forEach(({ stop_ids }, index) =>
    stop_ids.forEach((stop_id) => placeOf.set(stop_id, index))
  );
  const startOf = ({ from_stop_id }: R) => placeOf.get(String(from_stop_id));
  const inside = new Map<number, R[]>();
  const pairs = new Map<string, { a: number; b: number; members: R[] }>();
  for (const row of rows) {
    const [from, to] = [startOf(row), placeOf.get(String(row.to_stop_id))];
    if (from === undefined || to === undefined) {
      continue;
    }
    if (from === to) {
      inside.set(from, [...(inside.get(from) ?? []), row]);
      continue;
    }
    const [a, b] = from < to ? [from, to] : [to, from];
    const pair = pairs.get(`${a}|${b}`) ?? { a, b, members: [] };
    pair.members.push(row);
    pairs.set(`${a}|${b}`, pair);
  }
  const idOf = ({ pathway_id }: R) => String(pathway_id ?? '');
  return {
    pairs: [...pairs.values()].map(({ a, b, members }) => ({
      a,
      b,
      lines: drawnLines(
        pathwayConnections(
          members.sort((one, two) => (idOf(one) < idOf(two) ? -1 : 1))
        )
      ).map((connections) => ({
        connections,
        isOneWay: connections.every(
          (each) =>
            isOneWay(each) && startOf(each.row) === startOf(connections[0].row)
        ),
      })),
    })),
    stacks: places.flatMap(({ stop_ids }, place) => {
      const within = inside.get(place) ?? [];
      const count = stop_ids.filter((stop_id) => stop_id !== station_id).length;
      return count > 1 || within.length > 0
        ? [
            {
              place,
              stop_ids: [...stop_ids].sort(),
              pathway_ids: pathwayIds(within),
              count,
            },
          ]
        : [];
    }),
  };
}
