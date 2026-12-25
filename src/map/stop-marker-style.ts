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
import { contrastTextColor } from '../gtfs/route-colors';
import {
  STATION_INTERNALS_ZOOM_MAX,
  STATION_INTERNALS_ZOOM_MIN,
} from './layer-specs';

/** The basemap under the markers, which decides their colours. */
export type MapGround = 'light' | 'dark';

const INK = '#1b1f27';
const SOFT = '#4f596a';
const PAPER = '#ffffff';
const UNLOCATED = '#9ca3af';
const TRANSPARENT = 'rgba(0,0,0,0)';

const GROUNDS: Record<MapGround, { edge: string; text: string; halo: string }> =
  {
    light: { edge: '#ffffff', text: INK, halo: '#ffffff' },
    dark: { edge: '#dfe4ec', text: '#eceff4', halo: '#0c0e11' },
  };

const STATION_FONT = 'Noto Sans Bold';
const STOP_FONT = 'Noto Sans Regular';

/** Diameter in px of an interchange by zoom. */
const DIAMETER: Array<[number, number]> = [
  [7, 3.6],
  [8, 4.6],
  [9, 5.8],
  [10, 7.2],
  [11, 9],
  [12, 11.5],
  [13, 15],
  [14, 18.5],
  [16, 24],
  [19, 36],
];
/** The other kinds outside a station, relative to an interchange. */
const STATION_SIZE = 0.78;
const STOP_SIZE = 0.56;
/** Diameter in px of what is inside a station. */
const PLATFORM_DIAMETER: Array<[number, number]> = [
  [16, 6.8],
  [19, 14.8],
];
const MINOR_SIZE = 0.75;
/** Size of the exit picture by zoom. */
const EXIT_SCALE: Array<[number, number]> = [
  [15, 0.6],
  [17, 0.95],
  [19, 1.4],
];

/** Zooms between which the dot becomes the ring: it grows, then it colours. */
const BAND = { from: 9.5, colours: 9.9, to: 10.5 };
/** The whole zooms around the band, where the other layers change over. */
const FAR_ZOOM = Math.floor(BAND.from);
const NEAR_ZOOM = FAR_ZOOM + 1;
/** The dot's size relative to the ring it grows into. */
const DOT_SIZE = 0.86;
/** Thickness relative to the radius: the ring's colour, the dot's outline. */
const RING = 0.36;
const OUTLINE = 0.2;
const MIN_THICKNESS = 0.7;

/** The rim that lifts a marker off the map and its neighbours. */
const RIM_SCALE = 1.07;
const RIM_EXTRA = 0.5;

/** Opacity of what is off the spotlight. */
const DIMMED = 0.15;
const DIMMED_NAME = 0.24;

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

const HIT_RADIUS: Array<[number, number]> = [
  [12, 15],
  [19, 24],
];

/** Side of the ring picture's disc in px, at icon-size 1. */
const RING_IMAGE = 24;

/** Prefix of every picture id drawn by `stopMarkerImage`. */
export const STOP_IMAGE_PREFIX = 'stop-marker|';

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

function lerp(stops: Array<[number, number]>, x: number): number {
  if (x <= stops[0][0]) {
    return stops[0][1];
  }
  for (let i = 1; i < stops.length; i++) {
    const [x0, a] = stops[i - 1];
    const [x1, b] = stops[i];
    if (x <= x1) {
      return a + ((x - x0) / (x1 - x0)) * (b - a);
    }
  }
  return stops[stops.length - 1][1];
}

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

const SIZE_ZOOMS = [7, 8, 9, 10, 11, 12, 13, 14, 16, 19];

/** How far the dot has grown into the ring, reaching it just past the band. */
const grown = (zoom: number): number =>
  Math.min(1, share([BAND.from, BAND.from + 0.6], zoom));

/** Radius of a kind outside a station, its colour included and its rim not. */
function radiusAt(size: number, zoom: number): number {
  const dot = DOT_SIZE + (1 - DOT_SIZE) * grown(zoom);
  return (lerp(DIAMETER, zoom) / 2) * size * dot;
}

function thicknessAt(radius: number, zoom: number): number {
  const share = OUTLINE + (RING - OUTLINE) * grown(zoom);
  return Math.max(MIN_THICKNESS, radius * share);
}

