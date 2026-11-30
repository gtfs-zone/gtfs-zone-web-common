/**
 * Vehicle marker sizes by zoom and crowding, as plain numbers. The layer
 * manager turns them into zoom stops.
 *
 * Crowding is measured as a ground spacing (`world`, in zoom-0 pixels), not a
 * screen spacing, so the shrink it causes can be evaluated at any zoom: the
 * on-screen spacing at zoom z is world * 2^z. Baking that into the zoom stops
 * lets MapLibre resize vehicles during a zoom instead of after it.
 *
 * Pure: no map handle, no DOM. The same math as gtfs-zone-timetable-sites'
 * `map.js`.
 */

export type VehicleSizeKind = 'casing' | 'arrow' | 'halo' | 'hit';

/**
 * Vehicle sizes as [zoom, value, ...] stops: `full` where vehicles are spread
 * out, and the `floor` a crowd never shrinks them below. The casing is the
 * dot's outer edge, both rings included.
 */
export const VEHICLE_SIZE: Record<
  VehicleSizeKind,
  { full: number[]; floor: number[] }
> = {
  casing: {
    full: [8, 7, 14, 9.5, 18, 13],
    floor: [10, 4.25, 12, 5.05, 15, 7.5, 18, 12],
  },
  arrow: {
    full: [8, 0.6, 14, 0.85, 18, 1.15],
    floor: [10, 0.3, 12, 0.36, 15, 0.6, 18, 1],
  },
  halo: {
    full: [8, 11, 14, 17, 18, 23],
    floor: [10, 9, 12, 10, 15, 13, 18, 20],
  },
  hit: { full: [8, 12, 14, 15, 18, 20], floor: [10, 10, 15, 14, 18, 20] },
};

/** Zoom step between generated stops, fine enough to follow 2^z. */
const ZOOM_STEP = 0.5;

/**
 * Every zoom a vehicle size expression has a stop at: each table stop, plus
 * one every ZOOM_STEP across the table's range so the crowd scale's
 * exponential curve stays close to linear between stops.
 */
export const VEHICLE_ZOOMS: number[] = (() => {
  const tableZooms = Object.values(VEHICLE_SIZE).flatMap(({ full, floor }) =>
    [...full, ...floor].filter((_, i) => i % 2 === 0)
  );
  const min = Math.min(...tableZooms);
  const max = Math.max(...tableZooms);
  const steps: number[] = [];
  for (let z = min; z <= max; z += ZOOM_STEP) {
    steps.push(z);
  }
  return [...new Set([...tableZooms, ...steps])].sort((a, b) => a - b);
})();

/** The value of [zoom, value, ...] stops at zoom z, linear between stops. */
export function stopAt(stops: number[], z: number): number {
  if (z <= stops[0]) {
    return stops[1];
  }
  for (let i = 2; i < stops.length; i += 2) {
    if (z <= stops[i]) {
      return (
        stops[i - 1] +
        ((stops[i + 1] - stops[i - 1]) * (z - stops[i - 2])) /
          (stops[i] - stops[i - 2])
      );
    }
  }
  return stops[stops.length - 1];
}

/** Diameter in pixels of a full-size vehicle hit area at zoom z. */
export function hitDiameter(z: number): number {
  return 2 * stopAt(VEHICLE_SIZE.hit.full, z);
}

/**
 * How far to shrink vehicles at zoom z: their on-screen spacing there over
 * the full hit diameter, at most 1. `world` is Infinity when nothing crowds.
 */
export function scaleAt(world: number, z: number): number {
  return Math.min(1, (world * 2 ** z) / hitDiameter(z));
}

/** A vehicle size at zoom z: the full size times the crowd scale, never below the floor. */
export function sizeAt(
  kind: VehicleSizeKind,
  world: number,
  z: number
): number {
  const { full, floor } = VEHICLE_SIZE[kind];
  return Math.max(stopAt(floor, z), stopAt(full, z) * scaleAt(world, z));
}

/**
 * Width in zoom-0 pixels of a crowd grid cell measured at zoom z: the full hit
 * diameter at the nearest whole zoom. Snapping to whole zooms keeps the grid,
 * and so the measured crowd, the same across a zoom within one level.
 */
export function crowdCell(z: number): number {
  const zr = Math.round(z);
  return hitDiameter(zr) / 2 ** zr;
}

/** A lng/lat in zoom-0 pixels of a 512-pixel Web Mercator world. */
export function worldPoint(lng: number, lat: number): [number, number] {
  const sin = Math.sin((lat * Math.PI) / 180);
  return [
    ((lng + 180) / 360) * 512,
    (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 512,
  ];
}

/**
 * Ground spacing between vehicles from the on-screen spacing measured at zoom
 * z0: the inverse of the world * 2^z in `scaleAt`.
 */
export function worldSpacing(spacingPx: number, z0: number): number {
  return spacingPx / 2 ** z0;
}

/** The whole zooms crowding is measured at, across the size tables' range. */
export const CROWD_LEVELS: number[] = VEHICLE_ZOOMS.filter(Number.isInteger);

/** The view as a centre and half-extents in zoom-0 pixels. */
export interface WorldView {
  x: number;
  y: number;
  halfW: number;
  halfH: number;
}

/**
 * Ground spacing between vehicles at each of CROWD_LEVELS: sqrt(area / count)
 * over the area they occupy, the `crowdCell` grid cells holding a vehicle, so
 * empty parts of the view do not count. Each level counts the vehicles in the
 * view as it would be at that zoom, `view` (seen at zoom z) scaled about its
 * centre, so a zoom lands on the spacing it was drawn with. Infinity at a level
 * with no vehicle in view. `points` are in zoom-0 pixels.
 */
export function crowdLevels(
  points: [number, number][],
  view: WorldView,
  z: number
): number[] {
  return CROWD_LEVELS.map((level) => {
    const k = 2 ** (z - level);
    const halfW = view.halfW * k;
    const halfH = view.halfH * k;
    const d = crowdCell(level);
    const cells = new Set<string>();
    let n = 0;
    for (const [x, y] of points) {
      if (Math.abs(x - view.x) > halfW || Math.abs(y - view.y) > halfH) {
        continue;
      }
      cells.add(`${Math.floor(x / d)},${Math.floor(y / d)}`);
      n++;
    }
    return n ? d * Math.sqrt(cells.size / n) : Infinity;
  });
}

/** The spacing from `crowdLevels` to size by at zoom z: the nearest level's. */
export function crowdAt(levels: number[], z: number): number {
  const i = Math.round(z) - CROWD_LEVELS[0];
  return levels[Math.max(0, Math.min(levels.length - 1, i))];
}
