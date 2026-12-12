/**
 * Holds the invariants of the station internals: the ground blob clears every
 * node of its station by its radius, and a pathway is drawn only between two
 * nodes of the same station. Documented in src/map/station-hull.ts and
 * src/map/station-internals.ts.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import { roundedHull } from '../src/map/station-hull';
import { buildStationInternals } from '../src/map/station-internals';

const M_PER_DEG_LAT = 110540;

/** Distance in meters from a point to a closed ring's nearest edge. */
function distanceToRing(p: [number, number], ring: [number, number][]): number {
  const mLng = 111320 * Math.cos((p[1] * Math.PI) / 180);
  const local = ([x, y]: [number, number]) => [
    (x - p[0]) * mLng,
    (y - p[1]) * M_PER_DEG_LAT,
  ];
  let best = Infinity;
  for (let i = 0; i + 1 < ring.length; i++) {
    const [ax, ay] = local(ring[i]);
    const [bx, by] = local(ring[i + 1]);
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(
      0,
      Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1))
    );
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

describe('roundedHull', () => {
  it('is null for no points or no radius', () => {
    assert.equal(roundedHull([], 10), null);
    assert.equal(roundedHull([[0, 0]], 0), null);
  });

  it('keeps every point at least the radius inside, for 1, 2 and many points', () => {
    const sets: [number, number][][] = [
      [[2.35, 48.85]],
      [
        [2.35, 48.85],
        [2.3505, 48.8502],
      ],
      [
        [2.35, 48.85],
        [2.3506, 48.8501],
        [2.3503, 48.8507],
        [2.3501, 48.8503],
        [2.3504, 48.8504],
      ],
    ];
    for (const points of sets) {
      const ring = roundedHull(points, 14);
      assert.ok(ring);
      assert.deepEqual(ring[0], ring[ring.length - 1]);
      for (const p of points) {
        // Chords of the corner arcs cut slightly inside the true circle.
        assert.ok(distanceToRing(p, ring) > 14 * 0.98);
      }
    }
  });
});

describe('buildStationInternals', () => {
  const stops = [
    { stop_id: 'A', location_type: '1', stop_lat: '48.85', stop_lon: '2.35' },
    {
      stop_id: 'A1',
      location_type: '0',
      parent_station: 'A',
      stop_lat: '48.8501',
      stop_lon: '2.3501',
    },
    {
      stop_id: 'A1b',
      location_type: '4',
      parent_station: 'A1',
      stop_lat: '48.8502',
      stop_lon: '2.3501',
    },
    { stop_id: 'B', location_type: '1', stop_lat: '48.86', stop_lon: '2.36' },
    {
      stop_id: 'B1',
      location_type: '0',
      parent_station: 'B',
      stop_lat: '48.8601',
      stop_lon: '2.3601',
    },
    { stop_id: 'C', location_type: '1', stop_lat: '48.87', stop_lon: '2.37' },
  ];
  const pathways = [
    {
      pathway_id: 'p1',
      from_stop_id: 'A1',
      to_stop_id: 'A1b',
      pathway_mode: '1',
    },
    {
      pathway_id: 'p2',
      from_stop_id: 'A1',
      to_stop_id: 'B1',
      pathway_mode: '1',
    },
  ];

  it('keeps only pathways within one station, boarding areas included', () => {
    const { pathways: lines } = buildStationInternals(stops, pathways);
    assert.deepEqual(
      lines.features.map((f) => [
        f.properties?.pathway_id,
        f.properties?.station_id,
      ]),
      [['p1', 'A']]
    );
  });

  it('draws a ground blob only for stations with a placed member', () => {
    const { ground } = buildStationInternals(stops, pathways);
    assert.deepEqual(
      ground.features.map((f) => f.properties?.station_id).sort(),
      ['A', 'B']
    );
  });
});
