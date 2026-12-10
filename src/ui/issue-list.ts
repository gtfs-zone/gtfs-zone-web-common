/**
 * Issue list: the first level of a Check view.
 *
 * One flat list, one row per issue kind, sorted by severity (error, warning,
 * info, storage) then by count, largest first. Each row shows its label, one
 * line on why it matters, a "Quick fix" mark when the host can fix it, its
 * count as small text tinted by severity, and a muted link to the rule it
 * breaks when it has one. The row's button is stamped with `data-issue-open`;
 * the host delegates the click and opens that issue's instance list
 * (`ui/instance-list`). No fix buttons live at this level.
 *
 * Generic: no GTFS or app types, escaping only.
 */

import { escapeHtml } from '../util/escape-html';
import { formatNumber } from '../i18n/fmt';
import { t } from '../i18n/messages';
import { setNavbarBadge } from './navbar-actions';

export type IssueSeverity = 'error' | 'warning' | 'info' | 'storage';

/** Sort rank of each severity, most severe first. */
const SEVERITY_RANK: Record<IssueSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
  storage: 3,
};

/** Text tint of a level 1 count per severity. */
const SEVERITY_TEXT: Record<IssueSeverity, string> = {
  error: 'text-error',
  warning: 'text-warning',
  info: 'text-info',
  storage: 'opacity-60',
};

/** daisyUI badge class per severity. */
const SEVERITY_BADGE: Record<IssueSeverity, string> = {
  error: 'badge-error',
  warning: 'badge-warning',
  info: 'badge-info',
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
  /** A link to the rule the issue breaks; opens a new tab. */
  rule?: { href: string; text: string };
  /** The host can fix this issue's instances from the instance list. */
  quickFix?: boolean;
}

export function severityLabel(severity: IssueSeverity): string {
  return t(`issue.severity.${severity}`);
}

/** A severity badge holding a count, titled with the severity. */
export function severityBadge(severity: IssueSeverity, count: number): string {
  return `<span class="badge badge-sm ${SEVERITY_BADGE[severity]} tabular-nums" title="${escapeHtml(severityLabel(severity))}">${formatNumber(count)}</span>`;
}

/** The number a navbar badge shows: open errors plus warnings. */
export function issueBadgeCount(rows: IssueListRow[]): number {
  return rows
    .filter((row) => row.severity === 'error' || row.severity === 'warning')
    .reduce((sum, row) => sum + row.count, 0);
}

/**
 * Set a navbar Check badge from the issue rows: the `issueBadgeCount`, tinted
 * red with an error open and amber with warnings only.
 */
export function setIssueNavbarBadge(id: string, rows: IssueListRow[]): void {
  const errors = rows.some((row) => row.severity === 'error');
  setNavbarBadge(
    id,
    issueBadgeCount(rows),
    errors ? 'badge-soft badge-error' : 'badge-soft badge-warning'
  );
}

/** A row's count: small tabular text tinted by severity, titled with it. */
function severityCount(severity: IssueSeverity, count: number): string {
  return `<span class="text-xs tabular-nums ${SEVERITY_TEXT[severity]}" title="${escapeHtml(severityLabel(severity))}">${formatNumber(count)}</span>`;
}

/**
 * One row. With `ruleColumn`, every row keeps the rule column, empty when it
 * has no rule, so the counts line up.
 */
function renderRow(row: IssueListRow, ruleColumn: boolean): string {
  const why = row.why
    ? `<span class="block text-xs opacity-60">${escapeHtml(row.why)}</span>`
    : '';
  const quickFix = row.quickFix
    ? `<span class="badge badge-sm badge-outline badge-success shrink-0" data-issue-quick-fix>${escapeHtml(t('issue.quickFix'))}</span>`
    : '';
  const rule = row.rule
    ? `<a class="link link-hover text-xs opacity-60 hover:opacity-100" href="${escapeHtml(row.rule.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(row.rule.text)}</a>`
    : '';
  return `
    <li class="flex items-center gap-2" data-issue-severity="${row.severity}">
      <button type="button" class="flex-1 min-w-0 flex items-center justify-between gap-2 text-left rounded px-2 py-1 hover:bg-base-200 focus-visible:bg-base-200" data-issue-open="${escapeHtml(row.key)}">
        <span class="min-w-0"><span class="block text-sm">${escapeHtml(row.label)}</span>${why}</span>
        <span class="flex items-center gap-2 shrink-0">${quickFix}${severityCount(row.severity, row.count)}</span>
      </button>
      ${ruleColumn ? `<span class="shrink-0 min-w-36 text-right whitespace-nowrap">${rule}</span>` : ''}
    </li>
  `;
}

/**
 * The flat list, sorted by severity then count. Rows with a count of zero are
 * left out; with nothing at all it renders `empty` (default: the shared "no
 * issues" copy).
 */
export function renderIssueList(
  rows: IssueListRow[],
  options: { empty?: string } = {}
): string {
  const present = rows
    .filter((row) => row.count > 0)
    .sort(
      (a, b) =>
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
        b.count - a.count
    );
  if (present.length === 0) {
    return `<p class="text-sm opacity-60">${escapeHtml(options.empty ?? t('issue.none'))}</p>`;
  }
  const ruleColumn = present.some((row) => row.rule);
  return `<ul class="space-y-0.5">${present.map((row) => renderRow(row, ruleColumn)).join('')}</ul>`;
}
