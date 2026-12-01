/** FeedMessage, FeedHeader, FeedEntity and the Incrementality enum. */

import type { RTEnumSpec, RTMessageSpec } from '../types';

export const feedMessageSpec: RTMessageSpec = {
  name: 'FeedMessage',
  description:
    'The contents of a feed message. Each message in the stream is obtained as a response to an appropriate HTTP GET request. A realtime feed is always defined with relation to an existing GTFS feed. All the entity ids are resolved with respect to the GTFS feed.',
  fields: [
    {
      name: 'header',
      type: 'FeedHeader',
      presence: 'Required',
      cardinality: 'One',
      description: 'Metadata about this feed and feed message.',
    },
    {
      name: 'entity',
      type: 'FeedEntity',
      presence: 'Conditionally Required',
      cardinality: 'Many',
      description:
        'Contents of the feed.  If there is real-time information available for the transit system, this field must be provided.  If this field is empty, consumers should assume there is no real-time information available for the system.',
    },
  ],
};

export const feedHeaderSpec: RTMessageSpec = {
  name: 'FeedHeader',
  description: 'Metadata about a feed, included in feed messages.',
  fields: [
    {
      name: 'gtfs_realtime_version',
      type: 'string',
      presence: 'Required',
      cardinality: 'One',
      description:
        'Version of the feed specification. The current version is 2.0.',
    },
    {
      name: 'incrementality',
      type: 'Incrementality',
      presence: 'Required',
      cardinality: 'One',
      description: '',
      enumName: 'Incrementality',
    },
    {
      name: 'timestamp',
      type: 'uint64',
      presence: 'Required',
      cardinality: 'One',
      description:
        'This timestamp identifies the moment when the content of this feed has been created (in server time). In POSIX time (i.e., number of seconds since January 1st 1970 00:00:00 UTC). To avoid time skew between systems producing and consuming realtime information it is strongly advised to derive timestamp from a time server. It is completely acceptable to use Stratum 3 or even lower strata servers since time differences up to a couple of seconds are tolerable.',
    },
    {
      name: 'feed_version',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'String that matches the `feed_info.feed_version` from the GTFS feed that the realtime data is based on. Consumers can use this to identify which GTFS feed is currently active or when a new one is available to download.',
    },
  ],
};

export const incrementalitySpec: RTEnumSpec = {
  name: 'Incrementality',
  description:
    'Determines whether the current fetch is incremental.<br><br>* **FULL_DATASET**: this feed update will overwrite all preceding realtime information for the feed. Thus this update is expected to provide a full snapshot of all known realtime information. * **DIFFERENTIAL**: currently, this mode is **unsupported** and behavior is **unspecified** for feeds that use this mode. There are discussions on the [GTFS Realtime mailing list](http://groups.google.com/group/gtfs-realtime) around fully specifying the behavior of DIFFERENTIAL mode and the documentation will be updated when those discussions are finalized.',
  values: [
    { value: 'FULL_DATASET', label: 'Full dataset', description: '' },
    { value: 'DIFFERENTIAL', label: 'Differential', description: '' },
  ],
};

export const feedEntitySpec: RTMessageSpec = {
  name: 'FeedEntity',
  description:
    "A definition (or update) of an entity in the transit feed. If the entity is not being deleted, exactly one of 'trip_update', 'vehicle', 'alert', 'shape', 'stop' or 'trip_modification' fields should be populated.",
  fields: [
    {
      name: 'id',
      type: 'string',
      presence: 'Required',
      cardinality: 'One',
      description:
        'Feed-unique identifier for this entity. The ids are used only to provide incrementality support. The actual entities referenced by the feed must be specified by explicit selectors (see EntitySelector below for more info).',
    },
    {
      name: 'is_deleted',
      type: 'bool',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'Whether this entity is to be deleted. Should be provided only for feeds with Incrementality of DIFFERENTIAL - this field should NOT be provided for feeds with Incrementality of FULL_DATASET.',
    },
    {
      name: 'trip_update',
      type: 'TripUpdate',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Data about the realtime departure delays of a trip.  At least one of the fields trip_update, vehicle, alert, or shape must be provided - all these fields cannot be empty.',
    },
    {
      name: 'vehicle',
      type: 'VehiclePosition',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Data about the realtime position of a vehicle. At least one of the fields trip_update, vehicle, alert, or shape must be provided - all these fields cannot be empty.',
    },
    {
      name: 'alert',
      type: 'Alert',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Data about the realtime alert. At least one of the fields trip_update, vehicle, alert, or shape must be provided - all these fields cannot be empty.',
    },
    {
      name: 'shape',
      type: 'Shape',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'Data about the realtime added shapes, such as for a detour. At least one of the fields trip_update, vehicle, alert, or shape must be provided - all these fields cannot be empty. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
    },
    {
      name: 'stop',
      type: 'Stop',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'A new stop added to the feed dynamically. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
    },
    {
      name: 'trip_modifications',
      type: 'TripModifications',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'List of trips affected by a particular modifications, such as a detour. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
    },
  ],
};
