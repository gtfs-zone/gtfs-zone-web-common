/**
 * How a stop or station looks on every map: the layers as plain specs, the
 * markers apart from the labels that go over all of them, and the
 * pictures they ask for as painters of a 2D context. No map handle and no DOM.
 * The features carry `StopFeatureProperties` (`gtfs/stop-markers.ts`).
 *
 * Near, a stop is a white disc in a ring of the colours of its lines. Far out
 * it is a white dot in a thin dark outline; between BAND's zooms the outline
 * takes the line colours while the dot grows.
 *
 * An entrance, a boarding area and a stop without a location of its own are
 * pictures (`glyphs`), and so is the ring of an interchange (`rings`). The marks,
 * sizes and colours are those of `marks/`.
 *
 * MapLibre evaluates a ramp that also reads a property or a feature state at
 * whole zooms only and draws a straight line between them, so every such ramp
 * here has whole zooms as its stops. The band does not start on one: it is the
 * opacity of a layer of its own (`far`), which reads nothing but the zoom, and
 * whose stops are hidden through the alpha of their colour instead.
 */

import type {
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
} from 'maplibre-gl';
import {
  ENTRANCE_NAME_ZOOM,
  STATION_BADGES_ZOOM,
  STATION_NAME_ZOOM,
  STOP_KIND,
  STOP_NAME_ZOOM,
} from '../gtfs/stop-markers';
import { paintShapes, type ShapeContext } from '../marks/canvas';
import { textOn } from '../marks/contrast';
import type { DiffState, NodeRole } from '../marks/glyphs';
import { PALE, nodeShapes, signShapes, type Shape } from '../marks/shapes';
import {
  FADED,
  FADED_NAME,
  GRID,
  GROUNDS,
  INK,
  INSIDE_PX,
  INTERCHANGE_PX,
  NODE,
  PAPER,
  STATE_RING,
  STATION_SHARE,
  STOP_SHARE,
  atZoom,
  type MapGround,
} from '../marks/tokens';
import {
  STATION_INTERNALS_ZOOM_MAX,
  STATION_INTERNALS_ZOOM_MIN,
} from './layer-specs';

const TRANSPARENT = 'rgba(0,0,0,0)';

const STATION_FONT = 'Noto Sans Bold';
const STOP_FONT = 'Noto Sans Regular';

/** Zooms between which the dot becomes the ring: it grows, then it colours. */
const BAND = { from: 9.5, colours: 9.9, to: 10.5 };
/** The whole zooms around the band, where the other layers change over. */
const FAR_ZOOM = Math.floor(BAND.from);
const NEAR_ZOOM = FAR_ZOOM + 1;
/** The dot's size relative to the ring it grows into. */
const DOT_SIZE = 0.86;
/** Thickness relative to the radius: the ring's colour, the dot's outline. */
const RING = 1 - NODE.core / NODE.outline;
const OUTLINE = 0.2;
const MIN_THICKNESS = 0.7;

/** The edge that lifts a marker off the map and its neighbours. */
const RIM_SCALE = NODE.edge / NODE.outline;
const RIM_MIN = 0.7;

/** Zooms over which each kind fades in. */
const STATION_FADE: [number, number] = [7.5, 9.5];
const STOP_FADE: [number, number] = [10.5, 12.5];
const INSIDE_FADE: [number, number] = [15, 16];
/** Nodes and boarding areas mean little without the pathways between them. */
const NODE_FADE: [number, number] = [
  STATION_INTERNALS_ZOOM_MIN,
  STATION_INTERNALS_ZOOM_MAX,
];

/** From here the invisible room around a station keeps labels off it. */
const ROOM_ZOOM = 11;
/** From here every other stop has such a room too. */
const INNER_ROOM_ZOOM = 16;
const LARGE_RING_ZOOM = 13;
const LARGE_GLYPH_ZOOM = 17;

const HIT_RADIUS: Array<[number, number]> = [
  [12, 15],
  [19, 24],
];

