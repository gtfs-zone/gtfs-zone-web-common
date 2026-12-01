/** Stop: an experimental entity adding a stop, and its WheelchairBoarding enum. */

import type { RTEnumSpec, RTMessageSpec } from '../types';

export const stopSpec: RTMessageSpec = {
  name: 'Stop',
  description:
    'Represents a new Stop added to the feed dynamically. All fields are as described in the (CSV) GTFS specification. The location type of the new stop is `0` (routable stop).<br><br><br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
  fields: [
    {
      name: 'stop_id',
      type: 'string',
      presence: 'Required',
      cardinality: 'One',
      description:
        'Identifier of the stop. Must be different than any `stop_id` defined in the (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'stop_id' },
    },
    {
      name: 'stop_code',
      type: 'TranslatedString',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'See definition of [stops.stop_code](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'stop_code' },
    },
    {
      name: 'stop_name',
      type: 'TranslatedString',
      presence: 'Required',
      cardinality: 'One',
      description:
        'See definition of [stops.stop_name](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'stop_name' },
    },
    {
      name: 'tts_stop_name',
      type: 'TranslatedString',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'See definition of [stops.tts_stop_name](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'tts_stop_name' },
    },
    {
      name: 'stop_desc',
      type: 'TranslatedString',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'See definition of [stops.stop_desc](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'stop_desc' },
    },
    {
      name: 'stop_lat',
      type: 'float',
      presence: 'Required',
      cardinality: 'One',
      description:
        'See definition of [stops.stop_lat](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'stop_lat' },
    },
    {
      name: 'stop_lon',
      type: 'float',
      presence: 'Required',
      cardinality: 'One',
      description:
        'See definition of [stops.stop_lon](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'stop_lon' },
    },
    {
      name: 'zone_id',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'See definition of [stops.zone_id](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'zone_id' },
    },
    {
      name: 'stop_url',
      type: 'TranslatedString',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'See definition of [stops.stop_url](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'stop_url' },
    },
    {
      name: 'parent_station',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'See definition of [stops.parent_station](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'parent_station' },
    },
    {
      name: 'stop_timezone',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'See definition of [stops.stop_timezone](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'stop_timezone' },
    },
    {
      name: 'wheelchair_boarding',
      type: 'WheelchairBoarding',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'See definition of [stops.wheelchair_boarding](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      enumName: 'WheelchairBoarding',
      gtfsField: { file: 'stops.txt', field: 'wheelchair_boarding' },
    },
    {
      name: 'level_id',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'See definition of [stops.level_id](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'level_id' },
    },
    {
      name: 'platform_code',
      type: 'TranslatedString',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'See definition of [stops.platform_code](https://github.com/google/transit/blob/master/gtfs/spec/en/reference.md#stopstxt) in (CSV) GTFS.',
      gtfsField: { file: 'stops.txt', field: 'platform_code' },
    },
  ],
  experimental: true,
};

export const wheelchairBoardingSpec: RTEnumSpec = {
  name: 'WheelchairBoarding',
  description: '',
  values: [
    {
      value: 'UNKNOWN',
      label: 'Unknown',
      description: 'No accessibility information for the stop.',
    },
    {
      value: 'AVAILABLE',
      label: 'Available',
      description:
        'Some vehicles at this stop can be boarded by a rider in a wheelchair.',
    },
    {
      value: 'NOT_AVAILABLE',
      label: 'Not available',
      description: 'Wheelchair boarding is not possible at this stop.',
    },
  ],
};
