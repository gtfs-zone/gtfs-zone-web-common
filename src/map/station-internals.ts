/**
 * A station's internals on the map: the ground blob under its nodes, its
 * pathway graph, an icon at the place that a pathway does not leave, and a count
 * at each place that holds more nodes than that. Every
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
  hasValidCoords,
  type CoordStop,
  type PathwayEdge,
} from '../gtfs/stop-coords';
import { rowsOfLine, sharedMode } from '../gtfs/pathway-connections';
import { joinPlaces, type SpotOffset } from '../gtfs/station/places';
import {
  touchedBy,
  type OpenObject,
  type Touched,
} from '../gtfs/station/touching';
import {
  ARROW_ROOM,
  CASING_PX,
  FADED,
  HIT_PX,
  PATHWAY_LINE,
  SPOT_FRAME,
  STACK_AWAY,
} from '../marks/tokens';
import { mapAccent, mapGround } from './basemap-control';
import {
  PATHWAY_ARROW_IMAGE_PREFIX,
  PATHWAY_COUNT_IMAGE_PREFIX,
  PATHWAY_FRAME_IMAGE_PREFIX,
  STACK_IMAGE_PREFIX,
  ensureMapIcons,
  pathwayArrowOffset,
  pathwayIconSize,
  pathwayIconUnits,
} from './icons';
import {
  distanceBetween,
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
  pathwayCasing,
  pathwayIconRank,
  type PathwayModeStyle,
} from './pathway-style';
import { roundedHull } from './station-hull';

export const STATION_GROUND_SOURCE = 'station-ground';
export const PATHWAYS_SOURCE = 'pathways';
export const PATHWAY_SPOTS_SOURCE = 'pathway-spots';
export const STATION_STACKS_SOURCE = 'station-stacks';
export const STATION_GROUND_FILL_LAYER = 'station-ground-fill';
export const STATION_GROUND_LINE_LAYER = 'station-ground-line';
export const PATHWAYS_ICONS_LAYER = 'pathways-icons';
export const PATHWAYS_ARROWS_LAYER = 'pathways-arrows';
export const PATHWAYS_CLICKAREA_LAYER = 'pathways-clickarea';
/**
 * The icons of pathways that start and end at one place, over the stops. Its
 * own hit test layer, as the numbers are.
 */
export const PATHWAY_SPOTS_LAYER = 'pathway-spots';
/** Drawn over the stops, and its own hit test layer. */
export const STATION_STACKS_LAYER = 'station-stacks';

/** A paint property the fade drives. */
type FadedProperty =
  'fill-opacity' | 'line-opacity' | 'icon-opacity' | 'line-width';

const PATHWAYS_FOCUS_LAYER = 'pathways-focus';
const PATHWAY_SPOTS_FOCUS_LAYER = 'pathway-spots-focus';
const PATHWAYS_CASING_LAYER = 'pathways-casing';
const PATHWAYS_CORE_LAYER = 'pathways-core';

/** Every layer this module adds, bottom first. */
export const STATION_INTERNALS_LAYERS: readonly string[] = [
  STATION_GROUND_FILL_LAYER,
  STATION_GROUND_LINE_LAYER,
  PATHWAYS_FOCUS_LAYER,
  PATHWAYS_CASING_LAYER,
  PATHWAYS_CORE_LAYER,
  PATHWAYS_ARROWS_LAYER,
  PATHWAYS_ICONS_LAYER,
  PATHWAYS_CLICKAREA_LAYER,
  PATHWAY_SPOTS_FOCUS_LAYER,
  PATHWAY_SPOTS_LAYER,
  STATION_STACKS_LAYER,
];

/** How far the ground blob reaches past the outermost node. */
const GROUND_BUFFER_M = 14;
const GROUND_COLOR = '#8ea3bd';
const GROUND_FILL_OPACITY = 0.22;
const GROUND_LINE_OPACITY = 0.45;

