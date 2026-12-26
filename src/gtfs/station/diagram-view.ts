/**
 * A pane that draws a station as layers or as a graph, and turns clicks into
 * the thing that was clicked. The host has the rows and the focus and gives them
 * to `show`; the pane holds how the drawing is looked at (zoom, orbit, gap, boxes
 * that are opened) and never what is selected. Its styles are in
 * `diagram-view.css`, which the app imports.
 */

import { escapeHtml } from '../../util/escape-html';
import {
  farthestFirst,
  orbitBy,
  type Frame,
  type Orbit,
  type Spot,
} from './diagram-camera';
import { Gestures, type Steered } from './diagram-gestures';
import { graphScene, keptBoxes } from './diagram-graph';
import { layersScene } from './diagram-layers';
import {
  layoutStation,
  type DiagramKind,
  type Point,
  type StationLayout,
} from './diagram-layout';
import { legendEntries, legendMarkup } from './diagram-legend';
import {
  heldGraphLook,
  heldLook,
  insideLook,
  isInView,
  startLook,
  turnedLook,
  wholeLook,
  zoomedLook,
  zoomRange,
  type Look,
  type Pane,
} from './diagram-look';
import { pivotAt, pivotInSight } from './diagram-pivot';
import { placeAt } from './diagram-place';
import { orbitMark, type Palette, type Scene } from './diagram-svg';
import { STEPS, ZoomMotion } from './diagram-zoom';
import { t } from '../../i18n/messages';
import { shapesOnPlates, type PlateShapes } from './plate-shapes';
import { OSM_CREDIT } from './shape-look';
import { stopsWithin } from './shape-relations';
import { focusedShape, sameFocus, type StationFocus } from './spotlight';
import { buildGraph, type StationGraph } from './station-graph';
import { diagramName } from './station-labels';
import type { LevelRow, Place, StationRows } from './station-rows';
import type { ShapeKind, StationShapes } from './station-shapes';

export interface DiagramOptions {
  /**
   * What was clicked, the station for its own node; null for empty space. For a
   * pathway `pathway_ids` has the row of the focus and every other one that the
   * line or the icon stands for, sorted; else it is empty.
   */
  onSelect: (focus: StationFocus | null, pathway_ids: string[]) => void;
  /** Makes buttons of the levels, which are only looked at without it. */
  onSelectLevel?: (level_id: string) => void;
  /** What is pointed at, as `onSelect`; null once it is nothing. */
  onHover?: (focus: StationFocus | null, pathway_ids: string[]) => void;
  /**
   * False for no tooltips, for a host whose map has none. Those of OSM shapes,
   * which have no names in the drawing, stay.
   */
  hasTips?: boolean;
  /** Pixels at the top of the pane that the host's own controls cover. */
  top?: number;
}

export interface DiagramContent {
  /** Null while the pane is hidden, which still follows the station. */
  kind: DiagramKind | null;
  /**
   * Null while there is nothing to draw. Rows that changed come as another
   * object, since that is all that is compared.
   */
  rows: StationRows | null;
  /**
   * Tells the station from others: while it is the same, other rows leave the
   * camera, the opened boxes and the origin of the plan alone. The station's
   * `stop_id` unless given, which is not enough for more than one feed.
   */
  key?: string;
  focus: StationFocus;
  /**
   * The colours of the lines at the station, `#rrggbb` as in the `ring` of its
   * marker on the map; ink without any.
   */
  ring?: readonly string[];
  /** What OSM has there, on the feed's floors (`moveShapes`). */
  shapes?: StationShapes | null;
  /** What to say while there are no rows. */
  notice?: string;
}

interface Drawn {
  graph: StationGraph;
  /** Made once it is first drawn. */
  layout: StationLayout | null;
}

/** Theme variables, so that a change of theme needs no new drawing. */
const PALETTE: Palette = {
  surface: 'var(--color-base-100)',
  ground: 'var(--color-base-200)',
  text: 'var(--color-base-content)',
  accent: 'var(--color-primary)',
  onAccent: 'var(--color-primary-content)',
};

/** How long the view rests before labels are placed for the new zoom. */
const SETTLE_MS = 160;

/** What a press of a button turns, in radians. */
const TURN_STEP = Math.PI / 6;

const THINGS =
  '[data-node], [data-pathway], [data-level], [data-box], [data-shape]';

const button = (action: string, label: string, path: string, only = '') =>
  `<button type="button" class="btn btn-sm btn-square btn-ghost ${only}" data-act="${action}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">` +
  `<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></button>`;

