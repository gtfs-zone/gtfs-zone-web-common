/**
 * The realtime map's layer engine: the `routes`, `stops` and `vehicles`
 * sources (routes and stops as vector tiles cut in the feed's store worker,
 * see `store-tiles.ts`), what fills them from a `GTFSScheduled` and a
 * vehicle list, the
 * route and stop spotlight, the feature-state sync with its `sourcedata`
 * retry, and the single map-level hit test.
 *
 * Built on `layer-specs.ts` (route widths and spotlight expressions) and
 * `stop-marker-layers.ts` (the stops). The editor's manager is its own: it adds
 * pathways, levels, flex zones, transfers and the editing affordances on top
 * of a different data model.
 *
 * `V` is the app's own vehicle shape. `X` is extra data a vehicle hit carries
 * back, written onto each vehicle feature by `VehicleExtra.properties` and
 * read off the hit feature by `VehicleExtra.target`, so it survives the
 * vehicle dropping out of the latest positions.
 */

import type {
  ExpressionSpecification,
  FilterSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
  MapGeoJSONFeature,
} from 'maplibre-gl';
import type { GTFSScheduled } from '../gtfs/scheduled';
import {
  hasPosition,
  type AlertRecord,
  type RtExtras,
  type VehiclePosition,
} from '../gtfs/rt-types';
import { isActiveNow } from '../gtfs/alerts';
import { DELAY_RING_COLORS } from '../gtfs/map-key';
import { RT_STOPS_CLICKAREA_LAYER, RtExtrasLayers } from './rt-extras-layers';
import {
  STOP_ALERTS_LAYER,
  StopAlertLayers,
  alertSeverity,
  worseSeverity,
  type StopAlertPoint,
} from './stop-alert-layers';
import { vehicleRouteId } from '../gtfs/entity-render';
import {
  ROUTES_SOURCE_LAYER,
  ROUTE_TILES_MAXZOOM,
  STOPS_SOURCE_LAYER,
  STOP_TILES_MAXZOOM,
  setSourceTiles,
  tileUrl,
  useTileFeed,
} from './store-tiles';
import { FADED, GROUNDS, INK, PAPER, STATE_RING } from '../marks/tokens';
import { clearThemeColorCache, resolveThemeColor } from '../util/theme-color';
import { mapAccent, mapGround } from './basemap-control';
import {
  extendBBox,
  fittableBounds,
  fittablePoint,
  type BBox,
  type Corners,
} from '../util/bbox';
import { onMapClick } from './click-away';
import { ensureMapIcons } from './icons';
import {
  StationInternalsLayers,
  buildStationInternals,
} from './station-internals';
import {
  ROUTE_LABELS_LAYER,
  clearRouteLabelImages,
  installRouteLabelImages,
  routeBadgeImage,
  routeLabelLayerSpec,
  routeLabelText,
} from './route-labels';
import {
  NO_ROUTE_FILTER,
  ROUTES_CASING_LAYER,
  ROUTES_CLICKAREA_LAYER,
  ROUTES_DIRECTION_LAYER,
  ROUTES_SOURCE,
  ROUTE_CASING_WIDTH_STOPS,
  ROUTE_HIT_WIDTH,
  ROUTE_SPOTLIGHT_BUMP,
  ROUTE_WIDTH_STOPS,
  STOPS_CLICKAREA_LAYER,
  STOPS_HALO_LAYER,
  STOPS_SOURCE,
  routeCasingColor,
  routeMatch,
  routeSortKeyExpression,
  routeSpotlightOpacity,
  zoomWidth,
} from './layer-specs';
import { StopMarkerLayers } from './stop-marker-layers';
import {
  CROWD_LEVELS,
  VEHICLE_ZOOMS,
  crowdAt,
  crowdLevels,
  scaleAt,
  sizeAt,
  worldPoint,
  type VehicleSizeKind,
} from './vehicle-size';

/**
 * Counts of feed data the map could not draw: a stop with no id, or a vehicle
 * whose route doesn't exist in the schedule.
 */
export interface MapDataIssues {
  /** Rows in stops.txt with a blank `stop_id` — unaddressable by feature-state. */
  stopsMissingId: number;
  /** Rows in stops.txt with no position of their own or on a parent. */
  stopsMissingCoords: number;
  /** Vehicles whose `trip.route_id` doesn't resolve against the schedule. */
  vehiclesUnmatched: number;
  /**
   * Vehicles sharing a promoted map-feature id after key derivation. Must be 0:
   * a non-zero count means the derived `key` collapsed two vehicles onto one
   * feature (the "one click highlights all of them" failure) and the app's
   * key derivation is broken.
   */
  vehiclesDuplicateKeys: number;
}

/** The realtime vehicle layers, which `layer-specs.ts` knows nothing about. */
const VEHICLES_SOURCE = 'vehicles';
const VEHICLES_HALO_LAYER = 'vehicles-halo';
const VEHICLES_CASING_LAYER = 'vehicles-casing';
const VEHICLES_DOT_LAYER = 'vehicles-dot';
const VEHICLES_ARROW_OUTLINE_LAYER = 'vehicles-arrow-outline';
const VEHICLES_ARROW_CASING_LAYER = 'vehicles-arrow-casing';
const VEHICLES_ARROW_RING_LAYER = 'vehicles-arrow-ring';
const VEHICLES_ARROW_LAYER = 'vehicles-arrow';
const VEHICLES_LABEL_LAYER = 'vehicles-label';
const VEHICLES_CLICKAREA_LAYER = 'vehicles-clickarea';

/** The colored route line. The editor names this layer `routes-background`. */
const ROUTES_LINE_LAYER = 'routes-line';

/** Layer ids in paint order, bottom first, but for the stops. Used by `clear()`. */
const LAYER_ORDER = [
  ROUTES_CASING_LAYER,
  ROUTES_LINE_LAYER,
  ROUTES_DIRECTION_LAYER,
  ROUTES_CLICKAREA_LAYER,
  ROUTE_LABELS_LAYER,
  VEHICLES_HALO_LAYER,
  VEHICLES_CASING_LAYER,
  VEHICLES_DOT_LAYER,
  VEHICLES_ARROW_OUTLINE_LAYER,
  VEHICLES_ARROW_CASING_LAYER,
  VEHICLES_ARROW_RING_LAYER,
  VEHICLES_ARROW_LAYER,
  VEHICLES_LABEL_LAYER,
  VEHICLES_CLICKAREA_LAYER,
] as const;

const SOURCE_IDS = [ROUTES_SOURCE, STOPS_SOURCE, VEHICLES_SOURCE] as const;

/**
 * Click priority, topmost first. A single map-level click handler queries these
 * in order rather than registering one handler per layer, so a vehicle sitting
 * on top of its own stop focuses the vehicle instead of firing both.
 */
const HIT_LAYERS = [
  VEHICLES_CLICKAREA_LAYER,
  ROUTE_LABELS_LAYER,
  STOP_ALERTS_LAYER,
  STOPS_CLICKAREA_LAYER,
  RT_STOPS_CLICKAREA_LAYER,
  ROUTES_CLICKAREA_LAYER,
] as const;

