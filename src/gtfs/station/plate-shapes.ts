/**
 * Which OSM shapes lie on which plate of the layers, and how they are drawn
 * there: a shape is on the plate whose `level_index` equals one of its levels,
 * which are where `floor-match.ts` has OSM's land, and on no other. Stairs whose
 * two levels both have a plate, and of which OSM says which way they rise, are a
 * flight between the two instead. Stairs that are mapped as a surface have no
 * ends to say which way they rise: their outlines on the plates are joined by a
 * shaft. No DOM.
 */

import { escapeHtml } from '../../util/escape-html';
import {
  flatSteps,
  STAIR_WIDTH,
  widthOnPath,
  withoutStubs,
} from './diagram-flights';
import type { Point, StationLayout } from './diagram-layout';
import { f, tip } from './diagram-svg';
import { floorsOn } from './floor-match';
import { shapeTip } from './station-labels';
import { CORRIDOR_DASH, MARK_PX, SHAPE_LOOKS } from './shape-look';
import { bySize } from './shape-relations';
import {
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
  /** Path data in metres, y to the north. */
  d: string;
  /** Stairs that are mapped as a line, which are drawn step by step. */
  ways: Point[][];
}

/** One shape on one plate, for the pointer and the focus. */
interface PlateHit {
  id: string;
  /** The attributes of its path, which no look changes. */
  attributes: string;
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
  id: string;
  /** What the pointer reads of it. */
  attributes: string;
  /** From one end to the other, in metres. */
  line: Point[];
  /** Rows of its first and its last point. */
  rows: [number, number];
}

/** The walls between the outlines of a surface on several plates. */
export interface Shaft {
  id: string;
  /** What the pointer reads of it. */
  attributes: string;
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

/** Long enough to have caps in every renderer, too short to see. */
const DOT = 'h.01';

function pathOf(lines: Point[][], form: ShapeForm): string {
  return lines
    .map((line) => {
      const points = form === 'area' ? line.slice(0, -1) : line;
      const start = `M${points.map(({ x, y }) => `${f(x)} ${f(y)}`).join('L')}`;
      return start + { area: 'Z', line: '', point: DOT }[form];
    })
    .join('');
}

/** What the pointer reads of a shape. */
const thingAttributes = (shape: StationShape): string =>
  `data-shape="${escapeHtml(shape.id)}"${tip(...shapeTip(shape))}`;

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
  const drawn = new Set<number>();
  const put = (shape: StationShape): void => {
    const { id, kind, form, osmLevels, levels, ends, geometry } = shape;
    const on = rows.flatMap(({ index }, row) =>
      index !== null && levels.includes(index) ? [row] : []
    );
    if (!on.length) {
      return;
    }
    kinds.add(kind);
    osmLevels.forEach((floor) => drawn.add(floor));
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
        id,
        attributes: thingAttributes(shape),
        line,
        rows: [first, last],
      });
      return;
    }
    const d = pathOf(lines, form);
    const points = lines.flat();
    const joins = kind === 'stairs' && form === 'area' && on.length > 1;
    if (joins) {
      result.shafts.push({
        id,
        attributes: thingAttributes(shape),
        rings: lines,
        rows: [on[0], on[on.length - 1]],
      });
    }
    const near = joins || kind === 'platform' ? points : points.filter(isNear);
    const hit: PlateHit = {
      id,
      attributes: `${thingAttributes(shape)} data-form="${form}" d="${d}"`,
      spots: near.length ? near : points,
    };
    for (const row of on) {
      const key = `${kind} ${form}`;
      const path = groups[row].get(key);
      const ways =
        kind === 'stairs' && form === 'line' ? lines.map(withoutStubs) : [];
      if (path) {
        path.d += d;
        path.ways.push(...ways);
      } else {
        groups[row].set(key, { kind, form, d, ways: [...ways] });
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
            (floor) => floor !== index && drawn.has(floor)
          );
  });
  // Shapes come in drawing order, and the groups with them.
  const largestFirst = [...shapes].sort((a, b) => bySize(b, a));
  const order = new Map(largestFirst.map(({ id }, i) => [id, i]));
  plates.forEach((plate, row) => {
    plate.paths = [...groups[row].values()];
    plate.hits.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  });
  result.kinds = [...kinds];
  return result;
}

