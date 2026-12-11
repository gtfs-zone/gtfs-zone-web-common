/**
 * Labels for GTFS and GTFS-realtime spec fields.
 *
 * A field is named by a `FieldRef`: a schedule column (`gtfsField('stops.txt',
 * 'stop_name')`) or a realtime message field (`gtfsRtField('VehiclePosition',
 * 'odometer')`). Its label is the translated plain-language name from
 * `spec/labels.*.ts`, linked to the reference and carrying a portal tooltip
 * with the reference's verbatim definition and translated lines for the
 * field's name, type and presence (`ui/field-label.ts`,
 * `util/tooltip-position.ts`).
 *
 * Read-only rows put the label beside the value (`fieldRow`), editable fields
 * put it above the control (`fieldControl`), table columns use `fieldHeader`,
 * and a record's raw columns go in `renderRawFields`.
 */

import { gtfsSpec } from './spec/gtfs-spec';
import { googleExtension } from './spec/extensions/google';
import type { GTFSFieldSpec, GTFSFileSpec, GTFSSpecNote } from './spec/types';
import { rtMessage } from './rt-spec/index';
import type { RTFieldSpec } from './rt-spec/types';
import { en } from './spec/labels.en';
import { fr } from './spec/labels.fr';
import { de } from './spec/labels.de';
import { renderSpecDescription, type SpecMarkupConfig } from './spec-markup';
import { notReported, propRow } from './entity-render';
import type { RawRow } from './scheduled';
import {
  presenceText,
  renderPresenceBadge,
  tooltipContentAttr,
  TOOLTIP_TRIGGER_CLASS,
  type SpecPresence,
} from '../ui/field-label';
import { getLocale, type Locale } from '../i18n/index';
import { t, tHtml } from '../i18n/messages';
import { escapeHtml } from '../util/escape-html';

/** A schedule column or a realtime message field. */
export type FieldRef =
  | { readonly kind: 'gtfs'; readonly file: string; readonly field: string }
  | { readonly kind: 'rt'; readonly message: string; readonly field: string };

/** A column of a schedule file, e.g. `gtfsField('stops.txt', 'stop_name')`. */
export function gtfsField(file: string, field: string): FieldRef {
  return { kind: 'gtfs', file, field };
}

/** A field of a realtime message, e.g. `gtfsRtField('Position', 'odometer')`. */
export function gtfsRtField(message: string, field: string): FieldRef {
  return { kind: 'rt', message, field };
}

const SCHEDULE_REFERENCE_URL =
  'https://gtfs.org/documentation/schedule/reference/';
const REALTIME_REFERENCE_URL =
  'https://gtfs.org/documentation/realtime/reference/';

/**
 * Markup source per spec. The realtime reference's images are not served at a
 * stable URL, so they are dropped with their captions.
 */
const MARKUP_SOURCE: Record<FieldRef['kind'], Partial<SpecMarkupConfig>> = {
  gtfs: { referenceUrl: SCHEDULE_REFERENCE_URL },
  rt: { referenceUrl: REALTIME_REFERENCE_URL, images: {} },
};

type LabelTable = Readonly<Record<string, Readonly<Record<string, string>>>>;
const LABELS: Record<Locale, LabelTable> = { en, fr, de };

let scheduleFiles: Map<string, GTFSFileSpec> | undefined;

function scheduleFile(file: string): GTFSFileSpec | undefined {
  scheduleFiles ??= new Map(gtfsSpec.files.map((f) => [f.filename, f]));
  return scheduleFiles.get(file);
}

/** The file or message a field belongs to. */
function container(ref: FieldRef): string {
  return ref.kind === 'gtfs' ? ref.file : ref.message;
}

/** The spec entry a ref names, or undefined when the spec lacks it. */
export function fieldSpec(
  ref: FieldRef
): GTFSFieldSpec | RTFieldSpec | undefined {
  if (ref.kind === 'gtfs') {
    return scheduleFile(ref.file)?.fields?.find((f) => f.name === ref.field);
  }
  return rtMessage(ref.message)?.fields.find((f) => f.name === ref.field);
}

/** The extension a schedule field or its file comes from, if any. */
function fieldOrigin(ref: FieldRef): string | undefined {
  if (ref.kind !== 'gtfs') {
    return undefined;
  }
  const file = scheduleFile(ref.file);
  return (
    file?.fields?.find((f) => f.name === ref.field)?.origin ?? file?.origin
  );
}

function originLabel(origin: string): string {
  return origin === googleExtension.id ? t('field.originGoogle') : origin;
}

function originUrl(origin: string): string {
  return origin === googleExtension.id ? googleExtension.sourceUrl : '';
}

function plainLabel(ref: FieldRef, locale: Locale): string | undefined {
  const key = container(ref);
  return LABELS[locale][key]?.[ref.field] ?? LABELS.en[key]?.[ref.field];
}

/** The plain-language label, or the raw field name when there is none. */
export function fieldLabelText(
  ref: FieldRef,
  locale: Locale = getLocale()
): string {
  return plainLabel(ref, locale) ?? ref.field;
}