/** Side in px of the pictures of marks at icon-size 1: a unit of the grid each. */
const MARK_IMAGE = GRID;

/** Prefix of every picture id drawn by `stopMarkerImage`. */
export const STOP_IMAGE_PREFIX = 'stop-marker|';

/**
 * How large a picture is drawn, as pixels per unit of the grid before the
 * screen's own ratio: close to the size it is shown at, since MapLibre skips
 * pixels where it shows a picture at less than half its size. `far` is the ring
 * before it takes the colours of the lines.
 */
const DENSITY = {
  far: { ring: 0.5, glyph: 0.6 },
  small: { ring: 0.5, glyph: 0.6 },
  large: { ring: 1.5, glyph: 0.9 },
};
export type StopImageSize = keyof typeof DENSITY;

/**
 * Which kinds wait for their zoom: `byZoom` all of them, `insides` only what is
 * inside a station (a feed so small that its stops never crowd), `never` none
 * (one open station).
 */
export type StopFade = 'byZoom' | 'insides' | 'never';

export interface StopMarkerLayerOptions {
  /** Prefix of the layer ids. */
  prefix: string;
  source: string;
  sourceLayer?: string;
  ground: MapGround;
  /** The theme's selection colour. */
  accent: string;
  fade: StopFade;
  /** True while a spotlight dims every stop that has none of its states. */
  dimmed: boolean;
  /** The selected stop, drawn above the others. */
  focused: string | null;
  /** Narrows every layer. */
  filter: FilterSpecification | null;
}

type Expr = ExpressionSpecification;
/** An expression built from parts whose types maplibre cannot follow. */
const expr = (parts: unknown[]): Expr => parts as unknown as Expr;

const KIND = ['get', 'kind'];
const isKind = (...kinds: number[]): unknown[] =>
  kinds.length === 1
    ? ['==', KIND, kinds[0]]
    : ['in', KIND, ['literal', kinds]];
const IS_HUB = isKind(STOP_KIND.interchange);
const IS_STATION = isKind(STOP_KIND.station, STOP_KIND.interchange);
const IS_STOP = isKind(STOP_KIND.stop);
const IS_ENTRANCE = isKind(STOP_KIND.entrance);
const IS_INSIDE = ['>=', KIND, STOP_KIND.platform];
const IS_NODE = isKind(STOP_KIND.node);
const IS_NAMED_INSIDE = isKind(STOP_KIND.platform, STOP_KIND.entrance);
const IS_UNLOCATED = ['==', ['get', 'unlocated'], true];
/** Drawn as a picture at every zoom, not as circles. */
const IS_GLYPH = [
  'any',
  isKind(STOP_KIND.entrance, STOP_KIND.boardingArea),
  IS_UNLOCATED,
];

const state = (name: string): unknown[] => [
  'boolean',
  ['feature-state', name],
  false,
];
const FOCUSED = state('focused');
const HOVERED = state('hovered');
/** Keeps a stop at full strength at any zoom, whatever is spotlit. */
const LIT = ['any', FOCUSED, HOVERED, state('kept'), state('spotlit')];
/**
 * The same for the inside of a station, without the spotlight: a route's
 * platforms would otherwise scatter over a zoomed out map.
 */
const LIT_INSIDE = ['any', FOCUSED, HOVERED, state('kept')];

const round = (value: number): number => Math.round(value * 1000) / 1000;

const share = ([from, to]: [number, number], zoom: number): number =>
  Math.min(1, Math.max(0, (zoom - from) / (to - from)));

function ramp(zooms: number[], value: (zoom: number) => unknown): Expr {
  return expr([
    'interpolate',
    ['linear'],
    ['zoom'],
    ...zooms.flatMap((zoom) => [zoom, value(zoom)]),
  ]);
}

const SIZE_ZOOMS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 19];

/** How far the dot has grown into the ring, reaching it just past the band. */
const grown = (zoom: number): number =>
  Math.min(1, share([BAND.from, BAND.from + 0.6], zoom));

