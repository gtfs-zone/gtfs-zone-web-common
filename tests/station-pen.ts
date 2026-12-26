/** Draws the layers without a canvas, for the tests in `station-*.test.ts`. */

import { expect } from 'vitest';
import type { Orbit } from '../src/gtfs/station/diagram-camera';
import type { Point } from '../src/gtfs/station/diagram-layout';
import { sightOf, type Look } from '../src/gtfs/station/diagram-look';
import type { Pen } from '../src/gtfs/station/diagram-pen';
import type { Scene } from '../src/gtfs/station/diagram-svg';
import { isSame, type Thing } from '../src/gtfs/station/diagram-thing';

export const WHOLE: Look = { zoom: 1, x: 0, y: 0 };

const INKS = {
  surface: 'surface',
  ground: 'ground',
  text: 'text',
  accent: 'accent',
  onAccent: 'onAccent',
  theme: 'light',
  font: 'sans-serif',
} as const;

/** What one piece of a drawing drew. */
export interface Drawn {
  thing: Thing;
  points: Point[];
  colors: string[];
  alphas: number[];
  /** Keys of the marks. */
  marks: string[];
  /** Names, their lines joined by spaces. */
  texts: string[];
}

function penFor(drawn: Drawn): Pen {
  const put = (points: readonly Point[], color?: string, alpha = 1) => {
    drawn.points.push(...points);
    drawn.alphas.push(alpha);
    if (color) {
      drawn.colors.push(color);
    }
  };
  const pen: Pen = {
    inks: INKS,
    line: (lines, { color, alpha }) => put(lines.flat(), color, alpha),
    area: (rings, { color, alpha }) => put(rings.flat(), color, alpha),
    cased: (line, { color, alpha }) => put(line, color, alpha),
    mark(mark, at, alpha, turn = 0) {
      expect(mark.shapes('light').length).toBeGreaterThan(0);
      expect(turn).not.toBeNaN();
      put([at], undefined, alpha);
      drawn.marks.push(mark.key);
    },
    name(lines, at, { color, alpha }) {
      put([at], color, alpha);
      drawn.texts.push(lines.join(' '));
    },
    within: (_, draw) => draw(),
    faded(alpha, draw) {
      drawn.alphas.push(alpha);
      draw(pen);
    },
  };
  return pen;
}

/** All pieces of a drawing, the farthest first. */
export function drawnOf(
  { pose }: Scene,
  {
    orbit = null,
    look = WHOLE,
    hovered = null,
  }: { orbit?: Orbit | null; look?: Look; hovered?: Thing | null } = {}
): Drawn[] {
  if (!pose) {
    return [];
  }
  const frame = pose.seenFrom(orbit ?? pose.frame.orbit, look.zoom);
  const seen = sightOf(frame, look);
  return pose.pieces(frame).map((piece) => {
    const drawn: Drawn = {
      thing: piece.thing,
      points: [],
      colors: [],
      alphas: [],
      marks: [],
      texts: [],
    };
    const isHovered = hovered !== null && isSame(piece.thing, hovered);
    piece.paint(penFor(drawn), seen, isHovered);
    if (piece.box) {
      const { x, y, w, h } = piece.box(seen);
      drawn.points.push({ x, y }, { x: x + w, y: y + h });
    }
    return drawn;
  });
}

export function expectNumbers(drawn: readonly Drawn[]): void {
  for (const { points, alphas } of drawn) {
    const numbers = [...points.flatMap(({ x, y }) => [x, y]), ...alphas];
    expect(numbers.every(Number.isFinite)).toBe(true);
  }
}