/**
 * The reference page for a field: the file's section of the schedule
 * reference, the message's section of the realtime reference (neither has
 * per-field anchors), or the extension's page. Empty for an unknown field.
 */
export function fieldSpecUrl(ref: FieldRef): string {
  if (!fieldSpec(ref)) {
    return '';
  }
  if (ref.kind === 'rt') {
    return `${REALTIME_REFERENCE_URL}#message-${ref.message.toLowerCase()}`;
  }
  const origin = fieldOrigin(ref);
  if (origin) {
    return originUrl(origin);
  }
  return fileSpecUrl(ref.file);
}

/**
 * The reference section for a schedule file (`stops.txt`,
 * `locations.geojson`), or the extension's page for an extension file. Empty
 * for a file the spec does not define.
 */
export function fileSpecUrl(file: string): string {
  const spec = scheduleFile(file);
  if (!spec) {
    return '';
  }
  if (spec.origin) {
    return originUrl(spec.origin);
  }
  return `${SCHEDULE_REFERENCE_URL}#${file.replace(/\./g, '')}`;
}

/** A GTFS file or column name as HTML, in the shared `.gtfs-name` style. */
export function gtfsName(name: string): string {
  return `<code class="gtfs-name">${escapeHtml(name)}</code>`;
}

/**
 * A file name in the `.gtfs-name` style, linked to its reference section when
 * the spec defines the file. Unknown files render unlinked.
 */
export function fileNameLink(file: string): string {
  const url = fileSpecUrl(file);
  return url
    ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="gtfs-name link link-hover">${escapeHtml(file)}</a>`
    : gtfsName(file);
}

function code(text: string): string {
  return gtfsName(text);
}

function tipLine(html: string): string {
  return `<div class="opacity-70">${html}</div>`;
}

function renderNotes(notes: readonly GTFSSpecNote[]): string {
  return notes
    .map(
      (note) =>
        `<div class="mt-1"><span class="badge badge-ghost badge-xs">${escapeHtml(originLabel(note.origin))}</span>${renderSpecDescription(note.text, MARKUP_SOURCE.gtfs)}</div>`
    )
    .join('');
}

function isExperimental(ref: FieldRef, spec: RTFieldSpec): boolean {
  return Boolean(
    spec.experimental ||
    (ref.kind === 'rt' && rtMessage(ref.message)?.experimental)
  );
}

export interface FieldTooltipOptions {
  /** Presence in this context, when it differs from the spec's own. */
  presence?: SpecPresence;
}

/**
 * The tooltip body: the reference's definition verbatim, then translated lines
 * for the field name, type, presence, condition, experimental status and
 * extension.
 */
export function fieldTooltip(
  ref: FieldRef,
  options: FieldTooltipOptions = {}
): string {
  const spec = fieldSpec(ref);
  const where = { field: ref.field, container: container(ref) };
  if (!spec) {
    return tipLine(tHtml('field.nonSpecTip', where));
  }
  const source = MARKUP_SOURCE[ref.kind];
  const parts: string[] = [];
  if (spec.description) {
    parts.push(renderSpecDescription(spec.description, source));
  }
  if ('notes' in spec && spec.notes?.length) {
    parts.push(renderNotes(spec.notes));
  }
  parts.push(tipLine(tHtml('field.tipField', where)));
  const repeated =
    'cardinality' in spec && spec.cardinality === 'Many'
      ? t('field.tipRepeated')
      : '';
  parts.push(tipLine(t('field.tipType', { type: code(spec.type) }) + repeated));
  const presence = options.presence ?? spec.presence;
  parts.push(
    tipLine(
      t('field.tipPresence', { presence: escapeHtml(presenceText(presence)) })
    )
  );
  if ('presenceCondition' in spec && spec.presenceCondition) {
    parts.push(
      tipLine(
        t('field.tipCondition', {
          condition: renderSpecDescription(spec.presenceCondition, source),
        })
      )
    );
  }
  if ('cardinality' in spec && isExperimental(ref, spec)) {
    parts.push(tipLine(t('field.tipExperimental')));
  }
  const origin = fieldOrigin(ref);
  if (origin) {
    parts.push(
      tipLine(t('field.tipOrigin', { origin: escapeHtml(originLabel(origin)) }))
    );
  }
  return parts.join('');
}

export interface FieldLabelOptions {
  /** A context label replacing the field's own ("From stop"). */
  label?: string;
  /** Presence badge to show; none when omitted. */
  presence?: SpecPresence;
  /** Abbreviated presence wording, for narrow columns. */
  short?: boolean;
  /** Show the raw field name as secondary monospace text. */
  showName?: boolean;
}

const warnedRefs = new Set<string>();

function warnUnknown(ref: FieldRef): void {
  const key = `${container(ref)}.${ref.field}`;
  if (import.meta.env?.DEV && !warnedRefs.has(key)) {
    warnedRefs.add(key);
    console.warn('[field] not in the spec:', key);
  }
}

/**
 * A field's label: one link to the reference that is also the tooltip trigger,
 * then the optional raw name and presence badge. A field the spec lacks shows
 * its raw name styled as a GTFS name with a "non-spec" badge and no link.
 */
export function fieldLabel(
  ref: FieldRef,
  options: FieldLabelOptions = {}
): string {
  const tooltip = tooltipContentAttr(fieldTooltip(ref, options));
  if (!fieldSpec(ref)) {
    warnUnknown(ref);
    return `<span class="field-label font-normal"><code class="${TOOLTIP_TRIGGER_CLASS} gtfs-name" tabindex="0" ${tooltip}>${escapeHtml(ref.field)}</code> <span class="badge badge-ghost badge-xs align-middle">${escapeHtml(t('field.nonSpec'))}</span></span>`;
  }
  // No plain-language label: the raw name stands in, styled as a name.
  const label = options.label ?? plainLabel(ref, getLocale());
  const text = label === undefined ? gtfsName(ref.field) : escapeHtml(label);
  const url = fieldSpecUrl(ref);
  const trigger = url
    ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="${TOOLTIP_TRIGGER_CLASS} link link-hover" ${tooltip}>${text}</a>`
    : `<span class="${TOOLTIP_TRIGGER_CLASS}" tabindex="0" ${tooltip}>${text}</span>`;
  const origin = fieldOrigin(ref);
  const originBadge = origin
    ? ` <span class="badge badge-ghost badge-xs align-middle">${escapeHtml(originLabel(origin))}</span>`
    : '';
  const name = options.showName
    ? ` <span class="opacity-60">${gtfsName(ref.field)}</span>`
    : '';
  const badge = renderPresenceBadge(options.presence, options);
  return `<span class="field-label font-normal">${trigger}${originBadge}${name}${badge ? ` ${badge}` : ''}</span>`;
}

