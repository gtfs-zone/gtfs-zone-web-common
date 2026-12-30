/**
 * Portal-based positioning for field label tooltips.
 *
 * `renderFieldLabelContent` (src/utils/field-component.ts) renders tooltips
 * inside scrollable ancestors: page content, modal bodies, and table wrappers
 * all set `overflow-y-auto`/`overflow-x-auto` (see browse-navigation.ts,
 * modal-utils.ts, timetable-renderer.ts, editable-table.ts). DaisyUI's CSS
 * tooltip positions `.tooltip-content` as `position: absolute` relative to
 * the trigger, which gets clipped by any of those ancestors whenever the
 * tooltip (up to 36rem wide) doesn't fit in the available space.
 *
 * This module sidesteps all ancestor clipping by portaling the tooltip
 * content to a host element in `document.body` as `position: fixed`, positioned from the
 * trigger's `getBoundingClientRect()` and clamped to the viewport. It applies
 * to every element with the `.field-tooltip-trigger` class and a
 * `data-tooltip-content` attribute holding the tooltip's HTML, and to every
 * element with a `title`, so the browser's own tooltip never shows.
 *
 * The host stays in place for the life of the page. A tooltip added to and
 * removed from `body` itself would move `:last-child` on the open modal each
 * time, and with it restyle everything in the modal.
 *
 * A `title` is read at hover / focus time, so one set later by code or by a
 * MapLibre control is covered too. While its element is hovered or focused
 * the text moves into `data-tip-text` and `title` is removed; it is put back
 * when the pointer or focus leaves. The text is shown escaped, line breaks
 * kept. An element with no text content and no `aria-label`, on itself or a
 * descendant, gets the text as `aria-label` meanwhile, so its accessible name
 * does not go away. A wrapper around a named control (the `title` sits on a
 * wrapper where the control can be disabled, as a disabled button gets no
 * pointer events) is left alone.
 */

import { moduleState } from './module-state';

const HTML_TRIGGER_SELECTOR = '.field-tooltip-trigger[data-tooltip-content]';
const TRIGGER_SELECTOR = `${HTML_TRIGGER_SELECTOR}, [title], [data-tip-text]`;
const TIP_TEXT_ATTR = 'data-tip-text';
// Marks an `aria-label` this module added, so release removes only its own.
const TIP_ARIA_ATTR = 'data-tip-aria';
const PORTAL_CLASS = 'field-tooltip-portal';
const HOST_CLASS = 'field-tooltip-host';
const VIEWPORT_MARGIN = 8;
const HIDE_DELAY_MS = 100;
// A pointer resting this long shows the tooltip; one passing over does not.
const SHOW_DELAY_MS = 150;

const shared = moduleState('util/tooltip-position', () => ({
  host: null as HTMLDivElement | null,
  activePortal: null as HTMLDivElement | null,
  activeTrigger: null as HTMLElement | null,
  hideTimeoutId: null as ReturnType<typeof setTimeout> | null,
  showTimeoutId: null as ReturnType<typeof setTimeout> | null,
  // The element whose `title` is moved into `data-tip-text` right now.
  heldElement: null as HTMLElement | null,
  heldObserver: null as MutationObserver | null,
  initialized: false,
}));

/**
 * Move `el`'s `title` into `data-tip-text` so the browser does not show it.
 * Releases whichever element was held before.
 */
function holdTitle(el: HTMLElement): void {
  if (shared.heldElement !== el) {
    releaseTitle();
  }
  const title = el.getAttribute('title');
  if (title === null) {
    return;
  }
  el.setAttribute(TIP_TEXT_ATTR, title);
  el.removeAttribute('title');
  if (
    !el.hasAttribute('aria-label') &&
    !el.textContent?.trim() &&
    !el.querySelector('[aria-label]')
  ) {
    el.setAttribute('aria-label', title);
    el.setAttribute(TIP_ARIA_ATTR, '');
  } else if (el.hasAttribute(TIP_ARIA_ATTR)) {
    el.setAttribute('aria-label', title);
  }
  if (shared.heldElement === el) {
    return;
  }
  shared.heldElement = el;
  // Code that sets `title` again while the element is held (a button whose
  // label follows its state) is moved too, and the open tooltip follows.
  shared.heldObserver = new MutationObserver(() => {
    if (!el.hasAttribute('title')) {
      return;
    }
    holdTitle(el);
    if (shared.activeTrigger === el && shared.activePortal) {
      shared.activePortal.textContent = el.getAttribute(TIP_TEXT_ATTR) ?? '';
      positionPortal(el, shared.activePortal);
    }
  });
  shared.heldObserver.observe(el, {
    attributes: true,
    attributeFilter: ['title'],
  });
}

