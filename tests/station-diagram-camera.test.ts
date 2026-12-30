/**
 * The layers from any side: a frame is one parallel projection for the plates,
 * their marks and what stands between them, the reader is always above, and
 * what is nearer is drawn later (README.md, `diagram-camera.ts`).
 */

import { describe, expect, test } from 'vitest';
import {
  farthestFirst,
  frameOf,
  LEAST_PITCH,
  MOST_PITCH,
  orbitBy,
  orbitByDrag,
  type Orbit,
} from '../src/gtfs/station/diagram-camera';
import { layersScene } from '../src/gtfs/station/diagram-layers';
import { layoutStation } from '../src/gtfs/station/diagram-layout';
import { heldLook, insideLook, Twist } from '../src/gtfs/station/diagram-look';
import type { PlateShapes } from '../src/gtfs/station/plate-shapes';

import { buildGraph } from '../src/gtfs/station/station-graph';
import { DEEP } from './station-fixture';

const view = {
  scale: 3,
  pivot: { x: 5, y: -2, z: -10 },
  at: { x: 400, y: 300 },
};
const ORBITS: Orbit[] = [0, 1, 2.5, 4, 6].flatMap((yaw) =>
  [LEAST_PITCH, 0.5, 1, MOST_PITCH].map((pitch) => ({ yaw, pitch }))
);

/** Applies an SVG matrix. */
function through(transform: string, { x, y }: { x: number; y: number }) {
  const [a, b, c, d, e, g] = transform.match(/-?[\d.]+/g)!.map(Number);
  return { x: a * x + c * y + e, y: b * x + d * y + g };
}

describe.each(ORBITS)('from yaw $yaw and pitch $pitch', (orbit) => {
  const frame = frameOf(orbit, 1, view);

  test('the pivot stays, and up is up', () => {
    expect(frame.project(view.pivot)).toEqual(view.at);
    const above = frame.project({ ...view.pivot, z: 0 });
    expect(above.x).toBeCloseTo(view.at.x);
    expect(above.y).toBeLessThan(view.at.y);
  });

  test('a plate is where its spots are', () => {
    const spot = { x: 30, y: 40, z: -7 };
    const [plate, mark] = [
      through(frame.plane(spot.z), spot),
      frame.project(spot),
    ];
    expect(plate.x).toBeCloseTo(mark.x, 1);
    expect(plate.y).toBeCloseTo(mark.y, 1);
  });

  test('a point of the pane finds its spot again', () => {
    const spot = { x: 30, y: 40, z: -7 };
    const found = frame.spotAt(frame.project(spot), spot.z);
    expect(found.x).toBeCloseTo(spot.x);
    expect(found.y).toBeCloseTo(spot.y);
  });

  test('of two spots at one point, the higher is nearer', () => {
    const high = { x: 3, y: 4, z: 0 };
    const low = frame.spotAt(frame.project(high), -20);
    expect(frame.nearness(high)).toBeGreaterThan(frame.nearness(low));
  });

  test('of two spots at one height, the one lower on the pane is nearer', () => {
    const [a, b] = [
      { x: 0, y: 0, z: 0 },
      { x: 11, y: -23, z: 0 },
    ];
    const isLower = frame.project(b).y > frame.project(a).y;
    expect(frame.nearness(b) > frame.nearness(a)).toBe(isLower);
  });
});

test('things are drawn from the farthest to the nearest', () => {
  expect(farthestFirst([3, 1, 2, 1])).toEqual([1, 3, 2, 0]);
});

test('the reader stays between near side-on and near top-down', () => {
  const start = { yaw: 0, pitch: 0.5 };
  expect(orbitBy(start, 0, 9).pitch).toBe(MOST_PITCH);
  expect(orbitBy(start, 0, -9).pitch).toBe(LEAST_PITCH);
  expect(orbitBy(start, -1, 0).yaw).toBeCloseTo(2 * Math.PI - 1);
});

test('the near side follows a drag, and a drag up tilts to the side', () => {
  const start = { yaw: 0, pitch: 0.5 };
  const south = { ...view.pivot, y: view.pivot.y - 10 };
  const x = (orbit: Orbit) => frameOf(orbit, 1, view).project(south).x;
  expect(x(orbitByDrag(start, 20, 0))).toBeGreaterThan(x(start));
  expect(orbitByDrag(start, 0, -20).pitch).toBeLessThan(start.pitch);
});

