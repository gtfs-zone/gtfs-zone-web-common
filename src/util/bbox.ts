/**
 * Boxes and points a map may fit or zoom to. A point at exactly 0,0 (null
 * island) is bad data: it may still be drawn, but never grows a box, and a
 * box that reaches 0,0 is never fitted.
 */

/** `[west, south, east, north]`. */
export type BBox = [number, number, number, number];
/** `[[west, south], [east, north]]`, as `fitBounds` takes it. */
export type Corners = [[number, number], [number, number]];

/** True for a point at exactly 0,0. */
export function isNullIsland(lon: number, lat: number): boolean {
  return lon === 0 && lat === 0;
}

/** The point when it is finite and not 0,0, else null. */
export function fittablePoint(
  point: readonly [number, number] | null | undefined
): [number, number] | null {
  if (!point) {
    return null;
  }
  const [lon, lat] = point;
  return Number.isFinite(lon) && Number.isFinite(lat) && !isNullIsland(lon, lat)
    ? [lon, lat]
    : null;
}

/**
 * Grow `box` in place (or start one) to cover the point. Non-finite and 0,0
 * points are skipped.
 */
export function extendBBox(
  box: BBox | null,
  lon: number,
  lat: number
): BBox | null {
  if (
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    isNullIsland(lon, lat)
  ) {
    return box;
  }
  if (!box) {
    return [lon, lat, lon, lat];
  }
  if (lon < box[0]) {
    box[0] = lon;
  }
  if (lat < box[1]) {
    box[1] = lat;
  }
  if (lon > box[2]) {
    box[2] = lon;
  }
  if (lat > box[3]) {
    box[3] = lat;
  }
  return box;
}

/** A new box around both, either of which may be null. */
export function unionBBox(a: BBox | null, b: BBox | null): BBox | null {
  if (!a || !b) {
    return a ? [...a] : b ? [...b] : null;
  }
  return [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
  ];
}

/** `[[west, south], [east, north]]` as `[west, south, east, north]`. */
export function cornersToBBox(corners: Corners | null): BBox | null {
  return corners
    ? [corners[0][0], corners[0][1], corners[1][0], corners[1][1]]
    : null;
}

/** True when the box covers 0,0, edges included. */
export function reachesNullIsland(box: BBox): boolean {
  return box[0] <= 0 && box[2] >= 0 && box[1] <= 0 && box[3] >= 0;
}

/** The box as corners to fit, or null when absent, not finite or reaching 0,0. */
export function fittableBounds(box: BBox | null | undefined): Corners | null {
  if (!box || !box.every(Number.isFinite) || reachesNullIsland(box)) {
    return null;
  }
  return [
    [box[0], box[1]],
    [box[2], box[3]],
  ];
}
