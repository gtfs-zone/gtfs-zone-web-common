import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

import { gtfsSpec } from '../src/gtfs/spec/gtfs-spec';
import { gtfsRtSpec, rtMessage } from '../src/gtfs/rt-spec/index';
import { en } from '../src/gtfs/spec/labels.en';
import { fr } from '../src/gtfs/spec/labels.fr';
import { de } from '../src/gtfs/spec/labels.de';
import {
  fieldControl,
  fieldHeader,
  fieldLabel,
  fieldLabelText,
  fieldRow,
  fieldSpecUrl,
  fieldTooltip,
  fileNameLink,
  fileSpecUrl,
  gtfsField,
  gtfsRtField,
  optionalFieldRow,
  renderFieldTable,
  renderRawFields,
} from '../src/gtfs/field';
import { notReported } from '../src/gtfs/entity-render';
import { renderSpecDescription } from '../src/gtfs/spec-markup';

type Labels = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** Every `container.field` the spec defines. */
function specFields(): string[] {
  const fields = gtfsSpec.files.flatMap((file) =>
    (file.fields ?? []).map((f) => `${file.filename}.${f.name}`)
  );
  for (const message of gtfsRtSpec.messages) {
    fields.push(...message.fields.map((f) => `${message.name}.${f.name}`));
  }
  return fields;
}

function labelledFields(labels: Labels): string[] {
  return Object.entries(labels).flatMap(([container, fields]) =>
    Object.keys(fields).map((field) => `${container}.${field}`)
  );
}

/** The tooltip HTML carried in a label's data-tooltip-content attribute. */
function tooltipOf(html: string): string {
  const match = /data-tooltip-content="([^"]*)"/.exec(html);
  assert.ok(match, 'label has a tooltip');
  return match[1]
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

describe('field labels', () => {
  const expected = specFields().sort();

  for (const [locale, labels] of Object.entries({ en, fr, de })) {
    it(`covers every spec field and nothing else in ${locale}`, () => {
      assert.deepEqual(labelledFields(labels as Labels).sort(), expected);
    });

    it(`has no empty label in ${locale}`, () => {
      for (const [key, fields] of Object.entries(labels as Labels)) {
        for (const [field, label] of Object.entries(fields)) {
          assert.ok(label.trim(), `${key}.${field}`);
        }
      }
    });
  }

  it('picks the label for the locale', () => {
    const ref = gtfsRtField('VehiclePosition', 'occupancy_status');
    assert.equal(fieldLabelText(ref, 'en'), 'Occupancy');
    assert.equal(fieldLabelText(ref, 'fr'), 'Affluence');
    assert.equal(fieldLabelText(ref, 'de'), 'Auslastung');
  });

  it('falls back to the raw name for a field the spec lacks', () => {
    assert.equal(
      fieldLabelText(gtfsField('stops.txt', 'x_custom'), 'fr'),
      'x_custom'
    );
  });
});

describe('fileSpecUrl', () => {
  it('links a schedule file to its section', () => {
    assert.equal(
      fileSpecUrl('stop_times.txt'),
      'https://gtfs.org/documentation/schedule/reference/#stop_timestxt'
    );
    assert.equal(
      fileSpecUrl('locations.geojson'),
      'https://gtfs.org/documentation/schedule/reference/#locationsgeojson'
    );
  });

  it('links an extension file to the extension reference', () => {
    assert.equal(
      fileSpecUrl('vehicle_amenities.txt'),
      'https://developers.google.com/transit/gtfs/reference'
    );
  });

  it('is empty for a file the spec does not define', () => {
    assert.equal(fileSpecUrl('calendar_attributes.txt'), '');
  });
});

describe('fileNameLink', () => {
  it('links a known file', () => {
    assert.equal(
      fileNameLink('routes.txt'),
      '<a href="https://gtfs.org/documentation/schedule/reference/#routestxt" target="_blank" rel="noopener" class="gtfs-name link link-hover">routes.txt</a>'
    );
  });

  it('leaves an unknown file as escaped text', () => {
    assert.equal(
      fileNameLink('<x>.txt'),
      '<code class="gtfs-name">&lt;x&gt;.txt</code>'
    );
  });
});