/** Radius of a kind outside a station, its colour included and its rim not. */
function radiusAt(size: number, zoom: number): number {
  const dot = DOT_SIZE + (1 - DOT_SIZE) * grown(zoom);
  return (atZoom(INTERCHANGE_PX, zoom) / 2) * size * dot;
}

function thicknessAt(radius: number, zoom: number): number {
  const share = OUTLINE + (RING - OUTLINE) * grown(zoom);
  return Math.max(MIN_THICKNESS, radius * share);
}

const insideAt = (kind: keyof typeof INSIDE_PX, zoom: number): number =>
  atZoom(INSIDE_PX[kind], zoom) / 2 / RIM_SCALE;

/** `value` of a kind's radius at `zoom`, per kind. */
function perKind(zoom: number, value: (radius: number) => number): unknown[] {
  const of = (radius: number) => round(value(radius));
  return [
    'match',
    KIND,
    STOP_KIND.interchange,
    of(radiusAt(1, zoom)),
    STOP_KIND.station,
    of(radiusAt(STATION_SHARE, zoom)),
    STOP_KIND.stop,
    of(radiusAt(STOP_SHARE, zoom)),
    STOP_KIND.entrance,
    of(insideAt('entrance', zoom)),
    STOP_KIND.node,
    // Its dashes need the room of a platform.
    [
      'case',
      IS_UNLOCATED,
      of(insideAt('platform', zoom)),
      of(insideAt('node', zoom)),
    ],
    of(insideAt('platform', zoom)),
  ];
}

const rimAt = (radius: number): number =>
  Math.max(radius * RIM_SCALE, radius + RIM_MIN);

const FIRST_COLOR = [
  'case',
  ['has', 'ring'],
  ['to-color', ['concat', '#', ['slice', ['get', 'ring'], 0, 6]], INK],
  INK,
];

const channel = (i: number) => ['at', i, ['to-rgba', FIRST_COLOR]];
const IS_PALE = [
  'all',
  ['has', 'ring'],
  [
    '>',
    [
      '+',
      ['*', 0.299, channel(0)],
      ['*', 0.587, channel(1)],
      ['*', 0.114, channel(2)],
    ],
    PALE,
  ],
];

/**
 * Opacity of each stop at a whole `zoom`. `hubs` is whether the layer has the
 * interchanges there, which the ring picture takes over from the circles.
 */
function shownAt(
  zoom: number,
  { fade, dimmed }: StopMarkerLayerOptions,
  hubs = true
): unknown {
  const dim = dimmed ? FADED : 1;
  const waits = fade === 'byZoom';
  const station = waits ? share(STATION_FADE, zoom) : 1;
  const stop = waits ? share(STOP_FADE, zoom) : 1;
  const inside = fade === 'never' ? 1 : share(INSIDE_FADE, zoom);
  const node = fade === 'never' ? 1 : share(NODE_FADE, zoom);
  const within = (times: number) => [
    'case',
    ['>=', KIND, STOP_KIND.node],
    round(node * times),
    round(inside * times),
  ];
  const off = [
    'case',
    IS_INSIDE,
    within(dim),
    IS_STOP,
    round(stop * dim),
    round(station * dim),
  ];
  const own = [
    'case',
    LIT_INSIDE,
    1,
    // A spotlit platform shows no sooner than the others.
    ['all', IS_INSIDE, state('spotlit')],
    within(1),
    LIT,
    1,
    off,
  ];
  return hubs ? own : ['case', IS_HUB, 0, own];
}

const FADE_ZOOMS = [7, 8, 9, 10, 11, 12, 13, 15, 16, 17];

/** Radius of the click area, nothing where the stop is not drawn. */
function hitRadius(options: StopMarkerLayerOptions): Expr {
  const always = { ...options, dimmed: false };
  return ramp([...FADE_ZOOMS, 19], (zoom) => [
    '*',
    round(atZoom(HIT_RADIUS, zoom)),
    shownAt(zoom, always),
  ]);
}

