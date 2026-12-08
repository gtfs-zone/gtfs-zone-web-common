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

export const ROUTE_LABELS_LAYER = 'routes-label';

/** Prefix of the image ids; the rest is the route id. */
const LABEL_IMAGE = 'route-label|';

/** Labels fade in over this zoom range. */
const LABEL_ZOOM_MIN = 11;
const LABEL_ZOOM_MAX = 12;
const LABEL_FONT = '600 12px system-ui, sans-serif';
const LABEL_HEIGHT = 18;

export interface RouteLabel {
  text: string;
  color: string;
  textColor: string;
  /**
   * Names of several routes on one line, each in its own color, drawn in the
   * line label in place of `text` and joined by LABEL_JOIN.
   */
  parts?: { text: string; color: string }[];
}

/** Separator between the parts of a combined line label, and its color. */
const LABEL_JOIN = ' / ';
const LABEL_JOIN_COLOR = '#555555';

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

/**
 * The parts in their colors, joined by LABEL_JOIN, with a light halo, as
 * image data at 2x.
 */
function labelImage(parts: { text: string; color: string }[]): ImageData {
  const runs = parts.flatMap((part, i) =>
    i ? [{ text: LABEL_JOIN, color: LABEL_JOIN_COLOR }, part] : [part]
  );
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = LABEL_FONT;
  const widths = runs.map((run) => probe.measureText(run.text).width);
  const w = Math.ceil(widths.reduce((a, b) => a + b, 0)) + 8;
  const h = LABEL_HEIGHT;
  const canvas = document.createElement('canvas');
  canvas.width = w * 2;
  canvas.height = h * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.font = LABEL_FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  // Halo under every run first, so no run's halo covers its neighbor's text
  let x = 4;
  runs.forEach((run, i) => {
    ctx.strokeText(run.text, x, h / 2);
    x += widths[i];
  });
  x = 4;
  runs.forEach((run, i) => {
    ctx.fillStyle = run.color;
    ctx.fillText(run.text, x, h / 2);
    x += widths[i];
  });
  return ctx.getImageData(0, 0, w * 2, h * 2);
}

/** `text` in a pill filled with `color`, white edge, as image data at 2x. */
function badgeImage(text: string, color: string, textColor: string): ImageData {
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = BADGE_FONT;
  const h = BADGE_HEIGHT;
  const w = Math.max(h, Math.ceil(probe.measureText(text).width) + 10);
  const canvas = document.createElement('canvas');
  canvas.width = (w + 2) * 2;
  canvas.height = (h + 2) * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.beginPath();
  ctx.roundRect(1, 1, w, h, h / 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.font = BADGE_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = textColor;
  ctx.fillText(text, 1 + w / 2, 1 + h / 2 + 0.5);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * The label layer on `source` (`sourceLayer` for a vector source), showing
 * nothing until a filter is set.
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
    filter: routeLabelFilter([]),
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
 * to its text and color, or null to leave the image missing. This takes the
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
          labelImage(label.parts ?? [{ text: label.text, color: label.color }]),
          {
            pixelRatio: 2,
          }
        );
      }
    } else if (id.startsWith(BADGE_IMAGE)) {
      const label = lookup(id.slice(BADGE_IMAGE.length));
      if (label) {
        map.addImage(id, badgeImage(label.text, label.color, label.textColor), {
          pixelRatio: 2,
        });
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
