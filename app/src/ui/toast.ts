import { el } from './dom';

// Call on successful retry. Unrelated failures and backup notices stay visible.
export function clearToast(category: string): void {
  for (const node of document.querySelectorAll<HTMLElement>('#toasts [data-category]')) {
    if (node.dataset.category === category) node.remove();
  }
}

export function toast(message: string, kind: 'info' | 'error' = 'info', durationMs = 3600, category?: string): void {
  let host = document.getElementById('toasts');
  if (!host) {
    host = el('div');
    host.id = 'toasts';
    document.body.appendChild(host);
  }
  // Keep the actionable failure (including its operation) when the source
  // and the caller report the same error in the same interaction.
  for (const previous of host.querySelectorAll('.toast-' + kind)) {
    if (previous.getAttribute('data-category') !== (category ?? null)) continue;
    const text = previous.textContent;
    if (text === message && previous.classList.contains('show')) return;
    if (category || (text && message.endsWith(text))) previous.remove();
  }
  const node = el('div', `toast toast-${kind}`, undefined, [el('span', 'toast-dot'), el('span', 'toast-text', message)]);
  if (category) node.dataset.category = category;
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
