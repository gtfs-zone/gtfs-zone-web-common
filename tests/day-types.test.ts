import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import {
  dayTypes,
  horizonStart,
  routeWindows,
  startDayOffset,
  textSpan,
  timezoneShift,
  todayIn,
  tripDates,
  typicalDay,
  type DayTypeTrip,
} from '../src/gtfs/day-types';
import {
  activeServices,
  decodeServiceRule,
  epochDay,
  isoDate,
  serviceBounds,
  weekdayOf,
  type ServiceRule,
} from '../src/gtfs/service-rule';

const d = epochDay;

/** A service rule from ISO dates. */
function rule(
  first: string | null,
  last: string | null,
  weekdays: string,
  added: string[] = [],
  removed: string[] = []
): ServiceRule {
  const gaps = (dates: string[]) =>
    dates.map(d).map((day, i, all) => day - (i ? all[i - 1] : 0));
  return [
    first ? d(first) : 0,
    last ? d(last) : -1,
    weekdays,
    gaps(added),
    gaps(removed),
  ];
}

describe('service rules', () => {
  it('converts dates', () => {
    assert.equal(d('1970-01-01'), 0);
    assert.equal(d('20261211'), d('2026-12-11'));
    assert.equal(isoDate(d('2026-12-11')), '2026-12-11');
    assert.equal(weekdayOf(d('2026-12-07')), 0);
    assert.equal(weekdayOf(d('2026-12-13')), 6);
  });

  it('runs on calendar days and calendar_dates exceptions', () => {
    const weekdays = decodeServiceRule(
      rule(
        '2026-12-01',
        '2026-12-31',
        '1111100',
        ['2026-12-12'],
        ['2026-12-25']
      )
    );
    const added = decodeServiceRule(
      rule(null, null, '0000000', ['2027-01-02'])
    );
    const services = [weekdays, added];
    assert.deepEqual(activeServices(services, d('2026-12-11')), [0]);
    assert.deepEqual(activeServices(services, d('2026-12-12')), [0]);
    assert.deepEqual(activeServices(services, d('2026-12-13')), []);
    assert.deepEqual(activeServices(services, d('2026-12-25')), []);
    assert.deepEqual(activeServices(services, d('2027-01-02')), [1]);
    assert.deepEqual(serviceBounds(weekdays), [
      d('2026-12-01'),
      d('2026-12-31'),
    ]);
    assert.deepEqual(serviceBounds(added), [d('2027-01-02'), d('2027-01-02')]);
    assert.deepEqual(textSpan(services), { start: d('2026-12-01'), days: 33 });
  });
});

describe('the window from today', () => {
  const services = [
    decodeServiceRule(rule('2026-12-01', '2026-12-31', '1111111')),
  ];

  it('starts on the Monday of the week, or the feed`s first date', () => {
    assert.equal(
      horizonStart(d('2026-12-11'), d('2026-11-01')),
      d('2026-12-07')
    );
    assert.equal(
      horizonStart(d('2026-12-11'), d('2026-12-09')),
      d('2026-12-09')
    );
    assert.equal(horizonStart(d('2026-12-11'), null), d('2026-12-07'));
  });

  it('falls back to the last or first days of service', () => {
    assert.deepEqual(routeWindows(services, d('2027-02-01'), 28), [
      { start: d('2027-02-01'), state: '', stateDate: null },
      { start: d('2026-12-04'), state: 'expired', stateDate: d('2026-12-31') },
    ]);
    assert.deepEqual(routeWindows(services, d('2026-11-02'), 28)[1], {
      start: d('2026-12-01'),
      state: 'upcoming',
      stateDate: d('2026-12-01'),
    });
    assert.equal(routeWindows(services, d('2026-12-07'), 28).length, 1);
  });

  it('reads today in the feed`s timezone', () => {
    const now = new Date('2026-12-11T03:00:00Z');
    assert.equal(todayIn('America/New_York', now), d('2026-12-10'));
    assert.equal(todayIn('Asia/Tokyo', now), d('2026-12-11'));
  });
});

describe('timezones', () => {
  it('shifts route-zone times into a stop`s zone', () => {
    assert.equal(
      timezoneShift('America/Los_Angeles', 'America/New_York', d('2026-12-11')),
      -3 * 3600
    );
    // US summer time starts three weeks before the UK's: 4 hours, not 5.
    assert.equal(
      timezoneShift('Europe/London', 'America/New_York', d('2026-03-10')),
      4 * 3600
    );
  });

  it('moves a trip starting before local midnight to the previous day', () => {
    const day = d('2026-12-11');
    assert.equal(
      startDayOffset(30 * 60, 'America/Los_Angeles', 'America/New_York', day),
      -1
    );
    assert.equal(
      startDayOffset(9 * 3600, 'America/Los_Angeles', 'America/New_York', day),
      0
    );
    assert.equal(startDayOffset(30 * 60, '', 'America/New_York', day), 0);
  });
});

describe('dayTypes', () => {
  // Weekdays all December but Christmas; Saturdays; one extra Friday trip.
  const services = [
    rule('2026-12-01', '2026-12-31', '1111100', [], ['2026-12-25']),
    rule('2026-12-01', '2026-12-31', '0000010', ['2026-12-25']),
    rule(null, null, '0000000', ['2026-12-11', '2026-12-18']),
  ].map(decodeServiceRule);
  const trip = (id: string, service: number, key = id): DayTypeTrip => ({
    id,
    key,
    identity: key,
    service,
    shift: 0,
  });
  const trips = [
    trip('w1', 0),
    trip('w2', 0),
    trip('w3', 0),
    trip('w4', 0),
    trip('w5', 0),
    trip('s1', 1),
    trip('s2', 1),
    trip('f1', 2),
  ];
  const types = dayTypes(trips, services, { start: d('2026-12-07'), days: 21 });

  it('names regular weekdays and their exceptions', () => {
    assert.deepEqual(
      types.map((t) => [t.regular, t.weekdays]),
      [
        [true, [0, 1, 2, 3, 4]],
        [true, [5]],
      ]
    );
    const [weekday, saturday] = types;
    assert.deepEqual(weekday.missing, [d('2026-12-25')]);
    assert.deepEqual(saturday.extra, [d('2026-12-25')]);
    assert.deepEqual(weekday.tripIds, ['f1', 'w1', 'w2', 'w3', 'w4', 'w5']);
    assert.deepEqual(tripDates(weekday, 'f1'), [
      d('2026-12-11'),
      d('2026-12-18'),
    ]);
  });

  it('keeps one trip per key', () => {
    const twins = dayTypes([trip('a', 0, 'k'), trip('b', 0, 'k')], services, {
      start: d('2026-12-07'),
      days: 7,
    });
    assert.deepEqual(twins[0].tripIds, ['a']);
  });

  it('takes the typical day from the commonest trip set', () => {
    const typical = typicalDay(types[0]);
    assert.equal(typical.date, d('2026-12-07'));
    assert.deepEqual(typical.tripIds, ['w1', 'w2', 'w3', 'w4', 'w5']);
  });
});