/** Put the held element's `title` back. */
function releaseTitle(): void {
  const el = shared.heldElement;
  if (!el) {
    return;
  }
  shared.heldObserver?.disconnect();
  shared.heldObserver = null;
  shared.heldElement = null;
  const text = el.getAttribute(TIP_TEXT_ATTR);
  if (text !== null) {
    el.setAttribute('title', text);
    el.removeAttribute(TIP_TEXT_ATTR);
  }
  if (el.hasAttribute(TIP_ARIA_ATTR)) {
    el.removeAttribute('aria-label');
    el.removeAttribute(TIP_ARIA_ATTR);
  }
}

function isHtmlTrigger(el: Element): boolean {
  return el.matches(HTML_TRIGGER_SELECTOR);
}

function inPortal(target: EventTarget | null): boolean {
  return target instanceof Node && !!shared.activePortal?.contains(target);
}

function clearHideTimeout(): void {
  if (shared.hideTimeoutId !== null) {
    clearTimeout(shared.hideTimeoutId);
    shared.hideTimeoutId = null;
  }
}

function clearShowTimeout(): void {
  if (shared.showTimeoutId !== null) {
    clearTimeout(shared.showTimeoutId);
    shared.showTimeoutId = null;
  }
}

function portalHost(): HTMLDivElement {
  if (!shared.host?.isConnected) {
    shared.host = document.createElement('div');
    shared.host.className = `${HOST_CLASS} contents`;
    document.body.appendChild(shared.host);
  }
  return shared.host;
}

function removePortal(): void {
  if (shared.activePortal) {
    shared.activePortal.remove();
    shared.activePortal = null;
  }
}

function hidePortal(): void {
  clearHideTimeout();
  clearShowTimeout();
  removePortal();
  shared.activeTrigger = null;
  releaseTitle();
}

function scheduleHide(): void {
  clearHideTimeout();
  shared.hideTimeoutId = setTimeout(hidePortal, HIDE_DELAY_MS);
}

function positionPortal(trigger: HTMLElement, portal: HTMLDivElement): void {
  const triggerRect = trigger.getBoundingClientRect();
  const portalRect = portal.getBoundingClientRect();

  // Prefer below the trigger, flip above if it doesn't fit, otherwise clamp.
  let top = triggerRect.bottom + VIEWPORT_MARGIN;
  if (top + portalRect.height > window.innerHeight - VIEWPORT_MARGIN) {
    const above = triggerRect.top - VIEWPORT_MARGIN - portalRect.height;
    top =
      above >= VIEWPORT_MARGIN
        ? above
        : Math.max(
            VIEWPORT_MARGIN,
            window.innerHeight - VIEWPORT_MARGIN - portalRect.height
          );
  }

  // Center horizontally on the trigger, clamped within the viewport.
  let left = triggerRect.left + triggerRect.width / 2 - portalRect.width / 2;
  left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(left, window.innerWidth - portalRect.width - VIEWPORT_MARGIN)
  );

  portal.style.top = `${top}px`;
  portal.style.left = `${left}px`;
}

function showPortal(trigger: HTMLElement): void {
  clearHideTimeout();
  clearShowTimeout();
  if (shared.activeTrigger === trigger) {
    return;
  }
  hidePortal();
  holdTitle(trigger);

  // An HTML trigger shows its markup; any other shows its `title` as text.
  const html = isHtmlTrigger(trigger)
    ? trigger.dataset.tooltipContent
    : undefined;
  const text = html ? undefined : trigger.getAttribute(TIP_TEXT_ATTR);
  // Remembered even with nothing to show, so the title stays held while the
  // pointer is on the element.
  shared.activeTrigger = trigger;
  if (!html && !text) {
    return;
  }

  const portal = document.createElement('div');
  // z-index sits above DaisyUI's modal layer (999) so tooltips triggered
  // inside a modal aren't painted behind it.
  portal.className = `${PORTAL_CLASS} fixed z-[2000] max-w-[36rem] max-h-[60vh] overflow-y-auto overflow-x-hidden text-left text-xs font-normal leading-snug ${html ? 'whitespace-normal' : 'whitespace-pre-line'} p-3 rounded-field bg-neutral text-neutral-content pointer-events-auto`;
  if (html) {
    portal.innerHTML = html;
  } else {
    portal.textContent = text ?? '';
  }
  portal.addEventListener('pointerenter', clearHideTimeout);
  portal.addEventListener('pointerleave', scheduleHide);

  portalHost().appendChild(portal);
  shared.activePortal = portal;
  positionPortal(trigger, portal);
}