function markup(): string {
  return `
    <div class="relative flex-1 min-h-0">
      <svg class="absolute inset-0 h-full w-full touch-none select-none cursor-grab active:cursor-grabbing" role="group" tabindex="0"></svg>
      <p data-part="notice" class="absolute inset-0 flex items-center justify-center p-6 text-center text-sm opacity-70 pointer-events-none"></p>
      <button type="button" data-part="orbit" data-act="reset" class="absolute bottom-1 right-1 hidden size-20 touch-none select-none rounded-full border border-base-300 bg-base-100/80 cursor-move" title="${escapeHtml(t('diagram.orbit'))}" aria-label="${escapeHtml(t('diagram.orbit'))}"><svg class="size-full" viewBox="-40 -40 80 80" aria-hidden="true"></svg></button>
      <p data-part="credit" class="absolute bottom-1 left-2 hidden rounded bg-base-100/80 px-1 text-[11px]">${OSM_CREDIT}</p>
      <p data-part="tip" class="absolute z-20 hidden w-max max-w-[min(24rem,calc(100%-1rem))] whitespace-pre-line rounded bg-neutral px-2 py-1 text-xs text-neutral-content shadow-lg wrap-anywhere pointer-events-none"></p>
    </div>
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-base-300 bg-base-100 px-3 py-1.5 text-xs">
      <div class="flex items-center">
        ${button('out', t('diagram.zoomOut'), 'M5 12h14')}
        ${button('in', t('diagram.zoomIn'), 'M12 5v14M5 12h14')}
        ${button('fit', t('diagram.fit'), 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5')}
        <span class="contents" data-only="layers">
          ${button('left', t('diagram.turnLeft'), 'M4 4v6h6M4.5 10a8 8 0 1 1-.5 5')}
          ${button('right', t('diagram.turnRight'), 'M20 4v6h-6M19.5 10a8 8 0 1 0 .5 5')}
          ${button('reset', t('diagram.reset'), 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 9v3l2 2')}
          <input type="range" class="range range-xs w-24 ml-2" min="0.4" max="2.4" step="0.1" value="1" title="${escapeHtml(t('diagram.gap'))}" aria-label="${escapeHtml(t('diagram.gap'))}" />
        </span>
      </div>
      <button type="button" class="btn btn-sm btn-ghost order-1 ml-auto md:order-2" data-act="legend" aria-controls="diagram-key">${escapeHtml(t('diagram.legend'))}</button>
      <div id="diagram-key" class="order-2 max-h-[40vh] min-w-0 basis-full space-y-1.5 overflow-y-auto pb-1 md:order-1 md:flex-1 md:basis-0">
        <div data-part="legend" class="space-y-1"></div>
      </div>
    </div>`;
}

