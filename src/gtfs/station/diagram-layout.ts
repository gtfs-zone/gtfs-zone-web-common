/**
 * Where a diagram puts the nodes of one station: metres east and north, where
 * the map has them, on a
 * row per `level_index`, and in a group with the nodes that walkways join it
 * to. Both diagrams read this, and neither changes it. Pure, no DOM.
 */

import type { LevelRow, Place, StopRow } from './station-rows';
import {
  buildGraph,
  levelIndex,
  placeOf,
  type Connection,
  type StationGraph,
} from './station-graph';
import { buildStopCoordResolver } from '../stop-coords';
import { placeLoose } from '../unplaced-stops';

/** The two drawings. */
export type DiagramKind = 'layers' | 'graph';

export interface Point {
  x: number;
  y: number;
}

export interface PlacedNode {
  id: string;
  stop: StopRow;
  /** Metres east and north of the origin. */
  x: number;
  y: number;
  /** Index in `rows`. */
  row: number;
  /** Index in `groups`. */
  group: number;
  /** The source gives no coordinates: the position follows from pathways. */
  estimated: boolean;
}

/** All levels that share a `level_index`, the highest first. */
export interface LayoutRow {
  /** Null for the nodes whose level is not known; that row comes last. */
  index: number | null;
  levels: LevelRow[];
  nodes: PlacedNode[];
  /** Indexes in `groups`, ordered so that links cross little. */
  groups: number[];
}

export interface LayoutLink {
  connection: Connection;
  mode: string;
  from: PlacedNode;
  to: PlacedNode;
}

/** Nodes of one row that walkways join. Not published: this is our own view. */
export interface NodeGroup {
  row: number;
  nodes: PlacedNode[];
  /** The member that names the group. */
  lead: PlacedNode;
}

/** Everything between two groups. */
export interface GroupLink {
  a: number;
  b: number;
  links: LayoutLink[];
}

export interface StationLayout {
  nodes: ReadonlyMap<string, PlacedNode>;
  rows: LayoutRow[];
  links: LayoutLink[];
  groups: NodeGroup[];
  groupLinks: GroupLink[];
  /** Connections that end where they start; not in `links`. */
  loops: number;
  /** Connections with an end that the station lacks; not in `links`. */
  dangling: number;
  /** Diagonal of the published positions, in metres. */
  extent: number;
  /** Where the metres start; null without any position. */
  origin: Place | null;
  /** Where a position is, in the metres of the nodes; null without an origin. */
  toMetres: ((lon: number, lat: number) => Point) | null;
  /** The reverse. */
  toPlace: ((point: Point) => Place) | null;
}

export const WALKWAY = '1';

const METERS_PER_DEGREE = 111_320;
const ORDER_SWEEPS = 6;

const typeOf = (stop: StopRow) => Number(stop.location_type || 0);

function makeRows(graph: StationGraph, nodes: PlacedNode[]): LayoutRow[] {
  const rows = new Map<number | null, LayoutRow>();
  for (const node of nodes) {
    const index = levelIndex(graph.levels.get(node.stop.level_id ?? ''));
    let row = rows.get(index);
    if (!row) {
      rows.set(index, (row = { index, levels: [], nodes: [], groups: [] }));
    }
    row.nodes.push(node);
  }
  for (const level of graph.levels.values()) {
    const index = levelIndex(level);
    if (index !== null) {
      rows.get(index)?.levels.push(level);
    }
  }
  const sorted = [...rows.values()].sort(
    (a, b) => (b.index ?? -Infinity) - (a.index ?? -Infinity)
  );
  sorted.forEach((row, at) => row.nodes.forEach((node) => (node.row = at)));
  return sorted;
}

