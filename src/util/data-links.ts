/**
 * Links to the data index on gtfs.zone, for the shell, the load modal and the
 * apps. The pages pick the reader's language themselves, so the URLs carry
 * none.
 */

/** The index of every published dataset. */
export const DATA_INDEX_URL = 'https://gtfs.zone/data/';

export type DatasetId =
  'feed-catalog' | 'timetables' | 'route-lines' | 'rt-archive' | 'feed-crimes';

/** The page of one dataset. */
export function datasetUrl(id: DatasetId): string {
  return `${DATA_INDEX_URL}${id}/`;
}

/** The page listing every dataset's files for one feed, by its catalog id. */
export function feedDataUrl(feedId: string): string {
  return `${DATA_INDEX_URL}feed/?id=${encodeURIComponent(feedId)}`;
}