describe('fieldSpecUrl', () => {
  it('links a schedule field to its file section', () => {
    assert.equal(
      fieldSpecUrl(gtfsField('stop_times.txt', 'stop_id')),
      'https://gtfs.org/documentation/schedule/reference/#stop_timestxt'
    );
  });

  it('links a realtime field to its message section', () => {
    assert.equal(
      fieldSpecUrl(gtfsRtField('Position', 'odometer')),
      'https://gtfs.org/documentation/realtime/reference/#message-position'
    );
  });

  it('links an extension field to the extension reference', () => {
    assert.equal(
      fieldSpecUrl(gtfsField('trips.txt', 'original_trip_id')),
      'https://developers.google.com/transit/gtfs/reference'
    );
    assert.equal(
      fieldSpecUrl(gtfsField('vehicle_amenities.txt', 'seat_type')),
      'https://developers.google.com/transit/gtfs/reference'
    );
  });

  it('is empty for an unknown field', () => {
    assert.equal(fieldSpecUrl(gtfsRtField('Position', 'altitude')), '');
  });
});

describe('fieldTooltip', () => {
  it('has the definition, field, type and presence', () => {
    const tip = fieldTooltip(gtfsField('agency.txt', 'agency_name'));
    assert.match(tip, /Full name of the transit agency\./);
    assert.match(
      tip,
      /Field: <code class="gtfs-name">agency_name<\/code> in <code class="gtfs-name">agency\.txt<\/code>/
    );
    assert.match(tip, /Type: <code class="gtfs-name">Text<\/code>/);
    assert.match(tip, /Presence: Required/);
  });

  it('adds the condition of a conditionally required field', () => {
    const tip = fieldTooltip(gtfsField('agency.txt', 'agency_id'));
    assert.match(tip, /Presence: Conditionally required/);
    assert.match(tip, /Condition: .*multiple transit agencies/);
  });

  it('takes the presence of the context over the spec', () => {
    const tip = fieldTooltip(gtfsField('agency.txt', 'agency_id'), {
      presence: 'Required',
    });
    assert.match(tip, /Presence: Required/);
  });

  it('marks a repeated and an experimental realtime field', () => {
    const repeated = fieldTooltip(
      gtfsRtField('VehiclePosition', 'multi_carriage_details')
    );
    assert.match(repeated, /, repeated/);
    assert.match(repeated, /Still experimental/);
  });

  it('marks every field of an experimental message', () => {
    assert.ok(rtMessage('Modification')?.experimental);
    const tip = fieldTooltip(gtfsRtField('Modification', 'service_alert_id'));
    assert.match(tip, /Still experimental/);
  });

  it('resolves realtime anchors against the realtime reference', () => {
    const tip = fieldTooltip(gtfsRtField('Alert', 'cause'));
    assert.doesNotMatch(tip, /schedule\/reference/);
  });

  it('names the extension a field comes from', () => {
    const tip = fieldTooltip(gtfsField('trips.txt', 'original_trip_id'));
    assert.match(tip, /From the Google Transit extension/);
  });
});

describe('fieldLabel', () => {
  it('is one link that opens the reference and triggers the tooltip', () => {
    const html = fieldLabel(gtfsField('stops.txt', 'stop_name'));
    assert.equal(html.match(/<a /g)?.length, 1);
    assert.match(html, /<a href="[^"]*#stopstxt" target="_blank"/);
    assert.match(html, /class="field-tooltip-trigger link link-hover"/);
    assert.match(html, />Name<\/a>/);
    assert.doesNotMatch(html, /tabindex/);
    assert.match(tooltipOf(html), /Name of the location/);
  });

  it('takes a context label', () => {
    const html = fieldLabel(gtfsField('transfers.txt', 'from_stop_id'), {
      label: 'Stop A',
    });
    assert.match(html, />Stop A<\/a>/);
  });

  it('shows the raw name and presence when asked', () => {
    const html = fieldLabel(gtfsField('stops.txt', 'stop_name'), {
      showName: true,
      presence: 'Conditionally Required',
      short: true,
    });
    assert.match(
      html,
      /<span class="opacity-60"><code class="gtfs-name">stop_name<\/code><\/span>/
    );
    assert.match(html, /badge-warning[^>]*>Cond\. required</);
  });

  it('shows no presence badge unless asked', () => {
    const html = fieldLabel(gtfsField('agency.txt', 'agency_name'));
    assert.doesNotMatch(html, /badge-error/);
  });

  it('marks an extension field', () => {
    const html = fieldLabel(gtfsField('trips.txt', 'original_trip_id'));
    assert.match(html, /badge-ghost[^>]*>Google Transit extension</);
  });

  it('renders an unknown field as a styled name with no link', () => {
    const html = fieldLabel(gtfsField('stops.txt', 'x_custom'), {
      showName: true,
    });
    assert.doesNotMatch(html, /<a /);
    assert.match(
      html,
      /<code class="[^"]*gtfs-name" tabindex="0"[^>]*>x_custom</
    );
    assert.match(html, />non-spec</);
    assert.match(tooltipOf(html), /is not a field of/);
  });
});

