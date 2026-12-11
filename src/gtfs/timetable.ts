/**
 * Timetables: per route direction, branch and day type, stops down and trips
 * across. Built from a `TimetableSource`, which `routeDataSource` makes from
 * the slim route data timetable-sites writes (`_data/<slug>/routes/<key>.json`).
 * Stop order is `route-sequence`'s. Text (day names, notes, clock labels) is
 * the caller's.
 */

import {
  dayTypes,
  horizonStart,
  routeWindows,
  startDayOffset,
  textSpan,
  timezoneShift,
  tripDates,
  type DateSpan,
  type DayType,
  type DayTypeTrip,
  type TimetableWindow,
} from './day-types';
import { routeSequence, type RouteSequence } from './route-sequence';
import type { RouteSource } from './route-source';
import {
  decodeServiceRule,
  runsOn,
  type EpochDay,
  type ServiceDates,
  type ServiceRule,
} from './service-rule';
import type { StopTimeRef } from './types';

const DAY_SECONDS = 86_400;
/** A trip continues as the next trip in its block starting within this long after it ends. */
const BLOCK_GAP = 3600;
/** Headsign groups sharing less than this share of the smaller one's stops get separate tables. */
const BRANCH_OVERLAP = 0.5;
/** Departures of an exact_times frequency listed one column each, at most. */
const MAX_EXACT_DEPARTURES = 60;

/**
 * The fields of timetable-sites' `RouteData` timetables read: services, stops,
 * patterns, trips and frequencies.
 */
export interface RouteDataInput {
  routes: { id: string }[];
  services: ServiceRule[];
  stops: {
    id: string[];
    name?: (string | null)[];
    code?: (string | null)[];
    parent?: (number | null)[];
    platform?: (string | null)[];
    wheelchair?: (number | null)[];
    tz?: (string | null)[];
  };
  patterns: {
    stops: number[];
    pickup?: number[];
    dropOff?: number[];
    timepoint?: (number | null)[];
    /** [start_window, end_window, pickup_booking_rule_id, drop_off_booking_rule_id]. */
    flex?: ([number | null, number | null, string, string] | null)[];
    profiles: { dep: (number | null)[]; arr?: [number, number][] }[];
  }[];
  trips: {
    id: string[];
    pattern: number[];
    profile: number[];
    start: (number | null)[];
    service: number[];
    direction: (number | null)[];
    headsign?: string[];
    shortName?: string[];
    block?: string[];
    wheelchair?: number[];
    bikes?: number[];
  };
  /** Trip index (as text) to [start, end, headway_secs, exact_times] rows. */
  frequencies?: Record<string, [number, number, number, number][]>;
  flex?: {
    locations?: Record<string, { name: string }>;
    groups?: Record<string, { name: string }>;
  };
}

export interface SourceStopTime {
  /** A stop_id, location_id or location_group_id. */
  place: string;
  arrival: number | null;
  departure: number | null;
  timepoint: number | null;
  pickup: number;
  dropOff: number;
  /** GTFS-Flex start and end window. */
  window: [number, number] | null;
  /** GTFS-Flex booking rule ids, each once. */
  booking: string[];
}

export interface SourceTrip {
  id: string;
  /** Index into the source's services. */
  service: number;
  direction: number | null;
  headsign: string;
  shortName: string;
  block: string;
  wheelchair: number;
  bikes: number;
  stopTimes: SourceStopTime[];
  /** [start, end, headway_secs, exact_times]. */
  frequencies: [number, number, number, number][];
}

/** A stop, or a GTFS-Flex location (`location`) or location group (`group`). */
export interface SourcePlace {
  kind: '' | 'location' | 'group';
  name: string;
  code: string;
  parent: string | null;
  platform: string;
  wheelchair: number;
  timezone: string;
}

/** One route group's trips and what timetables need of their stops. */
export interface TimetableSource {
  routeId: string;
  /** The route's agency timezone, which its times are in. */
  timezone: string;
  services: ServiceDates[];
  /** In trips.txt order: equal columns keep it. */
  trips: SourceTrip[];
  place(id: string): SourcePlace | undefined;
}

