/**
 * Holds: the version menu marks exactly the build that is running, matched by
 * its URL path, so one version served at several paths (the root, /beta/,
 * /v/<version>/) is never listed or marked twice; tracks are labelled.
 * Documented in gtfs-zone/.github docs/adr/0012-release-tracks.md.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import { renderVersionItems, type KeptVersion } from '../src/ui/app-shell';

const VERSIONS: KeptVersion[] = [
  { version: '0.49.1', url: 'https://edit.gtfs.zone/', track: 'stable' },
  {
    version: '0.50.0-beta.0',
    url: 'https://edit.gtfs.zone/beta/',
    track: 'beta',
  },
  { version: '0.49.0', url: 'https://edit.gtfs.zone/v/0.49.0/' },
];

function activeCount(html: string): number {
  return html.match(/aria-current="page"/g)?.length ?? 0;
}

describe('renderVersionItems', () => {
  it('lists each entry once', () => {
    const html = renderVersionItems(VERSIONS, '/');
    assert.equal(html.match(/<li>/g)?.length, 3);
  });

  it('marks the stable track at the root', () => {
    const html = renderVersionItems(VERSIONS, '/');
    assert.equal(activeCount(html), 1);
    assert.match(
      html,
      /href="https:\/\/edit\.gtfs\.zone\/" class="[^"]*menu-active/
    );
  });

  it('marks the beta track under /beta/', () => {
    const html = renderVersionItems(VERSIONS, '/beta/');
    assert.equal(activeCount(html), 1);
    assert.match(
      html,
      /href="https:\/\/edit\.gtfs\.zone\/beta\/" class="[^"]*menu-active/
    );
  });

  it('marks a kept build under /v/<version>/', () => {
    const html = renderVersionItems(VERSIONS, '/v/0.49.0/');
    assert.equal(activeCount(html), 1);
    assert.match(
      html,
      /href="https:\/\/edit\.gtfs\.zone\/v\/0\.49\.0\/" class="[^"]*menu-active/
    );
  });

  it('labels the tracks and leaves kept builds bare', () => {
    const html = renderVersionItems(VERSIONS, '/');
    assert.match(
      html,
      />Stable<\/span><span class="text-xs opacity-70">0\.49\.1</
    );
    assert.match(
      html,
      />Beta<\/span><span class="text-xs opacity-70">0\.50\.0-beta\.0</
    );
    assert.match(html, /class="flex justify-between">0\.49\.0</);
  });
});
