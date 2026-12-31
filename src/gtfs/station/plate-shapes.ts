/**
 * Which OSM shapes lie on which plate of the layers, and how they are drawn
 * there: a shape is on the plate whose `level_index` equals one of its levels,
 * which are where `floor-match.ts` has OSM's land, and on no other. Buildings and
 * entrances without a floor are where the street lands (`isAtStreet`). Stairs whose
 * two levels both have a plate, and of which OSM says which way they rise, are a
 * flight between the two instead. Stairs that are mapped as a surface have no
 * ends to say which way they rise: their outlines on the plates are joined by a
 * shaft. No DOM.
 */

import {
  flatSteps,
  STAIR_WIDTH,
  widthOnPath,
  withoutStubs,
} from './diagram-flights';
import type { Point, StationLayout } from './diagram-layout';
import { isInRings, isOnLine } from './diagram-hit';
import type { Pen } from './diagram-pen';
import { around } from './diagram-svg';
import { thing, type Thing } from './diagram-thing';
import { floorsOn } from './floor-match';
import { shapeTip } from './station-labels';
import {
  CORRIDOR_DASH,
  MARK_PX,
  SHAPE_LOOKS,
  shapeLineColor,
} from './shape-look';
import { bySize } from './shape-relations';
import {
  isAtStreet,
  linesOf,
  type ShapeForm,
  type ShapeKind,
  type StationShape,
  type StationShapes,
} from './station-shapes';

/** All shapes of one look on one plate. */
interface PlatePath {
  kind: ShapeKind;
  form: ShapeForm;
  /** In metres, y to the north; the ring of an area is closed. */
  lines: Point[][];
  /** Stairs that are mapped as a line, which are drawn step by step. */
  ways: Point[][];
}

/** One shape on one plate, for the pointer and the focus. */
interface PlateHit {
  thing: Thing;
  form: ShapeForm;
  lines: Point[][];
  /** Where it is, without what goes on past the edge of the plate. */
  spots: Point[];
}

export interface Plate {
  paths: PlatePath[];
  /** The largest first, so that a stair is over its hall. */
  hits: PlateHit[];
  /** What the plate grows to hold, in metres. */
  reached: Point[];
  /** OSM's numbers of the floors drawn here, where they are not the feed's. */
  renumbered: number[];
}

/** Stairs from one plate to another. */
export interface Flight {
  thing: Thing;
  /** From one end to the other, in metres. */
  line: Point[];
  /** Rows of its first and its last point. */
  rows: [number, number];
}

/** The walls between the outlines of a surface on several plates. */
export interface Shaft {
  thing: Thing;
  /** Its outline and those of its holes, closed, in metres. */
  rings: Point[][];
  /** Rows of the highest and the lowest plate it is on. */
  rows: [number, number];
}

export interface PlateShapes {
  /** One for each row of the layout. */
  plates: Plate[];
  flights: Flight[];
  shafts: Shaft[];
  /** Kinds on any plate, in drawing order. */
  kinds: ShapeKind[];
}

/**
 * How far past the box around all nodes a plate grows for a shape: a share of
 * the station's extent, and at least so many metres. For a platform, which is
 * what a station is about, and for what leads to another plate it grows without
 * limit.
 */
const REACH = 0.25;
const LEAST_REACH = 20;

const thingOfShape = (shape: StationShape): Thing =>
  thing('shape', shape.id, shapeTip(shape));

