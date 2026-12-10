import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import {
  formatCompactNumber,
  formatDistance,
  formatRelativeTime,
  formatSpeed,
} from '../src/i18n/fmt';

describe('formatSpeed', () => {
  it('converts metres per second to km/h with one decimal', () => {
    assert.equal(formatSpeed(10, 'en'), '36.0 km/h');
  });
});

describe('formatDistance', () => {
  it('shows whole metres under a kilometre', () => {
    assert.equal(formatDistance(742.4, 'en'), '742 m');
  });
  it('shows kilometres with one decimal from a kilometre', () => {
    assert.equal(formatDistance(123_456, 'en'), '123.5 km');
  });
});

describe('formatRelativeTime', () => {
  const now = 1_000_000_000;
  it('uses the largest whole unit', () => {
    assert.equal(formatRelativeTime(now - 12_000, now, 'en'), '12 seconds ago');
    assert.equal(formatRelativeTime(now - 150_000, now, 'en'), '2 minutes ago');
    assert.equal(formatRelativeTime(now + 12_000, now, 'en'), 'in 12 seconds');
  });
  it('says now for the current instant', () => {
    assert.equal(formatRelativeTime(now, now, 'en'), 'now');
  });
});

describe('formatCompactNumber', () => {
  it('keeps small counts whole and shortens large ones', () => {
    assert.equal(formatCompactNumber(950, 'en'), '950');
    assert.equal(formatCompactNumber(5000, 'en'), '5K');
    assert.equal(formatCompactNumber(12345, 'en'), '12K');
    assert.equal(formatCompactNumber(1_234_567, 'en'), '1.2M');
  });
});
