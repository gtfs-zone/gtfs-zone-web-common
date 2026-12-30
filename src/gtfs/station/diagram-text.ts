/**
 * Names in a drawing. The end of a name often tells it from its neighbour, so
 * a name wraps and is never cut. No DOM.
 */

import { markFont } from '../../marks/canvas';

/** Without a DOM to measure in: close enough to keep labels apart. */
export function textWidth(text: string, size: number): number {
  let width = 0;
  for (const letter of text) {
    // Han, kana, hangul and full width letters are as wide as they are high.
    width += letter >= '\u2e80' ? 1 : /[\p{Lu}_%@&]/u.test(letter) ? 0.72 : 0.6;
  }
  return width * size;
}

let measuring: OffscreenCanvasRenderingContext2D | null | undefined;

/** The width of a text in a badge, as on the map; a guess without a canvas. */
export function badgeTextWidth(text: string, size: number): number {
  measuring ??=
    typeof OffscreenCanvas === 'undefined'
      ? null
      : new OffscreenCanvas(1, 1).getContext('2d');
  if (!measuring) {
    return textWidth(text, size);
  }
  measuring.font = markFont(size);
  return measuring.measureText(text).width;
}

/**
 * Lines no wider than `width`, broken at spaces but no-break ones, and anywhere in a word that
 * is longer than a line. Every letter of the text is in one of them.
 */
export function wrapText(text: string, width: number, size: number): string[] {
  const fits = (line: string) => textWidth(line, size) <= width;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/[^\S\u00a0]+/).filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word;
    if (fits(longer)) {
      line = longer;
      continue;
    }
    if (line) {
      lines.push(line);
    }
    line = '';
    for (const letter of word) {
      if (line && !fits(line + letter)) {
        lines.push(line);
        line = '';
      }
      line += letter;
    }
  }
  return line || !lines.length ? [...lines, line] : lines;
}

export const widest = (lines: readonly string[], size: number): number =>
  Math.max(...lines.map((line) => textWidth(line, size)));
