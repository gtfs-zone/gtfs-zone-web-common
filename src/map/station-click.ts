/**
 * What a click or the pointer means at a station's insides. It can mean several
 * things: the stops of a number badge, the rows of an icon in its place or of a
 * line that pathways share, two lines too close to tell apart, or stops drawn on
 * one spot.
 * `gtfs/station/station-choice.ts` lets the reader pick one.
 */

import type { Map as MapLibreMap, MapGeoJSONFeature, Point } from 'maplibre-gl';
import type { StationTarget } from '../gtfs/station/station-views';
import { stopMarkPx } from '../gtfs/stop-mark';
import type { StopKind } from '../gtfs/stop-markers';
import {
  PATHWAYS_ARROWS_LAYER,
  PATHWAYS_CLICKAREA_LAYER,
  PATHWAYS_ICONS_LAYER,
  PATHWAY_SPOTS_LAYER,
  STATION_STACKS_LAYER,
} from './station-internals';
import { pathwayIconRank } from './pathway-style';

/** Less than a tile rounds a position by, so only one spot is one. */
const SAME_SPOT_PX = 0.5;
/** Pathways that cross are both meant where a click is this equally close. */
const SAME_LINE_PX = 2;
/** Below this the icons of two bowed pathways cover each other. */
const TWIN_GAP_PX = 10;
const M_PER_DEG_LAT = 110540;

type Properties = MapGeoJSONFeature['properties'];

/**
 * A host's own layers over those of `StationInternalsLayers` and its stops, with
 * features of the same properties. They are hit first.
 */
export interface StationOverlay<T extends StationTarget> {
  stacks: string;
  spots: string;
  icons: string;
  lines: string;
  stops: string;
  stopOf: (properties: Properties) => T;
  /** The rows of a line or a badge that are not in its `pathway_ids`. */
  rowsOf: (properties: Properties) => T[];
  /** The one row of a line of two directions that the overlay is about. */
  onlyKeyOf: (properties: Properties) => string | null;
}

export interface StationClick<T extends StationTarget> {
  /** Empty where neither a stop nor a pathway is hit. */
  targets: T[];
  /**
   * No marker is hit, only the click area around one, which is far wider: a
   * host with other things to click lets those go first.
   */
  isNear: boolean;
}

interface Hit<T> {
  feature: MapGeoJSONFeature;
  target: T;
}

/** Whether a target is another one than that row, or its copy that is gone. */
const keyOf = ({ key, removed }: StationTarget): string =>
  `${!!removed}|${key}`;

function hits(
  map: MapLibreMap,
  point: Point,
  layer: string | undefined
): MapGeoJSONFeature[] {
  return layer !== undefined && map.getLayer(layer)
    ? map.queryRenderedFeatures(point, { layers: [layer] })
    : [];
}

const idsOf = (properties: Properties, name: string): string[] =>
  (JSON.parse(String(properties[name] ?? '[]')) as string[]).filter(Boolean);

/** The parts of a line in pixels; a tile can cut it into several. */
function partsOf(map: MapLibreMap, { geometry }: MapGeoJSONFeature): Point[][] {
  const parts =
    geometry.type === 'MultiLineString'
      ? geometry.coordinates
      : [(geometry as GeoJSON.LineString).coordinates];
  return parts.map((part) =>
    part.map((at) => map.project(at as [number, number]))
  );
}

function distanceTo(parts: Point[][], point: Point): number {
  let nearest = Infinity;
  for (const part of parts) {
    for (let i = 1; i < part.length; i++) {
      const along = part[i].sub(part[i - 1]);
      const from = point.sub(part[i - 1]);
      const length = along.x ** 2 + along.y ** 2 || 1;
      const share = (from.x * along.x + from.y * along.y) / length;
      const on = along.mult(Math.max(0, Math.min(1, share)));
      nearest = Math.min(nearest, from.dist(on));
    }
  }
  return nearest;
}

function pixelOf(map: MapLibreMap, { geometry }: MapGeoJSONFeature): Point {
  return map.project(
    (geometry as GeoJSON.Point).coordinates as [number, number]
  );
}

/** The other of two bowed lines where the zoom draws them as good as one. */
function closeTwin(
  map: MapLibreMap,
  { geometry, properties }: MapGeoJSONFeature
): string[] {
  if (!properties.twin_ids) {
    return [];
  }
  const [lng, lat] = (
    geometry.type === 'MultiLineString'
      ? geometry.coordinates[0][0]
      : (geometry as GeoJSON.LineString).coordinates[0]
  ) as [number, number];
  const north = lat + Number(properties.twin_gap_m) / M_PER_DEG_LAT;
  const gap = map.project([lng, lat]).dist(map.project([lng, north]));
  return gap < TWIN_GAP_PX ? idsOf(properties, 'twin_ids') : [];
}

/** The stops drawn where the first one is, that one first. */
function stopsOnSpot<T extends StationTarget>(
  map: MapLibreMap,
  stops: Hit<T>[]
): T[] {
  const top = pixelOf(map, stops[0].feature);
  const targets = new Map<string, T>();
  for (const { feature, target } of stops) {
    if (pixelOf(map, feature).dist(top) <= SAME_SPOT_PX) {
      targets.set(keyOf(target), target);
    }
  }
  return [...targets.values()];
}

