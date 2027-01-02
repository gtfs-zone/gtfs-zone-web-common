/**
 * A pane that draws a station as layers or as a graph, and turns clicks into
 * the thing that was clicked. The host has the rows and the focus and gives them
 * to `show`; the pane holds how the drawing is looked at (zoom, orbit, gap, boxes
 * that are opened) and never what is selected. Its styles are in
 * `diagram-view.css`, which the app imports.
 */

import { escapeHtml } from '../../util/escape-html';
import { orbitBy, type Orbit, type Piece, type Spot } from './diagram-camera';
import { Gestures, type Steered } from './diagram-gestures';
import { graphScene, keptBoxes } from './diagram-graph';
import { pieceAt } from './diagram-hit';
import { layersScene } from './diagram-layers';
import {
  layersLayout,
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
  sightOf,
  startLook,
  turnedLook,
  wholeLook,
  zoomedLook,
  zoomRange,
  type Look,
  type Pane,
  type Sight,
} from './diagram-look';
import { drawOrbit } from './diagram-marks';
import { CanvasPen, type Inks } from './diagram-pen';
import { pivotAt, pivotInSight } from './diagram-pivot';
import { placeAt } from './diagram-place';
import type { Palette, Rect, Scene } from './diagram-svg';
import {
  isAlike,
  isLitBy,
  isSame,
  thing,
  thingElement,
  thingOf,
  type Thing,
} from './diagram-thing';
import { STEPS, ZoomMotion } from './diagram-zoom';
import type { DiagramOverlay } from './diagram-overlay';
import { t } from '../../i18n/messages';
import { renderChevronIcon } from '../../ui/modal-utils';
import { shapesOnPlates, type PlateShapes } from './plate-shapes';
import { OSM_CREDIT, type ShapeForms } from './shape-look';
import { stopsWithin } from './shape-relations';
import { focusedShape, sameFocus, type StationFocus } from './spotlight';
import { buildGraph, type StationGraph } from './station-graph';
import { diagramName } from './station-labels';
import type { LevelRow, Place, StationRows } from './station-rows';
import {
  isAtStreet,
  type ShapeForm,
  type ShapeKind,
  type StationShapes,
} from './station-shapes';
import type { StationTarget } from './station-views';

export interface DiagramOptions {
  /**
   * What was clicked, and every row that a click there means on the map, sorted:
   * one, or several of a line or a place. The focus is null for a number, for a
   * mark of the overlay and, without rows, for empty space.
   */
  onSelect: (focus: StationFocus | null, targets: StationTarget[]) => void;
  /** Makes buttons of the levels, which are only looked at without it. */
  onSelectLevel?: (level_id: string) => void;
  /** What is pointed at, as `onSelect`. */
  onHover?: (focus: StationFocus | null, targets: StationTarget[]) => void;
  /**
   * False for no tooltips, for a host whose map has none. Those of OSM shapes,
   * which have no names in the drawing, stay.
   */
  hasTips?: boolean;
  /**
   * False for a host that has nothing to say of an OSM shape: the pointer then
   * finds what is there without it.
   */
  hasShapeTargets?: boolean;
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
  /** The lines beside its name in the layers, the `badges` of that marker. */
  badges?: string;
  /**
   * What the host marks over the layers. Another object is drawn anew, and
   * another `extra` lays the station out anew.
   */
  overlay?: DiagramOverlay | null;
  /** What OSM has there, on the feed's floors (`moveShapes`). */
  shapes?: StationShapes | null;
  /** What to say while there are no rows. */
  notice?: string;
}

interface Drawn {
  graph: StationGraph;
  /** Made once it is first drawn; the layers have more places than the graph. */
  layouts: Map<DiagramOverlay['extra'] | DiagramKind, StationLayout>;
}

/** Theme variables, so that a change of theme needs no new graph. */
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

/** Side of the compass in pixels, within its border. */
const COMPASS = 78;

const LEGEND_STORAGE_KEY = 'station-legend';

type At = Pick<MouseEvent, 'target' | 'clientX' | 'clientY'>;

/** A part of the drawing that is pointed at or has the focus. */
interface Target {
  thing: Thing;
  /** Around it, in the pane. */
  box(): Rect;
}

const button = (action: string, label: string, path: string, only = '') =>
  `<button type="button" class="btn btn-sm btn-square btn-ghost ${only}" data-act="${action}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">` +
  `<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></button>`;

