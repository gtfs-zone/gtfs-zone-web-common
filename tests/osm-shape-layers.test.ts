/**
 * The OSM shapes are layers that MapLibre accepts on any ground; a focused floor
 * fades the shapes of other floors and no others, a focused shape all others; what is
 * shown, focused and hovered outlives a basemap change; and no text of a tag gets
 * into the map (README, "OSM shapes").
 */

import {
  createPropertyExpression,
  latest,
  validateStyleMin,
  type StyleSpecification,
} from '@maplibre/maplibre-gl-style-spec';
import type {
  LayerSpecification,
  LngLat,
  Map as MapLibreMap,
  MapGeoJSONFeature,
} from 'maplibre-gl';
import { expect, test, vi } from 'vitest';
import {
  readShapes,
  SHAPE_KINDS,
  type OsmShape,
  type StationShape,
} from '../src/gtfs/station/station-shapes';
import {
  OsmShapeLayers,
  SHAPE_HIT_LAYERS,
  shapeFeatures,
  shapeImages,
  shapeLayers,
  shapeOpacities,
  SHAPES_FILL_LAYER,
} from '../src/map/osm-shape-layers';
import { FADED, type MapGround } from '../src/marks/tokens';

vi.mock('../src/map/basemap-control', () => ({
  mapAccent: () => '#3b82f6',
  mapGround: () => 'light',
}));

const square = (size: number): OsmShape['geometry'] => ({
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [size, 0],
      [size, size],
      [0, size],
      [0, 0],
    ],
  ],
});
const line: OsmShape['geometry'] = {
  type: 'LineString',
  coordinates: [
    [0, 0],
    [1, 1],
  ],
};
const point: OsmShape['geometry'] = { type: 'Point', coordinates: [0, 0] };

const shapes = readShapes(
  (
    [
      [square(1), { building: 'yes' }],
      [square(1), { indoor: 'area' }],
      [line, { highway: 'corridor' }],
      [square(0.5), { indoor: 'room', level: '-1' }],
      [square(1), { railway: 'platform', level: '-2' }],
      [line, { indoor: 'wall' }],
      [square(1), { highway: 'steps' }],
      [line, { highway: 'steps', level: '-2;-1' }],
      [point, { highway: 'elevator' }],
      [point, { entrance: 'yes' }],
    ] as const
  ).map(([geometry, properties], i) => ({
    id: `way/${i}`,
    geometry,
    properties,
  }))
);
const grounds: MapGround[] = ['light', 'dark', 'satellite'];

test.each(grounds)('the layers are valid on %s ground', (ground) => {
  expect(shapes.kinds).toEqual([...SHAPE_KINDS]);
  const names = shapeImages(ground).map(([name]) => name);
  for (const level of [null, -1, 0, -0.5]) {
    const style = {
      version: 8,
      sources: {
        'osm-shapes': { type: 'geojson', data: shapeFeatures(shapes) },
      },
      layers: shapeLayers(ground, level, '#3b82f6'),
    } as StyleSpecification;
    expect(validateStyleMin(style)).toEqual([]);
    const used = JSON.stringify(style.layers).match(
      /osm-shapes-\w+-(light|dark|satellite)/g
    )!;
    expect(new Set(used)).toEqual(new Set(names));
  }
  for (const [, { width, height, data }] of shapeImages(ground)) {
    expect(data).toHaveLength(width * height * 4);
  }
});

function opacityAt(
  level: number | null,
  levels: number[],
  focused: string | null = null
): number {
  const [, , value] = shapeOpacities(level, focused).find(
    ([layer]) => layer === SHAPES_FILL_LAYER
  )!;
  const platform: StationShape = {
    id: 'way/1',
    tags: {},
    kind: 'platform',
    form: 'point',
    osmLevels: levels,
    levels,
    geometry: { type: 'Point', coordinates: [0, 0] },
  };
  const { features } = shapeFeatures({ ...shapes, shapes: [platform] });
  const made = createPropertyExpression(
    value as never,
    'fill-opacity',
    latest.paint_fill['fill-opacity'] as never
  );
  if (made.result === 'error') {
    throw new Error(JSON.stringify(made.value));
  }
  return made.value.evaluate({ zoom: 17 }, {
    type: 'Polygon',
    properties: features[0].properties,
  } as never) as number;
}

test('a focused floor fades the shapes of other floors only', () => {
  const full = opacityAt(null, [-1]);
  expect(opacityAt(-1, [-1])).toBe(full);
  expect(opacityAt(-1, [-2, -1])).toBe(full);
  expect(opacityAt(-1, [])).toBe(full);
  for (const others of [[1], [-1.5], [-11], [0, 2]]) {
    expect(opacityAt(-1, others)).toBeCloseTo(full * FADED);
  }
});

test('a focused shape fades every other, on any floor', () => {
  const full = opacityAt(null, [-1]);
  expect(opacityAt(null, [-1], 'way/1')).toBe(full);
  expect(opacityAt(null, [-1], 'way/2')).toBeCloseTo(full * FADED);
  expect(opacityAt(null, [], 'way/2')).toBeCloseTo(full * FADED);
});