export function shapesOnPlates(
  { rows, nodes, extent, toMetres }: StationLayout,
  { shapes, floors }: StationShapes
): PlateShapes {
  const placed = [...nodes.values()];
  const xs = placed.map(({ x }) => x);
  const ys = placed.map(({ y }) => y);
  const reach = Math.max(LEAST_REACH, extent * REACH);
  const [west, east] = [Math.min(...xs) - reach, Math.max(...xs) + reach];
  const [south, north] = [Math.min(...ys) - reach, Math.max(...ys) + reach];
  const isNear = ({ x, y }: Point) =>
    x >= west && x <= east && y >= south && y <= north;

  const groups = rows.map(() => new Map<string, PlatePath>());
  const plates: Plate[] = rows.map(() => ({
    paths: [],
    hits: [],
    reached: [],
    renumbered: [],
  }));
  const result: PlateShapes = {
    plates,
    flights: [],
    shafts: [],
    kinds: [],
  };
  if (!toMetres) {
    return result;
  }
  const kinds = new Set<ShapeKind>();
  /** OSM's floors of the shapes on each plate. */
  const drawn = rows.map(() => new Set<number>());
  const landing = floors.get(0);
  const street = landing ? landing.to : 0;
  const put = (shape: StationShape): void => {
    const { kind, form, osmLevels, ends, geometry } = shape;
    const levels =
      street !== null && isAtStreet(shape) ? [street] : shape.levels;
    const on = rows.flatMap(({ index }, row) =>
      index !== null && levels.includes(index) ? [row] : []
    );
    if (!on.length) {
      return;
    }
    kinds.add(kind);
    on.forEach((row) => osmLevels.forEach((floor) => drawn[row].add(floor)));
    const lines = linesOf(geometry).map((line) =>
      line.map(([lon, lat]) => toMetres(lon, lat))
    );
    if (ends && on.length === 2) {
      const line = withoutStubs(lines[0]);
      const [first, last] = ends.map((level) =>
        rows.findIndex(({ index }) => index === level)
      );
      plates[first].reached.push(line[0]);
      plates[last].reached.push(line[line.length - 1]);
      result.flights.push({
        thing: thingOfShape(shape),
        line,
        rows: [first, last],
      });
      return;
    }
    const points = lines.flat();
    const joins = kind === 'stairs' && form === 'area' && on.length > 1;
    if (joins) {
      result.shafts.push({
        thing: thingOfShape(shape),
        rings: lines,
        rows: [on[0], on[on.length - 1]],
      });
    }
    const near = joins || kind === 'platform' ? points : points.filter(isNear);
    const hit: PlateHit = {
      thing: thingOfShape(shape),
      form,
      lines,
      spots: near.length ? near : points,
    };
    for (const row of on) {
      const key = `${kind} ${form}`;
      const path = groups[row].get(key);
      const ways =
        kind === 'stairs' && form === 'line' ? lines.map(withoutStubs) : [];
      if (path) {
        path.lines.push(...lines);
        path.ways.push(...ways);
      } else {
        groups[row].set(key, {
          kind,
          form,
          lines: [...lines],
          ways: [...ways],
        });
      }
      plates[row].hits.push(hit);
      for (const point of near) {
        plates[row].reached.push(point);
      }
    }
  };
  shapes.forEach(put);
  rows.forEach(({ index }, row) => {
    plates[row].renumbered =
      index === null
        ? []
        : floorsOn(floors, index).filter(
            (floor) => floor !== index && drawn[row].has(floor)
          );
  });
  // Shapes come in drawing order, and the groups with them.
  const largestFirst = [...shapes].sort((a, b) => bySize(b, a));
  const order = new Map(largestFirst.map(({ id }, i) => [id, i]));
  plates.forEach((plate, row) => {
    plate.paths = [...groups[row].values()];
    plate.hits.sort((a, b) => order.get(a.thing.id)! - order.get(b.thing.id)!);
  });
  result.kinds = [...kinds];
  return result;
}

/** From metres on a plate to pixels of the pane. */
type Plane = (point: Point) => Point;

/** Metres that a tread takes, wide enough to be seen at this scale. */
export const treadAt = (scale: number): number =>
  Math.round(Math.max(0.4, 1.3 / scale) * 100) / 100;

/** Metres across stairs that are mapped as a line: a symbol, not a measure. */
export const stairWidthAt = (scale: number, path: readonly Point[]): number =>
  widthOnPath(path, Math.max(STAIR_WIDTH, 4 / scale), 0.6);

/** A line on the plate as an area, `width` metres across. */
function stripe([a, b]: readonly Point[], width: number): Point[] {
  const half = width / 2 / (Math.hypot(b.x - a.x, b.y - a.y) || 1);
  const [x, y] = [(b.y - a.y) * half, (a.x - b.x) * half];
  return [
    { x: a.x + x, y: a.y + y },
    { x: b.x + x, y: b.y + y },
    { x: b.x - x, y: b.y - y },
    { x: a.x - x, y: a.y - y },
  ];
}

