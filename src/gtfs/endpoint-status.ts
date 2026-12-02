/**
 * A realtime endpoint's URL and fetch status: what was configured, what is
 * actually fetched, when it last answered, and the FeedHeader it sent.
 *
 * `[data-since]` and `[data-until]` spans are refreshed by the panel ticker.
 */

import type { EndpointStatus } from './rt-poller';
import { REALTIME_ENDPOINT_LABELS } from './feed-selection';
import { isLocalUrl, resolveRealtimeUrl } from './feed-url-resolve';
import { liveDot } from '../ui/live-dot';
import { escHtml, formatRelative, notReported, prop } from './entity-render';
import { fieldRow, gtfsRtField, renderFieldTable } from './field';
import { localClock } from './feed-time';
import { formatNumber } from '../i18n/fmt';
import { t } from '../i18n/messages';

export interface EndpointUrlOptions {
  /** Base a bare realtime path resolves against; omit for a schedule URL. */
  rtBase?: string;
  /** The selection fetches through the CORS proxy. */
  useCors?: boolean;
}

/**
 * One URL as configured, linked, plus what happens to it on the way to the
 * network: base resolution for a bare path, the CORS proxy, or neither.
 */
export function renderEndpointUrl(
  url: string,
  options: EndpointUrlOptions = {}
): string {
  if (!url) {
    return `<span class="text-xs">${notReported(t('endpoint.notSet'))}</span>`;
  }

  const resolved =
    options.rtBase !== undefined
      ? resolveRealtimeUrl(url, options.rtBase)
      : url;
  // A local URL ignores the proxy setting; say so only when the proxy is on.
  const proxyBypassed = !!options.useCors && isLocalUrl(resolved);

  return `
    <a href="${escHtml(resolved)}" target="_blank" rel="noopener" class="link block text-xs font-mono break-all">${escHtml(url)}</a>
    ${
      resolved !== url
        ? `<p class="text-xs font-mono break-all opacity-40">-&gt; ${escHtml(resolved)}</p>`
        : ''
    }
    ${options.useCors && !proxyBypassed ? `<p class="text-xs opacity-50">${escHtml(t('endpoint.viaProxy'))}</p>` : ''}
    ${proxyBypassed ? `<p class="text-xs opacity-50">${escHtml(t('endpoint.localUrl'))}</p>` : ''}`;
}

const headerField = (name: string) => gtfsRtField('FeedHeader', name);

function clockWithAge(ms: number): string {
  return `${escHtml(localClock(ms))} <span class="opacity-60" data-since="${ms}">${escHtml(formatRelative(ms))}</span>`;
}

function headerDump(ep: EndpointStatus): string {
  const h = ep.header;
  if (!h) {
    return '';
  }
  return renderFieldTable(
    [
      [headerField('gtfs_realtime_version'), h.gtfsRealtimeVersion],
      [headerField('incrementality'), h.incrementality],
      [
        headerField('timestamp'),
        h.timestamp === undefined ? undefined : String(h.timestamp),
      ],
    ],
    { summary: 'FeedHeader', detail: `header:${ep.name}` }
  );
}

const MODE_LABELS: Record<string, string> = {
  FULL_DATASET: t('endpoint.modeFull'),
  DIFFERENTIAL: t('endpoint.modeDifferential'),
};

function isDifferential(ep: EndpointStatus): boolean {
  return ep.header?.incrementality === 'DIFFERENTIAL';
}

/** FeedHeader.incrementality in plain language, the spec value in mono. */
function modeRow(ep: EndpointStatus): string {
  const mode = ep.header?.incrementality;
  if (!mode) {
    return '';
  }
  const label = MODE_LABELS[mode];
  return fieldRow(
    headerField('incrementality'),
    label
      ? `${escHtml(label)} <span class="font-mono opacity-60">${escHtml(mode)}</span>`
      : `<span class="font-mono">${escHtml(mode)}</span>`
  );
}

/** Entities held; in DIFFERENTIAL mode, also how many the last message carried. */
function entityCount(ep: EndpointStatus): string {
  if (ep.entityCount === null) {
    return '—';
  }
  const held = `<span class="tabular-nums">${escHtml(formatNumber(ep.entityCount))}</span>`;
  if (!isDifferential(ep) || ep.messageEntityCount === null) {
    return held;
  }
  return `${held} <span class="opacity-60">${escHtml(
    t('endpoint.lastMessage', { count: ep.messageEntityCount })
  )}</span>`;
}

export interface EndpointStatusOptions extends EndpointUrlOptions {
  /** The URL as the user entered it, before resolution. */
  rawUrl: string;
  nextPollAt: number | null;
  /** Extra HTML at the bottom of the block. */
  footer?: string;
}

/** Configured, fetched successfully at least once, and its last fetch did not fail. */
export function isLive(ep: EndpointStatus): boolean {
  return !!ep.url && ep.lastSuccessAt !== null && !ep.lastError;
}

/** The status block of one endpoint. */
export function renderEndpointStatus(
  ep: EndpointStatus,
  options: EndpointStatusOptions
): string {
  const label = REALTIME_ENDPOINT_LABELS[ep.name];
  const fetched = ep.lastFetchedAt
    ? clockWithAge(ep.lastFetchedAt)
    : notReported(t('endpoint.never'));
  const dataAge = ep.feedTimestamp
    ? clockWithAge(ep.feedTimestamp * 1000)
    : notReported();

  return `
    <div class="rounded-lg border border-base-300 p-3 space-y-2">
      <div class="flex items-center gap-2">
        ${isLive(ep) ? liveDot() : ''}
        <h4 class="font-medium text-sm flex-1">${escHtml(label)}</h4>
        ${ep.inFlight ? '<span class="loading loading-spinner loading-xs"></span>' : ''}
        ${ep.lastError ? `<span class="badge badge-error badge-xs">${escHtml(t('endpoint.error'))}</span>` : ''}
        ${!ep.url ? `<span class="badge badge-ghost badge-xs">${escHtml(t('endpoint.notSet'))}</span>` : ''}
      </div>

      <dl class="text-xs space-y-1">
        ${prop(t('endpoint.lastFetched'), fetched)}
        ${fieldRow(headerField('timestamp'), dataAge)}
        ${modeRow(ep)}
        ${fieldRow(gtfsRtField('FeedMessage', 'entity'), entityCount(ep))}
        ${prop(
          t('endpoint.nextRefresh'),
          options.nextPollAt
            ? `<span data-until="${options.nextPollAt}">${escHtml(formatRelative(options.nextPollAt))}</span>`
            : '—'
        )}
      </dl>

      ${
        ep.lastError
          ? `<p class="text-xs text-error break-words">${escHtml(ep.lastError)} <span class="opacity-60">${escHtml(
              t('endpoint.errorAt', {
                time: ep.lastErrorAt ? localClock(ep.lastErrorAt) : '—',
              })
            )}</span></p>`
          : ''
      }

      ${renderEndpointUrl(options.rawUrl, options)}
      ${headerDump(ep)}
      ${options.footer ?? ''}
    </div>`;
}
