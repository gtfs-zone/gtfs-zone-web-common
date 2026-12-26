/**
 * What a part of a drawing stands for: the same for its line, its icon and its
 * arrow, whether they are elements (the graph) or painted (the layers).
 */

import { escapeHtml } from '../../util/escape-html';

const KINDS = ['node', 'pathway', 'level', 'box', 'shape'] as const;

export interface Thing {
  /** Null for a part that only has a tip. */
  kind: (typeof KINDS)[number] | null;
  id: string;
  /** For a pathway every row that the line or the icon stands for, sorted. */
  pathway_ids: readonly string[];
  /** Shown beside the pointer, line by line. */
  tip: string;
}

export const thing = (
  kind: Thing['kind'],
  id: string,
  tip: ReadonlyArray<string | null | undefined> = [],
  pathway_ids: readonly string[] = []
): Thing => ({ kind, id, pathway_ids, tip: tip.filter(Boolean).join('\n') });

/** Names what a thing is, the same in the next drawing. */
export const keyOf = ({ kind, id }: Thing): string => `${kind} ${id}`;

/**
 * Whether two parts belong to one thing. The line of the graph can stand for
 * more pathways than one of its icons.
 */
export const isSame = (a: Thing, b: Thing): boolean =>
  a.kind === 'pathway' && b.kind === 'pathway'
    ? a.pathway_ids.some((id) => b.pathway_ids.includes(id))
    : keyOf(a) === keyOf(b);

/** Makes an element stand for a thing. */
export function thingAttributes({ kind, id, pathway_ids, tip }: Thing): string {
  return [
    kind && `data-${kind}="${escapeHtml(id)}"`,
    kind === 'pathway' &&
      `data-pathways="${escapeHtml(JSON.stringify(pathway_ids))}"`,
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
      pathway_ids: JSON.parse(dataset.pathways ?? '[]') as string[],
      tip: dataset.tip ?? '',
    };
    known.set(element, own);
  }
  return own;
}
