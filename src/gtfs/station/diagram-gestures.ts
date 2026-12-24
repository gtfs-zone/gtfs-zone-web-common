/**
 * Turns what pointers, the wheel and keys do on a drawing into what it is to
 * do: pan, zoom and turn, by the same gestures as a MapLibre map.
 */

import { orbitBy, orbitByDrag, type Orbit } from './diagram-camera';
import type { Point } from './diagram-layout';
import { Press, Twist } from './diagram-look';
import { Pinch, type WheelTurn } from './diagram-zoom';

/** All points are in the pane. */
export interface Steered {
  /** Whether what is drawn can be turned at all. */
  canTurn(): boolean;
  pan(dx: number, dy: number): void;
  /** Zooms by so many levels at once. */
  zoomBy(levels: number, around: Point): void;
  /** Goes there in a moment; around the middle without a point. */
  zoomStep(levels: number, by: 'double' | 'key', around?: Point): void;
  wheel(turn: WheelTurn, around: Point): void;
  /**
   * A drag that turns begins, at a point of the drawing or beside it: what it
   * turns around is chosen now, and kept until `release`.
   */
  grab(at: Point | null): void;
  turn(change: (orbit: Orbit) => Orbit): void;
  /** The last pointer is gone. */
  release(): void;
}

/** What a press of a key turns and tilts, in radians. */
const [KEY_TURN, KEY_TILT] = [Math.PI / 24, Math.PI / 36];
const ARROWS: Record<string, [turn: number, tilt: number]> = {
  ArrowLeft: [-KEY_TURN, 0],
  ArrowRight: [KEY_TURN, 0],
  ArrowUp: [0, -KEY_TILT],
  ArrowDown: [0, KEY_TILT],
};
/** By `key`, since a layout may have the plus with or without shift. */
const ZOOM_KEYS: Record<string, number> = { '+': 1, '=': 1, '-': -1, _: -1 };

/** Two taps are one double tap within so many ms and pixels. */
const [TAP_MS, TAP_PX] = [500, 30];