export class DiagramView {
  private readonly svg: SVGSVGElement;
  private readonly notice: HTMLElement;
  private readonly orbitControl: HTMLElement;
  private readonly legend: HTMLElement;
  private readonly credit: HTMLElement;
  private readonly tip: HTMLElement;
  private readonly slider: HTMLInputElement;
  private kind: DiagramKind | null = null;
  private key: string | null = null;
  private rows: StationRows | null = null;
  private drawn: Drawn | null = null;
  private readonly known = new WeakMap<StationRows, Drawn>();
  /** Where the metres of the plan start, for as long as the station stays. */
  private origin: Place | null = null;
  private readonly onPlates = new WeakMap<
    StationLayout,
    WeakMap<StationShapes, PlateShapes>
  >();
  private shapes: StationShapes | null = null;
  private stationFocus: StationFocus = { type: 'station' };
  private scene: Scene | null = null;
  /** Null for the side that shows most, which depends on the pane. */
  private orbit: Orbit | null = null;
  /** What the elements of the drawing that move are, by their mover. */
  private moving: Array<[element: Element, attribute: string][]> = [];
  private gaps: Array<{
    element: Element;
    children: Element[];
    order: string;
  }> = [];
  /** The orbit and the zoom that the elements stand for. */
  private posed = '';
  /** Names are at their full size at zoom 1. */
  private look: Look = { zoom: 1, x: 0, y: 0 };
  /**
   * Until the reader pans, zooms or drags it round, turning it by a button or
   * a key keeps the station in sight.
   */
  private isWhole = false;
  /** Boxes of the graph that name every node. */
  private expanded = new Set<string>();
  /** What the tip is about. */
  private tipped: SVGElement | null = null;
  /** The OSM shape that is pointed at, which can be more than one element. */
  private hovered: string | null = null;
  /** What `onHover` was last told, by `keyOf`. */
  private pointedAt: string | null = null;
  /** What the host says is pointed at. */
  private marked: StationFocus | null = null;
  private ring: readonly string[] = [];
  private readonly gestures: Gestures;
  private readonly motion = new ZoomMotion(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  /** What the station turns around until the reader looks elsewhere. */
  private pivot: Spot | null = null;
  /** Whether the pane had a size when the drawing was first shown. */
  private started = false;
  private settling = 0;
  private frame = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly options: DiagramOptions
  ) {
    root.classList.add('station-diagram');
    root.innerHTML = markup();
    this.svg = root.querySelector<SVGSVGElement>('svg[role="group"]')!;
    this.notice = root.querySelector<HTMLElement>('[data-part="notice"]')!;
    this.orbitControl = root.querySelector<HTMLElement>('[data-part="orbit"]')!;
    this.legend = root.querySelector<HTMLElement>('[data-part="legend"]')!;
    this.credit = root.querySelector<HTMLElement>('[data-part="credit"]')!;
    this.tip = root.querySelector<HTMLElement>('[data-part="tip"]')!;
    this.slider = root.querySelector<HTMLInputElement>('input[type="range"]')!;
    this.slider.addEventListener('input', () => {
      this.pivot = null;
      this.draw();
      this.keepInside();
    });
    root.addEventListener('click', (event) => this.onClick(event));
    this.svg.addEventListener('keydown', (event) => {
      const isKey = event.key === 'Enter' || event.key === ' ';
      if (isKey && event.target !== this.svg) {
        event.preventDefault();
        this.choose(event.target as Element);
      }
    });
    this.gestures = new Gestures(this.svg, this.orbitControl, this.steered());
    this.listenToTips();
    this.setKey(window.matchMedia('(min-width: 768px)').matches);
    this.setBottomPadding(0);
    new ResizeObserver(() => {
      this.pivot = null;
      this.draw();
      if (!this.started || this.isFocusOutside()) {
        this.start();
      } else {
        this.keepInside();
      }
    }).observe(this.svg);
  }

  show({
    kind,
    rows,
    key = rows?.station.stop_id,
    focus,
    ring = [],
    shapes = null,
    notice = '',
  }: DiagramContent): void {
    const stationKey = rows ? (key ?? '') : null;
    const isOther = stationKey !== this.key;
    const isNew = isOther || kind !== this.kind;
    const isEdited = !isOther && rows !== this.rows;
    const isMoved = !sameFocus(focus, this.stationFocus);
    const isShifted =
      kind === 'layers' &&
      !isNew &&
      !isMoved &&
      shapes !== null &&
      this.shapes !== null &&
      shapes.floors !== this.shapes.floors;
    const before = !isNew && (isEdited || isShifted) ? this.scene : null;
    this.pivot = null;
    if (isNew) {
      this.motion.stop();
      this.look = { zoom: 1, x: 0, y: 0 };
    }
    if (isOther) {
      this.orbit = null;
      this.origin = null;
      this.expanded.clear();
    }
    if (isEdited) {
      // The side that shows most can be another one with other rows.
      this.orbit ??= before?.pose?.rest ?? null;
    }
    const opened = isEdited && this.expanded.size ? this.layout() : null;
    if (rows !== this.rows) {
      this.drawn = rows && this.drawnFrom(rows);
    }
    this.kind = kind;
    this.key = stationKey;
    this.rows = rows;
    this.shapes = shapes;
    this.stationFocus = focus;
    this.ring = ring;
    const layout = opened && this.layout();
    if (layout) {
      this.expanded = keptBoxes(this.expanded, opened, layout);
    }
    this.notice.textContent = rows ? '' : notice;
    this.root.classList.toggle('hidden', !kind);
    this.root.classList.toggle('flex', Boolean(kind));
    for (const part of this.root.querySelectorAll<HTMLElement>('[data-only]')) {
      part.className = part.dataset.only === kind ? 'contents' : 'hidden';
    }
    this.draw();
    this.started = this.scene !== null;
    if (before && !isEdited && this.isWhole) {
      this.keepInside();
      return;
    }
    if (before && this.hold(before)) {
      // To show all of it again would move the camera with each edit.
      this.isWhole &&= !isEdited;
      if (isMoved && this.isFocusOutside()) {
        this.start();
      }
      return;
    }
    // Without a focus the boxes fold, which moves all of the graph.
    const isFolded = kind === 'graph' && isMoved && !this.scene?.focus;
    if (isNew || this.isFocusOutside() || isFolded) {
      this.start();
    }
  }