/** A read-only row: the field's label beside its value. */
export function fieldRow(
  ref: FieldRef,
  valueHtml: string,
  options?: FieldLabelOptions
): string {
  return propRow(fieldLabel(ref, options), valueHtml);
}

/** A read-only row, dropped when its value is empty. */
export function optionalFieldRow(
  ref: FieldRef,
  valueHtml: string,
  options?: FieldLabelOptions
): string {
  return valueHtml ? fieldRow(ref, valueHtml, options) : '';
}

export interface FieldControlOptions extends FieldLabelOptions {
  /** The control's id, for the label's `for`. */
  inputId?: string;
}

/** An editable field: the label stacked above the control. */
export function fieldControl(
  ref: FieldRef,
  controlHtml: string,
  options: FieldControlOptions = {}
): string {
  const forAttr = options.inputId
    ? ` for="${escapeHtml(options.inputId)}"`
    : '';
  return `<fieldset class="fieldset"><label class="label"${forAttr}>${fieldLabel(ref, options)}</label>${controlHtml}</fieldset>`;
}

/** A table column header labelled by a field. */
export function fieldHeader(
  ref: FieldRef,
  options?: FieldLabelOptions
): string {
  return `<th scope="col">${fieldLabel(ref, options)}</th>`;
}

export interface RawFieldsOptions {
  /** The disclosure's summary; the file name by default. */
  summary?: string;
  /** The summary as HTML, in place of `summary` (the styled file name). */
  summaryHtml?: string;
  /** Key that keeps the disclosure's open state across renders. */
  detail?: string;
  open?: boolean;
}

/**
 * Fields of one record as sent, in a disclosure: each labelled with its plain
 * name and its raw name. Fields the spec lacks keep the raw name. An empty
 * value is marked rather than left blank, since "present and blank" and
 * "absent" are different facts about a feed.
 */
export function renderFieldTable(
  entries: readonly (readonly [FieldRef, string | undefined])[],
  options: RawFieldsOptions & { summary: string }
): string {
  const rows = entries
    .map(
      ([ref, value]) =>
        `<tr><td class="opacity-60 align-top whitespace-nowrap">${fieldLabel(ref, { showName: true })}</td><td class="break-all">${
          value ? escapeHtml(value) : notReported(t('node.empty'))
        }</td></tr>`
    )
    .join('');
  const detail = escapeHtml(options.detail ?? options.summary);
  return `
    <details class="text-xs rounded-lg border border-base-300 p-2" data-detail="raw:${detail}"${
      options.open ? ' open' : ''
    }>
      <summary class="cursor-pointer font-medium">${options.summaryHtml ?? escapeHtml(options.summary)}</summary>
      <table class="table table-xs mt-1"><tbody>${rows}</tbody></table>
    </details>`;
}

/** Every column of a schedule row, verbatim. */
export function renderRawFields(
  file: string,
  raw: RawRow,
  options: RawFieldsOptions = {}
): string {
  return renderFieldTable(
    Object.entries(raw).map(([k, v]) => [gtfsField(file, k), v] as const),
    {
      ...options,
      summary: options.summary ?? file,
      summaryHtml: options.summary ? options.summaryHtml : gtfsName(file),
    }
  );
}
