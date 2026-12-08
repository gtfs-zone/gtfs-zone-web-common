/**
 * "... and N more": a button that stands in for the rest of a list and
 * expands it in place.
 *
 * The markup is a host element holding the button (the button itself, or an
 * ancestor marked `data-more-host`, such as a list item), followed by sibling
 * elements marked `data-more-rest` and hidden. `expandMore` reveals those
 * siblings and removes the host. `showModal` and the instance list expand on
 * click; any other host binds `bindMoreButtons`.
 */

import { t } from '../i18n/messages';

/** The button, labelled "... and {count} more". */
export function renderMoreButton(count: number): string {
  return `<button type="button" class="link link-hover" data-more>${t('list.andMore', { count })}</button>`;
}

/**
 * Inline text: `shown`, then the button, then `rest` hidden. All three are
 * HTML, already escaped; `rest` carries its own leading separator.
 */
export function renderMoreText(
  shown: string,
  rest: string,
  count: number
): string {
  if (count <= 0) {
    return shown + rest;
  }
  return `${shown} ${renderMoreButton(count)}<span hidden data-more-rest>${rest}</span>`;
}

/**
 * List items: the first `limit` of `items` (each an `<li>` already), then a
 * button item, then the rest hidden.
 */
export function renderMoreItems(items: string[], limit: number): string {
  if (items.length <= limit) {
    return items.join('');
  }
  const rest = items
    .slice(limit)
    .map((item) => item.replace(/^<li\b/, '<li hidden data-more-rest'));
  return `${items.slice(0, limit).join('')}<li data-more-host>${renderMoreButton(items.length - limit)}</li>${rest.join('')}`;
}

/** Reveals what `button` stands in for and removes it. */
export function expandMore(button: HTMLElement): void {
  const host = button.closest<HTMLElement>('[data-more-host]') ?? button;
  const revealed: HTMLElement[] = [];
  let next = host.nextElementSibling;
  while (next instanceof HTMLElement && next.hasAttribute('data-more-rest')) {
    next.hidden = false;
    next.removeAttribute('data-more-rest');
    revealed.push(next);
    next = next.nextElementSibling;
  }
  // Focus would fall to the body with the button gone; keep it in the list.
  const hadFocus = host.contains(host.ownerDocument.activeElement);
  host.remove();
  if (hadFocus) {
    revealed
      .map((el) =>
        el.matches('a[href], button')
          ? el
          : el.querySelector<HTMLElement>('a[href], button')
      )
      .find((el): el is HTMLElement => el !== null)
      ?.focus();
  }
}

/** The `data-more` button an event came from, if any. */
export function moreButtonOf(event: Event): HTMLElement | null {
  return event.target instanceof Element
    ? event.target.closest<HTMLElement>('[data-more]')
    : null;
}

/** Expands every "... and N more" clicked inside `root`. Returns the unbind. */
export function bindMoreButtons(root: HTMLElement): () => void {
  const onClick = (event: Event): void => {
    const button = moreButtonOf(event);
    if (button && root.contains(button)) {
      expandMore(button);
    }
  };
  root.addEventListener('click', onClick);
  return () => root.removeEventListener('click', onClick);
}
