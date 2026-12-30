/**
 * The OSM shapes at an open station on a map, as quiet layers under its nodes and
 * pathways, with the hovered and the focused one marked in the accent color.
 */

import type {
  ExpressionSpecification,
  FilterSpecification,
  GeoJSONSource,
  LayerSpecification,
  LngLat,
  Map as MapLibreMap,
  MapGeoJSONFeature,
} from 'maplibre-gl';
import {
  CORRIDOR_DASH,
  MARK_PX,
  OSM_CREDIT,
  SHAPE_LOOKS,
  shapeColor,
  shapeLineColor,
} from '../gtfs/station/shape-look';
import { pickShape } from '../gtfs/station/shape-relations';
import {
  SHAPE_KINDS,
  type ShapeForm,
  type ShapeKind,
  type StationShape,
  type StationShapes,
} from '../gtfs/station/station-shapes';
import { FADED, type MapGround } from '../marks/tokens';
import { mapAccent, mapGround } from './basemap-control';

const SHAPES_SOURCE = 'osm-shapes';
/** The lowest of the layers. */
export const SHAPES_FILL_LAYER = 'osm-shapes-fill';
const HATCH_LAYER = 'osm-shapes-hatch';
const LINE_LAYER = 'osm-shapes-line';
const PATH_LAYER = 'osm-shapes-path';
const STAIRS_LAYER = 'osm-shapes-stairs';
const MARK_LAYER = 'osm-shapes-mark';
const HALO_FILL_LAYER = 'osm-shapes-halo-fill';
const HALO_LINE_LAYER = 'osm-shapes-halo-line';
const HALO_MARK_LAYER = 'osm-shapes-halo-mark';

/** The layers that a pointer finds a shape in. */
export const SHAPE_HIT_LAYERS = [
  SHAPES_FILL_LAYER,
  LINE_LAYER,
  PATH_LAYER,
  STAIRS_LAYER,
  MARK_LAYER,
];

/** Every color that is the theme's accent. */
const ACCENTS = [
  [HALO_FILL_LAYER, 'fill-color'],
  [HALO_LINE_LAYER, 'line-color'],
  [HALO_MARK_LAYER, 'circle-color'],
] as const;

const FROM_ZOOM = 14;
const MARKS_FROM_ZOOM = 16;

const floorKey = (level: number) => `|${level}|`;

/**
 * The floors are one string, `|-1||0|`: a list in a property is text by the
 * time some parts of MapLibre read it.
 */
export function shapeFeatures({
  shapes,
}: StationShapes): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: shapes.map(({ id, kind, form, levels, geometry }) => ({
      type: 'Feature',
      geometry,
      properties: { id, kind, form, floors: levels.map(floorKey).join('') },
    })),
  };
}

const byKind = (value: (kind: ShapeKind) => string | number) =>
  [
    'match',
    ['get', 'kind'],
    ...SHAPE_KINDS.flatMap((kind) => [kind, value(kind)]),
    value('room'),
  ] as unknown as ExpressionSpecification;

/**
 * Beside a focused shape every other fades; on a focused floor, those of other
 * floors, while shapes without any stay.
 */
function unfaded(
  opacity: number | ExpressionSpecification,
  level: number | null,
  shape: string | null
): number | ExpressionSpecification {
  if (level === null && shape === null) {
    return opacity;
  }
  const stays =
    shape === null
      ? [
          'any',
          ['==', ['get', 'floors'], ''],
          ['in', floorKey(level!), ['get', 'floors']],
        ]
      : ['==', ['get', 'id'], shape];
  return [
    '*',
    opacity,
    ['case', stays, 1, FADED],
  ] as unknown as ExpressionSpecification;
}

/** The opacity of each layer, which is all that a focus changes. */
export function shapeOpacities(
  level: number | null,
  shape: string | null = null
): Array<
  [
    layer: string,
    property: 'fill-opacity' | 'line-opacity' | 'icon-opacity',
    value: number | ExpressionSpecification,
  ]
> {
  const onFloor = (opacity: number | ExpressionSpecification) =>
    unfaded(opacity, level, shape);
  return [
    [
      SHAPES_FILL_LAYER,
      'fill-opacity',
      onFloor(byKind((kind) => SHAPE_LOOKS[kind].fill)),
    ],
    [HATCH_LAYER, 'fill-opacity', onFloor(1)],
    [LINE_LAYER, 'line-opacity', onFloor(1)],
    [PATH_LAYER, 'line-opacity', onFloor(1)],
    [STAIRS_LAYER, 'line-opacity', onFloor(1)],
    [MARK_LAYER, 'icon-opacity', onFloor(1)],
  ];
}

/** The opacity of a mark around a shape, which most of the time is none. */
const whenMarked = (focused: number, hovered: number) =>
  [
    'case',
    ['boolean', ['feature-state', 'focused'], false],
    focused,
    ['boolean', ['feature-state', 'hovered'], false],
    hovered,
    0,
  ] as unknown as ExpressionSpecification;

