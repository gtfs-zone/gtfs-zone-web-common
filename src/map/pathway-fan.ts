/**
 * Where each line between two places of a station runs. One on its own is
 * straight. Several between the same two places fan out as smooth curves that
 * meet at their nodes.
 */

type Coord = [number, number];

const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LNG_EQUATOR = 111320;

/** Nodes closer than this are one place: a line between them would not show. */
const SAME_PLACE_M = 1;
/** Below this length a lone pathway is too short to carry an icon. */
const STUB_LENGTH_M = 4;

/** Distance between neighbouring curves, as a share of the distance spanned. */
const FAN_SPACING_SHARE = 0.2;
/** Of all the curves together, so a fan of many stays longer than it is wide. */
const FAN_WIDTH_SHARE = 0.4;
/** The least that keeps two icons apart from `PATHWAY_ICONS_CLEAR_ZOOM` on. */
const FAN_SPACING_MIN_M = 2.6;
const FAN_SPACING_MAX_M = 7;

const CURVE_STEPS = 20;

/** The zoom from which the icons of one fan no longer overlap, anywhere. */
export const PATHWAY_ICONS_CLEAR_ZOOM = 19;

export interface FanEdge {
  from: Coord;
  to: Coord;
}

export interface FanPath {
  /** From the edge's `from` to its `to`. */
  coords: Coord[];
  /** Too short to carry an icon. */
  stub: boolean;
  /** Meters between the middles of neighbours; 0 for one on its own. */
  gap: number;
}

/** Where one or more nodes of a station are. */
export interface Place {
  at: Coord;
  stop_ids: string[];
}

const metersPerDegLng = (lat: number): number =>
  METERS_PER_DEG_LNG_EQUATOR * Math.cos((lat * Math.PI) / 180);

export const distanceBetween = (a: Coord, b: Coord): number =>
  Math.hypot(...metersBetween(a, b));

/** From `a` to `b` in meters, east and north. */
function metersBetween(a: Coord, b: Coord): Coord {
  return [
    (b[0] - a[0]) * metersPerDegLng(a[1]),
    (b[1] - a[1]) * METERS_PER_DEG_LAT,
  ];
}

const compare = <T extends number | string>(a: T, b: T): number =>
  a < b ? -1 : a > b ? 1 : 0;

const comparePoints = (a: Coord, b: Coord): number =>
  compare(a[0], b[0]) || compare(a[1], b[1]);

/**
 * The places of one station's nodes from west to east, the same whatever order
 * the nodes come in.
 */
export function placesOf(nodes: ReadonlyMap<string, Coord>): Place[] {
  const places: Place[] = [];
  const sorted = [...nodes].sort(
    (a, b) => comparePoints(a[1], b[1]) || compare(a[0], b[0])
  );
  for (const [stop_id, at] of sorted) {
    let place: Place | undefined;
    for (let i = places.length - 1; i >= 0 && !place; i--) {
      const [east, north] = metersBetween(places[i].at, at);
      if (east >= SAME_PLACE_M) {
        break;
      }
      if (Math.hypot(east, north) < SAME_PLACE_M) {
        place = places[i];
      }
    }
    if (place) {
      place.stop_ids.push(stop_id);
    } else {
      places.push({ at, stop_ids: [stop_id] });
    }
  }
  return places;
}

/** A cubic from `a` to `b` whose controls are given in meters from each end. */
function curve(a: Coord, b: Coord, outA: Coord, outB: Coord): Coord[] {
  const [dx, dy] = metersBetween(a, b);
  const lng = metersPerDegLng(a[1]);
  const coords: Coord[] = [a];
  for (let step = 1; step < CURVE_STEPS; step++) {
    const t = step / CURVE_STEPS;
    const near = 3 * t * (1 - t) ** 2;
    const far = 3 * t ** 2 * (1 - t);
    const end = t ** 3;
    const x = near * outA[0] + far * (dx + outB[0]) + end * dx;
    const y = near * outA[1] + far * (dy + outB[1]) + end * dy;
    coords.push([a[0] + x / lng, a[1] + y / METERS_PER_DEG_LAT]);
  }
  coords.push(b);
  return coords;
}

/**
 * The paths of the lines between two places, side by side in the order given.
 * An edge may run either way and start and end at any node of its place.
 */
export function fanPathways(
  a: Coord,
  b: Coord,
  edges: readonly FanEdge[]
): FanPath[] {
  const [dx, dy] = metersBetween(a, b);
  const length = Math.hypot(dx, dy);
  const spacing = Math.min(
    FAN_SPACING_MAX_M,
    Math.max(
      FAN_SPACING_MIN_M,
      length * Math.min(FAN_SPACING_SHARE, FAN_WIDTH_SHARE / (edges.length - 1))
    )
  );
  const gap = edges.length > 1 ? spacing : 0;
  return edges.map(({ from, to }, index) => {
    const aside = (index - (edges.length - 1) / 2) * spacing;
    if (aside === 0) {
      const stub = edges.length === 1 && length < STUB_LENGTH_M;
      return { coords: [from, to], stub, gap };
    }
    // Off the fan's own axis, not the edge's: a row the other way round would
    // otherwise land on its sibling's side.
    const out = aside / 0.75;
    const [nx, ny] = [(-dy / length) * out, (dx / length) * out];
    const [ex, ey] = metersBetween(from, to);
    return {
      coords: curve(
        from,
        to,
        [nx + ex / 4, ny + ey / 4],
        [nx - ex / 4, ny - ey / 4]
      ),
      stub: false,
      gap,
    };
  });
}