const minorAt = (zoom: number): number => lerp(PLATFORM_DIAMETER, zoom) / 2;

/** `value` of a kind's radius at `zoom`, per kind. */
function perKind(zoom: number, value: (radius: number) => number): unknown[] {
  const of = (radius: number) => round(value(radius));
  return [
    'match',
    KIND,
    STOP_KIND.interchange,
    of(radiusAt(1, zoom)),
    STOP_KIND.station,
    of(radiusAt(STATION_SIZE, zoom)),
    STOP_KIND.stop,
    of(radiusAt(STOP_SIZE, zoom)),
    [STOP_KIND.node, STOP_KIND.boardingArea],
    of(minorAt(zoom) * MINOR_SIZE),
    of(minorAt(zoom)),
  ];
}

const rimAt = (radius: number): number => radius * RIM_SCALE + RIM_EXTRA;

const NEUTRAL = ['case', IS_STATION, INK, SOFT];
const FIRST_COLOR = [
  'case',
  ['==', ['get', 'unlocated'], true],
  UNLOCATED,
  ['has', 'ring'],
  ['to-color', ['concat', '#', ['slice', ['get', 'ring'], 0, 6]], INK],
  NEUTRAL,
];

/** Perceived brightness (0 to 255) from which a ring is lost on a pale map. */
const PALE = 170;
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
  const dim = dimmed ? DIMMED : 1;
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
    round(lerp(HIT_RADIUS, zoom)),
    shownAt(zoom, always),
  ]);
}

function imageId(ground: MapGround, kind: string, key?: unknown): unknown {
  const id = `${STOP_IMAGE_PREFIX}${ground}|${kind}`;
  return key === undefined ? id : ['concat', `${id}|`, key];
}

