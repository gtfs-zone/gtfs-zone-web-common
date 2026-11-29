/**
 * Holds: `RtIndex` resolves predictions against the schedule (stop from
 * stop_sequence, time or delay derived only where the schedule applies), sorts
 * them per stop, indexes vehicles by trip, route and stop, and tallies schedule
 * relationships and current-stop gaps. Each trip update gets the shortest
 * trip key unique in its poll, and links resolve through it.
 */
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';
import { transit_realtime } from 'gtfs-realtime-bindings';

import { RtIndex, type Prediction } from '../src/gtfs/rt-index';
import { tripLocationKey } from '../src/gtfs/tree-location';
import { adoptFeedTimezone } from '../src/gtfs/feed-time';
import type { GTFSScheduled } from '../src/gtfs/scheduled';
import {
  SYNTHETIC,
  feedMessage,
  pollOnce,
  sessionOf,
  syntheticSchedule,
  syntheticTime,
  tripUpdateEntity,
  vehicleEntity,
} from './rt-fixture';

const { trips, stops, serviceDate, routeId } = SYNTHETIC;
const POSITION = { latitude: 41.59, longitude: -93.7 };
const TripRel = transit_realtime.TripDescriptor.ScheduleRelationship;
const StopRel = transit_realtime.TripUpdate.StopTimeUpdate.ScheduleRelationship;

let schedule: GTFSScheduled;

beforeEach(() => {
  schedule = syntheticSchedule([trips.east0530, trips.east0540]);
  adoptFeedTimezone(schedule);
});

afterEach(() => {
  adoptFeedTimezone(null);
  vi.unstubAllGlobals();
});

async function indexOf(
  options: {
    updates?: Record<string, unknown>[];
    vehicles?: Record<string, unknown>[];
    schedule?: GTFSScheduled | null;
    now?: number;
  } = {}
): Promise<RtIndex> {
  const poll = await pollOnce({
    tripUpdates: feedMessage(
      (options.updates ?? []).map((u, i) => tripUpdateEntity(`tu${i}`, u))
    ),
    vehicles: feedMessage(
      (options.vehicles ?? []).map((v, i) => vehicleEntity(`v${i}`, v))
    ),
  });
  return new RtIndex(
    sessionOf(
      poll,
      options.schedule === undefined ? schedule : options.schedule
    ),
    options.now ?? syntheticTime('05:00')
  );
}

/** The predictions of the one update keyed for a trip_id. */
function predictionsOf(rt: RtIndex, tripId: string): Prediction[] {
  const list = rt.updatesByTripId.get(tripId) ?? [];
  assert.equal(list.length, 1);
  return list[0].predictions;
}

