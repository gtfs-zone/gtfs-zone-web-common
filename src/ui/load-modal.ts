/**
 * The one way into a feed, in two pages.
 *
 * The list page is one list of feed sources: a "Custom feed" row, the
 * pinned catalog rows (`options.pinned`, each with its note line), the feeds
 * this browser stores (`options.library`), then the rest of the catalog. A
 * stored row opens in one click; its Refetch button, a catalog row and the
 * custom row go to the details page instead, filled in: the URL fields, proxy
 * toggles and upload, with Load. Back returns to the list and empties it. The
 * custom page is seeded from the current selection, so reopening it is how a
 * loaded feed is edited.
 *
 * Rows carry their URLs on the face of them. Two agencies with the same name
 * are otherwise indistinguishable, and it is worth knowing what you are about
 * to fetch before you fetch it.
 *
 * `options.sections` are rows an app lists above everything else, under its
 * own heading, for picks with no catalog feed behind them. The search narrows
 * them by name and subtitle; picking one closes the modal with its id and the
 * app takes over.
 *
 * `options.appFeedsOnly` drops the custom row, the catalog and Refetch, for an
 * app that can only load its own rows and the feeds it stored.
 *
 * `options.pinned` lifts catalog feeds to the top of the list with a note
 * line, e.g. how much of a feed an app has recorded. "Show all" and "Realtime
 * only" never hide them; the search still narrows them.
 *
 * `options.details` lets an app add a block of its own to the details page,
 * per pick (an app row, a catalog row, the custom row or a Refetch). The block
 * can hide the URL fields, keeps Load disabled while it reads as an error,
 * and its value comes back in the result. With a block, an app row goes to
 * the details page too instead of closing at once.
 *
 * A stored feed with a catalog entry (same schedule URL) is drawn as that
 * catalog row, which is then not listed again; others keep a plain row. Each
 * is badged "open" or "last opened" and says when it was downloaded. One whose
 * catalog entry was republished since its import is also badged, and its
 * Refetch fills the details page from the newer entry.
 *
 * `options.notice` and `options.linkedWith` are the failure half of the same
 * idea: when a link named a feed and it could not be loaded, the modal opens
 * holding that link's URLs, says why, and offers one click to try again through
 * the CORS proxy. Nothing about that is app-specific, so it lives here.
 *
 * `options.realtime` is the one axis an app gets a say in. With it off the
 * realtime section, its URL fields, the role chips and every realtime-only
 * catalog feed are simply not emitted. With it on they are, but realtime stays
 * optional: a schedule alone is always a complete selection. Catalog feeds
 * are listed by default when their schedule answered feed-catalog's last
 * check, in every app; "Show all" lifts the rule. `options.realtimeOnly` adds
 * a second, independent filter to feeds with a realtime endpoint. Everything
 * else, the search, upload, CORS and seeding, is the same everywhere, which is
 * the whole reason this is one file.
 */

import type { CatalogFeed } from '../gtfs/feed-catalog';
import {
  RT_ROLES,
  loadFeedCatalog,
  placeLine,
  realtimeSlots,
  usableUrl,
} from '../gtfs/feed-catalog';
import { feedStateBadge, roleChips, roleIcon } from '../gtfs/feed-badges';
import { FeedMatcher } from '../gtfs/feed-search';
import type { FeedSelection } from '../gtfs/feed-selection';
import { describeMissing } from '../gtfs/feed-selection';
import { normalizeFeedUrl, validateFeedUrl } from '../gtfs/feed-url-resolve';
import type { ModalAction } from './modal-utils';
import { renderTrashIcon, renderUploadIcon, showModal } from './modal-utils';
import { renderTooltipTrigger } from './field-label';
import { t } from '../i18n/messages';
import { formatDate, formatNumber } from '../i18n/fmt';
import { datasetUrl, feedDataUrl } from '../util/data-links';

