/**
 * Building blocks for a help page's map key: SVG swatches, one labelled row
 * per symbol, and the two-column layout with the shared Stops column.
 */

import { t } from '../i18n/messages';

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

/** A line symbol, dashed when `dash` is given (in line widths, as on the map). */
export function mapKeyLine(
  color: string,
  dash: number[] | null = null
): string {
  // The swatch stroke is 3px wide.
  const dashAttr = dash
    ? ` stroke-dasharray="${dash.map((d) => d * 3).join(' ')}"`
    : ' stroke-linecap="round"';
  return `<svg width="20" height="14" viewBox="0 0 20 14" style="flex-shrink:0"><line x1="2" y1="7" x2="18" y2="7" stroke="${color}" stroke-width="3"${dashAttr}/></svg>`;
}

/** Alert marker fill and mark colour by severity, on the map and in the key. */
export const ALERT_MARKER_COLORS = {
  severe: { fill: '#dc2626', mark: '#ffffff' },
  warning: { fill: '#f59e0b', mark: '#0f172a' },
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
  return `<svg width="14" height="14" viewBox="0 0 14 14" style="flex-shrink:0"><circle cx="7" cy="7" r="6.5" fill="${ring}"/><circle cx="7" cy="7" r="4.5" fill="#ffffff"/><circle cx="7" cy="7" r="3.5" fill="#64748b"/></svg>`;
}

/** The route badge beside a vehicle. */
function mapKeyBadge(): string {
  return `<svg width="22" height="14" viewBox="0 0 22 14" style="flex-shrink:0"><rect x="0.75" y="0.75" width="20.5" height="12.5" rx="6.25" fill="${KEY_VEHICLE_FILL}" stroke="#ffffff" stroke-width="1.5"/><text x="11" y="10.5" text-anchor="middle" font-size="9" font-weight="700" font-family="system-ui, sans-serif" fill="#ffffff">12</text></svg>`;
}

/** The alert marker over a stop. */
function mapKeyAlert(severity: keyof typeof ALERT_MARKER_COLORS): string {
  const { fill, mark } = ALERT_MARKER_COLORS[severity];
  return `<svg width="14" height="14" viewBox="0 0 14 14" style="flex-shrink:0"><rect x="0.5" y="0.5" width="13" height="13" rx="4" fill="#0f172a"/><rect x="1.5" y="1.5" width="11" height="11" rx="3" fill="${fill}" stroke="#ffffff" stroke-width="1"/><text x="7" y="10.5" text-anchor="middle" font-size="10" font-weight="800" font-family="system-ui, sans-serif" fill="${mark}">${severity === 'info' ? 'i' : '!'}</text></svg>`;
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
const KEY_SOFT = '#4f596a';
const KEY_INK = '#1b1f27';

/** A station where two lines meet: its ring in halves. */
function mapKeyInterchange(): string {
  const [left, right] = KEY_LINES;
  return keySwatch(
    `<g fill="#ffffff" stroke-width="2.4"><path d="M7 1.8a5.2 5.2 0 0 0 0 10.4" stroke="${left}"/><path d="M7 1.8a5.2 5.2 0 0 1 0 10.4" stroke="${right}"/></g>`
  );
}

function mapKeyEntrance(): string {
  return keySwatch(
    `<circle cx="7" cy="7" r="5.6" fill="#ffffff" stroke="${KEY_INK}" stroke-width="1.2"/><path d="M4.8 9.2l4.6-4.6M5.9 4.6h3.5v3.5" fill="none" stroke="${KEY_INK}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

/**
 * The stop symbols, as `map/stop-marker-style.ts` draws them. `unlocatedLabel`
 * names the grey-ringed stop, which each app describes in its own terms.
 */
function stopRows(unlocatedLabel: string): string {
  const [line] = KEY_LINES;
  return [
    mapKeyRow(mapKeyCircle('#ffffff', line, 3, 1.4), t('stopType.stop')),
    mapKeyRow(mapKeyCircle('#ffffff', line, 4.4, 2), t('stopType.station')),
    mapKeyRow(mapKeyInterchange(), t('mapKey.interchange')),
    mapKeyRow(mapKeyEntrance(), t('stopType.entrance')),
    mapKeyRow(
      mapKeyCircle(KEY_SOFT, KEY_SOFT, 2.4, 1),
      t('mapKey.genericNode')
    ),
    mapKeyRow(
      mapKeyCircle('#ffffff', KEY_SOFT, 2.6, 1.2),
      t('stopType.boardingArea')
    ),
    mapKeyRow(mapKeyCircle('#ffffff', '#9ca3af', 3.4, 1.6), unlocatedLabel),
  ].join('');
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
