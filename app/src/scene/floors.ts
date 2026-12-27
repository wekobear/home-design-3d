import * as THREE from 'three';
import type { Point2D, RoomData } from '../types/house';
import { createFloorMaterials, TILE_SIZE_WOOD, TILE_SIZE_TILE } from './textures';

/** 多边形顶点均值质心 */
export function polygonCentroid(boundary: Point2D[]): [number, number] {
  let cx = 0, cz = 0;
  for (const [x, z] of boundary) { cx += x; cz += z; }
  return boundary.length ? [cx / boundary.length, cz / boundary.length] : [0, -2.5];
}

/** 多边形 -> 水平地面几何（按世界坐标 1:1 通铺 UV） */
export function buildFloorGeometry(boundary: Point2D[], tileSize: number): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(boundary[0][0], -boundary[0][1]);
  for (let i = 1; i < boundary.length; i++) shape.lineTo(boundary[i][0], -boundary[i][1]);
  shape.closePath();

  const geom = new THREE.ShapeGeometry(shape);
  geom.rotateX(-Math.PI / 2);
  const pos = geom.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i) / tileSize;
    uv[i * 2 + 1] = -pos.getZ(i) / tileSize;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geom;
}

export function buildFloors(roomsData: RoomData[], maxAnisotropy = 16, onTexturesReady?: () => void, original = true): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Floors';
  const { woodMaterial, tileMaterial } = createFloorMaterials(maxAnisotropy, onTexturesReady);

  const addFloor = (id: string, boundary: Point2D[], isWood: boolean) => {
    const mesh = new THREE.Mesh(buildFloorGeometry(boundary, isWood ? TILE_SIZE_WOOD : TILE_SIZE_TILE), isWood ? woodMaterial : tileMaterial);
    mesh.name = `Floor_${id}`;
    mesh.receiveShadow = true;
    mesh.position.y = 0.001;
    group.add(mesh);
    return mesh;
  };

  for (const r of roomsData) {
    if (r.boundary && r.boundary.length >= 3) addFloor(r.id, r.boundary, (original && r.id === 'entry') || r.floor.material === 'herringbone_wood');
  }
  if (original && !roomsData.some(r => r.id === 'corridor')) {
    // Keep the continuous underlay below the finished room surfaces to avoid z-fighting at the thresholds.
    const corridor = addFloor('corridor', [[-1.032, -4.079], [1.105, -4.079], [1.105, -6.3], [-1.032, -6.3]], true);
    corridor.position.y = -0.001;
  }
  return group;
}
