/**
 * A station's internals on the map: the ground blob under its nodes, its
 * pathway graph and a count at each place that holds more than one node. Every
 * station is built at once and faded in by zoom, so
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
import { pairPathways } from '../gtfs/station/station-graph';
import type { PathwayRow } from '../gtfs/station/station-rows';
import { resolveThemeColor } from '../util/theme-color';
import {
  PATHWAY_COUNT_IMAGE_PREFIX,
  STACK_IMAGE_PREFIX,
  ensureMapIcons,
} from './icons';
import {
  PATHWAY_ICONS_CLEAR_ZOOM,
  fanPathways,
  placesOf,
  type Place,
} from './pathway-fan';
import {
  STATION_INTERNALS_ZOOM_MAX,
  STATION_INTERNALS_ZOOM_MIN,
} from './layer-specs';
import {
  PATHWAY_CATEGORY_STYLES,
  PATHWAY_ICON_INK,
  PATHWAY_MODE_STYLES,
  type PathwayModeStyle,
} from './pathway-style';
import { roundedHull } from './station-hull';

export const STATION_GROUND_SOURCE = 'station-ground';
export const PATHWAYS_SOURCE = 'pathways';
export const STATION_STACKS_SOURCE = 'station-stacks';
export const STATION_GROUND_FILL_LAYER = 'station-ground-fill';
export const STATION_GROUND_LINE_LAYER = 'station-ground-line';
export const PATHWAYS_ICONS_LAYER = 'pathways-icons';
export const PATHWAYS_CLICKAREA_LAYER = 'pathways-clickarea';
/** Drawn over the stops, and its own hit test layer. */
export const STATION_STACKS_LAYER = 'station-stacks';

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
  STATION_STACKS_LAYER,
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
/** Makes the badge of a place as high as the icon of a pathway. */
const MIXED_BADGE_SCALE = 0.8;
/** What is left of a line that does not touch the focused stop. */
const PATHWAY_DIMMED = 0.25;

/** Up and to the right, on the rim of a stop's marker and of a station's. */
const STACK_OFFSET_PX = 11;
const STATION_STACK_OFFSET_PX = 16;

/**
 * In tile units, the most MapLibre takes. A line cut at the edge of a tile has
 * its icon at the centre of what is left, off its place in the fan and twice.
 */
const PATHWAYS_TILE_BUFFER = 512;

/** From this many connections between two places on, they share one line. */
const SHARED_LINE_MIN = 3;

const MAX_PARENT_HOPS = 5;
/** The most a layer takes. */
const MAX_ZOOM = 24;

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

/** MapLibre turns array properties into strings, so the lists are JSON. */
export interface StationInternalsData {
  ground: GeoJSON.FeatureCollection;
  pathways: GeoJSON.FeatureCollection<GeoJSON.LineString, PathwayLine>;
  stacks: GeoJSON.FeatureCollection<GeoJSON.Point, StationStack>;
}

/**
 * What is drawn between two places of a station: one connection, or all of them
 * from `SHARED_LINE_MIN` on.
 */
export interface PathwayLine {
  /** The first of `pathway_ids`, and the feature id. */
  pathway_id: string;
  /**
   * JSON array of every row in the line, sorted. The line runs the way of the
   * first; with a `count` of 1 a second one is the way back.
   */
  pathway_ids: string;
  /** JSON array of the stops its rows start and end at, sorted. */
  stop_ids: string;
  /** Connections, see `connectionsOf`. */
  count: number;
  station_id: string;
  /** Of several modes the one that gives the color, see `sharedMode`. */
  pathway_mode: number;
  /** Several modes, so the number is drawn without an icon. */
  is_mixed: boolean;
  /** Too short to carry an icon; one with a number has it anyway. */
  is_stub: boolean;
  /** JSON array of the rows in the other line, where there are two. */
  twin_ids?: string;
  /** How far apart the middles of the two are. */
  twin_gap_m?: number;
}

/** A place with several nodes, or with pathways that start and end there. */
export interface StationStack {
  station_id: string;
  /** JSON array, sorted. */
  stop_ids: string;
  /** JSON array of the pathways that start and end here, sorted. */
  pathway_ids: string;
  /** Of the stops, the station itself left out. */
  count: number;
}

const EMPTY: StationInternalsData = {
  ground: { type: 'FeatureCollection', features: [] },
  pathways: { type: 'FeatureCollection', features: [] },
  stacks: { type: 'FeatureCollection', features: [] },
};

const idOf = ({ pathway_id }: InternalsPathway): string =>
  String(pathway_id ?? '');

