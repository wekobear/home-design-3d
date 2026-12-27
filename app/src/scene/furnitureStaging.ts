import * as THREE from 'three';
import type { FurnitureItem } from '../types/furniture';
import type { RoomData } from '../types/house';

type Footprint = Pick<FurnitureItem, 'x' | 'z' | 'w' | 'd' | 'rotY'>;
type Polygon = THREE.Vector2[];

export function roomAt(rooms: RoomData[], x: number, z: number) {
  return rooms.find(({ boundary }) => {
    let inside = false;
    for (let i = 0, j = boundary.length - 1; i < boundary.length; j = i++) {
      const [ax, az] = boundary[j], [bx, bz] = boundary[i];
      if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) inside = !inside;
    }
    return inside;
  });
}

export function footprint({ x, z, w, d, rotY }: Footprint): Polygon {
  const a = THREE.MathUtils.degToRad(rotY), c = Math.cos(a), s = Math.sin(a);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([dx, dz]) =>
    new THREE.Vector2(x + (dx * w * c + dz * d * s) / 2, z + (dz * d * c - dx * w * s) / 2));
}

// Use the actual solid pieces at ground level, excluding lintels over doors.
export function wallFootprints(group: THREE.Group) {
  const polygons: Polygon[] = [];
  for (const obj of group.children) {
    const wall = obj as THREE.Mesh<THREE.BoxGeometry>;
    const { width, depth, height } = wall.geometry.parameters;
    if (wall.position.y - height / 2 > .01) continue;
    polygons.push(footprint({ x: wall.position.x, z: wall.position.z, w: width, d: depth,
      rotY: THREE.MathUtils.radToDeg(wall.rotation.y) }));
  }
  return polygons;
}

export function overlap(a: Polygon, b: Polygon) {
  // Separating axes of both oriented rectangles, including diagonal furniture.
  for (const rect of [a, b]) {
    for (let i = 0; i < 2; i++) {
      const axis = rect[i + 1].clone().sub(rect[i]).normalize();
      const pa = a.map(p => p.dot(axis)), pb = b.map(p => p.dot(axis));
      if (Math.max(...pa) <= Math.min(...pb) + 1e-8 || Math.max(...pb) <= Math.min(...pa) + 1e-8) return false;
    }
  }
  return true;
}

export function nearestWall(item: Footprint, walls: Polygon[]) {
  const corners = footprint(item);
  let distance = Infinity;
  const from = new THREE.Vector2(), to = new THREE.Vector2();
  const edge = new THREE.Vector2(), delta = new THREE.Vector2(), projection = new THREE.Vector2();
  function measure(points: Polygon, sides: Polygon) {
    for (let i = 0; i < 4; i++) {
      const start = sides[i];
      edge.subVectors(sides[(i + 1) % 4], start);
      for (const p of points) {
        const t = THREE.MathUtils.clamp(delta.subVectors(p, start).dot(edge) / edge.lengthSq(), 0, 1);
        projection.copy(start).addScaledVector(edge, t);
        const gap = projection.distanceTo(p);
        if (gap >= distance) continue;
        distance = gap;
        from.copy(points === corners ? p : projection);
        to.copy(points === corners ? projection : p);
      }
    }
  }
  for (const wall of walls) {
    if (overlap(corners, wall)) return { distance: 0, from, to };
    measure(corners, wall);
    measure(wall, corners);
  }
  return { distance, from, to };
}

// Corner tests alone miss a diagonal item spanning a notch in a concave room.
// Clip each boundary segment against the open interior of the oriented box.
function crossesInterior(a: THREE.Vector2, b: THREE.Vector2, box: Polygon) {
  let from = 0, to = 1;
  for (const index of [1, 3]) {
    const axis = box[index].clone().sub(box[0]);
    const length = axis.length();
    axis.normalize();
    const origin = a.clone().sub(box[0]).dot(axis);
    const delta = b.clone().sub(a).dot(axis);
    if (Math.abs(delta) < 1e-9) {
      if (origin <= 1e-8 || origin >= length - 1e-8) return false;
      continue;
    }
    const u = (1e-8 - origin) / delta, v = (length - 1e-8 - origin) / delta;
    from = Math.max(from, Math.min(u, v));
    to = Math.min(to, Math.max(u, v));
    if (from >= to) return false;
  }
  return true;
}

