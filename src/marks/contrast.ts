/**
 * WCAG 2.2 contrast, and the two functions that move a colour we do not choose
 * (a feed's, the theme's) until it holds on a ground. Colours are `#rrggbb`.
 */

import { GROUNDS, type MapGround } from './tokens';

/** What a line or a mark needs against the map, and what text needs. */
export const MARK_CONTRAST = 3;
export const TEXT_CONTRAST = 4.5;

const CASING_SHADE = 0.55;
const STEP = 0.05;

export const isHexColor = (color: string): boolean =>
  /^#[0-9A-Fa-f]{6}$/.test(color);

const channels = (color: string): number[] => {
  const n = parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const toHex = (values: number[]): string =>
  `#${values.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Relative luminance. */
export function luminance(color: string): number {
  const [r, g, b] = channels(color).map((value) => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `color` over `under` at an opacity. */
export function blend(color: string, under: string, opacity: number): string {
  const below = channels(under);
  return toHex(
    channels(color).map((v, i) => v * opacity + below[i] * (1 - opacity))
  );
}

/**
 * The casing of a line: a darker shade of its colour where that is enough, else
 * moved until casing or core stands out from the ground, and the core from the
 * casing or the ground. One exists for every colour, since the ends of the
 * range are 9:1 apart.
 */
export function casingFor(core: string, ground: MapGround): string {
  const { ref, end } = GROUNDS[ground];
  if (!isHexColor(core)) {
    console.warn(`[contrast] Unrecognized color format: ${core}`);
    return end;
  }
  const holds = (casing: string) =>
    Math.max(contrastRatio(casing, ref), contrastRatio(core, ref)) >=
      MARK_CONTRAST &&
    Math.max(contrastRatio(core, casing), contrastRatio(core, ref)) >=
      MARK_CONTRAST;
  const shade = toHex(channels(core).map((v) => v * CASING_SHADE));
  if (holds(shade)) {
    return shade;
  }
  const from = ground === 'light' ? shade : core;
  for (let step = 1; step * STEP < 1; step++) {
    const casing = blend(end, from, step * STEP);
    if (contrastRatio(casing, ref) >= MARK_CONTRAST && holds(casing)) {
      return casing;
    }
  }
  return end;
}

/** A colour moved toward ink or paper until it holds on the ground by itself. */
export function onGround(
  color: string,
  ground: MapGround,
  least = MARK_CONTRAST
): string {
  const { ref, text } = GROUNDS[ground];
  if (!isHexColor(color)) {
    console.warn(`[contrast] Unrecognized color format: ${color}`);
    return text;
  }
  const end = ground === 'light' ? text : '#ffffff';
  for (let step = 0; step * STEP < 1; step++) {
    const moved = blend(end, color, step * STEP);
    if (contrastRatio(moved, ref) >= least) {
      return moved;
    }
  }
  return end;
}

/** Black or white, whichever has the higher ratio on `fill`. */
export const textOn = (fill: string): string =>
  contrastRatio(fill, '#000000') >= contrastRatio(fill, '#ffffff')
    ? '#000000'
    : '#ffffff';
