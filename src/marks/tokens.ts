/**
 * The colours, sizes and widths of every mark, on the map and in the lists.
 *
 * Every mark is, from outside in: a pale edge, an ink outline, a flat inside
 * and an ink glyph. A place is round, a way between two places is a rounded
 * square on its line. A line is a core in a casing (`contrast.ts`). Colours
 * follow the ground of the basemap, never the theme of the page.
 */

/** The basemap under the marks. */
export type MapGround = 'light' | 'dark' | 'satellite';

export const INK = '#1b1f27';
export const PAPER = '#ffffff';

export interface GroundColors {
  /** The outermost ring of a mark. */
  edge: string;
  /** A generic node, and the ring around it. */
  dot: string;
  dotEdge: string;
}

const DARK_EDGE = '#dfe4ec';

export const GROUNDS: Record<
  MapGround,
  GroundColors & {
    /** The area that is hardest to stand out from. */
    ref: string;
    /** What a line is moved toward until it stands out. */
    end: string;
    /** Names and their halo. */
    text: string;
    halo: string;
  }
> = {
  light: {
    edge: PAPER,
    dot: INK,
    dotEdge: PAPER,
    ref: '#c2c8ca',
    end: INK,
    text: INK,
    halo: PAPER,
  },
  dark: {
    edge: DARK_EDGE,
    dot: DARK_EDGE,
    dotEdge: INK,
    ref: '#202020',
    end: DARK_EDGE,
    text: '#eceff4',
    halo: '#0c0e11',
  },
  satellite: {
    edge: PAPER,
    dot: PAPER,
    dotEdge: INK,
    ref: '#202020',
    end: DARK_EDGE,
    text: '#eceff4',
    halo: '#0c0e11',
  },
};

/** Of the imagery: white edges vanish on bright roofs at full brightness. */
export const SATELLITE_BRIGHTNESS = 0.7;

export type PathwayCategory = 'horizontal' | 'vertical' | 'access';

export const CATEGORY_COLORS: Record<PathwayCategory, string> = {
  horizontal: '#c3cedd',
  vertical: '#2a9d8f',
  access: '#eab05a',
};

/** Opacity of every line, node and icon that is out of context. */
export const FADED = 0.3;
/** The same for the names of stations, which have to stay readable. */
export const FADED_NAME = 0.62;

/** The least width of anything that answers a click. */
export const HIT_PX = 24;

/** What a casing adds to the width of its line: a pixel a side. */
export const CASING_PX = 2;

/**
 * Width of a pathway's core, and what the accent under it adds: under a focused
 * one, and under one that is pointed at.
 */
export const PATHWAY_LINE = { normal: 3, focused: 5, accent: 6, hovered: 5 };

/** The accent ring around a mark that is pointed at or selected. */
export const STATE_RING = { gap: 6, hovered: 1.5, selected: 2.5, fill: 0.2 };

/**
 * From a place to its number of stops, up and to the right in px: on the rim of
 * a stop's marker and of a station's.
 */
export const STACK_AWAY = { stop: 11, station: 16 };

/**
 * The icons of pathways that start and end at one place, on the grid: between
 * two of them, and from the middle of a marker that is there too down to them.
 */
export const SPOT_ICONS = { gap: 1, below: { stop: 28, station: 42 } };
/** What the frame of such an icon adds on every side, on the grid. */
export const SPOT_FRAME = { normal: 4, slight: 2.5 };

/**
 * What a host marks over a map or a drawing: how much the veil hides of what is
 * below, the least size of a stop that shows a colour inside, a line and one of little weight, its old place, the sides of the signs,
 * and how far from a pathway's icon, a stop's rim and a number its sign is.
 */
export const OVERLAY = {
  veil: 0.55,
  leastStop: 14,
  line: 4,
  slightLine: 2,
  oldLine: 3,
  move: 2,
  dash: 2,
  oldStop: 14,
  lineSign: 13,
  stopSign: 12,
  lineSignAway: 9,
  stopSignAway: { share: 0.35, more: 2 },
  stackSignAway: { x: 11, y: 9 },
};

/** The marks are drawn on a square of this many units. */
export const GRID = 24;

/** Radii of a node on the grid. */
export const NODE = { edge: 12, outline: 10.6, inside: 8.5, core: 6.8 };

