/** From the pane back to the world: what an edit by pointer needs. No DOM. */

import type { Orbit, Pose } from './diagram-camera';
import type { Point, StationLayout } from './diagram-layout';
import type { Look } from './diagram-look';
import { levelIndex } from './station-graph';
import type { LevelRow, Place } from './station-rows';

/** How the layers are looked at. */
export interface PlaceView {
  layout: Pick<StationLayout, 'toPlace'>;
  pose: Pose;
  look: Look;
  /** Null for the side that the layers start from. */
  orbit: Orbit | null;
}

/**
 * Where a level is under a point of the pane, also beyond the edge of its plate.
 *
 * @param at pixels from the upper left corner of the pane
 * @param level null for the plate of what has no known level
 * @returns null when the level has no plate, which takes a node on it, or when
 *   no stop of the station has a position
 */
export function placeAt(
  at: Point,
  level: LevelRow | null,
  { layout, pose, look, orbit }: PlaceView
): Place | null {
  const row = pose.levels.indexOf(level && levelIndex(level));
  if (row < 0 || !layout.toPlace) {
    return null;
  }
  const point = {
    x: (at.x - look.x) / look.zoom,
    y: (at.y - look.y) / look.zoom,
  };
  const frame = pose.seenFrom(orbit ?? pose.rest, look.zoom);
  return layout.toPlace(frame.spotAt(point, pose.heights[row]));
}
