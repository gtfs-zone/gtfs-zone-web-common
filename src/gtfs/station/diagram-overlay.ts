/**
 * What a host marks over the layers, in colours that mean something to it: the
 * same marks as those of its own layers over the map. No DOM.
 */

import { casingFor } from '../../marks/contrast';
import type { DiffState } from '../../marks/glyphs';
import {
  CASING_PX,
  DIAGRAM_ICON_PX,
  FADED,
  GROUNDS,
  HIT_PX,
  OVERLAY,
  STACK_AWAY,
} from '../../marks/tokens';
import type { Piece } from './diagram-camera';
import { isInBox, isOnLine } from './diagram-hit';
import type { PlacedNode, Point } from './diagram-layout';
import type { DrawnLine } from './diagram-lines';
import type { Sight } from './diagram-look';
import {
  filledMark,
  frameMark,
  iconMark,
  iconWidth,
  labelMark,
  signMark,
  stackMark,
} from './diagram-marks';
import { spotPixels, type SpotOffset } from './places';
import type { Mark, Pen } from './diagram-pen';
import { around, boxAround, Room } from './diagram-svg';
import { thing, type Thing } from './diagram-thing';
import type { Way } from './diagram-way';
import type { LevelRow, StopRow } from './station-rows';
import type { StationTarget } from './station-views';

interface OverlayMark {
  /** `#rrggbb`. */
  color: string;
  sign: DiffState;
  /** Of little weight: thin, and hollow. */
  isSlight?: boolean;
  /** Not part of what is open. */
  isFaded?: boolean;
  /** Named beside its mark. */
  label?: string;
  /** What a click on it means. */
  targets: readonly StationTarget[];
}

export interface OverlayStop extends OverlayMark {
  stop_id: string;
  /** Set for the place that a stop left: the `stop_id` where it is now. */
  movedTo?: string;
}

export interface OverlayLine
  extends OverlayMark, Pick<DrawnLine, 'mode' | 'isMixed' | 'nth' | 'of'> {
  from_stop_id: string;
  to_stop_id: string;
  count: number;
  /** Where a pathway was that is elsewhere now. */
  isOld?: boolean;
}

/** The icon of pathways that start and end at one place. */
export interface OverlaySpot extends OverlayMark {
  /** One of the stops at its place. */
  stop_id: string;
  mode: string;
  count: number;
  offset: SpotOffset;
}

export interface OverlayStack extends OverlayMark {
  /** One of the stops at its place. */
  stop_id: string;
  hasStation: boolean;
  count: number;
}

export interface DiagramOverlay {
  /**
   * Places that the station's rows do not have, as rows with ids of their own.
   * They get a plate where none of the station's has their `level_index`.
   */
  extra: { stops: readonly StopRow[]; levels: readonly LevelRow[] };
  stops: readonly OverlayStop[];
  lines: readonly OverlayLine[];
  spots: readonly OverlaySpot[];
  stacks: readonly OverlayStack[];
}

/** The drawing that the overlay goes over. */
export interface OverlayGround {
  width: number;
  height: number;
  /** What it was made for, by which icons and labels get room. */
  seen: Sight;
  nodeOf: (stop_id: string) => PlacedNode | undefined;
  pointIn: (node: PlacedNode, seen: Sight) => Point;
  wayOf: (
    from: PlacedNode,
    to: PlacedNode,
    line: Pick<DrawnLine, 'nth' | 'of'>
  ) => Way;
}

/** Between the icon of a pathway and its label below it. */
const LABEL_AWAY = 7;

const thingOf = (kind: string, { targets }: OverlayMark): Thing =>
  thing(
    'mark',
    [
      kind,
      ...targets.map(({ table, key, removed }) => [table, key, !!removed]),
    ].join(),
    [],
    targets
  );

const moved = ({ x, y }: Point, dx: number, dy: number): Point => ({
  x: x + dx,
  y: y + dy,
});

