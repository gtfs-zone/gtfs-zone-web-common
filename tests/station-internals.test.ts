// @vitest-environment happy-dom
/**
 * Holds the invariants of the station internals: the ground blob clears every
 * node of its station by its radius; a pathway is drawn only between two nodes
 * of the same station; every such pathway is in exactly one line or one
 * icon in its place;
 * stops without coordinates are at equal distances along the route between
 * located ones, and routes that would share a line are apart;
 * one connection between two places is a line, two are a bowed line each and
 * more share one with their number; and any row can be focused by its id.
 * Documented in src/map/station-hull.ts, src/map/station-internals.ts and
 * src/gtfs/unplaced-stops.ts.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import type { LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';

import { roundedHull } from '../src/map/station-hull';
import {
  PATHWAYS_ICONS_LAYER,
  PATHWAYS_SOURCE,
  PATHWAY_SPOTS_LAYER,
  PATHWAY_SPOTS_SOURCE,
  STATION_INTERNALS_LAYERS,
  STATION_STACKS_LAYER,
  StationInternalsLayers,
  buildStationInternals,
} from '../src/map/station-internals';
import { sharedMode } from '../src/gtfs/pathway-connections';
import { buildStopCoordResolver } from '../src/gtfs/stop-coords';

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

/** A node of station S this many meters east of it; none without `east`. */
const node = (stop_id: string, east?: number) => ({
  stop_id,
  location_type: '3',
  parent_station: 'S',
  stop_lat: east === undefined ? '' : '0',
  stop_lon: east === undefined ? '' : String(east / 111320),
});
const row = (
  pathway_id: string,
  from_stop_id: string,
  to_stop_id: string,
  pathway_mode = '1'
) => ({ pathway_id, from_stop_id, to_stop_id, pathway_mode });

const STATION = [
  { stop_id: 'S', location_type: '1', stop_lat: '0', stop_lon: '0' },
  node('a1', 20),
  node('a2', 20),
  node('b1', 60),
  node('b2', 60),
  node('c', 90),
];
const ROWS = [
  row('walk2', 'b1', 'a1'),
  row('walk1', 'a1', 'b1'),
  row('walk3', 'a2', 'b2'),
  row('stairs', 'a1', 'b1', '2'),
  row('lift', 'a1', 'a2', '5'),
  row('self', 'c', 'c'),
];
const props = <P>({ features }: { features: Array<{ properties: P }> }): P[] =>
  features.map(({ properties }) => properties);