const sortedIds = (rows: readonly InternalsPathway[]): string[] =>
  rows.map(idOf).sort();

const endsOf = (rows: readonly InternalsPathway[]): string[] =>
  [
    ...new Set(
      rows.flatMap(({ from_stop_id, to_stop_id }) => [
        String(from_stop_id),
        String(to_stop_id),
      ])
    ),
  ].sort();

/** The text of an id inside a JSON array, quotes included, to search for. */
const inList = (id: string): string => JSON.stringify(id);

const modeOf = ({ pathway_mode }: InternalsPathway): number =>
  Number(pathway_mode) || 1;

/**
 * The rows of each way through `rows`, both in the order of their ids. A feed often writes one way once
 * per direction: the two rows are one connection, as in the station diagram.
 */
export function connectionsOf(
  rows: readonly InternalsPathway[]
): InternalsPathway[][] {
  const text = (value: unknown) => String(value ?? '');
  const sorted = [...rows].sort((a, b) => (idOf(a) < idOf(b) ? -1 : 1));
  const given = new Map<PathwayRow, InternalsPathway>(
    sorted.map((row) => [
      {
        from_stop_id: text(row.from_stop_id),
        to_stop_id: text(row.to_stop_id),
        pathway_mode: String(modeOf(row)),
        is_bidirectional: text(row.is_bidirectional),
      },
      row,
    ])
  );
  return pairPathways([...given.keys()]).map(({ row, back }) =>
    (back ? [row, back] : [row]).map((key) => given.get(key)!)
  );
}

/**
 * The mode that a line of all `rows` is drawn as: theirs, or one of the category
 * they share, or a walkway.
 */
export function sharedMode(rows: readonly InternalsPathway[]): {
  pathway_mode: number;
  is_mixed: boolean;
} {
  const modes = [...new Set(rows.map(modeOf))].sort((a, b) => a - b);
  const categories = new Set(
    modes.map(
      (mode) => (PATHWAY_MODE_STYLES[mode] ?? PATHWAY_MODE_STYLES[1]).category
    )
  );
  return {
    pathway_mode: categories.size === 1 ? modes[0] : 1,
    is_mixed: modes.length > 1,
  };
}

/** The pathways of one station, by where they are drawn. */
function drawPathways(
  station_id: string,
  places: readonly Place[],
  nodes: ReadonlyMap<string, Coord>,
  rows: readonly InternalsPathway[]
): Pick<StationInternalsData, 'pathways' | 'stacks'> {
  const placeOf = new Map<string, number>();
  places.forEach(({ stop_ids }, index) =>
    stop_ids.forEach((stop_id) => placeOf.set(stop_id, index))
  );
  const inside = new Map<number, InternalsPathway[]>();
  /** By the two places, the western one first. */
  const pairs = new Map<
    string,
    { a: Place; b: Place; members: InternalsPathway[] }
  >();
  for (const row of rows) {
    const ends = [row.from_stop_id, row.to_stop_id].map((stop_id) =>
      placeOf.get(String(stop_id))!
    );
    const [a, b] = ends.sort((one, two) => one - two);
    if (a === b) {
      push(inside, a, row);
      continue;
    }
    let pair = pairs.get(`${a}|${b}`);
    if (!pair) {
      pair = { a: places[a], b: places[b], members: [] };
      pairs.set(`${a}|${b}`, pair);
    }
    pair.members.push(row);
  }

  const lines: StationInternalsData['pathways']['features'] = [];
  for (const { a, b, members } of pairs.values()) {
    const connections = connectionsOf(members);
    const shared = connections.length >= SHARED_LINE_MIN;
    const drawn = shared ? [connections.flat()] : connections;
    const paths = fanPathways(
      a.at,
      b.at,
      drawn.map(([{ from_stop_id, to_stop_id }]) => ({
        from: nodes.get(String(from_stop_id))!,
        to: nodes.get(String(to_stop_id))!,
      }))
    );
    drawn.forEach((line, index) => {
      const ids = sortedIds(line);
      const twin = drawn[1 - index];
      lines.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: paths[index].coords },
        properties: {
          pathway_id: ids[0],
          pathway_ids: JSON.stringify(ids),
          stop_ids: JSON.stringify(endsOf(line)),
          count: shared ? connections.length : 1,
          station_id,
          ...sharedMode(line),
          is_stub: paths[index].stub,
          ...(twin && {
            twin_ids: JSON.stringify(sortedIds(twin)),
            twin_gap_m: paths[index].gap,
          }),
        },
      });
    });
  }

  const stacks: StationInternalsData['stacks']['features'] = [];
  places.forEach(({ at, stop_ids }, index) => {
    const pathway_ids = sortedIds(inside.get(index) ?? []);
    // The station's own marker already opens its page, which lists its nodes.
    const count = stop_ids.filter((stop_id) => stop_id !== station_id).length;
    if (count > 1 || pathway_ids.length > 0) {
      stacks.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: at },
        properties: {
          station_id,
          stop_ids: JSON.stringify([...stop_ids].sort()),
          pathway_ids: JSON.stringify(pathway_ids),
          count,
        },
      });
    }
  });
  return {
    pathways: { type: 'FeatureCollection', features: lines },
    stacks: { type: 'FeatureCollection', features: stacks },
  };
}

