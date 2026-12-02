/**
 * The vehicle page: where it is, what it says about itself, and what its trip
 * is predicted to do.
 */

import type { FeedSession } from './feed-session';
import type { VehiclePosition } from './rt-types';
import type { GTFSScheduled } from './scheduled';
import { liveDot } from '../ui/live-dot';
import { alertsForTrip } from './alerts';
import type { RtIndex } from './rt-index';
import type { RenderContext } from './entity-render';
import {
  TRIP_RELATIONSHIP_NAMES,
  TRIP_SCHEDULE_RELATIONSHIP_LABELS,
  VEHICLE_STATUS_LABELS,
  entityLink,
  escHtml,
  notReported,
  prop,
  propList,
  renderRawJson,
  routeBadge,
  stopSequenceMark,
  tripRelationshipMark,
  vehicleDisplayName,
} from './entity-render';
import { fieldRow, gtfsField, gtfsRtField, type FieldRef } from './field';
import { formatServiceDate, localClock } from './feed-time';
import { renderPredictionTable } from './prediction-table';
import { stopTimeChangeNotes } from './stop-time-changes';
import { carriageTrain } from './carriages';
import { countBadge } from './entity-row';
import { vehicleProps } from './vehicle-props';
import { alertListOptions } from './alert-page';
import type { RtPageRef } from './rt-page';
import { listSection, type TreePage, type TreeSection } from './tree-page';
import type { TripLocation } from './tree-location';
import { t } from '../i18n/messages';

type Ctx = RenderContext<RtPageRef | TripLocation>;

/**
 * Last-known state for every vehicle the page has rendered.
 *
 * A vehicle disappearing from the feed is a fact worth reporting, not a reason
 * to blank the page — the last poll that contained it is often the most
 * interesting thing about it.
 */
const lastSeen = new Map<string, { vehicle: VehiclePosition; at: number }>();

/** Relationship values under which a trip legitimately has no static-schedule entry. */
const ADDED_LIKE_RELATIONSHIPS = new Set([1, 2, 5, 6, 8]);

/**
 * The `current_stop_sequence` row of the raw property region: exactly what the
 * feed sent, and — when it sent nothing — where the value in use came from
 * instead. The "not reported" half never goes away; this region reports the
 * wire.
 */
function renderStopSequenceValue(
  rt: RtIndex,
  vehicle: VehiclePosition
): string {
  if (vehicle.currentStopSequence !== undefined) {
    return `<span class="tabular-nums">${vehicle.currentStopSequence}</span>`;
  }

  const absent = notReported();
  const current = rt.stopSequenceFor(vehicle);
  if (!current) {
    return absent;
  }

  const note =
    current.source === 'stop_id'
      ? t('vehicle.seqFromStopId', {
          stop: escHtml(vehicle.stopId ?? ''),
          sequence: `<span class="tabular-nums">${current.sequence}</span>`,
        })
      : t('vehicle.seqDerived', {
          sequence: `<span class="tabular-nums">${current.sequence}</span>`,
        });
  return `${absent} <span class="opacity-60">— ${note}</span>`;
}

/**
 * The Route row when the trip is not in the static schedule. When the feed
 * explained why (ADDED / UNSCHEDULED / REPLACEMENT / DUPLICATED), say so and
 * still surface `vehicle.routeId` rather than dimming the row into a gap.
 */
function renderAddedTripRoute(
  ctx: Ctx,
  feed: GTFSScheduled | null | undefined,
  vehicle: VehiclePosition
): string {
  const rel = vehicle.scheduleRelationship;
  if (rel === undefined || !ADDED_LIKE_RELATIONSHIPS.has(rel)) {
    return fieldRow(
      descriptorField('route_id'),
      notReported(t('vehicle.notInSchedule'))
    );
  }
  const route = vehicle.routeId ? feed?.routes.get(vehicle.routeId) : undefined;
  const routeHtml = !vehicle.routeId
    ? notReported(t('vehicle.noRouteId'))
    : route
      ? entityLink(
          ctx,
          { type: 'route', route_id: route.id },
          route.short_name || route.long_name || route.id
        )
      : `<span class="font-mono">${escHtml(vehicle.routeId)}</span>`;
  return fieldRow(
    descriptorField('route_id'),
    `${routeHtml} ${tripRelationshipMark(rel)}`
  );
}

