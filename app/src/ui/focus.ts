// The map stays pointer-accessible alongside a drawer. Keyboard navigation is
// scoped to the innermost open surface, including after its contents change.
export function focusable(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[hidden],[inert]') &&
      (!el.closest('details:not([open])') || el.matches('summary')) &&
      el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
}

export function reveal(el?: Element | null) {
  if (!(el instanceof HTMLElement)) return;
  el.focus({ preventScroll: true });
  if (el.closest('.drawer-body, .sh-dialog-body, .project-dialog, .sun-panel')) {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }
}

// Browsers may blur a disabled button after this render has finished. Enable
// the next target and move focus before disabling the old one.
export function updateButtonGroup(states: [HTMLButtonElement, boolean][], fallback: Element | null) {
  for (const [button, enabled] of states) if (enabled && button.disabled) button.disabled = false;
  if (states.some(([button, enabled]) => !enabled && button === document.activeElement)) {
    reveal(states.find(([, enabled]) => enabled)?.[0] ?? fallback);
  }
  for (const [button, enabled] of states) if (!enabled && !button.disabled) button.disabled = true;
}

export function nextIndex(index: number, count: number, backwards: boolean) {
  if (index === -1) return backwards ? count - 1 : 0;
  return (index + (backwards ? -1 : 1) + count) % count;
}

export function cycleFocus(event: KeyboardEvent, root: HTMLElement) {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
  const list = focusable(root);
  if (!list.length) return;
  event.preventDefault();
  reveal(list[nextIndex(list.indexOf(document.activeElement as HTMLElement), list.length, event.shiftKey)]);
}

// When scrolling a long list manually, preserve the scroll position. If the
// focused row left the viewport, move focus to the nearest fully visible row.
export function keepFocusVisible(root: HTMLElement) {
  root.addEventListener('scrollend', event => {
    const scroller = event.target, active = document.activeElement;
    if (!(scroller instanceof HTMLElement) || !active || !scroller.contains(active)) return;
    const frame = scroller.getBoundingClientRect();
    const fits = (box: DOMRect) => box.top >= frame.top && box.bottom <= frame.bottom;
    const box = active.getBoundingClientRect();
    if (fits(box)) return;
    const candidates = focusable(scroller).filter(node => fits(node.getBoundingClientRect()));
    const next = box.top < frame.top ? candidates[0] : candidates.at(-1);
    (next ?? focusable(root)[0])?.focus({ preventScroll: true });
  }, true);
}