describe('RtIndex predictions', () => {
  it('resolves the stop from stop_sequence and derives the time from a delay', async () => {
    const rt = await indexOf({
      updates: [
        {
          trip: { tripId: trips.east0530, startDate: serviceDate },
          stopTimeUpdate: [{ stopSequence: 2, arrival: { delay: 120 } }],
        },
      ],
    });
    const [p] = predictionsOf(rt, trips.east0530);
    assert.equal(p.stop_id, stops.second);
    assert.equal(p.stop_sequence, 2);
    assert.equal(p.delay, 120);
    assert.equal(p.arrival, undefined);
    assert.equal(p.arrivalEvent.scheduledText, '05:33:00');
    assert.equal(p.arrivalEvent.scheduled, syntheticTime('05:33'));
    assert.equal(p.arrivalEvent.time, syntheticTime('05:35'));
    assert.equal(p.arrivalEvent.timeFrom, 'derived');
    assert.equal(p.time, syntheticTime('05:35'));
    assert.equal(p.schedule.serviceDateInferred, false);
    assert.deepEqual(rt.predictionsByStop.get(stops.second), [p]);
  });

  it('derives the delay from a time, matching by stop_id', async () => {
    const rt = await indexOf({
      updates: [
        {
          trip: { tripId: trips.east0530 },
          stopTimeUpdate: [
            {
              stopId: stops.third,
              departure: { time: syntheticTime('05:34') },
            },
          ],
        },
      ],
    });
    const [p] = predictionsOf(rt, trips.east0530);
    assert.equal(p.stop_sequence, undefined);
    assert.equal(p.schedule.stopTime?.stop_sequence, 3);
    assert.equal(p.schedule.serviceDateInferred, true);
    assert.equal(p.departureEvent.delay, -60);
    assert.equal(p.departureEvent.delayFrom, 'derived');
    assert.equal(p.delay, undefined);
  });

  it('sorts each stop by time across trips', async () => {
    const at = (tripId: string, hhmm: string) => ({
      trip: { tripId, startDate: serviceDate },
      stopTimeUpdate: [
        { stopId: stops.second, arrival: { time: syntheticTime(hhmm) } },
      ],
    });
    const rt = await indexOf({
      updates: [at(trips.east0540, '05:43'), at(trips.east0530, '05:33')],
    });
    assert.deepEqual(
      rt.predictionsByStop.get(stops.second)!.map((p) => p.trip_id),
      [trips.east0530, trips.east0540]
    );
    assert.deepEqual(
      rt
        .upcomingAtStop(stops.second, 5, syntheticTime('05:40'))
        .map((p) => p.trip_id),
      [trips.east0540]
    );
  });

  it('derives nothing for a SKIPPED stop or a CANCELED trip', async () => {
    const rt = await indexOf({
      updates: [
        {
          trip: { tripId: trips.east0530, startDate: serviceDate },
          stopTimeUpdate: [
            { stopSequence: 1, arrival: { delay: 60 } },
            {
              stopSequence: 2,
              scheduleRelationship: 'SKIPPED',
              arrival: { delay: 60 },
            },
          ],
        },
        {
          trip: {
            tripId: trips.east0540,
            startDate: serviceDate,
            scheduleRelationship: 'CANCELED',
          },
          stopTimeUpdate: [{ stopSequence: 1, arrival: { delay: 60 } }],
        },
      ],
    });
    const [scheduled, skipped] = predictionsOf(rt, trips.east0530);
    assert.equal(scheduled.arrivalEvent.timeFrom, 'derived');
    assert.equal(skipped.scheduleRelationship, StopRel.SKIPPED);
    assert.equal(skipped.arrivalEvent.time, undefined);
    assert.equal(skipped.arrivalEvent.scheduled, syntheticTime('05:33'));

    const [canceled] = predictionsOf(rt, trips.east0540);
    assert.equal(canceled.tripScheduleRelationship, TripRel.CANCELED);
    assert.equal(canceled.arrivalEvent.time, undefined);

    assert.equal(rt.relationships.updateTrips.get(TripRel.CANCELED), 1);
    assert.equal(rt.relationships.stopTimes.get(StopRel.SKIPPED), 1);
    assert.equal(rt.relationships.reported, 1);
  });

  it('without a schedule, keeps stop_id updates and drops sequence-only ones', async () => {
    const rt = await indexOf({
      schedule: null,
      updates: [
        {
          trip: { tripId: trips.east0530, startDate: serviceDate },
          stopTimeUpdate: [
            { stopSequence: 1, arrival: { delay: 60 } },
            { stopId: stops.second, arrival: { delay: 60 } },
          ],
        },
      ],
    });
    const list = predictionsOf(rt, trips.east0530);
    assert.deepEqual(
      list.map((p) => p.stop_id),
      [stops.second]
    );
    assert.equal(list[0].arrivalEvent.scheduled, undefined);
    assert.equal(list[0].arrivalEvent.time, undefined);
  });
});

