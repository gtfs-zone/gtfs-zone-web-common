import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import {
  catalogNameProblems,
  defineCatalog,
  interpolate,
  resolveLocale,
  type Locale,
} from '../src/i18n/index';
import { formatDate, formatNumber, weekdayName } from '../src/i18n/fmt';
import { en as webCommonEn } from '../src/i18n/catalog.en';
import { fr as webCommonFr } from '../src/i18n/catalog.fr';
import { de as webCommonDe } from '../src/i18n/catalog.de';

const en = {
  greeting: 'Hello, {name}',
  onlyEnglish: 'Only in English',
  stops_one: '{count} stop',
  stops_other: '{count} stops',
} as const;

function translator(locale: Locale) {
  return defineCatalog(
    en,
    {
      fr: {
        greeting: 'Bonjour, {name}',
        stops_one: '{count} arrêt',
        stops_other: '{count} arrêts',
      },
      de: {
        greeting: 'Hallo, {name}',
        stops_one: '{count} Haltestelle',
        stops_other: '{count} Haltestellen',
      },
    },
    () => locale
  );
}

describe('interpolate', () => {
  it('fills named placeholders', () => {
    assert.equal(
      interpolate('{a} and {b}', { a: 'x', b: 'y' }, 'en'),
      'x and y'
    );
  });

  it('leaves unknown placeholders alone', () => {
    assert.equal(interpolate('{a} {missing}', { a: 'x' }, 'en'), 'x {missing}');
  });

  it('formats numbers for the locale', () => {
    assert.equal(interpolate('{n}', { n: 12345 }, 'en'), '12,345');
    assert.equal(interpolate('{n}', { n: 12345 }, 'fr'), '12 345');
  });
});

describe('defineCatalog', () => {
  it('translates and interpolates', () => {
    assert.equal(translator('en')('greeting', { name: 'Max' }), 'Hello, Max');
    assert.equal(translator('fr')('greeting', { name: 'Max' }), 'Bonjour, Max');
    assert.equal(translator('de')('greeting', { name: 'Max' }), 'Hallo, Max');
  });

  it('falls back to English for a missing key', () => {
    assert.equal(translator('fr')('onlyEnglish'), 'Only in English');
    assert.equal(translator('de')('onlyEnglish'), 'Only in English');
  });

  it('picks the plural form for the locale', () => {
    const tEn = translator('en');
    assert.equal(tEn('stops', { count: 0 }), '0 stops');
    assert.equal(tEn('stops', { count: 1 }), '1 stop');
    assert.equal(tEn('stops', { count: 2 }), '2 stops');

    // French treats 0 and 1 as singular.
    const tFr = translator('fr');
    assert.equal(tFr('stops', { count: 0 }), '0 arrêt');
    assert.equal(tFr('stops', { count: 1 }), '1 arrêt');
    assert.equal(tFr('stops', { count: 2 }), '2 arrêts');

    // German treats only 1 as singular.
    const tDe = translator('de');
    assert.equal(tDe('stops', { count: 0 }), '0 Haltestellen');
    assert.equal(tDe('stops', { count: 1 }), '1 Haltestelle');
    assert.equal(tDe('stops', { count: 1000 }), '1.000 Haltestellen');
  });

  it('falls back to _other for a plural category with no key', () => {
    // CLDR puts 1,000,000 in French "many", which the catalog does not define.
    assert.equal(
      translator('fr')('stops', { count: 1_000_000 }),
      '1 000 000 arrêts'
    );
  });
});

describe('defineCatalog over its own locales', () => {
  type SiteLocale = 'en' | 'ja' | 'pl' | 'it';
  const site = (locale: SiteLocale) =>
    defineCatalog(
      en,
      {
        ja: { greeting: 'こんにちは、{name}', stops_other: '{count} 停留所' },
        pl: {
          stops_one: '{count} przystanek',
          stops_few: '{count} przystanki',
          stops_many: '{count} przystanków',
          stops_other: '{count} przystanku',
        },
      },
      () => locale
    );

  it('translates locales outside LOCALES', () => {
    assert.equal(site('ja')('greeting', { name: 'Max' }), 'こんにちは、Max');
    assert.equal(site('ja')('stops', { count: 1 }), '1 停留所');
  });

  it('picks every plural category the locale has', () => {
    const tPl = site('pl');
    assert.equal(tPl('stops', { count: 1 }), '1 przystanek');
    assert.equal(tPl('stops', { count: 3 }), '3 przystanki');
    assert.equal(tPl('stops', { count: 5 }), '5 przystanków');
    assert.equal(tPl('stops', { count: 1.5 }), '1,5 przystanku');
  });

  it('falls back to English for a locale with no translation', () => {
    assert.equal(site('it')('greeting', { name: 'Max' }), 'Hello, Max');
    assert.equal(site('it')('stops', { count: 2 }), '2 stops');
  });
});

