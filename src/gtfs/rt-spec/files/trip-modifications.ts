/** TripModifications and the messages it is built from (experimental). */

import type { RTMessageSpec } from '../types';

export const tripModificationsSpec: RTMessageSpec = {
  name: 'TripModifications',
  description:
    'A `TripModifications` message identifies a list of similar trips which are all affected by particular modifications, such as a detour.<br><br><br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.<br><br>[More about Trip Modifications...](trip-modifications.md)',
  fields: [
    {
      name: 'selected_trips',
      type: 'SelectedTrips',
      presence: 'Required',
      cardinality: 'Many',
      description:
        'A list of selected trips affected by this TripModifications. Needs to contain at least one `SelectedTrips`. If the value `start_times` is set, a maximum of one `SelectedTrips` with one trip_id can be listed.',
    },
    {
      name: 'start_times',
      type: 'string',
      presence: 'Optional',
      cardinality: 'Many',
      description:
        'A list of start times in the real-time trip descriptor for the trip_id defined in trip_ids. Useful to target multiple departures of a trip_id in a frequency-based trip.',
    },
    {
      name: 'service_dates',
      type: 'string',
      presence: 'Required',
      cardinality: 'Many',
      description:
        'Dates on which the modification occurs, in the YYYYMMDD format. A trip_id will only be modified if it runs on a given service date; the trip IS NOT required to run on all of the service dates. Producers SHOULD only transmit detours occurring within the next week. The dates provided should not be used as user-facing information, if a user-facing start and end date need to be provided, they can be provided in the linked service alert with `service_alert_id`',
    },
    {
      name: 'modifications',
      type: 'Modification',
      presence: 'Required',
      cardinality: 'Many',
      description: 'A list of modifications to apply to the affected trips.',
    },
  ],
  experimental: true,
};

export const modificationSpec: RTMessageSpec = {
  name: 'Modification',
  description:
    'A `Modification` message describes changes to each affected trip starting at `start_stop_selector`.<br><br><br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.<br><br>![](images/trip_modification.png) _An example showing the effect of a modification on a particular trip. This modification may also be applied to several other trips._<br><br>![](images/propagated_delay.png) _Propagated detour delays affect all stops following the end of a modification. If a trip has multiple modifications, the delays are accumulated._',
  fields: [
    {
      name: 'start_stop_selector',
      type: 'StopSelector',
      presence: 'Required',
      cardinality: 'One',
      description:
        'The stop selector of the first stop of the original trip that is to be affected by this modification. Used in conjuction with `end_stop_selector`. `start_stop_selector` is required and is used to define the reference stop used with `travel_time_to_stop`. See [`travel_time_to_stop`](#message-replacementstop) for details',
    },
    {
      name: 'end_stop_selector',
      type: 'StopSelector',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        "The stop selector of the last stop of the original trip that is to be affected by this modification. The selection is inclusive, so if only one stop_time is replaced by that modification, `start_stop_selector` and `end_stop_selector` must be equivalent. If no stop_time is replaced, `end_stop_selector` must not be provided. It's otherwise required.",
    },
    {
      name: 'propagated_modification_delay',
      type: 'int32',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'The number of seconds of delay to add to all departure and arrival times subsequent to the last stop inserted by a modification. If a modification affects only the shape (i.e. neither `end_stop_selector` nor `replacement_stops` are provided), then the delay propagation begins at the subsequent stop after `start_stop_selector`. Can be a positive or negative number. If multiple modifications apply to the same trip, the delays accumulate as the trip advances. <br/><br/>If the value is not supplied, consumers MAY interpolate or infer the `propagated_modification_delay` based on other data.',
    },
    {
      name: 'replacement_stops',
      type: 'ReplacementStop',
      presence: 'Optional',
      cardinality: 'Many',
      description:
        'A list of replacement stops, replacing those of the original trip. The length of the new stop times may be less, the same, or greater than the number of replaced stop times.',
    },
    {
      name: 'service_alert_id',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'An `id` value from the `FeedEntity` message that contains the `Alert` describing this Modification for user-facing communication.',
    },
    {
      name: 'last_modified_time',
      type: 'uint64',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'This timestamp identifies the moment when the modification has last been changed. In POSIX time (i.e., number of seconds since January 1st 1970 00:00:00 UTC).',
    },
  ],
  experimental: true,
};

