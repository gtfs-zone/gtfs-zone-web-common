/**
 * Instance list: the second level of a Check view.
 *
 * Every instance of one issue, with what a fix would change on each (old ->
 * new value, or a short text such as "delete"), a search box, and, when the
 * host passes actions, one button per action that runs on the selection
 * only. A click anywhere on a fixable row (outside its links) or Space on the
 * focused row toggles it; a selected row takes `SELECTED_ROW_CLASS` and a
 * check icon, a row with no fix is dimmed and says why in its tooltip. An
 * instance of a grouped problem (a duplicate cluster) lists its members
 * under it.
 *
 * Long lists collapse behind a "... and N more" button that expands them in
 * place: members past `MEMBERS_SHOWN`, and the `InstanceMore` parts of a
 * text. An expanded instance stays expanded when the list redraws.
 *
 * Ids are links to their page in the host app: the host gives each one an
 * `href`, in the label, the members and inside `InstanceText` parts. Links are
 * plain anchors, so their text can be selected and copied; a plain click goes
 * through `onOpen`, a modified click opens a new tab.
 *
 * The host supplies the instances and runs the actions; it confirms, writes
 * and then calls `setInstances` with the re-checked list. Selection survives a
 * filter change (the status line says how many selected rows the filter
 * hides) and `setInstances` drops ids that are gone. `reveal` scrolls one
 * instance into view on mount, with the whole list around it.
 *
 * Generic: no GTFS or app types, escaping only.
 */

import { escapeHtml } from '../util/escape-html';
import { fileNameLink } from '../gtfs/field';
import { formatNumber } from '../i18n/fmt';
import { t } from '../i18n/messages';
import { bindListSearch, mountLazyList, type LazyList } from './lazy-list';
import {
  expandMore,
  moreButtonOf,
  renderMoreItems,
  renderMoreText,
} from './more-list';
import { severityBadge, type IssueSeverity } from './issue-list';
import { SELECTED_ROW_CLASS } from './selectable-row';

/** Instances drawn per page. */
const INSTANCE_PAGE_SIZE = 100;

/** Members listed before the rest collapse behind "... and N more". */
const MEMBERS_SHOWN = 5;

/** An id in running text, linked to its page in the host app. */
export interface InstanceLink {
  text: string;
  href: string;
}

/**
 * The tail of a list in running text, collapsed behind "... and {count}
 * more". `more` carries its own leading separator (", d, e").
 */
export interface InstanceMore {
  more: readonly (string | InstanceLink)[];
  count: number;
}

/** Text whose ids link: plain strings, links and collapsed tails, in order. */
export type InstanceText =
  string | readonly (string | InstanceLink | InstanceMore)[];

/** What a fix would do to one instance. */
export type InstanceChange =
  { from: string; to: string } | { text: InstanceText };

export interface IssueInstanceMember {
  label: string;
  detail?: InstanceText;
  /** The member's page in the host app; omitted: plain text. */
  href?: string;
}

export interface IssueInstance {
  /** Stable across re-checks, so a selection can follow it. */
  id: string;
  label: string;
  detail?: InstanceText;
  /** Omitted: no automatic fix, the instance only links to its page. */
  change?: InstanceChange;
  members?: IssueInstanceMember[];
  /** The instance's page in the host app; omitted: plain text. */
  href?: string;
  /** The label is a GTFS file name: it links to the file's reference section. */
  file?: boolean;
  /**
   * A CSS color shown as a square before the label, e.g. to tie the row to
   * its mark in a host chart.
   */
  swatch?: string;
}

export interface InstanceAction {
  id: string;
  label: string;
  /** Deletes rows: the button is red. */
  destructive?: boolean;
}

export interface InstanceListState {
  needle: string;
  selected: string[];
}

