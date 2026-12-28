// 定制柜立面面板：分列示意（门板/抽屉/开放格，点击列循环切换）+ 门板开合预览。
// 受控组件：宿主注入 change(patch) 提交 FurnitureItem.custom 变更（沿用既有撤销链），
// 并自行控制 root 的显隐；面板只读写 custom，不触碰坐标与尺寸。
import type { FurnitureItem } from '../types/furniture';
import { finishOf } from '../data/furnitureCatalog';
import {
  CABINET_MAX_COLUMNS, CABINET_MIN_COLUMNS, CABINET_PLINTH, COLUMN_LABEL,
  cabinetColumns, cabinetSpecOf, cycleColumn, drawerRows, withColumnCount,
  type CabinetColumn,
} from '../data/cabinetConfig';
import { cm } from '../scene/furnitureStaging';
import { button, el } from './dom';
import { reveal } from './focus';

export function createCabinetPanel(change: (patch: Partial<FurnitureItem>) => void, onPreview:(open:boolean)=>void): {
  root: HTMLElement;
  refresh(item: FurnitureItem | null): void;
} {
  const title = el('strong', 'cab-title', '定制柜分列');
  const meta = el('span', 'cab-size');
  const elevation = el('div', 'cab-elevation');
  const toolbar = el('div', 'cab-toolbar');
  const hint = el('p', 'panel-hint', '点选任一列，切换门板、抽屉或开放格。');
  let preview = false;
  const previewBtn = button('开合预览', 'btn-glass', () => {
    preview = !preview;
    onPreview(preview);
    elevation.classList.toggle('is-open', preview);
    previewBtn.setAttribute('aria-pressed', String(preview));
  });
  previewBtn.setAttribute('aria-pressed', 'false');

  const root = el('div', 'cab-panel', undefined, [
    el('div', 'cab-head', undefined, [title, meta]), elevation, toolbar, hint,
  ]);
  const commit = (custom: string | undefined) => change({ custom });

  /** 单列示意：门板带竖把手（左右列铰链镜像），抽屉按高度分行，开放格画层板线。 */
  function column(type: CabinetColumn, index: number, spec: string, height: number) {
    const col = el('button', 'cab-col cab-' + type);
    col.setAttribute('aria-label', `第 ${index + 1} 列：${COLUMN_LABEL[type]}，点击切换`);
    col.addEventListener('click', () => commit(cycleColumn(spec, index)));
    if (type === 'door') {
      col.classList.add(index % 2 ? 'cab-hinge-r' : 'cab-hinge-l');
      col.append(el('span', 'cab-leaf', undefined, [el('span', 'cab-handle-v')]));
    } else {
      const rows = drawerRows(height - CABINET_PLINTH);
      const stack = el('span', type === 'drawer' ? 'cab-drawers' : 'cab-open');
      for (let r = 0; r < rows; r++) {
        stack.append(type === 'drawer'
          ? el('span', 'cab-front', undefined, [el('span', 'cab-handle-h')])
          : el('span', 'cab-shelf'));
      }
      col.append(stack);
    }
    return col;
  }

  function refresh(item: FurnitureItem | null): void {
    const spec = item ? cabinetSpecOf(item) : null;
    preview = false;
    previewBtn.setAttribute('aria-pressed','false');
    previewBtn.disabled = !spec?.includes('d');
    elevation.classList.remove('is-open');
    if (!item || !spec) {
      rendered = '';
      meta.textContent = '';
      elevation.replaceChildren();
      toolbar.replaceChildren();
      return;
    }
    const finish = finishOf(item.assetId).color;
    const columns = cabinetColumns(spec, item.w);
    root.style.setProperty('--cab-door', finish);
    root.style.setProperty('--cab-ratio', String(Math.min(3, Math.max(.4, item.w / item.h))));
    const key = [item.id, item.w, item.h, spec, finish].join('|');
    if (key === rendered) return;
    const focused = document.activeElement;
    const colIndex = Array.from(elevation.children).findIndex(child => child === focused);
    const toolIndex = Array.from(toolbar.children).findIndex(child => child === focused);
    rendered = key;
    meta.textContent = `${cm(item.w)} × ${cm(item.h)} cm · ${columns.length} 列`;
    elevation.classList.toggle('is-open', preview);
    elevation.replaceChildren(...columns.map((type, i) => column(type, i, spec, item.h)));
    const add = button('加一列', 'btn-glass', () => commit(withColumnCount(spec, columns.length + 1)));
    const del = button('减一列', 'btn-glass', () => commit(withColumnCount(spec, columns.length - 1)));
    add.disabled = columns.length >= CABINET_MAX_COLUMNS;
    del.disabled = columns.length <= CABINET_MIN_COLUMNS;
    toolbar.replaceChildren(add, del, button('重置分列', 'btn-glass', () => commit(undefined)), previewBtn);
    if (colIndex >= 0) reveal(elevation.children[Math.min(colIndex, columns.length - 1)]);
    if (toolIndex >= 0) {
      const tool = toolbar.children[toolIndex];
      reveal(tool.matches(':disabled') ? toolbar.querySelector('button:enabled') : tool);
    }
  }
  let rendered = '';

  refresh(null);
  return { root, refresh };
}
