/**
 * The station as a stack of tilted plates, one per `level_index`: a string of
 * SVG for a pane of a given size, and what it takes to turn it. No DOM.
 */

import { PAGE_HALO, PAGE_TEXT } from '../../marks/svg';
import { pathwayWidth } from '../../marks/shapes';
import {
  ARROW_AWAY,
  ARROW_ROOM,
  DIAGRAM_ICON_PX,
  FADED,
  FADED_NAME,
  GRID,
  HIT_PX,
  STATE_RING,
} from '../../marks/tokens';
import { escapeHtml } from '../../util/escape-html';
import {
  drawnLines,
  isOneWay,
  pathwayIds,
  rowsOfLine,
  sharedMode,
} from '../pathway-connections';
import {
  farthestFirst,
  frameOf,
  type Frame,
  type Mover,
  type Orbit,
  type Spot,
} from './diagram-camera';
import { flightPieces, spotOnRun, type FlightRun } from './diagram-flights';
import {
  WALKWAY,
  type LayoutLink,
  type PlacedNode,
  type Point,
  type StationLayout,
} from './diagram-layout';
import { isWithin, nearestOnLine } from './diagram-pivot';
import { stackPlates } from './diagram-stack';
import {
  around,
  f,
  isLandmark,
  locationType,
  mapName,
  modeIcon,
  nodeAttributes,
  nodeMark,
  nodeRadius,
  pathwayArrow,
  pathwayAttributes,
  pathwayLine,
  Room,
  textLines,
  tip,
  type Palette,
  type Rect,
  type Scene,
} from './diagram-svg';
import { widest, wrapText } from './diagram-text';
import { floorMark, levelName, noLevelName } from './station-labels';
import {
  focusMarkup,
  hatchPattern,
  hitMarkup,
  plateMarkup,
  stairWidthAt,
  treadAt,
  type Flight,
  type PlateShapes,
  type Shaft,
} from './plate-shapes';
import { SHAPE_LOOKS, shapePageColor } from './shape-look';
import { spotlightOf, type StationFocus } from './spotlight';
import type { LevelRow } from './station-rows';
import type { Connection, StationGraph } from './station-graph';
import type { StationShape } from './station-shapes';

export interface LayersOptions {
  width: number;
  height: number;
  /** Room at the top that the host's controls cover. */
  top: number;
  /** Where the reader looks from; null for the side that shows most. */
  orbit: Orbit | null;
  /** Times the default room between two plates. */
  gap: number;
  /** How far the reader is zoomed in: marks and text keep their size. */
  zoom: number;
  /** What OpenStreetMap has on the plates; null while it is not shown. */
  shapes: PlateShapes | null;
  /** The shape in focus. */
  shape?: StationShape | null;
  /** The colours of the station's lines, `#rrggbb`, for the ring of its node. */
  ring?: readonly string[];
  /** Whether a level can be chosen, by its name or its plate. */
  hasLevelButtons?: boolean;
  palette: Palette;
}

/**
 * Between the middles of neighbouring links that join the same two nodes: in
 * pixels, so that two icons have room, and as a share of their length, of which
 * all together take no more than the last.
 */
const FAN_PX = 24;
const FAN_SHARE = 0.2;
const FAN_WIDTH_SHARE = 0.4;
const MARGIN = 28;
const NARROW_MARGIN = 14;
const LABEL_COLUMN = 190;
/** Without a column a level's name is on the upper left of its plate. */
const NARROW_NAME = 190;
/** Room that the name of the highest plate takes there. */
const NAME_ABOVE = 22;
/** Lower than this the plates say nothing; the pane is panned instead. */
const LEAST_HEIGHT = 340;
/** Pixels at the lower right that the orbit control covers. */
const CORNER = 88;
const LABEL_SIZE = 12;
const LABEL_LINE = 14;
/** Widths that a name is wrapped to, the first that finds room. */
const NAME_WIDTHS = [175, 240, 120];
/** Lines of a name that is not the focus. */
const MOST_LINES = 3;
/** Pixels between a marker and its name, the first that finds room. */
const [NEAR, FAR] = [
  [13, 20],
  [13, 24, 44, 70, 110, 160, 220],
];

/** Pixels around a marker to look for room, when all of these are taken. */
const SEARCH = 420;

const HATCH = 'osm-stairs';

const pathOf = (points: Point[], closed = false): string =>
  `M${points.map(({ x, y }) => `${f(x)} ${f(y)}`).join('L')}${closed ? 'Z' : ''}`;

