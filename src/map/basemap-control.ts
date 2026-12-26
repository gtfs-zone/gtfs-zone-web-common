/**
 * Basemap control UI component using DaisyUI FAB and speed dial
 */

import {
  Map as MapLibreMap,
  StyleSpecification,
  Subscription,
} from 'maplibre-gl';
import {
  basemapStyles,
  basemapStyleSource,
  DEFAULT_BASEMAP,
  getBasemapStyle,
  type BasemapStyleSource,
} from './basemap-styles';
import { onGround } from '../marks/contrast';
import type { MapGround } from '../marks/tokens';
import { resolveThemeColor } from '../util/theme-color';

/** Fired on the map once a basemap swap's new style has loaded. */
const BASEMAP_CHANGED = 'basemap:changed';

// maplibre types `on`/`fire` against its closed `MapEventType`, so the custom
// event goes through the untyped string signature the runtime still accepts.
type UntypedEvented = {
  on(type: string, listener: () => void): Subscription;
  fire(type: string, properties?: object): unknown;
};

/** Run `listener` after every basemap swap, to re-add dropped sources/layers. */
export function onBasemapChanged(
  map: MapLibreMap,
  listener: () => void
): Subscription {
  return (map as unknown as UntypedEvented).on(BASEMAP_CHANGED, listener);
}

const controls = new WeakMap<MapLibreMap, BasemapControl>();

/**
 * The ground the basemap shown is, which is not the page's theme: a reader can
 * pick either on its own. A map without a `BasemapControl` is taken to follow
 * the page.
 */
export function mapGround(map: MapLibreMap): MapGround {
  const basemap = controls.get(map)?.getCurrentBasemap() ?? DEFAULT_BASEMAP;
  if (basemap === 'satellite') {
    return 'satellite';
  }
  const dark = basemap === DEFAULT_BASEMAP ? pageIsDark() : basemap === 'dark';
  return dark ? 'dark' : 'light';
}

/**
 * The theme's selection colour, moved until it holds on the basemap: the two
 * can disagree. Red is reserved for errors.
 */
export const mapAccent = (map: MapLibreMap): string =>
  onGround(resolveThemeColor('--color-primary', '#3b82f6'), mapGround(map));

export interface MapAppearance {
  basemap: string;
}

export interface BasemapControlOptions {
  initial?: Partial<MapAppearance>;
  /** Fired whenever the basemap changes, so a caller can persist it. */
  onAppearanceChange?: (appearance: MapAppearance) => void;
}

const SKY = {
  'sky-color': '#199EF3',
  'sky-horizon-blend': 0.5,
  'horizon-color': '#ffffff',
  'horizon-fog-blend': 0.5,
  'fog-color': '#0000ff',
  'fog-ground-blend': 0.5,
  'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 1, 12, 0],
};

/** Basemap points of interest compete with the apps' stops and labels. */
function isPoiLayer(layer: Record<string, unknown>): boolean {
  return layer['source-layer'] === 'poi';
}

/** A style spec on the globe with its sky, and without points of interest. */
function globeStyle(style: Record<string, unknown>): StyleSpecification {
  const layers = (style.layers as Record<string, unknown>[] | undefined) ?? [];
  return {
    ...style,
    layers: layers.filter((layer) => !isPoiLayer(layer)),
    projection: { type: 'globe' },
    sky: SKY,
  } as unknown as StyleSpecification;
}

