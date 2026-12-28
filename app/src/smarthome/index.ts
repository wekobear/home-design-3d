import '../styles/smarthome.css';
import { Adapter } from './adapter';
import { readSettings } from './protocol';
import { sceneSmartLayer, type Context } from './sceneSmartLayer';
import { smartHomeDrawer } from './smartHomeDrawer';
import { showPreview } from './dialogs';
import type { View } from './types';

export function mountSmartHomeModule(ctx: Context, close: () => void) {
  const view: View = { tab:'lights',room:'living',channel:'main',fov:new Set() };
  let active = false, started = false, frame = 0, lastFrame = 0, lastReadout = 0;
  let layer: ReturnType<typeof sceneSmartLayer> | undefined;
  const adapter = new Adapter(() => {
    if (!active) return;
    drawer.update();
    layer?.illuminate(adapter.state);
    ctx.requestRender();
  });
  const drawer = smartHomeDrawer(adapter, view, close, () => {
    // Keep the pins in sync with the selected pane even if the next animation
    // frame is delayed. Reuse the existing loop instead of starting another.
    if (!active) return;
    layer?.frame(adapter.state, view, adapter.settings, performance.now());
    ctx.requestRender();
  });
  window.addEventListener('smart-home:snapshot',e => {
    if (active && e instanceof CustomEvent) adapter.inject(e.detail);
  });

  function draw(now: number) {
    if (!active) return;
    frame = requestAnimationFrame(draw);
    if (now - lastFrame < 30) return;
    lastFrame = now;
    adapter.tick(Date.now());
    if (now - lastReadout >= 500) {
      lastReadout = now;
      drawer.update();
    }
    layer!.frame(adapter.state,view,adapter.settings,now);
    ctx.requestRender();
  }

  function activate(on: boolean) {
    if (on === active) return;
    active = on;
    if (!on) {
      cancelAnimationFrame(frame);
      layer?.close();
      if (adapter.settings.source !== 'demo') {
        adapter.dispose();
        started = false;
      }
      return;
    }
    layer ??= sceneSmartLayer(ctx,id => showPreview(id,adapter));
    layer.open();
    if (!started) {
      started = true;
      try { void adapter.connect(readSettings(localStorage)); }
      catch { /* The in-memory demo remains usable when storage is blocked. */ }
    }
    layer.illuminate(adapter.state);
    if (adapter.state.source === 'demo') adapter.resumeDemo();
    drawer.open();
    draw(performance.now());
  }

  return { panel: drawer.root, activate };
}
