/**
 * The GTFS-RT payload types the realtime modules here are written against, and
 * the runtime helpers that read them.
 *
 * Types only, plus `presentNumber` and `hasPosition`. `gtfs-realtime-bindings`
 * is an optional peer dependency for exactly this reason: the interfaces it
 * declares are the honest description of a GTFS-RT message and are worth keeping, while the
 * generated decoder underneath them is 400kB an app that never decodes a `.pb`
 * has no use for. Importing the namespace as a type keeps protobufjs out of
 * the bundle.
 *
 * `VehiclePosition` is the exception: it is this package's own normalized
 * shape, not a generated one, because a vehicle reaches a consumer either as a
 * decoded `.pb` entity or as JSON off a channel, and the renderers have to
 * read both the same way.
 */

import type { transit_realtime } from 'gtfs-realtime-bindings';

export type FeedHeader = transit_realtime.IFeedHeader;
export type FeedEntity = transit_realtime.IFeedEntity;
export type TripDescriptor = transit_realtime.ITripDescriptor;
export type TripUpdate = transit_realtime.ITripUpdate;
export type TripProperties = transit_realtime.TripUpdate.ITripProperties;
export type StopTimeUpdate = transit_realtime.TripUpdate.IStopTimeUpdate;
export type StopTimeProperties =
  transit_realtime.TripUpdate.StopTimeUpdate.IStopTimeProperties;
export type StopTimeEvent = transit_realtime.TripUpdate.IStopTimeEvent;
/** The decoded message, before it is normalized to `VehiclePosition`. */
export type VehiclePositionMessage = transit_realtime.IVehiclePosition;
export type CarriageDetails = transit_realtime.VehiclePosition.ICarriageDetails;
export type ServiceAlert = transit_realtime.IAlert;
export type TranslatedImage = transit_realtime.ITranslatedImage;
export type TripModifications = transit_realtime.ITripModifications;
export type Shape = transit_realtime.IShape;
export type Stop = transit_realtime.IStop;

/**
 * An alert plus the identity it is addressed by.
 *
 * GTFS-RT alerts carry no id of their own — only the enclosing `FeedEntity.id`
 * — so that is what the alert page is keyed on. Some producers regenerate
 * entity ids between polls, which means a focused alert can vanish even though
 * the same disruption is still being reported. There is nothing better to key
 * on; the UI has to tolerate it.
 */
export interface AlertRecord {
  id: string;
  alert: ServiceAlert;
  /** Plain-object form of the same alert, for the alert page's raw dump. */
  raw: unknown;
}

/**
 * A trip update plus the `FeedEntity.id` it came in, the identity of last
 * resort when two updates share a whole trip descriptor.
 */
export interface TripUpdateRecord {
  entityId: string;
  update: TripUpdate;
}

/**
 * One vehicle's reported position, normalized.
 *
 * Consumers extend this where they carry more: rt-manager's adds the tracker
 * a vehicle reports under. Nothing in this package reads beyond these fields.
 */
export interface VehiclePosition {
  /**
   * The internal instance handle: the map feature id, the key in
   * `FeedSession.vehicles`, and the click identity. Derived to be unique per
   * vehicle instance even when the feed's `vehicle.id` is not.
   */
  key: string;
  /**
   * The feed's `vehicle.id`, **verbatim** — duplicated, empty, whatever the feed
   * said. This is reportage, never plumbing: it is what the vehicle page shows
   * and dumps, and never synthesized.
   */
  vehicleId: string;
  entityId: string;
  label?: string;
  /** `vehicle.license_plate`. */
  licensePlate?: string;
  /** VehicleDescriptor.WheelchairAccessible: 0 NO_VALUE, 1 UNKNOWN, 2 accessible, 3 inaccessible. */
  wheelchairAccessible?: number;
  /** Both absent when the entity carries no `position`: it is listed but not drawn. */
  lat?: number;
  lon?: number;
  bearing?: number;
  /** Metres per second, as the spec defines it. */
  speed?: number;
  /** `position.odometer`, in metres. */
  odometer?: number;
  tripId?: string;
  routeId?: string;
  directionId?: string;
  startDate?: string;
  startTime?: string;
  /** TripDescriptor.schedule_relationship, or undefined when the producer omitted it. */
  scheduleRelationship?: number;
  /**
   * The GTFS `stop_sequence` value of the stop the vehicle is working on — not
   * an index into the trip's stop list. Absent in many feeds, which is why the
   * route strip has an "unplaced vehicles" section.
   */
  currentStopSequence?: number;
  /** `stop_id` of the same stop, when the feed reports it. */
  stopId?: string;
  /** VehicleStopStatus: 0 INCOMING_AT, 1 STOPPED_AT, 2 IN_TRANSIT_TO. */
  currentStatus?: number;
  occupancyStatus?: number;
  /** 0 to 100, or above 100 for a vehicle over its seated and standing capacity. */
  occupancyPercentage?: number;
  /** VehiclePosition.CongestionLevel, 0 UNKNOWN_CONGESTION_LEVEL to 4 SEVERE_CONGESTION. */
  congestionLevel?: number;
  /** `multi_carriage_details`, in feed order. */
  carriages?: VehicleCarriage[];
  /** Seconds since epoch, per the spec. Stale values are worth surfacing. */
  timestamp?: number;
  /** Simulated from the timetable (`GTFSScheduled.scheduledVehicles`), not reported by a producer. */
  scheduled?: boolean;
  /** The decoded entity, kept verbatim for the vehicle page's raw dump. */
  raw: unknown;
}

