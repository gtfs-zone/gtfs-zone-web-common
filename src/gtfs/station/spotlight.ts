/**
 * What is in focus at a station, and what a view lights for it: all else is
 * dimmed. For a stop and a pathway that is the rule of `touching.ts`, which the
 * map follows too; levels and OSM shapes are the diagram's own.
 */

import { parentOf, type Connection, type StationGraph } from './station-graph';
import { touchedBy, type OpenObject, type Way } from './touching';
import { pathwayIds, rowsOfLine } from '../pathway-connections';
import { stopsWithin } from './shape-relations';
import type { StationShape, StationShapes } from './station-shapes';

/** The station as a whole, or one thing in it by its GTFS or OSM id. */
export type StationFocus =
  | { type: 'station' }
  | { type: 'node' | 'pathway' | 'level' | 'shape'; id: string };

export const sameFocus = (a: StationFocus, b: StationFocus): boolean =>
  a.type === b.type &&
  (a.type === 'station' || b.type === 'station' || a.id === b.id);

/** The shape in focus; null while it is not loaded, and for any other focus. */
export const focusedShape = (
  focus: StationFocus,
  shapes: StationShapes | null | undefined
): StationShape | null =>
  focus.type === 'shape'
    ? (shapes?.shapes.find(({ id }) => id === focus.id) ?? null)
    : null;

export interface Spotlight {
  /** The focused stop, the station's own included. */
  node: string | null;
  /** The focused pathway, by the id of the row that is drawn. */
  pathway: string | null;
  /** The focused OSM shape. */
  shape: string | null;
  /**
   * The focus and what it touches, a pathway by each of its rows; null when
   * nothing is dimmed.
   */
  lit: { nodes: ReadonlySet<string>; pathways: ReadonlySet<string> } | null;
}

export const NO_SPOTLIGHT: Spotlight = {
  node: null,
  pathway: null,
  shape: null,
  lit: null,
};

const idsOf = (connections: readonly Connection[]) =>
  new Set(pathwayIds(rowsOfLine(connections)));

/** What the graph draws; the layers join pathways to lines of their own. */
const waysOf = (graph: StationGraph): Way[] =>
  graph.connections
    .map((connection) => ({
      stop_ids: [connection.row.from_stop_id, connection.row.to_stop_id],
      pathway_ids: pathwayIds(rowsOfLine([connection])),
    }))
    // A pathway with an end that the station lacks is not drawn.
    .filter(({ stop_ids }) => stop_ids.every((id) => graph.stops.has(id)));

function touchedIn(
  graph: StationGraph,
  open: OpenObject,
  ways: readonly Way[]
): Spotlight['lit'] {
  const touched = touchedBy(open, ways, (id) => {
    const stop = graph.stops.get(id);
    const parent = stop && parentOf(graph, stop);
    const children = graph.children.get(id) ?? [];
    return [...(parent ? [parent] : []), ...children].map((own) => own.stop_id);
  });
  return touched && { nodes: touched.stop_ids, pathways: touched.pathway_ids };
}

/**
 * @param shape the shape in focus, once it is loaded
 * @param ways what is drawn between the stops
 */
export function spotlightOf(
  graph: StationGraph,
  focus: StationFocus,
  shape: StationShape | null = null,
  ways: readonly Way[] = waysOf(graph)
): Spotlight {
  switch (focus.type) {
    case 'station':
      return { ...NO_SPOTLIGHT, node: graph.station.stop_id };
    case 'node': {
      const { id } = focus;
      const isStation = id === graph.station.stop_id;
      return {
        ...NO_SPOTLIGHT,
        node: id,
        lit: isStation ? null : touchedIn(graph, { type: 'stop', id }, ways),
      };
    }
    case 'pathway': {
      const { id } = focus;
      return {
        ...NO_SPOTLIGHT,
        pathway: graph.pathways.get(id)?.row.pathway_id ?? null,
        lit: touchedIn(graph, { type: 'pathway', id }, ways),
      };
    }
    case 'level': {
      const nodes = new Set(
        graph.rows.stops
          .filter(({ level_id }) => level_id === focus.id)
          .map(({ stop_id }) => stop_id)
      );
      return {
        ...NO_SPOTLIGHT,
        lit: {
          nodes,
          // Either end is enough, so that the stairs off the level stay lit.
          pathways: idsOf(
            graph.connections.filter(
              ({ row }) =>
                nodes.has(row.from_stop_id) || nodes.has(row.to_stop_id)
            )
          ),
        },
      };
    }
    case 'shape':
      return shape
        ? {
            ...NO_SPOTLIGHT,
            shape: shape.id,
            lit: {
              nodes: new Set(
                stopsWithin(graph, shape).map(({ stop_id }) => stop_id)
              ),
              pathways: new Set(),
            },
          }
        : NO_SPOTLIGHT;
  }
}
