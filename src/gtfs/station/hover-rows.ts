/**
 * What is pointed at in the rows of a page, for the views of a station to mark
 * it, and the other way round.
 */

import type { StationFocus } from './spotlight';

export interface HoverRows {
  /** Selects the rows that stand for a stop or a pathway. */
  rows: string;
  /** What such a row stands for; null for one that only looks like it. */
  objectOf: (row: HTMLElement) => StationFocus | null;
}

const MARK = 'bg-base-200';

/** Tell `onPoint` which stop or pathway the pointer is on the row of. */
export function followRowHover(
  panel: HTMLElement,
  { rows, objectOf }: HoverRows,
  onPoint: (object: StationFocus | null) => void
): void {
  let last: HTMLElement | null = null;
  const point = (row: HTMLElement | null) => {
    if (row !== last) {
      last = row;
      onPoint(row && objectOf(row));
    }
  };
  panel.addEventListener('pointerover', (event) =>
    point((event.target as Element).closest<HTMLElement>(rows))
  );
  panel.addEventListener('pointerleave', () => point(null));
}

/** Mark the rows of what is pointed at in a view, by its GTFS ids. */
export function markRows(
  panel: HTMLElement,
  { rows, objectOf }: HoverRows,
  ids: Iterable<string>
): void {
  const marked = new Set(ids);
  for (const row of panel.querySelectorAll<HTMLElement>(rows)) {
    const object = objectOf(row);
    row.classList.toggle(
      MARK,
      object !== null && 'id' in object && marked.has(object.id)
    );
  }
}