/** Faces that lie over each other fill together only when they turn alike. */
function sameWay(ring: Point[]): Point[] {
  const area = ring.reduce((sum, a, i) => {
    const b = ring[(i + 1) % ring.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
  return area < 0 ? ring.reverse() : ring;
}

const between = (a: Spot, b: Spot, share: number): Spot => ({
  x: a.x + (b.x - a.x) * share,
  y: a.y + (b.y - a.y) * share,
  z: a.z + (b.z - a.z) * share,
});

const middleOf = (spots: readonly Spot[]): Spot => {
  const mean = (key: keyof Spot) =>
    spots.reduce((sum, spot) => sum + spot[key], 0) / spots.length;
  return { x: mean('x'), y: mean('y'), z: mean('z') };
};

/** The part of a curve from one share of it to another. */
function curveBetween(
  [a, middle, b]: [Point, Point, Point],
  from: number,
  to: number
): string {
  const at = (s: number, u: number, key: 'x' | 'y') =>
    f(
      (1 - s) * (1 - u) * a[key] +
        ((1 - s) * u + (1 - u) * s) * middle[key] +
        s * u * b[key]
    );
  const point = (s: number, u: number) => `${at(s, u, 'x')} ${at(s, u, 'y')}`;
  return `M${point(from, from)}Q${point(from, to)} ${point(to, to)}`;
}

/** Between two plates: drawn over the lower one and under the upper one. */
interface Standing {
  middle: Spot;
  markup: string;
}

/** The spot of a thing that is drawn at a point; null beside it. */
type Hold = (point: Point, seen: Frame) => Spot | null;

/** Pixels from a line and from the middle of a mark that still are on it. */
const [LINE_REACH, NODE_REACH] = [7, 11];

/** What is drawn between two nodes, by the same rule as on the map. */
interface Line {
  connections: Connection[];
  /** Of the first connection, whose way the line runs. */
  from: PlacedNode;
  to: PlacedNode;
  mode: string;
  /** Of several modes, so the number stands without an icon. */
  isMixed: boolean;
  /** Every connection runs the way of the line, and none back. */
  isOneWay: boolean;
  /** Steps to the right of the straight way, seen along the line. */
  aside: number;
  /** How many lines join these nodes. */
  beside: number;
}

function linesOf(links: readonly LayoutLink[]): Line[] {
  const pairs = new Map<string, LayoutLink[]>();
  for (const link of links) {
    const key = JSON.stringify([link.from.id, link.to.id].sort());
    pairs.set(key, [...(pairs.get(key) ?? []), link]);
  }
  const idOf = ({ connection: { row } }: LayoutLink) => row.pathway_id ?? '';
  return [...pairs.values()].flatMap((pair) => {
    const drawn = drawnLines(
      pair.sort((a, b) => (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0))
    );
    return drawn.map((line, i): Line => {
      const [{ from, to }] = line;
      const connections = line.map(({ connection }) => connection);
      const { pathway_mode, is_mixed } = sharedMode(rowsOfLine(connections));
      // Of two, the first is right of the way from west to east, on the map too.
      const side = (drawn.length - 1) / 2 - i;
      const isEastward = from.x < to.x || (from.x === to.x && from.y < to.y);
      return {
        connections,
        from,
        to,
        mode: String(pathway_mode),
        isMixed: is_mixed,
        isOneWay: line.every(
          (link) => isOneWay(link.connection) && link.from === from
        ),
        aside: isEastward ? side : -side,
        beside: drawn.length,
      };
    });
  });
}

/** Width in px of a pathway's icon with a number of several. */
const badgeW = (count: number): number =>
  (pathwayWidth(count) * DIAGRAM_ICON_PX) / GRID;

export function layersScene(
  graph: StationGraph,
  layout: StationLayout,
  focus: StationFocus,
  options: LayersOptions
): Scene {
  const { rows, links } = layout;
  const { width, height, zoom, shapes, palette } = options;
  const wide = width >= 640;
  const top = options.top + (wide ? 0 : NAME_ABOVE);
  const {
    node: focusId,
    pathway: focusPathway,
    shape: focusShape,
    lit,
  } = spotlightOf(graph, focus, options.shape);
  const focusNode = focusId ? (layout.nodes.get(focusId) ?? null) : null;
  /** The focused node, also one that touches nothing and so dims nothing. */
  const open = focusNode?.stop === graph.station ? null : focusNode;
  const focusRow =
    focus.type === 'level'
      ? rows.findIndex(({ levels }) =>
          levels.some(({ level_id }) => level_id === focus.id)
        )
      : -1;
  if (!rows.length) {
    const bounds = { x: 0, y: 0, w: 1, h: 1 };
    return { markup: '', bounds, focus: null, anchor: null };
  }

  const column = wide ? LABEL_COLUMN : NARROW_NAME;
  const margin = wide ? MARGIN : NARROW_MARGIN;
  const left = margin + (wide ? column : 0);
  const room = {
    w: Math.max(80, width - left - margin),
    h: Math.max(LEAST_HEIGHT, height - top - MARGIN),
  };
  const { hulls, heights, scale, yaw, pitch } = stackPlates(layout, shapes, {
    room,
    gap: options.gap,
    focusRow,
  });
  const lowest = heights[heights.length - 1];

  const extent = around(hulls.flat())!;
  const pivot = {
    x: extent.x + extent.w / 2,
    y: extent.y + extent.h / 2,
    z: lowest / 2,
  };
  const outlineOf = (row: number, seen: Frame): Point[] =>
    hulls[row].map(({ x, y }) => seen.project({ x, y, z: heights[row] }));
  const boxOf = (seen: Frame): Rect =>
    around(rows.flatMap((_, row) => outlineOf(row, seen)))!;
  const rest = { yaw, pitch };
  const unplaced = boxOf(
    frameOf(rest, 1, { scale, pivot, at: { x: 0, y: 0 } })
  );
  const at = {
    x: left + (room.w - unplaced.w) / 2 - unplaced.x,
    y: top + (room.h - unplaced.h) / 2 - unplaced.y,
  };
  const seenFrom = (orbit: Orbit, atZoom: number) =>
    frameOf(orbit, atZoom, { scale, pivot, at });
  const frame = seenFrom(options.orbit ?? rest, zoom);
  const { project } = frame;
  const box = boxOf(frame);

  const movers: Mover[] = [];
  /** An attribute that follows the orbit; several elements can share it. */
  const moving = (
    attribute: Mover['attribute'],
    value: (seen: Frame) => string
  ): string => {
    movers.push({ attribute, at: value });
    return `${attribute}="${value(frame)}" data-mover="${movers.length - 1}"`;
  };
  const pinAt = ({ x, y }: Point, seen: Frame) =>
    `translate(${f(x)} ${f(y)}) scale(${Math.round(1000 / seen.zoom) / 1000})`;
  /** Keeps its size on screen, `from` pixels away from its spot. */
  const pin = (
    spot: Spot,
    content: string,
    attributes = '',
    from: Point = { x: 0, y: 0 }
  ) =>
    `<g ${moving('transform', (seen) => {
      const { x, y } = seen.project(spot);
      return pinAt({ x: x + from.x, y: y + from.y }, seen);
    })}${attributes && ` ${attributes}`}>${content}</g>`;

  const spots = new Map<PlacedNode, Spot>();
  const marks = new Map<PlacedNode, Point>();
  for (const node of layout.nodes.values()) {
    const spot = { x: node.x, y: node.y, z: heights[node.row] };
    spots.set(node, spot);
    marks.set(node, project(spot));
  }
  const isLit = (node: PlacedNode) => !lit || lit.nodes.has(node.id);
  const idsOf = ({ connections }: Line) => pathwayIds(rowsOfLine(connections));
  const lineLit = (line: Line) =>
    !lit || idsOf(line).some((id) => lit.pathways.has(id));
  const isFocused = (line: Line) =>
    focusPathway !== null && idsOf(line).includes(focusPathway);
  /** Of the focused shape: the plates it is on, and where. */
  const shapeRows: number[] = [];
  const shapeSpots: Spot[] = [];
  shapes?.plates.forEach(({ hits }, row) => {
    for (const { id, spots } of hits) {
      if (id === focusShape) {
        shapeRows.push(row);
        shapeSpots.push(...spots.map((spot) => ({ ...spot, z: heights[row] })));
      }
    }
  });
  for (const { id, line, rows: ends } of shapes?.flights ?? []) {
    if (id === focusShape) {
      const [first, last] = ends.map((row) => heights[row]);
      shapeRows.push(...ends);
      shapeSpots.push(
        { ...line[0], z: first },
        { ...line[line.length - 1], z: last }
      );
    }
  }
  const litRows = new Set(
    lit
      ? [
          ...[...lit.nodes].flatMap((id) => layout.nodes.get(id)?.row ?? []),
          ...shapeRows,
        ]
      : rows.keys()
  );
  const isFaint = (row: number) =>
    focusRow >= 0 ? row !== focusRow : Boolean(lit) && !litRows.has(row);

  const standing = rows.map((): Standing[] => []);
  /** What can be turned around there, for a point and a frame. */
  const holds = rows.map((): Hold[] => []);
  /** The same for what is drawn over all plates. */
  const topHolds: Hold[] = [];
  const gapOf = ({ z }: Spot) =>
    heights.filter((height) => height > z).length - 1;
  const stand = (piece: Standing) => standing[gapOf(piece.middle)].push(piece);
  const holdLine =
    (a: Spot, b: Spot): Hold =>
    (point, seen) => {
      const [p, q] = [seen.project(a), seen.project(b)];
      const { share, far } = nearestOnLine(p, q, point);
      return far * seen.zoom <= LINE_REACH ? between(a, b, share) : null;
    };
  const holdNode =
    (spot: Spot): Hold =>
    (point, seen) => {
      const { x, y } = seen.project(spot);
      const far = Math.hypot(point.x - x, point.y - y);
      return far * seen.zoom <= NODE_REACH ? spot : null;
    };

  const tread = treadAt(scale * zoom);
  const focusMarks: string[] = [];
  const drawShapes = (row: number): string => {
    const plate = shapes?.plates[row];
    if (!plate?.paths.length) {
      return '';
    }
    const plane = moving('transform', (seen) => seen.plane(heights[row]));
    const markup = plateMarkup(
      plate,
      {
        scale: scale * zoom,
        hatch: HATCH,
        tread,
        surface: palette.surface,
      },
      plane
    );
    if (focusShape !== null) {
      focusMarks.push(focusMarkup(plate, focusShape, plane));
    }
    const faint = focusShape !== null || isFaint(row);
    return (
      (faint ? `<g opacity="${FADED}">${markup}</g>` : markup) +
      hitMarkup(plate, plane)
    );
  };

  const standFlight = ({ id, attributes, line, rows: ends }: Flight): void => {
    const focused = id === focusShape;
    const faint = focusShape === null ? ends.every(isFaint) : !focused;
    const color = shapePageColor('stairs');
    const fixed = 'vector-effect="non-scaling-stroke"';
    const [first, last] = ends.map((row) => heights[row]);
    const pieces = flightPieces(
      line,
      [first, last],
      heights,
      stairWidthAt(scale * zoom, line),
      tread
    );
    const facesOf = (runs: readonly FlightRun[]) =>
      moving('d', ({ project }) =>
        runs
          .map(({ face }) => pathOf(sameWay(face.map(project)), true))
          .join('')
      );
    const linesOf = (lines: Spot[][]) =>
      moving('d', ({ project }) =>
        lines.map((each) => pathOf(each.map(project))).join('')
      );
    for (const { middle, runs } of pieces) {
      for (const run of runs) {
        const [left, right] = run.edges;
        const last = left.length - 1;
        const line = holdLine(
          between(left[0], right[0], 0.5),
          between(left[last], right[last], 0.5)
        );
        (focused ? topHolds : holds[gapOf(middle)]).push(
          (point, seen) =>
            spotOnRun(run, point, seen.project) ?? line(point, seen)
        );
      }
      const drawn = runs.map(
        (run) =>
          `<path class="ramp" ${facesOf([run])} fill="${palette.surface}" fill-opacity="0.85"/>` +
          `<path class="rim" ${linesOf(run.edges)} style="stroke:${color}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" ${fixed}/>` +
          `<path ${linesOf(run.steps)} style="stroke:${color}" stroke-width="1.2" ${fixed}/>`
      );
      const markup =
        `<g class="shape-flight${focused ? ' is-focused' : ''}" ${attributes} fill="none"${faint ? ` opacity="${FADED}"` : ''}>` +
        drawn.join('') +
        // Seen from its side a flight is too thin to point at.
        `<path ${facesOf(runs)} fill="#000" fill-opacity="0" stroke="#000" stroke-opacity="0" stroke-width="9" ${fixed}/></g>`;
      if (focused) {
        focusMarks.push(markup);
      } else {
        stand({ middle, markup });
      }
    }
  };
  shapes?.flights.forEach(standFlight);

  const standShaft = ({ id, attributes, rings, rows: ends }: Shaft): void => {
    const focused = id === focusShape;
    const [first, last] = ends;
    const joined = [...heights.keys()].slice(first, last + 1);
    const faint = focusShape === null ? joined.every(isFaint) : !focused;
    const color = shapePageColor('stairs');
    const fixed = 'vector-effect="non-scaling-stroke"';
    for (const row of joined.slice(0, -1)) {
      const [above, below] = [heights[row], heights[row + 1]];
      const upright = ({ x, y }: Point): [Spot, Spot] => [
        { x, y, z: below },
        { x, y, z: above },
      ];
      const walls = rings.flatMap((ring) =>
        ring.slice(1).map((to, i) => [upright(ring[i]), upright(to)])
      );
      // Filled as one, or walls behind each other would add up.
      const faces = moving('d', ({ project }) =>
        walls
          .map(([a, b]) =>
            pathOf(sameWay([...a, ...[...b].reverse()].map(project)), true)
          )
          .join('')
      );
      const corners = moving('d', ({ project }) =>
        walls.map(([a]) => pathOf(a.map(project))).join('')
      );
      (focused ? topHolds : holds[row]).push(
        ...walls.map(
          (edges): Hold =>
            (point, seen) =>
              spotOnRun({ face: [], edges, steps: [] }, point, seen.project)
        )
      );
      const markup =
        `<g class="shape-shaft${focused ? ' is-focused' : ''}" ${attributes}${faint ? ` opacity="${FADED}"` : ''}>` +
        `<path class="walls" ${faces} fill="${SHAPE_LOOKS.stairs.color}" fill-opacity="0.25"/>` +
        `<path class="rim" ${corners} fill="none" style="stroke:${color}" stroke-width="1" ${fixed}/></g>`;
      if (focused) {
        focusMarks.push(markup);
      } else {
        const middle = middleOf(walls.flat(2));
        standing[row].push({ middle, markup });
      }
    }
  };
  shapes?.shafts.forEach(standShaft);

  const lines = linesOf(links);

  const icons: Array<{
    line: Line;
    lit: boolean;
    faded: boolean;
    spotIn: (seen: Frame) => Point;
    /** The way it runs there, in radians. */
    turnIn: (seen: Frame) => number;
    /** Half as long as the line, in the units of the drawing. */
    half: number;
  }> = [];
  const crosses = ({ from, to }: Line) => from.row !== to.row;

  /** The parts of a line that plates cut it into, or all of it as one. */
  const drawLine = (link: Line, whole: boolean): Standing[] => {
    const { mode, from, to, aside, beside, connections } = link;
    const shown = lineLit(link);
    const focused = isFocused(link);
    const [a, b] = [spots.get(from)!, spots.get(to)!];
    // As on the map, two bow apart, symmetric around the straight line.
    const share = Math.min(
      FAN_SHARE,
      FAN_WIDTH_SHARE / Math.max(1, beside - 1)
    );
    const curveIn = (seen: Frame): [Point, Point, Point] => {
      const [p, q] = [seen.project(a), seen.project(b)];
      const long = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      // The middle of the curve is half as far out as this.
      const bend = 2 * aside * Math.min(FAN_PX, long * share);
      return [
        p,
        {
          x: (p.x + q.x) / 2 - ((q.y - p.y) / long) * bend,
          y: (p.y + q.y) / 2 + ((q.x - p.x) / long) * bend,
        },
        q,
      ];
    };
    const strong = Boolean(lit) && shown && focus.type !== 'level';
    const [start, , end] = curveIn(frame);
    icons.push({
      line: link,
      lit: strong,
      half: Math.hypot(end.x - start.x, end.y - start.y) / 2,
      turnIn: (seen) => {
        const [p, , q] = curveIn(seen);
        return Math.atan2(q.y - p.y, q.x - p.x);
      },
      faded: !shown,
      spotIn: (seen) => {
        const [p, middle, q] = curveIn(seen);
        return {
          x: (p.x + q.x) / 4 + middle.x / 2,
          y: (p.y + q.y) / 4 + middle.y / 2,
        };
      },
    });
    const cuts = whole
      ? []
      : heights
          .filter((z) => z > Math.min(a.z, b.z) && z < Math.max(a.z, b.z))
          .map((z) => (z - a.z) / (b.z - a.z))
          .sort((x, y) => x - y);
    return [0, ...cuts].map((start, i) => {
      const end = cuts[i] ?? 1;
      const middle = between(a, b, (start + end) / 2);
      if (shown && crosses(link)) {
        (whole ? topHolds : holds[gapOf(middle)]).push(
          holdLine(between(a, b, start), between(a, b, end))
        );
      }
      const d = moving('d', (seen) => {
        const curve = curveIn(seen);
        return aside
          ? curveBetween(curve, start, end)
          : pathOf([
              seen.project(between(a, b, start)),
              seen.project(between(a, b, end)),
            ]);
      });
      const fixed = 'vector-effect="non-scaling-stroke"';
      return {
        middle,
        markup:
          `<g fill="none"${shown ? '' : ` opacity="${FADED}"`}${pathwayAttributes(connections)}>` +
          pathwayLine(mode, `${d} ${fixed}`, focused, palette) +
          `<path ${d} stroke="#000" stroke-opacity="0" stroke-width="${HIT_PX}" ${fixed}/>` +
          '</g>',
      };
    });
  };
  /** The focus and what leads to it stand above all plates. */
  const strongLast: string[] = [];
  const onPlates = rows.map((): string[] => []);
  for (const link of lines) {
    const strong = Boolean(lit) && lineLit(link);
    const parts = drawLine(link, strong || !crosses(link));
    if (strong) {
      strongLast.push(...parts.map(({ markup }) => markup));
    } else if (crosses(link)) {
      parts.forEach(stand);
    } else {
      onPlates[link.from.row].push(...parts.map(({ markup }) => markup));
    }
  }

  const ringOf = ({ stop }: PlacedNode) =>
    stop === graph.station ? options.ring : undefined;
  const radiusOf = (node: PlacedNode) => nodeRadius(node, ringOf(node));
  const drawNode = (node: PlacedNode): string => {
    const shown = isLit(node);
    return pin(
      spots.get(node)!,
      `<circle r="${f(Math.max(HIT_PX / 2, radiusOf(node)))}" fill="#000" fill-opacity="0"/>` +
        nodeMark(
          locationType(node),
          {
            estimated: node.estimated,
            focused: node === focusNode,
            ring: ringOf(node),
          },
          palette
        ),
      `${nodeAttributes(graph, node)}${shown ? '' : ` opacity="${FADED}"`}`
    );
  };

  /** With OSM's own number of what is drawn there, where that is another. */
  const plateName = (level: LevelRow, row: number): string => {
    const floors = shapes?.plates[row].renumbered ?? [];
    const name = levelName(level);
    const mark = floorMark(floors).replaceAll(' ', '\u00a0');
    return floors.length ? `${name} (${mark})` : name;
  };

  const drawPlate = (row: number): string => {
    const strong = row === focusRow;
    const faint = isFaint(row);
    const mapped = Boolean(shapes?.plates[row].paths.length);
    const { levels, index } = rows[row];
    const [level] = levels;
    const name =
      index === null
        ? [noLevelName()]
        : levels.map((each) => plateName(each, row));
    const thickness = 5;
    const outline = `d="${pathOf(hulls[row], true)}"`;
    const plane = (down: number) =>
      moving('transform', (seen) =>
        seen.plane(heights[row] - down / (scale * Math.cos(pitch)))
      );
    return (
      `<g${level && options.hasLevelButtons ? ` data-level="${escapeHtml(level.level_id)}"` : ''} ${tip(...name)} opacity="${faint ? 0.5 : 1}">` +
      `<path ${outline} ${plane(thickness)} fill="${palette.text}" fill-opacity="${mapped ? 0.12 : 0.22}"/>` +
      `<path ${outline} ${plane(0)} fill="${palette.surface}" fill-opacity="${strong ? 0.96 : 0.72}" stroke="${strong ? palette.accent : palette.text}" stroke-opacity="${strong ? 1 : mapped ? 0.15 : 0.35}" stroke-width="${strong ? 2 : 1}" vector-effect="non-scaling-stroke"/></g>`
    );
  };

  /** Where a plate's name belongs: at its left end, or at its upper edge. */
  const nameSpot = (row: number, seen: Frame): Point =>
    outlineOf(row, seen).reduce((a, b) =>
      (wide ? b.x < a.x : b.y < a.y) ? b : a
    );
  const edges = rows.map((_, row) => nameSpot(row, frame));
  const size = 12;
  const step = 15;
  const labelled = rows.map(({ levels, index }, row) =>
    (index === null
      ? [{ id: null, text: noLevelName() }]
      : levels.map((level) => ({
          id: level.level_id,
          text: plateName(level, row),
        }))
    ).map((label) => ({
      ...label,
      lines: wrapText(label.text, column - 8, size * 1.08),
    }))
  );
  // Names keep their size when the drawing shrinks, and need more of it.
  const shrunk = Math.min(1, zoom);
  const nameH = labelled.map(
    (each) =>
      each.reduce((sum, { lines }) => sum + lines.length * step + 3, 0) / shrunk
  );
  // Beside their plates, in order, and pushed down and up again to have room.
  const nameY = edges.map(({ y }, row) =>
    wide ? y - nameH[row] / 2 : y - nameH[row] + 6
  );
  for (let row = 1; row < nameY.length; row++) {
    nameY[row] = Math.max(nameY[row], nameY[row - 1] + nameH[row - 1] + 5);
  }
  let floor = Math.max(height - 10, box.y + box.h);
  for (let row = nameY.length - 1; row >= 0; row--) {
    nameY[row] = Math.min(nameY[row], floor - nameH[row]);
    floor = nameY[row] - 5;
  }
  // Plates that are turned to go above the pane take their names with them.
  if (box.y >= options.top) {
    const lift = Math.max(0, options.top - nameY[0]);
    nameY.forEach((y, row) => (nameY[row] = y + lift));
  }
  const nameX = 14;
  const drawName = (row: number): string => {
    const edge = edges[row];
    const faint = lit && !litRows.has(row);
    let y = 0;
    const texts = labelled[row].map(({ id, text, lines }) => {
      const chosen = focus.type === 'level' && id === focus.id;
      const label = textLines(
        lines,
        0,
        y + size - 1,
        step,
        `font-size="${size}" font-weight="${chosen ? 700 : 600}" fill="${chosen ? palette.accent : palette.text}" fill-opacity="${faint ? 0.6 : 0.9}" stroke="${palette.ground}" stroke-width="3" paint-order="stroke"`
      );
      y += lines.length * step + 3;
      return `<g${id === null || !options.hasLevelButtons ? ' pointer-events="none"' : ` data-level="${escapeHtml(id)}" tabindex="0" role="button" aria-label="${escapeHtml(text)}"`}>${label}</g>`;
    });
    const yIn = (seen: Frame) => nameY[row] + nameSpot(row, seen).y - edge.y;
    // Its own group, which the view keeps from leaving the pane on the left.
    const name = `<g data-name-x="${nameX}"><g ${moving('transform', (seen) =>
      pinAt({ x: nameX, y: yIn(seen) }, seen)
    )}>${texts.join('')}</g></g>`;
    if (!wide) {
      return name;
    }
    const end =
      nameX +
      6 +
      Math.max(...labelled[row].map(({ lines }) => widest(lines, size))) /
        shrunk;
    const leader = moving('d', (seen) => {
      const to = nameSpot(row, seen);
      return end < to.x - 8
        ? pathOf([{ x: end, y: yIn(seen) + nameH[row] / 2 }, to])
        : 'M0 0';
    });
    return `${name}<path data-name-line ${leader} stroke="${palette.text}" stroke-opacity="0.25" vector-effect="non-scaling-stroke"/>`;
  };

  // From the bottom up, so that what is higher covers what is lower.
  const plates: string[] = [];
  const names: string[] = [];
  const gaps: Array<(seen: Frame) => number[]> = [];
  for (let row = rows.length - 1; row >= 0; row--) {
    if (standing[row].length) {
      const near = standing[row].map(({ middle }) => frame.nearness(middle));
      const pieces = farthestFirst(near).map((i) => standing[row][i]);
      plates.push(
        `<g data-gap="${gaps.length}">${pieces.map(({ markup }) => markup).join('')}</g>`
      );
      gaps.push((seen) => pieces.map(({ middle }) => seen.nearness(middle)));
    }
    plates.push(drawPlate(row), drawShapes(row), ...onPlates[row]);
    for (const node of rows[row].nodes) {
      if (!lit || !isLit(node)) {
        plates.push(drawNode(node));
      }
    }
    names.push(drawName(row));
  }

  let drop = '';
  if (open && open.row > 0) {
    const ends = [spots.get(open)!, { x: open.x, y: open.y, z: heights[0] }];
    const foot = moving(
      'transform',
      (seen) =>
        `${pinAt(seen.project(ends[1]), seen)} scale(1 ${f(Math.sin(seen.orbit.pitch))})`
    );
    drop =
      `<path ${moving('d', (seen) => pathOf(ends.map(seen.project)))} stroke="${palette.accent}" stroke-width="1.3" stroke-dasharray="2 4" vector-effect="non-scaling-stroke"/>` +
      `<circle r="9" ${foot} fill="none" stroke="${palette.accent}" stroke-width="1.3" vector-effect="non-scaling-stroke"/>`;
  }

  const icon = (DIAGRAM_ICON_PX + 1) / zoom;
  const iconRoom = new Room();
  // A walkway is what a line without an icon is taken for.
  const iconRank = ({ line, lit: own, faded }: (typeof icons)[number]) =>
    Number(faded) * 4 + Number(!own) * 2 + Number(line.mode === WALKWAY);
  icons.sort((a, b) => iconRank(a) - iconRank(b));
  const iconMarks = icons.flatMap(({ line, faded, spotIn }) => {
    const { mode, isMixed, connections } = line;
    const { x, y } = spotIn(frame);
    const w = badgeW(connections.length) / zoom;
    const attributes = `${pathwayAttributes(connections)}${faded ? ` opacity="${FADED}"` : ''}`;
    // A number makes a badge wider on its right.
    const aside = (DIAGRAM_ICON_PX - badgeW(connections.length)) / 2;
    return iconRoom.claim([{ x: x - w / 2, y: y - icon / 2, w, h: icon }])
      ? `<g ${moving('transform', (seen) => pinAt(spotIn(seen), seen))}${attributes}><g transform="translate(${f(aside)})">${modeIcon(mode, connections.length, isMixed)}</g></g>`
      : [];
  });
  const arrowMarks = icons.flatMap(({ line, faded, spotIn, turnIn, half }) => {
    if (!line.isOneWay || half * zoom < ARROW_ROOM) {
      return [];
    }
    const { mode, connections } = line;
    const away =
      ((ARROW_AWAY.icon + (connections.length > 1 ? ARROW_AWAY.number : 0)) *
        DIAGRAM_ICON_PX) /
      GRID;
    const at = (seen: Frame): Point => {
      const { x, y } = spotIn(seen);
      const turn = turnIn(seen);
      const far = away / seen.zoom;
      return { x: x + Math.cos(turn) * far, y: y + Math.sin(turn) * far };
    };
    const { x, y } = at(frame);
    const side = icon / 2;
    iconRoom.take({ x: x - side / 2, y: y - side / 2, w: side, h: side });
    const place = moving(
      'transform',
      (seen) =>
        `${pinAt(at(seen), seen)} rotate(${f((turnIn(seen) * 180) / Math.PI)})`
    );
    return `<g ${place}${pathwayAttributes(connections)}${faded ? ` opacity="${FADED}"` : ''}>${pathwayArrow(mode)}</g>`;
  });

  const litNodes = lit
    ? [...layout.nodes.values()]
        .filter(isLit)
        .sort((a, b) => Number(a === focusNode) - Number(b === focusNode))
        .map(drawNode)
    : [];

  /**
   * Which names there are is the map's rule: the focus whatever is in the way,
   * and platforms, entrances and the station by room. Off the focus only the
   * station keeps its name.
   */
  const isOwn = (node: PlacedNode) => node === focusNode;
  const isStation = ({ stop }: PlacedNode) => stop === graph.station;
  const rank = (node: PlacedNode): number =>
    isOwn(node) ? 0 : [2, 1, 3][locationType(node)];
  const named = [...layout.nodes.values()]
    .filter(
      (node) =>
        mapName(graph, node) !== null &&
        (isOwn(node) || isLandmark(node)) &&
        (isLit(node) || isStation(node))
    )
    .sort((a, b) => rank(a) - rank(b));
  const markRoom = new Room();
  for (const [node, { x, y }] of marks) {
    // Behind a focus the other nodes are too pale to matter.
    if (!lit || isLit(node)) {
      const half = (radiusOf(node) - 2) / zoom;
      markRoom.take({ x: x - half, y: y - half, w: half * 2, h: half * 2 });
    }
  }
  const labelRoom = new Room();
  labelRoom.take({
    x: width - CORNER,
    y: height - CORNER,
    w: CORNER,
    h: CORNER,
  });
  nameY.forEach((y, row) =>
    labelRoom.take({
      x: nameX,
      y,
      w:
        Math.max(...labelled[row].map(({ lines }) => widest(lines, size))) /
        zoom,
      h: nameH[row] / Math.max(1, zoom),
    })
  );
  /** Beside the marker, then further off, where a line leads back to it. */
  const placesFor = (
    { x, y }: Point,
    w: number,
    h: number,
    distances: number[]
  ): Rect[] =>
    distances.flatMap((far) => {
      const off = far / zoom;
      return [
        { x: x + off, y: y - h / 2, w, h },
        { x: x - off - w, y: y - h / 2, w, h },
        { x: x - w / 2, y: y - off - h, w, h },
        { x: x - w / 2, y: y + off, w, h },
        { x: x + off * 0.7, y: y - off * 0.7 - h, w, h },
        { x: x + off * 0.7, y: y + off * 0.7, w, h },
        { x: x - off * 0.7 - w, y: y - off * 0.7 - h, w, h },
        { x: x - off * 0.7 - w, y: y + off * 0.7, w, h },
      ];
    });
  /** Anywhere around the marker, the nearest first. */
  const placesAround = ({ x, y }: Point, w: number, h: number): Rect[] => {
    const places: Array<{ place: Rect; far: number }> = [];
    for (let dy = -SEARCH; dy <= SEARCH; dy += LABEL_LINE) {
      for (let dx = -SEARCH; dx <= SEARCH; dx += LABEL_LINE * 2) {
        const [cx, cy] = [x + dx / zoom, y + dy / zoom];
        places.push({
          place: { x: cx - w / 2, y: cy - h / 2, w, h },
          far: Math.hypot(dx, dy),
        });
      }
    }
    return places.sort((a, b) => a.far - b.far).map(({ place }) => place);
  };
  const isOnPane = ({ x, y, w, h }: Rect) =>
    zoom > 1 ||
    (x > 0 &&
      x + w < Math.max(width, left + room.w + margin) &&
      y > options.top - 8 &&
      y + h < Math.max(height, top + room.h));
  /** What a large mark, or the ring around the focus, adds to a distance. */
  const moreRoom = (node: PlacedNode) =>
    Math.max(0, radiusOf(node) - NODE_REACH + 2) +
    (node === focusNode ? STATE_RING.gap : 0);
  const placeName = (
    node: PlacedNode
  ): { lines: string[]; place: Rect } | null => {
    const full = mapName(graph, node)!;
    const own = isOwn(node);
    const wrapped = NAME_WIDTHS.map((w) => wrapText(full, w, LABEL_SIZE));
    // What the focus is about is complete.
    const tries = own
      ? wrapped
      : wrapped.filter((lines) => lines.length <= MOST_LINES);
    const options = tries.map((lines) => {
      const w = widest(lines, LABEL_SIZE) / zoom;
      const h = (lines.length * LABEL_LINE + 1) / zoom;
      const more = moreRoom(node);
      const places = placesFor(
        marks.get(node)!,
        w,
        h,
        (own ? FAR : NEAR).map((far) => far + more)
      );
      return { lines, w, h, places: places.filter(isOnPane) };
    });
    const isClear = (place: Rect) =>
      markRoom.isFree(place) && iconRoom.isFree(place);
    for (const { lines, places } of options) {
      const place = labelRoom.claim(places.filter(isClear));
      if (place) {
        return { lines, place };
      }
    }
    if (!own) {
      return null;
    }
    for (const { lines, places } of options) {
      const place = labelRoom.claim(places);
      if (place) {
        return { lines, place };
      }
    }
    const searched = options.map(({ lines, w, h }) => {
      const places = placesAround(marks.get(node)!, w, h);
      const onPane = places.filter(isOnPane);
      return { lines, places: onPane.length ? onPane : places };
    });
    for (const { lines, places } of searched) {
      const place = labelRoom.claim(places);
      if (place) {
        return { lines, place };
      }
    }
    const [{ lines, places }] = searched;
    return { lines, place: labelRoom.leastTaken(places) };
  };
  const labels = named.map((node) => {
    const found = placeName(node);
    if (!found) {
      return '';
    }
    const { lines, place } = found;
    const spot = spots.get(node)!;
    const mark = marks.get(node)!;
    const from = { x: place.x - mark.x, y: place.y - mark.y };
    const near = {
      x: Math.min(Math.max(0, from.x), from.x + place.w),
      y: Math.min(Math.max(0, from.y), from.y + place.h),
    };
    const leader =
      Math.hypot(near.x, near.y) * zoom > 18 + moreRoom(node)
        ? `<path ${moving('d', (seen) => {
            const { x, y } = seen.project(spot);
            return pathOf([
              { x, y },
              { x: x + near.x, y: y + near.y },
            ]);
          })} stroke="${palette.text}" stroke-opacity="0.5" vector-effect="non-scaling-stroke" pointer-events="none"/>`
        : '';
    return (
      leader +
      pin(
        spot,
        textLines(
          lines,
          0,
          LABEL_SIZE,
          LABEL_LINE,
          `font-size="${LABEL_SIZE}" font-weight="${locationType(node) === 1 ? 700 : 400}" stroke-width="3.2" stroke-linejoin="round" paint-order="stroke" pointer-events="none"${isLit(node) ? '' : ` opacity="${FADED_NAME}"`} style="fill:${PAGE_TEXT};stroke:${PAGE_HALO}"`
        ),
        '',
        from
      )
    );
  });

  const shapeBox = around(shapeSpots.map(project));
  const litMarks = lit
    ? [
        ...shapeSpots.map(project),
        ...[...layout.nodes.values()]
          .filter(isLit)
          .map((node) => marks.get(node)!),
      ]
    : open
      ? [marks.get(open)!]
      : [];
  const focusLink = lines.find(isFocused);
  const focusSpot = (): Spot | null => {
    if (open) {
      return spots.get(open)!;
    }
    if (focusLink) {
      const { from, to } = focusLink;
      return between(spots.get(from)!, spots.get(to)!, 0.5);
    }
    if (shapeSpots.length) {
      return middleOf(shapeSpots);
    }
    return focusRow < 0 ? null : plateMiddle(focusRow);
  };
  const plateMiddle = (row: number): Spot => {
    const { x, y, w, h } = around(hulls[row])!;
    return { x: x + w / 2, y: y + h / 2, z: heights[row] };
  };
  const nodeHolds = (from: Iterable<PlacedNode>): Hold[] =>
    [...from].map((node) => holdNode(spots.get(node)!));
  const litHolds = lit
    ? nodeHolds([...layout.nodes.values()].filter(isLit))
    : [];
  const nodesOnRow = rows.map(({ nodes }) => nodeHolds(nodes));
  const spotUnder = (point: Point, seen: Frame): Spot | null => {
    const nearest = (some: readonly Hold[]): Spot | null =>
      some
        .flatMap((hold) => hold(point, seen) ?? [])
        .reduce<Spot | null>(
          (a, b) => (a && seen.nearness(a) >= seen.nearness(b) ? a : b),
          null
        );
    let found = nearest(litHolds) ?? nearest(topHolds);
    for (let row = 0; row < rows.length && !found; row++) {
      found =
        nearest(nodesOnRow[row]) ??
        (isWithin(outlineOf(row, seen), point)
          ? seen.spotAt(point, heights[row])
          : nearest(holds[row]));
    }
    return found;
  };
  const anchor = open
    ? marks.get(open)!
    : shapeBox
      ? { x: shapeBox.x + shapeBox.w / 2, y: shapeBox.y + shapeBox.h / 2 }
      : litMarks[0];
  const start = {
    x: Math.min(0, box.x - margin),
    y: Math.min(top, box.y),
  };
  const end = {
    x: Math.max(width, left + room.w + margin, box.x + box.w + margin),
    y: Math.max(
      height,
      box.y + box.h + 10,
      nameY[rows.length - 1] + nameH[rows.length - 1]
    ),
  };
  return {
    markup: [
      shapes?.kinds.includes('stairs') ? hatchPattern(HATCH, tread) : '',
      ...plates,
      drop,
      ...names,
      ...focusMarks,
      ...strongLast,
      ...arrowMarks,
      ...iconMarks,
      ...litNodes,
      ...labels,
    ].join(''),
    bounds: { ...start, w: end.x - start.x, h: end.y - start.y },
    focus: around(litMarks),
    anchor: anchor ? { ...anchor, w: 0, h: 0 } : null,
    pose: {
      frame,
      rest,
      seenFrom,
      heights,
      levels: rows.map(({ index }) => index),
      movers,
      gaps,
      boxIn(seen) {
        const { x, y, w, h } = boxOf(seen);
        const [west, above] = [Math.min(x, nameX), wide ? 0 : NAME_ABOVE];
        return { x: west, y: y - above, w: x + w - west, h: h + above };
      },
      outlines: (seen) => rows.map((_, row) => outlineOf(row, seen)),
      spotUnder,
      middle: pivot,
      focus: focusSpot(),
    },
  };
}