// Element, not HTMLElement: a trigger's content is often an inline SVG icon,
// and the pointer lands on the SVGElement, which is not an HTMLElement.
// Elements inside an open tooltip are never triggers themselves.
function findTrigger(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element) || target.closest(`.${PORTAL_CLASS}`)) {
    return null;
  }
  return target.closest<HTMLElement>(TRIGGER_SELECTOR);
}

function handlePointerOver(event: PointerEvent): void {
  const trigger = findTrigger(event.target);
  if (!trigger) {
    // The trigger can be re-rendered away under the pointer, which then
    // never leaves it: any other element hides the tooltip.
    if (shared.activeTrigger && !inPortal(event.target)) {
      scheduleHide();
    }
    return;
  }
  clearHideTimeout();
  if (shared.activeTrigger === trigger) {
    return;
  }
  // The title moves at once: the browser's own tooltip must not win the
  // race against the show delay.
  holdTitle(trigger);
  // With a tooltip already open, moving to another trigger swaps at once.
  if (shared.activePortal) {
    showPortal(trigger);
    return;
  }
  clearShowTimeout();
  shared.showTimeoutId = setTimeout(() => {
    shared.showTimeoutId = null;
    showPortal(trigger);
  }, SHOW_DELAY_MS);
}

function handlePointerOut(event: PointerEvent): void {
  const trigger = findTrigger(event.target);
  if (!trigger) {
    return;
  }
  // Don't hide if the pointer moved to a descendant still within the trigger.
  const related = event.relatedTarget;
  if (related instanceof Element && trigger.contains(related)) {
    return;
  }
  clearShowTimeout();
  scheduleHide();
}

// A press hides a `title` tooltip like the browser's own; the title stays
// held until the pointer leaves, so the browser's does not appear instead.
// HTML triggers stay open: a tap on one is how touch opens it.
function handlePointerDown(event: PointerEvent): void {
  const held = shared.heldElement;
  if (!held || isHtmlTrigger(held) || inPortal(event.target)) {
    return;
  }
  clearShowTimeout();
  removePortal();
}

// A `title` tooltip shows on keyboard focus only, not on the focus a click
// gives a button.
function handleFocusIn(event: FocusEvent): void {
  const trigger = findTrigger(event.target);
  if (!trigger) {
    return;
  }
  if (isHtmlTrigger(trigger) || trigger.matches(':focus-visible')) {
    showPortal(trigger);
  }
}

function handleFocusOut(event: FocusEvent): void {
  const trigger = findTrigger(event.target);
  if (trigger && trigger === shared.activeTrigger) {
    scheduleHide();
  }
}

function handleViewportChange(): void {
  if (!shared.activeTrigger || !shared.activePortal) {
    return;
  }
  if (!shared.activeTrigger.isConnected) {
    hidePortal();
    return;
  }
  const rect = shared.activeTrigger.getBoundingClientRect();
  const stillVisible =
    rect.bottom > 0 &&
    rect.top < window.innerHeight &&
    rect.right > 0 &&
    rect.left < window.innerWidth;
  if (!stillVisible) {
    hidePortal();
    return;
  }
  positionPortal(shared.activeTrigger, shared.activePortal);
}

/**
 * Register the document-level delegated listeners that drive the portal
 * tooltips: field labels, `.field-tooltip-trigger` and every `title`. Safe to
 * call more than once; only registers listeners once per page load.
 */
export function initFieldTooltipPortal(): void {
  if (shared.initialized) {
    return;
  }
  shared.initialized = true;
  portalHost();
  document.addEventListener('pointerover', handlePointerOver);
  document.addEventListener('pointerout', handlePointerOut);
  document.addEventListener('pointerdown', handlePointerDown, true);
  document.addEventListener('focusin', handleFocusIn);
  document.addEventListener('focusout', handleFocusOut);
  window.addEventListener('scroll', handleViewportChange, true);
  window.addEventListener('resize', handleViewportChange);
}
