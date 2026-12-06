/**
 * Issue list: the first level of a Check view.
 *
 * One row per issue kind, grouped by severity (errors, warnings, cleanup,
 * storage) in that order. Each row shows its label, count, one line on why it
 * matters and an optional spec link. A row is a button stamped with
 * `data-issue-open`; the host delegates the click and opens that issue's
 * instance list (`ui/instance-list`). No fix buttons live at this level.
 *
 * Generic: no GTFS or app types, escaping only.
 */

import { escapeHtml } from '../util/escape-html';
import { formatNumber } from '../i18n/fmt';
import { t } from '../i18n/messages';

export type IssueSeverity = 'error' | 'warning' | 'cleanup' | 'storage';

/** Display order of the severity groups. */
const SEVERITY_ORDER: IssueSeverity[] = [
  'error',
  'warning',
  'cleanup',
  'storage',
];

/** daisyUI badge class per severity. */
const SEVERITY_BADGE: Record<IssueSeverity, string> = {
  error: 'badge-error',
  warning: 'badge-warning',
  cleanup: 'badge-info',
  storage: 'badge-ghost',
};

export interface IssueListRow {
  /** Stamped as `data-issue-open`; the host maps it back to the issue. */
  key: string;
  severity: IssueSeverity;
  label: string;
  count: number;
  /** One line on why it matters. */
  why?: string;
  /** Link to the spec section the issue is about. */
  specUrl?: string;
}

export function severityLabel(severity: IssueSeverity): string {
  return t(`issue.severity.${severity}`);
}

/** A severity badge holding a count. */
export function severityBadge(severity: IssueSeverity, count: number): string {
  return `<span class="badge badge-sm ${SEVERITY_BADGE[severity]} tabular-nums">${formatNumber(count)}</span>`;
}

/** The number a navbar badge shows: open errors plus warnings. */
export function issueBadgeCount(rows: IssueListRow[]): number {
  return rows
    .filter((row) => row.severity === 'error' || row.severity === 'warning')
    .reduce((sum, row) => sum + row.count, 0);
}

/** A spec link opening in a new tab, or nothing. */
export function specLink(url: string | undefined): string {
  return url
    ? `<a class="link link-hover text-xs shrink-0" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('issue.spec'))}</a>`
    : '';
}

function renderRow(row: IssueListRow): string {
  const why = row.why
    ? `<span class="block text-xs opacity-60">${escapeHtml(row.why)}</span>`
    : '';
  return `
    <li class="flex items-start gap-2">
      <button type="button" class="flex-1 min-w-0 flex items-start justify-between gap-2 text-left rounded px-2 py-1 hover:bg-base-200 focus-visible:bg-base-200" data-issue-open="${escapeHtml(row.key)}">
        <span class="min-w-0"><span class="block text-sm">${escapeHtml(row.label)}</span>${why}</span>
        ${severityBadge(row.severity, row.count)}
      </button>
      <span class="pt-1.5">${specLink(row.specUrl)}</span>
    </li>
  `;
}

/**
 * The grouped list. Rows with a count of zero are left out, and so is a group
 * with no rows left; with nothing at all it renders `empty` (default: the
 * shared "no issues" copy).
 */
export function renderIssueList(
  rows: IssueListRow[],
  options: { empty?: string } = {}
): string {
  const present = rows.filter((row) => row.count > 0);
  if (present.length === 0) {
    return `<p class="text-sm opacity-60">${escapeHtml(options.empty ?? t('issue.none'))}</p>`;
  }
  return SEVERITY_ORDER.map((severity) => {
    const group = present.filter((row) => row.severity === severity);
    if (group.length === 0) {
      return '';
    }
    return `
      <section class="space-y-1" data-issue-severity="${severity}">
        <h3 class="font-semibold text-sm">${escapeHtml(severityLabel(severity))}</h3>
        <ul class="space-y-0.5">${group.map(renderRow).join('')}</ul>
      </section>
    `;
  }).join('');
}
