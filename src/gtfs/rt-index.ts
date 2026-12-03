/**
 * Lookups over the last realtime poll: trip updates by trip key, predictions
 * by trip and by stop, vehicles by trip, route and stop.
 *
 * Rebuilt whenever any payload array is replaced rather than on a timer, so a
 * page rendered twice between polls does the work once. Every page needs a
 * different slice of the same three payloads, and scanning all trip updates per
 * stop row would be quadratic on the route strip.
 */

import type {
  RtShapeRecord,
  RtStopRecord,
  RtTripModificationsRecord,
  StopTimeUpdate,
  TripUpdate,
  TripUpdateRecord,
  VehiclePosition,
} from './rt-types';
import { presentNumber } from './rt-types';
import type { GTFSScheduled } from './scheduled';
import type { FeedSession } from './feed-session';
import type { ResolvedEvent, ScheduleMatch } from './stop-time-event';
import { matchStopTime, resolveStopTimeUpdate } from './stop-time-event';
import { feedServiceDate } from './feed-time';
import {
  descriptorFields,
  tripLocationFor,
  tripLocationKey,
  tripMatches,
  vehicleTripLocation,
  type TripFields,
  type TripLocation,
} from './tree-location';

/** TripDescriptor.ScheduleRelationship DUPLICATED. */
const DUPLICATED = 6;

/**
 * How much of the descriptor a trip key needs within one poll: the trip and
 * its service day, plus the start time, plus the entity id.
 */
type TripKeyLevel = 'date' | 'time' | 'entity';

/**
 * The trip location a trip update is keyed by, in D1's order: the trip_id
 * (for DUPLICATED, `trip_properties.trip_id`) and start_date; else the route,
 * direction, start_date and start_time. `level` adds the start time and then
 * the entity id, for updates that would otherwise share a key. A DUPLICATED
 * update without `trip_properties.trip_id` always carries its start time,
 * since that is what tells it from the original. Undefined when the
 * descriptor names no trip.
 */
export function tripKeyLocation(
  update: TripUpdate,
  options: { level?: TripKeyLevel; entityId?: string; routeHint?: string } = {}
): TripLocation | undefined {
  const desc = descriptorFields(update.trip);
  let fields: TripFields = desc;
  let alwaysTime = false;
  if (presentNumber(update.trip, 'scheduleRelationship') === DUPLICATED) {
    const props = update.tripProperties;
    fields = {
      ...desc,
      tripId: props?.tripId || desc.tripId,
      startDate: props?.startDate || desc.startDate,
      startTime: props?.startTime || desc.startTime,
    };
    alwaysTime = !props?.tripId;
  }
  const loc = tripLocationFor(fields, options.routeHint);
  if (!loc) {
    return undefined;
  }
  const level = options.level ?? 'date';
  if (loc.trip_id && fields.startTime && (alwaysTime || level !== 'date')) {
    loc.start_time = fields.startTime;
  }
  if (level === 'entity' && options.entityId) {
    loc.entity_id = options.entityId;
  }
  return loc;
}

/** One trip update of the poll, with its key and its predictions. */
export interface TripEntry {
  /** `tripLocationKey(loc)`, or the entity id when the descriptor names no trip. */
  key: string;
  /** The trip page this update is shown on; undefined when it names no trip. */
  loc?: TripLocation;
  entityId: string;
  update: TripUpdate;
  predictions: Prediction[];
}

/** Trip updates in one poll that share a whole trip descriptor. */
export interface TripCollision {
  loc: TripLocation;
  entityIds: string[];
}

