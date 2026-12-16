/**
 * A calendar input: a text box whose companion month grid is ours rather than
 * the browser's.
 *
 * The native `<input type="date">` is a calendar input, but it is one we cannot
 * say anything about. It insists on `YYYY-MM-DD` while GTFS stores `YYYYMMDD`
 * and a realtime alert window is a timestamp, so every caller wraps it in a
 * conversion at the boundary; it picks the week's first day from the browser's
 * locale, which is not a question an app should be unable to answer; and it
 * looks like the host OS rather than like the rest of the app. This module is
 * the same affordance with those three things handed in.
 *
 * What it does not do is hold the value. The anchor `<input>` holds and shows
 * the stored string verbatim, so it stays typeable and whatever already reads
 * `input.value` keeps working. The grid is an additional way to fill it in, not
 * a replacement for the box. That also means no display/storage split: a format
 * a person cannot read in the box is a sign the codec is wrong for the field,
 * not a reason for this module to grow a third format.
 *
 * It takes focus from nobody. Every mousedown inside the popover is prevented,
 * so an anchor that commits on blur - the inline editor does - does not commit
 * out from under a click on a day. The keyboard path is the input itself, which
 * is why the box stays typeable rather than going readonly.
 *
 * The same grid also renders open in place (`mountCalendar`), for a form that
 * shows its dates without a click: no anchor, no popover, no document
 * listeners; a pick selects the day where it is and the caller reads `value()`.
 *
 * Every string it renders is a number, a catalog string or an `Intl` name,
 * except the caller's highlight label, which is escaped.
 */

import { escapeHtml } from '../util/escape-html';
import { moduleState } from '../util/module-state';
import { t } from '../i18n/messages';
import { formatDate, weekdayName } from '../i18n/fmt';

/**
 * How the caller's stored date strings become days, and back.
 *
 * Both sides work in `Date`s pinned to UTC midnight: a calendar day is not an
 * instant, and reading a date-only value with local getters is how a day goes
 * missing west of Greenwich.
 */
export interface DateCodec {
  /** The stored string as a UTC-midnight Date, or null when it is not a date. */
  parse: (value: string) => Date | null;
  /** A UTC-midnight Date as the stored string. */
  format: (date: Date) => string;
}

/** `YYYY-MM-DD`, which is what a native date input speaks. */
export const ISO_DATE_CODEC: DateCodec = {
  parse: (value) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').trim());
    if (!match) {
      return null;
    }
    return utcDay(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  },
  format: (date) =>
    `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(
      date.getUTCMonth() + 1
    ).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`,
};

export interface CalendarDayInfo {
  disabled?: boolean;
  className?: string;
  title?: string;
}

export interface CalendarOptions {
  /** The currently stored value. Opens on its month; empty opens on today. */
  value: string;
  /** How to read and write that value. Required: there is no default format. */
  codec: DateCodec;
  /**
   * Which day the week starts on, 0 for Sunday through 6 for Saturday.
   *
   * Required for the same reason as `codec`. The three apps disagree and one of
   * them has not settled it yet, so this module refuses to hold an opinion.
   */
  weekStart: number;
  /** Days before this one, and after `max`, cannot be picked. */
  min?: string;
  max?: string;
  /**
   * A span of days to tint as a band, in the stored format, both ends
   * inclusive. Also turns on the legend under the grid, which names the band
   * with `label`.
   */
  highlight?: { start: string; end: string; label: string };
  /**
   * Per-day state, given the day in the stored format. `disabled` blocks the
   * pick, `className` tints the cell, `title` is its tooltip.
   */
  dayInfo?: (value: string) => CalendarDayInfo | null;
  /** Extra legend swatches, shown under the grid next to the band's. */
  legend?: { className: string; label: string }[];
  /** Offer a Clear button, for a field that is allowed to be empty. */
  allowEmpty?: boolean;
  /** A day was picked. Given the stored string, or '' from Clear. */
  onPick: (value: string) => void;
  /** The popover went away, for any reason, including a pick. */
  onClose?: () => void;
}

/** Class on the popover, for anyone styling or querying it. */
const POPOVER_CLASS = 'calendar-input-popover';

const shared = moduleState('ui/calendar-input', () => ({
  /**
   * The open popover's closer. Held here rather than found by class, so a
   * second open tears the first one's document listeners down with its DOM.
   */
  activeClose: null as (() => void) | null,
}));

/** Always six rows, so the popover does not resize as the months change. */
const GRID_CELLS = 42;

function utcDay(year: number, month0: number, day: number): Date {
  return new Date(Date.UTC(year, month0, day));
}

