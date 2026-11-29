/**
 * What a StopTimeUpdate changes about one stop of a trip: the assigned stop
 * (a platform change), the stop headsign, pickup and drop-off, and the
 * occupancy at departure. Each is read against the scheduled stop_time, so a
 * value equal to the schedule's is not reported as a change.
 */

import type { Prediction } from './rt-index';
import { presentNumber } from './rt-types';
import type { GTFSScheduled } from './scheduled';
import type { LinkContext } from './entity-render';
import type { StopPageRef } from './breadcrumbs';
import {
  OCCUPANCY_LABELS,
  entityLink,
  escHtml,
  feedMark,
} from './entity-render';
import { t } from '../i18n/messages';

interface Changed<T> {
  value: T;
  /** The schedule has the stop_time and says otherwise. */
  changed: boolean;
}

export interface StopTimeChanges {
  assignedStopId?: string;
  headsign?: Changed<string>;
  pickupType?: Changed<number>;
  dropOffType?: Changed<number>;
  /** `departure_occupancy_status`. */
  occupancy?: number;
}

/** stop_times pickup_type / drop_off_type values, as GTFS-RT repeats them. */
const BOARDING_LABELS: Record<number, string> = {
  0: t('boarding.regular'),
  1: t('boarding.none'),
  2: t('boarding.phoneAgency'),
  3: t('boarding.coordinateWithDriver'),
};

/** A pickup or drop-off value, kept when it differs or says something. */
function boarding(
  sent: number | undefined,
  scheduled: number | undefined
): Changed<number> | undefined {
  if (sent === undefined || sent === scheduled) {
    return undefined;
  }
  const changed = scheduled !== undefined;
  return changed || sent !== 0 ? { value: sent, changed } : undefined;
}

export function stopTimeChanges(
  feed: GTFSScheduled | null,
  p: Prediction
): StopTimeChanges {
  const props = p.stu.stopTimeProperties;
  const st = p.schedule.stopTime;
  const out: StopTimeChanges = { assignedStopId: p.assignedStopId };

  const headsign = props?.stopHeadsign?.trim();
  if (headsign) {
    const scheduled =
      st?.stop_headsign ?? feed?.trips.get(p.trip_id)?.headsign ?? undefined;
    if (headsign !== scheduled) {
      out.headsign = { value: headsign, changed: Boolean(scheduled) };
    }
  }
  // A scheduled stop_time with no pickup_type column is regular service.
  out.pickupType = boarding(
    presentNumber(props, 'pickupType'),
    st ? (st.pickup_type ?? 0) : undefined
  );
  out.dropOffType = boarding(
    presentNumber(props, 'dropOffType'),
    st ? (st.drop_off_type ?? 0) : undefined
  );
  out.occupancy = presentNumber(p.stu, 'departureOccupancyStatus');
  return out;
}

/** A stop's name, with its platform code when it has one. */
function stopLabel(feed: GTFSScheduled | null, stopId: string): string {
  const stop = feed?.stops.get(stopId);
  if (!stop) {
    return stopId;
  }
  const code = stop.raw.platform_code?.trim();
  const name = stop.name || stopId;
  return code ? `${name} (${t('stop.platform', { name: code })})` : name;
}

/**
 * The changes other than the platform, as plain text lines: headsign,
 * pickup, drop-off, occupancy.
 */
export function stopTimeChangeTexts(changes: StopTimeChanges): string[] {
  const lines: string[] = [];
  const { headsign, pickupType, dropOffType, occupancy } = changes;
  if (headsign) {
    lines.push(
      t(
        headsign.changed ? 'stopChange.headsignChanged' : 'stopChange.headsign',
        {
          headsign: headsign.value,
        }
      )
    );
  }
  if (pickupType) {
    lines.push(
      t(pickupType.changed ? 'stopChange.pickupChanged' : 'stopChange.pickup', {
        type: BOARDING_LABELS[pickupType.value] ?? String(pickupType.value),
      })
    );
  }
  if (dropOffType) {
    lines.push(
      t(
        dropOffType.changed
          ? 'stopChange.dropOffChanged'
          : 'stopChange.dropOff',
        {
          type: BOARDING_LABELS[dropOffType.value] ?? String(dropOffType.value),
        }
      )
    );
  }
  if (occupancy !== undefined) {
    lines.push(
      t('stopChange.occupancy', {
        occupancy: OCCUPANCY_LABELS[occupancy] ?? String(occupancy),
      })
    );
  }
  return lines;
}

/** The "Platform changed" badge, naming both stops in its title, or ''. */
export function platformChangeMark(
  feed: GTFSScheduled | null,
  p: Prediction
): string {
  if (!p.assignedStopId) {
    return '';
  }
  return feedMark(
    t('stopChange.platformMark'),
    t('stopChange.platformTitle', {
      from: stopLabel(feed, p.stop_id),
      to: stopLabel(feed, p.assignedStopId),
    })
  );
}

/**
 * Every change as small lines under a stop cell, the platform change with
 * both stops linked where the schedule has them.
 */
export function stopTimeChangeNotes(
  ctx: LinkContext<StopPageRef>,
  feed: GTFSScheduled | null,
  p: Prediction
): string {
  const changes = stopTimeChanges(feed, p);
  const link = (id: string): string =>
    feed?.stops.has(id)
      ? entityLink(ctx, { type: 'stop', stop_id: id }, stopLabel(feed, id))
      : `<span class="font-mono">${escHtml(id)}</span>`;
  const lines = [
    changes.assignedStopId
      ? t('stopChange.platform', {
          from: link(p.stop_id),
          to: link(changes.assignedStopId),
        })
      : '',
    ...stopTimeChangeTexts(changes).map(escHtml),
  ].filter(Boolean);
  return lines
    .map(
      (line) =>
        `<div class="text-xs opacity-70 whitespace-normal">${line}</div>`
    )
    .join('');
}