/** One prediction, with the trip it came from and its resolved stop. */
export interface Prediction {
  update: TripUpdate;
  /** The keyed trip update this prediction belongs to. */
  entry: TripEntry;
  /** The StopTimeUpdate this prediction was read from, verbatim. */
  stu: StopTimeUpdate;
  /** The descriptor's trip_id, `''` when it names none. */
  trip_id: string;
  /** The scheduled stop. */
  stop_id: string;
  /**
   * `stop_time_properties.assigned_stop_id` when it names another stop: the
   * stop the vehicle calls at instead (a platform change). The prediction is
   * indexed under both stops.
   */
  assignedStopId?: string;
  stop_sequence: number | undefined;
  /** Epoch seconds, when the producer gave an absolute time. */
  arrival?: number;
  departure?: number;
  /** Seconds; positive is late. Arrival delay preferred, else departure. */
  delay?: number;
  /**
   * The best time to sort and display by: departure, else arrival, from
   * `departureEvent`/`arrivalEvent`, so it may be derived from a delay.
   */
  time?: number;
  arrivalEvent: ResolvedEvent;
  departureEvent: ResolvedEvent;
  schedule: ScheduleMatch;
  /** TripDescriptor.schedule_relationship of the enclosing trip update. */
  tripScheduleRelationship?: number;
  /** StopTimeUpdate.schedule_relationship for this stop: SKIPPED, NO_DATA, … */
  scheduleRelationship?: number;
}

/**
 * Where a vehicle's working `stop_sequence` came from.
 *
 * - `reported` — the producer sent `current_stop_sequence`.
 * - `stop_id` — it sent `stop_id` instead, which the spec equally allows. Still
 *   reported data: the feed named the stop, just not its ordinal.
 * - `derived` — it sent neither, and the stop was worked out from the trip's
 *   predictions. This one is an inference and has to be declared.
 */
export type StopSequenceSource = 'reported' | 'stop_id' | 'derived';

export interface VehicleStopSequence {
  sequence: number;
  source: StopSequenceSource;
  /** `stop_id` only: the trip calls at that stop more than once. */
  ambiguous: boolean;
}

/**
 * How the vehicles feed identifies the current stop, counted for the status
 * page. A feed that uses `stop_id` throughout is not defective — but which
 * field it used is a fact about the feed worth stating.
 */
export interface FeedGaps {
  vehicles: number;
  missingStopSequence: number;
  resolvedFromStopId: number;
  stopSequenceDerived: number;
}

/**
 * Feed-wide tally of `schedule_relationship`, counted for the status page. A
 * vehicle and a trip update for the same trip are two separate entities here —
 * kept in separate maps so a row can say which one it is counting rather than
 * implying a trip count.
 */
export interface ScheduleRelationshipCounts {
  /** Vehicles and trip updates whose TripDescriptor carried the field at all. */
  reported: number;
  /** Vehicles' TripDescriptor.schedule_relationship, by value. SCHEDULED included. */
  vehicleTrips: Map<number, number>;
  /** Trip updates' TripDescriptor.schedule_relationship, by value. SCHEDULED included. */
  updateTrips: Map<number, number>;
  /** StopTimeUpdates by relationship: SKIPPED and NO_DATA are the interesting ones. */
  stopTimes: Map<number, number>;
}

/**
 * A prediction this many seconds in the past still counts as the stop the
 * vehicle is working on: `current_stop_sequence` under `STOPPED_AT` names the
 * stop the vehicle is *at*, which a producer may have already timestamped as
 * served. Same grace as `upcomingAtStop`.
 */
const PAST_PREDICTION_GRACE = 60;

export class RtIndex<V extends VehiclePosition = VehiclePosition> {
  /** Every trip update of the poll, in feed order. */
  readonly entries: TripEntry[] = [];
  readonly entryByKey = new Map<string, TripEntry>();
  /**
   * Entries by the trip_id of their key: the schedule side's lookup, where a
   * trip_id may have an update on more than one service day.
   */
  readonly updatesByTripId = new Map<string, TripEntry[]>();
  readonly collisions: TripCollision[] = [];
  readonly predictionsByStop = new Map<string, Prediction[]>();
  /** Vehicles by the key of the trip update they run, else of their own trip. */
  readonly vehiclesByKey = new Map<string, V[]>();
  readonly vehiclesByRoute = new Map<string, V[]>();
  /** Only vehicles reporting `STOPPED_AT` with a resolvable stop. */
  readonly vehiclesAtStop = new Map<string, V[]>();
  readonly gaps: FeedGaps = {
    vehicles: 0,
    missingStopSequence: 0,
    resolvedFromStopId: 0,
    stopSequenceDerived: 0,
  };
  readonly relationships: ScheduleRelationshipCounts = {
    reported: 0,
    vehicleTrips: new Map(),
    updateTrips: new Map(),
    stopTimes: new Map(),
  };

