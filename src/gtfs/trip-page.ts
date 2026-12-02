/**
 * The Trip page: one trip's schedule, its trip update and its vehicles. Built
 * from the scheduled trip when the schedule has it, else from the trip update
 * and vehicles that name it.
 *
 * Clock times come straight from the `stop_times` strings, since GTFS times
 * run past 24:00 on an overnight trip.
 */

import type { FeedSession } from './feed-session';
import type { Prediction, RtIndex } from './rt-index';
import { updateMatches } from './rt-index';
import type { TripUpdate, VehiclePosition } from './rt-types';
import { TripRelationship, presentNumber, tripRemoved } from './rt-types';
import type { GTFSScheduled, Route, Trip } from './scheduled';
import type { LinkContext, PageRef, RenderContext } from './entity-render';
import type { StopPageRef } from './breadcrumbs';
import {
  TRIP_RELATIONSHIP_NAMES,
  TRIP_SCHEDULE_RELATIONSHIP_LABELS,
  entityLink,
  escHtml,
  formatDelay,
  formatRelative,
  notReported,
  prop,
  propList,
  renderRawJson,
  routeBadge,
  tripRelationshipMark,
  vehicleDisplayName,
} from './entity-render';
import { entityRow } from './entity-row';
import {
  fieldRow,
  gtfsField,
  gtfsRtField,
  optionalFieldRow,
  renderRawFields,
  type FieldRef,
} from './field';
import { alertsForRoute, alertsForTrip } from './alerts';
import { alertListOptions } from './alert-page';
import { formatServiceDate } from './feed-time';
import { renderPredictionTable } from './prediction-table';
import { stopTimeChangeNotes } from './stop-time-changes';
import { STRIP_ROW_CLASS } from './route-strip';
import { serviceSection } from './service-days';
import {
  tripMatches,
  type TreeLocation,
  type TripLocation,
} from './tree-location';
import { tripRun } from './trip-run';
import { modificationRows, modificationsForTrip } from './trip-modifications';
import { listSection, type TreePage, type TreeSection } from './tree-page';
import { t } from '../i18n/messages';

type Ctx = RenderContext<TreeLocation>;

const tripField = (name: string): FieldRef => gtfsField('trips.txt', name);
const descriptorField = (name: string): FieldRef =>
  gtfsRtField('TripDescriptor', name);
const propertiesField = (name: string): FieldRef =>
  gtfsRtField('TripProperties', name);

/** The vehicles in the last poll running the trip. */
function tripVehicles<V extends VehiclePosition>(
  session: FeedSession<V>,
  loc: TripLocation
): V[] {
  return [...session.vehicles.values()].filter((v) => tripMatches(loc, v));
}

/** Whether the last poll names the trip, in a trip update or a vehicle. */
export function tripInRealtime(
  session: FeedSession,
  loc: TripLocation
): boolean {
  return (
    session.tripUpdates.some((r) => updateMatches(loc, r)) ||
    [...session.vehicles.values()].some((v) => tripMatches(loc, v))
  );
}

/** A prediction's stop cell: a link when the schedule has the stop. */
function stopCell(
  ctx: LinkContext<StopPageRef>,
  feed: GTFSScheduled | null,
  stopId: string
): string {
  const stop = feed?.stops.get(stopId);
  return stop
    ? entityLink(ctx, { type: 'stop', stop_id: stop.id }, stop.name || stop.id)
    : `<span class="font-mono">${escHtml(stopId)}</span>`;
}

/**
 * The trip's stop_times with its predictions laid alongside. A loop trip calls
 * at a stop twice, so a prediction is matched by stop_sequence where the
 * producer gave one, else by the first one for its stop.
 */
export function tripStopTimesTable(
  ctx: LinkContext<StopPageRef>,
  feed: GTFSScheduled,
  trip: Trip,
  predictions: Prediction[],
  currentSequence?: number
): string {
  const times = feed.stopTimesByTrip.get(trip.trip_id) ?? [];
  if (times.length === 0) {
    return `<p class="text-xs opacity-60">${t('trip.noStopTimes')}</p>`;
  }
  const bySequence = new Map<number, Prediction>();
  const byStop = new Map<string, Prediction>();
  for (const p of predictions) {
    if (p.stop_sequence !== undefined && !bySequence.has(p.stop_sequence)) {
      bySequence.set(p.stop_sequence, p);
    }
    if (!byStop.has(p.stop_id)) {
      byStop.set(p.stop_id, p);
    }
  }
  const notesFor = (p: Prediction | undefined) =>
    p ? stopTimeChangeNotes(ctx, feed, p) : undefined;
  return `<div class="overflow-x-auto">${renderPredictionTable(
    times.map((time) => ({
      sequence: time.stop_sequence,
      stopHtml: stopCell(ctx, feed, time.stop_id),
      prediction:
        bySequence.get(time.stop_sequence) ?? byStop.get(time.stop_id),
      notesHtml: notesFor(
        bySequence.get(time.stop_sequence) ?? byStop.get(time.stop_id)
      ),
      scheduled: {
        arrival: time.arrival_time || undefined,
        departure: time.departure_time || undefined,
      },
      current: time.stop_sequence === currentSequence,
      rowClass: STRIP_ROW_CLASS,
      rowAttrs: `data-stop-id="${escHtml(time.stop_id)}"`,
    }))
  )}</div>`;
}