/** A `TimetableSource` over route data; `timezone` is the route's agency's. */
export function routeDataSource(
  data: RouteDataInput,
  timezone: string
): TimetableSource {
  const { stops, patterns, trips } = data;
  const flexKind = (id: string): SourcePlace['kind'] =>
    data.flex?.locations?.[id]
      ? 'location'
      : data.flex?.groups?.[id]
        ? 'group'
        : '';
  const places = new Map<string, SourcePlace>();
  stops.id.forEach((id, i) => {
    const kind = flexKind(id);
    const parent = stops.parent?.[i];
    places.set(id, {
      kind,
      name:
        kind === 'location'
          ? data.flex!.locations![id].name
          : kind === 'group'
            ? data.flex!.groups![id].name
            : (stops.name?.[i] ?? ''),
      code: stops.code?.[i] ?? '',
      parent: parent === null || parent === undefined ? null : stops.id[parent],
      platform: stops.platform?.[i] ?? '',
      wheelchair: stops.wheelchair?.[i] ?? 0,
      timezone: stops.tz?.[i] ?? '',
    });
  });

  const sourceTrips = trips.id.map((id, i): SourceTrip => {
    const pattern = patterns[trips.pattern[i]];
    const profile = pattern.profiles[trips.profile[i]];
    const dwell = new Map(profile.arr ?? []);
    let at = trips.start[i] ?? 0;
    const stopTimes = pattern.stops.map((stop, j): SourceStopTime => {
      const step = profile.dep[j];
      let departure: number | null = null;
      if (step !== null && step !== undefined) {
        at += step;
        departure = at;
      }
      const flex = pattern.flex?.[j];
      const window: [number, number] | null =
        flex && flex[0] !== null && flex[1] !== null
          ? [flex[0], flex[1]]
          : null;
      return {
        place: stops.id[stop],
        arrival: departure === null ? null : departure - (dwell.get(j) ?? 0),
        departure,
        timepoint: pattern.timepoint?.[j] ?? null,
        pickup: pattern.pickup?.[j] ?? 0,
        dropOff: pattern.dropOff?.[j] ?? 0,
        window,
        booking: flex ? [...new Set([flex[2], flex[3]].filter(Boolean))] : [],
      };
    });
    return {
      id,
      service: trips.service[i],
      direction: trips.direction[i],
      headsign: trips.headsign?.[i] ?? '',
      shortName: trips.shortName?.[i] ?? '',
      block: trips.block?.[i] ?? '',
      wheelchair: trips.wheelchair?.[i] ?? 0,
      bikes: trips.bikes?.[i] ?? 0,
      stopTimes,
      frequencies: data.frequencies?.[String(i)] ?? [],
    };
  });

  return {
    routeId: data.routes[0]?.id ?? '',
    timezone,
    services: data.services.map(decodeServiceRule),
    trips: sourceTrips,
    place: (id) => places.get(id),
  };
}

// Places.

/** The stop's parent station when the source has it, else the stop. */
function station(source: TimetableSource, id: string): string {
  let at = id;
  for (let parent = source.place(at)?.parent; parent && source.place(parent);) {
    at = parent;
    parent = source.place(at)?.parent;
  }
  return at;
}

/** The place's name; '' for a nameless place, the id for an unknown one. */
function placeName(source: TimetableSource, id: string): string {
  const place = source.place(id);
  return place ? place.name : id;
}

/** The stop's own timezone, else its parent station's, else ''. */
function stopTimezone(source: TimetableSource, id: string): string {
  const place = source.place(id);
  if (!place) {
    return '';
  }
  if (place.timezone || !place.parent) {
    return place.timezone;
  }
  return stopTimezone(source, place.parent);
}

/** wheelchair_boarding, the parent station's when the stop's is 0. */
function wheelchairBoarding(source: TimetableSource, id: string): number {
  const place = source.place(id);
  if (!place) {
    return 0;
  }
  const parent = place.parent ? source.place(place.parent) : undefined;
  return place.wheelchair || !parent ? place.wheelchair : parent.wheelchair;
}

/** The stop_id of a stop_time: '' on a GTFS-Flex location or group row. */
function stopIdOf(source: TimetableSource, place: string): string {
  return source.place(place)?.kind ? '' : place;
}

// Day types.

