// @vitest-environment happy-dom
/**
 * Holds: a stored feed row has a Delete button only when the library gives
 * `onDelete`. Documented on `FeedLibrary.onDelete` in `src/ui/load-modal.ts`
 * and in README.md (Load modal).
 */
import { afterEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

vi.mock('../src/gtfs/feed-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/gtfs/feed-catalog')>()),
  loadFeedCatalog: () => Promise.resolve([]),
}));

import { showLoadModal, type FeedLibrary } from '../src/ui/load-modal';

const feeds = [{ id: 'a', name: 'Feed A' }];

function storedRowButtons(library: FeedLibrary): {
  stored: number;
  deletes: number;
} {
  void showLoadModal(null, { library });
  return {
    stored: document.querySelectorAll('[data-stored-id="a"]').length,
    deletes: document.querySelectorAll('[data-delete-id]').length,
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('load modal stored feed Delete button', () => {
  it('is shown when the library can delete', () => {
    const { stored, deletes } = storedRowButtons({
      feeds,
      onDelete: () => Promise.resolve(),
    });
    assert.equal(stored, 1);
    assert.equal(deletes, 1);
  });

  it('is absent when the library has no onDelete', () => {
    const { stored, deletes } = storedRowButtons({ feeds });
    assert.equal(stored, 1);
    assert.equal(deletes, 0);
  });
});
