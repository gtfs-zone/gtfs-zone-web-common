/**
 * Names in a drawing. The end of a name often tells it from its neighbour, so
 * a name wraps; what has no room at all loses its middle. No DOM.
 */

/** Without a DOM to measure in: close enough to keep labels apart. */
export function textWidth(text: string, size: number): number {
  let width = 0;
  for (const letter of text) {
    // Han, kana, hangul and full width letters are as wide as they are high.
    width += letter >= '\u2e80' ? 1 : /[\p{Lu}_%@&]/u.test(letter) ? 0.72 : 0.6;
  }
  return width * size;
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

/** At most `length` letters, of which the middle gives way and never the end. */
export function shortenMiddle(text: string, length: number): string {
  const letters = [...text];
  if (letters.length <= length) {
    return text;
  }
  const kept = Math.max(2, length - 1);
  const end = Math.ceil(kept / 2);
  const start = letters.slice(0, kept - end).join('');
  return `${start.trimEnd()}\u2026${letters.slice(-end).join('').trimStart()}`;
}
