/**
 * The help viewer: a sidebar of registered pages grouped by their group, and
 * one rendered page in the content pane. Modelled directly on
 * `fares-modal.ts`: adding a page is an entry in the app's registry, not a new
 * renderer.
 *
 * The registry itself belongs to the app, not to this module: each one has its
 * own pages, its own groups and its own copy. It arrives through
 * `setHelpPages` during boot, which also keeps this module from importing the
 * page data that imports its render helpers back.
 */

import { showSidebarModal } from './sidebar-modal';
import { moduleState } from '../util/module-state';
import { escapeHtml } from '../util/escape-html';
import { t } from '../i18n/messages';

/** One help page, as the viewer needs to see it. */
export interface HelpPageEntry {
  id: string;
  /** Sidebar entry text. */
  label: string;
  /** Which group the entry sorts under; must appear in the group order. */
  group: string;
  /** Heading above the rendered pane. */
  title: string;
  render(): string;
  /**
   * Marks a page that is auto-shown once at its trigger and afterwards only
   * reachable from the Guide menu. Pages without it are reference-only.
   */
  showOnce?: boolean;
}

const shared = moduleState('ui/help-modal', () => ({
  pages: [] as HelpPageEntry[],
  groupOrder: [] as string[],
  // Open state, so F1 (and a second click on Guide) cannot stack a duplicate
  // modal on top of the one already showing.
  open: false,
}));

/** Hand the viewer this app's pages and the order to group them in. Called once, during boot. */
export function setHelpPages(pages: HelpPageEntry[], groups: string[]): void {
  shared.pages = pages;
  shared.groupOrder = groups;
}

function findHelpPage(id: string): HelpPageEntry | undefined {
  return shared.pages.find((page) => page.id === id);
}

/** The shared groups are translated; an app's own group shows as given. */
function groupLabel(group: string): string {
  return group === 'Getting Started' || group === 'Reference'
    ? t(`help.group.${group}`)
    : group;
}

function shownKey(id: string): string {
  return `help.${id}.seen`;
}

/**
 * Whether an auto-shown help page has already been shown. `localStorage`
 * failing (private browsing, quota) must never block boot, so any error here
 * also means "show it".
 */
function alreadySeen(id: string): boolean {
  try {
    return localStorage.getItem(shownKey(id)) === '1';
  } catch {
    return false;
  }
}

function markSeen(id: string): void {
  try {
    localStorage.setItem(shownKey(id), '1');
  } catch {
    // Nothing to do: the page will simply show again next time.
  }
}

export interface HelpModalOptions {
  /**
   * Shown when the guide is opened as a gate before another modal (the shapes
   * and fares buttons). The action button reads this label instead of "Close"
   * so it is clear that dismissing the guide continues to the thing that was
   * gated, rather than merely closing a dialog.
   */
  continueLabel?: string;
  /** Size classes of the dialog. */
  boxClassName?: string;
  /**
   * Called on a sidebar click instead of switching, for an app that keeps the
   * open page in its URL. The app switches through `selectRef`.
   */
  onSelect?: (pageId: string) => void;
  /**
   * Filled in with a callback that switches to a page. No page switches back
   * to the one the guide opened on.
   */
  selectRef?: { select: (pageId?: string) => Promise<void> };
}

export async function showHelpModal(
  pageId?: string,
  options?: HelpModalOptions
): Promise<void> {
  if (shared.pages.length === 0 || shared.open) {
    return;
  }

  const initialId =
    pageId && findHelpPage(pageId) ? pageId : shared.pages[0].id;
  const sidebarSelect = { select: async (_id: string): Promise<void> => {} };
  if (options?.selectRef) {
    options.selectRef.select = (id) => sidebarSelect.select(id ?? initialId);
  }

  shared.open = true;
  try {
    await showSidebarModal({
      title: t('common.guide'),
      groupOrder: shared.groupOrder,
      groupLabel: groupLabel,
      initialId,
      boxClassName: options?.boxClassName ?? 'max-w-4xl w-11/12',
      variant: 'note',
      closeLabel: options?.continueLabel,
      onSelect: options?.onSelect,
      selectRef: sidebarSelect,
      entries: shared.pages.map((page) => ({
        id: page.id,
        label: page.label,
        group: page.group,
        paneTitle: page.title,
        renderPane: () =>
          Promise.resolve(
            `<div class="flex flex-col gap-3">${page.render()}</div>`
          ),
      })),
    });
  } finally {
    shared.open = false;
  }
}

/**
 * Wire every `[data-open-guide]` button inside `container` to open the help
 * page its attribute names (empty attribute: the first page).
 *
 * One implementation of the convention, called by the sidebar-modal scaffold
 * after each pane render and by page renderers after they build their markup.
 */
export function installGuideButtons(container: HTMLElement): void {
  container.querySelectorAll('[data-open-guide]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pageId = btn.getAttribute('data-open-guide') || undefined;
      void showHelpModal(pageId);
    });
  });
}

/**
 * Show a page the first time its trigger fires, then never again. Returns
 * whether it was shown, so a caller gating another modal knows if it awaited.
 *
 * The page is marked seen before it opens, so a reload mid-modal still counts.
 */
export async function showHelpPageOnce(
  pageId: string,
  options?: HelpModalOptions
): Promise<boolean> {
  const page = findHelpPage(pageId);
  if (!page?.showOnce || alreadySeen(pageId)) {
    return false;
  }
  markSeen(pageId);
  await showHelpModal(pageId, options);
  return true;
}

// ─── Shared render helpers for page content ────────────────────────────────

export function eyebrow(text: string): string {
  return `<div class="eyebrow text-xs font-semibold tracking-[0.18em] uppercase text-primary">${escapeHtml(text)}</div>`;
}

export function lede(text: string): string {
  return `<p class="text-sm text-base-content/70">${text}</p>`;
}

/**
 * A trailing aside after a glyph list (e.g. "you can revisit this later").
 * Styled distinctly from `lede()` and spaced off from the content above it,
 * so it doesn't read as one more list item.
 */
export function footnote(text: string): string {
  return `<p class="mt-3 text-xs italic text-base-content/50">${text}</p>`;
}

export interface GlyphListItem {
  /** Inline SVG, viewBox 0 0 32 32, stroke currentColor width 1.5. */
  icon: string;
  term: string;
  description: string;
  /** Raw HTML used instead of the escaped `term`, for inline links. */
  termHtml?: string;
  /** Raw HTML used instead of the escaped `description`, for inline links. */
  descriptionHtml?: string;
}

export function glyphList(items: GlyphListItem[]): string {
  const rows = items
    .map((item) => {
      const term = item.termHtml ?? escapeHtml(item.term);
      const description = item.descriptionHtml ?? escapeHtml(item.description);
      const hasDescription = item.descriptionHtml
        ? true
        : Boolean(item.description);
      return `<div class="flex gap-3 items-start">
        <div class="shrink-0 w-6 h-6 text-primary">${item.icon}</div>
        <div>
          <dt class="font-semibold">${term}</dt>
          ${hasDescription ? `<dd class="text-sm text-base-content/60">${description}</dd>` : ''}
        </div>
      </div>`;
    })
    .join('');
  return `<dl class="flex flex-col gap-3">${rows}</dl>`;
}
