/**
 * The GTFS-realtime spec as typed data, in the shape of `../spec/`.
 *
 * Every message and enum of the reference is here.
 * `scripts/check-rt-spec.ts` diffs it against
 * `reference/gtfs-realtime-reference.md` in both directions.
 */

import type { RTEnumSpec, RTFieldSpec, RTMessageSpec, RTSpec } from './types';
import {
  feedEntitySpec,
  feedHeaderSpec,
  feedMessageSpec,
  incrementalitySpec,
} from './files/feed-message';
import {
  dropOffPickupTypeSpec,
  stopTimeEventSpec,
  stopTimePropertiesSpec,
  stopTimeUpdateScheduleRelationshipSpec,
  stopTimeUpdateSpec,
  tripPropertiesSpec,
  tripUpdateSpec,
} from './files/trip-update';
import {
  carriageDetailsSpec,
  congestionLevelSpec,
  occupancyStatusSpec,
  positionSpec,
  vehiclePositionSpec,
  vehicleStopStatusSpec,
} from './files/vehicle-position';
import {
  alertSpec,
  causeSpec,
  effectSpec,
  severityLevelSpec,
} from './files/alert';
import { timeRangeSpec } from './files/time-range';
import {
  modifiedTripSelectorSpec,
  tripDescriptorScheduleRelationshipSpec,
  tripDescriptorSpec,
} from './files/trip-descriptor';
import {
  vehicleDescriptorSpec,
  wheelchairAccessibleSpec,
} from './files/vehicle-descriptor';
import { entitySelectorSpec } from './files/entity-selector';
import {
  localizedImageSpec,
  translatedImageSpec,
  translatedStringSpec,
  translationSpec,
} from './files/translated-string';
import { shapeSpec } from './files/shape';
import { stopSpec, wheelchairBoardingSpec } from './files/stop';
import {
  modificationSpec,
  replacementStopSpec,
  selectedTripsSpec,
  stopSelectorSpec,
  tripModificationsSpec,
} from './files/trip-modifications';

export const gtfsRtSpec: RTSpec = {
  version: '2.0',
  referenceRevision: '2026-08-17',
  messages: [
    feedMessageSpec,
    feedHeaderSpec,
    feedEntitySpec,
    tripUpdateSpec,
    stopTimeEventSpec,
    stopTimeUpdateSpec,
    stopTimePropertiesSpec,
    tripPropertiesSpec,
    vehiclePositionSpec,
    carriageDetailsSpec,
    alertSpec,
    timeRangeSpec,
    positionSpec,
    tripDescriptorSpec,
    modifiedTripSelectorSpec,
    vehicleDescriptorSpec,
    entitySelectorSpec,
    translatedStringSpec,
    translationSpec,
    translatedImageSpec,
    localizedImageSpec,
    shapeSpec,
    stopSpec,
    tripModificationsSpec,
    modificationSpec,
    stopSelectorSpec,
    selectedTripsSpec,
    replacementStopSpec,
  ],
  enums: [
    incrementalitySpec,
    stopTimeUpdateScheduleRelationshipSpec,
    dropOffPickupTypeSpec,
    vehicleStopStatusSpec,
    congestionLevelSpec,
    occupancyStatusSpec,
    causeSpec,
    effectSpec,
    severityLevelSpec,
    tripDescriptorScheduleRelationshipSpec,
    wheelchairAccessibleSpec,
    wheelchairBoardingSpec,
  ],
};

/** A message by name. */
export function rtMessage(name: string): RTMessageSpec | undefined {
  return gtfsRtSpec.messages.find((m) => m.name === name);
}

/** One field of one message. */
export function rtField(
  message: string,
  field: string
): RTFieldSpec | undefined {
  return rtMessage(message)?.fields.find((f) => f.name === field);
}

/**
 * An enum by name. ScheduleRelationship is qualified by its message:
 * `TripDescriptor.ScheduleRelationship`, `StopTimeUpdate.ScheduleRelationship`.
 */
export function rtEnum(name: string): RTEnumSpec | undefined {
  return gtfsRtSpec.enums.find((e) => e.name === name);
}

/**
 * The values of an enum, in reference order. Throws rather than returning an
 * empty list: every caller names a declared enum, so a miss is a typo, and a
 * silently empty select is worse than a failed build.
 */
export function rtEnumValues(name: string): readonly string[] {
  const spec = rtEnum(name);
  if (!spec) {
    throw new Error(`rt-spec: no enum named ${name}`);
  }
  return spec.values.map((v) => v.value);
}

export type {
  RTCardinality,
  RTEnumSpec,
  RTEnumValue,
  RTFieldSpec,
  RTGtfsFieldRef,
  RTMessageSpec,
  RTPresence,
  RTSpec,
} from './types';
