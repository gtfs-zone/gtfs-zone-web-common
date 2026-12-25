/**
 * A station's internals on the map: the ground blob under its nodes and its
 * pathway graph. Every station is built at once and faded in by zoom, so
 * zooming into any station shows its insides; an app that expands one station
 * (the editor, on focus) narrows the layers to it at full opacity.
 *
 * The child stops themselves live in the stop source, and `stop-marker-style.ts`
 * draws them; its nodes fade in over the same zooms.
 */

import type {
  ExpressionSpecification,
  FilterSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
} from 'maplibre-gl';
import {
  buildStopCoordResolver,
  type CoordStop,
  type PathwayEdge,
} from '../gtfs/stop-coords';
import { ensureMapIcons } from './icons';
import {
  PATHWAY_ICONS_CLEAR_ZOOM,
  fanPathways,
  type FanEdge,
  type FanPath,
} from './pathway-fan';
import {
  STATION_INTERNALS_ZOOM_MAX,
  STATION_INTERNALS_ZOOM_MIN,
} from './layer-specs';
import {
  PATHWAY_CATEGORY_STYLES,
  PATHWAY_MODE_STYLES,
  type PathwayModeStyle,
} from './pathway-style';
import { roundedHull } from './station-hull';

export const STATION_GROUND_SOURCE = 'station-ground';
export const PATHWAYS_SOURCE = 'pathways';
export const STATION_GROUND_FILL_LAYER = 'station-ground-fill';
export const STATION_GROUND_LINE_LAYER = 'station-ground-line';
export const PATHWAYS_ICONS_LAYER = 'pathways-icons';
export const PATHWAYS_CLICKAREA_LAYER = 'pathways-clickarea';

/** A paint property the fade drives. */
type FadedProperty =
  'fill-opacity' | 'line-opacity' | 'icon-opacity' | 'line-width';

const PATHWAYS_CASING_LAYER = 'pathways-casing';
const PATHWAYS_CORE_LAYER = 'pathways-core';

/** Every layer this module adds, bottom first. */
export const STATION_INTERNALS_LAYERS: readonly string[] = [
  STATION_GROUND_FILL_LAYER,
  STATION_GROUND_LINE_LAYER,
  PATHWAYS_CASING_LAYER,
  PATHWAYS_CORE_LAYER,
  PATHWAYS_ICONS_LAYER,
  PATHWAYS_CLICKAREA_LAYER,
];

/** How far the ground blob reaches past the outermost node. */
const GROUND_BUFFER_M = 14;
const GROUND_COLOR = '#8ea3bd';
const GROUND_FILL_OPACITY = 0.22;
const GROUND_LINE_OPACITY = 0.45;

const PATHWAY_WIDTH_PX = 2.5;
const PATHWAY_FOCUSED_WIDTH_PX = 5;
const PATHWAY_CASING_EXTRA_PX = 2;
const PATHWAY_CASING_COLOR = '#0f172a';
const PATHWAY_CASING_OPACITY = 0.6;
const PATHWAY_HIT_WIDTH_PX = 16;

/**
 * In tile units, the most MapLibre takes. A line cut at the edge of a tile has
 * its icon at the centre of what is left, off its place in the fan and twice.
 */
const PATHWAYS_TILE_BUFFER = 512;

const MAX_PARENT_HOPS = 5;

type Coord = [number, number];

/** The stops.txt columns the internals read. */
export interface InternalsStop extends CoordStop {
  location_type?: unknown;
}

/** The pathways.txt columns the internals read. */
export interface InternalsPathway extends PathwayEdge {
  pathway_id?: unknown;
  pathway_mode?: unknown;
  is_bidirectional?: unknown;
}

export interface StationInternalsData {
  ground: GeoJSON.FeatureCollection;
  pathways: GeoJSON.FeatureCollection;
}

const EMPTY: StationInternalsData = {
  ground: { type: 'FeatureCollection', features: [] },
  pathways: { type: 'FeatureCollection', features: [] },
};