const imageId = (ground: MapGround, ...parts: string[]): string =>
  `${STOP_IMAGE_PREFIX}${[ground, ...parts].join('|')}`;

/**
 * The picture of a mark on a map with a `StopMarkerLayers`, `GRID` px across at
 * icon-size 1. `ring` is as in `StopMarker`, `fill` the `#rrggbb` of the inside.
 */
export function stopImageId(
  ground: MapGround,
  role: NodeRole,
  size: StopImageSize,
  { ring = '', fill = '' }: { ring?: string; fill?: string } = {}
): string {
  return imageId(ground, 'mark', role, size, ring, fill);
}

/** The picture of a sign, as `stopImageId`. */
export const signImageId = (ground: MapGround, state: DiffState): string =>
  imageId(ground, 'sign', state);

/** The picture in the colours of the feature's lines. */
const ringImageId = (ground: MapGround, size: StopImageSize) => [
  'concat',
  imageId(ground, 'mark', 'station', size, ''),
  ['coalesce', ['get', 'ring'], ''],
  '|',
];

/** The picture of a feature that `IS_GLYPH`. */
const glyphImageId = (ground: MapGround, size: StopImageSize) => [
  'case',
  IS_UNLOCATED,
  stopImageId(ground, 'unlocated', size),
  IS_ENTRANCE,
  stopImageId(ground, 'entrance', size),
  stopImageId(ground, 'boarding', size),
];

const TEXT_ZOOMS = [12, 14, 15, 16, 17, 19];
const STATION_TEXT: Array<[number, number]> = [
  [12, 11.5],
  [14, 13],
  [19, 16],
];
const STOP_TEXT: Array<[number, number]> = [
  [15, 11],
  [19, 13],
];

/** What both the names and the selected stop's name have in common. */
function nameLayout(ground: MapGround, isSelected = false) {
  const name = ['format', ['get', 'name'], {}];
  const badges = [
    'image',
    ['concat', imageId(ground, 'badges', ''), ['get', 'badges']],
  ];
  const withBadges = [
    'case',
    ['has', 'badges'],
    [...name, '  ', {}, badges, {}],
    name,
  ];
  const none = ['format', '', {}];
  /* Generic nodes and boarding areas have a name only while selected. */
  const at = (station: unknown, stop: unknown, inside: unknown) => [
    'case',
    ['!', ['has', 'name']],
    none,
    IS_STATION,
    station,
    IS_STOP,
    stop,
    ...(isSelected ? [] : [['!', IS_NAMED_INSIDE], none]),
    inside,
  ];
  /** Distance in em from the middle that clears the marker until the next zoom. */
  const clear = (
    size: number,
    text: Array<[number, number]>,
    zoom: number
  ): number =>
    round(
      Math.max(
        ...[0, 0.25, 0.5, 0.75, 1].map(
          (part) =>
            (rimAt(radiusAt(size, zoom + part)) + 4) / atZoom(text, zoom + part)
        )
      )
    );
  const away = (zoom: number) => [
    'match',
    KIND,
    STOP_KIND.interchange,
    clear(1, STATION_TEXT, zoom),
    STOP_KIND.station,
    clear(STATION_SHARE, STATION_TEXT, zoom),
    STOP_KIND.stop,
    clear(STOP_SHARE, STOP_TEXT, zoom),
    1.3,
  ];
  return {
    'text-field': expr([
      'step',
      ['zoom'],
      none,
      STATION_NAME_ZOOM,
      at(name, none, none),
      STATION_BADGES_ZOOM,
      at(withBadges, none, none),
      STOP_NAME_ZOOM,
      at(withBadges, withBadges, none),
      ENTRANCE_NAME_ZOOM,
      at(withBadges, withBadges, name),
    ]),
    'text-font': expr([
      'case',
      IS_STATION,
      ['literal', [STATION_FONT]],
      ['literal', [STOP_FONT]],
    ]),
    'text-size': ramp(TEXT_ZOOMS, (zoom) => [
      'case',
      IS_STATION,
      round(atZoom(STATION_TEXT, zoom)),
      round(atZoom(STOP_TEXT, zoom)),
    ]),
    'text-variable-anchor': ['left', 'right', 'top', 'bottom'] as Array<
      'left' | 'right' | 'top' | 'bottom'
    >,
    'text-radial-offset': expr([
      'step',
      ['zoom'],
      away(STATION_NAME_ZOOM),
      ...[13, 14, 15, 16, 17, 18, 19, 20].flatMap((zoom) => [zoom, away(zoom)]),
    ]),
    'text-justify': 'auto' as const,
    'text-max-width': 14,
    'text-padding': 2,
  };
}

