// @vitest-environment happy-dom
/**
 * Holds: the browser's own tooltip never shows. A hovered `title` moves into
 * `data-tip-text` (and back when the pointer leaves) and is drawn by the
 * portal as escaped text; an icon-only element keeps its accessible name.
 * Documented in this repo's AGENTS.md (UI conventions) and in
 * `src/util/tooltip-position.ts`.
 */
import { afterEach, beforeAll, beforeEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import { initFieldTooltipPortal } from '../src/util/tooltip-position';

const PORTAL = '.field-tooltip-portal';

function over(el: Element): void {
  el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
}

function out(el: Element, to: Element): void {
  el.dispatchEvent(
    new PointerEvent('pointerout', { bubbles: true, relatedTarget: to })
  );
  over(to);
}

function portal(): HTMLElement | null {
  return document.querySelector<HTMLElement>(PORTAL);
}

beforeAll(() => {
  initFieldTooltipPortal();
});

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = `
    <div id="outside">outside</div>
    <button id="icon" title="Delete &lt;b&gt;stop&lt;/b&gt;&#10;second line"><svg></svg></button>
    <button id="text" title="Saves the feed">Save</button>
    <button id="named" title="Zoom in" aria-label="Zoom"></button>
    <div id="wrap" title="Nothing to undo"><button id="undo" aria-label="Undo" disabled><svg></svg></button></div>
    <span id="html" class="field-tooltip-trigger" tabindex="0" data-tooltip-content="&lt;b&gt;bold&lt;/b&gt;">i</span>
  `;
});

afterEach(() => {
  const outside = document.getElementById('outside')!;
  for (const el of document.querySelectorAll('button, span')) {
    out(el, outside);
  }
  vi.runAllTimers();
  vi.useRealTimers();
});

function byId(id: string): HTMLElement {
  return document.getElementById(id)!;
}

describe('title tooltips', () => {
  it('moves the title at once and shows it as escaped text', () => {
    const icon = byId('icon');
    over(icon.querySelector('svg')!);
    assert.equal(icon.hasAttribute('title'), false);
    assert.equal(
      icon.getAttribute('data-tip-text'),
      'Delete <b>stop</b>\nsecond line'
    );
    assert.equal(portal(), null);

    vi.advanceTimersByTime(200);
    const shown = portal();
    assert.ok(shown);
    assert.equal(shown.textContent, 'Delete <b>stop</b>\nsecond line');
    assert.equal(shown.querySelector('b'), null);
    assert.ok(shown.classList.contains('whitespace-pre-line'));
  });

  it('restores the title when the pointer leaves', () => {
    const icon = byId('icon');
    over(icon);
    vi.advanceTimersByTime(200);
    out(icon, byId('outside'));
    vi.advanceTimersByTime(200);
    assert.equal(portal(), null);
    assert.equal(icon.getAttribute('title'), 'Delete <b>stop</b>\nsecond line');
    assert.equal(icon.hasAttribute('data-tip-text'), false);
  });

  it('restores the title when the pointer leaves before the tooltip shows', () => {
    const text = byId('text');
    over(text);
    out(text, byId('outside'));
    vi.advanceTimersByTime(500);
    assert.equal(portal(), null);
    assert.equal(text.getAttribute('title'), 'Saves the feed');
  });

  it('keeps the accessible name of an icon-only element', () => {
    const icon = byId('icon');
    over(icon);
    assert.equal(
      icon.getAttribute('aria-label'),
      'Delete <b>stop</b>\nsecond line'
    );
    out(icon, byId('outside'));
    vi.advanceTimersByTime(200);
    assert.equal(icon.hasAttribute('aria-label'), false);
  });

  it('leaves aria-label alone on elements with text or their own label', () => {
    const text = byId('text');
    over(text);
    assert.equal(text.hasAttribute('aria-label'), false);
    const named = byId('named');
    out(text, named);
    assert.equal(named.getAttribute('aria-label'), 'Zoom');
    out(named, byId('outside'));
    vi.advanceTimersByTime(200);
    assert.equal(named.getAttribute('aria-label'), 'Zoom');
    assert.equal(named.getAttribute('title'), 'Zoom in');
  });

  it('shows a wrapper title around a disabled control, which keeps its name', () => {
    const wrap = byId('wrap');
    over(wrap);
    vi.advanceTimersByTime(200);
    assert.equal(portal()?.textContent, 'Nothing to undo');
    assert.equal(wrap.hasAttribute('aria-label'), false);
    assert.equal(byId('undo').getAttribute('aria-label'), 'Undo');
  });

  it('moves a title set by code while held and updates the tooltip', async () => {
    const text = byId('text');
    over(text);
    vi.advanceTimersByTime(200);
    text.title = 'Saved';
    await Promise.resolve();
    assert.equal(text.hasAttribute('title'), false);
    assert.equal(text.getAttribute('data-tip-text'), 'Saved');
    assert.equal(portal()?.textContent, 'Saved');
    out(text, byId('outside'));
    vi.advanceTimersByTime(200);
    assert.equal(text.getAttribute('title'), 'Saved');
  });

  it('hides on press and keeps the title held until the pointer leaves', () => {
    const text = byId('text');
    over(text);
    vi.advanceTimersByTime(200);
    text.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    assert.equal(portal(), null);
    assert.equal(text.hasAttribute('title'), false);
    out(text, byId('outside'));
    vi.advanceTimersByTime(200);
    assert.equal(text.getAttribute('title'), 'Saves the feed');
  });

  it('swaps straight to the next title while one is open', () => {
    const text = byId('text');
    over(text);
    vi.advanceTimersByTime(200);
    const icon = byId('icon');
    out(text, icon);
    assert.equal(text.getAttribute('title'), 'Saves the feed');
    assert.equal(portal()?.textContent, 'Delete <b>stop</b>\nsecond line');
  });
});

describe('HTML triggers', () => {
  it('still render their markup', () => {
    over(byId('html'));
    vi.advanceTimersByTime(200);
    assert.ok(portal()?.querySelector('b'));
  });
});
