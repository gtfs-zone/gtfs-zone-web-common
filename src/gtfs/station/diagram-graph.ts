/**
 * The station as a graph: a band per `level_index`, a box per group of nodes
 * that walkways join, and the links between them. A box names the focus and
 * what connects to it, or every node once the reader opens it, and counts the
 * rest. Positions carry no distance. A string of SVG, no DOM.
 */

import { pathwayWidth } from '../../marks/shapes';
import { DIAGRAM_ICON_PX, FADED, GRID, HIT_PX } from '../../marks/tokens';
import { escapeHtml } from '../../util/escape-html';
import {
  WALKWAY,
  type LayoutLink,
  type PlacedNode,
  type StationLayout,
} from './diagram-layout';
import {
  around,
  f,
  isLandmark,
  locationType,
  modeIcon,
  nodeAttributes,
  nodeChipMark,
  chipName,
  pathwayArrow,
  pathwayThing,
  pathwayLine,
  Room,
  textLines,
  type Palette,
  type Rect,
  type Scene,
} from './diagram-svg';
import { isOneWay, sharedMode } from '../pathway-connections';
import { textWidth, widest, wrapText } from './diagram-text';
import { thing, thingAttributes } from './diagram-thing';
import { t } from '../../i18n/messages';
import { levelName, nodeCount, noLevelName, stopName } from './station-labels';
import { spotlightOf, type StationFocus } from './spotlight';
import type { StationGraph } from './station-graph';
import type { StationShape } from './station-shapes';

export interface GraphOptions {
  width: number;
  height: number;
  top: number;
  /** Boxes that name every node, by the id of the node that names the box. */
  expanded: ReadonlySet<string>;
  /** The OSM shape in focus, of which only the nodes within it show. */
  shape?: StationShape | null;
  /** The colours of the station's lines, `#rrggbb`, for its mark. */
  ring?: readonly string[];
  /** Whether a level can be chosen, by its name. */
  hasLevelButtons?: boolean;
  palette: Palette;
}

const pathwayAttributes = (links: readonly LayoutLink[]): string =>
  thingAttributes(pathwayThing(links.map(({ connection }) => connection)));

const TEXT = 12;
const LINE = 15;
const CHIP_PAD = 5;
/** The mark in front of a chip's name, and the room behind it. */
const [CHIP_LEAD, CHIP_TAIL] = [23, 10];
const CHIP_GAP = 6;
const CHIP_NAME = 250;
const HUB_NAME = 380;
const TITLE = 12.5;
const TITLE_NAME = 250;
const PAD = 10;
/** Left of a column run the links inside the box, right of it all others. */
const [LEFT_LANE, RIGHT_LANE] = [20, 22];
const ICON = Math.ceil(DIAGRAM_ICON_PX) + 1;
const HUB_ROOM = 24;
/** Widest an open box gets. */
const OPEN_W = 1100;
const BOX_GAP = 34;
const LINE_GAP = 50;
const BAND_GAP = 26;
const BAND_LABEL = 170;
const MARGIN = 16;
const MAX_SCALE = 1.25;
/** Names stay legible; a pane that is too small for that is panned. */
const MIN_SCALE = 11 / TEXT;
const LINE_WIDTHS = [420, 640, 860, 1100, 1400, 1800, 2400, 3200];

interface Chip extends Rect {
  /** Null for the control that counts what is not named. */
  node: PlacedNode | null;
  lines: string[];
  /** Where links leave the column on the right, from the box's left edge. */
  lane: number;
}

interface Box extends Rect {
  group: number;
  title: string[];
  /** Empty in a closed box. */
  chips: Chip[];
  /** Nodes that are not named. */
  hidden: number;
  /** Where links run across, between the title or the hub and the columns. */
  bus: number;
}

const chipOf = (node: PlacedNode | null, name: string, width: number): Chip => {
  const lines = wrapText(name, width, TEXT);
  return {
    node,
    lines,
    x: 0,
    y: 0,
    w: Math.ceil(widest(lines, TEXT)) + CHIP_LEAD + CHIP_TAIL,
    h: lines.length * LINE + 2 * CHIP_PAD,
    lane: 0,
  };
};

/**
 * Sizes a box around the nodes it names, from its own top left corner: the
 * hub on a line of its own, then columns with a lane for links on both sides.
 */