  /** Leaves what the reader looks at where it was in another drawing. */
  private hold(before: Scene): boolean {
    const { scene, look } = this;
    if (before.pose && scene?.pose) {
      const orbit = this.orbit ?? before.pose.rest;
      this.look = heldLook(before.pose, scene.pose, orbit, look, this.pane());
    } else if (before.boxes && scene?.boxes) {
      this.look = heldGraphLook(before, scene, look, this.pane());
    } else {
      return false;
    }
    this.moved();
    return true;
  }

  /**
   * Where a level of the station is under a point of the pane, in the layers;
   * null in the graph, whose places mean nothing, and as `placeAt` says.
   *
   * @param at pixels from the upper left corner of the pane
   */
  placeAt(at: Point, level: LevelRow | null): Place | null {
    const layout = this.layout();
    const { pose } = this.scene ?? {};
    const { look, orbit } = this;
    return layout && pose
      ? placeAt(at, level, { layout, pose, look, orbit })
      : null;
  }

  /**
   * Marks what is pointed at elsewhere in the app, a node or a pathway, as on
   * the map; null ends it.
   */
  setHovered(object: StationFocus | null): void {
    this.marked = object;
    this.markHovered();
  }

  /** Height of the pane that the phone's bottom sheet covers. */
  setBottomPadding(pixels: number): void {
    this.root.style.bottom = `calc(var(--dock-height, 0px) + ${pixels}px)`;
  }

  private drawnFrom(rows: StationRows): Drawn {
    let drawn = this.known.get(rows);
    // Rows that come back, as by an undo, can have been laid out elsewhere.
    if (drawn?.layout && this.origin && drawn.layout.origin !== this.origin) {
      drawn = { ...drawn, layout: null };
    }
    drawn ??= { graph: buildGraph(rows), layout: null };
    this.known.set(rows, drawn);
    return drawn;
  }

  private layout(): StationLayout | null {
    const { drawn } = this;
    if (!drawn) {
      return null;
    }
    drawn.layout ??= layoutStation(drawn.graph, this.origin);
    this.origin ??= drawn.layout.origin;
    return drawn.layout;
  }

  private plateShapes(layout: StationLayout): PlateShapes | null {
    const { shapes } = this;
    if (this.kind !== 'layers' || !shapes) {
      return null;
    }
    let known = this.onPlates.get(layout);
    if (!known) {
      this.onPlates.set(layout, (known = new WeakMap()));
    }
    let plates = known.get(shapes);
    if (!plates) {
      known.set(shapes, (plates = shapesOnPlates(layout, shapes)));
    }
    return plates;
  }

  private pane(): Pane {
    const { clientWidth: width, clientHeight: height } = this.svg;
    return { width, height, top: Math.min(this.options.top ?? 0, height / 3) };
  }

  private draw(): void {
    window.clearTimeout(this.settling);
    const tipped = this.tipped && this.elementsLike(this.tipped);
    const nth = tipped?.indexOf(this.tipped!) ?? 0;
    const pane = this.pane();
    const { width, height } = pane;
    this.orbitControl.classList.toggle(
      'hidden',
      this.kind !== 'layers' || !this.drawn
    );
    const layout = this.kind && width && height ? this.layout() : null;
    if (!this.kind || !this.drawn || !layout) {
      this.scene = null;
      this.hover(null);
      this.svg.replaceChildren();
      this.credit.classList.add('hidden');
      return;
    }
    const { graph } = this.drawn;
    if (!layout.nodes.size) {
      this.notice.textContent = t('diagram.empty');
    }
    const shapes = this.plateShapes(layout);
    const shape = focusedShape(this.stationFocus, this.shapes);
    this.scene =
      this.kind === 'layers'
        ? layersScene(graph, layout, this.stationFocus, {
            ...pane,
            palette: PALETTE,
            orbit: this.orbit,
            gap: Number(this.slider.value),
            zoom: this.look.zoom,
            shapes,
            shape,
            ring: this.ring,
            hasLevelButtons: Boolean(this.options.onSelectLevel),
          })
        : graphScene(graph, layout, this.stationFocus, {
            ...pane,
            palette: PALETTE,
            expanded: this.expanded,
            ring: this.ring,
            hasLevelButtons: Boolean(this.options.onSelectLevel),
            // It is not in the graph itself, which without a node to light
            // would only be dimmed.
            shape: shape && stopsWithin(graph, shape).length ? shape : null,
          });
    const focused = this.svg.contains(document.activeElement)
      ? keyOf(document.activeElement)
      : null;
    this.svg.innerHTML = `<g data-part="world">${this.scene.markup}</g>`;
    this.collectMoving();
    this.svg.setAttribute('aria-label', diagramName(this.kind));
    this.legend.innerHTML = legendMarkup(
      legendEntries(layout, this.kind),
      PALETTE,
      // Also of floors without a plate: moving the floors must not make the
      // legend longer, which would leave the drawing another height.
      shapes && this.shapes ? kindsWithLevels(this.shapes) : []
    );
    this.credit.classList.toggle('hidden', !shapes?.kinds.length);
    this.markHovered();
    const before = this.tipped;
    this.tipped = null;
    this.showTip((before && this.elementsLike(before)[nth]) ?? null);
    this.place();
    if (focused) {
      [...this.svg.querySelectorAll<SVGElement>('[tabindex]')]
        .find((element) => keyOf(element) === focused)
        ?.focus({ preventScroll: true });
    }
  }

