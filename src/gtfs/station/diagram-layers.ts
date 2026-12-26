/**
 * The station as a stack of tilted plates, one per `level_index`: the pieces it
 * is drawn from, bottom first, from any side the reader turns it to. No DOM.
 */

import {
  ARROW_AWAY,
  ARROW_ROOM,
  DIAGRAM_ICON_PX,
  FADED,
  FADED_NAME,
  GRID,
  GROUNDS,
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
  type Orbit,
  type Piece,
  type Spot,
} from './diagram-camera';
import { flightPieces, spotOnRun, type FlightRun } from './diagram-flights';
import { isInBox, isInRings, isOnLine } from './diagram-hit';
import {
  WALKWAY,
  type LayoutLink,
  type PlacedNode,
  type Point,
  type StationLayout,
} from './diagram-layout';
import { sightOf, type Look, type Sight } from './diagram-look';
import {
  arrowMark,
  circleAt,
  drawPathway,
  drawState,
  iconMark,
  iconWidth,
  nodeMark,
  nodeRadius,
  type State,
} from './diagram-marks';
import type { NameStyle, Pen } from './diagram-pen';
import { isWithin, nearestOnLine } from './diagram-pivot';
import { stackPlates } from './diagram-stack';
import {
  around,
  f,
  isLandmark,
  locationType,
  mapName,
  nodeAttributes,
  nodeThing,
  pathwayThing,
  Room,
  type Rect,
  type Scene,
} from './diagram-svg';
import { widest, wrapText } from './diagram-text';
import { thing, thingAttributes, type Thing } from './diagram-thing';
import { floorMark, levelName, noLevelName } from './station-labels';
import {
  drawingOf,
  isOnHit,
  markHit,
  stairWidthAt,
  treadAt,
  type Flight,
  type PlateShapes,
  type Shaft,
} from './plate-shapes';
import { SHAPE_LOOKS, shapeLineColor } from './shape-look';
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
  /** How the reader looks at it: marks and text keep their size. */
  look: Look;
  /** What OpenStreetMap has on the plates; null while it is not shown. */
  shapes: PlateShapes | null;
  /** The shape in focus. */
  shape?: StationShape | null;
  /** The colours of the station's lines, `#rrggbb`, for the ring of its node. */
  ring?: readonly string[];
  /** Whether a level can be chosen, by its name or its plate. */
  hasLevelButtons?: boolean;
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

/** Pixels across what the pointer finds of a flight: from its side it is thin. */
const FLIGHT_REACH = 4.5;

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

/** Few enough to be fast, and too many to see them. */
const CURVE_STEPS = 16;

/** The part of a curve from one share of it to another. */
const curveBetween = (
  [a, middle, b]: [Point, Point, Point],
  from: number,
  to: number
): Point[] =>
  Array.from({ length: CURVE_STEPS + 1 }, (_, i) => {
    const s = from + ((to - from) * i) / CURVE_STEPS;
    const at = (key: 'x' | 'y') =>
      (1 - s) ** 2 * a[key] + 2 * s * (1 - s) * middle[key] + s ** 2 * b[key];
    return { x: at('x'), y: at('y') };
  });

const boxAround = (at: Point, w: number, h = w): Rect => ({
  x: at.x - w / 2,
  y: at.y - h / 2,
  w,
  h,
});

/** Between two plates: drawn over the lower one and under the upper one. */
interface Standing {
  middle: Spot;
  piece: Piece;
}

/** The spot of a thing that is drawn at a point; null beside it. */
type Hold = (point: Point, seen: Frame) => Spot | null;

/** Pixels from a line and from the middle of a mark that still are on it. */
const [LINE_REACH, NODE_REACH] = [7, 11];

/** Of a part that is only looked at. */
const NOTHING = thing(null, '');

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

