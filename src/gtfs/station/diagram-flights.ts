/**
 * Stairs that are mapped as a line: a ribbon around it with its steps, flat on
 * a plate or rising from one plate to another. Which stairs rise is decided in
 * `plate-shapes.ts`. No DOM.
 *
 * A step is square to the way. Around a bend it turns as the way does, up to
 * the line that halves the angle, like the winders of real stairs: so each step
 * is level and ends on the outline, from any side.
 */

import type { Spot } from './diagram-camera';
import type { Point } from './diagram-layout';

/** A straight part of a flight. */
export interface FlightRun {
  /** What it covers, up to the lines that halve the bends at its ends. */
  face: Spot[];
  /** Its outline, without what it shares with the next run. */
  edges: Spot[][];
  /** Edges of the steps, from one side to the other. */
  steps: Array<[Spot, Spot]>;
}

/** The part of a flight between two plates that follow each other. */
export interface FlightPiece {
  middle: Spot;
  /** The lowest first: a run is over those below it, from any side. */
  runs: FlightRun[];
}

/** More steps would only be a gray surface. */
const MOST_STEPS = 24;
/** Where the steps begin to turn: as far from a bend as this many times what
 * its inner side is shorter. */
const TURNING = 2;
/** Share of a straight part that the inner side of a bend may take off. */
const MOST_LOST = 0.8;
/** Half widths that a corner may stick out, for a way that turns back. */
const MOST_MITRE = 2;

/** A straight part of the way, with distances along all of it. */
interface Stretch {
  from: Point;
  /** One metre along it. */
  dx: number;
  dy: number;
  start: number;
  end: number;
  /** Metres for the bends at its start and its end to turn in; 0 for none. */
  reach: [number, number];
  /**
   * How much the inner side is shorter there for each metre to the left, by
   * which both parts end on the line that halves the angle.
   */
  slant: [number, number];
}

function stretchesOf(path: readonly Point[]): Stretch[] {
  const line = path.filter(
    ({ x, y }, i) => !i || x !== path[i - 1].x || y !== path[i - 1].y
  );
  let start = 0;
  const stretches = line.slice(1).map((to, i): Stretch => {
    const from = line[i];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const end = start + length;
    const stretch: Stretch = {
      from,
      dx: (to.x - from.x) / length,
      dy: (to.y - from.y) / length,
      start,
      end,
      reach: [0, 0],
      slant: [0, 0],
    };
    start = end;
    return stretch;
  });
  stretches.slice(1).forEach((after, i) => {
    const before = stretches[i];
    const turn = Math.atan2(
      before.dx * after.dy - before.dy * after.dx,
      before.dx * after.dx + before.dy * after.dy
    );
    const slant = Math.tan(turn / 2);
    after.slant[0] = before.slant[1] = Math.min(
      MOST_MITRE,
      Math.max(-MOST_MITRE, slant)
    );
  });
  for (const { slant, reach, start, end } of stretches) {
    const all = Math.abs(slant[0]) + Math.abs(slant[1]);
    slant.forEach((each, i) => {
      reach[i] = each ? ((end - start) * Math.abs(each)) / all : 0;
    });
  }
  return stretches;
}

/** A line across the stairs, level where they rise. */
interface Section {
  far: number;
  left: Point;
  right: Point;
}

/** Between two sections all lines across are evenly spread. */
function sectionsOf(stretch: Stretch, half: number): Section[] {
  const { from, dx, dy, start, end, reach, slant } = stretch;
  const across = (far: number, slanted = 0): Section => {
    const at = (left: number): Point => {
      const along = far - start + slanted * left;
      return {
        x: from.x + dx * along - dy * left,
        y: from.y + dy * along + dx * left,
      };
    };
    return { far, left: at(half), right: at(-half) };
  };
  const [first, last] = slant.map((each, i) =>
    Math.min(reach[i], TURNING * Math.abs(each) * half)
  );
  const straight = [
    ...(first ? [start + first] : []),
    ...(last ? [end - last] : []),
  ].filter((far) => far > start && far < end);
  return [
    across(start, slant[0]),
    ...straight.map((far) => across(far)),
    across(end, -slant[1]),
  ];
}

const between = (a: Point, b: Point, share: number): Point => ({
  x: a.x + (b.x - a.x) * share,
  y: a.y + (b.y - a.y) * share,
});

/** The line across at a distance that is within the sections. */
function sectionAt(sections: readonly Section[], far: number): Section {
  const after = Math.max(
    1,
    sections.findIndex((section) => section.far >= far)
  );
  const [a, b] = [sections[after - 1], sections[after]];
  const share = b.far > a.far ? (far - a.far) / (b.far - a.far) : 0;
  return {
    far,
    left: between(a.left, b.left, share),
    right: between(a.right, b.right, share),
  };
}

/**
 * The width for all of the stairs with which each bend has room to turn.
 * @param width metres across where the bends leave room
 * @param least the narrowest, whatever the bends
 */
export function widthOnPath(
  path: readonly Point[],
  width: number,
  least: number
): number {
  const room = stretchesOf(path).flatMap(({ reach, slant }) =>
    slant.map((each, i) =>
      each ? (2 * MOST_LOST * reach[i]) / Math.abs(each) : Infinity
    )
  );
  return Math.min(width, Math.max(least, Math.min(...room)));
}

