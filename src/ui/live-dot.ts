/**
 * The live indicator: a green dot with a glow that pulses, shown beside
 * anything fed by realtime data that is currently arriving. Returns an HTML
 * string.
 */

import { t } from '../i18n/messages';
import { escapeHtml } from '../util/escape-html';

type LiveDotSize = 'xs' | 'sm' | 'md';

// Literal class names, so Tailwind's source scan keeps them.
const SIZE_CLASS: Record<LiveDotSize, string> = {
  xs: 'status-xs',
  sm: 'status-sm',
  md: 'status-md',
};

interface LiveDotOptions {
  size?: LiveDotSize;
  /** Hover and screen-reader text; defaults to "Live data". */
  title?: string;
}

/** Two stacked daisyUI `status` dots: the solid one, and one that pings behind it. */
export function liveDot(options: LiveDotOptions = {}): string {
  const size = SIZE_CLASS[options.size ?? 'sm'];
  const title = escapeHtml(options.title ?? t('live.title'));
  return `<span class="inline-grid shrink-0 place-items-center *:[grid-area:1/1]" role="img" title="${title}" aria-label="${title}"><span class="status status-success ${size} motion-safe:animate-ping"></span><span class="status status-success ${size} shadow-[0_0_6px_var(--color-success)]"></span></span>`;
}
