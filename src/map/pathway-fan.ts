/**
 * Where each pathway of a station runs. One on its own is a straight line.
 * Several on the same path (between the same two places) fan out as smooth
 * curves that meet at their nodes, and pathways that end where they start (a
 * lift between two levels) become loops around the node.
 */

type Coord = [number, number];

const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LNG_EQUATOR = 111320;

/** Nodes this close are one place: a line between them would not show. */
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

const LOOP_REACH_MIN_M = 3.5;
const LOOP_REACH_MAX_M = 25;
const LOOP_HALF_ANGLE_MAX = Math.PI / 5;

const CURVE_STEPS = 20;

/** The zoom from which the icons of one fan no longer overlap, anywhere. */
export const PATHWAY_ICONS_CLEAR_ZOOM = 19;

export interface FanEdge {
  /** Orders the pathways of a fan, whatever the order of their rows. */
  id: string;
  from: Coord;
  to: Coord;
}

export interface FanPath {
  /** From the edge's `from` to its `to`. */
  coords: Coord[];
  /** Too short to carry an icon. */
  stub: boolean;
}

interface Place {
  at: Coord;
}

const metersPerDegLng = (lat: number): number =>
  METERS_PER_DEG_LNG_EQUATOR * Math.cos((lat * Math.PI) / 180);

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

/** One place per cluster of points, the same whatever order they come in. */
function placesOf(edges: readonly FanEdge[]): Map<Coord, Place> {
  const points = edges
    .flatMap(({ from, to }) => [from, to])
    .sort(comparePoints);
  const places: Place[] = [];
  const found = new Map<Coord, Place>();
  for (const point of points) {
    let place = places.find(
      ({ at }) => Math.hypot(...metersBetween(at, point)) < SAME_PLACE_M
    );
    if (!place) {
      place = { at: point };
      places.push(place);
    }
    found.set(point, place);
  }
  return found;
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

/** Loop `index` of `count` around one place, the first one to the north. */
function loop({ from, to }: FanEdge, index: number, count: number): Coord[] {
  const turn = (2 * Math.PI) / count;
  const reach =
    count === 1
      ? LOOP_REACH_MIN_M
      : Math.min(
          LOOP_REACH_MAX_M,
          Math.max(
            LOOP_REACH_MIN_M,
            FAN_SPACING_MIN_M / (2 * Math.sin(turn / 2))
          )
        );
  const half = Math.min(LOOP_HALF_ANGLE_MAX, turn * 0.4);
  // A cubic gets three quarters of the way to its controls.
  const out = reach / (0.75 * Math.cos(half));
  const at = (angle: number): Coord => [
    out * Math.sin(angle),
    out * Math.cos(angle),
  ];
  return curve(from, to, at(index * turn - half), at(index * turn + half));
}

/** The path of every edge, in the order given. */
export function fanPathways(edges: readonly FanEdge[]): FanPath[] {
  const placeOf = placesOf(edges);
  const paths = new Map<FanEdge, FanPath>();

  const fans = new Map<Place, Map<Place, FanEdge[]>>();
  for (const edge of edges) {
    const [a, b] = [placeOf.get(edge.from)!, placeOf.get(edge.to)!].sort(
      (one, two) => comparePoints(one.at, two.at)
    );
    let fromA = fans.get(a);
    if (!fromA) {
      fromA = new Map();
      fans.set(a, fromA);
    }
    const fan = fromA.get(b);
    if (fan) {
      fan.push(edge);
    } else {
      fromA.set(b, [edge]);
    }
  }

  for (const [a, fromA] of fans) {
    for (const [b, fan] of fromA) {
      fan.sort((one, two) => compare(one.id, two.id));
      if (a === b) {
        fan.forEach((edge, index) =>
          paths.set(edge, {
            coords: loop(edge, index, fan.length),
            stub: false,
          })
        );
        continue;
      }
      const [dx, dy] = metersBetween(a.at, b.at);
      const length = Math.hypot(dx, dy);
      const spacing = Math.min(
        FAN_SPACING_MAX_M,
        Math.max(
          FAN_SPACING_MIN_M,
          length *
            Math.min(FAN_SPACING_SHARE, FAN_WIDTH_SHARE / (fan.length - 1))
        )
      );
      fan.forEach((edge, index) => {
        const { from, to } = edge;
        const aside = (index - (fan.length - 1) / 2) * spacing;
        if (aside === 0) {
          const stub = fan.length === 1 && length < STUB_LENGTH_M;
          paths.set(edge, { coords: [from, to], stub });
          return;
        }
        // Off the fan's own axis, not the edge's: a row the other way round
        // would otherwise land on its sibling's side.
        const out = aside / 0.75;
        const [nx, ny] = [(-dy / length) * out, (dx / length) * out];
        const [ex, ey] = metersBetween(from, to);
        paths.set(edge, {
          coords: curve(
            from,
            to,
            [nx + ex / 4, ny + ey / 4],
            [nx - ex / 4, ny - ey / 4]
          ),
          stub: false,
        });
      });
    }
  }
  return edges.map((edge) => paths.get(edge)!);
}
