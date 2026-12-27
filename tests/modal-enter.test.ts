// @vitest-environment happy-dom
/**
 * Holds: Enter in a `showModal` modal runs its primary action. Unset, the
 * primary is the first `btn-primary` action, else a lone action that is not
 * `btn-error`; `enterAction: null` opts out. Enter clicks the first enabled
 * `data-modal-primary` button (body ones included) of the topmost modal only,
 * and is left alone where a control owns it, during IME composition, with a
 * modifier, on repeat, or once prevented. A second Enter while an action is
 * pending does not run it again. An open colour or date popover takes Enter
 * to close itself instead. A modal without actions has no bottom bar and still
 * closes on Escape. Documented on `showModal` in
 * `src/ui/modal-utils.ts` and in AGENTS.md (UI conventions).
 */
import { afterEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import {
  closeModalsAbove,
  showModal,
  type ModalAction,
} from '../src/ui/modal-utils';
import { HEX_COLOR_CODEC, openColorPicker } from '../src/ui/color-input';
import { ISO_DATE_CODEC, openCalendar } from '../src/ui/calendar-input';

type ShowOptions = Parameters<typeof showModal>[0];

function open(options: Partial<ShowOptions> & { actions: ModalAction[] }): {
  modal: HTMLElement;
  done: Promise<void>;
} {
  const done = showModal({ title: 'Test', body: '', ...options });
  const modals = document.querySelectorAll<HTMLElement>('.modal');
  return { modal: modals[modals.length - 1], done };
}

function primaryIndex(modal: HTMLElement): string | undefined {
  const marked = modal.querySelectorAll<HTMLElement>(
    '.modal-action [data-modal-primary]'
  );
  assert.ok(marked.length <= 1, 'at most one action is the primary');
  return marked[0]?.dataset.idx;
}

function action(className?: string): ModalAction {
  return { label: className ?? 'plain', className, onClick: () => {} };
}

afterEach(() => {
  closeModalsAbove(0);
  vi.restoreAllMocks();
});

describe('showModal default Enter action', () => {
  it('picks the first btn-primary action', () => {
    const { modal } = open({
      actions: [
        action('btn-ghost'),
        action('btn-primary'),
        action('btn-primary'),
      ],
    });
    assert.equal(primaryIndex(modal), '1');
  });

  it('picks a lone plain action, such as Close', () => {
    const { modal } = open({ actions: [action()] });
    assert.equal(primaryIndex(modal), '0');
  });

  it('never picks a lone btn-error action, and warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { modal } = open({ actions: [action('btn-error')] });
    assert.equal(primaryIndex(modal), undefined);
    assert.equal(warn.mock.calls.length, 1);
    assert.match(
      String(warn.mock.calls[0][0]),
      /^\[modal-utils\] no Enter action for/
    );
  });

  it('picks none among several plain actions, and warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { modal } = open({ actions: [action(), action('btn-error')] });
    assert.equal(primaryIndex(modal), undefined);
    assert.equal(warn.mock.calls.length, 1);
  });

  it('does not warn when the body carries the primary', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    open({
      body: '<button data-modal-primary>Apply</button>',
      actions: [action(), action()],
    });
    assert.equal(warn.mock.calls.length, 0);
  });

  it('takes an explicit enterAction over the default', () => {
    const { modal } = open({
      enterAction: 0,
      actions: [action('btn-error'), action('btn-primary')],
    });
    assert.equal(primaryIndex(modal), '0');
  });

  it('opts out with enterAction: null, without a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { modal } = open({
      enterAction: null,
      actions: [action('btn-primary')],
    });
    assert.equal(primaryIndex(modal), undefined);
    assert.equal(warn.mock.calls.length, 0);
  });
});

function pressEnter(
  target: EventTarget,
  init: KeyboardEventInit = {}
): KeyboardEvent {
  const e = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(e);
  return e;
}

function counted(className?: string): ModalAction & { calls: number } {
  const a = {
    label: className ?? 'plain',
    className,
    calls: 0,
    onClick: () => {
      a.calls++;
      return true;
    },
  };
  return a;
}

function box(modal: HTMLElement): HTMLElement {
  return modal.querySelector<HTMLElement>('.modal-box')!;
}

