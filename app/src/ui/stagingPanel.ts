import '../styles/cabinet.css';
import type { FurnitureItem } from '../types/furniture';
import { createDesignTools, type DesignOptions } from './designTools';
import { templatePanel } from './templatePanel';
import { createCabinetPanel } from './cabinetPanel';
import { baseAsset, finishOf, finishes, furnitureCatalog } from '../data/furnitureCatalog';
import { MAX_ITEMS } from '../data/planSchema';
import { clearance, cm, findPlacement, fitsRoom, roomAt } from '../scene/furnitureStaging';
import { newItemId } from '../state/editorStore';
import { reveal } from './focus';
import { button, el, select } from './dom';
import { toast } from './toast';
import { DISPLAY_NAMES } from './navbar';
import { icon } from './icons';

// Individual silhouettes make similar pieces distinguishable even on a narrow sheet.
const sketches: Record<string, string> = {
  sofa_long: 'M9 19V12Q9 8 13 8H51Q55 8 55 12V19M9 29V33M55 29V33M12 23H52M25 9V23M39 9V23M4 19Q4 16 7 16H9Q12 16 12 19V24H52V19Q52 16 55 16H57Q60 16 60 19V27Q60 30 57 30H7Q4 30 4 27Z',
  coffee_table: 'M8 17L21 9H56L44 17ZM8 17V20H44L56 12V9M44 17V20M14 20V30H40L51 23V15M40 20V30M22 20V30M29 11H39L35 14H25Z',
  dining_table: 'M6 13L18 6H58L46 13ZM6 13V16H46L58 9V6M46 16V13M10 16V33H13V16M39 16V33H42V16M52 13V26H55V11M22 16V26H19V16',
  cat_tree: 'M12 34H52V31H12ZM19 31V17H23V31M14 17H30V14H14ZM27 31V23H46V31M33 31V28A3 3 0 0 1 39 28V31M34 23V9H38V23M27 5H47V9H27ZM45 9V15M43 17A2 2 0 1 0 47 17A2 2 0 1 0 43 17',
  floor_lamp: 'M20 16L25 5H39L44 16ZM31 16V32H33V16M40 16V22M21 35Q21 32 25 32H39Q43 32 43 35ZM36 16Q32 22 28 16',
  plant: 'M24 25H40L38 35H26ZM31 25V13M32 23Q28 14 16 13Q18 23 28 21M32 19Q37 9 47 10Q46 21 34 20M30 16Q19 12 23 4Q35 4 31 14M31 17Q29 6 39 4Q42 10 33 14',
  bed_double: 'M9 19V9Q9 6 12 6H52Q55 6 55 9V19M9 18H55L60 26H4ZM4 26V31H60V26M7 31V35M57 31V35M14 18V14Q14 12 16 12H28V18M36 18V12H48Q50 12 50 14V18M7 22H57',
  custom_cabinet: 'M5 5H59V35H5ZM21 5V35M41 5V35M21 16H41M21 25H41M41 21H59M41 28H59M16 15V22M46 13H55',
  wardrobe: 'M14 7L21 3H50V32L43 36H14ZM14 7H43L50 3M43 7V36M29 7V33M25 18V23M33 18V23M14 32H43L50 28',
  tv_cabinet: 'M5 18L14 13H59L50 18ZM5 18V29H50L59 24V13M50 18V29M19 18V29M35 18V29M19 23H35M10 22H14M40 22H44M9 29V32M46 29V32',
  desk_set: 'M5 15H59V18H5ZM8 18V33M43 18V32H56V18M43 25H56M48 21H51M19 24L17 34M34 24L36 34M17 24V15Q17 12 20 12H33Q36 12 36 15V24ZM17 21H36M44 15L48 7L41 5L38 10L45 12',
  chair: 'M17 21L24 15H45L39 21ZM17 21V24H39L45 18V15M19 24L17 35M37 24L39 35M44 19L45 30M24 15V8Q32 2 45 6V15M24 12Q32 7 45 10',
  dining_table_oval: 'M10 13A22 8 0 1 0 54 13A22 8 0 1 0 10 13M10 13V16Q12 24 32 24Q52 24 54 16V13M29 24V30L21 33Q32 37 43 33L35 30V24',
  sofa_double: 'M14 19V12Q14 8 18 8H46Q50 8 50 12V19M14 30V34M50 30V34M32 8V23M9 20Q9 16 13 16Q17 16 17 20V23H47V20Q47 16 51 16Q55 16 55 20V27Q55 30 52 30H12Q9 30 9 27Z',
  side_table: 'M16 13L25 7H48L39 13ZM16 13V30H39L48 24V7M39 13V30M16 22H39M25 17H30M25 26H30M18 30V34M37 30V34M46 26V29',
  rug_rect: 'M6 29L21 10H58L43 29ZM13 26L23 13H51L41 26ZM8 31L6 34M13 31L11 34M18 31L16 34M23 31L21 34M28 31L26 34M33 31L31 34M38 31L36 34M21 8L23 5M26 8L28 5M31 8L33 5M36 8L38 5M41 8L43 5M46 8L48 5M51 8L53 5M56 8L58 5',
  lounge_chair: 'M19 19L17 9Q17 5 21 5H43Q47 5 47 9L45 19M14 20Q13 16 17 16Q21 16 21 20V22H43V20Q43 16 47 16Q51 16 50 20L47 29H17ZM21 29L18 35M43 29L46 35M21 25H43',
};