  /** The session's experimental `Stop` entities, by `stop_id`. */
  readonly rtStops: ReadonlyMap<string, RtStopRecord>;
  /** The session's experimental `Shape` entities, by `shape_id`. */
  readonly rtShapes: ReadonlyMap<string, RtShapeRecord>;
  /** The session's experimental `TripModifications` entities, by entity id. */
  readonly tripModifications: ReadonlyMap<string, RtTripModificationsRecord>;

  /** Derivation is per trip update, and several vehicles can share one. */
  private readonly derivedByKey = new Map<string, number | undefined>();
  private readonly entryByVehicle = new Map<string, TripEntry>();
  private readonly feed: GTFSScheduled | null;
  private readonly nowSeconds: number;

  constructor(session: FeedSession<V>, nowSeconds = Date.now() / 1000) {
    const feed = session.scheduledFeed;
    this.feed = feed;
    this.nowSeconds = nowSeconds;
    this.rtStops = session.rtStops;
    this.rtShapes = session.rtShapes;
    this.tripModifications = session.tripModifications;

    this.keyUpdates(session.tripUpdates, feed);
    for (const entry of this.entries) {
      this.ingestUpdate(entry, feed);
    }
    for (const vehicle of session.vehicles.values()) {
      this.ingestVehicle(vehicle, feed);
    }

    for (const list of this.predictionsByStop.values()) {
      list.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
    }
  }

  /**
   * Give each update the shortest key that is unique in the poll: trip and
   * day, then with the start time (frequency trips), then with the entity id
   * (a descriptor collision, reported in `collisions`).
   */
  private keyUpdates(
    records: readonly TripUpdateRecord[],
    feed: GTFSScheduled | null
  ): void {
    const levels = records.map((): TripKeyLevel => 'date');
    const locate = (i: number): TripLocation | undefined => {
      const { update, entityId } = records[i];
      const tripId = update.trip?.tripId;
      return tripKeyLocation(update, {
        level: levels[i],
        entityId,
        routeHint: tripId ? feed?.trips.get(tripId)?.route_id : undefined,
      });
    };
    const shared = (): number[][] => {
      const groups = new Map<string, number[]>();
      records.forEach((_, i) => {
        const loc = locate(i);
        if (loc) {
          push(groups, tripLocationKey(loc), i);
        }
      });
      return [...groups.values()].filter((g) => g.length > 1);
    };

    for (const group of shared()) {
      for (const i of group) {
        levels[i] = 'time';
      }
    }
    for (const group of shared()) {
      this.collisions.push({
        loc: locate(group[0])!,
        entityIds: group.map((i) => records[i].entityId),
      });
      for (const i of group) {
        levels[i] = 'entity';
      }
    }

    records.forEach(({ update, entityId }, i) => {
      const loc = locate(i);
      const entry: TripEntry = {
        key: loc ? tripLocationKey(loc) : JSON.stringify(['entity', entityId]),
        loc,
        entityId,
        update,
        predictions: [],
      };
      this.entries.push(entry);
      this.entryByKey.set(entry.key, entry);
      if (loc?.trip_id) {
        push(this.updatesByTripId, loc.trip_id, entry);
      }
    });
  }

