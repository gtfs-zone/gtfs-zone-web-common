// Holds the unit steps of formatBytes in src/gtfs/feed-download.ts.
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import { formatBytes } from '../src/gtfs/feed-download';

describe('formatBytes', () => {
  it('steps from B to KB to MB to GB at each 1024', () => {
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(2048), '2 KB');
    assert.equal(formatBytes(1024 * 1024 * 1.5), '1.5 MB');
    assert.equal(formatBytes(1024 * 1024 * 1023.9), '1023.9 MB');
    assert.equal(formatBytes(10246.2 * 1024 * 1024), '10.0 GB');
  });
});