describe('lines and stacks', () => {
  const linesOf = (...rows: ReturnType<typeof row>[]) =>
    buildStationInternals(STATION, rows).pathways.features;

  it('draws one connection as a straight line, both directions in it', () => {
    const [line, ...others] = linesOf(
      row('back', 'b1', 'a1'),
      row('there', 'a1', 'b1')
    );
    assert.deepEqual(others, []);
    assert.deepEqual(line.properties, {
      pathway_id: 'back',
      pathway_ids: '["back","there"]',
      stop_ids: '["a1","b1"]',
      count: 1,
      station_id: 'S',
      pathway_mode: 1,
      is_mixed: false,
    });
    const east = line.geometry.coordinates.map(([lon]) =>
      Math.round(lon * 111320)
    );
    assert.deepEqual(east, [60, 20]);
  });

  it('bows two connections apart, each knowing the other', () => {
    const lines = linesOf(
      row('walk', 'a1', 'b1'),
      row('up', 'a1', 'b1', '4'),
      row('walk back', 'b1', 'a1')
    );
    assert.deepEqual(
      props({ features: lines }).map((line) => [
        line.pathway_ids,
        line.twin_ids,
        line.pathway_mode,
        line.count,
      ]),
      [
        ['["up"]', '["walk","walk back"]', 4, 1],
        ['["walk","walk back"]', '["up"]', 1, 1],
      ]
    );
    const north = lines.map(
      ({ geometry }) => geometry.coordinates[10][1] * M_PER_DEG_LAT
    );
    const gap = lines[0].properties.twin_gap_m!;
    assert.ok(gap > 2);
    assert.ok(Math.abs(Math.abs(north[0] - north[1]) - gap) < 0.05);
    assert.ok(Math.abs(north[0] + north[1]) < 0.05);
  });

  it('bows two opposite escalators apart, not two opposite stairs', () => {
    const count = (mode: string) =>
      linesOf(row('1', 'a1', 'b1', mode), row('2', 'b1', 'a1', mode)).length;
    assert.deepEqual(['2', '3', '4', '5'].map(count), [1, 2, 2, 1]);
  });

  it('draws three or more as one straight line with their number', () => {
    for (const more of [[], [row('lift', 'a1', 'b1', '5')]]) {
      const [line, ...others] = linesOf(
        row('w1', 'a1', 'b1'),
        row('w1 back', 'b1', 'a1'),
        row('w2', 'a2', 'b2'),
        row('w3', 'b1', 'a1'),
        ...more
      );
      assert.deepEqual(others, []);
      assert.equal(line.geometry.coordinates.length, 2);
      assert.equal(line.properties.count, 3 + more.length);
      assert.equal(line.properties.is_mixed, more.length > 0);
      assert.equal(line.properties.twin_ids, undefined);
      assert.equal(
        JSON.parse(line.properties.pathway_ids).length,
        4 + more.length
      );
    }
  });

  it('has an arrow where all of a line is walked one way', () => {
    const arrow = (...rows: ReturnType<typeof row>[]) =>
      linesOf(...rows).map(({ properties }) => properties.arrow_zoom);
    const both = { ...row('1', 'a1', 'b1'), is_bidirectional: '1' };
    const up = (id: string) => row(id, 'a1', 'b1', '4');
    const down = row('9', 'b1', 'a1', '4');
    assert.deepEqual(arrow(both), [undefined]);
    assert.deepEqual(arrow(row('1', 'a1', 'b1'), row('2', 'b1', 'a1')), [
      undefined,
    ]);
    // 20 m on each side of the middle are more than 30 px from there on.
    assert.deepEqual(arrow(up('1')), [17]);
    assert.deepEqual(arrow(up('1'), down), [17, 17]);
    assert.deepEqual(arrow(up('1'), up('2'), up('3')), [17]);
    assert.deepEqual(arrow(up('1'), up('2'), down), [undefined]);
  });

  it('colours a shared line by the category its modes share', () => {
    const modes = (...list: string[]) =>
      sharedMode(list.map((mode) => row('p', 'a1', 'b1', mode)));
    assert.deepEqual(modes('4', '4'), { pathway_mode: 4, is_mixed: false });
    assert.deepEqual(modes('4', '2'), { pathway_mode: 2, is_mixed: true });
    assert.deepEqual(modes('4', '6'), { pathway_mode: 1, is_mixed: true });
  });

  it('draws the same whatever the order of the rows', () => {
    const { pathways, stacks } = buildStationInternals(STATION, ROWS);
    const other = buildStationInternals(
      [...STATION].reverse(),
      [...ROWS].reverse()
    );
    assert.deepEqual(props(other.pathways), props(pathways));
    assert.deepEqual(other.stacks, stacks);
  });

  it('has an icon for the pathways of a place and a number for its nodes', () => {
    const { spots, stacks } = buildStationInternals(STATION, ROWS);
    assert.deepEqual(
      props(spots).map(({ stop_ids, pathway_ids, count }) => [
        stop_ids,
        pathway_ids,
        count,
      ]),
      [
        ['["a1","a2"]', '["lift"]', 1],
        ['["c"]', '["self"]', 1],
      ]
    );
    assert.deepEqual(
      props(stacks).map(({ stop_ids, count }) => [stop_ids, count]),
      [
        ['["a1","a2"]', 2],
        ['["b1","b2"]', 2],
      ]
    );
  });

  it('gives a station and its one node at the same place no number', () => {
    const at = { stop_lat: '1', stop_lon: '1' };
    const child = (stop_id: string) => ({
      stop_id,
      location_type: '0',
      parent_station: 'T',
      ...at,
    });
    const station = { stop_id: 'T', location_type: '1', ...at };
    const stacks = (...nodes: string[]) =>
      props(
        buildStationInternals([station, ...nodes.map(child)], []).stacks
      ).map(({ stop_ids, count }) => [stop_ids, count]);
    assert.deepEqual(stacks('x'), []);
    assert.deepEqual(stacks('x', 'y'), [['["T","x","y"]', 2]]);
  });
});