  private ingestUpdate(entry: TripEntry, feed: GTFSScheduled | null): void {
    const update = entry.update;
    const tripId = update.trip?.tripId ?? '';
    const times = tripId ? feed?.stopTimesByTrip.get(tripId) : undefined;
    const predictions = entry.predictions;
    const tripRelationship = presentNumber(update.trip, 'scheduleRelationship');
    if (tripRelationship !== undefined) {
      this.relationships.reported++;
      bump(this.relationships.updateTrips, tripRelationship);
    }

    for (const stu of update.stopTimeUpdate ?? []) {
      // Producers may give `stop_id`, `stop_sequence`, or both. When only the
      // sequence is given the stop has to come from the scheduled trip, which is
      // also the only way to place the prediction on the strip. An absent
      // `stop_id` decodes as the prototype's '', so `||`, not `??`.
      const sequence = presentNumber(stu, 'stopSequence');
      const stopId =
        stu.stopId ||
        (sequence !== undefined
          ? times?.find((t) => t.stop_sequence === sequence)?.stop_id
          : undefined);
      const stopRelationship = presentNumber(stu, 'scheduleRelationship');
      if (stopRelationship !== undefined) {
        bump(this.relationships.stopTimes, stopRelationship);
      }
      // A trip with no scheduled stop_times cannot resolve a sequence-only
      // update, so those stop time updates are dropped here.
      if (!stopId) {
        continue;
      }

      // Every one of these is a proto2 default away from being a lie: an absent
      // time reads back as midnight 1970 and an absent delay as "on time".
      const arrival = presentNumber(stu.arrival, 'time');
      const departure = presentNumber(stu.departure, 'time');
      const delay =
        presentNumber(stu.arrival, 'delay') ??
        presentNumber(stu.departure, 'delay');
      const resolved = resolveStopTimeUpdate(
        stu,
        update,
        matchStopTime(times, sequence, stopId),
        this.nowSeconds
      );

      const assigned = stu.stopTimeProperties?.assignedStopId?.trim();
      predictions.push({
        update,
        entry,
        stu,
        trip_id: tripId,
        stop_id: stopId,
        assignedStopId: assigned && assigned !== stopId ? assigned : undefined,
        stop_sequence: sequence,
        arrival,
        departure,
        delay,
        time: resolved.departure.time ?? resolved.arrival.time,
        arrivalEvent: resolved.arrival,
        departureEvent: resolved.departure,
        schedule: resolved.match,
        scheduleRelationship: stopRelationship,
        tripScheduleRelationship: tripRelationship,
      });
    }

    for (const p of predictions) {
      push(this.predictionsByStop, p.stop_id, p);
      if (p.assignedStopId) {
        push(this.predictionsByStop, p.assignedStopId, p);
      }
    }
  }

  private ingestVehicle(vehicle: V, feed: GTFSScheduled | null): void {
    const entry = this.matchVehicle(vehicle);
    if (entry) {
      this.entryByVehicle.set(vehicle.key, entry);
    }
    const own = entry ? undefined : vehicleTripLocation(feed, vehicle);
    const key = entry?.key ?? (own ? tripLocationKey(own) : undefined);
    if (key) {
      push(this.vehiclesByKey, key, vehicle);
    }

    const routeId =
      (vehicle.tripId && feed?.trips.get(vehicle.tripId)?.route_id) ||
      vehicle.routeId;
    if (routeId) {
      push(this.vehiclesByRoute, routeId, vehicle);
    }

    this.gaps.vehicles++;
    if (vehicle.scheduleRelationship !== undefined) {
      this.relationships.reported++;
      bump(this.relationships.vehicleTrips, vehicle.scheduleRelationship);
    }
    if (vehicle.currentStopSequence === undefined) {
      this.gaps.missingStopSequence++;
      const source = this.stopSequenceFor(vehicle)?.source;
      if (source === 'stop_id') {
        this.gaps.resolvedFromStopId++;
      } else if (source === 'derived') {
        this.gaps.stopSequenceDerived++;
      }
    }

    if (vehicle.currentStatus === 1) {
      const stopId = vehicle.stopId ?? this.resolveStopId(vehicle, feed);
      if (stopId) {
        push(this.vehiclesAtStop, stopId, vehicle);
      }
    }
  }

