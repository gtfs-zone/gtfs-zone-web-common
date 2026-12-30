/**
 * What stays at full strength while a stop or a pathway of a station is open:
 * itself and what it touches. All else fades, nodes and lines alike. The one
 * rule for the map and for both diagrams.
 */

/** A line: the pathways in it, and the stops they start and end at. */
export interface Way {
  stop_ids: readonly string[];
  pathway_ids: readonly string[];
}

export type OpenObject =
  { type: 'stop'; id: string } | { type: 'pathway'; id: string };

export interface Touched {
  stop_ids: ReadonlySet<string>;
  pathway_ids: ReadonlySet<string>;
}

/**
 * Null when nothing else would remain, and then nothing fades. The station as a
 * whole is not asked for: all of it belongs to it.
 *
 * @param ways what is drawn
 * @param kin the platform of a boarding area, and the boarding areas of a
 *   platform
 */
export function touchedBy(
  open: OpenObject,
  ways: Iterable<Way>,
  kin: (stop_id: string) => Iterable<string>
): Touched | null {
  const isStop = open.type === 'stop';
  const stop_ids = new Set(isStop ? [open.id, ...kin(open.id)] : []);
  const pathway_ids = new Set<string>();
  for (const way of ways) {
    if ((isStop ? way.stop_ids : way.pathway_ids).includes(open.id)) {
      way.stop_ids.forEach((id) => stop_ids.add(id));
      way.pathway_ids.forEach((id) => pathway_ids.add(id));
    }
  }
  return stop_ids.size > (isStop ? 1 : 0) ? { stop_ids, pathway_ids } : null;
}
