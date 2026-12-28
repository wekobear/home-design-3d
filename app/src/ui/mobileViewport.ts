// A release may precede the resize event. Also remember intermediate
// resizes so rotating back cannot revive an abandoned tap.
let width = 0, height = 0, revision = 0;
export function viewportRevision() {
  if (width !== innerWidth || height !== innerHeight) {
    width = innerWidth;
    height = innerHeight;
    revision++;
  }
  return revision;
}

// The compatibility click is hit-tested against the *new* layout, even
// after pointer capture. Cancel that default on the original touch target
// only, leaving stationary native controls and subsequent touches alone.
function guardLayoutChange(e: TouchEvent) {
  const source = e.target;
  if (!(source instanceof Element)) return;
  const start = viewportRevision();
  const ids = new Set(Array.from(e.changedTouches, t => t.identifier));
  const finish = (end: Event) => {
    for (const t of Array.from((end as TouchEvent).changedTouches)) {
      if (ids.delete(t.identifier) && end.type === 'touchend' && end.cancelable && start !== viewportRevision()) {
        end.preventDefault();
      }
    }
    if (!ids.size) {
      source.removeEventListener('touchend', finish);
      source.removeEventListener('touchcancel', finish);
    }
  };
  source.addEventListener('touchend', finish, { passive: false });
  source.addEventListener('touchcancel', finish);
}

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
  window.addEventListener('resize', viewportRevision);
  for (const control of [canvas, hud, tools, nav, entries, banner, panel]) {
    control.addEventListener('touchstart', guardLayoutChange, { capture: true, passive: true });
  }
  let lighting: HTMLElement | null = null;
  function layout() {
    if (!mobile.matches) {
      document.body.classList.remove('keyboard-open');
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
    // The lighting panel mounts after the canvas. Its actual height varies by tab,
    // safe area and whether the read-only share strip is present.
    if (!lighting) {
      lighting = document.getElementById('sun-panel');
      if (lighting) {
        observer.observe(lighting);
        lighting.addEventListener('touchstart', guardLayoutChange, { capture: true, passive: true });
      }
    }
    const sun = lighting?.getBoundingClientRect();
    const compactLandscape = width > height && height <= 530;
    for (const control of [hud, actions, tools, nav, entries, banner]) {
      if (panel.contains(control)) continue;
      if (sun?.height && control !== hud && control !== actions) continue;
      if (control === tools && compactLandscape && document.body.matches('.inside-room,.view-paper')) continue;
      const r = control.getBoundingClientRect();
      if (!r.height || !r.width) continue;
      if (control === banner && width > height && r.left - origin.left > width / 2) {
        right = Math.min(right, r.left - origin.left - gap);
        continue;
      }
      if (r.top - origin.top + r.height / 2 < height / 2) top = Math.max(top, r.bottom - origin.top + gap);
      else bottom = Math.min(bottom, r.top - origin.top - gap);
    }
    if (sun?.height) {
      if (compactLandscape) right = sun.left - origin.left - gap;
      else bottom = sun.top - origin.top - gap;
    }
    const sheet = panel.getBoundingClientRect();
    if (sheet.height && width > height && sheet.width < width * 0.8) right = sheet.left - origin.left - gap;
    else if (sheet.height && sheet.top - origin.top - top > 120) bottom = Math.min(bottom, sheet.top - origin.top - gap);
    const style = document.body.style;
    style.setProperty('--canvas-top', top + 'px');
    style.setProperty('--canvas-bottom', (height - bottom) + 'px');
    style.setProperty('--canvas-right', (width - right) + 'px');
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