function markup(): string {
  return `
    <div class="relative flex-1 min-h-0">
      <canvas data-part="layers" class="absolute inset-0 hidden h-full w-full pointer-events-none"></canvas>
      <svg class="absolute inset-0 h-full w-full touch-none select-none cursor-grab active:cursor-grabbing" role="group" tabindex="0"></svg>
      <p data-part="notice" class="absolute inset-0 flex items-center justify-center p-6 text-center text-sm opacity-70 pointer-events-none"></p>
      <button type="button" data-part="orbit" data-act="reset" class="absolute bottom-1 right-1 hidden size-20 touch-none select-none rounded-full border border-base-300 bg-base-100/80 cursor-move" title="${escapeHtml(t('diagram.orbit'))}" aria-label="${escapeHtml(t('diagram.orbit'))}"><canvas class="size-full" aria-hidden="true"></canvas></button>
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
      <button type="button" class="group btn btn-sm btn-square btn-ghost order-1 ml-auto md:order-2" data-act="legend" aria-controls="diagram-key" title="${escapeHtml(t('diagram.legend'))}" aria-label="${escapeHtml(t('diagram.legend'))}">${renderChevronIcon('h-4 w-4 group-aria-[expanded=false]:rotate-180')}</button>
      <div id="diagram-key" class="order-2 max-h-[40vh] min-w-0 basis-full space-y-1.5 overflow-y-auto pb-1 md:order-1 md:flex-1 md:basis-0">
        <div data-part="legend" class="space-y-1"></div>
      </div>
    </div>`;
}

