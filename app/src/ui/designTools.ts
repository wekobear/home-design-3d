import type { HouseData, Point2D } from '../types/house';
import type { FurnitureItem, LayoutPlan } from '../types/furniture';
import { newItemId, type EditorStore } from '../state/editorStore';
import { planStore } from '../state/planStore';
import { PLAN_SCHEMA, MAX_ITEMS, type ValidateResult } from '../data/planSchema';
import { drawCabinet } from '../scene/cabinetRun';
import { inspectLayout, suggestLayout, type LayoutIssue } from '../scene/layoutCheck';
import { cm, type wallFootprints } from '../scene/furnitureStaging';
import { button, el, select } from './dom';
import { icon } from './icons';
import { reveal } from './focus';
import { toast } from './toast';
import './designTools.css';

export interface DesignOptions {
  store: EditorStore;
  house: HouseData;
  initial: LayoutPlan;
  walls: ReturnType<typeof wallFootprints>;
  validate: (data: unknown) => ValidateResult;
  preview: (items: FurnitureItem[] | null) => void;
  measure: { status: HTMLElement; clear(): void };
  top: () => void;
  focusRoom: (id: string) => void;
}
export function createDesignTools(opts: DesignOptions) {
  const { store, house, measure, walls, preview } = opts;
  type Mode = 'measure' | 'check' | 'draw' | 'compare';
  let active: Mode | null = null;
  const box = el('div', 'design-detail');
  const tabs = el('div', 'design-tabs');
  const tools = el('section', 'design-tools', undefined, [tabs, box]);
  const modes = [
    ['measure', '测量', 'M3 15 15 3l6 6L9 21zM7 11l3 3m0-6 2 2m1-5 3 3'],
    ['check', '检查', 'M12 3 3 6v6q1 6 9 9 8-3 9-9V6zM8 12l3 3 5-6'],
    ['draw', '画柜', 'M4 3h16v18H4zM12 3v18m-3-11v3m6-3v3'],
    ['compare', '对比', 'M12 2v20M9 5H3v14h6m6 0h6V5h-6'],
  ] as const;
  const buttons = modes.map(([mode, label, path]) => {
    const b = button(label, '', () => switchTool(active === mode ? null : mode));
    const svg = icon('home');
    svg.querySelector('path')!.setAttribute('d', path);
    b.prepend(svg);
    tabs.append(b);
    return b;
  });
  const note = el('p', 'design-note');
  const actions = el('div', 'project-actions');
  const finish = button('完成', 'stage-done', () => switchTool(null));
  let issues: LayoutIssue[] = [];
  let start: Point2D | undefined,
    cabinet: FurnitureItem | null = null;
  const add = button('放置柜体', 'btn-warm', () => {
    if (!cabinet || store.items.length >= MAX_ITEMS) return;
    const item = cabinet;
    switchTool(null);
    store.add(item);
  });
  function draw(from: Point2D, to: Point2D) {
    cabinet = drawCabinet(house, walls, from, to, cabinet?.id ?? newItemId());
    add.disabled = !cabinet;
    note.textContent = cabinet
      ? '柜宽 ' + cm(cabinet.w) + ' cm · 深 ' + cm(cabinet.d) + ' cm · 高 ' + cm(cabinet.h) + ' cm'
      : '请沿同一面墙画至少 30 cm，避开门窗和转角。';
    preview(cabinet ? [...store.items, cabinet] : null);
  }
  function resetDraw() {
    cabinet = null;
    start = undefined;
    add.disabled = true;
    note.textContent = '沿墙拖动或依次轻点两端，自动贴墙。柜宽上限 5 m。';
    preview(null);
  }
  const list = el('div', 'design-issues');
  const message = el('span');
  const checkLabel = el('span', 'check-count');
  buttons[1].append(checkLabel);
  const alert = el('button', 'design-warning');
  alert.type = 'button';
  alert.onclick = () => switchTool('check');
  tools.append(alert);
  function refresh(items = store.items) {
    issues = inspectLayout(items, house);
    checkLabel.hidden = !issues.length;
    checkLabel.textContent = String(issues.length);
    const related = issues.filter((i) => i.ids.includes(store.selectedId ?? ''));
    alert.hidden = !!active || !related.length;
    alert.textContent = related.length
      ? related[0].message + (related.length > 1 ? ' · 共 ' + related.length + ' 处' : '') + '  ›'
      : '';
  }
  function checkLayout() {
    const selected = store.selectedId;
    const relevant = issues.filter((i) => i.ids.includes(selected ?? ''));
    note.textContent = issues.length
      ? '发现 ' + issues.length + ' 处需要核对，点选可定位。'
      : '未发现可编辑家具冲突或门洞遮挡。';
    list.replaceChildren(
      ...[...relevant, ...issues.filter((i) => !relevant.includes(i))].map((i) => {
        const [a, bItem] = i.ids.map((id) => store.items.find((it) => it.id === id));
        const direction =
          a && bItem && issues.some((other) => other !== i && other.message === i.message)
            ? (Math.abs(a.x - bItem.x) > Math.abs(a.z - bItem.z)
                ? bItem.x < a.x
                  ? '西侧'
                  : '东侧'
                : bItem.z < a.z
                  ? '北侧'
                  : '南侧') + ' · '
            : '';
        const label = house.openings.reduce((text, o) => text.replace(' ' + o.id + ' ', ' '), i.message);
        const b = button(direction + label, '', () => {
          preview(null);
          const item = store.items.find((it) => it.id === i.ids[0]);
          if (!item) return;
          store.select(item.id);
          opts.focusRoom(item.roomId);
          checkLayout();
        });
        b.setAttribute('aria-pressed', String(relevant.includes(i)));
        return b;
      })
    );
    actions.replaceChildren();
    message.textContent = '';
    const next = selected && relevant.length && suggestLayout(store.items, selected, house, walls);
    if (!next || !opts.validate({ schema: PLAN_SCHEMA, name: '调整预览', items: next }).ok) {
      if (issues.length) message.textContent = '选择有冲突的家具查看可用调整，或返回手动移动。';
      return;
    }
    const updates = next.filter((n) => {
      const prev = store.items.find((it) => it.id === n.id);
      return prev && (prev.x !== n.x || prev.z !== n.z);
    });
    if (!updates.length) {
      message.textContent = '这一处需要手动调整家具位置。';
      return;
    }
    const moves = updates.map((n) => {
      const prev = store.items.find((it) => it.id === n.id)!;
      return cm(Math.hypot(prev.x - n.x, prev.z - n.z)) + ' cm';
    });
    message.textContent =
      '建议移动 ' + updates.length + ' 件家具' + (new Set(moves).size === 1 ? '，每件 ' + moves[0] : '');
    actions.append(
      button('预览调整', 'btn-glass', () => {
        preview(next);
        actions.replaceChildren(
          button('取消预览', 'btn-ghost', () => {
            preview(null);
            checkLayout();
          }),
          button('应用调整', 'btn-warm', () => {
            switchTool(null);
            store.beginInteraction();
            for (const n of updates) store.update(n.id, { x: n.x, z: n.z });
            store.endInteraction();
          })
        );
      })
    );
  }
  function compare() {
    const options = planStore.list();
    const picker = select('input', [
      ['', '初始 · ' + opts.initial.name],
      ...options.map((o) => [o.id, o.name] as [string, string]),
    ]);
    picker.setAttribute('aria-label', '对比方案');
    const current = button('A · 当前', 'btn-glass', () => view(false));
    const other = button('B · 参照', 'btn-glass', () => view(true));
    const hold = button('按住看参照', 'btn-ghost', () => {});
    function view(reference: boolean) {
      const target = options.find((p) => p.id === picker.value) ?? opts.initial;
      const result = opts.validate({ schema: PLAN_SCHEMA, name: target.name, items: target.items });
      if (!result.ok) {
        toast(result.errors[0], 'error');
        reference = false;
      }
      preview(reference && result.ok ? result.plan.items : null);
      current.setAttribute('aria-pressed', String(!reference));
      other.setAttribute('aria-pressed', String(reference));
      note.textContent =
        (reference ? 'B · ' + target.name : 'A · 当前方案') +
        '  /  ' +
        (reference ? target.items : store.items).length +
        ' 件家具';
    }
    picker.onchange = () => view(true);
    hold.onpointerdown = (e) => {
      hold.setPointerCapture(e.pointerId);
      view(true);
    };
    hold.onlostpointercapture = () => {
      if (active === 'compare') view(false);
    };
    hold.oncontextmenu = (e) => e.preventDefault();
    hold.onkeydown = (e) => {
      if (e.key === ' ' || e.key === 'Enter') view(true);
    };
    hold.onkeyup = () => view(false);
    actions.append(current, other);
    box.append(picker, actions, hold);
    view(false);
  }
  function switchTool(mode: Mode | null) {
    if (mode === 'draw' && store.items.length >= MAX_ITEMS) {
      toast('当前方案已达家具上限');
      return;
    }
    if (active) {
      measure.clear();
      preview(null);
    } else if (mode && mode !== 'check') store.select(null);
    const restore = !mode && box.contains(document.activeElement) ? buttons[modes.findIndex(([id]) => id === active)] : null;
    active = mode;
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(mode === modes[i][0])));
    tools.classList.toggle('is-active', !!mode);
    box.hidden = !active;
    actions.replaceChildren();
    box.replaceChildren(el('div', 'stage-row', undefined, [note, finish]));
    refresh();
    if (!mode) { reveal(restore); return; }
    tools.closest('.drawer-body')?.scrollTo(0, 0);
    if (mode === 'measure') {
      note.textContent = '自由测量';
      box.append(
        measure.status,
        button('清除测量', 'btn-glass', () => measure.clear())
      );
    } else if (mode === 'draw') {
      opts.top();
      resetDraw();
      actions.append(button('重画', 'btn-ghost', resetDraw), add);
      box.append(actions);
    } else if (mode === 'check') {
      box.append(message, actions, list);
      checkLayout();
    } else compare();
  }
  switchTool(null);
  return {
    root: tools,
    refresh,
    get active() {
      return active;
    },
    close() {
      if (active) switchTool(null);
    },
    stroke(a: Point2D, b: Point2D, moved: boolean) {
      if (moved) {
        draw(a, b);
        start = undefined;
      } else if (start) {
        draw(start, b);
        start = undefined;
      } else {
        resetDraw();
        start = a;
        note.textContent = '已定起点，请轻点墙面另一端。';
      }
    },
  };
}