/**
 * Relative change in the vehicles' ground spacing below which their sizes are
 * left as they are.
 */
const RESCALE_TOLERANCE = 0.05;

/** line-sort-key for the spotlighted route, far above any natural key. */
const SPOTLIGHT_SORT_KEY = 1_000_000;

/**
 * Zoom range over which the direction arrows fade in, above the stop band so
 * they appear last.
 */
const ROUTE_ARROW_FADE_ZOOM_MIN = 12;
const ROUTE_ARROW_FADE_ZOOM_MAX = 13.5;

/** Fill for a vehicle whose trip or route does not resolve in the schedule. */
export const VEHICLE_UNMATCHED_COLOR = '#94a3b8';

const FOCUSED: ExpressionSpecification = [
  'boolean',
  ['feature-state', 'focused'],
  false,
];

/** Outer ring of every vehicle, so a route-colored marker reads on top of its
 *  own route line; the white inner ring keeps it readable on dark basemaps. */
const VEHICLE_CASING_COLOR = INK;

/** Around that ring, which may have the colour of a delay class. */
const VEHICLE_OUTLINE_PX = 1;

/** Outer ring colour by `delay_class`, the same rule as `formatDelay`. */
function delayRing(): ExpressionSpecification {
  return [
    'match',
    ['get', 'delay_class'],
    ...Object.entries(DELAY_RING_COLORS).flatMap(([cls, [token, fallback]]) => [
      cls,
      resolveThemeColor(token, fallback),
    ]),
    VEHICLE_CASING_COLOR,
  ] as unknown as ExpressionSpecification;
}

/** `formatDelay`'s classes: under a minute either way, early, under 5 min late, later. */
function delayClass(seconds: number | undefined): string {
  if (seconds === undefined) {
    return '';
  }
  if (Math.abs(seconds) < 60) {
    return 'on-time';
  }
  if (seconds < 0) {
    return 'early';
  }
  return seconds < 300 ? 'late' : 'very-late';
}

/** Vehicle badges show from this zoom. */
const VEHICLE_LABEL_MIN_ZOOM = 15;

/**
 * Gap from a vehicle's centre to its badge's left edge by zoom: about the
 * dot's radius, so the badge touches the vehicle's side.
 */
const VEHICLE_LABEL_OFFSET = [
  'interpolate',
  ['linear'],
  ['zoom'],
  15,
  ['literal', [7, 0]],
  18,
  ['literal', [11, 0]],
] as unknown as ExpressionSpecification;

/** Fill of a scheduled (simulated) vehicle; its route color moves to the edge. */
const VEHICLE_SCHEDULED_FILL = PAPER;

const SCHEDULED: ExpressionSpecification = [
  'boolean',
  ['get', 'scheduled'],
  false,
];

const byZoom = (...stops: unknown[]): ExpressionSpecification =>
  [
    'interpolate',
    ['linear'],
    ['zoom'],
    ...stops,
  ] as unknown as ExpressionSpecification;

/**
 * Ring widths in pixels around every vehicle dot, focused and not: the inner ring (white, or the route color on a scheduled vehicle),
 * then the dark ring.
 */
const VEHICLE_RINGS = {
  inner: { normal: 1.5, focused: 3 },
  scheduled: { normal: 3, focused: 4 },
  dark: 2,
};

/** Ground spacing between the vehicles in view, by zoom. */
type Crowd = (z: number) => number;

/**
 * A vehicle size by zoom at the crowd's ground spacing `world`; `out` wraps
 * each stop's value.
 */
function vehicleSize(
  kind: VehicleSizeKind,
  world: Crowd,
  out: (v: number) => unknown = (v) => v
): ExpressionSpecification {
  return byZoom(
    ...VEHICLE_ZOOMS.flatMap((z) => [z, out(sizeAt(kind, world(z), z))])
  );
}

/** Share of the dot's radius its two rings may take at most. */
const VEHICLE_RING_SHARE = 0.5;

/**
 * Ring widths around the arrow in `vehicle-arrow` image pixels, so they scale
 * with icon-size: the inner ring (wider on a scheduled vehicle), then the dark
 * ring, then the outline. Baked into the images rather than drawn as a halo.
 */
const ARROW_RINGS = { inner: 2, scheduled: 3.5, dark: 1.5, outline: 1.5 };

/** The arrow images: the fill, then each ring and casing grown out to its width. */
const ARROW_IMAGES: Record<string, number> = {
  'vehicle-arrow': 0,
  'vehicle-arrow-ring': ARROW_RINGS.inner,
  'vehicle-arrow-ring-wide': ARROW_RINGS.scheduled,
  'vehicle-arrow-casing': ARROW_RINGS.inner + ARROW_RINGS.dark,
  'vehicle-arrow-casing-wide': ARROW_RINGS.scheduled + ARROW_RINGS.dark,
  'vehicle-arrow-outline':
    ARROW_RINGS.inner + ARROW_RINGS.dark + ARROW_RINGS.outline,
  'vehicle-arrow-outline-wide':
    ARROW_RINGS.scheduled + ARROW_RINGS.dark + ARROW_RINGS.outline,
};

/**
 * Every vehicle's rings by zoom: both rings shrink together where they would
 * take more than VEHICLE_RING_SHARE of the dot. `f({ inner, dark }, z)` gives
 * each stop's value.
 */
function vehicleRings(
  world: Crowd,
  f: (rings: { inner: number; dark: number }, z: number) => number
): ExpressionSpecification {
  const { inner, scheduled, dark } = VEHICLE_RINGS;
  const rings = (z: number, width: number) => {
    const total = width + dark;
    const room = VEHICLE_RING_SHARE * sizeAt('casing', world(z), z);
    const fit = Math.min(1, room / total);
    return f({ inner: width * fit, dark: dark * fit }, z);
  };
  return byZoom(
    ...VEHICLE_ZOOMS.flatMap((z) => [
      z,
      [
        'case',
        FOCUSED,
        [
          'case',
          SCHEDULED,
          rings(z, scheduled.focused),
          rings(z, inner.focused),
        ],
        ['case', SCHEDULED, rings(z, scheduled.normal), rings(z, inner.normal)],
      ],
    ])
  );
}

/** A sized vehicle property: [layer, paint or layout, property, value]. */
type VehicleSized =
  | [
      string,
      'paint',
      Parameters<MapLibreMap['setPaintProperty']>[1],
      ExpressionSpecification,
    ]
  | [
      string,
      'layout',
      Parameters<MapLibreMap['setLayoutProperty']>[1],
      ExpressionSpecification,
    ];

