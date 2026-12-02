/**
 * Map layers for the experimental realtime entities: `Shape` lines and `Stop`
 * points the schedule lacks. Small GeoJSON sources; focus is a `focused`
 * property on the data, rebuilt on each change, so it needs no feature state.
 */

import type {
  ExpressionSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
} from 'maplibre-gl';
import type { RtExtras, RtShapeRecord, RtStopRecord } from '../gtfs/rt-types';

const RT_SHAPES_SOURCE = 'rt-shapes';
const RT_STOPS_SOURCE = 'rt-stops';
const RT_SHAPES_LINE_LAYER = 'rt-shapes-line';
const RT_STOPS_CIRCLE_LAYER = 'rt-stops-circle';
export const RT_STOPS_CLICKAREA_LAYER = 'rt-stops-clickarea';

/** Paint order, bottom first. */
const LAYERS = [
  RT_SHAPES_LINE_LAYER,
  RT_STOPS_CIRCLE_LAYER,
  RT_STOPS_CLICKAREA_LAYER,
] as const;

const NEUTRAL = '#64748b';
const STOP_FILL = '#ffffff';
const CLICK_RADIUS = 15;

const FOCUSED: ExpressionSpecification = ['==', ['get', 'focused'], true];

type Bounds = [[number, number], [number, number]];

export class RtExtrasLayers {
  private stops = new Map<string, RtStopRecord>();
  private shapes = new Map<string, RtShapeRecord>();
  private focusedStopId: string | null = null;
  private focusedShapeId: string | null = null;

  constructor(
    private map: MapLibreMap,
    private accent: string
  ) {}

  setData(extras: RtExtras): void {
    this.stops = new Map(extras.stops.map((s) => [s.id, s]));
    this.shapes = new Map(extras.shapes.map((s) => [s.id, s]));
    this.push();
  }

  /** Mark one realtime stop and one realtime shape as focused, or neither. */
  setFocus(stopId: string | null, shapeId: string | null): void {
    if (this.focusedStopId === stopId && this.focusedShapeId === shapeId) {
      return;
    }
    this.focusedStopId = stopId;
    this.focusedShapeId = shapeId;
    this.push();
  }

  setAccent(accent: string): void {
    this.accent = accent;
    if (this.map.getLayer(RT_SHAPES_LINE_LAYER)) {
      this.map.setPaintProperty(
        RT_SHAPES_LINE_LAYER,
        'line-color',
        this.lineColor()
      );
    }
    if (this.map.getLayer(RT_STOPS_CIRCLE_LAYER)) {
      this.map.setPaintProperty(
        RT_STOPS_CIRCLE_LAYER,
        'circle-color',
        this.stopColor()
      );
    }
  }

  hasStop(stopId: string): boolean {
    return this.stops.has(stopId);
  }

  stopPosition(stopId: string): [number, number] | null {
    const stop = this.stops.get(stopId);
    return stop?.lat !== undefined && stop.lon !== undefined
      ? [stop.lon, stop.lat]
      : null;
  }

  shapeBounds(shapeId: string): Bounds | null {
    return bounds(this.shapes.get(shapeId)?.coordinates ?? []);
  }

  /**
   * Add the sources and layers. Shapes go below `belowShapes` (the schedule's
   * stops), stops below `belowStops` (route labels and vehicles).
   */
  addTo(belowShapes: string | undefined, belowStops: string | undefined): void {
    for (const id of [RT_SHAPES_SOURCE, RT_STOPS_SOURCE]) {
      if (!this.map.getSource(id)) {
        this.map.addSource(id, { type: 'geojson', data: this.data(id) });
      }
    }
    const before = (id: string | undefined) =>
      id && this.map.getLayer(id) ? id : undefined;
    if (!this.map.getLayer(RT_SHAPES_LINE_LAYER)) {
      this.map.addLayer(
        {
          id: RT_SHAPES_LINE_LAYER,
          type: 'line',
          source: RT_SHAPES_SOURCE,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': this.lineColor(),
            'line-width': ['case', FOCUSED, 5, 3],
            'line-dasharray': [2, 1.5],
          },
        },
        before(belowShapes)
      );
    }
    if (!this.map.getLayer(RT_STOPS_CIRCLE_LAYER)) {
      this.map.addLayer(
        {
          id: RT_STOPS_CIRCLE_LAYER,
          type: 'circle',
          source: RT_STOPS_SOURCE,
          paint: {
            'circle-radius': ['case', FOCUSED, 7, 5],
            'circle-color': this.stopColor(),
            'circle-stroke-color': NEUTRAL,
            'circle-stroke-width': 2,
          },
        },
        before(belowStops)
      );
    }
    if (!this.map.getLayer(RT_STOPS_CLICKAREA_LAYER)) {
      this.map.addLayer(
        {
          id: RT_STOPS_CLICKAREA_LAYER,
          type: 'circle',
          source: RT_STOPS_SOURCE,
          paint: { 'circle-radius': CLICK_RADIUS, 'circle-opacity': 0 },
        },
        before(belowStops)
      );
    }
  }

  remove(): void {
    for (const id of [...LAYERS].reverse()) {
      if (this.map.getLayer(id)) {
        this.map.removeLayer(id);
      }
    }
    for (const id of [RT_SHAPES_SOURCE, RT_STOPS_SOURCE]) {
      if (this.map.getSource(id)) {
        this.map.removeSource(id);
      }
    }
  }

  private lineColor(): ExpressionSpecification {
    return ['case', FOCUSED, this.accent, NEUTRAL];
  }

  private stopColor(): ExpressionSpecification {
    return ['case', FOCUSED, this.accent, STOP_FILL];
  }

  private push(): void {
    for (const id of [RT_SHAPES_SOURCE, RT_STOPS_SOURCE]) {
      (this.map.getSource(id) as GeoJSONSource | undefined)?.setData(
        this.data(id)
      );
    }
  }

  private data(source: string): GeoJSON.FeatureCollection {
    if (source === RT_SHAPES_SOURCE) {
      return {
        type: 'FeatureCollection',
        features: [...this.shapes.values()]
          .filter((s) => s.coordinates.length >= 2)
          .map((s) => ({
            type: 'Feature' as const,
            geometry: {
              type: 'LineString' as const,
              coordinates: s.coordinates,
            },
            properties: {
              shape_id: s.id,
              focused: s.id === this.focusedShapeId,
            },
          })),
      };
    }
    const features: GeoJSON.Feature[] = [];
    for (const s of this.stops.values()) {
      if (s.lat === undefined || s.lon === undefined) {
        continue;
      }
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        properties: { stop_id: s.id, focused: s.id === this.focusedStopId },
      });
    }
    return { type: 'FeatureCollection', features };
  }
}

function bounds(coordinates: [number, number][]): Bounds | null {
  if (coordinates.length === 0) {
    return null;
  }
  let [west, south] = coordinates[0];
  let [east, north] = coordinates[0];
  for (const [lon, lat] of coordinates) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return [
    [west, south],
    [east, north],
  ];
}
