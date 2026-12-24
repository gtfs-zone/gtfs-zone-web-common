/** Words for what is in a station, in the page's language. */

import { formatNumber } from '../../i18n/fmt';
import { t } from '../../i18n/messages';
import { stopTypeLabel } from '../../ui/breadcrumb-trail';
import type { DiagramKind } from './diagram-layout';
import type { StationGraph } from './station-graph';
import type { LevelRow, StopRow } from './station-rows';
import type { ShapeKind, StationShape } from './station-shapes';

export const diagramName = (kind: DiagramKind): string => t(`diagram.${kind}`);

export const nodeCount = (count: number): string =>
  t('diagram.nodes', { count });

/** For what has no level, or one that the station lacks. */
export const noLevelName = (): string => t('diagram.noLevel');

export const shapeKindName = (kind: ShapeKind): string => t(`shape.${kind}`);

export function modeName(mode = ''): string {
  switch (mode) {
    case '1':
    case '2':
    case '3':
    case '4':
    case '5':
    case '6':
    case '7':
      return t(`pathwayMode.${mode}`);
    case '':
      return t('pathwayMode.none');
    default:
      return t('pathwayMode.other', { mode });
  }
}

export function stopType(stop: StopRow): string {
  const type = Number(stop.location_type || 0);
  return type === 0 ? t('diagram.platform') : stopTypeLabel(type);
}

/**
 * Feeds often give every stop the station's name, so a name that says no more
 * than that gives way to the next column that does.
 */
export function stopName(graph: StationGraph, stop: StopRow): string {
  const { stop_name: name, stop_desc, platform_name, stop_id } = stop;
  const own = name === graph.station.stop_name ? '' : name;
  return own || stop_desc || platform_name || stop_id || '';
}

function levelIndex({ level_index: index = '' }: LevelRow): string {
  const value = Number(index);
  return index.trim() !== '' && Number.isFinite(value)
    ? formatNumber(value)
    : index;
}

export function levelName(level: LevelRow): string {
  const index = levelIndex(level);
  const name = level.level_name || level.level_id || '';
  return index ? `${index}: ${name}` : name;
}

/** The level of a stop, by id when the station has no such level; or null. */
export function stopLevel(
  graph: StationGraph,
  stop: StopRow | null
): string | null {
  const id = stop?.level_id;
  if (!id) {
    return null;
  }
  const level = graph.levels.get(id);
  return level ? levelName(level) : id;
}

/** An OSM shape's name, else its kind with its reference, else its kind. */
export function shapeName({ kind, tags }: StationShape): string {
  const { name, ref, local_ref } = tags;
  const type = shapeKindName(kind);
  const reference = ref || local_ref;
  return name || (reference ? `${type} ${reference}` : type);
}

/** The levels in OSM's own numbers. */
export function shapeLevels({ osmLevels: levels }: StationShape): string {
  return levels.length
    ? t('shape.levels', {
        levels: [...levels]
          .sort((a, b) => a - b)
          .map((level) => formatNumber(level))
          .join(', '),
      })
    : t('shape.noLevel');
}

/** Floors in OSM's own numbers. */
export const floorMark = (floors: readonly number[]): string =>
  t('shape.osmFloors', {
    floors: floors.map((floor) => formatNumber(floor)).join(', '),
  });

/** What it is besides its name. */
export function shapeAbout(shape: StationShape): string {
  const type = shape.tags.name ? shapeKindName(shape.kind) : '';
  return [type, shapeLevels(shape)].filter(Boolean).join(' · ');
}

/** Lines of text beside the pointer. */
export const shapeTip = (shape: StationShape): string[] => [
  shapeName(shape),
  shapeAbout(shape),
];