/** Each sized vehicle property at the crowd's ground spacing `world`. */
function vehicleSizes(world: Crowd): VehicleSized[] {
  return [
    [
      VEHICLES_HALO_LAYER,
      'paint',
      'circle-radius',
      vehicleSize('halo', world, (v) => ['case', FOCUSED, v, 0]),
    ],
    [
      VEHICLES_CASING_LAYER,
      'paint',
      'circle-radius',
      vehicleSize('casing', world),
    ],
    [
      VEHICLES_DOT_LAYER,
      'paint',
      'circle-radius',
      vehicleRings(
        world,
        (r, z) => sizeAt('casing', world(z), z) - r.inner - r.dark
      ),
    ],
    [
      VEHICLES_DOT_LAYER,
      'paint',
      'circle-stroke-width',
      vehicleRings(world, (r) => r.inner),
    ],
    ...[
      VEHICLES_ARROW_OUTLINE_LAYER,
      VEHICLES_ARROW_CASING_LAYER,
      VEHICLES_ARROW_RING_LAYER,
      VEHICLES_ARROW_LAYER,
    ].map((id): VehicleSized => [
      id,
      'layout',
      'icon-size',
      vehicleSize('arrow', world),
    ]),
    [
      VEHICLES_CLICKAREA_LAYER,
      'paint',
      'circle-radius',
      vehicleSize('hit', world),
    ],
  ];
}

/** `crowdLevels` for the vehicles in the map's view. */
function crowdWorld(map: MapLibreMap, features: GeoJSON.Feature[]): number[] {
  const b = map.getBounds();
  const [x0, y0] = worldPoint(b.getWest(), b.getNorth());
  const [x1, y1] = worldPoint(b.getEast(), b.getSouth());
  const view = {
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    halfW: (x1 - x0) / 2,
    halfH: (y1 - y0) / 2,
  };
  const points = features.map((f) => {
    const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
    return worldPoint(lng, lat);
  });
  return crowdLevels(points, view, map.getZoom());
}

/** A feature the map can focus. A vehicle hit also carries the app's `X`. */
export type MapFocusTarget<X extends object = object> =
  | { kind: 'stop'; id: string }
  | { kind: 'route'; id: string }
  | ({ kind: 'vehicle'; id: string } & X);

type FocusTarget = MapFocusTarget | null;

/** Extra per-vehicle data written onto the feature and read back on a hit. */
export interface VehicleExtra<V extends VehiclePosition, X extends object> {
  properties(vehicle: V): Record<string, string | number | boolean>;
  target(properties: Record<string, unknown>): X;
}

const EMPTY: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

export class LayerManager<
  V extends VehiclePosition = VehiclePosition,
  X extends object = object,
