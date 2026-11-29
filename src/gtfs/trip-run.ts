/**
 * What a trip update says about the run it describes, merged with the
 * scheduled trip it names: the fields the Trip updates list, the route and
 * stop rows and the trip page show for a trip the schedule may not have.
 */

import type { TripUpdate } from './rt-types';
import { TripRelationship, presentNumber } from './rt-types';
import type { GTFSScheduled, Trip } from './scheduled';
import {
  descriptorFields,
  tripLocationFor,
  type TripLocation,
} from './tree-location';

export interface TripRun {
  /** TripDescriptor.schedule_relationship, undefined when not sent. */
  relationship?: number;
  /** The scheduled trip the descriptor names: the original, for a duplicate. */
  scheduled?: Trip;
  /** The descriptor's route, else the scheduled trip's. */
  routeId?: string;
  directionId?: string;
  /** The run's service day and start: `trip_properties`' for a duplicate. */
  startDate?: string;
  startTime?: string;
  /** `trip_properties` first, then the scheduled trip. */
  headsign?: string;
  shortName?: string;
  shapeId?: string;
  /** DUPLICATED: the trip page of the scheduled trip it copies. */
  original?: TripLocation;
}

function text(value: string | number | null | undefined): string | undefined {
  return value === null || value === undefined || value === ''
    ? undefined
    : String(value);
}

/**
 * The run a trip update describes. `routeHint` narrows the trip lookup to a
 * route's loaded trips (the route page's).
 */
export function tripRun(
  feed: GTFSScheduled | null,
  update: TripUpdate,
  routeHint?: string
): TripRun {
  const desc = descriptorFields(update.trip);
  const props = update.tripProperties;
  const relationship = presentNumber(update.trip, 'scheduleRelationship');
  const duplicated = relationship === TripRelationship.DUPLICATED;
  const tripId = text(desc.tripId);
  const scheduled = tripId
    ? feed?.findTrip(tripId, routeHint ?? text(desc.routeId))
    : undefined;
  const routeId = text(desc.routeId) ?? scheduled?.route_id ?? text(routeHint);
  return {
    relationship,
    scheduled,
    routeId,
    directionId: text(desc.directionId) ?? scheduled?.direction_id,
    startDate:
      (duplicated ? text(props?.startDate) : undefined) ?? text(desc.startDate),
    startTime:
      (duplicated ? text(props?.startTime) : undefined) ?? text(desc.startTime),
    headsign: text(props?.tripHeadsign) ?? text(scheduled?.headsign),
    shortName:
      text(props?.tripShortName) ??
      text(scheduled?.raw.trip_short_name?.trim()),
    shapeId: text(props?.shapeId) ?? text(scheduled?.shape_id),
    original:
      duplicated && tripId
        ? tripLocationFor({ tripId, startDate: desc.startDate }, routeId)
        : undefined,
  };
}
