// @vitest-environment happy-dom
/**
 * The pane holds how a station is looked at and the host holds the rest: other
 * rows of the same station leave the camera and the opened boxes alone, another
 * station starts anew, and a click only tells the host (README.md, Station
 * diagram).
 */

import { beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import {
  DiagramView,
  type DiagramContent,
} from '../src/gtfs/station/diagram-view';
import { CanvasPen } from '../src/gtfs/station/diagram-pen';
import type { StationFocus } from '../src/gtfs/station/spotlight';
import type { StationRows, StopRow } from '../src/gtfs/station/station-rows';
import { readShapes } from '../src/gtfs/station/station-shapes';
import {
  ARROW_AWAY,
  DIAGRAM_ICON_PX,
  GRID,
  PATHWAY_LINE,
} from '../src/marks/tokens';
import type { StationTarget } from '../src/gtfs/station/station-views';
import { DEEP } from './station-fixture';

const rowsOf = (table: StationTarget['table'], ...keys: string[]) =>
  keys.map((key) => ({ table, key }));

let root: HTMLElement;
let view: DiagramView;
const onSelect =
  vi.fn<(focus: StationFocus | null, targets: StationTarget[]) => void>();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout'] });
  // Without motion, a zoom is there in one frame.
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('Path2D', class {});
  HTMLCanvasElement.prototype.getContext = (() => context) as never;
  onSelect.mockReset();
  line = vi.spyOn(CanvasPen.prototype, 'line');
  for (const [name, size] of [
    ['clientWidth', 1000],
    ['clientHeight', 700],
  ] as const) {
    Object.defineProperty(Element.prototype, name, {
      configurable: true,
      get: () => size,
    });
  }
  root = document.createElement('div');
  document.body.replaceChildren(root);
  view = new DiagramView(root, { onSelect });
});

const show = (more: Partial<DiagramContent> = {}) => {
  view.show({
    kind: 'layers',
    rows: DEEP,
    focus: { type: 'station' },
    ...more,
  });
  vi.runAllTimers();
};
const press = (selector: string) => {
  root
    .querySelector(selector)!
    .dispatchEvent(new MouseEvent('click', { bubbles: true }));
  vi.runAllTimers();
};

/** Draws nothing: what is drawn is seen by what the pen is told. */
const context = new Proxy({ canvas: {} } as Record<string, unknown>, {
  get: (own, name: string) =>
    name === 'getTransform' ? () => ({ a: 1 }) : (own[name] ?? (() => {})),
});
let line: MockInstance<CanvasPen['line']>;
const HOVERED = PATHWAY_LINE.normal + PATHWAY_LINE.hovered;
/** Lines of pathways that are drawn as pointed at while something is done. */
const litBy = (act: () => void) => {
  line.mockClear();
  act();
  return line.mock.calls.flatMap(([[points], { width }]) =>
    width === HOVERED ? [points] : []
  );
};

/** Where a node of the layers is, from what the keyboard finds of it. */
function middleOf(id: string): { x: number; y: number } {
  const node = root.querySelector(`[data-node="${id}"]`)!;
  const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((name) =>
    Number(node.getAttribute(name))
  );
  return { x: x + w / 2, y: y + h / 2 };
}
/** The pane is at 0, 0. */
const send = (type: string, { x, y }: { x: number; y: number }, on = 'svg') =>
  root
    .querySelector(on === 'svg' ? 'svg[role="group"]' : on)!
    .dispatchEvent(
      new MouseEvent(type, { bubbles: true, detail: 1, clientX: x, clientY: y })
    );

/** The same rows as another object, or with a stop far outside. */
const edited = (...stops: StopRow[]): StationRows => ({
  ...DEEP,
  stops: [...DEEP.stops, ...stops],
});
const FAR = {
  stop_id: 'far',
  stop_lat: '46.9500',
  stop_lon: '7.4400',
  parent_station: 'deep',
  level_id: 'deep-0',
} as unknown as StopRow;

const MIDDLE = { x: 500, y: 350 };