const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export class Gestures {
  private readonly pointers = new Map<number, Point>();
  private readonly press = new Press();
  private readonly compassPress = new Press();
  private readonly twist = new Twist();
  private readonly pinch = new Pinch();
  private isTurning = false;
  private isTwisting = false;
  /** Whether a pointer holds the compass. */
  private isCompassHeld = false;
  /** Whether more than one pointer was down since the first one. */
  private wasMany = false;
  private lastTap: { time: number; at: Point } | null = null;
  private doubleTapped = -Infinity;

  /**
   * @param pane what is dragged on
   * @param compass a control that turns the drawing from anywhere
   */
  constructor(
    private readonly pane: SVGSVGElement,
    compass: HTMLElement,
    private readonly steered: Steered
  ) {
    this.listenToPointers();
    this.listenToZoom();
    this.listenToCompass(compass);
    pane.addEventListener('keydown', (event) => {
      if (event.shiftKey) {
        this.turnByKey(event);
      }
      this.zoomByKey(event);
    });
    compass.addEventListener('keydown', (event) => {
      this.turnByKey(event);
      this.zoomByKey(event);
    });
  }

  /** Whether any pointer is down on the drawing. */
  get isPressed(): boolean {
    return this.pointers.size > 0;
  }

  /** Whether the reader still holds the drawing or the compass. */
  get isHeld(): boolean {
    return this.isPressed || this.isCompassHeld;
  }

  /** Whether the last press was a drag, whose end is no click. */
  get wasDragged(): boolean {
    return this.press.dragged;
  }

  private at(event: MouseEvent): Point {
    const { left, top } = this.pane.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  }

  private turnByKey(event: KeyboardEvent): void {
    const arrow = ARROWS[event.key];
    if (arrow && this.steered.canTurn()) {
      event.preventDefault();
      this.steered.turn((orbit) => orbitBy(orbit, ...arrow));
    }
  }

  private zoomByKey(event: KeyboardEvent): void {
    const levels = ZOOM_KEYS[event.key];
    // With one of these the browser zooms the page.
    if (levels && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      this.steered.zoomStep(event.shiftKey ? levels * 2 : levels, 'key');
    }
  }

  private listenToZoom(): void {
    const { pane, steered } = this;
    pane.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        steered.wheel(event, this.at(event));
      },
      { passive: false }
    );
    pane.addEventListener('dblclick', (event) => {
      event.preventDefault();
      const wasTapped = performance.now() - this.doubleTapped < TAP_MS;
      // Each click on a box has already opened or folded it.
      const isBox = (event.target as Element).closest('[data-box]');
      if (!wasTapped && !isBox) {
        steered.zoomStep(event.shiftKey ? -1 : 1, 'double', this.at(event));
      }
    });
  }

  /** Not every browser makes a `dblclick` of two taps. */
  private tapped(event: PointerEvent): void {
    const [at, time] = [this.at(event), performance.now()];
    const { lastTap } = this;
    const isBox = (event.target as Element).closest?.('[data-box]');
    if (
      event.pointerType !== 'touch' ||
      this.press.dragged ||
      this.wasMany ||
      isBox
    ) {
      this.lastTap = null;
    } else if (
      lastTap &&
      time - lastTap.time < TAP_MS &&
      apart(at, lastTap.at) < TAP_PX
    ) {
      this.lastTap = null;
      this.doubleTapped = time;
      this.steered.zoomStep(1, 'double', at);
    } else {
      this.lastTap = { time, at };
    }
  }

  private listenToPointers(): void {
    const { pane, pointers, press, steered } = this;
    pane.addEventListener('pointerdown', (event) => {
      const canTurn = steered.canTurn();
      if (event.button !== 0 && !(event.button === 2 && canTurn)) {
        return;
      }
      this.wasMany = pointers.size > 0;
      if (!this.wasMany) {
        press.down(this.at(event));
        this.isTurning =
          canTurn && (event.button === 2 || event.ctrlKey || event.shiftKey);
      }
      pointers.set(event.pointerId, this.at(event));
      this.twist.start();
      this.pinch.start();
      this.isTwisting = false;
    });
    pane.addEventListener('contextmenu', (event) => {
      if (steered.canTurn()) {
        event.preventDefault();
      }
    });
    pane.addEventListener('pointermove', (event) => {
      const before = pointers.get(event.pointerId);
      if (before) {
        this.moved(event, before);
      }
    });
    const end = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId) || pointers.size) {
        return;
      }
      if (event.type === 'pointerup') {
        this.tapped(event);
      }
      steered.release();
    };
    // On the window: a pointer that is not captured may be let go anywhere.
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  private moved(event: PointerEvent, before: Point): void {
    const { pointers, press, steered } = this;
    const now = this.at(event);
    const wasDragged = press.dragged;
    if (!press.move(now)) {
      return;
    }
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    pointers.set(event.pointerId, now);
    if (!wasDragged) {
      // Not before the drag: a captured pointer clicks the svg itself.
      pointers.forEach((_, id) => this.pane.setPointerCapture(id));
      if (this.isTurning && !other) {
        // What it took to tell a drag from a click is not turned at once.
        steered.grab(before);
        return;
      }
    }
    const [dx, dy] = [now.x - before.x, now.y - before.y];
    if (!other) {
      if (this.isTurning) {
        steered.turn((orbit) => orbitByDrag(orbit, dx, dy));
      } else {
        steered.pan(dx, dy);
      }
      return;
    }
    const middle = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
    steered.pan(dx / 2, dy / 2);
    const spread = (point: Point) => Math.max(1, apart(point, other));
    const levels = this.pinch.move(spread(before), spread(now));
    if (levels) {
      steered.zoomBy(levels, middle);
    }
    const turned = this.twist.move(before, now, other);
    if (turned && steered.canTurn()) {
      if (!this.isTwisting) {
        this.isTwisting = true;
        steered.grab(middle);
      }
      steered.turn((orbit) => orbitBy(orbit, -turned, 0));
    }
  }

  private listenToCompass(compass: HTMLElement): void {
    const { compassPress: press, steered } = this;
    let last = { x: 0, y: 0 };
    compass.addEventListener('pointerdown', (event) => {
      if (event.button === 0 && !this.isCompassHeld) {
        last = { x: event.clientX, y: event.clientY };
        press.down(last);
        compass.setPointerCapture(event.pointerId);
        this.isCompassHeld = true;
      }
    });
    compass.addEventListener('pointermove', (event) => {
      const now = { x: event.clientX, y: event.clientY };
      const wasDragged = press.dragged;
      if (!compass.hasPointerCapture(event.pointerId) || !press.move(now)) {
        return;
      }
      const [dx, dy] = [now.x - last.x, now.y - last.y];
      last = now;
      if (wasDragged) {
        steered.turn((orbit) => orbitByDrag(orbit, dx, dy));
      } else {
        steered.grab(null);
      }
    });
    compass.addEventListener('lostpointercapture', () => {
      this.isCompassHeld = false;
      steered.release();
    });
    compass.addEventListener('click', (event) => {
      // The end of a drag. A click by keyboard has no detail.
      if (press.dragged && event.detail) {
        event.stopPropagation();
      }
    });
  }
}