const isForm = (form: ShapeForm) => ['==', ['get', 'form'], form];
const isKind = (kind: ShapeKind) => ['==', ['get', 'kind'], kind];
const all = (...tests: unknown[]) => ['all', ...tests] as FilterSpecification;

const imageName = (what: string, ground: MapGround) =>
  `osm-shapes-${what}-${ground}`;

/** The lowest first. */
export function shapeLayers(
  ground: MapGround,
  level: number | null,
  accent: string
): LayerSpecification[] {
  const color = byKind((kind) => shapeColor(kind, ground === 'satellite'));
  const lineColor = byKind((kind) => shapeLineColor(kind, ground));
  // Metres on the ground, so that a stair is as wide at every zoom.
  const stairWidth = [
    'interpolate',
    ['exponential', 2],
    ['zoom'],
    16,
    2,
    20,
    32,
  ] as unknown as ExpressionSpecification;
  const layers: LayerSpecification[] = [
    {
      id: SHAPES_FILL_LAYER,
      type: 'fill',
      source: SHAPES_SOURCE,
      filter: all(isForm('area')),
      paint: { 'fill-color': color },
    },
    {
      id: HATCH_LAYER,
      type: 'fill',
      source: SHAPES_SOURCE,
      filter: all(isForm('area'), isKind('stairs')),
      paint: { 'fill-pattern': imageName('hatch', ground) },
    },
    {
      id: LINE_LAYER,
      type: 'line',
      source: SHAPES_SOURCE,
      filter: [
        'any',
        isForm('area'),
        all(
          isForm('line'),
          ['!=', ['get', 'kind'], 'corridor'],
          ['!=', ['get', 'kind'], 'stairs']
        ),
      ] as unknown as FilterSpecification,
      paint: {
        'line-color': lineColor,
        'line-width': byKind((kind) => SHAPE_LOOKS[kind].width),
      },
    },
    {
      id: PATH_LAYER,
      type: 'line',
      source: SHAPES_SOURCE,
      filter: all(isForm('line'), isKind('corridor')),
      paint: {
        'line-color': lineColor,
        'line-width': SHAPE_LOOKS.corridor.width,
        'line-dasharray': CORRIDOR_DASH,
      },
    },
    {
      id: STAIRS_LAYER,
      type: 'line',
      source: SHAPES_SOURCE,
      filter: all(isForm('line'), isKind('stairs')),
      paint: {
        'line-color': lineColor,
        'line-width': stairWidth,
        // In widths of the line: treads across it.
        'line-dasharray': [0.18, 0.18],
      },
    },
    {
      id: HALO_FILL_LAYER,
      type: 'fill',
      source: SHAPES_SOURCE,
      filter: all(isForm('area')),
      paint: { 'fill-color': accent, 'fill-opacity': whenMarked(0.35, 0.25) },
    },
    {
      id: HALO_LINE_LAYER,
      type: 'line',
      source: SHAPES_SOURCE,
      filter: all(['!=', ['get', 'form'], 'point']),
      paint: {
        'line-color': accent,
        'line-opacity': whenMarked(0.9, 0.6),
        'line-width': [
          'match',
          ['get', 'form'],
          'line',
          5,
          2.5,
        ] as unknown as ExpressionSpecification,
      },
    },
    {
      id: HALO_MARK_LAYER,
      type: 'circle',
      source: SHAPES_SOURCE,
      filter: all(isForm('point')),
      minzoom: MARKS_FROM_ZOOM,
      paint: {
        'circle-color': accent,
        'circle-radius': 10,
        'circle-opacity': whenMarked(0.6, 0.4),
      },
    },
    {
      id: MARK_LAYER,
      type: 'symbol',
      source: SHAPES_SOURCE,
      filter: all(isForm('point')),
      minzoom: MARKS_FROM_ZOOM,
      layout: {
        'icon-image': [
          'match',
          ['get', 'kind'],
          'elevator',
          imageName('elevator', ground),
          imageName('entrance', ground),
        ],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    },
  ];
  const opacities = shapeOpacities(level);
  return layers.map(
    (layer) =>
      ({
        minzoom: FROM_ZOOM,
        ...layer,
        paint: {
          ...layer.paint,
          ...Object.fromEntries(
            opacities
              .filter(([id]) => id === layer.id)
              .map(([, property, value]) => [property, value])
          ),
        },
      }) as LayerSpecification
  );
}

interface Picture {
  width: number;
  height: number;
  data: Uint8Array;
}

const PIXEL_RATIO = 2;

type Rgba = [number, number, number, number];

const rgba = (hex: string): Rgba => [
  ...([1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [
    number,
    number,
    number,
  ]),
  255,
];

function picture(size: number, colorAt: (x: number, y: number) => Rgba) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      data.set(colorAt(x, y), (y * size + x) * 4);
    }
  }
  return { width: size, height: size, data } satisfies Picture;
}