describe('Enter in a modal', () => {
  it('runs the primary from the modal box and prevents the default', () => {
    const primary = counted('btn-primary');
    const { modal } = open({ actions: [counted(), primary] });
    const e = pressEnter(box(modal));
    assert.equal(primary.calls, 1);
    assert.equal(e.defaultPrevented, true);
  });

  it('runs the primary from a text input', () => {
    const primary = counted('btn-primary');
    const { modal } = open({
      body: '<input type="text" id="name">',
      actions: [primary],
    });
    pressEnter(modal.querySelector('#name')!);
    assert.equal(primary.calls, 1);
  });

  const owners: [string, string][] = [
    ['a textarea', '<textarea id="t"></textarea>'],
    ['a select', '<select id="t"><option>a</option></select>'],
    [
      'a contenteditable',
      '<div contenteditable="true"><span id="t">x</span></div>',
    ],
    ['a button', '<button id="t">b</button>'],
    ['a link', '<a id="t" href="#x">l</a>'],
    ['a summary', '<details><summary id="t">s</summary></details>'],
    ['a role=button', '<div role="button" tabindex="0" id="t">b</div>'],
    [
      'a role=option',
      '<ul role="listbox"><li role="option" id="t">o</li></ul>',
    ],
    ['a role=menuitem', '<div role="menuitem" tabindex="0" id="t">m</div>'],
    ['an input type=button', '<input type="button" id="t" value="b">'],
    ['an input type=submit', '<input type="submit" id="t">'],
    ['an input type=reset', '<input type="reset" id="t">'],
    ['an input type=file', '<input type="file" id="t">'],
  ];
  for (const [name, body] of owners) {
    it(`leaves Enter to ${name}`, () => {
      const primary = counted('btn-primary');
      const { modal } = open({ body, actions: [primary] });
      const e = pressEnter(modal.querySelector('#t')!);
      assert.equal(primary.calls, 0);
      assert.equal(e.defaultPrevented, false);
    });
  }

  const ignored: [string, KeyboardEventInit][] = [
    ['while an IME composes', { isComposing: true }],
    ['for keyCode 229', { keyCode: 229 }],
    ['on key repeat', { repeat: true }],
    ['with Shift', { shiftKey: true }],
    ['with Ctrl', { ctrlKey: true }],
    ['with Alt', { altKey: true }],
    ['with Meta', { metaKey: true }],
  ];
  for (const [name, init] of ignored) {
    it(`does nothing ${name}`, () => {
      const primary = counted('btn-primary');
      const { modal } = open({ actions: [primary] });
      const e = pressEnter(box(modal), init);
      assert.equal(primary.calls, 0);
      assert.equal(e.defaultPrevented, false);
    });
  }

  it('does nothing once content has prevented the default', () => {
    const primary = counted('btn-primary');
    const { modal } = open({
      body: '<input type="text" id="t">',
      actions: [primary],
    });
    const input = modal.querySelector('#t')!;
    input.addEventListener('keydown', (e) => e.preventDefault());
    pressEnter(input);
    assert.equal(primary.calls, 0);
  });

  it('does nothing for a target outside the modal', () => {
    const primary = counted('btn-primary');
    open({ actions: [primary] });
    const e = pressEnter(document.body);
    assert.equal(primary.calls, 0);
    assert.equal(e.defaultPrevented, false);
  });

  it('runs only the topmost of two stacked modals', () => {
    const lower = counted('btn-primary');
    const upper = counted('btn-primary');
    const { modal: lowerModal } = open({ actions: [lower] });
    const { modal: upperModal } = open({ actions: [upper] });
    pressEnter(box(upperModal));
    assert.equal(upper.calls, 1);
    assert.equal(lower.calls, 0);
    pressEnter(box(lowerModal));
    assert.equal(lower.calls, 0, 'the covered modal does not act');
  });

  it('clicks a primary in the body', () => {
    const close = counted();
    const { modal } = open({
      body: '<button type="button" id="apply" data-modal-primary>Apply</button>',
      actions: [close],
    });
    let applied = 0;
    modal.querySelector('#apply')!.addEventListener('click', () => applied++);
    pressEnter(box(modal));
    assert.equal(applied, 1);
    assert.equal(close.calls, 0, 'the body primary comes first');
  });

  it('does not fall through to Close when the primary is disabled', () => {
    const close = counted();
    const { modal } = open({
      body: '<button type="button" id="apply" data-modal-primary disabled>Apply</button>',
      enterAction: null,
      actions: [close],
    });
    const e = pressEnter(box(modal));
    assert.equal(close.calls, 0);
    assert.equal(e.defaultPrevented, false);
  });

  it('does nothing when the action-bar primary is disabled', () => {
    const primary = counted('btn-primary');
    const other = counted();
    const { modal } = open({ actions: [other, primary] });
    modal.querySelector<HTMLButtonElement>('[data-modal-primary]')!.disabled =
      true;
    const e = pressEnter(box(modal));
    assert.equal(primary.calls, 0);
    assert.equal(other.calls, 0);
    assert.equal(e.defaultPrevented, false);
  });

  it('does nothing with enterAction: null', () => {
    const primary = counted('btn-primary');
    const { modal } = open({ enterAction: null, actions: [primary] });
    const e = pressEnter(box(modal));
    assert.equal(primary.calls, 0);
    assert.equal(e.defaultPrevented, false);
  });
});

