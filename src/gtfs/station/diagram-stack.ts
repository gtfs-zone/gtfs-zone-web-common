/**
 * How the plates of the layers are stacked: the outline and the height of each,
 * and the turn and the scale that show most of them at once. No DOM.
 */

import { roundedHull } from '../../map/station-hull';
import { frameOf } from './diagram-camera';
import type { Point, StationLayout } from './diagram-layout';
import { around } from './diagram-svg';
import type { PlateShapes } from './plate-shapes';

const FIRST_TURN = -Math.PI / 6;
/** Turns that are tried for the one that shows most, in radians. */
const TURNS = Array.from(
  { length: 12 },
  (_, i) => FIRST_TURN + (i * Math.PI) / 12
);
/** How far above the horizon the reader looks from at first, in radians. */
const PITCH = Math.PI / 6;
/** Room between two plates, as a share of what it takes to clear them. */
const GAPS = [0.4, 0.55, 0.7, 0.85, 1];
/** At least this much, in heights of the highest plate. */
const LEAST_GAP = 0.3;
/** How much further a focused level stands from the others. */
const OPENED = 1.35;
const MAX_SCALE = 14;

function hullOf(nodes: Point[], margin: number): Point[] {
  // Around 0, 0 a degree is as long both ways, so metres survive the trip.
  const [lon, lat] = [111_320, 110_540];
  const ring = roundedHull(
    nodes.map(({ x, y }) => [x / lon, y / lat]),
    margin
  );
  return (ring ?? []).map(([x, y]) => ({ x: x * lon, y: y * lat }));
}

/** Room between a shape and the edge of its plate, in metres. */
const SHAPE_RIM = 2;

const hullCache = new WeakMap<StationLayout | PlateShapes, Point[][]>();

/** Around the nodes of each row, and around its shapes where it has any. */
function hullsOf(
  layout: StationLayout,
  shapes: PlateShapes | null,
  rim: number
): Point[][] {
  const key = shapes ?? layout;
  let hulls = hullCache.get(key);
  if (!hulls) {
    hulls = layout.rows.map(({ nodes }, row) => {
      const hull = hullOf(nodes, rim);
      const reached = shapes?.plates[row].reached ?? [];
      return reached.length ? hullOf([...hull, ...reached], SHAPE_RIM) : hull;
    });
    hullCache.set(key, hulls);
  }
  return hulls;
}

/** Where a convex ring crosses the upright line at `x`; null beside it. */
function spanAt(ring: Point[], x: number): [low: number, high: number] | null {
  let [low, high] = [Infinity, -Infinity];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    if (a.x !== b.x && x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x)) {
      const y = a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
      [low, high] = [Math.min(low, y), Math.max(high, y)];
    }
  });
  return high >= low ? [low, high] : null;
}

/** How far the lower plate has to go down to come out from under the upper. */
function clearance(upper: Point[], lower: Point[]): number {
  let most = 0;
  for (const { x } of [...upper, ...lower]) {
    const [over, under] = [spanAt(upper, x), spanAt(lower, x)];
    if (over && under) {
      most = Math.max(most, over[1] - under[0]);
    }
  }
  return most;
}

interface Stack {
  /** Of each plate, downwards. */
  depth: number[];
  scale: number;
  /** Share of the nodes that no higher plate covers. */
  visible: number;
}

/** Few nodes tell as much about what is covered as many. */
const SAMPLE = 30;

function visibleShare(plates: Point[][], spots: Point[][], depth: number[]) {
  let [seen, all] = [0, 0];
  spots.forEach((points, row) => {
    const step = Math.ceil(points.length / SAMPLE) || 1;
    for (let i = 0; i < points.length; i += step) {
      const { x, y } = points[i];
      const covered = plates.slice(0, row).some((plate, upper) => {
        const span = spanAt(plate, x);
        const at = y + depth[row] - depth[upper];
        return span && at > span[0] && at < span[1];
      });
      // Every plate counts the same, or the small ones would not matter.
      const weight = step / points.length;
      all += weight;
      seen += covered ? 0 : weight;
    }
  });
  return seen / all;
}