/** One `CarriageDetails` of a vehicle, absent fields left undefined. */
export interface VehicleCarriage {
  id?: string;
  label?: string;
  occupancyStatus?: number;
  /** -1 in the spec means not reported; normalized to undefined. */
  occupancyPercentage?: number;
  carriageSequence?: number;
}

/** An experimental `Stop` entity: a stop the producer added to the schedule. */
export interface RtStopRecord {
  /** `stop_id`. */
  id: string;
  entityId: string;
  /** Both absent when the producer sent no usable coordinates. */
  lat?: number;
  lon?: number;
  stop: Stop;
  /** Plain-object form of the same stop, for the raw dump. */
  raw: unknown;
}

/** An experimental `Shape` entity, decoded. */
export interface RtShapeRecord {
  /** `shape_id`. */
  id: string;
  entityId: string;
  /** `[lon, lat]` pairs; empty when `encoded_polyline` did not decode. */
  coordinates: [number, number][];
  raw: unknown;
}

/**
 * An experimental `TripModifications` entity. It has no id of its own:
 * `ModifiedTripSelector.modifications_id` names the `FeedEntity.id`.
 */
export interface RtTripModificationsRecord {
  /** `FeedEntity.id`. */
  id: string;
  modifications: TripModifications;
  raw: unknown;
}

/** The experimental entities of a poll round, from every endpoint. */
export interface RtExtras {
  stops: RtStopRecord[];
  shapes: RtShapeRecord[];
  tripModifications: RtTripModificationsRecord[];
}

/** A vehicle with a reported position, the ones a map can draw. */
export function hasPosition<V extends VehiclePosition>(
  vehicle: V
): vehicle is V & { lat: number; lon: number } {
  return vehicle.lat !== undefined && vehicle.lon !== undefined;
}

/**
 * A numeric field, or `undefined` when the producer did not send it.
 *
 * Whether a field was actually on the wire is an own-property question, not a
 * nullish one. The generated bindings keep every proto2 default on the message
 * *prototype* (`VehiclePosition.prototype.currentStopSequence = 0`,
 * `currentStatus = 2`), and a decoder only assigns own properties for what it
 * read, so `msg.currentStopSequence ?? undefined` can never yield `undefined`
 * and an absent field is indistinguishable from a reported zero unless the
 * own-property is checked.
 *
 * Reading such a field without that check is worse than useless: an absent
 * `int64` reads back as `Long{0,0}`, which is finite, so the value comes out as
 * `0` — midnight 1970 for a time, "on time" for a delay. Both are things the
 * feed never said. The coercion is for the same 64-bit fields: they decode to
 * `Long` objects rather than numbers, and `Number(long)` goes through the
 * Long's own `toString`, so this works whether or not Long support was
 * installed.
 *
 * `msg` is nullable so the whole containing message may be absent, as in
 * `presentNumber(stu.arrival, 'time')`.
 */
export function presentNumber(
  msg: object | null | undefined,
  field: string
): number | undefined {
  if (!msg || !Object.prototype.hasOwnProperty.call(msg, field)) {
    return undefined;
  }
  const n = Number((msg as Record<string, unknown>)[field]);
  return Number.isFinite(n) ? n : undefined;
}

/** TripDescriptor.ScheduleRelationship values; 4 is unused by the spec. */
export const TripRelationship = {
  SCHEDULED: 0,
  ADDED: 1,
  UNSCHEDULED: 2,
  CANCELED: 3,
  REPLACEMENT: 5,
  DUPLICATED: 6,
  DELETED: 7,
  NEW: 8,
} as const;

/** StopTimeUpdate.ScheduleRelationship values. */
export const StopTimeRelationship = {
  SCHEDULED: 0,
  SKIPPED: 1,
  NO_DATA: 2,
  UNSCHEDULED: 3,
} as const;

/** CANCELED or DELETED: the trip will not run as published. */
export function tripRemoved(relationship: number | undefined): boolean {
  return (
    relationship === TripRelationship.CANCELED ||
    relationship === TripRelationship.DELETED
  );
}
