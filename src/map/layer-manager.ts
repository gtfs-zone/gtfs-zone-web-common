/**
 * The realtime map's layer engine: the `routes`, `stops` and `vehicles`
 * sources (routes and stops as vector tiles cut in the feed's store worker,
 * see `store-tiles.ts`), what fills them from a `GTFSScheduled` and a
 * vehicle list, the
 * route and stop spotlight, the feature-state sync with its `sourcedata`
 * retry, and the single map-level hit test.
 *
 * Built on `layer-specs.ts` (filters, fade bands, spotlight expressions) and
 * `stop-layer-style.ts` (how one stop circle looks). The editor's manager is
 * its own: it adds pathways, levels, flex zones, transfers and the editing
 * affordances on top of a different data model.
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
import { clearThemeColorCache, resolveThemeColor } from '../util/theme-color';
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
  ROUTE_WIDTH_STOPS,
  STOPS_BACKGROUND_LAYER,
  STOPS_CLICKAREA_LAYER,
  STOPS_SOURCE,
  STOPS_STATION_DOT_LAYER,
  routeMatch,
  routeSortKeyExpression,
  routeSpotlightOpacity,
  specialStop,
  stationDotFilter,
  stationFadeOpacity,
  stopClickAreaRadius,
  stopFadeOpacity,
  zoomWidth,
  type StopFadeBands,
  type StopFeatureState,
} from './layer-specs';
import {
  STOP_FOCUS_HALO_LAYER,
  STOP_FOCUS_RING_LAYER,
  STOP_FOCUS_TOP_LAYER,
  focusHaloPaint,
  focusRingPaint,
  focusTopPaint,
  stationDotPaint,
  stopFillColor,
  stopsBackgroundLayout,
  stopsBackgroundPaint,
  type StopStyleOptions,
} from './stop-layer-style';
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
const VEHICLES_ARROW_CASING_LAYER = 'vehicles-arrow-casing';
const VEHICLES_ARROW_RING_LAYER = 'vehicles-arrow-ring';
const VEHICLES_ARROW_LAYER = 'vehicles-arrow';
const VEHICLES_LABEL_LAYER = 'vehicles-label';
const VEHICLES_CLICKAREA_LAYER = 'vehicles-clickarea';

/** The colored route line. The editor names this layer `routes-background`. */
const ROUTES_LINE_LAYER = 'routes-line';

/** Layer ids in paint order, bottom first. Used by `clear()` and ordering. */
const LAYER_ORDER = [
  ROUTES_CASING_LAYER,
  ROUTES_LINE_LAYER,
  ROUTES_DIRECTION_LAYER,
  ROUTES_CLICKAREA_LAYER,
  STOP_FOCUS_HALO_LAYER,
  STOP_FOCUS_RING_LAYER,
  STOPS_BACKGROUND_LAYER,
  STOP_FOCUS_TOP_LAYER,
  STOPS_STATION_DOT_LAYER,
  STOPS_CLICKAREA_LAYER,
  ROUTE_LABELS_LAYER,
  VEHICLES_HALO_LAYER,
  VEHICLES_CASING_LAYER,
  VEHICLES_DOT_LAYER,
  VEHICLES_ARROW_CASING_LAYER,
  VEHICLES_ARROW_RING_LAYER,
  VEHICLES_ARROW_LAYER,
  VEHICLES_LABEL_LAYER,
  VEHICLES_CLICKAREA_LAYER,
] as const;

const SOURCE_IDS = [ROUTES_SOURCE, STOPS_SOURCE, VEHICLES_SOURCE] as const;

const STOP_LAYERS = [
  STOP_FOCUS_HALO_LAYER,
  STOP_FOCUS_RING_LAYER,
  STOPS_BACKGROUND_LAYER,
  STOP_FOCUS_TOP_LAYER,
  STOPS_STATION_DOT_LAYER,
  STOPS_CLICKAREA_LAYER,
] as const;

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

const STOP_CLICK_RADIUS = 15;

/**
 * Zoom band over which every station's children, pathways and ground blob
 * fade in. Apps drawing their own stops (the editor) should use the same.
 */
export const STATION_INTERNALS_ZOOM_MIN = 16;
export const STATION_INTERNALS_ZOOM_MAX = 17;

