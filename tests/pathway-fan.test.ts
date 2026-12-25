/**
 * Holds: every pathway keeps a visible path of its own that starts and ends at
 * its nodes. Pathways on the same path fan out symmetrically, in the order of
 * their ids, whichever way round and in whatever order their rows are; at one
 * place they become loops. No coordinate is ever NaN. Documented in
 * src/map/pathway-fan.ts.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import { fanPathways, type FanEdge } from '../src/map/pathway-fan';
import { buildStationInternals } from '../src/map/station-internals';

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

const fan = (count: number, from: Coord, to: Coord): FanEdge[] =>
  Array.from({ length: count }, (_, i) => ({ id: `p${i}`, from, to }));

describe('fanPathways', () => {
  it('draws a lone pathway straight, marked where it has no room for an icon', () => {
    const [long] = fanPathways(fan(1, at(0, 0), at(30, 0)));
    assert.deepEqual(long, { coords: [at(0, 0), at(30, 0)], stub: false });
    const [short] = fanPathways(fan(1, at(0, 0), at(3, 0)));
    assert.deepEqual(short, { coords: [at(0, 0), at(3, 0)], stub: true });
  });

  it('is symmetric and evenly spaced, from node to node', () => {
    for (const length of [1.5, 6, 25, 200]) {
      for (const count of [2, 3, 5]) {
        const paths = fanPathways(fan(count, at(0, 0), at(length, 0)));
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
        for (const { coords, stub } of paths) {
          assert.deepEqual(coords[0], at(0, 0));
          assert.deepEqual(coords.at(-1), at(length, 0));
          assert.equal(stub, false);
        }
      }
    }
  });

  it('has no kinks', () => {
    for (const { coords } of fanPathways(fan(5, at(0, 0), at(40, 10)))) {
      const xy = coords.map(meters);
      for (let i = 2; i < xy.length; i++) {
        const turn =
          Math.atan2(xy[i][1] - xy[i - 1][1], xy[i][0] - xy[i - 1][0]) -
          Math.atan2(xy[i - 1][1] - xy[i - 2][1], xy[i - 1][0] - xy[i - 2][0]);
        assert.ok(Math.abs(turn) < 0.35, `turns ${turn}`);
      }
    }
  });

  it('puts a pathway on the same side whichever way round and in whatever order', () => {
    const [a, b] = [at(3, 40), at(0, 0)];
    const edges = fan(3, a, b);
    const mixed = [edges[2], { ...edges[0], from: b, to: a }, edges[1]];
    const plain = fanPathways(edges).map(({ coords }) => middle(coords));
    const [two, zero, one] = fanPathways(mixed).map(({ coords }) =>
      middle(coords)
    );
    [zero, one, two].forEach((top, i) => near(gap(top, plain[i]), 0));
  });

  it('separates pathways of different nodes that are at the same places', () => {
    const [one, two] = fanPathways([
      { id: 'a', from: at(0, 0), to: at(20, 0) },
      { id: 'b', from: at(20.2, 0), to: at(0, 0.2) },
    ]);
    assert.ok(gap(middle(one.coords), middle(two.coords)) > 2.5);
    assert.deepEqual(two.coords[0], at(20.2, 0));
  });

  it('loops around a place, each loop on its own', () => {
    for (const count of [1, 2, 3, 5, 12]) {
      for (const to of [at(0, 0), at(0.01, 0)]) {
        const paths = fanPathways(fan(count, at(0, 0), to));
        const tops = paths.map(({ coords }) => middle(coords));
        for (const { coords, stub } of paths) {
          assert.ok(coords.flat().every(Number.isFinite));
          assert.deepEqual(coords[0], at(0, 0));
          assert.deepEqual(coords.at(-1), to);
          assert.equal(stub, false);
        }
        tops.forEach((top, i) => {
          assert.ok(gap(top, [0, 0]) > 3);
          tops
            .slice(i + 1)
            .forEach((other) => assert.ok(gap(top, other) > 2.5));
        });
      }
    }
  });
});

describe('buildStationInternals', () => {
  it('keeps the lifts of a shaft and the properties of every pathway', () => {
    const node = (stop_id: string) => ({
      stop_id,
      location_type: '3',
      parent_station: 'S',
      stop_lat: '48.85',
      stop_lon: '2.35',
    });
    const { pathways } = buildStationInternals(
      [
        { stop_id: 'S', location_type: '1', stop_lat: LAT, stop_lon: 2.35 },
        node('L1'),
        node('L2'),
        node('L3'),
      ],
      [
        ['a', 'L1', 'L2'],
        ['b', 'L3', 'L2'],
      ].map(([pathway_id, from_stop_id, to_stop_id]) => ({
        pathway_id,
        from_stop_id,
        to_stop_id,
        pathway_mode: '5',
        is_bidirectional: '0',
      }))
    );
    const [a, b] = pathways.features;
    assert.deepEqual(b.properties, {
      pathway_id: 'b',
      station_id: 'S',
      from_stop_id: 'L3',
      to_stop_id: 'L2',
      pathway_mode: 5,
      is_bidirectional: '0',
      is_stub: false,
    });
    const tops = [a, b].map(({ geometry }) =>
      middle((geometry as GeoJSON.LineString).coordinates as Coord[])
    );
    assert.ok(gap(tops[0], tops[1]) > 2.5);
  });
});
