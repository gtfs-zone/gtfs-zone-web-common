/**
 * What a part of a drawing stands for: the same for its line, its icon and its
 * arrow, whether they are elements (the graph) or painted (the layers).
 */

import { escapeHtml } from '../../util/escape-html';
import type { StationTarget } from './station-views';

/** `stack` is the number at a place, `mark` a part of the host's overlay. */
const KINDS = [
  'node',
  'pathway',
  'stack',
  'mark',
  'level',
  'box',
  'shape',
] as const;

export interface Thing {
  /** Null for a part that only has a tip. */
  kind: (typeof KINDS)[number] | null;
  id: string;
  /** Every row that a click on it can mean, as on the map. */
  targets: readonly StationTarget[];
  /** Shown beside the pointer, line by line. */
  tip: string;
}

export const thing = (
  kind: Thing['kind'],
  id: string,
  tip: ReadonlyArray<string | null | undefined> = [],
  targets: readonly StationTarget[] = []
): Thing => ({ kind, id, targets, tip: tip.filter(Boolean).join('\n') });

/** Names what a thing is, the same in the next drawing. */
export const keyOf = ({ kind, id }: Thing): string => `${kind} ${id}`;

const isRow = (a: StationTarget, b: StationTarget): boolean =>
  a.table === b.table && a.key === b.key && !a.removed && !b.removed;

const sharesRow = (a: Thing, b: Thing): boolean =>
  a.targets.some((one) => b.targets.some((other) => isRow(one, other)));

/**
 * Whether two parts belong to one thing. The line of the graph can stand for
 * more pathways than one of its icons.
 */
export const isSame = (a: Thing, b: Thing): boolean =>
  a.kind === 'pathway' && b.kind === 'pathway'
    ? sharesRow(a, b)
    : keyOf(a) === keyOf(b);

/** Whether two parts mean the same rows, or neither anything. */
export const isAlike = (a: Thing | null, b: Thing | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    keyOf(a) === keyOf(b) &&
    JSON.stringify(a.targets) === JSON.stringify(b.targets));

/** Whether a stop or a pathway lights up while something is pointed at. */
export const isLitBy = (part: Thing, pointedAt: Thing): boolean =>
  part.kind === 'node'
    ? pointedAt.targets.some((target) =>
        isRow(target, { table: 'stops', key: part.id })
      )
    : isSame(part, pointedAt) ||
      (part.kind === 'pathway' && sharesRow(part, pointedAt));

/** Makes an element stand for a thing. */
export function thingAttributes({ kind, id, targets, tip }: Thing): string {
  return [
    kind && `data-${kind}="${escapeHtml(id)}"`,
    targets.length > 0 &&
      `data-targets="${escapeHtml(JSON.stringify(targets))}"`,
    tip && `data-tip="${escapeHtml(tip)}"`,
  ]
    .filter(Boolean)
    .join(' ');
}

const THINGS = [...KINDS, 'tip'].map((name) => `[data-${name}]`).join();

/** The element around this one that stands for a thing. */
export const thingElement = (element: Element): SVGElement | null =>
  element.closest<SVGElement>(THINGS);

const known = new WeakMap<Element, Thing>();

/** What an element of `thingElement` stands for, always the same object. */
export function thingOf(element: SVGElement): Thing {
  let own = known.get(element);
  if (!own) {
    const { dataset } = element;
    const kind = KINDS.find((each) => dataset[each] !== undefined) ?? null;
    own = {
      kind,
      id: kind ? dataset[kind]! : '',
      targets: JSON.parse(dataset.targets ?? '[]') as StationTarget[],
      tip: dataset.tip ?? '',
    };
    known.set(element, own);
  }
  return own;
}