export const stopSelectorSpec: RTMessageSpec = {
  name: 'StopSelector',
  description:
    'Selector for a stop. Either by `stop_id` or `stop_sequence`. At least one of the two values must be provided.<br><br><br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
  fields: [
    {
      name: 'stop_sequence',
      type: 'uint32',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Must be the same as in stop_times.txt in the corresponding GTFS feed.  Either `stop_sequence` or `stop_id` must be provided within a `StopSelector` - both fields cannot be empty.  `stop_sequence` is required for trips that visit the same stop_id more than once (e.g., a loop) to disambiguate which stop the prediction is for.',
      gtfsField: { file: 'stop_times.txt', field: 'stop_sequence' },
    },
    {
      name: 'stop_id',
      type: 'string',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Must be the same as in stops.txt in the corresponding GTFS feed. Either `stop_sequence` or `stop_id` must be provided within a `StopSelector` - both fields cannot be empty.',
      gtfsField: { file: 'stops.txt', field: 'stop_id' },
    },
  ],
  experimental: true,
};

export const selectedTripsSpec: RTMessageSpec = {
  name: 'SelectedTrips',
  description:
    'List of selected trips with an associated shape.<br><br><br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
  fields: [
    {
      name: 'trip_ids',
      type: 'uint32',
      presence: 'Required',
      cardinality: 'Many',
      description:
        'A list of trip_id from the original (CSV) GTFS that are affected by the containing replacement. Need to contain at least one trip_id. A `TripUpdate` with `schedule_relationship=REPLACEMENT` must not already exist for the trip.',
      gtfsField: { file: 'trips.txt', field: 'trip_id' },
    },
    {
      name: 'shape_id',
      type: 'string',
      presence: 'Required',
      cardinality: 'One',
      description:
        'The ID of the new shape for the modified trips in this SelectedTrips. May refer to a new shape added using a `Shape` message in the same GTFS-RT feed, or to an existing shape defined in the GTFS-Static feed’s shapes.txt. If it refers to a `Shape` entity in the real-time feed, the value of this field should be the one of the `shape_id` inside the entity, and _not_ the `id` of `FeedEntity`.',
    },
  ],
  experimental: true,
};

export const replacementStopSpec: RTMessageSpec = {
  name: 'ReplacementStop',
  description:
    'Each `ReplacementStop` message defines a stop that will now be visited by the trip, and optionally specifies the estimated travel time to the stop.<br><br><br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.<br><br>![](images/first_stop_reference.png) _If a modification affects the first stop of the trip, that stop also serves as the reference stop of the modification._',
  fields: [
    {
      name: 'stop_id',
      type: 'string',
      presence: 'Required',
      cardinality: 'One',
      description:
        'The replacement stop ID which will now be visited by the trip. May refer to a new stop added using a GTFS-RT `Stop` message in the same GTFS-RT feed, or to an existing stop defined in the (CSV) GTFS feed’s `stops.txt`. If it refers to a `Shape` entity in the real-time feed, the value of this field should be the one of the `stop_id` inside the entity, and _not_ the `id` of `FeedEntity`. The stop MUST have `location_type=0` (routable stops).',
      gtfsField: { file: 'stops.txt', field: 'stop_id' },
    },
    {
      name: 'travel_time_to_stop',
      type: 'int32',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'The difference in seconds between the arrival time at this stop and the arrival time at the reference stop. The reference stop is the stop prior to `start_stop_selector`. If the modification begins at the first stop of the trip, then the first stop of the trip is the reference stop. <br/><br/>This value MUST be monotonically increasing and may only be a negative number if the first stop of the original trip is the reference stop. <br/><br/>If the value is not supplied, consumers MAY interpolate or infer the `travel_time_to_stop` based on other data.',
    },
  ],
  experimental: true,
};
