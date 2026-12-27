/**
 * The pointer finds what is drawn on top, but a node or a pathway through the
 * shapes and names over it, and nothing through a plate (README.md,
 * `diagram-hit.ts`).
 */

import { expect, test } from 'vitest';
import type { Piece } from '../src/gtfs/station/diagram-camera';
import { isInRings, isOnLine, pieceAt } from '../src/gtfs/station/diagram-hit';
import type { Sight } from '../src/gtfs/station/diagram-look';
import { thing, type Thing } from '../src/gtfs/station/diagram-thing';

const points = (...pairs: Array<[number, number]>) =>
  pairs.map(([x, y]) => ({ x, y }));

test('a line reaches beside it, and around its bends, but not past its ends', () => {
  const line = points([0, 0], [100, 0], [100, 100]);
  const isOn = (x: number, y: number) => isOnLine(line, { x, y }, 12);
  expect(isOn(50, 11)).toBe(true);
  expect(isOn(50, 13)).toBe(false);
  expect(isOn(108, -8)).toBe(true);
  expect(isOn(-1, 0)).toBe(false);
  expect(isOn(100, 101)).toBe(false);
});

test('a hole is not within its area', () => {
  const square = (from: number, to: number) =>
    points([from, from], [to, from], [to, to], [from, to], [from, from]);
  const rings = [square(0, 30), square(10, 20)];
  expect(isInRings(rings, { x: 5, y: 15 })).toBe(true);
  expect(isInRings(rings, { x: 15, y: 15 })).toBe(false);
  expect(isInRings(rings, { x: 40, y: 15 })).toBe(false);
});

const piece = (
  thing: Thing,
  isPlate = false,
  hit: true | 'near' = true
): Piece => ({
  thing,
  isPlate,
  paint: () => {},
  holds: () => hit,
});
const [node, way, shape, level] = (
  ['node', 'pathway', 'shape', 'level'] as const
).map((kind) => piece(thing(kind, kind)));
const number = piece(thing('stack', 'stack'));
const beside = piece(thing('node', 'beside'), false, 'near');
const icon = { ...way, isOnStops: true };
const own = { ...piece(thing('mark', 'own')), isOnStops: true };
const plate = piece(thing(null, 'plate'), true);

test.each([
  ['a shape lets a node through', [plate, node, shape], node],
  ['a name lets a pathway through', [plate, way, level], way],
  ['a plate lets nothing through', [node, plate, shape], shape],
  ['a plate covers what is below', [node, plate], plate],
  ['a node is over a pathway, whichever is drawn last', [node, way], node],
  ['an icon in its place wins over the node under it', [node, icon], icon],
  ['a pathway wins beside a node', [way, beside], way],
  ['a number wins over all', [number, node, way], number],
  ['a number wins over an icon in its place', [number, icon], number],
  ['an icon of the host wins over a number below', [number, own], own],
  ['a plate covers a number too', [number, plate, way], way],
])('%s', (_, pieces, found) => {
  expect(pieceAt(pieces, { x: 0, y: 0 }, {} as Sight)).toBe(found);
});
