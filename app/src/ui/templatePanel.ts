import { STORE_PREFIX } from '@profile';
import { PLAN_SCHEMA, validatePlan, MAX_ITEMS } from '../data/planSchema';
import { baseAsset, furnitureCatalog, layoutCatalog } from '../data/furnitureCatalog';
import type { FurnitureItem } from '../types/furniture';
import type { DesignOptions } from './designTools';
import { placeTemplate } from '../scene/furnitureTemplate';
import { button, el } from './dom';
import { toast } from './toast';
import { DISPLAY_NAMES } from './navbar';

// This is the only library shared by local projects, and only on explicit save.
const key = STORE_PREFIX + '.furnitureTemplates.v1';
type Template = { name: string; items: FurnitureItem[] };
function library(): Template[] {
  const data = JSON.parse(localStorage.getItem(key) ?? '[]');
  if (!Array.isArray(data)) throw new Error('模板库不可用');
  return data.map((raw) => {
    const plan = validatePlan(
      { schema: PLAN_SCHEMA, name: raw.name, items: raw.items },
      layoutCatalog,
      new Set(['template'])
    );
    if (!plan.ok) throw new Error('无法读取模板库，请保留原始存档');
    return { name: plan.plan.name, items: plan.plan.items };
  });
}

export function templatePanel(opts: DesignOptions, room: HTMLSelectElement) {
  const { store, house, walls } = opts;
  const summary = el('summary');
  const panel = el('details', 'design-library', undefined, [summary]);
  const input = el('input', 'input');
  input.maxLength = 40;
  input.setAttribute('aria-label', '模板名称');
  const list = el('div', 'template-list');
  const note = el('p', '');
  function run(fn: () => void) {
    try {
      fn();
    } catch (e) {
      toast('模板操作失败，' + (e as Error).message, 'error');
    }
  }
  function save(items: readonly FurnitureItem[], label: string) {
    run(() => {
      if (!items.length) throw new Error('当前房间没有可编辑的家具');
      const templates = library();
      const base = input.value.trim() || label;
      let name = base;
      for (let i = 2; templates.some((t) => t.name === name); i++) name = base.slice(0, 34) + ' · ' + i;
      templates.unshift({ name, items: items.map((it) => ({ ...it, roomId: 'template' })) });
      localStorage.setItem(key, JSON.stringify(templates));
      input.value = '';
      refresh();
      toast('已保存「' + name + '」，可在其他项目中使用');
    });
  }
  const selected = button('存选中家具', 'btn-glass', () => {
    const it = store.selected;
    if (it) save([it], furnitureCatalog.find((a) => a.id === baseAsset(it.assetId))?.name ?? '单件');
  });
  const group = button('存房间组合', 'btn-glass', () =>
    save(
      store.items.filter((i) => i.roomId === room.value),
      DISPLAY_NAMES[room.value].slice(0, 34) + '组合'
    )
  );
  panel.append(note, input, el('div', 'project-actions', undefined, [selected, group]), list);
  function refresh() {
    selected.disabled = !store.selected;
    note.textContent = '组合取自「' + DISPLAY_NAMES[room.value] + '」。模板可在本机其他项目中使用。';
    input.placeholder = '模板名称（可选）';
    summary.textContent = '我的软装模板';
    if (!panel.open) return;
    run(() => {
      const templates = library();
      list.replaceChildren(
        ...templates.map((t) => {
          const add = button('放入', 'btn-glass', () =>
            run(() => {
              const dest = house.rooms.find((r) => r.id === room.value)!;
              if (t.items.length + store.items.length > MAX_ITEMS)
                throw new Error('放入后超过 ' + MAX_ITEMS + ' 件上限');
              const ready = placeTemplate(t.items, dest, walls, store.items);
              if (!ready) throw new Error('没有找到足够的空位，试试更大的房间');
              panel.open = false;
              opts.focusRoom(dest.id);
              store.addMany(ready);
            })
          );
          const remove = button('移除', 'btn-ghost', () =>
            run(() => {
              if (!confirm('从本机模板库移除「' + t.name + '」？已放置的家具会保留。')) return;
              localStorage.setItem(key, JSON.stringify(library().filter((r) => r.name !== t.name)));
              refresh();
            })
          );
          return el('div', 'stage-row', undefined, [
            el('span', '', t.name + ' · ' + t.items.length + ' 件'),
            add,
            remove,
          ]);
        })
      );
    });
  }
  panel.ontoggle = refresh;
  room.addEventListener('change', refresh);
  refresh();
  return { panel, refresh };
}
