/** Marks both diagrams share, as SVG markup. Strings only, no DOM. */

import {
  PATHWAY_CATEGORY_STYLES,
  PATHWAY_MODE_STYLES,
} from '../../map/pathway-style';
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

/** Icons in a 30 by 30 box, the drawings of `map/icons.ts`. */
const GLYPHS: Record<string, { stroke?: string; fill?: string }> = {
  'pathway-walk': {
    stroke: 'M15 12.3V17.4L11.7 22.2M15 17.4 18.6 21.9M15 13.8 19.2 12',
    fill: 'M12.9 9.6a2.1 2.1 0 1 0 4.2 0a2.1 2.1 0 1 0-4.2 0z',
  },
  'pathway-sidewalk': {
    stroke: 'M7.2 20.4H22.8M8.4 12.6H20.4',
    fill: 'M22.8 12.6 18 9.6V15.6z',
  },
  'pathway-stairs': {
    stroke: 'M7.8 21.6V16.8H12.6V12H17.4V7.2H22.2',
  },
  'pathway-escalator': {
    stroke: 'M7.2 21.6 21 9',
    fill: 'M22.8 7.8 16.8 9 21 13.8z',
  },
  'pathway-elevator': {
    stroke: 'M9.6 7.8H20.4V22.2H9.6z',
    fill: 'M15 9.9 12.3 13.2H17.7zM15 20.1 12.3 16.8H17.7z',
  },
  'pathway-gate': {
    stroke: 'M9 7.2V22.8M21 7.2V22.8M13.2 15H17.4',
  },
  'pathway-exit': {
    stroke: 'M8.4 7.2V22.8M12.6 15H19.2',
    fill: 'M22.2 15 17.4 12V18z',
  },
};

/** The mode's icon on its dark chip, centred on 0, 0. */
export function modeIcon(mode: string, size = 16): string {
  const glyph = GLYPHS[PATHWAY_MODE_STYLES[Number(mode)]?.icon];
  const { stroke, fill } = glyph ?? {};
  return (
    `<g transform="scale(${size}) scale(0.0333) translate(-15 -15)">` +
    '<circle cx="15" cy="15" r="14.5" fill="#0f172a" stroke="#ffffff" stroke-opacity="0.5" stroke-width="1.6"/>' +
    (stroke
      ? `<path d="${stroke}" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`
      : '') +
    (fill ? `<path d="${fill}" fill="#ffffff"/>` : '') +
    '</g>'
  );
}

export function modeColor(mode: string): string {
  const { category } = PATHWAY_MODE_STYLES[Number(mode)] ?? {
    category: 'horizontal' as const,
  };
  return PATHWAY_CATEGORY_STYLES[category].color;
}

/** `stroke-dasharray` for a line of this width; empty for a solid one. */
export function modeDash(mode: string, width: number): string {
  const { category } = PATHWAY_MODE_STYLES[Number(mode)] ?? {
    category: 'horizontal' as const,
  };
  const { dash } = PATHWAY_CATEGORY_STYLES[category];
  return dash
    ? ` stroke-dasharray="${dash.map((part) => f(part * width)).join(' ')}"`
    : '';
}

export const isOneWay = ({ connection: { row, back } }: LayoutLink): boolean =>
  !back && row.is_bidirectional !== '1';

/** Points along +x, centred on 0, 0. */
export function arrowHead(color: string): string {
  return `<path d="M-3.5 -4.5 4.5 0 -3.5 4.5z" fill="${color}"/>`;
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

/** The fills of the map's stop circles, by `location_type`. */
const NODE_FILLS: Record<number, string> = {
  0: '#ffffff',
  1: '#ffffff',
  2: '#f59e0b',
  3: '#8b5cf6',
  4: '#10b981',
};
const NODE_RADII: Record<number, number> = {
  0: 6,
  1: 6,
  2: 5.5,
  3: 3.8,
  4: 4.5,
};

export interface NodeLook {
  estimated: boolean;
  focused: boolean;
}

/** A node's circle, centred on 0, 0; hollow where the position is a guess. */
export function nodeMark(
  locationType: number,
  { estimated, focused }: NodeLook,
  palette: Palette
): string {
  const radius = NODE_RADII[locationType] ?? 4;
  if (focused) {
    return (
      `<circle r="${radius + 8}" fill="${palette.accent}" fill-opacity="0.25"/>` +
      `<circle r="${radius + 2}" fill="${palette.accent}" stroke="#ffffff" stroke-width="2"/>` +
      (estimated ? `<circle r="${radius - 2}" fill="#ffffff"/>` : '')
    );
  }
  const fill = NODE_FILLS[locationType] ?? '#ffffff';
  if (estimated) {
    const stroke = fill === '#ffffff' ? palette.text : fill;
    return `<circle r="${radius}" fill="${palette.surface}" stroke="${stroke}" stroke-width="1.8" stroke-dasharray="2.4 1.4"/>`;
  }
  const casing = locationType === 3 ? '#ffffff' : '#37474f';
  return (
    `<circle r="${radius}" fill="${fill}" stroke="${casing}" stroke-width="${locationType === 3 ? 1 : 1.8}"/>` +
    (locationType === 1 ? '<circle r="2.2" fill="#111111"/>' : '')
  );
}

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
