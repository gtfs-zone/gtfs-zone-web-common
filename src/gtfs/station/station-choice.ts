/**
 * The list "At this place", for a click that means several stops or pathways of
 * a station. `map/station-click.ts` and `targetsOfFocus` say which.
 */

import { t } from '../../i18n/messages';
import { pathwayIcon } from '../../marks/svg';
import { stopTypeLabel } from '../../ui/breadcrumb-trail';
import {
  showOptionPickerModal,
  type OptionPickerItem,
} from '../../ui/option-picker';
import {
  pathwayConnections,
  type ConnectedRow,
  type PathwayConnection,
} from '../pathway-connections';
import { stopRowIcon } from '../stop-mark';
import { modeName } from './station-labels';
import type { StationTarget } from './station-views';

/** A longer list gets group headings and a search box. */
const SHORT_LIST = 8;
/** station, platform, entrance, generic node, boarding area */
const LOCATION_TYPE_ORDER = [1, 0, 2, 3, 4];

const byName = new Intl.Collator(undefined, { numeric: true });

type Row = Readonly<Record<string, string>>;

/** What the list shows of the targets, looked up by the host. */
export interface ChoiceLookup<T extends StationTarget> {
  row: (target: T) => Row | null;
  stop: (stop_id: string) => Row | null;
  levelName: (level_id: string) => string;
  /** Markup after the icon of a target, empty without any. */
  mark?: (target: T) => string;
}

const typeOf = (row: Row): number => parseInt(row.location_type, 10) || 0;
const modeOf = (row: Row): number => parseInt(row.pathway_mode, 10) || 1;

const stopKind = (row: Row): string =>
  typeOf(row) === 0 && row.parent_station
    ? t('diagram.platform')
    : stopTypeLabel(typeOf(row));

/** Where a pathway goes, by stop ids where the names say nothing. */
function pathwayEnds<T extends StationTarget>(
  row: Row,
  isTwoWay: boolean,
  lookup: ChoiceLookup<T>
) {
  const ends = [row.from_stop_id, row.to_stop_id].map((id) => ({
    id,
    stop: lookup.stop(id),
  }));
  const [from, to] = ends.map(({ id, stop }) => stop?.stop_name || id);
  const levels = new Set(
    ends.map(({ stop }) => lookup.levelName(stop?.level_id ?? ''))
  );
  levels.delete('');
  const arrow = isTwoWay ? ' \u2194 ' : ' \u2192 ';
  return {
    label:
      from === to
        ? ends.map(({ id }) => id).join(arrow)
        : [from, to].join(arrow),
    levels: [...levels].join(arrow),
  };
}

/** Whether a pathway starts and ends at one place, where each row counts. */
function isOnSpot<T extends StationTarget>(
  { from_stop_id, to_stop_id }: Row,
  { stop }: ChoiceLookup<T>
): boolean {
  const [from, to] = [from_stop_id, to_stop_id].map((id) => {
    const { stop_lat = '', stop_lon = '' } = stop(id) ?? {};
    return stop_lat !== '' && stop_lon !== ''
      ? [Number(stop_lat), Number(stop_lon)].join()
      : id;
  });
  return from === to;
}

/**
 * The picker's options; each `value` is the index of its target. The two rows of
 * one connection are one option, which stands for the row that has a mark or
 * else the first: its page links to the other. At one place they are two, as the
 * number in their icon says.
 */
export function choiceOptions<T extends StationTarget>(
  targets: readonly T[],
  lookup: ChoiceLookup<T>
): OptionPickerItem[] {
  const markOf = (target: T) => lookup.mark?.(target) ?? '';
  const found = targets.map((target, index) => ({
    target,
    index,
    row: lookup.row(target) ?? ({} as Row),
  }));
  type Found = (typeof found)[number];
  const waysOf = <R extends ConnectedRow & { item: Found }>(rows: R[]) => {
    const [own, others] = [true, false].map((onSpot) =>
      rows.filter(({ item }) => isOnSpot(item.row, lookup) === onSpot)
    );
    return [
      ...own.map((row): PathwayConnection<R> => ({ row, back: null })),
      ...pathwayConnections(others),
    ];
  };
  const ways = [false, true].flatMap((removed) =>
    waysOf(
      found
        .filter(({ target }) => target.table === 'pathways')
        .filter(({ target }) => !!target.removed === removed)
        .map((item) => ({ ...item.row, pathway_id: item.target.key, item }))
    ).map(({ row, back }) => {
      const items = back ? [row.item, back.item] : [row.item];
      const marked = items.filter(({ target }) => markOf(target));
      const item = marked.length === 1 ? marked[0] : row.item;
      const isTwoWay = !!back || item.row.is_bidirectional === '1';
      return {
        ...item,
        ids: items.map(({ target }) => target.key).join(', '),
        ends: pathwayEnds(item.row, isTwoWay, lookup),
      };
    })
  );
  const stopItems = found.filter(({ target }) => target.table === 'stops');
  const isLong = stopItems.length + ways.length > SHORT_LIST;

  const option = (
    { target, index }: (typeof found)[number],
    kind: string,
    icon: string,
    primary: string,
    details: string[]
  ): OptionPickerItem => ({
    value: String(index),
    primary,
    wrap: true,
    ...(isLong ? { group: kind } : { secondary: kind }),
    icon: icon + markOf(target),
    detail: details.filter(Boolean).join(' \u00b7 '),
  });

  const stops = stopItems
    .sort(
      (a, b) =>
        LOCATION_TYPE_ORDER.indexOf(typeOf(a.row)) -
          LOCATION_TYPE_ORDER.indexOf(typeOf(b.row)) ||
        byName.compare(a.row.stop_name ?? '', b.row.stop_name ?? '') ||
        byName.compare(a.target.key, b.target.key)
    )
    .map((item) => {
      const { row, target } = item;
      const name = row.stop_name || target.key;
      const about = [row.platform_code, row.stop_desc]
        .filter((text) => text && text !== name)
        .slice(0, 1);
      return option(item, stopKind(row), stopRowIcon(row), name, [
        target.key,
        lookup.levelName(row.level_id ?? ''),
        ...about,
      ]);
    });

  const pathways = ways
    .sort(
      (a, b) =>
        modeOf(a.row) - modeOf(b.row) ||
        byName.compare(a.ends.label, b.ends.label) ||
        byName.compare(a.target.key, b.target.key)
    )
    .map((item) =>
      option(
        item,
        modeName(String(modeOf(item.row))),
        pathwayIcon(modeOf(item.row)),
        item.ends.label,
        [item.ids, item.ends.levels]
      )
    );
  return [...stops, ...pathways];
}

/** Ask which of several targets is meant; null when the reader cancels. */
export async function chooseTarget<T extends StationTarget>(
  targets: readonly T[],
  lookup: ChoiceLookup<T>
): Promise<T | null> {
  if (targets.length <= 1) {
    return targets[0] ?? null;
  }
  const options = choiceOptions(targets, lookup);
  if (options.length === 1) {
    return targets[Number(options[0].value)];
  }
  console.log(`[StationChoice] ${options.length} things at one place`);
  const picked = await showOptionPickerModal({
    title: t('diagram.atPlace', { count: options.length }),
    options,
    searchable: options.length > SHORT_LIST,
  });
  return picked === null ? null : targets[Number(picked)];
}