const descriptorField = (name: string): FieldRef =>
  gtfsRtField('TripDescriptor', name);

/** A trip's schedule_relationship in plain language, with the spec value. */
function relationshipValue(relationship: number | undefined): string {
  if (relationship === undefined) {
    return notReported();
  }
  const spec =
    TRIP_SCHEDULE_RELATIONSHIP_LABELS[relationship] ?? String(relationship);
  return `${escHtml(TRIP_RELATIONSHIP_NAMES[relationship] ?? spec)} <span class="font-mono">${escHtml(spec)}</span>`;
}

/** The trip_id, linked to its trip page. */
function tripLink(ctx: Ctx, rt: RtIndex, vehicle: VehiclePosition): string {
  const id = vehicle.tripId ?? '';
  const loc = rt.vehicleLocation(vehicle);
  return loc
    ? entityLink(ctx, loc, id, 'link link-hover font-mono')
    : `<span class="font-mono">${escHtml(id)}</span>`;
}

function tripSection(
  ctx: Ctx,
  rt: RtIndex,
  vehicle: VehiclePosition
): TreeSection {
  const feed = ctx.session.scheduledFeed;
  const trip = vehicle.tripId ? feed?.trips.get(vehicle.tripId) : undefined;
  if (!vehicle.tripId) {
    return {
      title: t('vehicle.trip'),
      body: `<p class="text-xs opacity-60">${t('vehicle.noTripId')}</p>`,
    };
  }

  // The panel re-renders on the feed's `dataloaded` once the stops arrive.
  if (trip && feed && !feed.tripTimesLoaded(trip.trip_id)) {
    feed.loadTripTimes(trip.trip_id).catch((err) => {
      console.error(`[VehiclePage] loading trip ${trip.trip_id} failed`, err);
    });
    return {
      title: t('vehicle.trip'),
      body: `<div class="flex items-center gap-2 text-xs opacity-70">
        <span class="loading loading-spinner loading-xs"></span>
        ${t('vehicle.loadingStops')}
      </div>`,
    };
  }

  const times = trip ? (feed?.stopTimesByTrip.get(trip.trip_id) ?? []) : [];
  const current = rt.stopSequenceFor(vehicle);
  const currentIndex = current
    ? times.findIndex((t) => t.stop_sequence === current.sequence)
    : -1;
  const currentStop =
    currentIndex >= 0
      ? feed?.stops.get(times[currentIndex].stop_id)
      : undefined;
  const statusWord =
    vehicle.currentStatus === undefined
      ? t('vehicle.at')
      : (VEHICLE_STATUS_LABELS[vehicle.currentStatus] ?? t('vehicle.at'));
  // The whole section hangs off the stop, so the mark rides with the value.
  const mark = current ? ` ${stopSequenceMark(vehicle, current)}` : '';

  const routeProp = trip
    ? fieldRow(
        gtfsField('trips.txt', 'route_id'),
        entityLink(
          ctx,
          { type: 'route', route_id: trip.route_id },
          feed?.routes.get(trip.route_id)?.short_name || trip.route_id
        )
      )
    : renderAddedTripRoute(ctx, feed, vehicle);

  return {
    title: t('vehicle.trip'),
    body: propList([
      fieldRow(descriptorField('trip_id'), tripLink(ctx, rt, vehicle)),
      routeProp,
      vehicle.scheduled
        ? ''
        : fieldRow(
            descriptorField('schedule_relationship'),
            relationshipValue(vehicle.scheduleRelationship)
          ),
      trip?.headsign
        ? fieldRow(
            gtfsField('trips.txt', 'trip_headsign'),
            escHtml(trip.headsign)
          )
        : '',
      currentStop
        ? prop(
            t('vehicle.currently', { status: escHtml(statusWord) }),
            `${entityLink(ctx, { type: 'stop', stop_id: currentStop.id }, currentStop.name || currentStop.id)}${mark}`
          )
        : '',
      currentIndex >= 0
        ? prop(
            t('vehicle.progress'),
            `<span class="tabular-nums">${t('vehicle.progressValue', { n: currentIndex + 1, total: times.length })}</span>${mark}`
          )
        : '',
      vehicle.startDate
        ? fieldRow(
            descriptorField('start_date'),
            escHtml(formatServiceDate(vehicle.startDate))
          )
        : '',
      vehicle.startTime
        ? fieldRow(descriptorField('start_time'), escHtml(vehicle.startTime))
        : '',
    ]),
  };
}

