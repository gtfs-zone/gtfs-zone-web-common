/**
 * Holds: `tripRun` reads what a trip update says about its run, with
 * `trip_properties` ahead of the scheduled trip, the route and direction
 * from the trip a duplicate copies, and that trip's page linked. The trip
 * marks are plain language, with the spec value in the hover.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import { tripRun } from '../src/gtfs/trip-run';
import { TripRelationship, tripRemoved } from '../src/gtfs/rt-types';
import { tripRelationshipMark } from '../src/gtfs/entity-render';
import { entityRow } from '../src/gtfs/entity-row';
import { SYNTHETIC, decodedTripUpdate, syntheticSchedule } from './rt-fixture';

const { trips, routeId, serviceDate, shapeEast } = SYNTHETIC;

describe('tripRun', () => {
  it('builds an added trip from its descriptor and trip_properties', () => {
    const run = tripRun(
      syntheticSchedule([trips.east0530]),
      decodedTripUpdate({
        trip: {
          tripId: 'extra-1',
          routeId,
          directionId: 1,
          startDate: serviceDate,
          startTime: '06:15:00',
          scheduleRelationship: 'NEW',
        },
        tripProperties: {
          tripHeadsign: 'Stadium',
          tripShortName: 'Event 1',
          shapeId: 'event-shape',
        },
      })
    );
    assert.equal(run.relationship, TripRelationship.NEW);
    assert.equal(run.scheduled, undefined);
    assert.equal(run.routeId, routeId);
    assert.equal(run.directionId, '1');
    assert.equal(run.startTime, '06:15:00');
    assert.equal(run.headsign, 'Stadium');
    assert.equal(run.shortName, 'Event 1');
    assert.equal(run.shapeId, 'event-shape');
    assert.equal(run.original, undefined);
  });

  it('takes a duplicate route, direction and shape from the trip it copies', () => {
    const schedule = syntheticSchedule([trips.east0530]);
    const scheduled = schedule.trips.get(trips.east0530)!;
    const run = tripRun(
      schedule,
      decodedTripUpdate({
        trip: {
          tripId: trips.east0530,
          startDate: serviceDate,
          scheduleRelationship: 'DUPLICATED',
        },
        tripProperties: {
          tripId: 'dup-1',
          startDate: '20261008',
          startTime: '07:30:00',
        },
      })
    );
    assert.equal(run.scheduled, scheduled);
    assert.equal(run.routeId, routeId);
    assert.equal(run.directionId, scheduled.direction_id);
    assert.equal(run.headsign, scheduled.headsign);
    assert.equal(run.shapeId, shapeEast);
    assert.equal(run.startDate, '20261008');
    assert.equal(run.startTime, '07:30:00');
    assert.deepEqual(run.original, {
      type: 'trip',
      trip_id: trips.east0530,
      start_date: serviceDate,
      route_id: routeId,
    });
  });

  it('ignores trip_properties start fields outside a duplicate', () => {
    const run = tripRun(
      null,
      decodedTripUpdate({
        trip: {
          tripId: 'added-1',
          routeId,
          startDate: serviceDate,
          startTime: '09:00:00',
          scheduleRelationship: 'ADDED',
        },
        tripProperties: { startTime: '10:00:00' },
      })
    );
    assert.equal(run.startTime, '09:00:00');
    assert.equal(run.directionId, undefined);
    assert.equal(run.headsign, undefined);
  });

  it('leaves the relationship out when the producer did not send it', () => {
    const run = tripRun(
      null,
      decodedTripUpdate({ trip: { tripId: trips.east0530 } })
    );
    assert.equal(run.relationship, undefined);
    assert.equal(run.routeId, undefined);
  });
});

describe('trip marks', () => {
  it('counts CANCELED and DELETED as removed', () => {
    assert.equal(tripRemoved(TripRelationship.CANCELED), true);
    assert.equal(tripRemoved(TripRelationship.DELETED), true);
    assert.equal(tripRemoved(TripRelationship.DUPLICATED), false);
    assert.equal(tripRemoved(undefined), false);
  });

  it('labels the mark in plain language with the spec value in its title', () => {
    const mark = tripRelationshipMark(TripRelationship.CANCELED);
    assert.match(mark, />Canceled</);
    assert.match(mark, /title="[^"]*CANCELED/);
    assert.match(
      tripRelationshipMark(TripRelationship.DUPLICATED),
      />Duplicate</
    );
    assert.equal(tripRelationshipMark(TripRelationship.SCHEDULED), '');
    assert.equal(tripRelationshipMark(undefined), '');
  });

  it('puts the label class on the row label', () => {
    const row = entityRow(
      { href: () => '#' },
      { label: 'Downtown', labelClass: 'line-through' }
    );
    assert.match(row, /font-medium line-through">Downtown</);
  });
});
