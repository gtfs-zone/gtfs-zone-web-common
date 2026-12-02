/**
 * Holds: experimental `Stop` and `Shape` entities are collected from every
 * endpoint into one set, a stop the schedule lacks validates and renders from
 * its realtime entity, and a trip update finds the realtime shape it names.
 */
import { afterEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import { decodePolyline } from '../src/util/polyline';
import { RtIndex } from '../src/gtfs/rt-index';
import { stopPage } from '../src/gtfs/stop-page';
import {
  scheduledCrumbSource,
  validateTreeLocation,
  type RtTreeSource,
} from '../src/gtfs/breadcrumbs';
import type { TreePage } from '../src/gtfs/tree-page';
import {
  SYNTHETIC,
  alertEntity,
  feedMessage,
  pollOnce,
  pollRounds,
  sessionOf,
  shapeEntity,
  stopEntity,
  tripUpdateEntity,
  vehicleEntity,
} from './rt-fixture';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Google's documented example: three points. */
const EXAMPLE_POLYLINE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';

const TEMP_STOP = {
  stopId: 'tmp-1',
  stopCode: { translation: [{ text: 'T1', language: 'en' }] },
  stopName: { translation: [{ text: 'Temporary stop', language: 'en' }] },
  stopLat: 41.59,
  stopLon: -93.7,
  wheelchairBoarding: 'AVAILABLE',
};

function pageHtml(page: TreePage): string {
  return page.sections.map((s) => s.body ?? '').join('\n');
}

describe('decodePolyline', () => {
  it('decodes the documented example to [lon, lat] pairs', () => {
    assert.deepEqual(decodePolyline(EXAMPLE_POLYLINE), [
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ]);
  });

  it('rejects a truncated string and an out-of-range character', () => {
    assert.equal(decodePolyline('_p~iF'), null);
    assert.equal(decodePolyline('_p~iF~ps|U '), null);
    assert.deepEqual(decodePolyline(''), []);
  });
});

describe('poller extras', () => {
  it('collects stops and shapes from every endpoint, first endpoint winning', async () => {
    const { extras } = await pollOnce({
      vehicles: feedMessage([
        vehicleEntity('v1', { vehicle: { id: 'bus' } }),
        stopEntity('st-a', TEMP_STOP),
      ]),
      tripUpdates: feedMessage([
        shapeEntity('sh', {
          shapeId: 'detour-1',
          encodedPolyline: EXAMPLE_POLYLINE,
        }),
        stopEntity('st-b', { ...TEMP_STOP, stopLat: 0, stopLon: 0 }),
        stopEntity('st-c', { stopId: 'tmp-2' }),
      ]),
      alerts: feedMessage([
        shapeEntity('bad', { shapeId: 'broken', encodedPolyline: '_p~iF' }),
      ]),
    });
    // stop_lat and stop_lon are floats on the wire.
    assert.deepEqual(
      extras.stops.map((s) => [
        s.id,
        s.entityId,
        s.lat?.toFixed(5),
        s.lon?.toFixed(5),
      ]),
      [
        ['tmp-1', 'st-a', '41.59000', '-93.70000'],
        ['tmp-2', 'st-c', undefined, undefined],
      ]
    );
    assert.deepEqual(
      extras.shapes.map((s) => [s.id, s.coordinates.length]),
      [
        ['detour-1', 3],
        ['broken', 0],
      ]
    );
  });

  it('keeps an endpoint’s entities through a failed fetch', async () => {
    const { extras } = await pollRounds([
      { tripUpdates: feedMessage([stopEntity('st', TEMP_STOP)]) },
      { tripUpdates: new Response('', { status: 503 }) },
    ]);
    assert.deepEqual(
      extras.stops.map((s) => s.id),
      ['tmp-1']
    );
  });

  it('empties the set when the entities stop coming', async () => {
    const { extras } = await pollRounds([
      { tripUpdates: feedMessage([stopEntity('st', TEMP_STOP)]) },
      { tripUpdates: feedMessage([]) },
    ]);
    assert.deepEqual(extras.stops, []);
  });
});

describe('realtime-only stop', () => {
  it('validates from the realtime entity, not otherwise', async () => {
    const poll = await pollOnce({
      tripUpdates: feedMessage([stopEntity('st', TEMP_STOP)]),
    });
    const session = sessionOf(poll);
    const source = (realtime = session): RtTreeSource => ({
      ...scheduledCrumbSource(null, realtime),
      hasFeedInfo: () => false,
      vehicle: () => null,
      alert: () => null,
      tripModifications: () => null,
      realtimeTrip: () => false,
    });
    assert.equal(
      validateTreeLocation(source(), { type: 'stop', stop_id: 'tmp-1' }),
      true
    );
    assert.equal(
      validateTreeLocation(source({ ...session, rtStops: new Map() }), {
        type: 'stop',
        stop_id: 'tmp-1',
      }),
      false
    );
    assert.equal(source().stop('tmp-1')?.label, 'Temporary stop');
  });

  it('renders its fields, the note, its alerts and the raw entity', async () => {
    const poll = await pollOnce({
      tripUpdates: feedMessage([stopEntity('st', TEMP_STOP)]),
      alerts: feedMessage([
        alertEntity('al1', {
          informedEntity: [{ stopId: 'tmp-1' }],
          headerText: { translation: [{ text: 'Stop moved' }] },
        }),
      ]),
    });
    const session = sessionOf(poll);
    const page = stopPage(
      { session, href: () => '#' },
      new RtIndex(session),
      'tmp-1',
      { vehicleLink: (v) => ({ type: 'vehicle', vehicle_key: v.key }) }
    );
    assert.equal(page.title, 'Temporary stop');
    const html = pageHtml(page);
    assert.match(html, /Not in the loaded schedule/);
    assert.match(html, /T1/);
    assert.match(html, /41\.59000, -93\.70000/);
    assert.match(html, />Accessible</);
    const alerts = page.sections.find((s) => s.title === 'Alerts');
    assert.deepEqual(alerts?.list?.items, poll.alerts);
    assert.match(html, /Stop \(decoded\)/);
  });
});

describe('RtIndex.tripShape', () => {
  it('finds the realtime shape trip_properties.shape_id names', async () => {
    const poll = await pollOnce({
      tripUpdates: feedMessage([
        shapeEntity('sh', {
          shapeId: 'detour-1',
          encodedPolyline: EXAMPLE_POLYLINE,
        }),
        tripUpdateEntity('tu1', {
          trip: { tripId: SYNTHETIC.trips.east0530 },
          tripProperties: { shapeId: 'detour-1' },
        }),
        tripUpdateEntity('tu2', {
          trip: { tripId: SYNTHETIC.trips.east0540 },
          tripProperties: { shapeId: SYNTHETIC.shapeEast },
        }),
      ]),
    });
    const rt = new RtIndex(sessionOf(poll));
    assert.equal(rt.tripShape(rt.entries[0])?.id, 'detour-1');
    assert.equal(rt.tripShape(rt.entries[1]), undefined);
  });
});