  /**
   * The stop this vehicle is working on, and where that came from.
   *
   * GTFS-RT gives a producer two ways to name the current stop —
   * `current_stop_sequence` and `stop_id` — and does not require either. Take
   * them in order of how directly the feed said it:
   *
   *   1. the sequence, as reported;
   *   2. the vehicle's own `stop_id`, looked up in the trip's `stop_times`;
   *   3. failing both, an inference from the trip's predictions.
   *
   * Only the third is a guess. Feeds that use `stop_id` exclusively are common
   * (RIPTA is one), and reading step 2 as a fallback would understate what those
   * feeds actually told us.
   *
   * `undefined` for `currentStopSequence` genuinely means "not sent" (see the
   * `present()` guard in `gtfs-rt.ts`), so a reported `0` stops at step 1.
   */
  stopSequenceFor(vehicle: VehiclePosition): VehicleStopSequence | undefined {
    if (vehicle.currentStopSequence !== undefined) {
      return {
        sequence: vehicle.currentStopSequence,
        source: 'reported',
        ambiguous: false,
      };
    }
    if (!vehicle.tripId) {
      return undefined;
    }

    const fromStopId = this.stopSequenceFromStopId(vehicle);
    if (fromStopId) {
      return fromStopId;
    }

    const entry = this.entryByVehicle.get(vehicle.key);
    if (!entry) {
      return undefined;
    }
    if (!this.derivedByKey.has(entry.key)) {
      this.derivedByKey.set(
        entry.key,
        this.deriveStopSequence(vehicle.tripId, entry)
      );
    }
    const sequence = this.derivedByKey.get(entry.key);
    return sequence === undefined
      ? undefined
      : { sequence, source: 'derived', ambiguous: false };
  }

  /**
   * The `stop_sequence` of the stop the vehicle named with `stop_id`.
   *
   * A trip that calls at a stop twice makes this genuinely ambiguous — the feed
   * named a stop, not a visit — so the first visit is taken and the result says
   * so. Not memoised per trip: two vehicles on one trip sit at different stops.
   */
  private stopSequenceFromStopId(
    vehicle: VehiclePosition
  ): VehicleStopSequence | undefined {
    if (!vehicle.stopId || !vehicle.tripId) {
      return undefined;
    }
    const times = this.feed?.stopTimesByTrip.get(vehicle.tripId);
    if (!times) {
      return undefined;
    }

    const visits = times.filter((t) => t.stop_id === vehicle.stopId);
    if (visits.length === 0) {
      return undefined;
    }
    return {
      sequence: visits[0].stop_sequence,
      source: 'stop_id',
      ambiguous: visits.length > 1,
    };
  }

  /**
   * The `stop_sequence` of the trip update's soonest prediction that is not
   * already in the past.
   *
   * A prediction that carries only `stop_id` has to be looked up in the schedule
   * trip. On a trip that visits a stop twice that lookup takes the first visit —
   * a known approximation, reachable only when the producer gave no sequence.
   */
  private deriveStopSequence(
    tripId: string,
    entry: TripEntry
  ): number | undefined {
    const times = this.feed?.stopTimesByTrip.get(tripId);
    const floor = this.nowSeconds - PAST_PREDICTION_GRACE;

    let best: { sequence: number; time: number } | undefined;
    for (const p of entry.predictions) {
      // An untimed prediction cannot be ordered against the others, so it says
      // nothing about which stop comes next.
      if (p.time === undefined || p.time < floor) {
        continue;
      }
      if (best && p.time >= best.time) {
        continue;
      }

      const sequence =
        p.stop_sequence ??
        times?.find((t) => t.stop_id === p.stop_id)?.stop_sequence;
      if (sequence === undefined) {
        continue;
      }
      best = { sequence, time: p.time };
    }
    return best?.sequence;
  }

  /** `current_stop_sequence` is a GTFS `stop_sequence`, never an array index. */
  private resolveStopId(
    vehicle: VehiclePosition,
    feed: GTFSScheduled | null
  ): string | undefined {
    const current = this.stopSequenceFor(vehicle);
    if (!vehicle.tripId || !current) {
      return undefined;
    }
    return feed?.stopTimesByTrip
      .get(vehicle.tripId)
      ?.find((t) => t.stop_sequence === current.sequence)?.stop_id;
  }