/**
 * In tile units, the most MapLibre takes. A line cut at the edge of a tile has
 * its icon at the centre of what is left, off its place in the fan and twice.
 */
const PATHWAYS_TILE_BUFFER = 512;

const MAX_PARENT_HOPS = 5;
/** The most a layer takes. */
const MAX_ZOOM = 24;
/** Meters that a pixel is at the equator at zoom 0. */
const EQUATOR_M_PER_PX = 40_075_016.7 / 512;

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
  spots: GeoJSON.FeatureCollection<GeoJSON.Point, PathwaySpot>;
  stacks: GeoJSON.FeatureCollection<GeoJSON.Point, StationStack>;
  /** The platform that each boarding area is on. */
  platforms: Record<string, string>;
}

/** What is drawn between two places of a station, see `drawnLines`. */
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
  /** Connections, see `pathwayConnections`. */
  count: number;
  station_id: string;
  /** Of several modes the one that gives the color, see `sharedMode`. */
  pathway_mode: number;
  /** Several modes, so the number is drawn without an icon. */
  is_mixed: boolean;
  /**
   * Where every row runs the way of the line and no row back: the zoom from
   * which the line has room for an arrow.
   */
  arrow_zoom?: number;
  /** JSON array of the rows in the other line, where there are two. */
  twin_ids?: string;
  /** How far apart the middles of the two are. */
  twin_gap_m?: number;
}

/** The pathways of one mode at one place, see `PlaceSpot`. */
export interface PathwaySpot extends SpotOffset {
  /** The first of `pathway_ids`, and the feature id. */
  pathway_id: string;
  /** JSON arrays, sorted, as in a line. */
  pathway_ids: string;
  stop_ids: string;
  /** Of its rows, each of which is a choice of its own. */
  count: number;
  station_id: string;
  pathway_mode: number;
  /** `x` and `y` as an `icon-offset`. */
  offset: [number, number];
}

/** A place with several nodes that no icon stands for. */
export interface StationStack {
  station_id: string;
  /** JSON array, sorted. */
  stop_ids: string;
  /** Of the stops, the station itself left out. */
  count: number;
}