/** The ring colours, or the neutral one as the circles have it. */
const RING_KEY = [
  'case',
  ['==', ['get', 'unlocated'], true],
  UNLOCATED.slice(1),
  [
    'coalesce',
    ['get', 'ring'],
    ['case', IS_STATION, INK.slice(1), SOFT.slice(1)],
  ],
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
function nameLayout(ground: MapGround) {
  const name = ['format', ['get', 'name'], {}];
  const badges = ['image', imageId(ground, 'badges', ['get', 'badges'])];
  const withBadges = [
    'case',
    ['has', 'badges'],
    [...name, '  ', {}, badges, {}],
    name,
  ];
  const none = ['format', '', {}];
  const at = (station: unknown, stop: unknown, entrance: unknown) => [
    'case',
    ['!', ['has', 'name']],
    none,
    IS_STATION,
    station,
    IS_STOP,
    stop,
    IS_ENTRANCE,
    entrance,
    none,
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
            (rimAt(radiusAt(size, zoom + part)) + 4) / lerp(text, zoom + part)
        )
      )
    );
  const away = (zoom: number) => [
    'match',
    KIND,
    STOP_KIND.interchange,
    clear(1, STATION_TEXT, zoom),
    STOP_KIND.station,
    clear(STATION_SIZE, STATION_TEXT, zoom),
    STOP_KIND.stop,
    clear(STOP_SIZE, STOP_TEXT, zoom),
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
      round(lerp(STATION_TEXT, zoom)),
      round(lerp(STOP_TEXT, zoom)),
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
  | 'exits'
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
  const { edge } = GROUNDS[ground];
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
    ['!', IS_ENTRANCE],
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
  const iconSize = ramp(
    [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19],
    (zoom) => [
      'case',
      IS_ENTRANCE,
      round(lerp(EXIT_SCALE, zoom)),
      perKind(zoom, (radius) => (radius * 2) / RING_IMAGE),
    ]
  );
  const exit = imageId(ground, 'exit');
  const ring = (size: string) => imageId(ground, size, ['get', 'ring']);
  const own = (image: unknown) => ['case', IS_ENTRANCE, exit, image];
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

  const reach = ramp([8, 11, 16, 19], (zoom) => [
    'case',
    ['any', FOCUSED, HOVERED],
    { 8: 9, 11: 13, 16: 25, 19: 38 }[zoom],
    0,
  ]);
  const isFocused = ['==', ['get', 'stop_id'], focused ?? ''];
  const others = focused === null ? [] : [['!', isFocused]];
  const names = nameLayout(ground);
  // An expression either way: MapLibre can throw while a drawn layer goes from
  // a value per feature to a constant.
  const nameOpacity = expr(['case', LIT, 1, dimmed ? DIMMED_NAME : 1]);
  const open = fade === 'never';

  const markers: LayerSpecification[] = [
    {
      ...base('halo'),
      type: 'circle',
      paint: {
        'circle-radius': reach,
        'circle-color': accent,
        'circle-opacity': expr(['case', FOCUSED, 0.2, HOVERED, 0.13, 0]),
        'circle-stroke-color': accent,
        'circle-stroke-width': 1.6,
        'circle-stroke-opacity': expr(['case', FOCUSED, 1, HOVERED, 0.6, 0]),
      },
    },
    {
      ...base('exits', IS_ENTRANCE),
      type: 'symbol',
      layout: {
        'icon-image': exit as string,
        'icon-size': ramp([15, 17, 19], (zoom) => lerp(EXIT_SCALE, zoom)),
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
        'circle-color': expr(['case', IS_PALE, INK, edge]),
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
        'circle-color': expr(['case', isKind(STOP_KIND.node), SOFT, PAPER]),
        'circle-stroke-color': ramp([FAR_ZOOM, NEAR_ZOOM], (zoom) =>
          zoom === FAR_ZOOM ? NEUTRAL : FIRST_COLOR
        ),
        'circle-opacity': circles,
        'circle-stroke-opacity': circles,
      },
    },
    {
      ...base('rings', IS_HUB),
      type: 'symbol',
      minzoom: FAR_ZOOM,
      layout: {
        'icon-image': expr([
          'step',
          ['zoom'],
          ring('small'),
          LARGE_RING_ZOOM,
          ring('large'),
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
      ...base('far', ['!', IS_ENTRANCE]),
      type: 'circle',
      minzoom: FAR_ZOOM,
      maxzoom: BAND.to,
      layout: { 'circle-sort-key': order },
      paint: {
        'circle-radius': inner,
        'circle-stroke-width': thickness,
        'circle-color': bandColor(PAPER),
        'circle-stroke-color': expr(['case', inBand, NEUTRAL, TRANSPARENT]),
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
          own(imageId(ground, 'dot')),
          NEAR_ZOOM,
          own(imageId(ground, 'small', RING_KEY)),
          LARGE_RING_ZOOM,
          own(imageId(ground, 'large', RING_KEY)),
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
          ['all', IS_ENTRANCE, ['>=', ['zoom'], ENTRANCE_NAME_ZOOM]],
        ],
        ['has', 'name'],
        ...others
      ),
      type: 'symbol',
      minzoom: STOP_NAME_ZOOM,
      layout: {
        ...names,
        'symbol-sort-key': expr(['case', IS_STOP, 0, 1]),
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
      layout: { ...names, 'text-allow-overlap': true },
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
        'icon-image': imageId(ground, 'room') as string,
        'icon-size': ramp([11, 12, 13, 14, 15, 16, 17, 19], (zoom) => [
          'case',
          IS_ENTRANCE,
          round((lerp(EXIT_SCALE, zoom) * EXIT_IMAGE) / RING_IMAGE),
          perKind(zoom, (radius) => (radius * 2) / RING_IMAGE),
        ]),
        'icon-allow-overlap': true,
        'icon-padding': 0,
      },
      paint: { 'icon-opacity': 0 },
    },
  ];
  return { markers, labels };
}

/**
 * Paint of a stop drawn on its own, outside a stop source: the plain marker
 * without line data. `focused` is a condition on the feature.
 */
export function plainStopPaint(
  accent: string,
  focused: Expr
): {
  'circle-radius': Expr;
  'circle-stroke-width': Expr;
  'circle-color': string;
  'circle-stroke-color': Expr;
} {
  return {
    'circle-radius': ramp(SIZE_ZOOMS, (zoom) => {
      const radius = radiusAt(STATION_SIZE, zoom);
      return round(radius - thicknessAt(radius, zoom));
    }),
    'circle-stroke-width': ramp(SIZE_ZOOMS, (zoom) =>
      round(thicknessAt(radiusAt(STATION_SIZE, zoom), zoom))
    ),
    'circle-color': PAPER,
    'circle-stroke-color': expr(['case', focused, accent, SOFT]),
  };
}

/** The parts of a 2D canvas context the pictures are drawn with. */
export type MarkerContext = Pick<
  CanvasRenderingContext2D,
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'closePath'
  | 'arc'
  | 'roundRect'
  | 'fill'
  | 'stroke'
  | 'fillText'
  | 'fillStyle'
  | 'strokeStyle'
  | 'lineWidth'
  | 'lineCap'
  | 'lineJoin'
  | 'font'
  | 'textAlign'
  | 'textBaseline'
>;

export interface MarkerImage {
  /** Size in px. */
  width: number;
  height: number;
  /** Pixels to draw per px, before the screen's own ratio. */
  density: number;
  draw(context: MarkerContext): void;
}

const BADGE_FONT = '700 10px system-ui, sans-serif';
const BADGE_HEIGHT = 14;
const BADGE_GAP = 2;
const EXIT_IMAGE = 15;

function brightness(hexColor: string): number {
  const n = parseInt(hexColor, 16);
  return (
    0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
  );
}

function disc(
  c: MarkerContext,
  x: number,
  y: number,
  radius: number,
  fill: string
): void {
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
}

function ringImage(
  colors: string[],
  thickness: number,
  edge: string,
  density: number
): MarkerImage {
  const radius = RING_IMAGE / 2;
  const middle = rimAt(radius);
  const turn = (Math.PI * 2) / colors.length;
  const pale = colors.length === 1 && brightness(colors[0]) > PALE;
  return {
    width: 2 * middle,
    height: 2 * middle,
    density,
    draw(c) {
      disc(c, middle, middle, middle, pale ? INK : edge);
      colors.forEach((color, i) => {
        const start = Math.PI / 2 + i * turn;
        c.beginPath();
        c.moveTo(middle, middle);
        // A hair too far, so no seam shows between two colours.
        c.arc(middle, middle, radius, start, start + turn + 0.01);
        c.closePath();
        c.fillStyle = `#${color}`;
        c.fill();
      });
      disc(c, middle, middle, radius * (1 - thickness), PAPER);
    },
  };
}

function badgesImage(
  parts: string[],
  { text, halo }: { text: string; halo: string },
  measure: (text: string, font: string) => number
): MarkerImage {
  const pills = parts.map((part) => {
    const [label, fill, ink] = part.split('~');
    return {
      label,
      fill: fill ? `#${fill}` : halo,
      ink: ink ? `#${ink}` : fill ? contrastTextColor(`#${fill}`) : text,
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
        c.fillStyle = ink;
        c.fillText(label, x + width / 2, 1 + BADGE_HEIGHT / 2 + 0.5);
        x += width + BADGE_GAP;
      }
    },
  };
}

function exitImage(edge: string): MarkerImage {
  const middle = EXIT_IMAGE / 2;
  return {
    width: EXIT_IMAGE,
    height: EXIT_IMAGE,
    density: 2,
    draw(c) {
      disc(c, middle, middle, middle, edge);
      disc(c, middle, middle, 6.6, INK);
      disc(c, middle, middle, 5.3, PAPER);
      c.strokeStyle = INK;
      c.lineWidth = 1.5;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(5, 10);
      c.lineTo(10, 5);
      c.moveTo(6.2, 5);
      c.lineTo(10, 5);
      c.lineTo(10, 8.8);
      c.stroke();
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
    case 'small':
      return ringImage(parts[0].split('-'), RING, look.edge, 0.5);
    case 'large':
      return ringImage(parts[0].split('-'), RING, look.edge, 1.25);
    case 'dot':
      return ringImage([INK.slice(1)], OUTLINE, look.edge, 0.5);
    case 'badges':
      return badgesImage(parts, look, measure);
    case 'exit':
      return exitImage(look.edge);
    case 'room':
      return {
        width: RING_IMAGE,
        height: RING_IMAGE,
        density: 1,
        draw: () => undefined,
      };
    default:
      return null;
  }
}