  /** Finds what has to move with the orbit once, and not in each frame. */
  private collectMoving(): void {
    const { movers = [], frame } = this.scene?.pose ?? {};
    this.moving = movers.map(() => []);
    for (const element of this.svg.querySelectorAll<SVGElement>(
      '[data-mover]'
    )) {
      const mover = Number(element.dataset.mover);
      this.moving[mover].push([element, movers[mover].attribute]);
    }
    this.gaps = [...this.svg.querySelectorAll<SVGElement>('[data-gap]')].map(
      (element) => {
        const children = [...element.children];
        return { element, children, order: children.map((_, i) => i).join() };
      }
    );
    this.posed = frame ? poseKey(frame) : '';
  }

  /** The drawing from the current orbit, with the tip beside its thing. */
  private place(): void {
    this.pose();
    this.placeTip();
  }

  /** What is pinned keeps its size. */
  private pose(): void {
    const { zoom, x, y } = this.look;
    this.svg
      .querySelector('[data-part="world"]')
      ?.setAttribute('transform', `translate(${x} ${y}) scale(${zoom})`);
    this.keepNames();
    const { pose } = this.scene ?? {};
    if (!pose) {
      return;
    }
    const frame = pose.seenFrom(this.orbit ?? pose.rest, zoom);
    this.orbitControl.querySelector('svg')!.innerHTML = orbitMark(
      frame.orbit,
      PALETTE
    );
    if (this.posed === poseKey(frame)) {
      return;
    }
    this.posed = poseKey(frame);
    pose.movers.forEach((mover, i) => {
      const value = mover.at(frame);
      for (const [element, attribute] of this.moving[i]) {
        element.setAttribute(attribute, value);
      }
    });
    pose.gaps.forEach((nearness, i) => {
      const gap = this.gaps[i];
      const order = farthestFirst(nearness(frame));
      if (gap.order !== order.join()) {
        gap.order = order.join();
        gap.element.append(...order.map((child) => gap.children[child]));
      }
    });
  }

  /** The names of the levels stay in the pane, at its left edge if need be. */
  private keepNames(): void {
    const { zoom, x } = this.look;
    for (const name of this.svg.querySelectorAll<SVGElement>('[data-name-x]')) {
      const at = Number(name.dataset.nameX);
      const aside = Math.max(0, (at - x) / zoom - at);
      name.setAttribute('transform', `translate(${aside} 0)`);
      // Its line starts where the name would be.
      name.parentElement
        ?.querySelectorAll('[data-name-line]')
        .forEach((line) => line.classList.toggle('hidden', aside > 0));
    }
  }

  /** Has all of the station in sight, unless the reader chose otherwise. */
  private keepInside(): void {
    const { pose } = this.scene ?? {};
    if (pose && this.isWhole) {
      const frame = pose.seenFrom(this.orbit ?? pose.rest, 1);
      this.look = insideLook(pose.boxIn(frame), this.pane());
      this.moved();
    }
  }

  /** Turns it around the pivot, which stays where it is. */
  private turn(change: (orbit: Orbit) => Orbit): void {
    const { pose } = this.scene ?? {};
    if (!pose) {
      return;
    }
    const { look } = this;
    const before = pose.seenFrom(this.orbit ?? pose.rest, look.zoom);
    this.orbit = change(before.orbit);
    if (this.isWhole) {
      this.keepInside();
      return;
    }
    this.pivot ??= pivotInSight(pose, before, look, this.pane());
    const after = pose.seenFrom(this.orbit, look.zoom);
    this.look = turnedLook(before, after, look, this.pivot);
    this.moved();
  }

