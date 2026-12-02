/**
 * Experimental `TripModifications` entities: which trips one applies to, its
 * label, its list rows and its page.
 *
 * A TripModifications applies to the trips its `selected_trips` name, on its
 * `service_dates` and, for a frequency trip, its `start_times`. A trip update
 * can also point at one with `TripDescriptor.modified_trip`.
 */

import type {
  RtTripModificationsRecord,
  TripDescriptor,
  TripModifications,
} from './rt-types';
import { presentNumber } from './rt-types';
import type { LinkContext, PageRef, RenderContext } from './entity-render';
import {
  entityLink,
  escHtml,
  formatDelay,
  formatAbsolute,
  missing,
  notReported,
  propList,
  renderRawJson,
} from './entity-render';
import { entityRow, entityRowList, rowSection } from './entity-row';
import {
  fieldLabelText,
  fieldRow,
  gtfsRtField,
  optionalFieldRow,
  type FieldRef,
} from './field';
import { formatServiceDate } from './feed-time';
import { preferredText } from './alerts';
import { rtStopLabel } from './breadcrumbs';
import type { TreeLocation } from './tree-location';
import type { TreePage, TreeSection } from './tree-page';
import type { ListBoxOptions } from '../ui/list-box';
import { formatTimeUnit } from '../i18n/fmt';
import { t } from '../i18n/messages';

type SelectedTrips = NonNullable<TripModifications['selectedTrips']>[number];
type Modification = NonNullable<TripModifications['modifications']>[number];
type StopSelector = NonNullable<Modification['startStopSelector']>;
type ModifiedTripSelector = NonNullable<TripDescriptor['modifiedTrip']>;
type Ctx = RenderContext<TreeLocation>;

/** A TripModifications that applies to a trip. */
export interface ModificationMatch {
  record: RtTripModificationsRecord;
  /** The `selected_trips` entry naming the trip; its `shape_id` is the detour. */
  selected?: SelectedTrips;
}

/** The trip a match is looked up for, as a trip page or trip update names it. */
export interface ModifiedTripQuery {
  tripId?: string;
  startDate?: string;
  startTime?: string;
  /** `TripDescriptor.modified_trip` of the trip's update. */
  modifiedTrip?: ModifiedTripSelector | null;
}

function listed(values: string[] | null | undefined, value?: string): boolean {
  return !value || !values?.length || values.includes(value);
}

function selectedFor(
  modifications: TripModifications,
  tripId: string
): SelectedTrips | undefined {
  return modifications.selectedTrips?.find((s) => s.tripIds?.includes(tripId));
}

/**
 * The TripModifications that apply to a trip: those whose `selected_trips`
 * name it on its service date and start time (either side leaving one out
 * matches any), then the one `modified_trip` names, each once.
 */
export function modificationsForTrip(
  records: ReadonlyMap<string, RtTripModificationsRecord>,
  query: ModifiedTripQuery
): ModificationMatch[] {
  const matches: ModificationMatch[] = [];
  const { tripId, startDate, startTime, modifiedTrip } = query;
  if (tripId) {
    for (const record of records.values()) {
      const m = record.modifications;
      const selected = selectedFor(m, tripId);
      if (
        selected &&
        listed(m.serviceDates, startDate) &&
        listed(m.startTimes, startTime)
      ) {
        matches.push({ record, selected });
      }
    }
  }
  const named = modifiedTrip?.modificationsId
    ? records.get(modifiedTrip.modificationsId)
    : undefined;
  if (named && !matches.some((m) => m.record === named)) {
    const affected = modifiedTrip?.affectedTripId;
    matches.push({
      record: named,
      selected: affected
        ? selectedFor(named.modifications, affected)
        : undefined,
    });
  }
  return matches;
}

/** Every trip_id a TripModifications selects, each once, in feed order. */
export function selectedTripIds(modifications: TripModifications): string[] {
  const ids = new Set<string>();
  for (const s of modifications.selectedTrips ?? []) {
    for (const id of s.tripIds ?? []) {
      ids.add(id);
    }
  }
  return [...ids];
}

/** The `shape_id`s a TripModifications selects, each once. */
export function selectedShapeIds(modifications: TripModifications): string[] {
  const ids = new Set<string>();
  for (const s of modifications.selectedTrips ?? []) {
    if (s.shapeId) {
      ids.add(s.shapeId);
    }
  }
  return [...ids];
}

/** The `stop_id`s its replacement stops name, each once. */
export function replacementStopIds(modifications: TripModifications): string[] {
  const ids = new Set<string>();
  for (const m of modifications.modifications ?? []) {
    for (const r of m.replacementStops ?? []) {
      if (r.stopId) {
        ids.add(r.stopId);
      }
    }
  }
  return [...ids];
}