/** The predictions alone, for a trip the schedule does not have. */
function predictionsTable(
  ctx: Ctx,
  predictions: Prediction[],
  currentSequence?: number
): string {
  if (predictions.length === 0) {
    return `<p class="text-xs opacity-60">${t('trip.noPredictions')}</p>`;
  }
  return `<div class="overflow-x-auto">${renderPredictionTable(
    predictions.map((p) => ({
      sequence: p.stop_sequence,
      stopHtml: stopCell(ctx, ctx.session.scheduledFeed, p.stop_id),
      notesHtml: stopTimeChangeNotes(ctx, ctx.session.scheduledFeed, p),
      prediction: p,
      current:
        currentSequence !== undefined && p.stop_sequence === currentSequence,
      rowClass: STRIP_ROW_CLASS,
      rowAttrs: `data-stop-id="${escHtml(p.stop_id)}"`,
    }))
  )}</div>`;
}

function mono(value: string): string {
  return `<span class="font-mono">${escHtml(value)}</span>`;
}

/**
 * The vehicle a trip update names (`TripUpdate.vehicle`), linked when a
 * vehicle in the last poll has its id, else its label.
 */
function updateVehicle<S extends PageRef, V extends VehiclePosition>(
  ctx: RenderContext<S | TreeLocation, FeedSession<V>>,
  update: TripUpdate,
  vehicleLink: ((vehicle: V) => S) | undefined
): string {
  const named = update.vehicle;
  const id = named?.id || '';
  const label = named?.label || '';
  if (!id && !label) {
    return '';
  }
  const vehicles = [...ctx.session.vehicles.values()];
  const vehicle =
    (id && vehicles.find((v) => v.vehicleId === id)) ||
    (label && vehicles.find((v) => v.label === label)) ||
    undefined;
  const text = [label, id && id !== label ? id : '']
    .filter(Boolean)
    .join(' - ');
  const plate = named?.licensePlate
    ? ` <span class="opacity-60">${escHtml(named.licensePlate)}</span>`
    : '';
  const value = vehicle
    ? entityLink(
        ctx,
        vehicleLink?.(vehicle) ?? { type: 'vehicle', vehicle_key: vehicle.key },
        text
      )
    : `${escHtml(text)} <span class="opacity-60">${t('trip.vehicleNotReporting')}</span>`;
  return fieldRow(gtfsRtField('TripUpdate', 'vehicle'), `${value}${plate}`);
}

/** What the trip update says about the trip as a whole. */
function updateSection(
  update: TripUpdate | undefined,
  vehicleHtml: string
): TreeSection {
  const title = t('trip.update');
  if (!update) {
    return {
      title,
      body: `<p class="text-xs opacity-60">${t('trip.noUpdate')}</p>`,
    };
  }
  const relationship = presentNumber(update.trip, 'scheduleRelationship');
  const timestamp = presentNumber(update, 'timestamp');
  const delay = presentNumber(update, 'delay');
  const props = update.tripProperties;
  return {
    title,
    body: propList([
      relationship === undefined
        ? ''
        : fieldRow(
            descriptorField('schedule_relationship'),
            `${escHtml(TRIP_RELATIONSHIP_NAMES[relationship] ?? String(relationship))} ${mono(
              TRIP_SCHEDULE_RELATIONSHIP_LABELS[relationship] ??
                String(relationship)
            )}`
          ),
      timestamp === undefined
        ? ''
        : fieldRow(
            gtfsRtField('TripUpdate', 'timestamp'),
            `<span data-since="${timestamp * 1000}">${escHtml(formatRelative(timestamp * 1000))}</span>`
          ),
      delay === undefined
        ? ''
        : fieldRow(gtfsRtField('TripUpdate', 'delay'), formatDelay(delay)),
      vehicleHtml,
      optionalFieldRow(
        propertiesField('trip_id'),
        props?.tripId ? mono(props.tripId) : ''
      ),
      optionalFieldRow(
        propertiesField('start_date'),
        props?.startDate ? escHtml(formatServiceDate(props.startDate)) : ''
      ),
      optionalFieldRow(
        propertiesField('start_time'),
        escHtml(props?.startTime ?? '')
      ),
      optionalFieldRow(
        propertiesField('trip_headsign'),
        escHtml(props?.tripHeadsign ?? '')
      ),
      optionalFieldRow(
        propertiesField('trip_short_name'),
        escHtml(props?.tripShortName ?? '')
      ),
      optionalFieldRow(
        propertiesField('shape_id'),
        props?.shapeId ? mono(props.shapeId) : ''
      ),
    ]),
  };
}

