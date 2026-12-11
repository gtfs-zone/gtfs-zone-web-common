/**
 * Day types: a route's dates grouped by the trips running on them (Weekday,
 * Saturday, Sunday, and exceptions such as a holiday), the window of dates
 * timetables are made over, and the typical day the date-free text describes.
 *
 * String-free: dates in, `DayType` out. Naming a day type is the caller's.
 * Nothing here reads the clock: today is always a parameter.
 */

import {
  firstServiceDate,
  lastServiceDate,
  runsOn,
  weekdayOf,
  type EpochDay,
  type ServiceDates,
} from './service-rule';

/**
 * Date groups whose trip sets share at least this share of their trips
 * (Jaccard) merge into one day type, with the trips that skip some of its
 * dates listed in `partial`.
 */
const MERGE_SIMILARITY = 0.8;

const DAY_SECONDS = 86_400;

/** A trip as day types see it. */
export interface DayTypeTrip {
  id: string;
  /** What a rider sees of the trip: trips with one key are one trip. */
  key: string;
  /**
   * Route, direction, number, headsign and first stop and time: trip sets
   * are compared by it, so retimed later stops keep a trip the same.
   */
  identity: string;
  /** Index into the services. */
  service: number;
  /**
   * Days (<= 0) from the trip's service date back to the local date of its
   * first time (`startDayOffset`).
   */
  shift: number;
}

/** A run of dates: `days` dates from `start`. */
export interface DateSpan {
  start: EpochDay;
  days: number;
}

/**
 * A set of trips running on (nearly) the same dates of a window. A regular day
 * type is named by the weekdays it usually runs on; `extra` lists dates it
 * also runs on and `missing` the usual weekdays it skips. An exception
 * (`regular` false) runs only on its dates.
 */
export interface DayType {
  regular: boolean;
  /** 0 for Monday to 6 for Sunday, ascending. */
  weekdays: number[];
  /** Ascending. */
  dates: EpochDay[];
  /** One trip per trip key, sorted. */
  tripIds: string[];
  /** The window the day types were made over. */
  window: DateSpan;
  extra: EpochDay[];
  missing: EpochDay[];
  /** Trips that run on only some of `dates`, with their dates. */
  partial: Map<string, EpochDay[]>;
}

/** The dates of the day type a trip runs on. */
export function tripDates(dayType: DayType, tripId: string): EpochDay[] {
  return dayType.partial.get(tripId) ?? dayType.dates;
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0;
  for (const value of a) {
    if (b.has(value)) {
      shared++;
    }
  }
  const union = a.size + b.size - shared;
  return union ? shared / union : 1;
}

/**
 * Group the window's dates by the set of trips running on each.
 *
 * Trips are compared by `key`, and each day type keeps one trip per key (the
 * first by id on the first date the key runs). Dates with near-identical sets
 * are clustered (MERGE_SIMILARITY), each cluster seeded by its commonest set.
 * The commonest cluster on each weekday is that weekday's regular schedule,
 * ties to the earliest. Clusters regular on no weekday are exceptions.
 *
 * Dates with the same running services share their trip set, so each such
 * set is worked out once: a long window costs little more than its distinct
 * service sets.
 */
