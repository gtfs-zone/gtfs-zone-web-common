/**
 * Stairs that are mapped as a line: their steps are evenly spread along it,
 * square to it away from its bends, level, and end on the outline, whose
 * corners are mitred. A flight ends on the two plates it joins (README.md,
 * `diagram-flights.ts`).
 */

import { describe, expect, test } from 'vitest';
import type { Spot } from '../src/gtfs/station/diagram-camera';
import {
  flatSteps,
  flightPieces,
  spotOnRun,
  widthOnPath,
  withoutStubs,
} from '../src/gtfs/station/diagram-flights';
import type { Point } from '../src/gtfs/station/diagram-layout';

const heights = [0, -10, -30];

/** As way/909201409 at Porter: the last metre is turned by a right angle. */
const HOOKED = [
  [0, 0],
  [1.2, -0.9],
  [6.5, -3.7],
  [11.4, -6.3],
  [14.4, -7.9],
  [14.9, -7],
].map(([x, y]) => ({ x, y }));
const PATHS: Array<[string, Point[]]> = [
  ['a straight way', [HOOKED[0], HOOKED[4]]],
  ['a hook at the end', HOOKED],
  [
    'two turns to one side',
    [
      { x: 0, y: 0 },
      { x: 12, y: 0 },
      { x: 12, y: 3 },
      { x: 2, y: 3 },
    ],
  ],
  [
    'two turns to both sides',
    [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 5, y: 2 },
      { x: 9, y: 2 },
    ],
  ],
];

const middleOf = (a: Point, b: Point) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});

/** Its nearest straight part: how far off, how far along, and its direction. */
function onPath(path: readonly Point[], { x, y }: Point) {
  let start = 0;
  const parts = path.slice(1).map((b, i) => {
    const a = path[i];
    const long = Math.hypot(b.x - a.x, b.y - a.y);
    const [dx, dy] = [(b.x - a.x) / long, (b.y - a.y) / long];
    const raw = (x - a.x) * dx + (y - a.y) * dy;
    const along = Math.min(long, Math.max(0, raw));
    const off = Math.hypot(a.x + dx * along - x, a.y + dy * along - y);
    const part = { off, far: start + along, dx, dy, along, long };
    start += long;
    return part;
  });
  return parts.reduce((a, b) => (b.off < a.off - 1e-9 ? b : a));
}

describe.each(PATHS)('%s', (_, path) => {
  const width = widthOnPath(path, 2.4, 0.6);
  const [piece, ...others] = flightPieces(path, [-10, 0], heights, width, 0.5);
  const steps = piece.runs.flatMap((run) => run.steps);

  test('is one flight with level steps, evenly spread along the way', () => {
    expect(others).toEqual([]);
    const fars = steps.map(([a, b]) => {
      expect(a.z).toBeCloseTo(b.z);
      const { off, far } = onPath(path, middleOf(a, b));
      expect(off).toBeCloseTo(0);
      return far;
    });
    const gaps = fars.slice(1).map((far, i) => far - fars[i]);
    for (const gap of gaps) {
      expect(gap).toBeCloseTo(gaps[0]);
    }
    for (const [i, [{ z }]] of steps.slice(1).entries()) {
      expect(z - steps[i][0].z).toBeCloseTo(steps[1][0].z - steps[0][0].z);
    }
  });

  test('has steps square to the way and as wide, away from its bends', () => {
    let square = 0;
    for (const [a, b] of steps) {
      const { dx, dy, along, long } = onPath(path, middleOf(a, b));
      const wide = Math.hypot(b.x - a.x, b.y - a.y);
      // The width of the ribbon, however the step crosses it.
      expect(Math.abs((b.x - a.x) * dy - (b.y - a.y) * dx)).toBeCloseTo(width);
      if (Math.min(along, long - along) >= width) {
        square++;
        expect((b.x - a.x) * dx + (b.y - a.y) * dy).toBeCloseTo(0);
        expect(wide).toBeCloseTo(width);
      }
    }
    expect(square).toBeGreaterThan(0);
  });

  test('has steps that end on its outline', () => {
    for (const { edges, steps } of piece.runs) {
      for (const step of steps) {
        step.forEach((end, side) => {
          const line = edges[side];
          const off = line.slice(1).map((b, i) => {
            const a = line[i];
            const share = (end.z - a.z) / (b.z - a.z);
            return share < -1e-9 || share > 1 + 1e-9
              ? Infinity
              : Math.hypot(
                  a.x + (b.x - a.x) * share - end.x,
                  a.y + (b.y - a.y) * share - end.y
                );
          });
          expect(Math.min(...off)).toBeCloseTo(0);
        });
      }
    }
  });

  test('has runs that meet without a gap and never fold', () => {
    const { runs } = piece;
    runs.slice(1).forEach(({ edges }, i) => {
      for (const side of [0, 1]) {
        const [end, start] = [runs[i].edges[side].at(-1)!, edges[side][0]];
        for (const key of ['x', 'y', 'z'] as const) {
          expect(start[key]).toBeCloseTo(end[key]);
        }
      }
    });
    for (const { edges, steps } of runs) {
      const { dx, dy } = onPath(path, middleOf(...(steps[0] ?? edges[2])));
      for (const line of edges.slice(0, 2)) {
        line.slice(1).forEach((b, i) => {
          const a = line[i];
          const ahead = (b.x - a.x) * dx + (b.y - a.y) * dy;
          expect(ahead).toBeGreaterThan(-1e-9);
        });
      }
    }
  });

  test('lies flat with the same steps', () => {
    const flat = flatSteps(path, width, 0.25);
    expect(flat.length).toBeGreaterThan(2);
    for (const [a, b] of flat) {
      const { off, dx, dy } = onPath(path, middleOf(a, b));
      expect(off).toBeCloseTo(0);
      expect(Math.abs((b.x - a.x) * dy - (b.y - a.y) * dx)).toBeCloseTo(width);
    }
  });
});

