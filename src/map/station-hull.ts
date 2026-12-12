/**
 * The ground blob drawn under a station's internals: the convex hull of its
 * nodes, grown by a radius with round corners (the hull's Minkowski sum with a
 * disc). Two nodes give a pill, one node a disc.
 *
 * Works in a local equirectangular frame in meters around the points' mean
 * latitude, which is exact enough at station scale.
 */

const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LNG_EQUATOR = 111320;
/** Largest angle one arc segment of a rounded corner spans. */
const ARC_STEP_RAD = Math.PI / 12;

type Coord = [number, number];

/**
 * Andrew's monotone chain. Returns the hull counter-clockwise and unclosed:
 * two points when the input is collinear, one when it is a single point.
 */
function convexHull(points: Coord[]): Coord[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const unique = sorted.filter(
    (p, i) => i === 0 || p[0] !== sorted[i - 1][0] || p[1] !== sorted[i - 1][1]
  );
  if (unique.length < 3) {
    return unique;
  }
  const cross = (o: Coord, a: Coord, b: Coord) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const chain = (src: Coord[]): Coord[] => {
    const out: Coord[] = [];
    for (const p of src) {
      while (
        out.length >= 2 &&
        cross(out[out.length - 2], out[out.length - 1], p) <= 0
      ) {
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };

  return [...chain(unique), ...chain([...unique].reverse())];
}

/** Points of an arc around `center`, from angle `from` sweeping `sweep` CCW. */
function arc(
  center: Coord,
  radius: number,
  from: number,
  sweep: number
): Coord[] {
  const steps = Math.max(1, Math.ceil(sweep / ARC_STEP_RAD));
  const out: Coord[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = from + (sweep * i) / steps;
    out.push([
      center[0] + radius * Math.cos(a),
      center[1] + radius * Math.sin(a),
    ]);
  }
  return out;
}

/**
 * Closed ring around the given [lng, lat] points, `meters` clear of every one
 * of them, with round corners. Null for no points or a non-positive radius.
 */
export function roundedHull(points: Coord[], meters: number): Coord[] | null {
  if (points.length === 0 || !(meters > 0)) {
    return null;
  }
  const lat0 = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  const lng0 = points.reduce((sum, p) => sum + p[0], 0) / points.length;
  const mPerDegLng =
    METERS_PER_DEG_LNG_EQUATOR * Math.cos((lat0 * Math.PI) / 180);
  const toLocal = ([lng, lat]: Coord): Coord => [
    (lng - lng0) * mPerDegLng,
    (lat - lat0) * METERS_PER_DEG_LAT,
  ];
  const toLngLat = ([x, y]: Coord): Coord => [
    lng0 + x / mPerDegLng,
    lat0 + y / METERS_PER_DEG_LAT,
  ];

  const hull = convexHull(points.map(toLocal));
  const ring: Coord[] = [];
  if (hull.length === 1) {
    ring.push(...arc(hull[0], meters, 0, 2 * Math.PI).slice(0, -1));
  } else {
    // Each vertex gets an arc from the outward normal of the edge coming in to
    // the outward normal of the edge going out. On a CCW hull the outward
    // normal of edge (dx, dy) points at angle atan2(-dx, dy).
    const n = hull.length;
    const normalAngle = (a: Coord, b: Coord) =>
      Math.atan2(-(b[0] - a[0]), b[1] - a[1]);
    for (let i = 0; i < n; i++) {
      const prev = hull[(i - 1 + n) % n];
      const cur = hull[i];
      const next = hull[(i + 1) % n];
      const from = normalAngle(prev, cur);
      let sweep = normalAngle(cur, next) - from;
      while (sweep < 0) {
        sweep += 2 * Math.PI;
      }
      ring.push(...arc(cur, meters, from, sweep));
    }
  }
  const out = ring.map(toLngLat);
  out.push(out[0]);
  return out;
}
