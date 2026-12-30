/**
 * Where the layers are looked at from: a parallel projection of metres east,
 * north and up onto the pane, always from above. No DOM.
 */

import type { Point } from './diagram-layout';
import type { Sight } from './diagram-look';
import type { Pen } from './diagram-pen';
import type { Rect } from './diagram-svg';
import type { Thing } from './diagram-thing';
import type { StationTarget } from './station-views';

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
  /** More is nearer to the reader. */
  nearness(spot: Spot): number;
  /** The spot at a height that is drawn at a point. */
  spotAt(point: Point, z: number): Spot;
}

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

/** A part of the drawing that is one in the order of drawing. */
export interface Piece {
  thing: Thing;
  /** Covers what is below it from the pointer. */
  isPlate?: boolean;
  /** A stop's mark in the host's overlay, for the pointer as a node. */
  isStop?: boolean;
  /** An icon in the host's overlay, which is over the stops of the station. */
  isOverStops?: boolean;
  paint(pen: Pen, seen: Sight, isHovered: boolean): void;
  /**
   * Whether a point of the pane is on it; without it nothing is. `near` is beside
   * a stop's mark, where a pathway wins.
   */
  holds?(at: Point, seen: Sight): boolean | 'near';
  /** Of what it stands for, the rows that are meant at a point. */
  meantAt?(at: Point, seen: Sight): readonly StationTarget[];
  /** Around it, for what is shown beside it. */
  box?(seen: Sight): Rect;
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
  /**
   * The drawing, the farthest first. Only what stands between two plates
   * changes places as the station turns, since the reader is always above.
   */
  pieces(frame: Frame): Piece[];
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