/** "Changes to 3 trips", the page title and crumb label. */
export function tripModificationsLabel(
  record: RtTripModificationsRecord
): string {
  return t('modifications.title', {
    count: selectedTripIds(record.modifications).length,
  });
}

/** The service dates, formatted, or '' when the producer sent none. */
function serviceDates(modifications: TripModifications): string {
  return (modifications.serviceDates ?? []).map(formatServiceDate).join(', ');
}

/**
 * TripModifications as a list box: label, then service dates. `link` gives
 * a row's page; a row without one is text.
 */
export function tripModificationsListOptions<S extends PageRef>(
  ctx: LinkContext<S>,
  records: readonly RtTripModificationsRecord[],
  link: ((id: string) => S | undefined) | undefined,
  empty: string
): ListBoxOptions<RtTripModificationsRecord> {
  return {
    name: 'trip-modifications',
    items: [...records],
    row: (record) =>
      entityRow<S>(ctx, {
        state: link?.(record.id),
        label: tripModificationsLabel(record),
        sublabel: serviceDates(record.modifications),
        detail: record.id,
      }),
    searchText: (record) =>
      `${tripModificationsLabel(record)} ${record.id} ${selectedTripIds(
        record.modifications
      ).join(' ')}`,
    empty,
  };
}

/** The rows linking a trip page to the TripModifications that apply to it. */
export function modificationRows(
  ctx: LinkContext<TreeLocation>,
  matches: readonly ModificationMatch[]
): string {
  return entityRowList(
    matches.map(({ record, selected }) =>
      entityRow<TreeLocation>(ctx, {
        state: { type: 'trip_modifications', modifications_id: record.id },
        label: tripModificationsLabel(record),
        sublabel: selected?.shapeId
          ? `${fieldLabelText(gtfsRtField('SelectedTrips', 'shape_id'))}: ${selected.shapeId}`
          : serviceDates(record.modifications),
        detail: record.id,
      })
    ),
    ''
  );
}

// --- Page --------------------------------------------------------------------

function mono(value: string): string {
  return `<span class="font-mono">${escHtml(value)}</span>`;
}

/** A stop linked to its page when the schedule or a realtime Stop has it. */
function stopLink(ctx: Ctx, stopId: string): string {
  const stop = ctx.session.scheduledFeed?.stops.get(stopId);
  const record = stop ? undefined : ctx.session.rtStops.get(stopId);
  const label = stop ? stop.name || stop.id : record && rtStopLabel(record);
  return label
    ? entityLink(ctx, { type: 'stop', stop_id: stopId }, label)
    : mono(stopId);
}

/**
 * A StopSelector: its stop by id, else by stop_sequence on the first selected
 * trip when the schedule has its stop_times loaded, else the bare sequence.
 */
function stopSelector(
  ctx: Ctx,
  selector: StopSelector | null | undefined,
  firstTripId: string | undefined
): string {
  if (!selector) {
    return '';
  }
  if (selector.stopId) {
    return stopLink(ctx, selector.stopId);
  }
  const sequence = presentNumber(selector, 'stopSequence');
  if (sequence === undefined) {
    return notReported();
  }
  const times = firstTripId
    ? ctx.session.scheduledFeed?.stopTimesByTrip.get(firstTripId)
    : undefined;
  const stopId = times?.find((s) => s.stop_sequence === sequence)?.stop_id;
  const label = `${fieldLabelText(gtfsRtField('StopSelector', 'stop_sequence'))} ${sequence}`;
  return stopId
    ? `${stopLink(ctx, stopId)} <span class="opacity-60">${escHtml(label)}</span>`
    : escHtml(label);
}

/** A travel time in minutes and seconds, the seconds never rounded away. */
function travelTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(s / 60);
  const parts = [
    minutes ? formatTimeUnit(minutes, 'minute') : '',
    s % 60 || !minutes ? formatTimeUnit(s % 60, 'second') : '',
  ];
  return parts.filter(Boolean).join(' ');
}

const modificationField = (name: string): FieldRef =>
  gtfsRtField('Modification', name);