/**
 * The ground blob of every station with at least one placed member, and every
 * pathway whose two ends belong to the same station. Each feature carries its
 * `station_id`. `resolve` defaults to `buildStopCoordResolver` over the same
 * rows; pass the one the stop layer uses so both agree.
 */
export function buildStationInternals(
  stops: Iterable<InternalsStop>,
  pathways: readonly InternalsPathway[],
  resolve?: (stop_id: string) => Coord | null
): StationInternalsData {
  const rows = [...stops];
  if (rows.length === 0) {
    return EMPTY;
  }
  const resolveCoord = resolve ?? buildStopCoordResolver(rows, pathways);
  const byId = new Map<string, InternalsStop>();
  for (const stop of rows) {
    byId.set(String(stop.stop_id), stop);
  }
  const isStation = (stop: InternalsStop) => Number(stop.location_type) === 1;

  const stationCache = new Map<string, string>();
  const stationOf = (stop_id: string): string => {
    const cached = stationCache.get(stop_id);
    if (cached !== undefined) {
      return cached;
    }
    let found = '';
    let current = byId.get(stop_id);
    for (let i = 0; current && i <= MAX_PARENT_HOPS; i++) {
      if (isStation(current)) {
        found = String(current.stop_id);
        break;
      }
      const parent = current.parent_station
        ? String(current.parent_station)
        : '';
      current = parent ? byId.get(parent) : undefined;
    }
    stationCache.set(stop_id, found);
    return found;
  };

  const nodes = new Map<string, Coord[]>();
  const members = new Map<string, number>();
  for (const stop of rows) {
    const id = String(stop.stop_id);
    const station = stationOf(id);
    if (!station) {
      continue;
    }
    const coord = resolveCoord(id);
    if (!coord) {
      continue;
    }
    let list = nodes.get(station);
    if (!list) {
      list = [];
      nodes.set(station, list);
    }
    list.push(coord);
    if (id !== station) {
      members.set(station, (members.get(station) ?? 0) + 1);
    }
  }

  const ground: GeoJSON.Feature[] = [];
  for (const [station, coords] of nodes) {
    if (!members.get(station)) {
      continue;
    }
    const ring = roundedHull(coords, GROUND_BUFFER_M);
    if (ring) {
      ground.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [ring] },
        properties: { station_id: station },
      });
    }
  }

  const drawn: InternalsPathway[] = [];
  const edges = new Map<string, FanEdge[]>();
  const edgeOf = new Map<InternalsPathway, FanEdge>();
  for (const pw of pathways) {
    const fromId = String(pw.from_stop_id ?? '');
    const toId = String(pw.to_stop_id ?? '');
    const station = stationOf(fromId);
    if (!station || station !== stationOf(toId)) {
      continue;
    }
    const from = resolveCoord(fromId);
    const to = resolveCoord(toId);
    if (!from || !to) {
      continue;
    }
    const edge = { id: String(pw.pathway_id ?? ''), from, to };
    drawn.push(pw);
    edgeOf.set(pw, edge);
    const list = edges.get(station);
    if (list) {
      list.push(edge);
    } else {
      edges.set(station, [edge]);
    }
  }
  const pathOf = new Map<FanEdge, FanPath>();
  for (const list of edges.values()) {
    fanPathways(list).forEach((path, index) => pathOf.set(list[index], path));
  }

  const lines = drawn.map((pw): GeoJSON.Feature => {
    const { coords, stub } = pathOf.get(edgeOf.get(pw)!)!;
    const fromId = String(pw.from_stop_id);
    return {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: coords },
      properties: {
        pathway_id: String(pw.pathway_id),
        station_id: stationOf(fromId),
        from_stop_id: fromId,
        to_stop_id: String(pw.to_stop_id),
        pathway_mode: Number(pw.pathway_mode) || 1,
        is_bidirectional: pw.is_bidirectional,
        is_stub: stub,
      },
    };
  });

  return {
    ground: { type: 'FeatureCollection', features: ground },
    pathways: { type: 'FeatureCollection', features: lines },
  };
}

