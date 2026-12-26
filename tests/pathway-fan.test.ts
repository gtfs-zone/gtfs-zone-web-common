/**
 * Holds: every line between two places keeps a visible path of its own that
 * starts and ends at its nodes, fanned out symmetrically whichever way round
 * its row is; and nodes less than a meter apart are one place. No coordinate is
 * ever NaN. Documented in src/map/pathway-fan.ts.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import { fanPathways, placesOf } from '../src/map/pathway-fan';

type Coord = [number, number];

const LAT = 48.85;
const M_LAT = 110540;
const M_LNG = 111320 * Math.cos((LAT * Math.PI) / 180);

/** A point this many meters east and north of the origin. */
const at = (x: number, y: number): Coord => [2.35 + x / M_LNG, LAT + y / M_LAT];
const meters = ([lon, lat]: Coord): Coord => [
  (lon - 2.35) * M_LNG,
  (lat - LAT) * M_LAT,
];
const middle = (coords: Coord[]): Coord => {
  const xy = coords.map(meters);
  const half = (xy.length - 1) / 2;
  const [a, b] = [xy[Math.floor(half)], xy[Math.ceil(half)]];
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
};
const near = (a: number, b: number, tolerance = 0.02) =>
  assert.ok(Math.abs(a - b) < tolerance, `${a} is not ${b}`);
const gap = (a: Coord, b: Coord) => Math.hypot(a[0] - b[0], a[1] - b[1]);

const fan = (count: number, from: Coord, to: Coord) =>
  fanPathways(
    from,
    to,
    Array.from({ length: count }, () => ({ from, to }))
  );

describe('fanPathways', () => {
  it('draws a lone pathway straight, marked where it has no room for an icon', () => {
    const [long] = fan(1, at(0, 0), at(30, 0));
    assert.deepEqual(long, {
      coords: [at(0, 0), at(30, 0)],
      stub: false,
      gap: 0,
    });
    const [short] = fan(1, at(0, 0), at(3, 0));
    assert.deepEqual(short, {
      coords: [at(0, 0), at(3, 0)],
      stub: true,
      gap: 0,
    });
  });

  it('is symmetric and evenly spaced, from node to node', () => {
    for (const length of [1.5, 6, 25, 200]) {
      for (const count of [2, 3, 5]) {
        const paths = fan(count, at(0, 0), at(length, 0));
        const tops = paths.map(({ coords }) => middle(coords));
        tops.forEach(([x, y], i) => {
          near(x, length / 2);
          near(y, -tops[count - 1 - i][1]);
        });
        const steps = tops.slice(1).map((top, i) => gap(top, tops[i]));
        steps.forEach((step) => {
          near(step, steps[0]);
          assert.ok(step > 2.5 && step < 7.1, `${step} m apart`);
        });
        for (const { coords, stub, gap: given } of paths) {
          near(given, steps[0]);
          assert.deepEqual(coords[0], at(0, 0));
          assert.deepEqual(coords.at(-1), at(length, 0));
          assert.equal(stub, false);
        }
      }
    }
  });

  it('has no kinks', () => {
    for (const { coords } of fan(5, at(0, 0), at(40, 10))) {
      const xy = coords.map(meters);
      for (let i = 2; i < xy.length; i++) {
        const turn =
          Math.atan2(xy[i][1] - xy[i - 1][1], xy[i][0] - xy[i - 1][0]) -
          Math.atan2(xy[i - 1][1] - xy[i - 2][1], xy[i - 1][0] - xy[i - 2][0]);
        assert.ok(Math.abs(turn) < 0.35, `turns ${turn}`);
      }
    }
  });

  it('puts a line on the same side whichever way round it runs', () => {
    const [a, b] = [at(0, 0), at(3, 40)];
    const plain = fan(3, a, b).map(({ coords }) => middle(coords));
    const mixed = fanPathways(a, b, [
      { from: b, to: a },
      { from: a, to: b },
      { from: b, to: a },
    ]);
    mixed.forEach(({ coords }, i) => near(gap(middle(coords), plain[i]), 0));
    assert.deepEqual(mixed[0].coords[0], b);
  });

  it('starts and ends at the nodes, not at their places', () => {
    const [one, two] = fanPathways(at(0, 0), at(20, 0), [
      { from: at(0, 0), to: at(20, 0) },
      { from: at(20.2, 0), to: at(0, 0.2) },
    ]);
    assert.ok(gap(middle(one.coords), middle(two.coords)) > 2.5);
    assert.deepEqual(two.coords[0], at(20.2, 0));
    assert.deepEqual(two.coords.at(-1), at(0, 0.2));
  });
});

describe('placesOf', () => {
  it('joins nodes less than a meter apart, whatever their order', () => {
    const nodes: Array<[string, Coord]> = [
      ['a', at(0, 0)],
      ['far north', at(0, 30)],
      ['b', at(0.5, 0.5)],
      ['c', at(0, 0)],
      ['d', at(1.5, 0)],
      ['west', at(-40, 0)],
    ];
    const places = placesOf(new Map(nodes));
    assert.deepEqual(
      places.map(({ stop_ids }) => stop_ids),
      [['west'], ['a', 'c', 'b'], ['far north'], ['d']]
    );
    assert.deepEqual(placesOf(new Map(nodes.reverse())), places);
  });
});