export interface TripPageOptions<
  S extends PageRef = TreeLocation,
  V extends VehiclePosition = VehiclePosition,
> {
  /** First weekday of the service line, 0 for Sunday. Monday by default. */
  weekStart?: number;
  /** Sections inserted before the raw dumps. */
  extraSections?: TreeSection[];
  /** The page a vehicle row links to; the shared vehicle page by default. */
  vehicleLink?: (vehicle: V) => S;
}

/** A trip by its location: schedule, trip update and vehicles. */
export function tripPage<
  S extends PageRef = TreeLocation,
  V extends VehiclePosition = VehiclePosition,
>(
  ctx: RenderContext<S | TreeLocation, FeedSession<V>>,
  rt: RtIndex<V>,
  loc: TripLocation,
  options: TripPageOptions<S, V> = {}
): TreePage {
  const session = ctx.session;
  const feed = session.scheduledFeed;
  const tripId = loc.trip_id;
  const trip = tripId ? feed?.findTrip(tripId, loc.route_id) : undefined;
  const entry = rt.entryFor(loc);
  const update = entry?.update;
  const vehicles = entry
    ? (rt.vehiclesByKey.get(entry.key) ?? [])
    : tripVehicles(session, loc);
  const eyebrow = t('crumb.trip');
  const label =
    tripId ?? [loc.route_id, loc.start_time].filter(Boolean).join(' ');

  // The trip row and its stop_times are fetched on demand; the panel
  // re-renders on `dataloaded`.
  const loading = Boolean(feed && tripId && !feed.tripTimesLoaded(tripId));
  if (feed && tripId && loading) {
    feed.loadTripTimes(tripId).catch((err) => {
      console.error(`[TripPage] loading trip ${tripId} failed`, err);
    });
  }
  const loadingLine = `<div class="flex items-center gap-2 text-xs opacity-70">
      <span class="loading loading-spinner loading-xs"></span>
      ${t('trip.loadingStops')}
    </div>`;

  if (!trip && !update && vehicles.length === 0) {
    return {
      eyebrow,
      title: label,
      sections: [
        {
          body: loading
            ? loadingLine
            : `<p class="text-sm opacity-60">${escHtml(t('trip.missing', { id: label }))}</p>`,
        },
      ],
    };
  }

  const run = update ? tripRun(feed, update, loc.route_id) : undefined;
  const routeId =
    trip?.route_id ||
    run?.routeId ||
    vehicles.find((v) => v.routeId)?.routeId ||
    loc.route_id;
  const route: Route | undefined = routeId
    ? feed?.routes.get(routeId)
    : undefined;
  const headsign = run?.headsign || trip?.headsign || '';
  const shortName = run?.shortName || trip?.raw.trip_short_name?.trim() || '';
  const shapeId = run?.shapeId || trip?.shape_id || '';
  const startDate = loc.start_date || run?.startDate || vehicles[0]?.startDate;
  const startTime = loc.start_time || run?.startTime || vehicles[0]?.startTime;
  const direction = trip?.direction_id ?? run?.directionId ?? loc.direction_id;
  const relationship = run?.relationship ?? vehicles[0]?.scheduleRelationship;
  // A value TripProperties overrides is labelled by that field, else by trips.txt's.
  const changed = update?.tripProperties;
  const overridable = (sent: unknown, name: string): FieldRef =>
    sent ? propertiesField(name) : tripField(name);

  // A duplicate's stop time updates resolve against the trip it copies, so
  // that trip's stop_times are fetched too.
  const original = run?.original;
  const originalId = original?.trip_id;
  if (feed && originalId && !feed.tripTimesLoaded(originalId)) {
    feed.loadTripTimes(originalId).catch((err) => {
      console.error(`[TripPage] loading trip ${originalId} failed`, err);
    });
  }
  const originalTrip = originalId
    ? feed?.findTrip(originalId, routeId)
    : undefined;

  const predictions = entry?.predictions ?? [];
  const first = vehicles[0];
  const currentSequence = first
    ? rt.stopSequenceFor(first)?.sequence
    : undefined;

  const stopTimes =
    trip && feed
      ? loading
        ? loadingLine
        : tripStopTimesTable(ctx, feed, trip, predictions, currentSequence)
      : predictionsTable(ctx, predictions, currentSequence);

  const modifiedTrip = update?.trip?.modifiedTrip;
  const modifications = modificationsForTrip(session.tripModifications, {
    tripId,
    startDate,
    startTime: loc.start_time || run?.startTime,
    modifiedTrip,
  });
  const affectedId = modifiedTrip?.affectedTripId || '';

  const alerts = tripId
    ? alertsForTrip(session, tripId, routeId)
    : routeId
      ? alertsForRoute(session, routeId)
      : [];

  const sections: (TreeSection | null)[] = [
    tripRemoved(relationship)
      ? {
          body: `<p class="text-sm">${escHtml(
            relationship === TripRelationship.DELETED
              ? t('trip.deletedNote')
              : t('trip.canceledNote')
          )}</p>`,
        }
      : null,
    trip || !feed
      ? null
      : {
          body: `<p class="text-xs opacity-60">${t(
            original ? 'trip.duplicateNotInSchedule' : 'trip.notInSchedule'
          )}</p>`,
        },
    {
      body: propList([
        fieldRow(
          trip?.route_id ? tripField('route_id') : descriptorField('route_id'),
          route
            ? entityLink(
                ctx,
                { type: 'route', route_id: route.id },
                route.short_name || route.long_name || route.id
              )
            : routeId
              ? mono(routeId)
              : notReported()
        ),
        original
          ? prop(
              t('trip.duplicateOf'),
              entityLink(
                ctx,
                original,
                originalTrip?.headsign
                  ? `${originalTrip.headsign} (${original.trip_id})`
                  : (original.trip_id ?? '')
              )
            )
          : '',
        optionalFieldRow(
          overridable(changed?.tripHeadsign, 'trip_headsign'),
          escHtml(headsign)
        ),
        optionalFieldRow(
          overridable(changed?.tripShortName, 'trip_short_name'),
          escHtml(shortName)
        ),
        direction === undefined || direction === null || direction === ''
          ? ''
          : fieldRow(
              trip
                ? tripField('direction_id')
                : descriptorField('direction_id'),
              mono(String(direction))
            ),
        optionalFieldRow(
          descriptorField('start_date'),
          startDate ? escHtml(formatServiceDate(startDate)) : ''
        ),
        optionalFieldRow(
          descriptorField('start_time'),
          escHtml(startTime ?? '')
        ),
        optionalFieldRow(
          overridable(changed?.shapeId, 'shape_id'),
          shapeId ? mono(shapeId) : ''
        ),
      ]),
    },
    modifications.length || affectedId
      ? {
          title: t('trip.modified'),
          body: `${
            affectedId
              ? propList([
                  fieldRow(
                    gtfsRtField('ModifiedTripSelector', 'affected_trip_id'),
                    entityLink(
                      ctx,
                      { type: 'trip', trip_id: affectedId },
                      feed?.trips.get(affectedId)?.headsign || affectedId
                    )
                  ),
                ])
              : ''
          }${modificationRows(ctx, modifications)}`,
        }
      : null,
    trip && feed
      ? serviceSection(feed, trip.service_id, options.weekStart)
      : null,
    listSection(t('trip.vehicles'), {
      name: 'trip-vehicles',
      items: vehicles,
      row: (v) =>
        entityRow<S | TreeLocation>(ctx, {
          state: options.vehicleLink?.(v) ?? {
            type: 'vehicle',
            vehicle_key: v.key,
          },
          label:
            v.label || v.vehicleId || v.entityId || vehicleDisplayName(feed, v),
        }),
      empty: t('trip.noVehicles'),
    }),
    updateSection(
      update,
      update ? updateVehicle(ctx, update, options.vehicleLink) : ''
    ),
    { title: t('trip.stopTimes'), body: stopTimes },
    listSection(
      t('trip.alerts'),
      alertListOptions(ctx, alerts, t('alerts.noneHere'))
    ),
    ...(options.extraSections ?? []),
    trip ? { body: renderRawFields('trips.txt', trip.raw) } : null,
    update ? { body: renderRawJson(t('trip.raw'), update) } : null,
  ];

  return {
    eyebrow,
    title: shortName || headsign || label,
    id: tripId,
    titleExtra:
      `${route ? routeBadge(ctx, route) : ''} ${tripRelationshipMark(relationship)}`.trim() ||
      undefined,
    sections: sections.filter((s): s is TreeSection => s !== null),
  };
}
