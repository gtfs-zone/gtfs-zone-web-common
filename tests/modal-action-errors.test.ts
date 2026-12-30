// @vitest-environment happy-dom
/**
 * Holds: a `showModal` action that throws or rejects leaves the modal open and
 * usable. Its buttons are enabled again, the error is logged and shown in a
 * toast, and the action can be run again or the modal dismissed. Documented on
 * `showModal` in `src/ui/modal-utils.ts`.
 */
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import { closeModalsAbove, showModal } from '../src/ui/modal-utils';

const failure = new Error('calendar has no row <x>');
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  closeModalsAbove(0);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const failing: [string, () => void | Promise<void>][] = [
  [
    'throws',
    () => {
      throw failure;
    },
  ],
  [
    'rejects',
    async () => {
      await Promise.resolve();
      throw failure;
    },
  ],
];

describe('showModal action errors', () => {
  it.each(failing)(
    'stays open and usable when an action %s',
    async (_, fail) => {
      let attempts = 0;
      const done = showModal({
        title: 'Delete?',
        body: '',
        escapeAction: 0,
        enterAction: 1,
        actions: [
          { label: 'Cancel', onClick: () => {} },
          {
            label: 'Delete',
            onClick: () => {
              attempts++;
              return attempts === 1 ? fail() : undefined;
            },
          },
        ],
      });
      const modal = document.querySelector<HTMLElement>('.modal');
      const confirm = modal?.querySelector<HTMLButtonElement>('[data-idx="1"]');
      assert.ok(modal && confirm);

      confirm.click();
      await vi.waitFor(() => {
        const toast = document.querySelector('.notification-item');
        assert.match(toast?.textContent ?? '', /calendar has no row <x>/);
      });
      assert.ok(modal.isConnected);
      assert.equal(modal.querySelectorAll('button:disabled').length, 0);
      assert.match(String(logged.mock.calls[0][0]), /^\[modal-utils\]/);
      assert.equal(logged.mock.calls[0][1], failure);

      confirm.click();
      await done;
      assert.equal(attempts, 2);
      assert.ok(!modal.isConnected);
    }
  );
});