/** Days (<= 0) from a trip's service date back to its first time's local date. */
function tripDayOffset(
  source: TimetableSource,
  trip: SourceTrip,
  day: EpochDay
): number {
  const first = trip.stopTimes.find(
    (st) => (st.departure ?? st.arrival) !== null
  );
  if (!first) {
    return 0;
  }
  const zone = stopTimezone(source, stopIdOf(source, first.place));
  return startDayOffset(
    (first.departure ?? first.arrival)!,
    zone,
    source.timezone,
    day
  );
}

function tripKey(trip: SourceTrip): string {
  return JSON.stringify([
    trip.direction,
    trip.shortName,
    trip.headsign,
    trip.stopTimes.map((st) => [
      st.place,
      st.arrival,
      st.departure,
      st.pickup,
      st.dropOff,
      st.window,
      st.booking,
    ]),
    trip.frequencies,
  ]);
}

function tripIdentity(source: TimetableSource, trip: SourceTrip): string {
  const first = trip.stopTimes[0];
  return JSON.stringify([
    trip.direction,
    trip.shortName,
    trip.headsign,
    first
      ? [stopIdOf(source, first.place), first.arrival, first.departure]
      : [],
  ]);
}

/** Day types of the source's trips over `window`. */
export function windowDayTypes(
  source: TimetableSource,
  window: DateSpan
): DayType[] {
  const trips = source.trips.map((trip): DayTypeTrip => ({
    id: trip.id,
    key: tripKey(trip),
    identity: tripIdentity(source, trip),
    service: trip.service,
    shift: tripDayOffset(source, trip, window.start),
  }));
  return dayTypes(trips, source.services, window);
}

/** Day types over the source's whole service, for the date-free text (see `textSpan`). */
export function serviceDayTypes(source: TimetableSource): DayType[] {
  const span = textSpan(source.services);
  return span ? windowDayTypes(source, span) : [];
}

// Timetables.

export interface TimetableCell {
  arrival: number | null;
  departure: number | null;
  pickup: boolean;
  dropOff: boolean;
  /** Stops only on request: a flag stop. */
  request: boolean;
  /** GTFS-Flex window, in place of times. */
  window: [number, number] | null;
  booking: string[];
}

/** The cell's time: its departure, else its arrival. */
export function cellTime(cell: TimetableCell): number | null {
  return cell.departure ?? cell.arrival;
}

/** A frequency-based trip: runs every `headwaySecs` from start to end. */
export interface Headway {
  start: number;
  end: number;
  headwaySecs: number;
}

export interface TimetableColumn {
  tripId: string;
  shortName: string;
  headsign: string;
  /** Parallel to the rows; null where the trip does not call. */
  cells: (TimetableCell | null)[];
  headway: Headway | null;
  /** GTFS bikes_allowed and wheelchair_accessible: 0 unknown, 1 yes, 2 no. */
  bikes: number;
  wheelchair: number;
  /** The trip of the same source this one continues as in its block, else ''. */
  nextTrip: string;
  /** Seconds added to the trip's times when it starts on the previous local day. */
  dayShift: number;
}

export interface TimetableRow {
  /** A stop_id (a station for its platforms), location_id or location_group_id. */
  stopId: string;
  kind: SourcePlace['kind'];
  /** The feed's name, else the id. */
  name: string;
  /** The feed calls the times here exact (timepoint=1, or no timepoint values). */
  exact: boolean;
  /** The stop's timezone when it is not the route's. */
  timezone: string | null;
  /** Seconds added to route-zone times to read them in `timezone`. */
  shift: number;
  /** wheelchair_boarding shared by every stop served here, else 0. */
  wheelchair: number;
  /** stop_code and platform_code shared by every stop served here, else ''. */
  code: string;
  platform: string;
}

export interface Timetable {
  routeId: string;
  directionId: number | null;
  /** Headsigns by column count, most first. */
  headsigns: string[];
  dayType: DayType;
  rows: TimetableRow[];
  columns: TimetableColumn[];
  /** The stop order; `routeGraph(sequence)` gives the rail strip. */
  sequence: RouteSequence;
}

function headsignOf(source: TimetableSource, trip: SourceTrip): string {
  if (trip.headsign) {
    return trip.headsign;
  }
  const last = trip.stopTimes[trip.stopTimes.length - 1].place;
  return placeName(source, last) || last;
}

