/**
 * Builds GTFS-RT payloads from plain objects for the realtime tests, with ids
 * from fixtures/feeds/synthetic-demo.zip, and runs them through the poller.
 *
 * Messages go through `fromObject` and `encode`, so a test feeds the poller
 * the same bytes a producer would send. Fields left out of the plain object
 * are absent on the wire, which is what `presentNumber` is about.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import Papa from 'papaparse';
import { vi } from 'vitest';
import { transit_realtime } from 'gtfs-realtime-bindings';

import { FIXTURES_DIR } from '../scripts/fixtures/checksums';
import { GTFSRealtime } from '../src/gtfs/rt-poller';
import type { FeedStatus } from '../src/gtfs/rt-poller';
import type { RealtimeEndpointName } from '../src/gtfs/feed-selection';
import type {
  AlertRecord,
  FeedEntity,
  FeedHeader,
  RtExtras,
  TripUpdate,
  TripUpdateRecord,
  VehiclePosition,
  VehiclePositionMessage,
} from '../src/gtfs/rt-types';
import type { GTFSScheduled, StopTime, Trip } from '../src/gtfs/scheduled';
import type { FeedSession } from '../src/gtfs/feed-session';

/** Ids and dates in synthetic-demo.zip. */
export const SYNTHETIC = {
  zone: 'America/Chicago',
  agencyId: 'demo',
  routeId: '10',
  /** A Wednesday, inside the weekday calendar. */
  serviceDate: '20261007',
  /** Eastbound 05:30 and 05:40, westbound 05:30. */
  trips: {
    east0530: '10_weekday_0_0530',
    east0540: '10_weekday_0_0540',
    west0530: '10_weekday_1_0530',
  },
  shapeEast: '10_0',
  /** First, second and third stop of the eastbound trips. */
  stops: { first: 's01', second: 's02', third: 's03' },
} as const;

/** Epoch seconds of `hh:mm` on the synthetic service date, Chicago (CDT, UTC-5). */
export function syntheticTime(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return Date.UTC(2026, 9, 7, h + 5, m) / 1000;
}

let syntheticFiles: Record<string, Uint8Array> | null = null;

function syntheticTable(name: string): Record<string, string>[] {
  syntheticFiles ??= unzipSync(
    readFileSync(join(FIXTURES_DIR, 'feeds/synthetic-demo.zip'))
  );
  return Papa.parse<Record<string, string>>(strFromU8(syntheticFiles[name]), {
    header: true,
    skipEmptyLines: true,
  }).data;
}

/**
 * A stand-in `GTFSScheduled` holding the given synthetic trips and their
 * stop_times: the two maps and the agency zone `RtIndex` reads.
 */
export function syntheticSchedule(tripIds: string[]): GTFSScheduled {
  const wanted = new Set(tripIds);
  const trips = new Map<string, Trip>();
  for (const row of syntheticTable('trips.txt')) {
    if (wanted.has(row.trip_id)) {
      trips.set(row.trip_id, {
        trip_id: row.trip_id,
        route_id: row.route_id,
        service_id: row.service_id,
        shape_id: row.shape_id,
        headsign: row.trip_headsign,
        direction_id: row.direction_id,
        raw: row,
      });
    }
  }
  const stopTimesByTrip = new Map<string, StopTime[]>();
  for (const row of syntheticTable('stop_times.txt')) {
    if (wanted.has(row.trip_id)) {
      let list = stopTimesByTrip.get(row.trip_id);
      if (!list) {
        stopTimesByTrip.set(row.trip_id, (list = []));
      }
      list.push({
        trip_id: row.trip_id,
        stop_id: row.stop_id,
        stop_sequence: Number(row.stop_sequence),
        arrival_time: row.arrival_time,
        departure_time: row.departure_time,
      });
    }
  }
  return {
    trips,
    stopTimesByTrip,
    findTrip: (tripId: string) => trips.get(tripId),
    agencies: [{ id: SYNTHETIC.agencyId, timezone: SYNTHETIC.zone }],
  } as unknown as GTFSScheduled;
}

type Plain = Record<string, unknown>;

export interface HeaderOptions {
  incrementality?: 'FULL_DATASET' | 'DIFFERENTIAL';
  /** Epoch seconds. Left out of the header when undefined. */
  timestamp?: number;
  gtfsRealtimeVersion?: string;
}

export function vehicleEntity(id: string, vehicle: Plain): Plain {
  return { id, vehicle };
}

export function tripUpdateEntity(id: string, tripUpdate: Plain): Plain {
  return { id, tripUpdate };
}

export function alertEntity(id: string, alert: Plain): Plain {
  return { id, alert };
}

export function shapeEntity(id: string, shape: Plain): Plain {
  return { id, shape };
}

export function stopEntity(id: string, stop: Plain): Plain {
  return { id, stop };
}

export function tripModificationsEntity(
  id: string,
  tripModifications: Plain
): Plain {
  return { id, tripModifications };
}

/** An entity marked `is_deleted`, for DIFFERENTIAL feeds. */
export function deletedEntity(id: string, body: Plain = {}): Plain {
  return { ...body, id, isDeleted: true };
}

