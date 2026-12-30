/**
 * What a stop's map marker shows, as compact properties for a GeoJSON or
 * vector tile feature: its kind, the colours of its ring and its line badges.
 *
 * stop_times name platforms, so `stopMarkers` collects the lines of a station
 * from its children. `StopMarkerKeys` is the one place that decides which stop
 * is an interchange. `map/stop-marker-style.ts` draws the properties.
 */

import { routeTypeFamily } from 'gtfs-zone-vocab/route-types';
import { contrastTextColor } from './route-colors';
import { routeTypeRank } from './route-sort';

/** The `kind` property. Children of a station are `platform` and up. */
export const STOP_KIND = {
  stop: 0,
  station: 1,
  interchange: 2,
  platform: 3,
  entrance: 4,
  node: 5,
  boardingArea: 6,
} as const;

export type StopKind = (typeof STOP_KIND)[keyof typeof STOP_KIND];

/** Most colours in a ring, and most badges before the "+n" badge. */
export const MARKER_LINES_MAX = 4;

/** Longest badge label; a longer one is cut and ends in an ellipsis. */
const LABEL_MAX = 13;

/** Tile zooms from which the style reads each property. */
export const STATION_NAME_ZOOM = 12;
export const STATION_BADGES_ZOOM = 14;
export const STOP_NAME_ZOOM = 16;
/** Also of platforms, and of any other node while it is selected. */
export const ENTRANCE_NAME_ZOOM = 17;

const MAX_PARENT_HOPS = 5;

/** A line serving a stop. Colours are `#rrggbb`, resolved by `routeColor`. */
export interface StopLine {
  label: string;
  /** Without one the badge is neutral and the ring leaves the line out. */
  color?: string;
  textColor?: string;
  /** GTFS `route_type`, extended types included. */
  type: number;
  /** GTFS `route_sort_order`; Infinity without one. */
  order: number;
}

export interface StopMarker {
  readonly kind: StopKind;
  /** Ring colours joined, `DA291C-80276C`; absent when no line has one. */
  readonly ring?: string;
  /** Badges joined, `Red~DA291C|77~FFC72C~333333|+2`; the style reads them. */
  readonly badges?: string;
}

/** The colours of a marker's ring as `#rrggbb`; none for one in ink. */
export const ringColors = ({ ring }: Pick<StopMarker, 'ring'>): string[] =>
  ring ? ring.split('-').map((color) => `#${color}`) : [];

/** Everything the layers read of a stop feature. */
export interface StopFeatureProperties extends StopMarker {
  /** The promoted feature id. */
  stop_id: string;
  name?: string;
  /** Set when the stop has no coordinates of its own. */
  unlocated?: true;
}

/** stops.txt as columns: row `i` is `ids[i]`, `types[i]`, `parents[i]`. */
export interface StopColumns {
  ids: ArrayLike<string>;
  /** GTFS `location_type`. */
  types: ArrayLike<number>;
  /** GTFS `parent_station`, empty without one. */
  parents: ArrayLike<string>;
}

/** The line of a route, from its resolved colours and its routes.txt values. */
export function stopLine(route: {
  id: string;
  short_name?: string;
  long_name?: string;
  color?: string;
  text_color?: string;
  type: number;
  /** The `route_sort_order` cell. */
  sort_order?: string;
}): StopLine {
  const order = parseFloat(route.sort_order ?? '');
  return {
    label: route.short_name || route.long_name || route.id,
    color: route.color,
    textColor: route.text_color,
    type: route.type,
    order: Number.isFinite(order) ? order : Infinity,
  };
}

function isRapidTransit({ type }: StopLine): boolean {
  const family = routeTypeFamily(type);
  return family === 'metro' || family === 'tram';
}

/** Buses in basic and extended types, trolleybuses and coaches included. */
function isBus({ type }: StopLine): boolean {
  return (
    type === 3 ||
    type === 11 ||
    (type >= 200 && type < 300) ||
    (type >= 700 && type < 900)
  );
}

const byName = new Intl.Collator('en', { numeric: true });

/** The `route_type` of a suburban railway. */
const SUBURBAN_RAIL = 109;

/** Suburban trains run like rapid transit, so they precede other trains. */
function modeRank(type: number): number {
  // `routeTypeRank` warns of an unknown type, here once per comparison.
  if (routeTypeFamily(type) === undefined) {
    return 0;
  }
  return routeTypeRank(type) + (type === SUBURBAN_RAIL ? 1 : 0);
}

/**
 * Sorts lines as the badges have them: rapid transit first and buses last, then
 * the order the feed gives, then the mode, then the label.
 */
