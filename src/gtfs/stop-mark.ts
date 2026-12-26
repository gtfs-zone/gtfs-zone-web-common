/**
 * The mark of a single stop: its icon in a list, and which mark the map draws
 * and how large, for whoever draws or hits one without `StopMarkerLayers`.
 */

import type { NodeRole } from '../marks/glyphs';
import { stopIcon } from '../marks/svg';
import {
  INSIDE_PX,
  INTERCHANGE_PX,
  NODE,
  STOP_SHARE,
  atZoom,
} from '../marks/tokens';
import { hasValidCoords } from './stop-coords';
import { STOP_KIND, type StopKind } from './stop-markers';

/** Less than this and the colour inside a mark cannot be told. */
const MARK_MIN_PX = 14;

/** A feed has far more stops than kinds of them. */
const icons = new Map<string, string>();

/** The icon of a row of `stops.txt`. */
export function stopRowIcon(row: Readonly<Record<string, unknown>>): string {
  const type = String(row.location_type || '0');
  const located = hasValidCoords(row);
  const key = `${type}|${located}`;
  let icon = icons.get(key);
  if (icon === undefined) {
    icon = stopIcon(type, { located });
    icons.set(key, icon);
  }
  return icon;
}

export function stopRole(kind: StopKind): NodeRole {
  switch (kind) {
    case STOP_KIND.station:
    case STOP_KIND.interchange:
      return 'station';
    case STOP_KIND.entrance:
      return 'entrance';
    case STOP_KIND.node:
      return 'node';
    case STOP_KIND.boardingArea:
      return 'boarding';
    default:
      return 'stop';
  }
}

/**
 * Diameter in px across the edge. A station is as large as an interchange, so
 * that its mark covers what the map draws whichever of the two it is.
 */
export function stopMarkPx(kind: StopKind, zoom: number): number {
  const across = atZoom(INTERCHANGE_PX, zoom) * (NODE.edge / NODE.outline);
  const size = {
    stop: across * STOP_SHARE,
    station: across,
    entrance: atZoom(INSIDE_PX.entrance, zoom),
    node: atZoom(INSIDE_PX.node, zoom),
    boarding: atZoom(INSIDE_PX.platform, zoom),
    unlocated: atZoom(INSIDE_PX.platform, zoom),
  }[stopRole(kind)];
  return Math.max(
    MARK_MIN_PX,
    kind === STOP_KIND.platform ? atZoom(INSIDE_PX.platform, zoom) : size
  );
}
