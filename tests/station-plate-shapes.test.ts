/**
 * A shape is on the plate whose `level_index` equals one of its OSM levels,
 * once OSM's floors have landed on the feed's, and on no other. Stairs are a
 * flight only where OSM says
 * which way they rise between two levels that have a plate (ADR 0006 of
 * gtfs-zone-stations). A surface has no such ends: a shaft joins its plates.
 */

import { expect, test } from 'vitest';
import { layersScene } from '../src/gtfs/station/diagram-layers';
import { layoutStation } from '../src/gtfs/station/diagram-layout';
import { pieceAt } from '../src/gtfs/station/diagram-hit';
import { sightOf } from '../src/gtfs/station/diagram-look';
import type { Scene } from '../src/gtfs/station/diagram-svg';
import { shapesOnPlates } from '../src/gtfs/station/plate-shapes';
import { shapeLegendItems } from '../src/gtfs/station/shape-look';
import type { LevelRow, StopRow } from '../src/gtfs/station/station-rows';
import { buildGraph } from '../src/gtfs/station/station-graph';
import {
  kindOf,
  readShapes,
  type ShapeForm,
  type ShapeKind,
  type StationShape,
  type StationShapes,
} from '../src/gtfs/station/station-shapes';
import { stationOf } from './station-fixture';
import { drawnOf, expectNumbers, WHOLE } from './station-pen';

const LAT = 52;
const LON = 13;
/** Degrees that a metre takes there. */
const [EAST, NORTH] = [
  1 / (111_320 * Math.cos((LAT / 180) * Math.PI)),
  1 / 111_320,
];

const stop = (stop_id: string, level_id: string, x: number, y: number) =>
  ({
    stop_id,
    level_id,
    location_type: '3',
    parent_station: 'S',
    stop_lat: String(LAT + y * NORTH),
    stop_lon: String(LON + x * EAST),
  }) as StopRow;

const level = (level_id: string, level_index: string) =>
  ({ level_id, level_index, level_name: '' }) as LevelRow;

const graph = buildGraph(
  stationOf({
    stops: [
      { stop_id: 'S', location_type: '1' } as unknown as StopRow,
      stop('a', 'street', -50, 0),
      stop('b', 'street', 50, 0),
      stop('c', 'low', -50, 0),
      stop('d', 'low', 50, 0),
      stop('e', 'none', 0, 0),
    ],
    levels: [level('street', '-0'), level('low', '-1.0'), level('none', '')],
    pathways: [],
  })
);
const layout = layoutStation(graph);

function platform(
  levels: number[],
  half = 40,
  kind: ShapeKind = 'platform'
): StationShapes['shapes'][number] {
  const corners = [
    [-half, -3],
    [half, -3],
    [half, 3],
    [-half, 3],
    [-half, -3],
  ].map(([x, y]) => [LON + x * EAST, LAT + y * NORTH]);
  return {
    id: `way/${half}`,
    tags: {},
    kind,
    form: 'area',
    osmLevels: levels,
    levels,
    geometry: { type: 'Polygon', coordinates: [corners] },
  };
}

const setOf = (...shapes: StationShapes['shapes']): StationShapes => ({
  shapes,
  kinds: [],
  floors: new Map(),
});

const on = (...shapes: StationShapes['shapes']) =>
  shapesOnPlates(layout, setOf(...shapes));
const filled = ({ plates }: ReturnType<typeof on>) =>
  plates.map(({ paths }) => paths.length > 0);

test('a shape is on every plate its levels name, and on no other', () => {
  expect(layout.rows.map(({ index }) => index)).toEqual([0, -1, null]);
  expect(filled(on(platform([-1])))).toEqual([false, true, false]);
  expect(filled(on(platform([-1, 0])))).toEqual([true, true, false]);
  expect(filled(on(platform([0, 7])))).toEqual([true, false, false]);
});

test('a shape whose level no plate has, or without one, is on no plate', () => {
  const result = on(platform([-2]), platform([-0.5]), platform([]));
  expect(filled(result)).toEqual([false, false, false]);
  expect(result.kinds).toEqual([]);
});

test('buildings and entrances without a floor are where the street lands', () => {
  const bare = (kind: ShapeKind, tags = {}) => ({
    ...platform([], 40, kind),
    tags,
  });
  const street = [true, false, false];
  const nowhere = [false, false, false];
  expect(filled(on(bare('building')))).toEqual(street);
  expect(filled(on(bare('entrance')))).toEqual(street);
  expect(filled(on(bare('corridor')))).toEqual(nowhere);
  for (const tags of [
    { layer: '-1' },
    { tunnel: 'yes' },
    { location: 'underground' },
    { level: 'unclear' },
  ]) {
    expect(filled(on(bare('entrance', tags)))).toEqual(nowhere);
  }
  const landed = (to: number | null) =>
    filled(
      shapesOnPlates(layout, {
        ...setOf(bare('building')),
        floors: new Map([[0, { to, chosen: true }]]),
      })
    );
  expect(landed(-1)).toEqual([false, true, false]);
  expect(landed(null)).toEqual(nowhere);
});

