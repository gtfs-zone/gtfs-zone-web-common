// @vitest-environment happy-dom
/**
 * Holds: Enter in a `showModal` modal runs its primary action. Unset, the
 * primary is the first `btn-primary` action, else a lone action that is not
 * `btn-error`; `enterAction: null` opts out. Documented on `showModal` in
 * `src/ui/modal-utils.ts`.
 */
import { afterEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import {
  closeModalsAbove,
  showModal,
  type ModalAction,
} from '../src/ui/modal-utils';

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
