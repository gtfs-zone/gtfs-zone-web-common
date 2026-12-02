/**
 * Holds: the poller decodes each endpoint into its records, reads the
 * FeedHeader, keeps the last payload on an error, and derives a unique vehicle
 * key per instance; `presentNumber` tells an absent field from a sent zero.
 * FULL_DATASET drops `is_deleted` entities; DIFFERENTIAL merges messages by
 * `FeedEntity.id` and resets when the mode changes.
 */
import { afterEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import { hasPosition, presentNumber } from '../src/gtfs/rt-types';
import { applyFeedMessage } from '../src/gtfs/rt-poller';
import {
  SYNTHETIC,
  alertEntity,
  decodeMessage,
  decodedVehicle,
  deletedEntity,
  feedMessage,
  pollOnce,
  pollRounds,
  shapeEntity,
  stopEntity,
  syntheticTime,
  tripModificationsEntity,
  tripUpdateEntity,
  vehicleEntity,
} from './rt-fixture';

const { trips, stops, serviceDate, routeId } = SYNTHETIC;
const POSITION = { latitude: 41.5902, longitude: -93.7205 };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GTFSRealtime decode', () => {
  it('normalizes a vehicle, leaving absent fields undefined', async () => {
    const ts = syntheticTime('05:31');
    const { vehicles, status } = await pollOnce({
      vehicles: feedMessage(
        [
          vehicleEntity('e1', {
            vehicle: { id: 'bus-1', label: '101' },
            trip: { tripId: trips.east0530, routeId, startDate: serviceDate },
            position: { ...POSITION, speed: 0 },
            currentStopSequence: 2,
            currentStatus: 'STOPPED_AT',
            timestamp: ts,
          }),
        ],
        { timestamp: ts }
      ),
    });

    assert.equal(vehicles.length, 1);
    const v = vehicles[0];
    assert.equal(v.key, 'bus-1');
    assert.equal(v.vehicleId, 'bus-1');
    assert.equal(v.entityId, 'e1');
    assert.equal(v.label, '101');
    assert.equal(v.tripId, trips.east0530);
    assert.equal(v.startDate, serviceDate);
    assert.equal(v.speed, 0);
    assert.equal(v.bearing, undefined);
    assert.equal(v.currentStopSequence, 2);
    assert.equal(v.currentStatus, 1);
    assert.equal(v.timestamp, ts);
    assert.equal(v.directionId, undefined);
    assert.equal(v.scheduleRelationship, undefined);
    assert.equal(v.occupancyStatus, undefined);
    assert.deepEqual((v.raw as { vehicle: unknown }).vehicle, {
      id: 'bus-1',
      label: '101',
    });

    const ep = status.endpoints.vehicles;
    assert.equal(ep.entityCount, 1);
    assert.equal(ep.lastError, null);
    assert.equal(ep.neverFetched, false);
    assert.deepEqual(ep.header, {
      gtfsRealtimeVersion: '2.0',
      incrementality: 'FULL_DATASET',
      timestamp: ts,
    });
    assert.equal(ep.feedTimestamp, ts);
  });

  it('keeps a vehicle entity with no position, without coordinates', async () => {
    const { vehicles, status } = await pollOnce({
      vehicles: feedMessage([
        vehicleEntity('e1', { vehicle: { id: 'a' }, position: POSITION }),
        vehicleEntity('e2', { vehicle: { id: 'b' } }),
      ]),
    });
    assert.deepEqual(
      vehicles.map((v) => [v.vehicleId, hasPosition(v)]),
      [
        ['a', true],
        ['b', false],
      ]
    );
    assert.equal(vehicles[1].lat, undefined);
    assert.equal(vehicles[1].bearing, undefined);
    assert.equal(status.endpoints.vehicles.entityCount, 2);
  });

  it('reads the descriptor, odometer, congestion and carriages', async () => {
    const { vehicles } = await pollOnce({
      vehicles: feedMessage([
        vehicleEntity('e1', {
          vehicle: {
            id: 'train-1',
            licensePlate: 'AB 123',
            wheelchairAccessible: 'WHEELCHAIR_ACCESSIBLE',
          },
          position: { ...POSITION, odometer: 123456 },
          congestionLevel: 'STOP_AND_GO',
          occupancyStatus: 'FEW_SEATS_AVAILABLE',
          occupancyPercentage: 0,
          multiCarriageDetails: [
            {
              id: 'c2',
              label: 'B',
              occupancyStatus: 'FULL',
              occupancyPercentage: 100,
              carriageSequence: 2,
            },
            { id: 'c1', carriageSequence: 1 },
          ],
        }),
        vehicleEntity('e2', { vehicle: { id: 'bus-1' }, position: POSITION }),
      ]),
    });
    const [train, bus] = vehicles;
    assert.equal(train.licensePlate, 'AB 123');
    assert.equal(train.wheelchairAccessible, 2);
    assert.equal(train.odometer, 123456);
    assert.equal(train.congestionLevel, 2);
    assert.equal(train.occupancyStatus, 2);
    // A sent zero is a reading, not an absence
    assert.equal(train.occupancyPercentage, 0);
    assert.deepEqual(train.carriages, [
      {
        id: 'c2',
        label: 'B',
        occupancyStatus: 5,
        occupancyPercentage: 100,
        carriageSequence: 2,
      },
      // The spec defaults (-1 percentage, NO_DATA_AVAILABLE) stay absent
      {
        id: 'c1',
        label: undefined,
        occupancyStatus: undefined,
        occupancyPercentage: undefined,
        carriageSequence: 1,
      },
    ]);

    assert.equal(bus.licensePlate, undefined);
    assert.equal(bus.wheelchairAccessible, undefined);
    assert.equal(bus.odometer, undefined);
    assert.equal(bus.congestionLevel, undefined);
    assert.equal(bus.occupancyPercentage, undefined);
    assert.equal(bus.carriages, undefined);
  });

  it('emits trip updates and alerts with their entity ids', async () => {
    const { tripUpdates, alerts, status } = await pollOnce({
      tripUpdates: feedMessage([
        tripUpdateEntity('tu1', {
          trip: { tripId: trips.east0530, startDate: serviceDate },
          stopTimeUpdate: [{ stopSequence: 1, arrival: { delay: 60 } }],
        }),
      ]),
      alerts: feedMessage(
        [
          alertEntity('al1', {
            informedEntity: [{ routeId }],
            effect: 'DETOUR',
            headerText: { translation: [{ text: 'Detour', language: 'en' }] },
          }),
        ],
        { incrementality: 'DIFFERENTIAL' }
      ),
    });

    assert.equal(tripUpdates.length, 1);
    assert.equal(tripUpdates[0].entityId, 'tu1');
    assert.equal(tripUpdates[0].update.trip?.tripId, trips.east0530);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].id, 'al1');
    assert.equal(alerts[0].alert.headerText?.translation?.[0].text, 'Detour');
    assert.equal((alerts[0].raw as { effect: string }).effect, 'DETOUR');
    assert.equal(
      status.endpoints.alerts.header?.incrementality,
      'DIFFERENTIAL'
    );
    assert.equal(status.endpoints.alerts.header?.timestamp, null);
  });

  it('records an HTTP error and a decode failure', async () => {
    const { vehicles, tripUpdates, status } = await pollOnce({
      vehicles: new Response('down', { status: 503 }),
      tripUpdates: new Uint8Array([0xff, 0xff, 0xff]),
    });
    assert.deepEqual(vehicles, []);
    assert.deepEqual(tripUpdates, []);
    for (const ep of [
      status.endpoints.vehicles,
      status.endpoints.tripUpdates,
    ]) {
      assert.notEqual(ep.lastError, null);
      assert.equal(ep.lastSuccessAt, null);
      assert.equal(ep.entityCount, null);
    }
  });
});