  /**
   * The trip update a vehicle runs: one whose key names the vehicle's trip,
   * on its day where both give one.
   */
  private matchVehicle(vehicle: VehiclePosition): TripEntry | undefined {
    const candidates = vehicle.tripId
      ? this.updatesByTripId.get(vehicle.tripId)
      : this.entries.filter((e) => e.loc && !e.loc.trip_id);
    return candidates?.find((e) => e.loc && tripMatches(e.loc, vehicle));
  }

  /** The realtime shape `trip_properties.shape_id` names, if the feed sent it. */
  tripShape(entry: TripEntry): RtShapeRecord | undefined {
    const shapeId = entry.update.tripProperties?.shapeId;
    return shapeId ? this.rtShapes.get(shapeId) : undefined;
  }

  /** The trip update a vehicle runs, if the poll has one. */

  entryForVehicle(vehicle: VehiclePosition): TripEntry | undefined {
    return this.entryByVehicle.get(vehicle.key);
  }

  /**
   * A vehicle's delay in seconds, positive late: the first prediction at or
   * after its current stop, else the first not yet in the past. Undefined
   * when its trip has no update or no prediction carries a delay.
   */
  delayForVehicle(vehicle: VehiclePosition): number | undefined {
    const entry = this.entryByVehicle.get(vehicle.key);
    if (!entry) {
      return undefined;
    }
    const withDelay = entry.predictions
      .map((p) => ({
        p,
        delay: p.arrivalEvent.delay ?? p.departureEvent.delay ?? p.delay,
      }))
      .filter((d) => d.delay !== undefined);
    const seq = this.stopSequenceFor(vehicle)?.sequence;
    const atStop =
      seq === undefined
        ? undefined
        : withDelay.find(
            (d) => d.p.stop_sequence !== undefined && d.p.stop_sequence >= seq
          );
    const upcoming = withDelay.find(
      (d) => d.p.time === undefined || d.p.time >= this.nowSeconds
    );
    return (atStop ?? upcoming ?? withDelay.at(-1))?.delay;
  }

  /**
   * The trip page a vehicle links to: its trip update's, which carries the
   * start time or entity id when the poll needs them, else its own trip's.
   */
  vehicleLocation(vehicle: VehiclePosition): TripLocation | undefined {
    return (
      this.entryByVehicle.get(vehicle.key)?.loc ??
      vehicleTripLocation(this.feed, vehicle)
    );
  }

  /**
   * The trip update a trip page shows. An exact key first; else the updates
   * the location matches, a field it leaves out matching anything. Among
   * those, an undated location prefers the current service day.
   */
  entryFor(loc: TripLocation): TripEntry | undefined {
    const exact = this.entryByKey.get(tripLocationKey(loc));
    if (exact) {
      return exact;
    }
    const candidates = (
      loc.trip_id
        ? (this.updatesByTripId.get(loc.trip_id) ?? [])
        : this.entries.filter((e) => e.loc && !e.loc.trip_id)
    ).filter((e) => keyedMatches(loc, e.loc, e.entityId));
    if (loc.start_date || candidates.length < 2) {
      return candidates[0];
    }
    const today = feedServiceDate(this.nowSeconds * 1000);
    return (
      candidates.find((e) => e.loc?.start_date === today) ??
      candidates.find((e) => !e.loc?.start_date) ??
      candidates[0]
    );
  }

  /**
   * The update for a scheduled trip on `date`. A dated update wins over an
   * undated one, which counts for any day; with several on the day (a
   * frequency trip), the one starting at `startTime`.
   */
  updateOn(
    tripId: string,
    date: string,
    startTime?: string
  ): TripEntry | undefined {
    const list = this.updatesByTripId.get(tripId) ?? [];
    const onDay = list.filter((e) => e.loc?.start_date === date);
    const pool = onDay.length ? onDay : list.filter((e) => !e.loc?.start_date);
    if (pool.length > 1 && startTime) {
      const startAt = pool.find(
        (e) => descriptorFields(e.update.trip).startTime === startTime
      );
      if (startAt) {
        return startAt;
      }
    }
    return pool[0];
  }

