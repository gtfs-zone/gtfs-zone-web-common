/** VehicleDescriptor and its WheelchairAccessible enum. */

import type { RTEnumSpec, RTMessageSpec } from '../types';

export const vehicleDescriptorSpec: RTMessageSpec = {
  name: 'VehicleDescriptor',
  description:
    'Identification information for the vehicle performing the trip.',
  fields: [
    {
      name: 'id',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'Internal system identification of the vehicle. Should be **unique** per vehicle, and is used for tracking the vehicle as it proceeds through the system. This id should not be made visible to the end-user; for that purpose use the **label** field',
    },
    {
      name: 'label',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'User visible label, i.e., something that must be shown to the passenger to help identify the correct vehicle.',
    },
    {
      name: 'license_plate',
      type: 'string',
      presence: 'Optional',
      cardinality: 'One',
      description: 'The license plate of the vehicle.',
    },
    {
      name: 'wheelchair_accessible',
      type: 'WheelchairAccessible',
      presence: 'Optional',
      cardinality: 'One',
      description:
        'If provided, can overwrite the *wheelchair_accessible* value from the static GTFS.',
      enumName: 'WheelchairAccessible',
      gtfsField: { file: 'trips.txt', field: 'wheelchair_accessible' },
    },
  ],
};

export const wheelchairAccessibleSpec: RTEnumSpec = {
  name: 'WheelchairAccessible',
  description:
    'If a particuliar trip is accessible to wheelchair. When available, this value should overwrite the _wheelchair_accessible_ value from the static GTFS.',
  values: [
    {
      value: 'NO_VALUE',
      label: 'No value',
      description:
        "The trip doesn't have information about wheelchair accessibility. This is the **default** behavior. If the static GTFS contains a _wheelchair_accessible_ value, it won't be overwritten.",
    },
    {
      value: 'UNKNOWN',
      label: 'Unknown',
      description:
        'The trip has no accessibility value present. This value will overwrite the value from the GTFS.',
    },
    {
      value: 'WHEELCHAIR_ACCESSIBLE',
      label: 'Accessible',
      description:
        'The trip is wheelchair accessible. This value will overwrite the value from the GTFS.',
    },
    {
      value: 'WHEELCHAIR_INACCESSIBLE',
      label: 'Not accessible',
      description:
        'The trip is **not** wheelchair accessible. This value will overwrite the value from the GTFS.',
    },
  ],
};
