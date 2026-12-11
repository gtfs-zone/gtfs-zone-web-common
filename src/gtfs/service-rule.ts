/**
 * A service's dates as site data stores them, and the services running on a
 * date. A date is an epoch day: days since 1970-01-01, read as a UTC date.
 */

/** Days since 1970-01-01. */
export type EpochDay = number;

/**
 * [first, last, weekdays, added, removed]: calendar.txt's range (last < first
 * without a calendar row), its seven 0/1 weekday digits from Monday, and
 * calendar_dates.txt's added and removed dates as gaps (the first as an epoch
 * day, each next one as days after the previous).
 */
export type ServiceRule = [
  first: EpochDay,
  last: EpochDay,
  weekdays: string,
  added: number[],
  removed: number[],
];

export interface ServiceDates {
  /** calendar.txt's range; `last < first` without a calendar row. */
  first: EpochDay;
  last: EpochDay;
  /** Monday first. */
  weekdays: boolean[];
  added: Set<EpochDay>;
  removed: Set<EpochDay>;
}

const DAY_MS = 86_400_000;

/** Epoch day of `YYYY-MM-DD` or `YYYYMMDD`. */
export function epochDay(date: string): EpochDay {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(date);
  if (!m) {
    throw new Error(`[ServiceRule] bad date ${date}`);
  }
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS;
}

/** `YYYY-MM-DD` of an epoch day. */
export function isoDate(day: EpochDay): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** 0 for Monday to 6 for Sunday (1970-01-01 was a Thursday). */
export function weekdayOf(day: EpochDay): number {
  return (((day + 3) % 7) + 7) % 7;
}

function ungap(gaps: readonly number[]): Set<EpochDay> {
  const out = new Set<EpochDay>();
  let day = 0;
  for (const gap of gaps) {
    day += gap;
    out.add(day);
  }
  return out;
}

export function decodeServiceRule(rule: ServiceRule): ServiceDates {
  const [first, last, weekdays, added, removed] = rule;
  return {
    first,
    last,
    weekdays: [...weekdays].map((digit) => digit === '1'),
    added: ungap(added),
    removed: ungap(removed),
  };
}

/** Whether the service runs on `day`: its calendar, then its exceptions. */
export function runsOn(service: ServiceDates, day: EpochDay): boolean {
  if (service.added.has(day)) {
    return true;
  }
  if (service.removed.has(day)) {
    return false;
  }
  return (
    service.first <= day &&
    day <= service.last &&
    service.weekdays[weekdayOf(day)]
  );
}

/** Indexes of the services running on `day`. */
export function activeServices(
  services: readonly ServiceDates[],
  day: EpochDay
): number[] {
  const out: number[] = [];
  services.forEach((service, i) => {
    if (runsOn(service, day)) {
      out.push(i);
    }
  });
  return out;
}

/**
 * The service's calendar range widened by its added dates, or null when it
 * has neither.
 */
export function serviceBounds(
  service: ServiceDates
): [EpochDay, EpochDay] | null {
  let first = Infinity;
  let last = -Infinity;
  if (service.last >= service.first) {
    first = service.first;
    last = service.last;
  }
  for (const day of service.added) {
    first = Math.min(first, day);
    last = Math.max(last, day);
  }
  return first <= last ? [first, last] : null;
}

/** The first date of any of the services, or null. */
export function firstServiceDate(
  services: Iterable<ServiceDates>
): EpochDay | null {
  let first: EpochDay | null = null;
  for (const service of services) {
    const bounds = serviceBounds(service);
    if (bounds && (first === null || bounds[0] < first)) {
      first = bounds[0];
    }
  }
  return first;
}

/** The last date of any of the services, or null. */
export function lastServiceDate(
  services: Iterable<ServiceDates>
): EpochDay | null {
  let last: EpochDay | null = null;
  for (const service of services) {
    const bounds = serviceBounds(service);
    if (bounds && (last === null || bounds[1] > last)) {
      last = bounds[1];
    }
  }
  return last;
}