/** A value per `pathway_mode`; an unknown mode gets that of a walkway. */
function byMode(
  value: (style: PathwayModeStyle) => string
): ExpressionSpecification {
  return [
    'match',
    ['get', 'pathway_mode'],
    ...Object.entries(PATHWAY_MODE_STYLES).flatMap(([mode, style]) => [
      Number(mode),
      value(style),
    ]),
    value(PATHWAY_MODE_STYLES[1]),
  ] as unknown as ExpressionSpecification;
}

export interface StationInternalsOptions {
  /** Zoom band over which every station's internals fade in. */
  fadeMin?: number;
  fadeMax?: number;
  /** Layer to put the ground blob under. Resolved at each `addLayers`. */
  groundBefore: () => string | undefined;
  /** Layer to put the pathways under. Resolved at each `addLayers`. */
  pathwaysBefore: () => string | undefined;
  /** Adds the invisible pathway hit layer, `PATHWAYS_CLICKAREA_LAYER`. */
  clickable: boolean;
}

/**
 * Owns the station-internals sources and layers. `addLayers` is idempotent
 * and is re-run after a style change, which drops them.
 */
export class StationInternalsLayers {
  private data: StationInternalsData = EMPTY;
  private expanded: string | null = null;
  private focusedPathway: string | null = null;

  constructor(
    private readonly map: MapLibreMap,
    private readonly options: StationInternalsOptions
  ) {}

  setData(data: StationInternalsData): void {
    this.data = data;
    (
      this.map.getSource(STATION_GROUND_SOURCE) as GeoJSONSource | undefined
    )?.setData(data.ground);
    (this.map.getSource(PATHWAYS_SOURCE) as GeoJSONSource | undefined)?.setData(
      data.pathways
    );
    console.log(
      `[StationInternals] ${data.ground.features.length} stations, ${data.pathways.features.length} pathways`
    );
  }

  /** Add the sources and layers that are missing. */
  addLayers(): void {
    // setStyle drops every registered image, so re-register before the icon
    // layer is added.
    ensureMapIcons(this.map);
    let fresh = false;
    if (!this.map.getSource(STATION_GROUND_SOURCE)) {
      this.map.addSource(STATION_GROUND_SOURCE, {
        type: 'geojson',
        data: this.data.ground,
      });
    }
    if (!this.map.getSource(PATHWAYS_SOURCE)) {
      this.map.addSource(PATHWAYS_SOURCE, {
        type: 'geojson',
        data: this.data.pathways,
        promoteId: 'pathway_id',
        buffer: PATHWAYS_TILE_BUFFER,
      });
      fresh = true;
    }
    this.addGroundLayers();
    this.addPathwayLineLayers();
    this.addPathwayIconLayer();
    if (this.options.clickable) {
      this.addClickAreaLayer();
    }
    if (fresh && this.focusedPathway !== null) {
      this.map.setFeatureState(
        { source: PATHWAYS_SOURCE, id: this.focusedPathway },
        { focused: true }
      );
    }
  }

  /**
   * Narrow the internals to one station, shown at any zoom, or pass null to
   * show every station's within the fade band.
   */
  setExpandedStation(station_id: string | null): void {
    if (this.expanded === station_id) {
      return;
    }
    this.expanded = station_id;
    console.log(`[StationInternals] expanded station: ${station_id ?? 'none'}`);
    for (const id of STATION_INTERNALS_LAYERS) {
      if (this.map.getLayer(id)) {
        this.map.setFilter(id, this.filterFor(id));
      }
    }
    this.applyOpacity();
  }

  setFocusedPathway(pathway_id: string | null): void {
    if (this.focusedPathway === pathway_id) {
      return;
    }
    const source = this.map.getSource(PATHWAYS_SOURCE);
    if (source && this.focusedPathway !== null) {
      this.map.setFeatureState(
        { source: PATHWAYS_SOURCE, id: this.focusedPathway },
        { focused: false }
      );
    }
    this.focusedPathway = pathway_id;
    if (source && pathway_id !== null) {
      this.map.setFeatureState(
        { source: PATHWAYS_SOURCE, id: pathway_id },
        { focused: true }
      );
    }
  }