/** The trip's headsign, or its station pattern without one. */
function branchKey(source: TimetableSource, trip: SourceTrip): string {
  if (trip.headsign) {
    return trip.headsign;
  }
  return trip.stopTimes.map((st) => station(source, st.place)).join('\0');
}

/** Trips split into headsign groups whose stop sets overlap enough. */
function branches(
  source: TimetableSource,
  trips: SourceTrip[]
): SourceTrip[][] {
  const stopsByKey = new Map<string, Set<string>>();
  for (const trip of trips) {
    const key = branchKey(source, trip);
    let stops = stopsByKey.get(key);
    if (!stops) {
      stopsByKey.set(key, (stops = new Set()));
    }
    for (const st of trip.stopTimes) {
      stops.add(station(source, st.place));
    }
  }
  const names = [...stopsByKey.keys()];
  const parent = new Map(names.map((name) => [name, name]));
  const root = (name: string): string => {
    while (parent.get(name) !== name) {
      name = parent.get(name)!;
    }
    return name;
  };
  names.forEach((a, i) => {
    for (const b of names.slice(i + 1)) {
      const sa = stopsByKey.get(a)!;
      const sb = stopsByKey.get(b)!;
      let shared = 0;
      for (const stop of sa) {
        if (sb.has(stop)) {
          shared++;
        }
      }
      if (shared / Math.min(sa.size, sb.size) >= BRANCH_OVERLAP) {
        parent.set(root(b), root(a));
      }
    }
  });
  const groups = new Map<string, SourceTrip[]>();
  for (const trip of trips) {
    const key = root(branchKey(source, trip));
    groups.set(key, [...(groups.get(key) ?? []), trip]);
  }
  return [...groups.values()];
}

/** (headway, time shift) per column: one per exact_times departure or frequency. */
function tripColumns(trip: SourceTrip): [Headway | null, number][] {
  if (trip.frequencies.length === 0) {
    return [[null, 0]];
  }
  const first =
    trip.stopTimes
      .map((st) => st.departure ?? st.arrival)
      .find((time) => time !== null) ?? 0;
  const columns: [Headway | null, number][] = [];
  for (const [start, end, headwaySecs, exact] of trip.frequencies) {
    const count =
      headwaySecs > 0
        ? Math.max(0, Math.ceil((end - start) / headwaySecs))
        : Infinity;
    if (exact && count <= MAX_EXACT_DEPARTURES) {
      for (let departure = start; departure < end; departure += headwaySecs) {
        columns.push([null, departure - first]);
      }
    } else {
      columns.push([{ start, end, headwaySecs }, start - first]);
    }
  }
  return columns;
}

/** The trips of a source by block, to find the trip each continues as. */
class Blocks {
  private readonly starts = new Map<string, [number, string][]>();
  private readonly byId: Map<string, SourceTrip>;

  constructor(private readonly source: TimetableSource) {
    this.byId = new Map(source.trips.map((trip) => [trip.id, trip]));
    const byBlock = new Map<string, [number, string][]>();
    for (const trip of source.trips) {
      if (!trip.block || trip.frequencies.length > 0) {
        continue;
      }
      const first = trip.stopTimes
        .map((st) => st.departure ?? st.arrival)
        .find((time) => time !== null);
      if (first !== undefined && first !== null) {
        byBlock.set(trip.block, [
          ...(byBlock.get(trip.block) ?? []),
          [first, trip.id],
        ]);
      }
    }
    for (const [block, starts] of byBlock) {
      if (starts.length > 1) {
        this.starts.set(
          block,
          starts.sort(
            ([ta, a], [tb, b]) => ta - tb || (a < b ? -1 : a > b ? 1 : 0)
          )
        );
      }
    }
  }

  /** The block's first trip running on `day` starting within BLOCK_GAP of `trip`'s end, else ''. */
  nextTrip(trip: SourceTrip, day: EpochDay): string {
    const block = this.starts.get(trip.block);
    if (!block) {
      return '';
    }
    let end: number | null = null;
    for (let i = trip.stopTimes.length - 1; i >= 0 && end === null; i--) {
      const st = trip.stopTimes[i];
      if ((st.departure ?? st.arrival) !== null) {
        end = st.arrival ?? st.departure;
      }
    }
    if (end === null) {
      return '';
    }
    for (const [first, id] of block) {
      if (
        id !== trip.id &&
        end <= first &&
        first <= end + BLOCK_GAP &&
        runsOn(this.source.services[this.byId.get(id)!.service], day)
      ) {
        return id;
      }
    }
    return '';
  }
}