describe('buildStopCoordResolver', () => {
  const metres = (a: [number, number], b: [number, number]) =>
    Math.hypot(a[0] - b[0], a[1] - b[1]) * 111320;
  const stops = [...STATION, node('one'), node('two'), node('alone')];
  const ways = [row('1', 'b1', 'one'), row('2', 'one', 'two')];

  it('keeps guesses apart from each other and from real places', () => {
    const resolve = buildStopCoordResolver(stops, ways);
    const guesses = ['one', 'two', 'alone'].map((id) => resolve(id)!);
    const real = STATION.map(({ stop_id }) => resolve(stop_id)!);
    guesses.forEach((at, i) => {
      for (const other of [...guesses.slice(i + 1), ...real]) {
        assert.ok(metres(at, other) > 2, `${metres(at, other)} m`);
      }
      assert.ok(metres(at, real[0]) < 200);
    });
  });

  const at = (place: [number, number]) => [
    place[0] * 111320,
    place[1] * M_PER_DEG_LAT,
  ];
  const ends = [node('west', 0), node('east', 120)];
  const route = (...ids: string[]) =>
    ids.slice(1).map((id, i) => row(`${ids[i]} ${id}`, ids[i], id));

  it('puts the stops of a route at about equal distances', () => {
    // The side branches at `r1` must not draw it towards them.
    const sides = ['s1', 's2', 's3', 's4'];
    const resolve = buildStopCoordResolver(
      [
        STATION[0],
        ...ends,
        ...['r1', 'r2', 'r3', ...sides].map((id) => node(id)),
      ],
      [
        ...route('west', 'r1', 'r2', 'r3', 'east'),
        ...sides.flatMap((id) => route('west', id, 'r1')),
      ]
    );
    ['r1', 'r2', 'r3'].forEach((id, i) => {
      const [x, y] = at(resolve(id)!);
      assert.ok(Math.hypot(x - 30 * (i + 1), y) < 6, `${id} is at ${x}, ${y}`);
    });
  });

  it('draws routes between the same two stops apart', () => {
    const resolve = buildStopCoordResolver(
      [STATION[0], ...ends, ...['a', 'b1', 'b2', 'b3'].map((id) => node(id))],
      [
        ...route('west', 'a', 'east'),
        ...route('west', 'b1', 'b2', 'b3', 'east'),
      ]
    );
    for (const id of ['b1', 'b2', 'b3']) {
      const apart = metres(resolve('a')!, resolve(id)!);
      assert.ok(apart > 5, `${id} is ${apart} m from the other`);
    }
  });

  it('spreads the ways to a lone exit over the distance to it', () => {
    // The hall is what would hold the ways back at the inner end.
    const hall = Array.from({ length: 12 }, (_, i) => `hall${i}`);
    const far = node('far', 300);
    const resolve = buildStopCoordResolver(
      [
        STATION[0],
        ...ends,
        far,
        ...[...hall, 'gate', 'a', 'b1', 'b2'].map((id) => node(id)),
      ],
      [
        ...hall.flatMap((id) => [
          ...route('west', id, 'east'),
          ...route(id, 'gate'),
        ]),
        ...route('gate', 'a', 'far'),
        ...route('gate', 'b1', 'b2', 'far'),
      ]
    );
    const way = (...ids: string[]) =>
      ids.slice(1).map((id, i) => metres(resolve(ids[i])!, resolve(id)!));
    for (const steps of [
      way('gate', 'a', 'far'),
      way('gate', 'b1', 'b2', 'far'),
    ]) {
      assert.ok(Math.max(...steps) < 1.5 * Math.min(...steps), `${steps}`);
    }
    assert.ok(metres(resolve('a')!, resolve('b1')!) > 5);
  });

  it('puts stops joined between located ones at most a little outside those', () => {
    const [EAST, NORTH, OUTSIDE] = [60, 16, 17];
    const corners = [
      [0, 0],
      [EAST, 0],
      [0, NORTH],
      [EAST, NORTH],
    ].map(([east, north], i) => ({
      ...node(`corner${i}`, east),
      stop_lat: String(north / M_PER_DEG_LAT),
    }));
    const between = Array.from({ length: 10 }, (_, i) => node(`between${i}`));
    const joins = between.flatMap(({ stop_id }, i) =>
      corners.map((corner, j) =>
        row(`${i} ${j}`, stop_id, corner.stop_id, String(1 + (i % 5)))
      )
    );
    const resolve = buildStopCoordResolver(
      [STATION[0], ...corners, ...between],
      joins
    );
    for (const { stop_id } of between) {
      const [lon, lat] = resolve(stop_id)!;
      const [x, y] = [lon * 111320, lat * M_PER_DEG_LAT];
      const isInside =
        x > -OUTSIDE &&
        x < EAST + OUTSIDE &&
        y > -OUTSIDE &&
        y < NORTH + OUTSIDE;
      assert.ok(isInside, `${stop_id} is at ${x}, ${y} m`);
    }
  });

  it('does not depend on the order of the rows', () => {
    const [one, other] = [
      buildStopCoordResolver(stops, ways),
      buildStopCoordResolver([...stops].reverse(), [...ways].reverse()),
    ];
    for (const { stop_id } of stops) {
      assert.deepEqual(one(stop_id), other(stop_id));
    }
  });

  it('has a place for whatever its station has one for, and no other', () => {
    const resolve = buildStopCoordResolver(
      [
        ...stops,
        { stop_id: 'lost' },
        { stop_id: 'in', parent_station: 'lost' },
      ],
      [...ways, row('3', 'alone', 'alone'), row('4', 'in', 'lost')]
    );
    assert.ok(resolve('alone'));
    assert.equal(resolve('in'), null);
    assert.equal(resolve('lost'), null);
  });
});

