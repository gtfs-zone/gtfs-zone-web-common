/**
 * What joins the places of a station and what is within one. The one rule for
 * the map and the layers, which only differ in what a place is: on the map all
 * levels are one, in the layers each level has places of its own.
 */

import { pathwayWidth } from '../../marks/shapes';
import { DIAGRAM_ICON_PX, GRID, SPOT_ICONS } from '../../marks/tokens';
import {
  drawnLines,
  isOneWay,
  modeOf,
  pathwayConnections,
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

/** From the middle of a place to that of an icon there, on the icon's grid. */
export interface SpotOffset {
  x: number;
  y: number;
}

/**
 * The pathways of one mode that start and end at one place, whichever of its
 * stops they join: an icon with their number, since there is no line to draw.
 */
export interface PlaceSpot<R> {
  /** Index of the place. */
  place: number;
  mode: number;
  /** Sorted by id. */
  rows: R[];
  offset: SpotOffset;
}

/** A place with several stops that no icon stands for. */
export interface PlaceStack {
  /** Index of the place. */
  place: number;
  /** Sorted. */
  stop_ids: string[];
  /**
   * Of the stops, without the station: its own marker already opens the page
   * that lists its nodes.
   */
  count: number;
}

/**
 * Where the icons of a place go, by the numbers in them: side by side on it, or
 * below the marker that is there too.
 */
export function spotOffsets(
  counts: readonly number[],
  marker: keyof typeof SPOT_ICONS.below | null
): SpotOffset[] {
  const { gap, below } = SPOT_ICONS;
  const widths = counts.map(pathwayWidth);
  const all = widths.reduce((sum, width) => sum + width + gap, -gap);
  let left = -all / 2;
  return widths.map((width) => {
    const x = left + width / 2;
    left += width + gap;
    return { x, y: marker ? below[marker] : 0 };
  });
}

/** The same in pixels, for icons of the size that they have in the layers. */
export const spotPixels = ({ x, y }: SpotOffset): SpotOffset => ({
  x: (x * DIAGRAM_ICON_PX) / GRID,
  y: (y * DIAGRAM_ICON_PX) / GRID,
});

/** Where one more icon goes, right of the last one there. */
export const spotAfter = (
  last: { offset: SpotOffset; count: number },
  count: number
): SpotOffset => ({
  x:
    last.offset.x +
    (pathwayWidth(last.count) + pathwayWidth(count)) / 2 +
    SPOT_ICONS.gap,
  y: last.offset.y,
});

/**
 * @param rows a row with an end that is at none of the places is left out
 * @param isPlain whether a stop has no marker to keep where an icon of a pathway
 *   that it is an end of can stand for it
 */
export function joinPlaces<R extends ConnectedRow>(
  station_id: string,
  places: ReadonlyArray<{ stop_ids: readonly string[] }>,
  rows: readonly R[],
  isPlain: (stop_id: string) => boolean
): { pairs: PlacePair<R>[]; spots: PlaceSpot<R>[]; stacks: PlaceStack[] } {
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
  const byId = (one: R, two: R) => (idOf(one) < idOf(two) ? -1 : 1);
  const spots: PlaceSpot<R>[] = [];
  /** Of each place, the stops that keep their marker. */
  const kept = places.map(({ stop_ids }) => [...stop_ids].sort());
  for (const [place, within] of inside) {
    const ends = new Set(
      within.flatMap(({ from_stop_id, to_stop_id }) => [
        String(from_stop_id),
        String(to_stop_id),
      ])
    );
    kept[place] = kept[place].filter((id) => !ends.has(id) || !isPlain(id));
    const modes = new Map<number, R[]>();
    for (const row of within.sort(byId)) {
      modes.set(modeOf(row), [...(modes.get(modeOf(row)) ?? []), row]);
    }
    const icons = [...modes].sort(([a], [b]) => a - b);
    const offsets = spotOffsets(
      icons.map(([, own]) => own.length),
      kept[place].includes(station_id)
        ? 'station'
        : kept[place].length > 0
          ? 'stop'
          : null
    );
    icons.forEach(([mode, own], i) =>
      spots.push({ place, mode, rows: own, offset: offsets[i] })
    );
  }
  return {
    pairs: [...pairs.values()].map(({ a, b, members }) => ({
      a,
      b,
      lines: drawnLines(pathwayConnections(members.sort(byId))).map(
        (connections) => ({
          connections,
          isOneWay: connections.every(
            (each) =>
              isOneWay(each) &&
              startOf(each.row) === startOf(connections[0].row)
          ),
        })
      ),
    })),
    spots,
    stacks: kept.flatMap((stop_ids, place) => {
      const count = stop_ids.filter((stop_id) => stop_id !== station_id).length;
      return count > 1 ? [{ place, stop_ids, count }] : [];
    }),
  };
}
