/** Marks both diagrams share, as SVG markup. Strings only, no DOM. */

import { modeMark, roleOf } from '../../marks/glyphs';
import {
  arrowMarkup,
  nodeMarkup,
  pathwayMarkup,
  pathwayPageCasing,
} from '../../marks/svg';
import {
  CASING_PX,
  CATEGORY_COLORS,
  DIAGRAM_ICON_PX,
  LIST_PX,
  PATHWAY_LINE,
} from '../../marks/tokens';
import { escapeHtml } from '../../util/escape-html';
import type { Pose } from './diagram-camera';
import { modeName, stopLevel, stopName, stopType } from './station-labels';
import type { PlacedNode } from './diagram-layout';
import type { Connection, StationGraph } from './station-graph';
import { thing, thingAttributes, type Thing } from './diagram-thing';
import { pathwayIds, rowsOfLine } from '../pathway-connections';
import { stopLabel } from '../stop-markers';

/** CSS colors: theme variables on the page. */
export interface Palette {
  surface: string;
  ground: string;
  text: string;
  accent: string;
  onAccent: string;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What a diagram draws, in pixels of the pane it was built for. */
export interface Scene {
  /**
   * The drawing of the graph. Of the layers, which are drawn by `pose`, what the
   * keyboard and readers find of them.
   */
  markup: string;
  /** Around everything drawn. */
  bounds: Rect;
  /** Around the focus and its neighbours; null when all of it is the focus. */
  focus: Rect | null;
  /** The focus alone, for a pane that `focus` does not fit in. */
  anchor: Rect | null;
  /** Of the graph, whose text is this much smaller or larger than its size. */
  scale?: number;
  /** The boxes of the graph, by the id of the node that names each. */
  boxes?: ReadonlyMap<string, Rect>;
  /** Only the layers can be turned. */
  pose?: Pose;
}

export const f = (value: number): string =>
  String(Math.round(value * 100) / 100);

/**
 * The mode's icon, with a number of several, or the number alone where their
 * modes differ; the glyph is centred on 0, 0.
 */
export const modeIcon = (mode: string, count = 1, isMixed = false): string =>
  pathwayMarkup(mode, DIAGRAM_ICON_PX, count, isMixed);

export const modeColor = (mode: string): string =>
  CATEGORY_COLORS[modeMark(mode).category];

/**
 * A pathway's line: its core in its casing, over the accent when it is focused.
 * `path` is the attributes that place it.
 */
export function pathwayLine(
  mode: string,
  path: string,
  focused: boolean,
  palette: Palette
): string {
  const width = focused ? PATHWAY_LINE.focused : PATHWAY_LINE.normal;
  const line = (color: string, extra: number) =>
    `<path ${path} stroke-width="${width + extra}" style="stroke:${color}"/>`;
  return (
    (focused
      ? line(palette.accent, PATHWAY_LINE.accent)
      : // Seen while any part of the pathway is pointed at, see diagram-view.css.
        `<g class="way-hover">${line(palette.accent, PATHWAY_LINE.hovered)}</g>`) +
    line(pathwayPageCasing(mode), CASING_PX) +
    line(modeColor(mode), 0)
  );
}

/** Which way a pathway can be walked: points along +x, centred on 0, 0. */
export const pathwayArrow = (mode: string): string =>
  arrowMarkup(mode, DIAGRAM_ICON_PX);

/** The same mark in front of a name, in the size of a list. */
export const nodeChipMark = (
  locationType: number,
  ring?: readonly string[]
): string => {
  const role = roleOf(locationType);
  return nodeMarkup(role, LIST_PX[role], ring);
};

export const locationType = ({ stop }: PlacedNode): number =>
  Number(stop.location_type || 0);

/** As on the map, these are named wherever there is room. */
export const isLandmark = (node: PlacedNode): boolean =>
  [0, 1, 2].includes(locationType(node));

export function nodeThing(graph: StationGraph, node: PlacedNode): Thing {
  const { stop } = node;
  const about = [stopType(stop), stopLevel(graph, stop)].filter(Boolean);
  return thing(
    'node',
    node.id,
    [stopName(graph, stop), about.join(', ')],
    [{ table: 'stops', key: node.id }]
  );
}

/** Attributes that make an element stand for a node, for pointer and keyboard. */
export const nodeAttributes = (
  graph: StationGraph,
  node: PlacedNode
): string => {
  const label = `${stopName(graph, node.stop)}, ${stopType(node.stop)}`;
  return `${thingAttributes(nodeThing(graph, node))} tabindex="0" role="button" aria-label="${escapeHtml(label)}"`;
};

/**
 * What stands for some pathways, a line or an icon: its id by the first of them,
 * as on the map, and all of them for a click.
 */
export function pathwayThing(connections: readonly Connection[]): Thing {
  const rows = rowsOfLine(connections);
  const ids = pathwayIds(rows);
  const counts = new Map<string, number>();
  for (const { row } of connections) {
    const name = modeName(row.pathway_mode);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const lines =
    connections.length > 1
      ? [...counts].map(([name, many]) => `${name}: ${many}`)
      : [modeName(rows[0].pathway_mode), rows[0].pathway_name];
  return thing(
    ids.length ? 'pathway' : null,
    ids[0] ?? '',
    lines,
    ids.map((key) => ({ table: 'pathways', key }))
  );
}

/** What the map calls a node, by the same rule; null where it says nothing. */
export const mapName = (
  { station }: StationGraph,
  { stop }: PlacedNode
): string | null =>
  stopLabel(
    {
      type: Number(stop.location_type || 0),
      name: stop.stop_name,
      platform_code: stop.platform_code,
    },
    stop === station ? null : { name: station.stop_name }
  ) ?? null;

/** The same for the graph, where every node has to be told from the others. */
export const chipName = (graph: StationGraph, node: PlacedNode): string =>
  mapName(graph, node) ?? stopName(graph, node.stop);

/** Lines of text from a baseline; `attributes` go on the text element. */
export function textLines(
  lines: readonly string[],
  x: number,
  y: number,
  step: number,
  attributes: string
): string {
  const spans = lines.map(
    (line, i) =>
      `<tspan x="${f(x)}" y="${f(y + i * step)}">${escapeHtml(line)}</tspan>`
  );
  return `<text ${attributes}>${spans.join('')}</text>`;
}

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Hands out room, first come first served. */
export class Room {
  private readonly taken: Rect[] = [];

  isFree(place: Rect): boolean {
    return this.taken.every((other) => !overlaps(place, other));
  }

  /** Takes the first of the places that is free. */
  claim(places: readonly Rect[]): Rect | null {
    const free = places.find((place) => this.isFree(place));
    if (free) {
      this.taken.push(free);
    }
    return free ?? null;
  }

  take(place: Rect): void {
    this.taken.push(place);
  }

  /** Takes the place that covers least of what is taken. */
  leastTaken(places: readonly Rect[]): Rect {
    const covered = (a: Rect) =>
      this.taken.reduce(
        (sum, b) =>
          sum +
          Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
            Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)),
        0
      );
    const best = places
      .map((place) => ({ place, area: covered(place) }))
      .reduce((a, b) => (b.area < a.area ? b : a)).place;
    this.taken.push(best);
    return best;
  }
}

export const boxAround = (
  { x, y }: { x: number; y: number },
  w: number,
  h = w
): Rect => ({
  x: x - w / 2,
  y: y - h / 2,
  w,
  h,
});

export function around(points: Array<{ x: number; y: number }>): Rect | null {
  if (!points.length) {
    return null;
  }
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
