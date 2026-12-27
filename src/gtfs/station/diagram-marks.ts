/** The marks of the layers and how each state of them looks, for a `Pen`. */

import { casingFor } from '../../marks/contrast';
import {
  modeMark,
  roleOf,
  type DiffState,
  type NodeRole,
} from '../../marks/glyphs';
import {
  arrowShapes,
  badgeShapes,
  frameShapes,
  labelBadge,
  lineBadges,
  nodeShapes,
  pathwayWidth,
  signShapes,
  stackBadge,
  type Badge,
} from '../../marks/shapes';
import {
  CATEGORY_COLORS,
  DIAGRAM_ICON_PX,
  DIAGRAM_PX,
  GRID,
  GROUNDS,
  INK,
  OVERLAY,
  PAPER,
  PATHWAY_LINE,
  SPOT_FRAME,
  STATE_RING,
} from '../../marks/tokens';
import { t } from '../../i18n/messages';
import type { Orbit } from './diagram-camera';
import type { PlacedNode, Point } from './diagram-layout';
import type { Inks, Mark, Pen } from './diagram-pen';
import { locationType, modeColor } from './diagram-svg';
import { badgeTextWidth } from './diagram-text';
import type { StopRow } from './station-rows';

const roleOfNode = (node: PlacedNode): NodeRole =>
  node.estimated ? 'unlocated' : roleOf(locationType(node));

const sizeOf = (role: NodeRole, ring: readonly string[]): number =>
  DIAGRAM_PX[role === 'station' && ring.length > 1 ? 'interchange' : role];

/**
 * A node's mark, dashed where the position is a guess. As on the map, a station
 * with lines of several colours is larger.
 */
export function nodeMark(node: PlacedNode, ring: readonly string[] = []): Mark {
  const role = roleOfNode(node);
  return {
    key: `${role} ${ring.join()}`,
    height: sizeOf(role, ring),
    shapes: ({ theme }) => nodeShapes(role, { ...GROUNDS[theme], ring }),
  };
}

/** `any` has the size that it has in all inks. */
function badgeMark(key: string, of: (inks: Inks) => Badge, any: Badge): Mark {
  const { width, height } = any;
  return {
    key,
    height,
    gridWidth: width,
    gridHeight: height,
    shapes: (inks) => of(inks).shapes,
  };
}

const { light } = GROUNDS;

/** The lines at the station, from the `badges` of its marker. */
export const linesMark = (badges: string): Mark =>
  badgeMark(
    `lines ${badges}`,
    ({ theme }) => lineBadges(badges, GROUNDS[theme], badgeTextWidth),
    lineBadges(badges, light, badgeTextWidth)
  );

/** The number of stops at one place. */
export const stackMark = (count: number, color: string = INK): Mark =>
  badgeMark(
    `stack ${count} ${color}`,
    ({ theme }) =>
      stackBadge(
        count,
        { fill: color, edge: GROUNDS[theme].edge },
        badgeTextWidth
      ),
    stackBadge(count, { fill: INK, edge: PAPER }, badgeTextWidth)
  );

/** A stop in a colour that says something about it, or the place it left. */
export function filledMark(
  stop: StopRow,
  {
    color,
    isSlight,
    isOld,
  }: { color: string; isSlight?: boolean; isOld?: boolean }
): Mark {
  const own = roleOf(stop.location_type);
  const role = isOld ? 'unlocated' : own;
  const size = DIAGRAM_PX[own === 'station' ? 'interchange' : own];
  const fill = isSlight && !isOld ? PAPER : color;
  return {
    key: `${role} ${own} ${fill}`,
    height: isOld ? OVERLAY.oldStop : Math.max(OVERLAY.leastStop, size),
    shapes: ({ theme }) => nodeShapes(role, { ...GROUNDS[theme], fill }),
  };
}

export const signMark = (sign: DiffState, height: number): Mark => ({
  key: `sign ${sign} ${height}`,
  height,
  shapes: ({ theme }) => signShapes(sign, GROUNDS[theme]),
});

export const labelMark = (text: string, state: DiffState, fill: string): Mark =>
  badgeMark(
    `label ${state} ${fill} ${text}`,
    ({ theme }) =>
      labelBadge(
        text,
        { state, fill, edge: GROUNDS[theme].edge },
        badgeTextWidth
      ),
    labelBadge(text, { state, fill, edge: PAPER }, badgeTextWidth)
  );

/** Half of a node's mark in pixels, see `nodeMark`. */
export const nodeRadius = (
  node: PlacedNode,
  ring: readonly string[] = []
): number => sizeOf(roleOfNode(node), ring) / 2;

/**
 * The mode's icon, with a number of several, or the number alone where their
 * modes differ.
 */
