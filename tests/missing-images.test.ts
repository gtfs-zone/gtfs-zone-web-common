/**
 * Holds the invariant of the shared missing image resolver: every prefix keeps
 * its drawer although the map takes one resolver. Documented in
 * src/map/missing-images.ts.
 */
import { it } from 'vitest';
import assert from 'node:assert/strict';
import type { Map as MapLibreMap } from 'maplibre-gl';

import { clearDrawnImages, drawMissingImages } from '../src/map/missing-images';

it('serves each prefix from its own drawer and clears by prefix', () => {
  const images = new Set<string>();
  const resolvers: Array<(id: string) => void> = [];
  const map = {
    setMissingStyleImageResolver: (fn: (id: string) => void) =>
      resolvers.push(fn),
    hasImage: (id: string) => images.has(id),
    addImage: (id: string) => images.add(id),
    removeImage: (id: string) => images.delete(id),
    listImages: () => [...images],
  } as unknown as MapLibreMap;
  const data = {} as ImageData;
  drawMissingImages(map, 'a|', () => ({ data, pixelRatio: 1 }));
  drawMissingImages(map, 'b|', (id) =>
    id === 'b|none' ? null : { data, pixelRatio: 1 }
  );
  assert.equal(resolvers.length, 1);
  for (const id of ['a|1', 'b|1', 'b|none', 'c|1']) {
    resolvers[0](id);
  }
  assert.deepEqual([...images], ['a|1', 'b|1']);
  clearDrawnImages(map, ['a|']);
  assert.deepEqual([...images], ['b|1']);
});
