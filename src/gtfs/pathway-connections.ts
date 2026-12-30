/**
 * Which rows of `pathways.txt` are one way through a station, and which ways are
 * one line in a drawing. A feed often writes a way once per direction, and those
 * two rows are one connection wherever pathways are drawn, counted or listed.
 * Escalators and moving sidewalks run one way each, so there two opposite rows
 * are two machines.
 */

import { modeMark } from '../marks/glyphs';

/** The pathways.txt columns that decide it. */
export interface ConnectedRow {
  pathway_id?: unknown;
  from_stop_id?: unknown;
  to_stop_id?: unknown;
  pathway_mode?: unknown;
  is_bidirectional?: unknown;
}

export interface PathwayConnection<T> {
  /** Of two rows the one whose id comes first. */
  row: T;
  /** The row back, when each direction is published on its own. */
  back: T | null;
}

/** From this many connections between two places on, they share one line. */
const SHARED_LINE_MIN = 3;

const MOVING_SIDEWALK = 3;
const ESCALATOR = 4;

const text = (value: unknown): string => String(value ?? '');

/** An absent or unknown mode counts as a walkway, as it is drawn. */
export const modeOf = ({ pathway_mode }: ConnectedRow): number =>
  Number(pathway_mode) || 1;

function canHaveWayBack(row: ConnectedRow): boolean {
  return (
    ![MOVING_SIDEWALK, ESCALATOR].includes(modeOf(row)) &&
    text(row.is_bidirectional) !== '1' &&
    text(row.from_stop_id) !== text(row.to_stop_id)
  );
}

/**
 * Every row in one connection, in the order that `rows` has their first rows.
 * Which rows are joined does not depend on that order.
 */
export function pathwayConnections<T extends ConnectedRow>(
  rows: readonly T[]
): PathwayConnection<T>[] {
  const sorted = rows
    .map((row, index) => ({ row, index, id: text(row.pathway_id) }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.index - b.index));
  const waiting = new Map<string, PathwayConnection<T>[]>();
  const found: { index: number; connection: PathwayConnection<T> }[] = [];
  for (const { row, index } of sorted) {
    const pairable = canHaveWayBack(row);
    const key = (from: unknown, to: unknown) =>
      JSON.stringify([modeOf(row), text(from), text(to)]);
    const first = pairable
      ? waiting.get(key(row.to_stop_id, row.from_stop_id))?.shift()
      : undefined;
    if (first) {
      first.back = row;
      continue;
    }
    const connection: PathwayConnection<T> = { row, back: null };
    found.push({ index, connection });
    if (pairable) {
      const own = key(row.from_stop_id, row.to_stop_id);
      waiting.set(own, [...(waiting.get(own) ?? []), connection]);
    }
  }
  return found
    .sort((a, b) => a.index - b.index)
    .map(({ connection }) => connection);
}

/**
 * The lines that the connections between the same two places are drawn as: one,
 * two side by side, or one for all of them with their number.
 */
export const drawnLines = <T>(connections: readonly T[]): T[][] =>
  connections.length >= SHARED_LINE_MIN
    ? [[...connections]]
    : connections.map((connection) => [connection]);

/** The rows of a line, the way back of each connection included. */
export const rowsOfLine = <T>(line: readonly PathwayConnection<T>[]): T[] =>
  line.flatMap(({ row, back }) => (back ? [row, back] : [row]));

/** The ids of rows as every drawing reports them: sorted, without empty ones. */
export const pathwayIds = (rows: readonly ConnectedRow[]): string[] =>
  rows
    .map(({ pathway_id }) => text(pathway_id))
    .filter(Boolean)
    .sort();

/** Whether it can be walked from its first row's start to its end alone. */
export const isOneWay = ({
  row,
  back,
}: PathwayConnection<ConnectedRow>): boolean =>
  !back && text(row.is_bidirectional) !== '1';

/**
 * The mode that a line of all `rows` is drawn as: theirs, or one of the category
 * they share, or a walkway.
 */
export function sharedMode(rows: readonly ConnectedRow[]): {
  pathway_mode: number;
  is_mixed: boolean;
} {
  const modes = [...new Set(rows.map(modeOf))].sort((a, b) => a - b);
  const categories = new Set(modes.map((mode) => modeMark(mode).category));
  return {
    pathway_mode: categories.size === 1 ? modes[0] : 1,
    is_mixed: modes.length > 1,
  };
}

/** The other row of the connection that this pathway is in, if it has one. */
export function oppositePathway<T extends ConnectedRow>(
  rows: readonly T[],
  pathway_id: string
): T | null {
  const isIt = (row: T | null) => row !== null && row.pathway_id === pathway_id;
  const own = rows.find(isIt);
  if (!own) {
    return null;
  }
  const ends = [text(own.from_stop_id), text(own.to_stop_id)];
  const beside = rows.filter(
    (row) =>
      ends.includes(text(row.from_stop_id)) &&
      ends.includes(text(row.to_stop_id))
  );
  const connection = pathwayConnections(beside).find(
    ({ row, back }) => isIt(row) || isIt(back)
  );
  return (isIt(connection!.row) ? connection!.back : connection!.row) ?? null;
}
