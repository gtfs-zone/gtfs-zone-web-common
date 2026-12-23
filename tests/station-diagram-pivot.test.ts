/**
 * The station turns around what the reader looks at, which stays where it is
 * on the screen, also when the drawing is made anew afterwards; and it zooms
 * around a point that does the same (README.md, `diagram-pivot.ts`).
 */

import { describe, expect, test } from 'vitest';
import {
  orbitByDrag,
  type Frame,
  type Orbit,
} from '../src/gtfs/station/diagram-camera';
import { layersScene } from '../src/gtfs/station/diagram-layers';
import { layoutStation, type Point } from '../src/gtfs/station/diagram-layout';
import {
  turnedLook,
  zoomedLook,
  zoomRange,
  type Look,
} from '../src/gtfs/station/diagram-look';
import {
  isWithin,
  pivotAt,
  pivotInSight,
} from '../src/gtfs/station/diagram-pivot';
import type { StationFocus } from '../src/gtfs/station/spotlight';

import { buildGraph } from '../src/gtfs/station/station-graph';
import { DEEP } from './station-fixture';

const pane = { width: 800, height: 600, top: 100 };
const graph = buildGraph(DEEP);
const layout = layoutStation(graph);
const node = [...layout.nodes.values()].find(({ row }) => row > 0)!;
const STATION: StationFocus = { type: 'station' };
const NODE: StationFocus = { type: 'node', id: node.id };

const sceneOf = (
  state: StationFocus = STATION,
  orbit: Orbit | null = null,
  zoom = 1
) =>
  layersScene(graph, layout, state, {
    ...pane,
    orbit,
    gap: 1,
    zoom,
    shapes: null,
    palette: { surface: '', ground: '', text: '', accent: '', onAccent: '' },
  });
const { pose } = sceneOf();

const onPane = (
  frame: Frame,
  look: Look,
  spot: Parameters<Frame['project']>[0]
) => {
  const { x, y } = frame.project(spot);
  return { x: x * look.zoom + look.x, y: y * look.zoom + look.y };
};
function expectAt(a: Point, b: Point) {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
}

const LOOKS: Look[] = [
  { zoom: 1, x: 0, y: 0 },
  { zoom: 3, x: -900, y: -700 },
];

describe.each(LOOKS)('at zoom $zoom', (look) => {
  const rest = pose!.seenFrom(pose!.rest, look.zoom);
  const plates = pose!.outlines(rest).map((outline) => {
    const sum = outline.reduce((a, b) => ({ x: a.x + b.x, y: a.y + b.y }));
    return {
      x: (sum.x / outline.length) * look.zoom + look.x,
      y: (sum.y / outline.length) * look.zoom + look.y,
    };
  });

  test('a drag turns around what is under it, which stays there', () => {
    for (const at of plates) {
      const pivot = pivotAt(at, pose!, rest, look, pane);
      const start = onPane(rest, look, pivot);
      // A mark is grabbed by its middle.
      expect(Math.hypot(start.x - at.x, start.y - at.y)).toBeLessThan(12);
      let [orbit, now] = [pose!.rest, look];
      for (let i = 0; i < 40; i++) {
        const next = orbitByDrag(orbit, 9, i < 20 ? 4 : -7);
        const [before, after] = [orbit, next].map((each) =>
          pose!.seenFrom(each, look.zoom)
        );
        now = turnedLook(before, after, now, pivot);
        orbit = next;
        expectAt(onPane(after, now, pivot), start);
      }
      const anew = sceneOf(STATION, orbit, look.zoom).pose!;
      expectAt(onPane(anew.frame, now, pivot), start);
    }
  });

  test('the zoom leaves the point it is around', () => {
    const around = { x: 300, y: 250 };
    const spot = rest.spotAt(
      {
        x: (around.x - look.x) / look.zoom,
        y: (around.y - look.y) / look.zoom,
      },
      0
    );
    for (const zoom of [0.4, 1.7, 12]) {
      const frame = pose!.seenFrom(pose!.rest, zoom);
      expectAt(onPane(frame, zoomedLook(look, zoom, around), spot), around);
    }
  });
});

const rest = pose!.seenFrom(pose!.rest, 1);
const [whole] = LOOKS;

test('a mark is grabbed before the plate it is on', () => {
  const spot = { ...node, z: pose!.heights[node.row] };
  const lit = sceneOf(NODE).pose!;
  const found = lit.spotUnder(lit.frame.project(spot), lit.frame)!;
  expect(found.z).toBe(lit.heights[node.row]);
  expect(found.x).toBeCloseTo(node.x);
  expect(found.y).toBeCloseTo(node.y);
});

test('of the plates under the pointer the highest is grabbed', () => {
  const outlines = pose!.outlines(rest);
  const found = new Set<number>();
  for (let x = 0; x < pane.width; x += 20) {
    for (let y = 0; y < pane.height; y += 20) {
      const rows = outlines.flatMap((outline, row) =>
        isWithin(outline, { x, y }) ? [row] : []
      );
      const spot = pose!.spotUnder({ x, y }, rest);
      if (rows.length) {
        // What stands between two plates can be over the lower one.
        expect(spot!.z).toBeGreaterThanOrEqual(pose!.heights[rows[0]]);
        found.add(rows.length);
      }
    }
  }
  expect(found.size).toBeGreaterThan(0);
});

test('beside the station a drag turns it around the part in sight', () => {
  // Only the right end of the station is in the pane, at its left edge.
  const ends = pose!.outlines(rest).flat();
  const right = Math.max(...ends.map(({ x }) => x));
  const look = { zoom: 1, x: 40 - right, y: 0 };
  const at = { x: 790, y: 590 };
  const pivot = pivotAt(at, pose!, rest, look, pane);
  const seen = onPane(rest, look, pivot);
  expect(seen.x).toBeGreaterThanOrEqual(-1e-6);
  expect(seen.x).toBeLessThanOrEqual(40 + 1e-6);
  expect(seen.y).toBeGreaterThanOrEqual(pane.top - 1e-6);
  expect(seen.y).toBeLessThanOrEqual(pane.height + 1e-6);
  const row = pose!.heights.indexOf(pivot.z);
  expect(row).toBeGreaterThanOrEqual(0);
});

test('without a pointer it is the focus, the middle, or what is in sight', () => {
  const focused = sceneOf(NODE).pose!;
  const spot = { x: node.x, y: node.y, z: focused.heights[node.row] };
  expect(pivotInSight(focused, focused.frame, whole, pane)).toEqual(spot);
  expect(pivotInSight(pose!, rest, whole, pane)).toEqual(pose!.middle);
  const { x } = rest.project(pose!.middle);
  const beside = { zoom: 1, x: -x - 5, y: 0 };
  const pivot = pivotInSight(pose!, rest, beside, pane);
  expect(pivot).not.toEqual(pose!.middle);
  expect(onPane(rest, beside, pivot).x).toBeGreaterThanOrEqual(-1e-6);
  const away = { zoom: 1, x: 9000, y: 0 };
  expect(pivotInSight(pose!, rest, away, pane)).toEqual(pose!.middle);
});

test('the reader can zoom out past all of it, and in to a step', () => {
  const [least, most] = zoomRange(sceneOf(), null, pane);
  expect(least).toBeLessThanOrEqual(0.5);
  expect(most * pose!.frame.scale).toBeGreaterThanOrEqual(40);
  const bounds = { x: 0, y: 0, w: 8000, h: 500 };
  expect(zoomRange({ bounds }, null, pane)[0]).toBeLessThan(0.05);
});
