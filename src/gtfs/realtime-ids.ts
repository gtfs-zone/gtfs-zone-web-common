/**
 * The route and stop ids the realtime data names, so a route or stop page can
 * open for an id the schedule lacks (or with no schedule loaded at all).
 */

import type { FeedSession } from './feed-session';

/** The session collections the ids come from. */
export type RealtimeIdSource = Pick<
  FeedSession,
  'vehicles' | 'tripUpdates' | 'alerts' | 'rtStops'
>;

export interface RealtimeIds {
  routes: ReadonlySet<string>;
  stops: ReadonlySet<string>;
}

interface Cached {
  vehicles: RealtimeIdSource['vehicles'];
  tripUpdates: RealtimeIdSource['tripUpdates'];
  alerts: RealtimeIdSource['alerts'];
  rtStops: RealtimeIdSource['rtStops'];
  ids: RealtimeIds;
}

/** Last result per source, reused while its collections are unchanged. */
const cache = new WeakMap<RealtimeIdSource, Cached>();

/**
 * Route ids from vehicles, trip updates and alert selectors; stop ids from
 * vehicles, stop time updates (assigned stops included), alert selectors and
 * `Stop` entities. The session replaces its collections rather than mutating
 * them, so the result is cached until one of them changes.
 */
export function realtimeIds(src: RealtimeIdSource): RealtimeIds {
  const hit = cache.get(src);
  if (
    hit &&
    hit.vehicles === src.vehicles &&
    hit.tripUpdates === src.tripUpdates &&
    hit.alerts === src.alerts &&
    hit.rtStops === src.rtStops
  ) {
    return hit.ids;
  }

  const routes = new Set<string>();
  const stops = new Set<string>();
  const add = (set: Set<string>, id: string | null | undefined) => {
    if (id) {
      set.add(id);
    }
  };

  for (const v of src.vehicles.values()) {
    add(routes, v.routeId);
    add(stops, v.stopId);
  }
  for (const { update } of src.tripUpdates) {
    add(routes, update.trip?.routeId);
    for (const stu of update.stopTimeUpdate ?? []) {
      add(stops, stu.stopId);
      add(stops, stu.stopTimeProperties?.assignedStopId?.trim());
    }
  }
  for (const record of src.alerts.values()) {
    for (const e of record.alert.informedEntity ?? []) {
      add(routes, e.routeId);
      add(routes, e.trip?.routeId);
      add(stops, e.stopId);
    }
  }
  for (const id of src.rtStops.keys()) {
    stops.add(id);
  }

  const ids = { routes, stops };
  cache.set(src, {
    vehicles: src.vehicles,
    tripUpdates: src.tripUpdates,
    alerts: src.alerts,
    rtStops: src.rtStops,
    ids,
  });
  return ids;
}