export function compareStopLines(a: StopLine, b: StopLine): number {
  // Two missing orders are Infinity, whose difference is NaN.
  const order = a.order === b.order ? 0 : a.order - b.order;
  return (
    Number(isRapidTransit(b)) - Number(isRapidTransit(a)) ||
    Number(isBus(a)) - Number(isBus(b)) ||
    order ||
    modeRank(b.type) - modeRank(a.type) ||
    byName.compare(a.label, b.label) ||
    byName.compare(a.color ?? '', b.color ?? '')
  );
}

/** A line with what is worked out of it once. */
interface RankedLine {
  id: string;
  line: StopLine;
  /** Empty without one. */
  color: string;
  bus: boolean;
  badge: string;
}

const hex = (color: string): string => color.replace('#', '').toUpperCase();

/** The label without the separators of `StopMarker.badges`, cut to length. */
function badgeLabel(label: string): string {
  const text = [...label.replace(/\|/g, '/').replace(/~/g, '-').trim()];
  return text.length > LABEL_MAX
    ? `${text
        .slice(0, LABEL_MAX - 1)
        .join('')
        .trimEnd()}\u2026`
    : text.join('');
}

function badge(line: StopLine): string {
  if (!line.color) {
    return badgeLabel(line.label);
  }
  const text =
    !line.textColor ||
    line.textColor.toLowerCase() === contrastTextColor(line.color)
      ? ''
      : `~${hex(line.textColor)}`;
  return `${badgeLabel(line.label)}~${hex(line.color)}${text}`;
}

/**
 * Markers from a stop's type and the ids of its lines. Stops with the same
 * lines share one object, so a feed's markers cost one reference each.
 */
export class StopMarkerKeys {
  private readonly rank = new Map<string, number>();
  private readonly lines: RankedLine[];
  private readonly markers = new Map<string, StopMarker>();

  constructor(lines: Iterable<readonly [string, StopLine]>) {
    this.lines = Array.from(lines, ([id, line]) => ({
      id,
      line,
      color: hex(line.color ?? ''),
      bus: isBus(line),
      badge: badge(line),
    })).sort((a, b) => compareStopLines(a.line, b.line));
    this.lines.forEach(({ id }, i) => this.rank.set(id, i));
  }

  /** `isChild` is whether the row names a parent; ids not known are skipped. */
  marker(
    locationType: number,
    isChild: boolean,
    lineIds: Iterable<string> = []
  ): StopMarker {
    const isStation = locationType === 1;
    const child = isStation ? null : childKind(locationType, isChild);
    if (child !== null) {
      return this.shared(child, []);
    }
    const ranks: number[] = [];
    for (const id of lineIds) {
      const rank = this.rank.get(id);
      if (rank !== undefined) {
        ranks.push(rank);
      }
    }
    if (ranks.length > 1) {
      ranks.sort((a, b) => a - b);
    }
    return this.shared(isStation ? STOP_KIND.station : STOP_KIND.stop, ranks);
  }

  private shared(kind: StopKind, ranks: number[]): StopMarker {
    const key = `${kind}|${ranks.join()}`;
    let marker = this.markers.get(key);
    if (!marker) {
      const lines = ranks.length
        ? lineProperties(ranks.map((rank) => this.lines[rank]))
        : {};
      const interchange =
        kind === STOP_KIND.station && (lines.ring?.includes('-') ?? false);
      marker = {
        kind: interchange ? STOP_KIND.interchange : kind,
        ...lines,
      };
      this.markers.set(key, marker);
    }
    return marker;
  }
}

/** The kind of a station's child, or null for a stop on its own. */
function childKind(locationType: number, isChild: boolean): StopKind | null {
  switch (locationType) {
    case 2:
      return STOP_KIND.entrance;
    case 3:
      return STOP_KIND.node;
    case 4:
      return STOP_KIND.boardingArea;
    default:
      return isChild ? STOP_KIND.platform : null;
  }
}

/**
 * Ring and badges of `lines`, which are in order. Beside any other line, buses
 * give the ring no colour: they call at most rail stations. Every colour of the
 * ring gets a badge before any gets a second one, so the branches of one line
 * cannot push out another line.
 */
function lineProperties(lines: RankedLine[]): Omit<StopMarker, 'kind'> {
  const badges: string[] = [];
  const colors: string[] = [];
  const first: string[] = [];
  const seen = new Set<string>();
  const onlyBuses = lines.every(({ bus }) => bus);
  for (const line of lines) {
    if (seen.has(line.badge)) {
      continue;
    }
    seen.add(line.badge);
    badges.push(line.badge);
    if (
      line.color &&
      (onlyBuses || !line.bus) &&
      colors.length < MARKER_LINES_MAX &&
      !colors.includes(line.color)
    ) {
      colors.push(line.color);
      first.push(line.badge);
    }
  }
  const more = badges.length - MARKER_LINES_MAX;
  let texts = badges;
  if (more > 0) {
    let spare = MARKER_LINES_MAX - first.length;
    texts = badges.filter((text) => first.includes(text) || spare-- > 0);
    texts.push(`+${more}`);
  }
  const ring = colors.length ? { ring: colors.join('-') } : {};
  return { ...ring, badges: texts.join('|') };
}

