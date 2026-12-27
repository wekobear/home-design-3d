import { outsideDirection } from './presentation';
import * as THREE from 'three';
import type { WallData, OpeningData } from '../types/house';

// A single list of solids drives both wall meshes and navigation clearances.
export function wallPieces(wallsData: WallData[], openingsData: OpeningData[]) {
  const pieces: { wall: WallData; ux: number; uz: number; angle: number; mid: number;
    s0: number; s1: number; y0: number; y1: number }[] = [];
  const openingsByWall = new Map<string, OpeningData[]>();
  for (const op of openingsData) {
    const list = openingsByWall.get(op.wall);
    if (list) list.push(op); else openingsByWall.set(op.wall, [op]);
  }

  for (const wall of wallsData) {
    const [p1, p2] = wall.points;
    const dx = p2[0] - p1[0], dz = p2[1] - p1[1], length = Math.hypot(dx, dz);
    if (length < 0.001) continue;
    const ux = dx / length, uz = dz / length, angle = Math.atan2(dz, dx);

    const intervals = (openingsByWall.get(wall.id) ?? [])
      .map(op => {
        const s = (op.center[0] - p1[0]) * ux + (op.center[1] - p1[1]) * uz;
        return { start: Math.max(0, s - op.width / 2), end: Math.min(length, s + op.width / 2), op };
      })
      .filter(iv => iv.end - iv.start > 0.01)
      .sort((a, b) => a.start - b.start);

    const addSolid = (s0: number, s1: number, y0: number, y1: number) => {
      if (s1 - s0 <= 0.005 || y1 - y0 <= 0.005) return;
      const mid = (s0 + s1) / 2;
      pieces.push({ wall, ux, uz, angle, mid, s0, s1, y0, y1 });
    };

    let cur = 0;
    for (const iv of intervals) {
      addSolid(cur, iv.start, 0, wall.height);
      addSolid(iv.start, iv.end, 0, iv.op.sill);
      addSolid(iv.start, iv.end, iv.op.top, wall.height);
      cur = Math.max(cur, iv.end);
    }
    addSolid(cur, length, 0, wall.height);
  }
  return pieces;
}

/** 墙体分段开洞构建：每面墙按洞口投影切分为实心段 + 窗台段 + 过梁段 */
export function buildWalls(wallsData: WallData[], openingsData: OpeningData[]): THREE.Group {
  const wallGroup = new THREE.Group();
  wallGroup.name = 'Walls';
  const wallMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });

  for (const { wall, ux, uz, angle, mid, s0, s1, y0, y1 } of wallPieces(wallsData, openingsData)) {
    const [p1] = wall.points;
    const rear = wall.id === 'w_north_main' || wall.id === 'w_north_second_bed';
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(s1 - s0, y1 - y0, wall.thickness,
      rear ? Math.ceil((s1 - s0) * 4) : 1, rear ? 8 : 1), wallMaterial);
    if (wall.kind === 'exterior') mesh.userData.outward = outsideDirection(wall.id);
    const { normal, position } = mesh.geometry.attributes;
    const colors = [];
    for (let i = 0; i < normal.count; i++) {
      const horizontal = Math.abs(normal.getX(i) * ux - normal.getZ(i) * uz) < 0.5;
      const y = position.getY(i) + (y1 + y0) / 2;
      const color = new THREE.Color(horizontal ? 0x8393b5 : 0x5c7095);
      color.lerp(new THREE.Color(horizontal ? 0xc1cfe6 : 0x9aaed0), y / wall.height);
      if (normal.getY(i) > 0.5) color.setHex(0xe8f0ff);
      // A gentle pool of reflected light on the bedroom walls, baked into the
      // vertex colours. It never adds lights or another pass to the render loop.
      if (rear && normal.getZ(i) > .5) {
        const x = p1[0] + (mid + position.getX(i)) * ux;
        const distance = Math.min(Math.abs(x - 1.55), Math.abs(x - 3.65), Math.abs(x + 5.2));
        const light = Math.exp(-.88 * (distance ** 2 + (y - 1.12) ** 2));
        color.lerp(new THREE.Color(0xffdfbc), .55 * light);
      }
      colors.push(...color.toArray());
    }
    mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    mesh.renderOrder = 1;
    mesh.position.set(p1[0] + mid * ux, (y0 + y1) / 2, p1[1] + mid * uz);
    mesh.rotation.y = -angle;
    wallGroup.add(mesh);
  }
  return wallGroup;
}
