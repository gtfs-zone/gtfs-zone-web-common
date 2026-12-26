/**
 * What is drawn inside the marks, as path data on the 24 unit grid, and which
 * mark each GTFS value gets.
 */

import type { PathwayCategory } from './tokens';

export interface Glyph {
  /** Path data to stroke, and the width where it is not `GLYPH_STROKE`. */
  stroke?: string;
  width?: number;
  /** Path data to fill. */
  fill?: string;
}

export const GLYPH_STROKE = 2.2;

export const GLYPH = {
  entrance: { stroke: 'M8.2 15.8 15.8 8.2M9.8 8.2H15.8V14.2', width: 2.4 },
  /** The platform's edge, across the lower half. */
  boarding: { fill: 'M3.5 12H20.5A8.5 8.5 0 0 1 3.5 12z' },
  /** A person in mid stride. */
  walk: {
    fill: 'M11.4 6a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0-3.8 0z',
    stroke:
      'M12.5 10 11.6 13.4 14.1 15.5 14.8 18.3M11.6 13.4 10.5 16 8.1 18.2M12.5 10 9.5 11.3 8.6 13.7M12.5 10 14.3 12.2 16.6 12.7',
    width: 2.1,
  },
  stairs: { stroke: 'M5.5 17.8H9.3V14H13.1V10.2H16.9V6.4H18.7' },
  /** An arrow over a belt. */
  movingWalk: {
    stroke: 'M5.5 17.2H18.5M5.8 10.2H17.6M13.8 6.4 17.6 10.2 13.8 14',
  },
  /** A ramp and an arrow. */
  escalator: {
    stroke: 'M5.3 18H8.7L15.3 11.4H18.7M6.2 12.2 12 6.4M8 6.2H12.2V10.4',
  },
  elevator: { fill: 'M12 5 16.8 10.9H7.2zM12 19 7.2 13.1H16.8z' },
  /** Two posts with paddles. */
  fareGate: { stroke: 'M7 6.2V17.8M17 6.2V17.8M7 12H10.3M17 12H13.7' },
  /** A post and an arrow out. */
  exitGate: { stroke: 'M6.5 6V18M10.3 12H18.3M14.9 8.6 18.3 12 14.9 15.4' },
} satisfies Record<string, Glyph>;

export type GlyphName = keyof typeof GLYPH;

/** Keyed by `pathway_mode`. */
export const MODE: Record<
  number,
  { category: PathwayCategory; glyph: GlyphName }
> = {
  1: { category: 'horizontal', glyph: 'walk' },
  2: { category: 'vertical', glyph: 'stairs' },
  3: { category: 'horizontal', glyph: 'movingWalk' },
  4: { category: 'vertical', glyph: 'escalator' },
  5: { category: 'vertical', glyph: 'elevator' },
  6: { category: 'access', glyph: 'fareGate' },
  7: { category: 'access', glyph: 'exitGate' },
};

/** An unknown or empty mode is a walkway. */
export const modeMark = (mode: string | number | undefined) =>
  MODE[Number(mode)] ?? MODE[1];

/** `unlocated` is any stop without a location of its own. */
export type NodeRole =
  'stop' | 'station' | 'entrance' | 'node' | 'boarding' | 'unlocated';

/** By `location_type`. */
const ROLES: NodeRole[] = ['stop', 'station', 'entrance', 'node', 'boarding'];

/** The mark of a `location_type`; one that GTFS does not have is a node. */
export const roleOf = (locationType: string | number | undefined): NodeRole =>
  ROLES[Number(locationType || 0)] ?? 'node';

export type DiffState = 'added' | 'changed' | 'removed';

/** The signs that say what changed without colour. */
export const SIGN: Record<DiffState, string> = {
  added: 'M8 12H16M12 8V16',
  changed: 'M7.5 13.4C9 10.6 10.8 10.8 12 12S15 13.4 16.5 10.6',
  removed: 'M8 12H16',
};

export type ObjectKind =
  'agency' | 'zone' | 'locationGroup' | 'shape' | 'place';

/** Outlines for what has no mark of its own on the map. */
export const OBJECT: Record<ObjectKind, string> = {
  agency:
    'M5 20V7.5L12 4 19 7.5V20M3 20H21M10 20V16H14V20M9.5 11.5H9.6M14.4 11.5H14.5',
  zone: 'M5 8.5 13 4 20 10 16.5 19 7 18z',
  locationGroup:
    'M4 7.5a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0-5.6 0zM14.4 8.5a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0-5.6 0zM8.4 17a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0-5.6 0z',
  shape: 'M4 18.5C10 18.5 7 9 12 11.5S15 17 20 5.5',
  place:
    'M12 21C8 16.6 5.5 13.4 5.5 10a6.5 6.5 0 0 1 13 0C18.5 13.4 16 16.6 12 21zM10 10a2 2 0 1 0 4 0a2 2 0 1 0-4 0z',
};