/** Every stop-time prediction for this vehicle's trip, in sequence order. */
function predictionsSection(
  ctx: Ctx,
  rt: RtIndex,
  vehicle: VehiclePosition
): TreeSection | null {
  if (!vehicle.tripId || vehicle.scheduled) {
    return null;
  }
  const predictions = rt.entryForVehicle(vehicle)?.predictions;
  if (!predictions?.length) {
    return {
      title: t('vehicle.predictions'),
      body: `<p class="text-xs opacity-60">${t('vehicle.noPredictions')}</p>`,
    };
  }
  const feed = ctx.session.scheduledFeed;
  const current = rt.stopSequenceFor(vehicle);

  return {
    title: t('vehicle.predictions'),
    body: renderPredictionTable(
      predictions.map((p) => {
        const stop = feed?.stops.get(p.stop_id);
        return {
          sequence: p.stop_sequence,
          stopHtml: stop
            ? entityLink(
                ctx,
                { type: 'stop', stop_id: stop.id },
                stop.name || stop.id
              )
            : escHtml(p.stop_id),
          notesHtml: stopTimeChangeNotes(ctx, feed, p),
          prediction: p,
          current:
            current !== undefined && p.stop_sequence === current.sequence,
        };
      })
    ),
  };
}

/** A simulated vehicle has no wire fields to report: where it is and what it is doing. */
function renderScheduledProps(vehicle: VehiclePosition): string {
  return propList([
    ...vehicleProps(vehicle),
    vehicle.currentStopSequence === undefined
      ? ''
      : fieldRow(
          gtfsRtField('VehiclePosition', 'current_stop_sequence'),
          `<span class="tabular-nums">${vehicle.currentStopSequence}</span>`
        ),
  ]);
}

export interface VehiclePageOptions<V extends VehiclePosition> {
  /** Sections inserted before the raw dump. */
  extraSections?: (vehicle: V) => TreeSection[];
}