test('two fingers turn only once they went around each other', () => {
  const twist = new Twist();
  const other = { x: 0, y: 0 };
  const at = (angle: number) => ({
    x: 100 * Math.cos(angle),
    y: 100 * Math.sin(angle),
  });
  expect(twist.move(at(0), at(0.1), other)).toBe(0);
  expect(twist.move(at(0.1), at(0.25), other)).toBe(0);
  expect(twist.move(at(0.25), at(0.3), other)).toBeCloseTo(0.05);
});

test('a drawing is made smaller only when it does not fit', () => {
  const pane = { width: 400, height: 500, top: 100 };
  const fits = { x: 20, y: 110, w: 300, h: 300 };
  expect(insideLook(fits, pane)).toEqual({ zoom: 1, x: 0, y: 0 });
  const large = { x: -300, y: 50, w: 1000, h: 300 };
  const { zoom, x, y } = insideLook(large, pane);
  expect(large.x * zoom + x).toBeGreaterThanOrEqual(0);
  expect((large.x + large.w) * zoom + x).toBeLessThanOrEqual(pane.width);
  expect(large.y * zoom + y).toBeGreaterThanOrEqual(pane.top);
});

const palette = {
  surface: '#fff',
  ground: '#eee',
  text: '#000',
  accent: '#00f',
  onAccent: '#fff',
};

const graph = buildGraph(DEEP);
const layout = layoutStation(graph);

function sceneOf(orbit: Orbit | null, wide = -1) {
  const shapes: PlateShapes = {
    plates: layout.rows.map((_, row) => ({
      paths: [],
      hits: [],
      renumbered: [],
      reached: row === wide ? [{ x: 900, y: 300 }] : [],
    })),
    shafts: [],
    flights: [
      {
        id: 'way/1',
        attributes: 'data-shape="way/1"',
        line: [
          { x: 0, y: 0 },
          { x: 9, y: 9 },
        ],
        rows: [layout.rows.length - 1, 0],
      },
    ],
    kinds: ['stairs'],
  };
  return layersScene(
    graph,
    layout,
    { type: 'station' },
    {
      width: 800,
      height: 600,
      top: 0,
      orbit,
      gap: 1,
      zoom: 1,
      shapes,
      hasLevelButtons: true,
      palette,
    }
  );
}

test('plates are drawn from the lowest up, with what is between them', () => {
  expect(layout.rows.length).toBeGreaterThan(1);
  const { markup, pose } = sceneOf(null);
  const parts = [
    ...markup.matchAll(/data-gap="(\d)"|data-level="([^"]*)" *data-tip/g),
  ];
  const kinds = parts.map(([, gap]) => (gap === undefined ? 'plate' : 'gap'));
  // Nothing hangs below the lowest plate.
  expect(kinds[0]).toBe('plate');
  expect(kinds.slice(0, 3)).toEqual(['plate', 'gap', 'plate']);
  expect(pose!.gaps.length).toBeGreaterThan(0);
});

test('a drawing that is turned is where a new one would be', () => {
  const still = sceneOf(null).pose!;
  const orbit = orbitBy(still.rest, 1, 0.3);
  const { pose } = sceneOf(orbit);
  const frame = still.seenFrom(orbit, 1);
  // The first movers are the flights and the links, which no label moves.
  const paths = (movers: typeof still.movers) =>
    movers.filter(({ attribute }) => attribute === 'd').slice(0, 2);
  expect(paths(still.movers).map((mover) => mover.at(frame))).toEqual(
    paths(pose!.movers).map((mover) => mover.at(pose!.frame))
  );
});

test('the station stays in place when a shape moves to another plate', () => {
  const pane = { width: 800, height: 600, top: 0 };
  const [before, after] = [0, 1].map((wide) => sceneOf(null, wide).pose!);
  for (const [orbit, look] of [
    [before.rest, { zoom: 1, x: 0, y: 0 }],
    [orbitBy(before.rest, 2, 0.5), { zoom: 3, x: -900, y: -400 }],
  ] as const) {
    const held = heldLook(before, after, orbit, look, pane);
    const [from, to] = [before, after].map((pose) => pose.seenFrom(orbit, 1));
    // A metre takes as many pixels, and one of the plates has not moved.
    expect(held.zoom * to.scale).toBeCloseTo(look.zoom * from.scale);
    const moves = before.heights.map((z, row) => {
      const was = from.project({ x: 5, y: 7, z });
      const is = to.project({ x: 5, y: 7, z: after.heights[row] });
      return Math.hypot(
        is.x * held.zoom + held.x - was.x * look.zoom - look.x,
        is.y * held.zoom + held.y - was.y * look.zoom - look.y
      );
    });
    expect(Math.min(...moves)).toBeCloseTo(0);
    const back = heldLook(after, before, orbit, held, pane);
    expect(back.zoom).toBeCloseTo(look.zoom);
  }
});