/** True when the page is in a dark theme, or has none and the system is dark. */
function pageIsDark(): boolean {
  const theme = document.documentElement.dataset.theme;
  if (theme) {
    return theme === 'dark';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** The known basemap id, or the default for a missing or unknown one. */
function knownBasemap(id: string | undefined): string {
  if (id && getBasemapStyle(id)) {
    return id;
  }
  if (id) {
    console.warn(
      `[BasemapControl] Unknown basemap ${id}, using ${DEFAULT_BASEMAP}`
    );
  }
  return DEFAULT_BASEMAP;
}

/** The style source `basemapId` shows in the current page theme. */
function currentStyleSource(basemapId: string): BasemapStyleSource {
  return basemapStyleSource(getBasemapStyle(basemapId)!, pageIsDark());
}

/**
 * The style the map should be constructed with, so the very first paint is
 * already the requested basemap. A spec comes on the globe already; a style
 * URL is fetched by MapLibre and put on the globe by `BasemapControl` once it
 * loads, without a `setStyle` that would destroy layers added in between.
 */
export function initialMapStyle(
  appearance: Partial<MapAppearance>
): StyleSpecification | string {
  const source = currentStyleSource(knownBasemap(appearance.basemap));
  return typeof source === 'string' ? source : globeStyle(source);
}

const CONTROL_STYLE_ID = 'basemap-control-styles';

export class BasemapControl {
  private map: MapLibreMap;
  private container: HTMLElement | null = null;
  private currentBasemap: string;
  private onAppearanceChange: ((appearance: MapAppearance) => void) | null;
  private themeObserver: MutationObserver;

  constructor(map: MapLibreMap, options: BasemapControlOptions = {}) {
    this.map = map;
    controls.set(map, this);
    this.currentBasemap = knownBasemap(options.initial?.basemap);
    this.onAppearanceChange = options.onAppearanceChange ?? null;

    this.createControl();
    this.applyGlobeProjection();

    this.themeObserver = new MutationObserver(() => this.onThemeChanged());
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }

  /** A basemap with a dark style switches to the one for the new theme. */
  private onThemeChanged(): void {
    if (!getBasemapStyle(this.currentBasemap)?.darkStyle) {
      return;
    }
    console.log(
      `[BasemapControl] Theme changed, reloading ${this.currentBasemap}`
    );
    this.applyStyle(currentStyleSource(this.currentBasemap), {
      basemapId: this.currentBasemap,
    });
  }

  public getAppearance(): MapAppearance {
    return { basemap: this.currentBasemap };
  }

  private emitAppearance(): void {
    this.onAppearanceChange?.(this.getAppearance());
  }

  /**
   * Put the globe on whatever style the map booted with and drop its points of
   * interest. Skipped when the map was constructed from a spec out of
   * `initialMapStyle()`, which already carries both. Done in place rather
   * than through `setStyle`, which would destroy layers added meanwhile.
   */
  private applyGlobeProjection(): void {
    const apply = () => {
      const current = this.map.getStyle() as unknown as
        Record<string, unknown> | undefined;
      if (!current) {
        return;
      }
      const projection = current.projection as { type?: string } | undefined;
      if (projection?.type === 'globe') {
        return;
      }
      const layers = (current.layers as Record<string, unknown>[]) ?? [];
      for (const layer of layers.filter(isPoiLayer)) {
        this.map.removeLayer(layer.id as string);
      }
      this.map.setProjection({ type: 'globe' });
      this.map.setSky(SKY as unknown as Parameters<MapLibreMap['setSky']>[0]);
    };

    if (this.map.isStyleLoaded()) {
      apply();
    } else {
      this.map.once('style.load', apply);
    }
  }

  /**
   * Create the basemap control UI
   */
  private createControl(): void {
    // Create container
    this.container = document.createElement('div');
    this.container.className = 'basemap-control';
    this.container.style.cssText = `
      position: absolute;
      bottom: 40px;
      right: 10px;
      display: flex;
      gap: 12px;
      align-items: flex-end;
      flex-direction: row;
      pointer-events: none;
    `;

    // Get current basemap
    const currentStyle = basemapStyles.find(
      (s) => s.id === this.currentBasemap
    )!;
    const otherStyles = basemapStyles.filter(
      (s) => s.id !== this.currentBasemap
    );

    // Create FAB structure with vertical labeled layout
    this.container.innerHTML = `
      <div class="fab">
        <!-- Main FAB button (shows current basemap) -->
        <div tabindex="0" role="button" class="btn btn-lg btn-circle btn-neutral basemap-fab-main">
          ${currentStyle.icon}
        </div>

        <!-- Main Action button (appears when FAB is open) -->
        <button class="fab-main-action btn btn-circle btn-lg btn-neutral basemap-current" data-basemap="${this.currentBasemap}" title="${currentStyle.name}">
          ${currentStyle.icon}
        </button>

        <!-- Other basemap buttons with labels -->
        ${otherStyles
          .map(
            (style) => `
          <div class="flex items-center gap-2">
            <span class="bg-base-100 text-base-content text-sm px-2 py-1 rounded-lg shadow whitespace-nowrap">${style.name}</span>
            <button class="btn btn-lg btn-circle btn-base-100 basemap-btn" data-basemap="${style.id}">
              ${style.icon}
            </button>
          </div>
        `
          )
          .join('')}
      </div>
    `;

    this.injectStyles();
    this.attachEventListeners();

    // Add to map container
    const mapContainer = this.map.getContainer();

    // Ensure map container has position relative for absolute positioning to work
    const computedStyle = window.getComputedStyle(mapContainer);
    if (computedStyle.position === 'static') {
      mapContainer.style.position = 'relative';
    }

    mapContainer.appendChild(this.container);
  }

  /** Injected once, since `rebuildControl` runs on every basemap change. */
  private injectStyles(): void {
    if (document.getElementById(CONTROL_STYLE_ID)) {
      return;
    }
    const style = document.createElement('style');
    style.id = CONTROL_STYLE_ID;
    style.textContent = `
      .basemap-control .fab {
        position: relative;
        inset-inline-end: 0;
        bottom: auto;
        pointer-events: none;
      }

      .basemap-control .fab button,
      .basemap-control .fab [role="button"],
      .basemap-control .fab label {
        pointer-events: auto;
      }
    `;
    document.head.appendChild(style);
  }

  /**
   * Attach event listeners for basemap selection
   */
  private attachEventListeners(): void {
    if (!this.container) {
      return;
    }

    // Basemap selection buttons (plus the current one in the FAB centre)
    this.container
      .querySelectorAll('.basemap-btn, .basemap-current')
      .forEach((button) => {
        button.addEventListener('click', () => {
          const basemapId = (button as HTMLElement).getAttribute(
            'data-basemap'
          );
          if (basemapId) {
            this.changeBasemap(basemapId);
          }
        });
      });
  }

  /**
   * Swap the style, restore the view once it lands, and tell everyone else to
   * re-add their layers, since `setStyle` drops every source and layer we own.
   */
  private applyStyle(
    source: BasemapStyleSource,
    detail: Record<string, unknown>
  ): void {
    const center = this.map.getCenter();
    const zoom = this.map.getZoom();
    const bearing = this.map.getBearing();
    const pitch = this.map.getPitch();

    // A style URL is only a spec once MapLibre has fetched it.
    this.map.setStyle(source as StyleSpecification | string, {
      transformStyle: (_previous, next) =>
        globeStyle(next as unknown as Record<string, unknown>),
    });

    this.map.once('styledata', () => {
      this.map.setCenter(center);
      this.map.setZoom(zoom);
      this.map.setBearing(bearing);
      this.map.setPitch(pitch);
      (this.map as unknown as UntypedEvented).fire(BASEMAP_CHANGED, detail);
    });
  }

  /**
   * Change the basemap style
   */
  private changeBasemap(basemapId: string): void {
    // Skip if already on this basemap
    if (basemapId === this.currentBasemap) {
      return;
    }

    const basemapStyle = getBasemapStyle(basemapId);
    if (!basemapStyle) {
      console.error(`Basemap style not found: ${basemapId}`);
      return;
    }

    this.applyStyle(currentStyleSource(basemapId), { basemapId });

    this.currentBasemap = basemapId;
    this.rebuildControl();
    this.emitAppearance();
  }

  /**
   * Rebuild the control UI to reflect new basemap selection
   */
  private rebuildControl(): void {
    if (!this.container) {
      return;
    }
    this.container.remove();
    this.createControl();
  }

  /**
   * Get current basemap ID
   */
  public getCurrentBasemap(): string {
    return this.currentBasemap;
  }

  /**
   * Programmatically set basemap
   */
  public setBasemap(basemapId: string): void {
    this.changeBasemap(basemapId);
  }

  /**
   * Remove the control from the map
   */
  public destroy(): void {
    this.themeObserver.disconnect();
    if (this.container && this.container.parentNode) {
      this.container.parentNode.removeChild(this.container);
    }
    this.container = null;
  }
}
