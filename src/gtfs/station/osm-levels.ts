/**
 * The floors an OSM `level` or `repeat_on` value names, as
 * https://wiki.openstreetmap.org/wiki/Key:level defines them: numbers, `;`
 * between them and `-` for a range of whole floors. Anything else is not read.
 */

const NUMBER = /^-?\d{1,4}(?:\.\d{1,3})?$/;
const RANGE = /^(-?\d{1,4})-(-?\d{1,4})$/;
/**
 * More floors than any building has: a longer range is a typing error, or an
 * attempt to fill the memory.
 */
const LONGEST_RANGE = 300;

/** In ascending order; none when any part of the value is unclear. */
export function parseLevels(value: string): number[] {
  const levels = new Set<number>();
  for (const part of value.split(';')) {
    const text = part.replace(/^ +| +$/g, '');
    const range = RANGE.exec(text);
    if (NUMBER.test(text)) {
      // -0 and 0 are the same floor.
      levels.add(Number(text) + 0);
    } else if (range) {
      const [first, last] = [Number(range[1]), Number(range[2])];
      if (first >= last || last > first + LONGEST_RANGE) {
        return [];
      }
      for (let level = first; level <= last; level++) {
        levels.add(level + 0);
      }
    } else {
      return [];
    }
  }
  return [...levels].sort((a, b) => a - b);
}
