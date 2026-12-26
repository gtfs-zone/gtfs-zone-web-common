/** What of a drawing is at a point, from what the drawing is made of. No DOM. */

import type { Piece } from './diagram-camera';
import type { Point } from './diagram-layout';
import type { Sight } from './diagram-look';
import { nearestOnLine } from './diagram-pivot';
import type { Rect } from './diagram-svg';

type Line = readonly Point[];

/** Whether a point is within so many pixels of a line, but not past its ends. */
export const isOnLine = (line: Line, at: Point, reach: number): boolean =>
  line.slice(1).some((b, i) => {
    const a = line[i];
    const { share, far } = nearestOnLine(a, b, at);
    if (far > reach) {
      return false;
    }
    const isPast = (from: Point, to: Point) =>
      (at.x - from.x) * (to.x - from.x) + (at.y - from.y) * (to.y - from.y) < 0;
    return !(
      (share === 0 && i === 0 && isPast(a, b)) ||
      (share === 1 && i === line.length - 2 && isPast(b, a))
    );
  });

/** Whether a point is within closed rings and in none of their holes. */
export function isInRings(rings: readonly Line[], { x, y }: Point): boolean {
  let isInside = false;
  for (const ring of rings) {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const isCrossed =
        a.y > y !== b.y > y &&
        x < a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
      isInside = isInside !== isCrossed;
    });
  }
  return isInside;
}

export const isInBox = ({ x, y, w, h }: Rect, at: Point): boolean =>
  at.x >= x && at.x <= x + w && at.y >= y && at.y <= y + h;

/**
 * The piece that is meant at a point. A node or a pathway wins over the name of
 * a level and an OSM shape over it, unless a plate covers it too.
 */
export function pieceAt(
  pieces: readonly Piece[],
  at: Point,
  seen: Sight
): Piece | null {
  let top: Piece | null = null;
  for (const piece of [...pieces].reverse()) {
    if (piece.holds?.(at, seen)) {
      const { kind } = piece.thing;
      if (kind === 'node' || kind === 'pathway') {
        return piece;
      }
      top ??= piece;
      if (piece.isPlate) {
        break;
      }
    }
  }
  return top;
}
