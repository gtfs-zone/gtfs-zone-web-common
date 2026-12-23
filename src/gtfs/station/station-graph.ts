/**
 * How the rows of one station relate: what each pathway joins, what is on each
 * level, and what lies next to a focused row. Built once per `StationRows`, no DOM.
 */

import { hasValidCoords } from '../stop-coords';
import { fittablePoint } from '../../util/bbox';
import type {
  GtfsRow,
  LevelRow,
  PathwayRow,
  Place,
  StationRows,
  StopRow,
} from './station-rows';

/** One line on the map: a pathway row, or the two rows of a two-way one. */
export interface Connection {
  row: PathwayRow;
  /** The row back, when each direction is published on its own. */
  back: PathwayRow | null;
}

/** From where the reader stands: a node, or a level as a whole. */
export type Direction = 'out' | 'in' | 'both' | 'loop';

export interface NodeLink {
  connection: Connection;
  direction: Direction;
  otherId: string;
  /** Null when the station has no such stop. */
  other: StopRow | null;
}

export interface LevelExit {
  connection: Connection;
  /** `out` leaves the level. */
  direction: Direction;
  hereId: string;
  otherId: string;
  /** The `level_id` of the other end; empty when it has none. */
  otherLevel: string;
}

export interface StationGraph {
  /** As given, but that the station's own row is always among the stops. */
  rows: StationRows;
  station: StopRow;
  stops: ReadonlyMap<string, StopRow>;
  levels: ReadonlyMap<string, LevelRow>;
  /** Every pathway row by `pathway_id`, both rows of a pair included. */
  pathways: ReadonlyMap<string, Connection>;
  connections: readonly Connection[];
  /** The connections that touch a stop, by `stop_id`. */
  touching: ReadonlyMap<string, readonly Connection[]>;
  /** Stops under a stop other than the station: boarding areas. */
  children: ReadonlyMap<string, readonly StopRow[]>;
}

/** The `level_index` of a level as a number; null when it has no usable one. */
export function levelIndex(level: LevelRow | undefined): number | null {
  const text = level?.level_index?.trim() ?? '';
  const value = Number(text);
  // -0 and 0 are the same level.
  return text !== '' && Number.isFinite(value) ? value + 0 : null;
}

/** Where a stop's row says that it is; null when that is no place on earth. */
export function placeOf(stop: StopRow): Place | null {
  const { stop_lon, stop_lat } = stop;
  // An empty text counts as 0, also one of spaces.
  const isGiven = [stop_lon, stop_lat].every((text) => String(text).trim());
  const point =
    isGiven && hasValidCoords(stop)
      ? fittablePoint([Number(stop_lon), Number(stop_lat)])
      : null;
  return point && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90
    ? { lon: point[0], lat: point[1] }
    : null;
}

const isTwoWay = (row: GtfsRow): boolean => row.is_bidirectional === '1';

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) {
    list.push(value);
  } else {
    map.set(key, [value]);
  }
}

/**
 * Many feeds publish a two-way pathway as two one-way rows. Each row with a
 * return of the same mode is joined to it; every other row stands alone.
 */
export function pairPathways(rows: readonly PathwayRow[]): Connection[] {
  const waiting = new Map<string, Connection[]>();
  const connections: Connection[] = [];
  for (const row of rows) {
    const { from_stop_id: from, to_stop_id: to, pathway_mode: mode = '' } = row;
    const pairable = !isTwoWay(row) && from !== to;
    const first = pairable
      ? waiting.get(JSON.stringify([mode, to, from]))?.shift()
      : undefined;
    if (first) {
      first.back = row;
      continue;
    }
    const connection: Connection = { row, back: null };
    connections.push(connection);
    if (pairable) {
      push(waiting, JSON.stringify([mode, from, to]), connection);
    }
  }
  return connections;
}

export function buildGraph(given: StationRows): StationGraph {
  const { station: own, levels } = given;
  const rows = given.stops.some(({ stop_id }) => stop_id === own.stop_id)
    ? given
    : { ...given, stops: [own, ...given.stops] };
  const stops = new Map(rows.stops.map((stop) => [stop.stop_id, stop]));
  const station = stops.get(own.stop_id)!;
  const connections = pairPathways(rows.pathways);
  const pathways = new Map<string, Connection>();
  const touching = new Map<string, Connection[]>();
  for (const connection of connections) {
    const { row, back } = connection;
    for (const { pathway_id: id } of back ? [row, back] : [row]) {
      if (id && !pathways.has(id)) {
        pathways.set(id, connection);
      }
    }
    for (const end of new Set([row.from_stop_id, row.to_stop_id])) {
      push(touching, end, connection);
    }
  }
  const children = new Map<string, StopRow[]>();
  for (const stop of rows.stops) {
    const { parent_station: parent } = stop;
    if (parent && parent !== station.stop_id) {
      push(children, parent, stop);
    }
  }
  return {
    rows,
    station,
    stops,
    levels: new Map(levels.map((level) => [level.level_id, level])),
    pathways,
    connections,
    touching,
    children,
  };
}

/** The published row with this id, of the one or two in its connection. */
export function pathwayRow(
  graph: StationGraph,
  pathwayId: string
): PathwayRow | null {
  const connection = graph.pathways.get(pathwayId);
  if (!connection) {
    return null;
  }
  return connection.back?.pathway_id === pathwayId
    ? connection.back
    : connection.row;
}

function directionFrom({ row, back }: Connection, fromHere: boolean) {
  if (back || isTwoWay(row)) {
    return 'both';
  }
  return fromHere ? 'out' : 'in';
}

/** What a stop is joined to, in the published order. */
export function linksOf(graph: StationGraph, stopId: string): NodeLink[] {
  return (graph.touching.get(stopId) ?? []).map((connection) => {
    const { from_stop_id: from, to_stop_id: to } = connection.row;
    const fromHere = from === stopId;
    const otherId = fromHere ? to : from;
    return {
      connection,
      direction: from === to ? 'loop' : directionFrom(connection, fromHere),
      otherId,
      other: graph.stops.get(otherId) ?? null,
    };
  });
}

/** The connections with exactly one end on the level. */
export function levelExits(graph: StationGraph, levelId: string): LevelExit[] {
  const levelOf = (id: string) => graph.stops.get(id)?.level_id ?? '';
  return graph.connections.flatMap((connection) => {
    const { from_stop_id: from, to_stop_id: to } = connection.row;
    const fromHere = levelOf(from) === levelId;
    if (fromHere === (levelOf(to) === levelId)) {
      return [];
    }
    const [hereId, otherId] = fromHere ? [from, to] : [to, from];
    return [
      {
        connection,
        direction: directionFrom(connection, fromHere),
        hereId,
        otherId,
        otherLevel: levelOf(otherId),
      },
    ];
  });
}

/** The platform a boarding area is on; null under the station itself. */
export function parentOf(graph: StationGraph, stop: StopRow): StopRow | null {
  const parent = graph.stops.get(stop.parent_station ?? '');
  return parent && parent !== graph.station ? parent : null;
}