export interface InstanceListOptions {
  title: string;
  severity: IssueSeverity;
  why?: string;
  /** A link to the rule the issue breaks, shown in the header; opens a new tab. */
  rule?: { href: string; text: string };
  /**
   * Host-owned controls shown above the search box, e.g. a setting the
   * instances depend on. The host keeps its listeners; the list only places it.
   */
  controls?: HTMLElement;
  instances: IssueInstance[];
  /** No actions: a read-only list, nothing selectable. */
  actions?: InstanceAction[];
  /** State to start from, e.g. restored from the URL. */
  initial?: Partial<InstanceListState>;
  /** Draw at least this many rows at once, to restore a scroll position. */
  initialRows?: number;
  /**
   * An instance id to bring into view once drawn: rows are drawn through it,
   * it is scrolled to the middle of the list and, if it toggles, focused.
   */
  reveal?: string;
  onBack?(): void;
  /**
   * A plain click on any link of an instance (label, member or text part).
   * Omitted: the link navigates on its own.
   */
  onOpen?(instance: IssueInstance, href: string): void;
  /** Runs one action on the selected ids. Buttons are disabled meanwhile. */
  onAction?(actionId: string, ids: string[]): void | Promise<void>;
  onStateChange?(state: InstanceListState): void;
}

export interface InstanceListHandle {
  /** Replaces the instances, keeping the selected ids still present. */
  setInstances(instances: IssueInstance[]): void;
  state(): InstanceListState;
  destroy(): void;
}

/** Elements inside a row that handle their own clicks. */
const INTERACTIVE = 'a, button, input, label, select, textarea';

/** Whether the document holds a text selection that starts inside `el`. */
function selectsTextIn(el: HTMLElement): boolean {
  const selection = el.ownerDocument.getSelection();
  return (
    selection !== null &&
    !selection.isCollapsed &&
    selection.anchorNode !== null &&
    el.contains(selection.anchorNode)
  );
}

/** Whether the instance has an automatic fix, so it can be selected. */
function isFixable(instance: IssueInstance): boolean {
  return instance.change !== undefined;
}

function partText(part: string | InstanceLink): string {
  return typeof part === 'string' ? part : part.text;
}

/** The text of `InstanceText`, links and collapsed tails included. */
export function instanceText(text: InstanceText): string {
  return typeof text === 'string'
    ? text
    : text
        .map((part) =>
          typeof part === 'object' && 'more' in part
            ? part.more.map(partText).join('')
            : partText(part)
        )
        .join('');
}

/**
 * The text of `InstanceText` with each collapsed tail as "... and N more",
 * for places that cannot expand it (a tooltip).
 */
export function instanceSummary(text: InstanceText): string {
  return typeof text === 'string'
    ? text
    : text
        .map((part) =>
          typeof part === 'object' && 'more' in part
            ? ` ${t('list.andMore', { count: part.count })}`
            : partText(part)
        )
        .join('');
}

function changeText(change: InstanceChange): string {
  return 'text' in change
    ? instanceText(change.text)
    : `${change.from} -> ${change.to}`;
}

/** Whether an instance matches a needle, already trimmed and lowercased. */
export function matchInstance(
  instance: IssueInstance,
  needle: string
): boolean {
  const parts = [
    instance.label,
    instance.detail ? instanceText(instance.detail) : '',
    instance.change ? changeText(instance.change) : '',
    ...(instance.members ?? []).map(
      (m) => `${m.label} ${m.detail ? instanceText(m.detail) : ''}`
    ),
  ];
  return parts.join(' ').toLowerCase().includes(needle);
}

/**
 * One id, linked when it has an `href`. Not draggable, so a drag over it
 * selects its text instead of dragging the link.
 */
function renderLink(
  text: string,
  href: string | undefined,
  index: number
): string {
  return href
    ? `<a href="${escapeHtml(href)}" class="link link-hover" draggable="false" data-instance-open="${index}">${escapeHtml(text)}</a>`
    : `<span>${escapeHtml(text)}</span>`;
}