describe('vehicle key derivation', () => {
  async function keysOf(
    entities: { entity: string; vid: string; trip?: string }[]
  ) {
    const { vehicles, status } = await pollOnce({
      vehicles: feedMessage(
        entities.map(({ entity, vid, trip }) =>
          vehicleEntity(entity, {
            vehicle: { id: vid },
            trip: trip ? { tripId: trip, startDate: serviceDate } : undefined,
            position: POSITION,
          })
        )
      ),
    });
    const ep = status.endpoints.vehicles;
    return {
      keys: vehicles.map((v) => v.key),
      ids: vehicles.map((v) => v.vehicleId),
      strategy: ep.vehicleIdStrategy,
      duplicates: ep.vehiclesDuplicateIds,
    };
  }

  it('keeps unique vehicle ids as the key', async () => {
    const r = await keysOf([
      { entity: 'e1', vid: 'a', trip: trips.east0530 },
      { entity: 'e2', vid: 'b', trip: trips.east0540 },
    ]);
    assert.deepEqual(r.keys, ['a', 'b']);
    assert.equal(r.strategy, 'unique');
    assert.deepEqual(r.duplicates, []);
  });

  it('separates a shared id by trip and start date', async () => {
    const r = await keysOf([
      { entity: 'e1', vid: 'a', trip: trips.east0530 },
      { entity: 'e2', vid: 'a', trip: trips.east0540 },
      { entity: 'e3', vid: 'b', trip: trips.west0530 },
    ]);
    assert.deepEqual(r.keys, [
      `a#${trips.east0530}:${serviceDate}`,
      `a#${trips.east0540}:${serviceDate}`,
      'b',
    ]);
    assert.deepEqual(r.ids, ['a', 'a', 'b']);
    assert.equal(r.strategy, 'trip');
    assert.deepEqual(r.duplicates, [{ vehicleId: 'a', count: 2 }]);
  });

  it('gives an empty id a trip key', async () => {
    const r = await keysOf([{ entity: 'e1', vid: '', trip: trips.east0530 }]);
    assert.deepEqual(r.keys, [`#${trips.east0530}:${serviceDate}`]);
    assert.deepEqual(r.ids, ['']);
    assert.equal(r.strategy, 'trip');
    assert.deepEqual(r.duplicates, []);
  });

  it('falls back to the entity id, then the index', async () => {
    const byEntity = await keysOf([
      { entity: 'e1', vid: 'a', trip: trips.east0530 },
      { entity: 'e2', vid: 'a', trip: trips.east0530 },
    ]);
    const base = `a#${trips.east0530}:${serviceDate}`;
    assert.deepEqual(byEntity.keys, [`${base}#e1`, `${base}#e2`]);
    assert.equal(byEntity.strategy, 'entity');

    const byIndex = await keysOf([
      { entity: 'e1', vid: 'a' },
      { entity: 'e1', vid: 'a' },
    ]);
    assert.deepEqual(byIndex.keys, ['a#:#e1#0', 'a#:#e1#1']);
    assert.equal(byIndex.strategy, 'index');
  });
});