/** Published coordinates in metres around the origin, else around their middle. */
function placePublished(
  graph: StationGraph,
  nodes: PlacedNode[],
  given: Place | null
): Pick<StationLayout, 'extent' | 'origin' | 'toMetres' | 'toPlace'> {
  const places = new Map(nodes.map((node) => [node, placeOf(node.stop)]));
  const published = [...places.values()].filter((place) => place !== null);
  const own = placeOf(graph.station) ?? given;
  const anchors = published.length ? published : own ? [own] : [];
  if (!anchors.length) {
    return { extent: 0, origin: null, toMetres: null, toPlace: null };
  }
  const lats = anchors.map(({ lat }) => lat);
  const lons = anchors.map(({ lon }) => lon);
  const [south, north] = [Math.min(...lats), Math.max(...lats)];
  const [west, east] = [Math.min(...lons), Math.max(...lons)];
  const origin = given ?? {
    lon: (west + east) / 2,
    lat: (south + north) / 2,
  };
  const perLon = METERS_PER_DEGREE * Math.cos((origin.lat / 180) * Math.PI);
  const toMetres = (lon: number, lat: number): Point => ({
    x: (lon - origin.lon) * perLon,
    y: (lat - origin.lat) * METERS_PER_DEGREE,
  });
  const toPlace = ({ x, y }: Point): Place => ({
    lon: origin.lon + x / perLon,
    lat: origin.lat + y / METERS_PER_DEGREE,
  });
  for (const [node, place] of places) {
    if (place) {
      Object.assign(node, toMetres(place.lon, place.lat));
    }
  }
  const extent = Math.hypot(
    (east - west) * perLon,
    (north - south) * METERS_PER_DEGREE
  );
  return { extent, origin, toMetres, toPlace };
}

/**
 * Puts what has no coordinates where the map does, by the same function, and what
 * the map has no place for beside it, by the same calculation.
 */
function placeMissing(
  graph: StationGraph,
  nodes: readonly PlacedNode[],
  toMetres: StationLayout['toMetres']
): void {
  if (!nodes.some(({ estimated }) => estimated)) {
    return;
  }
  const { stops, pathways } = graph.rows;
  const resolve = buildStopCoordResolver(
    stops.map((stop) => {
      const { lon, lat } = placeOf(stop) ?? {};
      return { ...stop, stop_lon: lon, stop_lat: lat };
    }),
    pathways
  );
  const places = nodes.map((node) => {
    const at = node.estimated && toMetres ? resolve(node.id) : null;
    const { x, y } = at ? toMetres!(...at) : node;
    return { node, id: node.id, x, y, isLoose: node.estimated && !at };
  });
  placeLoose(
    places,
    pathways.map(({ from_stop_id, to_stop_id }) => [from_stop_id, to_stop_id])
  );
  places.forEach(({ node, x, y }) => Object.assign(node, { x, y }));
}

/** Platforms say most about a group, then entrances. */
const TELLING = [0, 2, 4, 3];

function leadOf(nodes: PlacedNode[]): PlacedNode {
  const rank = ({ stop }: PlacedNode) => {
    const at = TELLING.indexOf(typeOf(stop));
    return at < 0 ? TELLING.length : at;
  };
  return nodes.reduce((best, node) => (rank(node) < rank(best) ? node : best));
}

function makeGroups(rows: LayoutRow[], links: LayoutLink[]): NodeGroup[] {
  const parent = new Map<PlacedNode, PlacedNode>();
  const rootOf = (node: PlacedNode): PlacedNode => {
    let root = node;
    for (let up; (up = parent.get(root));) {
      root = up;
    }
    if (root !== node) {
      parent.set(node, root);
    }
    return root;
  };
  for (const { mode, from, to } of links) {
    const [a, b] = [rootOf(from), rootOf(to)];
    if (mode === WALKWAY && from.row === to.row && a !== b) {
      parent.set(b, a);
    }
  }
  const groups: NodeGroup[] = [];
  rows.forEach((row, at) => {
    const members = new Map<PlacedNode, PlacedNode[]>();
    for (const node of row.nodes) {
      const root = rootOf(node);
      const list = members.get(root);
      if (list) {
        list.push(node);
      } else {
        members.set(root, [node]);
      }
    }
    for (const nodes of members.values()) {
      nodes.forEach((node) => (node.group = groups.length));
      row.groups.push(groups.length);
      groups.push({ row: at, nodes, lead: leadOf(nodes) });
    }
  });
  return groups;
}

function linkGroups(links: LayoutLink[]): GroupLink[] {
  const pairs = new Map<string, GroupLink>();
  for (const link of links) {
    const a = Math.min(link.from.group, link.to.group);
    const b = Math.max(link.from.group, link.to.group);
    if (a === b) {
      continue;
    }
    const pair = pairs.get(`${a} ${b}`);
    if (pair) {
      pair.links.push(link);
    } else {
      pairs.set(`${a} ${b}`, { a, b, links: [link] });
    }
  }
  return [...pairs.values()];
}

/**
 * Barycentre passes: each group moves to the mean place of the groups it is
 * linked to, going down the rows and up again. West to east is the start.
 */