function renderPart(part: string | InstanceLink, index: number): string {
  return typeof part === 'string'
    ? escapeHtml(part)
    : renderLink(part.text, part.href, index);
}

function renderText(
  text: InstanceText,
  index: number,
  expanded: boolean
): string {
  if (typeof text === 'string') {
    return escapeHtml(text);
  }
  return text
    .map((part) => {
      if (typeof part === 'object' && 'more' in part) {
        const rest = part.more.map((p) => renderPart(p, index)).join('');
        return expanded ? rest : renderMoreText('', rest, part.count);
      }
      return renderPart(part, index);
    })
    .join('');
}

function renderChange(
  change: InstanceChange,
  index: number,
  expanded: boolean
): string {
  if ('text' in change) {
    return `<span class="text-xs">${renderText(change.text, index, expanded)}</span>`;
  }
  return `<span class="text-xs"><span class="line-through opacity-60">${escapeHtml(change.from)}</span> -&gt; <span>${escapeHtml(change.to)}</span></span>`;
}

function renderMembers(
  instance: IssueInstance,
  index: number,
  expanded: boolean
): string {
  if (!instance.members || instance.members.length === 0) {
    return '';
  }
  const lines = instance.members.map((member) => {
    const detail = member.detail
      ? ` <span class="opacity-50">${renderText(member.detail, index, expanded)}</span>`
      : '';
    return `<li>${renderLink(member.label, member.href, index)}${detail}</li>`;
  });
  const items = expanded
    ? lines.join('')
    : renderMoreItems(lines, MEMBERS_SHOWN);
  return `<ul class="ml-4 list-disc list-inside text-xs opacity-80">${items}</ul>`;
}

/** Heroicons v2 `check`, shown on a selected row. */
const CHECK_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" class="size-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 6 6 9-13.5" /></svg>';

const ROW_CLASS = 'flex items-start gap-2 py-1 px-1';
const TOGGLE_ROW_CLASS =
  'rounded cursor-pointer focus-visible:outline-2 focus-visible:outline-primary';

/** Shows or clears a toggle row's selection: highlight, check icon, ARIA. */
function paintSelected(row: HTMLElement, on: boolean): void {
  for (const cls of SELECTED_ROW_CLASS.split(' ')) {
    row.classList.toggle(cls, on);
  }
  // The highlight replaces the hover background, as in the option picker.
  row.classList.toggle('hover:bg-base-200', !on);
  row.setAttribute('aria-checked', String(on));
  row.querySelector('[data-instance-mark]')?.classList.toggle('invisible', !on);
}

/**
 * One instance row. `selectable` adds the check icon column, shown when
 * `checked`; `expanded` draws every list in full instead of collapsing it
 * behind "... and N more".
 */
export function renderInstanceRow(
  instance: IssueInstance,
  index: number,
  selectable: boolean,
  checked: boolean,
  expanded = false
): string {
  // A fixable row toggles on click and on Space, so it takes focus.
  const fixable = selectable && isFixable(instance);
  const toggle = fixable
    ? ` data-instance-toggle="${index}" tabindex="0" role="checkbox" aria-checked="${checked}"`
    : '';
  // A row with no fix is dimmed and gives the reason on hover.
  const noFix = selectable && !fixable;
  const rowClass = fixable
    ? `${ROW_CLASS} ${TOGGLE_ROW_CLASS} ${checked ? SELECTED_ROW_CLASS : 'hover:bg-base-200'}`
    : noFix
      ? `${ROW_CLASS} opacity-50`
      : ROW_CLASS;
  const tip = noFix ? ` title="${escapeHtml(t('instance.noFix'))}"` : '';
  const mark = selectable
    ? `<span class="shrink-0 mt-0.5 text-primary${fixable && checked ? '' : ' invisible'}" data-instance-mark>${fixable ? CHECK_ICON : '<span class="block size-4"></span>'}</span>`
    : '';
  const detail = instance.detail
    ? ` <span class="text-xs opacity-50">${renderText(instance.detail, index, expanded)}</span>`
    : '';
  const swatch = instance.swatch
    ? `<span class="inline-block size-2.5 rounded-sm mr-1.5" style="background: ${escapeHtml(instance.swatch)}" aria-hidden="true"></span>`
    : '';
  const change = instance.change
    ? renderChange(instance.change, index, expanded)
    : '';
  return `
    <li class="${rowClass}" data-instance-row="${index}"${toggle}${tip}>
      ${mark}
      <div class="min-w-0 flex-1">
        <div class="text-sm">${swatch}${instance.file && !instance.href ? fileNameLink(instance.label) : renderLink(instance.label, instance.href, index)}${detail}</div>
        ${change}
        ${renderMembers(instance, index, expanded)}
      </div>
    </li>
  `;
}

