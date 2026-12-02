/**
 * Holds: the route row links a scheduled route, falls back to the reported
 * id, then to "not reported", and the relationship row names the value in
 * plain language beside the spec value.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import { gtfsRtField } from '../src/gtfs/field';
import type { GTFSScheduled } from '../src/gtfs/scheduled';
import { relationshipRow, routeRow } from '../src/gtfs/trip-rows';

const ctx = { href: () => '#x' };
const field = gtfsRtField('TripDescriptor', 'route_id');
const feed = {
  routes: new Map([['r1', { id: 'r1', short_name: '', long_name: 'Red' }]]),
} as unknown as GTFSScheduled;

describe('routeRow', () => {
  it('links a scheduled route by its long name when it has no short name', () => {
    assert.match(routeRow(ctx, field, feed, 'r1'), /<a [^>]*>Red<\/a>/);
  });

  it('shows the reported id when the schedule lacks the route', () => {
    assert.match(routeRow(ctx, field, null, 'r9'), /font-mono">r9</);
  });

  it('says why when no route id was reported', () => {
    assert.match(
      routeRow(ctx, field, feed, undefined, { missing: 'No route' }),
      /No route/
    );
  });
});

describe('relationshipRow', () => {
  it('shows the plain name and the spec value', () => {
    const html = relationshipRow(
      gtfsRtField('TripDescriptor', 'schedule_relationship'),
      3
    );
    assert.match(html, /Canceled/);
    assert.match(html, /CANCELED/);
  });
});