function namePaint(ground: MapGround) {
  const { text, halo } = GROUNDS[ground];
  return {
    'text-color': text,
    'text-halo-color': halo,
    'text-halo-width': 1.6,
  };
}

type StopMarkerLayer =
  | 'halo'
  | 'glyphs'
  | 'rim'
  | 'marker'
  | 'rings'
  | 'far'
  | 'focus'
  | 'clickarea'
  | 'inner-names'
  | 'names'
  | 'focus-name'
  | 'room';

export function stopLayerId(prefix: string, layer: StopMarkerLayer): string {
  return `${prefix}-${layer}`;
}

/** Two stacks of layers, each bottom first. */
export interface StopMarkerStacks {
  markers: LayerSpecification[];
  /** Go over the markers of every source on the map. */
  labels: LayerSpecification[];
}

export function stopMarkerLayers(
  options: StopMarkerLayerOptions
): StopMarkerStacks {
  const { prefix, source, sourceLayer, ground, accent, fade, dimmed, focused } =
    options;
  const { edge, dot, dotEdge } = GROUNDS[ground];
  const from = fade === 'byZoom' ? STATION_FADE[0] : 0;
  const base = (layer: StopMarkerLayer, ...filters: unknown[][]) => {
    const all = options.filter ? [...filters, options.filter] : filters;
    return {
      id: stopLayerId(prefix, layer),
      source,
      ...(sourceLayer ? { 'source-layer': sourceLayer } : {}),
      minzoom: from,
      ...(all.length
        ? { filter: ['all', ...all] as unknown as FilterSpecification }
        : {}),
    };
  };
  /** Bigger markers above smaller ones. */
  const order = expr(['match', KIND, 1, 1, 2, 2, 0]);
  /* The ring picture has replaced an interchange's circles by NEAR_ZOOM. */
  const drawn = [
    'all',
    ['!', IS_GLYPH],
    ['any', ['!', IS_HUB], ['<', ['zoom'], NEAR_ZOOM]],
  ];
  const circles = ramp(FADE_ZOOMS, (zoom) =>
    shownAt(zoom, options, zoom < NEAR_ZOOM)
  );
  const inner = ramp(SIZE_ZOOMS, (zoom) =>
    perKind(zoom, (radius) => radius - thicknessAt(radius, zoom))
  );
  const thickness = ramp(SIZE_ZOOMS, (zoom) =>
    perKind(zoom, (radius) => thicknessAt(radius, zoom))
  );
  const iconSize = ramp([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19], (zoom) =>
    perKind(zoom, (radius) => (radius * 2 * RIM_SCALE) / MARK_IMAGE)
  );
  const own = (size: StopImageSize) => [
    'case',
    IS_GLYPH,
    glyphImageId(ground, size),
    IS_NODE,
    stopImageId(ground, 'node', size),
    ringImageId(ground, size),
  ];
  /** Stops that are in the band at full strength; the others skip the dot. */
  const inBand = [
    'case',
    LIT_INSIDE,
    true,
    IS_INSIDE,
    false,
    LIT,
    true,
    IS_STOP,
    fade !== 'byZoom' && !dimmed,
    !dimmed,
  ];
  const bandColor = (color: string) =>
    expr(['case', inBand, color, TRANSPARENT]);
  const far = fade === 'byZoom' ? share(STATION_FADE, FAR_ZOOM) : 1;
  const bandOpacity = expr([
    'interpolate',
    ['linear'],
    ['zoom'],
    ...[FAR_ZOOM, far, BAND.from, 1, BAND.colours, 1, BAND.to, 0],
  ]);

  const reach = ramp(SIZE_ZOOMS, (zoom) => [
    'case',
    ['any', FOCUSED, HOVERED],
    perKind(zoom, (radius) => rimAt(radius) + STATE_RING.gap),
    0,
  ]);
  const isFocused = ['==', ['get', 'stop_id'], focused ?? ''];
  const others = focused === null ? [] : [['!', isFocused]];
  const names = nameLayout(ground);
  // An expression either way: MapLibre can throw while a drawn layer goes from
  // a value per feature to a constant.
  const nameOpacity = expr([
    'case',
    LIT,
    1,
    IS_STATION,
    dimmed ? FADED_NAME : 1,
    dimmed ? 0 : 1,
  ]);
  const open = fade === 'never';

  const markers: LayerSpecification[] = [
    {
      ...base('halo'),
      type: 'circle',
      paint: {
        'circle-radius': reach,
        'circle-color': accent,
        'circle-opacity': expr(['case', FOCUSED, STATE_RING.fill, 0]),
        'circle-stroke-color': accent,
        'circle-stroke-width': expr([
          'case',
          FOCUSED,
          STATE_RING.selected,
          STATE_RING.hovered,
        ]),
        'circle-stroke-opacity': expr([
          'case',
          ['any', FOCUSED, HOVERED],
          1,
          0,
        ]),
      },
    },
    {
      ...base('glyphs', IS_GLYPH),
      type: 'symbol',
      layout: {
        'icon-image': expr([
          'step',
          ['zoom'],
          glyphImageId(ground, 'small'),
          LARGE_GLYPH_ZOOM,
          glyphImageId(ground, 'large'),
        ]),
        'icon-size': iconSize,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-padding': 0,
      },
      paint: {
        'icon-opacity': ramp(FADE_ZOOMS, (zoom) => shownAt(zoom, options)),
      },
    },
    {
      ...base('rim', drawn),
      type: 'circle',
      layout: { 'circle-sort-key': order },
      paint: {
        'circle-radius': ramp(SIZE_ZOOMS, (zoom) => perKind(zoom, rimAt)),
        'circle-color': expr(['case', IS_NODE, dotEdge, IS_PALE, INK, edge]),
        'circle-opacity': circles,
      },
    },
    {
      ...base('marker', drawn),
      type: 'circle',
      layout: { 'circle-sort-key': order },
      paint: {
        'circle-radius': inner,
        'circle-stroke-width': thickness,
        'circle-color': expr(['case', IS_NODE, dot, PAPER]),
        'circle-stroke-color': ramp([FAR_ZOOM, NEAR_ZOOM], (zoom) => [
          'case',
          IS_NODE,
          dot,
          zoom === FAR_ZOOM ? INK : FIRST_COLOR,
        ]),
        'circle-opacity': circles,
        'circle-stroke-opacity': circles,
      },
    },
    {
      ...base('rings', IS_HUB, ['!', IS_UNLOCATED]),
      type: 'symbol',
      minzoom: FAR_ZOOM,
      layout: {
        'icon-image': expr([
          'step',
          ['zoom'],
          ringImageId(ground, 'small'),
          LARGE_RING_ZOOM,
          ringImageId(ground, 'large'),
        ]),
        'icon-size': iconSize,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-padding': 0,
        'symbol-sort-key': order,
      },
      paint: {
        'icon-opacity': ramp(
          FADE_ZOOMS.filter((zoom) => zoom >= FAR_ZOOM),
          (zoom) => shownAt(zoom, options, zoom >= NEAR_ZOOM)
        ),
      },
    },
    {
      ...base('far', ['!', IS_GLYPH]),
      type: 'circle',
      minzoom: FAR_ZOOM,
      maxzoom: BAND.to,
      layout: { 'circle-sort-key': order },
      paint: {
        'circle-radius': inner,
        'circle-stroke-width': thickness,
        'circle-color': bandColor(PAPER),
        'circle-stroke-color': bandColor(INK),
        'circle-opacity': bandOpacity,
        'circle-stroke-opacity': bandOpacity,
      },
    },
    {
      ...base('focus', isFocused),
      type: 'symbol',
      layout: {
        'icon-image': expr([
          'step',
          ['zoom'],
          own('far'),
          NEAR_ZOOM,
          own('small'),
          LARGE_RING_ZOOM,
          own('large'),
        ]),
        'icon-size': iconSize,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-padding': 0,
      },
    },
    {
      ...base('clickarea'),
      type: 'circle',
      paint: {
        'circle-radius': hitRadius(options),
        'circle-color': 'transparent',
        'circle-opacity': 0,
      },
    },
  ];

  /* MapLibre places symbols from the top layer down: the rooms of the markers
     first, then the names by importance, which go where there is room left. */
  const labels: LayerSpecification[] = [
    {
      ...base(
        'inner-names',
        [
          'any',
          IS_STOP,
          ['all', IS_NAMED_INSIDE, ['>=', ['zoom'], ENTRANCE_NAME_ZOOM]],
        ],
        ['has', 'name'],
        ...others
      ),
      type: 'symbol',
      minzoom: STOP_NAME_ZOOM,
      layout: {
        ...names,
        'symbol-sort-key': expr([
          'match',
          KIND,
          STOP_KIND.stop,
          0,
          STOP_KIND.platform,
          1,
          2,
        ]),
      },
      paint: { ...namePaint(ground), 'text-opacity': nameOpacity },
    },
    {
      ...base('names', IS_STATION, ['has', 'name'], ...others),
      type: 'symbol',
      minzoom: STATION_NAME_ZOOM,
      layout: {
        ...names,
        // Over the markers inside the station rather than not at all.
        'text-allow-overlap': open
          ? true
          : expr(['step', ['zoom'], false, INNER_ROOM_ZOOM, true]),
        'symbol-sort-key': expr([
          'case',
          IS_HUB,
          ['-', 0, ['length', ['coalesce', ['get', 'ring'], '']]],
          -1,
        ]),
      },
      paint: { ...namePaint(ground), 'text-opacity': nameOpacity },
    },
    {
      ...base('focus-name', isFocused),
      type: 'symbol',
      layout: { ...nameLayout(ground, true), 'text-allow-overlap': true },
      paint: namePaint(ground),
    },
    {
      ...base(
        'room',
        ...(open
          ? []
          : [['any', IS_STATION, ['>=', ['zoom'], INNER_ROOM_ZOOM]]])
      ),
      type: 'symbol',
      minzoom: ROOM_ZOOM,
      layout: {
        'icon-image': imageId(ground, 'room'),
        'icon-size': iconSize,
        'icon-allow-overlap': true,
        'icon-padding': 0,
      },
      paint: { 'icon-opacity': 0 },
    },
  ];
  return { markers, labels };
}