function creditLink(href: string, label: string): string {
  return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="link">${label}</a>`;
}

/** The catalogs the result list's rows come from. */
function listCredit(): string {
  return t('load.listCredit', {
    atlas: creditLink(
      'https://github.com/transitland/transitland-atlas',
      'Transitland Atlas'
    ),
    license: creditLink(
      'https://creativecommons.org/licenses/by/4.0/',
      'CC BY 4.0'
    ),
    mobility: creditLink('https://mobilitydatabase.org', 'Mobility Database'),
    ntd: creditLink(
      'https://data.transportation.gov/d/2u7n-ub22',
      'National Transit Database'
    ),
    rt: creditLink(datasetUrl('feed-catalog'), 'gtfs.zone'),
  });
}

/** One catalog feed as an offer in the result list. */
interface FeedRow {
  rowId: string;
  feed: CatalogFeed;
  /** Which slots a click fills. */
  provides: 'pair' | 'scheduled' | 'rt';
  /** Escaped HTML: the feed's subtitle and place. */
  subtitle: string;
  /** Escaped HTML: size and last-updated date. */
  meta: string;
  scheduledUrl?: string;
  vehiclesUrl?: string;
  tripUpdatesUrl?: string;
  alertsUrl?: string;
  scheduledCors: boolean;
  rtCors: boolean;
  /** Passes the host app's rule, so it is listed without "show all". */
  valid: boolean;
  /** Fills at least one realtime slot. */
  hasRt: boolean;
  /** Plain text from `options.pinned`; set on pinned rows only. */
  pinNote?: string;
}

/** One feed this browser stores, as a row of the list. */
export interface StoredFeedOffer {
  id: string;
  name: string;
  routes?: number;
  stops?: number;
  trips?: number;
  /** Omitted by apps that do not edit; the row drops the count entirely. */
  edits?: number;
  /** Size on disk. */
  bytes?: number;
  /** Epoch ms. */
  lastOpened?: number;
  /**
   * When the schedule was downloaded or uploaded, epoch ms. Set for a cached
   * copy of a feed, which is badged "last opened" while it is not the open one.
   */
  savedAt?: number;
  /** The feed currently open in the app. */
  active?: boolean;
  /** The schedule URL it was loaded from, unproxied; matched to the catalog. */
  sourceUrl?: string;
  /** The schedule's Last-Modified when it was loaded, YYYY-MM-DD. */
  sourceModified?: string;
  /** Stored from an uploaded zip rather than a URL. */
  uploaded?: boolean;
}

/** The stored feeds and, optionally, how to delete one. */
export interface FeedLibrary {
  feeds: StoredFeedOffer[];
  /**
   * Delete a stored feed. The modal has already asked for confirmation.
   * Absent: the rows have no Delete button.
   */
  onDelete?(id: string): Promise<void>;
}

/** One app-provided row, picked in one click. */
export interface AppOffer {
  /** Unique across every section. */
  id: string;
  name: string;
  /** Plain text, one line. */
  subtitle?: string;
  /** The one open now: badged and scrolled into view. */
  active?: boolean;
}

/** App rows under their own heading, listed above the custom row. */
export interface OfferSection {
  /** Plain text. */
  heading: string;
  /**
   * Makes the heading a link, opened in a new tab, e.g. to the page of the
   * dataset the rows come from. Only http and https URLs are linked.
   */
  headingHref?: string;
  offers: AppOffer[];
  /** Plain text shown under the heading, e.g. why the rows are missing. */
  note?: string;
}

/**
 * The feed a link named, when it could not simply be loaded.
 *
 * The URLs are printed on the card rather than only filled into the fields,
 * because the point of the card is to say what the link asked for: a link that
 * failed has already spent the user's trust once, and hiding what it named
 * below the fold spends it again.
 */
export interface LinkedOffer {
  label: string;
  scheduledUrl?: string;
  vehiclesUrl?: string;
  tripUpdatesUrl?: string;
  alertsUrl?: string;
  /** Whether either half had the proxy off, so a retry through it may help. */
  canRetryWithCors: boolean;
}

/**
 * What opened the details page: an app row, a catalog row, the custom row
 * (or the linked card), or a stored feed's Refetch.
 */
export type DetailsPick =
  | { kind: 'offer'; id: string }
  | { kind: 'catalog'; feed: CatalogFeed }
  | { kind: 'custom' }
  | { kind: 'refetch'; id: string };

/** An app block on the details page, below the URL fields. */
export interface DetailsBlock<T> {
  /** HTML of the block. */
  html: string;
  /**
   * Hide the URL fields, so the block is the whole page. Always the case for
   * an app row, which has no URLs.
   */
  hideUrls?: boolean;
  /**
   * Wires the block once it is in the DOM. `changed` re-runs validation.
   * Returns an optional cleanup, run when the page is left or the modal closes.
   */
  mount?(root: HTMLElement, changed: () => void): (() => void) | void;
  /** The block's value, or why Load stays disabled. */
  read(): { value: T } | { error: string };
}

/**
 * What the modal closed with: `offer` is a row of `options.sections`,
 * `stored` restores a stored feed, `update` loads a newer version
 * of stored feed `id` from the catalog, and `selection` carries what the form
 * or a catalog row was filled with. `details` is the value of the
 * `options.details` block, when the pick had one.
 */
export type LoadModalResult<T = never> =
  | { kind: 'offer'; id: string; details?: T }
  | { kind: 'stored'; id: string }
  | { kind: 'update'; id: string; selection: FeedSelection; details?: T }
  | { kind: 'selection'; selection: FeedSelection; details?: T }
  | null;

export interface LoadModalOptions<T = never> {
  /** Size classes of the dialog, with a definite height. */
  boxClassName?: string;
  /**
   * An app block for the details page of `pick`, or null for none. With a
   * block, an app row goes to the details page instead of closing at once.
   */
  details?: (pick: DetailsPick) => DetailsBlock<T> | null;
  /** Show the realtime section; realtime is optional either way. Default true. */
  realtime?: boolean;
  /**
   * Show the "Realtime only" toggle, starting in this state. Absent: no
   * toggle and no filter. Ignored when `realtime` is false.
   */
  realtimeOnly?: boolean;
  /**
   * Load a selection that names realtime endpoints and no schedule. Ignored
   * when `realtime` is false.
   */
  allowRealtimeOnly?: boolean;
  /** Extra buttons in the action bar, e.g. "New Empty Feed". */
  extraActions?: ModalAction[];
  /** App rows listed first, each section under its heading. */
  sections?: OfferSection[];
  /**
   * List only `sections` and the stored feeds: no custom row, no Refetch, and
   * no catalog, which is not fetched (so `pinned` has no effect). Load is left
   * out too, unless `details` or `linkedWith` can open the details page. The
   * search sits above the rows, and the modal is only as tall as they need.
   * Default false.
   */
  appFeedsOnly?: boolean;
  /**
   * Catalog feed ids to list first, each with a plain-text note line, in the
   * map's order. Neither "Show all" nor "Realtime only" hides them; the search
   * still narrows them.
   */
  pinned?: ReadonlyMap<string, string>;
  /** The stored feeds, listed after the pinned rows. */
  library?: FeedLibrary;
  /**
   * Why the modal is open, when it is open because something failed. Rendered
   * above everything else; absent or empty renders nothing.
   */
  notice?: string;
  /**
   * The feed the current link names, offered as a card. Boot passes this when a
   * link could not be loaded, so its URLs are visible and one click retries.
   */
  linkedWith?: LinkedOffer;
}

/** The unfiltered list is thousands of rows; cap what is painted. */
const DISPLAY_CAP = 200;

/** A schedule at least this large is flagged as a heavy download. */
const LARGE_FEED_BYTES = 50 * 1024 * 1024;

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ─── Sources ──────────────────────────────────────────────────────────────────

/** The schedule's size, in red when it is a large download. */
function sizeHtml(n: number): string {
  const size = escHtml(formatBytes(n));
  return n >= LARGE_FEED_BYTES
    ? `<span class="text-error font-semibold">${size}</span>`
    : size;
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) {
    return t('load.kb', { size: Math.max(1, Math.round(n / 1024)) });
  }
  return t('load.mb', {
    size: formatNumber(n / (1024 * 1024), {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
  });
}

/**
 * One catalog feed as a row, or null when it offers nothing this app can
 * load: no schedule in the editor, or only URLs behind a key we lack.
 */
function feedRow(feed: CatalogFeed, realtime: boolean): FeedRow | null {
  const scheduledUrl = usableUrl(feed, 'scheduled');
  const rt = realtime ? realtimeSlots(feed) : {};
  const hasRt = Object.values(rt).some(Boolean);
  if (!scheduledUrl && !hasRt) {
    return null;
  }

  return {
    rowId: `feed:${feed.feedId}`,
    feed,
    provides:
      scheduledUrl && hasRt ? 'pair' : scheduledUrl ? 'scheduled' : 'rt',
    subtitle: [feed.subtitle, placeLine(feed)]
      .filter(Boolean)
      .map((part) => escHtml(part as string))
      .join(' - '),
    meta: [
      feed.staticBytes ? sizeHtml(feed.staticBytes) : '',
      feed.lastModified
        ? escHtml(t('load.updated', { date: feed.lastModified }))
        : '',
    ]
      .filter(Boolean)
      .join(' - '),
    scheduledUrl,
    ...rt,
    // Unknown origins, so assume the proxy is needed; the toggle is there for
    // the ones that turn out not to.
    scheduledCors: true,
    rtCors: true,
    // Without a usable schedule the row stands on its realtime check.
    valid: scheduledUrl
      ? feed.roleState.scheduled === 'up'
      : RT_ROLES.some(
          (role) =>
            usableUrl(feed, role) !== undefined && feed.roleState[role] === 'up'
        ),
    hasRt,
  };
}

/**
 * Newest schedule first by its Last-Modified, unknown last, larger first on a
 * tie: a schedule someone republished last week is the likeliest to be alive
 * and current, which a name says nothing about.
 */
function byRecency(a: CatalogFeed, b: CatalogFeed): number {
  const modified = (b.lastModified ?? '').localeCompare(a.lastModified ?? '');
  return modified || (b.staticBytes ?? 0) - (a.staticBytes ?? 0);
}

/**
 * The catalog feeds worth offering, newest first. Rejects when the catalog
 * cannot be fetched.
 */
async function catalogFeedRows(realtime: boolean): Promise<FeedRow[]> {
  const feeds = await loadFeedCatalog();
  return [...feeds]
    .sort(byRecency)
    .map((f) => feedRow(f, realtime))
    .filter((r): r is FeedRow => r !== null);
}

function catalogNote(err: unknown): string {
  return t('load.catalogUnavailable', { reason: reason(err) });
}

// ─── Rendering ────────────────────────────────────────────────────────────────

/** One URL of a row; `label` is HTML, usually a role icon. */
function urlLine(label: string, url: string | undefined): string {
  if (!url) {
    return '';
  }
  return `<p class="text-[11px] font-mono opacity-50 truncate flex items-center gap-1 min-w-0">
    ${label ? `<span class="opacity-70 inline-flex shrink-0">${label}</span>` : ''}<span class="truncate" title="${escHtml(url)}">${escHtml(url)}</span>
  </p>`;
}

/**
 * A catalog row's contents. `badges` (HTML) follow the name; `extraMeta`
 * (HTML) is appended to the size and date line. `chips` false leaves out the
 * role chips, for a caller that places them itself.
 */
function rowBody(
  row: FeedRow,
  realtime: boolean,
  badges = '',
  extraMeta = '',
  chips = true
): string {
  const { feed } = row;
  const meta = [row.meta, extraMeta].filter(Boolean).join(' - ');
  return `
      <div class="flex-1 min-w-0">
        <p class="text-sm font-medium flex items-center gap-1.5 min-w-0">
          <span class="truncate">${escHtml(feed.name)}</span>${badges}
        </p>
        ${row.pinNote ? `<p class="text-xs text-primary truncate">${escHtml(row.pinNote)}</p>` : ''}
        <p class="text-xs flex items-center gap-1.5 min-w-0">
          ${feedStateBadge(feed.state, feed.since, 'xs', feed.neverUp)}
          <span class="opacity-70 truncate">${meta}</span>
        </p>
        ${row.subtitle ? `<p class="text-xs opacity-60 truncate">${row.subtitle}</p>` : ''}
        ${urlLine(realtime ? roleIcon('scheduled') : '', row.scheduledUrl)}
        ${realtime ? urlLine(roleIcon('vehicles'), row.vehiclesUrl) : ''}
        ${realtime ? urlLine(roleIcon('trip_updates'), row.tripUpdatesUrl) : ''}
        ${realtime ? urlLine(roleIcon('alerts'), row.alertsUrl) : ''}
      </div>
      ${realtime && chips ? `<div class="flex gap-1 shrink-0 pt-0.5 items-center">${roleChips(feed)}</div>` : ''}`;
}

function renderRow(row: FeedRow, realtime: boolean): string {
  return `
    <button type="button" class="w-full text-left px-3 py-2 rounded-lg flex items-start gap-2 hover:bg-base-200" data-row-id="${escHtml(row.rowId)}">
      ${rowBody(row, realtime)}
    </button>`;
}

/** Always the first row, and never filtered out by the search. */
function customUrlRow(realtime: boolean): string {
  const subtitle = realtime
    ? t('load.customRealtime')
    : t('load.customScheduled');
  return `
    <button type="button" data-custom-url class="w-full text-left px-3 py-2 rounded-lg flex items-start gap-2 hover:bg-base-200 border border-dashed border-base-300">
      <div class="flex-1 min-w-0">
        <p class="text-sm font-medium truncate">${t('load.customTitle')}</p>
        <p class="text-xs opacity-60 truncate">${subtitle}</p>
      </div>
    </button>`;
}

/**
 * The custom row, the pinned catalog rows, the stored feeds (HTML), then the
 * other catalog rows.
 */
function renderRows(
  stored: string,
  pinned: FeedRow[],
  rows: FeedRow[],
  realtime: boolean,
  emptyText: string
): string {
  const head =
    customUrlRow(realtime) +
    pinned.map((row) => renderRow(row, realtime)).join('') +
    stored;
  if (pinned.length === 0 && rows.length === 0) {
    return `${head}<p class="text-sm opacity-40 text-center py-8">${emptyText}</p>`;
  }
  return head + rows.map((row) => renderRow(row, realtime)).join('');
}

/**
 * Marks the rows named in `pinned` with their note and returns them in the
 * map's order; feed ids with no row are skipped.
 */
function pinRows(
  rows: FeedRow[],
  pinned: ReadonlyMap<string, string>
): FeedRow[] {
  const byId = new Map(rows.map((r) => [r.feed.feedId, r]));
  const out: FeedRow[] = [];
  for (const [feedId, note] of pinned) {
    const row = byId.get(feedId);
    if (row) {
      row.pinNote = note;
      out.push(row);
    }
  }
  return out;
}

function corsToggle(id: string): string {
  return `
    <label class="flex items-center gap-2 text-xs cursor-pointer font-normal shrink-0">
      <input type="checkbox" id="${id}" class="toggle toggle-xs" checked />
      ${t('load.corsProxy')}
      ${renderTooltipTrigger(t('load.corsTip'), '<span class="opacity-60">?</span>')}
    </label>`;
}

function rtField(id: string, label: string, placeholder: string): string {
  return `
    <label class="flex items-center gap-2">
      <span class="text-xs opacity-60 w-28 shrink-0">${label}</span>
      <input type="text" id="${id}" class="input input-bordered input-xs flex-1 min-w-0 font-mono" placeholder="${placeholder}" spellcheck="false" autocomplete="off" />
    </label>`;
}

/** A stored feed's counts, size and last-opened date, as one line. */
function storedMeta(offer: StoredFeedOffer): string {
  const counts = [
    offer.routes === undefined ? '' : t('load.routes', { count: offer.routes }),
    offer.stops === undefined ? '' : t('load.stops', { count: offer.stops }),
    offer.trips === undefined ? '' : t('load.trips', { count: offer.trips }),
  ]
    .filter(Boolean)
    .join(', ');
  return [
    // "uploaded {date}" already says it.
    offer.uploaded && offer.savedAt === undefined
      ? escHtml(t('load.uploaded'))
      : '',
    counts ? escHtml(counts) : '',
    offer.edits === undefined
      ? ''
      : `<span class="${offer.edits > 0 ? 'text-warning' : ''}">${escHtml(t('load.edits', { count: offer.edits }))}</span>`,
    offer.bytes === undefined ? '' : escHtml(formatBytes(offer.bytes)),
    storedWhen(offer),
  ]
    .filter(Boolean)
    .join(' - ');
}

/**
 * When a stored feed was downloaded (or uploaded), else when it was last
 * opened, as escaped HTML.
 */
function storedWhen(offer: StoredFeedOffer): string {
  const date = (ms: number) => formatDate(ms, { dateStyle: 'medium' });
  if (offer.savedAt !== undefined) {
    return escHtml(
      t(offer.uploaded ? 'load.uploadedOn' : 'load.downloaded', {
        date: date(offer.savedAt),
      })
    );
  }
  return offer.lastOpened === undefined
    ? ''
    : escHtml(t('load.lastOpened', { date: date(offer.lastOpened) }));
}

/** The badges after a stored feed's name: open or last opened, and newer. */
function storedBadges(offer: StoredFeedOffer, newer: boolean): string {
  const state = offer.active
    ? `<span class="badge badge-xs badge-primary shrink-0">${t('load.active')}</span>`
    : offer.savedAt !== undefined
      ? `<span class="badge badge-xs badge-outline shrink-0" title="${escHtml(t('load.lastOpenedTip'))}">${t('load.lastOpenedBadge')}</span>`
      : '';
  return (
    state +
    (newer
      ? `<span class="badge badge-xs badge-info shrink-0">${t('load.newer')}</span>`
      : '')
  );
}

/** The schedule URL a stored feed can be fetched again from, if any. */
function refetchUrl(offer: StoredFeedOffer): string | undefined {
  return offer.uploaded ? undefined : offer.sourceUrl;
}

/**
 * One stored feed as a list row: a click opens it, Refetch goes to the
 * details page. `match` is its catalog row, whose look it takes; `newer` is
 * the catalog row of a newer version.
 */
function storedRow(
  offer: StoredFeedOffer,
  match: FeedRow | undefined,
  newer: FeedRow | undefined,
  realtime: boolean,
  refetch: boolean,
  deletable: boolean
): string {
  const id = escHtml(offer.id);
  const border = offer.active ? 'border-primary/40' : 'border-transparent';
  const refetchable = Boolean(newer || refetchUrl(offer));
  const refetchTitle = !refetchable
    ? t('load.refetchUnavailable')
    : newer
      ? t('load.refetchNewerTip', { date: newer.feed.lastModified ?? '' })
      : t('load.refetchTip');
  const chips =
    match && realtime
      ? `<div class="flex gap-1 items-center">${roleChips(match.feed)}</div>`
      : '';
  // The role chips and the buttons share the right column, so the chips sit
  // where a catalog row has them and the buttons stay clear of the badges.
  return `
      <div class="flex items-start rounded-lg border ${border} hover:bg-base-200">
        ${
          match
            ? `<button type="button" data-stored-id="${id}" class="flex-1 min-w-0 text-left pl-3 py-2 flex items-start gap-2">
          ${rowBody(match, realtime, storedBadges(offer, Boolean(newer)), storedWhen(offer), false)}
        </button>`
            : `<button type="button" data-stored-id="${id}" class="flex-1 min-w-0 text-left pl-3 py-2">
          <p class="text-sm font-medium flex items-center gap-1.5 min-w-0">
            <span class="truncate">${escHtml(offer.name)}</span>${storedBadges(offer, Boolean(newer))}
          </p>
          <p class="text-xs opacity-60 truncate">${storedMeta(offer)}</p>
          ${urlLine('', refetchUrl(offer))}
        </button>`
        }
        <div class="flex shrink-0 flex-col items-end gap-1.5 px-3 pt-2.5 pb-2">
          ${chips}
          <div class="flex items-center gap-1">
            ${
              refetch
                ? `<button type="button" data-refetch-id="${id}" class="btn btn-xs ${newer ? 'btn-info btn-outline' : 'btn-ghost'}" title="${escHtml(refetchTitle)}"${refetchable ? '' : ' disabled'}>${t('load.refetch')}</button>`
                : ''
            }
            ${
              deletable
                ? `<button type="button" data-delete-id="${id}" class="btn btn-ghost btn-xs btn-square" title="${escHtml(t('load.delete'))}" aria-label="${escHtml(t('load.delete'))}">
              ${renderTrashIcon('h-3.5 w-3.5')}
            </button>`
                : ''
            }
          </div>
        </div>
      </div>`;
}

/**
 * The stored feeds as rows. With a query, a feed with a catalog row is kept
 * when the search ranked that row (`ranked`), any other when its name or
 * source URL contains `query` (lowercased).
 */
function renderLibrary(
  feeds: StoredFeedOffer[],
  matches: Map<string, FeedRow>,
  newer: Map<string, FeedRow>,
  query: string,
  ranked: Set<FeedRow> | null,
  realtime: boolean,
  refetch: boolean,
  deletable: boolean
): string {
  return feeds
    .filter((f) => {
      if (!query) {
        return true;
      }
      const match = matches.get(f.id);
      if (match && ranked) {
        return ranked.has(match);
      }
      return (
        f.name.toLowerCase().includes(query) ||
        (refetchUrl(f) ?? '').toLowerCase().includes(query)
      );
    })
    .map((f) =>
      storedRow(
        f,
        matches.get(f.id),
        newer.get(f.id),
        realtime,
        refetch,
        deletable
      )
    )
    .join('');
}

/**
 * The catalog row of each stored feed, by stored id: the row whose schedule
 * URL is the feed's source URL. Uploads and unlisted URLs have none.
 */
function matchStored(
  feeds: StoredFeedOffer[],
  rows: FeedRow[]
): Map<string, FeedRow> {
  const byUrl = new Map<string, FeedRow>();
  for (const row of rows) {
    if (row.scheduledUrl && !byUrl.has(row.scheduledUrl)) {
      byUrl.set(row.scheduledUrl, row);
    }
  }
  const out = new Map<string, FeedRow>();
  for (const f of feeds) {
    const row = f.sourceUrl && byUrl.get(normalizeFeedUrl(f.sourceUrl));
    if (row) {
      out.set(f.id, row);
    }
  }
  return out;
}

/**
 * The catalog row of a newer version of each stored feed, by stored id: its
 * matched row, when that has a later Last-Modified.
 */
function newerVersions(
  feeds: StoredFeedOffer[],
  matches: Map<string, FeedRow>
): Map<string, FeedRow> {
  const out = new Map<string, FeedRow>();
  for (const f of feeds) {
    const row = matches.get(f.id);
    if (
      f.sourceModified &&
      row?.feed.lastModified &&
      row.feed.lastModified > f.sourceModified
    ) {
      out.set(f.id, row);
    }
  }
  return out;
}

/** What a catalog row fills, as a selection of its own. */
function rowSelection(row: FeedRow, realtime: boolean): FeedSelection {
  return {
    scheduled:
      row.provides !== 'rt' && row.scheduledUrl
        ? {
            kind: 'url',
            url: row.scheduledUrl,
            useCors: row.scheduledCors,
            label: row.feed.name,
          }
        : null,
    realtime:
      realtime && row.provides !== 'scheduled'
        ? {
            vehiclesUrl: row.vehiclesUrl,
            tripUpdatesUrl: row.tripUpdatesUrl,
            alertsUrl: row.alertsUrl,
            useCors: row.rtCors,
            label: row.feed.name,
          }
        : null,
  };
}

/**
 * A link's URLs as a selection, with the proxy settings of `current` (the
 * link as loaded), or the proxy on for `withCors`.
 */
function linkedSelection(
  offer: LinkedOffer,
  current: FeedSelection | null,
  withCors: boolean
): FeedSelection {
  const hasRt = Boolean(
    offer.vehiclesUrl || offer.tripUpdatesUrl || offer.alertsUrl
  );
  return {
    scheduled: offer.scheduledUrl
      ? {
          kind: 'url',
          url: offer.scheduledUrl,
          useCors:
            withCors ||
            (current?.scheduled?.kind === 'url'
              ? current.scheduled.useCors
              : true),
          label: offer.label,
        }
      : null,
    realtime: hasRt
      ? {
          vehiclesUrl: offer.vehiclesUrl,
          tripUpdatesUrl: offer.tripUpdatesUrl,
          alertsUrl: offer.alertsUrl,
          useCors: withCors || (current?.realtime?.useCors ?? true),
          label: offer.label,
        }
      : null,
  };
}

/** Ask before deleting a stored feed. Resolves true to go ahead. */
async function confirmDelete(offer: StoredFeedOffer): Promise<boolean> {
  let ok = false;
  await showModal({
    title: escHtml(t('load.deleteTitle', { name: offer.name })),
    body: `<p class="text-sm">${escHtml(
      offer.edits
        ? t('load.deleteBodyEdits', { count: offer.edits })
        : t('load.deleteBody')
    )}</p>`,
    // The default never picks a destructive action; asking to delete and then
    // pressing Enter means delete.
    enterAction: 0,
    escapeAction: 1,
    actions: [
      {
        label: t('load.delete'),
        className: 'btn-error',
        onClick: () => {
          ok = true;
        },
      },
      { label: t('common.cancel'), onClick: () => {} },
    ],
  });
  return ok;
}

function offerRow(offer: AppOffer): string {
  const border = offer.active ? 'border-primary/40' : 'border-transparent';
  return `
      <button type="button" data-offer-id="${escHtml(offer.id)}" class="w-full text-left px-3 py-2 rounded-lg border ${border} hover:bg-base-200"${offer.active ? ' aria-current="true"' : ''}>
        <p class="text-sm font-medium flex items-center gap-1.5 min-w-0">
          <span class="truncate">${escHtml(offer.name)}</span>
          ${offer.active ? `<span class="badge badge-xs badge-primary shrink-0">${t('load.active')}</span>` : ''}
        </p>
        ${offer.subtitle ? `<p class="text-xs opacity-60 truncate">${escHtml(offer.subtitle)}</p>` : ''}
      </button>`;
}

/** A section's heading, linked when `headingHref` is a web URL. */
function sectionHeading({ heading, headingHref }: OfferSection): string {
  if (headingHref === undefined) {
    return escHtml(heading);
  }
  if (!/^https?:\/\//i.test(headingHref)) {
    console.warn(`[LoadModal] heading link is not a web URL: ${headingHref}`);
    return escHtml(heading);
  }
  return creditLink(escHtml(headingHref), escHtml(heading));
}

/** The app sections, each row kept when it contains `query` (lowercased). */
function renderSections(sections: OfferSection[], query: string): string {
  return sections
    .map((section) => {
      const offers = section.offers.filter(
        (o) =>
          !query ||
          o.name.toLowerCase().includes(query) ||
          (o.subtitle ?? '').toLowerCase().includes(query)
      );
      if (offers.length === 0 && !section.note) {
        return '';
      }
      return `
      <p class="text-xs uppercase tracking-wide opacity-50 px-3 pb-1">${sectionHeading(section)}</p>
      ${section.note ? `<p class="text-xs text-warning px-3 pb-1">${escHtml(section.note)}</p>` : ''}
      ${offers.map(offerRow).join('')}`;
    })
    .join('');
}

/** Why the modal is open, when something failed to open the feed instead. */
function noticeBlock(text: string): string {
  return `
      <div class="shrink-0 rounded-lg border border-error/40 bg-error/10 p-3">
        <p class="text-sm text-error">${escHtml(text)}</p>
      </div>`;
}

/** The feed the link named, with the URLs it asked for and a one-click retry. */
function linkedCard(offer: LinkedOffer): string {
  return `
      <div class="shrink-0 rounded-lg border border-primary/40 bg-primary/10">
        <button type="button" id="load-linked" class="w-full text-left p-3">
          <p class="text-sm font-medium truncate">${t('load.linked')}</p>
          <p class="text-xs opacity-60 truncate">${escHtml(offer.label)}</p>
          ${urlLine(roleIcon('scheduled'), offer.scheduledUrl)}
          ${urlLine(roleIcon('vehicles'), offer.vehiclesUrl)}
          ${urlLine(roleIcon('trip_updates'), offer.tripUpdatesUrl)}
          ${urlLine(roleIcon('alerts'), offer.alertsUrl)}
        </button>
        ${
          offer.canRetryWithCors
            ? `<div class="px-3 pb-3">
          <button type="button" id="load-linked-retry" class="btn btn-xs btn-primary">${t('load.retryCors')}</button>
        </div>`
            : ''
        }
      </div>`;
}

// ─── The modal ────────────────────────────────────────────────────────────────

/** A URL field, its label, and the proxy checkbox that governs it. */
const SCHEDULED_FIELD: [id: string, label: string, corsId: string] = [
  'load-scheduled-url',
  t('load.scheduledGtfs'),
  'load-scheduled-cors',
];

const RT_FIELDS: Array<[id: string, label: string, corsId: string]> = [
  ['load-vehicles-url', 'Vehicle Positions', 'load-rt-cors'],
  ['load-trip-updates-url', 'Trip Updates', 'load-rt-cors'],
  ['load-alerts-url', 'Service Alerts', 'load-rt-cors'],
];

const RT_FIELD_IDS = RT_FIELDS.map(([id]) => id);

function input(id: string): HTMLInputElement {
  return document.getElementById(id) as HTMLInputElement;
}

/** Show one of the two pages; `hidden` and `flex` are swapped together. */
function showPage(el: HTMLElement, on: boolean): void {
  el.classList.toggle('hidden', !on);
  el.classList.toggle('flex', on);
}

const CUSTOM_SCHEDULED = t('load.customScheduledLabel');
const CUSTOM_RT = t('load.customRealtimeLabel');

export async function showLoadModal<T = never>(
  current: FeedSelection | null,
  options: LoadModalOptions<T> = {}
): Promise<LoadModalResult<T>> {
  const realtime = options.realtime ?? true;
  const appFeedsOnly = options.appFeedsOnly ?? false;
  const canLoad =
    !appFeedsOnly || Boolean(options.details || options.linkedWith);
  const realtimeOnlyToggle =
    realtime && !appFeedsOnly && options.realtimeOnly !== undefined;
  const completeness = {
    allowRealtimeOnly: realtime && Boolean(options.allowRealtimeOnly),
  };

  /** Every URL field on screen, so validation can name the one that is wrong. */
  const urlFields = realtime
    ? [SCHEDULED_FIELD, ...RT_FIELDS]
    : [SCHEDULED_FIELD];

  /**
   * The first URL problem in the form, or '' when there is none. Reported
   * through the same hint line as the missing-feed message, so the Load button
   * is never enabled on a URL that cannot be fetched.
   */
  const describeBadUrl = (): string => {
    for (const [id, label, corsId] of urlFields) {
      const raw = input(id).value.trim();
      if (!raw) {
        continue;
      }
      const problem = validateFeedUrl(raw, input(corsId).checked);
      if (problem) {
        return `${label}: ${problem}`;
      }
    }
    return '';
  };

  // The catalog is already in flight while the modal paints, and is not
  // allowed to keep it shut: stored feeds and the custom page need no list.
  // Rows land when it does.
  const catalog = appFeedsOnly
    ? Promise.resolve([])
    : catalogFeedRows(realtime);
  let loading = !appFeedsOnly;
  let rows: FeedRow[] = [];
  let matcher = new FeedMatcher([]);
  let visible: FeedRow[] = [];
  let pinnedRows: FeedRow[] = [];
  let visiblePinned: FeedRow[] = [];
  let result: LoadModalResult<T> = null;
  let library = [...(options.library?.feeds ?? [])];
  const sections = options.sections ?? [];
  let newer = new Map<string, FeedRow>();
  let matches = new Map<string, FeedRow>();
  // Catalog rows the search ranked, or null with no query.
  let rankedRows: Set<FeedRow> | null = null;

  // Details page state that is not held in the DOM: what it was opened for,
  // the app block and its cleanup, the selection labels, and an uploaded file
  // (which cannot be put back into a file input). Null `details` means the
  // list page is showing.
  let details: DetailsPick | null = null;
  let block: DetailsBlock<T> | null = null;
  let unmountBlock: (() => void) | undefined;
  let scheduledLabel = CUSTOM_SCHEDULED;
  let rtLabel = CUSTOM_RT;
  let scheduledFile: File | undefined;

  const rtSection = `
      <section class="shrink-0 rounded-lg border border-base-300 p-3 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <h4 class="font-medium text-sm truncate">${t('load.realtimeGtfs')}</h4>
          ${corsToggle('load-rt-cors')}
        </div>
        ${rtField('load-vehicles-url', 'Vehicle Positions', 'https://…/vehicle_positions.pb')}
        ${rtField('load-trip-updates-url', 'Trip Updates', 'https://…/trip_updates.pb')}
        ${rtField('load-alerts-url', 'Service Alerts', 'https://…/alerts.pb')}
      </section>`;

  const scheduledSection = `
      <section class="shrink-0 rounded-lg border border-base-300 p-3 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <h4 class="font-medium text-sm truncate">${t('load.scheduledGtfs')}</h4>
          ${corsToggle('load-scheduled-cors')}
        </div>
        <div class="flex gap-2">
          <input type="text" id="load-scheduled-url" class="input input-bordered input-xs flex-1 min-w-0 font-mono" placeholder="${escHtml(t('load.scheduledPlaceholder'))}" spellcheck="false" autocomplete="off" />
          <button type="button" id="load-upload-btn" class="btn btn-xs btn-outline gap-1 shrink-0">
            ${renderUploadIcon('h-3.5 w-3.5')} ${t('load.uploadZip')}
          </button>
          <input type="file" id="load-file-input" accept=".zip" class="hidden" />
        </div>
        <div id="load-file-row" class="hidden items-center gap-2">
          <p id="load-file-name" class="text-xs opacity-60 truncate"></p>
          <button type="button" id="load-file-clear" class="btn btn-ghost btn-xs shrink-0">${t('common.clear')}</button>
        </div>
      </section>`;

  const sectionsBox = `
        <div id="load-sections" class="${appFeedsOnly ? 'min-h-0' : 'shrink-0 max-h-56'} overflow-y-auto overflow-x-hidden space-y-0.5"></div>`;

  const searchRow = `
        <div class="flex shrink-0 items-center gap-3">
          <input type="text" id="load-search" class="input input-bordered input-sm min-w-0 flex-1" placeholder="${escHtml(t(appFeedsOnly ? 'shell.search' : 'load.searchPlaceholder'))}" autofocus />
          ${
            realtimeOnlyToggle
              ? `<label class="flex items-center gap-2 text-xs cursor-pointer font-normal shrink-0">
            <input type="checkbox" id="load-realtime-only" class="toggle toggle-xs"${options.realtimeOnly ? ' checked' : ''} />
            ${t('load.realtimeOnly')}
            ${renderTooltipTrigger(t('load.realtimeOnlyTip'), '<span class="opacity-60">?</span>')}
          </label>`
              : ''
          }
          <label class="${appFeedsOnly ? 'hidden' : 'flex'} items-center gap-2 text-xs cursor-pointer font-normal shrink-0">
            <input type="checkbox" id="load-show-all" class="toggle toggle-xs" />
            ${t('load.showAll')} <span id="load-hidden-count" class="opacity-60"></span>
            ${renderTooltipTrigger(t('load.showAllTip'), '<span class="opacity-60">?</span>')}
          </label>
        </div>`;

  // A fixed-height column, not a stack that grows with its contents, so the
  // modal is the same size in every app and on both pages. The result list
  // absorbs the slack on the list page, so there is exactly one scrollbar.
  const body = `
    <div class="flex h-full min-h-0 min-w-0 flex-col gap-3">
      <div id="load-list-page" class="flex min-h-0 flex-1 flex-col gap-3">
        ${options.notice ? noticeBlock(options.notice) : ''}
        ${options.linkedWith ? linkedCard(options.linkedWith) : ''}
        ${appFeedsOnly ? searchRow + sectionsBox : sectionsBox + searchRow}
        <div id="load-results" class="${appFeedsOnly ? 'empty:hidden' : ''} min-h-0 flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden"></div>

        <p id="load-status" class="shrink-0 text-xs opacity-60 ${appFeedsOnly ? 'hidden' : 'flex'} items-center gap-2">
          <span class="loading loading-spinner loading-xs"></span> ${t('load.loadingFeeds')}
        </p>
        <div id="load-notes" class="shrink-0 space-y-1"></div>
        ${appFeedsOnly ? '' : `<p class="shrink-0 text-xs opacity-50">${listCredit()}</p>`}
      </div>

      <div id="load-details-page" class="hidden min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden">
        <div class="shrink-0 min-w-0">
          <p id="load-details-title" class="text-sm font-medium truncate"></p>
          <p id="load-details-subtitle" class="text-xs opacity-60 truncate"></p>
          <p id="load-details-data" class="text-xs empty:hidden"></p>
        </div>
        <div id="load-url-fields" class="flex shrink-0 flex-col gap-3">
          ${scheduledSection}
          ${realtime ? rtSection : ''}
        </div>
        <div id="load-details-block" class="shrink-0 empty:hidden"></div>
      </div>
    </div>
  `;

  /** The current form state as a selection. */
  const readForm = (): FeedSelection => {
    const val = (id: string) => normalizeFeedUrl(input(id).value);
    const checked = (id: string) => input(id).checked;

    const scheduledUrl = val('load-scheduled-url');

    let scheduledSource: FeedSelection['scheduled'] = null;
    if (scheduledFile) {
      scheduledSource = {
        kind: 'file',
        file: scheduledFile,
        label: scheduledFile.name,
      };
    } else if (scheduledUrl) {
      scheduledSource = {
        kind: 'url',
        url: scheduledUrl,
        useCors: checked('load-scheduled-cors'),
        label: scheduledLabel,
      };
    }

    if (!realtime) {
      return { scheduled: scheduledSource, realtime: null };
    }

    const vehiclesUrl = val('load-vehicles-url');
    const tripUpdatesUrl = val('load-trip-updates-url');
    const alertsUrl = val('load-alerts-url');
    const hasRt = Boolean(vehiclesUrl || tripUpdatesUrl || alertsUrl);
    return {
      scheduled: scheduledSource,
      realtime: hasRt
        ? {
            vehiclesUrl: vehiclesUrl || undefined,
            tripUpdatesUrl: tripUpdatesUrl || undefined,
            alertsUrl: alertsUrl || undefined,
            useCors: checked('load-rt-cors'),
            label: rtLabel,
          }
        : null,
    };
  };

  /** Whether the details page shows the URL fields. */
  const urlsShown = (): boolean =>
    details !== null && details.kind !== 'offer' && !block?.hideUrls;

  /** Why the details page cannot load, or '' when it can. */
  const describeDetailsProblem = (): string => {
    if (urlsShown()) {
      const problem =
        describeBadUrl() || describeMissing(readForm(), completeness);
      if (problem) {
        return problem;
      }
    }
    const read = block?.read();
    return read && 'error' in read ? read.error : '';
  };

  /** The details page as a result, or null while it cannot load. */
  const detailsResult = (): LoadModalResult<T> => {
    if (!details || describeDetailsProblem()) {
      return null;
    }
    const read = block?.read();
    const extra = read && 'value' in read ? { details: read.value } : {};
    if (details.kind === 'offer') {
      return { kind: 'offer', id: details.id, ...extra };
    }
    const sel = urlsShown() ? readForm() : { scheduled: null, realtime: null };
    return details.kind === 'refetch'
      ? { kind: 'update', id: details.id, selection: sel, ...extra }
      : { kind: 'selection', selection: sel, ...extra };
  };

  const loadAction: ModalAction = {
    label: t('common.load'),
    className: 'btn-primary',
    onClick: () => {
      const out = detailsResult();
      if (!out) {
        return true;
      }
      result = out;
      return;
    },
  };

  await showModal({
    title:
      library.length > 0 || options.linkedWith || sections.length > 0
        ? t('load.titleOpen')
        : t('load.titleLoad'),
    body,
    // An explicit height, not just a cap: `h-full` on the body only resolves
    // against a definite one, and that is what lets the result list flex. Width
    // is left to `showModal`, so an app that sets no size gets the usual one.
    // With app rows alone the list is short, so the modal is as tall as its rows.
    boxClassName: options.boxClassName ?? (appFeedsOnly ? '' : 'h-[80vh]'),
    bodyScroll: !appFeedsOnly,
    // Back sits in the action bar, shown on the details page only.
    actionBarContent: `<button type="button" id="load-back" class="btn hidden shrink-0">${t('load.back')}</button>
      <p id="load-hint" class="text-xs opacity-60 min-w-0 truncate"></p>`,
    escapeAction: canLoad ? 1 : 0,
    // Without Load, Cancel is the only action and would become the default,
    // so Enter in the search box would close the modal.
    enterAction: canLoad ? 0 : null,
    actions: [
      ...(canLoad ? [loadAction] : []),
      { label: t('common.cancel'), onClick: () => {} },
      ...(options.extraActions ?? []),
    ],
    onMount: (close) => {
      const searchInput = input('load-search');
      const sectionsEl = document.getElementById('load-sections')!;
      const renderSectionsEl = () => {
        sectionsEl.innerHTML = renderSections(
          sections,
          searchInput.value.trim().toLowerCase()
        );
        sectionsEl.classList.toggle(
          'hidden',
          sectionsEl.innerHTML.trim() === ''
        );
      };
      renderSectionsEl();
      sectionsEl
        .querySelector<HTMLElement>('[aria-current]')
        ?.scrollIntoView({ block: 'nearest' });
      sectionsEl.addEventListener('click', (e) => {
        const pick = (e.target as HTMLElement).closest<HTMLElement>(
          '[data-offer-id]'
        );
        const id = pick?.dataset.offerId;
        if (!id) {
          return;
        }
        console.log(`[LoadModal] picked offer ${id}`);
        const offer = sections
          .flatMap((s) => s.offers)
          .find((o) => o.id === id);
        const subtitle = escHtml(offer?.subtitle ?? '');
        if (
          offer &&
          openDetails({ kind: 'offer', id }, offer.name, subtitle, null)
        ) {
          return;
        }
        result = { kind: 'offer', id };
        close();
      });
      const showAllInput = input('load-show-all');
      const realtimeOnlyInput = realtimeOnlyToggle
        ? input('load-realtime-only')
        : null;
      const hiddenCountEl = document.getElementById('load-hidden-count')!;
      const resultsEl = document.getElementById('load-results')!;
      const listPage = document.getElementById('load-list-page')!;
      const detailsPage = document.getElementById('load-details-page')!;
      const detailsTitle = document.getElementById('load-details-title')!;
      const detailsSubtitle = document.getElementById('load-details-subtitle')!;
      const detailsData = document.getElementById('load-details-data')!;
      const urlFieldsEl = document.getElementById('load-url-fields')!;
      const blockEl = document.getElementById('load-details-block')!;
      const fileInput = input('load-file-input');
      const fileRow = document.getElementById('load-file-row')!;
      const fileNameEl = document.getElementById('load-file-name')!;
      const hintEl = document.getElementById('load-hint')!;
      const backBtn = document.getElementById('load-back')!;
      const statusEl = document.getElementById('load-status')!;
      const notesEl = document.getElementById('load-notes')!;
      const loadBtn = canLoad
        ? resultsEl
            .closest('.modal')!
            .querySelector<HTMLButtonElement>('button[data-idx="0"]')
        : null;

      const renderResults = () => {
        const query = searchInput.value.trim().toLowerCase();
        const stored = renderLibrary(
          library,
          matches,
          newer,
          query,
          rankedRows,
          realtime,
          !appFeedsOnly,
          Boolean(options.library?.onDelete)
        );
        if (appFeedsOnly) {
          const empty = !stored && sectionsEl.innerHTML.trim() === '';
          resultsEl.innerHTML = empty
            ? `<p class="text-sm opacity-40 text-center py-8">${t('load.noResults')}</p>`
            : stored;
          return;
        }
        resultsEl.innerHTML = renderRows(
          stored,
          visiblePinned,
          visible,
          realtime,
          loading ? t('load.loading') : t('load.noResults')
        );
      };

      /**
       * A file source has no URL, so the URL field and its proxy checkbox stop
       * meaning anything while one is attached.
       */
      const showFile = () => {
        fileNameEl.textContent = scheduledFile?.name ?? '';
        fileRow.classList.toggle('hidden', !scheduledFile);
        fileRow.classList.toggle('flex', Boolean(scheduledFile));
        input('load-scheduled-url').disabled = Boolean(scheduledFile);
        input('load-scheduled-cors').disabled = Boolean(scheduledFile);
        if (scheduledFile) {
          input('load-scheduled-url').value = '';
        }
      };

      /** Load is enabled only on a details page that can load. */
      const revalidate = () => {
        if (!loadBtn) {
          return;
        }
        if (!details) {
          loadBtn.disabled = true;
          loadBtn.title = t('load.pickFirst');
          hintEl.textContent = '';
          return;
        }
        const problem = describeDetailsProblem();
        loadBtn.disabled = problem !== '';
        loadBtn.title = '';
        hintEl.textContent = problem;
      };

      /** Fill the details page from `sel`, or empty it for null. */
      const fillDetails = (sel: FeedSelection | null) => {
        const scheduled = sel?.scheduled ?? null;
        scheduledFile = scheduled?.kind === 'file' ? scheduled.file : undefined;
        fileInput.value = '';
        input('load-scheduled-url').value =
          scheduled?.kind === 'url' ? scheduled.url : '';
        input('load-scheduled-cors').checked =
          scheduled?.kind === 'url' ? scheduled.useCors : true;
        scheduledLabel = scheduled?.label ?? CUSTOM_SCHEDULED;
        showFile();
        if (realtime) {
          const rt = sel?.realtime ?? null;
          input('load-vehicles-url').value = rt?.vehiclesUrl ?? '';
          input('load-trip-updates-url').value = rt?.tripUpdatesUrl ?? '';
          input('load-alerts-url').value = rt?.alertsUrl ?? '';
          input('load-rt-cors').checked = rt?.useCors ?? true;
          rtLabel = rt?.label ?? CUSTOM_RT;
        }
      };

      /** Take down the app block, running its cleanup. */
      const dropBlock = () => {
        unmountBlock?.();
        unmountBlock = undefined;
        block = null;
        blockEl.innerHTML = '';
      };

      /**
       * Go to the details page for `pick`, filled from `sel`. `subtitle` is
       * HTML; `feedId` is the pick's catalog id, when it has one. An app row
       * with no block does not open it: returns false.
       */
      const openDetails = (
        pick: DetailsPick,
        title: string,
        subtitle: string,
        sel: FeedSelection | null,
        feedId?: string
      ): boolean => {
        dropBlock();
        const next = options.details?.(pick) ?? null;
        if (pick.kind === 'offer' && !next) {
          return false;
        }
        details = pick;
        block = next;
        fillDetails(sel);
        detailsTitle.textContent = title;
        detailsSubtitle.innerHTML = subtitle;
        detailsData.innerHTML =
          feedId === undefined
            ? ''
            : creditLink(escHtml(feedDataUrl(feedId)), t('load.feedData'));
        urlFieldsEl.classList.toggle('hidden', !urlsShown());
        showPage(listPage, false);
        showPage(detailsPage, true);
        backBtn.classList.remove('hidden');
        if (block) {
          blockEl.innerHTML = block.html;
          unmountBlock = block.mount?.(blockEl, revalidate) ?? undefined;
        }
        revalidate();
        (sel || !urlsShown() ? loadBtn : input('load-scheduled-url'))?.focus();
        return true;
      };

      /** Back to the list; the details page is emptied. */
      const closeDetails = () => {
        details = null;
        dropBlock();
        fillDetails(null);
        showPage(detailsPage, false);
        showPage(listPage, true);
        backBtn.classList.add('hidden');
        revalidate();
        searchInput.focus();
      };

      const filterAndRender = () => {
        // No query keeps catalog order, newest schedule first; a query ranks.
        const ranked = matcher.match(searchInput.value);
        rankedRows = ranked ? new Set(ranked.map((i) => rows[i])) : null;
        // A catalog row a stored feed took is listed only as that feed.
        const taken = new Set(
          library.map((f) => matches.get(f.id)).filter(Boolean)
        );
        const matched = (ranked ? ranked.map((i) => rows[i]) : rows).filter(
          (r) => r.pinNote === undefined && !taken.has(r)
        );
        // Pinned rows keep the map's order with no query, the rank with one.
        visiblePinned = (
          ranked
            ? ranked.map((i) => rows[i]).filter((r) => r.pinNote !== undefined)
            : pinnedRows
        ).filter((r) => !taken.has(r));
        const realtimeOnly = realtimeOnlyInput?.checked ?? false;
        const listed = matched.filter(
          (r) => (showAllInput.checked || r.valid) && (!realtimeOnly || r.hasRt)
        );
        // Counts what both filters hide; pinned rows are never hidden.
        const hidden = matched.length - listed.length;
        hiddenCountEl.textContent = hidden > 0 ? `(+${hidden})` : '';
        visible = listed.slice(0, DISPLAY_CAP);
        renderResults();
      };

      void (async () => {
        let note: string | null = null;
        try {
          rows = await catalog;
        } catch (err) {
          note = catalogNote(err);
        }
        loading = false;
        // A slow fetch can land after the modal is gone.
        if (!resultsEl.isConnected) {
          return;
        }
        if (note) {
          notesEl.insertAdjacentHTML(
            'beforeend',
            `<p class="text-xs text-warning">${escHtml(note)}</p>`
          );
        }
        // Both classes, like the file row: `hidden` and `flex` are the same
        // specificity, so leaving `flex` on would keep the line visible.
        statusEl.classList.add('hidden');
        statusEl.classList.remove('flex');
        matcher = new FeedMatcher(rows.map((r) => r.feed));
        pinnedRows = pinRows(rows, options.pinned ?? new Map());
        matches = matchStored(library, rows);
        newer = newerVersions(library, matches);
        if (newer.size > 0) {
          console.log(
            `[LoadModal] newer catalog versions for ${[...newer.keys()].join(', ')}`
          );
        }
        filterAndRender();
      })();

      const deleteStored = async (id: string) => {
        const offer = library.find((f) => f.id === id);
        const onDelete = options.library?.onDelete;
        if (!offer || !onDelete || !(await confirmDelete(offer))) {
          return;
        }
        try {
          await onDelete(id);
        } catch (err) {
          console.error(`[LoadModal] deleting stored feed ${id} failed`, err);
          notesEl.insertAdjacentHTML(
            'beforeend',
            `<p class="text-xs text-error">${escHtml(t('load.deleteFailed', { name: offer.name, reason: reason(err) }))}</p>`
          );
          return;
        }
        console.log(`[LoadModal] deleted stored feed ${id}`);
        library = library.filter((f) => f.id !== id);
        newer.delete(id);
        // Its catalog row is listed again.
        matches.delete(id);
        filterAndRender();
      };

      /**
       * Refetch a stored feed: the details page, filled with the newer catalog
       * version when there is one, otherwise with the URL it came from.
       */
      const refetchStored = (id: string) => {
        const offer = library.find((f) => f.id === id);
        if (!offer) {
          return;
        }
        const row = newer.get(id);
        const url = refetchUrl(offer);
        const sel: FeedSelection | null = row
          ? rowSelection(row, realtime)
          : url
            ? {
                scheduled: {
                  kind: 'url',
                  url,
                  useCors: true,
                  label: offer.name,
                },
                realtime: null,
              }
            : null;
        if (!sel) {
          return;
        }
        console.log(`[LoadModal] refetch ${id}`);
        openDetails(
          { kind: 'refetch', id },
          offer.name,
          storedMeta(offer),
          sel,
          matches.get(id)?.feed.feedId
        );
      };

      // Delegated, so re-rendering the list never re-wires handlers.
      resultsEl.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('[data-custom-url]')) {
          // Seeded from what is loaded, so this is how a loaded feed is edited.
          openDetails({ kind: 'custom' }, t('load.customTitle'), '', current);
          return;
        }
        const del = target.closest<HTMLElement>('[data-delete-id]');
        if (del?.dataset.deleteId) {
          void deleteStored(del.dataset.deleteId);
          return;
        }
        const refetch = target.closest<HTMLElement>('[data-refetch-id]');
        if (refetch?.dataset.refetchId) {
          refetchStored(refetch.dataset.refetchId);
          return;
        }
        // Stored rows neither read nor validate the form, so they close the
        // modal directly rather than going through the action bar.
        const stored = target.closest<HTMLElement>('[data-stored-id]');
        if (stored?.dataset.storedId) {
          result = { kind: 'stored', id: stored.dataset.storedId };
          close();
          return;
        }
        const btn = target.closest<HTMLElement>('[data-row-id]');
        const row = rows.find((r) => r.rowId === btn?.dataset.rowId);
        if (row) {
          openDetails(
            { kind: 'catalog', feed: row.feed },
            row.feed.name,
            row.subtitle,
            rowSelection(row, realtime),
            row.feed.feedId
          );
        }
      });

      backBtn.addEventListener('click', () => {
        closeDetails();
      });

      const linked = options.linkedWith;
      if (linked) {
        // The card and its retry are the Load button on the link's URLs, the
        // retry with the proxy toggles on: same form, same validation, same
        // result. A link that does not validate stays on the details page.
        const loadLinked = (withCors: boolean) => {
          const sel = linkedSelection(linked, current, withCors);
          openDetails({ kind: 'custom' }, linked.label, '', sel);
          const out = detailsResult();
          if (out) {
            result = out;
            close();
          }
        };
        document
          .getElementById('load-linked')!
          .addEventListener('click', () => loadLinked(false));
        document
          .getElementById('load-linked-retry')
          ?.addEventListener('click', () => loadLinked(true));
      }

      // Typing detaches a half from the feed it came from: the URLs are no
      // longer that agency's, so neither is the name.
      input('load-scheduled-url').addEventListener('input', () => {
        scheduledLabel = CUSTOM_SCHEDULED;
        revalidate();
      });
      if (realtime) {
        RT_FIELD_IDS.forEach((id) => {
          input(id).addEventListener('input', () => {
            rtLabel = CUSTOM_RT;
            revalidate();
          });
        });
      }

      // The proxy toggle is an input to URL validation, not just to the
      // result, so an http URL flips between fine and blocked as it is toggled.
      input('load-scheduled-cors').addEventListener('change', revalidate);
      if (realtime) {
        input('load-rt-cors').addEventListener('change', revalidate);
      }

      document
        .getElementById('load-upload-btn')!
        .addEventListener('click', () => {
          fileInput.click();
        });
      fileInput.addEventListener('change', () => {
        scheduledFile = fileInput.files?.[0];
        showFile();
        revalidate();
      });
      document
        .getElementById('load-file-clear')!
        .addEventListener('click', () => {
          scheduledFile = undefined;
          fileInput.value = '';
          showFile();
          revalidate();
        });

      searchInput.addEventListener('input', () => {
        if (appFeedsOnly) {
          // The modal is centered: shrinking with the matches would move the
          // search box while typing.
          const box = searchInput.closest<HTMLElement>('.modal-box')!;
          box.style.minHeight ||= `${box.offsetHeight}px`;
        }
        renderSectionsEl();
        filterAndRender();
      });
      showAllInput.addEventListener('change', filterAndRender);
      realtimeOnlyInput?.addEventListener('change', filterAndRender);

      revalidate();
      renderResults();
    },
  });

  // The modal is gone, so the block is too; let it release what it holds.
  unmountBlock?.();
  return result;
}
