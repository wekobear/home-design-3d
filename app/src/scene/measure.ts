import * as THREE from 'three';
import '../styles/measure.css';

// 自由测量（任意户型复用）：在真实模型表面或顶视地面取两点，屏幕空间的 SVG 标注
// 随相机由 project() 刷新。不向场景添加任何对象，clear() 后覆盖层与状态完全清空。
// 模块自身不监听事件——点击时机与手势由 appBoot 决定并调用 pick/project/clear。

const SVG = 'http://www.w3.org/2000/svg';
const GROUND = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const VERT_CAP = 150000; // 吸附候选顶点上限，超出均匀抽稀，保证大模型点击依然即时
const SNAP = { mouse: 12, touch: 22 }; // 屏幕像素吸附半径，触屏放宽
const FLOOR_Y = .06; // 顶视图优先吸附地面级顶点，平面尺寸不含墙高
const IDLE = '点选模型表面两点测距，端点自动吸附；2D 视图测量水平距离。';
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const fmt = (m: number) => m.toFixed(2) + ' m';
const rise = (dy: number) => Math.abs(dy) > .005 ? (dy > 0 ? '↑ ' : '↓ ') + fmt(Math.abs(dy)) : fmt(0);

type Ends = { a: THREE.Vector3; b: THREE.Vector3 };
type Group = {
  g: SVGGElement; halo: SVGLineElement; line: SVGLineElement; dots: SVGCircleElement[];
  label: SVGTextElement; main: SVGTSpanElement; sub: SVGTSpanElement;
};

