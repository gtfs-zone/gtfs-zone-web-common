/**
 * Pathways that start and end at one place have an icon there per mode, with the
 * number of their rows; what no icon stands for keeps its marker, and from two on
 * its number (src/gtfs/station/places.ts). The map and the layers both ask here.
 */

import { describe, expect, it } from 'vitest';
import { joinPlaces, spotAfter, spotOffsets } from '../src/gtfs/station/places';

const row = (
  pathway_id: string,
  from_stop_id: string,
  to_stop_id: string,
  pathway_mode: string
) => ({ pathway_id, from_stop_id, to_stop_id, pathway_mode });

/** All at one place; only what starts with `n` is a plain node. */
const at = (stop_ids: string[], ...rows: ReturnType<typeof row>[]) => {
  const { spots, stacks } = joinPlaces('station', [{ stop_ids }], rows, (id) =>
    id.startsWith('n')
  );
  return {
    icons: spots.map((spot) => [
      spot.mode,
      spot.rows.map(({ pathway_id }) => pathway_id),
    ]),
    offsets: spots.map(({ offset }) => offset),
    numbers: stacks.map(({ stop_ids, count }) => [stop_ids, count]),
  };
};
const IN = row('in', 'n1', 'n2', '6');
const OUT = row('out', 'n2', 'n1', '7');

describe('one place', () => {
  it('has the way in and the way out of a gate side by side, and no number', () => {
    const { icons, offsets, numbers } = at(['n1', 'n2'], OUT, IN);
    expect(icons).toEqual([
      [6, ['in']],
      [7, ['out']],
    ]);
    expect(offsets).toEqual([
      { x: -12.5, y: 0 },
      { x: 12.5, y: 0 },
    ]);
    expect(numbers).toEqual([]);
  });

  it('has one icon per mode, whichever stops its rows join', () => {
    const { icons, numbers } = at(
      ['n1', 'n2', 'n3'],
      row('b', 'n2', 'n1', '5'),
      row('a', 'n1', 'n2', '5'),
      row('c', 'n3', 'n1', '5'),
      row('w', 'n3', 'n3', '')
    );
    expect(icons).toEqual([
      [1, ['w']],
      [5, ['a', 'b', 'c']],
    ]);
    expect(numbers).toEqual([]);
  });

  it('keeps the number of the nodes that no icon stands for', () => {
    const { offsets, numbers } = at(['n1', 'n2', 'n3', 'n4'], IN);
    expect(numbers).toEqual([[['n3', 'n4'], 2]]);
    expect(offsets[0].y).toBeGreaterThan(0);
    expect(at(['n1', 'n2', 'n3'], IN).numbers).toEqual([]);
  });

  it('has its icons beside the marker of a platform or a station', () => {
    const y = (...ids: string[]) => at([...ids, 'n1', 'n2'], IN).offsets[0].y;
    expect(y()).toBe(0);
    expect(y('platform')).toBeGreaterThan(0);
    expect(y('station')).toBeGreaterThan(y('platform'));
    const own = at(['platform', 'n1'], row('x', 'platform', 'n1', '6'));
    expect(own.offsets[0].y).toBeGreaterThan(0);
  });
});

it('gives icons with a number more room, and one more its place at the end', () => {
  const [a, b, c] = spotOffsets([1, 2, 1], null);
  expect(b.x - a.x).toBe(c.x - b.x);
  expect(b.x - a.x).toBeGreaterThan(25);
  expect(spotAfter({ offset: b, count: 2 }, 1)).toEqual(c);
});