export function fitsRoom(item: Footprint, room: RoomData, walls: Polygon[]) {
  const corners = footprint(item);
  if (!roomAt([room], item.x, item.z) || !corners.every(p => roomAt([room], p.x, p.y))) return false;
  if (walls.some(w => overlap(corners, w))) return false;
  const boundary = room.boundary.map(([x, z]) => new THREE.Vector2(x, z));
  return !boundary.some((a, i) => crossesInterior(a, boundary[(i + 1) % boundary.length], corners));
}

export function findPlacement(room: RoomData, size: Pick<Footprint, 'w' | 'd'> & { rotY?: number },
  items: readonly FurnitureItem[], walls: Polygon[]) {
  const [cx,,cz] = room.cameraIso.target;
  const occupied = items.filter(i => i.h > .025).map(footprint);
  let fallback: { x: number; z: number } | undefined;
  // Search in order of proximity. An occupied but legal spot is preferable to
  // silently sending an item into a neighbouring room.
  for (let ring = 0; ring < 24; ring++) {
    const count = Math.max(1, ring * 6);
    for (let i = 0; i < count; i++) {
      const a = i * Math.PI * 2 / count;
      const x = Math.round((cx + .18 * ring * Math.cos(a)) * 100) / 100;
      const z = Math.round((cz + .18 * ring * Math.sin(a)) * 100) / 100;
      const candidate = { ...size, x, z, rotY: size.rotY ?? 0 };
      if (!fitsRoom(candidate, room, walls)) continue;
      const corners = footprint(candidate);
      fallback ??= { x, z };
      if (!occupied.some(p => overlap(corners, p))) return { x, z };
    }
  }
  return fallback;
}

export const cm = (value: number) => Math.round(value * 1000) / 10;
export function clearance(distance: number) {
  if (!Number.isFinite(distance)) return { text: '墙距未知', contact: false, showRuler: false };
  // Round once before comparing boundaries. Keep real 0.1 mm gaps distinct from contact.
  const tenthsMm = Math.round(distance * 10_000);
  if (tenthsMm <= 0) return { text: '已贴墙（0 cm）', contact: true, showRuler: false };
  const value = tenthsMm < 100 ? '<1' : tenthsMm / 100;
  return { text: `最近墙距 ${value} cm`, contact: false, showRuler: true };
}