  /** The next few predictions at a stop, ignoring ones already in the past. */
  upcomingAtStop(
    stopId: string,
    limit: number,
    nowSeconds = Date.now() / 1000
  ): Prediction[] {
    const list = this.predictionsByStop.get(stopId) ?? [];
    const future = list.filter(
      (p) => p.time === undefined || p.time >= nowSeconds - 60
    );
    return (future.length ? future : list).slice(0, limit);
  }

  /**
   * Departures merged and re-sorted across several stops — the station page's
   * aggregation over a station's platforms. Each returned prediction keeps its
   * own `stop_id`, so the caller can label which platform it came from.
   */
  upcomingAtStops(
    stopIds: string[],
    limit: number,
    nowSeconds = Date.now() / 1000
  ): Prediction[] {
    // A platform change lists one prediction under two of the platforms.
    const seen = new Set<Prediction>();
    for (const id of stopIds) {
      for (const p of this.predictionsByStop.get(id) ?? []) {
        seen.add(p);
      }
    }
    const all = [...seen];
    const future = all.filter(
      (p) => p.time === undefined || p.time >= nowSeconds - 60
    );
    const list = future.length ? future : all;
    return list
      .sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity))
      .slice(0, limit);
  }

  /**
   * The soonest prediction across a set of stops for one route and direction.
   *
   * Takes several stop ids because the route strip shows stations, not
   * platforms, while the realtime feed predicts against platforms — so the
   * caller hands over the station and everything under it and gets the earliest
   * of the lot.
   *
   * The direction is not optional: a stop on a bidirectional route is served by
   * trips going both ways, and the soonest of those is as likely as not the one
   * the reader is not looking at. A prediction whose direction cannot be
   * determined at all is skipped rather than guessed onto this direction, the
   * same call `placeVehicles` makes for vehicles it cannot resolve.
   */
  nextAtStopsForRoute(
    stopIds: string[],
    routeId: string,
    directionId: string,
    feed: GTFSScheduled | null,
    nowSeconds = Date.now() / 1000
  ): Prediction | undefined {
    let best: Prediction | undefined;
    for (const stopId of stopIds) {
      for (const p of this.predictionsByStop.get(stopId) ?? []) {
        if (p.time !== undefined && p.time < nowSeconds - 60) {
          continue;
        }
        const trip = feed?.trips.get(p.trip_id);
        const tripRoute = trip?.route_id ?? p.update.trip?.routeId;
        if (tripRoute !== routeId) {
          continue;
        }
        // The schedule wins; the realtime field is a number, so both are stringified.
        // `''` from the schedule is a known direction (the column was absent for that
        // trip) and must still match the `''` tab — only null/undefined is unknown.
        const dir =
          trip?.direction_id ?? descriptorFields(p.update.trip).directionId;
        if (dir === undefined || dir === null || String(dir) !== directionId) {
          continue;
        }
        // A prediction with no time cannot be ordered; it stands only until a
        // timed one turns up.
        if (!best || (p.time ?? Infinity) < (best.time ?? Infinity)) {
          best = p;
        }
      }
    }
    return best;
  }
}

/**
 * Whether a trip location names a keyed update, a field it leaves out
 * matching anything.
 */
function keyedMatches(
  loc: TripLocation,
  keyed: TripLocation | undefined,
  entityId: string
): boolean {
  return (
    keyed !== undefined &&
    tripMatches(loc, {
      tripId: keyed.trip_id,
      routeId: keyed.route_id,
      directionId: keyed.direction_id,
      startDate: keyed.start_date,
      startTime: keyed.start_time,
    }) &&
    (!loc.entity_id || entityId === loc.entity_id)
  );
}

/**
 * Whether a trip location names a trip update of the poll, without building
 * the index: the update's own trip key at its fullest.
 */
export function updateMatches(
  loc: TripLocation,
  record: TripUpdateRecord
): boolean {
  return keyedMatches(
    loc,
    tripKeyLocation(record.update, { level: 'time' }),
    record.entityId
  );
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  let list = map.get(key);
  if (!list) {
    map.set(key, (list = []));
  }
  list.push(value);
}

function bump(map: Map<number, number>, key: number): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}