test('the legend has dashes for a corridor that is drawn as a line', () => {
  const sample = (...forms: ShapeForm[]) =>
    shapeLegendItems(['corridor'], new Map([['corridor', new Set(forms)]]))[0];
  expect(sample('line')).toContain('stroke-dasharray');
  expect(sample('line')).not.toContain('<rect');
  expect(sample('area')).not.toContain('stroke-dasharray');
  expect(sample('area', 'line')).toMatch(/<rect.*stroke-dasharray/);
});

test('a shape is in the metres of the nodes', () => {
  const [{ lines }] = on(platform([0])).plates[0].paths;
  const [ring] = lines.map((line) =>
    line.map(({ x, y }) => [Math.round(x), Math.round(y)])
  );
  expect(ring).toEqual([
    [-40, -3],
    [40, -3],
    [40, 3],
    [-40, 3],
    [-40, -3],
  ]);
});

test('a plate grows for all of a platform, but not for a long corridor', () => {
  const widest = (...shapes: StationShapes['shapes']) =>
    Math.max(...on(...shapes).plates[0].reached.map(({ x }) => x));
  expect(widest(platform([0], 400))).toBeCloseTo(400, 0);
  const [near, long] = [60, 400].map((half) => platform([0], half, 'corridor'));
  expect(widest(near, long)).toBeCloseTo(60, 0);
});

const steps = (levels: number[], incline?: string, extra = {}) =>
  readShapes([
    {
      id: 'way/1',
      geometry: {
        type: 'LineString',
        coordinates: [
          [LON, LAT],
          [LON + 10 * EAST, LAT],
        ],
      },
      properties: {
        highway: 'steps',
        level: levels.join(';'),
        ...(incline && { incline }),
        ...extra,
      },
    },
  ]);

test.each([
  ['up', [-1, 0], [1, 0]],
  ['up', [0, -1], [1, 0]],
  ['down', [-1, 0], [0, 1]],
  ['30%', [-1, 0], [1, 0]],
  ['-12.5 %', [-1, 0], [0, 1]],
])('stairs %s join %o as OSM says they rise', (incline, levels, rows) => {
  const result = shapesOnPlates(layout, steps(levels, incline));
  expect(result.flights.map((flight) => flight.rows)).toEqual([rows]);
  expect(filled(result)).toEqual([false, false, false]);
});

test.each([
  ['no direction', steps([-1, 0]), [true, true, false]],
  ['a slope that is no number', steps([-1, 0], 'yes'), [true, true, false]],
  ['one level', steps([-1], 'up'), [false, true, false]],
  ['a level without a plate', steps([-1, -0.5], 'up'), [false, true, false]],
  [
    'copies on other floors',
    steps([-1, 0], 'up', { repeat_on: '1-2' }),
    [true, true, false],
  ],
])('stairs with %s stay flat', (_, shapes, plates) => {
  const result = shapesOnPlates(layout, shapes);
  expect(result.flights).toEqual([]);
  expect(filled(result)).toEqual(plates);
});

test('stairs mapped as a surface join all plates they are on', () => {
  const joined = (...shapes: StationShapes['shapes']) =>
    on(...shapes).shafts.map(({ rows }) => rows);
  const both = platform([-1, 0], 5, 'stairs');
  expect(joined(both)).toEqual([[0, 1]]);
  expect(filled(on(both))).toEqual([true, true, false]);
  expect(joined(platform([-1], 5, 'stairs'))).toEqual([]);
  expect(joined(platform([-1, 7], 5, 'stairs'))).toEqual([]);
  expect(joined(platform([-1, 0], 5, 'room'))).toEqual([]);
});

/** Of each piece of the drawing the shape or the plate that it is of. */
const partsOf = (scene: Scene) =>
  drawnOf(scene).map(({ thing, colors }) => ({
    id: thing.kind === 'shape' ? thing.id : thing.id.split(' ')[0],
    isMarked: colors.some((color) => color.includes('accent')),
    isDrawn: colors.length > 0,
  }));

test('a shaft stands between its plates, and above them in focus', () => {
  const shape = platform([-1, 0], 5, 'stairs');
  const scene = draw(on(shape));
  const { frame, heights } = scene.pose!;
  const shafts = (of: Scene) =>
    partsOf(of).flatMap(({ id, isDrawn }, i) =>
      id === shape.id && isDrawn ? [i] : []
    );
  const plates = (of: Scene) =>
    partsOf(of).flatMap(({ id }, i) => (id === 'plate' ? [i] : []));
  const [shaft, ...more] = shafts(scene);
  expect(more).toEqual([]);
  const [, low, street] = plates(scene);
  expect(shaft).toBeGreaterThan(low);
  expect(shaft).toBeLessThan(street);
  const drawn = drawnOf(scene);
  expectNumbers(drawn);
  const corner = frame.project({ x: -5, y: -3, z: heights[0] });
  const nearest = drawn[shaft].points.map(({ x, y }) =>
    Math.hypot(x - corner.x, y - corner.y)
  );
  expect(Math.min(...nearest)).toBeLessThan(0.1);
  const focused = draw(on(shape), shape);
  expect(Math.min(...shafts(focused))).toBeGreaterThan(
    Math.max(...plates(focused))
  );
});

