/**
 * The marks as lists of shapes on the 24 unit grid, bottom first, which
 * `svg.ts` and `canvas.ts` draw. No DOM.
 */

import {
  ARROW_CASING,
  BADGE_NUMBER,
  CATEGORY_COLORS,
  GRID,
  INK,
  NODE,
  PAPER,
  PATHWAY_BADGE,
  type GroundColors,
  type PathwayCategory,
} from './tokens';
import {
  GLYPH,
  GLYPH_STROKE,
  SIGN,
  modeMark,
  type DiffState,
  type Glyph,
  type GlyphName,
  type NodeRole,
} from './glyphs';

export interface PathShape {
  d: string;
  fill?: string;
  stroke?: string;
  /** Of the stroke, whose caps and joins are round but for a dashed one. */
  width?: number;
  dash?: number[];
}

/** A number, in the middle of `x`, `y`. */
export interface TextShape {
  text: string;
  x: number;
  y: number;
  size: number;
  fill: string;
}

export type Shape = PathShape | TextShape;

/** Eight dashes go around once. */
const UNLOCATED = { radius: 9.4, width: 2.4, dash: [4.92, 2.46] };
const DOT = { outline: 10.2, inside: 6.6 };

const MIDDLE = GRID / 2;

/** Perceived brightness (0 to 255) from which a ring is lost in a pale edge. */
export const PALE = 170;

function isPale(color: string): boolean {
  const n = parseInt(color.slice(1), 16);
  return (
    0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) >
    PALE
  );
}

const circle = (r: number): string =>
  `M${MIDDLE - r} ${MIDDLE}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

const disc = (r: number, fill: string): PathShape => ({ d: circle(r), fill });

const round = (value: number): number => Math.round(value * 1000) / 1000;

/** The share `i` of `count` of a disc, from the bottom and clockwise. */
function wedge(r: number, i: number, count: number, fill: string): PathShape {
  const turn = (2 * Math.PI) / count;
  const at = (angle: number) =>
    `${round(MIDDLE + r * Math.cos(angle))} ${round(MIDDLE + r * Math.sin(angle))}`;
  const start = Math.PI / 2 + i * turn;
  // A hair too far, so no seam shows between two colours.
  const end = start + turn + 0.01;
  return {
    d: `M${MIDDLE} ${MIDDLE}L${at(start)}A${r} ${r} 0 0 1 ${at(end)}z`,
    fill,
  };
}

function glyphShapes(name: GlyphName): PathShape[] {
  const { stroke, width = GLYPH_STROKE, fill }: Glyph = GLYPH[name];
  return [
    ...(stroke ? [{ d: stroke, stroke: INK, width }] : []),
    ...(fill ? [{ d: fill, fill: INK }] : []),
  ];
}

export interface NodeLook extends GroundColors {
  /** The colours of the lines at a stop or station; none is ink. */
  ring?: readonly string[];
  /** The inside, for a mark that shows a state. */
  fill?: string;
  /** Radius of the paper inside the ring. */
  core?: number;
}

export function nodeShapes(role: NodeRole, look: NodeLook): Shape[] {
  const { edge, dot, dotEdge, fill, core = NODE.core } = look;
  const outer = disc(NODE.edge, edge);
  switch (role) {
    case 'node':
      return fill
        ? [outer, disc(DOT.outline, INK), disc(DOT.inside, fill)]
        : [disc(NODE.edge, dotEdge), disc(DOT.outline, dot)];
    case 'unlocated':
      return [
        outer,
        disc(NODE.outline, fill ?? PAPER),
        {
          d: circle(UNLOCATED.radius),
          stroke: INK,
          width: UNLOCATED.width,
          dash: UNLOCATED.dash,
        },
      ];
    case 'stop':
    case 'station': {
      if (fill) {
        return [outer, disc(NODE.outline, INK), disc(NODE.inside, fill)];
      }
      const ring = look.ring?.length ? look.ring : [INK];
      const lost = ring.length === 1 && isPale(ring[0]);
      return [
        lost ? disc(NODE.edge, INK) : outer,
        ...(ring.length === 1
          ? [disc(NODE.outline, ring[0])]
          : ring.map((color, i) => wedge(NODE.outline, i, ring.length, color))),
        disc(core, PAPER),
      ];
    }
    default:
      return [
        outer,
        disc(NODE.outline, INK),
        disc(NODE.inside, fill ?? PAPER),
        ...glyphShapes(role),
      ];
  }
}

const box = (width: number, inset: number, r: number, fill: string) => {
  const side = GRID - 2 * inset;
  const [w, h] = [width - 2 * inset - 2 * r, side - 2 * r];
  const turn = (x: number, y: number) => `a${r} ${r} 0 0 1 ${x} ${y}`;
  return {
    d: `M${inset + r} ${inset}h${w}${turn(r, r)}v${h}${turn(-r, r)}h${-w}${turn(-r, -r)}v${-h}${turn(r, -r)}z`,
    fill,
  };
};

/** Width of the badge on the grid: wider with a number of several. */
export const pathwayWidth = (count = 1): number =>
  count > 1
    ? GRID + BADGE_NUMBER.room + BADGE_NUMBER.digit * String(count).length
    : GRID;

/** A badge in the colour of its category, with a glyph, a number or both. */
export function badgeShapes(
  category: PathwayCategory,
  glyph: GlyphName | null,
  { edge }: Pick<GroundColors, 'edge'>,
  count = 1
): { width: number; shapes: Shape[] } {
  const width = pathwayWidth(count);
  const size = 15.5;
  return {
    width,
    shapes: [
      box(width, 0, PATHWAY_BADGE.edge, edge),
      box(width, 1.4, PATHWAY_BADGE.outline, INK),
      box(width, 3, PATHWAY_BADGE.inside, CATEGORY_COLORS[category]),
      ...(glyph ? glyphShapes(glyph) : []),
      ...(count > 1
        ? [
            {
              text: String(count),
              // The glyph leaves room on its right that the number may use.
              x: glyph ? 19.5 + (width - GRID) / 2 : width / 2,
              y: MIDDLE,
              size,
              fill: INK,
            },
          ]
        : []),
    ],
  };
}

export function pathwayShapes(
  mode: string | number | undefined,
  look: Pick<GroundColors, 'edge'>,
  count = 1
): { width: number; shapes: Shape[] } {
  const { category, glyph } = modeMark(mode);
  return badgeShapes(category, glyph, look, count);
}

/** A head pointing right, for the way that a one-way pathway runs. */
export const arrowShapes = (color: string, casing: string): Shape[] => {
  const head = 'M6.5 4.5 18.5 12 6.5 19.5z';
  return [
    { d: head, stroke: casing, width: 2 * ARROW_CASING },
    { d: head, fill: color },
  ];
};

/** The badge that says added, changed or removed. */
export const signShapes = (
  state: DiffState,
  { edge }: Pick<GroundColors, 'edge'>
): Shape[] => [
  disc(12, edge),
  disc(10, INK),
  { d: SIGN[state], stroke: PAPER, width: 3 },
];