describe('presentNumber', () => {
  it('reads a sent zero and leaves an absent field undefined', () => {
    const sent = decodedVehicle({
      position: { ...POSITION, bearing: 0 },
      currentStopSequence: 0,
      currentStatus: 'INCOMING_AT',
      timestamp: 0,
    });
    assert.equal(presentNumber(sent, 'currentStopSequence'), 0);
    assert.equal(presentNumber(sent, 'currentStatus'), 0);
    assert.equal(presentNumber(sent, 'timestamp'), 0);
    assert.equal(presentNumber(sent.position, 'bearing'), 0);

    const absent = decodedVehicle({ position: POSITION });
    // The proto2 defaults still read through the prototype.
    assert.equal(Number(absent.currentStopSequence), 0);
    assert.equal(absent.currentStatus, 2);
    assert.equal(presentNumber(absent, 'currentStopSequence'), undefined);
    assert.equal(presentNumber(absent, 'currentStatus'), undefined);
    assert.equal(presentNumber(absent, 'timestamp'), undefined);
    assert.equal(presentNumber(absent.position, 'bearing'), undefined);
    assert.equal(presentNumber(absent.trip, 'directionId'), undefined);
  });

  it('reads an int64 as a number', () => {
    const ts = syntheticTime('05:30');
    assert.equal(
      presentNumber(
        decodedVehicle({ position: POSITION, timestamp: ts }),
        'timestamp'
      ),
      ts
    );
  });

  it('tells a zero delay from an absent one on a StopTimeEvent', () => {
    const update = decodeMessage(
      feedMessage([
        tripUpdateEntity('tu', {
          trip: { tripId: trips.east0530 },
          stopTimeUpdate: [
            {
              stopId: stops.first,
              arrival: { delay: 0 },
              departure: { time: 1 },
            },
          ],
        }),
      ])
    ).entity[0].tripUpdate!;
    const stu = update.stopTimeUpdate![0];
    assert.equal(presentNumber(stu.arrival, 'delay'), 0);
    assert.equal(presentNumber(stu.arrival, 'time'), undefined);
    assert.equal(presentNumber(stu.departure, 'delay'), undefined);
    assert.equal(presentNumber(stu, 'stopSequence'), undefined);
    assert.equal(presentNumber(null, 'delay'), undefined);
  });
});

