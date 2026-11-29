/**
 * Holds: stop-level changes in a StopTimeUpdate. An assigned stop indexes the
 * prediction under both stops; stop_headsign, pickup and drop-off are reported
 * against the scheduled stop_time; `scheduled_time` stands in for the schedule
 * where it has no time; an UNSCHEDULED (frequency) stop shows no stop_times
 * clock.
 */
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import { RtIndex, type Prediction } from '../src/gtfs/rt-index';
import { adoptFeedTimezone } from '../src/gtfs/feed-time';
import type { GTFSScheduled } from '../src/gtfs/scheduled';
import {
  stopTimeChangeTexts,
  stopTimeChanges,
} from '../src/gtfs/stop-time-changes';
import {
  SYNTHETIC,
  feedMessage,
  pollOnce,
  sessionOf,
  syntheticSchedule,
  syntheticTime,
  tripUpdateEntity,
} from './rt-fixture';

const { trips, stops, serviceDate } = SYNTHETIC;

let schedule: GTFSScheduled;

beforeEach(() => {
  schedule = syntheticSchedule([trips.east0530]);
  adoptFeedTimezone(schedule);
});

afterEach(() => {
  adoptFeedTimezone(null);
  vi.unstubAllGlobals();
});

async function indexOf(
  updates: Record<string, unknown>[],
  feed: GTFSScheduled | null = schedule
): Promise<RtIndex> {
  const poll = await pollOnce({
    tripUpdates: feedMessage(
      updates.map((u, i) => tripUpdateEntity(`tu${i}`, u))
    ),
  });
  return new RtIndex(sessionOf(poll, feed), syntheticTime('05:00'));
}

function only(rt: RtIndex): Prediction[] {
  assert.equal(rt.entries.length, 1);
  return rt.entries[0].predictions;
}

const scheduledTrip = { tripId: trips.east0530, startDate: serviceDate };

describe('assigned stop', () => {
  it('indexes the prediction under the scheduled and the assigned stop', async () => {
    const rt = await indexOf([
      {
        trip: scheduledTrip,
        stopTimeUpdate: [
          {
            stopSequence: 2,
            arrival: { delay: 60 },
            stopTimeProperties: { assignedStopId: 's02b' },
          },
          {
            stopSequence: 3,
            stopTimeProperties: { assignedStopId: stops.third },
          },
        ],
      },
    ]);
    const [moved, same] = only(rt);
    assert.equal(moved.stop_id, stops.second);
    assert.equal(moved.assignedStopId, 's02b');
    assert.deepEqual(rt.predictionsByStop.get(stops.second), [moved]);
    assert.deepEqual(rt.predictionsByStop.get('s02b'), [moved]);
    assert.equal(
      same.assignedStopId,
      undefined,
      'an assigned stop equal to the scheduled one is no change'
    );
    assert.deepEqual(
      rt.upcomingAtStops([stops.second, 's02b'], 10),
      [moved],
      'a station over both platforms lists it once'
    );
  });
});

