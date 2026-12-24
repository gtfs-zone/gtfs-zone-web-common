/**
 * Where the layers are looked at from: a parallel projection of metres east,
 * north and up onto the pane, always from above. No DOM.
 */

import type { Point } from './diagram-layout';
import type { Rect } from './diagram-svg';

/** A place in the station: metres east, north and up. */
export interface Spot extends Point {
  z: number;
}

/** Both in radians. */
export interface Orbit {
  /** How far the station is turned, counterclockwise seen from above. */
  yaw: number;
  /** How far above the horizon the reader looks from. */
  pitch: number;
}

const DEGREE = Math.PI / 180;
export const [LEAST_PITCH, MOST_PITCH] = [8 * DEGREE, 85 * DEGREE];
/** What a pixel of a drag turns and tilts, as on a MapLibre map. */
const [YAW_PER_PX, PITCH_PER_PX] = [0.8 * DEGREE, 0.5 * DEGREE];

/** Turned and tilted by so much, within what can be looked at. */
export function orbitBy(
  { yaw, pitch }: Orbit,
  turn: number,
  tilt: number
): Orbit {
  const whole = 2 * Math.PI;
  return {
    yaw: (((yaw + turn) % whole) + whole) % whole,
    pitch: Math.min(MOST_PITCH, Math.max(LEAST_PITCH, pitch + tilt)),
  };
}

/** The side that is nearer to the reader follows the pointer. */
export const orbitByDrag = (orbit: Orbit, dx: number, dy: number): Orbit =>
  orbitBy(orbit, dx * YAW_PER_PX, dy * PITCH_PER_PX);

/** The station as seen from one orbit. */
export interface Frame {
  orbit: Orbit;
  /** How far the reader is zoomed in: marks and text keep their size. */
  zoom: number;
  /** Pixels for a metre that is not foreshortened, before the zoom. */
  scale: number;
  project(spot: Spot): Point;
  /** What is at a height, from metres to pixels, as an SVG transform. */
  plane(z: number): string;
  /** More is nearer to the reader. */
  nearness(spot: Spot): number;
  /** The spot at a height that is drawn at a point. */
  spotAt(point: Point, z: number): Spot;
}

const round = (value: number) => Math.round(value * 1e4) / 1e4;

/**
 * @param pivot the spot that stays where it is while the station turns
 * @param at the point of the pane where it is
 */
export function frameOf(
  orbit: Orbit,
  zoom: number,
  { scale, pivot, at }: { scale: number; pivot: Spot; at: Point }
): Frame {
  const [cos, sin] = [Math.cos(orbit.yaw), Math.sin(orbit.yaw)];
  const [flat, steep] = [Math.sin(orbit.pitch), Math.cos(orbit.pitch)];
  const away = ({ x, y }: Point) => (x - pivot.x) * sin + (y - pivot.y) * cos;
  const project = (spot: Spot): Point => ({
    x: at.x + ((spot.x - pivot.x) * cos - (spot.y - pivot.y) * sin) * scale,
    y: at.y - (away(spot) * flat + (spot.z - pivot.z) * steep) * scale,
  });
  return {
    orbit,
    zoom,
    scale,
    project,
    plane(z) {
      const { x, y } = project({ x: 0, y: 0, z });
      const turned = [cos, -sin * flat, -sin, -cos * flat];
      const values = [...turned.map((value) => value * scale), x, y];
      return `matrix(${values.map(round).join(' ')})`;
    },
    nearness: (spot) => (spot.z - pivot.z) * flat - away(spot) * steep,
    spotAt({ x, y }, z) {
      const right = (x - at.x) / scale;
      const back = ((at.y - y) / scale - (z - pivot.z) * steep) / flat;
      return {
        x: pivot.x + right * cos + back * sin,
        y: pivot.y - right * sin + back * cos,
        z,
      };
    },
  };
}

/** The order to draw things in, by how near each is: the farthest first. */
export const farthestFirst = (nearness: readonly number[]): number[] =>
  nearness.map((_, i) => i).sort((a, b) => nearness[a] - nearness[b] || a - b);

/** An attribute that follows the orbit and the zoom. */
export interface Mover {
  attribute: 'd' | 'transform';
  at(frame: Frame): string;
}

/** What it takes to look at a drawing from elsewhere without a new one. */
export interface Pose {
  /** What the drawing was made for. */
  frame: Frame;
  /** Where the reader starts. */
  rest: Orbit;
  seenFrom(orbit: Orbit, zoom: number): Frame;
  /** Of each plate, the highest first. */
  heights: readonly number[];
  /** The `level_index` of each plate; null for what has no known level. */
  levels: ReadonlyArray<number | null>;
  /** By the `data-mover` of the elements that carry the attribute. */
  movers: Mover[];
  /**
   * How near each child of a `data-gap` element is, which are the things
   * between two plates. All else is in the right order from any side, since
   * the reader is always above.
   */
  gaps: Array<(frame: Frame) => number[]>;
  /** Around the plates and the names beside them. */
  boxIn(frame: Frame): Rect;
  /** Of each plate, the highest first. */
  outlines(frame: Frame): Point[][];
  /** What is on top at a point of the drawing; null beside the station. */
  spotUnder(point: Point, frame: Frame): Spot | null;
  /** The middle of all plates. */
  middle: Spot;
  /** The middle of what is in focus. */
  focus: Spot | null;
}
