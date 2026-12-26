// @vitest-environment happy-dom
/**
 * The pane holds how a station is looked at and the host holds the rest: other
 * rows of the same station leave the camera and the opened boxes alone, another
 * station starts anew, and a click only tells the host (README.md, Station
 * diagram).
 */

import { beforeEach, expect, test, vi } from 'vitest';
import {
  DiagramView,
  type DiagramContent,
} from '../src/gtfs/station/diagram-view';
import type { StationFocus } from '../src/gtfs/station/spotlight';
import type { StationRows, StopRow } from '../src/gtfs/station/station-rows';
import { DEEP } from './station-fixture';

let root: HTMLElement;
let view: DiagramView;
const onSelect =
  vi.fn<(focus: StationFocus | null, pathway_ids: string[]) => void>();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout'] });
  // Without motion, a zoom is there in one frame.
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  onSelect.mockReset();
  for (const [name, size] of [
    ['clientWidth', 1000],
    ['clientHeight', 700],
  ] as const) {
    Object.defineProperty(Element.prototype, name, {
      configurable: true,
      get: () => size,
    });
  }
  document.elementsFromPoint = () => [];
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
const world = () =>
  root.querySelector('[data-part="world"]')!.getAttribute('transform')!;
const press = (selector: string) => {
  root
    .querySelector(selector)!
    .dispatchEvent(new MouseEvent('click', { bubbles: true }));
  vi.runAllTimers();
};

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
  for (const [selector, focus, pathway_ids] of [
    ['[data-node="deep-red"]', { type: 'node', id: 'deep-red' }, []],
    [
      '[data-pathway="deep-p4"]',
      { type: 'pathway', id: 'deep-p4' },
      ['deep-p4'],
    ],
    ['svg[role="group"]', null, []],
  ] as const) {
    press(selector);
    expect(onSelect).toHaveBeenLastCalledWith(focus, pathway_ids);
  }
  expect(root.innerHTML).toBe(before);
  const loop = { pathway_id: 'q', from_stop_id: 'deep', to_stop_id: 'far' };
  show({ rows: { ...edited(FAR), pathways: [loop] } });
  press('[data-node="deep"]');
  expect(onSelect).toHaveBeenLastCalledWith({ type: 'station' }, []);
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

test('what is pointed at is told once, and marked from outside', () => {
  const onHover =
    vi.fn<(focus: StationFocus | null, pathway_ids: string[]) => void>();
  root = document.createElement('div');
  document.body.replaceChildren(root);
  view = new DiagramView(root, { onSelect, onHover, hasTips: false });
  show();
  const point = (selector: string) =>
    root
      .querySelector(selector)!
      .dispatchEvent(new Event('pointermove', { bubbles: true }));
  point('[data-node="deep-red"]');
  point('[data-node="deep-red"]');
  point('svg[role="group"]');
  expect(onHover.mock.calls).toEqual([
    [{ type: 'node', id: 'deep-red' }, []],
    [null, []],
  ]);
  expect(
    root.querySelector('[data-part="tip"]')!.classList.contains('hidden')
  ).toBe(true);
  const marked = () =>
    [...root.querySelectorAll<HTMLElement>('.is-hovered')].map(
      ({ dataset }) => dataset.node ?? dataset.pathway
    );
  view.setHovered({ type: 'node', id: 'deep-red' });
  show({ rows: edited() });
  expect(marked()).toEqual(['deep-red']);
  view.setHovered({ type: 'pathway', id: 'deep-p4' });
  expect(new Set(marked())).toEqual(new Set(['deep-p4']));
  view.setHovered(null);
  expect(marked()).toEqual([]);
});

test('the compass lets a click through to a node under it', () => {
  show();
  const compass = root.querySelector('[data-part="orbit"]')!;
  const click = (detail: number) =>
    compass.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
  document.elementsFromPoint = () => [
    compass,
    root.querySelector('[data-node="deep-red"]')!,
  ];
  click(1);
  expect(onSelect).toHaveBeenLastCalledWith(
    { type: 'node', id: 'deep-red' },
    []
  );
  onSelect.mockReset();
  click(0);
  document.elementsFromPoint = () => [compass];
  click(1);
  expect(onSelect).not.toHaveBeenCalled();
});

test('the same station with equal rows is drawn the same', () => {
  show();
  press('[data-act="in"]');
  press('[data-act="left"]');
  const before = world();
  show({ rows: edited() });
  const numbers = (text: string) => text.match(/-?[\d.]+/g)!.map(Number);
  numbers(world()).forEach((value, i) =>
    expect(value).toBeCloseTo(numbers(before)[i], 6)
  );
});

test('an edit leaves the plan under the pane, and another station does not', () => {
  show();
  press('[data-act="in"]');
  const level = DEEP.levels[1];
  const before = DEEP.levels.map((each) => view.placeAt(MIDDLE, each)!);
  show({ rows: edited(FAR) });
  const after = DEEP.levels.map((each) => view.placeAt(MIDDLE, each)!);
  // Heights change with the outlines, so that one of the plates stays.
  const moves = before.map(({ lon, lat }, i) =>
    Math.hypot(lon - after[i].lon, lat - after[i].lat)
  );
  expect(Math.min(...moves)).toBeCloseTo(0, 9);
  show({ key: 'other' });
  expect(world()).toBe('translate(0 0) scale(1)');
  expect(view.placeAt(MIDDLE, level)).not.toBeNull();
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
