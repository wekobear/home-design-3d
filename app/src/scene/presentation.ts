import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FurnitureItem } from '../types/furniture';
import type { RoomData } from '../types/house';

// Keep the surveyed geometry intact. Only the display height changes with the viewing direction.
export function createCutaway(walls: THREE.Group, windows: THREE.Group) {
  const pieces = walls.children.map(object => {
    const mesh = object as THREE.Mesh<THREE.BoxGeometry>;
    const height = mesh.geometry.parameters.height;
    const base = mesh.position.y - height / 2;
    return { mesh, height, base, outward: mesh.userData.outward as THREE.Vector2 | undefined };
  });
  const panes = windows.children.map(frame => {
    const height = frame.userData.height as number;
    return { frame, height, base: frame.position.y - height / 2 };
  });
  const view = new THREE.Vector2();
  return (camera: THREE.Camera, target: THREE.Vector3, whole: boolean, top: boolean) => {
    view.set(camera.position.x - target.x, camera.position.z - target.z).normalize();
    const elevation = (outward?: THREE.Vector2) => {
      if (top) return 1.3;
      if (whole) return Infinity;
      if (!outward) return 0.68;
      const far = THREE.MathUtils.smoothstep(-view.dot(outward), -0.35, 0.52);
      return 0.38 + 2.42 * far;
    };
    for (const { mesh, height, base, outward } of pieces) {
      const visibleHeight = Math.min(height, elevation(outward) - base);
      mesh.visible = visibleHeight > 0.005 && !(top && base > 0);
      if (!mesh.visible) continue;
      mesh.position.y = base + visibleHeight / 2;
      mesh.scale.y = visibleHeight / height;
    }
    for (const { frame, height, base } of panes) {
      const visibleHeight = Math.min(height, elevation(frame.userData.outward) - base);
      frame.visible = top || visibleHeight > 0.02;
      if (!frame.visible) continue;
      frame.scale.y = top ? 1 : visibleHeight / height;
      frame.position.y = base + (top ? height : visibleHeight) / 2;
    }
  };
}

export function outsideDirection(id: string) {
  if (id === 'w_north_step' || id === 'w_study_west_s' || id.endsWith('kitchen_west') || id.startsWith('w_west')) return new THREE.Vector2(-1, 0);
  if (id.startsWith('w_north') || id === 'w_east_ac_south') return new THREE.Vector2(0, -1);
  if (id.startsWith('w_east') || id === 'w_feeder_east_jamb') return new THREE.Vector2(1, 0);
  return new THREE.Vector2(0, 1);
}

// The footprint and contact shading use a common map in world space. No shadow pass during orbit.
const mapSize = 512;
export const originalMap = { span: 16, centerX: -.7, centerZ: -2.86 };
function surface({span, centerX, centerZ}: typeof originalMap) {
  const pixels = mapSize/span;
  const c = document.createElement('canvas');
  c.width = c.height = mapSize;
  const ctx = c.getContext('2d')!;
  ctx.scale(pixels, pixels);
  ctx.translate(span / 2 - centerX, span / 2 - centerZ);
  return ctx;
}

