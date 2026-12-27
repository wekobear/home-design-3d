import { el } from './dom';

export function toast(message: string, kind: 'info' | 'error' = 'info', durationMs = 3600): void {
  let host = document.getElementById('toasts');
  if (!host) {
    host = el('div');
    host.id = 'toasts';
    document.body.appendChild(host);
  }
  const node = el('div', `toast toast-${kind}`, undefined, [el('span', 'toast-dot'), el('span', 'toast-text', message)]);
  const dismiss = () => {
    window.clearTimeout(timer);
    node.classList.remove('show');
    node.addEventListener('transitionend', () => node.remove(), { once: true });
    setTimeout(() => node.remove(), 500);
  };
  node.addEventListener('click', dismiss, { once: true });
  if (kind === 'error') {
    node.setAttribute('role', 'alert');
    node.classList.add('show');
  } else requestAnimationFrame(() => node.classList.add('show'));
  host.appendChild(node);
  const timer = window.setTimeout(dismiss, durationMs);
}