/** Large plates and uncovered ones pull apart; this weighs the two. */
const worthOf = ({ scale, visible }: Stack) => Math.sqrt(scale) * visible ** 2;

/** The view last chosen for a station, since each zoom draws again. */
const views = new WeakMap<
  StationLayout,
  { key: string; angle: number; share: number }
>();

export interface StackOptions {
  /** Pixels there are for the plates. */
  room: { w: number; h: number };
  /** Times the default room between two plates. */
  gap: number;
  /** The row that stands apart from its neighbours; none for -1. */
  focusRow: number;
}

export interface PlateStack {
  /** Around each plate, in metres. */
  hulls: Point[][];
  /** Of each plate, in metres on the scale of the plates; 0 for the highest. */
  heights: number[];
  /** Pixels for a metre. */
  scale: number;
  yaw: number;
  pitch: number;
}

export function stackPlates(
  layout: StationLayout,
  shapes: PlateShapes | null,
  { room, gap, focusRow }: StackOptions
): PlateStack {
  const { rows } = layout;
  const hulls = hullsOf(layout, shapes, Math.max(4, layout.extent * 0.05));

  /** The plates seen from an angle, and how to stack them for a gap. */
  const seenFrom = (yaw: number) => {
    const { project } = frameOf({ yaw, pitch: PITCH }, 1, {
      scale: 1,
      pivot: { x: 0, y: 0, z: 0 },
      at: { x: 0, y: 0 },
    });
    const turn = ({ x, y }: Point) => project({ x, y, z: 0 });
    const plates = hulls.map((hull) => hull.map(turn));
    const spots = rows.map(({ nodes }) => nodes.map(turn));
    const least =
      LEAST_GAP * Math.max(...plates.map((plate) => around(plate)!.h));
    const clear = plates.map((lower, row) =>
      plates.slice(0, row).map((upper) => clearance(upper, lower))
    );
    return (share: number, factor: number, focused: number): Stack => {
      const depth = [0];
      for (let row = 1; row < plates.length; row++) {
        const beside = row === focused || row - 1 === focused;
        const wanted = beside ? Math.max(1, share) : share;
        const open = (beside ? OPENED : 1) * factor;
        depth.push(
          Math.max(
            depth[row - 1] + least * open,
            ...clear[row].map(
              (needed, upper) =>
                depth[upper] +
                needed *
                  (upper === row - 1 || row === focused ? wanted : share) *
                  open
            )
          )
        );
      }
      const box = around(
        plates.flatMap((plate, row) =>
          plate.map(({ x, y }) => ({ x, y: y + depth[row] }))
        )
      )!;
      const scale = Math.min(room.w / box.w, room.h / box.h, MAX_SCALE);
      return { depth, scale, visible: visibleShare(plates, spots, depth) };
    };
  };
  const bestGap = (stack: ReturnType<typeof seenFrom>) =>
    GAPS.map((share) => ({
      share,
      worth: worthOf(stack(share, 1, -1)),
    })).reduce((a, b) => (b.worth > a.worth ? b : a));
  // Does not depend on the focus, so that a click turns nothing.
  const chooseView = () => {
    const { angle } = TURNS.map((angle) => ({
      angle,
      worth: bestGap(seenFrom(angle)).worth,
    })).reduce((a, b) => (b.worth > a.worth * 1.03 ? b : a));
    return { angle, share: bestGap(seenFrom(angle)).share };
  };
  const key = `${room.w} ${room.h} ${Boolean(shapes)}`;
  let view = views.get(layout);
  if (view?.key !== key) {
    view = { key, ...chooseView() };
    views.set(layout, view);
  }
  const { depth, scale } = seenFrom(view.angle)(view.share, gap, focusRow);
  return {
    hulls,
    heights: depth.map((down) => -down / Math.cos(PITCH)),
    scale,
    yaw: view.angle,
    pitch: PITCH,
  };
}