describe('name backticks', () => {
  const names = defineCatalog(
    {
      missing: 'Rows of `stops.txt` with no `stop_name`',
      file: 'Open `{file}` for {who}',
      plain: "It's <b>{n}</b>",
    } as const,
    {},
    () => 'en'
  );

  it('t() drops the backticks', () => {
    assert.equal(names('missing'), 'Rows of stops.txt with no stop_name');
    assert.equal(
      names('file', { file: 'a`b.txt', who: '<me>' }),
      'Open a`b.txt for <me>'
    );
  });

  it('t.html() escapes and styles each name', () => {
    assert.equal(
      names.html('missing'),
      'Rows of <code class="gtfs-name">stops.txt</code> with no <code class="gtfs-name">stop_name</code>'
    );
    assert.equal(
      names.html('file', { file: '<x>.txt', who: '`me`' }),
      'Open <code class="gtfs-name">&lt;x&gt;.txt</code> for `me`'
    );
    assert.equal(
      names.html('plain', { n: 1000 }),
      'It&#39;s &lt;b&gt;1,000&lt;/b&gt;'
    );
  });

  it('reports unbalanced and mismatched names', () => {
    assert.deepEqual(
      catalogNameProblems(
        { a: 'Use `x` and `y`', b: 'One `odd' },
        { fr: { a: 'Utiliser `y` et `x`' }, de: { a: 'Nimm `x` und y' } }
      ),
      ['en b: unbalanced backticks', 'de a: names [x], en has [x, y]']
    );
  });

  // Each locale names the same files and columns in web-common's catalogs.
  it('holds for web-common catalogs', () => {
    assert.deepEqual(
      catalogNameProblems(webCommonEn, { fr: webCommonFr, de: webCommonDe }),
      []
    );
  });

  // Names are marked with backticks, never `<code>` or left bare.
  it('marks every file and snake_case name in the web-common catalog', () => {
    const bare = Object.entries(webCommonEn).flatMap(([key, message]) => {
      const prose = message.replace(/`[^`]*`/g, '').replace(/\{[^}]*\}/g, '');
      const hits = prose.match(/<code>|\b\w+\.txt\b|\b[a-z]+_[a-z_]+\b/g);
      return hits ? [`${key}: ${hits.join(', ')}`] : [];
    });
    assert.deepEqual(bare, []);
  });
});

describe('resolveLocale', () => {
  it('prefers the cookie, then storage, then the browser', () => {
    assert.equal(
      resolveLocale({ cookie: 'fr', stored: 'en', languages: ['en-US'] }),
      'fr'
    );
    assert.equal(
      resolveLocale({ cookie: null, stored: 'fr', languages: ['en-US'] }),
      'fr'
    );
    assert.equal(resolveLocale({ languages: ['fr-CA', 'en'] }), 'fr');
  });

  it('matches a regional cookie or stored value by its language', () => {
    assert.equal(
      resolveLocale({ cookie: 'fr-CA', languages: ['en-US'] }),
      'fr'
    );
    assert.equal(
      resolveLocale({ stored: 'fr-CA', languages: ['en-US'] }),
      'fr'
    );
    assert.equal(
      resolveLocale({ cookie: 'de-CH', languages: ['fr-CH'] }),
      'de'
    );
    assert.equal(resolveLocale({ languages: ['de-AT', 'en'] }), 'de');
  });

  it('skips unsupported values', () => {
    assert.equal(
      resolveLocale({ cookie: 'it', stored: 'xx', languages: ['es-ES', 'fr'] }),
      'fr'
    );
  });

  it('defaults to English', () => {
    assert.equal(resolveLocale({}), 'en');
    assert.equal(resolveLocale({ languages: ['ja'] }), 'en');
  });
});

describe('fmt', () => {
  it('formats numbers and dates in the given locale', () => {
    assert.equal(formatNumber(1.5, {}, 'fr'), '1,5');
    const day = Date.UTC(2026, 9, 3);
    assert.equal(
      formatDate(
        day,
        { month: 'long', year: 'numeric', timeZone: 'UTC' },
        'fr'
      ),
      'octobre 2026'
    );
  });

  it('names weekdays from Sunday', () => {
    assert.equal(weekdayName(0, 'long', 'en'), 'Sunday');
    assert.equal(weekdayName(1, 'long', 'fr'), 'lundi');
    assert.equal(weekdayName(1, 'long', 'de'), 'Montag');
  });
});
