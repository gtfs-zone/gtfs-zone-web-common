/**
 * Rows the Trip and Vehicle pages both show, so a field reads the same on
 * either: the route, a trip's schedule_relationship and a reported timestamp
 * (`timestampWithAge` in entity-render).
 */

import type { LinkContext, PageRef } from './entity-render';
import {
  TRIP_RELATIONSHIP_NAMES,
  TRIP_SCHEDULE_RELATIONSHIP_LABELS,
  entityLink,
  escHtml,
  notReported,
} from './entity-render';
import { fieldRow, type FieldRef } from './field';
import type { GTFSScheduled } from './scheduled';

/** A trip's schedule_relationship in plain language, with the spec value. */
function relationshipValue(relationship: number | undefined): string {
  if (relationship === undefined) {
    return notReported();
  }
  const spec =
    TRIP_SCHEDULE_RELATIONSHIP_LABELS[relationship] ?? String(relationship);
  return `${escHtml(TRIP_RELATIONSHIP_NAMES[relationship] ?? spec)} <span class="font-mono">${escHtml(spec)}</span>`;
}

/** The schedule_relationship row under the given field. */
export function relationshipRow(
  field: FieldRef,
  relationship: number | undefined
): string {
  return fieldRow(field, relationshipValue(relationship));
}

interface RouteRowOptions {
  /** The reason shown when there is no route id. */
  missing?: string;
  /** HTML appended after the value, such as a relationship mark. */
  extraHtml?: string;
}

/**
 * The route row: a link named by short name, long name or id when the
 * schedule has the route, else the reported id, else "not reported".
 */
export function routeRow<S extends PageRef>(
  ctx: LinkContext<S>,
  field: FieldRef,
  feed: GTFSScheduled | null | undefined,
  routeId: string | undefined,
  options: RouteRowOptions = {}
): string {
  const route = routeId ? feed?.routes.get(routeId) : undefined;
  const value = route
    ? entityLink(
        ctx,
        { type: 'route', route_id: route.id },
        route.short_name || route.long_name || route.id
      )
    : routeId
      ? `<span class="font-mono">${escHtml(routeId)}</span>`
      : notReported(options.missing);
  return fieldRow(
    field,
    options.extraHtml ? `${value} ${options.extraHtml}` : value
  );
}
