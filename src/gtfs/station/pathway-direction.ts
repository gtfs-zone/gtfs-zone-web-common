/**
 * Which way a pathway goes, as its page shows it: an arrow between its two ends,
 * the words below, and a switch between the two rows of one that has a row for
 * each direction. Words and markup only, no DOM.
 */

import { t } from '../../i18n/messages';
import { escapeHtml } from '../../util/escape-html';
import { oppositePathway, type ConnectedRow } from '../pathway-connections';

const ARROWS = {
  one: 'M2 8H24M18 2.5 24 8 18 13.5',
  two: 'M4 5H23M18.5 1 23 5M22 11.5H3M7.5 15.5 3 11.5',
};

export interface PathwayDirection<T> {
  isTwoWay: boolean;
  /**
   * The rows of a pathway that has one for each direction, else none. In the
   * same order from either row, so that the switch holds still when used.
   */
  rows: T[];
}

export function pathwayDirection<T extends ConnectedRow>(
  rows: readonly T[],
  pathway: T
): PathwayDirection<T> {
  const opposite = oppositePathway(rows, String(pathway.pathway_id));
  if (!opposite) {
    return { isTwoWay: String(pathway.is_bidirectional) === '1', rows: [] };
  }
  return {
    isTwoWay: true,
    rows: [pathway, opposite].sort((a, b) =>
      String(a.pathway_id) < String(b.pathway_id) ? -1 : 1
    ),
  };
}

/** Between the two ends. What it says is in `directionText`. */
export const directionArrow = (isTwoWay: boolean): string =>
  `<svg class="shrink-0" width="26" height="16" viewBox="0 0 26 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${isTwoWay ? ARROWS.two : ARROWS.one}"/></svg>`;

export function directionText({
  isTwoWay,
  rows,
}: PathwayDirection<unknown>): string {
  if (rows.length) {
    return t('pathwayDirection.twoWayRows');
  }
  return isTwoWay ? t('pathwayDirection.twoWay') : t('pathwayDirection.oneWay');
}

export interface DirectionChoice {
  pathway_id: string;
  /** What the end of the row is called. */
  to: string;
  /** Attributes by which the host's click handling finds the button. */
  attributes: string;
}

/** Opens the row of either direction. */
export const directionSwitch = (
  choices: readonly DirectionChoice[],
  open: string
): string =>
  `<div class="join w-full" role="group" aria-label="${escapeHtml(t('pathwayDirection.name'))}">${choices
    .map(({ pathway_id, to, attributes }) => {
      const isOpen = pathway_id === open;
      return `<button type="button" class="btn btn-sm join-item h-auto min-h-8 min-w-0 flex-1 py-1 font-normal ${isOpen ? 'btn-primary' : ''}" aria-pressed="${isOpen}" ${isOpen ? '' : attributes}><span class="line-clamp-2 break-words">${escapeHtml(t('pathwayDirection.to', { stop: to }))}</span></button>`;
    })
    .join('')}</div>`;