/**
 * Corner radii of a pathway's badge on the grid, from outside in. Half of the
 * grid makes it a circle.
 */
export const PATHWAY_BADGE = { edge: 7, outline: 5.6, inside: 4 };

/** What a number adds to the width of a pathway's badge, on the grid. */
export const BADGE_NUMBER = { room: 5, digit: 8.5 };

/** What the casing of a pathway's arrow is wide, on the grid. */
export const ARROW_CASING = 1.8;
/**
 * From the middle of a pathway's icon to that of the arrow beside it, on the
 * grid, and what the number of several adds.
 */
export const ARROW_AWAY = { icon: 21, number: 8 };
/** Half of the least length in px of a line with an arrow: clear of its node. */
export const ARROW_ROOM = 30;

type ByZoom = Array<[number, number]>;

/** The value at a zoom, on a straight line between the stops. */
export function atZoom(stops: ByZoom, zoom: number): number {
  if (zoom <= stops[0][0]) {
    return stops[0][1];
  }
  for (let i = 1; i < stops.length; i++) {
    const [z0, a] = stops[i - 1];
    const [z1, b] = stops[i];
    if (zoom <= z1) {
      return a + ((zoom - z0) / (z1 - z0)) * (b - a);
    }
  }
  return stops[stops.length - 1][1];
}

/** Size in px of a pathway's icon, by zoom. */
export const PATHWAY_ICON_PX: ByZoom = [
  [17, 14],
  [19, 17],
  [20, 22],
];

/**
 * Diameter in px of an interchange by zoom, without its edge. A station and a
 * stop outside a station are a share of it.
 */
export const INTERCHANGE_PX: ByZoom = [
  [7, 3.6],
  [8, 4.6],
  [9, 5.8],
  [10, 7.2],
  [11, 9],
  [12, 11.5],
  [13, 15],
  [14, 18.5],
  [16, 25],
  [19, 36],
];
export const STATION_SHARE = 0.78;
export const STOP_SHARE = 0.56;

/** Diameter in px of what is inside a station by zoom, across its edge. */
export const INSIDE_PX = {
  platform: [
    [16, 9],
    [19, 17],
  ] as ByZoom,
  entrance: [
    [15, 9],
    [16, 12.5],
    [19, 21],
  ] as ByZoom,
  node: [
    [16, 7],
    [19, 12],
  ] as ByZoom,
};

/** Size in px of the names of stations and of all other stops, by zoom. */
export const NAME_PX = {
  station: [
    [12, 11.5],
    [14, 13],
    [19, 16],
  ] as ByZoom,
  stop: [
    [15, 11],
    [19, 13],
  ] as ByZoom,
};

/** The zoom whose sizes the marks of the station diagram have. */
const DIAGRAM_ZOOM = 18;
const atDiagram = (stops: ByZoom): number =>
  Math.round(atZoom(stops, DIAGRAM_ZOOM) * 10) / 10;
const across = (share: number): number =>
  Math.round(
    (atZoom(INTERCHANGE_PX, DIAGRAM_ZOOM) * share * NODE.edge * 10) /
      NODE.outline
  ) / 10;

/** Diameter in px of a node in the station diagram, across its edge. */
export const DIAGRAM_PX = {
  interchange: across(1),
  station: across(STATION_SHARE),
  stop: atDiagram(INSIDE_PX.platform),
  entrance: atDiagram(INSIDE_PX.entrance),
  boarding: atDiagram(INSIDE_PX.platform),
  node: atDiagram(INSIDE_PX.node),
  unlocated: atDiagram(INSIDE_PX.platform),
};
export const DIAGRAM_ICON_PX = atDiagram(PATHWAY_ICON_PX);
export const DIAGRAM_NAME_PX = {
  station: atDiagram(NAME_PX.station),
  stop: atDiagram(NAME_PX.stop),
};

/** Diameter in px of a node in a list and a key. */
export const LIST_PX = {
  station: 16,
  stop: 12,
  entrance: 16,
  boarding: 14,
  node: 9,
  unlocated: 12,
};
/** Side in px of a pathway's icon there, and of the room every icon gets. */
export const LIST_ICON_PX = 18;
