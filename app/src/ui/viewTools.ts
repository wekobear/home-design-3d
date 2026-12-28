import { icon } from './icons';
import type { ViewMode } from '../scene/camera';

export function createViewTools(actions: {
  mode: (mode: ViewMode) => void;
  zoom: (factor: number) => void;
  fit: () => void;
  walls: (full: boolean) => void;
  fittings: (visible: boolean) => void;
  labels: (visible: boolean) => void;
  initialLabels: boolean;
}) {
  const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
  const walls = button('btn-toggle-walls');
  const fittings = button('btn-fittings');
  const focus = button('btn-focus');
  const labels = button('btn-toggle-labels');
  const caption = (node: HTMLButtonElement, text: string) => {
    const span = document.createElement('span');
    span.className = 'tool-name';
    span.textContent = text;
    span.setAttribute('aria-hidden', 'true');
    node.append(span);
  };
  const toggle = (node: HTMLButtonElement, pressed: boolean, label: string) => {
    node.setAttribute('aria-pressed', String(pressed));
    node.setAttribute('aria-label', label);
  };
  const setLabels = (visible: boolean) => {
    const label = visible ? '隐藏标签' : '显示标签';
    toggle(labels, visible, label);
    labels.replaceChildren(icon('tag'));
    caption(labels, '标签');
    actions.labels(visible);
  };
  for (const node of document.querySelectorAll<HTMLButtonElement>('button[data-icon]')) {
    node.prepend(icon(node.dataset.icon!));
  }
  const modes = document.querySelectorAll<HTMLButtonElement>('button[data-mode]');
  for (const node of modes) node.addEventListener('click', () => actions.mode(node.dataset.mode as ViewMode));
  button('btn-zoom-in').onclick = () => actions.zoom(1.22);
  button('btn-zoom-out').onclick = () => actions.zoom(1 / 1.22);
  button('btn-fit').onclick = actions.fit;
  labels.onclick = () => setLabels(labels.getAttribute('aria-pressed') !== 'true');
  setLabels(actions.initialLabels);
  caption(walls, '墙体');
  caption(fittings, '柜体');
  caption(button('btn-fit'), '复位');
  caption(button('btn-zoom-in'), '放大');
  caption(button('btn-zoom-out'), '缩小');
  caption(focus, '净览');
  fittings.onclick = () => {
    const visible = fittings.getAttribute('aria-pressed') !== 'true';
    toggle(fittings, visible, visible ? '隐藏柜体和厨卫示意' : '显示柜体和厨卫示意');
    actions.fittings(visible);
  };
  walls.onclick = () => {
    const full = walls.getAttribute('aria-pressed') !== 'true';
    toggle(walls, full, full ? '切换剖视' : '显示完整墙体');
    actions.walls(full);
  };
  focus.onclick = () => {
    const active = document.body.classList.toggle('focus-mode');
    toggle(focus, active, active ? '退出净览' : '净览模式');
    focus.replaceChildren(icon(active ? 'close' : 'focus'));
    if (!active) caption(focus, '净览');
  };
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.body.classList.contains('focus-mode')) {
      event.preventDefault();
      focus.click();
    }
  });
  return (mode: ViewMode) => {
    for (const node of modes) node.setAttribute('aria-pressed', String(node.dataset.mode === mode));
    walls.hidden = mode === 'top';
  };
}
