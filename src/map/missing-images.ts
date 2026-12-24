/**
 * Style images drawn when a layer first asks for them. MapLibre allows one
 * missing image resolver per map, so everything that draws its images on
 * demand registers a prefix here. A `styleimagemissing` listener is no
 * substitute: it cannot supply an image for the request that fired it.
 */

import type { Map as MapLibreMap } from 'maplibre-gl';

export interface DrawnImage {
  data: ImageData;
  pixelRatio: number;
}

/** The image of an id that starts with the prefix, or null to leave it out. */
export type ImageDrawer = (id: string) => DrawnImage | null;

const drawers = new WeakMap<MapLibreMap, Map<string, ImageDrawer>>();

/** Draw the images whose id starts with `prefix`, replacing its last drawer. */
export function drawMissingImages(
  map: MapLibreMap,
  prefix: string,
  draw: ImageDrawer
): void {
  const known = drawers.get(map);
  if (known) {
    known.set(prefix, draw);
    return;
  }
  const byPrefix = new Map([[prefix, draw]]);
  drawers.set(map, byPrefix);
  map.setMissingStyleImageResolver((id) => {
    if (map.hasImage(id)) {
      return;
    }
    for (const [start, drawer] of byPrefix) {
      if (id.startsWith(start)) {
        const image = drawer(id);
        if (image) {
          map.addImage(id, image.data, { pixelRatio: image.pixelRatio });
        }
        return;
      }
    }
  });
}

/** Drop the drawn images whose id starts with one of `prefixes`. */
export function clearDrawnImages(map: MapLibreMap, prefixes: string[]): void {
  // `listImages` shares its array, and removing an image replaces it.
  for (const id of [...map.listImages()]) {
    if (prefixes.some((prefix) => id.startsWith(prefix))) {
      map.removeImage(id);
    }
  }
}