test('the smaller shape is over the larger one it is in', () => {
  const { hits } = on(
    platform([0], 5, 'stairs'),
    platform([0], 40),
    platform([0], 9, 'building')
  ).plates[0];
  expect(hits.map(({ thing }) => thing.id)).toEqual([
    'way/40',
    'way/9',
    'way/5',
  ]);
});

const draw = (
  shapes: ReturnType<typeof on> | null,
  shape: StationShape | null = null
) =>
  layersScene(
    graph,
    layout,
    shape ? { type: 'shape', id: shape.id } : { type: 'station' },
    {
      width: 800,
      height: 600,
      top: 0,
      orbit: null,
      gap: 1,
      look: WHOLE,
      shapes,
      shape,
    }
  );

test('a focused shape is marked on its plates and in what the pane moves to', () => {
  const shape = platform([-1, 0], 9);
  const scene = draw(on(platform([0]), shape), shape);
  const marked = partsOf(scene).filter(({ isMarked }) => isMarked);
  expect(marked.map(({ id }) => id)).toEqual(['way/9', 'way/9']);
  expectNumbers(drawnOf(scene));
  // Without a node within it the shape alone is the focus.
  expect(scene.focus).not.toBeNull();
  expect(scene.anchor).not.toBeNull();
  const still = partsOf(draw(on(platform([0]))));
  expect(still.some(({ isMarked }) => isMarked)).toBe(false);
});

test('a focused flight stands above the plates and is what the pane moves to', () => {
  const { shapes } = steps([-1, 0], 'up');
  const flight = shapes[0];
  const other = { ...flight, id: 'way/2' };
  const scene = draw(on(platform([0]), flight, other), flight);
  const { focus, pose } = scene;
  const parts = partsOf(scene);
  expect(
    parts.flatMap(({ id, isMarked }) =>
      ['way/1', 'way/2'].includes(id) ? [[id, isMarked]] : []
    )
  ).toEqual([
    ['way/2', false],
    ['way/1', true],
  ]);
  const ids = parts.map(({ id }) => id);
  expect(ids.lastIndexOf('way/1')).toBeGreaterThan(ids.lastIndexOf('plate'));
  // The station turns around it.
  const { x: left, y: top, w, h } = focus!;
  const middle = pose!.frame.project(pose!.focus!);
  expect(middle.x).toBeGreaterThanOrEqual(left);
  expect(middle.x).toBeLessThanOrEqual(left + w);
  expect(middle.y).toBeGreaterThanOrEqual(top);
  expect(middle.y).toBeLessThanOrEqual(top + h);
});

test('what the pointer finds of a shape turns with its drawing', () => {
  const { pose } = draw(on(platform([0])));
  const look = { zoom: 2, x: -300, y: -200 };
  for (const yaw of [0, 1, 3]) {
    const frame = pose!.seenFrom({ yaw, pitch: 0.6 }, look.zoom);
    const seen = sightOf(frame, look);
    const found = (x: number, y: number) =>
      pieceAt(pose!.pieces(frame), seen.at({ x, y, z: pose!.heights[0] }), seen)
        ?.thing.id;
    expect(found(30, 1)).toBe('way/40');
    expect(found(30, 12)).not.toBe('way/40');
  }
});

test.each([
  ['platform', { railway: 'platform' }, 'area'],
  ['platform', { public_transport: 'platform', indoor: 'room' }, 'area'],
  ['platform', { railway: 'platform_edge' }, 'line'],
  ['stairs', { highway: 'steps', conveying: 'forward' }, 'line'],
  ['stairs', { indoor: 'room', stairs: 'yes', conveying: 'no' }, 'area'],
  ['elevator', { highway: 'elevator', indoor: 'yes' }, 'point'],
  ['entrance', { railway: 'subway_entrance' }, 'point'],
  ['corridor', { highway: 'footway', indoor: 'yes' }, 'line'],
  ['wall', { indoor: 'wall' }, 'line'],
  ['room', { indoor: 'room' }, 'area'],
  ['area', { indoor: 'level' }, 'area'],
  ['building', { building: 'train_station', indoor: 'no' }, 'area'],
  [null, { 'building:part': 'yes' }, 'area'],
] as const)('%s is what %o is drawn as', (kind, tags, form) => {
  expect(kindOf(tags, form)).toBe(kind);
});