function makeBox(
  graph: StationGraph,
  layout: StationLayout,
  group: number,
  named: PlacedNode[],
  hub: PlacedNode | null,
  expanded: boolean,
  icons: number,
  room: number
): Box {
  const { nodes, lead } = layout.groups[group];
  const nameWidth = Math.min(CHIP_NAME, room - 2 * PAD - 90);
  const box = { group, hidden: nodes.length - named.length, x: 0, y: 0 };
  if (nodes.length === 1) {
    const chip = chipOf(lead, chipName(graph, lead), nameWidth);
    const { w, h } = chip;
    return { ...box, title: [], chips: [chip], hidden: 0, bus: 0, w, h };
  }
  const title = wrapText(
    chipName(graph, lead),
    Math.min(TITLE_NAME, nameWidth),
    TITLE
  );
  const count = nodeCount(nodes.length);
  let w =
    PAD +
    16 +
    Math.max(widest(title, TITLE * 1.08), textWidth(count, TEXT)) +
    PAD;
  let y = PAD + (title.length + 1) * LINE;
  if (!named.length) {
    return { ...box, title, chips: [], bus: y, w, h: y + PAD - 2 };
  }

  const chips: Chip[] = [];
  y += 8;
  const rest = named.filter((node) => node !== hub);
  if (rest.length < named.length) {
    const chip = chipOf(
      hub,
      chipName(graph, hub!),
      Math.min(HUB_NAME, room - 2 * PAD - 90)
    );
    [chip.x, chip.y] = [PAD, y];
    chips.push(chip);
    w = Math.max(w, PAD + chip.w + RIGHT_LANE + PAD);
    y += chip.h + (rest.length || box.hidden ? HUB_ROOM : 0);
  }
  const bus = y - 10;
  const cells = rest.map((node) =>
    chipOf(node, chipName(graph, node), nameWidth)
  );
  if (box.hidden || expanded) {
    const text = box.hidden
      ? t('diagram.more', { count: box.hidden })
      : t('diagram.fewer');
    cells.push(chipOf(null, text, nameWidth));
  }
  const leftLane = LEFT_LANE + icons * ICON;
  const tall = cells.reduce((sum, { h }) => sum + h + CHIP_GAP, 0);
  const wide =
    Math.max(0, ...cells.map((chip) => chip.w)) + leftLane + RIGHT_LANE;
  const fitting = Math.max(1, Math.floor((room - 2 * PAD) / wide));
  const columns = Math.min(
    fitting,
    cells.length,
    Math.max(1, Math.ceil(Math.sqrt((1.5 * tall) / wide)))
  );
  const columnH = tall / columns;
  let [x, at, columnW, bottom] = [PAD + leftLane, y, 0, y];
  let column: Chip[] = [];
  const closeColumn = () => {
    column.forEach((chip) => (chip.lane = x + columnW + 8));
    w = Math.max(w, x + columnW + RIGHT_LANE + PAD - 6);
    x += columnW + RIGHT_LANE + leftLane;
    [at, columnW, column] = [y, 0, []];
  };
  for (const chip of cells) {
    if (column.length && at - y + chip.h / 2 > columnH) {
      closeColumn();
    }
    [chip.x, chip.y] = [x, at];
    at += chip.h + CHIP_GAP;
    columnW = Math.max(columnW, chip.w);
    bottom = Math.max(bottom, at - CHIP_GAP);
    column.push(chip);
  }
  closeColumn();
  if (chips.length) {
    chips[0].lane = w - 12;
  }
  chips.push(...cells);
  return { ...box, title, chips, bus, w, h: bottom + PAD };
}

interface Line {
  boxes: Box[];
  top: number;
  bottom: number;
}

interface Placed {
  boxes: Map<number, Box>;
  lines: Line[];
  bands: Array<Rect & { labelY: number }>;
  lineOf: Map<number, number>;
  w: number;
  h: number;
}

