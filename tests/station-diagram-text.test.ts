/** No letter of a name is lost when it wraps. */

import { expect, test } from 'vitest';
import { textWidth, widest, wrapText } from '../src/gtfs/station/diagram-text';

const LONG =
  'Bottom of elevator between Government Center & North center platform and passageway to Copley & West to Top of elevator between Government Center & North center platform and passageway to Copley & West';
const squeezed = (text: string) => text.replace(/\s/g, '');

test.each([
  LONG,
  'CH-UCH:ESCN_01_TOP_WITHOUT_A_SINGLE_SPACE_IN_IT',
  '東京駅の中央通路北口改札から新幹線南のりかえ口まで',
  'Zug  mit   Lücken',
  'x',
  '',
])('wrapping keeps every letter and the width: %s', (text) => {
  const lines = wrapText(text, 120, 12);
  expect(squeezed(lines.join(''))).toBe(squeezed(text));
  expect(widest(lines, 12)).toBeLessThanOrEqual(120);
});

test('lines break at spaces when the words fit', () => {
  const width = textWidth('Top of stairs', 12);
  expect(wrapText('Top of stairs between platform', width, 12)).toEqual([
    'Top of stairs',
    'between',
    'platform',
  ]);
});

test('a no-break space keeps its words on one line', () => {
  expect(wrapText('Hall (OSM\u00a02)', 50, 10)).toEqual([
    'Hall',
    '(OSM\u00a02)',
  ]);
});
