// @vitest-environment happy-dom
/**
 * Holds: the navbar shows labels only for a list with a `shortLabel`; they are
 * expanded on a first visit, the chevron hides and shows them, and the choice
 * is kept in `localStorage`. Element ids, badges and disabled wrappers are the
 * same with and without. Documented in src/ui/navbar-actions.ts and in
 * AGENTS.md (UI conventions).
 */
import { beforeEach, describe, it } from 'vitest';
import assert from 'node:assert/strict';

import {
  renderNavbarActions,
  setNavbarBadge,
  type NavbarAction,
} from '../src/ui/navbar-actions';

const LABELS = ['Check', 'Theme', 'Language', 'Source', 'Undo'];

const actions = (labelled: boolean): NavbarAction[] => {
  const short = (i: number) => (labelled ? { shortLabel: LABELS[i] } : {});
  return [
    {
      kind: 'icon',
      id: 'check',
      label: 'Check feed',
      icon: '<svg></svg>',
      badgeId: 'check-badge',
      ...short(0),
    },
    {
      kind: 'toggle',
      id: 'theme',
      label: 'Toggle theme',
      iconOn: '<svg class="swap-on"></svg>',
      iconOff: '<svg class="swap-off"></svg>',
      inputClass: 'theme-controller',
      ...short(1),
    },
    { kind: 'locale', id: 'locale', ...short(2) },
    {
      kind: 'link',
      id: 'source',
      label: 'Source',
      icon: '<svg></svg>',
      href: '#',
      ...short(3),
    },
    {
      kind: 'icon',
      id: 'undo',
      label: 'Nothing to undo',
      icon: '<svg></svg>',
      tooltipId: 'undo-tip',
      disabled: true,
      group: 'history',
      ...short(4),
    },
    {
      kind: 'labeled',
      id: 'load',
      label: 'Load',
      icon: '<svg></svg>',
      btnClass: 'btn-primary',
    },
  ];
};

function mount(labelled: boolean): HTMLElement {
  document.body.innerHTML = '<div id="navbar-actions"></div>';
  const container = document.getElementById('navbar-actions')!;
  renderNavbarActions(container, actions(labelled));
  return container;
}

const chevron = () =>
  document.querySelector<HTMLElement>('#navbar-labels-toggle')!;

beforeEach(() => localStorage.clear());

describe('navbar labels', () => {
  it('are absent, chevron included, unless an action has one', () => {
    const container = mount(false);
    assert.equal(chevron(), null);
    assert.equal(container.dataset.navLabels, undefined);
    assert.equal(container.querySelector('.nav-short-label'), null);
  });

  it('are inside their controls and expanded on a first visit', () => {
    const container = mount(true);
    assert.equal(container.dataset.navLabels, 'expanded');
    assert.deepEqual(
      ['check', 'theme', 'locale', 'source', 'undo'].map(
        (id) => document.querySelector(`#${id} > .nav-short-label`)?.textContent
      ),
      LABELS
    );
    assert.equal(chevron().getAttribute('aria-expanded'), 'true');
    assert.equal(chevron().getAttribute('aria-label'), 'Hide button labels');
  });

  it('collapse, expand and stay as they were left', () => {
    let container = mount(true);
    chevron().click();
    assert.equal(container.dataset.navLabels, 'collapsed');
    assert.equal(chevron().getAttribute('aria-expanded'), 'false');
    assert.equal(chevron().getAttribute('aria-label'), 'Show button labels');
    container = mount(true);
    assert.equal(container.dataset.navLabels, 'collapsed');
    chevron().click();
    assert.equal(container.dataset.navLabels, 'expanded');
    assert.equal(mount(true).dataset.navLabels, 'expanded');
  });

  it('leave names, badges, tips, toggles and disabled buttons working', () => {
    for (const labelled of [false, true]) {
      mount(labelled);
      setNavbarBadge('check-badge', 5000);
      const badge = document.getElementById('check-badge')!;
      assert.equal(badge.textContent, '5K');
      assert.ok(!badge.classList.contains('hidden'));
      assert.equal(
        document.getElementById('check')!.getAttribute('aria-label'),
        'Check feed'
      );
      assert.equal(
        document.getElementById('undo-tip')!.title,
        'Nothing to undo'
      );
      assert.ok(document.querySelector<HTMLButtonElement>('#undo')!.disabled);
      const input = document.querySelector<HTMLInputElement>(
        '#theme .theme-controller'
      )!;
      assert.ok(input.closest('.swap')?.querySelector('.swap-on'));
      document.getElementById('theme')!.click();
      assert.ok(input.checked);
    }
  });
});
