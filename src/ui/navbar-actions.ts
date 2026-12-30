import { escapeHtml } from '../util/escape-html';
import { renderGithubIcon, renderNavIcon, type NavIconName } from './nav-icons';
import { GITHUB_URL } from './about-links';
import { getLocale, LOCALES, setLocale, type Locale } from '../i18n/index';
import { formatCompactNumber, formatNumber } from '../i18n/fmt';
import { t } from '../i18n/messages';

/**
 * The navbar's action row, as data.
 *
 * Every entry renders through one of four shapes below, so an action cannot
 * end up with a different box, a different icon size, a missing tooltip or a
 * missing accessible label than its neighbours: the `label` field feeds both
 * the wrapper's `title` and the control's `aria-label`, and the button classes
 * come from the renderer, not the entry.
 *
 * An action may also carry a `shortLabel`, shown under its icon. A list with at
 * least one gets a chevron that hides and shows them, and wraps to more rows
 * where one is too narrow. The labels are there from the `md` breakpoint up.
 *
 * The list itself belongs to the app, not to this module. Element ids in it
 * are the contract with whatever wires the clicks up.
 */

interface CommonAction {
  /** Element id of the control itself. */
  id: string;
  /** Tooltip text and accessible name. */
  label: string;
  /** Consecutive entries sharing a group render in one tighter cluster. */
  group?: string;
}

/** Fields shared by every action that renders inside a tooltip wrapper. */
interface TooltippedAction extends CommonAction {
  /** Id for the count badge span; omitted means no badge. */
  badgeId?: string;
  /** Badge colour class; defaults to `NAVBAR_BADGE_COLOR`. */
  badgeClass?: string;
  /** Hidden below the `md` breakpoint, where the dock takes over. */
  desktopOnly?: boolean;
  /** Id on the wrapper holding the `title`, for tips that change at runtime. */
  tooltipId?: string;
  /** One or two words shown under the icon while the labels are expanded. */
  shortLabel?: string;
}

export interface IconAction extends TooltippedAction {
  kind: 'icon';
  icon: string;
  disabled?: boolean;
  onclick?: string;
}

export interface LinkAction extends TooltippedAction {
  kind: 'link';
  icon: string;
  href: string;
  /** Opens in a new tab, with the matching `rel`. */
  external?: boolean;
}

export interface ToggleAction extends TooltippedAction {
  kind: 'toggle';
  /** Shown when the checkbox is checked / unchecked. */
  iconOn: string;
  iconOff: string;
  /** Class the controlling module delegates on (e.g. `theme-controller`). */
  inputClass: string;
  value?: string;
}

export interface LabeledAction extends CommonAction {
  kind: 'labeled';
  icon: string;
  /** Button style, e.g. `btn-primary`. */
  btnClass: string;
  disabled?: boolean;
  /** Id on the label span, for a label written at runtime. */
  labelId?: string;
}

/**
 * The language menu. Shows the active locale's code and lists the others by
 * their own names; picking one stores it and reloads. The label comes from the
 * catalog, so the entry carries none.
 */
export interface LocaleAction extends Omit<TooltippedAction, 'label'> {
  kind: 'locale';
}

export type NavbarAction =
  IconAction | LinkAction | ToggleAction | LabeledAction | LocaleAction;

/** The app's source repo on GitHub, opened in a new tab. */
export function githubAction(repo: string): LinkAction {
  return {
    kind: 'link',
    id: 'github-link',
    label: t('nav.github'),
    icon: renderGithubIcon(),
    href: `${GITHUB_URL}/${repo}`,
    external: true,
  };
}

const ICON_BTN_CLASS = 'btn btn-ghost btn-sm btn-square';

const LABELS_STORAGE_KEY = 'navbar-labels';
const LABELS_TOGGLE_ID = 'navbar-labels-toggle';

/** The label under an icon; `app-shell.css` shows and hides it. */
function renderShortLabel(text: string | undefined): string {
  return text ? `<span class="nav-short-label">${escapeHtml(text)}</span>` : '';
}

/** Each locale's name in its own language. */
const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  fr: 'Français',
  de: 'Deutsch',
};

