/**
 * A point of the pane and a level give the place on earth that is drawn there,
 * from every side and at every zoom, and an edit does not move the plan
 * (README.md, Station diagram).
 */

import { describe, expect, test } from 'vitest';
import {
  LEAST_PITCH,
  MOST_PITCH,
  type Orbit,
} from '../src/gtfs/station/diagram-camera';
import { graphScene, keptBoxes } from '../src/gtfs/station/diagram-graph';
import { layersScene } from '../src/gtfs/station/diagram-layers';
import { layoutStation } from '../src/gtfs/station/diagram-layout';
import {
  heldGraphLook,
  heldLook,
  type Look,
} from '../src/gtfs/station/diagram-look';
import { placeAt } from '../src/gtfs/station/diagram-place';
import { buildGraph, levelIndex } from '../src/gtfs/station/station-graph';
import type {
  LevelRow,
  StationRows,
  StopRow,
} from '../src/gtfs/station/station-rows';
import { DEEP } from './station-fixture';

const pane = { width: 800, height: 600, top: 50 };
const palette = { surface: '', ground: '', text: '', accent: '', onAccent: '' };
const STATION = { type: 'station' } as const;

const drawn = (
  rows: StationRows,
  origin?: Parameters<typeof layoutStation>[1]
) => {
  const graph = buildGraph(rows);
  return { graph, layout: layoutStation(graph, origin) };
};
const poseOf = ({ graph, layout }: ReturnType<typeof drawn>) =>
  layersScene(graph, layout, STATION, {
    ...pane,
    orbit: null,
    gap: 1,
    look: { zoom: 1, x: 0, y: 0 },
    shapes: null,
  }).pose!;

const deep = drawn(DEEP);
const pose = poseOf(deep);

const ORBITS: Array<Orbit | null> = [
  null,
  ...[0, 1, 2.5, 4, 6].flatMap((yaw) =>
    [LEAST_PITCH, 0.5, MOST_PITCH].map((pitch) => ({ yaw, pitch }))
  ),
];
const LOOKS: Look[] = [
  { zoom: 1, x: 0, y: 0 },
  { zoom: 0.4, x: 120, y: 60 },
  { zoom: 7, x: -900, y: -700 },
];

describe.each(ORBITS)('from %o', (orbit) => {
  test('a place on a level is found again where it is drawn', () => {
    const place = { lon: 7.43412, lat: 46.94585 };
    for (const look of LOOKS) {
      for (const level of DEEP.levels) {
        const row = pose.levels.indexOf(levelIndex(level));
        const { x, y } = pose.seenFrom(orbit ?? pose.rest, look.zoom).project({
          ...deep.layout.toMetres!(place.lon, place.lat),
          z: pose.heights[row],
        });
        const at = { x: x * look.zoom + look.x, y: y * look.zoom + look.y };
        const found = placeAt(at, level, { ...deep, pose, look, orbit })!;
        expect(found.lon).toBeCloseTo(place.lon, 9);
        expect(found.lat).toBeCloseTo(place.lat, 9);
      }
    }
  });
});

test('a level without a plate, or a plan without a position, has no place', () => {
  const look = LOOKS[0];
  const at = { x: 1, y: 1 };
  const view = { ...deep, pose, look, orbit: null };
  const other = { level_id: 'new', level_index: '9' } as LevelRow;
  expect(placeAt(at, other, view)).toBeNull();
  expect(placeAt(at, null, view)).toBeNull();
  const lost = drawn({
    ...DEEP,
    stops: DEEP.stops.map((stop) => ({ ...stop, stop_lat: '' })),
  });
  const nowhere = { ...lost, pose: poseOf(lost), look, orbit: null };
  expect(placeAt(at, DEEP.levels[0], nowhere)).toBeNull();
});

/** One stop far out, on a level of its own, and one stop less. */
const EDITED: StationRows = {
  ...DEEP,
  stops: [
    ...DEEP.stops.filter(({ stop_id }) => stop_id !== 'deep-entrance'),
    {
      stop_id: 'far',
      stop_lat: '46.9500',
      stop_lon: '7.4400',
      parent_station: 'deep',
      level_id: 'roof',
    } as unknown as StopRow,
  ],
  levels: [
    { level_id: 'roof', level_index: '2' } as unknown as LevelRow,
    ...DEEP.levels,
  ],
};

test('with the origin of before, what has not moved keeps its metres', () => {
  const held = drawn(EDITED, deep.layout.origin).layout;
  const own = drawn(EDITED).layout;
  const xy = (layout: typeof own, id: string) => {
    const { x, y } = layout.nodes.get(id)!;
    return [x, y];
  };
  expect(held.origin).toBe(deep.layout.origin);
  expect(xy(held, 'deep-red')).toEqual(xy(deep.layout, 'deep-red'));
  expect(xy(own, 'deep-red')).not.toEqual(xy(deep.layout, 'deep-red'));
});

test('an edit leaves a plate where it is in the pane, with a new one above', () => {
  const after = poseOf(drawn(EDITED, deep.layout.origin));
  expect(after.heights).toHaveLength(pose.heights.length + 1);
  const look = { zoom: 2, x: -300, y: -200 };
  const held = heldLook(pose, after, pose.rest, look, pane);
  const at = (each: typeof pose, { zoom, x, y }: Look, level: number) => {
    const z = each.heights[each.levels.indexOf(level)];
    const p = each.seenFrom(pose.rest, zoom).project({ x: 3, y: 4, z });
    return { x: p.x * zoom + x, y: p.y * zoom + y };
  };
  const moves = [0, -1, -2, -3.5].map((level) => {
    const [was, is] = [at(pose, look, level), at(after, held, level)];
    return Math.hypot(was.x - is.x, was.y - is.y);
  });
  expect(Math.min(...moves)).toBeCloseTo(0);
  expect(held.zoom * after.frame.scale).toBeCloseTo(
    look.zoom * pose.frame.scale
  );
});

test('the graph keeps a box in place, and the opened boxes open', () => {
  const after = drawn(EDITED, deep.layout.origin);
  const [street] = deep.layout.groups;
  expect(street.lead.id).toBe('deep-entrance');
  // Its lead is gone, and the hall that was in it is on its own.
  expect(
    keptBoxes(new Set(['deep-entrance']), deep.layout, after.layout)
  ).toEqual(new Set(['deep-hall']));
  expect(
    keptBoxes(new Set(['deep-red', 'gone']), deep.layout, after.layout)
  ).toEqual(new Set(['deep-red']));

  const [was, is] = [deep, after].map(({ graph, layout }) =>
    graphScene(graph, layout, STATION, {
      ...pane,
      palette,
      expanded: new Set(),
    })
  );
  const look = { zoom: 1.5, x: -100, y: -80 };
  const held = heldGraphLook(was, is, look, pane);
  expect(held.zoom * is.scale!).toBeCloseTo(look.zoom * was.scale!);
  const moves = [...is.boxes!].flatMap(([id, box]) => {
    const old = was.boxes!.get(id);
    return old
      ? [
          Math.hypot(
            old.x * look.zoom + look.x - box.x * held.zoom - held.x,
            old.y * look.zoom + look.y - box.y * held.zoom - held.y
          ),
        ]
      : [];
  });
  expect(Math.min(...moves)).toBeCloseTo(0);
});
