/**
 * The props a vehicle position reports about itself: position, motion, status,
 * occupancy, traffic, the vehicle's own descriptor and timestamp. Returned as
 * `fieldRow()` rows so pages add their own rows around them. Carriages are in
 * `carriages.ts`.
 */

import { hasPosition, type VehiclePosition } from './rt-types';
import {
  CONGESTION_LABELS,
  OCCUPANCY_LABELS,
  VEHICLE_STATUS_LABELS,
  WHEELCHAIR_LABELS,
  escHtml,
  notReported,
  timestampWithAge,
} from './entity-render';
import { fieldRow, gtfsRtField, type FieldRef } from './field';
import { formatDistance, formatNumber, formatSpeed } from '../i18n/fmt';
import { t } from '../i18n/messages';

/** An occupancy status and percentage as one phrase: "Few seats available, 45%". */
export function occupancyText(
  status: number | undefined,
  percentage: number | undefined
): string | undefined {
  const parts = [
    status === undefined ? '' : (OCCUPANCY_LABELS[status] ?? String(status)),
    percentage === undefined
      ? ''
      : formatNumber(percentage / 100, {
          style: 'percent',
          maximumFractionDigits: 0,
        }),
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : undefined;
}

export interface VehiclePropsOptions {
  /** Show an omitted field as "not reported" instead of leaving it out. */
  showMissing?: boolean;
  /** Replaces the plain coordinates, for example with a map link. */
  positionHtml?: string;
  /** Leave out the status row, when the page shows it elsewhere. */
  omitStatus?: boolean;
}

const vehicleField = (name: string): FieldRef =>
  gtfsRtField('VehiclePosition', name);
const positionField = (name: string): FieldRef => gtfsRtField('Position', name);
const descriptorField = (name: string): FieldRef =>
  gtfsRtField('VehicleDescriptor', name);

export function vehicleProps(
  vehicle: VehiclePosition,
  options: VehiclePropsOptions = {}
): string[] {
  const row = (ref: FieldRef, value: string | undefined): string =>
    value !== undefined
      ? fieldRow(ref, value)
      : options.showMissing
        ? fieldRow(ref, notReported())
        : '';
  const label = (labels: Record<number, string>, value: number | undefined) =>
    value === undefined ? undefined : escHtml(labels[value] ?? String(value));

  return [
    fieldRow(
      vehicleField('position'),
      hasPosition(vehicle)
        ? (options.positionHtml ??
            escHtml(`${vehicle.lat.toFixed(5)}, ${vehicle.lon.toFixed(5)}`))
        : notReported(t('vehicle.noPosition'))
    ),
    row(
      positionField('bearing'),
      vehicle.bearing === undefined
        ? undefined
        : `${escHtml(vehicle.bearing.toFixed(0))}°`
    ),
    row(
      positionField('speed'),
      vehicle.speed === undefined
        ? undefined
        : escHtml(formatSpeed(vehicle.speed))
    ),
    vehicle.odometer === undefined
      ? ''
      : fieldRow(
          positionField('odometer'),
          `<span class="tabular-nums">${escHtml(formatDistance(vehicle.odometer))}</span>`
        ),
    options.omitStatus
      ? ''
      : row(
          vehicleField('current_status'),
          label(VEHICLE_STATUS_LABELS, vehicle.currentStatus)
        ),
    row(
      vehicleField('occupancy_status'),
      escOptional(
        occupancyText(vehicle.occupancyStatus, vehicle.occupancyPercentage)
      )
    ),
    vehicle.congestionLevel === undefined
      ? ''
      : fieldRow(
          vehicleField('congestion_level'),
          label(CONGESTION_LABELS, vehicle.congestionLevel)!
        ),
    vehicle.licensePlate
      ? fieldRow(
          descriptorField('license_plate'),
          `<span class="font-mono">${escHtml(vehicle.licensePlate)}</span>`
        )
      : '',
    vehicle.wheelchairAccessible
      ? fieldRow(
          descriptorField('wheelchair_accessible'),
          label(WHEELCHAIR_LABELS, vehicle.wheelchairAccessible)!
        )
      : '',
    vehicle.timestamp === undefined && !options.showMissing
      ? ''
      : fieldRow(
          vehicleField('timestamp'),
          timestampWithAge(vehicle.timestamp)
        ),
  ];
}

function escOptional(value: string | undefined): string | undefined {
  return value === undefined ? undefined : escHtml(value);
}