/** Metres: stairs that are mapped as a line are drawn at least this wide. */
export const STAIR_WIDTH = 2.4;

/**
 * The way without a sideways end that is shorter than the stairs are wide. It
 * joins the line to another way, and drawn as stairs it would twist them.
 */
export function withoutStubs(path: readonly Point[]): Point[] {
  const line = [...path];
  const endsInStub = (): boolean => {
    const [a, b, c] = line.slice(-3);
    const [dx, dy, ex, ey] = [b.x - a.x, b.y - a.y, c.x - b.x, c.y - b.y];
    const turn = Math.atan2(dx * ey - dy * ex, dx * ex + dy * ey);
    return Math.hypot(ex, ey) < STAIR_WIDTH && Math.abs(turn) > Math.PI / 4;
  };
  for (let end = 0; end < 2; end++) {
    while (line.length > 2 && endsInStub()) {
      line.pop();
    }
    line.reverse();
  }
  return line;
}

/** What is drawn of a run at a point; null beside it. */
export function spotOnRun(
  { edges: [left, right] }: FlightRun,
  point: Point,
  project: (spot: Spot) => Point
): Spot | null {
  const corners = left.slice(1).flatMap((next, i) => [
    [left[i], right[i], next],
    [right[i], right[i + 1], next],
  ]);
  for (const [a, b, c] of corners) {
    const [p, q, r] = [a, b, c].map(project);
    const area = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const [dx, dy] = [point.x - p.x, point.y - p.y];
    const toB = (dx * (r.y - p.y) - dy * (r.x - p.x)) / area;
    const toC = ((q.x - p.x) * dy - (q.y - p.y) * dx) / area;
    if (toB >= 0 && toC >= 0 && toB + toC <= 1) {
      const at = (key: keyof Spot) =>
        a[key] + (b[key] - a[key]) * toB + (c[key] - a[key]) * toC;
      return { x: at('x'), y: at('y'), z: at('z') };
    }
  }
  return null;
}

/** Distances of evenly spread steps from one distance to another. */
const spread = (from: number, to: number, count: number): number[] =>
  Array.from(
    { length: count },
    (_, i) => from + ((to - from) * (i + 0.5)) / count
  );

/** The steps of stairs that lie flat, one for each two treads. */
export function flatSteps(
  path: readonly Point[],
  width: number,
  tread: number
): Array<[Point, Point]> {
  const stretches = stretchesOf(path);
  const length = stretches.at(-1)?.end ?? 0;
  const count = Math.max(1, Math.round(length / tread / 2));
  const steps = length ? spread(0, length, count) : [];
  return stretches.flatMap((stretch) => {
    const sections = sectionsOf(stretch, width / 2);
    return steps
      .filter((far) => far > stretch.start && far <= stretch.end)
      .map((far): [Point, Point] => {
        const { left, right } = sectionAt(sections, far);
        return [left, right];
      });
  });
}

/**
 * @param path from one end of the stairs to the other, in metres
 * @param ends heights of its first and its last point
 * @param heights of all plates; the flight is cut where it passes one
 */
export function flightPieces(
  path: readonly Point[],
  ends: readonly [number, number],
  heights: readonly number[],
  width: number,
  tread: number
): FlightPiece[] {
  const stretches = stretchesOf(path);
  const length = stretches.at(-1)?.end ?? 0;
  const rise = ends[1] - ends[0];
  if (!length || !rise) {
    return [];
  }
  const parts = stretches.map((stretch) => ({
    ...stretch,
    sections: sectionsOf(stretch, width / 2),
  }));
  const raised = ({ far, left, right }: Section): [Spot, Spot] => {
    const z = ends[0] + (rise * far) / length;
    return [
      { ...left, z },
      { ...right, z },
    ];
  };
  const cuts = heights
    .map((z) => ((z - ends[0]) / rise) * length)
    .filter((far) => far > 1e-6 && far < length - 1e-6)
    .sort((a, b) => a - b);
  return [0, ...cuts].map((from, i) => {
    const to = cuts[i] ?? length;
    const count = Math.round((to - from) / tread);
    const steps = spread(from, to, Math.min(MOST_STEPS, Math.max(3, count)));
    const runs = parts
      .filter(({ start, end }) => start < to && end > from)
      .map(({ start, end, sections }): FlightRun => {
        const [first, last] = [Math.max(from, start), Math.min(to, end)];
        const lines = [
          sectionAt(sections, first),
          ...sections.filter(({ far }) => far > first && far < last),
          sectionAt(sections, last),
        ].map(raised);
        const left = lines.map(([spot]) => spot);
        const right = lines.map(([, spot]) => spot);
        return {
          face: [...left, ...[...right].reverse()],
          edges: [
            left,
            right,
            ...(first === from ? [lines[0]] : []),
            ...(last === to ? [lines[lines.length - 1]] : []),
          ],
          steps: steps
            .filter((far) => far > start && far <= end)
            .map((far) => raised(sectionAt(sections, far))),
        };
      });
    const middle = (from + to) / 2;
    const { sections } = parts.find(({ end }) => middle <= end)!;
    const [a, b] = raised(sectionAt(sections, middle));
    return {
      middle: { ...between(a, b, 0.5), z: a.z },
      runs: rise > 0 ? runs : runs.reverse(),
    };
  });
}
