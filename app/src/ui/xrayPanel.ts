import { heightLabel, lineColor, pipelines, type MepRecord, type createMepXrayLayer } from '../scene/mepXrayLayer';
import { reveal } from './focus';
import { button, el } from './dom';
import { icon } from './icons';
import { DISPLAY_NAMES } from './navbar';

export function createXrayPanel(root: HTMLElement, layer: ReturnType<typeof createMepXrayLayer>) {
  const filters = el('div', 'xray-filters');
  const hint = el('p', 'panel-hint', '点管线或圆形点位，查看规格、埋设高度与走向。');
  const details = el('section', 'xray-details');
  details.setAttribute('aria-live', 'polite');
  const list = el('div', 'xray-list');
  let selected: MepRecord | undefined;
  const rows = new Map<MepRecord, HTMLButtonElement>();
  const boxes = new Map<string, HTMLInputElement>();
  function show(record?: MepRecord) {
    selected = record;
    layer.select(record);
    details.replaceChildren();
    details.hidden = !record;
    hint.hidden = !!record;
    for (const [r, row] of rows) row.setAttribute('aria-pressed', String(record === r));
    if (!record) return;
    details.style.setProperty('--route', lineColor(record));
    const close = button('×', 'xray-close', () => {
      show();
      reveal(rows.get(record));
    });
    close.setAttribute('aria-label', '关闭标注');
    const room = DISPLAY_NAMES[record.roomId] ?? record.roomId;
    details.append(
      el('div', 'stage-row', undefined, [el('strong', '', room + ' · ' + record.name), close]),
      el('div', 'stage-row measurements', undefined, [el('span', '', record.spec), el('span', '', '距地 ' + heightLabel(record))]),
      el('p', '', record.note),
      el('div', 'xray-photo', undefined, [icon('archive'), '施工验收照片 · 待补充']),
    );
    root.closest('.drawer-body')?.scrollTo(0, 0);
    reveal(close);
  }
  const count = el('span', 'xray-count');
  function refresh() {
    let visible = 0;
    for (const [record, row] of rows) {
      row.hidden = !boxes.get(record.layer)!.checked;
      if (!row.hidden) visible++;
    }
    count.textContent = visible + ' 条';
    hint.textContent = visible ? '点管线或圆形点位，查看规格、埋设高度与走向。' : '已隐藏全部管线，勾选图层可恢复显示。';
  }
  for (const group of pipelines.layers) {
    const box = el('input');
    box.type = 'checkbox';
    box.checked = true;
    box.dataset.layer = group.id;
    boxes.set(group.id, box);
    const colors = Object.values(group.colors);
    const mark = el('i');
    mark.style.background = 'linear-gradient(90deg,' + colors[0] + ' 50%,' + colors[colors.length - 1] + ' 50%)';
    filters.append(el('label', '', undefined, [box, mark, group.name]));
    box.onchange = () => {
      layer.toggle(group.id, box.checked);
      if (selected?.layer === group.id && !box.checked) show();
      refresh();
    };
  }
  for (const record of pipelines.records) {
    const row = button('', 'xray-record', () => show(record));
    row.dataset.record = record.id;
    row.style.setProperty('--route', lineColor(record));
    row.append(el('i', record.path.length > 1 ? 'pipe' : 'point'), record.name,
      el('small', '', DISPLAY_NAMES[record.roomId] ?? record.roomId));
    rows.set(record, row);
    list.append(row);
  }
  root.append(el('p', 'xray-notice', pipelines.notice), details, hint, filters,
    el('h3', 'section-title', '管线与点位', [count]), list);
  refresh();
  show();
  return { show };
}
