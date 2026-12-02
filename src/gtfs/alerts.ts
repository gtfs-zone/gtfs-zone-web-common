/**
 * Which alerts apply to what, and at which level.
 *
 * The stop sheet this replaces matched alerts with
 * `informedEntity.some(e => !e.stopId || e.stopId === stopId)`. The `!e.stopId`
 * clause makes every route-level and agency-level alert match every stop in the
 * feed, which is why a single system-wide alert used to light up hundreds of
 * stops. Matching here is explicit about the level an entity selector names,
 * and every page shows that level next to the alert rather than implying the
 * alert is about the object being viewed.
 */

import type { AlertRecord, ServiceAlert } from './rt-types';
import { presentNumber } from './rt-types';
import type { FeedSession } from './feed-session';
import { getLocale } from '../i18n/index';
import { t } from '../i18n/messages';

type EntitySelector = NonNullable<ServiceAlert['informedEntity']>[number];
type TranslatedString = NonNullable<ServiceAlert['headerText']>;

/** How broadly a single entity selector applies. */
export type AlertLevel =
  'feed' | 'agency' | 'route-type' | 'route' | 'trip' | 'stop' | 'route-stop';

export function selectorLevel(e: EntitySelector): AlertLevel {
  const hasStop = Boolean(e.stopId);
  const hasRoute = Boolean(e.routeId);
  if (hasStop && hasRoute) {
    return 'route-stop';
  }
  if (hasStop) {
    return 'stop';
  }
  if (e.trip?.tripId) {
    return 'trip';
  }
  if (hasRoute) {
    return 'route';
  }
  if (e.routeType !== null && e.routeType !== undefined) {
    return 'route-type';
  }
  if (e.agencyId) {
    return 'agency';
  }
  return 'feed';
}

export const ALERT_LEVEL_LABELS: Record<AlertLevel, string> = {
  feed: t('alertLevel.feed'),
  agency: t('alertLevel.agency'),
  'route-type': t('alertLevel.routeType'),
  route: t('alertLevel.route'),
  trip: t('alertLevel.trip'),
  stop: t('alertLevel.stop'),
  'route-stop': t('alertLevel.routeStop'),
};

function selectors(record: AlertRecord): EntitySelector[] {
  return record.alert.informedEntity ?? [];
}

/** Every trip_id the alerts name, for fetching their scheduled trips. */
export function alertTripIds(records: Iterable<AlertRecord>): string[] {
  const out: string[] = [];
  for (const r of records) {
    for (const e of selectors(r)) {
      if (e.trip?.tripId) {
        out.push(e.trip.tripId);
      }
    }
  }
  return out;
}

/** The broadest level any of an alert's selectors names. */
export function alertLevel(record: AlertRecord): AlertLevel {
  const order: AlertLevel[] = [
    'feed',
    'agency',
    'route-type',
    'route',
    'trip',
    'route-stop',
    'stop',
  ];
  let best = order.length - 1;
  for (const e of selectors(record)) {
    best = Math.min(best, order.indexOf(selectorLevel(e)));
  }
  return order[best];
}

function all(session: FeedSession): AlertRecord[] {
  return [...session.alerts.values()];
}

/**
 * Alerts that name no object at all, or only an agency or mode — the ones that
 * belong at the top of every page rather than attached to one row.
 */
export function feedWideAlerts(session: FeedSession): AlertRecord[] {
  return all(session).filter((r) =>
    selectors(r).some((e) => {
      const level = selectorLevel(e);
      return level === 'feed' || level === 'agency' || level === 'route-type';
    })
  );
}

/** Route-level alerts: the route named directly, or via one of its trips. */
export function alertsForRoute(
  session: FeedSession,
  routeId: string
): AlertRecord[] {
  const feed = session.scheduledFeed;
  return all(session).filter((r) =>
    selectors(r).some((e) => {
      if (e.stopId) {
        return false;
      }
      if (e.routeId === routeId) {
        return true;
      }
      const tripId = e.trip?.tripId;
      if (!tripId) {
        return false;
      }
      return feed?.trips.get(tripId)?.route_id === routeId;
    })
  );
}

/** Every alert naming this stop, at any level of specificity. */
export function alertsForStop(
  session: FeedSession,
  stopId: string
): AlertRecord[] {
  return all(session).filter((r) =>
    selectors(r).some((e) => e.stopId === stopId)
  );
}

/**
 * Alerts to show inline on one row of the route strip: this stop generally, or
 * this stop on this route.
 */
export function alertsForRouteStop(
  session: FeedSession,
  routeId: string,
  stopIds: string[]
): AlertRecord[] {
  // Several ids because the caller may be asking on behalf of a whole station:
  // an alert naming one platform is an alert about that station's row on the
  // route strip.
  const wanted = new Set(stopIds);
  return all(session).filter((r) =>
    selectors(r).some(
      (e) =>
        Boolean(e.stopId) &&
        wanted.has(e.stopId!) &&
        (!e.routeId || e.routeId === routeId)
    )
  );
}

/** Alerts naming a specific trip, or the route that trip runs on. */
export function alertsForTrip(
  session: FeedSession,
  tripId: string,
  routeId: string | undefined
): AlertRecord[] {
  return all(session).filter((r) =>
    selectors(r).some(
      (e) =>
        e.trip?.tripId === tripId ||
        (routeId !== undefined && !e.stopId && e.routeId === routeId)
    )
  );
}

