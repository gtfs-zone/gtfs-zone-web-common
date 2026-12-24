// @vitest-environment happy-dom
/**
 * Holds the invariants of the stop layers on a map: what is selected, spotlit
 * or kept outlives a basemap change, only what changed is sent to MapLibre, and
 * a hover never makes it lay tiles out again. Documented in
 * src/map/stop-marker-layers.ts.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import type { LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';

import { StopMarkerLayers } from '../src/map/stop-marker-layers';

function fakeMap() {
  const layers = new Map<string, LayerSpecification>();
  const states = new Map<string, Record<string, boolean>>();
  const calls: string[] = [];
  const map = {
    style: {},
    getSource: () => ({}),
    getLayer: (id: string) => layers.get(id),
    addLayer: (layer: LayerSpecification) => layers.set(layer.id, layer),
    removeLayer: (id: string) => layers.delete(id),
    setMissingStyleImageResolver: () => undefined,
    listImages: () => [],
    removeFeatureState: () => states.clear(),
    setFeatureState: ({ id }: { id: string }, state: object) =>
      states.set(id, { ...states.get(id), ...state }),
    setFilter: (id: string) => calls.push(`filter ${id}`),
    setPaintProperty: (id: string, name: string) =>
      calls.push(`paint ${id} ${name}`),
    setLayoutProperty: (id: string, name: string) =>
      calls.push(`layout ${id} ${name}`),
    setLayerZoomRange: (id: string) => calls.push(`zoom ${id}`),
  };
  const lit = (name: string) =>
    [...states].filter(([, state]) => state[name]).map(([id]) => id);
  return { map: map as unknown as MapLibreMap, layers, calls, lit };
}

describe('StopMarkerLayers', () => {
  it('brings its states back after a basemap change', () => {
    const { map, layers, lit } = fakeMap();
    const stops = new StopMarkerLayers(map, { source: 'stops' });
    stops.setSpotlight(['A', 'B']);
    stops.setFocused('A');
    assert.deepEqual(lit('focused'), []);
    stops.addTo();
    assert.deepEqual(lit('spotlit'), ['A', 'B']);
    layers.clear();
    stops.setKept(['C']);
    stops.addTo();
    assert.deepEqual(lit('focused'), ['A']);
    assert.deepEqual(lit('spotlit'), ['A', 'B']);
    assert.deepEqual(lit('kept'), ['C']);
    stops.setSpotlight(['B']);
    stops.setFocused(null);
    assert.deepEqual(lit('spotlit'), ['B']);
    assert.deepEqual(lit('focused'), []);
  });

  it('sends MapLibre only what changed, and nothing for a hover', () => {
    const { map, calls, lit } = fakeMap();
    const stops = new StopMarkerLayers(map, { source: 'stops' });
    stops.addTo();
    stops.setHovered(['A']);
    stops.refreshTheme();
    stops.setStopCount(5000);
    assert.deepEqual(lit('hovered'), ['A']);
    assert.deepEqual(calls, []);
    stops.setFocused('A');
    assert.deepEqual(calls, [
      'filter stops-focus',
      'filter stops-inner-names',
      'filter stops-names',
      'filter stops-focus-name',
    ]);
    calls.splice(0);
    stops.setSpotlight(['A']);
    assert.ok(calls.length > 0);
    assert.ok(calls.every((call: string) => call.startsWith('paint ')));
    calls.splice(0);
    stops.setSpotlight(['B']);
    assert.deepEqual(calls, []);
  });

  it('keeps two sets of stops on one map apart', () => {
    const { map, layers } = fakeMap();
    new StopMarkerLayers(map, { source: 'all' }).addTo();
    const inside = new StopMarkerLayers(map, {
      source: 'open',
      prefix: 'open',
      fade: 'never',
    });
    const before = layers.size;
    inside.addTo();
    assert.equal(layers.size, before * 2);
    inside.remove();
    assert.equal(layers.size, before);
  });

  it('lets a host put the labels of every set over all markers', () => {
    const { map, layers } = fakeMap();
    const sets = ['all', 'open'].map(
      (prefix) => new StopMarkerLayers(map, { source: prefix, prefix })
    );
    for (const set of sets) {
      set.addMarkers();
    }
    const markers = layers.size;
    sets[0].setFocused('A');
    for (const set of sets) {
      set.addLabels();
    }
    const isLabel = (id: string) => /-(names|focus-name|room)$/.test(id);
    [...layers.keys()].forEach((id, i) =>
      assert.equal(isLabel(id), i >= markers, id)
    );
    assert.match(JSON.stringify(layers.get('all-focus-name')), /"A"/);
  });
});