/** Today as a UTC-midnight Date, read off the user's wall clock. */
function todayUtc(): Date {
  const now = new Date();
  return utcDay(now.getFullYear(), now.getMonth(), now.getDate());
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

/** The day the grid's first cell shows, given the month and the week start. */
function gridStart(year: number, month0: number, weekStart: number): Date {
  const first = utcDay(year, month0, 1);
  const offset = (first.getUTCDay() - weekStart + 7) % 7;
  return addDays(first, -offset);
}

function renderGrid(
  year: number,
  month0: number,
  selected: Date | null,
  min: Date | null,
  max: Date | null,
  highlight: { start: Date; end: Date; label: string } | null,
  options: CalendarOptions
): string {
  const today = todayUtc();
  const start = gridStart(year, month0, options.weekStart);

  const headers = Array.from({ length: 7 }, (_, i) => {
    const label = weekdayName((options.weekStart + i) % 7).slice(0, 2);
    return `<div class="text-center text-[0.65rem] font-semibold text-base-content/50 pb-1">${label}</div>`;
  }).join('');

  const cells: string[] = [];
  for (let i = 0; i < GRID_CELLS; i++) {
    const day = addDays(start, i);
    const time = day.getTime();
    const outside = day.getUTCMonth() !== month0;
    const info = options.dayInfo?.(options.codec.format(day)) ?? null;
    const disabled =
      (min !== null && time < min.getTime()) ||
      (max !== null && time > max.getTime()) ||
      info?.disabled === true;

    // The band sits on a wrapper so the button's own states draw over it.
    // Rounded only where the range or the week row ends.
    const bandClasses: string[] = [];
    if (
      highlight &&
      time >= highlight.start.getTime() &&
      time <= highlight.end.getTime()
    ) {
      bandClasses.push('bg-primary/15');
      if (time === highlight.start.getTime() || i % 7 === 0) {
        bandClasses.push('rounded-l-field');
      }
      if (time === highlight.end.getTime() || i % 7 === 6) {
        bandClasses.push('rounded-r-field');
      }
    }

    const isSelected = selected !== null && time === selected.getTime();
    const classes = ['btn', 'btn-xs', 'w-full', 'px-0', 'relative'];
    classes.push(isSelected ? 'btn-primary font-bold' : 'btn-ghost');
    if (info?.className && !isSelected) {
      classes.push(info.className);
    }
    if (outside) {
      classes.push('opacity-40');
    }

    // Today is a dot under the number rather than a ring, so it can share a
    // cell with the selected day and still be seen.
    const todayDot =
      time === today.getTime()
        ? `<span class="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full ${
            isSelected ? 'bg-primary-content' : 'bg-primary'
          }"></span>`
        : '';

    cells.push(
      `<div class="${bandClasses.join(' ')}"><button type="button" class="${classes.join(' ')}" data-day="${i}"${
        info?.title ? ` title="${escapeHtml(info.title)}"` : ''
      }${disabled ? ' disabled' : ''}>${day.getUTCDate()}${todayDot}</button></div>`
    );
  }

  const extraLegend = (options.legend ?? [])
    .map(
      (entry) =>
        `<span class="flex items-center gap-1"><span class="inline-block w-3 h-3 rounded-sm ${escapeHtml(entry.className)}"></span>${escapeHtml(entry.label)}</span>`
    )
    .join('');
  const legend =
    highlight || extraLegend
      ? `<div class="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[0.65rem] text-base-content/60">
        ${highlight ? `<span class="flex items-center gap-1"><span class="inline-block w-3 h-3 rounded-sm bg-primary/15"></span>${escapeHtml(highlight.label)}</span>` : ''}
        ${extraLegend}
        <span class="flex items-center gap-1"><span class="inline-flex items-center justify-center w-3 h-3"><span class="w-1 h-1 rounded-full bg-primary"></span></span>${t('common.today')}</span>
      </div>`
      : '';

  // The feed-edge buttons are always there, and disabled without a range to
  // jump to.
  const edgeAttrs = (label: string): string => {
    const text = escapeHtml(highlight ? label : t('calendar.noFeedRange'));
    return `${highlight ? '' : 'disabled '}aria-label="${text}" title="${text}"`;
  };

  const clearButton = options.allowEmpty
    ? `<button type="button" class="btn btn-xs btn-ghost" data-nav="clear">${t('common.clear')}</button>`
    : '';

  return `
    <div class="flex items-center justify-between gap-1 mb-1">
      <span class="flex items-center">
        <button type="button" class="btn btn-xs btn-ghost" data-nav="feed-start" ${edgeAttrs(t('calendar.feedStart'))}>&#171;</button>
        <button type="button" class="btn btn-xs btn-ghost" data-nav="prev" aria-label="${t('calendar.prevMonth')}">&#8249;</button>
      </span>
      <span class="text-sm font-semibold">${formatDate(Date.UTC(year, month0, 1), { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>
      <span class="flex items-center">
        <button type="button" class="btn btn-xs btn-ghost" data-nav="next" aria-label="${t('calendar.nextMonth')}">&#8250;</button>
        <button type="button" class="btn btn-xs btn-ghost" data-nav="feed-end" ${edgeAttrs(t('calendar.feedEnd'))}>&#187;</button>
      </span>
    </div>
    <div class="grid grid-cols-7 gap-y-0.5">
      ${headers}
      ${cells.join('')}
    </div>
    ${legend}
    <div class="flex items-center justify-between pt-1">
      <button type="button" class="btn btn-xs btn-ghost text-primary" data-nav="today">${t('common.today')}</button>
      ${clearButton}
    </div>
  `;
}

/** The options' strings as days, parsed once per draw. */
interface ResolvedDays {
  selected: Date | null;
  min: Date | null;
  max: Date | null;
  highlight: { start: Date; end: Date; label: string } | null;
}

function resolveDays(options: CalendarOptions): ResolvedDays {
  const { codec } = options;
  const start = options.highlight ? codec.parse(options.highlight.start) : null;
  const end = options.highlight ? codec.parse(options.highlight.end) : null;
  return {
    selected: codec.parse(options.value),
    min: options.min ? codec.parse(options.min) : null,
    max: options.max ? codec.parse(options.max) : null,
    highlight:
      options.highlight && start && end
        ? { start, end, label: options.highlight.label }
        : null,
  };
}

/** A month grid drawn into `root`, with its navigation wired. */
interface Grid {
  /** Takes new options and redraws; a changed value moves to its month. */
  update: (options: CalendarOptions) => void;
}

/**
 * Draw the grid into `root` and handle its clicks. Month navigation stays
 * inside; a day, Today or Clear goes to `pick` with the stored string.
 */
function mountGrid(
  root: HTMLElement,
  initial: CalendarOptions,
  pick: (value: string) => void
): Grid {
  let options = initial;
  let days = resolveDays(options);
  const opensOn = days.selected ?? todayUtc();
  let year = opensOn.getUTCFullYear();
  let month0 = opensOn.getUTCMonth();

  const draw = (): void => {
    root.innerHTML = renderGrid(
      year,
      month0,
      days.selected,
      days.min,
      days.max,
      days.highlight,
      options
    );
  };

  root.addEventListener('click', (e) => {
    const button = (e.target as Element).closest(
      'button'
    ) as HTMLButtonElement | null;
    if (!button || button.disabled || !root.contains(button)) {
      return;
    }

    const nav = button.dataset.nav;
    if (nav === 'prev' || nav === 'next') {
      month0 += nav === 'prev' ? -1 : 1;
      if (month0 < 0) {
        month0 = 11;
        year--;
      } else if (month0 > 11) {
        month0 = 0;
        year++;
      }
      draw();
      return;
    }
    const { highlight } = days;
    if ((nav === 'feed-start' || nav === 'feed-end') && highlight) {
      const edge = nav === 'feed-start' ? highlight.start : highlight.end;
      year = edge.getUTCFullYear();
      month0 = edge.getUTCMonth();
      draw();
      return;
    }
    if (nav === 'today') {
      pick(options.codec.format(todayUtc()));
      return;
    }
    if (nav === 'clear') {
      pick('');
      return;
    }

    const index = Number(button.dataset.day);
    if (Number.isNaN(index)) {
      return;
    }
    pick(
      options.codec.format(
        addDays(gridStart(year, month0, options.weekStart), index)
      )
    );
  });

  draw();

  return {
    update: (next) => {
      const moved = next.value !== options.value;
      options = next;
      days = resolveDays(options);
      if (moved && days.selected) {
        year = days.selected.getUTCFullYear();
        month0 = days.selected.getUTCMonth();
      }
      draw();
    },
  };
}

/**
 * Open the month grid anchored to an element, and return a function that closes
 * it. Any popover already open is closed first.
 */
export function openCalendar(
  anchor: HTMLElement,
  options: CalendarOptions
): () => void {
  shared.activeClose?.();

  const popover = document.createElement('div');
  // Above the modal layer: this is a body child, so a z-index below a modal's
  // would hide it behind the modal whose form opened it.
  popover.className = `${POPOVER_CLASS} fixed z-[2000] w-64 p-2 bg-base-100 border border-base-300 rounded-lg shadow-lg`;

  mountGrid(popover, options, (value) => {
    close();
    options.onPick(value);
  });
  document.body.appendChild(popover);

  // Below the anchor, or above it when there is no room. Viewport coordinates,
  // since the popover is positioned `fixed`.
  const anchorRect = anchor.getBoundingClientRect();
  const height = popover.getBoundingClientRect().height;
  const below = anchorRect.bottom + 2;
  popover.style.top = `${
    below + height > window.innerHeight && anchorRect.top - height - 2 > 0
      ? anchorRect.top - height - 2
      : below
  }px`;
  popover.style.left = `${Math.max(
    4,
    Math.min(anchorRect.left, window.innerWidth - popover.offsetWidth - 4)
  )}px`;

  let closed = false;
  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    if (shared.activeClose === close) {
      shared.activeClose = null;
    }
    popover.remove();
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('keydown', onKeydown, true);
    document.removeEventListener('scroll', close, true);
    options.onClose?.();
  };

  const onOutside = (e: MouseEvent): void => {
    const target = e.target as Node;
    if (!popover.contains(target) && !anchor.contains(target)) {
      close();
    }
  };
  const onKeydown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      // Closes the popover only. Escape belongs to the innermost thing it can
      // dismiss, and inside a modal the same key closes the modal.
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (
      e.key === 'Enter' &&
      !(e.target instanceof Node && popover.contains(e.target))
    ) {
      // Enter in the anchor closes the popover instead of confirming the modal
      // behind it. Prevented, not stopped: the anchor's own Enter handler (an
      // inline editor committing) still has to run.
      e.preventDefault();
      close();
    }
  };

  // Keeps the anchor focused, so a click on a day is not swallowed by the
  // anchor's blur handler committing the edit first.
  popover.addEventListener('mousedown', (e) => e.preventDefault());

  shared.activeClose = close;
  document.addEventListener('mousedown', onOutside, true);
  document.addEventListener('keydown', onKeydown, true);
  // A scrolling ancestor would leave the popover behind, anchored to nothing.
  // A frame late, because focusing the anchor can scroll it into view and that
  // scroll must not close the popover the same focus just opened.
  requestAnimationFrame(() => {
    if (!closed) {
      document.addEventListener('scroll', close, true);
    }
  });

  return close;
}

