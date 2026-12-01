/**
 * TripUpdate and its parts: StopTimeUpdate, StopTimeEvent, StopTimeProperties,
 * TripProperties, and the StopTimeUpdate ScheduleRelationship and
 * DropOffPickupType enums.
 *
 * The StopTimeUpdate ScheduleRelationship is the reference's first enum of that
 * name, hence `referenceOccurrence: 1`.
 */

import type { RTEnumSpec, RTMessageSpec } from '../types';

export const tripUpdateSpec: RTMessageSpec = {
  name: 'TripUpdate',
  description:
    'Realtime update on the progress of a vehicle along a trip. Please also refer to the general discussion of the [trip updates entities](trip-updates.md).<br><br>Depending on the value of ScheduleRelationship, a TripUpdate can specify:<br><br>* A trip that proceeds along the schedule. * A trip that proceeds along a route but has no fixed schedule. * A trip that has been added or removed with regard to schedule. * A trip that replaces an existing trip in static GTFS. * A new trip that is a copy of an existing trip in static GTFS. It will run at the service date and time specified in TripProperties.<br><br>The updates can be for future, predicted arrival/departure events, or for past events that already occurred. In most cases information about past events is a measured value thus its uncertainty value is recommended to be 0\\. Although there could be cases when this does not hold so it is allowed to have uncertainty value different from 0 for past events. If an update\'s uncertainty is not 0, either the update is an approximate prediction for a trip that has not completed or the measurement is not precise or the update was a prediction for the past that has not been verified after the event occurred.<br><br>If a vehicle is serving multiple trips within the same block (for more information about trips and blocks, please refer to [GTFS trips.txt](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#tripstxt)):<br><br>* the feed should include a TripUpdate for the trip currently being served by the vehicle. Producers are encouraged to include TripUpdates for one or more trips after the current trip in this vehicle\'s block if the producer is confident in the quality of the predictions for these future trip(s). Including multiple TripUpdates for the same vehicle avoids prediction "pop-in" for riders as the vehicle transitions from one trip to another and also gives riders advance notice of delays that impact downstream trips (e.g., when the known delay exceeds planned layover times between trips). * the respective TripUpdate entities are not required to be added to the feed in the same order that they are scheduled in the block. For example, if there are trips with `trip_ids` 1, 2, and 3 that all belong to one block, and the vehicle travels trip 1, then trip 2, and then trip 3, the `trip_update` entities may appear in any order - for example, adding trip 2, then trip 1, and then trip 3 is allowed.<br><br>Note that the update can describe a trip that has already completed. To this end, it is enough to provide an update for the last stop of the trip. If the time of arrival at the last stop is in the past, the client will conclude that the whole trip is in the past (it is possible, although inconsequential, to also provide updates for preceding stops). This option is most relevant for a trip that has completed ahead of schedule, but according to the schedule, the trip is still proceeding at the current time. Removing the updates for this trip could make the client assume that the trip is still proceeding. Note that the feed provider is allowed, but not required, to purge past updates - this is one case where this would be practically useful.',
  fields: [
    {
      name: 'trip',
      type: 'TripDescriptor',
      presence: 'Required',
      cardinality: 'One',
      description:
        'The Trip that this message applies to. There can be at most one TripUpdate entity for each actual trip instance. If there is none, that means there is no prediction information available. It does *not* mean that the trip is progressing according to schedule.',
    },
    {
      name: 'vehicle',
      type: 'VehicleDescriptor',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'Additional information on the vehicle that is serving this trip.',
    },
    {
      name: 'stop_time_update',
      type: 'StopTimeUpdate',
      presence: 'Conditionally Required',
      cardinality: 'Many',
      description:
        'Updates to StopTimes for the trip (both future, i.e., predictions, and in some cases, past ones, i.e., those that already happened). The updates must be sorted by stop_sequence, and apply for all the following stops of the trip up to the next specified stop_time_update.<br>If trip.schedule_relationship is SCHEDULED or UNSCHEDULED, at least one stop_time_update must be provided for the trip.<br>If trip.schedule_relationship is NEW or REPLACEMENT, stop_time_updates must be provided for all stops in the new or replacement trip, including stops with times in the past, and the stop times in the static GTFS are not used.<br>If the trip is canceled or deleted, no stop_time_updates need to be provided. If stop_time_updates are provided for a canceled or deleted trip then the trip.schedule_relationship takes precedence over any stop_time_updates and their associated schedule_relationship. If the trip is duplicated, stop_time_updates may be provided to indicate real-time information for the new trip.',
    },
    {
      name: 'timestamp',
      type: 'uint64',
      presence: 'Optional',
      cardinality: 'One',
      description:
        "The most recent moment at which the vehicle's real-time progress was measured to estimate StopTimes in the future. When StopTimes in the past are provided, arrival/departure times may be earlier than this value. In POSIX time (i.e., the number of seconds since January 1st 1970 00:00:00 UTC).",
    },
    {
      name: 'delay',
      type: 'int32',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'The current schedule deviation for the trip. Delay should only be specified when the prediction is given relative to some existing schedule in GTFS.<br>Delay (in seconds) can be positive (meaning that the vehicle is late) or negative (meaning that the vehicle is ahead of schedule). Delay of 0 means that the vehicle is exactly on time.<br>Delay information in StopTimeUpdates take precedent of trip-level delay information, such that trip-level delay is only propagated until the next stop along the trip with a StopTimeUpdate delay value specified.<br>Feed providers are strongly encouraged to provide a TripUpdate.timestamp value indicating when the delay value was last updated, in order to evaluate the freshness of the data.<br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
    },
    {
      name: 'trip_properties',
      type: 'TripProperties',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'Provides the updated properties for the trip. <br><br>**Caution:** this message is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
    },
  ],
};