/**
 * The marker of every row of `stops`. `linesAt` gives the ids in `lines` that
 * stop at a stop_id; a station also gets those of everything inside it.
 */
export function stopMarkers(
  stops: StopColumns,
  lines: Iterable<readonly [string, StopLine]>,
  linesAt: (stopId: string) => Iterable<string> | undefined
): StopMarker[] {
  const { ids, types, parents } = stops;
  const keys = new StopMarkerKeys(lines);
  const row = new Map<string, number>();
  for (let i = 0; i < ids.length; i++) {
    row.set(ids[i], i);
  }
  const collected = new Map<number, Set<string>>();
  for (let i = 0; i < ids.length; i++) {
    if (!parents[i] || types[i] === 1) {
      continue;
    }
    const own = linesAt(ids[i]);
    if (!own) {
      continue;
    }
    let at: number | undefined = i;
    for (let hop = 0; at !== undefined && hop < MAX_PARENT_HOPS; hop++) {
      at = row.get(parents[at]);
      if (at !== undefined && types[at] === 1) {
        let all = collected.get(at);
        if (!all) {
          collected.set(at, (all = new Set(linesAt(ids[at]))));
        }
        for (const id of own) {
          all.add(id);
        }
        break;
      }
    }
  }
  const out = new Array<StopMarker>(ids.length);
  for (let i = 0; i < ids.length; i++) {
    out[i] = keys.marker(
      types[i],
      Boolean(parents[i]),
      collected.get(i) ?? linesAt(ids[i])
    );
  }
  return out;
}

/**
 * What a stop is called in a drawing, on the map as in the station's layers, as
 * the feed has it: the platform of a station by its `platform_code`, all else by
 * its `stop_name`. None for the inside of a station that is named as the station
 * is, whose own label says it already.
 */
export function stopLabel(
  stop: { type: number; name?: string; platform_code?: string },
  station: { name?: string } | null
): string | undefined {
  const code = station && stop.type === 0 ? stop.platform_code?.trim() : '';
  const name = stop.name?.trim();
  const repeats = station && stop.type !== 1 && name === station.name?.trim();
  return code || (!repeats && name) || undefined;
}

/** The `name` property of every row, see `stopLabel`. */
export function stopNames(
  { ids, types, parents }: StopColumns,
  names: ArrayLike<string | undefined>,
  platformCodes: ArrayLike<string | undefined> = []
): Array<string | undefined> {
  const stations = new Map<string, string | undefined>();
  for (let i = 0; i < ids.length; i++) {
    if (types[i] === 1) {
      stations.set(ids[i], names[i]);
    }
  }
  return Array.from(ids, (_, i) =>
    stopLabel(
      { type: types[i], name: names[i], platform_code: platformCodes[i] },
      parents[i] ? { name: stations.get(parents[i]) } : null
    )
  );
}

/**
 * The properties a tile of zoom `z` has to carry: names and badges only from
 * the zoom that draws them, which keeps them out of the crowded tiles.
 */
export function stopTileProperties(
  properties: StopFeatureProperties,
  z: number,
  maxzoom: number
): StopFeatureProperties {
  const { stop_id, kind, ring, badges, name, unlocated } = properties;
  // MapLibre stretches the deepest tile over every zoom past it.
  const drawn = z >= maxzoom ? Infinity : z;
  const isStation =
    kind === STOP_KIND.station || kind === STOP_KIND.interchange;
  const nameFrom = isStation
    ? STATION_NAME_ZOOM
    : kind === STOP_KIND.stop
      ? STOP_NAME_ZOOM
      : ENTRANCE_NAME_ZOOM;
  const badgesFrom = isStation ? STATION_BADGES_ZOOM : STOP_NAME_ZOOM;
  const out: {
    -readonly [K in keyof StopFeatureProperties]: StopFeatureProperties[K];
  } = { stop_id, kind };
  if (ring) {
    out.ring = ring;
  }
  if (badges && drawn >= badgesFrom) {
    out.badges = badges;
  }
  if (name && drawn >= nameFrom) {
    out.name = name;
  }
  if (unlocated) {
    out.unlocated = true;
  }
  return out;
}