> {
  private map: MapLibreMap;
  private vehicleExtra: VehicleExtra<V, X> | null;
  private feed: GTFSScheduled | null = null;

  /** Tile URL generation of the current feed; 0 before any feed. */
  private tileGen = 0;
  private vehiclesData: GeoJSON.FeatureCollection = EMPTY;
  private latestVehicles: V[] = [];
  /** Ground spacing of the vehicles in view at each crowd level, from `crowdWorld`. */
  private vehicleWorld: number[] = CROWD_LEVELS.map(() => Infinity);

  private focus: FocusTarget = null;
  /** The stops of the spotlighted route. */
  private routeStopIds: string[] = [];
  /** Armed while feature state is waiting for a source to finish loading. */
  private retry: (() => void) | null = null;

  issues: MapDataIssues = {
    stopsMissingId: 0,
    stopsMissingCoords: 0,
    vehiclesUnmatched: 0,
    vehiclesDuplicateKeys: 0,
  };

  onSelect: ((target: MapFocusTarget<X>) => void) | null = null;
  /** Called when a click lands on no feature — the map's "click away". */
  onEmptySelect: (() => void) | null = null;

  /** Resolved once per theme; `refreshAccentColor` re-reads it. */
  private accent: string;
  /** Realtime `Shape` and `Stop` entities. */
  private extras: RtExtrasLayers;
  private stationInternals: StationInternalsLayers;
  private stops: StopMarkerLayers;
  private stopAlerts: StopAlertLayers;
  private alertRecords: AlertRecord[] = [];
  /** Delay in seconds of a vehicle, from the app's trip updates. */
  private vehicleDelay: ((v: V) => number | undefined) | null = null;
  /** Routes spotlit with no focus target, from `setFocus`. */
  private focusRouteIds: string[] | null = null;

  constructor(map: MapLibreMap, vehicleExtra?: VehicleExtra<V, X>) {
    this.map = map;
    this.accent = mapAccent(map);
    this.extras = new RtExtrasLayers(map, this.accent);
    this.stopAlerts = new StopAlertLayers(map);
    this.stops = new StopMarkerLayers(map, {
      source: STOPS_SOURCE,
      sourceLayer: STOPS_SOURCE_LAYER,
    });
    this.stationInternals = new StationInternalsLayers(map, {
      groundBefore: () =>
        this.map.getLayer(ROUTES_CASING_LAYER)
          ? ROUTES_CASING_LAYER
          : this.firstStopLayer(),
      pathwaysBefore: () => this.firstStopLayer(),
      clickable: false,
    });
    this.vehicleExtra = vehicleExtra ?? null;
    map.on('moveend', () => this.rescaleVehicles());
    installRouteLabelImages(map, (routeId) => {
      const route = this.feed?.routes.get(routeId);
      return route
        ? {
            text: routeLabelText(route),
            color: route.color,
            textColor: route.text_color,
          }
        : null;
    });
  }

  /**
   * Re-resolve the accent against the now-active theme and repaint every
   * property painted with it. Called by the theme controller; the layers are
   * already on the map, so this cannot go through `addLayers`.
   */
  refreshAccentColor(): void {
    clearThemeColorCache();
    this.accent = mapAccent(this.map);
    this.extras.setAccent(this.accent);
    this.stops.refreshTheme();
    if (this.map.getLayer(VEHICLES_HALO_LAYER)) {
      this.map.setPaintProperty(
        VEHICLES_HALO_LAYER,
        'circle-color',
        this.accent
      );
      this.map.setPaintProperty(
        VEHICLES_HALO_LAYER,
        'circle-stroke-color',
        this.accent
      );
    }
  }

  // ── Data in ────────────────────────────────────────────────────────────────

  setScheduledFeed(feed: GTFSScheduled | null): void {
    this.feed = feed;
    this.tileGen = useTileFeed(feed);
    setSourceTiles(this.map, ROUTES_SOURCE, this.tileUrl('routes'));
    setSourceTiles(this.map, STOPS_SOURCE, this.tileUrl('stops'));
    this.issues.stopsMissingId = feed?.stopTiles.missingId ?? 0;
    this.issues.stopsMissingCoords = feed?.stopTiles.missingCoords ?? 0;
    if (this.map.style) {
      clearRouteLabelImages(this.map);
    }
    this.stops.clearImages();
    this.stops.setStopCount(feed?.stopTiles.stops ?? 0);
    this.stationInternals.setData(
      buildStationInternals(
        feed ? [...feed.stops.values()].map((stop) => stop.raw) : [],
        feed?.pathways ?? []
      )
    );
    this.setStopAlerts(this.alertRecords);
    // A new feed almost never contains the old focus; AppState clears it
    // separately, but the map's own spotlight and feature state have to go now
    // either way.
    this.stops.setHovered([]);
    this.setFocus(null);
  }

  setVehicles(positions: V[]): void {
    // A vehicle with no reported position is listed on pages, not drawn
    const drawn = positions.filter(hasPosition);
    this.latestVehicles = drawn;
    this.vehiclesData = this.buildVehicles(drawn);
    // setData rather than re-adding the source: re-adding on every 15s poll
    // flashes the markers and drops their feature state.
    (this.map.getSource(VEHICLES_SOURCE) as GeoJSONSource | undefined)?.setData(
      this.vehiclesData
    );
    this.rescaleVehicles();
    // The focused vehicle may have just appeared or changed trips.
    if (this.focus?.kind === 'vehicle') {
      this.applySpotlight(this.spotlightRouteIds());
    }
    this.syncFeatureState();
  }

  /** Where `buildVehicles` reads each vehicle's delay from; null for none. */
  setVehicleDelaySource(source: ((v: V) => number | undefined) | null): void {
    this.vehicleDelay = source;
  }

  /** Markers above the drawn stops the active alerts name, most severe per stop. */
  setStopAlerts(records: AlertRecord[]): void {
    this.alertRecords = records;
    const feed = this.feed;
    const byStop = new Map<string, StopAlertPoint>();
    for (const record of records) {
      if (!feed || !isActiveNow(record.alert)) {
        continue;
      }
      const severity = alertSeverity(record.alert.severityLevel);
      const stopIds = new Set(
        this.drawnStopIds(
          (record.alert.informedEntity ?? []).flatMap((e) =>
            e.stopId ? [e.stopId] : []
          )
        )
      );
      for (const stopId of stopIds) {
        const stop = feed.stops.get(stopId);
        if (!stop) {
          continue;
        }
        const point = byStop.get(stopId);
        if (point) {
          point.severity = worseSeverity(point.severity, severity);
          point.count++;
        } else {
          byStop.set(stopId, {
            stopId,
            lon: stop.lon,
            lat: stop.lat,
            severity,
            count: 1,
          });
        }
      }
    }
    this.stopAlerts.setData([...byStop.values()]);
  }

  /** Draw the realtime `Shape` and `Stop` entities of the last poll. */
  setRealtimeExtras(extras: RtExtras): void {
    this.extras.setData(extras);
  }

  // ── Focus ──────────────────────────────────────────────────────────────────

  /**
   * `stopIds` spotlights those stops, as a route focus does its own: a trip
   * the schedule lacks, focused with its vehicle (or nothing) as the target.
   * `shapeId` highlights a realtime shape. `routeIds` spotlights those routes
   * and their stops when there is no target (an alert's routes).
   */
  setFocus(
    target: FocusTarget,
    stopIds?: string[],
    shapeId?: string,
    routeIds?: string[]
  ): void {
    this.extras.setFocus(
      target?.kind === 'stop' && !this.feed?.stops.has(target.id)
        ? target.id
        : null,
      shapeId ?? null
    );
    this.focus = target;

    this.focusRouteIds = !target && routeIds?.length ? routeIds : null;
    // Route focus spotlights the route and its stops; anything else clears it.
    this.routeStopIds =
      target?.kind === 'route'
        ? this.stopIdsForRoute(target.id)
        : [
            ...new Set([
              ...this.withStations(stopIds ?? []),
              ...(this.focusRouteIds ?? []).flatMap((id) =>
                this.stopIdsForRoute(id)
              ),
            ]),
          ];
    const dimRouteIds =
      target?.kind === 'route' ? [target.id] : this.focusRouteIds;
    this.stops.setFocused(target?.kind === 'stop' ? target.id : null);
    this.stops.setSpotlight(
      this.routeStopIds.length ? this.routeStopIds : null
    );
    this.stopAlerts.setLit(this.routeStopIds.length ? this.routeStopIds : null);
    this.applySpotlight(this.spotlightRouteIds());
    this.applyVehicleDim(dimRouteIds);
    this.syncFeatureState();
  }

  /**
   * Routes to spotlight: the focused route, the focused vehicle's route, or
   * the routes focused without a target.
   */
  private spotlightRouteIds(): string[] | null {
    const target = this.focus;
    if (!target) {
      return this.focusRouteIds;
    }
    if (target?.kind === 'route') {
      return [target.id];
    }
    if (target?.kind === 'vehicle') {
      const feature = this.vehiclesData.features.find(
        (f) => f.properties?.vehicle_id === target.id
      );
      const routeId = feature?.properties?.route_id;
      return routeId ? [String(routeId)] : null;
    }
    return null;
  }

  /**
   * Light the stop whose row is hovered in the panel's route strip. It never
   * disturbs the selection, and a stop that is both still reads as focused.
   */
  setHoveredStop(stop_id: string | null): void {
    this.stops.setHovered(stop_id === null ? [] : [stop_id]);
  }

  /**
   * Push the wanted feature state onto the route and vehicle sources.
   *
   * Every pass first wipes *all* feature state on each source with
   * `removeFeatureState({ source })`, then re-applies only what is wanted now.
   * Feature state on a GeoJSON source survives `setData`, so a `focused: true`
   * left on a feature would otherwise leak across focus changes and, since a
   * new feed reuses the same source, across feed changes too.
   *
   * `setFeatureState` silently no-ops when the source hasn't loaded its data
   * yet — exactly the case for the first focus restored from a link, and again
   * after every basemap change. Anything that doesn't land is retried on
   * `sourcedata` until it does; the clear runs on each retry pass as well.
   */
  private syncFeatureState(): void {
    let settled = true;

    for (const source of [ROUTES_SOURCE, VEHICLES_SOURCE]) {
      if (!this.map.getSource(source)) {
        continue;
      }
      try {
        this.map.removeFeatureState({
          source,
          sourceLayer: sourceLayerOf(source),
        });
      } catch (err) {
        console.debug(
          `[LayerManager] removeFeatureState failed for ${source}`,
          err
        );
      }
    }

    const target = this.focus;
    if (target && target.kind !== 'stop') {
      if (this.sourceReady(sourceFor(target.kind))) {
        this.setState(target.kind, target.id, { focused: true });
      } else {
        settled = false;
      }
    }

    if (settled) {
      this.disarmRetry();
    } else {
      this.armRetry();
    }
  }

  private sourceReady(id: string): boolean {
    return Boolean(this.map.getSource(id)) && this.map.isSourceLoaded(id);
  }

  private armRetry(): void {
    if (this.retry) {
      return;
    }
    this.retry = () => this.syncFeatureState();
    this.map.on('sourcedata', this.retry);
  }

  private disarmRetry(): void {
    if (!this.retry) {
      return;
    }
    this.map.off('sourcedata', this.retry);
    this.retry = null;
  }

  private setState(kind: 'route' | 'vehicle', id: string, state: object): void {
    const source = sourceFor(kind);
    if (!this.map.getSource(source)) {
      return;
    }
    try {
      this.map.setFeatureState(
        { source, sourceLayer: sourceLayerOf(source), id },
        state
      );
    } catch (err) {
      console.debug(
        `[LayerManager] setFeatureState failed for ${kind} ${id}`,
        err
      );
    }
  }

  /**
   * Dim every vehicle that isn't running on the spotlighted route, and lift the
   * ones that are above the rest. Vehicles carry `route_id` (resolved from the
   * trip when the position omits it), so the same literal match the route
   * spotlight uses works here unchanged.
   *
   * The focus halo is left alone: its radius is 0 unless the feature is
   * focused, and a route focus never coexists with a vehicle focus.
   */
  private applyVehicleDim(routeIds: string[] | null): void {
    const match = routeMatch(routeIds);
    const opacity = routeSpotlightOpacity(match, FADED);

    // Vehicles have no natural paint order — one bucket of markers all drawn at
    // once — so the lift is a plain 1-or-0 rather than an offset off a base key.
    // `icon-allow-overlap` is true on the arrow, which is the case where a
    // *greater* symbol-sort-key draws on top, matching circle-sort-key.
    const sortKey = (match
      ? ['case', match, 1, 0]
      : 0) as unknown as ExpressionSpecification;

    if (this.map.getLayer(VEHICLES_CASING_LAYER)) {
      this.map.setPaintProperty(
        VEHICLES_CASING_LAYER,
        'circle-opacity',
        opacity
      );
      this.map.setPaintProperty(
        VEHICLES_CASING_LAYER,
        'circle-stroke-opacity',
        opacity
      );
      this.map.setLayoutProperty(
        VEHICLES_CASING_LAYER,
        'circle-sort-key',
        sortKey
      );
    }
    if (this.map.getLayer(VEHICLES_DOT_LAYER)) {
      this.map.setPaintProperty(VEHICLES_DOT_LAYER, 'circle-opacity', opacity);
      this.map.setPaintProperty(
        VEHICLES_DOT_LAYER,
        'circle-stroke-opacity',
        opacity
      );
      this.map.setLayoutProperty(
        VEHICLES_DOT_LAYER,
        'circle-sort-key',
        sortKey
      );
    }
    for (const id of [
      VEHICLES_ARROW_OUTLINE_LAYER,
      VEHICLES_ARROW_CASING_LAYER,
      VEHICLES_ARROW_RING_LAYER,
      VEHICLES_ARROW_LAYER,
      VEHICLES_LABEL_LAYER,
    ]) {
      if (this.map.getLayer(id)) {
        this.map.setPaintProperty(id, 'icon-opacity', opacity);
        this.map.setLayoutProperty(id, 'symbol-sort-key', sortKey);
      }
    }
    // Sorted with the drawn layers so a click on stacked vehicles resolves to
    // whichever one visually reads as on top.
    if (this.map.getLayer(VEHICLES_CLICKAREA_LAYER)) {
      this.map.setLayoutProperty(
        VEHICLES_CLICKAREA_LAYER,
        'circle-sort-key',
        sortKey
      );
    }
  }

  private applySpotlight(routeIds: string[] | null): void {
    if (!this.map.getLayer(ROUTES_LINE_LAYER)) {
      return;
    }

    const match = routeMatch(routeIds);
    const opacity = routeSpotlightOpacity(match, FADED);

    this.map.setPaintProperty(ROUTES_LINE_LAYER, 'line-opacity', opacity);
    this.map.setPaintProperty(ROUTES_CASING_LAYER, 'line-opacity', opacity);
    this.map.setPaintProperty(
      ROUTES_LINE_LAYER,
      'line-width',
      zoomWidth(ROUTE_WIDTH_STOPS, match, ROUTE_SPOTLIGHT_BUMP)
    );
    this.map.setPaintProperty(
      ROUTES_CASING_LAYER,
      'line-width',
      zoomWidth(ROUTE_CASING_WIDTH_STOPS, match, ROUTE_SPOTLIGHT_BUMP)
    );

    const sortKey = routeSortKeyExpression(match, SPOTLIGHT_SORT_KEY);
    for (const id of [
      ROUTES_CASING_LAYER,
      ROUTES_LINE_LAYER,
      ROUTES_CLICKAREA_LAYER,
    ]) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, 'line-sort-key', sortKey);
      }
    }

    // Direction arrows only when exactly one route is spotlighted: a stop click
    // spotlights every route serving the stop, and arrows on all of them are
    // noise.
    if (this.map.getLayer(ROUTES_DIRECTION_LAYER)) {
      this.map.setFilter(
        ROUTES_DIRECTION_LAYER,
        routeIds && routeIds.length === 1
          ? ([
              '==',
              ['get', 'route_id'],
              routeIds[0],
            ] as unknown as FilterSpecification)
          : (NO_ROUTE_FILTER as unknown as FilterSpecification)
      );
    }
  }

  // ── Geometry lookups, for camera moves ─────────────────────────────────────

  stopPosition(stopId: string): [number, number] | null {
    return (
      this.feed?.resolvedPosition(stopId) ?? this.extras.stopPosition(stopId)
    );
  }

  /** Where the camera should ease to when focusing a stop; never 0,0. */
  focusPosition(stopId: string): [number, number] | null {
    return fittablePoint(this.stopPosition(stopId));
  }

  vehiclePosition(vehicleId: string): [number, number] | null {
    const v = this.latestVehicles.find((p) => p.key === vehicleId);
    return v && hasPosition(v) ? [v.lon, v.lat] : null;
  }

  /**
   * `[[west, south], [east, north]]`, or null when the route has no geometry
   * or its box reaches 0,0.
   */
  routeBounds(routeId: string): Corners | null {
    return fittableBounds(this.feed?.routeBounds.get(routeId));
  }

  /** Bounds of the stops the feed has among `stopIds`. */
  stopsBounds(stopIds: string[]): Corners | null {
    let box: BBox | null = null;
    for (const id of stopIds) {
      const stop = this.feed?.stops.get(id);
      const point: [number, number] | null = stop
        ? [stop.lon, stop.lat]
        : this.extras.stopPosition(id);
      if (point) {
        box = extendBBox(box, point[0], point[1]);
      }
    }
    return fittableBounds(box);
  }

  /** Bounds of a realtime shape, or null when the feed did not send it. */
  shapeBounds(shapeId: string): Corners | null {
    return this.extras.shapeBounds(shapeId);
  }

  /**
   * Bounds of every drawn stop and route line: the "fit the whole feed" box.
   * Without a schedule, the drawn vehicles' box instead.
   */
  feedBounds(): Corners | null {
    return this.feed
      ? fittableBounds(this.feed.mapBounds)
      : this.vehicleBounds();
  }

  /** Bounds of the drawn vehicles, or null when none is drawn. */
  vehicleBounds(): Corners | null {
    let box: BBox | null = null;
    for (const { lon, lat } of this.latestVehicles) {
      if (lon !== undefined && lat !== undefined) {
        box = extendBBox(box, lon, lat);
      }
    }
    return fittableBounds(box);
  }

  // ── Style lifecycle ────────────────────────────────────────────────────────

  /**
   * Re-add every source and layer. `map.setStyle()` destroys all of them, so
   * this runs on `basemap:changed` — without it, switching basemaps blanks all
   * GTFS data.
   */
  rebuild(): void {
    // The accent depends on the basemap too.
    this.refreshAccentColor();
    this.addArrowImage();
    // Registered images are dropped with the style too, and the direction layer
    // references `route-arrow` by name, so the glyphs have to be back first.
    ensureMapIcons(this.map);
    this.addSources();
    this.addLayers();
    // Neither paint overrides nor feature state survive a style swap.
    const routeIds =
      this.focus?.kind === 'route' ? [this.focus.id] : this.focusRouteIds;
    this.applySpotlight(this.spotlightRouteIds());
    this.applyVehicleDim(routeIds);
    this.syncFeatureState();
  }

  clear(): void {
    this.extras.remove();
    this.stationInternals.remove();
    this.stopAlerts.remove();
    this.stops.remove();
    for (const id of LAYER_ORDER) {
      if (this.map.getLayer(id)) {
        this.map.removeLayer(id);
      }
    }
    for (const id of SOURCE_IDS) {
      if (this.map.getSource(id)) {
        this.map.removeSource(id);
      }
    }
  }

  private tileUrl(layer: 'routes' | 'stops'): string {
    return tileUrl(this.feed ? layer : null, this.tileGen);
  }

  private addSources(): void {
    // promoteId lifts the id out of properties so setFeatureState can address
    // string ids like "place-jfk", which the vector-tile encoder cannot carry.
    if (!this.map.getSource(ROUTES_SOURCE)) {
      this.map.addSource(ROUTES_SOURCE, {
        type: 'vector',
        tiles: [this.tileUrl('routes')],
        maxzoom: ROUTE_TILES_MAXZOOM,
        promoteId: 'route_id',
      });
    }
    if (!this.map.getSource(STOPS_SOURCE)) {
      this.map.addSource(STOPS_SOURCE, {
        type: 'vector',
        tiles: [this.tileUrl('stops')],
        maxzoom: STOP_TILES_MAXZOOM,
        promoteId: 'stop_id',
      });
    }
    if (!this.map.getSource(VEHICLES_SOURCE)) {
      this.map.addSource(VEHICLES_SOURCE, {
        type: 'geojson',
        data: this.vehiclesData,
        promoteId: 'vehicle_id',
      });
    }
  }

  // ── Layers ─────────────────────────────────────────────────────────────────

  private addLayers(): void {
    this.addRouteLayers();
    this.stops.addTo();
    this.stationInternals.addLayers();
    // Realtime shapes under the schedule's stops, realtime stops above them.
    this.extras.addTo(STOPS_HALO_LAYER, undefined);
    // Above the stops so a label is not hidden under a station, below the
    // vehicles so it never covers one.
    if (!this.map.getLayer(ROUTE_LABELS_LAYER)) {
      this.map.addLayer(
        routeLabelLayerSpec(ROUTES_SOURCE, ROUTES_SOURCE_LAYER)
      );
    }
    this.addVehicleLayers();
    this.stopAlerts.addTo(undefined);
  }

  private addRouteLayers(): void {
    if (this.map.getLayer(ROUTES_CASING_LAYER)) {
      return;
    }

    this.map.addLayer({
      id: ROUTES_CASING_LAYER,
      type: 'line',
      source: ROUTES_SOURCE,
      'source-layer': ROUTES_SOURCE_LAYER,
      paint: {
        'line-color': routeCasingColor(mapGround(this.map)),
        'line-width': zoomWidth(ROUTE_CASING_WIDTH_STOPS, null, 1),
      },
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
        'line-sort-key': ['get', 'sortKey'],
      },
    });

    this.map.addLayer({
      id: ROUTES_LINE_LAYER,
      type: 'line',
      source: ROUTES_SOURCE,
      'source-layer': ROUTES_SOURCE_LAYER,
      paint: {
        'line-color': ['get', 'color'],
        'line-width': zoomWidth(ROUTE_WIDTH_STOPS, null, 1),
      },
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
        'line-sort-key': ['get', 'sortKey'],
      },
    });

    // Direction chevrons for the single spotlighted route. Above the ribbon so
    // it can never cover them, below every stop layer. Starts filtered to
    // nothing; applySpotlight owns the filter. Each line in a route's
    // MultiLineString runs in its own shape's travel direction, so a
    // bidirectional route gets arrows pointing both ways, one set per shape.
    this.map.addLayer({
      id: ROUTES_DIRECTION_LAYER,
      type: 'symbol',
      source: ROUTES_SOURCE,
      'source-layer': ROUTES_SOURCE_LAYER,
      filter: NO_ROUTE_FILTER as unknown as FilterSpecification,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': [
          'interpolate',
          ['linear'],
          ['zoom'],
          12,
          80,
          16,
          140,
        ],
        'icon-image': 'route-arrow',
        'icon-rotation-alignment': 'map',
        // An upright flip would reverse the arrow, the one thing this layer
        // must never do.
        'icon-keep-upright': false,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 16, 1],
        // Let collision detection interleave the arrows where two
        // opposite-direction features share a corridor, rather than stacking
        // them on top of each other.
        'icon-allow-overlap': false,
        'icon-ignore-placement': false,
      },
      paint: {
        'icon-opacity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          ROUTE_ARROW_FADE_ZOOM_MIN,
          0,
          ROUTE_ARROW_FADE_ZOOM_MAX,
          1,
        ],
      },
    });

    this.map.addLayer({
      id: ROUTES_CLICKAREA_LAYER,
      type: 'line',
      source: ROUTES_SOURCE,
      'source-layer': ROUTES_SOURCE_LAYER,
      paint: {
        'line-color': 'transparent',
        'line-width': ROUTE_HIT_WIDTH,
        'line-opacity': 0,
      },
      // Sorted identically to the drawn layers so a click on overlapping routes
      // resolves to whichever one visually reads as on top.
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
        'line-sort-key': ['get', 'sortKey'],
      },
    });
  }

  /** The bottom stop layer, which the station internals go under. */
  private firstStopLayer(): string | undefined {
    return this.map.getLayer(STOPS_HALO_LAYER) ? STOPS_HALO_LAYER : undefined;
  }

  /** Resizes the vehicle layers when the crowd in view changes. */
  private rescaleVehicles(): void {
    const next = crowdWorld(this.map, this.vehiclesData.features);
    // The sizes already follow the zoom, so what is left is the change from
    // vehicles entering or leaving the view. Skip small ones: icon-size is a
    // layout property and each update re-lays the symbols out. The scale is
    // proportional to the spacing, so a relative spacing change bounds it.
    const prev = this.vehicleWorld;
    if (
      prev.length === next.length &&
      next.every(
        (w, i) =>
          w === prev[i] ||
          Math.abs(w - prev[i]) <= RESCALE_TOLERANCE * Math.min(w, prev[i])
      )
    ) {
      return;
    }
    this.vehicleWorld = next;
    const z = this.map.getZoom();
    const world = crowdAt(next, z);
    console.log(
      `[LayerManager] vehicle crowd: spacing ${world.toPrecision(3)} at z0, scale ${scaleAt(world, z).toFixed(2)} at z${z.toFixed(1)}`
    );
    for (const [id, kind, prop, value] of vehicleSizes((z) =>
      crowdAt(next, z)
    )) {
      if (!this.map.getLayer(id)) {
        continue;
      }
      if (kind === 'paint') {
        this.map.setPaintProperty(id, prop, value);
      } else {
        this.map.setLayoutProperty(id, prop, value);
      }
    }
  }

  /**
   * A route-colored dot, or a route-colored arrow for vehicles with a bearing,
   * both in an inner ring then a dark ring, plus a halo around the focused one.
   * A scheduled vehicle is hollow: white fill, route-colored inner ring. Sizes
   * shrink where vehicles crowd, by a scale built from `vehicleWorld` into
   * every zoom stop so it follows the zoom as it happens.
   */
  private addVehicleLayers(): void {
    if (this.map.getLayer(VEHICLES_DOT_LAYER)) {
      return;
    }
    const size = new Map(
      vehicleSizes((z) => crowdAt(this.vehicleWorld, z)).map(
        ([id, , prop, value]) => [`${id} ${prop}`, value]
      )
    );
    const sized = (id: string, prop: string) => size.get(`${id} ${prop}`)!;
    const fill = [
      'case',
      SCHEDULED,
      VEHICLE_SCHEDULED_FILL,
      ['get', 'color'],
    ] as unknown as ExpressionSpecification;
    const inner = [
      'case',
      SCHEDULED,
      ['get', 'color'],
      PAPER,
    ] as unknown as ExpressionSpecification;
    const outline = GROUNDS[mapGround(this.map)].dot;
    const noBearing = [
      '==',
      ['get', 'has_bearing'],
      false,
    ] as unknown as FilterSpecification;
    const bearing = [
      '==',
      ['get', 'has_bearing'],
      true,
    ] as unknown as FilterSpecification;

    // Focus halo: a soft ring that only exists for the focused vehicle.
    this.map.addLayer({
      id: VEHICLES_HALO_LAYER,
      type: 'circle',
      source: VEHICLES_SOURCE,
      paint: {
        'circle-radius': sized(VEHICLES_HALO_LAYER, 'circle-radius'),
        'circle-color': this.accent,
        'circle-opacity': STATE_RING.fill,
        'circle-stroke-color': this.accent,
        'circle-stroke-width': ['case', FOCUSED, STATE_RING.selected, 0],
      },
    });

    // Dark circle under the dot: the dot's stroke is the inner ring and leaves
    // the casing's edge showing as the dark ring.
    this.map.addLayer({
      id: VEHICLES_CASING_LAYER,
      type: 'circle',
      source: VEHICLES_SOURCE,
      filter: noBearing,
      paint: {
        'circle-radius': sized(VEHICLES_CASING_LAYER, 'circle-radius'),
        'circle-color': delayRing(),
        'circle-stroke-color': outline,
        'circle-stroke-width': VEHICLE_OUTLINE_PX,
      },
    });

    this.map.addLayer({
      id: VEHICLES_DOT_LAYER,
      type: 'circle',
      source: VEHICLES_SOURCE,
      filter: noBearing,
      paint: {
        'circle-radius': sized(VEHICLES_DOT_LAYER, 'circle-radius'),
        'circle-color': fill,
        'circle-stroke-color': inner,
        'circle-stroke-width': sized(VEHICLES_DOT_LAYER, 'circle-stroke-width'),
      },
    });

    // The arrow as the dot: the fill on its inner ring on its dark casing, each
    // a grown copy of the arrow, so every part shares one icon-size and no
    // halo is drawn.
    const wide = (image: string) =>
      [
        'case',
        SCHEDULED,
        `${image}-wide`,
        image,
      ] as unknown as ExpressionSpecification;
    for (const [id, image, color] of [
      [VEHICLES_ARROW_OUTLINE_LAYER, wide('vehicle-arrow-outline'), outline],
      [VEHICLES_ARROW_CASING_LAYER, wide('vehicle-arrow-casing'), delayRing()],
      [VEHICLES_ARROW_RING_LAYER, wide('vehicle-arrow-ring'), inner],
      [VEHICLES_ARROW_LAYER, 'vehicle-arrow', fill],
    ] as const) {
      this.map.addLayer({
        id,
        type: 'symbol',
        source: VEHICLES_SOURCE,
        filter: bearing,
        layout: {
          'icon-image': image,
          'icon-size': sized(id, 'icon-size'),
          'icon-rotate': ['get', 'bearing'],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: {
          'icon-color': color,
        },
      });
    }

    // The route's badge against each vehicle: filled in the route colour, unlike
    // the line labels. Badges collide with each other but never hide a vehicle.
    this.map.addLayer({
      id: VEHICLES_LABEL_LAYER,
      type: 'symbol',
      source: VEHICLES_SOURCE,
      minzoom: VEHICLE_LABEL_MIN_ZOOM,
      filter: ['==', ['get', 'has_label'], true],
      layout: {
        'icon-image': routeBadgeImage(),
        'icon-anchor': 'left',
        'icon-offset': VEHICLE_LABEL_OFFSET,
        'icon-allow-overlap': false,
        'icon-ignore-placement': false,
        'icon-padding': 2,
      },
    });

    // Never smaller than the largest drawn vehicle (focused halo aside): the
    // clickarea is the sole hit-test layer, same contract as the stops one.
    this.map.addLayer({
      id: VEHICLES_CLICKAREA_LAYER,
      type: 'circle',
      source: VEHICLES_SOURCE,
      paint: {
        'circle-radius': sized(VEHICLES_CLICKAREA_LAYER, 'circle-radius'),
        'circle-color': 'transparent',
        'circle-opacity': 0,
      },
    });
  }

  /**
   * A north-pointing arrow as an SDF, so `icon-color` tints it per route: each
   * pixel's alpha is MapLibre's encoding of its signed distance d to the
   * outline, (6 - d) / 8 with d > 0 outside. Each of ARROW_IMAGES is the
   * same arrow grown out by its width, (6 - (d - grow)) / 8.
   *
   * Separate from `gtfs-zone-web-common`'s `map-icons.ts`: that file's `route-arrow` is a
   * white-on-dark chevron laid along a line, not a tintable vehicle marker.
   */
  private addArrowImage(): void {
    if (this.map.hasImage('vehicle-arrow')) {
      return;
    }

    // A 48-pixel arrow centred in a canvas padded for the widest grown copy.
    const pad = 8;
    const size = 48 + 2 * pad;
    const shape: [number, number][] = [
      [24, 6],
      [38, 40],
      [24, 32],
      [10, 40],
    ].map(([x, y]) => [x + pad, y + pad]);
    const edges = shape.map((a, i) => [a, shape[(i + 1) % shape.length]]);
    const segmentDistance = (
      x: number,
      y: number,
      [[ax, ay], [bx, by]]: [number, number][]
    ) => {
      const dx = bx - ax;
      const dy = by - ay;
      const t = Math.max(
        0,
        Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))
      );
      return Math.hypot(x - ax - t * dx, y - ay - t * dy);
    };
    // Even-odd crossings of a ray to the right.
    const inside = (x: number, y: number) =>
      edges.filter(
        ([[ax, ay], [bx, by]]) =>
          ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)
      ).length %
        2 ===
      1;
    const dist = new Float64Array(size * size);
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const x = px + 0.5;
        const y = py + 0.5;
        dist[py * size + px] =
          Math.min(...edges.map((e) => segmentDistance(x, y, e))) *
          (inside(x, y) ? -1 : 1);
      }
    }
    for (const [name, grow] of Object.entries(ARROW_IMAGES)) {
      const data = new Uint8ClampedArray(size * size * 4);
      dist.forEach((d, i) => {
        data[i * 4 + 3] = Math.round((255 * (6 - (d - grow))) / 8);
      });
      this.map.addImage(
        name,
        { width: size, height: size, data },
        { sdf: true }
      );
    }
  }

  // ── Interaction ────────────────────────────────────────────────────────────

  /**
   * One map-level handler rather than one per layer: overlapping features (a
   * vehicle parked on its own stop) would otherwise fire two selections.
   */
  attachInteraction(): void {
    onMapClick(this.map, {
      layers: HIT_LAYERS,
      onFeature: (features) => {
        const hit = this.topTarget(features);
        if (hit) {
          this.onSelect?.(hit);
        } else {
          this.onEmptySelect?.();
        }
      },
      onEmpty: () => this.onEmptySelect?.(),
    });
  }

  /** The hit feature of the highest-priority layer in `HIT_LAYERS`. */
  private topTarget(features: MapGeoJSONFeature[]): MapFocusTarget<X> | null {
    for (const layer of HIT_LAYERS) {
      for (const feature of features) {
        if (feature.layer.id !== layer) {
          continue;
        }
        const props = feature.properties ?? {};
        if (layer === STOP_ALERTS_LAYER && props.stop_id) {
          return { kind: 'stop', id: String(props.stop_id) };
        }
        if (layer === VEHICLES_CLICKAREA_LAYER && props.vehicle_id) {
          return {
            ...(this.vehicleExtra?.target(props) ?? ({} as X)),
            kind: 'vehicle',
            id: String(props.vehicle_id),
          };
        }
        if (
          (layer === STOPS_CLICKAREA_LAYER ||
            layer === RT_STOPS_CLICKAREA_LAYER) &&
          props.stop_id
        ) {
          return { kind: 'stop', id: String(props.stop_id) };
        }
        if (
          (layer === ROUTES_CLICKAREA_LAYER || layer === ROUTE_LABELS_LAYER) &&
          props.route_id
        ) {
          return { kind: 'route', id: String(props.route_id) };
        }
      }
    }
    return null;
  }

  // ── GeoJSON builders ───────────────────────────────────────────────────────

  private buildVehicles(
    positions: (V & { lat: number; lon: number })[]
  ): GeoJSON.FeatureCollection {
    const feed = this.feed;
    let unmatched = 0;
    const seenKeys = new Set<string>();
    let duplicateKeys = 0;

    const features = positions.map((v) => {
      const routeId = vehicleRouteId(feed, v);
      const route = routeId ? feed?.routes.get(routeId) : undefined;
      if (!route) {
        unmatched++;
      }
      if (seenKeys.has(v.key)) {
        duplicateKeys++;
      } else {
        seenKeys.add(v.key);
      }

      return {
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [v.lon, v.lat] },
        properties: {
          ...this.vehicleExtra?.properties(v),
          vehicle_id: v.key,
          bearing: v.bearing ?? 0,
          has_bearing: v.bearing !== undefined,
          scheduled: v.scheduled === true,
          color: route?.color ?? VEHICLE_UNMATCHED_COLOR,
          route_id: routeId ?? '',
          trip_id: v.tripId ?? '',
          delay_class: delayClass(this.vehicleDelay?.(v)),
          has_label: Boolean(route),
        },
      };
    });

    this.issues.vehiclesUnmatched = unmatched;
    this.issues.vehiclesDuplicateKeys = duplicateKeys;
    return { type: 'FeatureCollection', features };
  }

  /**
   * The station-level stops for a set of stop ids the feed has: each platform
   * mapped up to its station, which is what is drawn zoomed out.
   */
  private drawnStopIds(stopIds: string[]): string[] {
    const feed = this.feed;
    if (!feed) {
      return [];
    }
    const ids = new Set<string>();
    for (const stopId of stopIds) {
      if (feed.stops.has(stopId)) {
        ids.add(this.drawnAncestor(stopId));
      }
    }
    return [...ids];
  }

  /**
   * The given stops plus their stations. `stop_times` names platforms, which
   * only show zoomed in, so a subway route's `onRoute` state has to land on
   * its stations too or they get dimmed with everything else.
   */
  private withStations(stopIds: string[]): string[] {
    const feed = this.feed;
    if (!feed) {
      return [];
    }
    const ids = new Set<string>();
    for (const stopId of stopIds) {
      if (feed.stops.has(stopId)) {
        ids.add(stopId);
        ids.add(this.drawnAncestor(stopId));
      }
    }
    return [...ids];
  }

  private stopIdsForRoute(routeId: string): string[] {
    return this.withStations(this.feed?.stopsForRoute(routeId) ?? []);
  }

  /**
   * The nearest ancestor of a stop that is drawn at every zoom: a top-level
   * stop or a station. Platforms resolve up to their station; a platform with
   * no station resolves to itself.
   */
  private drawnAncestor(stopId: string): string {
    const feed = this.feed;
    if (!feed) {
      return stopId;
    }
    const stop = feed.stops.get(stopId);
    if (!stop) {
      return stopId;
    }
    // A station, or a stop with no parent.
    if (stop.location_type === 1 || !stop.parent_station) {
      return stopId;
    }
    const root = feed.stationRoot(stopId);
    return feed.stops.has(root) ? root : stopId;
  }
}

/** The source layer of a vector source, undefined for GeoJSON. */
function sourceLayerOf(source: string): string | undefined {
  return source === ROUTES_SOURCE ? ROUTES_SOURCE_LAYER : undefined;
}

/** The source a route's or a vehicle's features live in. */
function sourceFor(kind: 'route' | 'vehicle'): string {
  return kind === 'route' ? ROUTES_SOURCE : VEHICLES_SOURCE;
}
