/**
 * The list for a click that means several things
 * (src/gtfs/station/station-choice.ts) names each entry by kind, level and where
 * it goes, has one entry for both directions of a connection, and gets headings
 * once it is long.
 */

import { describe, expect, it } from 'vitest';
import {
  chooseTarget,
  choiceOptions,
  type ChoiceLookup,
} from '../src/gtfs/station/station-choice';
import type { StationTarget } from '../src/gtfs/station/station-views';

const STOPS: Record<string, Record<string, string>> = {
  ST: { stop_name: 'Main', location_type: '1' },
  T2: { stop_name: 'Track 2', parent_station: 'ST', level_id: 'L1' },
  T10: { stop_name: 'Track 10', parent_station: 'ST', level_id: 'L1' },
  N1: { stop_name: 'Main', location_type: '3', level_id: 'L0' },
  N2: { stop_name: 'Main', location_type: '3', level_id: 'L1' },
  BUS: { stop_name: 'Bus' },
};
const way = (from_stop_id: string, to_stop_id: string, pathway_mode = '1') => ({
  from_stop_id,
  to_stop_id,
  pathway_mode,
  is_bidirectional: '0',
});
const PATHWAYS: Record<string, Record<string, string>> = {
  up: way('N1', 'N2', '4'),
  down: way('N2', 'N1', '4'),
  a: way('T2', 'T10'),
  b: way('N1', 'N2'),
  c: way('T10', 'T2'),
  d: way('N1', 'N2', '4'),
};
const lookup: ChoiceLookup<StationTarget> = {
  row: ({ table, key }) => (table === 'stops' ? STOPS : PATHWAYS)[key] ?? null,
  stop: (id) => STOPS[id] ?? null,
  levelName: (id) => ({ L0: 'Street', L1: 'Tracks' })[id] ?? id,
  mark: () => '',
};
const targets = (table: StationTarget['table'], ...ids: string[]) =>
  ids.map((key) => ({ table, key }));

describe('the list', () => {
  it('names the kind and level of a stop, stations first', () => {
    const options = choiceOptions(
      targets('stops', 'BUS', 'N1', 'T10', 'T2', 'ST'),
      lookup
    );
    expect(
      options.map(({ primary, secondary, detail }) => [
        primary,
        secondary,
        detail,
      ])
    ).toEqual([
      ['Main', 'Station', 'ST'],
      ['Bus', 'Stop', 'BUS'],
      ['Track 2', 'Platform', 'T2 · Tracks'],
      ['Track 10', 'Platform', 'T10 · Tracks'],
      ['Main', 'Node', 'N1 · Street'],
    ]);
  });

  it('has one entry per connection, for the row that differs if one does', () => {
    const list = (...differing: string[]) =>
      choiceOptions(targets('pathways', 'c', 'd', 'b', 'a'), {
        ...lookup,
        mark: ({ key }) => (differing.includes(key) ? '*' : ''),
      }).map(({ value, primary, detail }) => [value, primary, detail]);
    const others = [
      ['2', 'N1 → N2', 'b · Street → Tracks'],
      ['1', 'N1 → N2', 'd · Street → Tracks'],
    ];
    const there = ['3', 'Track 2 ↔ Track 10', 'a, c · Tracks'];
    expect(list()).toEqual([others[0], there, others[1]]);
    expect(list('a', 'c')).toEqual([others[0], there, others[1]]);
    expect(list('c')).toEqual([
      others[0],
      ['0', 'Track 10 ↔ Track 2', 'a, c · Tracks'],
      others[1],
    ]);
  });

  it('has an entry for each of two opposite escalators', () => {
    const options = choiceOptions(targets('pathways', 'up', 'down'), lookup);
    expect(options.map(({ value }) => value).sort()).toEqual(['0', '1']);
  });

  it('has the directions at one place as one, as its icon counts them', async () => {
    const at = { stop_lat: '1.0', stop_lon: '2' };
    const stops: typeof STOPS = {
      N1: { ...STOPS.N1, ...at },
      N2: { ...STOPS.N2, ...at, stop_lat: '1' },
    };
    const rows: typeof PATHWAYS = {
      up: way('N1', 'N2', '5'),
      down: way('N2', 'N1', '5'),
    };
    const here = {
      ...lookup,
      row: ({ key }: StationTarget) => rows[key],
      stop: (id: string) => stops[id],
    };
    const both = targets('pathways', 'up', 'down');
    const options = choiceOptions(both, here);
    expect(options.map(({ primary, detail }) => [primary, detail])).toEqual([
      ['N2 \u2194 N1', 'down, up \u00b7 Tracks \u2194 Street'],
    ]);
    expect(await chooseTarget(both, here)).toEqual(both[1]);
  });

  it('keeps a removed direction apart from the one still there', () => {
    const [a, c] = targets('pathways', 'a', 'c');
    const gone = { ...c, removed: true };
    expect(choiceOptions([a, gone], lookup)).toHaveLength(2);
  });

  it('opens a connection whose directions are both removed without asking', async () => {
    const gone = targets('pathways', 'a', 'c', 'up', 'down').map((target) => ({
      ...target,
      removed: true,
    }));
    const marked = { ...lookup, mark: () => '-' };
    expect(await chooseTarget(gone.slice(0, 2), marked)).toEqual(gone[0]);
    expect(choiceOptions(gone.slice(2), marked)).toHaveLength(2);
  });

  it('opens the only entry without asking', async () => {
    expect(await chooseTarget(targets('pathways', 'c', 'a'), lookup)).toEqual({
      table: 'pathways',
      key: 'a',
    });
  });

  it('gets headings only when it is long', () => {
    const many = targets(
      'pathways',
      ...Array.from({ length: 12 }, (_, i) => `x${i}`)
    );
    expect(choiceOptions(many, lookup)[0].group).toBe('Walkway');
    expect(choiceOptions(many.slice(0, 2), lookup)[0].group).toBeUndefined();
  });

  it('still lists a row that is gone', () => {
    const [option] = choiceOptions(targets('stops', 'GONE'), lookup);
    expect(option.primary).toBe('GONE');
  });
});
