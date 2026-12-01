/** Shape: an experimental entity carrying a shape the schedule lacks. */

import type { RTMessageSpec } from '../types';

export const shapeSpec: RTMessageSpec = {
  name: 'Shape',
  description:
    'Describes the physical path that a vehicle takes when the shape is not part of the (CSV) GTFS, such as for an ad-hoc detour. Shapes belong to Trips and consist of an encoded polyline for more efficient transmission. Shapes do not need to intercept the location of Stops exactly, but all Stops on a trip should lie within a small distance of the shape for that trip, i.e. close to straight line segments connecting the shape points.<br><br><br><br>**Caution:** this message is still **experimental**, and subject to change. It may be formally adopted in the future.',
  fields: [
    {
      name: 'shape_id',
      type: 'string',
      presence: 'Required',
      cardinality: 'One',
      description:
        'Identifier of the shape. Must be different than any `shape_id` defined in the (CSV) GTFS. <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.',
      experimental: true,
    },
    {
      name: 'encoded_polyline',
      type: 'string',
      presence: 'Required',
      cardinality: 'One',
      description:
        "Encoded polyline representation of the shape. This polyline must contain at least two points and represent the full shape of the trip where it's used. For more information about encoded polylines, see https://developers.google.com/maps/documentation/utilities/polylinealgorithm <br><br>**Caution:** this field is still **experimental**, and subject to change. It may be formally adopted in the future.",
      experimental: true,
    },
  ],
  experimental: true,
};
