// @vitest-environment happy-dom
/**
 * Holds: `appFeedsOnly` lists the app rows and the stored feeds and nothing
 * else, without fetching the catalog, and has no Load button unless a details
 * page can open; by default the custom row, the catalog, Refetch and Load are
 * there. Documented on `LoadModalOptions.appFeedsOnly` in
 * `src/ui/load-modal.ts` and in README.md (Load modal).
 */
import { afterEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

const loadFeedCatalog = vi.hoisted(() => vi.fn(() => Promise.resolve([])));
vi.mock('../src/gtfs/feed-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/gtfs/feed-catalog')>()),
  loadFeedCatalog,
}));

import { showLoadModal } from '../src/ui/load-modal';

const count = (selector: string) => document.querySelectorAll(selector).length;

function open(appFeedsOnly?: boolean) {
  return showLoadModal(null, {
    appFeedsOnly,
    sections: [{ heading: 'Archive', offers: [{ id: 'x', name: 'Feed X' }] }],
    library: {
      feeds: [
        { id: 'a', name: 'Feed A', sourceUrl: 'https://a.example/g.zip' },
      ],
    },
  });
}

function search(text: string): void {
  const input = document.querySelector<HTMLInputElement>('#load-search')!;
  input.value = text;
  input.dispatchEvent(new Event('input'));
}

/** The action bar's buttons, in order. */
const actions = () =>
  [...document.querySelectorAll('button[data-idx]')].map((b) => b.textContent);

/** Whether the search comes before the app rows. */
const searchIsFirst = () =>
  Boolean(
    document
      .querySelector('#load-search')!
      .compareDocumentPosition(document.querySelector('#load-sections')!) &
    Node.DOCUMENT_POSITION_FOLLOWING
  );

function press(
  key: string,
  target: Element = document.querySelector('#load-search')!
): void {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  );
}

afterEach(() => {
  document.body.innerHTML = '';
  loadFeedCatalog.mockClear();
});

describe('load modal appFeedsOnly', () => {
  it('lists only the app rows and the stored feeds', async () => {
    const result = open(true);
    assert.equal(count('[data-offer-id="x"]'), 1);
    assert.equal(count('[data-stored-id="a"]'), 1);
    assert.equal(count('[data-custom-url]'), 0);
    assert.equal(count('[data-refetch-id]'), 0);
    assert.equal(loadFeedCatalog.mock.calls.length, 0);

    document.querySelector<HTMLElement>('[data-offer-id="x"]')!.click();
    assert.deepEqual(await result, { kind: 'offer', id: 'x' });
  });

  it('puts the search above the app rows, and filters them', () => {
    void open(true);
    assert.equal(searchIsFirst(), true);
    search('nothing like it');
    assert.equal(count('[data-offer-id]'), 0);
    search('feed x');
    assert.equal(count('[data-offer-id="x"]'), 1);
  });

  it('says so when the search leaves no row', () => {
    void open(true);
    search('feed');
    assert.equal(document.querySelector('#load-results p.text-center'), null);
    search('nothing like it');
    assert.ok(document.querySelector('#load-results p.text-center'));
  });

  it('has no Load button, and Enter does nothing', async () => {
    const result = open(true);
    assert.deepEqual(actions(), ['Cancel']);
    press('Enter');
    await Promise.resolve();
    assert.equal(count('.modal'), 1);
    press('Escape');
    assert.equal(await result, null);
    assert.equal(count('.modal'), 0);
  });

  it('keeps Load when an app row opens the details page', async () => {
    const result = showLoadModal<string>(null, {
      appFeedsOnly: true,
      sections: [{ heading: 'Archive', offers: [{ id: 'x', name: 'Feed X' }] }],
      details: () => ({ html: '<p></p>', read: () => ({ value: 'v' }) }),
    });
    assert.deepEqual(actions(), ['Load', 'Cancel']);
    document.querySelector<HTMLElement>('[data-offer-id="x"]')!.click();
    press('Enter', document.querySelector('.modal-box')!);
    assert.deepEqual(await result, { kind: 'offer', id: 'x', details: 'v' });
  });

  it('is off by default', () => {
    void open();
    assert.equal(count('[data-custom-url]'), 1);
    assert.equal(searchIsFirst(), false);
    assert.equal(count('.modal-box.h-\\[80vh\\]'), 1);
    assert.equal(count('[data-refetch-id="a"]'), 1);
    assert.deepEqual(actions(), ['Load', 'Cancel']);
    assert.equal(loadFeedCatalog.mock.calls.length, 1);
  });
});
