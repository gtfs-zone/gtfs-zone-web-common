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
 * What wins where several are hit, as on the map: a number, a stop on its mark
 * or an icon in its place, a pathway, a stop beside its mark, and then what is on top.
 */
function rankOf(
  { thing: { kind }, isStop, isOnStops }: Piece,
  hit: true | 'near'
) {
  // An icon of the host is over the numbers of the station.
  if (kind === 'stack' || (isOnStops && kind === 'mark')) {
    return 0;
  }
  if (isOnStops) {
    return 1;
  }
  if (kind === 'node' || isStop) {
    return hit === 'near' ? 3 : 1;
  }
  return kind === 'pathway' || kind === 'mark' ? 2 : 4;
}

/** The piece that is meant at a point. A plate covers what is below it. */
export function pieceAt(
  pieces: readonly Piece[],
  at: Point,
  seen: Sight
): Piece | null {
  let best: { piece: Piece; rank: number } | null = null;
  for (const piece of [...pieces].reverse()) {
    const hit = piece.holds?.(at, seen);
    if (hit) {
      const rank = rankOf(piece, hit);
      if (!best || rank < best.rank) {
        best = { piece, rank };
      }
      if (piece.isPlate) {
        break;
      }
    }
  }
  return best && best.piece;
}
