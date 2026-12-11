/**
 * Issue list: the first level of a Check view.
 *
 * One flat list, one row per issue kind, sorted by severity (error, warning,
 * info, storage) then by count, largest first. Each row shows its label, one
 * line on why it matters, a "Quick fix" mark when the host can fix it, its
 * count as small text tinted by severity; a row whose issue breaks a rule gets
 * a muted second line naming it (link, rule id, the rule's own severity). The
 * row's button, which covers the whole row, is stamped with `data-issue-open`;
 * the host delegates the click and opens that issue's instance list
 * (`ui/instance-list`). No fix buttons live at this level.
 *
 * Generic: no GTFS or app types. Labels and why lines come from the host as
 * HTML (`tHtml` styles their GTFS names); everything else is escaped.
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

/** A rule's own severity, as its source rates it. */
export type RuleSeverity = 'error' | 'warning' | 'info';

/** The rule an issue breaks. */
export interface IssueRule {
  /** The rule's page; opens a new tab. */
  href: string;
  /** Link text, e.g. the rule source's name. */
  text: string;
  /** The rule's id, shown in mono beside the link. */
  id?: string;
  severity?: RuleSeverity;
}

export interface IssueListRow {
  /** Stamped as `data-issue-open`; the host maps it back to the issue. */
  key: string;
  severity: IssueSeverity;
  /** The issue's label as HTML, e.g. from `tHtml`. */
  labelHtml: string;
  count: number;
  /** One line on why it matters, as HTML. */
  whyHtml?: string;
  rule?: IssueRule;
  /** The host can fix this issue's instances from the instance list. */
  quickFix?: boolean;
}

export function severityLabel(severity: IssueSeverity): string {
  return t(`issue.severity.${severity}`);
}

/** A rule severity's singular name, e.g. "Warning". */
export function ruleSeverityLabel(severity: RuleSeverity): string {
  return t(`issue.ruleSeverity.${severity}`);
}

/**
 * A rule's link, its id in mono and its severity as a small outlined badge
 * tinted like the counts. Inline; the caller places and mutes it.
 */
export function renderIssueRule(rule: IssueRule): string {
  const id = rule.id
    ? `<code class="font-mono">${escapeHtml(rule.id)}</code>`
    : '';
  const severity = rule.severity
    ? `<span class="badge badge-xs badge-outline ${SEVERITY_TEXT[rule.severity]}">${escapeHtml(ruleSeverityLabel(rule.severity))}</span>`
    : '';
  return `<span class="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs" data-issue-rule><a class="link link-hover" href="${escapeHtml(rule.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(rule.text)}</a>${id}${severity}</span>`;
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
 * One row: label and counts, then the rule on a muted second line. The
 * button's `::after` covers the whole row, so the rule line opens the issue
 * too; only the rule's link sits above it.
 */
function renderRow(row: IssueListRow): string {
  const why = row.whyHtml
    ? `<span class="block text-xs opacity-60">${row.whyHtml}</span>`
    : '';
  const quickFix = row.quickFix
    ? `<span class="badge badge-sm badge-outline badge-success shrink-0" data-issue-quick-fix>${escapeHtml(t('issue.quickFix'))}</span>`
    : '';
  const rule = row.rule
    ? `<div class="px-2 pb-1 opacity-60 group-hover:opacity-100 [&_a]:relative [&_a]:z-10">${renderIssueRule(row.rule)}</div>`
    : '';
  return `
    <li class="group relative rounded hover:bg-base-200 has-[[data-issue-open]:focus-visible]:bg-base-200" data-issue-severity="${row.severity}">
      <button type="button" class="w-full min-w-0 flex items-center justify-between gap-2 text-left px-2 py-1 outline-none after:absolute after:inset-0 after:rounded" data-issue-open="${escapeHtml(row.key)}">
        <span class="min-w-0"><span class="block text-sm">${row.labelHtml}</span>${why}</span>
        <span class="flex items-center gap-2 shrink-0">${quickFix}${severityCount(row.severity, row.count)}</span>
      </button>
      ${rule}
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
  return `<ul class="space-y-0.5">${present.map(renderRow).join('')}</ul>`;
}
