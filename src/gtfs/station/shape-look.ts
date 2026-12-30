/** How each kind of OSM shape looks, on the map, on the plates and in a legend. */

import { onGround } from '../../marks/contrast';
import { onPage } from '../../marks/svg';
import type { MapGround } from '../../marks/tokens';
import { escapeHtml } from '../../util/escape-html';
import { shapeKindName } from './station-labels';
import type { ShapeKind } from './station-shapes';

interface ShapeLook {
  /** Of the surface; the line or outline is `shapeLineColor`. */
  color: string;
  /** Opacity of the surface. */
  fill: number;
  /** Of the line or outline in pixels, at full opacity. */
  width: number;
}

const SAND = '#b08d4f';
const GRAY = '#8b93a1';

export const SHAPE_LOOKS: Record<ShapeKind, ShapeLook> = {
  building: { color: '#9a7b5f', fill: 0.06, width: 1.4 },
  area: { color: GRAY, fill: 0.1, width: 0.8 },
  corridor: { color: SAND, fill: 0.2, width: 1 },
  room: { color: GRAY, fill: 0.24, width: 0.8 },
  platform: { color: '#4f86c6', fill: 0.4, width: 1.2 },
  wall: { color: GRAY, fill: 0, width: 1.4 },
  stairs: { color: GRAY, fill: 0.2, width: 0.8 },
  elevator: { color: '#707988', fill: 0.6, width: 1 },
  entrance: { color: '#707988', fill: 1, width: 1.4 },
};

/** On a photo only bright lines show. */
export const shapeColor = (kind: ShapeKind, onPhoto: boolean): string =>
  onPhoto
    ? kind === 'platform'
      ? '#a9d0ff'
      : '#ffffff'
    : SHAPE_LOOKS[kind].color;

/** The line or outline, which holds on the ground by itself. */
export const shapeLineColor = (kind: ShapeKind, ground: MapGround): string =>
  onGround(shapeColor(kind, ground === 'satellite'), ground);

/** The same on the page. */
export const shapePageColor = (kind: ShapeKind): string =>
  onPage(SHAPE_LOOKS[kind].color);

/** Dashes of a corridor that is mapped as a line, in pixels. */
export const CORRIDOR_DASH = [3, 2.5];

/** Side of the square marks, in pixels: GTFS nodes are larger, and round. */
export const MARK_PX = 7;

/** A small sample of the kind, in a 20 by 20 box around 0, 0. */
function sampleMarkup(kind: ShapeKind): string {
  const { color, fill, width } = SHAPE_LOOKS[kind];
  const line = shapePageColor(kind);
  switch (kind) {
    case 'stairs':
      return `<path d="M-9 0H9" style="stroke:${line}" stroke-width="9" stroke-dasharray="1.5 1.5"/>`;
    case 'entrance':
    case 'elevator': {
      const half = MARK_PX / 2;
      return `<rect x="${-half}" y="${-half}" width="${MARK_PX}" height="${MARK_PX}" stroke-width="1.6" style="${kind === 'entrance' ? `fill:#ffffff;stroke:${line}` : `fill:${line};stroke:#ffffff`}"/>`;
    }
    case 'wall':
      return `<path d="M-9 0H9" style="stroke:${line}" stroke-width="2"/>`;
    default:
      return `<rect x="-9" y="-5.5" width="18" height="11" fill="${color}" fill-opacity="${fill}" style="stroke:${line}" stroke-width="${width}"/>`;
  }
}

export const shapeSample = (kind: ShapeKind): string =>
  `<svg class="size-5 shrink-0" viewBox="-10 -10 20 20" aria-hidden="true">${sampleMarkup(kind)}</svg>`;

/** Items of a legend for the kinds there are. */
export function shapeLegendItems(kinds: readonly ShapeKind[]): string[] {
  return kinds.map(
    (kind) =>
      `<li class="flex items-center gap-1.5">${shapeSample(kind)}${escapeHtml(shapeKindName(kind))}</li>`
  );
}

const COPYRIGHT = 'https://www.openstreetmap.org/copyright';

/** The credit that goes wherever a shape is shown, as a link. */
export const OSM_CREDIT = `<a class="link" href="${COPYRIGHT}" target="_blank" rel="noopener noreferrer">\u00a9 OpenStreetMap contributors</a>`;
