/** How a drawing is looked at: where it starts, and what counts as a drag. */

import type { Frame, Orbit, Pose, Spot } from './diagram-camera';
import type { Point } from './diagram-layout';
import type { Rect, Scene } from './diagram-svg';

export interface Look {
  zoom: number;
  x: number;
  y: number;
}

export interface Pane {
  width: number;
  height: number;
  /** Room at the top that the host's controls cover. */
  top: number;
}

/** The layers as they are looked at, which puts everything on the pane. */
export interface Sight {
  frame: Frame;
  look: Look;
  /** Where a spot is, in pixels of the pane. */
  at(spot: Spot): Point;
  /** The same for a point of the drawing. */
  on(point: Point): Point;
}

export function sightOf(frame: Frame, look: Look): Sight {
  const on = ({ x, y }: Point): Point => ({
    x: x * look.zoom + look.x,
    y: y * look.zoom + look.y,
  });
  return { frame, look, on, at: (spot) => on(frame.project(spot)) };
}

const DRAG_PX = 4;
const MARGIN = 12;

const spansFit = ({ w, h }: Rect, { width, height, top }: Pane) =>
  w <= width && h <= height - top;

/** Offset that puts `target` in the middle, without baring an edge for it. */
function centre(
  from: number,
  size: number,
  target: number,
  start: number,
  end: number
): number {
  if (size <= end - start) {
    return (start + end - size) / 2 - from;
  }
  const wanted = (start + end) / 2 - target;
  return Math.min(start - from, Math.max(end - from - size, wanted));
}

/** At full size: all of it when it fits, else the focus in the middle. */
export function startLook(
  { bounds, focus, anchor }: Pick<Scene, 'bounds' | 'focus' | 'anchor'>,
  pane: Pane
): Look {
  if (spansFit(bounds, pane)) {
    return { zoom: 1, x: 0, y: 0 };
  }
  const { width, height, top } = pane;
  const at = focus && spansFit(focus, pane) ? focus : (anchor ?? focus);
  const middle = at
    ? { x: at.x + at.w / 2, y: at.y + at.h / 2 }
    : { x: bounds.x + bounds.w / 2, y: bounds.y };
  return {
    zoom: 1,
    x: centre(bounds.x, bounds.w, middle.x, MARGIN, width - MARGIN),
    y: centre(bounds.y, bounds.h, middle.y, top, height - MARGIN),
  };
}

/** All of the drawing, however small that makes it. */
export function wholeLook(bounds: Rect, pane: Pane): Look {
  const { width, height, top } = pane;
  const zoom = Math.min(
    1,
    (width - 2 * MARGIN) / bounds.w,
    (height - top - MARGIN) / bounds.h
  );
  return zoom === 1
    ? { zoom, x: 0, y: 0 }
    : {
        zoom,
        x: (width - bounds.w * zoom) / 2 - bounds.x * zoom,
        y:
          top + (height - MARGIN - top - bounds.h * zoom) / 2 - bounds.y * zoom,
      };
}

/** As little smaller and as little moved as it takes to have `box` in sight. */
export function insideLook(box: Rect, pane: Pane): Look {
  const { width, height, top } = pane;
  const [w, h] = [width - 2 * MARGIN, height - top - MARGIN];
  const zoom = Math.min(1, w / box.w, h / box.h);
  const inside = (from: number, size: number, start: number, room: number) => {
    const rest = (1 - zoom) * (start + room / 2);
    const least = start - from * zoom;
    return Math.min(least + room - size * zoom, Math.max(least, rest));
  };
  return {
    zoom,
    x: inside(box.x, box.w, MARGIN, w),
    y: inside(box.y, box.h, top, h),
  };
}

/**
 * The look that leaves the station where it is and as large as it is when the
 * plates get another outline, which changes the scale and their heights. Those
 * cannot all stay, so what stays is the plate that has its own middle nearest
 * to the middle of the pane, by its level: other rows can add plates or take
 * some away.
 */
export function heldLook(
  before: Pose,
  after: Pose,
  orbit: Orbit,
  look: Look,
  { width, height }: Pane
): Look {
  const [from, to] = [before, after].map((pose) => pose.seenFrom(orbit, 1));
  const middle = { x: width / 2, y: height / 2 };
  const drawn = {
    x: (middle.x - look.x) / look.zoom,
    y: (middle.y - look.y) / look.zoom,
  };
  const spots = before.heights.flatMap((z, row) => {
    const now = after.levels.indexOf(before.levels[row]);
    return now < 0 ? [] : [{ ...from.spotAt(drawn, z), z: after.heights[now] }];
  });
  const held = spots.length
    ? spots.reduce((a, b) =>
        Math.hypot(b.x, b.y) < Math.hypot(a.x, a.y) ? b : a
      )
    : { ...from.spotAt(drawn, before.middle.z), z: after.middle.z };
  const at = to.project(held);
  const zoom = (look.zoom * from.scale) / to.scale;
  return { zoom, x: middle.x - at.x * zoom, y: middle.y - at.y * zoom };
}

