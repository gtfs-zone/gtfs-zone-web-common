/**
 * Alert markers above the stops that active service alerts name. One
 * marker per drawn stop, coloured by the most severe alert there. A click
 * on one selects its stop, whose page lists the alerts.
 */

import type {
  DataDrivenPropertyValueSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
} from 'maplibre-gl';
import { ALERT_MARKER_COLORS } from '../gtfs/map-key';

const SOURCE = 'stop-alerts';
export const STOP_ALERTS_LAYER = 'stop-alerts';

const IMAGE = 'stop-alert-';
const PIXEL_RATIO = 2;
const SIZE = 18;
const OUTLINE = '#0f172a';

type AlertSeverity = 'severe' | 'warning' | 'info';

const SEVERITY_ORDER: AlertSeverity[] = ['info', 'warning', 'severe'];

/**
 * `Alert.severity_level` as decoded (enum number) or as JSON (enum name).
 * UNKNOWN_SEVERITY and an absent level read as a warning.
 */
export function alertSeverity(level: unknown): AlertSeverity {
  if (level === 4 || level === 'SEVERE') {
    return 'severe';
  }
  if (level === 2 || level === 'INFO') {
    return 'info';
  }
  return 'warning';
}

/** The more severe of two severities. */
export function worseSeverity(
  a: AlertSeverity,
  b: AlertSeverity
): AlertSeverity {
  return SEVERITY_ORDER.indexOf(a) >= SEVERITY_ORDER.indexOf(b) ? a : b;
}

export interface StopAlertPoint {
  stopId: string;
  lon: number;
  lat: number;
  severity: AlertSeverity;
  count: number;
}

/**
 * A rounded square with "!" (or "i" for info) on it, white edge and dark
 * outline, as image data at PIXEL_RATIO. Square, so it never reads as a
 * vehicle dart.
 */
function markerImage(severity: AlertSeverity): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE * PIXEL_RATIO;
  canvas.height = SIZE * PIXEL_RATIO;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(PIXEL_RATIO, PIXEL_RATIO);
  const { fill, mark } = ALERT_MARKER_COLORS[severity];
  ctx.beginPath();
  ctx.roundRect(1.5, 1.5, SIZE - 3, SIZE - 3, 4);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(0.5, 0.5, SIZE - 1, SIZE - 1, 5);
  ctx.lineWidth = 1;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.font = '800 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = mark;
  ctx.fillText(severity === 'info' ? 'i' : '!', SIZE / 2, SIZE / 2 + 1);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Opacity of a marker off the spotlit stops. */
const DIM_OPACITY = 0.25;

export class StopAlertLayers {
  private data: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [],
  };
  /** Stops whose markers stay bright; null leaves every marker bright. */
  private litStopIds: string[] | null = null;

  constructor(private map: MapLibreMap) {}

  setData(points: StopAlertPoint[]): void {
    this.data = {
      type: 'FeatureCollection',
      features: points.map((p) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: {
          stop_id: p.stopId,
          severity: p.severity,
          count: p.count,
        },
      })),
    };
    (this.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(
      this.data
    );
  }

  /** Dim every marker but those on `stopIds`; null undims them all. */
  setLit(stopIds: string[] | null): void {
    this.litStopIds = stopIds;
    if (this.map.getLayer(STOP_ALERTS_LAYER)) {
      this.map.setPaintProperty(
        STOP_ALERTS_LAYER,
        'icon-opacity',
        this.opacity()
      );
    }
  }

  private opacity(): DataDrivenPropertyValueSpecification<number> {
    if (!this.litStopIds) {
      return 1;
    }
    return [
      'case',
      ['in', ['get', 'stop_id'], ['literal', this.litStopIds]],
      1,
      DIM_OPACITY,
    ];
  }

  remove(): void {
    if (this.map.getLayer(STOP_ALERTS_LAYER)) {
      this.map.removeLayer(STOP_ALERTS_LAYER);
    }
    if (this.map.getSource(SOURCE)) {
      this.map.removeSource(SOURCE);
    }
  }

  /** Images, source and layer, below `beforeId`. Safe to call after a style swap. */
  addTo(beforeId: string | undefined): void {
    for (const severity of SEVERITY_ORDER) {
      if (!this.map.hasImage(IMAGE + severity)) {
        this.map.addImage(IMAGE + severity, markerImage(severity), {
          pixelRatio: PIXEL_RATIO,
        });
      }
    }
    if (!this.map.getSource(SOURCE)) {
      this.map.addSource(SOURCE, { type: 'geojson', data: this.data });
    }
    if (this.map.getLayer(STOP_ALERTS_LAYER)) {
      return;
    }
    this.map.addLayer(
      {
        id: STOP_ALERTS_LAYER,
        type: 'symbol',
        source: SOURCE,
        minzoom: 11,
        layout: {
          'icon-image': ['concat', IMAGE, ['get', 'severity']],
          'icon-anchor': 'bottom',
          'icon-offset': [0, -5],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          // Most severe on top.
          'symbol-sort-key': [
            'match',
            ['get', 'severity'],
            'severe',
            2,
            'warning',
            1,
            0,
          ],
        },
        paint: { 'icon-opacity': this.opacity() },
      },
      beforeId
    );
  }
}