function orderGroups(
  rows: LayoutRow[],
  groups: NodeGroup[],
  groupLinks: GroupLink[]
): void {
  const near = new Map<number, number[]>(groups.map((_, i) => [i, []]));
  for (const { a, b } of groupLinks) {
    near.get(a)!.push(b);
    near.get(b)!.push(a);
  }
  const place = groups.map(
    ({ nodes }) => nodes.reduce((sum, { x }) => sum + x, 0) / nodes.length
  );
  const sort = (row: LayoutRow) => {
    row.groups.sort((a, b) => place[a] - place[b] || a - b);
    row.groups.forEach(
      (group, i) => (place[group] = (i + 0.5) / row.groups.length)
    );
  };
  rows.forEach(sort);
  for (let sweep = 0; sweep < ORDER_SWEEPS; sweep++) {
    for (const row of sweep % 2 ? [...rows].reverse() : rows) {
      const wanted = row.groups.map((group) => {
        const others = near.get(group)!;
        return others.length
          ? others.reduce((sum, other) => sum + place[other], 0) / others.length
          : place[group];
      });
      row.groups.forEach((group, i) => (place[group] = wanted[i]));
      sort(row);
    }
  }
}

/**
 * @param origin the one of an earlier layout of this station, so that what has
 *   not moved keeps its metres; without it, the middle of the positions
 */
export function layoutStation(
  graph: StationGraph,
  origin: Place | null = null
): StationLayout {
  const { station, touching, connections } = graph;
  const nodes = new Map<string, PlacedNode>();
  for (const stop of graph.stops.values()) {
    // The station is what the diagram is of, unless a pathway ends at it.
    if (stop !== station || touching.has(stop.stop_id)) {
      nodes.set(stop.stop_id, {
        id: stop.stop_id,
        stop,
        x: 0,
        y: 0,
        row: 0,
        group: 0,
        estimated: !placeOf(stop),
      });
    }
  }
  const links: LayoutLink[] = [];
  let loops = 0;
  let dangling = 0;
  for (const connection of connections) {
    const {
      from_stop_id,
      to_stop_id,
      pathway_mode: mode = '',
    } = connection.row;
    const from = nodes.get(from_stop_id);
    const to = nodes.get(to_stop_id);
    if (!from || !to) {
      dangling++;
    } else if (from === to) {
      loops++;
    } else {
      links.push({ connection, mode, from, to });
    }
  }
  const all = [...nodes.values()];
  const rows = makeRows(graph, all);
  const published = placePublished(graph, all, origin);
  placeMissing(graph, all, published.toMetres);
  const groups = makeGroups(rows, links);
  const groupLinks = linkGroups(links);
  orderGroups(rows, groups, groupLinks);
  return {
    nodes,
    rows,
    links,
    groups,
    groupLinks,
    loops,
    dangling,
    ...published,
  };
}

/**
 * With the station's own marker, which the layers have as the map does: on its
 * level or else on top, since a station rarely has one. Without a place of its
 * own the map does not draw it either.
 */
function withStation(
  { station, levels }: StationGraph,
  layout: StationLayout
): StationLayout {
  const { rows, nodes, toMetres } = layout;
  const place = placeOf(station);
  if (nodes.has(station.stop_id) || !rows.length || !place || !toMetres) {
    return layout;
  }
  const index = levelIndex(levels.get(station.level_id ?? ''));
  const own = rows.findIndex(
    (row) => row.index !== null && row.index === index
  );
  const node: PlacedNode = {
    id: station.stop_id,
    stop: station,
    ...toMetres(place.lon, place.lat),
    row: Math.max(0, own),
    group: -1,
    estimated: false,
  };
  return {
    ...layout,
    nodes: new Map([...nodes, [node.id, node]]),
    rows: rows.map((row, at) =>
      at === node.row ? { ...row, nodes: [...row.nodes, node] } : row
    ),
  };
}

/**
 * What the layers draw: the station too, and places that are not among its rows,
 * see `DiagramOverlay`.
 */
export function layersLayout(
  graph: StationGraph,
  extra: { stops: readonly StopRow[]; levels: readonly LevelRow[] } | null,
  origin: Place | null = null
): StationLayout {
  const { rows } = graph;
  const more = extra?.stops.length
    ? buildGraph({
        ...rows,
        stops: [...rows.stops, ...extra.stops],
        levels: [...rows.levels, ...extra.levels],
      })
    : graph;
  return withStation(more, layoutStation(more, origin));
}
