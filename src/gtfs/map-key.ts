/**
 * Building blocks for a help page's map key: SVG swatches, one labelled row
 * per symbol, and the two-column layout with the shared Stops column.
 */

import { MODE } from '../marks/glyphs';
import { isHexColor } from '../marks/contrast';
import { onPage, pageCasing, pathwayIcon, stopIcon } from '../marks/svg';
import { INK } from '../marks/tokens';
import { t } from '../i18n/messages';
import { modeName } from './station/station-labels';

/** A circle symbol of `radius` px in a ring `width` px thick. */
export function mapKeyCircle(
  fill: string,
  stroke: string,
  radius = 5,
  width = 1.5
): string {
  return keySwatch(
    `<circle cx="7" cy="7" r="${radius}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`
  );
}

function keySwatch(shapes: string): string {
  return `<svg width="14" height="14" viewBox="0 0 14 14" style="flex-shrink:0">${shapes}</svg>`;
}

/**
 * A line symbol: in its casing, or dashed without one when `dash` is given (in
 * line widths, as on the map).
 */
export function mapKeyLine(
  color: string,
  dash: number[] | null = null
): string {
  const known = isHexColor(color);
  const line = (paint: string, width: number, rest: string) =>
    `<line x1="3" y1="7" x2="17" y2="7" stroke-width="${width}"${rest} style="stroke:${paint}"/>`;
  const round = ' stroke-linecap="round"';
  const drawn = dash
    ? // The swatch stroke is 3px wide.
      line(
        known ? onPage(color) : color,
        3,
        ` stroke-dasharray="${dash.map((d) => d * 3).join(' ')}"`
      )
    : (known ? line(pageCasing(color), 5, round) : '') + line(color, 3, round);
  return `<svg width="20" height="14" viewBox="0 0 20 14" style="flex-shrink:0">${drawn}</svg>`;
}

/** Alert marker fill and mark colour by severity, on the map and in the key. */
export const ALERT_MARKER_COLORS = {
  severe: { fill: '#dc2626', mark: '#ffffff' },
  warning: { fill: '#f59e0b', mark: INK },
  info: { fill: '#475569', mark: '#ffffff' },
} as const;

/**
 * A vehicle's outer ring colour by delay class: the theme token and its
 * fallback, on the map and in the key.
 */
export const DELAY_RING_COLORS = {
  'on-time': ['--color-success', '#16a34a'],
  early: ['--color-info', '#2563eb'],
  late: ['--color-warning', '#f59e0b'],
  'very-late': ['--color-error', '#dc2626'],
} as const;

const KEY_VEHICLE_FILL = '#3b82f6';

/** A neutral vehicle dot with its outer ring in `ring`. */
function mapKeyRing(ring: string): string {
  return `<svg width="14" height="14" viewBox="0 0 14 14" style="flex-shrink:0"><circle cx="7" cy="7" r="7" style="fill:${onPage(INK)}"/><circle cx="7" cy="7" r="6" fill="${ring}"/><circle cx="7" cy="7" r="4.3" fill="#ffffff"/><circle cx="7" cy="7" r="3.3" fill="#64748b"/></svg>`;
}

/** The route badge beside a vehicle. */
function mapKeyBadge(): string {
  return `<svg width="22" height="14" viewBox="0 0 22 14" style="flex-shrink:0"><rect x="0.75" y="0.75" width="20.5" height="12.5" rx="6.25" fill="${KEY_VEHICLE_FILL}" stroke="#ffffff" stroke-width="1.5"/><text x="11" y="10.5" text-anchor="middle" font-size="9" font-weight="700" font-family="system-ui, sans-serif" fill="#ffffff">12</text></svg>`;
}

/** The alert marker over a stop. */
function mapKeyAlert(severity: keyof typeof ALERT_MARKER_COLORS): string {
  const { fill, mark } = ALERT_MARKER_COLORS[severity];
  return `<svg width="14" height="14" viewBox="0 0 14 14" style="flex-shrink:0"><rect x="0.5" y="0.5" width="13" height="13" rx="4" fill="${INK}"/><rect x="1.5" y="1.5" width="11" height="11" rx="3" fill="${fill}" stroke="#ffffff" stroke-width="1"/><text x="7" y="10.5" text-anchor="middle" font-size="10" font-weight="800" font-family="system-ui, sans-serif" fill="${mark}">${severity === 'info' ? 'i' : '!'}</text></svg>`;
}

/**
 * Key rows for the realtime marks: the route badge, the delay rings and the
 * stop alert markers.
 */
export function realtimeKeyRows(): string {
  return [
    mapKeyRow(mapKeyBadge(), t('mapKey.badge')),
    mapKeyRow(mapKeyRing(DELAY_RING_COLORS['on-time'][1]), t('mapKey.onTime')),
    mapKeyRow(mapKeyRing(DELAY_RING_COLORS.early[1]), t('mapKey.early')),
    mapKeyRow(mapKeyRing(DELAY_RING_COLORS.late[1]), t('mapKey.late')),
    mapKeyRow(
      mapKeyRing(DELAY_RING_COLORS['very-late'][1]),
      t('mapKey.veryLate')
    ),
    mapKeyRow(mapKeyAlert('severe'), t('mapKey.alertSevere')),
    mapKeyRow(mapKeyAlert('warning'), t('mapKey.alertWarning')),
    mapKeyRow(mapKeyAlert('info'), t('mapKey.alertInfo')),
  ].join('');
}

/** One key entry: a swatch and its label. */
export function mapKeyRow(swatch: string, label: string): string {
  return `<div class="flex items-center gap-2">${swatch}<span>${label}</span></div>`;
}

/** Two line colours, for the key only. */
const KEY_LINES = ['#da291c', '#003da5'];

/** The stop symbols. `unlocatedLabel` names the dashed one in the app's terms. */
function stopRows(unlocatedLabel: string): string {
  const [line] = KEY_LINES;
  return [
    mapKeyRow(stopIcon(0, { ring: [line] }), t('stopType.stop')),
    mapKeyRow(stopIcon(1, { ring: [line] }), t('stopType.station')),
    mapKeyRow(stopIcon(1, { ring: KEY_LINES }), t('mapKey.interchange')),
    mapKeyRow(stopIcon(2), t('stopType.entrance')),
    mapKeyRow(stopIcon(3), t('mapKey.genericNode')),
    mapKeyRow(stopIcon(4), t('stopType.boardingArea')),
    mapKeyRow(stopIcon(0, { located: false }), unlocatedLabel),
  ].join('');
}

/** Key rows for every `pathway_mode`: its icon. */
export function pathwayKeyRows(): string {
  return Object.keys(MODE)
    .map((mode) => mapKeyRow(pathwayIcon(mode), modeName(mode)))
    .join('');
}

/** The key: Stops on the left, the app's own `title` and `rows` on the right. */
export function renderMapKey(options: {
  unlocatedLabel: string;
  title: string;
  rows: string;
}): string {
  return `
      <div class="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
        <div class="col-span-2 grid grid-cols-2 gap-x-6">
          <div class="font-semibold text-xs opacity-60 mb-1">${t('mapKey.stops')}</div>
          <div class="font-semibold text-xs opacity-60 mb-1">${options.title}</div>
        </div>
        <div class="flex flex-col gap-1">${stopRows(options.unlocatedLabel)}</div>
        <div class="flex flex-col gap-1">${options.rows}</div>
      </div>
    `;
}