/** One Modification: where it starts and ends, and what replaces it. */
function modificationSection(
  ctx: Ctx,
  modification: Modification,
  index: number,
  firstTripId: string | undefined
): TreeSection {
  const delay = presentNumber(modification, 'propagatedModificationDelay');
  const modified = presentNumber(modification, 'lastModifiedTime');
  const alertId = modification.serviceAlertId || '';
  const alert = alertId ? ctx.session.alerts.get(alertId) : undefined;
  const replacements = (modification.replacementStops ?? []).map((r) => {
    const travel = presentNumber(r, 'travelTimeToStop');
    return `<li class="flex justify-between gap-2 text-xs">
      <span class="min-w-0 truncate">${r.stopId ? stopLink(ctx, r.stopId) : notReported()}</span>
      <span class="opacity-60 shrink-0" title="${escHtml(fieldLabelText(gtfsRtField('ReplacementStop', 'travel_time_to_stop')))}">${
        travel === undefined ? '' : escHtml(travelTime(travel))
      }</span>
    </li>`;
  });
  return {
    title: t('modifications.change', { n: index + 1 }),
    body: `${propList([
      fieldRow(
        modificationField('start_stop_selector'),
        stopSelector(ctx, modification.startStopSelector, firstTripId) ||
          notReported()
      ),
      fieldRow(
        modificationField('end_stop_selector'),
        stopSelector(ctx, modification.endStopSelector, firstTripId) ||
          notReported()
      ),
      delay === undefined
        ? ''
        : fieldRow(
            modificationField('propagated_modification_delay'),
            formatDelay(delay)
          ),
      alertId
        ? fieldRow(
            modificationField('service_alert_id'),
            alert
              ? entityLink(
                  ctx,
                  { type: 'alert', alert_id: alertId },
                  preferredText(alert.alert.headerText) || alertId
                )
              : mono(alertId)
          )
        : '',
      modified === undefined
        ? ''
        : fieldRow(
            modificationField('last_modified_time'),
            escHtml(formatAbsolute(modified))
          ),
    ])}
    <div class="space-y-1">
      <p class="text-xs opacity-60">${escHtml(fieldLabelText(modificationField('replacement_stops')))}</p>
      ${
        replacements.length
          ? `<ul class="space-y-1">${replacements.join('')}</ul>`
          : `<p class="text-xs opacity-60">${escHtml(t('modifications.noReplacements'))}</p>`
      }
    </div>`,
  };
}

/** Every selected trip, linked, with the shape its entry names. */
function selectedTripsSection(
  ctx: Ctx,
  modifications: TripModifications
): string {
  const dates = modifications.serviceDates ?? [];
  // A trip page is dated only when the modification names one day.
  const startDate = dates.length === 1 ? dates[0] : undefined;
  const feed = ctx.session.scheduledFeed;
  const rows: string[] = [];
  for (const selected of modifications.selectedTrips ?? []) {
    const shapeId = selected.shapeId || '';
    const shapeNote = shapeId
      ? `${fieldLabelText(gtfsRtField('SelectedTrips', 'shape_id'))}: ${shapeId}${
          ctx.session.rtShapes.has(shapeId)
            ? ''
            : ` (${t('modifications.shapeNotSent')})`
        }`
      : '';
    for (const tripId of selected.tripIds ?? []) {
      const trip = feed?.trips.get(tripId);
      const loc: TreeLocation = { type: 'trip', trip_id: tripId };
      if (startDate) {
        loc.start_date = startDate;
      }
      if (trip?.route_id) {
        loc.route_id = trip.route_id;
      }
      rows.push(
        entityRow<TreeLocation>(ctx, {
          state: loc,
          label: trip?.headsign || tripId,
          sublabel: shapeNote,
          detail: trip?.headsign ? tripId : undefined,
        })
      );
    }
  }
  return rowSection(
    fieldLabelText(gtfsRtField('TripModifications', 'selected_trips')),
    rows.length,
    entityRowList(rows, t('modifications.noTrips'))
  );
}

/** A TripModifications by its entity id, or a note saying it is gone. */
export function tripModificationsPage(
  ctx: Ctx,
  modificationsId: string
): TreePage {
  const eyebrow = t('crumb.tripModifications');
  const record = ctx.session.tripModifications.get(modificationsId);
  if (!record) {
    return {
      eyebrow,
      title: modificationsId,
      sections: [{ body: missing(modificationsId) }],
    };
  }
  const m = record.modifications;
  const firstTripId = selectedTripIds(m)[0];
  const field = (name: string) => gtfsRtField('TripModifications', name);
  const sections: TreeSection[] = [
    {
      body: propList([
        fieldRow(
          field('service_dates'),
          escHtml(serviceDates(m)) || notReported()
        ),
        optionalFieldRow(
          field('start_times'),
          escHtml((m.startTimes ?? []).join(', '))
        ),
      ]),
    },
    { body: selectedTripsSection(ctx, m) },
    ...(m.modifications ?? []).map((modification, i) =>
      modificationSection(ctx, modification, i, firstTripId)
    ),
    { body: renderRawJson(t('modifications.raw'), record.raw) },
  ];
  return {
    eyebrow,
    title: tripModificationsLabel(record),
    id: record.id,
    sections,
  };
}
