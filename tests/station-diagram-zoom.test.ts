/**
 * The diagrams zoom as the map does (README.md, `diagram-zoom.ts`): the same
 * levels for the same turn of a wheel, of a trackpad and of two fingers, and
 * the same time to get there.
 */

import { describe, expect, test } from 'vitest';
import {
  cubicBezier,
  Pinch,
  STEPS,
  ZoomMotion,
  type WheelTurn,
} from '../src/gtfs/station/diagram-zoom';

const MIDDLE = { x: 0, y: 0 };
const free = (level: number) => level;
/** One small notch of a mouse wheel, away from the reader. */
const NOTCH = -4.000244140625;

const turn = (deltaY: number, more: Partial<WheelTurn> = {}): WheelTurn => ({
  deltaX: 0,
  deltaY,
  deltaMode: 0,
  shiftKey: false,
  ...more,
});

/** Runs until nothing moves. */
function settle(
  motion: ZoomMotion,
  now = 0,
  level = 0,
  within = free
): { level: number; took: number; levels: number[] } {
  const start = now;
  const levels = [];
  while (motion.isBusy) {
    now += 10;
    level = motion.frame(level, now, within);
    levels.push(level);
  }
  return { level, took: now - start, levels };
}

const zoomOf = (...turns: WheelTurn[]) => {
  const motion = new ZoomMotion(() => false);
  turns.forEach((each) => motion.wheel(each, MIDDLE, 0));
  return settle(motion);
};

describe('a wheel', () => {
  test('zooms in when turned away, by what MapLibre does', () => {
    expect(zoomOf(turn(NOTCH)).level).toBeCloseTo(0.0286, 4);
    expect(zoomOf(turn(30 * NOTCH)).level).toBeCloseTo(0.1796, 3);
    expect(zoomOf(turn(-30 * NOTCH)).level).toBeCloseTo(-0.1796, 3);
  });

  test('gets there in 200 ms, always further', () => {
    const { levels, took } = zoomOf(turn(30 * NOTCH));
    expect(took).toBe(200);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(levels[0]).toBeGreaterThan(0);
    expect(levels[0]).toBeLessThan(0.1);
  });

  test('goes on from where the tick before it was going', () => {
    const motion = new ZoomMotion(() => false);
    motion.wheel(turn(30 * NOTCH), MIDDLE, 0);
    let level = motion.frame(0, 50, free);
    level = motion.frame(level, 90, free);
    motion.wheel(turn(30 * NOTCH), MIDDLE, 100);
    const next = motion.frame(level, 100, free);
    expect(next).toBeGreaterThan(level);
    expect(settle(motion, 100, next).level).toBeCloseTo(2 * 0.1796, 3);
  });

  test('is finer with shift, also when that turns it sideways', () => {
    const fine = zoomOf(turn(120 * NOTCH, { shiftKey: true })).level;
    expect(fine).toBeCloseTo(zoomOf(turn(30 * NOTCH)).level);
    const sideways = { deltaX: 120 * NOTCH, shiftKey: true };
    expect(zoomOf(turn(0, sideways)).level).toBeCloseTo(fine);
    expect(zoomOf(turn(0, { deltaX: 9 })).level).toBe(0);
  });

  test('counts a line as 40 pixels', () => {
    const lines = zoomOf(turn(-3, { deltaMode: 1 })).level;
    expect(lines).toBeCloseTo(zoomOf(turn(-120)).level);
    expect(lines).toBeGreaterThan(0.1);
  });

  test('that turns once in uneven pixels is known after a moment', () => {
    const motion = new ZoomMotion(() => false);
    motion.wheel(turn(-100), MIDDLE, 0);
    expect(motion.frame(0, 20, free)).toBe(0);
    expect(motion.isBusy).toBe(true);
    expect(settle(motion, 20).level).toBeGreaterThan(0.1);
  });

  test('zooms at most one level in a frame', () => {
    expect(zoomOf(turn(9000 * NOTCH)).level).toBeCloseTo(1);
  });
});

test('a trackpad is followed at once', () => {
  const { level, levels } = zoomOf(turn(-2));
  expect(levels).toHaveLength(1);
  expect(level).toBeCloseTo(Math.log2(2 / (1 + Math.exp(-0.02))));
  // Larger steps in quick succession are a trackpad, too.
  const motion = new ZoomMotion(() => false);
  motion.wheel(turn(-10), MIDDLE, 0);
  motion.wheel(turn(-10), MIDDLE, 10);
  const both = motion.frame(0, 12, free);
  expect(both).toBeCloseTo(Math.log2(2 / (1 + Math.exp(-0.2))));
  expect(motion.isBusy).toBe(false);
});

test('the point to zoom around is kept until the wheel rests', () => {
  const motion = new ZoomMotion(() => false);
  motion.wheel(turn(NOTCH), { x: 5, y: 5 }, 0);
  motion.frame(0, 10, free);
  motion.wheel(turn(NOTCH), { x: 9, y: 9 }, 20);
  expect(motion.around).toEqual({ x: 5, y: 5 });
  settle(motion, 20);
  motion.wheel(turn(NOTCH), { x: 9, y: 9 }, 900);
  expect(motion.around).toEqual({ x: 9, y: 9 });
});

test.each([
  ['button', 500],
  ['double', 300],
  ['key', 300],
] as const)('a step by %s takes %i ms', (by, ms) => {
  const motion = new ZoomMotion(() => false);
  motion.to(1, 2, MIDDLE, 0, STEPS[by]);
  const { level, took } = settle(motion, 0, 1);
  expect(level).toBe(2);
  expect(took).toBe(ms);
});

test('with less motion every zoom is there in the next frame', () => {
  const motion = new ZoomMotion(() => true);
  motion.to(0, 1, MIDDLE, 0, STEPS.button);
  expect(settle(motion)).toMatchObject({ level: 1, took: 10 });
  motion.wheel(turn(30 * NOTCH), MIDDLE, 900);
  expect(settle(motion, 900).took).toBe(10);
});

test('nothing goes past the limits, nor waits behind them', () => {
  const motion = new ZoomMotion(() => false);
  const least = (level: number) => Math.min(0.1, level);
  for (let i = 0; i < 5; i++) {
    motion.wheel(turn(30 * NOTCH), MIDDLE, i);
    motion.frame(0, i, least);
  }
  const { level, took } = settle(motion, 5, 0, least);
  expect(level).toBe(0.1);
  motion.wheel(turn(-30 * NOTCH), MIDDLE, took + 5);
  expect(settle(motion, took + 5, level, least).level).toBeCloseTo(-0.0796, 3);
});

test('two fingers zoom by how far apart they get, once they pinch', () => {
  const pinch = new Pinch();
  pinch.start();
  expect(pinch.move(100, 104)).toBe(0);
  expect(pinch.move(104, 110)).toBeCloseTo(Math.log2(110 / 104));
  expect(pinch.move(110, 55)).toBeCloseTo(-1);
});

test('an easing is the curve that CSS calls ease', () => {
  const ease = cubicBezier(0.25, 0.1, 0.25, 1);
  expect([ease(0), ease(1)]).toEqual([0, 1]);
  expect(ease(0.5)).toBeCloseTo(0.8024, 3);
});