function renderShell(options: InstanceListOptions): string {
  const back = options.onBack
    ? `<button type="button" class="btn btn-ghost btn-sm" data-instance-back>${escapeHtml(t('instance.back'))}</button>`
    : '';
  const why = options.why
    ? `<p class="text-xs opacity-60">${escapeHtml(options.why)}</p>`
    : '';
  const rule = options.rule
    ? `<a class="link link-hover text-xs shrink-0" href="${escapeHtml(options.rule.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(options.rule.text)}</a>`
    : '';
  const selectable = (options.actions ?? []).length > 0;
  const selectTools = selectable
    ? `
      <button type="button" class="btn btn-ghost btn-xs" data-instance-select-matching></button>
      <button type="button" class="btn btn-ghost btn-xs" data-instance-clear>${escapeHtml(t('instance.clear'))}</button>
    `
    : '';
  const actions = (options.actions ?? [])
    .map(
      (action) =>
        `<button type="button" class="btn btn-sm ${action.destructive ? 'btn-error' : 'btn-primary'}" data-instance-action="${escapeHtml(action.id)}" data-label="${escapeHtml(action.label)}"></button>`
    )
    .join('');
  return `
    <div class="flex flex-col gap-2 min-h-0 h-full">
      <div class="flex items-center gap-2">
        ${back}
        <h3 class="font-semibold text-sm flex-1 min-w-0">${escapeHtml(options.title)}</h3>
        <span data-instance-count></span>
        ${rule}
      </div>
      ${why}
      ${options.controls ? '<div data-instance-controls></div>' : ''}
      <div class="flex flex-wrap items-center gap-2">
        <input type="search" class="input input-sm w-full max-w-xs" data-instance-search placeholder="${escapeHtml(t('list.search'))}" />
        ${selectTools}
      </div>
      <p class="text-xs opacity-60" data-instance-selection></p>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <ul class="divide-y divide-base-200" data-instance-list></ul>
      </div>
      ${actions ? `<div class="flex flex-wrap justify-end gap-2">${actions}</div>` : ''}
    </div>
  `;
}