function refOf(source: TimetableSource, place: string): StopTimeRef {
  const kind = source.place(place)?.kind;
  return {
    kind:
      kind === 'location'
        ? 'location'
        : kind === 'group'
          ? 'location_group'
          : 'stop',
    id: place,
  };
}

/** `route-sequence` over the given trips, as one direction. */
function sequenceOf(
  source: TimetableSource,
  trips: SourceTrip[]
): RouteSequence {
  const byId = new Map(trips.map((trip) => [trip.id, trip]));
  const name = (id: string) => source.place(id)?.name || undefined;
  const adapter: RouteSource = {
    tripsForRoute: () => trips.map((trip) => ({ trip_id: trip.id })),
    stopTimesForTrip: (id) =>
      byId.get(id)!.stopTimes.map((st, i) => ({
        ref: refOf(source, st.place),
        stop_sequence: i,
      })),
    stationRoot: (id) => station(source, id),
    stopName: name,
    locationGroupName: name,
    zoneName: name,
    refName: (ref) => name(ref.id),
  };
  return routeSequence(adapter, source.routeId, '');
}

/** The one value in `values`, else ''. */
function shared(values: Set<string>): string {
  return values.size === 1 ? [...values][0] : '';
}

function shiftCell(cell: TimetableCell, seconds: number): TimetableCell {
  return {
    ...cell,
    arrival: cell.arrival === null ? null : cell.arrival + seconds,
    departure: cell.departure === null ? null : cell.departure + seconds,
    window: cell.window
      ? [cell.window[0] + seconds, cell.window[1] + seconds]
      : null,
  };
}

function firstStart(column: TimetableColumn): number | null {
  for (const cell of column.cells) {
    if (cell) {
      const time = cellTime(cell);
      if (time !== null) {
        return time;
      }
      if (cell.window) {
        return cell.window[0];
      }
    }
  }
  return null;
}

/** By time at the first stop both serve, else by first time. */
function compareColumns(a: TimetableColumn, b: TimetableColumn): number {
  for (let i = 0; i < a.cells.length; i++) {
    const ca = a.cells[i];
    const cb = b.cells[i];
    const ta = ca ? cellTime(ca) : null;
    const tb = cb ? cellTime(cb) : null;
    if (ta !== null && tb !== null) {
      return Math.sign(ta - tb);
    }
  }
  return Math.sign((firstStart(a) || 0) - (firstStart(b) || 0));
}

