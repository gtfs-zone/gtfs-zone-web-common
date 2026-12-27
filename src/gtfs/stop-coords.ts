/**
 * Stop coordinate resolution: where to draw a stop, the same on the map and in
 * the station diagram.
 *
 * Most stops have their own stop_lat/stop_lon and that's the answer. But per
 * GTFS spec, generic nodes (location_type=3) and boarding areas (location_type=4)
 * may omit coords and inherit position from their parent station. Even types
 * 0/2 sometimes ship with empty coords in real-world feeds. Those are laid out
 * between what their pathways lead to, each at a place of its own
 * (`unplaced-stops.ts`). Without an ancestor that has coords there is no place.
 */

import { placeLoose, type LoosePlace } from './unplaced-stops';

/** The stops.txt columns placement reads. Raw CSV strings or parsed values. */
export interface CoordStop {
  stop_id?: unknown;
  stop_lat?: unknown;
  stop_lon?: unknown;
  parent_station?: unknown;
}

/** The pathways.txt columns placement reads. */
export interface PathwayEdge {
  from_stop_id?: unknown;
  to_stop_id?: unknown;
  pathway_mode?: unknown;
}

const MAX_PARENT_HOPS = 5;
/** An absent or unknown mode is drawn as one. */
const isWalkway = (mode: unknown): boolean => (Number(mode) || 1) === 1;
const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LNG_EQUATOR = 111320;

/**
 * True iff the stop has finite numeric coords. Filters out '', null, undefined,
 * NaN, and non-numeric strings.
 */
export function hasValidCoords(stop: CoordStop): boolean {
  const lat =
    typeof stop.stop_lat === 'number' ? stop.stop_lat : Number(stop.stop_lat);
  const lon =
    typeof stop.stop_lon === 'number' ? stop.stop_lon : Number(stop.stop_lon);
  if (
    stop.stop_lat === '' ||
    stop.stop_lat === null ||
    stop.stop_lat === undefined
  ) {
    return false;
  }
  if (
    stop.stop_lon === '' ||
    stop.stop_lon === null ||
    stop.stop_lon === undefined
  ) {
    return false;
  }
  return Number.isFinite(lat) && Number.isFinite(lon);
}

/**
 * Build a resolver that maps a stop_id to its visual [lon, lat]. Give it every
 * stop, to walk parent_station chains, and every pathway. Null for a stop without
 * coords of its own and without an ancestor that has some.
 */
export function buildStopCoordResolver(
  stops: readonly CoordStop[],
  pathways: readonly PathwayEdge[] = []
): (stop_id: string) => [number, number] | null {
  const byId = new Map<string, CoordStop>();
  for (const stop of stops) {
    byId.set(String(stop.stop_id), stop);
  }
  const parentOf = ({ parent_station }: CoordStop): CoordStop | undefined =>
    parent_station ? byId.get(String(parent_station)) : undefined;

  /** The farthest ancestor that has coords, which is the station. */
  const anchorOf = (stop: CoordStop): string | null => {
    let anchor: CoordStop | null = null;
    let current = parentOf(stop);
    for (let hop = 0; current && hop < MAX_PARENT_HOPS; hop++) {
      if (hasValidCoords(current)) {
        anchor = current;
      }
      current = parentOf(current);
    }
    return anchor && String(anchor.stop_id);
  };

  /** By station, everything in it; only of those with a stop without coords. */
  const inside = new Map<string, Set<string>>();
  const anchors = new Map<string, string>();
  for (const [id, stop] of byId) {
    const anchor = anchorOf(stop);
    if (anchor !== null && anchor !== id) {
      anchors.set(id, anchor);
      if (!hasValidCoords(stop)) {
        inside.set(anchor, new Set([anchor]));
      }
    }
  }
  type Edges = Map<string, Array<[string, string]>>;
  const edges: Edges = new Map();
  const marked: Edges = new Map();
  const join = (from: string, to: string, among: Edges) => {
    const anchor = anchors.get(from) ?? from;
    if (inside.has(anchor) && (anchors.get(to) ?? to) === anchor) {
      const own = among.get(anchor) ?? [];
      own.push([from, to]);
      among.set(anchor, own);
    }
  };
  const joined = new Set<string>();
  for (const { from_stop_id, to_stop_id, pathway_mode } of pathways) {
    const [from, to] = [String(from_stop_id), String(to_stop_id)];
    if (from !== to) {
      join(from, to, edges);
      if (!isWalkway(pathway_mode)) {
        join(from, to, marked);
      }
      joined.add(from).add(to);
    }
  }
  for (const [id, anchor] of anchors) {
    inside.get(anchor)?.add(id);
    const parent = String(byId.get(id)!.parent_station);
    if (!joined.has(id) && parent !== anchor) {
      // A boarding area without a pathway is at its platform.
      join(id, parent, edges);
    }
  }

  const laidOut = new Map<string, [number, number]>();
  for (const [anchor, ids] of inside) {
    const { stop_lon, stop_lat } = byId.get(anchor)!;
    const [lon, lat] = [Number(stop_lon), Number(stop_lat)];
    const perLon =
      METERS_PER_DEG_LNG_EQUATOR * Math.cos((lat * Math.PI) / 180) || 1;
    const places = [...ids].map((id): LoosePlace => {
      const stop = byId.get(id)!;
      return hasValidCoords(stop)
        ? {
            id,
            x: (Number(stop.stop_lon) - lon) * perLon,
            y: (Number(stop.stop_lat) - lat) * METERS_PER_DEG_LAT,
            isLoose: false,
          }
        : { id, x: 0, y: 0, isLoose: true };
    });
    placeLoose(places, edges.get(anchor) ?? [], marked.get(anchor));
    for (const { id, x, y, isLoose } of places) {
      if (isLoose) {
        laidOut.set(id, [lon + x / perLon, lat + y / METERS_PER_DEG_LAT]);
      }
    }
  }

  return (stop_id) => {
    const stop = byId.get(String(stop_id));
    return stop && hasValidCoords(stop)
      ? [Number(stop.stop_lon), Number(stop.stop_lat)]
      : (laidOut.get(String(stop_id)) ?? null);
  };
}