const EMPTY: StationInternalsData = {
  ground: { type: 'FeatureCollection', features: [] },
  pathways: { type: 'FeatureCollection', features: [] },
  spots: { type: 'FeatureCollection', features: [] },
  stacks: { type: 'FeatureCollection', features: [] },
  platforms: {},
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

/** The first whole zoom at which a line this long has room for an arrow. */
function arrowZoom(a: Coord, b: Coord): number {
  const half = distanceBetween(a, b) / 2;
  const perPx = EQUATOR_M_PER_PX * Math.cos((a[1] * Math.PI) / 180);
  return Math.ceil(Math.log2((ARROW_ROOM * perPx) / half));
}

/** The `icon-offset` of an icon in its place. */
export const spotIconOffset = ({ x, y }: SpotOffset): [number, number] => [
  pathwayIconUnits(x),
  pathwayIconUnits(y),
];

/** The pathways of one station, by where they are drawn. */
function drawPathways(
  station_id: string,
  places: readonly Place[],
  nodes: ReadonlyMap<string, Coord>,
  rows: readonly InternalsPathway[],
  isPlain: (stop_id: string) => boolean
): Omit<StationInternalsData, 'ground' | 'platforms'> {
  const { pairs, spots, stacks } = joinPlaces(
    station_id,
    places,
    rows,
    isPlain
  );
  const lines: StationInternalsData['pathways']['features'] = [];
  for (const { a, b, lines: drawn } of pairs) {
    const [from, to] = [places[a].at, places[b].at];
    const paths = fanPathways(
      from,
      to,
      drawn.map(({ connections: [{ row }] }) => ({
        from: nodes.get(String(row.from_stop_id))!,
        to: nodes.get(String(row.to_stop_id))!,
      }))
    );
    drawn.forEach(({ connections, isOneWay }, index) => {
      const rows = rowsOfLine(connections);
      const ids = sortedIds(rows);
      const twin = drawn[1 - index];
      lines.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: paths[index].coords },
        properties: {
          pathway_id: ids[0],
          pathway_ids: JSON.stringify(ids),
          stop_ids: JSON.stringify(endsOf(rows)),
          count: connections.length,
          station_id,
          ...sharedMode(rows),
          ...(isOneWay && { arrow_zoom: arrowZoom(from, to) }),
          ...(twin && {
            twin_ids: JSON.stringify(sortedIds(rowsOfLine(twin.connections))),
            twin_gap_m: paths[index].gap,
          }),
        },
      });
    });
  }
  return {
    pathways: { type: 'FeatureCollection', features: lines },
    spots: {
      type: 'FeatureCollection',
      features: spots.map(({ place, mode, rows, offset }) => {
        const ids = sortedIds(rows);
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: places[place].at },
          properties: {
            pathway_id: ids[0],
            pathway_ids: JSON.stringify(ids),
            stop_ids: JSON.stringify(endsOf(rows)),
            count: rows.length,
            station_id,
            pathway_mode: mode,
            ...offset,
            offset: spotIconOffset(offset),
          },
        };
      }),
    },
    stacks: {
      type: 'FeatureCollection',
      features: stacks.map(({ place, stop_ids, count }) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: places[place].at },
        properties: {
          station_id,
          stop_ids: JSON.stringify(stop_ids),
          count,
        },
      })),
    },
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
 * of every pathway whose two ends belong to the same station, and the icons and
 * stacks of its places. Each feature carries its `station_id`. `resolve` defaults to `buildStopCoordResolver` over the same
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

  const platforms: Record<string, string> = {};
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
    const parent = String(byId.get(id)!.parent_station ?? '');
    if (parent && parent !== station && byId.has(parent)) {
      platforms[id] = parent;
    }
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
  const spots: StationInternalsData['spots']['features'] = [];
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
    const isGuess = (id: string) => !hasValidCoords(byId.get(id)!);
    const drawn = drawPathways(
      station_id,
      placesOf(placed, isGuess),
      placed,
      rowsOf.get(station_id) ?? [],
      (id) => Number(byId.get(id)!.location_type) === 3 && !isGuess(id)
    );
    lines.push(...drawn.pathways.features);
    spots.push(...drawn.spots.features);
    stacks.push(...drawn.stacks.features);
  }

  return {
    ground: { type: 'FeatureCollection', features: ground },
    pathways: { type: 'FeatureCollection', features: lines },
    spots: { type: 'FeatureCollection', features: spots },
    stacks: { type: 'FeatureCollection', features: stacks },
    platforms,
  };
}

const HOVERED = ['boolean', ['feature-state', 'hovered'], false];
/** How strong the frame of an icon is that is only pointed at. */
const HOVERED_FRAME = 0.6;
const IS_MIXED = ['==', ['get', 'is_mixed'], true];

/** A value per `pathway_mode`; an unknown mode gets that of a walkway. */
function byMode(
  value: (style: PathwayModeStyle, mode: number) => string | number
): ExpressionSpecification {
  return [
    'match',
    ['get', 'pathway_mode'],
    ...Object.entries(PATHWAY_MODE_STYLES).flatMap(([mode, style]) => [
      Number(mode),
      value(style, Number(mode)),
    ]),
    value(PATHWAY_MODE_STYLES[1], 1),
  ] as unknown as ExpressionSpecification;
}

