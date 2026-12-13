/**
 * Holds: a map never fits or zooms to a 0,0 point or a box that reaches it.
 * 0,0 points are left out of a box; a box covering 0,0 is not fitted.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import type { Map as MapLibreMap } from 'maplibre-gl';

import {
  extendBBox,
  fittableBounds,
  fittablePoint,
  isNullIsland,
  reachesNullIsland,
  unionBBox,
  type BBox,
} from '../src/util/bbox';
import { RtExtrasLayers } from '../src/map/rt-extras-layers';

describe('null island', () => {
  it('is exactly 0,0', () => {
    assert.equal(isNullIsland(0, 0), true);
    assert.equal(isNullIsland(-0, 0), true);
    assert.equal(isNullIsland(0, 0.0001), false);
    assert.equal(isNullIsland(0, 51.5), false);
  });

  it('drops 0,0 and non-finite points', () => {
    assert.equal(fittablePoint([0, 0]), null);
    assert.equal(fittablePoint([NaN, 1]), null);
    assert.equal(fittablePoint(null), null);
    assert.deepEqual(fittablePoint([0, 51.5]), [0, 51.5]);
  });

  it('leaves 0,0 points out of a box', () => {
    let box: BBox | null = null;
    box = extendBBox(box, 0, 0);
    assert.equal(box, null);
    box = extendBBox(box, 2, 48);
    box = extendBBox(box, 0, 0);
    box = extendBBox(box, NaN, 0);
    box = extendBBox(box, 3, 49);
    assert.deepEqual(box, [2, 48, 3, 49]);
  });

  it('unions boxes, either of which may be null', () => {
    assert.equal(unionBBox(null, null), null);
    assert.deepEqual(unionBBox([1, 2, 3, 4], null), [1, 2, 3, 4]);
    assert.deepEqual(unionBBox([1, 2, 3, 4], [0, 3, 5, 6]), [0, 2, 5, 6]);
  });

  it('refuses a box reaching 0,0, edges included', () => {
    assert.equal(reachesNullIsland([-1, -1, 1, 1]), true);
    assert.equal(reachesNullIsland([0, 0, 1, 1]), true);
    assert.equal(reachesNullIsland([-1, 0, 0, 1]), true);
    assert.equal(reachesNullIsland([0, 1, 2, 3]), false);
    assert.equal(reachesNullIsland([-2, -1, -1, 1]), false);
    assert.equal(fittableBounds([-1, -1, 1, 1]), null);
    assert.equal(fittableBounds([1, 2, NaN, 4]), null);
    assert.equal(fittableBounds(null), null);
    assert.deepEqual(fittableBounds([2, 48, 3, 49]), [
      [2, 48],
      [3, 49],
    ]);
  });
});

describe('RtExtrasLayers.shapeBounds', () => {
  const map = { getSource: () => undefined } as unknown as MapLibreMap;

  function layersWith(coordinates: [number, number][]): RtExtrasLayers {
    const layers = new RtExtrasLayers(map, '#000');
    layers.setData({
      stops: [],
      shapes: [{ id: 's', entityId: 'e', coordinates, raw: null }],
      tripModifications: [],
    });
    return layers;
  }

  it('leaves a 0,0 vertex out of the box', () => {
    const layers = layersWith([
      [2, 48],
      [0, 0],
      [3, 49],
    ]);
    assert.deepEqual(layers.shapeBounds('s'), [
      [2, 48],
      [3, 49],
    ]);
  });

  it('gives no box for a shape only at 0,0 or one spanning it', () => {
    assert.equal(layersWith([[0, 0]]).shapeBounds('s'), null);
    assert.equal(
      layersWith([
        [-1, -1],
        [1, 1],
      ]).shapeBounds('s'),
      null
    );
  });
});