export function dayTypes(
  trips: readonly DayTypeTrip[],
  services: readonly ServiceDates[],
  window: DateSpan
): DayType[] {
  // Trips by service and day shift.
  const pairs = new Map<
    string,
    { service: number; shift: number; trips: DayTypeTrip[] }
  >();
  for (const trip of trips) {
    const id = `${trip.service} ${trip.shift}`;
    let pair = pairs.get(id);
    if (!pair) {
      pairs.set(
        id,
        (pair = { service: trip.service, shift: trip.shift, trips: [] })
      );
    }
    pair.trips.push(trip);
  }
  const pairList = [...pairs.values()];

  const keyIndex = new Map<string, number>();
  const keyIdentity: string[] = [];
  for (const trip of trips) {
    if (!keyIndex.has(trip.key)) {
      keyIndex.set(trip.key, keyIdentity.length);
      keyIdentity.push(trip.identity);
    }
  }

  // Per date, its signature: the sorted keys running, as an id.
  const chosen = new Map<number, string>();
  const signatureOf = new Map<string, number>();
  const signatures: number[][] = [];
  const bySet = new Map<string, number>();
  const dateSignature: number[] = [];
  for (let offset = 0; offset < window.days; offset++) {
    const day = window.start + offset;
    const active = pairList
      .map((pair) =>
        runsOn(services[pair.service], day - pair.shift) ? '1' : '0'
      )
      .join('');
    let signature = bySet.get(active);
    if (signature === undefined) {
      const running: DayTypeTrip[] = [];
      pairList.forEach((pair, i) => {
        if (active[i] === '1') {
          running.push(...pair.trips);
        }
      });
      running.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const keys = new Set<number>();
      for (const trip of running) {
        const key = keyIndex.get(trip.key)!;
        if (!chosen.has(key)) {
          chosen.set(key, trip.id);
        }
        keys.add(key);
      }
      const sorted = [...keys].sort((a, b) => a - b);
      const id = sorted.join(',');
      signature = signatureOf.get(id);
      if (signature === undefined) {
        signature = signatures.length;
        signatureOf.set(id, signature);
        signatures.push(sorted);
      }
      bySet.set(active, signature);
    }
    dateSignature.push(signature);
  }

  // Dates per non-empty signature, in date order.
  const groups = new Map<number, EpochDay[]>();
  dateSignature.forEach((signature, offset) => {
    if (signatures[signature].length === 0) {
      return;
    }
    let dates = groups.get(signature);
    if (!dates) {
      groups.set(signature, (dates = []));
    }
    dates.push(window.start + offset);
  });

  const identities = new Map<number, Set<string>>();
  const identitySet = (signature: number): Set<string> => {
    let set = identities.get(signature);
    if (!set) {
      set = new Set(signatures[signature].map((key) => keyIdentity[key]));
      identities.set(signature, set);
    }
    return set;
  };

  // Most dates first, so each cluster is seeded by its commonest set.
  const ordered = [...groups.keys()].sort(
    (a, b) =>
      groups.get(b)!.length - groups.get(a)!.length ||
      groups.get(a)![0] - groups.get(b)![0]
  );
  const clusters: number[][] = [];
  const clusterOf = new Map<number, number>();
  for (const signature of ordered) {
    const found = clusters.findIndex(
      (cluster) =>
        jaccard(identitySet(cluster[0]), identitySet(signature)) >=
        MERGE_SIMILARITY
    );
    if (found >= 0) {
      clusters[found].push(signature);
      clusterOf.set(signature, found);
    } else {
      clusterOf.set(signature, clusters.length);
      clusters.push([signature]);
    }
  }

  // Per weekday, the cluster on most of its dates (-1: no trips), ties to the
  // one seen first.
  const counts: Map<number, number>[] = Array.from(
    { length: 7 },
    () => new Map()
  );
  dateSignature.forEach((signature, offset) => {
    const weekday = weekdayOf(window.start + offset);
    const cluster = clusterOf.get(signature) ?? -1;
    counts[weekday].set(cluster, (counts[weekday].get(cluster) ?? 0) + 1);
  });
  const regular = new Map<number, number[]>();
  counts.forEach((byCluster, weekday) => {
    let best = -1;
    let bestCount = 0;
    for (const [cluster, count] of byCluster) {
      if (count > bestCount) {
        best = cluster;
        bestCount = count;
      }
    }
    if (best >= 0) {
      regular.set(best, [...(regular.get(best) ?? []), weekday]);
    }
  });

  const result = clusters.map((cluster, index): DayType => {
    const dates = cluster
      .flatMap((signature) => groups.get(signature)!)
      .sort((a, b) => a - b);
    const member = new Set(dates);
    // Keys on only some of the cluster's signatures run on only some dates.
    const keySignatures = new Map<number, number[]>();
    for (const signature of cluster) {
      for (const key of signatures[signature]) {
        let list = keySignatures.get(key);
        if (!list) {
          keySignatures.set(key, (list = []));
        }
        list.push(signature);
      }
    }
    const partial: [string, EpochDay[]][] = [];
    for (const [key, list] of keySignatures) {
      if (list.length < cluster.length) {
        const runs = list
          .flatMap((signature) => groups.get(signature)!)
          .sort((a, b) => a - b);
        partial.push([chosen.get(key)!, runs]);
      }
    }
    partial.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const tripIds = [...keySignatures.keys()]
      .map((key) => chosen.get(key)!)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const weekdays = regular.get(index);
    if (weekdays) {
      const usual = new Set(weekdays);
      const missing: EpochDay[] = [];
      for (let offset = 0; offset < window.days; offset++) {
        const day = window.start + offset;
        if (usual.has(weekdayOf(day)) && !member.has(day)) {
          missing.push(day);
        }
      }
      return {
        regular: true,
        weekdays,
        dates,
        tripIds,
        window,
        extra: dates.filter((day) => !usual.has(weekdayOf(day))),
        missing,
        partial: new Map(partial),
      };
    }
    return {
      regular: false,
      weekdays: [...new Set(dates.map(weekdayOf))].sort((a, b) => a - b),
      dates,
      tripIds,
      window,
      extra: [],
      missing: [],
      partial: new Map(partial),
    };
  });

  // Regular day types in weekday order, then exceptions by date.
  return result.sort(
    (a, b) =>
      Number(!a.regular) - Number(!b.regular) ||
      (a.regular ? a.weekdays[0] - b.weekdays[0] : 0) ||
      a.dates[0] - b.dates[0]
  );
}

// The date-free text's rule (docs/frontend-rewrite.md in timetable-sites,
// option B): day types over the whole service, counts from the typical day.
// `textSpan` and `typicalDay` are the only places it lives.

/** The dates the date-free text describes: every date of the services. */
export function textSpan(services: readonly ServiceDates[]): DateSpan | null {
  const first = firstServiceDate(services);
  const last = lastServiceDate(services);
  return first === null || last === null
    ? null
    : { start: first, days: last - first + 1 };
}