export function lightFloors(floors: THREE.Group, walls: THREE.Group, rooms: RoomData[], frame = originalMap) {
  const {span,centerX,centerZ} = frame;
  const baked = surface(frame);
  baked.fillStyle = '#c0c9e0';
  baked.fillRect(centerX-span/2, centerZ-span/2, span, span);
  for (const room of rooms) {
    const [x,,z] = room.cameraIso.target;
    const light = baked.createRadialGradient(x, z, 0.3, x, z, 2.6);
    light.addColorStop(0, '#fff3df');
    light.addColorStop(1, '#fff3df00');
    baked.fillStyle = light;
    baked.fillRect(x - 3, z - 3, 6, 6);
  }
  for (const object of walls.children) {
    const wall = object as THREE.Mesh<THREE.BoxGeometry>;
    const { width, height, depth } = wall.geometry.parameters;
    if (wall.position.y - height / 2 > 0.01) continue;
    baked.save();
    baked.translate(wall.position.x, wall.position.z);
    baked.rotate(-wall.rotation.y);
    baked.shadowColor = '#192043ac';
    baked.fillStyle = '#808293';
    baked.shadowBlur = 14;
    baked.fillRect(-width / 2, -depth / 2, width, depth);
    baked.shadowBlur = 4;
    baked.fillRect(-width / 2, -depth / 2, width, depth);
    baked.restore();
  }
  const map = surface(frame);
  const texture = new THREE.CanvasTexture(map.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.channel = 1;
  for (const obj of floors.children) {
    const mesh = obj as THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
    const position = mesh.geometry.attributes.position;
    const uv = [];
    for (let i = 0; i < position.count; i++) {
      uv.push((position.getX(i) - centerX) / span + 0.5, 0.5 - (position.getZ(i) - centerZ) / span);
    }
    mesh.geometry.setAttribute('uv1', new THREE.Float32BufferAttribute(uv, 2));
    mesh.material.lightMap = texture;
    mesh.material.lightMapIntensity = Math.PI * 1.26;
  }
  return (items: readonly FurnitureItem[]) => {
    map.save();
    map.resetTransform();
    map.drawImage(baked.canvas, 0, 0);
    map.restore();
    for (const item of items) {
      map.save();
      map.translate(item.x, item.z);
      map.rotate(-THREE.MathUtils.degToRad(item.rotY));
      map.fillStyle = '#4b3e34a0';
      map.shadowColor = '#261f2fc0';
      map.shadowBlur = item.h > 0.1 ? 9 : 3;
      map.shadowOffsetY = 2;
      map.beginPath();
      map.roundRect(-item.w * 0.48, -item.d * 0.48, item.w * 0.96, item.d * 0.96, 0.07);
      map.fill();
      map.restore();
    }
    texture.needsUpdate = true;
  };
}

export function makePlinth(rooms: RoomData[], walls: THREE.Group, frame = originalMap) {
  const {span,centerX,centerZ} = frame;
  const shapes = rooms.map(room => new THREE.Shape(room.boundary.map(([x,z]) => new THREE.Vector2(x, -z))));
  const slab = new THREE.ExtrudeGeometry(shapes, { depth: 0.21, bevelEnabled: false });
  slab.rotateX(-Math.PI / 2);
  slab.translate(0, -0.215, 0);
  const block = new THREE.Mesh(slab, new THREE.MeshBasicMaterial({ color: 0x536481 }));
  const shadow = surface(frame);
  shadow.shadowColor = '#030919';
  shadow.shadowBlur = 25;
  shadow.shadowOffsetY = 7;
  shadow.beginPath();
  for (const room of rooms) {
    const [a,...rest] = room.boundary;
    shadow.moveTo(...a);
    for (const p of rest) shadow.lineTo(...p);
    shadow.closePath();
  }
  shadow.fill();
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(span, span), new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, map: new THREE.CanvasTexture(shadow.canvas), opacity: 0.76
  }));
  plane.rotateX(-Math.PI / 2);
  plane.position.set(centerX, -0.23, centerZ);
  block.add(plane);
  // All skirting follows the original wall cuts and shares one draw call.
  const trim: THREE.BoxGeometry[] = [];
  for (const object of walls.children) {
    const wall = object as THREE.Mesh<THREE.BoxGeometry>;
    const { width, height, depth } = wall.geometry.parameters;
    if (wall.position.y - height / 2 > .01) continue;
    trim.push(new THREE.BoxGeometry(width, .092, depth + .032).rotateY(wall.rotation.y)
      .translate(wall.position.x, .047, wall.position.z));
  }
  block.add(new THREE.Mesh(mergeGeometries(trim), new THREE.MeshLambertMaterial({ color: 0xc4b39e })));
  return block;
}
