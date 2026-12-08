/**
 * Holds: the Check issue list groups rows by severity in a fixed order and
 * drops empty ones; the navbar count is errors plus warnings; an instance row
 * is selectable only when it has an automatic fix, and only then toggles on a
 * row click or Space; the instance search
 * matches label, detail, change and members; everything is escaped; a
 * file label links to its reference section.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import {
  issueBadgeCount,
  renderIssueList,
  type IssueListRow,
} from '../src/ui/issue-list';
import {
  matchInstance,
  renderInstanceRow,
  type IssueInstance,
} from '../src/ui/instance-list';

const rows: IssueListRow[] = [
  { key: 'c', severity: 'cleanup', label: 'Shapes to simplify', count: 4 },
  { key: 'w', severity: 'warning', label: 'Whitespace', count: 2 },
  { key: 'e', severity: 'error', label: 'Bad <ref>', count: 3 },
  { key: 'z', severity: 'storage', label: 'Nothing', count: 0 },
];

describe('renderIssueList', () => {
  it('groups by severity, errors first, and drops empty rows and groups', () => {
    const html = renderIssueList(rows);
    const order = [...html.matchAll(/data-issue-severity="(\w+)"/g)].map(
      (m) => m[1]
    );
    assert.deepEqual(order, ['error', 'warning', 'cleanup']);
    assert.doesNotMatch(html, /data-issue-open="z"/);
    assert.match(html, /Bad &lt;ref&gt;/);
  });

  it('renders the empty copy when nothing is open', () => {
    assert.match(renderIssueList([], { empty: 'All good' }), /All good/);
  });
});

describe('issueBadgeCount', () => {
  it('counts errors and warnings only', () => {
    assert.equal(issueBadgeCount(rows), 5);
  });
});

const fixable: IssueInstance = {
  id: 's1',
  label: 'Main St',
  detail: 'stops.txt',
  change: { from: ' Main St ', to: 'Main St' },
  link: true,
};
const manual: IssueInstance = { id: 's2', label: 'Elm', link: false };
const cluster: IssueInstance = {
  id: 'g1',
  label: '3 stops named Depot',
  change: { text: 'merge into D1' },
  members: [{ label: 'D2', detail: '12 m away', link: true }],
};

describe('renderInstanceRow', () => {
  it('gives a fixable instance a live checkbox, ticked when selected', () => {
    const html = renderInstanceRow(fixable, 0, true, true);
    assert.match(html, /data-instance-check="0"[^>]* checked/);
    assert.match(html, /line-through[^>]*> Main St <\/span> -&gt;/);
  });

  it('makes a fixable row a focusable toggle', () => {
    assert.match(
      renderInstanceRow(fixable, 0, true, false),
      /data-instance-toggle="0" tabindex="0"/
    );
  });

  it('does not make a row with no fix or a read-only row a toggle', () => {
    assert.doesNotMatch(
      renderInstanceRow(manual, 1, true, false),
      /data-instance-toggle|tabindex/
    );
    assert.doesNotMatch(
      renderInstanceRow(fixable, 0, false, false),
      /data-instance-toggle|tabindex/
    );
  });

  it('disables the checkbox of an instance with no fix', () => {
    const html = renderInstanceRow(manual, 1, true, false);
    assert.match(html, /type="checkbox"[^>]* disabled/);
    assert.doesNotMatch(html, /data-instance-check/);
    assert.doesNotMatch(html, /data-instance-open/);
  });

  it('renders no checkbox in a read-only list', () => {
    assert.doesNotMatch(
      renderInstanceRow(fixable, 0, false, false),
      /checkbox/
    );
  });

  it('does not say an instance has no fix in a read-only list', () => {
    assert.doesNotMatch(
      renderInstanceRow(manual, 1, false, false),
      /No automatic fix/
    );
  });

  it('lists members with their own open target', () => {
    const html = renderInstanceRow(cluster, 2, true, false);
    assert.match(html, /data-instance-open="2" data-instance-member="0"/);
    assert.match(html, /merge into D1/);
  });

  it('links a file label to its reference section', () => {
    const html = renderInstanceRow(
      { id: 'f', label: 'stops.txt', file: true },
      3,
      false,
      false
    );
    assert.match(html, /href="[^"]*#stopstxt"[^>]*>stops\.txt<\/a>/);
  });
});

describe('matchInstance', () => {
  it('matches label, detail, change and member text', () => {
    assert.ok(matchInstance(fixable, 'main'));
    assert.ok(matchInstance(fixable, 'stops.txt'));
    assert.ok(matchInstance(cluster, 'merge into'));
    assert.ok(matchInstance(cluster, '12 m'));
    assert.ok(!matchInstance(manual, 'depot'));
  });
});
