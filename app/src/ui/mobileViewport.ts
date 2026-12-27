// Give the 3D canvas the part of a touch screen available between the actual controls.
// Reading their bounds also accounts for safe-area insets, text size and wrapped toolbars.
export function fitMobileCanvas(canvas: HTMLElement, mobile: MediaQueryList) {
  const hud = document.querySelector<HTMLElement>('.hud')!;
  const actions = document.querySelector<HTMLElement>('.hud-controls')!;
  const tools = document.querySelector<HTMLElement>('.tools')!;
  const nav = document.getElementById('room-nav')!;
  const entries = document.getElementById('panel-entries')!;
  const banner = document.getElementById('share-banner')!;
  const panel = document.getElementById('side-drawer')!;
  function layout() {
    if (!mobile.matches) {
      for (const prop of ['top', 'bottom', 'left', 'right']) canvas.style.removeProperty(prop);
      return;
    }
    // Safari can pan the visual viewport to an input without resizing the layout viewport.
    // Express every edge in the absolute canvas's coordinate system, also during keyboard dismissal.
    const origin = document.documentElement.getBoundingClientRect();
    const height = document.documentElement.clientHeight;
    const width = document.documentElement.clientWidth;
    const visual = window.visualViewport;
    const keyboard = !!visual && visual.scale === 1 && height - visual.height > 120
      && panel.contains(document.activeElement) && document.activeElement?.matches('input,textarea');
    document.body.classList.toggle('keyboard-open', Boolean(keyboard));
    if (visual && keyboard) {
      document.body.style.setProperty('--visible-height', visual.height + 'px');
      document.body.style.setProperty('--keyboard-inset', Math.max(0, height - visual.height - visual.offsetTop) + 'px');
    }
    let top = 0, bottom = height, right = width;
    const gap = 5;
    for (const control of [hud, actions, tools, nav, entries, banner]) {
      if (panel.contains(control)) continue;
      const r = control.getBoundingClientRect();
      if (!r.height || !r.width) continue;
      if (control === banner && width > height && r.left - origin.left > width / 2) {
        right = Math.min(right, r.left - origin.left - gap);
        continue;
      }
      if (r.top - origin.top + r.height / 2 < height / 2) top = Math.max(top, r.bottom - origin.top + gap);
      else bottom = Math.min(bottom, r.top - origin.top - gap);
    }
    const sheet = panel.getBoundingClientRect();
    if (sheet.height && width > height && sheet.width < width * 0.8) right = sheet.left - origin.left - gap;
    else if (sheet.height && sheet.top - origin.top - top > 120) bottom = Math.min(bottom, sheet.top - origin.top - gap);
    canvas.style.top = Math.max(0, Math.min(top, height - 1)) + 'px';
    canvas.style.bottom = Math.max(0, height - Math.max(bottom, top + 1)) + 'px';
    canvas.style.left = 'env(safe-area-inset-left, 0px)';
    canvas.style.right = `max(env(safe-area-inset-right, 0px), ${Math.max(0, width - right)}px)`;
  }
  let pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; layout(); });
  }
  window.visualViewport?.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('scroll', schedule);
  window.addEventListener('scroll', schedule, { passive: true });
  panel.addEventListener('focusin', schedule);
  panel.addEventListener('focusout', schedule);
  const observer = new ResizeObserver(layout);
  for (const control of [hud, actions, tools, nav, entries, banner, panel, document.documentElement]) observer.observe(control);
  mobile.addEventListener('change', layout);
  layout();
  return layout;
}