test('no text of a tag reaches the map', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const read = readShapes([
    {
      id: 'node/1',
      geometry: point,
      properties: { entrance: evil, ref: evil },
    },
  ]);
  expect(read.kinds).toEqual(['entrance']);
  expect(JSON.stringify(shapeFeatures(read))).not.toContain('img');
});

/** As much of a map as the layers use, with a style that can be replaced. */
function fakeMap() {
  const layers = new Map<
    string,
    { layer: LayerSpecification; before?: string }
  >();
  const images = new Map<string, unknown>();
  const states = new Map<string, Record<string, boolean>>();
  const paints = new Map<string, unknown>();
  let source: { setData: (data: unknown) => void } | undefined;
  let data: GeoJSON.FeatureCollection | null = null;
  const map = {
    getSource: () => source,
    removeSource: () => (source = undefined),
    removeLayer: (id: string) => layers.delete(id),
    addSource: () => {
      source = { setData: (each) => (data = each as typeof data) };
    },
    hasImage: (id: string) => images.has(id),
    addImage: (id: string, image: unknown) => images.set(id, image),
    getLayer: (id: string) => layers.get(id),
    addLayer: (layer: LayerSpecification, before?: string) =>
      layers.set(layer.id, { layer, before }),
    setLayoutProperty: (id: string, _: string, value: string) =>
      paints.set(`${id} visibility`, value),
    setPaintProperty: (id: string, name: string, value: unknown) =>
      paints.set(`${id} ${name}`, value),
    removeFeatureState: () => states.clear(),
    setFeatureState: ({ id }: { id: string }, state: object) =>
      states.set(id, { ...states.get(id), ...state }),
  };
  return {
    map: map as unknown as MapLibreMap,
    layers,
    paints,
    drawn: () => data?.features.length ?? 0,
    lit: (name: string) =>
      [...states].filter(([, state]) => state[name]).map(([id]) => id),
    replaceStyle: () => {
      source = undefined;
      data = null;
      [layers, images, states, paints].forEach((each) => each.clear());
    },
  };
}

test('what is shown and lit is there before the style, and after another', () => {
  const { map, layers, paints, drawn, lit, replaceStyle } = fakeMap();
  const osm = new OsmShapeLayers(map, { before: () => 'stops' });
  osm.setShapes(shapes);
  osm.setFocus(-1, 'way/4');
  osm.setHovered('way/3');
  expect(layers.size).toBe(0);
  for (let i = 0; i < 2; i++) {
    osm.addLayers();
    expect(drawn()).toBe(shapes.shapes.length);
    expect(layers.size).toBe(9);
    expect([...layers.values()].map(({ before }) => before)).toEqual(
      Array(9).fill('stops')
    );
    for (const id of layers.keys()) {
      expect(paints.get(`${id} visibility`)).toBe('visible');
    }
    expect(lit('focused')).toEqual(['way/4']);
    expect(lit('hovered')).toEqual(['way/3']);
    expect(paints.get(`${SHAPES_FILL_LAYER} fill-opacity`)).toEqual(
      shapeOpacities(-1, 'way/4')[0][2]
    );
    replaceStyle();
  }
});

test('without shapes every layer is hidden, which takes the credit off', () => {
  const { map, layers, paints, lit } = fakeMap();
  const osm = new OsmShapeLayers(map, { before: () => undefined });
  osm.addLayers();
  const seen = () =>
    [...layers.keys()].filter(
      (id) => paints.get(`${id} visibility`) === 'visible'
    ).length;
  expect(seen()).toBe(0);
  osm.setShapes(shapes);
  osm.setHovered('way/3');
  expect(seen()).toBe(9);
  osm.setShapes(null);
  expect(seen()).toBe(0);
  expect(lit('hovered')).toEqual([]);
});

test('taken off the map, nothing is left, and the shapes come back', () => {
  const { map, layers, drawn } = fakeMap();
  const osm = new OsmShapeLayers(map, { before: () => undefined });
  osm.remove();
  osm.setShapes(shapes);
  osm.addLayers();
  osm.remove();
  expect(layers.size).toBe(0);
  expect(map.getSource('osm-shapes')).toBeUndefined();
  osm.addLayers();
  expect(layers.size).toBe(9);
  expect(drawn()).toBe(shapes.shapes.length);
});

test('a pointer means the smallest of the shapes that are drawn', () => {
  const { map } = fakeMap();
  const osm = new OsmShapeLayers(map, { before: () => undefined });
  const near = [
    ...['way/0', 'way/3', 'way/99'].map((id) => ({
      source: 'osm-shapes',
      properties: { id },
    })),
    { source: 'stops', properties: { id: 'way/4' } },
  ] as unknown as MapGeoJSONFeature[];
  const at = { lng: 0.2, lat: 0.2 } as LngLat;
  expect(osm.shapeAt(near, at)).toBeNull();
  osm.setShapes(shapes);
  expect(osm.shapeAt(near, at)?.id).toBe('way/3');
  expect(osm.shapeAt([], at)).toBeNull();
  expect(SHAPE_HIT_LAYERS).toHaveLength(5);
});
