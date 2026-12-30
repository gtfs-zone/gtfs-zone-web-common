/**
 * The stops of one source on a map: adds the layers of `stop-marker-style.ts`,
 * draws the pictures they ask for, and holds what is selected, hovered, spotlit
 * and kept. The host owns the source, whose features carry
 * `StopFeatureProperties` with `stop_id` as their promoted id.
 */

import type {
  FilterSpecification,
  LayerSpecification,
  Map as MapLibreMap,
} from 'maplibre-gl';
import { markFont } from '../marks/canvas';
import { mapAccent, mapGround } from './basemap-control';
import { LAYER_MAX_ZOOM } from './layer-specs';
import {
  clearDrawnImages,
  drawMissingImages,
  type DrawnImage,
} from './missing-images';
import {
  STOP_IMAGE_PREFIX,
  stopLayerId,
  stopMarkerImage,
  stopMarkerLayers,
  type StopFade,
  type StopMarkerStacks,
} from './stop-marker-style';

/**
 * Below this many stops they show at any zoom: a small feed has no pile of
 * dots to avoid.
 */
const FADE_MIN_STOPS = 50;

/** The feature states the layers read. */
type StopState = 'focused' | 'hovered' | 'spotlit' | 'kept';

export interface StopMarkerOptions {
  source: string;
  /** For a vector source. */
  sourceLayer?: string;
  /** Prefix of the layer ids, for a second set on one map. */
  prefix?: string;
  /** Starts as `byZoom`. */
  fade?: StopFade;
}

function paintImage(id: string): DrawnImage | null {
  const context = document
    .createElement('canvas')
    .getContext('2d', { willReadFrequently: true });
  if (!context) {
    return null;
  }
  const image = stopMarkerImage(id, (text, size) => {
    context.font = markFont(size);
    return context.measureText(text).width;
  });
  if (!image) {
    return null;
  }
  const { canvas } = context;
  const screen = Math.max(1, Math.round(window.devicePixelRatio || 1));
  const wanted = image.density * screen;
  canvas.width = Math.ceil(image.width * wanted);
  canvas.height = Math.ceil(image.height * wanted);
  const pixelRatio = canvas.width / image.width;
  context.scale(pixelRatio, canvas.height / image.height);
  image.draw(context);
  return {
    data: context.getImageData(0, 0, canvas.width, canvas.height),
    pixelRatio,
  };
}

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

export class StopMarkerLayers {
  /** The layer to put under the stops what belongs there. */
  readonly bottomLayer: string;
  /** The one layer to hit test: it has no radius where no stop is drawn. */
  readonly clickLayer: string;

  private readonly prefix: string;
  private fade: StopFade;
  private filter: FilterSpecification | null = null;
  private dimmed = false;
  private readonly held: Record<StopState, Set<string>> = {
    focused: new Set(),
    hovered: new Set(),
    spotlit: new Set(),
    kept: new Set(),
  };
  /** The layers on the map by id, as last set. */
  private readonly drawn = new Map<string, LayerSpecification>();

  constructor(
    private readonly map: MapLibreMap,
    private readonly options: StopMarkerOptions
  ) {
    this.prefix = options.prefix ?? 'stops';
    this.fade = options.fade ?? 'byZoom';
    this.bottomLayer = stopLayerId(this.prefix, 'halo');
    this.clickLayer = stopLayerId(this.prefix, 'clickarea');
    drawMissingImages(map, STOP_IMAGE_PREFIX, paintImage);
  }

  /**
   * Add the layers below `beforeId`. The source must be there. Run it again
   * after a basemap change, which drops both.
   */
  addTo(beforeId?: string): void {
    this.addMarkers(beforeId);
    this.addLabels(beforeId);
  }

  /**
   * The two halves of `addTo`, for a map with several sets: the markers of all
   * of them first, then the labels, so that no marker covers a name.
   */
  addLabels(beforeId?: string): void {
    this.add('labels', beforeId);
  }

  addMarkers(beforeId?: string): void {
    if (this.map.getLayer(this.bottomLayer)) {
      return;
    }
    this.add('markers', beforeId);
    const { source, sourceLayer } = this.options;
    this.map.removeFeatureState({ source, sourceLayer });
    for (const [state, ids] of Object.entries(this.held)) {
      for (const id of ids) {
        this.mark(id, state as StopState, true);
      }
    }
  }

  private add(stack: keyof StopMarkerStacks, beforeId?: string): void {
    for (const layer of this.specs()[stack]) {
      if (!this.map.getLayer(layer.id)) {
        this.map.addLayer(layer, beforeId);
        this.drawn.set(layer.id, layer);
      }
    }
  }

