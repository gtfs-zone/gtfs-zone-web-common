/**
 * The marks as SVG markup, for lists, keys and the station diagram. Strings
 * only, no DOM. What depends on the ground follows the `color-scheme` of the
 * page, so nothing renders again when the theme changes. The name of what an
 * icon shows is in the text beside it, so the icons are hidden from readers.
 */

import {
  CATEGORY_COLORS,
  GRID,
  GROUNDS,
  LIST_ICON_PX,
  LIST_PX,
  type GroundColors,
} from './tokens';
import { casingFor, onGround } from './contrast';
import {
  OBJECT,
  modeMark,
  roleOf,
  type DiffState,
  type NodeRole,
  type ObjectKind,
} from './glyphs';
import {
  arrowShapes,
  badgeShapes,
  nodeShapes,
  pathwayShapes,
  signShapes,
  type Shape,
} from './shapes';

const lightDark = (light: string, dark: string): string =>
  light === dark ? light : `light-dark(${light},${dark})`;

const { light, dark } = GROUNDS;
const PAGE: GroundColors = {
  edge: lightDark(light.edge, dark.edge),
  dot: lightDark(light.dot, dark.dot),
  dotEdge: lightDark(light.dotEdge, dark.dotEdge),
};

/** The casing of a line on the page. */
export const pageCasing = (color: string): string =>
  lightDark(casingFor(color, 'light'), casingFor(color, 'dark'));

/** A colour that holds on the page by itself. */
export const onPage = (color: string): string =>
  lightDark(onGround(color, 'light'), onGround(color, 'dark'));

/** Names on the page and their halo, as on the map. */
export const PAGE_TEXT = lightDark(light.text, dark.text);
export const PAGE_HALO = lightDark(light.halo, dark.halo);

/** The casing of a pathway's line on the page. */
export const pathwayPageCasing = (mode: string | number | undefined): string =>
  pageCasing(CATEGORY_COLORS[modeMark(mode).category]);

function shapeMarkup(shape: Shape): string {
  if ('text' in shape) {
    const { text, x, y, size, fill } = shape;
    return `<text x="${x}" y="${y}" dy=".36em" text-anchor="middle" font-size="${size}" font-weight="700" font-family="system-ui,sans-serif" stroke="none" style="fill:${fill}">${text}</text>`;
  }
  const { d, fill, stroke, width, dash, at } = shape;
  const place = at
    ? ` transform="translate(${at.x} ${at.y}) scale(${at.scale})"`
    : '';
  const line = stroke
    ? `;stroke:${stroke}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash.join(' ')}"` : ' stroke-linecap="round" stroke-linejoin="round"'}`
    : ';stroke:none"';
  return `<path d="${d}"${place} style="fill:${fill ?? 'none'}${line}/>`;
}

const markup = (shapes: readonly Shape[]): string =>
  shapes.map(shapeMarkup).join('');

/** The markup of a mark `size` px high, its glyph on 0, 0. */
const placed = (shapes: readonly Shape[], size: number): string => {
  const scale = Math.round((size / GRID) * 1e4) / 1e4;
  return `<g transform="scale(${scale}) translate(${-GRID / 2} ${-GRID / 2})">${markup(shapes)}</g>`;
};

/** A node of `size` px inside another drawing, its middle on 0, 0. */
export const nodeMarkup = (
  role: NodeRole,
  size: number,
  ring?: readonly string[]
): string => placed(nodeShapes(role, { ...PAGE, ring }), size);

/**
 * A pathway's icon inside another drawing, the middle of its glyph on 0, 0.
 * Of several modes it shows the number alone.
 */
export const pathwayMarkup = (
  mode: string | number | undefined,
  size: number,
  count = 1,
  isMixed = false
): string => {
  const { category, glyph } = modeMark(mode);
  const badge = badgeShapes(category, isMixed ? null : glyph, PAGE, count);
  return placed(badge.shapes, size);
};

/** A pathway's arrow inside another drawing, pointing right from 0, 0. */
export const arrowMarkup = (
  mode: string | number | undefined,
  size: number
): string =>
  placed(
    arrowShapes(
      CATEGORY_COLORS[modeMark(mode).category],
      pathwayPageCasing(mode)
    ),
    size
  );

/** An icon of its own, centred in the room that every icon of a list gets. */
function icon(shapes: readonly Shape[], size: number, width = GRID): string {
  const side = (GRID * LIST_ICON_PX) / size;
  const room = Math.max(side, width);
  const px = Math.round((room / side) * LIST_ICON_PX * 10) / 10;
  const from = (length: number, all: number) =>
    Math.round(((length - all) / 2) * 100) / 100;
  return `<svg class="shrink-0" width="${px}" height="${LIST_ICON_PX}" viewBox="${from(width, room)} ${from(GRID, side)} ${Math.round(room * 100) / 100} ${Math.round(side * 100) / 100}" aria-hidden="true">${markup(shapes)}</svg>`;
}

export interface StopIconOptions {
  /** False for a stop that has no location of its own. */
  located?: boolean;
  /** The colours of its lines, `#rrggbb`; ink without any. */
  ring?: readonly string[];
}

/** The mark of a stop by its `location_type`. */
export function stopIcon(
  locationType?: string | number,
  { located = true, ring }: StopIconOptions = {}
): string {
  const role = located ? roleOf(locationType) : 'unlocated';
  return icon(nodeShapes(role, { ...PAGE, ring }), LIST_PX[role]);
}

/** The icon of a pathway by its `pathway_mode`, with a number of several. */
export function pathwayIcon(mode?: string | number, count = 1): string {
  const { shapes, width } = pathwayShapes(mode, PAGE, count);
  return icon(shapes, LIST_ICON_PX, width);
}

/** The badge that says added, changed or removed. */
export const signIcon = (state: DiffState): string =>
  icon(signShapes(state, PAGE), 13);

/** An outline in the colour of the text, for what the map does not mark. */
export const objectIcon = (kind: ObjectKind): string =>
  `<svg class="shrink-0" width="${LIST_ICON_PX}" height="${LIST_ICON_PX}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${OBJECT[kind]}"/></svg>`;
