/**
 * Holds: a vehicle with no position says so instead of showing coordinates,
 * and the descriptor, occupancy and traffic rows show only what the feed sent.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import type { VehiclePosition } from '../src/gtfs/rt-types';
import { vehicleProps } from '../src/gtfs/vehicle-props';

const BASE: VehiclePosition = {
  key: 'v1',
  vehicleId: 'v1',
  entityId: 'e1',
  raw: {},
};

function render(vehicle: Partial<VehiclePosition>): string {
  return vehicleProps({ ...BASE, ...vehicle }).join('');
}

describe('vehicleProps', () => {
  it('says no position was reported when there are no coordinates', () => {
    assert.match(render({}), /No position reported/);
    assert.match(render({ lat: 41.5, lon: -93.7 }), /41\.50000, -93\.70000/);
  });

  it('shows odometer, traffic, plate and wheelchair access when sent', () => {
    const html = render({
      odometer: 123_456,
      congestionLevel: 1,
      licensePlate: 'AB 123',
      wheelchairAccessible: 3,
    });
    assert.match(html, /123\.5 km/);
    assert.match(html, /Running smoothly/);
    assert.match(html, /AB 123/);
    assert.match(html, /Not accessible/);
  });

  it('leaves out the rows the feed did not send', () => {
    const html = render({ wheelchairAccessible: 0 });
    for (const label of [
      'Odometer',
      'Traffic',
      'License plate',
      'Wheelchair access',
    ]) {
      assert.doesNotMatch(html, new RegExp(label));
    }
  });
});

describe('occupancy row', () => {
  it('joins the status and percentage', () => {
    assert.match(
      render({ occupancyStatus: 2, occupancyPercentage: 45 }),
      /Few seats available, 45%/
    );
    assert.match(render({ occupancyPercentage: 0 }), />0%</);
    assert.doesNotMatch(render({}), /Occupancy/);
  });
});