function fakeMap() {
  const layers = new Map<string, LayerSpecification>();
  const sources = new Map<string, { setData: () => void }>();
  const focused = new Set<string>();
  const hovered = new Set<string>();
  const map = {
    hasImage: () => true,
    setMissingStyleImageResolver: () => undefined,
    getSource: (id: string) => sources.get(id),
    addSource: (id: string) => sources.set(id, { setData: () => undefined }),
    removeSource: (id: string) => sources.delete(id),
    getLayer: (id: string) => layers.get(id),
    addLayer: (layer: LayerSpecification) => layers.set(layer.id, layer),
    removeLayer: (id: string) => layers.delete(id),
    setFilter: (id: string, filter: unknown) =>
      Object.assign(layers.get(id)!, { filter }),
    setPaintProperty: (id: string, name: string, value: unknown) =>
      Object.assign(layers.get(id)!.paint!, { [name]: value }),
    setLayoutProperty: (id: string, name: string, value: unknown) =>
      Object.assign(layers.get(id)!.layout!, { [name]: value }),
    setLayerZoomRange: (id: string, minzoom: number) =>
      Object.assign(layers.get(id)!, { minzoom }),
    setFeatureState: (
      { source, id }: { source: string; id: string },
      state: { focused?: boolean; hovered?: boolean }
    ) => {
      assert.ok([PATHWAYS_SOURCE, PATHWAY_SPOTS_SOURCE].includes(source));
      const isHover = state.hovered !== undefined;
      const held = isHover ? hovered : focused;
      if (isHover ? state.hovered : state.focused) {
        held.add(id);
      } else {
        held.delete(id);
      }
    },
  };
  return {
    map: map as unknown as MapLibreMap,
    layers,
    sources,
    focused,
    hovered,
  };
}

