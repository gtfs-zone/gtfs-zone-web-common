/**
 * How pathway modes are drawn. Labels are each app's own copy.
 *
 * Hue encodes the category (what kind of transition it is) rather than the
 * exact mode. The exact mode is carried by the icon drawn at the center of each
 * line, which is why seven competing hues are not needed.
 */

export type PathwayCategory = 'horizontal' | 'vertical' | 'access';

export interface PathwayCategoryStyle {
  /** Of the line and of the disc behind its icon. */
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
  horizontal: { color: '#94a3b8' },
  vertical: { color: '#5eaea8' },
  access: { color: '#d6a15c' },
};

export interface PathwayModeStyle {
  category: PathwayCategory;
  /** Image name registered by `ensureMapIcons` in `icons.ts`. */
  icon: string;
}

/** The glyph on that disc, and the ring around it. */
export const PATHWAY_ICON_INK = '#0f172a';

/** Keyed by `pathway_mode`. */
export const PATHWAY_MODE_STYLES: Record<number, PathwayModeStyle> = {
  1: { category: 'horizontal', icon: 'pathway-walk' },
  2: { category: 'vertical', icon: 'pathway-stairs' },
  3: { category: 'horizontal', icon: 'pathway-sidewalk' },
  4: { category: 'vertical', icon: 'pathway-escalator' },
  5: { category: 'vertical', icon: 'pathway-elevator' },
  6: { category: 'access', icon: 'pathway-gate' },
  7: { category: 'access', icon: 'pathway-exit' },
};

export function modesInCategory(category: PathwayCategory): number[] {
  return Object.keys(PATHWAY_MODE_STYLES)
    .map(Number)
    .filter((mode) => PATHWAY_MODE_STYLES[mode].category === category);
}
