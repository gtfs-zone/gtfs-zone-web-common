/**
 * The map's layer specification around the stops: source ids, layer ids, zoom
 * ramps and the expressions that drive the route spotlight.
 *
 * Companion to `stop-marker-style.ts`, which owns the stops themselves.
 *
 * Pure builders only - no DOM, no map handle, no `this`, no app types, no
 * CONFIG. Callers own `addSource`, `addLayer`, the layer order, and what fills
 * the sources.
 */

import type { ExpressionSpecification } from 'maplibre-gl';
import type { RouteCasings } from '../gtfs/route-colors';
import { CASING_PX, HIT_PX, type MapGround } from '../marks/tokens';

/** The stop source, and the bottom and the hit test layer drawn from it. */
export const STOPS_SOURCE = 'stops';
export const STOPS_HALO_LAYER = 'stops-halo';
export const STOPS_CLICKAREA_LAYER = 'stops-clickarea';

/**
 * Zoom band over which every station's pathways, their nodes and the ground
 * blob fade in.
 */
export const STATION_INTERNALS_ZOOM_MIN = 16;
export const STATION_INTERNALS_ZOOM_MAX = 17;

/**
 * The `maxzoom` of a layer that is drawn however far in, the most MapLibre
 * takes. The bound is exclusive: with `MAP_MAX_ZOOM` a layer is gone there.
 */
export const LAYER_MAX_ZOOM = 24;

/** The route source and its layer stack, casing first. */
export const ROUTES_SOURCE = 'routes';
export const ROUTES_CASING_LAYER = 'routes-casing';
export const ROUTES_BACKGROUND_LAYER = 'routes-background';
export const ROUTES_DIRECTION_LAYER = 'routes-direction';
export const ROUTES_CLICKAREA_LAYER = 'routes-clickarea';

// Zoom-interpolated line widths for the cased route look. The casing is an
// outline drawn underneath the colored line so routes read as crisp ribbons
// over the basemap at any zoom.
//
// Selection uses a "spotlight" treatment instead of extra highlight layers:
// non-selected routes dim to low opacity and the selected route gets a width
// bump, both as paint-expression updates on the two base layers.
export const ROUTE_WIDTH_STOPS: Array<[number, number]> = [
  [10, 1.5],
  [13, 3.5],
  [16, 7.5],
];
/** Width in px of a route's invisible click area, at any zoom. */
export const ROUTE_HIT_WIDTH = HIT_PX;
export const ROUTE_CASING_WIDTH_STOPS: Array<[number, number]> =
  ROUTE_WIDTH_STOPS.map(([zoom, width]) => [zoom, width + CASING_PX]);
/** What the spotlight multiplies the width of a line and its casing by. */
export const ROUTE_SPOTLIGHT_BUMP = 1.35;

/** The `line-color` of a layer of route casings. */
export const routeCasingColor = (
  ground: MapGround
): ExpressionSpecification => [
  'get',
  (ground === 'light'
    ? 'casingLight'
    : 'casingDark') satisfies keyof RouteCasings,
];

/**
 * Build a zoom-interpolated line-width expression. When `match` is given,
 * matched routes get their width multiplied by `bump` (the spotlight bump).
 */
export function zoomWidth(
  widthStops: Array<[number, number]>,
  match: ExpressionSpecification | null,
  bump: number
): ExpressionSpecification {
  const expr: unknown[] = ['interpolate', ['linear'], ['zoom']];
  for (const [zoom, width] of widthStops) {
    expr.push(zoom, match ? ['case', match, width * bump, width] : width);
  }
  return expr as unknown as ExpressionSpecification;
}

/** Matches the given route ids, or null for "spotlight nothing". */
export function routeMatch(
  route_ids: string[] | null
): ExpressionSpecification | null {
  if (!route_ids || route_ids.length === 0) {
    return null;
  }
  return [
    'in',
    ['get', 'route_id'],
    ['literal', route_ids],
  ] as unknown as ExpressionSpecification;
}

/** Matches no feature: the direction layer's resting state. */
export const NO_ROUTE_FILTER = [
  '==',
  ['get', 'route_id'],
  '',
] as unknown as ExpressionSpecification;

/** Route line opacity under the spotlight: matched routes full, rest dimmed. */
export function routeSpotlightOpacity(
  match: ExpressionSpecification | null,
  dim: number
): ExpressionSpecification | number {
  return match
    ? (['case', match, 1, dim] as unknown as ExpressionSpecification)
    : 1;
}

/**
 * Lift the spotlighted routes above everything else. line-sort-key is a layout
 * property, so it cannot read feature-state, but the same literal route_id
 * match used for opacity works here unchanged. Layout changes force a tile
 * re-layout, which is fine once per selection but must never be driven from
 * hover.
 */
export function routeSortKeyExpression(
  match: ExpressionSpecification | null,
  spotlightKey: number
): ExpressionSpecification {
  return match
    ? ([
        'case',
        match,
        spotlightKey,
        ['get', 'sortKey'],
      ] as unknown as ExpressionSpecification)
    : (['get', 'sortKey'] as unknown as ExpressionSpecification);
}
