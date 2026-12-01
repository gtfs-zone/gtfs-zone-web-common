/**
 * The props a vehicle position reports about itself: position, bearing,
 * speed, status, occupancy and timestamp. Returned as `fieldRow()` rows so pages
 * add their own rows around them.
 */

import type { VehiclePosition } from './rt-types';
import {
  OCCUPANCY_LABELS,
  VEHICLE_STATUS_LABELS,
  escHtml,
  notReported,
  timestampWithAge,
} from './entity-render';
import { fieldRow, gtfsRtField, type FieldRef } from './field';
import { formatSpeed } from '../i18n/fmt';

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
      options.positionHtml ??
        escHtml(`${vehicle.lat.toFixed(5)}, ${vehicle.lon.toFixed(5)}`)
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
    options.omitStatus
      ? ''
      : row(
          vehicleField('current_status'),
          label(VEHICLE_STATUS_LABELS, vehicle.currentStatus)
        ),
    row(
      vehicleField('occupancy_status'),
      label(OCCUPANCY_LABELS, vehicle.occupancyStatus)
    ),
    vehicle.timestamp === undefined && !options.showMissing
      ? ''
      : fieldRow(
          vehicleField('timestamp'),
          timestampWithAge(vehicle.timestamp)
        ),
  ];
}
