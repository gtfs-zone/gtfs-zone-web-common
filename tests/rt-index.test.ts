/**
 * Holds: `RtIndex` resolves predictions against the schedule (stop from
 * stop_sequence, time or delay derived only where the schedule applies), sorts
 * them per stop, indexes vehicles by trip, route and stop, and tallies schedule
 * relationships and current-stop gaps. Keyed by bare trip_id until Phase 4.2.
 */
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';
import { transit_realtime } from 'gtfs-realtime-bindings';

import { RtIndex } from '../src/gtfs/rt-index';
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
    const [p] = rt.predictionsByTrip.get(trips.east0530)!;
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
    const [p] = rt.predictionsByTrip.get(trips.east0530)!;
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
    const [scheduled, skipped] = rt.predictionsByTrip.get(trips.east0530)!;
    assert.equal(scheduled.arrivalEvent.timeFrom, 'derived');
    assert.equal(skipped.scheduleRelationship, StopRel.SKIPPED);
    assert.equal(skipped.arrivalEvent.time, undefined);
    assert.equal(skipped.arrivalEvent.scheduled, syntheticTime('05:33'));

    const [canceled] = rt.predictionsByTrip.get(trips.east0540)!;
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
    const list = rt.predictionsByTrip.get(trips.east0530)!;
    assert.deepEqual(
      list.map((p) => p.stop_id),
      [stops.second]
    );
    assert.equal(list[0].arrivalEvent.scheduled, undefined);
    assert.equal(list[0].arrivalEvent.time, undefined);
  });

  // Today's trip_id keying, which Phase 4.2 replaces: the overwritten update's
  // predictions stay in predictionsByStop.
  it('skips an update with no trip_id and keeps the last one per trip_id', async () => {
    const rt = await indexOf({
      updates: [
        { trip: { routeId, directionId: 0, startTime: '05:30:00' } },
        {
          trip: { tripId: trips.east0530, startDate: serviceDate },
          stopTimeUpdate: [{ stopId: stops.first, arrival: { delay: 1 } }],
        },
        {
          trip: { tripId: trips.east0530, startDate: '20261008' },
          stopTimeUpdate: [{ stopId: stops.first, arrival: { delay: 2 } }],
        },
      ],
    });
    assert.equal(rt.updateByTrip.size, 1);
    assert.equal(
      rt.updateByTrip.get(trips.east0530)?.trip?.startDate,
      '20261008'
    );
    assert.deepEqual(
      rt.predictionsByTrip.get(trips.east0530)!.map((p) => p.delay),
      [2]
    );
    assert.deepEqual(
      rt.predictionsByStop.get(stops.first)!.map((p) => p.delay),
      [1, 2]
    );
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
      rt.vehiclesByTrip.get(trips.east0530)!.map((v) => v.key),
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
    const [byStop] = rt.vehiclesByTrip.get(trips.east0530)!;
    const [derived] = rt.vehiclesByTrip.get(trips.east0540)!;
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