describe('RtIndex trip keys', () => {
  const at = (trip: Record<string, unknown>, delay: number) => ({
    trip,
    stopTimeUpdate: [{ stopId: stops.first, arrival: { delay } }],
  });

  it('keeps two service days of one trip_id apart', async () => {
    const rt = await indexOf({
      updates: [
        at({ tripId: trips.east0530, startDate: serviceDate }, 1),
        at({ tripId: trips.east0530, startDate: '20261008' }, 2),
      ],
    });
    const [today, tomorrow] = rt.updatesByTripId.get(trips.east0530)!;
    assert.deepEqual(today.loc, {
      type: 'trip',
      trip_id: trips.east0530,
      start_date: serviceDate,
      route_id: routeId,
    });
    assert.equal(tomorrow.loc?.start_date, '20261008');
    assert.equal(rt.updateOn(trips.east0530, serviceDate), today);
    assert.equal(rt.updateOn(trips.east0530, '20261008'), tomorrow);
    assert.equal(rt.updateOn(trips.east0530, '20261009'), undefined);
    assert.equal(
      rt.entryFor({ type: 'trip', trip_id: trips.east0530 }),
      today,
      'an undated link takes the current service day'
    );
    assert.deepEqual(
      rt.predictionsByStop.get(stops.first)!.map((p) => p.delay),
      [1, 2]
    );
    assert.deepEqual(rt.collisions, []);
  });

  it('adds the start time for a frequency trip run twice in a day', async () => {
    const rt = await indexOf({
      updates: [
        at(
          {
            tripId: trips.east0530,
            startDate: serviceDate,
            startTime: '05:30:00',
          },
          1
        ),
        at(
          {
            tripId: trips.east0530,
            startDate: serviceDate,
            startTime: '06:30:00',
          },
          2
        ),
        at(
          {
            tripId: trips.east0540,
            startDate: serviceDate,
            startTime: '05:40:00',
          },
          3
        ),
      ],
    });
    const [first, second] = rt.updatesByTripId.get(trips.east0530)!;
    assert.equal(first.loc?.start_time, '05:30:00');
    assert.equal(second.loc?.start_time, '06:30:00');
    assert.equal(
      rt.updatesByTripId.get(trips.east0540)![0].loc?.start_time,
      undefined,
      'a trip run once that day needs no start time'
    );
    assert.equal(rt.updateOn(trips.east0530, serviceDate, '06:30:00'), second);
    assert.equal(rt.entryFor(second.loc!), second);
  });

  it('keys an update with no trip_id by route, direction, day and start', async () => {
    const rt = await indexOf({
      updates: [
        {
          trip: {
            routeId,
            directionId: 0,
            startDate: serviceDate,
            startTime: '05:30:00',
          },
          stopTimeUpdate: [{ stopId: stops.second, arrival: { delay: 30 } }],
        },
        { trip: { routeId } },
      ],
    });
    const [keyed, unnamed] = rt.entries;
    assert.deepEqual(keyed.loc, {
      type: 'trip',
      route_id: routeId,
      direction_id: '0',
      start_date: serviceDate,
      start_time: '05:30:00',
    });
    assert.equal(keyed.predictions[0].trip_id, '');
    assert.deepEqual(rt.predictionsByStop.get(stops.second), [
      keyed.predictions[0],
    ]);
    assert.equal(
      rt.entryFor({
        type: 'trip',
        route_id: routeId,
        start_time: '05:30:00',
      }),
      keyed
    );
    assert.equal(unnamed.loc, undefined, 'a descriptor naming no trip');
    assert.equal(unnamed.key, JSON.stringify(['entity', 'tu1']));
  });

  it('reports two updates sharing a whole descriptor and keys them by entity', async () => {
    const trip = { tripId: trips.east0530, startDate: serviceDate };
    const rt = await indexOf({ updates: [at(trip, 1), at(trip, 2)] });
    assert.deepEqual(rt.collisions, [
      {
        loc: {
          type: 'trip',
          trip_id: trips.east0530,
          start_date: serviceDate,
          route_id: routeId,
        },
        entityIds: ['tu0', 'tu1'],
      },
    ]);
    const [a, b] = rt.entries;
    assert.equal(a.loc?.entity_id, 'tu0');
    assert.equal(b.loc?.entity_id, 'tu1');
    assert.equal(rt.entryByKey.get(tripLocationKey(b.loc!)), b);
    assert.equal(
      rt.entryFor({ type: 'trip', trip_id: trips.east0530, entity_id: 'tu1' }),
      b
    );
  });

  it('keys a DUPLICATED update by the duplicate trip_id', async () => {
    const rt = await indexOf({
      updates: [
        {
          trip: {
            tripId: trips.east0530,
            startDate: serviceDate,
            scheduleRelationship: 'DUPLICATED',
          },
          tripProperties: { tripId: 'dup-1', startTime: '07:30:00' },
        },
        {
          trip: {
            tripId: trips.east0530,
            startDate: serviceDate,
            scheduleRelationship: 'DUPLICATED',
          },
          tripProperties: { startTime: '08:30:00' },
        },
      ],
    });
    const [named, unnamed] = rt.entries;
    assert.equal(named.loc?.trip_id, 'dup-1');
    assert.equal(named.loc?.start_time, undefined);
    assert.equal(unnamed.loc?.trip_id, trips.east0530);
    assert.equal(unnamed.loc?.start_time, '08:30:00');
  });

  it('links a vehicle to the update of its day', async () => {
    const rt = await indexOf({
      updates: [
        at({ tripId: trips.east0530, startDate: serviceDate }, 1),
        at({ tripId: trips.east0530, startDate: '20261008' }, 2),
      ],
      vehicles: [
        {
          vehicle: { id: 'a' },
          trip: { tripId: trips.east0530, startDate: '20261008' },
          position: POSITION,
        },
      ],
    });
    const [, tomorrow] = rt.entries;
    const [vehicle] = rt.vehiclesByKey.get(tomorrow.key)!;
    assert.equal(rt.entryForVehicle(vehicle), tomorrow);
    assert.deepEqual(rt.vehicleLocation(vehicle), tomorrow.loc);
  });
});