/** Breaks each row into lines of boxes no wider than `limit`. */
function placeBoxes(
  layout: StationLayout,
  sizes: readonly Box[],
  limit: number,
  labels: readonly number[],
  labelW: number
): Placed {
  const pad = labelW ? 24 : 12;
  const rows = layout.rows.map(({ groups }) => {
    const row: Box[][] = [[]];
    let used = 0;
    for (const group of groups) {
      const box = { ...sizes[group] };
      if (used && used + box.w > limit) {
        row.push([]);
        used = 0;
      }
      row.at(-1)!.push(box);
      used += box.w + BOX_GAP;
    }
    return row;
  });
  const widthOf = (line: Box[]) =>
    line.reduce((sum, { w }) => sum + w + BOX_GAP, -BOX_GAP);
  const inner = Math.max(...rows.flat().map(widthOf));
  const w = labelW + inner + 2 * pad;
  const placed: Placed = {
    boxes: new Map(),
    lines: [],
    bands: [],
    lineOf: new Map(),
    w,
    h: 0,
  };
  let y = 0;
  rows.forEach((row, i) => {
    const heights = row.map((line) => Math.max(...line.map(({ h }) => h)));
    const content =
      heights.reduce((sum, h) => sum + h + LINE_GAP, -LINE_GAP) + 48;
    const h = labelW
      ? Math.max(content, labels[i] + 20)
      : content + labels[i] - 6;
    placed.bands.push({
      x: 0,
      y,
      w,
      h,
      labelY: labelW ? y + (h - labels[i]) / 2 : y + 8,
    });
    let top = labelW ? y + (h - content) / 2 + 24 : y + labels[i] + 18;
    row.forEach((boxes, nth) => {
      let x = labelW + pad + (inner - widthOf(boxes)) / 2;
      for (const box of boxes) {
        [box.x, box.y] = [x, top + (heights[nth] - box.h) / 2];
        x += box.w + BOX_GAP;
        placed.boxes.set(box.group, box);
        placed.lineOf.set(box.group, placed.lines.length);
      }
      placed.lines.push({ boxes, top, bottom: top + heights[nth] });
      top += heights[nth] + LINE_GAP;
    });
    y += h + BAND_GAP;
  });
  placed.h = y - BAND_GAP;
  return placed;
}

/**
 * The boxes that stay open when the station's rows change, by the nodes that
 * name them then: the one that did can be gone, or another can tell more.
 */
export function keptBoxes(
  expanded: ReadonlySet<string>,
  before: StationLayout,
  after: StationLayout
): Set<string> {
  return new Set(
    [...expanded].flatMap((id) => {
      const lead = before.nodes.get(id);
      const members = lead ? [lead, ...before.groups[lead.group].nodes] : [];
      const [kept] = members.flatMap((node) => after.nodes.get(node.id) ?? []);
      return kept ? [after.groups[kept.group].lead.id] : [];
    })
  );
}

type At = [x: number, y: number];

/** A route made of straight stretches and curves. */
class Route {
  d: string;
  private curves: At[][] = [];

  constructor(private at: At) {
    this.d = `M${f(at[0])} ${f(at[1])}`;
  }

  line(...points: At[]): this {
    for (const [x, y] of points) {
      this.d += `L${f(x)} ${f(y)}`;
      this.at = [x, y];
    }
    return this;
  }

  curve(b: At, c: At, d: At): this {
    this.curves.push([this.at, b, c, d]);
    this.d += `C${[b, c, d].map(([x, y]) => `${f(x)} ${f(y)}`).join(' ')}`;
    this.at = d;
    return this;
  }

  /** Down or up to a point, leaving and arriving upright. */
  drop([x, y]: At): this {
    const [x1, y1] = this.at;
    const bend = (y - y1) * 0.45;
    return this.curve([x1, y1 + bend], [x, y - bend], [x, y]);
  }

  /** Along the curves only: icons and arrows stay off the lanes in a box. */
  point(share: number): { x: number; y: number; angle: number } {
    const along = Math.min(0.999, share) * this.curves.length;
    const [p, q, r, s] = this.curves[Math.floor(along)];
    const u = along % 1;
    const v = 1 - u;
    const [a, b, c, d] = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u];
    const slope = (i: 0 | 1) =>
      v * v * (q[i] - p[i]) + 2 * v * u * (r[i] - q[i]) + u * u * (s[i] - r[i]);
    return {
      x: a * p[0] + b * q[0] + c * r[0] + d * s[0],
      y: a * p[1] + b * q[1] + c * r[1] + d * s[1],
      angle: (Math.atan2(slope(1), slope(0)) * 180) / Math.PI,
    };
  }
}

const clamp = (value: number, low: number, high: number) =>
  low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value));

/** 0, 3, -3, 6, -6 and so on, so that lines side by side stay apart. */
const beside = (nth: number, step: number, most: number) =>
  clamp(Math.ceil(nth / 2) * (nth % 2 ? step : -step), -most, most);

/** Where links end: a named node, the count of the others, or a whole box. */
interface End {
  key: string;
  box: Box;
  chip: Chip | null;
}

