/**
 * A view lights the focus and what it is directly joined to, nothing more, and
 * dims nothing where the focus would be left alone.
 */

import { expect, test } from 'vitest';
import { buildGraph } from '../src/gtfs/station/station-graph';
import { focusedShape, spotlightOf } from '../src/gtfs/station/spotlight';
import { readShapes } from '../src/gtfs/station/station-shapes';
import { DEEP } from './station-fixture';

const graph = buildGraph(DEEP);

test('a station dims nothing', () => {
  expect(spotlightOf(graph, { type: 'station' })).toEqual({
    node: 'deep',
    pathway: null,
    shape: null,
    lit: null,
  });
});

test('a node lights its neighbours and the pathways to them', () => {
  expect(spotlightOf(graph, { type: 'node', id: 'deep-hall' })).toEqual({
    node: 'deep-hall',
    pathway: null,
    shape: null,
    lit: {
      nodes: new Set([
        'deep-hall',
        'deep-entrance',
        'deep-mezzanine',
        'deep-blue',
      ]),
      pathways: new Set(['deep-p1', 'deep-p2', 'deep-p6']),
    },
  });
});

test('either row of a pair lights both of them', () => {
  const pathways = [
    { pathway_id: 'there', from_stop_id: 'deep-hall', to_stop_id: 'deep-red' },
    { pathway_id: 'back', from_stop_id: 'deep-red', to_stop_id: 'deep-hall' },
  ];
  const paired = buildGraph({ ...DEEP, pathways });
  expect(spotlightOf(paired, { type: 'pathway', id: 'back' })).toEqual({
    node: null,
    pathway: 'back',
    shape: null,
    lit: {
      nodes: new Set(['deep-hall', 'deep-red']),
      pathways: new Set(['there', 'back']),
    },
  });
});

test('what touches nothing dims nothing', () => {
  const alone = buildGraph({
    ...DEEP,
    pathways: [
      {
        pathway_id: 'p',
        from_stop_id: 'deep-hall',
        to_stop_id: 'gone',
      },
    ],
  });
  for (const focus of [
    { type: 'node', id: 'deep-red' },
    { type: 'node', id: 'deep-hall' },
    { type: 'node', id: 'deep' },
    { type: 'pathway', id: 'p' },
  ] as const) {
    expect(spotlightOf(alone, focus).lit).toBeNull();
  }
});

test('a platform and its boarding areas touch each other', () => {
  const area = { stop_id: 'area', parent_station: 'deep-red' };
  const other = { stop_id: 'other', parent_station: 'deep-red' };
  const stops = [...DEEP.stops, area, other] as typeof DEEP.stops;
  const areas = buildGraph({ ...DEEP, stops, pathways: [] });
  const lit = (id: string) => spotlightOf(areas, { type: 'node', id }).lit;
  expect(lit('area')!.nodes).toEqual(new Set(['area', 'deep-red']));
  expect(lit('deep-red')!.nodes).toEqual(
    new Set(['deep-red', 'area', 'other'])
  );
});

test('a shape lights the nodes within it, and nothing before it is loaded', () => {
  const [west, south, east, north] = [7.4336, 46.9459, 7.4338, 46.9461];
  const shapes = readShapes([
    {
      id: 'relation/201',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [west, south],
            [east, south],
            [east, north],
            [west, north],
            [west, south],
          ],
        ],
      },
      properties: { tags: { railway: 'platform' }, levels: [-2] },
    },
  ]);
  const focus = { type: 'shape', id: 'relation/201' } as const;
  const shape = focusedShape(focus, shapes);
  expect(spotlightOf(graph, focus, shape)).toEqual({
    node: null,
    pathway: null,
    shape: 'relation/201',
    lit: { nodes: new Set(['deep-red']), pathways: new Set() },
  });
  expect(focusedShape(focus, null)).toBeNull();
  expect(spotlightOf(graph, focus).lit).toBeNull();
});

test('a level lights its nodes and every pathway with an end on it', () => {
  expect(spotlightOf(graph, { type: 'level', id: 'deep-1' }).lit).toEqual({
    nodes: new Set(['deep-mezzanine', 'deep-passage']),
    pathways: new Set(['deep-p2', 'deep-p3', 'deep-p4', 'deep-p5']),
  });
});
