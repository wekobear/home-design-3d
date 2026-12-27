// 右侧抽屉面板外壳：入口按钮 + 标签页（由页面 button[data-tab] 推导，公开/私有共用）。
import { cycleFocus, focusable, keepFocusVisible, reveal } from './focus';
import { el } from './dom';

export type PanelTab = 'edit' | 'plans' | 'archive';

export interface SidePanel {
  open(tab?: PanelTab, trigger?: HTMLButtonElement): void;
  close(): void;
  hideShareBanner(): void;
  toggle(tab: PanelTab): void;
  isOpen(): boolean;
  activeTab(): PanelTab;
  hasTab(tab: PanelTab): boolean;
  onStateChange(cb: (open: boolean, tab: PanelTab) => void): void;
  contentRoot(tab: PanelTab): HTMLElement | null;
}

export function createSidePanel(): SidePanel {
  const drawerEl = document.getElementById('side-drawer');
  const entriesHost = document.getElementById('panel-entries');
  if (!drawerEl || !entriesHost) throw new Error('#side-drawer / #panel-entries missing');

  const entryBtns = new Map<PanelTab, HTMLButtonElement>();
  for (const btn of entriesHost.querySelectorAll<HTMLButtonElement>('button[data-tab]')) {
    entryBtns.set(btn.dataset.tab as PanelTab, btn);
  }
  const tabs = [...entryBtns.keys()];
  let open = false;
  let tab: PanelTab = tabs[0] ?? 'edit';
  const listeners = new Set<(open: boolean, tab: PanelTab) => void>();
  const tabBtns = new Map<PanelTab, HTMLButtonElement>();
  const panes = new Map<PanelTab, HTMLElement>();

  const tabsRow = el('div', 'drawer-tabs');
  const titleEl = el('h2', 'drawer-title');
  const body = el('div', 'drawer-body');
  for (const key of tabs) {
    const btn = el('button', 'drawer-tab', entryBtns.get(key)?.textContent ?? key);
    btn.dataset.tab = key;
    btn.addEventListener('click', () => setTab(key));
    tabsRow.appendChild(btn);
    tabBtns.set(key, btn);

    const pane = el('div', 'drawer-pane');
    pane.dataset.tab = key;
    body.appendChild(pane);
    panes.set(key, pane);
  }

  const closeBtn = el('button', 'drawer-close', '×');
  closeBtn.setAttribute('aria-label', '关闭面板');
  closeBtn.addEventListener('click', () => setOpen(false));
  drawerEl.append(el('div', 'drawer-header', undefined, [tabsRow, titleEl, closeBtn]), body);

  for (const [key, btn] of entryBtns) {
    btn.addEventListener('click', () => (open && tab === key ? setOpen(false) : setTab(key)));
  }

  const banner = document.getElementById('share-banner');
  const bannerAnchor = document.createComment('share banner');
  banner?.before(bannerAnchor);
  let opener: HTMLButtonElement | undefined;

  // The edit pane hosts all three interactive modes at every breakpoint.
  // CSS reflows it without any tab or device-session changes.
  keepFocusVisible(drawerEl);
  function enter() {
    reveal(focusable(drawerEl!)[0]);
  }
  function apply(): void {
    document.body.classList.toggle('drawer-open', open);
    entriesHost!.inert = open;
    if (banner && open) body.prepend(banner);
    else if (banner) bannerAnchor.after(banner);
    drawerEl!.classList.toggle('open', open);
    drawerEl!.setAttribute('aria-hidden', String(!open));
    drawerEl!.inert = !open;
    for (const [k, b] of tabBtns) b.classList.toggle('active', open && tab === k);
    for (const [k, p] of panes) p.classList.toggle('active', open && tab === k);
    titleEl.textContent = tabBtns.get(tab)?.textContent ?? tab;
    for (const [k, b] of entryBtns) {
      b.classList.toggle('active', open && tab === k);
      b.setAttribute('aria-expanded', String(open && tab === k));
    }
    for (const cb of listeners) cb(open, tab);
  }

  // 各标签页共用一个滚动容器：记录每个标签的滚动位置，切换/重开时恢复，
  // 避免切页后停留在上一个标签的滚动偏移。
  const scrollMemory = new Map<PanelTab, number>();
  const setOpen = (next: boolean) => {
    if (open === next) return;
    if (next) opener = entryBtns.get(tab);
    else scrollMemory.set(tab, body.scrollTop);
    open = next;
    apply();
    if (next) body.scrollTop = scrollMemory.get(tab) ?? 0;
    if (open) enter();
    else reveal(opener?.getClientRects().length ? opener : document.querySelector('[data-workspace][aria-pressed=true]'));
  };
  const setTab = (next: PanelTab, trigger?: HTMLButtonElement) => {
    if (trigger) opener = trigger;
    if (open && tab === next) { if (trigger) enter(); return; }
    if (open) scrollMemory.set(tab, body.scrollTop);
    if (!open && !trigger) opener = entryBtns.get(next);
    open = true;
    tab = next;
    apply();
    body.scrollTop = scrollMemory.get(next) ?? 0;
    if (trigger || !tabBtns.get(next)?.getClientRects().length) enter();
    else reveal(tabBtns.get(next));
  };
  document.addEventListener('keydown', ev => {
    if (!open || document.querySelector('dialog[open]')) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      setOpen(false);
    } else cycleFocus(ev, drawerEl);
  }, true);
  apply();

  return {
    open: (t, trigger) => (t ? setTab(t, trigger) : setOpen(true)),
    close: () => setOpen(false),
    hideShareBanner() {
      if (banner?.contains(document.activeElement) || document.activeElement === document.body) {
        reveal(open ? closeBtn : entryBtns.get('plans'));
      }
      banner?.classList.remove('show');
    },
    toggle: t => (open && tab === t ? setOpen(false) : setTab(t)),
    isOpen: () => open,
    activeTab: () => tab,
    hasTab: t => panes.has(t),
    onStateChange: cb => { listeners.add(cb); cb(open, tab); },
    contentRoot: t => panes.get(t) ?? null
  };
}
