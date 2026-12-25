// @vitest-environment happy-dom
/**
 * Holds: tooltips are drawn in one permanent host in `body`, so opening and
 * closing one never changes the children of `body`; the tooltip is gone from
 * the host once closed, and the `title` is back. Documented in
 * src/util/tooltip-position.ts.
 */
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import { initFieldTooltipPortal } from '../src/util/tooltip-position';

const over = (el: Element) =>
  el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
const tooltip = () => document.querySelector('.field-tooltip-portal');

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
});
afterEach(() => vi.useRealTimers());

describe('tooltip host', () => {
  it('is the only thing added to body, however many tooltips open', () => {
    initFieldTooltipPortal();
    document.body.insertAdjacentHTML(
      'beforeend',
      '<button id="a" title="First">A</button><div class="modal"><button id="b" title="Second">B</button></div>'
    );
    const [a, b] = ['a', 'b'].map((id) => document.getElementById(id)!);
    over(a);
    vi.runAllTimers();
    const children = [...document.body.children];
    assert.equal(tooltip()?.textContent, 'First');
    assert.ok(tooltip()?.parentElement?.matches('body > .field-tooltip-host'));

    over(b);
    assert.equal(tooltip()?.textContent, 'Second');
    assert.equal(a.title, 'First');
    over(document.body);
    vi.runAllTimers();
    assert.equal(tooltip(), null);
    assert.equal(b.title, 'Second');
    assert.deepEqual([...document.body.children], children);
    assert.equal(document.querySelectorAll('.field-tooltip-host').length, 1);
  });

  it('keeps the modal the last child of body', () => {
    initFieldTooltipPortal();
    const button = document.createElement('button');
    button.title = 'Before';
    document.body.append(button);
    over(button);
    vi.runAllTimers();
    const modal = document.createElement('div');
    modal.innerHTML = '<button title="Tip">B</button>';
    document.body.append(modal);
    over(modal.firstElementChild!);
    vi.runAllTimers();
    assert.equal(tooltip()?.textContent, 'Tip');
    assert.equal(document.body.lastElementChild, modal);
  });
});