  private grab(at: Pick<DOMPoint, 'x' | 'y'> | null): void {
    const { pose } = this.scene ?? {};
    if (!pose) {
      return;
    }
    const { look } = this;
    const frame = pose.seenFrom(this.orbit ?? pose.rest, look.zoom);
    this.pivot = at
      ? pivotAt(at, pose, frame, look, this.pane())
      : pivotInSight(pose, frame, look, this.pane());
    this.isWhole = false;
  }

  private steered(): Steered {
    return {
      canTurn: () => Boolean(this.scene?.pose),
      pan: (dx, dy) => {
        this.hideTip();
        this.lookFrom({
          ...this.look,
          x: this.look.x + dx,
          y: this.look.y + dy,
        });
        this.moved();
      },
      zoomBy: (levels, around) => {
        this.motion.stop();
        this.zoomTo(this.within(this.level() + levels), around);
        this.moved();
      },
      zoomStep: (levels, by, around) => this.zoomStep(levels, by, around),
      wheel: (turn, around) => {
        if (this.scene) {
          this.motion.wheel(turn, around, performance.now());
          this.moved();
        }
      },
      grab: (at) => this.grab(at),
      turn: (change) => this.turn(change),
      release: () => {
        this.pivot = null;
      },
    };
  }

  /** As on a map: one more is twice as large. */
  private level(): number {
    return Math.log2(this.look.zoom);
  }

  /** What is already beyond the limits, by a smaller pane, may stay there. */
  private within(level: number): number {
    if (!this.scene) {
      return level;
    }
    const range = zoomRange(this.scene, this.orbit, this.pane());
    const [least, most] = range.map(Math.log2);
    const now = this.level();
    return Math.min(Math.max(most, now), Math.max(Math.min(least, now), level));
  }

  private zoomTo(level: number, around: { x: number; y: number }): void {
    this.lookFrom(zoomedLook(this.look, 2 ** level, around));
  }

  private zoomStep(
    levels: number,
    by: keyof typeof STEPS,
    around = { x: this.svg.clientWidth / 2, y: this.svg.clientHeight / 2 }
  ): void {
    if (this.scene) {
      const [now, from] = [performance.now(), this.level()];
      const to = this.within(from + levels);
      this.motion.to(from, to, around, now, STEPS[by]);
      this.moved();
    }
  }

  /** The reader chose where to look. */
  private lookFrom(look: Look): void {
    this.look = look;
    this.isWhole = false;
    if (!this.gestures.isHeld) {
      this.pivot = null;
    }
  }

  private moved(): void {
    window.cancelAnimationFrame(this.frame);
    this.frame = window.requestAnimationFrame(() => {
      const { motion } = this;
      if (motion.isBusy) {
        const before = this.level();
        const level = motion.frame(before, performance.now(), (each) =>
          this.within(each)
        );
        if (level !== before) {
          this.zoomTo(level, motion.around);
        }
      }
      this.place();
      if (motion.isBusy) {
        this.moved();
      }
    });
    window.clearTimeout(this.settling);
    if (this.kind === 'layers') {
      this.settling = window.setTimeout(() => {
        // A new drawing would take the elements from under the fingers.
        if (this.gestures.isHeld || this.motion.isBusy) {
          this.moved();
        } else {
          this.draw();
        }
      }, SETTLE_MS);
    }
  }

  private start(): void {
    this.motion.stop();
    this.pivot = null;
    if (this.scene) {
      this.started = true;
      if (this.look.zoom !== 1) {
        this.look = { zoom: 1, x: 0, y: 0 };
        this.draw();
      }
      this.look = startLook(this.scene, this.pane());
      this.isWhole = this.look.x === 0 && this.look.y === 0;
      this.place();
    }
  }

  private reset(): void {
    this.orbit = null;
    this.look = { zoom: 1, x: 0, y: 0 };
    this.draw();
    this.start();
  }

  private fit(): void {
    this.motion.stop();
    this.pivot = null;
    if (this.scene) {
      this.isWhole = true;
      if (this.scene.pose) {
        this.keepInside();
      } else {
        this.look = wholeLook(this.scene.bounds, this.pane());
        this.draw();
      }
    }
  }

  /** Lists every node of a box or folds it, the box staying where it is. */
  private toggleBox(id: string): void {
    const before = this.scene?.boxes?.get(id);
    if (!this.expanded.delete(id)) {
      this.expanded.add(id);
    }
    this.draw();
    const after = this.scene?.boxes?.get(id);
    if (before && after) {
      const { look } = this;
      look.x += (before.x - after.x) * look.zoom;
      look.y += (before.y - after.y) * look.zoom;
      this.place();
    }
  }