/**
 * Zoom ranges over which plain stops and stations fade in. The stop band also
 * drives the click-area radius, so a faded stop is never clickable. The
 * station band sits below the stop band so stations stay legible past the
 * zoom where plain stops turn to mush.
 */
const FADE_BANDS: StopFadeBands = {
  stationMin: 7.5,
  stationMax: 9.5,
  stopMin: 10.5,
  stopMax: 12.5,
  childMin: STATION_INTERNALS_ZOOM_MIN,
  childMax: STATION_INTERNALS_ZOOM_MAX,
};

/**
 * Below this many stops the zoom fade is skipped: a small feed has no pile of
 * dots to avoid, and its one nearby stop should show at any zoom.
 */
const STOP_FADE_MIN_STOPS = 50;

/**
 * Relative change in the vehicles' ground spacing below which their sizes are
 * left as they are.
 */
const RESCALE_TOLERANCE = 0.05;

/** Opacity of stops, routes and vehicles off the spotlighted route. */
const SPOTLIGHT_STOP_DIM = 0.15;
const SPOTLIGHT_ROUTE_DIM = 0.2;
const SPOTLIGHT_VEHICLE_DIM = 0.25;
/** Width multipliers for the spotlighted route's line and casing. */
const SPOTLIGHT_LINE_BUMP = 1.35;
const SPOTLIGHT_CASING_BUMP = 1.3;
/** line-sort-key for the spotlighted route, far above any natural key. */
const SPOTLIGHT_SORT_KEY = 1_000_000;

/**
 * Zoom range over which the direction arrows fade in, above the stop band so
 * they appear last, and their opacity once in.
 */
const ROUTE_ARROW_FADE_ZOOM_MIN = 12;
const ROUTE_ARROW_FADE_ZOOM_MAX = 13.5;
const ROUTE_ARROW_OPACITY = 0.85;

/** Fill for a vehicle whose trip or route does not resolve in the schedule. */
export const VEHICLE_UNMATCHED_COLOR = '#94a3b8';

/**
 * Which feature states exempt a stop from the zoom fade here: the clicked stop,
 * the one hovered from the panel's route strip, and every stop on the
 * spotlighted route. Hover counts so pointing at a strip row still shows you
 * the stop when the map is zoomed out past where plain stops have faded. The
 * editor's `kept` state has no counterpart in a viewer.
 */
const SPECIAL_STATES: readonly StopFeatureState[] = [
  'focused',
  'hovered',
  'onRoute',
];
const SPECIAL_STOP = specialStop(SPECIAL_STATES);
/**
 * Which states exempt a station's child from the child band: the clicked one
 * and the one hovered in the panel, not the spotlighted route's, so a route
 * spotlight does not scatter platforms over a zoomed-out map.
 */
const CHILD_SPECIAL_STOP = specialStop(['focused', 'hovered']);

const FOCUSED: ExpressionSpecification = [
  'boolean',
  ['feature-state', 'focused'],
  false,
];

/**
 * Selection color, resolved from the active DaisyUI theme. Red is reserved for
 * errors, so selection must not use it. The fallback is only reached when the
 * token cannot be read at all.
 */
function accentColor(): string {
  return resolveThemeColor('--color-primary', '#3b82f6');
}

/** Plain-stop colors and sizes the shared paint builders read. */
function stopStyle(accent: string): StopStyleOptions {
  return {
    accent,
    backgroundColor: '#ffffff',
    strokeColor: '#37474f',
    strokeWidth: 2,
    radius: 5.5,
  };
}

/** Outer ring of every vehicle, so a route-colored marker reads on top of its
 *  own route line; the white inner ring keeps it readable on dark basemaps. */
const VEHICLE_CASING_COLOR = '#0f172a';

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
const VEHICLE_SCHEDULED_FILL = '#ffffff';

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
  dark: 1,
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
 * ring. Baked into the ring and casing images rather than drawn as a halo.
 */
const ARROW_RINGS = { inner: 2, scheduled: 3.5, dark: 1.5 };

