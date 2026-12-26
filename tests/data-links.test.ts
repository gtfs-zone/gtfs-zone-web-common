// @vitest-environment happy-dom
/**
 * Holds: the links to the data pages have the shape gtfs.zone serves, with the
 * feed id encoded; the shell links the index; the load modal links a feed's
 * page only for a pick with a catalog id, and an app section's heading stays
 * escaped text whether or not it is a link. Documented in README.md (App
 * shell, Load modal).
 */
import { afterEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import type { CatalogFeed } from '../src/gtfs/feed-catalog';

const FEED: CatalogFeed = {
  feedId: 'f-8c5d5cc66b',
  name: 'Feed A',
  altNames: [],
  place: [],
  placeTags: [],
  state: 'up',
  roleState: { scheduled: 'up' },
  urls: { scheduled: ['https://a.example/g.zip'] },
  agencyCount: 1,
  overlaps: [],
};

vi.mock('../src/gtfs/feed-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/gtfs/feed-catalog')>()),
  loadFeedCatalog: () => Promise.resolve([FEED]),
}));

import { mountAppShell } from '../src/ui/app-shell';
import { showLoadModal, type LoadModalOptions } from '../src/ui/load-modal';
import {
  DATA_INDEX_URL,
  datasetUrl,
  feedDataUrl,
} from '../src/util/data-links';

const FEED_URL = 'https://gtfs.zone/data/feed/?id=f-8c5d5cc66b';

const $ = <T extends HTMLElement>(selector: string) =>
  document.querySelector<T>(selector);

const feedLink = () => $<HTMLAnchorElement>('#load-details-data a');

/** Open the modal and wait for the catalog rows. */
async function open(options: LoadModalOptions = {}): Promise<void> {
  void showLoadModal(null, options);
  await vi.waitFor(() =>
    assert.ok($('#load-status')!.classList.contains('hidden'))
  );
}

function openSection(heading: string, headingHref?: string): HTMLElement {
  void showLoadModal(null, {
    appFeedsOnly: true,
    sections: [{ heading, headingHref, offers: [{ id: 'x', name: 'Feed X' }] }],
  });
  return $('#load-sections p')!;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('data links', () => {
  it('builds the three targets', () => {
    assert.equal(DATA_INDEX_URL, 'https://gtfs.zone/data/');
    assert.equal(
      datasetUrl('rt-archive'),
      'https://gtfs.zone/data/rt-archive/'
    );
    assert.equal(feedDataUrl('f-8c5d5cc66b'), FEED_URL);
    assert.equal(
      feedDataUrl('a b&c'),
      'https://gtfs.zone/data/feed/?id=a%20b%26c'
    );
  });
});

describe('shell data link', () => {
  it('lists the data index once, after the tools', () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    mountAppShell({
      brandPrefix: 'edit',
      brandSuffix: '.gtfs.zone',
      panelPlaceholder: '',
    });
    const links = [
      ...document.querySelectorAll<HTMLAnchorElement>('.dropdown-content a'),
    ];
    assert.equal(links.filter((a) => a.href === DATA_INDEX_URL).length, 1);
    assert.equal(links.at(-1)!.href, DATA_INDEX_URL);
    assert.equal(links.at(-1)!.getAttribute('aria-current'), null);
  });
});

describe('load modal feed data link', () => {
  it('links a catalog row, and clears the link for the custom page', async () => {
    await open();
    $('[data-row-id]')!.click();
    assert.equal(feedLink()!.href, FEED_URL);
    $('#load-back')!.click();
    $('[data-custom-url]')!.click();
    assert.equal(feedLink(), null);
  });

  it('links a Refetch only when the stored feed is in the catalog', async () => {
    await open({
      library: {
        feeds: [
          { id: 'a', name: 'A', sourceUrl: 'https://a.example/g.zip' },
          { id: 'b', name: 'B', sourceUrl: 'https://b.example/g.zip' },
        ],
      },
    });
    $('[data-refetch-id="a"]')!.click();
    assert.equal(feedLink()!.href, FEED_URL);
    $('#load-back')!.click();
    $('[data-refetch-id="b"]')!.click();
    assert.equal(feedLink(), null);
  });

  it('credits the feed list to its dataset page', async () => {
    await open();
    assert.ok($(`#load-list-page a[href="${datasetUrl('feed-catalog')}"]`));
  });
});

describe('load modal section heading', () => {
  it('is plain text without a link', () => {
    const p = openSection('Archive <b>');
    assert.equal(p.textContent, 'Archive <b>');
    assert.equal(p.children.length, 0);
  });

  it('links the heading and escapes its text and URL', () => {
    const p = openSection('A <b>', 'https://gtfs.zone/data/?a="b"&c');
    const a = p.querySelector('a')!;
    assert.equal(p.textContent, 'A <b>');
    assert.equal(a.children.length, 0);
    assert.equal(a.getAttribute('href'), 'https://gtfs.zone/data/?a="b"&c');
    assert.equal(a.getAttribute('rel'), 'noopener noreferrer');
  });

  it('leaves a URL that is not http or https unlinked', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const p = openSection('Archive', 'javascript:alert(1)');
    assert.equal(p.querySelector('a'), null);
    assert.equal(p.textContent, 'Archive');
    assert.equal(warn.mock.calls.length, 1);
  });
});