/**
 * The same for the graph, which rows can lay out anew: the box nearest to the
 * middle of the pane stays, and names keep their size.
 */
export function heldGraphLook(
  before: Pick<Scene, 'boxes' | 'scale'>,
  after: Pick<Scene, 'boxes' | 'scale'>,
  look: Look,
  { width, height }: Pane
): Look {
  const zoom = (look.zoom * (before.scale ?? 1)) / (after.scale ?? 1);
  let held = { x: look.x, y: look.y };
  let nearest = Infinity;
  for (const [id, was] of before.boxes ?? []) {
    const is = after.boxes?.get(id);
    const far = Math.hypot(
      (was.x + was.w / 2) * look.zoom + look.x - width / 2,
      (was.y + was.h / 2) * look.zoom + look.y - height / 2
    );
    if (is && far < nearest) {
      nearest = far;
      held = {
        x: look.x + was.x * look.zoom - is.x * zoom,
        y: look.y + was.y * look.zoom - is.y * zoom,
      };
    }
  }
  return { zoom, ...held };
}

/** The look with another zoom that leaves a point of the pane as it is. */
export function zoomedLook(look: Look, zoom: number, around: Point): Look {
  const by = zoom / look.zoom;
  return {
    zoom,
    x: around.x - (around.x - look.x) * by,
    y: around.y - (around.y - look.y) * by,
  };
}

/** The look that leaves a spot where it is while the station turns. */
export function turnedLook(
  before: Frame,
  after: Frame,
  look: Look,
  pivot: Spot
): Look {
  const [from, to] = [before.project(pivot), after.project(pivot)];
  return {
    zoom: look.zoom,
    x: look.x + (from.x - to.x) * look.zoom,
    y: look.y + (from.y - to.y) * look.zoom,
  };
}

const MOST_ZOOM = 16;
/** Pixels for a metre up to which a large station can be zoomed in, too. */
const MOST_SCALE = 40;

/** From half the size that shows all of it to where a step fills the pane. */
export function zoomRange(
  { bounds, pose }: Pick<Scene, 'bounds' | 'pose'>,
  orbit: Orbit | null,
  pane: Pane
): [least: number, most: number] {
  if (!pose) {
    return [wholeLook(bounds, pane).zoom / 2, MOST_ZOOM];
  }
  const box = pose.boxIn(pose.seenFrom(orbit ?? pose.rest, 1));
  return [
    insideLook(box, pane).zoom / 2,
    Math.max(MOST_ZOOM, MOST_SCALE / pose.frame.scale),
  ];
}

export function isInView(at: Rect, look: Look, pane: Pane): boolean {
  const { zoom, x, y } = look;
  return (
    at.x * zoom + x >= 0 &&
    at.y * zoom + y >= 0 &&
    (at.x + at.w) * zoom + x <= pane.width &&
    (at.y + at.h) * zoom + y <= pane.height
  );
}

/** Tells a click from the end of a drag, which must not choose anything. */
export class Press {
  private start: Point = { x: 0, y: 0 };
  dragged = false;

  down(at: Point): void {
    this.start = at;
    this.dragged = false;
  }

  /** @returns whether the pointer is dragging by now */
  move(at: Point): boolean {
    this.dragged ||=
      Math.hypot(at.x - this.start.x, at.y - this.start.y) >= DRAG_PX;
    return this.dragged;
  }
}

/** Pixels that two fingers go around each other before it is no pinch. */
const TWIST_PX = 20;

/** Tells two fingers that turn from two that only pinch or drag. */
export class Twist {
  private turned = 0;
  private isTurning = false;

  start(): void {
    this.turned = 0;
    this.isTurning = false;
  }

  /**
   * One finger goes from `before` to `now` while the other rests.
   * @returns radians to turn by, clockwise on the screen
   */
  move(before: Point, now: Point, other: Point): number {
    const angle = (p: Point) => Math.atan2(p.y - other.y, p.x - other.x);
    const by = angle(now) - angle(before);
    const turn = Math.atan2(Math.sin(by), Math.cos(by));
    if (this.isTurning) {
      return turn;
    }
    this.turned += turn;
    const apart = Math.hypot(now.x - other.x, now.y - other.y);
    this.isTurning = Math.abs(this.turned) * apart >= TWIST_PX;
    return 0;
  }
}