describe('experimental entities', () => {
  it('decode under the current bindings', () => {
    const { entity } = decodeMessage(
      feedMessage([
        shapeEntity('sh', {
          shapeId: 'detour-1',
          encodedPolyline: '_p~iF~ps|U',
        }),
        stopEntity('st', {
          stopId: 'tmp-1',
          stopLat: 41.59,
          stopLon: -93.7,
          stopName: { translation: [{ text: 'Temporary stop' }] },
        }),
        tripModificationsEntity('tm', {
          selectedTrips: [{ tripIds: [trips.east0530], shapeId: 'detour-1' }],
          startTimes: ['05:30:00'],
          serviceDates: [serviceDate],
          modifications: [
            {
              startStopSelector: { stopSequence: 2 },
              endStopSelector: { stopSequence: 3 },
              propagatedModificationDelay: 120,
              replacementStops: [{ stopId: 'tmp-1', travelTimeToStop: 60 }],
            },
          ],
        }),
      ])
    );
    assert.equal(entity[0].shape?.shapeId, 'detour-1');
    assert.equal(
      entity[1].stop?.stopName?.translation?.[0].text,
      'Temporary stop'
    );
    const tm = entity[2].tripModifications!;
    assert.deepEqual(tm.selectedTrips?.[0].tripIds, [trips.east0530]);
    assert.equal(tm.modifications?.[0].replacementStops?.[0].stopId, 'tmp-1');
    assert.equal(
      presentNumber(tm.modifications?.[0], 'propagatedModificationDelay'),
      120
    );
  });
});

describe('feed incrementality', () => {
  const vehicle = (entity: string, id: string) =>
    vehicleEntity(entity, { vehicle: { id }, position: POSITION });
  const ids = (entities: { id?: string | null }[]) => entities.map((e) => e.id);

  it('drops is_deleted entities from a full dataset, keeping repeated ids', () => {
    const { entities, merged } = applyFeedMessage(
      new Map(),
      decodeMessage(
        feedMessage([
          vehicle('e1', 'a'),
          deletedEntity('e2'),
          vehicle('e1', 'b'),
        ])
      )
    );
    assert.deepEqual(ids(entities), ['e1', 'e1']);
    assert.equal(merged, null);
  });

  it('merges differential messages by entity id', () => {
    const diff = { incrementality: 'DIFFERENTIAL' } as const;
    let state = applyFeedMessage(
      null,
      decodeMessage(feedMessage([vehicle('e1', 'a'), vehicle('e2', 'b')], diff))
    );
    assert.deepEqual(ids(state.entities), ['e1', 'e2']);

    state = applyFeedMessage(
      state.merged,
      decodeMessage(
        feedMessage(
          [vehicle('e2', 'b2'), deletedEntity('e1'), vehicle('e3', 'c')],
          diff
        )
      )
    );
    assert.deepEqual(ids(state.entities), ['e2', 'e3']);
    assert.equal(state.entities[0].vehicle?.vehicle?.id, 'b2');

    // A full dataset replaces the merged set, and the next differential
    // message starts from nothing.
    state = applyFeedMessage(
      state.merged,
      decodeMessage(feedMessage([vehicle('e9', 'z')]))
    );
    assert.deepEqual(ids(state.entities), ['e9']);
    state = applyFeedMessage(
      state.merged,
      decodeMessage(feedMessage([vehicle('e4', 'd')], diff))
    );
    assert.deepEqual(ids(state.entities), ['e4']);
  });

  it('counts held and sent entities, and keys vehicles on the merged set', async () => {
    const diff = { incrementality: 'DIFFERENTIAL' } as const;
    const { vehicles, status } = await pollRounds([
      {
        vehicles: feedMessage(
          [
            vehicleEntity('e1', {
              vehicle: { id: 'a' },
              trip: { tripId: trips.east0530, startDate: serviceDate },
              position: POSITION,
            }),
            vehicle('e2', 'b'),
          ],
          diff
        ),
      },
      {
        vehicles: feedMessage(
          [
            deletedEntity('e2'),
            vehicleEntity('e3', {
              vehicle: { id: 'a' },
              trip: { tripId: trips.east0540, startDate: serviceDate },
              position: POSITION,
            }),
          ],
          diff
        ),
      },
    ]);
    // `a` is unique within each message but not within the merged set.
    assert.deepEqual(
      vehicles.map((v) => v.key),
      [
        `a#${trips.east0530}:${serviceDate}`,
        `a#${trips.east0540}:${serviceDate}`,
      ]
    );
    const ep = status.endpoints.vehicles;
    assert.equal(ep.entityCount, 2);
    assert.equal(ep.messageEntityCount, 2);
    assert.equal(ep.vehicleIdStrategy, 'trip');
  });

  it('leaves a deleted entity out of a full-dataset poll', async () => {
    const { tripUpdates, status } = await pollOnce({
      tripUpdates: feedMessage([
        tripUpdateEntity('tu1', { trip: { tripId: trips.east0530 } }),
        deletedEntity('tu2', {
          tripUpdate: { trip: { tripId: trips.east0540 } },
        }),
      ]),
    });
    assert.deepEqual(
      tripUpdates.map((u) => u.entityId),
      ['tu1']
    );
    assert.equal(status.endpoints.tripUpdates.entityCount, 1);
    assert.equal(status.endpoints.tripUpdates.messageEntityCount, 2);
  });
});
