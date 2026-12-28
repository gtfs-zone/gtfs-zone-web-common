/**
 * Pathways that start and end at one place have an icon there per mode, with the
 * number of their connections (AGENTS.md, Architecture), below the marker that every stop keeps, and stops have
 * their number from two on (src/gtfs/station/places.ts). The map and the layers
 * both ask here.
 */

import { describe, expect, it } from 'vitest';
import { joinPlaces, spotAfter, spotOffsets } from '../src/gtfs/station/places';
import { SPOT_ICONS } from '../src/marks/tokens';

const row = (
  pathway_id: string,
  from_stop_id: string,
  to_stop_id: string,
  pathway_mode: string
) => ({ pathway_id, from_stop_id, to_stop_id, pathway_mode });

/** All at one place. */
const at = (stop_ids: string[], ...rows: ReturnType<typeof row>[]) => {
  const { spots, stacks } = joinPlaces('station', [{ stop_ids }], rows);
  return {
    icons: spots.map((spot) => [
      spot.mode,
      spot.connections.map(({ row, back }) =>
        [row, ...(back ? [back] : [])]
          .map(({ pathway_id }) => pathway_id)
          .join()
      ),
    ]),
    offsets: spots.map(({ offset }) => offset),
    numbers: stacks.map(({ stop_ids, count }) => [stop_ids, count]),
  };
};
const IN = row('in', 'n1', 'n2', '6');
const OUT = row('out', 'n2', 'n1', '7');

describe('one place', () => {
  it('has the way in and the way out of a gate side by side, below the number', () => {
    const { icons, offsets, numbers } = at(['n1', 'n2'], OUT, IN);
    expect(icons).toEqual([
      [6, ['in']],
      [7, ['out']],
    ]);
    expect(offsets).toEqual([
      { x: -12.5, y: SPOT_ICONS.below.stop },
      { x: 12.5, y: SPOT_ICONS.below.stop },
    ]);
    expect(numbers).toEqual([[['n1', 'n2'], 2]]);
  });

  it('has one icon per mode, whichever stops its rows join', () => {
    const { icons, numbers } = at(
      ['n1', 'n2', 'n3'],
      row('b', 'n2', 'n3', '5'),
      row('a', 'n1', 'n2', '5'),
      row('c', 'n3', 'n1', '5'),
      row('w', 'n3', 'n3', '')
    );
    expect(icons).toEqual([
      [1, ['w']],
      [5, ['a', 'b', 'c']],
    ]);
    expect(numbers).toEqual([[['n1', 'n2', 'n3'], 3]]);
  });

  it('counts the two directions of a way once, but every escalator', () => {
    const upAndDown = (mode: string) =>
      at(
        ['n1', 'n2', 'n3'],
        row('up', 'n1', 'n2', mode),
        row('down', 'n2', 'n1', mode),
        row('other', 'n2', 'n3', mode)
      ).icons;
    expect(upAndDown('5')).toEqual([[5, ['down,up', 'other']]]);
    expect(upAndDown('4')).toEqual([[4, ['down', 'other', 'up']]]);
  });

  it('has no number for one stop, nor for the station with one', () => {
    const loop = row('loop', 'n1', 'n1', '1');
    expect(at(['n1'], loop).numbers).toEqual([]);
    expect(at(['station', 'n1'], loop).numbers).toEqual([]);
  });

  it('has its icons further below the larger marker of a station', () => {
    const y = (...ids: string[]) => at([...ids, 'n1', 'n2'], IN).offsets[0].y;
    expect(y('station')).toBeGreaterThan(y());
  });
});

it('gives icons with a number more room, and one more its place at the end', () => {
  const [a, b, c] = spotOffsets([1, 2, 1], 'stop');
  expect(b.x - a.x).toBe(c.x - b.x);
  expect(b.x - a.x).toBeGreaterThan(25);
  expect(spotAfter({ offset: b, count: 2 }, 1)).toEqual(c);
});
