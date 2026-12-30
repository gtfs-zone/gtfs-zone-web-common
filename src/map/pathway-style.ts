/**
 * How pathway modes are drawn on a map. Labels are each app's own copy, colours
 * and glyphs are those of `marks/`.
 *
 * Hue encodes the category (what kind of transition it is) rather than the
 * exact mode. The exact mode is carried by the icon drawn at the center of each
 * line, which is why seven competing hues are not needed.
 */

import { casingFor } from '../marks/contrast';
import { MODE } from '../marks/glyphs';
import {
  CATEGORY_COLORS,
  INK,
  type MapGround,
  type PathwayCategory,
} from '../marks/tokens';

export type { PathwayCategory };

export interface PathwayCategoryStyle {
  /** Of the line and of the badge behind its icon. */
  color: string;
}

export const PATHWAY_CATEGORY_ORDER: PathwayCategory[] = [
  'horizontal',
  'vertical',
  'access',
];

export const PATHWAY_CATEGORY_STYLES: Record<
  PathwayCategory,
  PathwayCategoryStyle
> = {
  horizontal: { color: CATEGORY_COLORS.horizontal },
  vertical: { color: CATEGORY_COLORS.vertical },
  access: { color: CATEGORY_COLORS.access },
};

/** The casing of a pathway's line, at full opacity. */
export const pathwayCasing = (
  category: PathwayCategory,
  ground: MapGround
): string => casingFor(CATEGORY_COLORS[category], ground);

export interface PathwayModeStyle {
  category: PathwayCategory;
  /** Image name registered by `ensureMapIcons` in `icons.ts`. */
  icon: string;
}

/** The glyph on that badge, and the outline around it. */
export const PATHWAY_ICON_INK = INK;

/** Keyed by `pathway_mode`. */
export const PATHWAY_MODE_STYLES: Record<number, PathwayModeStyle> =
  Object.fromEntries(
    Object.entries(MODE).map(([mode, { category, glyph }]) => [
      mode,
      { category, icon: `pathway-${glyph}` },
    ])
  );

export function modesInCategory(category: PathwayCategory): number[] {
  return Object.keys(PATHWAY_MODE_STYLES)
    .map(Number)
    .filter((mode) => PATHWAY_MODE_STYLES[mode].category === category);
}

/** Where icons cover each other, a higher one is on top: gates are the fewest. */
export const pathwayIconRank = (mode: unknown): number =>
  PATHWAY_CATEGORY_ORDER.indexOf(
    (PATHWAY_MODE_STYLES[Number(mode)] ?? PATHWAY_MODE_STYLES[1]).category
  );
