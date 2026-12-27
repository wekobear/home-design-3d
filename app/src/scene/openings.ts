import { outsideDirection } from './presentation';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { OpeningData, WallData } from '../types/house';

export function buildOpenings(openingsData: OpeningData[], wallsData: WallData[], type: 'window' | 'door' = 'window'): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Openings';
  const wallMap = new Map(wallsData.map(w => [w.id, w]));
  const glass = new THREE.MeshBasicMaterial({ color: 0x9ed3dc, side: THREE.DoubleSide, transparent: true, opacity: .3, depthWrite: false });
  glass.forceSinglePass = true;
  const aluminum = new THREE.MeshLambertMaterial({ color: 0x858986 });
  const oak = new THREE.MeshLambertMaterial({ color: 0xc7a683 });

  for (const op of openingsData) {
    const wall = wallMap.get(op.wall);
    if (!wall || op.type !== type) continue;
    const [p1, p2] = wall.points;
    const w = op.width, h = op.top - op.sill;
    const isDoor = op.type === 'door';
    const depth = isDoor ? wall.thickness + .028 : .08;
    const frame = new THREE.Group();
    frame.userData = { height: h, outward: wall.kind === 'exterior' ? outsideDirection(wall.id) : undefined };
    frame.position.set(op.center[0], op.sill + h / 2, op.center[1]);
    frame.rotation.y = -Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
    const left = new THREE.BoxGeometry(.042, h, depth).translate((.042 - w) / 2, 0, 0);
    const right = new THREE.BoxGeometry(.042, h, depth).translate((w - .042) / 2, 0, 0);
    if (isDoor) {
      const sill = new THREE.BoxGeometry(w, .014, depth).translate(0, .007 - h / 2, 0);
      frame.add(new THREE.Mesh(mergeGeometries([left, right, sill]), oak));
    } else {
      const sections = Math.ceil(w / 1.15);
      const bars = [
        new THREE.BoxGeometry(w, .048, depth).translate(0, (h - .048) / 2, 0),
        new THREE.BoxGeometry(w, .022, .046).translate(0, h * .22, 0),
      ];
      for (let i = 1; i < sections; i++)
        bars.push(new THREE.BoxGeometry(.042, h, depth).translate((i / sections - .5) * (w - .042), 0, 0));
      const sill = new THREE.BoxGeometry(w + .05, .044, wall.thickness + .05).translate(0, .022 - h / 2, 0);
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(w - .04, h - .04), glass);
      pane.renderOrder = 2;
      frame.add(pane, new THREE.Mesh(mergeGeometries(bars), aluminum), new THREE.Mesh(sill, aluminum),
        new THREE.Mesh(left, aluminum), new THREE.Mesh(right, aluminum));
    }
    group.add(frame);
  }
  return group;
}