/** The arrow images: the fill, then each ring and casing grown out to its width. */
const ARROW_IMAGES: Record<string, number> = {
  'vehicle-arrow': 0,
  'vehicle-arrow-ring': ARROW_RINGS.inner,
  'vehicle-arrow-ring-wide': ARROW_RINGS.scheduled,
  'vehicle-arrow-casing': ARROW_RINGS.inner + ARROW_RINGS.dark,
  'vehicle-arrow-casing-wide': ARROW_RINGS.scheduled + ARROW_RINGS.dark,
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
  /** The stop whose strip row is hovered in the panel, if any. */
  private hoveredStopId: string | null = null;
  /** Stops that *should* carry the `onRoute` feature-state on the map. */
  private wantedRouteStopIds: string[] = [];
  /** False while the feed is small enough that both zoom fade bands are skipped. */
  private stopFadeActive = true;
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
  private accent = accentColor();
  private stopStyle = stopStyle(this.accent);
  /** Realtime `Shape` and `Stop` entities. */
  private extras: RtExtrasLayers;
  private stationInternals: StationInternalsLayers;
  private stopAlerts: StopAlertLayers;
  private alertRecords: AlertRecord[] = [];
  /** Delay in seconds of a vehicle, from the app's trip updates. */
  private vehicleDelay: ((v: V) => number | undefined) | null = null;
  /** Routes spotlit with no focus target, from `setFocus`. */
  private focusRouteIds: string[] | null = null;

  constructor(map: MapLibreMap, vehicleExtra?: VehicleExtra<V, X>) {
    this.map = map;
    this.extras = new RtExtrasLayers(map, this.accent);
    this.stopAlerts = new StopAlertLayers(map);
    this.stationInternals = new StationInternalsLayers(map, {
      fadeMin: STATION_INTERNALS_ZOOM_MIN,
      fadeMax: STATION_INTERNALS_ZOOM_MAX,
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
    this.accent = accentColor();
    this.stopStyle = stopStyle(this.accent);
    this.extras.setAccent(this.accent);

    for (const id of [
      STOP_FOCUS_HALO_LAYER,
      STOP_FOCUS_RING_LAYER,
      VEHICLES_HALO_LAYER,
    ]) {
      if (!this.map.getLayer(id)) {
        continue;
      }
      this.map.setPaintProperty(id, 'circle-color', this.accent);
      this.map.setPaintProperty(id, 'circle-stroke-color', this.accent);
    }
    // Only the fill reads the accent on these two: the focused circle is
    // painted in it, everything else in the layer is accent-free.
    const fill = stopFillColor(this.accent, this.stopStyle.backgroundColor);
    for (const id of [STOPS_BACKGROUND_LAYER, STOP_FOCUS_TOP_LAYER]) {
      if (!this.map.getLayer(id)) {
        continue;
      }
      this.map.setPaintProperty(id, 'circle-color', fill);
    }
    // stops-background's opacity carries the route spotlight, which the
    // repaint above leaves untouched but applyStopDim re-derives anyway.
    this.applyStopDim();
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
    this.refreshStopFade(feed?.stopTiles.stops ?? 0);
    this.stationInternals.setData(
      buildStationInternals(
        feed ? [...feed.stops.values()].map((stop) => stop.raw) : [],
        feed?.pathways ?? []
      )
    );
    this.setStopAlerts(this.alertRecords);
    // A new feed almost never contains the old focus; AppState clears it
    // separately, but the map's own spotlight and feature state have to go now
    // either way. setFocus(null) wipes every source's feature state, so a stale
    // `focused`/`onRoute` cannot survive into the new feed.
    this.hoveredStopId = null;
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
    this.wantedRouteStopIds =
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
    this.applyStopDim();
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
   * Light the stop whose row is hovered in the panel's route strip. Its own
   * feature state, so hovering never disturbs the selection, and a stop that is
   * both still reads as focused.
   */
  setHoveredStop(stop_id: string | null): void {
    if (this.hoveredStopId === stop_id) {
      return;
    }
    this.hoveredStopId = stop_id;
    this.syncFeatureState();
  }

  /**
   * Push the wanted feature state onto the sources.
   *
   * Every pass first wipes *all* feature state on each source with
   * `removeFeatureState({ source })`, then re-applies only what is wanted now.
   * Feature state on a GeoJSON source survives `setData`, so a `focused: true`
   * or `onRoute: true` left on a feature would otherwise leak across focus
   * changes and — since a new feed reuses the same source — across feed changes
   * too. Clearing wholesale removes that entire class of
   * stale-highlight bug in one call.
   *
   * `setFeatureState` silently no-ops when the source hasn't loaded its data
   * yet — exactly the case for the first focus restored from a link, and again
   * after every basemap change. Anything that doesn't land is retried on
   * `sourcedata` until it does; the clear runs on each retry pass as well.
   */
  private syncFeatureState(): void {
    let settled = true;

    for (const source of SOURCE_IDS) {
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

    if (this.sourceReady(STOPS_SOURCE)) {
      for (const id of this.wantedRouteStopIds) {
        this.setState('stop', id, { onRoute: true });
      }
      // Hover is transient: if the source isn't ready the pointer has almost
      // certainly moved on, so it never arms the retry.
      if (this.hoveredStopId !== null) {
        this.setState('stop', this.hoveredStopId, { hovered: true });
      }
    } else if (this.wantedRouteStopIds.length > 0) {
      settled = false;
    }

    const target = this.focus;
    if (target) {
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

  private setState(
    kind: 'stop' | 'route' | 'vehicle',
    id: string,
    state: object
  ): void {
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
   * Dim every stop that isn't on the spotlighted route. The `onRoute` marks
   * themselves are applied by `syncFeatureState`; this is only the paint side.
   */
  private applyStopDim(): void {
    const dim = this.wantedRouteStopIds.length > 0 ? SPOTLIGHT_STOP_DIM : null;
    this.stopAlerts.setLit(dim === null ? null : this.wantedRouteStopIds);
    if (this.map.getLayer(STOPS_BACKGROUND_LAYER)) {
      const fade = this.stopFade(dim);
      this.map.setPaintProperty(STOPS_BACKGROUND_LAYER, 'circle-opacity', fade);
      this.map.setPaintProperty(
        STOPS_BACKGROUND_LAYER,
        'circle-stroke-opacity',
        fade
      );
    }
    if (this.map.getLayer(STOPS_STATION_DOT_LAYER)) {
      this.map.setPaintProperty(
        STOPS_STATION_DOT_LAYER,
        'circle-opacity',
        this.stationFade(dim)
      );
    }
    if (this.map.getLayer(STOPS_CLICKAREA_LAYER)) {
      this.map.setPaintProperty(
        STOPS_CLICKAREA_LAYER,
        'circle-radius',
        this.clickAreaRadius()
      );
    }
  }

  /** The three fade expressions, bound to the fade bands and exemption set. */
  private stopFade(dim: number | null): ExpressionSpecification {
    return stopFadeOpacity(
      SPECIAL_STOP,
      CHILD_SPECIAL_STOP,
      FADE_BANDS,
      this.stopFadeActive,
      dim
    );
  }

  private stationFade(dim: number | null): ExpressionSpecification {
    return stationFadeOpacity(
      SPECIAL_STOP,
      FADE_BANDS,
      this.stopFadeActive,
      dim
    );
  }

  private clickAreaRadius(): ExpressionSpecification {
    return stopClickAreaRadius(
      SPECIAL_STOP,
      CHILD_SPECIAL_STOP,
      FADE_BANDS,
      this.stopFadeActive,
      STOP_CLICK_RADIUS
    );
  }

  /**
   * Turn the zoom fade off for a feed with only a handful of stops, on again
   * once it grows. Called whenever the stop data changes.
   */
  private refreshStopFade(stopCount: number): void {
    const active = stopCount >= STOP_FADE_MIN_STOPS;
    if (active === this.stopFadeActive) {
      return;
    }
    this.stopFadeActive = active;
    for (const id of STOP_LAYERS) {
      if (this.map.getLayer(id)) {
        this.map.setLayerZoomRange(id, this.stopsMinZoom(), 24);
      }
    }
    this.applyStopDim();
  }

  /**
   * Stop layers skip the zooms where the fade hides every stop, so a big
   * feed's stop tiles are never loaded there.
   */
  private stopsMinZoom(): number {
    return this.stopFadeActive ? FADE_BANDS.stationMin : 0;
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
    const opacity = routeSpotlightOpacity(match, SPOTLIGHT_VEHICLE_DIM);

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
    const opacity = routeSpotlightOpacity(match, SPOTLIGHT_ROUTE_DIM);

    this.map.setPaintProperty(ROUTES_LINE_LAYER, 'line-opacity', opacity);
    this.map.setPaintProperty(ROUTES_CASING_LAYER, 'line-opacity', opacity);
    this.map.setPaintProperty(
      ROUTES_LINE_LAYER,
      'line-width',
      zoomWidth(ROUTE_WIDTH_STOPS, match, SPOTLIGHT_LINE_BUMP)
    );
    this.map.setPaintProperty(
      ROUTES_CASING_LAYER,
      'line-width',
      zoomWidth(ROUTE_CASING_WIDTH_STOPS, match, SPOTLIGHT_CASING_BUMP)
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

  /** Where the camera should ease to when focusing a stop. */
  focusPosition(stopId: string): [number, number] | null {
    return this.stopPosition(stopId);
  }

  vehiclePosition(vehicleId: string): [number, number] | null {
    const v = this.latestVehicles.find((p) => p.key === vehicleId);
    return v && hasPosition(v) ? [v.lon, v.lat] : null;
  }

  /** `[[west, south], [east, north]]`, or null when the route has no geometry. */
  routeBounds(routeId: string): [[number, number], [number, number]] | null {
    return corners(this.feed?.routeBounds.get(routeId) ?? null);
  }

  /** Bounds of the stops the feed has among `stopIds`. */
  stopsBounds(stopIds: string[]): [[number, number], [number, number]] | null {
    let box: [number, number, number, number] | null = null;
    for (const id of stopIds) {
      const stop = this.feed?.stops.get(id);
      const point: [number, number] | null = stop
        ? [stop.lon, stop.lat]
        : this.extras.stopPosition(id);
      if (!point || !point.every(Number.isFinite)) {
        continue;
      }
      const [lon, lat] = point;
      box = box
        ? [
            Math.min(box[0], lon),
            Math.min(box[1], lat),
            Math.max(box[2], lon),
            Math.max(box[3], lat),
          ]
        : [lon, lat, lon, lat];
    }
    return corners(box);
  }

  /** Bounds of a realtime shape, or null when the feed did not send it. */
  shapeBounds(shapeId: string): [[number, number], [number, number]] | null {
    return this.extras.shapeBounds(shapeId);
  }

  /**
   * Bounds of every drawn stop and route line: the "fit the whole feed" box.
   * Without a schedule, the drawn vehicles' box instead.
   */
  feedBounds(): [[number, number], [number, number]] | null {
    return this.feed ? corners(this.feed.mapBounds) : this.vehicleBounds();
  }

  /** Bounds of the drawn vehicles, or null when none is drawn. */
  vehicleBounds(): [[number, number], [number, number]] | null {
    let box: [number, number, number, number] | null = null;
    for (const { lon, lat } of this.latestVehicles) {
      if (lon === undefined || lat === undefined) {
        continue;
      }
      box = box
        ? [
            Math.min(box[0], lon),
            Math.min(box[1], lat),
            Math.max(box[2], lon),
            Math.max(box[3], lat),
          ]
        : [lon, lat, lon, lat];
    }
    return corners(box);
  }

  // ── Style lifecycle ────────────────────────────────────────────────────────

  /**
   * Re-add every source and layer. `map.setStyle()` destroys all of them, so
   * this runs on `basemap:changed` — without it, switching basemaps blanks all
   * GTFS data.
   */
  rebuild(): void {
    this.addArrowImage();
    // Registered images are dropped with the style too, and the direction layer
    // references `route-arrow` by name, so the glyphs have to be back first.
    ensureMapIcons(this.map);
    this.addSources();
    this.addLayers();
    // Neither paint overrides nor feature state survive a style swap.
    const routeIds =
      this.focus?.kind === 'route' ? [this.focus.id] : this.focusRouteIds;
    this.applyStopDim();
    this.applySpotlight(this.spotlightRouteIds());
    this.applyVehicleDim(routeIds);
    this.syncFeatureState();
  }

  clear(): void {
    this.extras.remove();
    this.stationInternals.remove();
    this.stopAlerts.remove();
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
    this.addStopLayers();
    this.stationInternals.addLayers();
    // Realtime shapes under the schedule's stops, realtime stops above them.
    this.extras.addTo(STOP_FOCUS_HALO_LAYER, undefined);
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
        'line-color': ['get', 'colorDark'],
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
          ROUTE_ARROW_OPACITY,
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

  /**
   * Stop paint comes from the shared `stop-layer-style.ts`, the filters and the
   * fade from `layer-specs.ts`. Order matters: the halo and ring sit under the
   * circles, the focus redraw sits over them so a neighbouring stop cannot
   * paint over the selection, and the station dot goes last so a focused
   * station keeps its center dot.
   */
  /** The bottom stop layer, which the station internals go under. */
  private firstStopLayer(): string | undefined {
    return this.map.getLayer(STOP_FOCUS_HALO_LAYER)
      ? STOP_FOCUS_HALO_LAYER
      : undefined;
  }

  private addStopLayers(): void {
    if (this.map.getLayer(STOPS_BACKGROUND_LAYER)) {
      return;
    }

    this.map.addLayer({
      id: STOP_FOCUS_HALO_LAYER,
      type: 'circle',
      source: STOPS_SOURCE,
      'source-layer': STOPS_SOURCE_LAYER,
      minzoom: this.stopsMinZoom(),
      paint: focusHaloPaint(this.accent),
    });

    this.map.addLayer({
      id: STOP_FOCUS_RING_LAYER,
      type: 'circle',
      source: STOPS_SOURCE,
      'source-layer': STOPS_SOURCE_LAYER,
      minzoom: this.stopsMinZoom(),
      paint: focusRingPaint(this.accent),
    });

    this.map.addLayer({
      id: STOPS_BACKGROUND_LAYER,
      type: 'circle',
      source: STOPS_SOURCE,
      'source-layer': STOPS_SOURCE_LAYER,
      minzoom: this.stopsMinZoom(),
      layout: stopsBackgroundLayout(),
      paint: stopsBackgroundPaint(this.stopStyle, this.stopFade(null)),
    });

    this.map.addLayer({
      id: STOP_FOCUS_TOP_LAYER,
      type: 'circle',
      source: STOPS_SOURCE,
      'source-layer': STOPS_SOURCE_LAYER,
      minzoom: this.stopsMinZoom(),
      paint: focusTopPaint(this.stopStyle),
    });

    this.map.addLayer({
      id: STOPS_STATION_DOT_LAYER,
      type: 'circle',
      source: STOPS_SOURCE,
      'source-layer': STOPS_SOURCE_LAYER,
      minzoom: this.stopsMinZoom(),
      // The viewer never filters its stops, so the station-dot filter needs no
      // composition.
      filter: stationDotFilter(null),
      paint: stationDotPaint(this.stationFade(null)),
    });

    // The hit radius mirrors the visible layer's fade: it collapses to 0 where
    // plain stops are fully faded out, so invisible stops are simply not
    // returned by queryRenderedFeatures: no JS-side visibility predicate to
    // keep in sync.
    this.map.addLayer({
      id: STOPS_CLICKAREA_LAYER,
      type: 'circle',
      source: STOPS_SOURCE,
      'source-layer': STOPS_SOURCE_LAYER,
      minzoom: this.stopsMinZoom(),
      paint: {
        'circle-radius': this.clickAreaRadius(),
        'circle-color': 'transparent',
        'circle-opacity': 0,
      },
    });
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
      '#ffffff',
    ] as unknown as ExpressionSpecification;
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
        'circle-opacity': 0.25,
        'circle-stroke-color': this.accent,
        'circle-stroke-width': ['case', FOCUSED, 2, 0],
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
    const pad = 6;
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
  if (source === ROUTES_SOURCE) {
    return ROUTES_SOURCE_LAYER;
  }
  return source === STOPS_SOURCE ? STOPS_SOURCE_LAYER : undefined;
}

/** The source a focus kind's features live in. */
function sourceFor(kind: 'stop' | 'route' | 'vehicle'): string {
  if (kind === 'route') {
    return ROUTES_SOURCE;
  }
  return kind === 'stop' ? STOPS_SOURCE : VEHICLES_SOURCE;
}

function corners(
  box: [number, number, number, number] | null
): [[number, number], [number, number]] | null {
  return box
    ? [
        [box[0], box[1]],
        [box[2], box[3]],
      ]
    : null;
}
