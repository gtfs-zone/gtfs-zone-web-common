/**
 * How far a gesture zooms and how it gets there, as on a MapLibre map: a level
 * is a factor of 2, a wheel eases from tick to tick and a trackpad does not.
 * The caller asks for the level once in each animation frame while it `isBusy`.
 * No DOM and no clock of its own.
 */

import type { Point } from './diagram-layout';

/** What a wheel event says, apart from where. */
export interface WheelTurn {
  deltaX: number;
  deltaY: number;
  /** 1 for lines, else pixels. */
  deltaMode: number;
  shiftKey: boolean;
}

export type Easing = (share: number) => number;

/** Curve of CSS `cubic-bezier`: from 0, 0 to 1, 1 with two handles. */
export function cubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): Easing {
  const along = (a: number, b: number, s: number) =>
    3 * a * s * (1 - s) ** 2 + 3 * b * s ** 2 * (1 - s) + s ** 3;
  return (share) => {
    if (share <= 0 || share >= 1) {
      return share <= 0 ? 0 : 1;
    }
    let [low, high] = [0, 1];
    for (let i = 0; i < 24; i++) {
      const s = (low + high) / 2;
      if (along(x1, x2, s) < share) {
        low = s;
      } else {
        high = s;
      }
    }
    return along(y1, y2, (low + high) / 2);
  };
}

const EASE = cubicBezier(0.25, 0.1, 0.25, 1);
const EASE_OUT: Easing = (share) => share * (2 - share);

/** What moves by whole levels, how long it takes in ms, and how. */
export const STEPS = {
  button: { duration: 500, easing: EASE },
  double: { duration: 300, easing: EASE },
  key: { duration: 300, easing: EASE_OUT },
} as const;

/** What a notch of a mouse wheel is a multiple of, in Chromium and Safari. */
const NOTCH = 4.000244140625;
const LINE_PX = 40;
/** A wheel event after this many ms begins a new scroll. */
const PAUSE_MS = 400;
/** How long to wait for a second event, which tells the devices apart. */
const WAIT_MS = 40;
/** Pixels times ms between events; a wheel makes larger and rarer ones. */
const TRACKPAD_PACE = 200;
/** Levels for a pixel, before large turns are held back. */
const [WHEEL_RATE, TRACKPAD_RATE] = [1 / 450, 1 / 100];
/** How much slower it is with the shift key, for precision. */
const FINE = 4;
const WHEEL_MS = 200;
/** What of the way a tick has gone when its first frame is drawn, in ms. */
const HEAD_START_MS = 5;

/** Levels for so many pixels: at most one in a frame. */
const levelsFor = (pixels: number, rate: number): number =>
  Math.sign(pixels) * Math.log2(2 / (1 + Math.exp(-Math.abs(pixels) * rate)));

/** An easing that starts as fast as another one is by now. */
function goingOn(before: Easing, share: number): Easing {
  const speed = (before(share + 0.01) - before(share)) / 0.01;
  const angle = Math.atan(speed);
  return cubicBezier(0.27 * Math.cos(angle), 0.27 * Math.sin(angle), 0.25, 1);
}

interface Ease {
  from: number;
  to: number;
  start: number;
  duration: number;
  easing: Easing;
  /** Whether a wheel started it, which later ticks add to. */
  isWheel: boolean;
}

export class ZoomMotion {
  /** The point of the pane that stays where it is. */
  around: Point = { x: 0, y: 0 };
  private ease: Ease | null = null;
  private device: 'wheel' | 'trackpad' | null = null;
  /** Pixels turned that no frame has shown yet. */
  private pixels = 0;
  private lastTurn = -Infinity;
  /** The first event of a scroll, until it is known what it is from. */
  private first: { at: number; value: number; pixels: number } | null = null;

  /** @param isStill whether the reader asked for less motion */
  constructor(private readonly isStill: () => boolean) {}

  get isBusy(): boolean {
    return Boolean(this.ease || this.pixels || this.first);
  }

  stop(): void {
    this.ease = null;
    this.pixels = 0;
    this.first = null;
  }

  /** Goes to a level in one of the `STEPS`. */
  to(
    from: number,
    level: number,
    around: Point,
    now: number,
    { duration, easing }: { duration: number; easing: Easing }
  ): void {
    this.stop();
    this.around = around;
    this.ease = {
      from,
      to: level,
      start: now,
      duration: this.isStill() ? 0 : duration,
      easing,
      isWheel: false,
    };
  }

  wheel(turn: WheelTurn, around: Point, now: number): void {
    // Browsers turn a wheel sideways while shift is held.
    const isSideways = turn.shiftKey && !turn.deltaY;
    const delta = isSideways ? turn.deltaX : turn.deltaY;
    const value = delta * (turn.deltaMode === 1 ? LINE_PX : 1);
    if (!value) {
      return;
    }
    const pace = Math.abs((now - this.lastTurn) * value);
    const isNew = now - this.lastTurn > PAUSE_MS;
    this.lastTurn = now;
    if (!this.isBusy) {
      this.around = around;
    }
    const pixels = -value / (turn.shiftKey ? FINE : 1);
    if (value % NOTCH === 0) {
      this.device = 'wheel';
    } else if (Math.abs(value) < 4) {
      this.device = 'trackpad';
    } else if (isNew) {
      this.device = null;
      this.first = { at: now, value, pixels };
      return;
    } else {
      this.device ??= pace < TRACKPAD_PACE ? 'trackpad' : 'wheel';
    }
    this.pixels += pixels + (this.first?.pixels ?? 0);
    this.first = null;
  }

  /**
   * @param level where the zoom is
   * @param within what it is kept to
   * @returns where it is to be in this frame
   */
  frame(level: number, now: number, within: (level: number) => number): number {
    if (this.first && now - this.first.at >= WAIT_MS) {
      this.device = 'wheel';
      this.pixels += this.first.pixels;
      this.first = null;
    }
    if (this.pixels) {
      const { pixels, device } = this;
      this.pixels = 0;
      const isWheel = device === 'wheel' && Math.abs(pixels) > NOTCH;
      const by = levelsFor(pixels, isWheel ? WHEEL_RATE : TRACKPAD_RATE);
      const base = this.ease?.isWheel ? this.ease.to : level;
      const to = within(base + by);
      if (device === 'trackpad' || this.isStill()) {
        this.ease = null;
        return to;
      }
      const { ease } = this;
      this.ease = {
        from: level,
        to,
        start: this.lastTurn - HEAD_START_MS,
        duration: WHEEL_MS,
        easing: ease
          ? goingOn(ease.easing, (now - ease.start) / ease.duration)
          : EASE,
        isWheel: true,
      };
    }
    if (!this.ease) {
      return level;
    }
    const { from, to, start, duration, easing } = this.ease;
    const share = duration ? (now - start) / duration : 1;
    if (share >= 1) {
      this.ease = null;
      return within(to);
    }
    return within(from + (to - from) * easing(share));
  }
}

/** Levels that two fingers pinch before it counts, so that they can turn. */
const PINCH_LEVELS = 0.1;

/** Tells two fingers that pinch from two that only drag or turn. */
export class Pinch {
  private startSpread = 0;
  private isPinching = false;

  start(): void {
    this.startSpread = 0;
    this.isPinching = false;
  }

  /** @returns levels to zoom by for two fingers that are now so far apart */
  move(before: number, now: number): number {
    this.startSpread ||= before;
    this.isPinching ||=
      Math.abs(Math.log2(now / this.startSpread)) >= PINCH_LEVELS;
    return this.isPinching ? Math.log2(now / before) : 0;
  }
}