/**
 * The trip set running on the most of the day type's dates, earliest on ties,
 * and its first date: a day type's trip count and first and last trips.
 */
export function typicalDay(dayType: DayType): {
  date: EpochDay;
  tripIds: string[];
} {
  const sets = new Map<
    string,
    { date: EpochDay; tripIds: string[]; count: number }
  >();
  const byDate = new Map<EpochDay, string[]>();
  const full: string[] = [];
  for (const tripId of dayType.tripIds) {
    const partial = dayType.partial.get(tripId);
    if (!partial) {
      full.push(tripId);
      continue;
    }
    for (const day of partial) {
      byDate.set(day, [...(byDate.get(day) ?? []), tripId]);
    }
  }
  let best: { date: EpochDay; tripIds: string[]; count: number } | null = null;
  for (const day of dayType.dates) {
    const tripIds = [...full, ...(byDate.get(day) ?? [])].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0
    );
    const id = tripIds.join('\u001f');
    let set = sets.get(id);
    if (!set) {
      sets.set(id, (set = { date: day, tripIds, count: 0 }));
    }
    set.count++;
    if (
      !best ||
      set.count > best.count ||
      (set.count === best.count && set.date < best.date)
    ) {
      best = set;
    }
  }
  return best
    ? { date: best.date, tripIds: best.tripIds }
    : { date: dayType.dates[0], tripIds: [] };
}

// The window from today, for timetables.

/** The Monday on or before `day`. */
function weekStart(day: EpochDay): EpochDay {
  return day - weekdayOf(day);
}

/**
 * The Monday of today's week, or the feed's first service date when that is
 * later, so the tables change at most once a week.
 */
export function horizonStart(
  today: EpochDay,
  feedFirst: EpochDay | null
): EpochDay {
  const start = weekStart(today);
  return feedFirst !== null ? Math.max(start, feedFirst) : start;
}

/** A window's first date, and whether it is outside the horizon. */
export interface TimetableWindow {
  start: EpochDay;
  /** 'expired' or 'upcoming' for a window outside the horizon, else ''. */
  state: '' | 'expired' | 'upcoming';
  /** The last service date when expired, the first when upcoming. */
  stateDate: EpochDay | null;
}

/**
 * The windows to try in turn for a route's timetables: `days` from `start`,
 * then, when the route's services ended before it, their last `days`, or when
 * they start later, their first.
 */
export function routeWindows(
  services: readonly ServiceDates[],
  start: EpochDay,
  days: number
): TimetableWindow[] {
  const windows: TimetableWindow[] = [{ start, state: '', stateDate: null }];
  const first = firstServiceDate(services);
  const last = lastServiceDate(services);
  if (first === null || last === null) {
    return windows;
  }
  if (last < start) {
    windows.push({
      start: Math.max(first, last - days + 1),
      state: 'expired',
      stateDate: last,
    });
  } else if (first > start) {
    windows.push({ start: first, state: 'upcoming', stateDate: first });
  }
  return windows;
}

// Timezones.

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Seconds `zone` is ahead of UTC at the instant `ms`. */
function zoneOffset(zone: string, ms: number): number {
  let format = formatters.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(zone, format);
  }
  const parts: Record<string, number> = {};
  for (const part of format.formatToParts(new Date(ms))) {
    parts[part.type] = Number(part.value);
  }
  const local = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  return Math.round((local - Math.floor(ms / 1000) * 1000) / 1000);
}

/** The instant of a local time in `zone`, as ms. */
function zoneInstant(zone: string, localMs: number): number {
  const guess = localMs - zoneOffset(zone, localMs) * 1000;
  return localMs - zoneOffset(zone, guess) * 1000;
}

/** Seconds to add to `routeZone` times to read them in `stopZone` on `day`, at noon. */
export function timezoneShift(
  stopZone: string,
  routeZone: string,
  day: EpochDay
): number {
  const noon = zoneInstant(routeZone, (day * DAY_SECONDS + 12 * 3600) * 1000);
  return zoneOffset(stopZone, noon) - zoneOffset(routeZone, noon);
}

/**
 * Days (<= 0) from a trip's service date back to the local date of its first
 * time `seconds`, read at a stop in `stopZone` (a 00:30 Eastern departure from
 * a Pacific stop leaves at 21:30 the evening before: -1).
 */
export function startDayOffset(
  seconds: number,
  stopZone: string,
  routeZone: string,
  day: EpochDay
): number {
  if (!stopZone || stopZone === routeZone) {
    return 0;
  }
  const local = seconds + timezoneShift(stopZone, routeZone, day);
  return Math.min(0, Math.floor(local / DAY_SECONDS));
}

/** The date in `zone` at the instant `now`: a feed's today. */
export function todayIn(zone: string, now: Date): EpochDay {
  const ms = now.getTime();
  return Math.floor((ms + zoneOffset(zone, ms) * 1000) / (DAY_SECONDS * 1000));
}
