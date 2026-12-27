// 极简安全 DOM 构造器（仅 textContent，拒绝 innerHTML 注入）

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
  children?: (Node | string | null | false | undefined)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  if (children) {
    for (const c of children) if (c) node.append(c);
  }
  return node;
}

export function button(text: string, className: string, onClick: () => void): HTMLButtonElement {
  const btn = el('button', className, text);
  btn.type = 'button';
  btn.addEventListener('click', onClick);
  return btn;
}

export function select(className: string, options: [string, string][]): HTMLSelectElement {
  const sel = el('select', className);
  for (const [value, label] of options) {
    const opt = el('option', undefined, label);
    opt.value = value;
    sel.appendChild(opt);
  }
  return sel;
}