/** A focus-driven daisyUI dropdown; a div trigger keeps it working in Safari. */
function renderLocaleMenu(
  id: string,
  label: string,
  shortLabel: string
): string {
  const current = getLocale();
  const options = LOCALES.filter((locale) => locale !== current)
    .map(
      (locale) =>
        `<li><button type="button" lang="${locale}" data-locale-option="${locale}">${LOCALE_NAMES[locale]}</button></li>`
    )
    .join('');
  return (
    `<div class="dropdown dropdown-end">` +
    `<div id="${id}" tabindex="0" role="button" class="${ICON_BTN_CLASS} text-xs font-semibold" aria-label="${label}" aria-haspopup="menu">${current.toUpperCase()}${shortLabel}</div>` +
    `<ul tabindex="-1" class="dropdown-content menu bg-base-100 border border-base-300 rounded-box z-50 mt-1 w-36 p-2 shadow-lg">${options}</ul>` +
    `</div>`
  );
}

function renderAction(action: NavbarAction): string {
  const label = escapeHtml(
    action.kind === 'locale' ? t('locale.label') : action.label
  );

  if (action.kind === 'labeled') {
    const disabled = action.disabled ? ' disabled' : '';
    const labelId = action.labelId ? ` id="${action.labelId}"` : '';
    return `<button id="${action.id}" class="btn btn-sm ${action.btnClass}" aria-label="${label}"${disabled}>${action.icon}<span${labelId} class="hidden md:inline">${label}</span></button>`;
  }

  const shortLabel = renderShortLabel(action.shortLabel);
  let control: string;
  if (action.kind === 'toggle') {
    const faces =
      `<input type="checkbox" class="${action.inputClass}"${action.value ? ` value="${action.value}"` : ''} />` +
      `${action.iconOn}${action.iconOff}`;
    // `swap` stacks all its children in one cell, so a label goes beside it.
    control = shortLabel
      ? `<label id="${action.id}" class="${ICON_BTN_CLASS}" aria-label="${label}"><span class="swap swap-rotate">${faces}</span>${shortLabel}</label>`
      : `<label id="${action.id}" class="${ICON_BTN_CLASS} swap swap-rotate" aria-label="${label}">${faces}</label>`;
  } else if (action.kind === 'locale') {
    control = renderLocaleMenu(action.id, label, shortLabel);
  } else if (action.kind === 'link') {
    const target = action.external
      ? ' target="_blank" rel="noopener noreferrer"'
      : '';
    control = `<a id="${action.id}" href="${escapeHtml(action.href)}" class="${ICON_BTN_CLASS}" aria-label="${label}"${target}>${action.icon}${shortLabel}</a>`;
  } else {
    control =
      `<button id="${action.id}" class="${ICON_BTN_CLASS}" aria-label="${label}"` +
      `${action.onclick ? ` onclick="${action.onclick}"` : ''}` +
      `${action.disabled ? ' disabled' : ''}>${action.icon}${shortLabel}</button>`;
  }

  // The title sits on a wrapper: a disabled button gets no pointer events.
  const tooltipId = action.tooltipId ? ` id="${action.tooltipId}"` : '';
  const tooltip = `<div class="inline-block"${tooltipId} title="${label}">${control}</div>`;

  // The indicator only exists to anchor a badge; without one the tooltip
  // wrapper carries the responsive class itself.
  if (!action.badgeId) {
    return action.desktopOnly
      ? `<div class="indicator hidden md:inline-flex">${tooltip}</div>`
      : tooltip;
  }
  const indicatorClass = action.desktopOnly
    ? 'indicator hidden md:inline-flex'
    : 'indicator';
  const badgeClass = action.badgeClass ?? NAVBAR_BADGE_COLOR;
  return `<div class="${indicatorClass}"><span id="${action.badgeId}" class="${NAVBAR_BADGE_CLASS} ${badgeClass} hidden"></span>${tooltip}</div>`;
}

/** A navbar count badge's shape: small, low-contrast, tabular figures. */
export const NAVBAR_BADGE_CLASS =
  'indicator-item badge badge-xs font-normal tabular-nums';