/** A mark that a point of the drawing carries. */
function markPiece(
  mark: Mark,
  own: Thing,
  alpha: number,
  at: (seen: Sight) => Point,
  least = HIT_PX
): Piece {
  const { height, gridWidth = 1, gridHeight = 1 } = mark;
  const width = (height * gridWidth) / gridHeight;
  const box = (seen: Sight) =>
    boxAround(at(seen), Math.max(width, least), Math.max(height, least));
  return {
    thing: own,
    paint: (pen, seen) => pen.mark(mark, at(seen), alpha),
    holds: (point, seen) => isInBox(box(seen), point),
    box,
  };
}

export function overlayPieces(
  { stops, lines, spots, stacks }: DiagramOverlay,
  { width, height, seen: made, nodeOf, pointIn, wayOf }: OverlayGround
): Piece[] {
  const nothing = thing(null, '');
  const alphaOf = ({ isFaded }: OverlayMark) => (isFaded ? FADED : 1);
  const pane = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ].map(([x, y]) => ({ x, y }));
  const veil: Piece = {
    thing: nothing,
    paint: (pen) =>
      pen.area([pane], {
        color: GROUNDS[pen.inks.theme].halo,
        alpha: OVERLAY.veil,
      }),
  };
  const dashed = (pen: Pen, line: Point[], mark: OverlayMark, wide: number) => {
    const alpha = alphaOf(mark);
    const casing = casingFor(mark.color, pen.inks.theme);
    pen.line([line], { color: casing, width: wide + CASING_PX, alpha });
    const dash = [OVERLAY.dash * wide, OVERLAY.dash * wide];
    pen.line([line], { color: mark.color, width: wide, dash, alpha });
  };
  const room = new Room();
  const labels: Piece[] = [];
  const name = (mark: OverlayMark, at: (seen: Sight) => Point, away = 0) => {
    if (!mark.label) {
      return;
    }
    const label = labelMark(mark.label, mark.sign, mark.color);
    const { gridWidth: wide = 0, height: high } = label;
    const middle = (seen: Sight) =>
      away ? moved(at(seen), away + wide / 2, 0) : at(seen);
    if (room.claim([boxAround(middle(made), wide + 8, high + 8)])) {
      labels.push({
        thing: nothing,
        paint: (pen, seen) => pen.mark(label, middle(seen), alphaOf(mark)),
      });
    }
  };

  /** Those of stops get room first. */
  const lineNames: Array<() => void> = [];
  const old: Piece[] = [];
  const current: Piece[] = [];
  const icons: Piece[] = [];
  const signs: Piece[] = [];
  for (const line of lines) {
    const [from, to] = [nodeOf(line.from_stop_id), nodeOf(line.to_stop_id)];
    if (!from || !to) {
      continue;
    }
    const way = wayOf(from, to, line);
    const own = thingOf('line', line);
    const alpha = alphaOf(line);
    (line.isOld ? old : current).push({
      thing: own,
      paint(pen, seen) {
        const drawn = way.lineIn(seen);
        if (line.isOld) {
          dashed(pen, drawn, line, OVERLAY.oldLine);
          return;
        }
        pen.cased(drawn, {
          color: line.color,
          casing: casingFor(line.color, pen.inks.theme),
          width: line.isSlight ? OVERLAY.slightLine : OVERLAY.line,
          alpha,
        });
      },
      holds: (at, seen) => isOnLine(way.lineIn(seen), at, HIT_PX / 2),
      box: (seen) => around(way.lineIn(seen))!,
    });
    if (line.isOld) {
      continue;
    }
    const at = ({ frame, on }: Sight) => on(way.iconIn(frame));
    const wide = iconWidth(line.count);
    room.take(boxAround(at(made), wide, DIAGRAM_ICON_PX));
    const icon = iconMark(line.mode, line.count, line.isMixed);
    icons.push(markPiece(icon, own, alpha, at));
    const sign = signMark(line.sign, OVERLAY.lineSign);
    signs.push({
      thing: nothing,
      paint: (pen, seen) =>
        pen.mark(
          sign,
          moved(at(seen), OVERLAY.lineSignAway, -OVERLAY.lineSignAway),
          alpha
        ),
    });
    lineNames.push(() =>
      name(line, (seen) => moved(at(seen), 0, DIAGRAM_ICON_PX + LABEL_AWAY))
    );
  }

  const moves: Piece[] = [];
  const places: Piece[] = [];
  const stopSigns: Piece[] = [];
  for (const stop of stops) {
    const node = nodeOf(stop.stop_id);
    if (!node) {
      continue;
    }
    const isOld = stop.movedTo !== undefined;
    const alpha = alphaOf(stop);
    const mark = filledMark(node.stop, { ...stop, isOld });
    const at = (seen: Sight) => pointIn(node, seen);
    const now = isOld ? nodeOf(stop.movedTo!) : undefined;
    if (now) {
      moves.push({
        thing: nothing,
        paint: (pen, seen) =>
          dashed(pen, [at(seen), pointIn(now, seen)], stop, OVERLAY.move),
      });
    }
    const piece = markPiece(mark, thingOf('stop', stop), alpha, at);
    const radius = mark.height / 2;
    (isOld ? moves : places).push({
      ...piece,
      isStop: true,
      holds(point, seen) {
        const { x, y } = at(seen);
        const far = Math.hypot(point.x - x, point.y - y);
        return far <= radius + 1 || (far <= HIT_PX / 2 && 'near');
      },
    });
    if (!isOld) {
      const { share, more } = OVERLAY.stopSignAway;
      const away = mark.height * share + more;
      const sign = signMark(stop.sign, OVERLAY.stopSign);
      stopSigns.push({
        thing: nothing,
        paint: (pen, seen) =>
          pen.mark(sign, moved(at(seen), away, -away), alpha),
      });
      name(stop, at, mark.height * share + OVERLAY.stopSign + more);
    }
  }

  const spotIcons: Piece[] = [];
  const spotSigns: Piece[] = [];
  for (const spot of spots) {
    const node = nodeOf(spot.stop_id);
    if (!node) {
      continue;
    }
    const { mode, count, offset } = spot;
    const own = thingOf('spot', spot);
    const alpha = alphaOf(spot);
    const { x, y } = spotPixels(offset);
    const at = (seen: Sight) => moved(pointIn(node, seen), x, y);
    const wide = iconWidth(count);
    room.take(boxAround(at(made), wide, DIAGRAM_ICON_PX));
    for (const mark of [frameMark(count, spot), iconMark(mode, count, false)]) {
      const piece = markPiece(mark, own, alpha, at, 0);
      spotIcons.push({ ...piece, isOnStops: true });
    }
    const sign = signMark(spot.sign, OVERLAY.lineSign);
    const away = (wide - DIAGRAM_ICON_PX) / 2 + OVERLAY.lineSignAway;
    spotSigns.push({
      thing: nothing,
      paint: (pen, seen) =>
        pen.mark(sign, moved(at(seen), away, -OVERLAY.lineSignAway), alpha),
    });
    lineNames.push(() =>
      name(spot, (seen) => moved(at(seen), 0, DIAGRAM_ICON_PX + LABEL_AWAY))
    );
  }

  lineNames.forEach((place) => place());

  const numbers = stacks.flatMap((stack): Piece[] => {
    const node = nodeOf(stack.stop_id);
    if (!node) {
      return [];
    }
    const alpha = alphaOf(stack);
    const away = STACK_AWAY[stack.hasStation ? 'station' : 'stop'];
    const at = (seen: Sight) => moved(pointIn(node, seen), away, -away);
    const own = { ...thingOf('stack', stack), kind: 'stack' as const };
    const sign = signMark(stack.sign, OVERLAY.stopSign);
    const { x, y } = OVERLAY.stackSignAway;
    return [
      markPiece(stackMark(stack.count, stack.color), own, alpha, at),
      {
        thing: nothing,
        paint: (pen, seen) => pen.mark(sign, moved(at(seen), x, -y), alpha),
      },
    ];
  });

  return [
    veil,
    ...old,
    ...current,
    ...icons,
    ...signs,
    ...moves,
    ...places,
    ...spotIcons,
    ...labels,
    ...stopSigns,
    ...spotSigns,
    ...numbers,
  ];
}