export function createStagingPanel(options: DesignOptions & {
  root: HTMLElement; projectEntry: HTMLElement; onDoors:(open:boolean)=>void;
}) {
  const { root, store, house: {rooms}, walls } = options;
  const design = createDesignTools(options);
  const roomOptions: [string, string][] = rooms.map(r => [r.id, DISPLAY_NAMES[r.id] ?? r.name]);
  const room = select('input', roomOptions);
  room.setAttribute('aria-label', '放置到房间');
  room.value = rooms[0].id;
  const undo = button('撤销', 'btn-ghost', () => store.undo());
  const redo = button('重做', 'btn-ghost', () => store.redo());
  const header = el('div', 'stage-row', undefined, [
    el('label', 'stage-location', '放置到', [room]), undo, redo,
  ]);
  const scrollCatalog = button('家具目录 ↓','jump-catalog',()=>list.scrollIntoView({block:'start',behavior:'instant'}));
  const hint = el('p', 'panel-hint', undefined, [
    el('span', 'stage-iso-hint', '拖动家具调整位置，切到 2D 平面查看墙距。'),
    el('span', 'stage-plan-hint', '每小格 50 cm，点选家具查看尺寸和墙距。'),scrollCatalog,
  ]);
  const locked = el('div', 'empty-note', '分享方案只读，另存后就能布置家具。');
  const inspector = el('section', 'stage-selection');
  const title = el('strong', 'stage-name');
  const size = el('span', 'stage-size');
  const distance = el('span', 'stage-gap');
  const swatches = el('div', 'stage-row');
  const fields = el('details', 'stage-fields');
  const grid = el('div', 'num-grid');
  const moveTo = select('input', roomOptions);
  moveTo.setAttribute('aria-label', '家具所在房间');

  function change(patch: Partial<FurnitureItem>) {
    if (tools.hidden || !store.selected) return;
    const next = { ...store.selected, ...patch };
    const target = rooms.find(r => r.id === next.roomId);
    if (!target || !fitsRoom(next, target, walls)) {
      for (const [key, input] of inputs) input.value = String(store.selected[key]);
      toast('家具会穿墙或超出房间，请先移动或缩小家具');
      return;
    }
    store.beginInteraction();
    store.update(store.selected.id, patch);
    store.endInteraction();
  }
  moveTo.onchange = () => {
    const item = store.selected;
    if (!item) return;
    const spot = findPlacement(rooms.find(r => r.id === moveTo.value)!, item,
      store.items.filter(i => i !== item), walls);
    if (!spot) { moveTo.value = item.roomId; toast('房间放不下，试试缩小家具'); return; }
    change({ ...spot, roomId: moveTo.value });
    options.focusRoom(moveTo.value);
  };
  const inputs = new Map<keyof Pick<FurnitureItem, 'x' | 'z' | 'rotY' | 'w' | 'd' | 'h'>, HTMLInputElement>();
  for (const [key, label] of [
    ['w', '宽 (m)'], ['d', '深 (m)'], ['h', '高 (m)'], ['x', '东西 (m)'], ['z', '南北 (m)'], ['rotY', '旋转 (°)'],
  ] as const) {
    const input = el('input', 'input num');
    input.type = 'number';
    input.step = key === 'rotY' ? '1' : '.001';
    input.onchange = () => {
      const item = store.selected;
      if (!item) return;
      const v = input.valueAsNumber;
      const dest = roomAt(rooms, key === 'x' ? v : item.x, key === 'z' ? v : item.z);
      if (!Number.isFinite(v) || input.validity.stepMismatch || !dest || (['w', 'd', 'h'].includes(key) && (v < .01 || v > 5))) {
        input.value = String(item[key]);
        toast('请在户型内放置，尺寸范围为 0.01 至 5 米');
        return;
      }
      change({ [key]: v, roomId: dest.id });
    };
    inputs.set(key, input);
    grid.append(el('label', 'num-cell', undefined, [el('span', 'field-label', label), input]));
  }
  fields.append(el('summary', '', '精调尺寸与位置'), moveTo, grid);
  const palette = finishes.map(finish => {
    const btn = button(finish.name, 'stage-finish', () => {
      if (store.selected) change({ assetId: baseAsset(store.selected.assetId) + finish.suffix });
    });
    btn.style.setProperty('--finish', finish.color);
    swatches.append(btn);
    return btn;
  });
  const rotation = el('span', 'stage-angle');
  const rotate = (degrees: number) => button('↻ ' + degrees + '°', 'btn-glass', () => {
    if (store.selected) change({ rotY: store.selected.rotY + degrees });
  });
  const remove = button('删除', 'btn-danger', () => { if (store.selectedId) store.remove(store.selectedId); });
  remove.setAttribute('aria-label', '删除这件家具');
  const cabinet = createCabinetPanel(change,options.onDoors);
  inspector.append(
    el('div', 'stage-row', undefined, [title, button('完成', 'stage-done', () => store.select(null))]),
    el('div', 'stage-row measurements', undefined, [size, distance]),
    cabinet.root, swatches, el('div', 'stage-row', undefined, [rotation, rotate(45), rotate(90), remove]), fields,
  );

  const list = el('div', 'stage-list');
  for (const asset of furnitureCatalog) {
    const card = button('', 'stage-card', () => {
      if (store.items.length >= MAX_ITEMS) { toast('每套方案最多放置 ' + MAX_ITEMS + ' 件'); return; }
      const target = rooms.find(r => r.id === room.value)!;
      const pos = findPlacement(target, asset.defaultSize, store.items, walls);
      if (!pos) { toast('房间放不下这件家具，请选择更大的空间'); return; }
      options.focusRoom(target.id);
      store.add({ id: newItemId(), assetId: asset.id, roomId: target.id, ...pos, rotY: 0, ...asset.defaultSize });
    });
    const graphic = icon('living');
    if (sketches[asset.id]) {
      graphic.setAttribute('viewBox', '0 0 64 40');
      graphic.querySelector('path')!.setAttribute('d', sketches[asset.id]);
    }
    const { w, d } = asset.defaultSize;
    card.dataset.asset = asset.id;
    card.setAttribute('aria-label', '添加' + asset.name);
    card.append(graphic, el('span', '', asset.name), el('small', '', cm(w) + ' × ' + cm(d) + ' cm'), icon('plus'));
    list.append(card);
  }
  const templates = templatePanel(options, room);
  const tools = el('div', 'stage-tools', undefined, [options.projectEntry, design.root, header, hint, inspector, templates.panel,
    el('h3', 'section-title', '家具目录 · ' + furnitureCatalog.length), list]);
  root.append(locked, tools);

  let lastId: string | null = null;
  function refresh(gap = clearance(Infinity), items = store.items) {
    const item = items.find(i=>i.id===store.selectedId) ?? null;
    cabinet.root.hidden = !item || baseAsset(item.assetId) !== 'custom_cabinet';
    cabinet.refresh(item);
    templates.refresh();
    design.refresh(items);
    const lostInspector = !item && inspector.contains(document.activeElement);
    const lostHistory = (!store.canUndo && document.activeElement === undo) || (!store.canRedo && document.activeElement === redo);
    undo.disabled = !store.canUndo;
    redo.disabled = !store.canRedo;
    inspector.hidden = !item;
    hint.hidden = !!item;
    if (store.selectedId !== lastId) {
      fields.open = false;
      lastId = store.selectedId;
      if (item) {
        const drawer = root.closest('.drawer-body');
        drawer?.scrollTo(0, 0);
        if (!design.active && drawer && drawer.clientHeight < 340 && !inspector.hidden) {
          const target=design.root.querySelector<HTMLElement>('.design-warning:not([hidden])')??inspector;
          drawer.scrollTop+=target.getBoundingClientRect().top-drawer.getBoundingClientRect().top-4;
        }
        if (root.contains(document.activeElement)) reveal(inspector.querySelector('.stage-done'));
      }
    }
    if (lostInspector || lostHistory) reveal(store.canUndo ? undo : store.canRedo ? redo : room);
    if (!item) return;
    const name = furnitureCatalog.find(a => a.id === baseAsset(item.assetId))?.name;
    title.textContent = name + ' · ' + DISPLAY_NAMES[item.roomId];
    size.textContent = cm(item.w) + ' × ' + cm(item.d) + ' cm';
    distance.textContent = gap.text;
    distance.classList.toggle('contact', gap.contact);
    rotation.textContent = item.rotY + '°';
    moveTo.value = item.roomId;
    for (const [key, input] of inputs) input.value = String(item[key]);
    palette.forEach((b, i) => b.setAttribute('aria-pressed', String(finishOf(item.assetId) === finishes[i])));
  }
  refresh();
  return {
    refresh, design,
    setCurrentRoom(id: string | null) { room.value = id ?? rooms[0].id; templates.refresh(); },
    setReadOnly(value: boolean) { locked.hidden = !value; tools.hidden = value; },
  };
}