function push<K, V>(lists: Map<K, V[]>, key: K, value: V): void {
  const list = lists.get(key);
  if (list) {
    list.push(value);
  } else {
    lists.set(key, [value]);
  }
}

/**
 * The ground blob of every station with at least one placed member, the lines
 * of every pathway whose two ends belong to the same station, and the stacks of
 * its places. Each feature carries its `station_id`. `resolve` defaults to `buildStopCoordResolver` over the same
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

  /** By station, the position of each of its nodes. */
  const nodes = new Map<string, Map<string, Coord>>();
  for (const id of byId.keys()) {
    const station = stationOf(id);
    const coord = station ? resolveCoord(id) : null;
    if (!coord) {
      continue;
    }
    let placed = nodes.get(station);
    if (!placed) {
      placed = new Map();
      nodes.set(station, placed);
    }
    placed.set(id, coord);
  }

  const rowsOf = new Map<string, InternalsPathway[]>();
  for (const row of pathways) {
    const from = String(row.from_stop_id ?? '');
    const to = String(row.to_stop_id ?? '');
    const station = stationOf(from);
    const placed = nodes.get(station);
    if (station === stationOf(to) && placed?.has(from) && placed.has(to)) {
      push(rowsOf, station, row);
    }
  }

  const ground: GeoJSON.Feature[] = [];
  const lines: StationInternalsData['pathways']['features'] = [];
  const stacks: StationInternalsData['stacks']['features'] = [];
  for (const [station_id, placed] of nodes) {
    if (placed.size > (placed.has(station_id) ? 1 : 0)) {
      const ring = roundedHull([...placed.values()], GROUND_BUFFER_M);
      if (ring) {
        ground.push({
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [ring] },
          properties: { station_id },
        });
      }
    }
    const drawn = drawPathways(
      station_id,
      placesOf(placed),
      placed,
      rowsOf.get(station_id) ?? []
    );
    lines.push(...drawn.pathways.features);
    stacks.push(...drawn.stacks.features);
  }

  return {
    ground: { type: 'FeatureCollection', features: ground },
    pathways: { type: 'FeatureCollection', features: lines },
    stacks: { type: 'FeatureCollection', features: stacks },
  };
}

const WHEN_CLEAR = [
  'step',
  ['zoom'],
  false,
  PATHWAY_ICONS_CLEAR_ZOOM,
  true,
] as unknown as ExpressionSpecification;