describe('stop time properties', () => {
  it('reports headsign, pickup and drop-off only where they differ from the schedule', async () => {
    const times = schedule.stopTimesByTrip.get(trips.east0530)!;
    times[1].drop_off_type = 1;
    const rt = await indexOf([
      {
        trip: scheduledTrip,
        stopTimeUpdate: [
          {
            stopSequence: 1,
            stopTimeProperties: {
              stopHeadsign: 'Downtown',
              pickupType: 'NONE',
              dropOffType: 'REGULAR',
            },
          },
          {
            stopSequence: 2,
            departureOccupancyStatus: 'FULL',
            stopTimeProperties: { pickupType: 'REGULAR', dropOffType: 'NONE' },
          },
        ],
      },
    ]);
    const [first, second] = only(rt).map((p) => stopTimeChanges(schedule, p));
    assert.deepEqual(first.headsign, { value: 'Downtown', changed: true });
    assert.deepEqual(first.pickupType, { value: 1, changed: true });
    assert.equal(first.dropOffType, undefined, 'regular, as scheduled');
    assert.equal(first.occupancy, undefined);

    assert.equal(second.pickupType, undefined);
    assert.equal(second.dropOffType, undefined, 'none, as scheduled');
    assert.equal(second.occupancy, 5);
    assert.equal(stopTimeChangeTexts(second).length, 1);
  });

  it('without a schedule, reports what is not regular service, unmarked', async () => {
    const rt = await indexOf(
      [
        {
          trip: { ...scheduledTrip, scheduleRelationship: 'NEW' },
          stopTimeUpdate: [
            {
              stopId: stops.first,
              stopTimeProperties: {
                stopHeadsign: 'Downtown',
                pickupType: 'PHONE_AGENCY',
                dropOffType: 'REGULAR',
              },
            },
          ],
        },
      ],
      null
    );
    const changes = stopTimeChanges(null, only(rt)[0]);
    assert.deepEqual(changes.headsign, { value: 'Downtown', changed: false });
    assert.deepEqual(changes.pickupType, { value: 2, changed: false });
    assert.equal(changes.dropOffType, undefined);
  });
});

describe('scheduled_time', () => {
  it('stands in for the schedule on a trip it lacks, and derives the delay', async () => {
    const rt = await indexOf(
      [
        {
          trip: { tripId: 'added-1', scheduleRelationship: 'NEW' },
          stopTimeUpdate: [
            {
              stopId: stops.first,
              departure: {
                time: syntheticTime('06:02'),
                scheduledTime: syntheticTime('06:00'),
              },
            },
          ],
        },
      ],
      null
    );
    const ev = only(rt)[0].departureEvent;
    assert.equal(ev.scheduled, syntheticTime('06:00'));
    assert.equal(ev.scheduledFrom, 'feed');
    assert.equal(ev.scheduledText, undefined);
    assert.equal(ev.delay, 120);
    assert.equal(ev.delayFrom, 'derived');
  });

  it('wins over the copied trip on a DUPLICATED trip', async () => {
    const rt = await indexOf([
      {
        trip: { ...scheduledTrip, scheduleRelationship: 'DUPLICATED' },
        tripProperties: { tripId: 'dup-1', startTime: '07:30:00' },
        stopTimeUpdate: [
          {
            stopSequence: 1,
            arrival: { scheduledTime: syntheticTime('07:30') },
          },
        ],
      },
    ]);
    const ev = only(rt)[0].arrivalEvent;
    assert.equal(ev.scheduledFrom, 'feed');
    assert.equal(ev.scheduled, syntheticTime('07:30'));
    assert.equal(ev.scheduledText, undefined);
  });

  it('leaves a scheduled trip on its stop_times', async () => {
    const rt = await indexOf([
      {
        trip: scheduledTrip,
        stopTimeUpdate: [
          {
            stopSequence: 1,
            arrival: { delay: 0, scheduledTime: syntheticTime('09:00') },
          },
        ],
      },
    ]);
    const ev = only(rt)[0].arrivalEvent;
    assert.equal(ev.scheduledFrom, 'schedule');
    assert.equal(ev.scheduled, syntheticTime('05:30'));
  });
});

describe('UNSCHEDULED stop', () => {
  it('shows no stop_times clock and derives nothing', async () => {
    const rt = await indexOf([
      {
        trip: { ...scheduledTrip, scheduleRelationship: 'UNSCHEDULED' },
        stopTimeUpdate: [
          {
            stopSequence: 2,
            scheduleRelationship: 'UNSCHEDULED',
            arrival: { time: syntheticTime('05:41') },
          },
        ],
      },
    ]);
    const p = only(rt)[0];
    assert.equal(p.scheduleRelationship, 3);
    assert.equal(p.arrivalEvent.scheduledText, undefined);
    assert.equal(p.arrivalEvent.scheduled, undefined);
    assert.equal(p.arrivalEvent.delay, undefined);
    assert.equal(p.arrivalEvent.time, syntheticTime('05:41'));
  });
});
