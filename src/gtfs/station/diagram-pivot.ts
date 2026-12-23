/**
 * What the station turns around: what the reader looks at. It stays where it is
 * on the screen for as long as one drag goes on. No DOM.
 */

import type { Frame, Pose, Spot } from './diagram-camera';
import type { Point } from './diagram-layout';
import type { Look, Pane } from './diagram-look';

/** The nearest point of a line from `a` to `b`, as a share of it. */
export function nearestOnLine(
  a: Point,
  b: Point,
  { x, y }: Point
): { share: number; far: number } {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const along = ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1);
  const share = Math.min(1, Math.max(0, along));
  return {
    share,
    far: Math.hypot(a.x + dx * share - x, a.y + dy * share - y),
  };
}

const sidesOf = (ring: readonly Point[]): Array<[Point, Point]> =>
  ring.map((a, i) => [a, ring[(i + 1) % ring.length]]);

/** @param ring convex, in either direction */
export function isWithin(ring: readonly Point[], { x, y }: Point): boolean {
  const turns = sidesOf(ring).map(
    ([a, b]) => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)
  );
  return (
    ring.length > 2 &&
    (turns.every((turn) => turn >= 0) || turns.every((turn) => turn <= 0))
  );
}

/** What is left of a convex ring within a box. */
function cropped(
  ring: readonly Point[],
  [left, top]: [number, number],
  [right, bottom]: [number, number]
): Point[] {
  const edges: Array<(point: Point) => number> = [
    ({ x }) => x - left,
    ({ x }) => right - x,
    ({ y }) => y - top,
    ({ y }) => bottom - y,
  ];
  return edges.reduce<Point[]>(
    (rest, room) =>
      sidesOf(rest).flatMap(([a, b]) => {
        const [from, to] = [room(a), room(b)];
        const share = from / (from - to);
        const cut = {
          x: a.x + (b.x - a.x) * share,
          y: a.y + (b.y - a.y) * share,
        };
        return [...(from >= 0 ? [a] : []), ...(from * to < 0 ? [cut] : [])];
      }),
    [...ring]
  );
}

/** The spot of a plate in sight that is nearest to the middle of the pane. */
function spotInSight(
  pose: Pose,
  frame: Frame,
  { zoom, x, y }: Look,
  { width, height, top }: Pane
): Spot | null {
  const drawn = (px: number, py: number): [number, number] => [
    (px - x) / zoom,
    (py - y) / zoom,
  ];
  const [mx, my] = drawn(width / 2, (top + height) / 2);
  const middle = { x: mx, y: my };
  let best: { spot: Spot; far: number } | null = null;
  pose.outlines(frame).forEach((outline, row) => {
    const ring = cropped(outline, drawn(0, top), drawn(width, height));
    const nearest = isWithin(ring, middle)
      ? { at: middle, far: 0 }
      : sidesOf(ring)
          .map(([a, b]) => {
            const { share, far } = nearestOnLine(a, b, middle);
            const at = {
              x: a.x + (b.x - a.x) * share,
              y: a.y + (b.y - a.y) * share,
            };
            return { at, far };
          })
          .reduce<{ at: Point; far: number } | null>(
            (a, b) => (a && a.far <= b.far ? a : b),
            null
          );
    // A plate that covers this one there is as near, and came first.
    if (nearest && (!best || nearest.far < best.far)) {
      best = {
        spot: frame.spotAt(nearest.at, pose.heights[row]),
        far: nearest.far,
      };
    }
  });
  return (best as { spot: Spot } | null)?.spot ?? null;
}

/** For a drag on the drawing: what is under the pointer, else in sight. */
export function pivotAt(
  at: Point,
  pose: Pose,
  frame: Frame,
  look: Look,
  pane: Pane
): Spot {
  const point = {
    x: (at.x - look.x) / look.zoom,
    y: (at.y - look.y) / look.zoom,
  };
  return (
    pose.spotUnder(point, frame) ??
    spotInSight(pose, frame, look, pane) ??
    pose.middle
  );
}

/** Without a pointer: the focus, else the station's middle, else in sight. */
export function pivotInSight(
  pose: Pose,
  frame: Frame,
  look: Look,
  pane: Pane
): Spot {
  const isSeen = (spot: Spot | null): spot is Spot => {
    if (!spot) {
      return false;
    }
    const { x, y } = frame.project(spot);
    const [px, py] = [x * look.zoom + look.x, y * look.zoom + look.y];
    return px >= 0 && px <= pane.width && py >= 0 && py <= pane.height;
  };
  return (
    [pose.focus, pose.middle].find(isSeen) ??
    spotInSight(pose, frame, look, pane) ??
    pose.middle
  );
}
