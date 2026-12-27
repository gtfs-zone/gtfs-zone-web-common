/**
 * What the layers draw between the places of a station and at them, by the rule
 * of the map (`places.ts`). Stops at one spot of the same level are one place;
 * those above each other are not. No DOM.
 */

import { placesOf } from '../../map/pathway-fan';
import { pathwayIds, rowsOfLine, sharedMode } from '../pathway-connections';
import type { PlacedNode, StationLayout } from './diagram-layout';
import { joinPlaces, type SpotOffset } from './places';
import type { Connection, StationGraph } from './station-graph';
import type { PathwayRow } from './station-rows';
import type { Way } from './touching';

export interface DrawnLine {
  connections: Connection[];
  pathway_ids: string[];
  /** Of the first connection, whose way the line runs. */
  from: PlacedNode;
  to: PlacedNode;
  mode: string;
  /** Of several modes, so the number stands without an icon. */
  isMixed: boolean;
  /** Every connection runs the way of the line, and none back. */
  isOneWay: boolean;
  /** Its place among the lines between its two places, and how many they are. */
  nth: number;
  of: number;
}

/** The pathways of one mode that start and end at one place, see `PlaceSpot`. */
export interface DrawnSpot {
  /** One of the stops there. */
  node: PlacedNode;
  rows: PathwayRow[];
  pathway_ids: string[];
  mode: string;
  offset: SpotOffset;
}

export interface DrawnStack {
  /** More than one. */
  nodes: PlacedNode[];
  /** Of the stops, the station itself left out. */
  count: number;
  /** The station is among them, whose mark is larger. */
  hasStation: boolean;
}

export interface Joined {
  lines: DrawnLine[];
  spots: DrawnSpot[];
  stacks: DrawnStack[];
  /** Every stop where this one is, itself included. */
  placeOf: (node: PlacedNode) => readonly PlacedNode[];
}

const placesOnRow = (nodes: readonly PlacedNode[]) => {
  const guesses = new Set(
    nodes.flatMap(({ id, estimated }) => (estimated ? [id] : []))
  );
  return placesOf(new Map(nodes.map(({ id, x, y }) => [id, [x, y]])), (id) =>
    guesses.has(id)
  );
};

/** What the layout has beside the graph's own stops is left out. */
export function joinedIn(graph: StationGraph, layout: StationLayout): Joined {
  const { nodes, rows } = layout;
  const places = rows.flatMap((row) =>
    placesOnRow(row.nodes.filter(({ id }) => graph.stops.has(id)))
  );
  const { stop_id: station_id } = graph.station;
  const { pairs, spots, stacks } = joinPlaces(
    station_id,
    places,
    graph.rows.pathways,
    (id) => {
      const { stop, estimated } = nodes.get(id)!;
      return Number(stop.location_type) === 3 && !estimated;
    }
  );
  const placed = new Map<string, readonly PlacedNode[]>();
  for (const { stop_ids } of places) {
    const own = stop_ids.map((id) => nodes.get(id)!);
    stop_ids.forEach((id) => placed.set(id, own));
  }
  return {
    lines: pairs.flatMap(({ lines }) =>
      lines.map(({ connections, isOneWay }, nth): DrawnLine => {
        const [{ row }] = connections;
        const all = rowsOfLine(connections);
        const { pathway_mode, is_mixed } = sharedMode(all);
        return {
          connections,
          pathway_ids: pathwayIds(all),
          from: nodes.get(row.from_stop_id)!,
          to: nodes.get(row.to_stop_id)!,
          mode: String(pathway_mode),
          isMixed: is_mixed,
          isOneWay,
          nth,
          of: lines.length,
        };
      })
    ),
    spots: spots.map(({ mode, rows, offset }) => ({
      node: nodes.get(rows[0].from_stop_id)!,
      rows,
      pathway_ids: pathwayIds(rows),
      mode: String(mode),
      offset,
    })),
    stacks: stacks.map(({ stop_ids, count }) => ({
      nodes: stop_ids.map((id) => nodes.get(id)!),
      count,
      hasStation: stop_ids.includes(station_id),
    })),
    placeOf: (node) => placed.get(node.id) ?? [node],
  };
}

/** Of two, the first is right of the way from west to east, on the map too. */
export function asideOf(
  from: PlacedNode,
  to: PlacedNode,
  { nth, of }: Pick<DrawnLine, 'nth' | 'of'>
): number {
  const side = (of - 1) / 2 - nth;
  const way = from.x - to.x || from.y - to.y || from.row - to.row;
  return way < 0 ? side : -side || 0;
}

/** What `touchedBy` asks for, as on the map. */
export const waysIn = ({ lines, spots }: Joined): Way[] => [
  ...lines.map(({ connections, pathway_ids }) => ({
    stop_ids: rowsOfLine(connections).flatMap((row) => [
      row.from_stop_id,
      row.to_stop_id,
    ]),
    pathway_ids,
  })),
  ...spots.map(({ rows, pathway_ids }) => ({
    stop_ids: rows.flatMap((row) => [row.from_stop_id, row.to_stop_id]),
    pathway_ids,
  })),
];