export const stopTimeEventSpec: RTMessageSpec = {
  name: 'StopTimeEvent',
  description:
    "Timing information for a single predicted event (either arrival or departure). Timing consists of delay and/or estimated time, and uncertainty. A scheduled time can also be added for NEW, REPLACEMENT, or DUPLICATED trips.<br><br>* delay should be used when the prediction is given relative to some existing schedule in GTFS. * time should be given whether there is a predicted schedule or not, and must be given for new or replacement trips. If both time and delay are specified, time will take precedence (although normally, time, if given for a scheduled trip, should be equal to scheduled time in GTFS + delay). * scheduled time may be given if the trip is a new, replacement or duplicated trip.<br><br>Uncertainty applies equally to both time and delay. The uncertainty roughly specifies the expected error in true delay (but note, we don't yet define its precise statistical meaning). It's possible for the uncertainty to be 0, for example for trains that are driven under computer timing control.",
  fields: [
    {
      name: 'delay',
      type: 'int32',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Delay (in seconds) can be positive (meaning that the vehicle is late) or negative (meaning that the vehicle is ahead of schedule). Delay of 0 means that the vehicle is exactly on time.<br>**Forbidden** if StopTimeUpdate.schedule_relationship is NO_DATA.<br>**Required** otherwise if time is not given.',
    },
    {
      name: 'time',
      type: 'int64',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Estimated or actual event as absolute time. In POSIX time (i.e., number of seconds since January 1st 1970 00:00:00 UTC).<br>**Forbidden** if StopTimeUpdate.schedule_relationship is NO_DATA.<br>**Required** otherwise if delay is not given.',
    },
    {
      name: 'scheduled_time',
      type: 'int64',
      presence: 'Conditionally Forbidden',
      cardinality: 'One',
      description:
        'Scheduled time. In POSIX time (i.e., number of seconds since January 1st 1970 00:00:00 UTC).<br>**Optional** if TripUpdate.schedule_relationship is NEW, REPLACEMENT or DUPLICATED, **forbidden** otherwise.',
    },
    {
      name: 'uncertainty',
      type: 'int32',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'If uncertainty is omitted, it is interpreted as unknown. To specify a completely certain prediction, set its uncertainty to 0.<br>**Forbidden** if StopTimeUpdate.schedule_relationship is NO_DATA.',
    },
  ],
};