/** Mounts the list on `root`, replacing its contents. */
export function mountInstanceList(
  root: HTMLElement,
  options: InstanceListOptions
): InstanceListHandle {
  const tag = `[InstanceList ${options.title}]`;
  const selectable = (options.actions ?? []).length > 0;
  let instances = options.instances;
  let needle = options.initial?.needle ?? '';
  const selected = new Set<string>(options.initial?.selected ?? []);
  // Instances whose "... and N more" was clicked, by id.
  const expanded = new Set<string>();
  let busy = false;

  root.innerHTML = renderShell(options);
  const q = <E extends Element>(selector: string): E | null =>
    root.querySelector<E>(selector);
  const listEl = q<HTMLElement>('[data-instance-list]');
  const search = q<HTMLInputElement>('[data-instance-search]');
  if (!listEl || !search) {
    throw new Error(`${tag} shell is missing its list or search box`);
  }
  search.value = needle;
  if (options.controls) {
    q<HTMLElement>('[data-instance-controls]')!.append(options.controls);
  }

  const indexes = (): number[] => instances.map((_, i) => i);
  const matching = (): IssueInstance[] => {
    const n = needle.trim().toLowerCase();
    return n ? instances.filter((i) => matchInstance(i, n)) : instances;
  };

  // Only without a needle: a filtered list may not hold the revealed row.
  let revealIndex = needle.trim()
    ? -1
    : instances.findIndex((i) => i.id === options.reveal);
  if (options.reveal !== undefined && revealIndex === -1) {
    console.warn(`${tag} cannot reveal ${options.reveal}`);
  }

  /** Scrolls the row to reveal into view once its page is drawn. */
  const afterAppend = (nodes: Element[]): void => {
    if (revealIndex === -1) {
      return;
    }
    const row = nodes.find(
      (node) =>
        node instanceof HTMLElement &&
        node.dataset.instanceRow === String(revealIndex)
    );
    if (!(row instanceof HTMLElement)) {
      return;
    }
    revealIndex = -1;
    row.scrollIntoView({ block: 'center' });
    if (row.tabIndex >= 0) {
      row.focus({ preventScroll: true });
    }
    console.log(`${tag} revealed ${options.reveal}`);
  };

  const lazy: LazyList<number> = mountLazyList<number>(listEl, {
    name: `instances ${options.title}`,
    items: indexes(),
    pageSize: INSTANCE_PAGE_SIZE,
    initialNeedle: needle,
    initialRows: Math.max(options.initialRows ?? 0, revealIndex + 1),
    afterAppend,
    empty: t('instance.none'),
    renderPage: (slice) =>
      slice
        .map((i) =>
          renderInstanceRow(
            instances[i],
            i,
            selectable,
            selected.has(instances[i].id),
            expanded.has(instances[i].id)
          )
        )
        .join(''),
    match: (i, n) => matchInstance(instances[i], n),
  });

  const emitState = (): void => {
    options.onStateChange?.({ needle, selected: [...selected] });
  };

  /** Counts, the selection line and the button states. */
  const refreshControls = (): void => {
    const count = q<HTMLElement>('[data-instance-count]');
    if (count) {
      count.innerHTML = severityBadge(options.severity, instances.length);
    }
    if (!selectable) {
      return;
    }
    const fixableMatching = matching().filter(isFixable);
    const visible = new Set(matching().map((i) => i.id));
    const hidden = [...selected].filter((id) => !visible.has(id)).length;
    const line = q<HTMLElement>('[data-instance-selection]');
    if (line) {
      line.textContent =
        hidden > 0
          ? t('instance.selectedHidden', {
              count: selected.size,
              hidden: formatNumber(hidden),
            })
          : t('instance.selected', { count: selected.size });
    }
    const selectMatching = q<HTMLButtonElement>(
      '[data-instance-select-matching]'
    );
    if (selectMatching) {
      selectMatching.textContent = t('instance.selectMatching', {
        count: fixableMatching.length,
      });
      selectMatching.disabled = busy || fixableMatching.length === 0;
    }
    const clear = q<HTMLButtonElement>('[data-instance-clear]');
    if (clear) {
      clear.disabled = busy || selected.size === 0;
    }
    root
      .querySelectorAll<HTMLButtonElement>('[data-instance-action]')
      .forEach((button) => {
        button.textContent = `${button.dataset.label ?? ''} (${formatNumber(selected.size)})`;
        button.disabled = busy || selected.size === 0;
        button.title = busy
          ? t('instance.running')
          : selected.size === 0
            ? t('instance.selectFirst')
            : '';
      });
  };

  /** Paints the drawn rows to match `selected`. */
  const syncRows = (): void => {
    root
      .querySelectorAll<HTMLElement>('[data-instance-toggle]')
      .forEach((row) => {
        const instance = instances[Number(row.dataset.instanceToggle)];
        paintSelected(row, instance !== undefined && selected.has(instance.id));
      });
  };

  const unbindSearch = bindListSearch(search, (value) => {
    needle = value;
    lazy.setNeedle(value);
    refreshControls();
    emitState();
  });

  const runAction = async (actionId: string): Promise<void> => {
    if (busy || selected.size === 0 || !options.onAction) {
      return;
    }
    const ids = [...selected];
    console.log(`${tag} ${actionId} on ${ids.length} selected`);
    busy = true;
    refreshControls();
    try {
      await options.onAction(actionId, ids);
    } catch (error) {
      console.error(`${tag} ${actionId} failed:`, error);
    } finally {
      busy = false;
      refreshControls();
    }
  };

  /** Flips one row's selection and repaints it. */
  const toggleRow = (row: HTMLElement): void => {
    const index = Number(row.dataset.instanceToggle);
    const instance = instances[index];
    if (!instance || busy) {
      return;
    }
    if (selected.has(instance.id)) {
      selected.delete(instance.id);
    } else {
      selected.add(instance.id);
    }
    paintSelected(row, selected.has(instance.id));
    refreshControls();
    emitState();
  };

  const onClick = (event: Event): void => {
    const target = event.target as Element;
    if (target.closest('[data-instance-back]')) {
      options.onBack?.();
      return;
    }
    if (target.closest('[data-instance-select-matching]')) {
      matching()
        .filter(isFixable)
        .forEach((i) => selected.add(i.id));
      syncRows();
      refreshControls();
      emitState();
      return;
    }
    if (target.closest('[data-instance-clear]')) {
      selected.clear();
      syncRows();
      refreshControls();
      emitState();
      return;
    }
    const more = moreButtonOf(event);
    const moreRow = more?.closest<HTMLElement>('[data-instance-row]');
    if (more && moreRow) {
      const instance = instances[Number(moreRow.dataset.instanceRow)];
      if (instance) {
        expanded.add(instance.id);
      }
      expandMore(more);
      return;
    }
    const action = target.closest<HTMLElement>('[data-instance-action]');
    if (action?.dataset.instanceAction) {
      void runAction(action.dataset.instanceAction);
      return;
    }
    const open = target.closest<HTMLAnchorElement>('[data-instance-open]');
    if (open) {
      const instance = instances[Number(open.dataset.instanceOpen)];
      const href = open.getAttribute('href');
      // A modified click keeps the browser's own handling (a new tab).
      const plain =
        event instanceof MouseEvent &&
        event.button === 0 &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey;
      if (!instance || href === null || !plain || !options.onOpen) {
        return;
      }
      event.preventDefault();
      options.onOpen(instance, href);
      return;
    }
    const row = target.closest<HTMLElement>('[data-instance-toggle]');
    // Links keep their own behaviour; a drag that selects
    // text in the row is not a click on it.
    if (!row || target.closest(INTERACTIVE) || selectsTextIn(row)) {
      return;
    }
    toggleRow(row);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const row = event.target as HTMLElement;
    if (event.key !== ' ' || !row.matches('[data-instance-toggle]')) {
      return;
    }
    event.preventDefault();
    toggleRow(row);
  };

  root.addEventListener('click', onClick);
  root.addEventListener('keydown', onKeyDown);
  refreshControls();

  return {
    setInstances(next: IssueInstance[]): void {
      instances = next;
      const present = new Set(next.filter(isFixable).map((i) => i.id));
      for (const id of [...selected]) {
        if (!present.has(id)) {
          selected.delete(id);
        }
      }
      console.log(
        `${tag} ${next.length} instances, ${selected.size} still selected`
      );
      lazy.setItems(indexes(), { keep: true });
      refreshControls();
      emitState();
    },
    state: () => ({ needle, selected: [...selected] }),
    destroy(): void {
      unbindSearch();
      lazy.destroy();
      root.removeEventListener('click', onClick);
      root.removeEventListener('keydown', onKeyDown);
    },
  };
}
