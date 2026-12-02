/**
 * Holds: a selection with only realtime endpoints is complete when the app
 * opts in, `clearSchedule` announces a null schedule, and a route or stop the
 * realtime data names validates and renders without a schedule.
 */
import { afterEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import {
  describeMissing,
  isComplete,
  type FeedSelection,
} from '../src/gtfs/feed-selection';
import { FeedSessionBase } from '../src/gtfs/feed-session';
import { realtimeIds } from '../src/gtfs/realtime-ids';
import { RtIndex } from '../src/gtfs/rt-index';
import { routePage } from '../src/gtfs/route-page';
import { stopPage } from '../src/gtfs/stop-page';
import { schedulePage } from '../src/gtfs/schedule-page';
import {
  scheduledCrumbSource,
  validateTreeLocation,
  type RtTreeSource,
} from '../src/gtfs/breadcrumbs';
import type { FeedSession } from '../src/gtfs/feed-session';
import type { TreePage, TreeSection } from '../src/gtfs/tree-page';
import {
  alertEntity,
  feedMessage,
  pollOnce,
  sessionOf,
  tripUpdateEntity,
  vehicleEntity,
} from './rt-fixture';

// The real indicator builds its element in the document, which tests lack.
vi.mock('../src/ui/progress-indicator', () => ({
  feedProgressIndicator: {
    startLoading: () => {},
    updateProgress: () => {},
    finishLoading: () => {},
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A section's list items; the pages here pass plain arrays. */
function listItems(section: TreeSection | undefined): readonly unknown[] {
  const items = section?.list?.items;
  return Array.isArray(items) ? items : [];
}

function pageHtml(page: TreePage): string {
  return page.sections.map((s) => s.body ?? '').join('\n');
}

const RT_ONLY: FeedSelection = {
  scheduled: null,
  realtime: {
    vehiclesUrl: 'https://rt.test/vehicles.pb',
    useCors: false,
    label: 'Realtime',
  },
};

const ARRIVAL = Math.floor(Date.now() / 1000) + 600;

/** Bus 7 stopped at S9 on route R9, an update for its trip, an alert on R9. */
async function realtimeSession(): Promise<FeedSession> {
  const poll = await pollOnce({
    vehicles: feedMessage([
      vehicleEntity('v1', {
        trip: { tripId: 'rt-trip', routeId: 'R9' },
        vehicle: { id: 'bus-7', label: 'Bus 7' },
        position: { latitude: 41.6, longitude: -93.6 },
        stopId: 'S9',
        currentStatus: 1,
      }),
    ]),
    tripUpdates: feedMessage([
      tripUpdateEntity('tu1', {
        trip: { tripId: 'rt-trip', routeId: 'R9' },
        stopTimeUpdate: [{ stopId: 'S9', arrival: { time: ARRIVAL } }],
      }),
    ]),
    alerts: feedMessage([
      alertEntity('al1', {
        informedEntity: [{ routeId: 'R9' }, { stopId: 'S-alert' }],
        headerText: { translation: [{ text: 'Detour on R9' }] },
      }),
    ]),
  });
  return sessionOf(poll);
}

function treeSource(session: FeedSession): RtTreeSource {
  return {
    ...scheduledCrumbSource(null, session),
    hasFeedInfo: () => false,
    vehicle: () => null,
    alert: () => null,
    tripModifications: () => null,
    realtimeTrip: () => false,
  };
}

describe('realtime-only selection', () => {
  it('is complete only when the app allows it', () => {
    assert.equal(isComplete(RT_ONLY), false);
    assert.equal(isComplete(RT_ONLY, { allowRealtimeOnly: true }), true);
    assert.equal(
      isComplete(
        { scheduled: null, realtime: null },
        { allowRealtimeOnly: true }
      ),
      false
    );
  });

  it('names what is missing for the option', () => {
    assert.equal(describeMissing(RT_ONLY), 'Choose a scheduled feed');
    assert.equal(describeMissing(RT_ONLY, { allowRealtimeOnly: true }), '');
    assert.equal(
      describeMissing(
        { scheduled: null, realtime: null },
        { allowRealtimeOnly: true }
      ),
      'Choose a scheduled feed or a realtime endpoint'
    );
  });
});

describe('FeedSessionBase.clearSchedule', () => {
  it('emits scheduleloaded with a null detail, then change', () => {
    const session = new FeedSessionBase();
    const events: string[] = [];
    session.addEventListener('scheduleloaded', (e) => {
      events.push(
        `scheduleloaded:${(e as CustomEvent<unknown>).detail === null}`
      );
    });
    session.addEventListener('change', () => events.push('change'));
    session.clearSchedule();
    assert.deepEqual(events, ['scheduleloaded:true', 'change']);
    assert.equal(session.scheduledFeed, null);
  });
});

describe('realtimeIds', () => {
  it('collects routes and stops from vehicles, updates and alerts', async () => {
    const session = await realtimeSession();
    const ids = realtimeIds(session);
    assert.deepEqual([...ids.routes].sort(), ['R9']);
    assert.deepEqual([...ids.stops].sort(), ['S-alert', 'S9']);
    assert.equal(realtimeIds(session), ids);
  });
});

describe('route and stop without a schedule', () => {
  it('validate only when the realtime data names them', async () => {
    const source = treeSource(await realtimeSession());
    const valid = (loc: Parameters<typeof validateTreeLocation>[1]) =>
      validateTreeLocation(source, loc);
    assert.equal(valid({ type: 'route', route_id: 'R9' }), true);
    assert.equal(valid({ type: 'route', route_id: 'R1' }), false);
    assert.equal(valid({ type: 'stop', stop_id: 'S9' }), true);
    assert.equal(valid({ type: 'stop', stop_id: 'S1' }), false);
    assert.equal(source.route('R9')?.label, 'R9');
  });

  it('render the route note, vehicle, update and alert', async () => {
    const session = await realtimeSession();
    const page = routePage(
      { session, href: () => '#' },
      new RtIndex(session),
      'R9',
      {
        vehicleLink: (v) => ({ type: 'vehicle', vehicle_key: v.key }),
      }
    );
    assert.equal(page.title, 'R9');
    assert.match(pageHtml(page), /Not in the loaded schedule/);
    const list = (title: string) =>
      listItems(page.sections.find((s) => s.title === title));
    assert.equal(list('Vehicles').length, 1);
    assert.equal(list('Trip updates').length, 1);
    assert.equal(list('Alerts').length, 1);
  });

  it('render the stop note, departure and vehicle', async () => {
    const session = await realtimeSession();
    const page = stopPage(
      { session, href: () => '#' },
      new RtIndex(session),
      'S9',
      {
        vehicleLink: (v) => ({ type: 'vehicle', vehicle_key: v.key }),
      }
    );
    assert.equal(page.title, 'S9');
    assert.match(pageHtml(page), /Not in the loaded schedule/);
    const list = (title: string) =>
      listItems(page.sections.find((s) => s.title === title));
    assert.equal(list('Departures').length, 1);
    assert.equal(list('Vehicles at this stop').length, 1);
  });
});

describe('schedule node without a schedule', () => {
  it('offers the add action only when asked', async () => {
    const session = await realtimeSession();
    const ctx = { session, href: () => '#' };
    assert.match(
      pageHtml(schedulePage(ctx, { source: null, addScheduleAction: 'add' })),
      /data-action="add"[^>]*>Add a schedule</
    );
    assert.doesNotMatch(
      pageHtml(schedulePage(ctx, { source: null })),
      /data-action/
    );
  });
});