export const stopTimeUpdateSpec: RTMessageSpec = {
  name: 'StopTimeUpdate',
  description:
    'Realtime update for arrival and/or departure events for a given stop on a trip. Please also refer to the general discussion of stop time updates in the [TripDescriptor](#message-tripdescriptor) and [trip updates entities](trip-updates.md) documentation.<br><br>Updates can be supplied for both past and future events. The producer is allowed, although not required, to drop past events, unless if `TripUpdate.schedule_relationship` is NEW or REPLACEMENT, in such case past stops must not be dropped as they define the trip the vehicle is on, until the whole trip has been finished. The update is linked to a specific stop either through stop_sequence or stop_id, so one of these fields must necessarily be set. If the same stop_id is visited more than once in a trip, then stop_sequence should be provided in all StopTimeUpdates for that stop_id on that trip.<br><br>In new or replacement trips, updates are used to specify the stops visited by the trip without referring to an existing trip in the GTFS Static. In such trips, `stop_id`, `stop_sequence`, `departure` and `arrival` must all be set.',
  fields: [
    {
      name: 'stop_sequence',
      type: 'uint32',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Must be the same as in stop_times.txt in the corresponding GTFS feed.  Either stop_sequence or stop_id must be provided within a StopTimeUpdate - both fields cannot be empty.  stop_sequence is required for trips that visit the same stop_id more than once (e.g., a loop) to disambiguate which stop the prediction is for. If `StopTimeProperties.assigned_stop_id` is populated, then `stop_sequence` must be populated. **Required** if `TripUpdate.schedule_relationship` is NEW or REPLACEMENT, and the value must be increasing along the trip.',
      gtfsField: { file: 'stop_times.txt', field: 'stop_sequence' },
    },
    {
      name: 'stop_id',
      type: 'string',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Must be the same as in stops.txt in the corresponding GTFS feed. Either stop_sequence or stop_id must be provided within a StopTimeUpdate - both fields cannot be empty. If `StopTimeProperties.assigned_stop_id` is populated, it is preferred to omit `stop_id` and use only `stop_sequence`. If `StopTimeProperties.assigned_stop_id` and `stop_id` are populated, `stop_id` must match `assigned_stop_id`. **Required** if `TripUpdate.schedule_relationship` is NEW or REPLACEMENT.',
      gtfsField: { file: 'stops.txt', field: 'stop_id' },
    },
    {
      name: 'arrival',
      type: 'StopTimeEvent',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'If schedule_relationship is empty or SCHEDULED, either arrival or departure must be provided within a StopTimeUpdate - both fields cannot be empty. arrival and departure may both be empty when schedule_relationship is SKIPPED. **Required** if `TripUpdate.schedule_relationship` is NEW or REPLACEMENT.',
    },
    {
      name: 'departure',
      type: 'StopTimeEvent',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'If schedule_relationship is empty or SCHEDULED, either arrival or departure must be provided within a StopTimeUpdate - both fields cannot be empty. arrival and departure may both be empty when schedule_relationship is SKIPPED. **Required** if `TripUpdate.schedule_relationship` is NEW or REPLACEMENT.',
    },
    {
      name: 'departure_occupancy_status',
      type: 'OccupancyStatus',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'The predicted state of passenger occupancy for the vehicle immediately after departure from the given stop. If provided, stop_sequence must be provided. To provide departure_occupancy_status without providing any real-time arrival or departure predictions, populate this field and set StopTimeUpdate.schedule_relationship = NO_DATA. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
      enumName: 'OccupancyStatus',
    },
    {
      name: 'schedule_relationship',
      type: 'ScheduleRelationship',
      presence: 'Optional',
      cardinality: 'One',
      description: 'The default relationship is SCHEDULED.',
      enumName: 'StopTimeUpdate.ScheduleRelationship',
    },
    {
      name: 'stop_time_properties',
      type: 'StopTimeProperties',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'Realtime updates for certain properties defined within GTFS stop_times.txt <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
    },
  ],
};