test('a click tells the host what it was on, and nothing changes here', () => {
  show();
  const before = root.innerHTML;
  const [a, b] = ['deep-mezzanine', 'deep-red'].map(middleOf);
  for (const [at, focus, targets] of [
    [b, { type: 'node', id: 'deep-red' }, rowsOf('stops', 'deep-red')],
    [
      { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      { type: 'pathway', id: 'deep-p4' },
      rowsOf('pathways', 'deep-p4'),
    ],
    [{ x: 990, y: 10 }, null, []],
  ] as const) {
    send('click', at);
    expect(onSelect).toHaveBeenLastCalledWith(focus, targets);
  }
  expect(root.innerHTML).toBe(before);
  // By the keyboard or a reader.
  press('[data-node="deep-red"]');
  expect(onSelect).toHaveBeenLastCalledWith(
    { type: 'node', id: 'deep-red' },
    rowsOf('stops', 'deep-red')
  );
  const loop = { pathway_id: 'q', from_stop_id: 'deep', to_stop_id: 'far' };
  show({ rows: { ...edited(FAR), pathways: [loop] } });
  press('[data-node="deep"]');
  expect(onSelect).toHaveBeenLastCalledWith(
    { type: 'station' },
    rowsOf('stops', 'deep')
  );
});

test.each(['layers', 'graph'] as const)(
  'levels are buttons only for a host that takes them: %s',
  (kind) => {
    show({ kind });
    expect(root.querySelector('[data-level]')).toBeNull();
    const onSelectLevel = vi.fn<(level_id: string) => void>();
    root = document.createElement('div');
    document.body.replaceChildren(root);
    view = new DiagramView(root, { onSelect, onSelectLevel });
    show({ kind });
    press('[data-level="deep-1"][role="button"]');
    expect(onSelectLevel).toHaveBeenLastCalledWith('deep-1');
    expect(onSelect).not.toHaveBeenCalled();
  }
);

const onHover =
  vi.fn<(focus: StationFocus | null, targets: StationTarget[]) => void>();
const pointable = () => {
  onHover.mockReset();
  root = document.createElement('div');
  document.body.replaceChildren(root);
  view = new DiagramView(root, { onSelect, onHover, hasTips: false });
};

test('what is pointed at is told once', () => {
  pointable();
  show();
  const { x, y } = middleOf('deep-red');
  send('pointermove', { x, y });
  send('pointermove', { x: x - 2, y });
  send('pointermove', { x: 990, y: 10 });
  expect(onHover.mock.calls).toEqual([
    [{ type: 'node', id: 'deep-red' }, rowsOf('stops', 'deep-red')],
    [null, []],
  ]);
  expect(
    root.querySelector('[data-part="tip"]')!.classList.contains('hidden')
  ).toBe(true);
});

test('a pathway of the layers is one thing: its line, its icon and its arrow', () => {
  pointable();
  show();
  // The only one that is walked one way, between two levels.
  const [from, to] = ['deep-passage', 'deep-blue'].map(middleOf);
  const at = (share: number) => ({
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
  });
  const long = Math.hypot(to.x - from.x, to.y - from.y);
  const arrow = 0.5 + (ARROW_AWAY.icon * DIAGRAM_ICON_PX) / GRID / long;
  const lit = [0.5, arrow, 0.8].map((share) => {
    send('pointermove', { x: 990, y: 10 });
    return litBy(() => send('pointermove', at(share)));
  });
  expect(lit[0].length).toBeGreaterThan(0);
  expect(lit[1]).toEqual(lit[0]);
  expect(lit[2]).toEqual(lit[0]);
  expect(onHover).toHaveBeenLastCalledWith(
    { type: 'pathway', id: 'deep-p5' },
    rowsOf('pathways', 'deep-p5')
  );
  send('pointermove', { x: 990, y: 10 });
  const elsewhere = litBy(() =>
    view.setHovered({ type: 'pathway', id: 'deep-p5' })
  );
  expect(elsewhere).toEqual(lit[0]);
  expect(litBy(() => view.setHovered(null))).toEqual([]);
});

test('of two bowed lines only the one that is pointed at lights up', () => {
  pointable();
  const back = {
    ...DEEP.pathways.find(({ pathway_id }) => pathway_id === 'deep-p3')!,
    pathway_id: 'deep-p3b',
    pathway_mode: '1',
  };
  show({ rows: { ...DEEP, pathways: [...DEEP.pathways, back] } });
  const ids = ['deep-p3', 'deep-p3b'];
  const [one, other] = ids.map((id) =>
    litBy(() => view.setHovered({ type: 'pathway', id }))
  );
  view.setHovered(null);
  expect(one).toHaveLength(1);
  expect(other).toHaveLength(1);
  for (const [i, lit] of [one, other].entries()) {
    const middle = lit[0][lit[0].length / 2 - 0.5];
    expect(litBy(() => send('pointermove', middle))).toEqual(lit);
    expect(onHover.mock.lastCall![1]).toEqual(rowsOf('pathways', ids[i]));
  }
});

test('in the graph too, whichever part is pointed at', () => {
  pointable();
  show({ kind: 'graph' });
  const partsOf = (id: string) => [
    ...root.querySelectorAll(`[data-pathway="${id}"]`),
  ];
  const marked = () => [...root.querySelectorAll('.is-hovered')];
  // Its line and its icon.
  const parts = partsOf('deep-p4');
  expect(parts.length).toBeGreaterThan(1);
  for (const part of parts) {
    part.dispatchEvent(new Event('pointermove', { bubbles: true }));
    expect(marked()).toEqual(parts);
    send('pointermove', { x: 0, y: 0 });
    expect(marked()).toEqual([]);
  }
  view.setHovered({ type: 'node', id: 'deep-red' });
  show({ kind: 'graph', rows: edited() });
  expect(
    marked().map((element) => (element as HTMLElement).dataset.node)
  ).toEqual(['deep-red']);
});

test.each(['layers', 'graph'] as const)(
  'only what a click opens has the pointer cursor, also once it moved away: %s',
  (kind) => {
    pointable();
    show({ kind, rows: { ...DEEP, pathways: [] } });
    const svg = root.querySelector('svg[role="group"]')!;
    const isOver = () => svg.classList.contains('is-over');
    const blank = { x: 990, y: 10 };
    const node = '[data-node="deep-red"]';
    const at = kind === 'layers' ? middleOf('deep-red') : blank;
    document.elementFromPoint = () => svg;
    send('pointermove', blank);
    expect(isOver()).toBe(false);
    send('pointermove', at, kind === 'layers' ? 'svg' : node);
    expect(isOver()).toBe(true);
    // The pointer rests while the drawing moves away under it.
    press('[data-act="in"]');
    press('[data-act="in"]');
    expect(isOver()).toBe(false);
    expect(onHover).toHaveBeenLastCalledWith(null, []);
  }
);

test('a plate that no click opens has the cursor of empty space', () => {
  show({ rows: { ...DEEP, pathways: [] } });
  const { x, y } = middleOf('deep-entrance');
  const at = { x: x - 16, y };
  send('pointermove', at);
  const svg = () => root.querySelector('svg[role="group"]')!;
  expect(svg().classList.contains('is-over')).toBe(false);
  root = document.createElement('div');
  document.body.replaceChildren(root);
  view = new DiagramView(root, { onSelect, onSelectLevel: () => {} });
  show({ rows: { ...DEEP, pathways: [] } });
  send('pointermove', at);
  expect(svg().classList.contains('is-over')).toBe(true);
});

test('the compass lets a click through to a node under it', () => {
  show();
  const compass = '[data-part="orbit"]';
  send('click', middleOf('deep-red'), compass);
  expect(onSelect).toHaveBeenLastCalledWith(
    { type: 'node', id: 'deep-red' },
    rowsOf('stops', 'deep-red')
  );
  onSelect.mockReset();
  press(compass);
  send('click', { x: 990, y: 690 }, compass);
  expect(onSelect).not.toHaveBeenCalled();
});

const places = () => DEEP.levels.map((each) => view.placeAt(MIDDLE, each)!);

test('the same station with equal rows is drawn the same', () => {
  show();
  press('[data-act="in"]');
  press('[data-act="left"]');
  const before = places();
  show({ rows: edited() });
  places().forEach(({ lon, lat }, i) => {
    expect(lon).toBeCloseTo(before[i].lon, 9);
    expect(lat).toBeCloseTo(before[i].lat, 9);
  });
});

test('an edit leaves the plan under the pane, and another station does not', () => {
  show();
  const start = places();
  press('[data-act="in"]');
  const before = places();
  show({ rows: edited(FAR) });
  const after = places();
  // Heights change with the outlines, so that one of the plates stays.
  const moves = before.map(({ lon, lat }, i) =>
    Math.hypot(lon - after[i].lon, lat - after[i].lat)
  );
  expect(Math.min(...moves)).toBeCloseTo(0, 9);
  show({ key: 'other' });
  expect(places()).toEqual(start);
});

test('boxes stay open through an edit and close with the station', () => {
  const openIn = () =>
    root.querySelectorAll('[data-box][aria-expanded="true"]').length;
  show({ kind: 'graph' });
  press('[data-box="deep-entrance"]');
  expect(openIn()).toBe(1);
  show({ kind: 'graph', rows: edited(FAR) });
  expect(openIn()).toBe(1);
  show({ kind: 'graph', key: 'other' });
  expect(openIn()).toBe(0);
});

test('without rows or a kind there is no drawing', () => {
  show({ rows: null, notice: 'Loading' });
  const notice = root.querySelector('[data-part="notice"]')!;
  expect(notice.textContent).toBe('Loading');
  expect(root.querySelector('[data-part="world"]')).toBeNull();
  expect(view.placeAt(MIDDLE, null)).toBeNull();
  show({ kind: null });
  expect(root.classList.contains('hidden')).toBe(true);
  expect(notice.textContent).toBe('');
});

test('the legend has a kind that is on a level, by its floor or by a stop', () => {
  const read = readShapes([
    {
      id: 'way/1',
      geometry: { type: 'Point', coordinates: [7.434, 46.946] },
      properties: { highway: 'elevator' },
    },
  ]);
  const count = () => root.querySelectorAll('li').length;
  show();
  const without = count();
  show({ shapes: read });
  expect(count()).toBe(without);
  const [shape] = read.shapes;
  show({ shapes: { ...read, shapes: [{ ...shape, osmLevels: [0] }] } });
  expect(count()).toBe(without + 1);
  show({ shapes: { ...read, shapes: [{ ...shape, stopLevels: [0] }] } });
  expect(count()).toBe(without + 1);
});

test('a shape is found by the pointer only for a host that opens them', () => {
  const [lon, lat] = [7.434, 46.946];
  const shapes = readShapes([
    {
      id: 'way/1',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [lon - 0.01, lat - 0.01],
            [lon + 0.01, lat - 0.01],
            [lon + 0.01, lat + 0.01],
            [lon - 0.01, lat + 0.01],
            [lon - 0.01, lat - 0.01],
          ],
        ],
      },
      properties: { indoor: 'room', level: '0;-1;-2' },
    },
  ]);
  const cursor = () => root.querySelector('svg[role="group"]')!.classList;
  // Beside every node, on the highest plate.
  const at = { x: 500, y: 130 };
  for (const [hasShapeTargets, focus] of [
    [true, { type: 'shape', id: 'way/1' }],
    [false, null],
  ] as const) {
    view = new DiagramView(root, { onSelect, hasShapeTargets });
    show({ shapes });
    send('pointermove', at);
    expect(cursor().contains('is-over')).toBe(hasShapeTargets);
    send('click', at);
    expect(onSelect).toHaveBeenLastCalledWith(focus, []);
    // What the feed has there is found all the same.
    send('click', middleOf('deep-red'));
    expect(onSelect).toHaveBeenLastCalledWith(
      { type: 'node', id: 'deep-red' },
      rowsOf('stops', 'deep-red')
    );
  }
});
