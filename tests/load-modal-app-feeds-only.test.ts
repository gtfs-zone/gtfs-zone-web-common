// @vitest-environment happy-dom
/**
 * Holds: `appFeedsOnly` lists the app rows and the stored feeds and nothing
 * else, without fetching the catalog; by default the custom row, the catalog
 * and Refetch are there. Documented on `LoadModalOptions.appFeedsOnly` in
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

  it('says so when the search leaves no row', () => {
    void open(true);
    search('feed');
    assert.equal(document.querySelector('#load-results p.text-center'), null);
    search('nothing like it');
    assert.ok(document.querySelector('#load-results p.text-center'));
  });

  it('is off by default', () => {
    void open();
    assert.equal(count('[data-custom-url]'), 1);
    assert.equal(count('[data-refetch-id="a"]'), 1);
    assert.equal(loadFeedCatalog.mock.calls.length, 1);
  });
});