export const stopTimeUpdateScheduleRelationshipSpec: RTEnumSpec = {
  name: 'StopTimeUpdate.ScheduleRelationship',
  description: 'The relation between this StopTime and the static schedule.',
  values: [
    {
      value: 'SCHEDULED',
      label: 'Scheduled',
      description:
        'The vehicle is proceeding in accordance with its static schedule of stops, although not necessarily according to the times of the schedule. This is the **default** behavior. At least one of arrival and departure must be provided. Frequency-based trips (GTFS frequencies.txt with exact_times = 0) should not have a SCHEDULED value and should use UNSCHEDULED instead.',
    },
    {
      value: 'SKIPPED',
      label: 'Skipped',
      description:
        'The stop is skipped, i.e., the vehicle will not stop at this stop. Arrival and departure are optional. When set `SKIPPED` is not propagated to subsequent stops in the same trip (i.e., the vehicle will stop at subsequent stops in the trip unless those stops also have a `stop_time_update` with `schedule_relationship: SKIPPED`). Delay from a previous stop in the trip *does* propagate over the `SKIPPED` stop. In other words, if a `stop_time_update` with an `arrival` or `departure` prediction is not set for a stop after the `SKIPPED` stop, the prediction upstream of the `SKIPPED` stop will be propagated to the stop after the `SKIPPED` stop and subsequent stops in the trip until a `stop_time_update` for a subsequent stop is provided.',
    },
    {
      value: 'NO_DATA',
      label: 'No data',
      description:
        'No real-time data is given for this stop. It indicates that there is no realtime timing information available. When set NO_DATA is propagated through subsequent stops so this is the recommended way of specifying from which stop you do not have realtime timing information. When NO_DATA is set, arrival or departure must not be supplied, unless `TripDescriptor.schedule_relationship` is `NEW` or `REPLACEMENT`, in such case only the scheduled time, but not predictions, must be supplied. When `TripDescriptor.schedule_relationship` is `NEW` or `REPLACEMENT`, `arrival` and `departure` must still be given with scheduled times, as the StopTimeUpdate defines the stop list of the trip. In this case it indicates that the schedule is unrelated to the static GTFS, but real-time prediction is not available yet.',
    },
    {
      value: 'UNSCHEDULED',
      label: 'Unscheduled',
      description:
        'The vehicle is operating a frequency-based trip (GTFS frequencies.txt with exact_times = 0). This value should not be used for trips that are not defined in GTFS frequencies.txt, or trips in GTFS frequencies.txt with exact_times = 1. Trips containing `stop_time_updates` with `schedule_relationship: UNSCHEDULED` must also set the TripDescriptor `schedule_relationship: UNSCHEDULED` <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
    },
  ],
  referenceOccurrence: 1,
};

export const stopTimePropertiesSpec: RTMessageSpec = {
  name: 'StopTimeProperties',
  description:
    'Realtime update for certain properties defined within GTFS stop_times.txt.',
  fields: [
    {
      name: 'assigned_stop_id',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'Supports real-time stop assignments. Refers to a `stop_id` defined in the GTFS `stops.txt`. <br> The new `assigned_stop_id` should not result in a significantly different trip experience for the end user than the `stop_id` defined in GTFS `stop_times.txt`. In other words, the end user should not view this new `stop_id` as an "unusual change" if the new stop was presented within an app without any additional context. For example, this field is intended to be used for platform assignments by using a `stop_id` that belongs to the same station as the stop originally defined in GTFS `stop_times.txt`. <br> To assign a stop without providing any real-time arrival or departure predictions, populate this field and set `StopTimeUpdate.schedule_relationship = NO_DATA`. <br> If this field is populated, `StopTimeUpdate.stop_sequence` must be populated and `StopTimeUpdate.stop_id` should not be populated. Stop assignments should be reflected in other GTFS-realtime fields as well (e.g., `VehiclePosition.stop_id`). <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
      gtfsField: { file: 'stops.txt', field: 'stop_id' },
    },
    {
      name: 'stop_headsign',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'The updated headsign of the vehicle at the stop. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
      gtfsField: { file: 'stop_times.txt', field: 'stop_headsign' },
    },
    {
      name: 'drop_off_type',
      type: 'DropOffPickupType',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'The updated drop off of the vehicle at the stop. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
      enumName: 'DropOffPickupType',
      gtfsField: { file: 'stop_times.txt', field: 'drop_off_type' },
    },
    {
      name: 'pickup_type',
      type: 'DropOffPickupType',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'The updated pickup of the vehicle at the stop. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
      enumName: 'DropOffPickupType',
      gtfsField: { file: 'stop_times.txt', field: 'pickup_type' },
    },
  ],
};