describe('field rows, controls and headers', () => {
  const ref = gtfsRtField('Position', 'speed');

  it('puts the label beside the value', () => {
    const html = fieldRow(ref, '12 km/h');
    assert.match(html, /<dt [^>]*><span class="field-label[^]*>Speed<\/a>/);
    assert.match(html, /<dd [^>]*>12 km\/h<\/dd>/);
  });

  it('drops an optional row with no value', () => {
    assert.equal(optionalFieldRow(ref, ''), '');
    assert.notEqual(optionalFieldRow(ref, '1'), '');
  });

  it('stacks the label above the control', () => {
    const html = fieldControl(ref, '<input id="speed">', {
      inputId: 'speed',
      presence: 'Required',
    });
    assert.match(
      html,
      /^<fieldset class="fieldset"><label class="label" for="speed">/
    );
    assert.match(html, /badge-error[^>]*>Required</);
    assert.match(html, /<input id="speed"><\/fieldset>$/);
  });

  it('labels a column header', () => {
    const html = fieldHeader(ref, { showName: true });
    assert.match(html, /^<th scope="col"><span class="field-label/);
    assert.match(html, />speed<\/code>/);
  });
});

describe('raw field tables', () => {
  it('labels each column with its plain name and its raw name', () => {
    const html = renderRawFields('stops.txt', { stop_name: 'Gare' });
    assert.match(html, />Name<\/a>/);
    assert.match(
      html,
      /<span class="opacity-60"><code class="gtfs-name">stop_name<\/code><\/span>/
    );
    assert.match(
      html,
      /<summary[^>]*><code class="gtfs-name">stops\.txt<\/code><\/summary>/
    );
    assert.match(html, /data-detail="raw:stops\.txt"/);
  });

  it('keeps the raw name for a column the spec lacks', () => {
    const html = renderRawFields('stops.txt', { x_custom: '1' });
    assert.match(html, /gtfs-name" tabindex="0"[^>]*>x_custom</);
    assert.match(
      html,
      /<summary[^>]*><code class="gtfs-name">stops\.txt<\/code>/
    );
  });

  it('marks an empty value instead of leaving the cell blank', () => {
    const html = renderRawFields('stops.txt', { stop_code: '' });
    assert.ok(html.includes(notReported('(empty)')));
  });

  it('takes a summary, detail key and open state', () => {
    const html = renderRawFields(
      'agency.txt',
      { agency_name: 'A' },
      { summary: 'agency.txt - A', detail: '1', open: true }
    );
    assert.match(html, /data-detail="raw:1" open/);
    assert.match(html, /agency\.txt - A<\/summary>/);
  });

  it('labels realtime fields and marks an absent value', () => {
    const html = renderFieldTable(
      [
        [gtfsRtField('FeedHeader', 'incrementality'), 'FULL_DATASET'],
        [gtfsRtField('FeedHeader', 'timestamp'), undefined],
      ],
      { summary: 'FeedHeader' }
    );
    assert.match(html, />Update mode</);
    assert.match(html, />FULL_DATASET</);
    assert.ok(html.includes(notReported('(empty)')));
  });
});

describe('spec images', () => {
  it('drops an image the app does not serve with its caption', () => {
    const description = rtMessage('Modification')?.description ?? '';
    assert.match(description, /images\/trip_modification\.png/);
    const html = renderSpecDescription(description, { images: {} });
    assert.doesNotMatch(html, /An example showing/);
    assert.doesNotMatch(html, /<img/);
  });

  it('keeps a served image with its caption', () => {
    const html = renderSpecDescription('![](images/a.png) _A caption._', {
      images: { 'a.png': '/a.png' },
    });
    assert.match(html, /<img src="\/a\.png"/);
    assert.match(html, /italic">A caption\.<\/span>/);
  });
});