function buildTimetable(
  source: TimetableSource,
  trips: SourceTrip[],
  dayType: DayType,
  blocks: Blocks
): Timetable {
  const sequence = sequenceOf(source, trips);
  const rowIds = sequence.stops.map((stop) => stop.ref.id);
  const day = dayType.dates[0];

  const shifts = rowIds.map(() => 0);
  const zones: (string | null)[] = rowIds.map(() => null);
  rowIds.forEach((id, row) => {
    const zone = stopTimezone(source, id);
    if (zone && zone !== source.timezone) {
      shifts[row] = timezoneShift(zone, source.timezone, day);
      zones[row] = zone;
    }
  });

  const columns: TimetableColumn[] = [];
  const flagged = new Set<number>();
  let anyFlag = false;
  const boarding = rowIds.map(() => new Set<number>());
  const served = rowIds.map(() => new Set<string>());
  for (const trip of trips) {
    const rows = trip.stopTimes.map((_, i) => sequence.positionOf(trip.id, i));
    trip.stopTimes.forEach((st, i) => {
      const row = rows[i];
      if (row === null) {
        return;
      }
      if (st.timepoint !== null) {
        anyFlag = true;
      }
      if (st.timepoint === 1) {
        flagged.add(row);
      }
      boarding[row].add(wheelchairBoarding(source, st.place));
      served[row].add(st.place);
    });
    // Trips starting before local midnight run on the previous local day.
    const dayShift = -tripDayOffset(source, trip, day) * DAY_SECONDS;
    const nextTrip = blocks.nextTrip(trip, tripDates(dayType, trip.id)[0]);
    for (const [headway, offset] of tripColumns(trip)) {
      const cells: (TimetableCell | null)[] = rowIds.map(() => null);
      trip.stopTimes.forEach((st, i) => {
        const row = rows[i];
        if (row === null) {
          return;
        }
        let cell = shiftCell(
          {
            arrival: st.arrival,
            departure: st.departure,
            pickup: st.pickup !== 1,
            dropOff: st.dropOff !== 1,
            request: st.pickup === 3 || st.dropOff === 3,
            window: st.window,
            booking: st.booking,
          },
          offset + shifts[row] + dayShift
        );
        // Two platforms of one station in a row: arrive at the first.
        const earlier = cells[row];
        if (earlier) {
          cell = { ...cell, arrival: earlier.arrival ?? cell.arrival };
        }
        cells[row] = cell;
      });
      columns.push({
        tripId: trip.id,
        shortName: trip.shortName,
        headsign: headsignOf(source, trip),
        cells,
        headway,
        bikes: trip.bikes,
        wheelchair: trip.wheelchair,
        nextTrip: headway ? '' : nextTrip,
        dayShift,
      });
    }
  }
  columns.sort(compareColumns);

  const counts = new Map<string, number>();
  for (const column of columns) {
    counts.set(column.headsign, (counts.get(column.headsign) ?? 0) + 1);
  }
  const headsigns = [...counts.keys()].sort(
    (a, b) => counts.get(b)! - counts.get(a)!
  );

  return {
    routeId: source.routeId,
    directionId: trips[0].direction,
    headsigns,
    dayType,
    rows: rowIds.map((id, row): TimetableRow => {
      const place = source.place(id);
      const stops = [...served[row]]
        .map((s) => source.place(s))
        .filter((p): p is SourcePlace => p !== undefined && p.kind === '');
      const known = place?.kind === '' ? place : undefined;
      return {
        stopId: id,
        kind: place?.kind ?? '',
        name: placeName(source, id) || id,
        exact: flagged.has(row) || !anyFlag,
        timezone: zones[row],
        shift: shifts[row],
        wheelchair: boarding[row].size === 1 ? [...boarding[row]][0] : 0,
        code: known?.code || shared(new Set(stops.map((p) => p.code))),
        platform: shared(new Set(stops.map((p) => p.platform))),
      };
    }),
    columns,
    sequence,
  };
}

/** Timetables per direction, then branch, then day type. */
export function routeTimetables(
  source: TimetableSource,
  types: readonly DayType[]
): Timetable[] {
  const blocks = new Blocks(source);
  const byDirection = new Map<number, SourceTrip[]>();
  for (const trip of source.trips) {
    if (trip.stopTimes.length === 0) {
      continue;
    }
    const direction = trip.direction ?? 0;
    byDirection.set(direction, [...(byDirection.get(direction) ?? []), trip]);
  }
  const tables: Timetable[] = [];
  for (const direction of [...byDirection.keys()].sort((a, b) => a - b)) {
    for (const branch of branches(source, byDirection.get(direction)!)) {
      for (const dayType of types) {
        const ids = new Set(dayType.tripIds);
        const running = branch.filter((trip) => ids.has(trip.id));
        if (running.length > 0) {
          tables.push(buildTimetable(source, running, dayType, blocks));
        }
      }
    }
  }
  return tables;
}

/**
 * A route's timetables over `days` from the Monday of `today`'s week (or the
 * feed's first service date, `feedFirst`, when later); when the route runs on
 * none of them, over its last or first `days` of service. Null when it has no
 * timetable at all. `today` is the feed's local date (`todayIn`).
 */
export function windowTimetables(
  source: TimetableSource,
  today: EpochDay,
  feedFirst: EpochDay | null,
  days: number
): { window: TimetableWindow; tables: Timetable[] } | null {
  const start = horizonStart(today, feedFirst);
  for (const window of routeWindows(source.services, start, days)) {
    const types = windowDayTypes(source, { start: window.start, days });
    const tables = routeTimetables(source, types);
    if (tables.length > 0) {
      return { window, tables };
    }
  }
  return null;
}
