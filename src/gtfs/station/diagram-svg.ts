/** Marks both diagrams share, as SVG markup. Strings only, no DOM. */

import { modeMark, roleOf } from '../../marks/glyphs';
import { nodeMarkup, pathwayMarkup, pathwayPageCasing } from '../../marks/svg';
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
import type { LayoutLink, PlacedNode } from './diagram-layout';
import type { StopRow } from './station-rows';
import type { StationGraph } from './station-graph';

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

/** The mode's icon, with a number of several; the glyph is centred on 0, 0. */
export const modeIcon = (
  mode: string,
  count = 1,
  size = DIAGRAM_ICON_PX
): string => pathwayMarkup(mode, size, count);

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
    (focused ? line(palette.accent, PATHWAY_LINE.accent) : '') +
    line(pathwayPageCasing(mode), CASING_PX) +
    line(modeColor(mode), 0)
  );
}

/** Which way a pathway can be walked, as `arrowHead`. */
export const pathwayArrow = (mode: string): string =>
  arrowHead(modeColor(mode), 1.4, pathwayPageCasing(mode));

export const isOneWay = ({ connection: { row, back } }: LayoutLink): boolean =>
  !back && row.is_bidirectional !== '1';

/** Points along +x, centred on 0, 0. */
export function arrowHead(color: string, scale = 1, casing = ''): string {
  const outline = casing
    ? ` stroke-width="${CASING_PX / scale}" stroke-linejoin="round" paint-order="stroke" style="stroke:${casing}"`
    : '';
  return `<path transform="scale(${scale})" d="M-3.5 -4.5 4.5 0 -3.5 4.5z" fill="${color}"${outline}/>`;
}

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
    `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(turn)})">${arrowHead(text)}</g>` +
    `<text x="${f(x * 1.3)}" y="${f(y * 1.3 + (y < 0 ? 1 : 7))}" text-anchor="middle" font-size="11" font-weight="700" fill="${text}">${escapeHtml(t('diagram.northLetter'))}</text>`
  );
}

export interface NodeLook {
  estimated: boolean;
  focused: boolean;
}

/** A node's mark, centred on 0, 0; dashed where the position is a guess. */
export function nodeMark(
  locationType: number,
  { estimated, focused }: NodeLook,
  palette: Palette
): string {
  const role = estimated ? 'unlocated' : roleOf(locationType);
  const size = DIAGRAM_PX[role];
  const ring = `r="${f(size / 2 + STATE_RING.gap)}" stroke="${palette.accent}"`;
  const state = focused
    ? `<circle ${ring} stroke-width="${STATE_RING.selected}" fill="${palette.accent}" fill-opacity="${STATE_RING.fill}"/>`
    : // Seen while the pointer is on the node, see diagram-view.css.
      `<circle class="node-hover" ${ring} stroke-width="${STATE_RING.hovered}" fill="none" pointer-events="none"/>`;
  return state + nodeMarkup(role, size);
}

/** The same mark in front of a name, in the size of a list. */
export const nodeChipMark = (locationType: number): string => {
  const role = roleOf(locationType);
  return nodeMarkup(role, LIST_PX[role]);
};

/** Half of a node's mark in pixels. */
export const nodeRadius = (node: PlacedNode): number =>
  DIAGRAM_PX[node.estimated ? 'unlocated' : roleOf(locationType(node))] / 2;

export const locationType = ({ stop }: PlacedNode): number =>
  Number(stop.location_type || 0);

/** Platforms and entrances are named wherever there is room. */
export const isLandmark = (node: PlacedNode): boolean =>
  [0, 2].includes(locationType(node));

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

/** Attributes for the line or the icon of a pathway, or of `count` alike. */
export function pathwayAttributes(
  { connection, mode }: LayoutLink,
  count = 1
): string {
  const { pathway_id: id, pathway_name: name = '' } = connection.row;
  return (
    (id ? ` data-pathway="${escapeHtml(id)}"` : '') +
    (count > 1 ? tip(`${modeName(mode)}: ${count}`) : tip(modeName(mode), name))
  );
}

const ownNames = new WeakMap<StationGraph, Map<StopRow, string>>();

/**
 * A node's name without the station's in front of it, where a separator says
 * that it is only that ("Porter - Red Line", not "Porter Square"), and where
 * no other node is called what is left. The full name is in the tooltip.
 */
export function ownName(graph: StationGraph, { stop }: PlacedNode): string {
  let names = ownNames.get(graph);
  if (!names) {
    names = makeOwnNames(graph);
    ownNames.set(graph, names);
  }
  return names.get(stop) ?? stopName(graph, stop);
}

function makeOwnNames(graph: StationGraph): Map<StopRow, string> {
  const station = graph.station.stop_name ?? '';
  const full = new Map(
    [...graph.stops.values()].map((stop) => [stop, stopName(graph, stop)])
  );
  const cut = (name: string) => {
    const rest = name.slice(station.length);
    return station && name.startsWith(station) && /^\s*[-:,]\s/.test(rest)
      ? rest.replace(/^\s*[-:,]\s+/, '') || name
      : name;
  };
  const meanings = new Map<string, Set<string>>();
  for (const name of full.values()) {
    for (const said of [name, cut(name)]) {
      meanings.set(said, (meanings.get(said) ?? new Set()).add(name));
    }
  }
  return new Map(
    [...full].map(([stop, name]) => [
      stop,
      meanings.get(cut(name))!.size > 1 ? name : cut(name),
    ])
  );
}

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
