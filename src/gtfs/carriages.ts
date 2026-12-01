/**
 * `multi_carriage_details` as a vertical train, front at the top, in feed
 * order (front first, per the spec). Each row is a car segment tinted by its
 * occupancy band with 1 to 3 figures, beside one label/value row per field.
 */

import type { VehicleCarriage } from './rt-types';
import { escHtml, notReported, propList } from './entity-render';
import { fieldRow, gtfsRtField, type FieldRef } from './field';
import { occupancyText } from './vehicle-props';
import { formatNumber } from '../i18n/fmt';
import { t } from '../i18n/messages';

const NOT_BOARDABLE = 8;

const carriageField = (name: string): FieldRef =>
  gtfsRtField('CarriageDetails', name);

interface Band {
  /** Car body classes. */
  car: string;
  figures: number;
}

/** Status to tint and figure count; statuses not listed draw neutral. */
const BANDS: Record<number, Band> = {
  0: { car: 'bg-success/25 border-success', figures: 1 },
  1: { car: 'bg-success/25 border-success', figures: 1 },
  2: { car: 'bg-warning/30 border-warning', figures: 2 },
  3: { car: 'bg-error/20 border-error', figures: 3 },
  4: { car: 'bg-error/40 border-error', figures: 3 },
  5: { car: 'bg-error/40 border-error', figures: 3 },
  6: { car: 'bg-error/40 border-error', figures: 0 },
};

const NEUTRAL_CAR = 'bg-base-200 border-base-content/30';

const HATCH =
  'background-image:repeating-linear-gradient(135deg,color-mix(in oklab,currentColor 18%,transparent) 0 3px,transparent 3px 7px)';

/** Heroicons v2 20-solid "user". */
const FIGURE_PATH =
  'M10 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.465 14.493a1.23 1.23 0 0 0 .41 1.412A9.957 9.957 0 0 0 10 18c2.31 0 4.438-.784 6.131-2.1.43-.333.604-.903.408-1.41a7.002 7.002 0 0 0-13.074.003Z';

/** Heroicons v2 20-solid "arrow-up". */
const ARROW_PATH =
  'M10 17a.75.75 0 0 1-.75-.75V5.612L5.29 9.77a.75.75 0 0 1-1.08-1.04l5.25-5.5a.75.75 0 0 1 1.08 0l5.25 5.5a.75.75 0 1 1-1.08 1.04l-3.96-4.158V16.25A.75.75 0 0 1 10 17Z';

function icon(path: string, cls: string): string {
  return `<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" class="${cls}"><path d="${path}"/></svg>`;
}

/** The name a carriage goes by: its label, else its id. */
function carriageName(c: VehicleCarriage): string | undefined {
  return c.label ?? c.id;
}

/**
 * True when some carriage sends `carriage_sequence` and the values are not
 * exactly 1..n in feed order.
 */
export function carriageSequenceMismatch(
  carriages: readonly VehicleCarriage[]
): boolean {
  return (
    carriages.some((c) => c.carriageSequence !== undefined) &&
    carriages.some((c, i) => c.carriageSequence !== i + 1)
  );
}

function occupancy(c: VehicleCarriage): string | undefined {
  return occupancyText(c.occupancyStatus, c.occupancyPercentage);
}

function carDescription(c: VehicleCarriage): string {
  return [
    carriageName(c) ?? t('vehicle.carriageNoLabel'),
    occupancy(c) ?? t('common.notReported'),
  ].join(' - ');
}

/** The car segment: tint, hatch when not boardable, figures stacked. */
function car(c: VehicleCarriage, i: number, last: number): string {
  const band =
    c.occupancyStatus === undefined ? undefined : BANDS[c.occupancyStatus];
  // Rounded noses on the two ends, flat couplings between cars
  const ends = `${i === 0 ? 'rounded-t-2xl' : 'rounded-t-sm'} ${i === last ? 'rounded-b-2xl' : 'rounded-b-sm'}`;
  const figures = band?.figures
    ? icon(FIGURE_PATH, 'size-3').repeat(band.figures)
    : '';
  const description = carDescription(c);
  return `<span role="img"
      class="flex min-h-10 w-full flex-col items-center justify-center gap-0.5 border ${ends} ${band ? band.car : NEUTRAL_CAR}"${c.occupancyStatus === NOT_BOARDABLE ? ` style="${HATCH}"` : ''}
      aria-label="${escHtml(description)}">
    <span class="flex flex-col items-center opacity-70">${figures}</span>
  </span>`;
}

/** The row's fields, one label/value row per field sent. */
function fields(c: VehicleCarriage): string {
  const status = occupancyText(c.occupancyStatus, undefined);
  return propList([
    fieldRow(
      carriageField('label'),
      c.label === undefined ? notReported() : escHtml(c.label)
    ),
    c.id === undefined
      ? ''
      : fieldRow(
          carriageField('id'),
          `<span class="font-mono">${escHtml(c.id)}</span>`
        ),
    fieldRow(
      carriageField('occupancy_status'),
      status === undefined ? notReported() : escHtml(status)
    ),
    c.occupancyPercentage === undefined
      ? ''
      : fieldRow(
          carriageField('occupancy_percentage'),
          `<span class="tabular-nums">${escHtml(
            formatNumber(c.occupancyPercentage / 100, {
              style: 'percent',
              maximumFractionDigits: 0,
            })
          )}</span>`
        ),
    c.carriageSequence === undefined
      ? ''
      : fieldRow(
          carriageField('carriage_sequence'),
          `<span class="tabular-nums">${escHtml(String(c.carriageSequence))}</span>`
        ),
  ]);
}

function row(c: VehicleCarriage, i: number, last: number): string {
  return `<div class="grid grid-cols-[2.5rem_1fr] items-stretch gap-3 rounded-lg pr-2">
    ${car(c, i, last)}
    <div class="min-w-0 py-1.5">
      ${fields(c)}
    </div>
  </div>`;
}

/** The section body: the train, front at the top, one row per carriage. */
export function carriageTrain(carriages: readonly VehicleCarriage[]): string {
  if (carriages.length === 0) {
    return `<p class="text-xs opacity-60">${escHtml(t('vehicle.noCarriages'))}</p>`;
  }
  const mismatch = carriageSequenceMismatch(carriages)
    ? `<div class="rounded-lg border border-warning/50 bg-warning/10 p-3 text-xs">${escHtml(
        t('vehicle.carriageSequenceMismatch')
      )}</div>`
    : '';
  return `${mismatch}
    <div class="space-y-1">
      <p class="flex items-center gap-1 text-xs opacity-60">${icon(ARROW_PATH, 'size-3.5')}${escHtml(t('vehicle.carriageDirection'))}</p>
      <div role="group" aria-label="${escHtml(t('vehicle.carriageTrain'))}" class="-mx-2 flex flex-col gap-0.5 px-2 py-1">
        ${carriages.map((c, i) => row(c, i, carriages.length - 1)).join('')}
      </div>
    </div>`;
}
