/**
 * Holds: timetables, day types, rail strips and route colors made here from
 * timetable-sites' route data match what its Python makes of the same feed.
 * Expected output is written by scripts/parity/site_parity.py: the small
 * feeds under fixtures/parity/, larger ones in `SITE_PARITY_DIR` when set.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { createReadStream, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { FIXTURES_DIR } from '../scripts/fixtures/checksums';
import { typicalDay } from '../src/gtfs/day-types';
import {
  routeColor,
  routeTextColor,
  setFeedRouteColors,
} from '../src/gtfs/route-colors';
import { routeGraph } from '../src/gtfs/route-graph';
import {
  endpointThreshold,
  isEndpoint,
  rowPaths,
} from '../src/gtfs/route-strip';
import {
  cellTime,
  routeDataSource,
  serviceDayTypes,
  windowTimetables,
  type RouteDataInput,
  type Timetable,
  type TimetableCell,
  type TimetableSource,
} from '../src/gtfs/timetable';
import type { DayType } from '../src/gtfs/day-types';

interface Header {
  feed: string;
  today: number;
  days: number;
  feedFirst: number | null;
  routes: [string, string | null, string | null][];
}

interface ExpectedTable {
  direction: number | null;
  headsigns: string[];
  dayType: unknown;
  rows: unknown[];
  columns: [
    string,
    string,
    string,
    unknown,
    number,
    number,
    string,
    boolean,
    number,
    unknown[],
  ][];
  graph: {
    laneCount: number;
    rows: unknown[];
    paths: string[][];
    endpoints: boolean[];
  };
}

interface Group {
  key: string;
  timezone: string;
  data: RouteDataInput;
  colors: [string, string, string, string][];
  window: {
    start: number;
    state: string;
    stateDate: number | null;
    tables: ExpectedTable[];
  } | null;
  text: unknown[];
}

/** Differences by kind, with the first few examples of each. */
type Tally = Map<string, { count: number; examples: string[] }>;