/** All links between the same two ends, drawn as one line. */
interface Bundle {
  a: End;
  b: End;
  lit: boolean;
  links: LayoutLink[];
}

export function graphScene(
  graph: StationGraph,
  layout: StationLayout,
  focus: StationFocus,
  {
    width,
    height,
    top,
    expanded,
    shape,
    ring,
    hasLevelButtons = false,
    palette,
  }: GraphOptions
): Scene {
  const { rows, groups, nodes, links } = layout;
  if (!rows.length) {
    const bounds = { x: 0, y: 0, w: 1, h: 1 };
    return { markup: '', bounds, focus: null, anchor: null };
  }
  const {
    node: focusId,
    pathway: focusPathway,
    lit,
  } = spotlightOf(graph, focus, shape);
  const focusNode = focusId ? (nodes.get(focusId) ?? null) : null;
  /** The focused node, also one that touches nothing and so dims nothing. */
  const open = focusNode?.stop === graph.station ? null : focusNode;
  // A level lights whole boxes; a node or a pathway opens them.
  const opens = Boolean(lit ?? open) && focus.type !== 'level';
  const litNodes = [...(lit?.nodes ?? (open ? [open.id] : []))].flatMap(
    (id) => nodes.get(id) ?? []
  );
  const connects = new Set(opens ? litNodes : []);

  const isLit = ({ connection: { row } }: LayoutLink) =>
    Boolean(lit?.pathways.has(row.pathway_id));
  const ownInside = opens
    ? links.filter((link) => link.from.group === link.to.group && isLit(link))
    : [];
  const chief = opens ? (focusNode ?? litNodes[0] ?? null) : null;
  // Only what links inside its box lead to stands above the others.
  const hub = ownInside.length ? chief : null;
  const rank = (node: PlacedNode) =>
    (node === chief ? 0 : connects.has(node) ? 2 : 4) +
    (isLandmark(node) ? 0 : 1);
  const inOrder = (list: PlacedNode[]) =>
    list
      .map((node) => ({ node, rank: rank(node), name: chipName(graph, node) }))
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          a.name.localeCompare(b.name, undefined, { numeric: true })
      )
      .map(({ node }) => node);

  const iconsAt = new Map<PlacedNode, number>();
  for (const { from, to, mode } of ownInside) {
    if (mode !== WALKWAY) {
      const end = from === hub ? to : from;
      iconsAt.set(end, (iconsAt.get(end) ?? 0) + 1);
    }
  }

  const wide = width >= 640;
  const room = {
    w: width - 2 * MARGIN,
    h: Math.max(80, height - top - MARGIN),
  };
  const labelW = wide ? BAND_LABEL : 0;
  const names = rows.map(({ levels, index }) =>
    (index === null
      ? [{ id: '', text: noLevelName() }]
      : levels.map((level) => ({ id: level.level_id, text: levelName(level) }))
    ).map(({ id, text }) => ({
      id,
      text,
      lines: wrapText(
        text,
        wide ? BAND_LABEL - 8 : room.w / MIN_SCALE - 30,
        TEXT * 1.08
      ),
    }))
  );
  const labelH = names.map((each) =>
    each.reduce((sum, { lines }) => sum + lines.length * LINE + 4, 0)
  );

  const widestBox = Math.min(
    OPEN_W,
    Math.max(240, room.w / MIN_SCALE - labelW - (wide ? 48 : 24))
  );
  const sizes = groups.map(({ nodes: members, lead }, group) => {
    const open = expanded.has(lead.id);
    const named = open ? members : members.filter((node) => connects.has(node));
    return makeBox(
      graph,
      layout,
      group,
      inOrder(named),
      hub,
      open,
      Math.max(0, ...named.map((node) => iconsAt.get(node) ?? 0)),
      widestBox
    );
  });

  const fitOf = ({ w, h }: Placed) =>
    Math.min(room.w / w, room.h / h, MAX_SCALE);
  const options = [widestBox, ...LINE_WIDTHS].map((limit) =>
    placeBoxes(layout, sizes, limit, labelH, labelW)
  );
  const best = options.reduce((a, b) => (fitOf(b) > fitOf(a) * 1.02 ? b : a));
  // Too much for the pane: as wide as the pane, to be panned one way only.
  const placed = fitOf(best) >= MIN_SCALE ? best : options[0];
  const scale = Math.max(MIN_SCALE, fitOf(placed));
  const { boxes, bands, lineOf, lines } = placed;

  const litGroups = new Set(
    lit ? litNodes.map(({ group }) => group) : groups.keys()
  );

  // Where an icon may not go: boxes and the names of levels.
  const iconRoom = new Room();
  boxes.forEach((box) => iconRoom.take(box));
  const bandNames: string[] = [];
  const bandMarks = bands.map((band, row) => {
    const chosen =
      focus.type === 'level' &&
      rows[row].levels.some(({ level_id }) => level_id === focus.id);
    let y = band.labelY + 11;
    const texts = names[row].map(({ id, text, lines }) => {
      const active = focus.type === 'level' && id === focus.id;
      const label = textLines(
        lines,
        band.x + 12,
        y,
        LINE,
        `font-size="${TEXT}" font-weight="${active ? 700 : 600}" fill="${active ? palette.accent : palette.text}" stroke="${palette.surface}" stroke-width="4" stroke-linejoin="round" paint-order="stroke"`
      );
      iconRoom.take({
        x: band.x + 12,
        y: y - 11,
        w: widest(lines, TEXT * 1.08),
        h: lines.length * LINE,
      });
      y += lines.length * LINE + 4;
      return `<g${id && hasLevelButtons ? ` data-level="${escapeHtml(id)}" tabindex="0" role="button" aria-label="${escapeHtml(text)}"` : ''}>${label}</g>`;
    });
    bandNames.push(...texts);
    return `<rect x="${f(band.x)}" y="${f(band.y)}" width="${f(band.w)}" height="${f(band.h)}" rx="10" fill="${palette.surface}" fill-opacity="${chosen ? 0.95 : 0.55}" stroke="${chosen ? palette.accent : palette.text}" stroke-opacity="${chosen ? 0.9 : 0.1}" stroke-width="${chosen ? 2 : 1}"/>`;
  });

  const spotOf = (box: Box, chip: Chip): Rect => ({
    x: box.x + chip.x,
    y: box.y + chip.y,
    w: chip.w,
    h: chip.h,
  });
  const chipsOf = new Map<PlacedNode, Chip>();
  const counters = new Map<number, Chip>();
  boxes.forEach((box) =>
    box.chips.forEach((chip) => {
      if (chip.node) {
        chipsOf.set(chip.node, chip);
      } else {
        counters.set(box.group, chip);
      }
    })
  );
  const endOf = (node: PlacedNode): End => {
    const box = boxes.get(node.group)!;
    const chip = chipsOf.get(node) ?? counters.get(node.group) ?? null;
    return {
      box,
      chip: box.title.length ? chip : null,
      key: `${node.group} ${chip?.node?.id ?? ''}`,
    };
  };

  const icons: string[] = [];
  const iconOf = (links: readonly LayoutLink[]) => {
    const rows = links.map(({ connection: { row } }) => row);
    const { pathway_mode, is_mixed } = sharedMode(rows);
    return modeIcon(String(pathway_mode), links.length, is_mixed);
  };
  const drawIcons = (
    modes: readonly LayoutLink[][],
    at: { x: number; y: number }
  ) => {
    let { x } = at;
    for (const links of modes) {
      const count = links.length;
      icons.push(
        `<g ${pathwayAttributes(links)}><g transform="translate(${f(x + 9)} ${f(at.y + 9)})">${iconOf(links)}</g></g>`
      );
      x += iconW(count);
    }
  };
  const iconW = (count: number) =>
    2 + (pathwayWidth(count) * DIAGRAM_ICON_PX) / GRID;

  const passing = new Map<string, number>();
  const nthAt = (key: string) => {
    const nth = passing.get(key) ?? 0;
    passing.set(key, nth + 1);
    return nth;
  };

  /** The free place in a line of boxes that is nearest to `x`. */
  const gapNear = (line: number, x: number): number => {
    const row = lines[line].boxes;
    const gaps = [
      row[0].x - BOX_GAP / 2,
      ...row.map((box) => box.x + box.w + BOX_GAP / 2),
    ].map((gap) => clamp(gap, labelW + 8, placed.w - 8));
    const gap = gaps.reduce((a, b) =>
      Math.abs(b - x) < Math.abs(a - x) ? b : a
    );
    return gap + beside(nthAt(`${line} ${gap}`), 3, 10);
  };

  /** From an end to the edge of its box, in the lanes that chips keep free. */
  const leave = (
    { box, chip, key }: End,
    up: boolean,
    towards: number
  ): At[] => {
    const edge = up ? box.y : box.y + box.h;
    if (!chip) {
      const inset = Math.min(16, box.w / 3);
      return [[clamp(towards, box.x + inset, box.x + box.w - inset), edge]];
    }
    const spot = spotOf(box, chip);
    const y = spot.y + spot.h / 2;
    const shift = beside(nthAt(`lane ${key}`), 3, 5);
    const lane = box.x + chip.lane + shift;
    const outer = box.x + box.w - 12 + shift;
    const from: At[] = [
      [spot.x + spot.w, y],
      [lane, y],
    ];
    if (up && outer - lane > 8) {
      const bus = box.y + box.bus;
      return [...from, [lane, bus], [outer, bus], [outer, edge]];
    }
    return [...from, [lane, edge]];
  };

  const routeOf = (a: End, b: End): Route => {
    const middle = ({ box }: End) => box.x + box.w / 2;
    const [la, lb] = [lineOf.get(a.box.group)!, lineOf.get(b.box.group)!];
    if (la === lb) {
      const [l, r] = a.box.x < b.box.x ? [a, b] : [b, a];
      const space = r.box.x - l.box.x - l.box.w;
      if (!l.chip && !r.chip && space <= BOX_GAP * 1.5) {
        const shift = beside(nthAt(`${l.key} ${r.key}`), 8, 16);
        const [x1, x2] = [l.box.x + l.box.w, r.box.x];
        const y1 = l.box.y + l.box.h / 2 + shift;
        const y2 = r.box.y + r.box.h / 2 + shift;
        const route = [
          [x1, y1],
          [x1 + space / 3, y1],
          [x2 - space / 3, y2],
          [x2, y2],
        ] as At[];
        const [p, q, s, e] = l === a ? route : route.reverse();
        return new Route(p).curve(q, s, e);
      }
      const from = leave(a, false, middle(b));
      const to = leave(b, false, middle(a));
      const low = lines[la].bottom + 22 + beside(nthAt(`under ${la}`), 5, 12);
      const [p, e] = [from.at(-1)!, to.at(-1)!];
      return new Route(from[0])
        .line(...from.slice(1))
        .curve([p[0], low], [e[0], low], e)
        .line(...to.reverse().slice(1));
    }
    const step = la < lb ? 1 : -1;
    const stops: number[] = [];
    let x = middle(a);
    for (let line = la + step; line !== lb; line += step) {
      const left = Math.abs(lb - line) + 1;
      x = gapNear(line, x + (middle(b) - x) / left);
      stops.push(x);
    }
    const from = leave(a, step < 0, stops[0] ?? middle(b));
    const to = leave(b, step > 0, stops.at(-1) ?? from.at(-1)![0]);
    const route = new Route(from[0]).line(...from.slice(1));
    stops.forEach((at, i) => {
      const { top, bottom } = lines[la + step * (i + 1)];
      const [near, far] =
        step > 0 ? [top - 3, bottom + 3] : [bottom + 3, top - 3];
      route.drop([at, near]).line([at, far]);
    });
    return route.drop(to.at(-1)!).line(...to.reverse().slice(1));
  };

  const bundles = new Map<string, Bundle>();
  for (const link of links) {
    if (link.from.group === link.to.group) {
      continue;
    }
    const [from, to] = [endOf(link.from), endOf(link.to)];
    const [a, b] = from.key < to.key ? [from, to] : [to, from];
    const own = isLit(link);
    const key = `${own} ${a.key}\n${b.key}`;
    const bundle = bundles.get(key);
    if (bundle) {
      bundle.links.push(link);
    } else {
      bundles.set(key, { a, b, lit: own, links: [link] });
    }
  }

  const catcher = (d: string) =>
    `<path d="${d}" stroke="#000" stroke-opacity="0" stroke-width="${HIT_PX}"/>`;

  const drawBundle = ({ a, b, lit: own, links: joined }: Bundle): string => {
    const byMode = new Map<string, LayoutLink[]>();
    for (const link of joined) {
      const same = byMode.get(link.mode);
      if (same) {
        same.push(link);
      } else {
        byMode.set(link.mode, [link]);
      }
    }
    const modes = [...byMode.values()].sort((x, y) => y.length - x.length);
    const [[link]] = modes;
    const route = routeOf(a, b);
    const shown = !lit || own;
    if (shown) {
      const placesFor = (w: number) =>
        [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map((share) => {
          const { x, y } = route.point(share);
          return { x: x - w / 2, y: y - 9, w, h: 18 };
        });
      const w = modes.reduce((sum, mode) => sum + iconW(mode.length), 0);
      const place = iconRoom.claim(placesFor(w));
      if (place || modes.length === 1) {
        drawIcons(modes, place ?? placesFor(w)[0]);
      } else {
        // Their number takes less room than an icon for each mode.
        const places = placesFor(iconW(joined.length));
        drawIcons([joined], iconRoom.claim(places) ?? places[0]);
      }
    }
    const focused = joined.some(
      ({ connection: { row } }) => row.pathway_id === focusPathway
    );
    const startsAtA = (one: LayoutLink) => endOf(one.from).key === a.key;
    const forward = joined.every(
      (one) => isOneWay(one.connection) && startsAtA(one)
    );
    const back = joined.every(
      (one) => isOneWay(one.connection) && !startsAtA(one)
    );
    const at = route.point(back ? 0.12 : 0.88);
    const arrow =
      shown && (forward || back)
        ? `<g transform="translate(${f(at.x)} ${f(at.y)}) rotate(${f(at.angle + (back ? 180 : 0))})">${pathwayArrow(link.mode)}</g>`
        : '';
    return (
      `<g fill="none" stroke-linejoin="round"${shown ? '' : ` opacity="${FADED}"`} ${pathwayAttributes(joined)}>` +
      pathwayLine(link.mode, `d="${route.d}"`, focused, palette) +
      `${catcher(route.d)}${arrow}</g>`
    );
  };

  /** Along the lane left of a column, from the hub above it. */
  const drawInside = (link: LayoutLink): string => {
    const { from, to, mode, connection } = link;
    const other = from === hub ? to : from;
    const box = boxes.get(other.group)!;
    const [start, chip] = [chipsOf.get(hub!)!, chipsOf.get(other)!];
    const [a, b] = [spotOf(box, start), spotOf(box, chip)];
    const count = iconsAt.get(other) ?? 0;
    const nth = mode === WALKWAY ? 0 : nthAt(`icon ${other.id}`);
    const lane = b.x - LEFT_LANE - count * ICON + 5;
    const y =
      b.y + b.h / 2 + beside(nthAt(`inside ${other.id}`), 4, b.h / 2 - 5);
    const bus = box.y + box.bus;
    const out = a.x + 14;
    const d = `M${f(out)} ${f(a.y + a.h)}V${f(bus)}H${f(lane)}V${f(y)}H${f(b.x)}`;
    const focused = connection.row.pathway_id === focusPathway;
    if (mode !== WALKWAY || focused) {
      drawIcons([[link]], {
        x: lane + 2 + nth * ICON - (mode === WALKWAY ? 10 : 0),
        y: y - 9,
      });
    }
    const arrow = isOneWay(connection)
      ? `<g transform="translate(${f(b.x - 6)} ${f(y)})${to === other ? '' : ' rotate(180)'}">${pathwayArrow(mode)}</g>`
      : '';
    return (
      `<g fill="none" stroke-linejoin="round" ${pathwayAttributes([link])}>` +
      `${pathwayLine(mode, `d="${d}"`, focused, palette)}${catcher(d)}${arrow}</g>`
    );
  };

  const drawChip = (box: Box, chip: Chip): string => {
    const { node, lines } = chip;
    const at = spotOf(box, chip);
    const shape = (fill: string, edge: string, opacity: number, dash = '') =>
      `<rect x="${f(at.x)}" y="${f(at.y)}" width="${f(at.w)}" height="${f(at.h)}" rx="11" fill="${fill}" stroke="${edge}" stroke-opacity="${opacity}"${dash}/>`;
    const text = (x: number, color: string, weight: number) =>
      textLines(
        lines,
        at.x + x,
        at.y + CHIP_PAD + 11,
        LINE,
        `font-size="${TEXT}" font-weight="${weight}" fill="${color}"`
      );
    if (!node) {
      const { lead } = groups[box.group];
      return `<g data-box="${escapeHtml(lead.id)}" tabindex="0" role="button" aria-label="${escapeHtml(`${lines.join(' ')}: ${box.title.join(' ')}`)}">${shape(palette.ground, palette.accent, 0.9, ' stroke-dasharray="4 3"')}${text(14, palette.accent, 700)}</g>`;
    }
    const focused = node === focusNode;
    const faint = lit && !lit.nodes.has(node.id);
    return (
      `<g ${nodeAttributes(graph, node)}>` +
      shape(
        focused ? palette.accent : palette.surface,
        focused ? palette.accent : palette.text,
        focused ? 1 : 0.3
      ) +
      `<g${faint ? ` opacity="${FADED}"` : ''}><g transform="translate(${f(at.x + 12)} ${f(at.y + CHIP_PAD + 7)})">${nodeChipMark(locationType(node), node.stop === graph.station ? ring : [])}</g>` +
      `${text(CHIP_LEAD, focused ? palette.onAccent : palette.text, focused ? 700 : 500)}</g></g>`
    );
  };

  const drawShell = (box: Box): string => {
    const { nodes: members, lead } = groups[box.group];
    const active = litGroups.has(box.group);
    const open = expanded.has(lead.id);
    const count = nodeCount(members.length);
    const [x, y] = [box.x + PAD + 16, box.y + PAD + 11];
    const label = `${stopName(graph, lead.stop)}, ${count}`;
    return (
      `<g ${thingAttributes(thing('box', lead.id, [stopName(graph, lead.stop), count]))} tabindex="0" role="button" aria-expanded="${open}" aria-label="${escapeHtml(label)}">` +
      `<rect x="${f(box.x)}" y="${f(box.y)}" width="${f(box.w)}" height="${f(box.h)}" rx="8" fill="${palette.ground}" stroke="${palette.text}" stroke-opacity="${active && lit ? 0.6 : 0.25}" stroke-width="1.2"/>` +
      `<path transform="translate(${f(box.x + PAD + 5)} ${f(y - 4)})${open ? ' rotate(90)' : ''}" d="M-2.5 -4.5 2.5 0 -2.5 4.5" fill="none" stroke="${palette.text}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<g opacity="${active ? 1 : 0.6}">${textLines(box.title, x, y, LINE, `font-size="${TITLE}" font-weight="600" fill="${palette.text}"`)}` +
      `${textLines([count], x, y + box.title.length * LINE, LINE, `font-size="${TEXT}" fill="${palette.text}" fill-opacity="0.75"`)}</g></g>`
    );
  };

  // The focus takes the lanes and the gaps first, and is drawn last.
  const drawn = [...bundles.values()]
    .sort((x, y) => Number(y.lit) - Number(x.lit))
    .map((bundle) => ({ bundle, markup: drawBundle(bundle) }));
  const ownLinks = drawn.filter(({ bundle }) => bundle.lit && opens);
  const otherLinks = drawn.filter(({ bundle }) => !(bundle.lit && opens));
  const all = [...boxes.values()];
  const shells = all.filter((box) => box.title.length).map(drawShell);
  const contents = all.flatMap((box) =>
    box.chips.map((chip) => drawChip(box, chip))
  );
  const insideLinks = ownInside.map(drawInside);

  const x = Math.max(MARGIN, MARGIN + (room.w - placed.w * scale) / 2);
  const y = Math.max(top, top + (room.h - placed.h * scale) / 2);
  const onPane = (rect: Rect): Rect => ({
    x: x + rect.x * scale,
    y: y + rect.y * scale,
    w: rect.w * scale,
    h: rect.h * scale,
  });
  const cornersOf = (rect: Rect) => [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.w, y: rect.y + rect.h },
  ];
  const focusBox = litNodes.length
    ? around(
        opens
          ? litNodes.flatMap((node) =>
              cornersOf(spotOf(boxes.get(node.group)!, chipsOf.get(node)!))
            )
          : [...litGroups].flatMap((group) => cornersOf(boxes.get(group)!))
      )
    : null;
  const chiefSpot =
    chief && spotOf(boxes.get(chief.group)!, chipsOf.get(chief)!);
  return {
    markup:
      `<g transform="translate(${f(x)} ${f(y)}) scale(${Math.round(scale * 1000) / 1000})">` +
      [
        ...bandMarks,
        ...shells,
        ...otherLinks.map(({ markup }) => markup),
        ...bandNames,
        ...ownLinks.map(({ markup }) => markup),
        ...insideLinks,
        ...contents,
        ...icons,
      ].join('') +
      '</g>',
    scale,
    bounds: onPane({ x: 0, y: 0, w: placed.w, h: placed.h }),
    focus: focusBox && onPane(focusBox),
    anchor: chiefSpot && onPane(chiefSpot),
    boxes: new Map(all.map((box) => [groups[box.group].lead.id, onPane(box)])),
  };
}