  private setKey(open: boolean): void {
    this.root.querySelector('#diagram-key')!.classList.toggle('hidden', !open);
    this.root
      .querySelector('[data-act="legend"]')!
      .setAttribute('aria-expanded', String(open));
  }

  /** Every element with a tip that stands for the same thing. */
  private elementsLike(element: Element): SVGElement[] {
    const key = keyOf(element);
    return key === null
      ? []
      : [...this.svg.querySelectorAll<SVGElement>('[data-tip]')].filter(
          (each) => keyOf(each) === key
        );
  }

  private hideTip(): void {
    this.tipped = null;
    this.tip.classList.add('hidden');
  }

  private showTip(target: Element | null): void {
    const about = target?.closest<SVGElement>('[data-tip]');
    const { hasTips = true } = this.options;
    const isMuted = !hasTips && !about?.closest('[data-shape]');
    if (!about || isMuted || !this.svg.contains(about)) {
      this.hideTip();
    } else if (about !== this.tipped) {
      this.tipped = about;
      this.tip.textContent = about.dataset.tip!;
      this.tip.classList.remove('hidden');
      this.placeTip();
    }
  }

  private placeTip(): void {
    const { tip, svg, tipped: about } = this;
    if (!about) {
      return;
    }
    const pane = svg.getBoundingClientRect();
    const at = about.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = tip;
    const middle = at.left + at.width / 2 - pane.left;
    const above = at.top - pane.top - h - 6;
    const left = Math.max(8, Math.min(pane.width - w - 8, middle - w / 2));
    const below = Math.min(pane.height - h - 8, at.bottom - pane.top + 6);
    tip.style.left = `${left}px`;
    tip.style.top = `${above >= 8 ? above : below}px`;
  }

  /**
   * What is meant at the pointer: a node or a pathway wins over the compass, the
   * name of a level and an OSM shape over it, unless a plate covers it too.
   */
  private under({ target, clientX, clientY }: MouseEvent): Element {
    const top = target as Element;
    const isOver = (element: Element) =>
      this.orbitControl.contains(element) ||
      element.closest('[data-shape], [data-name-x]') !== null;
    if (!isOver(top)) {
      return top;
    }
    for (const element of document.elementsFromPoint(clientX, clientY)) {
      if (element.closest('[data-node], [data-pathway]')) {
        return element;
      }
      if (!isOver(element) && element !== this.svg) {
        break;
      }
    }
    return top;
  }

  private hover(target: Element | null): void {
    const shape = target?.closest<SVGElement>('[data-shape]')?.dataset.shape;
    if (this.hovered !== (shape ?? null)) {
      this.hovered = shape ?? null;
      this.markHovered();
    }
    const thing = target && thingOf(target);
    if (this.pointedAt !== (thing && keyOf(thing))) {
      this.pointedAt = thing && keyOf(thing);
      const { focus, pathway_ids } = this.meantBy(thing);
      this.options.onHover?.(focus, pathway_ids);
    }
    this.showTip(target);
  }

  private markHovered(): void {
    for (const element of this.svg.querySelectorAll('.is-hovered')) {
      element.classList.remove('is-hovered');
    }
    if (this.hovered !== null) {
      const id = CSS.escape(this.hovered);
      for (const element of this.svg.querySelectorAll(`[data-shape="${id}"]`)) {
        element.classList.add('is-hovered');
      }
    }
    const { marked } = this;
    if (marked?.type === 'station' || marked?.type === 'node') {
      const id =
        marked.type === 'node' ? marked.id : this.drawn?.graph.station.stop_id;
      this.svg
        .querySelector(`[data-node="${CSS.escape(id ?? '')}"]`)
        ?.classList.add('is-hovered');
    } else if (marked?.type === 'pathway') {
      for (const element of this.svg.querySelectorAll('[data-pathways]')) {
        if (pathwayIdsOf(element).includes(marked.id)) {
          element.classList.add('is-hovered');
        }
      }
    }
  }