/** Colour of a plain count badge, one that does not signal a problem. */
export const NAVBAR_BADGE_COLOR = 'badge-ghost';

/**
 * Show a count on a navbar badge: compact (`5K`, `1.2M`), with the full count
 * as its tooltip, hidden at zero. `color` replaces the badge's colour class.
 */
export function setNavbarBadge(
  id: string,
  count: number,
  color?: string
): void {
  const el = document.getElementById(id);
  if (!el) {
    return;
  }
  if (color) {
    el.className = `${NAVBAR_BADGE_CLASS} ${color}`;
  }
  el.textContent = formatCompactNumber(count);
  el.title = formatNumber(count);
  el.classList.toggle('hidden', count === 0);
}

function renderLabelsToggle(): string {
  return (
    `<div class="hidden md:inline-block">` +
    `<button type="button" id="${LABELS_TOGGLE_ID}" class="${ICON_BTN_CLASS}">` +
    `<svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m4.5 15.75 7.5-7.5 7.5 7.5" /></svg>` +
    `</button></div>`
  );
}

/** The map follows the navbar's height by itself: MapLibre observes its box. */
function applyLabelsState(container: HTMLElement, expanded: boolean): void {
  container.dataset.navLabels = expanded ? 'expanded' : 'collapsed';
  const toggle = container.querySelector(`#${LABELS_TOGGLE_ID}`);
  const label = t(expanded ? 'nav.hideLabels' : 'nav.showLabels');
  toggle?.setAttribute('aria-expanded', String(expanded));
  toggle?.setAttribute('aria-label', label);
  toggle?.parentElement?.setAttribute('title', label);
}

function wireLabels(container: HTMLElement): void {
  applyLabelsState(
    container,
    localStorage.getItem(LABELS_STORAGE_KEY) !== 'collapsed'
  );
  container
    .querySelector(`#${LABELS_TOGGLE_ID}`)
    ?.addEventListener('click', () => {
      const expanded = container.dataset.navLabels !== 'expanded';
      applyLabelsState(container, expanded);
      localStorage.setItem(
        LABELS_STORAGE_KEY,
        expanded ? 'expanded' : 'collapsed'
      );
    });
}

/**
 * Render every navbar action into the container, grouped clusters included.
 *
 * Clustering walks consecutive entries: two entries with the same `group` that
 * are not adjacent render as two separate clusters, so list order decides the
 * rows.
 */
export function renderNavbarActions(
  container: HTMLElement,
  actions: NavbarAction[]
): void {
  const parts: string[] = [];
  let index = 0;

  while (index < actions.length) {
    const action = actions[index];
    if (!action.group) {
      parts.push(renderAction(action));
      index += 1;
      continue;
    }

    const cluster: string[] = [];
    const { group } = action;
    while (index < actions.length && actions[index].group === group) {
      cluster.push(renderAction(actions[index]));
      index += 1;
    }
    parts.push(
      `<div class="flex items-center gap-1">${cluster.join('')}</div>`
    );
  }

  const hasLabels = actions.some(
    (action) => action.kind !== 'labeled' && action.shortLabel
  );
  if (hasLabels) {
    parts.push(renderLabelsToggle());
  }
  container.innerHTML = parts.join('');
  if (hasLabels) {
    wireLabels(container);
  } else {
    delete container.dataset.navLabels;
  }

  container
    .querySelectorAll<HTMLElement>('[data-locale-option]')
    .forEach((option) => {
      option.addEventListener('click', () => {
        setLocale(option.dataset.localeOption as Locale);
        window.location.reload();
      });
    });
}

/**
 * Fill the dock buttons' icon slots from the shared icon map. The dock keeps
 * its own markup (labels, active state); only the artwork is shared.
 */
export function renderDockIcons(icons: [string, NavIconName][]): void {
  for (const [id, icon] of icons) {
    const button = document.getElementById(id);
    if (!button) {
      continue;
    }
    button.insertAdjacentHTML(
      'afterbegin',
      renderNavIcon(icon, { sizeClass: 'size-5', strokeWidth: 1.5 })
    );
  }
}
