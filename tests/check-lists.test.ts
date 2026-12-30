/**
 * Holds: the Check issue list is one flat list sorted by severity, then by
 * count, and drops empty rows; a row shows its rule, when it has one, on a
 * second line (link, mono id, severity badge) and its "Quick fix" mark, and its count as plain text, not a badge; the navbar count is errors plus warnings; an instance row
 * is selectable only when it has an automatic fix, and only then toggles on a
 * row click or Space; a selected row is highlighted with a check icon, not a
 * checkbox, and a row with no fix is dimmed with the reason as its tooltip;
 * one fix action is one apply button, several are a radio choice above a
 * single apply button; the instance search
 * matches label, detail, change and members; issue labels are host HTML,
 * instance text is escaped, `{ name }` parts are styled names and `{ html }`
 * parts are inserted as host markup, searched by their text; a file
 * label is a styled name, linked to its reference section without an href; every id the host gives an
 * href is a selectable anchor, in the label, members and text parts; long
 * member lists and collapsed text tails sit behind one "... and N more"
 * button with the rest hidden, searchable, and drawn in full once expanded.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import {
  issueBadgeCount,
  renderIssueList,
  type IssueListRow,
} from '../src/ui/issue-list';
import {
  instanceSummary,
  renderActionBar,
  matchInstance,
  renderInstanceRow,
  type IssueInstance,
} from '../src/ui/instance-list';

const rows: IssueListRow[] = [
  {
    key: 'c',
    severity: 'info',
    labelHtml: 'Shapes to simplify',
    count: 4,
    quickFix: true,
  },
  { key: 'w', severity: 'warning', labelHtml: 'Whitespace', count: 2 },
  {
    key: 'e',
    severity: 'error',
    labelHtml: 'Bad <code class="gtfs-name">stops.txt</code>',
    count: 3,
    rule: {
      href: 'https://example.com/rule',
      text: 'Rule',
      id: 'bad_ref',
      severity: 'warning',
    },
  },
  { key: 'e2', severity: 'error', labelHtml: 'Worse', count: 9 },
  { key: 'z', severity: 'storage', labelHtml: 'Nothing', count: 0 },
];

describe('renderIssueList', () => {
  it('sorts by severity, then count, and drops empty rows', () => {
    const html = renderIssueList(rows);
    const order = [...html.matchAll(/data-issue-open="(\w+)"/g)].map(
      (m) => m[1]
    );
    assert.deepEqual(order, ['e2', 'e', 'w', 'c']);
    assert.doesNotMatch(html, /<h3/);
    assert.match(html, /Bad <code class="gtfs-name">stops\.txt<\/code>/);
  });

  it('shows the rule link and the quick fix mark', () => {
    const html = renderIssueList(rows);
    assert.equal([...html.matchAll(/href=/g)].length, 1);
    assert.match(html, /href="https:\/\/example\.com\/rule"[^>]*>Rule</);
    assert.equal([...html.matchAll(/data-issue-quick-fix/g)].length, 1);
  });

  it('puts the rule on its own line, under the stretched row button', () => {
    const html = renderIssueList(rows);
    assert.equal([...html.matchAll(/data-issue-rule/g)].length, 1);
    assert.match(html, /<\/button>\s*<div[^>]*><span[^>]*data-issue-rule>/);
    assert.match(html, /<code class="font-mono">bad_ref<\/code>/);
    assert.match(html, /badge-outline text-warning">Warning</);
    assert.doesNotMatch(html, /min-w-36/);
    assert.match(
      html,
      /<li class="group relative[^"]*"[^>]*>\s*<button[^>]*after:inset-0[^>]*data-issue-open/
    );
    assert.match(html, /\[&_a\]:z-10/);
  });

  it('shows the pointer over the whole row', () => {
    assert.match(
      renderIssueList(rows),
      /<button[^>]*cursor-pointer[^>]*data-issue-open/
    );
  });

  it('shows counts as tinted text, not badges', () => {
    const html = renderIssueList(rows);
    assert.doesNotMatch(html, /class="badge[^"]*text-error|badge-error/);
    assert.match(html, /class="[^"]*text-error[^"]*"[^>]*>9</);
  });

  it('renders the empty copy when nothing is open', () => {
    assert.match(renderIssueList([], { empty: 'All good' }), /All good/);
  });
});

describe('issueBadgeCount', () => {
  it('counts errors and warnings only', () => {
    assert.equal(issueBadgeCount(rows), 14);
  });
});

const fixable: IssueInstance = {
  id: 's1',
  label: 'Main St',
  detail: 'stops.txt',
  change: { from: ' Main St ', to: 'Main St' },
  href: '#stop=s1',
};
const manual: IssueInstance = { id: 's2', label: 'Elm' };
const cluster: IssueInstance = {
  id: 'g1',
  label: '3 stops named Depot',
  change: { text: ['merge into ', { text: 'D1', href: '#stop=D1' }] },
  members: [{ label: 'D2', detail: '12 m away', href: '#stop=D2' }],
};

describe('renderInstanceRow', () => {
  it('highlights a selected row, no checkbox or check icon', () => {
    const html = renderInstanceRow(fixable, 0, true, true);
    assert.match(
      html,
      /<li class="[^"]*bg-primary\/10 ring-1 ring-primary\/40/
    );
    assert.match(html, /aria-checked="true"/);
    assert.doesNotMatch(html, /<input|<svg/);
    assert.match(html, /line-through[^>]*> Main St <\/span> -&gt;/);
  });

  it('does not highlight an unselected row', () => {
    const html = renderInstanceRow(fixable, 0, true, false);
    assert.doesNotMatch(html, /bg-primary\/10/);
    assert.match(html, /aria-checked="false"/);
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

  it('dims an instance with no fix and gives the reason as its tooltip', () => {
    const html = renderInstanceRow(manual, 1, true, false);
    assert.match(
      html,
      /<li class="[^"]*opacity-50" data-instance-row="1" title="No automatic fix: open it to edit by hand">/
    );
    assert.doesNotMatch(html, /<svg/);
    assert.doesNotMatch(html, /data-instance-open/);
  });

  it('renders no toggle state in a read-only list', () => {
    const html = renderInstanceRow(fixable, 0, false, false);
    assert.doesNotMatch(html, /aria-checked/);
  });

  it('does not say an instance has no fix in a read-only list', () => {
    assert.doesNotMatch(
      renderInstanceRow(manual, 1, false, false),
      /No automatic fix/
    );
  });

  it('links the label as a selectable anchor', () => {
    assert.match(
      renderInstanceRow(fixable, 0, true, false),
      /<a href="#stop=s1"[^>]* draggable="false" data-instance-open="0">Main St<\/a>/
    );
  });

  it('links members and ids inside the change text', () => {
    const html = renderInstanceRow(cluster, 2, true, false);
    assert.match(html, /<a href="#stop=D2"[^>]*data-instance-open="2">D2<\/a>/);
    assert.match(
      html,
      /merge into <a href="#stop=D1"[^>]*data-instance-open="2">D1<\/a>/
    );
  });

  it('escapes link hrefs and text', () => {
    const html = renderInstanceRow(
      { id: 'x', label: 'a', detail: [{ text: '<b>', href: '#"x' }] },
      0,
      false,
      false
    );
    assert.match(html, /href="#&quot;x"[^>]*>&lt;b&gt;<\/a>/);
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

  it('styles a linked file label and name parts as GTFS names', () => {
    const html = renderInstanceRow(
      {
        id: 'f',
        label: 'stops.txt',
        file: true,
        href: '#table=stops.txt',
        detail: ['missing ', { name: '<stop_name>' }],
      },
      4,
      false,
      false
    );
    assert.match(
      html,
      /<a href="#table=stops\.txt" class="gtfs-name link link-hover"[^>]*>stops\.txt<\/a>/
    );
    assert.match(
      html,
      /missing <code class="gtfs-name">&lt;stop_name&gt;<\/code>/
    );
  });

  it('inserts html parts as host markup and still escapes plain text', () => {
    const marked: IssueInstance = {
      id: 'h',
      label: 'a',
      detail: ['<i>', { html: 'set <code class="gtfs-name">stop_name</code>' }],
      change: {
        text: [
          { html: 'delete &lt;3 <code class="gtfs-name">trips.txt</code>' },
        ],
      },
    };
    const html = renderInstanceRow(marked, 0, false, false);
    assert.match(
      html,
      /&lt;i&gt;set <code class="gtfs-name">stop_name<\/code>/
    );
    assert.match(
      html,
      /delete &lt;3 <code class="gtfs-name">trips\.txt<\/code>/
    );
    assert.ok(matchInstance(marked, 'set stop_name'));
    assert.ok(matchInstance(marked, 'delete <3 trips.txt'));
    assert.ok(!matchInstance(marked, 'code'));
    assert.equal(instanceSummary(marked.detail!), '<i>set stop_name');
  });

  it('draws an escaped swatch before the label', () => {
    const html = renderInstanceRow(
      { id: 's', label: 'stops.txt', swatch: 'red" onclick="x' },
      0,
      false,
      false
    );
    assert.match(
      html,
      /style="background: red&quot; onclick=&quot;x" aria-hidden="true"><\/span><span>stops\.txt</
    );
  });
});

const crowd: IssueInstance = {
  id: 'g2',
  label: 'Depot',
  detail: [
    'a, b',
    { more: [', c, ', { text: 'D9', href: '#stop=D9' }], count: 2 },
  ],
  members: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7'].map((label) => ({
    label,
  })),
};

describe('collapsed lists', () => {
  it('hides members past five behind one button', () => {
    const html = renderInstanceRow(crowd, 4, false, false);
    assert.match(
      html,
      /<li data-more-host><button[^>]*data-more>… and 2 more</
    );
    assert.match(html, /<li hidden data-more-rest><span>M6<\/span><\/li>/);
    assert.doesNotMatch(html, /<li hidden data-more-rest><span>M5/);
  });

  it('hides a text tail behind one button, its links intact', () => {
    const html = renderInstanceRow(crowd, 4, false, false);
    assert.match(
      html,
      /a, b <button[^>]*data-more>… and 2 more<\/button><span hidden data-more-rest>, c, <a href="#stop=D9"/
    );
  });

  it('draws everything once expanded', () => {
    const html = renderInstanceRow(crowd, 4, false, false, true);
    assert.doesNotMatch(html, /data-more/);
    assert.match(html, /a, b, c, <a href="#stop=D9"/);
  });

  it('searches the hidden tail and summarises it for tooltips', () => {
    assert.ok(matchInstance(crowd, 'd9'));
    assert.equal(instanceSummary(crowd.detail!), 'a, b … and 2 more');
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

describe('renderActionBar', () => {
  const del = {
    id: 'delete',
    label: 'Delete',
    destructive: true,
    apply: (selected: readonly IssueInstance[]) =>
      `Delete ${selected.length} rows`,
  };
  const move = {
    id: 'move',
    label: 'Move into route_networks',
    apply: (selected: readonly IssueInstance[]) =>
      `Move ${selected.length} rows`,
  };

  it('draws one apply button and no choice for a single action', () => {
    const html = renderActionBar([del], 'delete', 'g1');
    assert.equal(html.match(/data-instance-apply/g)?.length, 1);
    assert.doesNotMatch(html, /radiogroup|type="radio"/);
  });

  it('draws a radio choice above one apply button for several actions', () => {
    const html = renderActionBar([move, del], 'delete', 'g1');
    assert.equal(html.match(/data-instance-apply/g)?.length, 1);
    assert.equal(html.match(/type="radio"/g)?.length, 2);
    assert.match(html, /name="g1" value="delete"[^>]* checked/);
    assert.doesNotMatch(html, /value="move"[^>]* checked/);
    assert.ok(html.indexOf('radiogroup') < html.indexOf('data-instance-apply'));
  });

  it('draws nothing without actions', () => {
    assert.equal(renderActionBar([], '', 'g1'), '');
  });
});
