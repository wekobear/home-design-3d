import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import data from '../data/mepPipelines.json';

export type MepRecord = typeof data.records[number];
export const pipelines = data;
export function lineColor(record: MepRecord) {
  const colors = pipelines.layers.find(l => l.id === record.layer)?.colors;
  const color = colors?.[record.line as keyof typeof colors];
  if (!color) throw new Error('未定义管线颜色 ' + record.id);
  return color;
}
export function heightLabel(record: MepRecord) {
  const heights = record.path.map(p => Math.round(p[1] * 100));
  const min = Math.min(...heights), max = Math.max(...heights);
  return (min === max ? String(min) : min + ' 至 ' + max) + ' cm';
}

// Pixel widths keep the same line weight in plan view and perspective. The
// point is a white-edged disc; both geometry types stay legible through walls.
const overlay = { depthTest: false, depthWrite: false, transparent: true, toneMapped: false };
function makeMarker(record: MepRecord) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  for (const [r, fill] of [[31, '#ffffff'], [24, lineColor(record)], [10, '#ffffff']] as const) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(32, 32, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...record.path[0])]),
    new THREE.PointsMaterial({ ...overlay, map, size: 16, sizeAttenuation: false }));
}

export function pickRecord(records: MepRecord[], camera: THREE.Camera, x: number, y: number,
  width: number, height: number, radius: number) {
  const cursor = new THREE.Vector2(x, y);
  let nearest: MepRecord | undefined;
  let best = radius;
  for (const record of records) {
    const points = record.path.map(p => new THREE.Vector3(...p).project(camera));
    let previous: THREE.Vector2 | undefined;
    for (const ndc of points) {
      if (Math.abs(ndc.z) > 1) { previous = undefined; continue; }
      const screen = new THREE.Vector2((ndc.x + 1) * width / 2, (1 - ndc.y) * height / 2);
      if (points.length === 1 || previous) {
        const end = screen.clone();
        if (previous) {
          const vector = end.sub(previous);
          const t = cursor.clone().sub(previous).dot(vector) / (vector.lengthSq() || 1);
          end.copy(previous).lerp(screen, THREE.MathUtils.clamp(t, 0, 1));
        }
        const distance = cursor.distanceTo(end);
        // A point at a junction should win over the pipe terminating beneath it.
        const score = points.length === 1 && distance < 9 ? distance - 10 : distance;
        if (score < best) { best = score; nearest = record; }
      }
      previous = screen;
    }
  }
  return nearest;
}

// Cache the material state once per entry. The same timed transition can be
// reversed mid-flight, with no cloned materials or continuous animation at rest.
export function createTransparency(roots: Array<[THREE.Object3D, number]>) {
  const states = new Map<THREE.Material, { opacity: number; transparent: boolean; depthWrite: boolean; fade: number }>();
  return (progress: number, rescan = false) => {
    if (progress > 0 && (!states.size || rescan)) {
      for (const [root, fade] of roots) root.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return;
        for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
          if (states.has(mat)) continue;
          const { opacity, transparent, depthWrite } = mat;
          states.set(mat, { opacity, transparent, depthWrite, fade });
        }
      });
    }
    for (const [mat, s] of states) {
      const transparent = progress > 0 || s.transparent;
      if (mat.transparent !== transparent) { mat.transparent = transparent; mat.needsUpdate = true; }
      mat.depthWrite = progress > 0 ? false : s.depthWrite;
      mat.opacity = s.opacity * THREE.MathUtils.lerp(1, s.fade, progress);
    }
    if (progress === 0) states.clear();
  };
}

export function createMepXrayLayer(roots: Array<[THREE.Object3D, number]>, requestRender: () => void) {
  const group = new THREE.Group();
  group.name = 'MepXray';
  group.visible = false;
  group.renderOrder = 30;
  const transparency = createTransparency(roots);
  const enabled = new Set(pipelines.layers.map(l => l.id));
  let selected: MepRecord | undefined;
  let amount = 0, target = 0, previous = 0;
  // GLB instances can arrive after the transition's last frame. Capture only
  // unseen materials, before the renderer sees the newly mounted instance.
  for (const [root] of roots) root.addEventListener('childadded', () => {
    if (amount > 0) transparency(amount, true);
  });
  function createRoute(record: MepRecord) {
    const point = record.path.length === 1;
    const mesh = point ? makeMarker(record) : new Line2(
      new LineGeometry().setPositions(record.path.flat()),
      new LineMaterial({ ...overlay, color: lineColor(record), linewidth: 4 }),
    );
    mesh.name = record.id;
    group.add(mesh);
    return { mesh, record };
  }
  const routes: ReturnType<typeof createRoute>[] = [];
  function update() {
    group.visible = amount > 0;
    transparency(amount);
    for (const { mesh, record } of routes) {
      mesh.visible = enabled.has(record.layer);
      const active = selected === record;
      mesh.material.opacity = amount * (selected && !active ? .42 : 1);
      mesh.renderOrder = (active ? 1 : 0) + (mesh instanceof THREE.Points ? 2 : 0);
      if (mesh instanceof THREE.Points) mesh.material.size = active ? 24 : 16;
      else mesh.material.linewidth = active ? 7 : 4;
    }
    requestRender();
  }
  function step(now: number) {
    const delta = Math.max(0, now - previous) / 340;
    previous = now;
    amount += Math.sign(target - amount) * Math.min(Math.abs(target - amount), delta);
    update();
    if (amount !== target) animation = requestAnimationFrame(step);
  }
  let animation = 0;
  return {
    group,
    setActive(active: boolean, immediate = false) {
      if (active && !routes.length) routes.push(...pipelines.records.map(createRoute));
      target = active ? 1 : 0;
      selected = undefined;
      cancelAnimationFrame(animation);
      previous = performance.now();
      if (immediate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) amount = target;
      step(previous);
    },
    toggle(id: string, visible: boolean) {
      if (visible) enabled.add(id); else enabled.delete(id);
      if (selected?.layer === id && !visible) selected = undefined;
      update();
    },
    select(record?: MepRecord) { selected = record; update(); },
    pick(camera: THREE.Camera, ev: PointerEvent, rect: DOMRect) {
      return pickRecord(pipelines.records.filter(r => enabled.has(r.layer)), camera,
        ev.clientX - rect.left, ev.clientY - rect.top, rect.width, rect.height, ev.pointerType === 'touch' ? 16 : 9);
    },
  };
}
