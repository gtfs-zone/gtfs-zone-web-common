/**
 * What the drawings of a station are made from: its rows of stops.txt, levels.txt
 * and pathways.txt, as text. The host owns them; nothing here changes a row.
 */

/** A row by column name. A column can be missing. */
export type GtfsRow = Record<string, string>;
export type StopRow = GtfsRow & { stop_id: string };
export type LevelRow = GtfsRow & { level_id: string };
export type PathwayRow = GtfsRow & { from_stop_id: string; to_stop_id: string };

/** One station. Rows can be wrong or half finished in any way. */
export interface StationRows {
  station: StopRow;
  /** Everything in the station; its own row can be among them or not. */
  stops: readonly StopRow[];
  levels: readonly LevelRow[];
  pathways: readonly PathwayRow[];
}

export interface Place {
  lon: number;
  lat: number;
}
