import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from 'three';

// tsx 不转译 CSS；与 helpers.ts 补全局对象的思路一致，把样式导入垫成空模块。
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export default {}', shortCircuit: true };
    return next(url, context);
  },
});

// 极简 DOM stub：记录属性与子树，供投影坐标与状态文案断言。
class Fake {
  tagName: string;
  children: Fake[] = [];
  attrs = new Map<string, string>();
  parent: Fake | null = null;
  className = '';
  private text = '';
  constructor(tag: string) { this.tagName = tag; }
  get textContent(): string {
    return this.children.length ? this.children.map(c => c.textContent).join('') : this.text;
  }
  set textContent(v: string) { this.text = v; }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  removeAttribute(k: string) { this.attrs.delete(k); }
  append(...kids: Fake[]) { for (const k of kids) { k.parent = this; this.children.push(k); } }
  replaceChildren() { for (const k of this.children) k.parent = null; this.children.length = 0; }
  remove() {
    const p = this.parent;
    if (p) { p.children = p.children.filter(c => c !== this); this.parent = null; }
  }
}
Object.defineProperty(globalThis, 'document', {
  value: {
    createElement: (tag: string) => new Fake(tag),
    createElementNS: (_ns: string, tag: string) => new Fake(tag),
  },
  configurable: true, writable: true,
});

const { createMeasure } = await import('../../src/scene/measure');

const RECT = { left: 0, top: 0, width: 800, height: 500 } as DOMRect;
const canvas = { getBoundingClientRect: () => RECT } as unknown as HTMLCanvasElement;
const tap = (x: number, y: number, pointerType = 'mouse') =>
  ({ clientX: x, clientY: y, pointerType } as unknown as PointerEvent);

function setup(camera: THREE.Camera, ...meshes: THREE.Mesh[]) {
  const container = new Fake();
  const ui = createMeasure(container as unknown as HTMLElement);
  const scene = new THREE.Scene();
  scene.add(...meshes);
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld();
  return { ui, scene, svg: container.children[0], status: ui.status as unknown as Fake };
}

// 世界坐标 → 点击像素（与模块内投影公式一致）
function where(p: [number, number, number], camera: THREE.Camera) {
  const q = new THREE.Vector3(...p).project(camera);
  return { x: (q.x + 1) * RECT.width / 2, y: (1 - q.y) * RECT.height / 2 };
}
const num = (v: string | null) => Number(v);
const lineOf = (group: Fake) => group.children.find(c => c.attrs.get('class') === 'msr-line')!;
const cellValue = (status: Fake, name: string) => {
  const cell = status.children[1].children.find(c => c.children[0].textContent === name)!;
  return cell.children[1].textContent;
};

const iso = () => {
  const camera = new THREE.PerspectiveCamera(50, RECT.width / RECT.height, .1, 100);
  camera.position.set(2.5, 4, 7);
  camera.lookAt(0, 0, 0);
  return camera;
};
const ground = () => new THREE.Mesh(new THREE.PlaneGeometry(12, 12).rotateX(-Math.PI / 2));
const box = (w: number, h: number, d: number) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d));
  mesh.position.y = h / 2;
  return mesh;
};

test('透视表面取两点：直线、水平、高差精确成段，标注与端点随投影落位', () => {
  const camera = iso();
  const { ui, scene, svg, status } = setup(camera, ground());
  const first = where([0, 0, 0], camera), second = where([3, 0, 0], camera);

  ui.pick(tap(first.x, first.y), camera, canvas, [scene], false);
  assert.equal(svg.children.length, 1, '仅待选环');
  assert.equal(cellValue(status, '直线'), '—');

  ui.pick(tap(second.x, second.y), camera, canvas, [scene], false);
  assert.equal(svg.children.length, 1);
  assert.equal(cellValue(status, '直线'), '3.00 m');
  assert.equal(cellValue(status, '水平'), '3.00 m');
  assert.equal(cellValue(status, '高差'), '0.00 m');
  assert.match(status.textContent, /第 1 段完成/);
  assert.equal(status.children[0].getAttribute('data-warn'), null, '成功后无告警');

  const group = svg.children[0];
  const line = lineOf(group);
  const close = (key: string, want: number) => Math.abs(num(line.attrs.get(key)) - want) < 1e-6;
  assert.ok(close('x1', first.x) && close('y1', first.y) && close('x2', second.x) && close('y2', second.y),
    '线段端点与点击投影一致');
  assert.equal(group.children[4].children[0].textContent, '3.00 m', '共面时只显示主值');
});

test('端点吸附到顶点：鼠标小半径、触屏大半径，18px 偏移下行为不同', () => {
  const at = (dx: number, dy: number, pointerType = 'mouse') => {
    const camera = iso();
    const { ui, scene, status } = setup(camera, ground(), box(2, 2.8, 2));
    const a = where([1, 0, 1], camera), b = where([1, 0, -1], camera);
    ui.pick(tap(a.x + dx, a.y + dy, pointerType), camera, canvas, [scene], false);
    ui.pick(tap(b.x + dx, b.y + dy, pointerType), camera, canvas, [scene], false);
    return status.textContent;
  };
  // 鼠标 7px：仍在 12px 半径内，吸附到墙角，得精确 2 m
  assert.match(at(7, 7), /直线\s*2\.00 m/);
  // 触屏 18px：22px 半径内吸附成功
  assert.match(at(18, 0, 'touch'), /直线\s*2\.00 m/);
  // 鼠标 18px：超出半径，用表面原始点，距离偏离 2 m
  const raw = at(18, 0);
  const value = Number(raw.match(/直线\s*([\d.]+) m/)?.[1]);
  assert.ok(Math.abs(value - 2) > .004, `未吸附时应为表面点：${raw}`);
});

