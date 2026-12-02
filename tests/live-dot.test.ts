/**
 * Holds: the live dot is a titled image with a pinging dot behind a solid one;
 * an endpoint is live only when configured, fetched successfully and not
 * failing.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import { liveDot } from '../src/ui/live-dot';
import { isLive } from '../src/gtfs/endpoint-status';
import type { EndpointStatus } from '../src/gtfs/rt-poller';

describe('liveDot', () => {
  it('stacks a pinging dot behind a solid one', () => {
    const html = liveDot();
    assert.match(html, /role="img" title="Live data" aria-label="Live data"/);
    assert.equal(html.match(/status status-success status-sm/g)?.length, 2);
    assert.match(html, /motion-safe:animate-ping/);
  });

  it('escapes a custom title', () => {
    assert.match(liveDot({ title: 'a"b', size: 'xs' }), /title="a&quot;b"/);
  });
});

describe('isLive', () => {
  const ep = {
    url: 'https://example.com/vp',
    lastSuccessAt: 1,
    lastError: null,
  } as EndpointStatus;

  it('is live after a successful fetch', () => {
    assert.equal(isLive(ep), true);
  });

  it('is not live unconfigured, never fetched, or failing', () => {
    assert.equal(isLive({ ...ep, url: '' }), false);
    assert.equal(isLive({ ...ep, lastSuccessAt: null }), false);
    assert.equal(isLive({ ...ep, lastError: 'HTTP 500' }), false);
  });
});
