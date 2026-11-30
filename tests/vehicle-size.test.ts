/**
 * Holds the invariant that a vehicle's size is continuous in zoom for a fixed
 * crowd, so a zoom never ends in a jump: the crowd scale is a function of
 * zoom, capped at 1, and the size never drops below its floor. Documented in
 * src/map/vehicle-size.ts.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import {
  CROWD_LEVELS,
  VEHICLE_SIZE,
  crowdAt,
  crowdLevels,
  VEHICLE_ZOOMS,
  crowdCell,
  hitDiameter,
  scaleAt,
  sizeAt,
  stopAt,
  worldPoint,
  worldSpacing,
  type VehicleSizeKind,
} from '../src/map/vehicle-size';

const KINDS = Object.keys(VEHICLE_SIZE) as VehicleSizeKind[];

describe('scaleAt', () => {
  it('is 1 when nothing crowds', () => {
    for (const z of VEHICLE_ZOOMS) {
      assert.equal(scaleAt(Infinity, z), 1);
    }
  });

  it('matches the screen spacing it was measured from', () => {
    const z0 = 12.3;
    const d = hitDiameter(z0);
    const world = worldSpacing(d * 0.4, z0);
    assert.ok(Math.abs(scaleAt(world, z0) - 0.4) < 1e-9);
  });

  it('never exceeds 1 and never falls as you zoom in', () => {
    const world = worldSpacing(5, 10);
    let prev = 0;
    for (let z = 8; z <= 18; z += 0.1) {
      const s = scaleAt(world, z);
      assert.ok(s <= 1);
      assert.ok(s >= prev - 1e-9, `scale fell at z${z.toFixed(1)}`);
      prev = s;
    }
  });
});

describe('sizeAt', () => {
  it('never falls below the floor', () => {
    for (const kind of KINDS) {
      for (const z of VEHICLE_ZOOMS) {
        assert.ok(sizeAt(kind, 1e-9, z) >= stopAt(VEHICLE_SIZE[kind].floor, z));
      }
    }
  });

  it('is the full size when nothing crowds', () => {
    for (const kind of KINDS) {
      for (const z of VEHICLE_ZOOMS) {
        assert.equal(
          sizeAt(kind, Infinity, z),
          stopAt(VEHICLE_SIZE[kind].full, z)
        );
      }
    }
  });

  it('changes by a small amount between neighbouring zoom stops', () => {
    const world = worldSpacing(8, 12);
    for (const kind of KINDS) {
      for (let i = 1; i < VEHICLE_ZOOMS.length; i++) {
        const a = sizeAt(kind, world, VEHICLE_ZOOMS[i - 1]);
        const b = sizeAt(kind, world, VEHICLE_ZOOMS[i]);
        assert.ok(Math.abs(b - a) <= Math.max(a, b) * 0.5);
      }
    }
  });
});

describe('crowdCell', () => {
  it('stays the same across a zoom within one level', () => {
    assert.equal(crowdCell(11.6), crowdCell(12.4));
  });

  it('is the full hit diameter on screen at a whole zoom', () => {
    assert.ok(Math.abs(crowdCell(13) * 2 ** 13 - hitDiameter(13)) < 1e-9);
  });
});

describe('worldPoint', () => {
  it('maps the world corners and centre of a 512-pixel world', () => {
    const [x0, y0] = worldPoint(0, 0);
    assert.ok(Math.abs(x0 - 256) < 1e-9 && Math.abs(y0 - 256) < 1e-9);
    assert.ok(Math.abs(worldPoint(-180, 85.0511287798)[1]) < 1e-6);
    assert.equal(worldPoint(180, 0)[0], 512);
  });
});

describe('crowdLevels', () => {
  // A 40x40 grid of vehicles 0.001 zoom-0 px apart around (256, 256).
  const points: [number, number][] = [];
  for (let i = 0; i < 40; i++) {
    for (let j = 0; j < 40; j++) {
      points.push([256 + (i - 20) * 0.001, 256 + (j - 20) * 0.001]);
    }
  }
  const view = { x: 256, y: 256, halfW: 0.004, halfH: 0.003 };

  it('measures each level as a view landed on that zoom would', () => {
    const z = 16;
    const levels = crowdLevels(points, view, z);
    CROWD_LEVELS.forEach((level, i) => {
      const k = 2 ** (z - level);
      const landed = { ...view, halfW: view.halfW * k, halfH: view.halfH * k };
      assert.equal(crowdLevels(points, landed, level)[i], levels[i]);
    });
  });

  it('is Infinity at a level with no vehicle in view', () => {
    const empty = crowdLevels([], view, 14);
    assert.ok(empty.every((w) => w === Infinity));
    assert.equal(crowdAt(empty, 14), Infinity);
  });
});