export function createMeasure(container: HTMLElement) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'msr-svg');
  const hint = document.createElement('p');
  hint.className = 'msr-hint';
  const cells = (['直线', '水平', '高差'] as const).map(name => {
    const cell = document.createElement('span');
    cell.className = 'msr-cell';
    const title = document.createElement('small');
    title.textContent = name;
    const value = document.createElement('b');
    cell.append(title, value);
    return { cell, value };
  });
  const readout = document.createElement('div');
  readout.className = 'msr-readout';
  readout.append(...cells.map(c => c.cell));
  const status = document.createElement('div');
  status.className = 'msr-status';
  status.append(hint, readout);
  container.append(svg);

  const done: Ends[] = [];
  const nodes: Group[] = [];
  let pending: THREE.Vector3 | null = null;
  let ring: SVGGElement | null = null, ringDot: SVGCircleElement | null = null, ringCore: SVGCircleElement | null = null;

  const tag = <K extends keyof SVGElementTagNameMap>(name: K, cls: string) => {
    const el = document.createElementNS(SVG, name);
    el.setAttribute('class', cls);
    return el;
  };
  const put = (el: Element, key: string, value: number | string) => el.setAttribute(key, String(value));

  function addGroup(): Group {
    const g = tag('g', 'msr-m');
    const halo = tag('line', 'msr-halo');
    const line = tag('line', 'msr-line');
    const dots = [tag('circle', 'msr-dot'), tag('circle', 'msr-dot')];
    const label = tag('text', 'msr-label');
    const main = tag('tspan', 'msr-main');
    const sub = tag('tspan', 'msr-sub');
    for (const d of dots) d.setAttribute('r', '4');
    label.append(main, sub);
    g.append(halo, line, ...dots, label);
    svg.append(g);
    return { g, halo, line, dots, label, main, sub };
  }
  function addRing() {
    const g = tag('g', 'msr-pending');
    const dot = tag('circle', 'msr-ring');
    const core = tag('circle', 'msr-core');
    dot.setAttribute('r', '5');
    core.setAttribute('r', '2.5');
    g.append(dot, core);
    svg.append(g);
    ring = g; ringDot = dot; ringCore = core;
    return g;
  }

  // 可见网格的世界坐标顶点；InstancedMesh 个体无法低成本展开，直接跳过。
  function vertices(targets: THREE.Object3D[]): Float32Array {
    let total = 0;
    for (const root of targets) root.traverseVisible(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
      total += mesh.geometry.attributes.position?.count ?? 0;
    });
    const step = total ? Math.ceil(total / VERT_CAP) : 1;
    const out = new Float32Array(Math.ceil(total / step) * 3);
    let i = 0, cursor = 0;
    const v = new THREE.Vector3();
    for (const root of targets) root.traverseVisible(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
      const pos = mesh.geometry.attributes.position;
      if (!pos) return;
      const first = (step - (cursor % step)) % step;
      cursor += pos.count;
      for (let k = first; k < pos.count; k += step) {
        v.fromBufferAttribute(pos, k).applyMatrix4(mesh.matrixWorld);
        out[i++] = v.x; out[i++] = v.y; out[i++] = v.z;
      }
    });
    return out;
  }

  // 屏幕空间吸附：半径内取最近顶点；顶视图优先地面级，保证平面尺寸不含墙高。
  function snap(x: number, y: number, radius: number, rect: DOMRect, camera: THREE.Camera, pts: Float32Array, top: boolean, surfacePoint: THREE.Vector3) {
    const r2 = radius * radius;
    let best = r2, bestFloor = r2;
    const hit = new THREE.Vector3(), floor = new THREE.Vector3(), v = new THREE.Vector3();
    for (let i = 0; i < pts.length; i += 3) {
      v.set(pts[i], pts[i + 1], pts[i + 2]).project(camera);
      if (v.z > 1 || v.z < -1) continue;
      const d2 = ((v.x + 1) * rect.width / 2 - x) ** 2 + ((1 - v.y) * rect.height / 2 - y) ** 2;
      if (d2 >= r2) continue;
      // A projected vertex may be on a different piece several metres behind
      // the visible surface, particularly at the whole-apartment zoom level.
      if (!top && v.set(pts[i],pts[i+1],pts[i+2]).distanceToSquared(surfacePoint) > .5 ** 2) continue;
      if (d2 < best) { best = d2; hit.set(pts[i], pts[i + 1], pts[i + 2]); }
      if (top && Math.abs(pts[i + 1]) < FLOOR_Y && d2 < bestFloor) { bestFloor = d2; floor.set(pts[i], pts[i + 1], pts[i + 2]); }
    }
    return bestFloor < r2 ? floor : best < r2 ? hit : null;
  }

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  // top 取 y=0 地面平面；透视取最近可见命中（Raycaster 不检查 visible，回溯父链剔除隐藏对象）。
  function hitSurface(event: PointerEvent, rect: DOMRect, camera: THREE.Camera, targets: THREE.Object3D[], top: boolean) {
    ndc.set(((event.clientX - rect.left) * 2) / rect.width - 1, 1 - ((event.clientY - rect.top) * 2) / rect.height);
    ray.setFromCamera(ndc, camera);
    if (top) return ray.ray.intersectPlane(GROUND, new THREE.Vector3());
    const hit = ray.intersectObjects(targets, true).find(item => {
      for (let o: THREE.Object3D | null = item.object; o; o = o.parent) if (!o.visible) return false;
      return true;
    });
    return hit?.point ?? null;
  }

  function guide(text: string, warn = false) {
    hint.textContent = text;
    if (warn) hint.setAttribute('data-warn', ''); else hint.removeAttribute('data-warn');
  }
  function report() {
    const last = done[done.length - 1];
    const rows = last ? [
      fmt(last.a.distanceTo(last.b)),
      fmt(Math.hypot(last.b.x - last.a.x, last.b.z - last.a.z)),
      rise(last.b.y - last.a.y),
    ] : ['—', '—', '—'];
    cells.forEach((cell, i) => { cell.value.textContent = rows[i]; });
  }
  function complete(a: THREE.Vector3, b: THREE.Vector3) {
    done.push({ a, b });
    const n = nodes[done.length - 1] ?? (nodes[done.length - 1] = addGroup());
    const straight = a.distanceTo(b);
    const level = Math.hypot(b.x - a.x, b.z - a.z);
    const dy = b.y - a.y;
    n.main.textContent = fmt(straight);
    n.sub.textContent = Math.abs(dy) > .005 || Math.abs(level - straight) > .005
      ? `水平 ${fmt(level)} · 高差 ${rise(dy)}` : '';
  }

  // 世界坐标 → 屏幕像素；任一端点越出相机即整段隐藏，标注偏到线段上侧。
  function draw(camera: THREE.Camera, rect: DOMRect) {
    svg.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
    const px = new THREE.Vector3();
    const at = (p: THREE.Vector3) => {
      px.copy(p).project(camera);
      return px.z > 1 ? null : { x: (px.x + 1) * rect.width / 2, y: (1 - px.y) * rect.height / 2 };
    };
    done.forEach((m, i) => {
      const n = nodes[i] ?? (nodes[i] = addGroup());
      const a = at(m.a), b = at(m.b);
      if (!a || !b) { n.g.setAttribute('visibility', 'hidden'); return; }
      n.g.removeAttribute('visibility');
      for (const l of [n.halo, n.line]) {
        put(l, 'x1', a.x); put(l, 'y1', a.y); put(l, 'x2', b.x); put(l, 'y2', b.y);
      }
      for (const [d, p] of [[n.dots[0], a], [n.dots[1], b]] as const) { put(d, 'cx', p.x); put(d, 'cy', p.y); }
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      let nx = -dy / len, ny = dx / len;
      if (ny > 0) { nx = -nx; ny = -ny; }
      const x = clamp((a.x + b.x) / 2 + nx * 14, 44, Math.max(44, rect.width - 44));
      const y = clamp((a.y + b.y) / 2 + ny * 14, 16, Math.max(16, rect.height - 32));
      put(n.label, 'x', x); put(n.label, 'y', y);
      put(n.main, 'x', x); put(n.main, 'y', y);
      put(n.sub, 'x', x); put(n.sub, 'y', y + 14);
    });
    if (pending) {
      const mark = ring ?? addRing();
      ring = mark;
      const p = at(pending);
      if (!p) mark.setAttribute('visibility', 'hidden');
      else {
        mark.removeAttribute('visibility');
        put(ringDot!, 'cx', p.x); put(ringDot!, 'cy', p.y);
        put(ringCore!, 'cx', p.x); put(ringCore!, 'cy', p.y);
      }
    } else if (ring) {
      ring.remove(); ring = ringDot = ringCore = null;
    }
  }

  function clear() {
    done.length = 0; nodes.length = 0; pending = null;
    ring = ringDot = ringCore = null;
    svg.replaceChildren();
    guide(IDLE);
    report();
  }

  guide(IDLE);
  report();

  return {
    status,
    pick(event: PointerEvent, camera: THREE.Camera, surface: HTMLCanvasElement, targets: THREE.Object3D[], top: boolean): void {
      const rect = surface.getBoundingClientRect();
      let point = hitSurface(event, rect, camera, targets, top);
      if (point) point = snap(event.clientX - rect.left, event.clientY - rect.top,
        event.pointerType === 'touch' ? SNAP.touch : SNAP.mouse, rect, camera, vertices(targets), top, point) ?? point;
      if (point && top) point.y = 0;
      if (!point) { guide('未命中表面，请在模型或地面处取点。', true); return; }
      if (pending) {
        complete(pending, point);
        pending = null;
        guide(`第 ${done.length} 段完成，可继续点选新一段。`);
      } else {
        pending = point;
        guide('已取起点，再点一点完成测量。');
      }
      draw(camera, rect);
      report();
    },
    project(camera: THREE.Camera, surface: HTMLCanvasElement): void {
      if (pending || done.length) draw(camera, surface.getBoundingClientRect());
    },
    clear,
  };
}