describe('StationInternalsLayers', () => {
  const setUp = () => {
    const fake = fakeMap();
    const touched: Array<readonly string[] | null> = [];
    const internals = new StationInternalsLayers(fake.map, {
      groundBefore: () => undefined,
      pathwaysBefore: () => undefined,
      clickable: true,
      onTouched: (stop_ids) => touched.push(stop_ids),
    });
    internals.setData(buildStationInternals(STATION, ROWS));
    internals.addLayers();
    return { ...fake, internals, touched };
  };

  it('focuses any row by its line or its icon', () => {
    const { internals, focused } = setUp();
    internals.setData(
      buildStationInternals(STATION, [
        ...ROWS,
        row('way', 'b1', 'c'),
        row('back', 'c', 'b1'),
      ])
    );
    internals.setFocusedPathway('walk3');
    assert.deepEqual([...focused], ['stairs']);
    internals.setFocusedPathway('lift');
    assert.deepEqual([...focused], ['lift']);
    internals.setFocusedPathway('way');
    assert.deepEqual([...focused], ['back']);
    internals.setFocusedPathway(null);
    assert.deepEqual([...focused], []);
  });

  it('keeps the focus through new data and a style change', () => {
    const { internals, layers, sources, focused } = setUp();
    internals.setFocusedPathway('walk3');
    internals.setData(buildStationInternals(STATION, [ROWS[2], ROWS[4]]));
    assert.deepEqual([...focused], ['walk3']);
    for (const lost of [layers, sources, focused]) {
      lost.clear();
    }
    internals.addLayers();
    assert.deepEqual([...focused], ['walk3']);
    internals.setFocusedPathway('lift');
    for (const lost of [layers, sources, focused]) {
      lost.clear();
    }
    internals.addLayers();
    assert.deepEqual([...focused], ['lift']);
  });

  it('dims what an open stop or pathway does not touch, if anything is left', () => {
    const { internals, layers, sources, touched } = setUp();
    const dimmed = () =>
      [...layers]
        .filter(([, { paint }]) => JSON.stringify(paint).includes('"literal"'))
        .map(([id]) => id);
    const FADED = [
      'pathways-casing',
      'pathways-core',
      'pathways-arrows',
      PATHWAYS_ICONS_LAYER,
      PATHWAY_SPOTS_LAYER,
      STATION_STACKS_LAYER,
    ];
    internals.setFocusedStop('a2');
    assert.deepEqual(dimmed(), FADED);
    assert.deepEqual(touched.at(-1), ['a1', 'a2', 'b1', 'b2']);
    internals.setExpandedStation('S');
    assert.deepEqual(dimmed(), FADED);
    layers.clear();
    sources.clear();
    internals.addLayers();
    assert.deepEqual(dimmed(), FADED);
    for (const alone of ['c', 'S']) {
      internals.setFocusedStop(alone);
      assert.deepEqual(dimmed(), []);
      assert.equal(touched.at(-1), null);
    }
    internals.setFocusedStop('c');
    internals.setData(
      buildStationInternals(STATION, [...ROWS, row('way', 'c', 'a1')])
    );
    assert.deepEqual(dimmed(), FADED);
    assert.deepEqual(touched.at(-1), ['a1', 'c']);
    internals.setFocusedStop(null);
    assert.deepEqual(dimmed(), []);
    internals.setFocusedPathway('way');
    assert.deepEqual(dimmed(), FADED);
    assert.deepEqual(touched.at(-1), ['a1', 'c']);
    internals.setFocusedPathway('gone');
    assert.deepEqual(dimmed(), []);
    internals.setFocusedPathway(null);
    internals.setSpotlight({
      stop_ids: new Set(['c']),
      pathway_ids: new Set(['way']),
    });
    assert.deepEqual(dimmed(), FADED);
    assert.deepEqual(touched.at(-1), ['c']);
    internals.setFocusedStop('a1');
    assert.notDeepEqual(touched.at(-1), ['c']);
    internals.setFocusedStop(null);
    assert.deepEqual(touched.at(-1), ['c']);
    internals.setSpotlight(null);
    assert.deepEqual(dimmed(), []);
  });

  it('counts a boarding area and its platform as touching', () => {
    const { internals, touched } = setUp();
    const area = { ...node('area', 25), parent_station: 'a1' };
    internals.setData(buildStationInternals([...STATION, area], []));
    internals.setFocusedStop('area');
    assert.deepEqual(touched.at(-1), ['a1', 'area']);
    internals.setFocusedStop('a1');
    assert.deepEqual(touched.at(-1), ['a1', 'area']);
  });

  it('marks the line of any row that is pointed at', () => {
    const { internals, hovered } = setUp();
    internals.setHoveredPathway('walk3');
    assert.deepEqual([...hovered], ['stairs']);
    internals.setHoveredPathway('lift');
    assert.deepEqual([...hovered], ['lift']);
    internals.setHoveredPathway(null);
    assert.deepEqual([...hovered], []);
  });

  it('narrows every layer to the expanded station, and removes them all', () => {
    const { internals, layers, sources } = setUp();
    assert.deepEqual([...layers.keys()], STATION_INTERNALS_LAYERS);
    assert.equal(layers.get(STATION_STACKS_LAYER)!.minzoom, 16);
    internals.setExpandedStation('S');
    for (const layer of layers.values()) {
      assert.match(JSON.stringify(layer), /"station_id"\],"S"/);
    }
    assert.equal(layers.get(STATION_STACKS_LAYER)!.minzoom, 0);
    internals.remove();
    assert.equal(layers.size + sources.size, 0);
  });
});