/**
 * The edge and the ring of a stop drawn on its own, outside a stop source: the
 * plain station without line data. `focused` is a condition on the feature.
 */
export function plainStopPaint(
  ground: MapGround,
  accent: string,
  focused: Expr
): {
  edge: { 'circle-radius': Expr; 'circle-color': string };
  ring: {
    'circle-radius': Expr;
    'circle-stroke-width': Expr;
    'circle-color': string;
    'circle-stroke-color': Expr;
  };
} {
  const at = (value: (radius: number, zoom: number) => number) =>
    ramp(SIZE_ZOOMS, (zoom) =>
      round(value(radiusAt(STATION_SHARE, zoom), zoom))
    );
  return {
    edge: { 'circle-radius': at(rimAt), 'circle-color': GROUNDS[ground].edge },
    ring: {
      'circle-radius': at((radius, zoom) => radius - thicknessAt(radius, zoom)),
      'circle-stroke-width': at(thicknessAt),
      'circle-color': PAPER,
      'circle-stroke-color': expr(['case', focused, accent, INK]),
    },
  };
}

/** The parts of a 2D canvas context the pictures are drawn with. */
export type MarkerContext = ShapeContext &
  Pick<CanvasRenderingContext2D, 'beginPath' | 'roundRect'>;

export interface MarkerImage {
  /** Size in px. */
  width: number;
  height: number;
  /** Pixels to draw per px, before the screen's own ratio. */
  density: number;
  draw(context: MarkerContext): void;
}

