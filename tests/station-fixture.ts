/** The station that the tests in `station-*.test.ts` share, and a way to make others. */

import type {
  LevelRow,
  PathwayRow,
  StationRows,
  StopRow,
} from '../src/gtfs/station/station-rows';

/** Rows of a file from columns of text; the first line has the names. */
function rowsOf<R>(text: string): R[] {
  const [names, ...lines] = text
    .trim()
    .split('\n')
    .map((line) => line.split('|').map((cell) => cell.trim()));
  return lines.map(
    (cells) => Object.fromEntries(names.map((name, i) => [name, cells[i]])) as R
  );
}

/** A station whose own row is the first of the stops. */
export function stationOf({
  stops,
  levels = [],
  pathways = [],
}: {
  stops: readonly StopRow[];
  levels?: readonly LevelRow[];
  pathways?: readonly PathwayRow[];
}): StationRows {
  return { station: stops[0], stops, levels, pathways };
}

/** Four levels, the lowest reached by an elevator and an escalator. */
export const DEEP = stationOf({
  stops: rowsOf<StopRow>(`
    stop_id        | stop_name             | stop_lat | stop_lon | location_type | parent_station | level_id
    deep           | Deep Square           | 46.9460  | 7.4340   | 1             |                |
    deep-entrance  | Deep Square           | 46.9462  | 7.4341   | 2             | deep           | deep-0
    deep-hall      | Ticket hall           | 46.9461  | 7.4341   | 3             | deep           | deep-0
    deep-mezzanine | Mezzanine             | 46.9460  | 7.4340   | 3             | deep           | deep-1
    deep-passage   | Passage               | 46.9459  | 7.4339   | 3             | deep           | deep-1
    deep-red       | Deep Square Red Line  | 46.9460  | 7.4337   | 0             | deep           | deep-2
    deep-blue      | Deep Square Blue Line | 46.9458  | 7.4340   | 0             | deep           | deep-3`),
  levels: rowsOf<LevelRow>(`
    level_id | level_index | level_name
    deep-0   | 0           | Street
    deep-1   | -1          | Mezzanine
    deep-2   | -2          | Red Line
    deep-3   | -3.5        | Blue Line`),
  pathways: rowsOf<PathwayRow>(`
    pathway_id | from_stop_id   | to_stop_id     | pathway_mode | is_bidirectional
    deep-p1    | deep-entrance  | deep-hall      | 1            | 1
    deep-p2    | deep-hall      | deep-mezzanine | 4            | 1
    deep-p3    | deep-mezzanine | deep-passage   | 3            | 1
    deep-p4    | deep-mezzanine | deep-red       | 2            | 1
    deep-p5    | deep-passage   | deep-blue      | 4            | 0
    deep-p6    | deep-hall      | deep-blue      | 5            | 1`),
});
