/**
 * Holds: carriages draw in feed order, one row per car; each field gets its
 * own label/value row, the percentage once; occupancy
 * tints and figures follow the status; a carriage_sequence that disagrees
 * with feed order is flagged.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import type { VehicleCarriage } from '../src/gtfs/rt-types';
import { carriageTrain, carriageSequenceMismatch } from '../src/gtfs/carriages';

function rows(carriages: VehicleCarriage[]): string[] {
  return carriageTrain(carriages).split('grid-cols-[2.5rem_1fr]').slice(1);
}

describe('carriageTrain rows', () => {
  it('keeps feed order with one row per field sent', () => {
    const [a, b] = rows([
      { label: 'B', id: 'x', carriageSequence: 3, occupancyStatus: 5 },
      {},
    ]);
    assert.match(a, />Label<\/a><\/span><\/dt>\s*<dd[^>]*>B<\/dd>/);
    assert.match(a, />Carriage ID<\/a><\/span><\/dt>/);
    assert.match(a, />Occupancy<\/a><\/span><\/dt>\s*<dd[^>]*>Full<\/dd>/);
    assert.match(a, />Carriage sequence<\/a><\/span><\/dt>/);
    assert.doesNotMatch(a, /carriage_sequence 3/);
    assert.match(
      b,
      />Label<\/a><\/span><\/dt>\s*<dd[^>]*><span[^>]*>not reported/
    );
    assert.doesNotMatch(b, />Carriage ID<\/a><\/span><\/dt>/);
    assert.doesNotMatch(b, /Occupancy percentage/);
  });

  it('shows status and percentage on their own rows, the percentage once', () => {
    const [a] = rows([{ occupancyStatus: 1, occupancyPercentage: 22 }]);
    assert.match(
      a,
      />Occupancy<\/a><\/span><\/dt>\s*<dd[^>]*>Many seats available<\/dd>/
    );
    assert.match(a, />Occupancy percentage<\/a><\/span><\/dt>/);
    const visible = a.replace(/aria-label="[^"]*"/g, '');
    assert.equal(visible.split('22%').length - 1, 1);
  });

  it('says so when there are no carriages', () => {
    assert.match(carriageTrain([]), /No carriage details/);
  });
});

describe('carriageSequenceMismatch', () => {
  it('accepts 1..n in feed order or no sequence at all', () => {
    assert.equal(
      carriageSequenceMismatch([
        { carriageSequence: 1 },
        { carriageSequence: 2 },
      ]),
      false
    );
    assert.equal(carriageSequenceMismatch([{}, {}]), false);
  });

  it('flags reversed, partial, duplicated or offset sequences', () => {
    for (const seqs of [
      [2, 1],
      [1, undefined],
      [1, 1],
      [0, 1],
    ]) {
      assert.equal(
        carriageSequenceMismatch(seqs.map((s) => ({ carriageSequence: s }))),
        true,
        String(seqs)
      );
    }
  });
});

describe('carriageTrain cars', () => {
  it('draws one car per carriage with band tint and figures', () => {
    const html = carriageTrain([
      { occupancyStatus: 8, label: 'Loco' },
      { occupancyStatus: 1 },
      { occupancyStatus: 2 },
      { occupancyStatus: 5 },
      {},
    ]);
    const cars = html
      .split('role="img"')
      .slice(1)
      .map((s) => s.slice(0, s.indexOf('<dl')));
    assert.equal(cars.length, 5);
    assert.match(cars[0], /repeating-linear-gradient/);
    assert.match(cars[0], /rounded-t-2xl/);
    assert.match(cars[1], /bg-success/);
    assert.equal(cars[2].split('<svg').length - 1, 2);
    assert.match(cars[3], /bg-error/);
    assert.match(cars[4], /bg-base-200/);
    assert.match(cars[4], /rounded-b-2xl/);
    assert.doesNotMatch(html, /carriage_sequence values/);
  });

  it('warns when carriage_sequence disagrees with feed order', () => {
    const html = carriageTrain([
      { carriageSequence: 2 },
      { carriageSequence: 1 },
    ]);
    assert.match(
      html,
      /<code class="gtfs-name">carriage_sequence<\/code> values do not follow/
    );
  });
});