/** The icon of a line, or of a place, with its number of several. */
const PATHWAY_ICON_IMAGE = [
  'case',
  IS_MIXED,
  [
    'concat',
    PATHWAY_COUNT_IMAGE_PREFIX,
    byMode(({ category }) => category),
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
] as unknown as ExpressionSpecification;

/** For the icons of `PathwaySpot`s in any layer: where and how large they are. */
export const spotIconLayout = () => ({
  'icon-offset': [
    'array',
    'number',
    2,
    ['get', 'offset'],
  ] as unknown as ExpressionSpecification,
  'icon-size': pathwayIconSize(),
  'icon-allow-overlap': true,
  'icon-ignore-placement': true,
  'icon-padding': 0,
});

/** The image under such an icon that says a state, in a colour for it. */
export const spotFrameImage = (
  color: string | ExpressionSpecification,
  more: number | ExpressionSpecification = SPOT_FRAME.normal
) =>
  [
    'concat',
    PATHWAY_FRAME_IMAGE_PREFIX,
    color,
    '|',
    ['get', 'count'],
    '|',
    more,
  ] as unknown as ExpressionSpecification;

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
  /**
   * The stops that stay at full strength while a stop or a pathway is open, for
   * `StopMarkerLayers.setSpotlight`; null when nothing fades.
   */
  onTouched?: (stop_ids: readonly string[] | null) => void;
}

/** The line or the icon in its place that a pathway is in. */
interface PathwayMark {
  source: typeof PATHWAYS_SOURCE | typeof PATHWAY_SPOTS_SOURCE;
  id: string;
}

const isSameMark = (a: PathwayMark | null, b: PathwayMark | null): boolean =>
  a?.source === b?.source && a?.id === b?.id;

/**
 * Owns the station-internals sources and layers. `addLayers` is idempotent
 * and is re-run after a style change, which drops them.
 */
