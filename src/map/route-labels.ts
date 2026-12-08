/**
 * Route name labels along route lines: a symbol layer on a route source whose
 * features carry `route_id`, drawing one image per id (a route, or a key the
 * lookup resolves to several routes' names). Images are rendered
 * on demand by the map's missing image resolver, so the basemap needs no
 * glyphs.
 */

import type {
  ExpressionSpecification,
  FilterSpecification,
  Map as MapLibreMap,
  SymbolLayerSpecification,
} from 'maplibre-gl';

import { contrastTextColor } from '../gtfs/route-colors';

export const ROUTE_LABELS_LAYER = 'routes-label';

/** Prefix of the image ids; the rest is the route id. */
const LABEL_IMAGE = 'route-label|';

/** Labels fade in over this zoom range. */
const LABEL_ZOOM_MIN = 11;
const LABEL_ZOOM_MAX = 12;
const LABEL_FONT = '700 12px system-ui, sans-serif';
const LABEL_HEIGHT = 18;

export interface RouteLabel {
  text: string;
  color: string;
  textColor: string;
  /**
   * Names of several routes on one line, drawn in the line label in place of
   * `text` as adjacent pills, each in its route's colors. A part without
   * `textColor` gets black or white by contrast with `color`.
   */
  parts?: { text: string; color: string; textColor?: string }[];
}

/** Gap between the pills of a combined line label. */
const PILL_GAP = 2;

/** Prefix of the vehicle badge image ids; the rest is the route id. */
const BADGE_IMAGE = 'route-badge|';
const BADGE_FONT = '700 11px system-ui, sans-serif';
const BADGE_HEIGHT = 16;

/** The name shown for a route: short name, then long name, then the id. */
export function routeLabelText(route: {
  id: string;
  short_name?: string;
  long_name?: string;
}): string {
  return route.short_name || route.long_name || route.id;
}

interface Pill {
  text: string;
  color: string;
  textColor: string;
}

/**
 * The pills side by side, each `text` in `textColor` on a fill of `color` with
 * a white edge, as image data at 2x. The fill keeps the route color exact
 * while the text stays legible on any basemap.
 */
function pillsImage(pills: Pill[], font: string, h: number): ImageData {
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = font;
  const widths = pills.map((pill) =>
    Math.max(h, Math.ceil(probe.measureText(pill.text).width) + 10)
  );
  const w = widths.reduce((a, b) => a + b, 0) + PILL_GAP * (pills.length - 1);
  const canvas = document.createElement('canvas');
  canvas.width = (w + 2) * 2;
  canvas.height = (h + 2) * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ffffff';
  let x = 1;
  pills.forEach((pill, i) => {
    ctx.beginPath();
    ctx.roundRect(x, 1, widths[i], h, h / 2);
    ctx.fillStyle = pill.color;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pill.textColor;
    ctx.fillText(pill.text, x + widths[i] / 2, 1 + h / 2 + 0.5);
    x += widths[i] + PILL_GAP;
  });
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** A line label's pills: its parts, or its one route. */
function labelPills(label: RouteLabel): Pill[] {
  return label.parts
    ? label.parts.map((part) => ({
        text: part.text,
        color: part.color,
        textColor: part.textColor ?? contrastTextColor(part.color),
      }))
    : [{ text: label.text, color: label.color, textColor: label.textColor }];
}

/**
 * The label layer on `source` (`sourceLayer` for a vector source), labeling
 * every route.
 */
export function routeLabelLayerSpec(
  source: string,
  sourceLayer?: string
): SymbolLayerSpecification {
  return {
    id: ROUTE_LABELS_LAYER,
    type: 'symbol',
    source,
    ...(sourceLayer ? { 'source-layer': sourceLayer } : {}),
    minzoom: LABEL_ZOOM_MIN,
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': 400,
      'icon-image': ['concat', LABEL_IMAGE, ['get', 'route_id']],
      'icon-rotation-alignment': 'viewport',
      'icon-allow-overlap': false,
      'icon-padding': 4,
    },
    paint: {
      'icon-opacity': [
        'interpolate',
        ['linear'],
        ['zoom'],
        LABEL_ZOOM_MIN,
        0,
        LABEL_ZOOM_MAX,
        1,
      ],
    },
  };
}

/** The badge image of the feature's `route_id`, for vehicle labels. */
export function routeBadgeImage(): ExpressionSpecification {
  return ['concat', BADGE_IMAGE, ['get', 'route_id']];
}

/** Filter that labels only these routes. */
export function routeLabelFilter(routeIds: string[]): FilterSpecification {
  return [
    'in',
    ['get', 'route_id'],
    ['literal', [...new Set(routeIds)]],
  ] as unknown as FilterSpecification;
}

/**
 * Render label images when the map asks for them. `lookup` resolves a route id
 * to its text and colors, or null to leave the image missing. This takes the
 * map's one missing image resolver: a `styleimagemissing` listener cannot
 * supply an image for the request that fired it.
 */
export function installRouteLabelImages(
  map: MapLibreMap,
  lookup: (routeId: string) => RouteLabel | null
): void {
  map.setMissingStyleImageResolver((id) => {
    if (map.hasImage(id)) {
      return;
    }
    if (id.startsWith(LABEL_IMAGE)) {
      const label = lookup(id.slice(LABEL_IMAGE.length));
      if (label) {
        map.addImage(
          id,
          pillsImage(labelPills(label), LABEL_FONT, LABEL_HEIGHT),
          {
            pixelRatio: 2,
          }
        );
      }
    } else if (id.startsWith(BADGE_IMAGE)) {
      const label = lookup(id.slice(BADGE_IMAGE.length));
      if (label) {
        map.addImage(
          id,
          pillsImage(
            [
              {
                text: label.text,
                color: label.color,
                textColor: label.textColor,
              },
            ],
            BADGE_FONT,
            BADGE_HEIGHT
          ),
          {
            pixelRatio: 2,
          }
        );
      }
    }
  });
}

/**
 * Drop the label images of `routeIds`, or of every route, so they render again
 * with their current names and colors.
 */
export function clearRouteLabelImages(
  map: MapLibreMap,
  routeIds?: string[]
): void {
  const ids = routeIds
    ? routeIds.flatMap((id) => [`${LABEL_IMAGE}${id}`, `${BADGE_IMAGE}${id}`])
    : map
        .listImages()
        .filter(
          (id) => id.startsWith(LABEL_IMAGE) || id.startsWith(BADGE_IMAGE)
        );
  for (const id of ids) {
    if (map.hasImage(id)) {
      map.removeImage(id);
    }
  }
}
