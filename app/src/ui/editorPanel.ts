// 软装编辑面板：目录放置（线性图标卡片）、选中物件属性编辑、删除、撤销/重做及只读态双保险禁用。
import type { AssetCatalog, FurnitureItem } from '../types/furniture';
import type { RoomData } from '../types/house';
import type { EditorStore } from '../state/editorStore';
import { newItemId } from '../state/editorStore';
import { el, button, select } from './dom';
import { toast } from './toast';
import { polygonCentroid } from '../scene/floors';

export interface EditorPanel {
  refresh(): void;
  setCurrentRoom(roomId: string | null): void;
  setReadOnly(readOnly: boolean): void;
}

const NUMBER_FIELDS: { key: 'x' | 'z' | 'rotY' | 'w' | 'd' | 'h'; label: string; step: number }[] = [
  { key: 'x', label: 'X 东西 (m)', step: 0.05 },
  { key: 'z', label: 'Z 南北 (m)', step: 0.05 },
  { key: 'rotY', label: '旋转 (°)', step: 15 },
  { key: 'w', label: '宽 W (m)', step: 0.05 },
  { key: 'd', label: '深 D (m)', step: 0.05 },
  { key: 'h', label: '高 H (m)', step: 0.05 }
];

/* ---- 家具目录小图标：自绘简练线性 SVG（构建期常量，无运行时渲染/网络开销）---- */
const SVG_NS = 'http://www.w3.org/2000/svg';
type IconSpec = [string, Record<string, string>][];

const CATALOG_ICONS: Record<string, IconSpec> = {
  sofa_long: [
    ['rect', { x: '6', y: '7', width: '36', height: '11', rx: '2' }],
    ['rect', { x: '2', y: '14', width: '7', height: '10', rx: '2' }],
    ['rect', { x: '39', y: '14', width: '7', height: '10', rx: '2' }],
    ['rect', { x: '9', y: '18', width: '30', height: '6', rx: '1.5' }],
    ['path', { d: 'M6 24v4M42 24v4' }]
  ],
  sofa_double: [
    ['rect', { x: '11', y: '7', width: '26', height: '11', rx: '2' }],
    ['rect', { x: '7', y: '14', width: '7', height: '10', rx: '2' }],
    ['rect', { x: '34', y: '14', width: '7', height: '10', rx: '2' }],
    ['rect', { x: '14', y: '18', width: '20', height: '6', rx: '1.5' }],
    ['path', { d: 'M11 24v4M37 24v4' }]
  ],
  lounge_chair: [
    ['path', { d: 'M14 16 10 5' }],
    ['path', { d: 'M14 16h21' }],
    ['path', { d: 'M14 11h7' }],
    ['path', { d: 'M17 16v9M33 16v9' }]
  ],
  coffee_table: [
    ['ellipse', { cx: '24', cy: '11', rx: '16', ry: '4.5' }],
    ['path', { d: 'M11 13v9M37 13v9' }],
    ['path', { d: 'M13 19h22' }]
  ],
  dining_table: [
    ['rect', { x: '7', y: '8', width: '34', height: '3', rx: '1.5' }],
    ['path', { d: 'M10 11v14M38 11v14' }],
    ['path', { d: 'M13 16h22' }]
  ],
  dining_table_oval: [
    ['ellipse', { cx: '24', cy: '9', rx: '17', ry: '5' }],
    ['path', { d: 'M24 14v8' }],
    ['path', { d: 'M17 22l-2 5M31 22l2 5' }],
    ['path', { d: 'M15 27h18' }]
  ],
  side_table: [
    ['rect', { x: '13', y: '7', width: '22', height: '3', rx: '1.5' }],
    ['rect', { x: '16', y: '12', width: '16', height: '6', rx: '1' }],
    ['path', { d: 'M21 15h6' }],
    ['path', { d: 'M16 10v14M32 10v14' }]
  ],
  chair: [
    ['rect', { x: '15', y: '4', width: '18', height: '13', rx: '2' }],
    ['path', { d: 'M20 8h8' }],
    ['rect', { x: '13', y: '17', width: '22', height: '3', rx: '1.5' }],
    ['path', { d: 'M15 20v7M33 20v7' }]
  ],
  bed_double: [
    ['path', { d: 'M8 5v17' }],
    ['rect', { x: '11', y: '10', width: '9', height: '4', rx: '1.5' }],
    ['rect', { x: '22', y: '10', width: '9', height: '4', rx: '1.5' }],
    ['rect', { x: '8', y: '14', width: '32', height: '6', rx: '2' }],
    ['path', { d: 'M40 10v10M10 20v4M38 20v4' }]
  ],
  rug_rect: [
    ['path', { d: 'M10 8 38 8 44 24 4 24Z' }],
    ['path', { d: 'M13.5 11 34.5 11 39 21 9 21Z' }]
  ],
  tv_cabinet: [
    ['rect', { x: '15', y: '3', width: '18', height: '10', rx: '1' }],
    ['path', { d: 'M24 13v3M19 16h10' }],
    ['rect', { x: '10', y: '16', width: '28', height: '9', rx: '2' }],
    ['path', { d: 'M24 18v5M14 25v3M34 25v3' }]
  ],
  plant: [
    ['path', { d: 'M24 18C24 11 28 6 34 5c-1 7-5 11-10 13Z' }],
    ['path', { d: 'M24 18C24 11 20 6 14 5c1 7 5 11 10 13Z' }],
    ['path', { d: 'M16 18h16l-2 9H18Z' }]
  ]
};
const GENERIC_ICON: IconSpec = [
  ['rect', { x: '12', y: '6', width: '24', height: '20', rx: '3' }],
  ['path', { d: 'M18 13h12M18 18h8' }]
];