export function iconMark(mode: string, count: number, isMixed: boolean): Mark {
  const { category, glyph } = modeMark(mode);
  const shown = isMixed ? null : glyph;
  return {
    key: `${category} ${shown} ${count}`,
    height: DIAGRAM_ICON_PX,
    gridWidth: pathwayWidth(count),
    shapes: ({ theme }) =>
      badgeShapes(category, shown, GROUNDS[theme], count).shapes,
  };
}

const casings = new Map<string, string>();

/** The casing of a pathway's line, by the rule of the map. */
function casingOf(mode: string, theme: 'light' | 'dark'): string {
  const color = modeColor(mode);
  const key = `${color} ${theme}`;
  let casing = casings.get(key);
  if (!casing) {
    casings.set(key, (casing = casingFor(color, theme)));
  }
  return casing;
}

/** Which way a pathway can be walked: points along +x. */
export function arrowMark(mode: string): Mark {
  const { category } = modeMark(mode);
  return {
    key: `arrow ${category}`,
    height: DIAGRAM_ICON_PX,
    shapes: ({ theme }) =>
      arrowShapes(CATEGORY_COLORS[category], casingOf(mode, theme)),
  };
}

export type State = 'focused' | 'hovered' | null;

/** A pathway's line, over the accent where it has a state. */
export function drawPathway(
  pen: Pen,
  line: readonly Point[],
  { mode, state, alpha }: { mode: string; state: State; alpha: number }
): void {
  const width =
    state === 'focused' ? PATHWAY_LINE.focused : PATHWAY_LINE.normal;
  if (state) {
    const more = state === 'focused' ? 'accent' : 'hovered';
    pen.line([line], {
      color: pen.inks.accent,
      width: width + PATHWAY_LINE[more],
    });
  }
  pen.cased(line, {
    color: modeColor(mode),
    casing: casingOf(mode, pen.inks.theme),
    width,
    alpha,
  });
}

/** @param flat how much lower than wide it is */
export const circleAt = ({ x, y }: Point, radius: number, flat = 1): Point[] =>
  Array.from({ length: 49 }, (_, i) => {
    const turn = ((i % 48) * Math.PI) / 24;
    return {
      x: x + radius * Math.cos(turn),
      y: y + radius * flat * Math.sin(turn),
    };
  });

/** The ring around a node that is pointed at or in focus. */
export function drawState(
  pen: Pen,
  at: Point,
  radius: number,
  state: State
): void {
  if (!state) {
    return;
  }
  const { accent: color } = pen.inks;
  const ring = [circleAt(at, radius + STATE_RING.gap)];
  if (state === 'focused') {
    pen.area(ring, { color, alpha: STATE_RING.fill });
  }
  pen.line(ring, {
    color,
    width: STATE_RING[state === 'focused' ? 'selected' : 'hovered'],
  });
}

/** How the station is turned and tilted, around a point. */
export function drawOrbit(
  pen: Pen,
  middle: Point,
  { yaw, pitch }: Orbit
): void {
  const { text: color } = pen.inks;
  const radius = 27;
  const flat = Math.sin(pitch);
  const [dx, dy] = [-Math.sin(yaw) * radius, -Math.cos(yaw) * flat * radius];
  const on = (x: number, y: number): Point => ({
    x: middle.x + x,
    y: middle.y + y,
  });
  const ground = [circleAt(middle, radius, flat)];
  pen.area(ground, { color, alpha: 0.08 });
  pen.line(ground, { color, width: 1, alpha: 0.5 });
  pen.line([[middle, on(0, -Math.cos(pitch) * radius)]], {
    color,
    width: 1.5,
    alpha: 0.5,
  });
  pen.line([[on(-dx, -dy), on(dx, dy)]], { color, width: 1.5 });
  const turn = Math.atan2(dy, dx);
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const head = [
    [-3.5, -4.5],
    [4.5, 0],
    [-3.5, 4.5],
  ].map(([x, y]) => on(dx + x * cos - y * sin, dy + x * sin + y * cos));
  pen.area([head], { color });
  pen.name(
    [t('diagram.northLetter')],
    on(dx * 1.3, dy * 1.3 + (dy < 0 ? 1 : 7)),
    { size: 11, weight: 700, step: 0, color, isCentred: true }
  );
}

/**
 * What says a state under the icon of a pathway in its place: a frame, in the
 * accent colour without one of its own.
 */
export function frameMark(
  count: number,
  { color, isSlight }: { color?: string; isSlight?: boolean } = {}
): Mark {
  const more = SPOT_FRAME[isSlight ? 'slight' : 'normal'];
  const { width, height } = frameShapes(INK, count, more);
  return {
    key: `frame ${color ?? 'accent'} ${count} ${more}`,
    height: (height * DIAGRAM_ICON_PX) / GRID,
    gridWidth: width,
    gridHeight: height,
    shapes: ({ accent }) => frameShapes(color ?? accent, count, more).shapes,
  };
}

/** Width in pixels of a pathway's icon with a number of several. */
export const iconWidth = (count: number): number =>
  (pathwayWidth(count) * DIAGRAM_ICON_PX) / GRID;