describe('Enter while an action is pending', () => {
  function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    return { promise, resolve };
  }

  it('runs an async primary once for a double Enter', async () => {
    const gate = deferred();
    let calls = 0;
    const { modal, done } = open({
      actions: [
        {
          label: 'Save',
          className: 'btn-primary',
          onClick: async () => {
            calls++;
            await gate.promise;
          },
        },
      ],
    });
    pressEnter(box(modal));
    pressEnter(box(modal));
    assert.equal(calls, 1);
    gate.resolve();
    await done;
    assert.equal(calls, 1);
    assert.equal(modal.isConnected, false);
  });

  it('runs again after an action that kept the modal open', async () => {
    const gate = deferred();
    let calls = 0;
    const { modal } = open({
      actions: [
        {
          label: 'Save',
          className: 'btn-primary',
          onClick: async () => {
            calls++;
            await gate.promise;
            return true;
          },
        },
      ],
    });
    pressEnter(box(modal));
    // Content re-enabling its buttons mid-action must not open a second run.
    modal
      .querySelectorAll<HTMLButtonElement>('button')
      .forEach((b) => (b.disabled = false));
    pressEnter(box(modal));
    assert.equal(calls, 1);
    gate.resolve();
    await gate.promise;
    await Promise.resolve();
    pressEnter(box(modal));
    assert.equal(calls, 2);
  });
});

describe('Enter with a popover open over a modal', () => {
  function modalWithInput(): {
    modal: HTMLElement;
    input: HTMLInputElement;
    primary: ReturnType<typeof counted>;
  } {
    const primary = counted('btn-primary');
    const { modal } = open({
      body: '<input type="text" />',
      actions: [primary],
    });
    return { modal, input: modal.querySelector('input')!, primary };
  }

  it('closes the colour popover and leaves the modal open', () => {
    const { input, primary } = modalWithInput();
    let closed = 0;
    openColorPicker(input, {
      codec: HEX_COLOR_CODEC,
      value: '',
      nativeInput: document.createElement('input'),
      onPick: () => {},
      onClose: () => closed++,
    });
    const e = pressEnter(input);
    assert.equal(closed, 1);
    assert.equal(primary.calls, 0);
    assert.equal(e.defaultPrevented, true);
    assert.equal(document.querySelector('.color-input-popover'), null);
    pressEnter(input);
    assert.equal(primary.calls, 1);
  });

  it('closes the date popover and leaves the modal open', () => {
    const { input, primary } = modalWithInput();
    let closed = 0;
    openCalendar(input, {
      codec: ISO_DATE_CODEC,
      weekStart: 1,
      value: '',
      onPick: () => {},
      onClose: () => closed++,
    });
    const e = pressEnter(input);
    assert.equal(closed, 1);
    assert.equal(primary.calls, 0);
    assert.equal(e.defaultPrevented, true);
    assert.equal(document.querySelector('.calendar-input-popover'), null);
    pressEnter(input);
    assert.equal(primary.calls, 1);
  });
});

describe('showModal without actions', () => {
  it('has no bottom bar, no warning, and closes on Escape', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { modal, done } = open({ actions: [], escapeAction: 0 });
    assert.equal(modal.querySelector('.modal-action'), null);
    assert.ok(modal.querySelector('[data-dismiss]'));
    assert.equal(warn.mock.calls.length, 0);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await done;
    assert.ok(!modal.isConnected);
  });
});
