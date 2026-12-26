/** What each mark of a diagram means, for what this station has and no more. */

import {
  PATHWAY_CATEGORY_ORDER,
  modesInCategory,
} from '../../map/pathway-style';
import { stopTypeLabel } from '../../ui/breadcrumb-trail';
import { escapeHtml } from '../../util/escape-html';
import type { DiagramKind, StationLayout } from './diagram-layout';
import {
  locationType,
  modeIcon,
  pathwayLine,
  type Palette,
} from './diagram-svg';
import { stopIcon } from '../../marks/svg';
import { t } from '../../i18n/messages';
import { modeName } from './station-labels';
import { shapeLegendItems } from './shape-look';
import type { ShapeKind } from './station-shapes';

export interface LegendEntries {
  /** The `location_type`s of the nodes. */
  types: number[];
  estimated: boolean;
  /** The `pathway_mode`s of the lines. */
  modes: string[];
}

const TYPE_ORDER = [2, 0, 4, 3, 1];
const MODE_ORDER = PATHWAY_CATEGORY_ORDER.flatMap(modesInCategory).map(String);

function inOrder<T>(values: Iterable<T>, order: readonly T[]): T[] {
  const place = (value: T) => {
    const at = order.indexOf(value);
    return at < 0 ? order.length : at;
  };
  return [...new Set(values)].sort((a, b) => place(a) - place(b));
}

export function legendEntries(
  { nodes, links }: Pick<StationLayout, 'nodes' | 'links'>,
  kind: DiagramKind
): LegendEntries {
  const all = [...nodes.values()];
  return {
    types: inOrder(all.map(locationType), TYPE_ORDER),
    // Only the layers show where a node is.
    estimated: kind === 'layers' && all.some(({ estimated }) => estimated),
    modes: inOrder(
      links.map(({ mode }) => mode),
      MODE_ORDER
    ),
  };
}

export function legendMarkup(
  { types, estimated, modes }: LegendEntries,
  palette: Palette,
  shapes: readonly ShapeKind[] = []
): string {
  const item = (sample: string, text: string) =>
    `<li class="flex items-center gap-1.5">${sample}${escapeHtml(text)}</li>`;
  const nodes = types.map((type) =>
    item(
      stopIcon(type),
      type === 0 ? t('diagram.platform') : stopTypeLabel(type)
    )
  );
  if (estimated) {
    nodes.push(item(stopIcon(3, { located: false }), t('diagram.estimated')));
  }
  const lines = modes.map((mode) =>
    item(
      `<svg class="h-5 w-10 shrink-0" viewBox="-20 -10 40 20" aria-hidden="true">${pathwayLine(mode, 'd="M-20 0H20"', false, palette)}${modeIcon(mode)}</svg>`,
      modeName(mode)
    )
  );
  return [nodes, lines, shapeLegendItems(shapes)]
    .filter((items) => items.length)
    .map(
      (items) =>
        `<ul class="flex flex-wrap gap-x-4 gap-y-1">${items.join('')}</ul>`
    )
    .join('');
}