describe('RtIndex vehicles', () => {
  it('indexes by trip, by the scheduled route and at a STOPPED_AT stop', async () => {
    const rt = await indexOf({
      vehicles: [
        {
          vehicle: { id: 'a' },
          trip: { tripId: trips.east0530, scheduleRelationship: 'SCHEDULED' },
          position: POSITION,
          currentStopSequence: 2,
          currentStatus: 'STOPPED_AT',
        },
        {
          vehicle: { id: 'b' },
          trip: { routeId: 'flex' },
          position: POSITION,
        },
      ],
    });
    assert.deepEqual(
      rt.vehiclesByKey
        .get(
          tripLocationKey({
            type: 'trip',
            trip_id: trips.east0530,
          })
        )!
        .map((v) => v.key),
      ['a']
    );
    assert.deepEqual(
      rt.vehiclesByRoute.get(routeId)!.map((v) => v.key),
      ['a']
    );
    assert.deepEqual(
      rt.vehiclesByRoute.get('flex')!.map((v) => v.key),
      ['b']
    );
    assert.deepEqual(
      rt.vehiclesAtStop.get(stops.second)!.map((v) => v.key),
      ['a']
    );
    assert.equal(rt.relationships.vehicleTrips.get(TripRel.SCHEDULED), 1);
    assert.deepEqual(rt.gaps, {
      vehicles: 2,
      missingStopSequence: 1,
      resolvedFromStopId: 0,
      stopSequenceDerived: 0,
    });
  });

  it('places a vehicle by stop_id, else by its trip predictions', async () => {
    const rt = await indexOf({
      now: syntheticTime('05:32'),
      updates: [
        {
          trip: { tripId: trips.east0540, startDate: serviceDate },
          stopTimeUpdate: [
            { stopSequence: 1, departure: { time: syntheticTime('05:30') } },
            { stopSequence: 3, arrival: { time: syntheticTime('05:36') } },
            { stopSequence: 2, arrival: { time: syntheticTime('05:34') } },
          ],
        },
      ],
      vehicles: [
        {
          vehicle: { id: 'by-stop' },
          trip: { tripId: trips.east0530 },
          position: POSITION,
          stopId: stops.third,
        },
        {
          vehicle: { id: 'derived' },
          trip: { tripId: trips.east0540 },
          position: POSITION,
        },
      ],
    });
    const byKey = (tripId: string) =>
      rt.vehiclesByKey.get(tripLocationKey({ type: 'trip', trip_id: tripId }));
    const [byStop] = byKey(trips.east0530)!;
    const [derived] = rt.vehiclesByKey.get(rt.entries[0].key)!;
    assert.deepEqual(rt.stopSequenceFor(byStop), {
      sequence: 3,
      source: 'stop_id',
      ambiguous: false,
    });
    assert.deepEqual(rt.stopSequenceFor(derived), {
      sequence: 2,
      source: 'derived',
      ambiguous: false,
    });
    assert.deepEqual(rt.gaps, {
      vehicles: 2,
      missingStopSequence: 2,
      resolvedFromStopId: 1,
      stopSequenceDerived: 1,
    });
  });
});