/**
 * The stops, or else the pathways, that a click at `point` can mean. A stop
 * comes before a pathway only where its marker is hit.
 *
 * @param stopsLayer the `clickLayer` of the stops' `StopMarkerLayers`
 */
export function stationClickAt<T extends StationTarget = StationTarget>(
  map: MapLibreMap,
  point: Point,
  stopsLayer: string,
  overlay?: StationOverlay<T>
): StationClick<T> {
  const targetOf = (table: StationTarget['table'], key: string) =>
    ({ table, key }) as T;
  /** Its `stop_ids` are the ends it is dimmed by, not part of it. */
  const rowsIn = ({ properties }: MapGeoJSONFeature): T[] => [
    ...idsOf(properties, 'pathway_ids').map((key) => targetOf('pathways', key)),
    ...(overlay?.rowsOf(properties) ?? []),
  ];

  const [stack] = [
    ...hits(map, point, overlay?.stacks),
    ...hits(map, point, STATION_STACKS_LAYER),
  ];
  if (stack) {
    const stops = idsOf(stack.properties, 'stop_ids');
    return {
      targets: [
        ...stops.map((key) => targetOf('stops', key)),
        ...rowsIn(stack),
      ],
      isNear: false,
    };
  }

  const stops: Hit<T>[] = [
    ...hits(map, point, overlay?.stops).map((feature) => ({
      feature,
      target: overlay!.stopOf(feature.properties),
    })),
    ...hits(map, point, stopsLayer).map((feature) => ({
      feature,
      target: targetOf('stops', String(feature.properties.stop_id)),
    })),
  ];
  const away = ({ feature }: Hit<T>) => pixelOf(map, feature).dist(point);
  const onMarker = stops
    .filter((stop) => {
      const kind = stop.feature.properties.kind as StopKind;
      return away(stop) <= stopMarkPx(kind, map.getZoom()) / 2 + 1;
    })
    .sort((a, b) => away(a) - away(b));
  // The host's icons are over the stops of the map, and under its own.
  const [ownSpot] = hits(map, point, overlay?.spots);
  const isOnOwnStop = onMarker.some(
    ({ feature }) => feature.layer?.id === overlay?.stops
  );
  if (ownSpot && !isOnOwnStop) {
    return { targets: rowsIn(ownSpot), isNear: false };
  }
  if (onMarker.length > 0) {
    return { targets: stopsOnSpot(map, onMarker), isNear: false };
  }

  /**
   * The rows that a click on one line means. The two directions of one walkway
   * are no choice: it is the one that the overlay is about, or else the one that
   * leaves from the end nearer to the click.
   */
  const meantBy = (feature: MapGeoJSONFeature): T[] => {
    const rows = rowsIn(feature);
    const isGoneOneWay = !!rows[0]?.removed !== !!rows[1]?.removed;
    // An icon in its place has no nearer end: its rows are one entry of the list.
    const isSpot = feature.geometry.type === 'Point';
    if (
      isSpot ||
      feature.properties.count !== 1 ||
      rows.length !== 2 ||
      isGoneOneWay
    ) {
      return rows;
    }
    const only = overlay?.onlyKeyOf(feature.properties) ?? null;
    if (only !== null) {
      return rows.filter(({ key }) => key === only);
    }
    const parts = partsOf(map, feature);
    const start = parts[0][0];
    const end = parts.at(-1)!.at(-1)!;
    return [rows[point.dist(start) <= point.dist(end) ? 0 : 1]];
  };

  // MapLibre does not give them in the order that they are drawn in.
  const iconsAt = (layer: string | undefined) => {
    const rank = ({ properties }: MapGeoJSONFeature) =>
      pathwayIconRank(properties.pathway_mode);
    return hits(map, point, layer).sort((a, b) => rank(b) - rank(a));
  };
  const [icon] = [
    ...iconsAt(overlay?.icons),
    ...iconsAt(PATHWAY_SPOTS_LAYER),
    ...iconsAt(PATHWAYS_ICONS_LAYER),
    ...hits(map, point, PATHWAYS_ARROWS_LAYER),
  ];
  const lines = icon
    ? [{ feature: icon, distance: 0 }]
    : [
        ...hits(map, point, overlay?.lines),
        ...hits(map, point, PATHWAYS_CLICKAREA_LAYER),
      ].map((feature) => ({
        feature,
        distance: distanceTo(partsOf(map, feature), point),
      }));
  const nearest = Math.min(...lines.map(({ distance }) => distance));
  const targets = new Map<string, T>();
  const seen = new Set<string>();
  for (const { feature, distance } of lines) {
    // The overlay's line lies on the one of the map, and several tiles have both.
    const id = String(feature.properties.pathway_ids);
    if (distance > nearest + SAME_LINE_PX || (id !== '[]' && seen.has(id))) {
      continue;
    }
    seen.add(id);
    const twin = closeTwin(map, feature);
    const rows =
      twin.length > 0
        ? [...rowsIn(feature), ...twin.map((key) => targetOf('pathways', key))]
        : meantBy(feature);
    for (const target of rows) {
      targets.set(keyOf(target), target);
    }
  }
  return targets.size > 0 || stops.length === 0
    ? { targets: [...targets.values()], isNear: false }
    : { targets: stopsOnSpot(map, stops), isNear: true };
}