// The projection follows the actual camera, so zoom and pan never change the
// measured distance. All annotation nodes are passive; the canvas owns drags.
function planAnnotation(container: HTMLElement) {
  const ns = 'http://www.w3.org/2000/svg';
  const overlay = document.createElement('div');
  overlay.className = 'plan-annotation';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.hidden = true;
  const svg = document.createElementNS(ns, 'svg');
  const box = document.createElementNS(ns, 'polygon');
  const ruler = document.createElementNS(ns, 'line');
  const corners = Array.from({ length: 4 }, () => document.createElementNS(ns, 'circle'));
  const tag = document.createElement('div');
  tag.className = 'plan-dimension';
  const size = document.createElement('span'), gap = document.createElement('strong');
  tag.append(size, gap);
  svg.append(box, ruler, ...corners);
  overlay.append(svg, tag);
  container.append(overlay);
  const position = new THREE.Vector3();
  let points: Polygon = [];
  let measure: ReturnType<typeof nearestWall> | undefined;
  return {
    update(item: FurnitureItem, result: ReturnType<typeof nearestWall>, reading: ReturnType<typeof clearance>) {
      points = footprint(item);
      measure = result;
      size.textContent = cm(item.w) + ' × ' + cm(item.d) + ' cm';
      gap.textContent = reading.text;
      gap.classList.toggle('contact', reading.contact);
      ruler.style.display = reading.showRuler ? '' : 'none';
    },
    project(camera: THREE.Camera, surface: HTMLCanvasElement, selected: boolean) {
      const visible = selected && camera instanceof THREE.OrthographicCamera;
      if (!visible || !measure) {
        if (!overlay.hidden) overlay.hidden = true;
        return;
      }
      const width = surface.clientWidth, height = surface.clientHeight;
      const project = (p: THREE.Vector2) => {
        position.set(p.x, 0, p.y).project(camera);
        return { x: (position.x + 1) * width / 2, y: (1 - position.y) * height / 2 };
      };
      const projected = points.map(project);
      const xs = projected.map(p => p.x), ys = projected.map(p => p.y);
      const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
      overlay.hidden = left >= width || right <= 0 || top >= height || bottom <= 0;
      if (overlay.hidden) return;
      const w = tag.offsetWidth, h = tag.offsetHeight;
      // Prefer the empty side margins on a short phone or when closely zoomed.
      const beside = height < 200 || (top < h + 14 && bottom > height - h - 14);
      let x = (left + right - w) / 2, y = top > h + 14 ? top - h - 10 : bottom + 10;
      if (beside && Math.max(left, width - right) >= w + 14) {
        const onLeft = left >= w + 14 && (left < width - right || width - right < w + 14);
        x = onLeft ? left - w - 10 : right + 10;
        y = (top + bottom - h) / 2;
      }
      x = THREE.MathUtils.clamp(x, 4, width - w - 4);
      y = THREE.MathUtils.clamp(y, 4, height - h - 4);
      tag.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)';
      box.setAttribute('points', projected.map(p => p.x + ',' + p.y).join(' '));
      projected.forEach(({x,y}, i) => {
        corners[i].setAttribute('cx', String(x));
        corners[i].setAttribute('cy', String(y));
      });
      const a = project(measure.from), b = project(measure.to);
      ruler.setAttribute('x1', String(a.x));
      ruler.setAttribute('y1', String(a.y));
      ruler.setAttribute('x2', String(b.x));
      ruler.setAttribute('y2', String(b.y));
    },
  };
}

export function createGuides(rooms: RoomData[], walls: Polygon[], container: HTMLElement) {
  const annotation = planAnnotation(container);
  const group = new THREE.Group();
  const line = new THREE.LineBasicMaterial({ color: 0x79f0d1, transparent: true, depthTest: false, depthWrite: false });
  const boundary = new THREE.LineBasicMaterial({ color: 0x94caff, transparent: true, opacity: .72, depthTest: false, depthWrite: false });
  const ruler = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), line);
  group.add(ruler);
  const outlines = rooms.map(room => {
    const path = room.boundary.map(([x, z]) => new THREE.Vector3(x, .025, z));
    const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(path), boundary);
    outline.name = room.id;
    group.add(outline);
    return outline;
  });
  group.visible = false;
  group.renderOrder = 8;
  return {
    group,
    project(camera: THREE.Camera, surface: HTMLCanvasElement) {
      annotation.project(camera, surface, group.visible);
    },
    update(item: FurnitureItem | null) {
      group.visible = !!item;
      if (!item) return;
      for (const o of outlines) o.visible = o.name === item.roomId;
      const measure = nearestWall(item, walls);
      const { from, to } = measure;
      const reading = clearance(measure.distance);
      annotation.update(item, measure, reading);
      ruler.visible = reading.showRuler;
      const positions = ruler.geometry.attributes.position;
      positions.setXYZ(0, from.x, .025, from.y);
      positions.setXYZ(1, to.x, .025, to.y);
      positions.needsUpdate = true;
      ruler.geometry.computeBoundingSphere();
      return reading;
    },
  };
}