export function layersScene(
  graph: StationGraph,
  layout: StationLayout,
  focus: StationFocus,
  options: LayersOptions
): Scene {
  const { rows, links } = layout;
  const { width, height, look, shapes } = options;
  const { zoom } = look;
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
    for (const { thing, spots } of hits) {
      if (thing.id === focusShape) {
        shapeRows.push(row);
        shapeSpots.push(...spots.map((spot) => ({ ...spot, z: heights[row] })));
      }
    }
  });
  for (const { thing, line, rows: ends } of shapes?.flights ?? []) {
    if (thing.id === focusShape) {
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
  const focusMarks: Piece[] = [];
  const planeAt =
    (row: number, { at }: Sight) =>
    ({ x, y }: Point): Point =>
      at({ x, y, z: heights[row] });
  const drawShapes = (row: number): Piece[] => {
    const plate = shapes?.plates[row];
    if (!plate?.paths.length) {
      return [];
    }
    const draw = drawingOf(plate, { scale: scale * zoom, tread });
    const alpha = focusShape !== null || isFaint(row) ? FADED : 1;
    const pieces = plate.hits.map((hit): Piece & { isFocused: boolean } => {
      const isFocused = hit.thing.id === focusShape;
      return {
        thing: hit.thing,
        isFocused,
        paint(pen, seen, isHovered) {
          if (isFocused || isHovered) {
            markHit(hit, pen, planeAt(row, seen), isFocused);
          }
        },
        holds: (at, seen) => isOnHit(hit, at, planeAt(row, seen)),
        box: (seen) => around(hit.lines.flat().map(planeAt(row, seen)))!,
      };
    });
    // The mark of the focus is over whatever is above its plate.
    focusMarks.push(...pieces.filter(({ isFocused }) => isFocused));
    return [
      {
        thing: NOTHING,
        paint: (pen, seen) =>
          pen.faded(alpha, (layer) => draw(layer, planeAt(row, seen))),
      },
      ...pieces.filter(({ isFocused }) => !isFocused),
    ];
  };

  const stateOf = (isFocused: boolean, isHovered: boolean): State =>
    isFocused ? 'focused' : isHovered ? 'hovered' : null;

  const standFlight = ({ thing, line, rows: ends }: Flight): void => {
    const focused = thing.id === focusShape;
    const faint = focusShape === null ? ends.every(isFaint) : !focused;
    const alpha = faint ? FADED : 1;
    const [first, last] = ends.map((row) => heights[row]);
    const pieces = flightPieces(
      line,
      [first, last],
      heights,
      stairWidthAt(scale * zoom, line),
      tread
    );
    const faceOf = ({ face }: FlightRun, { at }: Sight) =>
      sameWay(face.map(at));
    const paintRun = (
      { edges, steps, face }: FlightRun,
      pen: Pen,
      seen: Sight,
      state: State
    ) => {
      const { accent, surface, theme } = pen.inks;
      const color = shapeLineColor('stairs', theme);
      const share = state === 'focused' ? 40 : 25;
      pen.area([sameWay(face.map(seen.at))], {
        color: state
          ? `color-mix(in oklab, ${accent} ${share}%, ${surface})`
          : surface,
        alpha: state === 'focused' ? 1 : 0.85 * alpha,
      });
      pen.line(
        edges.map((edge) => edge.map(seen.at)),
        {
          color,
          width: state === 'focused' ? 2.5 : 1.2,
          alpha,
          cap: 'round',
        }
      );
      pen.line(
        steps.map((step) => step.map(seen.at)),
        { color, width: 1.2, alpha }
      );
    };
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
      const piece: Piece = {
        thing,
        paint: (pen, seen, isHovered) =>
          runs.forEach((run) =>
            paintRun(run, pen, seen, stateOf(focused, isHovered))
          ),
        holds: (at, seen) =>
          runs.some((run) => {
            const face = faceOf(run, seen);
            return (
              isInRings([face], at) ||
              isOnLine([...face, face[0]], at, FLIGHT_REACH)
            );
          }),
        box: (seen) => around(runs.flatMap(({ face }) => face.map(seen.at)))!,
      };
      if (focused) {
        focusMarks.push(piece);
      } else {
        stand({ middle, piece });
      }
    }
  };
  shapes?.flights.forEach(standFlight);

  const standShaft = ({ thing, rings, rows: ends }: Shaft): void => {
    const focused = thing.id === focusShape;
    const [first, last] = ends;
    const joined = [...heights.keys()].slice(first, last + 1);
    const faint = focusShape === null ? joined.every(isFaint) : !focused;
    const alpha = faint ? FADED : 1;
    for (const row of joined.slice(0, -1)) {
      const [above, below] = [heights[row], heights[row + 1]];
      const upright = ({ x, y }: Point): [Spot, Spot] => [
        { x, y, z: below },
        { x, y, z: above },
      ];
      const walls = rings.flatMap((ring) =>
        ring.slice(1).map((to, i) => [upright(ring[i]), upright(to)])
      );
      const facesOf = ({ at }: Sight) =>
        walls.map(([a, b]) => sameWay([...a, ...[...b].reverse()].map(at)));
      (focused ? topHolds : holds[row]).push(
        ...walls.map(
          (edges): Hold =>
            (point, seen) =>
              spotOnRun({ face: [], edges, steps: [] }, point, seen.project)
        )
      );
      const piece: Piece = {
        thing,
        paint(pen, seen, isHovered) {
          const { accent, theme } = pen.inks;
          const state = stateOf(focused, isHovered);
          // Filled as one, or walls behind each other would add up.
          pen.area(facesOf(seen), {
            color: state ? accent : SHAPE_LOOKS.stairs.color,
            alpha: 0.25 * alpha,
          });
          pen.line(
            walls.map(([corner]) => corner.map(seen.at)),
            {
              color: shapeLineColor('stairs', theme),
              width: 1,
              alpha,
            }
          );
        },
        holds: (at, seen) =>
          facesOf(seen).some((face) => isInRings([face], at)),
        box: (seen) => around(facesOf(seen).flat())!,
      };
      if (focused) {
        focusMarks.push(piece);
      } else {
        const middle = middleOf(walls.flat(2));
        standing[row].push({ middle, piece });
      }
    }
  };
  shapes?.shafts.forEach(standShaft);

  const lines = linesOf(links);

  const icons: Array<{
    line: Line;
    thing: Thing;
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
    const thing = pathwayThing(connections);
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
      thing,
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
      const lineIn = ({ frame, on }: Sight): Point[] => {
        const curve = curveIn(frame);
        const drawn = aside
          ? curveBetween(curve, start, end)
          : [between(a, b, start), between(a, b, end)].map(frame.project);
        return drawn.map(on);
      };
      return {
        middle,
        piece: {
          thing,
          paint: (pen, seen, isHovered) =>
            drawPathway(pen, lineIn(seen), {
              mode,
              state: stateOf(focused, isHovered),
              alpha: shown || isHovered ? 1 : FADED,
            }),
          holds: (at, seen) => isOnLine(lineIn(seen), at, HIT_PX / 2),
          box: (seen) => around(lineIn(seen))!,
        },
      };
    });
  };
  /** The focus and what leads to it stand above all plates. */
  const strongLast: Piece[] = [];
  const onPlates = rows.map((): Piece[] => []);
  for (const link of lines) {
    const strong = Boolean(lit) && lineLit(link);
    const parts = drawLine(link, strong || !crosses(link));
    if (strong) {
      strongLast.push(...parts.map(({ piece }) => piece));
    } else if (crosses(link)) {
      parts.forEach(stand);
    } else {
      onPlates[link.from.row].push(...parts.map(({ piece }) => piece));
    }
  }

  const ringOf = ({ stop }: PlacedNode) =>
    stop === graph.station ? options.ring : undefined;
  const radiusOf = (node: PlacedNode) => nodeRadius(node, ringOf(node));
  /** What the keyboard and readers find, in the order of the drawing. */
  const buttons: string[] = [];
  const seenNow = sightOf(frame, look);
  const button = (attributes: string, box: Rect) =>
    buttons.push(
      `<rect ${attributes} x="${f(box.x)}" y="${f(box.y)}" width="${f(box.w)}" height="${f(box.h)}" fill="none" pointer-events="none"/>`
    );
  const drawNode = (node: PlacedNode): Piece => {
    const spot = spots.get(node)!;
    const radius = radiusOf(node);
    const mark = nodeMark(node, ringOf(node));
    const side = 2 * (radius + STATE_RING.gap);
    const box = (seen: Sight) => boxAround(seen.at(spot), side);
    button(nodeAttributes(graph, node), box(seenNow));
    return {
      thing: nodeThing(graph, node),
      paint(pen, seen, isHovered) {
        const at = seen.at(spot);
        drawState(pen, at, radius, stateOf(node === focusNode, isHovered));
        pen.mark(mark, at, isLit(node) || isHovered ? 1 : FADED);
      },
      holds(at, seen) {
        const { x, y } = seen.at(spot);
        return Math.hypot(at.x - x, at.y - y) <= Math.max(HIT_PX / 2, radius);
      },
      box,
    };
  };

  /** With OSM's own number of what is drawn there, where that is another. */
  const plateName = (level: LevelRow, row: number): string => {
    const floors = shapes?.plates[row].renumbered ?? [];
    const name = levelName(level);
    const mark = floorMark(floors).replaceAll(' ', '\u00a0');
    return floors.length ? `${name} (${mark})` : name;
  };

  const drawPlate = (row: number): Piece => {
    const strong = row === focusRow;
    const mapped = Boolean(shapes?.plates[row].paths.length);
    const { levels, index } = rows[row];
    const [level] = levels;
    const name =
      index === null
        ? [noLevelName()]
        : levels.map((each) => plateName(each, row));
    const outline = [...hulls[row], ...hulls[row].slice(0, 1)];
    const thick = 5 / (scale * Math.cos(pitch));
    const outlineIn = ({ at }: Sight, down = 0) =>
      outline.map(({ x, y }) => at({ x, y, z: heights[row] - down }));
    return {
      thing:
        level && options.hasLevelButtons
          ? thing('level', level.level_id, name)
          : thing(null, `plate ${row}`, name),
      isPlate: true,
      paint: (pen, seen) =>
        pen.faded(isFaint(row) ? 0.5 : 1, (layer) => {
          const { text, surface, accent } = layer.inks;
          const plate = [outlineIn(seen)];
          layer.area([outlineIn(seen, thick)], {
            color: text,
            alpha: mapped ? 0.12 : 0.22,
          });
          layer.area(plate, { color: surface, alpha: strong ? 0.96 : 0.72 });
          layer.line(plate, {
            color: strong ? accent : text,
            width: strong ? 2 : 1,
            alpha: strong ? 1 : mapped ? 0.15 : 0.35,
          });
        }),
      holds: (at, seen) =>
        [0, thick].some((down) => isInRings([outlineIn(seen, down)], at)),
      box: (seen) => around(outlineIn(seen))!,
    };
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
  const drawName = (row: number): Piece[] => {
    const edge = edges[row];
    const faint = lit && !litRows.has(row);
    /** Its upper left corner, which never leaves the pane on the left. */
    const cornerIn = ({ frame, on }: Sight): Point => {
      const y = nameY[row] + nameSpot(row, frame).y - edge.y;
      const at = on({ x: nameX, y });
      return { x: Math.max(nameX, at.x), y: at.y };
    };
    let below = 0;
    const texts = labelled[row].map(({ id, text, lines }): Piece => {
      const chosen = focus.type === 'level' && id === focus.id;
      const down = below;
      const h = lines.length * step;
      below += h + 3;
      const box = (seen: Sight): Rect => {
        const { x, y } = cornerIn(seen);
        return { x, y: y + down, w: widest(lines, size), h };
      };
      const isButton = id !== null && options.hasLevelButtons;
      const own = isButton ? thing('level', id) : NOTHING;
      if (isButton) {
        const label = `tabindex="0" role="button" aria-label="${escapeHtml(text)}"`;
        button(`${thingAttributes(own)} ${label}`, box(seenNow));
      }
      return {
        thing: own,
        paint(pen, seen) {
          const { x, y } = cornerIn(seen);
          const { accent, text, ground } = pen.inks;
          pen.name(
            lines,
            { x, y: y + down + size - 1 },
            {
              size,
              step,
              weight: chosen ? 700 : 600,
              color: chosen ? accent : text,
              alpha: faint ? 0.6 : 0.9,
              halo: { color: ground, width: 3 },
            }
          );
        },
        ...(isButton && { holds: (at, seen) => isInBox(box(seen), at) }),
        box,
      };
    });
    if (!wide) {
      return texts;
    }
    const end =
      nameX +
      6 +
      Math.max(...labelled[row].map(({ lines }) => widest(lines, size))) /
        shrunk;
    const leader: Piece = {
      thing: NOTHING,
      paint(pen, seen) {
        const { frame, on } = seen;
        const to = nameSpot(row, frame);
        const y = nameY[row] + to.y - edge.y + nameH[row] / 2;
        // Its line starts where the name would be.
        if (end < to.x - 8 && on({ x: nameX, y }).x >= nameX) {
          pen.line([[on({ x: end, y }), on(to)]], {
            color: pen.inks.text,
            width: 1,
            alpha: 0.25,
          });
        }
      },
    };
    return [...texts, leader];
  };

  // From the bottom up, so that what is higher covers what is lower.
  const plates: Array<Piece | Standing[]> = [];
  for (let row = rows.length - 1; row >= 0; row--) {
    plates.push(
      standing[row],
      drawPlate(row),
      ...drawShapes(row),
      ...onPlates[row]
    );
    for (const node of rows[row].nodes) {
      if (!lit || !isLit(node)) {
        plates.push(drawNode(node));
      }
    }
  }
  const names = rows.flatMap((_, i) => drawName(rows.length - 1 - i));

  const drop: Piece[] = [];
  if (open && open.row > 0) {
    const ends = [spots.get(open)!, { x: open.x, y: open.y, z: heights[0] }];
    drop.push({
      thing: NOTHING,
      paint(pen, seen) {
        const [from, to] = ends.map(seen.at);
        const style = { color: pen.inks.accent, width: 1.3 };
        pen.line([[from, to]], { ...style, dash: [2, 4] });
        const flat = Math.sin(seen.frame.orbit.pitch);
        pen.line([circleAt(to, 9, flat)], style);
      },
    });
  }

  const icon = (DIAGRAM_ICON_PX + 1) / zoom;
  const iconRoom = new Room();
  // A walkway is what a line without an icon is taken for.
  const iconRank = ({ line, lit: own, faded }: (typeof icons)[number]) =>
    Number(faded) * 4 + Number(!own) * 2 + Number(line.mode === WALKWAY);
  icons.sort((a, b) => iconRank(a) - iconRank(b));
  const iconMarks = icons.flatMap(({ line, thing, faded, spotIn }): Piece[] => {
    const { mode, isMixed, connections } = line;
    const { x, y } = spotIn(frame);
    const width = iconWidth(connections.length);
    const mark = iconMark(mode, connections.length, isMixed);
    const box = ({ frame, on }: Sight) =>
      boxAround(on(spotIn(frame)), width, DIAGRAM_ICON_PX);
    return iconRoom.claim([boxAround({ x, y }, width / zoom, icon)])
      ? [
          {
            thing,
            paint: (pen, { frame, on }, isHovered) =>
              pen.mark(
                mark,
                on(spotIn(frame)),
                faded && !isHovered ? FADED : 1
              ),
            holds: (at, seen) => isInBox(box(seen), at),
            box,
          },
        ]
      : [];
  });
  const arrowMarks = icons.flatMap(
    ({ line, thing, faded, spotIn, turnIn, half }): Piece[] => {
      if (!line.isOneWay || half * zoom < ARROW_ROOM) {
        return [];
      }
      const { mode, connections } = line;
      const away =
        ((ARROW_AWAY.icon + (connections.length > 1 ? ARROW_AWAY.number : 0)) *
          DIAGRAM_ICON_PX) /
        GRID;
      const at = ({ frame, on }: Sight): Point => {
        const { x, y } = on(spotIn(frame));
        const turn = turnIn(frame);
        return { x: x + Math.cos(turn) * away, y: y + Math.sin(turn) * away };
      };
      const mark = arrowMark(mode);
      const { x, y } = at(sightOf(frame, { zoom, x: 0, y: 0 }));
      iconRoom.take(boxAround({ x: x / zoom, y: y / zoom }, icon / 2));
      const box = (seen: Sight) => boxAround(at(seen), DIAGRAM_ICON_PX);
      return [
        {
          thing,
          paint: (pen, seen, isHovered) =>
            pen.mark(
              mark,
              at(seen),
              faded && !isHovered ? FADED : 1,
              turnIn(seen.frame)
            ),
          holds: (at, seen) => isInBox(box(seen), at),
          box,
        },
      ];
    }
  );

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
  const labels = named.flatMap((node): Piece[] => {
    const found = placeName(node);
    if (!found) {
      return [];
    }
    const { lines, place } = found;
    const spot = spots.get(node)!;
    const mark = marks.get(node)!;
    const [w, h] = [place.w * zoom, place.h * zoom];
    const from = {
      x: (place.x - mark.x) * zoom,
      y: (place.y - mark.y) * zoom,
    };
    const near = {
      x: Math.min(Math.max(0, from.x), from.x + w),
      y: Math.min(Math.max(0, from.y), from.y + h),
    };
    const hasLeader = Math.hypot(near.x, near.y) > 18 + moreRoom(node);
    const alpha = isLit(node) ? 1 : FADED_NAME;
    return [
      {
        thing: NOTHING,
        paint(pen, seen) {
          const { x, y } = seen.at(spot);
          if (hasLeader) {
            pen.line(
              [
                [
                  { x, y },
                  { x: x + near.x, y: y + near.y },
                ],
              ],
              { color: pen.inks.text, width: 1, alpha: 0.5 }
            );
          }
          const { text, halo } = GROUNDS[pen.inks.theme];
          const style: NameStyle = {
            size: LABEL_SIZE,
            weight: locationType(node) === 1 ? 700 : 400,
            step: LABEL_LINE,
            color: text,
            alpha,
            halo: { color: halo, width: 3.2, alpha },
          };
          pen.name(lines, { x: x + from.x, y: y + from.y + LABEL_SIZE }, style);
        },
      },
    ];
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
  const last = [
    ...names,
    ...drop,
    ...focusMarks,
    ...strongLast,
    ...arrowMarks,
    ...iconMarks,
    ...litNodes,
    ...labels,
  ];
  return {
    markup: buttons.join(''),
    bounds: { ...start, w: end.x - start.x, h: end.y - start.y },
    focus: around(litMarks),
    anchor: anchor ? { ...anchor, w: 0, h: 0 } : null,
    pose: {
      frame,
      rest,
      seenFrom,
      heights,
      levels: rows.map(({ index }) => index),
      pieces: (seen) => [
        ...plates.flatMap((part) =>
          Array.isArray(part)
            ? farthestFirst(
                part.map(({ middle }) => seen.nearness(middle))
              ).map((i) => part[i].piece)
            : [part]
        ),
        ...last,
      ],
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
