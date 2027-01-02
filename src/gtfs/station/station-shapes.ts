/**
 * What the OpenStreetMap shapes at a station are drawn as. The drawings use the
 * kind, the floors and the outline; tags are anyone's text, for a panel and the
 * tips alone.
 */

import type { FloorMap } from './floor-match';
import { parseLevels } from './osm-levels';

/** An OSM element, a GeoJSON feature. */
export interface OsmShape {
  /** As way/123. */
  id: string;
  geometry:
    GeoJSON.Point | GeoJSON.LineString | GeoJSON.Polygon | GeoJSON.MultiPolygon;
  /** The tags of the element. Anyone's text: escape it. */
  properties: Record<string, string>;
}

/** The lowest first: what comes later is drawn over it. */
export const SHAPE_KINDS = [
  'building',
  'area',
  'corridor',
  'room',
  'platform',
  'wall',
  'stairs',
  'elevator',
  'entrance',
] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

export type ShapeForm = 'area' | 'line' | 'point';

export interface StationShape {
  /** The OSM element, as way/123. */
  id: string;
  kind: ShapeKind;
  form: ShapeForm;
  /** Every floor it is on, as OSM numbers them; empty when it gives none. */
  osmLevels: readonly number[];
  /** Where they land in the feed's numbers, which all but the text goes by. */
  levels: number[];
  /** Of the stops that the `ref` of a platform names, which go before `osmLevels`. */
  stopLevels?: readonly number[];
  /**
   * The levels of its first and its last point, for stairs that OSM says join
   * two and which way they rise.
   */
  ends?: [first: number, last: number];
  geometry: OsmShape['geometry'];
  /** As OSM has them. */
  tags: Record<string, string>;
}

export interface StationShapes {
  shapes: StationShape[];
  /** Those there are, in drawing order. */
  kinds: ShapeKind[];
  /** How `levels` and `ends` come from OSM's floors; empty while they are OSM's. */
  floors: FloorMap;
}

const FORMS: Record<OsmShape['geometry']['type'], ShapeForm> = {
  Point: 'point',
  LineString: 'line',
  Polygon: 'area',
  MultiPolygon: 'area',
};

const PATHS = ['corridor', 'footway', 'path', 'pedestrian'];

type Tags = Record<string, string>;

const has = (tags: Tags, key: string) => (tags[key] ?? 'no') !== 'no';

/** Null for a building part, which only makes sense in 3D. */
export function kindOf(tags: Tags, form: ShapeForm): ShapeKind | null {
  const { highway = '', indoor, railway, public_transport } = tags;
  if (highway === 'elevator') {
    return 'elevator';
  }
  if (form === 'point') {
    return 'entrance';
  }
  if (highway === 'steps' || has(tags, 'stairs') || has(tags, 'conveying')) {
    return 'stairs';
  }
  if (
    railway === 'platform' ||
    railway === 'platform_edge' ||
    public_transport === 'platform'
  ) {
    return 'platform';
  }
  if (indoor === 'wall') {
    return 'wall';
  }
  if (indoor === 'corridor' || PATHS.includes(highway)) {
    return 'corridor';
  }
  if (has(tags, 'indoor')) {
    return indoor === 'area' || indoor === 'level' ? 'area' : 'room';
  }
  return has(tags, 'building') ? 'building' : null;
}

/**
 * OSM's `incline` counts along the way: `up`, `down`, or a slope that is
 * negative when it goes down. The order in `level` says nothing about it.
 */
export function endsOf(
  { incline = '' }: Tags,
  levels: readonly number[],
  form: ShapeForm
): StationShape['ends'] {
  const slope =
    { up: 1, down: -1 }[incline] ??
    Number(/^([+-]?\d+(?:\.\d+)?) ?[%\u00b0]?$/.exec(incline)?.[1] ?? 0);
  if (form !== 'line' || levels.length !== 2 || !slope) {
    return undefined;
  }
  const [low, high] = [Math.min(...levels), Math.max(...levels)];
  return slope > 0 ? [low, high] : [high, low];
}

export function readShapes(features: readonly OsmShape[]): StationShapes {
  const shapes = features.flatMap(
    ({ id, geometry, properties: tags }): StationShape[] => {
      const levels = parseLevels(tags.level ?? '');
      const repeatOn = parseLevels(tags.repeat_on ?? '');
      const form = FORMS[geometry.type];
      const kind = kindOf(tags, form);
      // Stairs that are repeated on other floors are more than one flight.
      const ends =
        kind === 'stairs' && !repeatOn.length
          ? endsOf(tags, levels, form)
          : undefined;
      const floors = [...new Set([...levels, ...repeatOn])];
      return kind
        ? [
            {
              id,
              kind,
              form,
              osmLevels: floors,
              levels: floors,
              ...(ends && { ends }),
              geometry,
              tags,
            },
          ]
        : [];
    }
  );
  shapes.sort((a, b) => rankOf(a.kind) - rankOf(b.kind));
  return { shapes, kinds: kindsOf(shapes), floors: new Map() };
}

export const kindsOf = (shapes: readonly StationShape[]): ShapeKind[] => [
  ...new Set(shapes.map(({ kind }) => kind)),
];

/**
 * A building or an entrance that OSM gives no floor and does not call
 * underground: it is at the street, OSM's floor 0. Other kinds without a floor
 * can be anywhere.
 */
export const isAtStreet = ({ kind, stopLevels, tags }: StationShape): boolean =>
  (kind === 'building' || kind === 'entrance') &&
  !stopLevels &&
  !tags.level &&
  !tags.repeat_on &&
  !Number(tags.layer ?? 0) &&
  !has(tags, 'tunnel') &&
  tags.location !== 'underground';

const alone = new WeakMap<StationShape, StationShapes>();

/**
 * What the drawings show: every shape, or while they are hidden only the one in
 * focus. The same shape gives the same object, which the drawings compare.
 */
export function drawnShapes(
  shapes: StationShapes | null,
  areShown: boolean,
  focused: StationShape | null
): StationShapes | null {
  if (!shapes || areShown) {
    return shapes;
  }
  if (!focused) {
    return null;
  }
  let only = alone.get(focused);
  if (!only) {
    only = { ...shapes, shapes: [focused], kinds: [focused.kind] };
    alone.set(focused, only);
  }
  return only;
}

const rankOf = (kind: ShapeKind) => SHAPE_KINDS.indexOf(kind);

/** The lines of a shape: rings, one line, or one point. */
export function linesOf({ type, coordinates }: OsmShape['geometry']) {
  switch (type) {
    case 'Point':
      return [[coordinates]];
    case 'LineString':
      return [coordinates];
    case 'Polygon':
      return coordinates;
    case 'MultiPolygon':
      return coordinates.flat();
  }
}
