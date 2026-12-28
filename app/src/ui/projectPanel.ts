import sample from '../../../docs/examples/reading-flat.project.json';
import {
  area,
  boundsOf,
  makeProject,
  PROJECT_SCHEMA,
  readProject,
  type DesignProject,
} from '../data/designProject';
import { PLAN_SCHEMA } from '../data/planSchema';
import { createProject, projects } from '../state/projects';
import type { EditorStore } from '../state/editorStore';
import type { HouseData } from '../types/house';
import { button, el, select } from './dom';
import { cycleFocus, reveal } from './focus';
import { icon } from './icons';

function drawing(house: HouseData) {
  const { cx, cz, width, depth } = boundsOf(house.rooms.flatMap((r) => r.boundary));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const scale = Math.min(286 / width, 122 / depth);
  const xy = ([x, z]: number[]) => [160 + (x - cx) * scale, 76 + (z - cz) * scale];
  svg.setAttribute('viewBox', '0 0 320 152');
  svg.setAttribute('aria-hidden', 'true');
  function add(tag: string, attrs: Record<string, number | string>, content = '') {
    const node = document.createElementNS(svg.namespaceURI, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    node.textContent = content;
    svg.append(node);
  }
  for (const r of house.rooms) {
    add('polygon', { points: r.boundary.map((p) => xy(p).join(',')).join(' '), fill: '#7cadff24' });
    const b = boundsOf(r.boundary);
    const [x, y] = xy([b.cx, b.cz]);
    if (Math.min(b.width, b.depth) * scale > 30) {
      add('text', { x, y: y - 2, fill: '#f2f6ff' }, r.name.slice(0, Math.floor((b.width * scale) / 13)));
      add('text', { x, y: y + 13, fill: '#9abbe8' }, area(r.boundary).toFixed(1) + ' ㎡');
    }
  }
  for (const w of house.walls) {
    const [a, b] = w.points.map(xy);
    add('line', {
      x1: a[0],
      y1: a[1],
      x2: b[0],
      y2: b[1],
      stroke: '#b9d5ff',
      'stroke-width': Math.max(1.5, w.thickness * scale),
    });
  }
  for (const o of house.openings) {
    const [x, y] = xy(o.center),
      [a, b] = house.walls.find((w) => w.id === o.wall)!.points;
    const deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    add('rect', {
      x: x - (o.width * scale) / 2,
      y: y - 3,
      width: o.width * scale,
      height: 6,
      fill: o.type === 'window' ? '#659ff4' : '#14233c',
      transform: 'rotate(' + deg + ' ' + x + ' ' + y + ')',
    });
  }
  return svg;
}

export function createProjectPanel(
  id: string | null,
  name: string,
  house: HouseData,
  store: EditorStore,
  save: () => Promise<boolean>
) {
  const dialog = el('dialog', 'project-dialog');
  dialog.setAttribute('aria-label', '设计项目');
  dialog.addEventListener('keydown', event => cycleFocus(event, dialog));
  document.body.append(dialog);
  const errors = el('p', 'design-error');
  errors.setAttribute('role', 'alert');
  const content = el('div', 'project-content');
  const heading = el('h2');
  const close = button('', '', () => dialog.close());
  close.append(icon('close'));
  close.setAttribute('aria-label', '关闭项目窗口');
  dialog.append(el('div', 'stage-row', undefined, [heading, close]), content, errors);
  async function run(fn: () => void | Promise<void>) {
    errors.textContent = '';
    try {
      await fn();
    } catch (e) {
      errors.textContent = (e as Error).message;
    }
  }
  async function openProject(target: string | null | DesignProject) {
    const items = store.items;
    if (store.dirty && (!await save() || items !== store.items)) throw new Error('请先导出备份，当前草稿无法写入浏览器');
    const key = typeof target === 'object' && target ? createProject(target) : target;
    const url = new URL(location.pathname, location.href);
    if (key) url.searchParams.set('project', key);
    url.hash = 'design';
    location.assign(url);
  }
  function snapshot(projectName = name): DesignProject {
    return readProject({
      schema: PROJECT_SCHEMA,
      name: projectName,
      house,
      plan: {
        schema: PLAN_SCHEMA,
        name: store.planName,
        items: store.items,
        updatedAt: new Date().toISOString(),
      },
    });
  }
  function download() {
    const data = snapshot();
    const link = el('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    link.download = data.name.replace(/[\\/:*?"<>|]/g, '_') + '.project.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
  const file = el('input');
  file.type = 'file';
  file.accept = '.json,application/json';
  file.hidden = true;
  file.onchange = async () => {
    const selected = file.files?.[0];
    file.value = '';
    if (!selected) return;
    try {
      if (selected.size > 2_000_000) throw new Error('请选择小于 2 MB 的户型或项目 JSON');
      const data = readProject(JSON.parse(await selected.text()));
      configure(data);
    } catch (e) {
      errors.textContent = '导入失败，' + (e instanceof SyntaxError ? '文件不是有效 JSON' : (e as Error).message);
    }
  };
  function input(value: string, numeric = false) {
    const field = el('input', 'input');
    if (numeric) {
      field.type = 'number';
      field.step = '.01';
      field.inputMode = 'decimal';
    } else field.maxLength = 40;
    field.value = value;
    return field;
  }
  const field = (label: string, node: HTMLElement) => el('label', 'project-field', label, [node]);
  function configure(source?: DesignProject) {
    heading.textContent = source ? '从户型创建副本' : '新建户型';
    errors.textContent = '';
    const title = input(source?.name ?? '新设计项目');
    const preview = el('div', 'project-figure');
    const summary = el('div', 'project-metrics');
    const count = select('input', [
      ['1', '单间'],
      ['2', '两间'],
      ['3', '三间'],
      ['4', '四间'],
    ]);
    const width = input('8', true),
      depth = input('5', true),
      height = input('2.8', true);
    count.value = '2';
    const rows = el('div', 'project-rooms');
    const design = ['起居室', '卧室', '书房', '客房'].map((n) => ({
      name: input(n),
      width: input('4', true),
      floor: select('input', [
        ['herringbone_wood', '木地板'],
        ['tile_cream', '瓷砖'],
      ]),
    }));
    const keep = el('input');
    keep.type = 'checkbox';
    keep.checked = true;
    function build() {
      if (source)
        return readProject({
          ...source,
          name: title.value,
          plan: keep.checked ? source.plan : { schema: PLAN_SCHEMA, name: '空白方案', items: [] },
        });
      return makeProject(
        title.value,
        width.valueAsNumber,
        depth.valueAsNumber,
        height.valueAsNumber,
        design
          .slice(0, +count.value)
          .map((r) => ({ name: r.name.value, width: r.width.valueAsNumber, material: r.floor.value }))
      );
    }
    function refresh() {
      const n = +count.value;
      design[n - 1].width.value = (
        width.valueAsNumber - design.slice(0, n - 1).reduce((s, r) => s + r.width.valueAsNumber + 0.12, 0)
      ).toFixed(2);
      preview.replaceChildren();
      summary.textContent = '';
      run(() => {
        const data = build();
        preview.append(drawing(data.house));
        summary.textContent = metrics(data.house) + ' · ' + data.plan.items.length + ' 件家具';
      });
    }
    function split() {
      const n = +count.value;
      rows.replaceChildren(
        ...design.slice(0, n).map((r, i) => {
          r.width.readOnly = i === n - 1;
          r.width.value = ((width.valueAsNumber - 0.12 * (n - 1)) / n).toFixed(2);
          return el('div', 'project-grid', undefined, [
            field('房间 ' + (i + 1), r.name),
            field(i === n - 1 ? '剩余净宽' : '净宽 (m)', r.width),
            field('地面', r.floor),
          ]);
        })
      );
      refresh();
    }
    count.onchange = split;
    content.oninput = refresh;
    content.replaceChildren(preview, summary, field('项目名称', title));
    if (source) content.append(el('label', 'project-keep', undefined, [keep, '带入当前方案的家具与配色']));
    else {
      content.append(
        el('div', 'project-grid', undefined, [
          field('总宽 (m)', width),
          field('进深 (m)', depth),
          field('层高 (m)', height),
        ]),
        field('并排分间 · 隔墙厚 12 cm', count),
        rows
      );
    }
    content.append(
      el('div', 'project-actions', undefined, [
        button('返回', 'btn-ghost', show),
        button('创建并打开', 'btn-warm', () => run(() => openProject(build()))),
      ])
    );
    split();
    dialog.scrollTop = 0;
    reveal(title);
  }
  function metrics(h: HouseData) {
    return h.rooms.length + ' 个空间 · ' + h.rooms.reduce((s, r) => s + area(r.boundary), 0).toFixed(1) + ' ㎡';
  }
  function show() {
    content.oninput = null;
    errors.textContent = '';
    heading.textContent = '设计项目';
    const switcher = select('input', [
      ['', '原始住宅'],
      ...projects().map((p) => [p.id, p.name] as [string, string]),
    ]);
    switcher.value = id ?? '';
    switcher.setAttribute('aria-label', '切换设计项目');
    switcher.onchange = () => run(() => openProject(switcher.value || null));
    content.replaceChildren(
      el('div', 'project-figure', undefined, [drawing(house)]),
      el('div', 'project-metrics', metrics(house) + ' · ' + store.items.length + ' 件家具'),
      field('当前项目 · 保存在本机浏览器', switcher),
      el('div', 'project-actions', undefined, [
        button('新建户型', 'btn-warm', () => configure()),
        button('复制当前项目', 'btn-glass', () => run(() => configure(snapshot(name.slice(0, 36) + ' 副本')))),
      ]),
      el('div', 'project-actions', undefined, [
        button('导入项目', 'btn-glass', () => file.click()),
        button('导出项目', 'btn-glass', () => run(download)),
      ]),
      file,
      button('体验样例 · L 形起居厅与阅读角', 'project-example', () => run(() => configure(readProject(sample)))),
      el(
        'p',
        'project-note',
        '项目 JSON 包含户型和当前软装方案。可导入自定义多边形户型，也可单独导入户型 JSON。每次导入都创建独立副本。'
      )
    );
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    reveal(close);
  }
  const entry = button('', 'project-entry', show);
  entry.title = '新建、切换或导入设计项目';
  entry.append(icon('layers'), el('span', '', name), el('small', '', '切换项目  ›'));
  return {
    entry,
    download: () => {
      try {
        download();
      } catch (e) {
        show();
        errors.textContent = (e as Error).message;
      }
    },
  };
}
