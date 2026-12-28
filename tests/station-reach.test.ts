/**
 * Whatever a station's rows are, a click can reach each of them on the map and in
 * the layers: every stop has a marker, and where several are at one place a number
 * that lists them all; every pathway between two of its stops is in one line or
 * one icon at a place, and no icon stands for a stop. In the layers the markers
 * and numbers of all levels are over the pathways of all levels, for the eye and
 * for the pointer (AGENTS.md, README.md, Station diagram).
 */

import { expect, test } from 'vitest';
import { pieceAt } from '../src/gtfs/station/diagram-hit';
import { layersScene } from '../src/gtfs/station/diagram-layers';
import { layersLayout } from '../src/gtfs/station/diagram-layout';
import { sightOf } from '../src/gtfs/station/diagram-look';
import { rowsOfLine } from '../src/gtfs/pathway-connections';
import { joinPlaces } from '../src/gtfs/station/places';
import type { StationFocus } from '../src/gtfs/station/spotlight';
import { buildGraph } from '../src/gtfs/station/station-graph';
import type { StationRows, StopRow } from '../src/gtfs/station/station-rows';
import { buildStationInternals } from '../src/map/station-internals';
import { stationOf } from './station-fixture';
import { drawnOf, WHOLE } from './station-pen';

/** The same numbers on every run. */
function randomOf(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

/** Few positions, so that stops of every type share them. */
function randomStation(seed: number): StationRows {
  const random = randomOf(seed + 1);
  const level = () => ['', 'up', 'down'][random(3)];
  const spots = 1 + random(4);
  const at = () => ({
    stop_lat: '52',
    stop_lon: String(13 + random(spots) / 1000),
  });
  const ids = Array.from({ length: 2 + random(9) }, (_, i) => `n${i}`);
  const stops = [
    { stop_id: 'S', location_type: '1', parent_station: '', ...at() },
    ...ids.map((stop_id) => ({
      stop_id,
      location_type: ['0', '2', '3', '3', '3', '4'][random(6)],
      parent_station: 'S',
      ...(random(8) ? at() : { stop_lat: '', stop_lon: '' }),
    })),
  ].map((stop) => ({ ...stop, stop_name: '', level_id: level() }) as StopRow);
  return stationOf({
    stops,
    levels: [
      { level_id: 'up', level_index: '0', level_name: 'Up' },
      { level_id: 'down', level_index: '-1', level_name: 'Down' },
    ],
    pathways: Array.from({ length: random(16) }, (_, i) => ({
      pathway_id: `p${i}`,
      from_stop_id: ids[random(ids.length)],
      to_stop_id: ids[random(ids.length)],
      pathway_mode: ['', ...'1234567'][random(8)],
      is_bidirectional: String(random(2)),
    })),
  });
}

const STATIONS = Array.from({ length: 300 }, (_, seed) => randomStation(seed));
const parsed = (list: string) => JSON.parse(list) as string[];
const idsOf = ({ stops, pathways }: StationRows) => ({
  stops: stops.map(({ stop_id }) => stop_id).sort(),
  pathways: pathways.map(({ pathway_id }) => pathway_id).sort(),
});

test('every stop of a place is alone there or in its number, whatever joins it', () => {
  for (const { stops, pathways } of STATIONS) {
    const positions = [...new Set(stops.map(({ stop_lon }) => stop_lon))];
    const places = positions.map((lon) => ({
      stop_ids: stops
        .filter(({ stop_lon }) => stop_lon === lon)
        .map(({ stop_id }) => stop_id),
    }));
    const { pairs, spots, stacks } = joinPlaces('S', places, pathways);
    places.forEach(({ stop_ids }, place) => {
      const nodes = stop_ids.filter((id) => id !== 'S');
      const own = stacks.filter((stack) => stack.place === place);
      expect(own.map((stack) => stack.stop_ids)).toEqual(
        nodes.length > 1 ? [[...stop_ids].sort()] : []
      );
    });
    const rows = [
      ...pairs.flatMap(({ lines }) =>
        lines.flatMap(({ connections }) => rowsOfLine(connections))
      ),
      ...spots.flatMap((spot) => rowsOfLine(spot.connections)),
    ];
    expect(rows.map(({ pathway_id }) => pathway_id).sort()).toEqual(
      pathways.map(({ pathway_id }) => pathway_id).sort()
    );
  }
});

test('the map has every pathway in one line or one icon', () => {
  for (const rows of STATIONS) {
    const { pathways, spots } = buildStationInternals(
      rows.stops,
      rows.pathways
    );
    const drawn = [...pathways.features, ...spots.features].flatMap(
      ({ properties }) => parsed(properties.pathway_ids)
    );
    expect(drawn.sort()).toEqual(idsOf(rows).pathways);
  }
});

const layersOf = (rows: StationRows, focus: StationFocus) => {
  const graph = buildGraph(rows);
  return layersScene(graph, layersLayout(graph, null), focus, {
    width: 1000,
    height: 700,
    top: 0,
    orbit: null,
    gap: 1,
    look: WHOLE,
    shapes: null,
  });
};

test('the layers have a marker for every stop, and all at its place in it', () => {
  for (const rows of STATIONS.slice(0, 60)) {
    const pieces = drawnOf(layersOf(rows, { type: 'station' }));
    const marked = pieces.filter(
      ({ thing, marks }) => thing.kind === 'node' && marks.length > 0
    );
    const { stops, pathways } = idsOf(rows);
    expect(marked.map(({ thing }) => thing.id).sort()).toEqual(stops);
    for (const { thing } of marked) {
      expect(thing.targets.map(({ key }) => key)).toContain(thing.id);
    }
    const ways = pieces
      .filter(({ thing, marks }) => thing.kind === 'pathway' && marks.length)
      .flatMap(({ thing }) => thing.targets.map(({ key }) => key));
    expect([...new Set(ways)].sort()).toEqual(pathways);
  }
});

test('in the layers no pathway of any level is over a stop, whatever is open', () => {
  for (const rows of STATIONS.slice(0, 15)) {
    const { stops, pathways } = idsOf(rows);
    const focuses: StationFocus[] = [
      { type: 'station' },
      { type: 'node', id: stops[1] },
      ...pathways.slice(0, 1).map((id) => ({ type: 'pathway' as const, id })),
    ];
    for (const focus of focuses) {
      const pose = layersOf(rows, focus).pose!;
      for (const yaw of [pose.rest.yaw, pose.rest.yaw + 2]) {
        const frame = pose.seenFrom({ ...pose.rest, yaw }, 1);
        const seen = sightOf(frame, WHOLE);
        const pieces = pose.pieces(frame);
        const order = pieces.flatMap(({ thing: { kind } }) => {
          const at = ['pathway', 'node', 'stack'].indexOf(kind ?? '');
          return at < 0 ? [] : [at];
        });
        expect(order).toEqual([...order].sort());
        for (const { thing, box } of pieces) {
          if (thing.kind === 'node' || thing.kind === 'stack') {
            const { x, y, w, h } = box!(seen);
            const found = pieceAt(pieces, { x: x + w / 2, y: y + h / 2 }, seen);
            expect(['node', 'stack']).toContain(found?.thing.kind);
          }
        }
      }
    }
  }
});