export const dropOffPickupTypeSpec: RTEnumSpec = {
  name: 'DropOffPickupType',
  description: '',
  values: [
    {
      value: 'REGULAR',
      label: 'Regular',
      description: 'Regularly scheduled pickup/dropoff.',
    },
    {
      value: 'NONE',
      label: 'None',
      description: 'No pickup/dropoff available.',
    },
    {
      value: 'PHONE_AGENCY',
      label: 'Phone the agency',
      description: 'Must phone agency to arrange pickup/dropoff.',
    },
    {
      value: 'COORDINATE_WITH_DRIVER',
      label: 'Coordinate with the driver',
      description: 'Must coordinate with driver to arrange pickup/dropoff.',
    },
  ],
};

export const tripPropertiesSpec: RTMessageSpec = {
  name: 'TripProperties',
  description: 'Defines updated properties of the trip',
  fields: [
    {
      name: 'trip_id',
      type: 'string',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Defines the identifier of a new trip that is a duplicate of an existing trip defined in (CSV) GTFS trips.txt but will start at a different service date and/or time (defined using `TripProperties.start_date` and `TripProperties.start_time`). See definition of `trips.trip_id` in (CSV) GTFS. Its value must be different than the ones used in the (CSV) GTFS. This field is required if `schedule_relationship` is `DUPLICATED`, otherwise this field must not be populated and will be ignored by consumers. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
    },
    {
      name: 'start_date',
      type: 'string',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Service date on which the duplicated trip will be run. Must be provided in YYYYMMDD format. This field is required if `schedule_relationship` is `DUPLICATED`, otherwise this field must not be populated and will be ignored by consumers. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
    },
    {
      name: 'start_time',
      type: 'string',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Defines the departure start time of the trip when it’s duplicated. See definition of `stop_times.departure_time` in (CSV) GTFS. Scheduled arrival and departure times for the duplicated trip are calculated based on the offset between the original trip `departure_time` and this field. For example, if a GTFS trip has stop A with a `departure_time` of `10:00:00` and stop B with `departure_time` of `10:01:00`, and this field is populated with the value of `10:30:00`, stop B on the duplicated trip will have a scheduled `departure_time` of `10:31:00`. Real-time prediction `delay` values are applied to this calculated schedule time to determine the predicted time. For example, if a departure `delay` of `30` is provided for stop B, then the predicted departure time is `10:31:30`. Real-time prediction `time` values do not have any offset applied to them and indicate the predicted time as provided.  For example, if a departure `time` representing 10:31:30 is provided for stop B, then the predicted departure time is `10:31:30`. This field is required if `schedule_relationship` is `DUPLICATED`, otherwise this field must not be populated and will be ignored by consumers. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
    },
    {
      name: 'shape_id',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        "Specifies the identifier of the shape of the vehicle travel path when the trip shape differs from the shape specified in (CSV) GTFS or to specify it in real-time when it's not provided by (CSV) GTFS, such as a vehicle that takes differing paths based on rider demand. See definition of `trips.shape_id` in (CSV) GTFS. <br>If a shape is neither defined in (CSV) GTFS nor in real-time, the shape is considered unknown. This field can refer to a shape defined in the (CSV) GTFS in shapes.txt or a `Shape` in the same (protobuf) real-time feed. The order of stops (stop sequences) for this trip must remain the same as (CSV) GTFS. If it refers to a `Shape` entity in the same real-time feed, the value of this field should be the one of the `shape_id` inside the entity, and _not_ the `id` of `FeedEntity`.<br>Stops that are a part of the original trip but will no longer be made, such as when a detour occurs, should be marked as schedule_relationship=SKIPPED or more details can be provided via a `TripModifications` message.<br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.",
      experimental: true,
      gtfsField: { file: 'shapes.txt', field: 'shape_id' },
    },
    {
      name: 'trip_headsign',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'Specifies the headsign for this trip when it differs from the original. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
      gtfsField: { file: 'trips.txt', field: 'trip_headsign' },
    },
    {
      name: 'trip_short_name',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'Specifies the name for this trip when it differs from the original. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
      gtfsField: { file: 'trips.txt', field: 'trip_short_name' },
    },
  ],
};