const IS_MIXED = ['==', ['get', 'is_mixed'], true];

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
  private focusedStop: string | null = null;
  /** What `focusedPathway` is drawn as: the id of a line, or a stack's stops. */
  private focusedLine: string | null = null;
  private focusedStack: string | null = null;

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
    (
      this.map.getSource(STATION_STACKS_SOURCE) as GeoJSONSource | undefined
    )?.setData(data.stacks);
    this.applyFocus();
    if (this.focusedStop !== null) {
      this.applyOpacity();
    }
    console.log(
      `[StationInternals] ${data.ground.features.length} stations, ${data.pathways.features.length} pathway lines, ${data.stacks.features.length} stacks`
    );
  }

  /** Add the sources and layers that are missing. */
  addLayers(): void {
    // setStyle drops every registered image, so re-register before the icon
    // layer is added.
    ensureMapIcons(this.map);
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
      this.markLine(true);
    }
    if (!this.map.getSource(STATION_STACKS_SOURCE)) {
      this.map.addSource(STATION_STACKS_SOURCE, {
        type: 'geojson',
        data: this.data.stacks,
      });
    }
    this.addGroundLayers();
    this.addPathwayLineLayers();
    this.addPathwayIconLayer();
    if (this.options.clickable) {
      this.addClickAreaLayer();
    }
    this.addStackLayer();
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
    if (this.map.getLayer(STATION_STACKS_LAYER)) {
      this.map.setLayerZoomRange(
        STATION_STACKS_LAYER,
        this.stackMinZoom(),
        MAX_ZOOM
      );
    }
    this.applyOpacity();
  }

  /** Highlight the line that the row is in, or the stack it is inside. */
  setFocusedPathway(pathway_id: string | null): void {
    if (this.focusedPathway === pathway_id) {
      return;
    }
    this.focusedPathway = pathway_id;
    this.applyFocus();
  }

  /**
   * Dim the lines that do not touch this stop. Without a line that touches it
   * none is dimmed. Pass null for a station, which all of its lines belong to.
   */
  setFocusedStop(stop_id: string | null): void {
    if (this.focusedStop === stop_id) {
      return;
    }
    this.focusedStop = stop_id;
    this.applyOpacity();
  }

  /** Run again after new data, where the row can be drawn as something else. */
  private applyFocus(): void {
    const { pathways, stacks } = this.data;
    const holds = ({ properties }: { properties: { pathway_ids: string } }) =>
      (JSON.parse(properties.pathway_ids) as unknown[]).includes(
        this.focusedPathway
      );
    const focused = this.focusedPathway !== null;
    const line = focused ? pathways.features.find(holds) : undefined;
    const stack = focused && !line ? stacks.features.find(holds) : undefined;

    const lineId = line?.properties.pathway_id ?? null;
    if (lineId !== this.focusedLine) {
      this.markLine(false);
      this.focusedLine = lineId;
      this.markLine(true);
    }
    const stackId = stack?.properties.stop_ids ?? null;
    if (stackId !== this.focusedStack) {
      this.focusedStack = stackId;
      if (this.map.getLayer(STATION_STACKS_LAYER)) {
        for (const [name, value] of Object.entries(this.stackFocusLayout())) {
          this.map.setLayoutProperty(
            STATION_STACKS_LAYER,
            name as keyof ReturnType<typeof this.stackFocusLayout>,
            value
          );
        }
      }
    }
  }

  private markLine(focused: boolean): void {
    if (this.focusedLine !== null && this.map.getSource(PATHWAYS_SOURCE)) {
      this.map.setFeatureState(
        { source: PATHWAYS_SOURCE, id: this.focusedLine },
        { focused }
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
    for (const id of [
      STATION_GROUND_SOURCE,
      PATHWAYS_SOURCE,
      STATION_STACKS_SOURCE,
    ]) {
      if (this.map.getSource(id)) {
        this.map.removeSource(id);
      }
    }
  }

  /**
   * `full` once zoomed past the band, 0 below it; `full` at any zoom when a
   * station is expanded.
   */
  private fade(
    full: number | ExpressionSpecification
  ): ExpressionSpecification | number {
    if (this.expanded !== null) {
      return full;
    }
    return [
      'interpolate',
      ['linear'],
      ['zoom'],
      this.fadeMin(),
      0,
      this.options.fadeMax ?? STATION_INTERNALS_ZOOM_MAX,
      full,
    ] as unknown as ExpressionSpecification;
  }

  /** `full` for the lines that touch the focused stop, less for the others. */
  private dim(full: number): number | ExpressionSpecification {
    if (this.focusedStop === null) {
      return full;
    }
    const id = inList(this.focusedStop);
    const touched = this.data.pathways.features.some(({ properties }) =>
      properties.stop_ids.includes(id)
    );
    return touched
      ? ([
          'case',
          ['in', id, ['get', 'stop_ids']],
          full,
          full * PATHWAY_DIMMED,
        ] as unknown as ExpressionSpecification)
      : full;
  }

  private fadeMin(): number {
    return this.options.fadeMin ?? STATION_INTERNALS_ZOOM_MIN;
  }

  /** A hit test finds a symbol whatever its opacity. */
  private stackMinZoom(): number {
    return this.expanded === null ? this.fadeMin() : 0;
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
      return [
        'any',
        ['!', ['get', 'is_stub']],
        ['>', ['get', 'count'], 1],
      ] as unknown as FilterSpecification;
    }
    return null;
  }

  /** The paint properties the fade drives, per layer. */
  private opacityPaint(): Array<
    [string, FadedProperty, number | ExpressionSpecification]
  > {
    return [
      [STATION_GROUND_FILL_LAYER, 'fill-opacity', GROUND_FILL_OPACITY],
      [STATION_GROUND_LINE_LAYER, 'line-opacity', GROUND_LINE_OPACITY],
      [PATHWAYS_CASING_LAYER, 'line-opacity', this.dim(PATHWAY_CASING_OPACITY)],
      [PATHWAYS_CORE_LAYER, 'line-opacity', this.dim(1)],
      [PATHWAYS_ICONS_LAYER, 'icon-opacity', this.dim(1)],
      [PATHWAYS_CLICKAREA_LAYER, 'line-width', PATHWAY_HIT_WIDTH_PX],
      [STATION_STACKS_LAYER, 'icon-opacity', 1],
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
          'line-opacity': this.fade(this.dim(PATHWAY_CASING_OPACITY)),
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
          'line-opacity': this.fade(this.dim(1)),
        },
      },
      before
    );
  }

  /**
   * Mode glyph at the center of each line, the outermost point of a curve. This
   * is what names the mode: the line color only says which category it belongs
   * to. A shared line has the number of connections beside it, or in place of it
   * where they differ in mode.
   */
  private addPathwayIconLayer(): void {
    if (this.map.getLayer(PATHWAYS_ICONS_LAYER)) {
      return;
    }
    this.map.addLayer(
      {
        id: PATHWAYS_ICONS_LAYER,
        type: 'symbol',
        source: PATHWAYS_SOURCE,
        ...this.withFilter(PATHWAYS_ICONS_LAYER),
        layout: {
          'icon-image': [
            'case',
            IS_MIXED,
            [
              'concat',
              STACK_IMAGE_PREFIX,
              byMode(({ category }) => PATHWAY_CATEGORY_STYLES[category].color),
              '|',
              ['get', 'count'],
            ],
            ['>', ['get', 'count'], 1],
            [
              'concat',
              byMode(({ icon }) => `${PATHWAY_COUNT_IMAGE_PREFIX}${icon}|`),
              ['get', 'count'],
            ],
            byMode(({ icon }) => icon),
          ] as unknown as ExpressionSpecification,
          'symbol-placement': 'line-center',
          // Below this zoom the curves of a short fan are closer together than
          // their icons are wide: draw those that have room.
          'icon-allow-overlap': WHEN_CLEAR,
          'icon-ignore-placement': WHEN_CLEAR,
          'icon-padding': 0,
          'icon-rotation-alignment': 'viewport',
          'icon-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            ...[
              [16, 0.7],
              [18, 1.1],
              [20, 1.7],
            ].flatMap(([zoom, size]) => [
              zoom,
              ['case', IS_MIXED, size * MIXED_BADGE_SCALE, size],
            ]),
          ] as unknown as ExpressionSpecification,
        },
        paint: { 'icon-opacity': this.fade(this.dim(1)) },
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

  /** The focused badge in the accent colour, and placed before all others. */
  private stackFocusLayout() {
    const byFocus = (focused: () => unknown, other: unknown) =>
      this.focusedStack === null
        ? other
        : [
            'case',
            ['==', ['get', 'stop_ids'], this.focusedStack],
            focused(),
            other,
          ];
    return {
      'icon-image': [
        'concat',
        STACK_IMAGE_PREFIX,
        byFocus(
          () => resolveThemeColor('--color-primary', '#3b82f6'),
          PATHWAY_ICON_INK
        ),
        '|',
        ['get', 'count'],
      ] as unknown as ExpressionSpecification,
      'symbol-sort-key': byFocus(
        () => -1e6,
        ['-', 0, ['get', 'count']]
      ) as ExpressionSpecification,
    };
  }

  /** On top of the stops, where names make room for it. */
  private addStackLayer(): void {
    if (this.map.getLayer(STATION_STACKS_LAYER)) {
      return;
    }
    this.map.addLayer({
      id: STATION_STACKS_LAYER,
      type: 'symbol',
      source: STATION_STACKS_SOURCE,
      minzoom: this.stackMinZoom(),
      ...this.withFilter(STATION_STACKS_LAYER),
      layout: {
        ...this.stackFocusLayout(),
        'icon-offset': [
          'case',
          [
            'in',
            ['concat', '"', ['get', 'station_id'], '"'],
            ['get', 'stop_ids'],
          ],
          ['literal', [STATION_STACK_OFFSET_PX, -STATION_STACK_OFFSET_PX]],
          ['literal', [STACK_OFFSET_PX, -STACK_OFFSET_PX]],
        ] as unknown as ExpressionSpecification,
        'icon-allow-overlap': WHEN_CLEAR,
        'icon-padding': 0,
      },
      paint: { 'icon-opacity': this.fade(1) },
    });
  }
}