/** The marks and the hatch, by the names the layers ask for. */
export function shapeImages(ground: MapGround): Array<[string, Picture]> {
  const [entrance, elevator, stairs] = (
    ['entrance', 'elevator', 'stairs'] as const
  ).map((kind) => rgba(shapeLineColor(kind, ground)));
  const inside = rgba(ground === 'light' ? '#ffffff' : '#1d232a');
  const size = MARK_PX * PIXEL_RATIO;
  const square = (rim: Rgba, core: Rgba) =>
    picture(size, (x, y) =>
      Math.min(x, y, size - 1 - x, size - 1 - y) < 3 ? rim : core
    );
  return [
    [imageName('entrance', ground), square(entrance, inside)],
    [imageName('elevator', ground), square(inside, elevator)],
    [
      imageName('hatch', ground),
      picture(8, (x, y) => ((x + y) % 8 < 3 ? stairs : [0, 0, 0, 0])),
    ],
  ];
}

const layerIds = [
  ...shapeOpacities(null).map(([id]) => id),
  ...ACCENTS.map(([id]) => id),
];

export interface OsmShapeLayersOptions {
  /** Layer to put the shapes under. Resolved at each `addLayers`. */
  before: () => string | undefined;
}

export class OsmShapeLayers {
  private shapes: StationShapes | null = null;
  private level: number | null = null;
  private focused: string | null = null;
  private hovered: string | null = null;

  constructor(
    private readonly map: MapLibreMap,
    private readonly options: OsmShapeLayersOptions
  ) {}

  /** Adds everything to the style that is loaded; a basemap change drops it all. */
  addLayers(): void {
    const { map } = this;
    if (map.getSource(SHAPES_SOURCE)) {
      return;
    }
    const ground = mapGround(map);
    map.addSource(SHAPES_SOURCE, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
      promoteId: 'id',
      attribution: OSM_CREDIT,
    });
    for (const [name, image] of shapeImages(ground)) {
      if (!map.hasImage(name)) {
        map.addImage(name, image, { pixelRatio: PIXEL_RATIO });
      }
    }
    const before = this.options.before();
    for (const layer of shapeLayers(ground, null, mapAccent(map))) {
      map.addLayer(layer, before);
    }
    this.draw();
    this.paint();
  }

  /** Takes everything off the map. The shapes are kept for the next `addLayers`. */
  remove(): void {
    const { map } = this;
    if (!map.getSource(SHAPES_SOURCE)) {
      return;
    }
    for (const id of layerIds) {
      map.removeLayer(id);
    }
    map.removeSource(SHAPES_SOURCE);
  }

  /** Draws these shapes, on the feed's levels, or none. */
  setShapes(shapes: StationShapes | null): void {
    if (shapes !== this.shapes) {
      this.shapes = shapes;
      this.setHovered(null);
      this.draw();
    }
  }

  /**
   * Marks a shape and fades all others, or fades those that are not on a level;
   * null for either.
   */
  setFocus(level: number | null, shape: string | null): void {
    this.level = level;
    this.focused = shape;
    this.paint();
  }

  /** Marks the shape that is pointed at; null ends it. */
  setHovered(id: string | null): void {
    if (id !== this.hovered) {
      this.mark(this.hovered, { hovered: false });
      this.hovered = id;
      this.mark(id, { hovered: true });
    }
  }

  /**
   * The shape that a pointer means.
   *
   * @param features what is rendered around it in `SHAPE_HIT_LAYERS`; those of
   * other layers are passed over
   */
  shapeAt(
    features: readonly MapGeoJSONFeature[],
    { lng, lat }: LngLat
  ): StationShape | null {
    const ids = new Set(
      features
        .filter(({ source }) => source === SHAPES_SOURCE)
        .map(({ properties }) => properties.id)
    );
    const near = this.shapes?.shapes.filter(({ id }) => ids.has(id)) ?? [];
    return pickShape(near, { lon: lng, lat }, this.level);
  }

  /** Repaints what takes its color from the theme. */
  refreshTheme(): void {
    const accent = mapAccent(this.map);
    for (const [layer, property] of ACCENTS) {
      if (this.map.getLayer(layer)) {
        this.map.setPaintProperty(layer, property, accent);
      }
    }
  }

  private draw(): void {
    const { map, shapes } = this;
    const source = map.getSource(SHAPES_SOURCE) as GeoJSONSource | undefined;
    if (!source) {
      return;
    }
    if (shapes) {
      source.setData(shapeFeatures(shapes));
    }
    // A hidden layer also takes the credit off the map.
    for (const id of layerIds) {
      map.setLayoutProperty(id, 'visibility', shapes ? 'visible' : 'none');
    }
  }

  private paint(): void {
    const { map, level, focused, hovered } = this;
    if (!map.getSource(SHAPES_SOURCE)) {
      return;
    }
    map.removeFeatureState({ source: SHAPES_SOURCE });
    this.mark(focused, { focused: true });
    this.mark(hovered, { hovered: true });
    for (const [layer, property, value] of shapeOpacities(level, focused)) {
      map.setPaintProperty(layer, property, value);
    }
  }

  private mark(
    id: string | null,
    state: { hovered: boolean } | { focused: boolean }
  ): void {
    if (id !== null && this.map.getSource(SHAPES_SOURCE)) {
      this.map.setFeatureState({ source: SHAPES_SOURCE, id }, state);
    }
  }
}