test('stairs are narrower only where a bend leaves less room', () => {
  expect(widthOnPath(PATHS[0][1], 2.4, 0.6)).toBe(2.4);
  expect(widthOnPath(HOOKED, 2.4, 0.6)).toBeLessThan(2.4);
  expect(widthOnPath(HOOKED, 2.4, 2)).toBe(2);
});

test('a flight begins and ends on its plates, at its published points', () => {
  const [{ runs }] = flightPieces(HOOKED, [-30, -10], heights, 2, 0.5);
  const [first, last] = [runs[0].edges.at(-1)!, runs.at(-1)!.edges.at(-1)!];
  expect(first.map(({ z }) => z)).toEqual([-30, -30]);
  expect(last.map(({ z }) => z)).toEqual([-10, -10]);
  expect(middleOf(first[0], first[1])).toEqual(HOOKED[0]);
  const { x, y } = middleOf(last[0], last[1]);
  expect(x).toBeCloseTo(14.9);
  expect(y).toBeCloseTo(-7);
});

test('a flight past a plate is cut where it goes through it', () => {
  const line = [
    { x: 0, y: 0 },
    { x: 30, y: 0 },
  ];
  const pieces = flightPieces(line, [0, -30], heights, 2, 0.5);
  const spans = pieces.map(({ runs }) => {
    const zs = runs.flatMap(({ face }) => face.map(({ z }) => Math.round(z)));
    return [Math.max(...zs), Math.min(...zs)];
  });
  expect(spans).toEqual([
    [0, -10],
    [-10, -30],
  ]);
  for (const { runs, middle } of pieces) {
    expect(heights).not.toContain(middle.z);
    expect(runs[0].steps.length).toBeGreaterThan(2);
  }
});

test('the runs of a flight are drawn from the lowest up, either way', () => {
  for (const ends of [
    [-10, 0],
    [0, -10],
  ] as const) {
    const [{ runs }] = flightPieces(HOOKED, ends, heights, 2, 0.5);
    const lows = runs.map(({ face }) => Math.min(...face.map(({ z }) => z)));
    expect(lows).toEqual([...lows].sort((a, b) => a - b));
  }
});

test('a short sideways end is not drawn as stairs, a longer turn is', () => {
  expect(withoutStubs(HOOKED)).toEqual(HOOKED.slice(0, -1));
  const reversed = [...HOOKED].reverse();
  expect(withoutStubs(reversed)).toEqual(reversed.slice(1));
  for (const [, path] of PATHS.filter(([, each]) => each !== HOOKED)) {
    expect(withoutStubs(path)).toEqual(path);
  }
});

test('stairs without a length or a rise are no flight', () => {
  const here = { x: 1, y: 1 };
  expect(flightPieces([here, here], [0, -10], heights, 2, 1)).toEqual([]);
  expect(flightPieces([here, HOOKED[5]], [0, 0], heights, 2, 1)).toEqual([]);
  expect(flatSteps([here, here], 2, 1)).toEqual([]);
});

test('a point on a run finds its spot, and one beside it none', () => {
  const [{ runs }] = flightPieces(PATHS[2][1], [-10, 0], heights, 2, 0.5);
  const flat = ({ x, y }: Spot) => ({ x, y });
  const [a, b] = runs[0].steps[2];
  const found = spotOnRun(runs[0], middleOf(a, b), flat)!;
  expect(found.z).toBeCloseTo(a.z);
  expect(spotOnRun(runs[0], { x: 5, y: 9 }, flat)).toBeNull();
});