function note(tally: Tally, kind: string, example: string): void {
  let entry = tally.get(kind);
  if (!entry) {
    tally.set(kind, (entry = { count: 0, examples: [] }));
  }
  entry.count++;
  if (entry.examples.length < 3) {
    entry.examples.push(example);
  }
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** strip.py's path syntax ("M20,0V100") as route-strip writes it ("M 20,0 L 20,100"). */
function stripPath(d: string): string {
  return d
    .replace(/^M(\d+),(\d+)V(\d+)$/, 'M $1,$2 L $1,$3')
    .replace(
      /^M(\d+),(\d+)C(\d+,\d+) (\d+,\d+) (\d+,\d+)$/,
      'M $1,$2 C $3 $4 $5'
    );
}

function cellJson(cell: TimetableCell | null): unknown {
  if (!cell) {
    return null;
  }
  const arrival =
    cell.arrival !== null &&
    cell.departure !== null &&
    cell.arrival !== cell.departure
      ? cell.arrival
      : null;
  return [
    cellTime(cell),
    arrival,
    Number(cell.pickup),
    Number(cell.dropOff),
    Number(cell.request),
    cell.window,
    cell.booking,
  ];
}

function dayTypeJson(dayType: DayType): unknown {
  return {
    regular: dayType.regular,
    weekdays: dayType.weekdays,
    dates: dayType.dates,
    extra: dayType.extra,
    missing: dayType.missing,
    partial: Object.fromEntries(dayType.partial),
  };
}

/** Whether the trip calls at two stops of one station in a row. */
function platformPair(source: TimetableSource, tripId: string): boolean {
  const trip = source.trips.find((t) => t.id === tripId);
  const station = (id: string) => source.place(id)?.parent ?? id;
  return (
    trip?.stopTimes.some(
      (st, i) =>
        i > 0 &&
        st.place !== trip.stopTimes[i - 1].place &&
        station(st.place) === station(trip.stopTimes[i - 1].place)
    ) ?? false
  );
}

function compareTable(
  tally: Tally,
  where: string,
  source: TimetableSource,
  table: Timetable,
  expected: ExpectedTable
): void {
  const rows = table.rows.map((r) => [
    r.stopId,
    r.name,
    r.kind,
    r.exact,
    r.timezone,
    r.shift,
    r.wheelchair,
    r.code,
    r.platform,
  ]);
  const ids = rows.map((r) => r[0]);
  const expectedIds = expected.rows.map((r) => (r as unknown[])[0]);
  if (!same(ids, expectedIds)) {
    // A stop twice in a row (two platforms) or twice at all (a loop, or
    // patterns running opposite ways) sends the Python to its fold, which
    // orders the stops by its own rules.
    const repeats = (list: unknown[]) => new Set(list).size < list.length;
    note(
      tally,
      expectedIds.some((id, i) => id === expectedIds[i - 1])
        ? 'stop order: platforms of one station collapsed'
        : repeats(expectedIds) || repeats(ids)
          ? 'stop order: loop or cyclic patterns'
          : 'stop order',
      where
    );
    return;
  }
  if (
    table.directionId !== expected.direction ||
    !same(table.headsigns, expected.headsigns)
  ) {
    note(tally, 'table heading', where);
  }
  if (!same(dayTypeJson(table.dayType), expected.dayType)) {
    note(tally, 'table day type', where);
  }
  if (!same(rows, expected.rows)) {
    note(tally, 'row fields', where);
  }
  if (table.columns.length !== expected.columns.length) {
    note(tally, 'column count', where);
    return;
  }
  table.columns.forEach((column, i) => {
    const [
      tripId,
      shortName,
      headsign,
      headway,
      bikes,
      wheelchair,
      next,
      inGroup,
      dayShift,
      cells,
    ] = expected.columns[i];
    const at = `${where} column ${i}`;
    if (column.tripId !== tripId) {
      const ids = new Set(table.columns.map((c) => c.tripId));
      note(
        tally,
        expected.columns.every((c) => ids.has(c[0]))
          ? 'column order: same columns'
          : 'column order',
        at
      );
      return;
    }
    const ownHeadway = column.headway
      ? [column.headway.start, column.headway.end, column.headway.headwaySecs]
      : null;
    if (
      column.shortName !== shortName ||
      column.headsign !== headsign ||
      !same(ownHeadway, headway) ||
      column.bikes !== bikes ||
      column.wheelchair !== wheelchair ||
      column.dayShift !== dayShift
    ) {
      note(tally, 'column fields', at);
    }
    if (column.nextTrip !== next) {
      note(
        tally,
        inGroup ? 'block continuation' : 'block continuation to another route',
        at
      );
    }
    if (!same(column.cells.map(cellJson), cells)) {
      note(
        tally,
        platformPair(source, column.tripId)
          ? 'cells: platforms of one station collapsed'
          : new Set(ids).size < ids.length
            ? 'cells: loop or cyclic patterns'
            : 'cells',
        at
      );
    }
  });

  // A loop's return lane is lane 0, every other lane one to the right.
  const graph = routeGraph(table.sequence);
  const shift = graph.loop ? 1 : 0;
  const unshift = (lanes: number[]) => lanes.map((lane) => lane - shift);
  const lanes = graph.rows.map((r) => [
    r.lane - shift,
    unshift(r.through),
    unshift(r.merges),
    unshift(r.branches),
  ]);
  if (
    graph.laneCount - shift !== expected.graph.laneCount ||
    !same(lanes, expected.graph.rows)
  ) {
    note(tally, 'strip lanes', where);
  } else if (graph.loop) {
    note(tally, 'strip: loop lane', where);
  } else {
    const paths = graph.rows.map((_, k) =>
      rowPaths(graph, k, { kind: 'stop', leadIn: false, leadOut: false })
    );
    if (
      !same(
        paths,
        expected.graph.paths.map((row) => row.map(stripPath))
      )
    ) {
      note(tally, 'strip paths', where);
    }
  }
  const threshold = endpointThreshold(table.sequence.totalTrips);
  const endpoints = table.sequence.stopStats.map((s) =>
    isEndpoint(s, threshold)
  );
  if (!same(endpoints, expected.graph.endpoints)) {
    note(
      tally,
      table.columns.some((c) => c.headway) ||
        table.columns.length !== table.sequence.totalTrips
        ? 'strip endpoints: frequency columns'
        : 'strip endpoints',
      where
    );
  }
}

function compareGroup(
  tally: Tally,
  feed: string,
  group: Group,
  header: Header
): void {
  const where = `${feed} ${group.key}`;
  const source = routeDataSource(group.data, group.timezone);

  for (const [id, hashed, color, text] of group.colors) {
    if (routeColor(id).slice(1).toUpperCase() !== hashed.toUpperCase()) {
      note(tally, 'hashed color', `${where} ${id}`);
    }
    const route = header.routes.find((r) => r[0] === id)!;
    const fill = routeColor(id, route[1] ?? undefined);
    if (fill.slice(1).toUpperCase() !== color.toUpperCase()) {
      note(tally, 'badge color', `${where} ${id}`);
    }
    if (
      routeTextColor(fill, route[2] ?? undefined)
        .slice(1)
        .toUpperCase() !== text.toUpperCase()
    ) {
      note(tally, 'badge text color', `${where} ${id}`);
    }
  }

  const built = windowTimetables(
    source,
    header.today,
    header.feedFirst,
    header.days
  );
  const expected = group.window;
  if (!built || !expected) {
    if (built || expected) {
      note(tally, 'window', where);
    }
  } else if (
    built.window.start !== expected.start ||
    built.window.state !== expected.state ||
    built.window.stateDate !== expected.stateDate
  ) {
    note(tally, 'window', where);
  } else if (built.tables.length !== expected.tables.length) {
    note(tally, 'table count', where);
  } else {
    built.tables.forEach((table, i) =>
      compareTable(
        tally,
        `${where} table ${i}`,
        source,
        table,
        expected.tables[i]
      )
    );
  }

  const text = serviceDayTypes(source).map((dayType) => {
    const typical = typicalDay(dayType);
    return {
      regular: dayType.regular,
      weekdays: dayType.weekdays,
      dates: dayType.dates.length,
      first: dayType.dates[0],
      last: dayType.dates[dayType.dates.length - 1],
      trips: dayType.tripIds.length,
      typical: [typical.date, typical.tripIds],
    };
  });
  if (!same(text, group.text)) {
    note(tally, 'whole-service day types', where);
  }
}

interface FeedResult {
  feed: string;
  groups: number;
  tables: number;
  tally: Tally;
}

async function compareFeed(path: string): Promise<FeedResult> {
  const lines = createInterface({
    input: createReadStream(path),
    crlfDelay: Infinity,
  });
  let header: Header | null = null;
  let groups = 0;
  let tables = 0;
  const tally: Tally = new Map();
  for await (const line of lines) {
    if (!header) {
      header = JSON.parse(line) as Header;
      setFeedRouteColors(header.routes.map((r) => r[1] ?? undefined));
      continue;
    }
    const group = JSON.parse(line) as Group;
    groups++;
    tables += group.window?.tables.length ?? 0;
    compareGroup(tally, header.feed, group, header);
  }
  return { feed: header?.feed ?? path, groups, tables, tally };
}

function feedFiles(dir: string | undefined): string[] {
  if (!dir || !existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .map((name) => join(dir, name));
}

function report(result: FeedResult): string {
  const lines = [...result.tally].map(
    ([kind, { count, examples }]) =>
      `  ${kind}: ${count} (${examples.join('; ')})`
  );
  return [
    `${result.feed}: ${result.groups} route groups, ${result.tables} tables`,
    ...lines,
  ].join('\n');
}

/**
 * Differences by design:
 *
 * - Route data holds one route group, so a block continues only within it
 *   (the Python reads every route's blocks).
 * - Two platforms of one station in a row are one row here, two there.
 * - A stop visited twice (a loop) or patterns running opposite ways: here
 *   `route-sequence` orders visits by a topological sort where it can, the
 *   Python folds the patterns, so stops and the cells on them can be ordered
 *   or placed at another visit.
 * - A strip ending where it starts gets a return lane (lane 0).
 * - Columns equal at their first shared stop are a tie, and ties are not
 *   transitive: V8's and CPython's sorts can settle the same columns
 *   differently.
 * - Badge text keeps the feed's route_text_color however it contrasts, else
 *   black or white by luminance; the Python keeps it only past a contrast
 *   ratio, else picks the higher contrast.
 */
const BY_DESIGN = new Set([
  'block continuation to another route',
  'stop order: platforms of one station collapsed',
  'cells: platforms of one station collapsed',
  'stop order: loop or cyclic patterns',
  'cells: loop or cyclic patterns',
  'strip: loop lane',
  'column order: same columns',
  'badge text color',
]);

async function check(path: string): Promise<void> {
  const result = await compareFeed(path);
  if (process.env.SITE_PARITY_REPORT) {
    console.log(report(result));
  }
  const unexplained = [...result.tally.keys()].filter(
    (kind) => !BY_DESIGN.has(kind)
  );
  assert.deepEqual(unexplained, [], report(result));
}

describe('site parity, fixtures', () => {
  for (const path of feedFiles(join(FIXTURES_DIR, 'parity'))) {
    it(path.split('/').pop()!, () => check(path));
  }
});

describe.skipIf(!process.env.SITE_PARITY_DIR)(
  'site parity, SITE_PARITY_DIR',
  () => {
    for (const path of feedFiles(process.env.SITE_PARITY_DIR)) {
      it(path.split('/').pop()!, { timeout: 1_800_000 }, () => check(path));
    }
  }
);
