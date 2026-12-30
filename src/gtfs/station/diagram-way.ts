/** Where a line of the layers runs: straight, or one of two that bow apart. */

import type { Frame, Spot } from './diagram-camera';
import type { Point } from './diagram-layout';
import type { Sight } from './diagram-look';

/**
 * Between the middles of neighbouring lines that join the same two places: in
 * pixels, so that two icons have room, and as a share of their length, of which
 * all together take no more than the last.
 */
const FAN_PX = 24;
const FAN_SHARE = 0.2;
const FAN_WIDTH_SHARE = 0.4;

/** Few enough to be fast, and too many to see them. */
const CURVE_STEPS = 16;

export const between = (a: Spot, b: Spot, share: number): Spot => ({
  x: a.x + (b.x - a.x) * share,
  y: a.y + (b.y - a.y) * share,
  z: a.z + (b.z - a.z) * share,
});

/** The part of a curve from one share of it to another. */
const curveBetween = (
  [a, middle, b]: [Point, Point, Point],
  from: number,
  to: number
): Point[] =>
  Array.from({ length: CURVE_STEPS + 1 }, (_, i) => {
    const s = from + ((to - from) * i) / CURVE_STEPS;
    const at = (key: 'x' | 'y') =>
      (1 - s) ** 2 * a[key] + 2 * s * (1 - s) * middle[key] + s ** 2 * b[key];
    return { x: at('x'), y: at('y') };
  });

export interface Way {
  /** In pixels of the pane, all of it or from one share of it to another. */
  lineIn(seen: Sight, from?: number, to?: number): Point[];
  /** Where its icon is, in the units of the drawing. */
  iconIn(seen: Frame): Point;
  /** The way it runs there, in radians. */
  turnIn(seen: Frame): number;
  /** From end to end, in the units of the drawing. */
  lengthIn(seen: Frame): number;
}

/**
 * As on the map, two bow apart, symmetric around the straight line.
 *
 * @param aside steps to the right of the straight way, seen along the line
 * @param beside how many lines join these places
 */
export function wayBetween(
  a: Spot,
  b: Spot,
  aside: number,
  beside: number
): Way {
  const share = Math.min(FAN_SHARE, FAN_WIDTH_SHARE / Math.max(1, beside - 1));
  const curveIn = (seen: Frame): [Point, Point, Point] => {
    const [p, q] = [seen.project(a), seen.project(b)];
    const long = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    // The middle of the curve is half as far out as this.
    const bend = 2 * aside * Math.min(FAN_PX, long * share);
    return [
      p,
      {
        x: (p.x + q.x) / 2 - ((q.y - p.y) / long) * bend,
        y: (p.y + q.y) / 2 + ((q.x - p.x) / long) * bend,
      },
      q,
    ];
  };
  return {
    lineIn: ({ frame, on }, from = 0, to = 1) =>
      (aside
        ? curveBetween(curveIn(frame), from, to)
        : [between(a, b, from), between(a, b, to)].map(frame.project)
      ).map(on),
    iconIn(seen) {
      const [p, middle, q] = curveIn(seen);
      return {
        x: (p.x + q.x) / 4 + middle.x / 2,
        y: (p.y + q.y) / 4 + middle.y / 2,
      };
    },
    turnIn(seen) {
      const [p, , q] = curveIn(seen);
      return Math.atan2(q.y - p.y, q.x - p.x);
    },
    lengthIn(seen) {
      const [p, , q] = curveIn(seen);
      return Math.hypot(q.x - p.x, q.y - p.y);
    },
  };
}
