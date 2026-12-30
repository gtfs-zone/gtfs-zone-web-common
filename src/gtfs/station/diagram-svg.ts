/** Marks both diagrams share, as SVG markup. Strings only, no DOM. */

import { modeMark, roleOf, type NodeRole } from '../../marks/glyphs';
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
  DIAGRAM_PX,
  LIST_PX,
  PATHWAY_LINE,
  STATE_RING,
} from '../../marks/tokens';
import { escapeHtml } from '../../util/escape-html';
import { t } from '../../i18n/messages';
import type { Orbit, Pose } from './diagram-camera';
import { modeName, stopLevel, stopName, stopType } from './station-labels';
import type { PlacedNode } from './diagram-layout';
import type { Connection, StationGraph } from './station-graph';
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
      : // Seen while the line is pointed at, see diagram-view.css.
        `<g class="way-hover">${line(palette.accent, PATHWAY_LINE.hovered)}</g>`) +
    line(pathwayPageCasing(mode), CASING_PX) +
    line(modeColor(mode), 0)
  );
}

/** Which way a pathway can be walked: points along +x, centred on 0, 0. */
export const pathwayArrow = (mode: string): string =>
  arrowMarkup(mode, DIAGRAM_ICON_PX);

/** How the station is turned and tilted, in an 80 by 80 box around 0, 0. */
export function orbitMark({ yaw, pitch }: Orbit, palette: Palette): string {
  const radius = 27;
  const flat = Math.sin(pitch);
  const [x, y] = [-Math.sin(yaw) * radius, -Math.cos(yaw) * flat * radius];
  const turn = (Math.atan2(y, x) * 180) / Math.PI;
  const up = -Math.cos(pitch) * radius;
  const { text } = palette;
  return (
    `<ellipse rx="${radius}" ry="${f(radius * flat)}" fill="${text}" fill-opacity="0.08" stroke="${text}" stroke-opacity="0.5"/>` +
    `<path d="M0 0V${f(up)}" stroke="${text}" stroke-opacity="0.5" stroke-width="1.5"/>` +
    `<path d="M${f(-x)} ${f(-y)}L${f(x)} ${f(y)}" stroke="${text}" stroke-width="1.5"/>` +
    `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(turn)})"><path d="M-3.5 -4.5 4.5 0 -3.5 4.5z" fill="${text}"/></g>` +
    `<text x="${f(x * 1.3)}" y="${f(y * 1.3 + (y < 0 ? 1 : 7))}" text-anchor="middle" font-size="11" font-weight="700" fill="${text}">${escapeHtml(t('diagram.northLetter'))}</text>`
  );
}

export interface NodeLook {
  estimated: boolean;
  focused: boolean;
  /** The colours of the station's lines, `#rrggbb`. */
  ring?: readonly string[];
}

const sizeOf = (role: NodeRole, ring: readonly string[] = []): number =>
  DIAGRAM_PX[role === 'station' && ring.length > 1 ? 'interchange' : role];

/**
 * A node's mark, centred on 0, 0; dashed where the position is a guess. As on
 * the map, a station with lines of several colours is larger.
 */
export function nodeMark(
  locationType: number,
  { estimated, focused, ring }: NodeLook,
  palette: Palette
): string {
  const role = estimated ? 'unlocated' : roleOf(locationType);
  const size = sizeOf(role, ring);
  const around = `r="${f(size / 2 + STATE_RING.gap)}" stroke="${palette.accent}"`;
  const state = focused
    ? `<circle ${around} stroke-width="${STATE_RING.selected}" fill="${palette.accent}" fill-opacity="${STATE_RING.fill}"/>`
    : // Seen while the pointer is on the node, see diagram-view.css.
      `<circle class="node-hover" ${around} stroke-width="${STATE_RING.hovered}" fill="none" pointer-events="none"/>`;
  return state + nodeMarkup(role, size, ring);
}

/** The same mark in front of a name, in the size of a list. */
export const nodeChipMark = (
  locationType: number,
  ring?: readonly string[]
): string => {
  const role = roleOf(locationType);
  return nodeMarkup(role, LIST_PX[role], ring);
};

/** Half of a node's mark in pixels, see `nodeMark`. */
export const nodeRadius = (
  node: PlacedNode,
  ring?: readonly string[]
): number =>
  sizeOf(node.estimated ? 'unlocated' : roleOf(locationType(node)), ring) / 2;

export const locationType = ({ stop }: PlacedNode): number =>
  Number(stop.location_type || 0);

/** As on the map, these are named wherever there is room. */
export const isLandmark = (node: PlacedNode): boolean =>
  [0, 1, 2].includes(locationType(node));

/** Shown at once beside the pointer or the keyboard focus. */
export const tip = (...lines: string[]): string =>
  ` data-tip="${escapeHtml(lines.filter(Boolean).join('\n'))}"`;

/** Attributes that make a group stand for a node, for pointer and keyboard. */
export function nodeAttributes(graph: StationGraph, node: PlacedNode): string {
  const { stop } = node;
  const [name, type] = [stopName(graph, stop), stopType(stop)];
  const about = [type, stopLevel(graph, stop)].filter(Boolean).join(', ');
  return `data-node="${escapeHtml(node.id)}" tabindex="0" role="button" aria-label="${escapeHtml(`${name}, ${type}`)}"${tip(name, about)}`;
}

/**
 * Attributes for what stands for some pathways, a line or an icon: its id by the
 * first of them, as on the map, and all of them for a click.
 */
export function pathwayAttributes(connections: readonly Connection[]): string {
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
  return (
    (ids.length
      ? ` data-pathway="${escapeHtml(ids[0])}" data-pathways="${escapeHtml(JSON.stringify(ids))}"`
      : '') + tip(...lines)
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

export function around(points: Array<{ x: number; y: number }>): Rect | null {
  if (!points.length) {
    return null;
  }
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
