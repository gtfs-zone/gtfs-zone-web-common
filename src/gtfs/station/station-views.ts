/**
 * The views of an open station, as plain data: the map, the layers and the
 * graph, `view=` in the hash, and the rows that a click in any of them can mean.
 */

import type { DiagramKind } from './diagram-layout';

export const VIEW_KINDS = ['map', 'layers', 'graph'] as const;
export type ViewKind = 'map' | DiagramKind;

/** Absent for the map. */
const VIEW_PARAM = 'view';

export function viewInParams(params: URLSearchParams): ViewKind {
  const named = params.get(VIEW_PARAM);
  return VIEW_KINDS.find((kind) => kind === named) ?? 'map';
}

/** The params with `view` set or removed, the others kept. */
export function withViewParam(
  params: Readonly<Record<string, string>>,
  kind: ViewKind
): Record<string, string> {
  const next = { ...params };
  delete next[VIEW_PARAM];
  if (kind !== 'map') {
    next[VIEW_PARAM] = kind;
  }
  return next;
}

/** A row of a station that can be open. */
export interface StationObject {
  table: 'stops' | 'pathways';
  key: string;
}

/** A row that a click means. */
export interface StationTarget extends StationObject {
  /** Set by a host that also draws rows which are gone from the feed. */
  removed?: unknown;
}