/** Options for a grid drawn in place: no anchor, so nothing closes it. */
export type InlineCalendarOptions = Omit<CalendarOptions, 'onClose'>;

/** A month grid that stays open in its container. */
export interface InlineCalendar {
  /** The picked day in the stored format, '' when none. */
  value: () => string;
  /**
   * Change any option and redraw: a value typed elsewhere, or a `min` that
   * follows another calendar's pick. A changed value moves to its month.
   */
  update: (changes: Partial<Omit<InlineCalendarOptions, 'onPick'>>) => void;
}

/**
 * Draw the month grid open inside `container`, replacing its contents. A pick
 * selects the day in place and then calls `onPick`. It holds no document
 * listeners, so removing the container is all the teardown it needs.
 */
export function mountCalendar(
  container: HTMLElement,
  options: InlineCalendarOptions
): InlineCalendar {
  let current: CalendarOptions = options;
  container.classList.add('w-64');
  const grid = mountGrid(container, current, (value) => {
    current = { ...current, value };
    grid.update(current);
    options.onPick(value);
  });
  return {
    value: () => current.value,
    update: (changes) => {
      current = { ...current, ...changes };
      grid.update(current);
    },
  };
}

export interface CalendarInputOptions extends Omit<
  CalendarOptions,
  'value' | 'onPick'
> {
  /** Runs after a pick has been written to the input. */
  onPick?: (value: string) => void;
}

/**
 * Wire an `<input>` so that clicking it opens the grid and a pick writes the
 * stored string into it.
 *
 * The input keeps whatever type and classes it already has. Returns a function
 * that closes the popover, for an owner that tears the input out itself.
 */
export function attachCalendarInput(
  input: HTMLInputElement,
  options: CalendarInputOptions
): () => void {
  let close: (() => void) | null = null;

  const open = (): void => {
    if (close) {
      return;
    }
    close = openCalendar(input, {
      ...options,
      value: input.value,
      onPick: (value) => {
        input.value = value;
        options.onPick?.(value);
      },
      onClose: () => {
        close = null;
        options.onClose?.();
      },
    });
  };

  input.addEventListener('focus', open);
  input.addEventListener('click', open);

  return () => close?.();
}