export class DiagramView {
  private readonly svg: SVGSVGElement;
  private readonly canvas: HTMLCanvasElement;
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
  private shownLegend = '';
  private stationFocus: StationFocus = { type: 'station' };
  private scene: Scene | null = null;
  /** Null for the side that shows most, which depends on the pane. */
  private orbit: Orbit | null = null;
  /** What draws the layers and the compass in the colours of the page. */
  private pens: { layers: CanvasPen; compass: CanvasPen } | null = null;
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
  private tipped: Target | null = null;
  private hovered: Thing | null = null;
  /** Where the pointer rests, on the page; null while it is elsewhere. */
  private pointer: Point | null = null;
  /** What the keyboard is on. */
  private focused: Thing | null = null;
  /** What the host says is pointed at. */
  private marked: StationFocus | null = null;
  private ring: readonly string[] = [];
  private badges = '';
  private overlay: DiagramOverlay | null = null;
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
    this.canvas = root.querySelector<HTMLCanvasElement>(
      '[data-part="layers"]'
    )!;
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
        this.choose(this.targetOf(event.target as Element)?.thing ?? null);
      }
    });
    this.gestures = new Gestures(this.svg, this.orbitControl, this.steered());
    this.listenToTips();
    const legend = localStorage.getItem(LEGEND_STORAGE_KEY);
    this.setKey(
      legend
        ? legend === 'expanded'
        : window.matchMedia('(min-width: 768px)').matches
    );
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
    new MutationObserver(() => {
      this.pens = null;
      this.paint();
    }).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  }

  show({
    kind,
    rows,
    key = rows?.station.stop_id,
    focus,
    ring = [],
    badges = '',
    overlay = null,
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
      ((shapes !== null &&
        this.shapes !== null &&
        shapes.floors !== this.shapes.floors) ||
        overlay?.extra !== this.overlay?.extra);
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
    this.badges = badges;
    this.overlay = overlay;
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
    this.showHovered();
  }

  /** Height of the pane that the phone's bottom sheet covers. */
  setBottomPadding(pixels: number): void {
    this.root.style.bottom = `calc(var(--dock-height, 0px) + ${pixels}px)`;
  }

  private drawnFrom(rows: StationRows): Drawn {
    let drawn = this.known.get(rows);
    // Rows that come back, as by an undo, can have been laid out elsewhere.
    const [known] = drawn?.layouts.values() ?? [];
    if (drawn && known && this.origin && known.origin !== this.origin) {
      drawn = { ...drawn, layouts: new Map() };
    }
    drawn ??= { graph: buildGraph(rows), layouts: new Map() };
    this.known.set(rows, drawn);
    return drawn;
  }

  private layout(): StationLayout | null {
    const { drawn, kind } = this;
    if (!drawn) {
      return null;
    }
    const { graph, layouts } = drawn;
    const extra = this.overlay?.extra;
    const key = kind === 'layers' ? (extra ?? kind) : 'graph';
    let layout = layouts.get(key);
    if (!layout) {
      layout =
        kind === 'layers'
          ? layersLayout(graph, extra ?? null, this.origin)
          : layoutStation(graph, this.origin);
      if (extra) {
        // Only the last one of an overlay is asked for again.
        layouts.clear();
      }
      layouts.set(key, layout);
    }
    this.origin ??= layout.origin;
    return layout;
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
    const { tipped } = this;
    const nth = tipped
      ? this.targetsLike(tipped).findIndex(
          ({ thing }) => thing === tipped.thing
        )
      : 0;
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
      this.canvas.classList.add('hidden');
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
            orbit: this.orbit,
            gap: Number(this.slider.value),
            look: this.look,
            shapes,
            shape,
            ring: this.ring,
            badges: this.badges,
            overlay: this.overlay,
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
      ? this.targetOf(document.activeElement!)
      : null;
    this.svg.innerHTML = `<g data-part="world">${this.scene.markup}</g>`;
    this.canvas.classList.toggle('hidden', this.kind !== 'layers');
    this.svg.setAttribute('aria-label', diagramName(this.kind));
    const legend = legendMarkup(
      legendEntries(layout, this.kind),
      PALETTE,
      // Also of floors without a plate: moving the floors must not make the
      // legend longer, which would leave the drawing another height.
      shapes && this.shapes ? placedForms(this.shapes) : undefined
    );
    if (legend !== this.shownLegend) {
      this.shownLegend = legend;
      this.legend.innerHTML = legend;
    }
    this.credit.classList.toggle('hidden', !shapes?.kinds.length);
    if (this.kind === 'graph') {
      this.markHovered();
    }
    this.tipped = null;
    this.showTip((tipped && this.targetsLike(tipped)[nth]) ?? null);
    this.place();
    if (focused) {
      [...this.svg.querySelectorAll<SVGElement>('[tabindex]')]
        .find((element) => isSame(thingOf(element), focused.thing))
        ?.focus({ preventScroll: true });
    }
    this.hoverAt();
  }

  /** The drawing as it is looked at now, with what goes along with it. */
  private place(): void {
    if (this.kind === 'layers') {
      this.paint();
      this.placeFocus();
    } else {
      const { zoom, x, y } = this.look;
      this.svg
        .querySelector('[data-part="world"]')
        ?.setAttribute('transform', `translate(${x} ${y}) scale(${zoom})`);
    }
    this.placeTip();
  }

  /** How the layers are looked at; null while they are not shown. */
  private sight(): (Sight & { pieces: readonly Piece[] }) | null {
    const { pose } = this.scene ?? {};
    if (!pose) {
      return null;
    }
    const { look } = this;
    const frame = pose.seenFrom(this.orbit ?? pose.rest, look.zoom);
    return { ...sightOf(frame, look), pieces: pose.pieces(frame) };
  }

  private inks(): Inks {
    const style = getComputedStyle(this.canvas);
    const color = (name: string) =>
      style.getPropertyValue(`--color-${name}`).trim();
    return {
      surface: color('base-100'),
      ground: color('base-200'),
      text: color('base-content'),
      accent: color('primary'),
      onAccent: color('primary-content'),
      // See diagram-view.css.
      theme: style.color === 'rgb(0, 0, 0)' ? 'light' : 'dark',
      font: style.fontFamily,
    };
  }

  private paint(): void {
    const seen = this.sight();
    if (!seen) {
      return;
    }
    if (!this.pens) {
      const inks = this.inks();
      const layers = CanvasPen.on(this.canvas, inks);
      const compass = CanvasPen.on(
        this.orbitControl.querySelector('canvas')!,
        inks
      );
      this.pens = layers && compass && { layers, compass };
    }
    if (!this.pens) {
      return;
    }
    const { layers, compass } = this.pens;
    const { width, height } = this.pane();
    const ratio = window.devicePixelRatio || 1;
    layers.start(width, height, ratio);
    for (const piece of seen.pieces) {
      piece.paint(layers, seen, this.isHovered(piece.thing));
    }
    compass.start(COMPASS, COMPASS, ratio);
    const middle = { x: COMPASS / 2, y: COMPASS / 2 };
    drawOrbit(compass, middle, seen.frame.orbit);
  }

  /** Only what has the focus is moved along, for its outline. */
  private placeFocus(): void {
    const focused = this.svg.querySelector<SVGElement>('rect:focus');
    const box = focused && this.targetOf(focused)?.box();
    if (box) {
      for (const [name, value] of [
        ['x', box.x],
        ['y', box.y],
        ['width', box.w],
        ['height', box.h],
      ] as const) {
        focused.setAttribute(name, String(value));
      }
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
        this.hoverAt();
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
      } else {
        this.hoverAt();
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

  /** What an element of the drawing stands for, and where it is. */
  private targetOf(element: Element): Target | null {
    const own = thingElement(element);
    if (!own || !this.svg.contains(own)) {
      return null;
    }
    const thing = thingOf(own);
    return this.kind === 'layers'
      ? // Its element is only there for the keyboard.
        (this.targetsLike({ thing }).at(-1) ?? null)
      : { thing, box: () => this.boxOf(own) };
  }

  private boxOf(element: Element): Rect {
    const pane = this.svg.getBoundingClientRect();
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left - pane.left, y: top - pane.top, w: width, h: height };
  }

  private targetOfPiece({ thing, box }: Piece): Target {
    return { thing, box: () => box!(this.sight()!) };
  }

  /** The same with only the rows that are meant at a point. */
  private targetAt(piece: Piece, at: Point, seen: Sight): Target {
    const target = this.targetOfPiece(piece);
    const targets = piece.meantAt?.(at, seen);
    return targets
      ? { ...target, thing: { ...target.thing, targets } }
      : target;
  }

  /** Every part of the drawing that stands for the same thing. */
  private targetsLike({ thing }: Pick<Target, 'thing'>): Target[] {
    const targets =
      this.kind === 'layers'
        ? (this.sight()?.pieces ?? [])
            .filter(({ holds, box }) => holds && box)
            .map((piece) => this.targetOfPiece(piece))
        : [...this.svg.querySelectorAll<SVGElement>('[data-tip]')].map(
            (element) => ({
              thing: thingOf(element),
              box: () => this.boxOf(element),
            })
          );
    return targets.filter((each) => isSame(each.thing, thing));
  }

  private hideTip(): void {
    this.tipped = null;
    this.tip.classList.add('hidden');
  }

  private showTip(target: Target | null): void {
    const { hasTips = true } = this.options;
    const { thing } = target ?? {};
    if (!thing?.tip || !(hasTips || thing.kind === 'shape')) {
      this.hideTip();
    } else if (thing !== this.tipped?.thing) {
      this.tipped = target;
      this.tip.textContent = thing.tip;
      this.tip.classList.remove('hidden');
      this.placeTip();
    }
  }

  private placeTip(): void {
    const { tip, tipped } = this;
    if (!tipped) {
      return;
    }
    const pane = this.pane();
    const at = tipped.box();
    const { offsetWidth: w, offsetHeight: h } = tip;
    const middle = at.x + at.w / 2;
    const above = at.y - h - 6;
    const left = Math.max(8, Math.min(pane.width - w - 8, middle - w / 2));
    const below = Math.min(pane.height - h - 8, at.y + at.h + 6);
    tip.style.left = `${left}px`;
    tip.style.top = `${above >= 8 ? above : below}px`;
  }

  /** What is meant at the pointer, also below the compass. */
  private under({ target, clientX, clientY }: At): Target | null {
    const own = target && this.targetOf(target as Element);
    const seen = own ? null : this.sight();
    if (!seen) {
      return own;
    }
    const { left, top } = this.svg.getBoundingClientRect();
    const at = { x: clientX - left, y: clientY - top };
    const { hasShapeTargets = true } = this.options;
    const pieces = hasShapeTargets
      ? seen.pieces
      : seen.pieces.filter(({ thing }) => thing.kind !== 'shape');
    const piece = pieceAt(pieces, at, seen);
    return piece && this.targetAt(piece, at, seen);
  }

  /** @param on the element at the pointer, found anew where the drawing moved */
  private hoverAt(on?: Element | null): void {
    const { pointer } = this;
    if (!pointer || this.gestures.isHeld) {
      return;
    }
    const { x: clientX, y: clientY } = pointer;
    const target = on ?? document.elementFromPoint(clientX, clientY);
    const isOnCompass = this.orbitControl.contains(target);
    const at = { target, clientX, clientY };
    this.hover(isOnCompass ? this.overCompass(at) : this.under(at));
  }

  private hover(target: Target | null): void {
    const thing = target?.thing.kind ? target.thing : null;
    const before = this.hovered;
    if (!isAlike(before, thing)) {
      this.hovered = thing;
      for (const pane of [this.svg, this.orbitControl]) {
        pane.classList.toggle('is-over', thing !== null);
      }
      this.showHovered();
      const { focus, targets } = this.meantBy(thing);
      this.options.onHover?.(focus, targets);
    }
    this.showTip(target);
  }

  private focus(target: Target | null): void {
    this.focused = target && target.thing;
    this.showHovered();
  }

  /** Whether a part of the drawing is of what is pointed at, here or elsewhere. */
  private isHovered(part: Thing): boolean {
    const { hovered, focused, marked } = this;
    if (!part.kind) {
      return false;
    }
    if ([hovered, focused].some((each) => each && isLitBy(part, each))) {
      return true;
    }
    switch (marked?.type) {
      case 'station':
        return isSame(part, thing('node', this.stationId()));
      case 'node':
        return isSame(part, thing('node', marked.id));
      case 'pathway':
        return part.targets.some(
          ({ table, key }) => table === 'pathways' && key === marked.id
        );
      default:
        return false;
    }
  }

  private stationId(): string {
    return this.drawn?.graph.station.stop_id ?? '';
  }

  private showHovered(): void {
    if (this.kind === 'layers') {
      this.paint();
    } else {
      this.markHovered();
    }
  }

  /** In the graph. */
  private markHovered(): void {
    for (const element of this.svg.querySelectorAll<SVGElement>(
      '[data-node], [data-pathway]'
    )) {
      element.classList.toggle('is-hovered', this.isHovered(thingOf(element)));
    }
  }

  private listenToTips(): void {
    const { svg } = this;
    const { orbitControl } = this;
    for (const pane of [svg, orbitControl] as HTMLElement[]) {
      const over = (event: PointerEvent) => {
        if (event.pointerType !== 'touch') {
          this.pointer = { x: event.clientX, y: event.clientY };
          this.hoverAt(event.target as Element);
        }
      };
      pane.addEventListener('pointerover', over);
      // What is painted is reached without leaving the element.
      pane.addEventListener('pointermove', over);
      pane.addEventListener('pointerleave', () => {
        this.pointer = null;
        this.hover(null);
      });
    }
    svg.addEventListener('focusin', (event) => {
      const target = event.target as Element;
      if (target.matches(':focus-visible')) {
        const on = this.targetOf(target);
        this.focus(on);
        this.placeFocus();
        this.showTip(on);
      }
    });
    svg.addEventListener('focusout', () => {
      this.focus(null);
      this.hideTip();
    });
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

  /** What has rows below the compass, which it lets a click through to. */
  private overCompass(event: At): Target | null {
    const under = this.under(event);
    return under?.thing.targets.length ? under : null;
  }

  private onClick(event: MouseEvent): void {
    const target = event.target as Element;
    const act = target.closest<HTMLElement>('[data-act]')?.dataset.act;
    // A click by keyboard has no detail, and is on the compass itself.
    const isOnCompass = this.orbitControl.contains(target);
    const under = isOnCompass && event.detail ? this.overCompass(event) : null;
    if (under) {
      this.choose(under.thing, event.detail > 1);
    } else if (act) {
      this.act(act);
    } else if (this.svg.contains(target) && !this.gestures.wasDragged) {
      this.choose(this.under(event)?.thing ?? null, event.detail > 1);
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
      case 'legend': {
        const { classList } = this.root.querySelector('#diagram-key')!;
        const isOpen = classList.contains('hidden');
        this.setKey(isOpen);
        localStorage.setItem(
          LEGEND_STORAGE_KEY,
          isOpen ? 'expanded' : 'collapsed'
        );
        break;
      }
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
  private choose(thing: Thing | null, repeated = false): void {
    const { onSelect, onSelectLevel } = this.options;
    const { kind, id } = thing ?? {};
    if (kind === 'level') {
      onSelectLevel?.(id!);
    } else if (kind === 'box') {
      this.toggleBox(id!);
    } else if (kind || !repeated) {
      const { focus, targets } = this.meantBy(thing);
      onSelect(focus, targets);
    }
  }

  /** What a part of the drawing stands for, in the words of the host. */
  private meantBy(thing: Thing | null): {
    focus: StationFocus | null;
    targets: StationTarget[];
  } {
    const { kind, id, targets = [] } = thing ?? {};
    const isStation = kind === 'node' && id === this.stationId();
    const focus: StationFocus | null = isStation
      ? { type: 'station' }
      : kind === 'node' || kind === 'pathway' || kind === 'shape'
        ? { type: kind, id: id! }
        : null;
    return { focus, targets: [...targets] };
  }
}

/** The kinds in drawing order, without what is on no floor. */
function placedForms({ shapes, kinds }: StationShapes): ShapeForms {
  const forms = new Map<ShapeKind, Set<ShapeForm>>();
  for (const shape of shapes) {
    const { kind, form, osmLevels, stopLevels } = shape;
    if (osmLevels.length || stopLevels || isAtStreet(shape)) {
      forms.set(kind, (forms.get(kind) ?? new Set()).add(form));
    }
  }
  return new Map(
    kinds.flatMap((kind) => {
      const own = forms.get(kind);
      return own ? [[kind, own] as const] : [];
    })
  );
}
