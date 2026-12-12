// @vitest-environment happy-dom
/**
 * Holds: a toast's DOM node and list entry go away together. Toasts dropped
 * past the five-toast cap leave the DOM, and a dismissed toast's delayed
 * cleanup removes its own entry by id, not whatever sits at its old index.
 * Documented in `src/ui/notification-system.ts`.
 */
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import { NotificationSystem } from '../src/ui/notification-system';

const EXIT_MS = 300;

function toastTexts(): string[] {
  return [...document.querySelectorAll('.notification-item')].map(
    (el) => el.textContent?.trim() ?? ''
  );
}

describe('NotificationSystem bookkeeping', () => {
  let notify: NotificationSystem;

  beforeEach(() => {
    vi.useFakeTimers();
    notify = new NotificationSystem();
  });

  afterEach(() => {
    notify.removeAllNotifications();
    vi.advanceTimersByTime(EXIT_MS);
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('removes toasts dropped by the cap from the DOM', () => {
    for (let i = 1; i <= 7; i++) {
      notify.show(`toast ${i}`, 'info', { autoHide: false });
    }
    vi.advanceTimersByTime(EXIT_MS);

    assert.deepEqual(toastTexts(), [
      'toast 3',
      'toast 4',
      'toast 5',
      'toast 6',
      'toast 7',
    ]);
  });

  it('removes the dismissed toast by id when the list changed meanwhile', () => {
    const a = notify.show('toast a', 'info', { autoHide: false });
    const b = notify.show('toast b', 'info', { autoHide: false });
    const c = notify.show('toast c', 'info', { autoHide: false });

    // a's cleanup runs first and shifts b down from the index it had
    notify.removeNotification(a);
    notify.removeNotification(b);
    vi.advanceTimersByTime(EXIT_MS);
    assert.deepEqual(toastTexts(), ['toast c']);

    // c is still tracked, so removing it clears it from the DOM
    notify.removeNotification(c);
    vi.advanceTimersByTime(EXIT_MS);
    assert.deepEqual(toastTexts(), []);
  });
});