/** An encoded `FeedMessage` with the given entities. */
export function feedMessage(
  entities: Plain[],
  {
    incrementality = 'FULL_DATASET',
    timestamp,
    gtfsRealtimeVersion = '2.0',
  }: HeaderOptions = {}
): Uint8Array {
  const header: Plain = { gtfsRealtimeVersion, incrementality };
  if (timestamp !== undefined) {
    header.timestamp = timestamp;
  }
  const message = transit_realtime.FeedMessage.fromObject({
    header,
    entity: entities,
  });
  return transit_realtime.FeedMessage.encode(message).finish();
}

/** Decode `feedMessage` output, as the poller does. */
export function decodeMessage(bytes: Uint8Array): {
  header: FeedHeader;
  entity: FeedEntity[];
} {
  return transit_realtime.FeedMessage.decode(bytes);
}

/** One decoded vehicle message, for tests of the field helpers. */
export function decodedVehicle(vehicle: Plain): VehiclePositionMessage {
  return decodeMessage(feedMessage([vehicleEntity('v', vehicle)])).entity[0]
    .vehicle!;
}

/** One decoded trip update, for tests of the field helpers. */
export function decodedTripUpdate(tripUpdate: Plain): TripUpdate {
  return decodeMessage(feedMessage([tripUpdateEntity('tu', tripUpdate)]))
    .entity[0].tripUpdate!;
}

/** What one poll of the stubbed endpoints produced. */
export interface PollResult {
  vehicles: VehiclePosition[];
  tripUpdates: TripUpdateRecord[];
  alerts: AlertRecord[];
  /** The last `extras` event, or empty when none fired. */
  extras: RtExtras;
  status: FeedStatus;
}

const ENDPOINT_URLS: Record<RealtimeEndpointName, string> = {
  vehicles: 'https://rt.test/vehicles.pb',
  tripUpdates: 'https://rt.test/trip-updates.pb',
  alerts: 'https://rt.test/alerts.pb',
};

type Payloads = Partial<Record<RealtimeEndpointName, Uint8Array | Response>>;

/**
 * Run one poll of `GTFSRealtime` against a stubbed `fetch` that serves each
 * endpoint's bytes, or a `Response` for an error case. The caller restores
 * `fetch` with `vi.unstubAllGlobals()`.
 */
export function pollOnce(payloads: Payloads): Promise<PollResult> {
  return pollRounds([payloads]);
}

/**
 * Run one poll per round, back to back, and return what the last round
 * emitted. Every round serves the same endpoints.
 */
export async function pollRounds(rounds: Payloads[]): Promise<PollResult> {
  const urls: Partial<Record<RealtimeEndpointName, string>> = {};
  for (const name of Object.keys(rounds[0]) as RealtimeEndpointName[]) {
    urls[name] = ENDPOINT_URLS[name];
  }
  const served = new Map<string, number>();
  vi.stubGlobal('fetch', async (url: string) => {
    const round = served.get(url) ?? 0;
    served.set(url, round + 1);
    const name = (Object.keys(urls) as RealtimeEndpointName[]).find(
      (n) => urls[n] === url
    );
    const body = name ? rounds[round]?.[name] : undefined;
    if (body === undefined) {
      throw new TypeError(`no stub for ${url} in round ${round}`);
    }
    return body instanceof Response
      ? body
      : new Response(new Blob([body.slice()]));
  });

  const poller = new GTFSRealtime(urls, rounds.length > 1 ? 0 : 60_000);
  const result: Omit<PollResult, 'status'> = {
    vehicles: [],
    tripUpdates: [],
    alerts: [],
    extras: { stops: [], shapes: [], tripModifications: [] },
  };
  poller.addEventListener('extras', (e) => {
    result.extras = (e as CustomEvent<RtExtras>).detail;
  });
  poller.addEventListener('vehicles', (e) => {
    result.vehicles = (e as CustomEvent<VehiclePosition[]>).detail;
  });
  poller.addEventListener('tripUpdates', (e) => {
    result.tripUpdates = (e as CustomEvent<TripUpdateRecord[]>).detail;
  });
  poller.addEventListener('alerts', (e) => {
    result.alerts = (e as CustomEvent<AlertRecord[]>).detail;
  });

  const expected = Object.keys(urls).length * rounds.length;
  await new Promise<void>((resolve) => {
    let ended = 0;
    poller.addEventListener('fetchend', () => {
      if (++ended === expected) {
        poller.stop();
        resolve();
      }
    });
    poller.start();
  });
  return { ...result, status: poller.getStatus() };
}

/** A `FeedSession` over one poll's output and an optional schedule. */
export function sessionOf(
  poll: Pick<PollResult, 'vehicles' | 'tripUpdates'> &
    Partial<Pick<PollResult, 'alerts' | 'extras'>>,
  scheduledFeed: GTFSScheduled | null = null
): FeedSession {
  return {
    scheduledFeed,
    vehicles: new Map(poll.vehicles.map((v) => [v.key, v])),
    alerts: new Map((poll.alerts ?? []).map((a) => [a.id, a])),
    tripUpdates: poll.tripUpdates,
    rtStops: new Map((poll.extras?.stops ?? []).map((s) => [s.id, s])),
    rtShapes: new Map((poll.extras?.shapes ?? []).map((s) => [s.id, s])),
    tripModifications: new Map(
      (poll.extras?.tripModifications ?? []).map((m) => [m.id, m])
    ),
  };
}
