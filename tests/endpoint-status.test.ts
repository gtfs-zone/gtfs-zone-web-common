/**
 * Holds: the endpoint status names the update mode in plain language with the
 * spec value, and in DIFFERENTIAL mode shows the merged count next to how many
 * entities the last message carried.
 */
import { afterEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import { renderEndpointStatus } from '../src/gtfs/endpoint-status';
import {
  deletedEntity,
  feedMessage,
  pollRounds,
  vehicleEntity,
} from './rt-fixture';

const POSITION = { latitude: 41.5902, longitude: -93.7205 };
const vehicle = (entity: string) =>
  vehicleEntity(entity, { vehicle: { id: entity }, position: POSITION });

afterEach(() => {
  vi.unstubAllGlobals();
});

async function statusHtml(
  incrementality: 'FULL_DATASET' | 'DIFFERENTIAL'
): Promise<string> {
  const { status } = await pollRounds([
    {
      vehicles: feedMessage([vehicle('e1'), vehicle('e2'), vehicle('e3')], {
        incrementality,
      }),
    },
    {
      vehicles: feedMessage([deletedEntity('e1')], { incrementality }),
    },
  ]);
  const ep = status.endpoints.vehicles;
  return renderEndpointStatus(ep, { rawUrl: ep.url, nextPollAt: null });
}

describe('renderEndpointStatus', () => {
  it('shows a differential feed as merged, with the last message count', async () => {
    const html = await statusHtml('DIFFERENTIAL');
    assert.match(html, /Changes only, merged here/);
    assert.match(html, />DIFFERENTIAL</);
    assert.match(
      html,
      />2<\/span> <span class="opacity-60">1 in the last update/
    );
  });

  it('shows a full dataset count alone', async () => {
    const html = await statusHtml('FULL_DATASET');
    assert.match(html, /Full snapshot/);
    assert.doesNotMatch(html, /in the last update/);
    assert.match(html, /tabular-nums">0</);
  });
});
