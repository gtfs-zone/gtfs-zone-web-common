/**
 * The graph leaves no node out: each is named, or counted in the box it is in.
 * A box names the focus and what connects to it, or all once it is opened.
 */

import { expect, test } from 'vitest';
import { graphScene } from '../src/gtfs/station/diagram-graph';
import { layersScene } from '../src/gtfs/station/diagram-layers';
import { layoutStation } from '../src/gtfs/station/diagram-layout';
import { legendEntries } from '../src/gtfs/station/diagram-legend';
import {
  isInView,
  Press,
  startLook,
  wholeLook,
} from '../src/gtfs/station/diagram-look';
import { ownName } from '../src/gtfs/station/diagram-svg';
import type { StationFocus } from '../src/gtfs/station/spotlight';
import type { StopRow } from '../src/gtfs/station/station-rows';
import { buildGraph } from '../src/gtfs/station/station-graph';
import { stationOf } from './station-fixture';

const LONG =
  'Bottom of elevator between Government Center & North center platform and passageway to Copley & West';

const palette = {
  surface: '#fff',
  ground: '#eee',
  text: '#000',
  accent: '#00f',
  onAccent: '#fff',
};
const pane = { width: 390, height: 500, top: 100 };

const stop = (stop_id: string, stop_name: string, level_id = 'low') =>
  ({
    stop_id,
    stop_name,
    level_id,
    location_type: '3',
    parent_station: 'S',
    stop_lat: '52',
    stop_lon: '13',
  }) as StopRow;

const way = (from: string, to: string, pathway_mode = '1') => ({
  pathway_id: `${from}-${to}`,
  from_stop_id: from,
  to_stop_id: to,
  pathway_mode,
  is_bidirectional: '1',
});

/** A hall joined to `size` nodes on its level, one of them to the street. */
function hallOf(size: number) {
  const spokes = Array.from({ length: size }, (_, i) => `n${i}`);
  const graph = buildGraph(
    stationOf({
      stops: [
        { ...stop('S', 'Porter', ''), location_type: '1' },
        stop('hall', 'Hall'),
        ...spokes.map((id) => stop(id, id === 'n0' ? LONG : `Node ${id}`)),
        stop('door', 'Door', 'street'),
      ],
      levels: [
        { level_id: 'low', level_index: '-1', level_name: 'Lobby' },
        { level_id: 'street', level_index: '0', level_name: 'Street' },
      ],
      pathways: [
        ...spokes.map((id) => way('hall', id)),
        way('n0', 'door', '2'),
      ],
    })
  );
  return { graph, layout: layoutStation(graph) };
}

const namesIn = (markup: string) =>
  new Set([...markup.matchAll(/data-node="([^"]*)"/g)].map(([, id]) => id));
const moreIn = (markup: string) =>
  [...markup.matchAll(/>\+(\d+) more</g)].map(([, count]) => Number(count));

const STATES: StationFocus[] = [
  { type: 'station' },
  { type: 'level', id: 'low' },
  { type: 'node', id: 'n0' },
  { type: 'node', id: 'hall' },
  { type: 'node', id: 'door' },
  { type: 'pathway', id: 'n0-door' },
];

test.each(STATES)('every node is named or counted: %j', (state) => {
  const { graph, layout } = hallOf(90);
  const [lead] = layout.groups
    .filter(({ nodes }) => nodes.length > 1)
    .map((group) => group.lead.id);
  for (const expanded of [new Set<string>(), new Set([lead])]) {
    const { markup } = graphScene(graph, layout, state, {
      ...pane,
      palette,
      expanded,
    });
    const named = namesIn(markup);
    const missing = layout.nodes.size - named.size;
    expect(markup).toContain('>91 nodes<');
    if (expanded.size) {
      expect(missing).toBe(0);
    }
    // A closed box says how many it holds, an open one what it leaves out.
    const closed = missing === 91;
    expect(moreIn(markup)).toEqual(missing && !closed ? [missing] : []);
  }
});

test('a box names the focus and what connects to it, however many', () => {
  const { graph, layout } = hallOf(90);
  const drawn = (stop_id: string) =>
    namesIn(
      graphScene(
        graph,
        layout,
        { type: 'node', id: stop_id },
        { ...pane, palette, expanded: new Set() }
      ).markup
    );
  expect(drawn('n0')).toEqual(new Set(['n0', 'hall', 'door']));
  expect(drawn('hall').size).toBe(92);
});

test('a long name is complete in both drawings', () => {
  const { graph, layout } = hallOf(3);
  const state: StationFocus = { type: 'node', id: 'n0' };
  const scenes = [
    graphScene(graph, layout, state, {
      ...pane,
      palette,
      expanded: new Set(),
    }),
    layersScene(graph, layout, state, {
      ...pane,
      palette,
      orbit: null,
      gap: 1,
      zoom: 1,
      shapes: null,
    }),
  ];
  for (const { markup } of scenes) {
    const texts = [...markup.matchAll(/<text[^>]*>(.*?)<\/text>/g)].map(
      ([, spans]) =>
        [...spans.matchAll(/<tspan[^>]*>([^<]*)/g)].map(([, s]) => s).join(' ')
    );
    expect(texts).toContain(LONG.replaceAll('&', '&amp;'));
  }
});

test('the station is left out of a name only where that is clear', () => {
  const names = [
    'Porter - Red Line',
    'Porter Square',
    'Porter & North',
    'Porter - Lobby',
    'Lobby',
  ];
  const graph = buildGraph(
    stationOf({
      stops: [
        { ...stop('S', 'Porter', ''), location_type: '1' },
        ...names.map((name) => stop(name, name)),
      ],
      pathways: [],
    })
  );
  const { nodes } = layoutStation(graph);
  expect(names.map((id) => ownName(graph, nodes.get(id)!))).toEqual([
    'Red Line',
    'Porter Square',
    'Porter & North',
    'Porter - Lobby',
    'Lobby',
  ]);
});

test('the legend has what the station has', () => {
  const { layout } = hallOf(2);
  expect(legendEntries(layout, 'layers')).toEqual({
    types: [3],
    estimated: false,
    modes: ['1', '2'],
  });
});

test('a drawing larger than the pane starts at the focus, at full size', () => {
  const { graph, layout } = hallOf(90);
  const scene = graphScene(
    graph,
    layout,
    { type: 'node', id: 'hall' },
    { ...pane, palette, expanded: new Set() }
  );
  const look = startLook(scene, pane);
  expect(look.zoom).toBe(1);
  expect(isInView(scene.anchor!, look, pane)).toBe(true);
  expect(isInView(scene.bounds, look, pane)).toBe(false);
  expect(isInView(scene.bounds, wholeLook(scene.bounds, pane), pane)).toBe(
    true
  );
});

test('the end of a drag is not a click', () => {
  const press = new Press();
  press.down({ x: 10, y: 10 });
  expect(press.move({ x: 12, y: 11 })).toBe(false);
  press.move({ x: 60, y: 10 });
  // Back where it began: it is still a drag.
  press.move({ x: 10, y: 10 });
  expect(press.dragged).toBe(true);
  press.down({ x: 10, y: 10 });
  expect(press.dragged).toBe(false);
});