const BADGE_FONT = '700 11px system-ui, sans-serif';
const BADGE_HEIGHT = 15;
const BADGE_GAP = 3;

const markImage = (shapes: Shape[], density: number): MarkerImage => ({
  width: MARK_IMAGE,
  height: MARK_IMAGE,
  density,
  draw: (c) => paintShapes(c, shapes),
});

function roleImage(
  ground: MapGround,
  [role, size, ring, fill]: string[]
): MarkerImage {
  const isRing = role === 'stop' || role === 'station';
  const far = size === 'far' && isRing;
  return markImage(
    nodeShapes(role as NodeRole, {
      ...GROUNDS[ground],
      ring:
        ring && !far ? ring.split('-').map((color) => `#${color}`) : undefined,
      fill: fill || undefined,
      ...(far ? { core: NODE.outline * (1 - OUTLINE) } : {}),
    }),
    DENSITY[size as StopImageSize][isRing ? 'ring' : 'glyph']
  );
}

function badgesImage(
  parts: string[],
  { text, halo, edge }: { text: string; halo: string; edge: string },
  measure: (text: string, font: string) => number
): MarkerImage {
  const pills = parts.map((part) => {
    const [label, fill, ink] = part.split('~');
    return {
      label,
      fill: fill ? `#${fill}` : halo,
      ink: ink ? `#${ink}` : fill ? textOn(`#${fill}`) : text,
      width: Math.max(BADGE_HEIGHT, Math.ceil(measure(label, BADGE_FONT)) + 8),
    };
  });
  return {
    width: pills.reduce((sum, { width }) => sum + width + BADGE_GAP, 0),
    height: BADGE_HEIGHT + 2,
    density: 2,
    draw(c) {
      let x = 1;
      c.font = BADGE_FONT;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (const { label, fill, ink, width } of pills) {
        c.beginPath();
        c.roundRect(x, 1, width, BADGE_HEIGHT, 4);
        c.fillStyle = fill;
        c.fill();
        c.strokeStyle = edge;
        c.lineWidth = 1.5;
        c.stroke();
        c.fillStyle = ink;
        c.fillText(label, x + width / 2, 1 + BADGE_HEIGHT / 2 + 0.5);
        x += width + BADGE_GAP;
      }
    },
  };
}

/**
 * The picture of an id with `STOP_IMAGE_PREFIX`, or null for one the layers
 * never ask for. `measure` gives the width of a text in a CSS font.
 */
export function stopMarkerImage(
  id: string,
  measure: (text: string, font: string) => number
): MarkerImage | null {
  if (!id.startsWith(STOP_IMAGE_PREFIX)) {
    return null;
  }
  const [ground, kind, ...parts] = id
    .slice(STOP_IMAGE_PREFIX.length)
    .split('|');
  const look = GROUNDS[ground as MapGround];
  if (!look) {
    return null;
  }
  switch (kind) {
    case 'mark':
      return roleImage(ground as MapGround, parts);
    case 'sign':
      return markImage(signShapes(parts[0] as DiffState, look), 0.6);
    case 'badges':
      return badgesImage(parts, look, measure);
    case 'room':
      return {
        width: MARK_IMAGE,
        height: MARK_IMAGE,
        density: 1,
        draw: () => undefined,
      };
    default:
      return null;
  }
}
