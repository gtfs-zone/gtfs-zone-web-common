/**
 * Holds: experimental `TripModifications` entities are collected from every
 * endpoint, apply to the trips, dates and start times they select (or that a
 * trip update's `modified_trip` names), and render as their own page linked
 * from the Trip updates node and the affected Trip pages.
 */
import { afterEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import { RtIndex } from '../src/gtfs/rt-index';
import {
  modificationsForTrip,
  replacementStopIds,
  selectedShapeIds,
  tripModificationsPage,
} from '../src/gtfs/trip-modifications';
import { tripPage } from '../src/gtfs/trip-page';
import { tripUpdatesPage } from '../src/gtfs/realtime-node-page';
import {
  rtTreeCrumbs,
  scheduledCrumbSource,
  validateTreeLocation,
  type RtTreeSource,
} from '../src/gtfs/breadcrumbs';
import type { FeedSession } from '../src/gtfs/feed-session';
import type { TreePage } from '../src/gtfs/tree-page';
import type { TreeLocation } from '../src/gtfs/tree-location';
import {
  SYNTHETIC,
  alertEntity,
  feedMessage,
  pollOnce,
  sessionOf,
  stopEntity,
  tripModificationsEntity,
  tripUpdateEntity,
} from './rt-fixture';

afterEach(() => {
  vi.unstubAllGlobals();
});

const { east0530, east0540, west0530 } = SYNTHETIC.trips;

/** A detour of the two eastbound trips on the synthetic service date. */
const DETOUR = {
  selectedTrips: [{ tripIds: [east0530, east0540], shapeId: 'detour-1' }],
  serviceDates: [SYNTHETIC.serviceDate],
  modifications: [
    {
      startStopSelector: { stopId: SYNTHETIC.stops.second },
      endStopSelector: { stopSequence: 3 },
      propagatedModificationDelay: 120,
      replacementStops: [{ stopId: 'tmp-1', travelTimeToStop: 90 }],
      serviceAlertId: 'al1',
      lastModifiedTime: 1_790_000_000,
    },
  ],
};

const TEMP_STOP = {
  stopId: 'tmp-1',
  stopName: { translation: [{ text: 'Temporary stop' }] },
  stopLat: 41.59,
  stopLon: -93.7,
};

/** Section bodies with `&quot;` restored, so `data-nav` JSON can be matched. */
function html(page: TreePage): string {
  return unquote(page.sections.map((s) => s.body ?? '').join('\n'));
}

function unquote(markup: string | undefined): string {
  return (markup ?? '').replaceAll('&quot;', '"');
}

const ctx = (session: FeedSession) => ({
  session,
  href: (state: unknown) => `#${JSON.stringify(state)}`,
});

async function detourSession(extra: Record<string, unknown>[] = []) {
  const poll = await pollOnce({
    tripUpdates: feedMessage([
      tripModificationsEntity('tm1', DETOUR),
      stopEntity('st', TEMP_STOP),
      ...extra,
    ]),
    alerts: feedMessage([
      alertEntity('al1', {
        headerText: { translation: [{ text: 'Main St closed' }] },
      }),
    ]),
  });
  return sessionOf(poll);
}

describe('poller', () => {
  it('collects trip modifications by entity id, first endpoint winning', async () => {
    const { extras } = await pollOnce({
      vehicles: feedMessage([tripModificationsEntity('tm1', DETOUR)]),
      tripUpdates: feedMessage([
        tripModificationsEntity('tm1', { serviceDates: ['20990101'] }),
        tripModificationsEntity('tm2', { serviceDates: ['20990101'] }),
      ]),
    });
    assert.deepEqual(
      extras.tripModifications.map((m) => [m.id, m.modifications.serviceDates]),
      [
        ['tm1', [SYNTHETIC.serviceDate]],
        ['tm2', ['20990101']],
      ]
    );
  });
});

describe('modificationsForTrip', () => {
  it('matches selected trips on their service date and start time', async () => {
    const session = await detourSession();
    const records = session.tripModifications;
    const ids = (q: Parameters<typeof modificationsForTrip>[1]) =>
      modificationsForTrip(records, q).map((m) => m.record.id);

    assert.deepEqual(ids({ tripId: east0540 }), ['tm1']);
    assert.deepEqual(
      ids({ tripId: east0530, startDate: SYNTHETIC.serviceDate }),
      ['tm1']
    );
    assert.deepEqual(ids({ tripId: east0530, startDate: '20261008' }), []);
    assert.deepEqual(ids({ tripId: west0530 }), []);
    assert.equal(
      modificationsForTrip(records, { tripId: east0530 })[0].selected?.shapeId,
      'detour-1'
    );
  });

  it('honours start_times for a frequency trip', async () => {
    const poll = await pollOnce({
      tripUpdates: feedMessage([
        tripModificationsEntity('tm', {
          selectedTrips: [{ tripIds: ['freq'] }],
          startTimes: ['08:00:00'],
        }),
      ]),
    });
    const records = sessionOf(poll).tripModifications;
    assert.equal(
      modificationsForTrip(records, { tripId: 'freq', startTime: '08:00:00' })
        .length,
      1
    );
    assert.equal(
      modificationsForTrip(records, { tripId: 'freq', startTime: '09:00:00' })
        .length,
      0
    );
  });

  it('follows modified_trip to the record and the affected trip', async () => {
    const session = await detourSession();
    const matches = modificationsForTrip(session.tripModifications, {
      tripId: 'replacement-1',
      modifiedTrip: { modificationsId: 'tm1', affectedTripId: east0540 },
    });
    assert.equal(matches.length, 1);
    assert.equal(matches[0].selected?.shapeId, 'detour-1');
  });

  it('lists the shapes and replacement stops for the map', async () => {
    const session = await detourSession();
    const m = session.tripModifications.get('tm1')!.modifications;
    assert.deepEqual(selectedShapeIds(m), ['detour-1']);
    assert.deepEqual(replacementStopIds(m), ['tmp-1']);
  });
});

describe('tree location', () => {
  it('validates against the session and hangs under Trip updates', async () => {
    const session = await detourSession();
    const source: RtTreeSource = {
      ...scheduledCrumbSource(null),
      hasFeedInfo: () => false,
      vehicle: () => null,
      alert: () => null,
      tripModifications: (id) =>
        session.tripModifications.has(id) ? { label: 'Detour' } : null,
      realtimeTrip: () => false,
    };
    const loc: TreeLocation = {
      type: 'trip_modifications',
      modifications_id: 'tm1',
    };
    assert.equal(validateTreeLocation(source, loc), true);
    assert.equal(
      validateTreeLocation(source, { ...loc, modifications_id: 'gone' }),
      false
    );
    assert.deepEqual(
      rtTreeCrumbs(source, loc).map((c) => c.label),
      ['Trip updates', 'Detour']
    );
  });
});

describe('page', () => {
  it('renders dates, trips, the change and the raw entity', async () => {
    const session = await detourSession();
    const page = tripModificationsPage(ctx(session), 'tm1');
    assert.equal(page.title, 'Changes to 2 trips');
    assert.equal(page.id, 'tm1');
    const body = html(page);
    assert.match(body, /Oct.* 7, 2026|7 Oct.* 2026/);
    assert.match(body, new RegExp(`"trip_id":"${east0530}"`));
    assert.match(body, /detour-1 \(not in the realtime feed\)/);
    assert.match(body, /Temporary stop/);
    assert.match(body, />1m 30s</);
    assert.match(body, /Main St closed/);
    assert.match(body, /Stop sequence 3/);
    assert.match(body, /Trip modifications \(decoded\)/);
    assert.ok(page.sections.some((s) => s.title === 'Change 1'));
  });

  it('says so when the entity is gone', async () => {
    const session = await detourSession();
    const page = tripModificationsPage(ctx(session), 'gone');
    assert.equal(page.title, 'gone');
  });
});

describe('links', () => {
  it('a selected trip page links the modification under Modified', async () => {
    const session = await detourSession([
      tripUpdateEntity('tu1', {
        trip: { tripId: east0530, startDate: SYNTHETIC.serviceDate },
      }),
    ]);
    const page = tripPage(ctx(session), new RtIndex(session), {
      type: 'trip',
      trip_id: east0530,
      start_date: SYNTHETIC.serviceDate,
    });
    const modified = page.sections.find((s) => s.title === 'Modified');
    assert.ok(modified);
    assert.match(unquote(modified.body), /"modifications_id":"tm1"/);
  });

  it('a replacement trip update links the affected trip', async () => {
    const session = await detourSession([
      tripUpdateEntity('tu2', {
        trip: {
          tripId: 'replacement-1',
          modifiedTrip: { modificationsId: 'tm1', affectedTripId: east0540 },
        },
      }),
    ]);
    const page = tripPage(ctx(session), new RtIndex(session), {
      type: 'trip',
      trip_id: 'replacement-1',
    });
    const modified = page.sections.find((s) => s.title === 'Modified');
    assert.match(unquote(modified?.body), /Affected trip/);
    assert.match(
      unquote(modified?.body),
      new RegExp(`"trip_id":"${east0540}"`)
    );
    assert.match(unquote(modified?.body), /"modifications_id":"tm1"/);
  });

  it('an unrelated trip page has no Modified section', async () => {
    const session = await detourSession([
      tripUpdateEntity('tu3', { trip: { tripId: west0530 } }),
    ]);
    const page = tripPage(ctx(session), new RtIndex(session), {
      type: 'trip',
      trip_id: west0530,
    });
    assert.equal(
      page.sections.find((s) => s.title === 'Modified'),
      undefined
    );
  });

  it('the Trip updates node lists the modifications', async () => {
    const session = await detourSession();
    const page = tripUpdatesPage(ctx(session), new RtIndex(session), {
      endpoint: null,
      modificationsLink: (id) => ({
        type: 'trip_modifications',
        modifications_id: id,
      }),
    });
    const list = page.sections.find((s) => s.title === 'Trip modifications');
    assert.equal((list?.list?.items as readonly unknown[]).length, 1);
  });
});
