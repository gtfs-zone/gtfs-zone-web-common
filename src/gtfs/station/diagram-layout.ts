/**
 * Where a diagram puts the nodes of one station: metres east and north on a
 * row per `level_index`, and in a group with the nodes that walkways join it
 * to. Both diagrams read this, and neither changes it. Pure, no DOM.
 */

import type { LevelRow, Place, StopRow } from './station-rows';
import {
  levelIndex,
  placeOf,
  type Connection,
  type StationGraph,
} from './station-graph';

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
/** Radians between one spread node and the next, so that none line up. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** Points closer than this, in metres, are one point. */
const SAME_POINT = 0.5;
const MEAN_STEPS = 60;
const SPREAD_STEPS = 80;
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

function neighboursOf(links: LayoutLink[]): Map<PlacedNode, PlacedNode[]> {
  const near = new Map<PlacedNode, PlacedNode[]>();
  const add = (a: PlacedNode, b: PlacedNode) => {
    const list = near.get(a);
    if (!list) {
      near.set(a, [b]);
    } else if (!list.includes(b)) {
      list.push(b);
    }
  };
  for (const { from, to } of links) {
    add(from, to);
    add(to, from);
  }
  return near;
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

/** Moves nodes that share a point apart, the first one staying on it. */
function spreadShared(row: LayoutRow, step: number): void {
  const taken = new Map<string, number>();
  for (const node of row.nodes) {
    if (node.estimated) {
      continue;
    }
    const key = [node.x, node.y]
      .map((value) => Math.round(value / SAME_POINT))
      .join();
    const before = taken.get(key) ?? 0;
    taken.set(key, before + 1);
    const radius = step * Math.sqrt(before);
    node.x += radius * Math.cos(before * GOLDEN_ANGLE);
    node.y += radius * Math.sin(before * GOLDEN_ANGLE);
  }
}

/**
 * Places what has no coordinates between what it is joined to, then pushes
 * nodes of a row apart, since whole branches settle on the node they hang off.
 */
function estimate(
  rows: LayoutRow[],
  near: ReadonlyMap<PlacedNode, PlacedNode[]>,
  extent: number
): void {
  const loose = rows.flatMap((row) => row.nodes.filter((n) => n.estimated));
  if (!loose.length) {
    return;
  }
  const known = new Set(
    rows.flatMap((row) => row.nodes.filter((n) => !n.estimated))
  );
  // Breadth first, so that each node starts at a neighbour already placed.
  for (const node of known) {
    for (const next of near.get(node) ?? []) {
      if (!known.has(next)) {
        known.add(next);
        [next.x, next.y] = [node.x, node.y];
      }
    }
  }
  loose.forEach((node, i) => {
    const radius = known.has(node) ? 0.1 : 2 * Math.sqrt(i + 1);
    node.x += radius * Math.cos(i * GOLDEN_ANGLE);
    node.y += radius * Math.sin(i * GOLDEN_ANGLE);
  });
  const towardsNeighbours = (share: number) => {
    for (const node of loose) {
      const others = near.get(node);
      if (others) {
        const x = others.reduce((sum, other) => sum + other.x, 0);
        const y = others.reduce((sum, other) => sum + other.y, 0);
        node.x += (x / others.length - node.x) * share;
        node.y += (y / others.length - node.y) * share;
      }
    }
  };
  for (let step = 0; step < MEAN_STEPS; step++) {
    towardsNeighbours(1);
  }
  const span = Math.max(extent, 40);
  for (let step = 0; step < SPREAD_STEPS; step++) {
    towardsNeighbours(0.12);
    for (const { nodes } of rows) {
      const room = Math.min(15, (0.8 * span) / Math.sqrt(nodes.length));
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const [a, b] = [nodes[i], nodes[j]];
          const moving = Number(a.estimated) + Number(b.estimated);
          let [dx, dy] = [b.x - a.x, b.y - a.y];
          let apart = Math.hypot(dx, dy);
          if (!moving || apart >= room) {
            continue;
          }
          if (apart < 1e-6) {
            [dx, dy, apart] = [Math.cos(i + j), Math.sin(i + j), 1];
          }
          const push = ((room - apart) * 0.6) / moving / apart;
          if (a.estimated) {
            a.x -= dx * push;
            a.y -= dy * push;
          }
          if (b.estimated) {
            b.x += dx * push;
            b.y += dy * push;
          }
        }
      }
    }
  }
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
  const { extent } = published;
  const step = Math.max(1.5, extent * 0.02);
  rows.forEach((row) => spreadShared(row, step));
  estimate(rows, neighboursOf(links), extent);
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