  private listenToTips(): void {
    const { svg } = this;
    const over = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' && !this.gestures.isPressed) {
        this.hover(this.under(event));
      }
    };
    svg.addEventListener('pointerover', over);
    // A node under a shape is reached without leaving the shape.
    svg.addEventListener('pointermove', over);
    svg.addEventListener('pointerleave', () => this.hover(null));
    const { orbitControl } = this;
    orbitControl.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'touch' && !this.gestures.isHeld) {
        const under = this.under(event);
        const isThing = !orbitControl.contains(under);
        orbitControl.classList.toggle('is-over-node', isThing);
        this.hover(isThing ? under : null);
      }
    });
    orbitControl.addEventListener('pointerleave', () => this.hover(null));
    svg.addEventListener('focusin', (event) => {
      const target = event.target as Element;
      if (target.matches(':focus-visible')) {
        this.showTip(target);
      }
    });
    svg.addEventListener('focusout', () => this.hideTip());
  }

  private isFocusOutside(): boolean {
    const { focus, anchor } = this.scene ?? {};
    const pane = this.pane();
    // A focus with too much around it to see at once is itself what counts.
    return (
      Boolean(focus) &&
      !isInView(focus!, this.look, pane) &&
      !(anchor && isInView(anchor, this.look, pane))
    );
  }

  private onClick(event: MouseEvent): void {
    const target = event.target as Element;
    const act = target.closest<HTMLElement>('[data-act]')?.dataset.act;
    // A click by keyboard has no detail, and is on the compass itself.
    const isOnCompass = this.orbitControl.contains(target);
    const under = isOnCompass && event.detail ? this.under(event) : target;
    if (under !== target) {
      this.choose(under, event.detail > 1);
    } else if (act) {
      this.act(act);
    } else if (this.svg.contains(target) && !this.gestures.wasDragged) {
      this.choose(this.under(event), event.detail > 1);
    }
  }

  private act(act: string): void {
    switch (act) {
      case 'in':
      case 'out':
        this.zoomStep(act === 'in' ? 1 : -1, 'button');
        break;
      case 'fit':
        this.fit();
        break;
      case 'legend':
        this.setKey(
          this.root.querySelector('#diagram-key')!.classList.contains('hidden')
        );
        break;
      case 'left':
      case 'right':
        this.turn((orbit) =>
          orbitBy(orbit, act === 'left' ? TURN_STEP : -TURN_STEP, 0)
        );
        break;
      case 'reset':
        this.reset();
        break;
    }
  }

  /** @param repeated the second click of a double click, or a later one */
  private choose(target: Element, repeated = false): void {
    const { onSelect, onSelectLevel } = this.options;
    const thing = thingOf(target);
    const { level, box } = thing?.dataset ?? {};
    if (level !== undefined) {
      onSelectLevel?.(level);
    } else if (box !== undefined) {
      this.toggleBox(box);
    } else if (thing || !repeated) {
      const { focus, pathway_ids } = this.meantBy(thing);
      onSelect(focus, pathway_ids);
    }
  }

  /** What an element of the drawing stands for, in the words of the host. */
  private meantBy(thing: SVGElement | null): {
    focus: StationFocus | null;
    pathway_ids: string[];
  } {
    const { node, pathway, shape } = thing?.dataset ?? {};
    const as = (focus: StationFocus | null) => ({ focus, pathway_ids: [] });
    if (node !== undefined) {
      const isStation = node === this.drawn?.graph.station.stop_id;
      return as(isStation ? { type: 'station' } : { type: 'node', id: node });
    }
    if (pathway !== undefined) {
      const pathway_ids = pathwayIdsOf(thing!);
      return { focus: { type: 'pathway', id: pathway }, pathway_ids };
    }
    return as(shape === undefined ? null : { type: 'shape', id: shape });
  }
}

/** The part of the drawing that an element belongs to and that means a thing. */
const thingOf = (element: Element): SVGElement | null =>
  element.closest<SVGElement>(THINGS);

const pathwayIdsOf = (element: Element): string[] =>
  JSON.parse((element as SVGElement).dataset.pathways ?? '[]') as string[];

const kindsWithLevels = ({ shapes, kinds }: StationShapes): ShapeKind[] => {
  const placed = new Set(
    shapes.flatMap(({ kind, osmLevels }) => (osmLevels.length ? [kind] : []))
  );
  return kinds.filter((kind) => placed.has(kind));
};

/** Names what an element stands for, the same in the next drawing. */
function keyOf(element: Element | null): string | null {
  const { node, pathway, level, box, shape } =
    (element as SVGElement | null)?.dataset ?? {};
  const [kind, id] = Object.entries({ node, pathway, level, box, shape }).find(
    ([, value]) => value !== undefined
  ) ?? [null];
  return kind && `${kind} ${id}`;
}

const poseKey = ({ orbit: { yaw, pitch }, zoom }: Frame): string =>
  `${yaw} ${pitch} ${zoom}`;
