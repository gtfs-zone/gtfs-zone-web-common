/** What is in focus at a station, and what a view lights for it: all else is dimmed. */

import {
  linksOf,
  parentOf,
  type Connection,
  type StationGraph,
} from './station-graph';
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
  /** The focus and its neighbours; null when nothing is dimmed. */
  lit: { nodes: ReadonlySet<string>; pathways: ReadonlySet<string> } | null;
}

export const NO_SPOTLIGHT: Spotlight = {
  node: null,
  pathway: null,
  shape: null,
  lit: null,
};

const drawnIds = (connections: readonly Connection[]) =>
  new Set(connections.map(({ row }) => row.pathway_id));

/** @param shape the shape in focus, once it is loaded */
export function spotlightOf(
  graph: StationGraph,
  focus: StationFocus,
  shape: StationShape | null = null
): Spotlight {
  switch (focus.type) {
    case 'station':
      return { ...NO_SPOTLIGHT, node: graph.station.stop_id };
    case 'node': {
      const { id } = focus;
      const links = linksOf(graph, id);
      const stop = graph.stops.get(id);
      const parent = stop && parentOf(graph, stop);
      return {
        ...NO_SPOTLIGHT,
        node: id,
        lit: {
          nodes: new Set([
            id,
            ...links.map(({ otherId }) => otherId),
            ...(graph.children.get(id) ?? []).map(({ stop_id }) => stop_id),
            ...(parent ? [parent.stop_id] : []),
          ]),
          pathways: drawnIds(links.map(({ connection }) => connection)),
        },
      };
    }
    case 'pathway': {
      const connection = graph.pathways.get(focus.id);
      const row = connection?.row;
      return {
        ...NO_SPOTLIGHT,
        pathway: row?.pathway_id ?? null,
        lit: {
          nodes: new Set(row ? [row.from_stop_id, row.to_stop_id] : []),
          pathways: drawnIds(connection ? [connection] : []),
        },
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
          pathways: drawnIds(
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