// ─── Active periods ───────────────────────────────────────────────────────────

export interface ActivePeriod {
  start?: number;
  end?: number;
}

/**
 * `activePeriod` may be absent entirely, which the spec defines as "always
 * active", and either bound may be missing on its own. An alert with a start
 * and no end is open-ended — never render that as an end of 1970.
 */
export function activePeriods(alert: ServiceAlert): ActivePeriod[] {
  return periods(alert.activePeriod);
}

/** TimeRanges with absent bounds left undefined. */
export function periods(ranges: ServiceAlert['activePeriod']): ActivePeriod[] {
  return (ranges ?? []).map((p) => ({
    start: presentNumber(p, 'start'),
    end: presentNumber(p, 'end'),
  }));
}

export function isActiveNow(
  alert: ServiceAlert,
  nowSeconds = Date.now() / 1000
): boolean {
  const periods = activePeriods(alert);
  if (periods.length === 0) {
    return true;
  }
  return periods.some(
    (p) =>
      (p.start === undefined || p.start <= nowSeconds) &&
      (p.end === undefined || p.end >= nowSeconds)
  );
}

export function activeAlerts(session: FeedSession): AlertRecord[] {
  const now = Date.now() / 1000;
  return all(session).filter((r) => isActiveNow(r.alert, now));
}

// ─── Translations ─────────────────────────────────────────────────────────────

export interface Translation {
  language: string;
  text: string;
}

/** Every translation the feed supplied, not just the one we happen to prefer. */
export function translations(
  ts: TranslatedString | null | undefined
): Translation[] {
  return (ts?.translation ?? []).map((t) => ({
    language: t.language ?? '',
    text: String(t.text ?? ''),
  }));
}

/**
 * The entry in the page's locale if the list has one, else the browser's
 * language, else English, else the first.
 */
function pickLanguage<T extends { language: string }>(
  list: readonly T[]
): T | undefined {
  const inLanguage = (wanted: string) =>
    list.find((t) => t.language.toLowerCase().split('-')[0] === wanted);
  return (
    inLanguage(getLocale()) ??
    inLanguage(navigator.language.split('-')[0].toLowerCase()) ??
    list.find((t) => t.language.toLowerCase().startsWith('en')) ??
    list[0]
  );
}

/** The translation `pickLanguage` chooses, or '' when there is none. */
export function preferredText(ts: TranslatedString | null | undefined): string {
  return pickLanguage(translations(ts))?.text ?? '';
}

/** `url` when it is an absolute http(s) URL (https only with `httpsOnly`). */
export function safeUrl(url: string, httpsOnly = false): string | null {
  try {
    const parsed = new URL(url);
    const ok = httpsOnly
      ? parsed.protocol === 'https:'
      : parsed.protocol === 'https:' || parsed.protocol === 'http:';
    return ok ? parsed.href : null;
  } catch {
    return null;
  }
}

export interface AlertImage {
  url: string;
  alt: string;
}

/**
 * The alert's image in the preferred language, with its alternative text.
 * Only https images with an `image/*` media type (or none given) are kept.
 */
export function alertImage(alert: ServiceAlert): AlertImage | null {
  const images = (alert.image?.localizedImage ?? []).flatMap((img) => {
    const url = safeUrl(String(img.url ?? ''), true);
    const type = String(img.mediaType ?? '').toLowerCase();
    return url && (!type || type.startsWith('image/'))
      ? [{ url, language: img.language ?? '' }]
      : [];
  });
  const picked = pickLanguage(images);
  return picked
    ? { url: picked.url, alt: preferredText(alert.imageAlternativeText) }
    : null;
}

/**
 * The text-to-speech version of a field when it says something other than
 * the displayed text, else ''.
 */
export function distinctSpokenText(
  spoken: TranslatedString | null | undefined,
  shown: TranslatedString | null | undefined
): string {
  const text = preferredText(spoken);
  return text && text.trim() !== preferredText(shown).trim() ? text : '';
}

export const CAUSE_LABELS: Record<number, string> = {
  1: t('cause.unknownCause'),
  2: t('cause.otherCause'),
  3: t('cause.technicalProblem'),
  4: t('cause.strike'),
  5: t('cause.demonstration'),
  6: t('cause.accident'),
  7: t('cause.holiday'),
  8: t('cause.weather'),
  9: t('cause.maintenance'),
  10: t('cause.construction'),
  11: t('cause.policeActivity'),
  12: t('cause.medicalEmergency'),
};

export const EFFECT_LABELS: Record<number, string> = {
  1: t('effect.noService'),
  2: t('effect.reducedService'),
  3: t('effect.significantDelays'),
  4: t('effect.detour'),
  5: t('effect.additionalService'),
  6: t('effect.modifiedService'),
  7: t('effect.otherEffect'),
  8: t('effect.unknownEffect'),
  9: t('effect.stopMoved'),
  10: t('effect.noEffect'),
  11: t('effect.accessibilityIssue'),
};

export const SEVERITY_LABELS: Record<number, string> = {
  1: t('severity.unknownSeverity'),
  2: t('severity.info'),
  3: t('severity.warning'),
  4: t('severity.severe'),
};