test('防空点：空白处忽略并告警，已选起点不被破坏，第三点续测新段', () => {
  const camera = iso();
  const { ui, scene, svg, status } = setup(camera, ground());
  ui.pick(tap(400, 20), camera, canvas, [scene], false);
  assert.equal(svg.children.length, 0, '空白不产生覆盖层');
  assert.notEqual(status.children[0].getAttribute('data-warn'), null);

  const p = where([3, 0, 0], camera);
  ui.pick(tap(p.x, p.y), camera, canvas, [scene], false);
  assert.equal(status.children[0].getAttribute('data-warn'), null, '命中后撤下告警');

  ui.pick(tap(400, 20), camera, canvas, [scene], false);
  assert.equal(svg.children.length, 1, '起点保留为待选环');

  const q = where([0, 0, -4], camera);
  ui.pick(tap(q.x, q.y), camera, canvas, [scene], false);
  ui.pick(tap(p.x, p.y), camera, canvas, [scene], false);
  ui.pick(tap(q.x, q.y), camera, canvas, [scene], false);
  assert.equal(svg.children.length, 2, '段独立累积');
  assert.equal(cellValue(status, '直线'), '5.00 m');
});

test('顶视图：地面平面取点，吸附优先地面级顶点而不含墙高', () => {
  const camera = new THREE.OrthographicCamera(-6, 6, 3.75, -3.75, .1, 50);
  camera.position.set(0, 20, 0);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);
  const { ui, scene, status } = setup(camera, ground(), box(4, 2.8, 4));
  // 正交俯视下墙脚 (±2,0,±2) 与墙顶 (±2,2.8,±2) 落在同一像素，必须优先吸附墙脚
  const a = where([2, 0, 2], camera), b = where([-2, 0, 2], camera);
  ui.pick(tap(a.x + 5, a.y), camera, canvas, [scene], true);
  ui.pick(tap(b.x + 5, b.y), camera, canvas, [scene], true);
  assert.equal(cellValue(status, '直线'), '4.00 m');
  assert.equal(cellValue(status, '水平'), '4.00 m');
  assert.equal(cellValue(status, '高差'), '0.00 m', '顶视图吸附墙脚而非墙顶');
});

test('project 跟随相机：坐标实时刷新，端点越出相机则整段隐藏、待选环同理', () => {
  const camera = iso();
  const { ui, scene, svg } = setup(camera, ground());
  const a = where([0, 0, 0], camera), b = where([3, 0, 0], camera);
  ui.pick(tap(a.x, a.y), camera, canvas, [scene], false);
  ui.pick(tap(b.x, b.y), camera, canvas, [scene], false);

  camera.position.set(5, 4, 8);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  ui.project(camera, canvas);
  const moved = where([0, 0, 0], camera);
  const x1 = num(lineOf(svg.children[0]).attrs.get('x1'));
  const y1 = num(lineOf(svg.children[0]).attrs.get('y1'));
  assert.ok(Math.abs(x1 - moved.x) < 1e-6 && Math.abs(y1 - moved.y) < 1e-6, '标注跟随新机位');

  camera.position.set(0, 1.5, -8);
  camera.lookAt(0, 1.5, -20);
  camera.updateMatrixWorld();
  ui.project(camera, canvas);
  assert.equal(svg.children[0].getAttribute('visibility'), 'hidden');

  const pending = setup(iso(), ground());
  const look = iso();
  const p = where([3, 0, 0], look);
  pending.ui.pick(tap(p.x, p.y), look, canvas, [pending.scene], false);
  look.position.set(0, 1.5, -8);
  look.lookAt(0, 1.5, -20);
  look.updateMatrixWorld();
  pending.ui.project(look, canvas);
  assert.equal(pending.svg.children[0].getAttribute('visibility'), 'hidden', '待选环越出相机同样隐藏');
});

test('clear 撤清：覆盖层、待选环与读数全部复位，可立即重新测量', () => {
  const camera = iso();
  const { ui, scene, svg, status } = setup(camera, ground());
  const a = where([0, 0, 0], camera), b = where([3, 0, 0], camera), c = where([1, 0, 1], camera);
  ui.pick(tap(a.x, a.y), camera, canvas, [scene], false);
  ui.pick(tap(b.x, b.y), camera, canvas, [scene], false);
  ui.pick(tap(c.x, c.y), camera, canvas, [scene], false);
  assert.ok(svg.children.length >= 2);

  ui.clear();
  assert.equal(svg.children.length, 0, '清除后无覆盖层标记');
  assert.equal(cellValue(status, '直线'), '—');
  assert.match(status.textContent, /点选模型表面两点测距/);

  ui.pick(tap(a.x, a.y), camera, canvas, [scene], false);
  ui.pick(tap(b.x, b.y), camera, canvas, [scene], false);
  assert.equal(cellValue(status, '直线'), '3.00 m');
});
