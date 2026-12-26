/**
 * The views of an open station over an app's map: the switch between Map, Layers
 * and Graph, and the drawing that covers the map in the latter two. A click in a
 * drawing comes out as the rows that the same click on the map gives. The host
 * has the open object, the URL and the rows.
 */

import { t } from '../../i18n/messages';
import { escapeHtml } from '../../util/escape-html';
import { DiagramView, type DiagramContent } from './diagram-view';
import type { StationFocus } from './spotlight';
import { diagramName } from './station-labels';
import {
  targetsOfFocus,
  VIEW_KINDS,
  type StationObject,
  type ViewKind,
} from './station-views';

/** Pixels that the search box and the switch cover at the top. */
const TOP = 116;

/** How long a click on empty space waits for a second one, which zooms. */
const DOUBLE_CLICK_MS = 300;

export interface StationPaneOptions {
  /** The ids of what goes with the map alone and hides with it. */
  mapOnly: readonly string[];
  /** The reader used the switch. */
  onPick: (kind: ViewKind) => void;
  /** Do what a click on the map does that means one of these rows. */
  onOpen: (targets: StationObject[]) => void;
  /** A click on empty space, which is one step up. */
  onEmpty: () => void;
  /** What the pointer is on; empty once it is nothing. */
  onHover?: (targets: StationObject[]) => void;
  /** For a host with pages of levels, which are only looked at without it. */
  onLevel?: (level_id: string) => void;
  /** For a host that shows OSM shapes. */
  onShape?: (shape_id: string) => void;
  /** Asked on each press: true for one that only closes something open. */
  isDismissal?: () => boolean;
}

export interface StationPaneContent extends Omit<DiagramContent, 'kind'> {
  /** The open station; null hides the switch, and shows the map. */
  station_id: string | null;
  kind: ViewKind;
}

function mount(map: HTMLElement) {
  map.insertAdjacentHTML(
    'afterend',
    `<div id="station-diagram" class="absolute inset-0 z-10 hidden flex-col bg-base-200"></div>
    <div id="station-views" class="pointer-events-none absolute left-2 top-[4.25rem] z-30 flex flex-wrap gap-2 *:pointer-events-auto">
      <div role="group" aria-label="${escapeHtml(t('diagram.views'))}" class="join hidden shadow-lg">${VIEW_KINDS.map(
        (kind) =>
          `<button type="button" class="btn btn-sm join-item" data-view-kind="${kind}">${escapeHtml(kind === 'map' ? t('diagram.map') : diagramName(kind))}</button>`
      ).join('')}</div>
    </div>`
  );
  const bar = document.getElementById('station-views')!;
  return {
    root: document.getElementById('station-diagram')!,
    bar,
    tabs: bar.querySelector<HTMLElement>('[role="group"]')!,
  };
}

export class StationPane {
  /** Beside the switch, where a host can put more of its own. */
  readonly bar: HTMLElement;

  private readonly tabs: HTMLElement;
  private readonly diagram: DiagramView;
  private station_id: string | null = null;
  /** The last input was a press. */
  private press: { isDismissal: boolean; isSecond: boolean } | null = null;
  private emptyClick = 0;

  constructor(
    private readonly map: HTMLElement,
    private readonly options: StationPaneOptions
  ) {
    const { root, bar, tabs } = mount(map);
    this.bar = bar;
    this.tabs = tabs;
    this.diagram = new DiagramView(root, {
      top: TOP,
      // As on the map, which has none.
      hasTips: false,
      onSelect: (focus, pathway_ids) => this.select(focus, pathway_ids),
      onSelectLevel: options.onLevel,
      onHover: (focus, pathway_ids) =>
        options.onHover?.(this.targets(focus, pathway_ids)),
    });
    // On press and not on click, by when the browser has closed an editor.
    root.addEventListener(
      'pointerdown',
      () => {
        this.press = {
          isDismissal: options.isDismissal?.() ?? false,
          isSecond: this.emptyClick !== 0,
        };
        this.cancelEmptyClick();
      },
      { capture: true }
    );
    root.addEventListener('keydown', () => (this.press = null), {
      capture: true,
    });
    tabs.addEventListener('click', ({ target }) => {
      const chosen = (target as Element).closest<HTMLElement>(
        '[data-view-kind]'
      )?.dataset.viewKind;
      const kind = VIEW_KINDS.find((each) => each === chosen);
      if (kind) {
        options.onPick(kind);
      }
    });
  }

  /** Returns whether this uncovered the map. */
  show({ station_id, kind, ...content }: StationPaneContent): boolean {
    this.station_id = station_id;
    const isMap = kind === 'map' || station_id === null;
    const wasCovered = this.map.classList.contains('invisible');
    // Keeps its size while it is covered, so that it can follow the focus.
    this.map.classList.toggle('invisible', !isMap);
    for (const id of this.options.mapOnly) {
      document.getElementById(id)?.classList.toggle('hidden', !isMap);
    }
    this.tabs.classList.toggle('hidden', station_id === null);
    for (const tab of this.tabs.querySelectorAll<HTMLElement>(
      '[data-view-kind]'
    )) {
      const isActive = tab.dataset.viewKind === kind;
      tab.classList.toggle('btn-primary', isActive);
      tab.setAttribute('aria-pressed', String(isActive));
    }
    this.diagram.show({ ...content, kind: isMap ? null : kind });
    return isMap && wasCovered;
  }

  /** Mark in the drawing what is pointed at elsewhere; null ends it. */
  setHovered(object: StationFocus | null): void {
    this.diagram.setHovered(object);
  }

  /** Height of the pane that the phone's bottom sheet covers. */
  setBottomPadding(pixels: number): void {
    this.diagram.setBottomPadding(pixels);
  }

  /** What was open is no longer: a click that waits would go up from the next. */
  cancelEmptyClick(): void {
    window.clearTimeout(this.emptyClick);
    this.emptyClick = 0;
  }

  private targets(
    focus: StationFocus | null,
    pathway_ids: readonly string[]
  ): StationObject[] {
    return focus && this.station_id !== null
      ? targetsOfFocus(focus, pathway_ids, this.station_id)
      : [];
  }

  private select(focus: StationFocus | null, pathway_ids: string[]): void {
    const { press, options } = this;
    this.press = null;
    if (press?.isDismissal) {
      console.log('[StationPane] click swallowed, it closed something');
      return;
    }
    const targets = this.targets(focus, pathway_ids);
    if (targets.length > 0) {
      options.onOpen(targets);
    } else if (focus?.type === 'shape') {
      options.onShape?.(focus.id);
    } else if (press && !press.isSecond) {
      this.emptyClick = window.setTimeout(() => {
        this.emptyClick = 0;
        options.onEmpty();
      }, DOUBLE_CLICK_MS);
    }
  }
}