/** Stripes from south west to north east over all of the lines. */
function hatchOver(lines: readonly Point[][], tread: number): Point[][] {
  const { x, y, w, h } = around(lines.flat())!;
  const step = 2 * Math.SQRT2 * tread;
  const first = Math.floor((y - x - w) / step);
  const last = Math.ceil((y + h - x) / step);
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const rise = (first + i) * step;
    return stripe(
      [
        { x, y: x + rise },
        { x: x + w, y: x + w + rise },
      ],
      tread
    );
  });
}

/** Too short to see, and long enough to have caps. */
const dotAt = ({ x, y }: Point): Point[] => [
  { x, y },
  { x: x + 0.01, y },
];

export interface PlateLook {
  /** Pixels on the screen that a metre takes. */
  scale: number;
  /** Width of a stair's tread, in metres. */
  tread: number;
}

type DrawOnPlate = (pen: Pen, plane: Plane) => void;

function drawPath(
  { kind, form, lines, ways }: PlatePath,
  { scale, tread }: PlateLook
): DrawOnPlate {
  const { color, fill, width } = SHAPE_LOOKS[kind];
  const on = (some: readonly Point[][], plane: Plane) =>
    some.map((line) => line.map(plane));
  if (form === 'point') {
    const dots = lines.flat().map(dotAt);
    return (pen, plane) => {
      const line = shapeLineColor(kind, pen.inks.theme);
      const { surface } = pen.inks;
      const [outer, inner] =
        kind === 'entrance' ? [line, surface] : [surface, line];
      const drawn = on(dots, plane);
      pen.line(drawn, { color: outer, width: MARK_PX, cap: 'square' });
      pen.line(drawn, { color: inner, width: MARK_PX - 3, cap: 'square' });
    };
  }
  if (form === 'area') {
    const hatch = kind === 'stairs' ? hatchOver(lines, tread) : [];
    return (pen, plane) => {
      const line = shapeLineColor(kind, pen.inks.theme);
      const rings = on(lines, plane);
      pen.area(rings, { color, alpha: fill });
      pen.line(rings, { color: line, width });
      if (hatch.length) {
        pen.within(rings, () => pen.area(on(hatch, plane), { color: line }));
      }
    };
  }
  if (kind === 'stairs') {
    // In metres, so that the treads lie on the plate.
    const steps = ways
      .flatMap((way) => flatSteps(way, stairWidthAt(scale, way), tread))
      .map((step) => stripe(step, tread));
    return (pen, plane) =>
      pen.area(on(steps, plane), {
        color: shapeLineColor(kind, pen.inks.theme),
      });
  }
  const thick = kind === 'platform' ? 2 : 1;
  return (pen, plane) =>
    pen.line(on(lines, plane), {
      color: shapeLineColor(kind, pen.inks.theme),
      width: width * thick,
      dash: kind === 'corridor' ? CORRIDOR_DASH : undefined,
    });
}

export function drawingOf({ paths }: Plate, look: PlateLook): DrawOnPlate {
  const drawn = paths.map((path) => drawPath(path, look));
  return (pen, plane) => drawn.forEach((draw) => draw(pen, plane));
}

/** Pixels across what marks a shape, and what the pointer finds of it. */
const HIT_WIDTH = { area: 2.5, line: 11, point: 17 };

/** Marks a shape that is pointed at or in focus. */
export function markHit(
  { form, lines }: PlateHit,
  pen: Pen,
  plane: Plane,
  isFocused: boolean
): void {
  const color = pen.inks.accent;
  const [fill, edge] = isFocused ? [0.35, 0.9] : [0.25, 0.6];
  const some = form === 'point' ? lines.flat().map(dotAt) : lines;
  const drawn = some.map((line) => line.map(plane));
  if (form === 'area') {
    pen.area(drawn, { color, alpha: fill, rule: 'evenodd' });
  }
  pen.line(drawn, {
    color,
    width: HIT_WIDTH[form],
    alpha: edge,
    cap: form === 'area' ? 'butt' : 'square',
  });
}

export function isOnHit(
  { form, lines }: PlateHit,
  at: Point,
  plane: Plane
): boolean {
  const drawn = lines.map((line) => line.map(plane));
  const reach = HIT_WIDTH[form] / 2;
  return form === 'point'
    ? drawn.flat().some(({ x, y }) => Math.hypot(at.x - x, at.y - y) <= reach)
    : (form === 'area' && isInRings(drawn, at)) ||
        drawn.some((line) => isOnLine(line, at, reach));
}
