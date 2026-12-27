// 家庭档案面板（仅私有本地版）：阶段状态、按房间查看资料条目、水电记录本地表单。
import type { ArchiveData } from '../types/furniture';
import type { RoomData } from '../types/house';
import { el, button, select } from './dom';

const UTILITY_LS_KEY = 'legacyhome.utilityRecords.v1';
const CATEGORY_LABELS: Record<string, string> = { drawing: '图纸', reference: '参考', utility: '水电' };

export interface UtilityRecord {
  id: string;
  title: string;
  roomId: string;
  date: string;
  note: string;
  sourceUrl: string;
  createdAt: string;
}

function loadUtilityRecords(): UtilityRecord[] {
  try {
    const arr: unknown = JSON.parse(localStorage.getItem(UTILITY_LS_KEY) ?? '[]');
    return Array.isArray(arr)
      ? arr.filter((r): r is UtilityRecord => typeof r === 'object' && r !== null && typeof (r as UtilityRecord).id === 'string' && typeof (r as UtilityRecord).title === 'string')
      : [];
  } catch { return []; }
}

function saveUtilityRecords(records: UtilityRecord[]): void {
  try { localStorage.setItem(UTILITY_LS_KEY, JSON.stringify(records)); } catch { /* 忽略配额错误 */ }
}

export function createArchivePanel(opts: { root: HTMLElement; archive: ArchiveData; rooms: RoomData[] }): { refresh(): void } {
  const { root, archive, rooms } = opts;
  const roomName = (id: string) => rooms.find(r => r.id === id)?.name ?? id;

  const statusCard = el('div', 'status-card', undefined, [
    el('div', 'status-label', archive.status.label),
    el('div', 'panel-hint', `记录日期 ${archive.status.asOf}（${archive.status.timezone ?? 'Asia/Shanghai'}）`),
    archive.status.note ? el('div', 'panel-hint', archive.status.note) : null
  ]);

  const filterRow = el('div', 'chip-row');
  const chips = new Map<string, HTMLButtonElement>();
  let filterRoom = 'all';
  const makeChip = (key: string, label: string) => {
    const chip = button(label, 'chip', () => {
      filterRoom = key;
      for (const [k, c] of chips) c.classList.toggle('active', k === filterRoom);
      renderRecords();
    });
    filterRow.appendChild(chip);
    chips.set(key, chip);
    return chip;
  };
  makeChip('all', '全部房间').classList.add('active');
  for (const r of rooms) if (archive.records.some(rec => rec.roomId === r.id)) makeChip(r.id, r.name);

  const recordsList = el('div', 'record-list');
  const recordCard = (badgeCls: string, badge: string, title: string, meta: [string, string], note?: string, extra?: HTMLElement | null, action?: HTMLElement) =>
    el('div', 'record-card', undefined, [
      el('div', 'record-head', undefined, [el('span', `record-badge ${badgeCls}`, badge), el('span', 'record-title', title), action ?? null]),
      el('div', 'record-meta', undefined, meta.map(t => el('span', undefined, t))),
      note ? el('div', 'record-note', note) : null,
      extra ?? null
    ]);

  function renderRecords(): void {
    recordsList.textContent = '';
    const visible = archive.records.filter(r => filterRoom === 'all' || r.roomId === filterRoom);
    if (!visible.length) { recordsList.appendChild(el('div', 'empty-note', '该房间暂无资料条目')); return; }
    for (const rec of visible) {
      let thumb: HTMLElement | null = null;
      if (rec.ref) {
        const img = Object.assign(el('img'), { loading: 'lazy', alt: rec.title, src: rec.ref });
        thumb = Object.assign(button('', 'record-thumb', () => window.open(rec.ref!, '_blank', 'noopener')), { title: '点击查看大图' });
        thumb.appendChild(img);
      }
      recordsList.appendChild(recordCard(`badge-${rec.category}`, CATEGORY_LABELS[rec.category] ?? rec.category, rec.title, [roomName(rec.roomId), rec.date ? `日期 ${rec.date}` : '日期待补'], rec.note, thumb));
    }
  }

  const pending = archive.records.find(r => r.category === 'utility');
  const utilNote = el('div', 'panel-hint', pending ? `${pending.title}：${pending.note ?? '资料尚未整理，可在下方手动录入。'}` : '在下方录入水电点位、施工说明与资料来源；照片可先用来源链接代替。');
  const utilList = el('div', 'record-list');

  function renderUtility(): void {
    utilList.textContent = '';
    const records = loadUtilityRecords().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    if (!records.length) { utilList.appendChild(el('div', 'empty-note', '暂无补充的水电记录（待补资料录入后会显示在这里）')); return; }
    for (const rec of records) {
      const linkRow = rec.sourceUrl
        ? el('div', 'record-meta', undefined, [el('span', undefined, '来源：'), Object.assign(el('a', undefined, rec.sourceUrl), { href: rec.sourceUrl, target: '_blank', rel: 'noopener noreferrer' })])
        : null;
      const delBtn = button('删除', 'btn-ghost sm', () => {
        if (!window.confirm(`删除水电记录「${rec.title}」？`)) return;
        saveUtilityRecords(loadUtilityRecords().filter(r => r.id !== rec.id));
        renderUtility();
      });
      utilList.appendChild(recordCard('badge-utility', '水电', rec.title, [roomName(rec.roomId), rec.date ? `日期 ${rec.date}` : '日期未填'], rec.note, linkRow, delBtn));
    }
  }

  const titleInput = el('input', 'input'); titleInput.placeholder = '标题（必填），如：客厅东墙插座点位';
  const utilRoomSelect = select('input', rooms.map(r => [r.id, r.name]));
  utilRoomSelect.setAttribute('aria-label', '水电记录所在房间');
  const dateInput = el('input', 'input'); dateInput.type = 'date'; dateInput.setAttribute('aria-label', '水电记录日期');
  const urlInput = el('input', 'input'); urlInput.type = 'url'; urlInput.placeholder = '来源链接（可选，https://…）';
  const noteInput = el('textarea', 'input'); noteInput.rows = 2; noteInput.placeholder = '备注（点位/走向/施工说明）';
  const addBtn = button('添加水电记录', 'btn-warm', () => {
    const title = titleInput.value.trim();
    if (!title) { titleInput.focus(); return; }
    const sourceUrl = urlInput.value.trim();
    if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) { window.alert('来源链接必须以 http:// 或 https:// 开头'); return; }
    saveUtilityRecords([...loadUtilityRecords(), {
      id: `ur_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      title, roomId: utilRoomSelect.value, date: dateInput.value, note: noteInput.value.trim(), sourceUrl, createdAt: new Date().toISOString()
    }]);
    titleInput.value = noteInput.value = urlInput.value = dateInput.value = '';
    renderUtility();
  });

  root.append(
    statusCard,
    el('div', 'section-title', '装修资料条目'),
    el('div', 'panel-hint', '「图纸」为户型/尺寸图，「参考」为已有设计/参考资料（非实拍，来源待补）。与「方案」面板中的软装候选相互独立。'),
    filterRow, recordsList,
    el('div', 'section-title', '水电记录（隐蔽工程）'), utilNote, utilList,
    el('div', 'utility-form', undefined, [el('div', 'utility-grid', undefined, [titleInput, utilRoomSelect, dateInput, urlInput]), noteInput, addBtn])
  );
  renderRecords();
  renderUtility();
  return { refresh: () => { renderRecords(); renderUtility(); } };
}