  remove(): void {
    for (const id of [...this.drawn.keys()].reverse()) {
      if (this.map.getLayer(id)) {
        this.map.removeLayer(id);
      }
    }
    this.drawn.clear();
  }

  /** The selected stop, in a halo and above the others. */
  setFocused(stopId: string | null): void {
    this.hold('focused', stopId === null ? [] : [stopId]);
    this.update();
  }

  /** Stops pointed at elsewhere in the app, in a fainter halo. */
  setHovered(stopIds: Iterable<string>): void {
    this.hold('hovered', stopIds);
  }

  /** Keep these at full strength and dim the others; null ends it. */
  setSpotlight(stopIds: Iterable<string> | null): void {
    this.hold('spotlit', stopIds ?? []);
    this.dimmed = stopIds !== null;
    this.update();
  }

  /** Stops to draw in full whatever the zoom and the spotlight say. */
  setKept(stopIds: Iterable<string>): void {
    this.hold('kept', stopIds);
  }

  /** Narrow every layer, or null for all stops. */
  setFilter(filter: FilterSpecification | null): void {
    this.filter = filter;
    this.update();
  }

  /** How many stops the source has, which decides whether they fade. */
  setStopCount(count: number): void {
    if (this.options.fade === undefined) {
      this.fade = count < FADE_MIN_STOPS ? 'insides' : 'byZoom';
      this.update();
    }
  }

  /** Take the colours of the theme and the basemap as they are now. */
  refreshTheme(): void {
    this.update();
  }

  /** Drop the pictures, whose ids are a feed's line names and colours. */
  clearImages(): void {
    if (this.map.style) {
      clearDrawnImages(this.map, [STOP_IMAGE_PREFIX]);
    }
  }

  private specs(): StopMarkerStacks {
    const [focused = null] = this.held.focused;
    return stopMarkerLayers({
      prefix: this.prefix,
      source: this.options.source,
      sourceLayer: this.options.sourceLayer,
      ground: mapGround(this.map),
      accent: mapAccent(this.map),
      fade: this.fade,
      dimmed: this.dimmed,
      focused,
      filter: this.filter,
    });
  }

  private hold(state: StopState, stopIds: Iterable<string>): void {
    const next = new Set(stopIds);
    const before = this.held[state];
    this.held[state] = next;
    if (!this.drawn.size || !this.map.getSource(this.options.source)) {
      return;
    }
    for (const id of before) {
      if (!next.has(id)) {
        this.mark(id, state, false);
      }
    }
    for (const id of next) {
      if (!before.has(id)) {
        this.mark(id, state, true);
      }
    }
  }

  private mark(id: string, state: StopState, on: boolean): void {
    const { source, sourceLayer } = this.options;
    this.map.setFeatureState({ source, sourceLayer, id }, { [state]: on });
  }

  /**
   * Set what differs from the layers on the map, and nothing else: MapLibre
   * lays every tile of the source out again for most of these properties.
   */
  private update(): void {
    if (!this.map.getLayer(this.bottomLayer)) {
      return;
    }
    const { map } = this;
    const { markers, labels } = this.specs();
    for (const layer of [...markers, ...labels]) {
      const was = this.drawn.get(layer.id);
      if (!was || !('source' in layer) || !('source' in was)) {
        continue;
      }
      this.drawn.set(layer.id, layer);
      if (!same(was.filter, layer.filter)) {
        map.setFilter(layer.id, layer.filter ?? null);
      }
      if (was.minzoom !== layer.minzoom) {
        map.setLayerZoomRange(
          layer.id,
          layer.minzoom ?? 0,
          layer.maxzoom ?? LAYER_MAX_ZOOM
        );
      }
      const paints = Object.entries(layer.paint ?? {});
      const paintBefore = { ...was.paint } as Record<string, unknown>;
      for (const [name, value] of paints) {
        if (!same(paintBefore[name], value)) {
          map.setPaintProperty(
            layer.id,
            name as Parameters<MapLibreMap['setPaintProperty']>[1],
            value
          );
        }
      }
      const layoutBefore = { ...was.layout } as Record<string, unknown>;
      for (const [name, value] of Object.entries(layer.layout ?? {})) {
        if (!same(layoutBefore[name], value)) {
          map.setLayoutProperty(
            layer.id,
            name as Parameters<MapLibreMap['setLayoutProperty']>[1],
            value
          );
        }
      }
    }
  }
}
