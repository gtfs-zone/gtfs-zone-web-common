// @vitest-environment happy-dom
/**
 * Holds: while a modal is open no app shortcut runs and its key keeps the
 * browser default, wherever the focus is, unless the command's `allowInModal`
 * accepts the topmost modal. A focused select counts as an input field, but not
 * for a command with `allowInSelect`, which a text field still blocks. The modal's own Escape still works. Documented on `ShortcutCommand` in
 * `src/ui/keyboard-shortcuts.ts` and in AGENTS.md (UI conventions).
 */
import { afterEach, beforeEach, describe, it } from 'vitest';
import assert from 'node:assert/strict';

import { KeyboardShortcuts } from '../src/ui/keyboard-shortcuts';
import { closeModalsAbove, showModal } from '../src/ui/modal-utils';

let ran: string[] = [];

function command(keys: string) {
  return {
    keys,
    description: keys,
    handler: (e?: Event) => {
      e?.preventDefault();
      ran.push(keys);
    },
  };
}

new KeyboardShortcuts([
  command('d'),
  command('ctrl+f'),
  { ...command('f1'), allowInInputFields: true },
  { ...command('escape'), allowInInputFields: true },
  {
    ...command('ctrl+z'),
    allowInModal: (modal) => modal.querySelector('#grid') !== null,
    allowInSelect: true,
  },
]).initialize();

/** Presses a key on the focused element; true if its default was prevented. */
function press(key: string, init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event.defaultPrevented;
}

function open(body: string): void {
  void showModal({ title: 'Test', body, actions: [], escapeAction: 0 });
}

beforeEach(() => {
  ran = [];
});

afterEach(() => {
  closeModalsAbove(0);
  document.body.innerHTML = '';
});

describe('KeyboardShortcuts', () => {
  it('runs commands on the page, and again once a modal has closed', () => {
    assert.equal(press('d'), true);
    open('');
    closeModalsAbove(0);
    press('f', { ctrlKey: true });
    assert.deepEqual(ran, ['d', 'ctrl+f']);
  });

  it('leaves every key to the browser in a modal', () => {
    open('<select id="pick"><option>Denver</option></select><input id="text">');
    const targets = ['#pick', '#text', '.modal-box'];
    for (const selector of targets) {
      document.querySelector<HTMLElement>(selector)?.focus();
      assert.equal(press('d'), false);
      assert.equal(press('f', { ctrlKey: true }), false);
      assert.equal(press('F1'), false);
      assert.equal(press('z', { ctrlKey: true }), false);
    }
    (document.activeElement as HTMLElement).blur();
    assert.equal(press('d'), false);
    assert.deepEqual(ran, []);
  });

  it('asks allowInModal about the topmost modal only', () => {
    open('<div id="grid"></div>');
    assert.equal(press('z', { ctrlKey: true }), true);
    press('d');
    assert.deepEqual(ran, ['ctrl+z']);

    open('Delete?');
    assert.equal(press('z', { ctrlKey: true }), false);
    assert.deepEqual(ran, ['ctrl+z']);

    closeModalsAbove(1);
    press('z', { ctrlKey: true });
    assert.deepEqual(ran, ['ctrl+z', 'ctrl+z']);
  });

  it('closes a modal on Escape without running the page Escape', () => {
    open('');
    press('Escape');
    assert.equal(document.querySelector('.modal'), null);
    assert.deepEqual(ran, []);
  });

  it('counts a focused select as an input field', () => {
    document.body.innerHTML = '<select><option>Denver</option></select>';
    document.querySelector('select')?.focus();
    assert.equal(press('d'), false);
    press('F1');
    assert.deepEqual(ran, ['f1']);
  });

  it('runs an allowInSelect command from a select, not from a text field', () => {
    const fields = '<select><option>Denver</option></select><input>';
    const pressIn = (selector: string) => {
      document.querySelector<HTMLElement>(selector)?.focus();
      return press('z', { ctrlKey: true });
    };

    document.body.innerHTML = fields;
    assert.equal(pressIn('select'), true);
    assert.equal(pressIn('input'), false);
    document.body.innerHTML = '';

    open(`<div id="grid">${fields}</div>`);
    assert.equal(pressIn('#grid select'), true);
    assert.equal(press('d'), false);
    assert.equal(press('f', { ctrlKey: true }), false);
    assert.equal(pressIn('#grid input'), false);
    assert.deepEqual(ran, ['ctrl+z', 'ctrl+z']);
  });
});
