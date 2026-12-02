/**
 * Holds: the alert page shows the image, spoken text, cause and effect details
 * and the communication and impact periods the feed sends, picks one language
 * for every translated field, and drops unsafe links and images.
 */
import { afterEach, describe, it, vi } from 'vitest';
import assert from 'node:assert/strict';

import { alertPage } from '../src/gtfs/alert-page';
import { alertImage, preferredText, safeUrl } from '../src/gtfs/alerts';
import { rtAlertHeader } from '../src/gtfs/breadcrumbs';
import type { AlertRecord } from '../src/gtfs/rt-types';
import {
  SYNTHETIC,
  alertEntity,
  feedMessage,
  pollOnce,
  syntheticTime,
} from './rt-fixture';

type Plain = Record<string, unknown>;

afterEach(() => {
  vi.unstubAllGlobals();
});

function text(en: string, fr?: string): Plain {
  const translation = [{ text: en, language: 'en' }];
  if (fr) {
    translation.push({ text: fr, language: 'fr' });
  }
  return { translation };
}

async function pollAlert(alert: Plain): Promise<AlertRecord> {
  const { alerts } = await pollOnce({
    alerts: feedMessage([
      alertEntity('al1', {
        informedEntity: [{ routeId: SYNTHETIC.routeId }],
        headerText: text('Detour on route 10'),
        ...alert,
      }),
    ]),
  });
  assert.equal(alerts.length, 1);
  return alerts[0];
}

function renderPage(record: AlertRecord): string {
  const page = alertPage(
    {
      session: {
        scheduledFeed: null,
        vehicles: new Map(),
        tripUpdates: [],
        alerts: new Map([[record.id, record]]),
        rtStops: new Map(),
        rtShapes: new Map(),
        tripModifications: new Map(),
      },
      href: () => '#',
    },
    record.id
  );
  return page.sections.map((s) => `${s.title ?? ''}${s.body}`).join('\n');
}

describe('alert page extras', () => {
  it('renders an https image lazily with its alternative text', async () => {
    const record = await pollAlert({
      image: {
        localizedImage: [
          {
            url: 'https://img.test/map-fr.png',
            mediaType: 'image/png',
            language: 'fr',
          },
          {
            url: 'https://img.test/map-en.png',
            mediaType: 'image/png',
            language: 'en',
          },
        ],
      },
      imageAlternativeText: text('Map of the detour'),
    });
    const html = renderPage(record);
    assert.match(
      html,
      /<img src="https:\/\/img\.test\/map-en\.png" alt="Map of the detour" loading="lazy"/
    );
  });

  it('drops http images and images that are not image/*', async () => {
    const plain = await pollAlert({
      image: {
        localizedImage: [
          { url: 'http://img.test/a.png', mediaType: 'image/png' },
          { url: 'https://img.test/b.html', mediaType: 'text/html' },
        ],
      },
    });
    assert.equal(alertImage(plain.alert), null);
    assert.doesNotMatch(renderPage(plain), /<img/);
  });

  it('shows spoken text only when it differs from the displayed text', async () => {
    const same = await pollAlert({
      descriptionText: text('Buses use Main St.'),
      ttsHeaderText: text('Detour on route 10'),
      ttsDescriptionText: text('Buses use Main St.'),
    });
    assert.doesNotMatch(renderPage(same), /Spoken/);

    const different = await pollAlert({
      descriptionText: text('Buses use Main St.'),
      ttsHeaderText: text('Detour on route ten'),
      ttsDescriptionText: text('Buses use Main Street.'),
    });
    const html = renderPage(different);
    assert.match(html, /Spoken title/);
    assert.match(html, /Detour on route ten/);
    assert.match(html, /Spoken description/);
    assert.match(html, /Buses use Main Street\./);
  });

  it('shows cause and effect details when sent', async () => {
    const html = renderPage(
      await pollAlert({
        cause: 'CONSTRUCTION',
        causeDetail: text('Water main repair'),
        effect: 'DETOUR',
        effectDetail: text('Stops 3 to 5 closed'),
      })
    );
    assert.match(html, /Cause details/);
    assert.match(html, /Water main repair/);
    assert.match(html, /Effect details/);
    assert.match(html, /Stops 3 to 5 closed/);

    const bare = renderPage(await pollAlert({ cause: 'CONSTRUCTION' }));
    assert.doesNotMatch(bare, /Cause details|Effect details/);
  });

  it('lists communication and impact periods when sent', async () => {
    const start = syntheticTime('05:00');
    const end = syntheticTime('09:00');
    const html = renderPage(
      await pollAlert({
        communicationPeriod: [{ start, end }],
        impactPeriod: [{ start }],
      })
    );
    assert.match(html, /Shown to riders/);
    assert.match(html, /Service affected/);
    assert.match(html, /open-ended/);

    assert.doesNotMatch(renderPage(await pollAlert({})), /Shown to riders/);
  });

  it('picks the same language for every translated field', async () => {
    const record = await pollAlert({
      headerText: text('Detour', 'Déviation'),
      causeDetail: text('Repair', 'Réparation'),
    });
    assert.equal(preferredText(record.alert.headerText), 'Detour');
    assert.equal(preferredText(record.alert.causeDetail), 'Repair');
    const frFirst = await pollAlert({
      headerText: {
        translation: [
          { text: 'Déviation', language: 'fr' },
          { text: 'Detour', language: 'en' },
        ],
      },
    });
    assert.equal(
      rtAlertHeader(new Map([[frFirst.id, frFirst]]), frFirst.id),
      'Detour'
    );
  });

  it('links only http(s) alert URLs', async () => {
    assert.equal(safeUrl('javascript:alert(1)'), null);
    assert.equal(safeUrl('https://a.test/x'), 'https://a.test/x');
    assert.equal(safeUrl('http://a.test/x', true), null);
    const html = renderPage(
      await pollAlert({ url: text('javascript:alert(1)') })
    );
    assert.doesNotMatch(html, /href="javascript:/);
  });
});
