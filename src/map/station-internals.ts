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
  STATION_INTERNALS_ZOOM_MAX,
  STATION_INTERNALS_ZOOM_MIN,
} from './layer-specs';
import {
  PATHWAY_CATEGORY_ORDER,
  PATHWAY_CATEGORY_STYLES,
  PATHWAY_MODE_STYLES,
  modesInCategory,
  type PathwayCategory,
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

const casingLayer = (c: PathwayCategory) => `pathways-casing-${c}`;
const coreLayer = (c: PathwayCategory) => `pathways-core-${c}`;

/** Every layer this module adds, bottom first. */
export const STATION_INTERNALS_LAYERS: readonly string[] = [
  STATION_GROUND_FILL_LAYER,
  STATION_GROUND_LINE_LAYER,
  ...PATHWAY_CATEGORY_ORDER.map(casingLayer),
  ...PATHWAY_CATEGORY_ORDER.map(coreLayer),
  PATHWAYS_ICONS_LAYER,
  PATHWAYS_CLICKAREA_LAYER,
];

/** How far the ground blob reaches past the outermost node. */
const GROUND_BUFFER_M = 14;
const GROUND_COLOR = '#8ea3bd';
const GROUND_FILL_OPACITY = 0.22;
const GROUND_LINE_OPACITY = 0.45;

/** Perpendicular spacing between parallel pathways sharing an endpoint pair. */
const PATHWAY_PARALLEL_OFFSET_M = 2;
/** Below this length a pathway is a blob rather than a line. */
const PATHWAY_STUB_LENGTH_M = 4;
/** Pathway line weights. The casing dash scale is derived from the ratio. */
const PATHWAY_CORE_WIDTH_PX = 3;
const PATHWAY_FOCUSED_WIDTH_PX = 6;
const PATHWAY_CASING_EXTRA_PX = 3.5;
const PATHWAY_CASING_WIDTH_PX = PATHWAY_CORE_WIDTH_PX + PATHWAY_CASING_EXTRA_PX;
const PATHWAY_CASING_OPACITY = 0.8;
const PATHWAY_HIT_WIDTH_PX = 16;

const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LNG_EQUATOR = 111320;
const MAX_PARENT_HOPS = 5;

type Coord = [number, number];
type Segment = [Coord, Coord];

const metersPerDegLng = (lat: number): number =>
  METERS_PER_DEG_LNG_EQUATOR * Math.cos((lat * Math.PI) / 180);

function segmentLengthM([a, b]: Segment): number {
  const dx = (b[0] - a[0]) * metersPerDegLng(a[1]);
  const dy = (b[1] - a[1]) * METERS_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

/** Shift a segment sideways by `meters` (signed) along its own normal. */
function offsetSegment([a, b]: Segment, meters: number): Segment {
  const mPerDegLng = metersPerDegLng(a[1]);
  const dx = (b[0] - a[0]) * mPerDegLng;
  const dy = (b[1] - a[1]) * METERS_PER_DEG_LAT;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) {
    return [a, b];
  }
  const ox = ((-dy / len) * meters) / mPerDegLng;
  const oy = ((dx / len) * meters) / METERS_PER_DEG_LAT;
  return [
    [a[0] + ox, a[1] + oy],
    [b[0] + ox, b[1] + oy],
  ];
}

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

  // Group by unordered endpoint pair: parallel edges (a walkway, some stairs
  // and a lift between the same two nodes) would otherwise be drawn exactly on
  // top of each other, leaving only the last one visible.
  const groups = new Map<string, InternalsPathway[]>();
  for (const pw of pathways) {
    const from = String(pw.from_stop_id ?? '');
    const to = String(pw.to_stop_id ?? '');
    const station = stationOf(from);
    if (!station || station !== stationOf(to)) {
      continue;
    }
    const key = [from, to].sort().join('\u0000');
    const group = groups.get(key);
    if (group) {
      group.push(pw);
    } else {
      groups.set(key, [pw]);
    }
  }

  const lines: GeoJSON.Feature[] = [];
  for (const group of groups.values()) {
    group.forEach((pw, index) => {
      const fromId = String(pw.from_stop_id);
      const toId = String(pw.to_stop_id);
      const from = resolveCoord(fromId);
      const to = resolveCoord(toId);
      if (!from || !to) {
        return;
      }
      let coords: Coord[] = [from, to];
      const offsetInGroup =
        (index - (group.length - 1) / 2) * PATHWAY_PARALLEL_OFFSET_M;
      // Offsets are relative to the group's canonical direction, otherwise a
      // reverse-direction pathway flips its normal and lands on the same side
      // as its sibling.
      const offset = fromId < toId ? offsetInGroup : -offsetInGroup;
      if (offset !== 0) {
        const [offsetFrom, offsetTo] = offsetSegment([from, to], offset);
        // Endpoints stay at their nodes; only the middle run is separated.
        coords = [from, offsetFrom, offsetTo, to];
      }
      lines.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: {
          pathway_id: String(pw.pathway_id),
          station_id: stationOf(fromId),
          from_stop_id: fromId,
          to_stop_id: toId,
          pathway_mode: Number(pw.pathway_mode) || 1,
          is_bidirectional: pw.is_bidirectional,
          // Elevators between two nodes at nearly the same coordinates
          // collapse to a blob; too small to carry an icon.
          is_stub: segmentLengthM([from, to]) < PATHWAY_STUB_LENGTH_M,
        },
      });
    });
  }

  return {
    ground: { type: 'FeatureCollection', features: ground },
    pathways: { type: 'FeatureCollection', features: lines },
  };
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
    for (const category of PATHWAY_CATEGORY_ORDER) {
      if (
        layerId === casingLayer(category) ||
        layerId === coreLayer(category)
      ) {
        return [
          'in',
          ['get', 'pathway_mode'],
          ['literal', modesInCategory(category)],
        ] as unknown as FilterSpecification;
      }
    }
    return null;
  }

  /** The paint properties the fade drives, per layer. */
  private opacityPaint(): Array<[string, FadedProperty, number]> {
    return [
      [STATION_GROUND_FILL_LAYER, 'fill-opacity', GROUND_FILL_OPACITY],
      [STATION_GROUND_LINE_LAYER, 'line-opacity', GROUND_LINE_OPACITY],
      ...PATHWAY_CATEGORY_ORDER.map((c): [string, FadedProperty, number] => [
        casingLayer(c),
        'line-opacity',
        PATHWAY_CASING_OPACITY,
      ]),
      ...PATHWAY_CATEGORY_ORDER.map((c): [string, FadedProperty, number] => [
        coreLayer(c),
        'line-opacity',
        1,
      ]),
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
   * One casing and one core layer per category, since line-dasharray is not
   * data-driven. All casings go in first so a neighbour's casing can never
   * paint over an already drawn core.
   */
  private addPathwayLineLayers(): void {
    const before = this.options.pathwaysBefore();
    const coreWidth = [
      'case',
      ['boolean', ['feature-state', 'focused'], false],
      PATHWAY_FOCUSED_WIDTH_PX,
      PATHWAY_CORE_WIDTH_PX,
    ] as unknown as ExpressionSpecification;
    const layout = {
      'line-cap': 'round',
      'line-join': 'round',
    } as const;

    for (const category of PATHWAY_CATEGORY_ORDER) {
      const id = casingLayer(category);
      if (this.map.getLayer(id)) {
        continue;
      }
      const { dash } = PATHWAY_CATEGORY_STYLES[category];
      this.map.addLayer(
        {
          id,
          type: 'line',
          source: PATHWAYS_SOURCE,
          ...this.withFilter(id),
          layout,
          paint: {
            'line-color': '#0f172a',
            'line-width': [
              '+',
              coreWidth,
              PATHWAY_CASING_EXTRA_PX,
            ] as unknown as ExpressionSpecification,
            'line-opacity': this.fade(PATHWAY_CASING_OPACITY),
            // dasharray is measured in line widths, so the casing needs the
            // pattern scaled by the width ratio to line up with the core. A
            // solid casing under a dashed core would fill the gaps back in.
            ...(dash
              ? {
                  'line-dasharray': dash.map(
                    (d) => (d * PATHWAY_CORE_WIDTH_PX) / PATHWAY_CASING_WIDTH_PX
                  ),
                }
              : {}),
          },
        },
        before
      );
    }

    for (const category of PATHWAY_CATEGORY_ORDER) {
      const id = coreLayer(category);
      if (this.map.getLayer(id)) {
        continue;
      }
      const { color, dash } = PATHWAY_CATEGORY_STYLES[category];
      this.map.addLayer(
        {
          id,
          type: 'line',
          source: PATHWAYS_SOURCE,
          ...this.withFilter(id),
          layout,
          paint: {
            'line-color': color,
            'line-width': coreWidth,
            'line-opacity': this.fade(1),
            ...(dash ? { 'line-dasharray': dash } : {}),
          },
        },
        before
      );
    }
  }

  /**
   * Mode glyph at the center of each pathway. This is what names the mode:
   * the line color only says which category it belongs to.
   */
  private addPathwayIconLayer(): void {
    if (this.map.getLayer(PATHWAYS_ICONS_LAYER)) {
      return;
    }
    const cases: unknown[] = ['case'];
    for (const [mode, style] of Object.entries(PATHWAY_MODE_STYLES)) {
      cases.push(['==', ['get', 'pathway_mode'], Number(mode)], style.icon);
    }
    cases.push('');

    this.map.addLayer(
      {
        id: PATHWAYS_ICONS_LAYER,
        type: 'symbol',
        source: PATHWAYS_SOURCE,
        ...this.withFilter(PATHWAYS_ICONS_LAYER),
        layout: {
          'icon-image': cases as unknown as ExpressionSpecification,
          'symbol-placement': 'line-center',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-rotation-alignment': 'viewport',
          'icon-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            16,
            0.55,
            19,
            1,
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