function catalogIcon(assetId: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 48 32');
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of CATALOG_ICONS[assetId] ?? GENERIC_ICON) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.appendChild(node);
  }
  return svg;
}

// 「三人沙发（示意）」→「三人沙发」：目录/卡片统一去重后缀，示意说明只在目录提示里说一次。
const shortName = (name: string) => name.replace(/（示意）$/, '');
const fmtM = (n: number) => String(n).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

export function createEditorPanel(opts: {
  root: HTMLElement;
  store: EditorStore;
  catalog: AssetCatalog;
  rooms: RoomData[];
}): EditorPanel {
  const { root, store, catalog, rooms } = opts;
  let readOnlyState = false;
  const roomName = (id: string) => rooms.find(r => r.id === id)?.name ?? id;
  const assetName = (id: string) => shortName(catalog.assets.find(a => a.id === id)?.name ?? id);
  const roomOptions = (): [string, string][] => rooms.map(r => [r.id, r.name]);

  const hint = el('span', 'panel-hint', '拖动家具，切到平面图对齐');
  const btnUndo = button('撤销', 'btn-warm sm', () => { if (!readOnlyState) store.undo(); });
  const btnRedo = button('重做', 'btn-warm sm', () => { if (!readOnlyState) store.redo(); });
  const actionBar = el('div', 'panel-row space-between', undefined, [hint, el('div', 'btn-group', undefined, [btnUndo, btnRedo])]);

  // 注意：这是编辑面板里的第一个 .empty-note（只读提示），需保持在其它 empty-note 之前。
  const readOnlyNote = el('div', 'empty-note', '当前为只读预览（分享方案或手机查看），另存方案后可在电脑上编辑。');
  readOnlyNote.style.display = 'none';

  const roomSelect = select('input', roomOptions());
  roomSelect.setAttribute('aria-label', '放置到房间');
  roomSelect.value = 'living';
  const placeRow = el('div', 'place-bar', undefined, [el('span', 'field-label', '放置到'), roomSelect]);

  const catalogList = el('div', 'catalog-list');
  const catalogButtons: HTMLButtonElement[] = [];
  function placeAsset(assetId: string): void {
    if (readOnlyState) return;
    const asset = catalog.assets.find(a => a.id === assetId);
    if (!asset) return;
    const roomId = roomSelect.value;
    const [cx, cz] = polygonCentroid(rooms.find(r => r.id === roomId)?.boundary ?? []);
    const off = ((store.items.filter(i => i.roomId === roomId).length % 3) - 1) * 0.35;
    store.add({
      id: newItemId(),
      assetId,
      roomId,
      x: Math.round((cx + off) * 100) / 100,
      z: Math.round((cz + off * 0.6) * 100) / 100,
      rotY: 0,
      ...asset.defaultSize
    });
    toast(`已放置「${shortName(asset.name)}」到${roomName(roomId)}`);
  }

  for (const cat of new Set(catalog.assets.map(a => a.category))) {
    const group = catalog.assets.filter(x => x.category === cat);
    catalogList.appendChild(el('div', 'catalog-group', undefined, [
      el('span', undefined, cat),
      el('span', 'catalog-count', `${group.length} 件`)
    ]));
    for (const a of group) {
      const placeBtn = button('放置', 'btn-warm sm', () => placeAsset(a.id));
      catalogButtons.push(placeBtn);
      catalogList.appendChild(el('div', 'catalog-row', undefined, [
        el('div', 'catalog-icon', undefined, [catalogIcon(a.id)]),
        el('div', 'catalog-info', undefined, [
          el('span', 'catalog-name', shortName(a.name)),
          el('span', 'catalog-size', `${fmtM(a.defaultSize.w)}×${fmtM(a.defaultSize.d)} m · 高 ${fmtM(a.defaultSize.h)} m`)
        ]),
        placeBtn
      ]));
    }
  }

  // 选中物件属性区（置于目录之前，确保选中即见）
  const selEmpty = el('div', 'empty-note', '点选家具即可改尺寸、朝向或位置。');
  const selName = el('div', 'sel-name');
  const selRoomSelect = select('input', roomOptions());
  selRoomSelect.setAttribute('aria-label', '家具所在房间');
  selRoomSelect.addEventListener('change', () => {
    if (readOnlyState || !store.selected) return;
    store.beginInteraction();
    store.update(store.selected.id, { roomId: selRoomSelect.value });
    store.endInteraction();
  });

  const inputs = new Map<(typeof NUMBER_FIELDS)[number]['key'], HTMLInputElement>();
  const grid = el('div', 'num-grid');
  for (const f of NUMBER_FIELDS) {
    const input = el('input', 'input num');
    input.type = 'number';
    input.step = String(f.step);
    const applyNum = (commit: boolean) => {
      if (readOnlyState || !store.selected) return;
      const v = input.valueAsNumber;
      if (!Number.isFinite(v)) { if (commit) input.value = String(store.selected[f.key]); return; }
      if (!commit) store.beginInteraction();
      store.update(store.selected.id, { [f.key]: v } as Partial<FurnitureItem>);
      if (commit) store.endInteraction();
    };
    input.addEventListener('input', () => applyNum(false));
    input.addEventListener('change', () => applyNum(true));
    grid.appendChild(el('label', 'num-cell', undefined, [el('span', 'field-label', f.label), input]));
    inputs.set(f.key, input);
  }

  const rotBtns = el('div', 'btn-group', undefined, [-45, 45].map(delta =>
    button(delta < 0 ? '↺ 45°' : '↻ 45°', 'btn-warm sm', () => {
      if (readOnlyState || !store.selected) return;
      store.beginInteraction();
      store.update(store.selected.id, { rotY: store.selected.rotY + delta });
      store.endInteraction();
    })
  ));

  const btnDelete = button('删除这件家具', 'btn-danger', () => {
    if (readOnlyState || !store.selected) return;
    const item = store.selected;
    store.remove(item.id);
    toast(`已删除「${assetName(item.assetId)}」`);
  });

  const selBody = el('div', 'sel-body', undefined, [
    selName,
    el('div', 'panel-row', undefined, [el('span', 'field-label', '房间'), selRoomSelect]),
    grid,
    el('div', 'panel-row', undefined, [el('span', 'field-label', '旋转步进'), rotBtns]),
    btnDelete
  ]);

  root.append(
    actionBar, readOnlyNote,
    el('div', 'section-title', '选中物件'), selEmpty, selBody,
    el('div', 'section-title', '家具目录'),
    el('div', 'panel-hint', '选好房间，家具会放在房间中心。尺寸可调整。'),
    placeRow, catalogList
  );

  let lastSelectedId: string | null = null;
  function refresh(): void {
    const item = store.selected;
    btnUndo.disabled = readOnlyState || !store.canUndo;
    btnRedo.disabled = readOnlyState || !store.canRedo;
    selEmpty.style.display = item ? 'none' : '';
    selBody.style.display = item ? '' : 'none';
    if (item && item.id !== lastSelectedId) {
      const scroller = selBody.closest<HTMLElement>('.drawer-body');
      if (scroller) {
        const top = selBody.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        if (top < 0 || top + selBody.offsetHeight > scroller.clientHeight) {
          scroller.scrollBy({ top: top - 12 });
        }
      }
    }
    lastSelectedId = item ? item.id : null;
    if (!item) return;
    selName.textContent = `${assetName(item.assetId)} · ${roomName(item.roomId)}`;
    if (document.activeElement !== selRoomSelect) selRoomSelect.value = item.roomId;
    for (const [k, inp] of inputs) if (document.activeElement !== inp) inp.value = String(item[k]);
  }
  refresh();

  return {
    refresh,
    setCurrentRoom: roomId => { if (roomId && rooms.some(r => r.id === roomId)) roomSelect.value = roomId; },
    setReadOnly(v: boolean): void {
      readOnlyState = v;
      readOnlyNote.style.display = v ? '' : 'none';
      // 只读提示已说明情况，操作提示隐藏避免文字重复。
      hint.style.display = v ? 'none' : '';
      selEmpty.textContent = v ? '尚未选中家具' : '点选家具即可改尺寸、朝向或位置。';
      for (const c of [roomSelect, selRoomSelect, btnDelete, ...inputs.values(), ...catalogButtons, ...rotBtns.querySelectorAll('button')]) {
        c.disabled = v;
      }
      catalogList.classList.toggle('pane-locked', v);
      placeRow.classList.toggle('pane-locked', v);
      selBody.classList.toggle('pane-locked', v);
      refresh();
    }
  };
}