export class StationInternalsLayers {
  private data: StationInternalsData = EMPTY;
  private expanded: string | null = null;
  private focusedPathway: string | null = null;
  private focusedStop: string | null = null;
  /** What `focusedPathway` is drawn as. */
  private focusedMark: PathwayMark | null = null;
  private hoveredMark: PathwayMark | null = null;
  private touched: Touched | null = null;
  private spotlit: Touched | null = null;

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
      this.map.getSource(PATHWAY_SPOTS_SOURCE) as GeoJSONSource | undefined
    )?.setData(data.spots);
    (
      this.map.getSource(STATION_STACKS_SOURCE) as GeoJSONSource | undefined
    )?.setData(data.stacks);
    this.applyFocus();
    this.applyTouched();
    console.log(
      `[StationInternals] ${data.ground.features.length} stations, ${data.pathways.features.length} pathway lines, ${data.spots.features.length} pathway spots, ${data.stacks.features.length} stacks`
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
    }
    if (!this.map.getSource(PATHWAY_SPOTS_SOURCE)) {
      this.map.addSource(PATHWAY_SPOTS_SOURCE, {
        type: 'geojson',
        data: this.data.spots,
        promoteId: 'pathway_id',
      });
    }
    this.mark(this.focusedMark, { focused: true });
    this.mark(this.hoveredMark, { hovered: true });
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
    this.addSpotLayers();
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
    for (const id of [PATHWAY_SPOTS_LAYER, STATION_STACKS_LAYER]) {
      if (this.map.getLayer(id)) {
        this.map.setLayerZoomRange(id, this.stackMinZoom(), MAX_ZOOM);
      }
    }
    this.applyOpacity();
  }

  /**
   * Highlight the line or the icon that the row is in, and dim what it does not
   * touch.
   */
  setFocusedPathway(pathway_id: string | null): void {
    if (this.focusedPathway === pathway_id) {
      return;
    }
    this.focusedPathway = pathway_id;
    this.applyFocus();
    this.applyTouched();
  }

  /** Mark the line or the icon that the row is in as pointed at, here or elsewhere. */
  setHoveredPathway(pathway_id: string | null): void {
    const mark = this.markOf(pathway_id);
    if (!isSameMark(mark, this.hoveredMark)) {
      this.mark(this.hoveredMark, { hovered: false });
      this.hoveredMark = mark;
      this.mark(mark, { hovered: true });
    }
  }

  /**
   * Dim what does not touch this stop, by the rule of
   * `gtfs/station/touching.ts`. For a station nothing is dimmed.
   */
  setFocusedStop(stop_id: string | null): void {
    if (this.focusedStop === stop_id) {
      return;
    }
    this.focusedStop = stop_id;
    this.applyTouched();
  }

  /**
   * What stays at full strength while something else than a stop or a pathway is
   * open, such as a level; null when nothing fades. An open stop or pathway goes
   * before it.
   */
  setSpotlight(spotlit: Touched | null): void {
    if (this.spotlit !== spotlit) {
      this.spotlit = spotlit;
      this.applyTouched();
    }
  }

  private markOf(pathway_id: string | null): PathwayMark | null {
    if (pathway_id === null) {
      return null;
    }
    const { pathways, spots } = this.data;
    const holds = ({ properties }: { properties: { pathway_ids: string } }) =>
      (JSON.parse(properties.pathway_ids) as unknown[]).includes(pathway_id);
    const line = pathways.features.find(holds);
    if (line) {
      return { source: PATHWAYS_SOURCE, id: line.properties.pathway_id };
    }
    const spot = spots.features.find(holds);
    return spot
      ? { source: PATHWAY_SPOTS_SOURCE, id: spot.properties.pathway_id }
      : null;
  }

  /** Run again after new data, as `applyFocus`. */
  private applyTouched(): void {
    const { focusedStop, focusedPathway } = this;
    const open: OpenObject | null =
      focusedPathway !== null
        ? { type: 'pathway', id: focusedPathway }
        : focusedStop !== null
          ? { type: 'stop', id: focusedStop }
          : null;
    const before = this.touched;
    this.touched = open ? this.touchedBy(open) : this.spotlit;
    if (before || this.touched) {
      this.applyOpacity();
      this.options.onTouched?.(
        this.touched && [...this.touched.stop_ids].sort()
      );
    }
  }

  private touchedBy(open: OpenObject): Touched | null {
    const { pathways, spots, platforms } = this.data;
    const drawn = [...pathways.features, ...spots.features];
    const isStation = drawn.some(
      ({ properties }) => properties.station_id === open.id
    );
    if (open.type === 'stop' && isStation) {
      return null;
    }
    const ways = drawn.map(({ properties: { stop_ids, pathway_ids } }) => ({
      stop_ids: JSON.parse(stop_ids) as string[],
      pathway_ids: JSON.parse(pathway_ids) as string[],
    }));
    return touchedBy(open, ways, (id) => [
      ...(platforms[id] ? [platforms[id]] : []),
      ...Object.keys(platforms).filter((area) => platforms[area] === id),
    ]);
  }

  /** Run again after new data, where the row can be drawn as something else. */
  private applyFocus(): void {
    const mark = this.markOf(this.focusedPathway);
    if (!isSameMark(mark, this.focusedMark)) {
      this.mark(this.focusedMark, { focused: false });
      this.focusedMark = mark;
      this.mark(mark, { focused: true });
    }
  }

  private mark(
    mark: PathwayMark | null,
    state: { focused: boolean } | { hovered: boolean }
  ): void {
    if (mark && this.map.getSource(mark.source)) {
      this.map.setFeatureState({ ...mark }, state);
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
      PATHWAY_SPOTS_SOURCE,
      STATION_STACKS_SOURCE,
    ]) {
      if (this.map.getSource(id)) {
        this.map.removeSource(id);
      }
    }
  }

  /**
   * `full` once zoomed past the band, 0 below it; `full` at any zoom when a
   * station is expanded. A ramp either way: MapLibre can throw while a drawn layer
   * goes from one kind of expression to another and a line's state changes.
   */
  private fade(
    full: number | ExpressionSpecification
  ): ExpressionSpecification {
    return [
      'interpolate',
      ['linear'],
      ['zoom'],
      this.fadeMin(),
      this.expanded === null ? 0 : full,
      this.options.fadeMax ?? STATION_INTERNALS_ZOOM_MAX,
      full,
    ] as unknown as ExpressionSpecification;
  }

  /** `full` for those that are touched, less for the rest. */
  private dim(
    full: number,
    of: 'lines' | 'spots' | 'stacks' = 'lines',
    faded = full * FADED
  ): number | ExpressionSpecification {
    const { touched, data } = this;
    if (!touched) {
      // A value per line too, for the same reason as in `fade`.
      return [
        'case',
        HOVERED,
        full,
        full,
      ] as unknown as ExpressionSpecification;
    }
    const isStack = of === 'stacks';
    const own = isStack ? touched.stop_ids : touched.pathway_ids;
    const list = isStack ? 'stop_ids' : 'pathway_ids';
    const lists = isStack
      ? data.stacks.features.map(({ properties }) => properties.stop_ids)
      : data[of === 'spots' ? 'spots' : 'pathways'].features.map(
          ({ properties }) => properties.pathway_ids
        );
    const lit = lists.filter((ids) =>
      (JSON.parse(ids) as string[]).some((id) => own.has(id))
    );
    return [
      'case',
      [
        'any',
        ['in', ['get', list], ['literal', lit]],
        ...(isStack ? [] : [HOVERED]),
      ],
      full,
      faded,
    ] as unknown as ExpressionSpecification;
  }

  /** Less under a faded core, which it shines through and darkens. */
  private casingOpacity(): number | ExpressionSpecification {
    return this.dim(1, 'lines', FADED / 2);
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
    if (layerId === PATHWAYS_ARROWS_LAYER) {
      return [
        '>=',
        ['zoom'],
        ['coalesce', ['get', 'arrow_zoom'], MAX_ZOOM + 1],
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
      [PATHWAYS_CASING_LAYER, 'line-opacity', this.casingOpacity()],
      [PATHWAYS_CORE_LAYER, 'line-opacity', this.dim(1)],
      [PATHWAYS_ARROWS_LAYER, 'icon-opacity', this.dim(1)],
      [PATHWAYS_ICONS_LAYER, 'icon-opacity', this.dim(1)],
      [PATHWAYS_CLICKAREA_LAYER, 'line-width', HIT_PX],
      [PATHWAY_SPOTS_LAYER, 'icon-opacity', this.dim(1, 'spots')],
      [STATION_STACKS_LAYER, 'icon-opacity', this.dim(1, 'stacks')],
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
    const focused = ['boolean', ['feature-state', 'focused'], false];
    const width = (extra: number) =>
      [
        'case',
        focused,
        PATHWAY_LINE.focused + extra,
        PATHWAY_LINE.normal + extra,
      ] as unknown as ExpressionSpecification;
    const ground = mapGround(this.map);
    const layout = {
      'line-cap': 'round',
      'line-join': 'round',
    } as const;
    this.map.addLayer(
      {
        id: PATHWAYS_FOCUS_LAYER,
        type: 'line',
        source: PATHWAYS_SOURCE,
        ...this.withFilter(PATHWAYS_FOCUS_LAYER),
        layout,
        paint: {
          'line-color': mapAccent(this.map),
          'line-width': [
            'case',
            focused,
            PATHWAY_LINE.focused + PATHWAY_LINE.accent,
            PATHWAY_LINE.normal + PATHWAY_LINE.hovered,
          ] as unknown as ExpressionSpecification,
          'line-opacity': [
            'case',
            ['any', focused, HOVERED],
            1,
            0,
          ] as unknown as ExpressionSpecification,
        },
      },
      before
    );
    this.map.addLayer(
      {
        id: PATHWAYS_CASING_LAYER,
        type: 'line',
        source: PATHWAYS_SOURCE,
        ...this.withFilter(PATHWAYS_CASING_LAYER),
        layout,
        paint: {
          'line-color': byMode(({ category }) =>
            pathwayCasing(category, ground)
          ),
          'line-width': width(CASING_PX),
          'line-opacity': this.fade(this.casingOpacity()),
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
          'line-width': width(0),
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
   * where they differ in mode. One that can be walked one way only has an arrow
   * next to its icon.
   */
  private addPathwayIconLayer(): void {
    if (this.map.getLayer(PATHWAYS_ICONS_LAYER)) {
      return;
    }
    const ground = mapGround(this.map);
    this.map.addLayer(
      {
        id: PATHWAYS_ARROWS_LAYER,
        type: 'symbol',
        source: PATHWAYS_SOURCE,
        ...this.withFilter(PATHWAYS_ARROWS_LAYER),
        layout: {
          'icon-image': byMode(
            ({ category }) =>
              `${PATHWAY_ARROW_IMAGE_PREFIX}${category}|${ground}`
          ),
          'symbol-placement': 'line-center',
          // `arrow_zoom` sees to its room; its own icon would be in its way.
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-padding': 0,
          'icon-offset': pathwayArrowOffset(),
          'icon-size': pathwayIconSize(),
        },
        paint: { 'icon-opacity': this.fade(this.dim(1)) },
      },
      this.options.pathwaysBefore()
    );
    this.map.addLayer(
      {
        id: PATHWAYS_ICONS_LAYER,
        type: 'symbol',
        source: PATHWAYS_SOURCE,
        ...this.withFilter(PATHWAYS_ICONS_LAYER),
        layout: {
          'icon-image': PATHWAY_ICON_IMAGE,
          'symbol-placement': 'line-center',
          // All of them, however crowded: an icon that is missing looks like a
          // pathway that is.
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'symbol-sort-key': byMode((_, mode) => pathwayIconRank(mode)),
          'icon-padding': 0,
          'icon-rotation-alignment': 'viewport',
          'icon-size': pathwayIconSize(),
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
          'line-width': this.fade(HIT_PX),
          'line-opacity': 0,
        },
      },
      this.options.pathwaysBefore()
    );
  }

  /** On top of the stops, whose dots they can stand for. */
  private addSpotLayers(): void {
    if (this.map.getLayer(PATHWAY_SPOTS_LAYER)) {
      return;
    }
    this.map.addLayer({
      id: PATHWAY_SPOTS_FOCUS_LAYER,
      type: 'symbol',
      source: PATHWAY_SPOTS_SOURCE,
      ...this.withFilter(PATHWAY_SPOTS_FOCUS_LAYER),
      layout: {
        ...spotIconLayout(),
        'icon-image': spotFrameImage(mapAccent(this.map)),
      },
      paint: {
        'icon-opacity': [
          'case',
          ['boolean', ['feature-state', 'focused'], false],
          1,
          HOVERED,
          HOVERED_FRAME,
          0,
        ] as unknown as ExpressionSpecification,
      },
    });
    this.map.addLayer({
      id: PATHWAY_SPOTS_LAYER,
      type: 'symbol',
      source: PATHWAY_SPOTS_SOURCE,
      minzoom: this.stackMinZoom(),
      ...this.withFilter(PATHWAY_SPOTS_LAYER),
      layout: {
        ...spotIconLayout(),
        'icon-image': PATHWAY_ICON_IMAGE,
        'symbol-sort-key': byMode((_, mode) => pathwayIconRank(mode)),
      },
      paint: { 'icon-opacity': this.fade(this.dim(1, 'spots')) },
    });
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
        'icon-image': [
          'concat',
          `${STACK_IMAGE_PREFIX}${PATHWAY_ICON_INK}|`,
          ['get', 'count'],
        ] as unknown as ExpressionSpecification,
        'symbol-sort-key': [
          '-',
          0,
          ['get', 'count'],
        ] as unknown as ExpressionSpecification,
        'icon-offset': [
          'case',
          [
            'in',
            ['concat', '"', ['get', 'station_id'], '"'],
            ['get', 'stop_ids'],
          ],
          ['literal', [STACK_AWAY.station, -STACK_AWAY.station]],
          ['literal', [STACK_AWAY.stop, -STACK_AWAY.stop]],
        ] as unknown as ExpressionSpecification,
        'icon-allow-overlap': true,
        'icon-padding': 0,
      },
      paint: { 'icon-opacity': this.fade(this.dim(1, 'stacks')) },
    });
  }
}