  /** Remove the layers and sources. The data is kept for the next `addLayers`. */
  remove(): void {
    for (const id of STATION_INTERNALS_LAYERS) {
      if (this.map.getLayer(id)) {
        this.map.removeLayer(id);
      }
    }
    for (const id of [STATION_GROUND_SOURCE, PATHWAYS_SOURCE]) {
      if (this.map.getSource(id)) {
        this.map.removeSource(id);
      }
    }
  }

  /**
   * `full` once zoomed past the band, 0 below it; `full` at any zoom when a
   * station is expanded.
   */
  private fade(full: number): ExpressionSpecification | number {
    if (this.expanded !== null) {
      return full;
    }
    return [
      'interpolate',
      ['linear'],
      ['zoom'],
      this.options.fadeMin ?? STATION_INTERNALS_ZOOM_MIN,
      0,
      this.options.fadeMax ?? STATION_INTERNALS_ZOOM_MAX,
      full,
    ] as unknown as ExpressionSpecification;
  }

  private stationFilter(): FilterSpecification | null {
    return this.expanded === null
      ? null
      : (['==', ['get', 'station_id'], this.expanded] as FilterSpecification);
  }

  /** A layer's filter: its own, narrowed to the expanded station if any. */
  private filterFor(layerId: string): FilterSpecification | null {
    const own = this.ownFilter(layerId);
    const station = this.stationFilter();
    if (own && station) {
      return ['all', own, station] as unknown as FilterSpecification;
    }
    return own ?? station;
  }

  private ownFilter(layerId: string): FilterSpecification | null {
    if (layerId === PATHWAYS_ICONS_LAYER) {
      return ['!=', ['get', 'is_stub'], true] as FilterSpecification;
    }
    return null;
  }

  /** The paint properties the fade drives, per layer. */
  private opacityPaint(): Array<[string, FadedProperty, number]> {
    return [
      [STATION_GROUND_FILL_LAYER, 'fill-opacity', GROUND_FILL_OPACITY],
      [STATION_GROUND_LINE_LAYER, 'line-opacity', GROUND_LINE_OPACITY],
      [PATHWAYS_CASING_LAYER, 'line-opacity', PATHWAY_CASING_OPACITY],
      [PATHWAYS_CORE_LAYER, 'line-opacity', 1],
      [PATHWAYS_ICONS_LAYER, 'icon-opacity', 1],
      [PATHWAYS_CLICKAREA_LAYER, 'line-width', PATHWAY_HIT_WIDTH_PX],
    ];
  }

  private applyOpacity(): void {
    for (const [layer, property, full] of this.opacityPaint()) {
      if (this.map.getLayer(layer)) {
        this.map.setPaintProperty(layer, property, this.fade(full));
      }
    }
  }

  /** Spread `filter` into a layer spec only when there is one. */
  private withFilter(layerId: string): { filter?: FilterSpecification } {
    const filter = this.filterFor(layerId);
    return filter ? { filter } : {};
  }