/** A vehicle by its `VehiclePosition.key`, or its last poll once it left the feed. */
export function vehiclePage<V extends VehiclePosition = VehiclePosition>(
  ctx: RenderContext<RtPageRef | TripLocation, FeedSession<V>>,
  rt: RtIndex<V>,
  vehicleKey: string,
  options: VehiclePageOptions<V> = {}
): TreePage {
  const live = ctx.session.vehicles.get(vehicleKey);
  if (live) {
    lastSeen.set(vehicleKey, { vehicle: live, at: Date.now() });
  }

  const remembered = lastSeen.get(vehicleKey);
  if (!live && !remembered) {
    return {
      eyebrow: t('crumb.vehicle'),
      title: vehicleKey,
      sections: [
        {
          body: `<p class="text-sm opacity-60">${t('vehicle.missing', { id: escHtml(vehicleKey) })}</p>`,
        },
      ],
    };
  }

  const vehicle = live ?? remembered!.vehicle;
  const feed = ctx.session.scheduledFeed;
  const trip = vehicle.tripId ? feed?.trips.get(vehicle.tripId) : undefined;
  const route = feed?.routes.get(trip?.route_id ?? vehicle.routeId ?? '');

  // Every vehicle sharing this feed's `vehicle.id`. More than one breaks
  // VehicleDescriptor.id "should be unique per vehicle".
  const sharing = vehicle.vehicleId
    ? [...ctx.session.vehicles.values()].filter(
        (v) => v.vehicleId === vehicle.vehicleId
      )
    : [vehicle];
  const sharedIdBanner =
    sharing.length > 1
      ? `<div class="rounded-lg border border-warning/50 bg-warning/10 p-3 text-xs space-y-1">
           <p>${t('vehicle.sharedId', {
             field: '<span class="font-mono">vehicle.id</span>',
             id: `<span class="font-mono">${escHtml(vehicle.vehicleId)}</span>`,
             count: sharing.length,
             descriptor: '<span class="font-mono">VehicleDescriptor.id</span>',
           })}</p>
           ${
             vehicle.tripId
               ? `<p>${
                   vehicle.startDate
                     ? t('vehicle.sharedIdTripDate', {
                         trip: `<span class="font-mono">${escHtml(vehicle.tripId)}</span>`,
                         date: `<span class="font-mono">${escHtml(vehicle.startDate)}</span>`,
                       })
                     : t('vehicle.sharedIdTrip', {
                         trip: `<span class="font-mono">${escHtml(vehicle.tripId)}</span>`,
                       })
                 }</p>`
               : ''
           }
         </div>`
      : '';

  const goneBanner = live
    ? ''
    : `<div class="rounded-lg border border-warning/50 bg-warning/10 p-3 text-xs">
         ${t(vehicle.scheduled ? 'vehicle.scheduledGone' : 'vehicle.gone', { time: escHtml(localClock(remembered!.at)) })}
       </div>`;
  const scheduledBanner = vehicle.scheduled
    ? `<div class="rounded-lg border border-info/50 bg-info/10 p-3 text-xs">
         ${t('vehicle.scheduledBanner')}
       </div>`
    : '';

  const sections: (TreeSection | null)[] = [
    goneBanner ? { body: goneBanner } : null,
    scheduledBanner ? { body: scheduledBanner } : null,
    sharedIdBanner ? { body: sharedIdBanner } : null,
    {
      title: t(vehicle.scheduled ? 'vehicle.scheduled' : 'vehicle.live'),
      titleExtra: live && !vehicle.scheduled ? liveDot() : undefined,
      body: vehicle.scheduled
        ? renderScheduledProps(vehicle)
        : propList([
            ...vehicleProps(vehicle, { showMissing: true }),
            // The wire value, with any derived value stated beside it.
            fieldRow(
              gtfsRtField('VehiclePosition', 'current_stop_sequence'),
              renderStopSequenceValue(rt, vehicle)
            ),
            fieldRow(
              gtfsRtField('VehicleDescriptor', 'id'),
              vehicle.vehicleId
                ? `<span class="font-mono">${escHtml(vehicle.vehicleId)}</span>`
                : notReported(t('vehicle.emptyId'))
            ),
            fieldRow(
              gtfsRtField('FeedEntity', 'id'),
              `<span class="font-mono">${escHtml(vehicle.entityId)}</span>`
            ),
          ]),
    },
    vehicle.carriages
      ? {
          title: t('vehicle.carriages'),
          titleExtra: countBadge(vehicle.carriages.length),
          body: carriageTrain(vehicle.carriages),
        }
      : null,
    tripSection(ctx, rt, vehicle),
    predictionsSection(ctx, rt, vehicle),
    listSection(
      t('vehicle.alerts'),
      alertListOptions(
        ctx,
        vehicle.tripId
          ? alertsForTrip(
              ctx.session,
              vehicle.tripId,
              trip?.route_id ?? vehicle.routeId
            )
          : [],
        t('alerts.noneHere')
      )
    ),
    ...(options.extraSections?.(vehicle as V) ?? []),
    {
      body: renderRawJson(
        t(vehicle.scheduled ? 'vehicle.rawScheduled' : 'vehicle.raw'),
        vehicle.raw
      ),
    },
  ];

  return {
    eyebrow: t('crumb.vehicle'),
    title: vehicleDisplayName(feed, vehicle),
    // The feed's own name for it, else the entity that carried it.
    id: vehicle.scheduled
      ? (vehicle.tripId ?? '')
      : vehicle.vehicleId || vehicle.entityId,
    titleExtra:
      `${route ? routeBadge(ctx, route) : ''} ${tripRelationshipMark(vehicle.scheduleRelationship)}`.trim() ||
      undefined,
    sections: sections.filter((s): s is TreeSection => s !== null),
  };
}
