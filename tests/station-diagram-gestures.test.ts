/**
 * What a gesture on a drawing asks for (README.md, `diagram-gestures.ts`): a
 * drag with shift, ctrl or the right button turns around one point that is
 * chosen when it begins, any other drag pans, and shift only makes the wheel
 * finer.
 */

import { beforeEach, expect, test, vi } from 'vitest';
import { Gestures, type Steered } from '../src/gtfs/station/diagram-gestures';

const element = () =>
  Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 100, top: 50 }),
    setPointerCapture: () => {},
    hasPointerCapture: () => true,
    closest: () => null,
  });

let [pane, compass] = [element(), element()];
let page = element();
let calls: unknown[][] = [];
let gestures: Gestures;

beforeEach(() => {
  [pane, compass, page, calls] = [element(), element(), element(), []];
  vi.stubGlobal('window', page);
  const log =
    (name: string) =>
    (...args: unknown[]) =>
      calls.push([
        name,
        ...args.map((arg) => (typeof arg === 'function' ? 'change' : arg)),
      ]);
  const names = [
    'pan',
    'zoomBy',
    'zoomStep',
    'wheel',
    'grab',
    'turn',
    'release',
  ];
  gestures = new Gestures(
    pane as unknown as SVGSVGElement,
    compass as unknown as HTMLElement,
    {
      canTurn: () => true,
      ...Object.fromEntries(names.map((name) => [name, log(name)])),
    } as unknown as Steered
  );
});

function send(target: EventTarget, type: string, more: object = {}) {
  const event = new Event(type, { cancelable: true });
  target.dispatchEvent(
    Object.assign(
      event,
      { button: 0, pointerId: 1, clientX: 0, clientY: 0 },
      more
    )
  );
  return event;
}
const names = () => calls.map(([name]) => name);

function drag(target: EventTarget, more: object = {}) {
  send(target, 'pointerdown', { clientX: 200, clientY: 200, ...more });
  for (const clientX of [201, 210, 220, 240]) {
    send(target, 'pointermove', { clientX, clientY: 200 });
  }
  expect(gestures.isHeld).toBe(true);
}

test.each([{ shiftKey: true }, { ctrlKey: true }, { button: 2 }])(
  'a drag with %o turns around where it was pressed',
  (more) => {
    drag(pane, more);
    send(page, 'pointerup');
    expect(names()).toEqual(['grab', 'turn', 'turn', 'release']);
    expect(calls[0]).toEqual(['grab', { x: 100, y: 150 }]);
    expect(gestures.wasDragged).toBe(true);
    expect(gestures.isHeld).toBe(false);
  }
);

test('any other drag pans, all of the way', () => {
  drag(pane);
  send(page, 'pointerup');
  expect(names()).toEqual(['pan', 'pan', 'pan', 'release']);
  const dx = calls.slice(0, 3).reduce((sum, call) => sum + Number(call[1]), 0);
  expect(dx).toBe(40);
});

test('the compass turns around what the drawing chooses', () => {
  drag(compass);
  send(compass, 'lostpointercapture');
  expect(calls[0]).toEqual(['grab', null]);
  expect(names()).toEqual(['grab', 'turn', 'turn', 'release']);
});

test('the wheel zooms while shift is held, and does not turn', () => {
  const event = send(pane, 'wheel', { shiftKey: true, deltaY: 4 });
  expect(names()).toEqual(['wheel']);
  expect(event.defaultPrevented).toBe(true);
});

test('two fingers pan and zoom, and turn around their middle', () => {
  send(pane, 'pointerdown', { clientX: 200, clientY: 200 });
  send(pane, 'pointerdown', { pointerId: 2, clientX: 300, clientY: 200 });
  for (const clientY of [220, 240, 260, 280]) {
    send(pane, 'pointermove', { pointerId: 2, clientX: 320, clientY });
  }
  expect(names()).toContain('zoomBy');
  expect(names()).toContain('pan');
  expect(names().filter((name) => name === 'grab')).toHaveLength(1);
  expect(names().indexOf('turn')).toBe(names().indexOf('grab') + 1);
});

test('a double click zooms in, and out with shift', () => {
  send(pane, 'dblclick', { clientX: 130, clientY: 90 });
  send(pane, 'dblclick', { shiftKey: true });
  expect(calls[0]).toEqual(['zoomStep', 1, 'double', { x: 30, y: 40 }]);
  expect(calls[1][1]).toBe(-1);
});

test('two taps zoom once, also where they make a double click', () => {
  for (let i = 0; i < 2; i++) {
    send(pane, 'pointerdown');
    send(page, 'pointerup', { pointerType: 'touch' });
  }
  send(pane, 'dblclick');
  expect(names().filter((name) => name === 'zoomStep')).toHaveLength(1);
});

test('keys zoom, twice as far with shift, and leave the page zoom alone', () => {
  send(pane, 'keydown', { key: '+' });
  send(pane, 'keydown', { key: '_', shiftKey: true });
  send(pane, 'keydown', { key: '-', ctrlKey: true });
  expect(calls).toEqual([
    ['zoomStep', 1, 'key'],
    ['zoomStep', -2, 'key'],
  ]);
  send(pane, 'keydown', { key: 'ArrowLeft' });
  expect(calls).toHaveLength(2);
  send(pane, 'keydown', { key: 'ArrowLeft', shiftKey: true });
  send(compass, 'keydown', { key: 'ArrowLeft' });
  expect(names().slice(2)).toEqual(['turn', 'turn']);
});