  private addGroundLayers(): void {
    if (this.map.getLayer(STATION_GROUND_FILL_LAYER)) {
      return;
    }
    const before = this.options.groundBefore();
    this.map.addLayer(
      {
        id: STATION_GROUND_FILL_LAYER,
        type: 'fill',
        source: STATION_GROUND_SOURCE,
        ...this.withFilter(STATION_GROUND_FILL_LAYER),
        paint: {
          'fill-color': GROUND_COLOR,
          'fill-opacity': this.fade(GROUND_FILL_OPACITY),
        },
      },
      before
    );
    this.map.addLayer(
      {
        id: STATION_GROUND_LINE_LAYER,
        type: 'line',
        source: STATION_GROUND_SOURCE,
        ...this.withFilter(STATION_GROUND_LINE_LAYER),
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': GROUND_COLOR,
          'line-width': 1.2,
          'line-blur': 0.5,
          'line-opacity': this.fade(GROUND_LINE_OPACITY),
        },
      },
      before
    );
  }

  /**
   * All casings are under all cores, so a neighbour's casing never paints over
   * a line. An unknown mode is drawn as a walkway.
   */
  private addPathwayLineLayers(): void {
    if (this.map.getLayer(PATHWAYS_CORE_LAYER)) {
      return;
    }
    const before = this.options.pathwaysBefore();
    const width = [
      'case',
      ['boolean', ['feature-state', 'focused'], false],
      PATHWAY_FOCUSED_WIDTH_PX,
      PATHWAY_WIDTH_PX,
    ] as unknown as ExpressionSpecification;
    const layout = {
      'line-cap': 'round',
      'line-join': 'round',
    } as const;
    this.map.addLayer(
      {
        id: PATHWAYS_CASING_LAYER,
        type: 'line',
        source: PATHWAYS_SOURCE,
        ...this.withFilter(PATHWAYS_CASING_LAYER),
        layout,
        paint: {
          'line-color': PATHWAY_CASING_COLOR,
          'line-width': [
            '+',
            width,
            PATHWAY_CASING_EXTRA_PX,
          ] as unknown as ExpressionSpecification,
          'line-opacity': this.fade(PATHWAY_CASING_OPACITY),
        },
      },
      before
    );
    this.map.addLayer(
      {
        id: PATHWAYS_CORE_LAYER,
        type: 'line',
        source: PATHWAYS_SOURCE,
        ...this.withFilter(PATHWAYS_CORE_LAYER),
        layout,
        paint: {
          'line-color': byMode(
            ({ category }) => PATHWAY_CATEGORY_STYLES[category].color
          ),
          'line-width': width,
          'line-opacity': this.fade(1),
        },
      },
      before
    );
  }

  /**
   * Mode glyph at the center of each pathway, the outermost point of a curve.
   * This is what names the mode: the line color only says which category it
   * belongs to.
   */
  private addPathwayIconLayer(): void {
    if (this.map.getLayer(PATHWAYS_ICONS_LAYER)) {
      return;
    }
    const clear = [
      'step',
      ['zoom'],
      false,
      PATHWAY_ICONS_CLEAR_ZOOM,
      true,
    ] as unknown as ExpressionSpecification;
    this.map.addLayer(
      {
        id: PATHWAYS_ICONS_LAYER,
        type: 'symbol',
        source: PATHWAYS_SOURCE,
        ...this.withFilter(PATHWAYS_ICONS_LAYER),
        layout: {
          'icon-image': byMode(({ icon }) => icon),
          'symbol-placement': 'line-center',
          // Below this zoom the curves of a short fan are closer together than
          // their icons are wide: draw those that have room.
          'icon-allow-overlap': clear,
          'icon-ignore-placement': clear,
          'icon-padding': 0,
          'icon-rotation-alignment': 'viewport',
          'icon-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            16,
            0.7,
            18,
            1.1,
            20,
            1.7,
          ] as unknown as ExpressionSpecification,
        },
        paint: { 'icon-opacity': this.fade(1) },
      },
      this.options.pathwaysBefore()
    );
  }

  /** Invisible wide line for hits, its width faded with the lines. */
  private addClickAreaLayer(): void {
    if (this.map.getLayer(PATHWAYS_CLICKAREA_LAYER)) {
      return;
    }
    this.map.addLayer(
      {
        id: PATHWAYS_CLICKAREA_LAYER,
        type: 'line',
        source: PATHWAYS_SOURCE,
        ...this.withFilter(PATHWAYS_CLICKAREA_LAYER),
        paint: {
          'line-width': this.fade(PATHWAY_HIT_WIDTH_PX),
          'line-opacity': 0,
        },
      },
      this.options.pathwaysBefore()
    );
  }
}