/** The hatch of stairs that are mapped as a surface; its unit is a metre. */
export function hatchPattern(id: string, tread: number): string {
  const { color } = SHAPE_LOOKS.stairs;
  return `<defs><pattern id="${id}" width="${tread * 2}" height="${tread * 2}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 ${tread / 2}H${tread * 2}" stroke="${color}" stroke-width="${tread}"/></pattern></defs>`;
}

export interface PlateLook {
  /** Pixels on the screen that a metre takes. */
  scale: number;
  hatch: string;
  /** Width of a stair's tread, in metres. */
  tread: number;
  surface: string;
}

/** Metres that a tread takes, wide enough to be seen at this scale. */
export const treadAt = (scale: number): number =>
  Math.round(Math.max(0.4, 1.3 / scale) * 100) / 100;

/** Metres across stairs that are mapped as a line: a symbol, not a measure. */
export const stairWidthAt = (scale: number, path: readonly Point[]): number =>
  widthOnPath(path, Math.max(STAIR_WIDTH, 4 / scale), 0.6);

const metres = (value: number) => Math.round(value * 1e3) / 1e3;

const FIXED = 'vector-effect="non-scaling-stroke"';

function drawPath(
  { kind, form, d, ways }: PlatePath,
  { scale, hatch, tread, surface }: PlateLook
): string {
  const { color, fill, line, width } = SHAPE_LOOKS[kind];
  const path = `<path d="${d}"`;
  if (form === 'point') {
    const mark = (size: number, paint: string) =>
      `${path} stroke="${paint}" stroke-width="${size}" stroke-linecap="square" ${FIXED}/>`;
    const [outer, inner] =
      kind === 'entrance' ? [color, surface] : [surface, color];
    return mark(MARK_PX, outer) + mark(MARK_PX - 3, inner);
  }
  if (form === 'area') {
    const over =
      kind === 'stairs'
        ? `${path} fill="url(#${hatch})" fill-opacity="${line}"/>`
        : '';
    return `${path} fill="${color}" fill-opacity="${fill}" stroke="${color}" stroke-opacity="${line}" stroke-width="${width}" ${FIXED}/>${over}`;
  }
  if (kind === 'stairs') {
    const steps = ways
      .flatMap((way) => flatSteps(way, stairWidthAt(scale, way), tread))
      .map(
        ([a, b]) =>
          `M${metres(a.x)} ${metres(a.y)}L${metres(b.x)} ${metres(b.y)}`
      );
    // In metres, so that the treads lie on the plate.
    return `<path d="${steps.join('')}" stroke="${color}" stroke-opacity="${line}" stroke-width="${tread}"/>`;
  }
  const thick = kind === 'platform' ? 2 : 1;
  const dash =
    kind === 'corridor' ? ` stroke-dasharray="${CORRIDOR_DASH.join(' ')}"` : '';
  return `${path} stroke="${color}" stroke-opacity="${line}" stroke-width="${width * thick}"${dash} ${FIXED}/>`;
}

/** @param plane puts metres on the plate: the group's `transform` */
export function plateMarkup(
  { paths }: Plate,
  look: PlateLook,
  plane: string
): string {
  const drawn = paths.map((path) => drawPath(path, look));
  return `<g fill="none" pointer-events="none" ${plane}>${drawn.join('')}</g>`;
}

/** What the pointer finds of the shapes; diagram-view.css has the look. */
export function hitMarkup({ hits }: Plate, plane: string): string {
  const paths = hits.map(
    ({ attributes }) => `<path class="shape-hit" ${attributes} ${FIXED}/>`
  );
  return `<g ${plane}>${paths.join('')}</g>`;
}

/** Marks the focused shape, over whatever is above its plate. */
export function focusMarkup(
  { hits }: Plate,
  focused: string,
  plane: string
): string {
  const paths = hits
    .filter(({ id }) => id === focused)
    .map(
      ({ attributes }) =>
        `<path class="shape-hit is-focused" ${attributes} ${FIXED}/>`
    );
  return paths.length ? `<g ${plane}>${paths.join('')}</g>` : '';
}
