import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { layoutCatalog, furnitureCatalog, finishes } from '../../src/data/furnitureCatalog';
import { decodeSharePayload, encodeSharePayload, validatePlan } from '../../src/data/planSchema';
import rawHouse from '../../src/data/house.json';
import plan from '../../src/data/default-layout.json';
import { FurnitureLayer } from '../../src/scene/furniture';
import { buildWalls } from '../../src/scene/walls';
import { clearance, findPlacement, footprint, nearestWall, roomAt, wallFootprints } from '../../src/scene/furnitureStaging';
import type { HouseData } from '../../src/types/house';

const house = rawHouse as unknown as HouseData;
const rooms = new Set(house.rooms.map(r => r.id));
const walls = wallFootprints(buildWalls(house.walls, house.openings));

test('全套内建模型贴地、与标注尺寸一致、可独立拾取', () => {
  const layer = new FurnitureLayer(layoutCatalog, assert.fail);
  const items = furnitureCatalog.filter(a => a.glb.startsWith('builtin:')).map(a =>
    ({ id: 'item-' + a.id, assetId: a.id, x: 2, z: -3, rotY: 0, roomId: 'living', ...a.defaultSize }));
  layer.syncItems(items);
  assert.ok(items.length >= 10);
  assert.equal(layer.pickTargets.length, items.length);
  layer.pickTargets.forEach((obj, i) => {
    const item = items[i];
    assert.equal(layer.itemIdOf(obj), item.id);
    const box = new THREE.Box3().setFromObject(obj);
    const { x, y, z } = box.getSize(new THREE.Vector3());
    assert.ok(Math.abs(box.min.y) < 1e-5, item.assetId);
    assert.ok(Math.max(Math.abs(x - item.w), Math.abs(y - item.h), Math.abs(z - item.d)) < 1e-4, item.assetId);
  });
  layer.dispose();
});

test('同款两件家具换色相互独立，配色可随旧格式分享链接往返', () => {
  const layer = new FurnitureLayer(layoutCatalog, assert.fail);
  const source = plan.items.find(i => i.assetId === 'sofa_long')!;
  const other = { ...source, id: 'duplicate' };
  layer.syncItems([source, other]);
  const original = layer.pickTargets[0] as THREE.Mesh;
  const before = original.geometry.attributes.color.array.slice();
  const painted = { ...other, assetId: 'sofa_long~sage', rotY: 45 };
  layer.syncItems([source, painted]);
  assert.deepEqual(original.geometry.attributes.color.array, before);
  assert.notDeepEqual((layer.pickTargets[1] as THREE.Mesh).geometry.attributes.color.array, before);
  assert.ok(validatePlan(plan, layoutCatalog, rooms).ok);
  const payload = encodeSharePayload({ ...plan, items: [source, painted] });
  const result = validatePlan(decodeSharePayload(payload), layoutCatalog, rooms);
  assert.ok(result.ok);
  assert.deepEqual(result.plan.items, [source, painted]);
  layer.dispose();
});

test('全屋客厅添加任一款家具时中心与角点都在房内，家具不压墙', () => {
  const living = house.rooms.find(r => r.id === 'living')!;
  assert.equal(new Set(layoutCatalog.assets.map(a => a.id)).size, finishes.length * furnitureCatalog.length);
  for (const asset of furnitureCatalog) {
    const spot = findPlacement(living, asset.defaultSize, plan.items, walls);
    assert.ok(spot, asset.id);
    const item = { ...asset.defaultSize, ...spot, rotY: 0 };
    for (const { x, y } of footprint(item)) assert.equal(roomAt(house.rooms, x, y)?.id, living.id);
    assert.ok(nearestWall(item, walls).distance > 0);
  }
  assert.equal(roomAt(house.rooms, -5, -7.8), undefined);
  assert.equal(findPlacement(living, { w: 5, d: 5 }, [], walls), undefined);
});

test('旋转后的墙距取外轮廓到真实墙面，碰撞与门洞不误报', () => {
  const wall = wallFootprints(buildWalls([
    { id: 'wall', points: [[-5, 0], [5, 0]], height: 2.8, thickness: .2, kind: 'interior' },
  ], [{ id: 'door', type: 'door', wall: 'wall', center: [0, 0], width: 1, sill: 0, top: 2.1 }]));
  assert.equal(wall.length, 2);
  const item = { w: 2, d: 1, rotY: 0, x: 3, z: 2 };
  assert.ok(Math.abs(nearestWall(item, wall).distance - 1.4) < 1e-6);
  assert.ok(Math.abs(nearestWall({ ...item, rotY: 45 }, wall).distance - (1.9 - 1.5 / Math.sqrt(2))) < 1e-6);
  assert.equal(nearestWall({ ...item, z: .2 }, wall).distance, 0);
  assert.ok(Math.abs(nearestWall({ ...item, w: .6, x: 0, z: 0 }, wall).distance - .2) < 1e-6);
});

test('墙距按 0.1 毫米判定贴墙、微小间隙和整厘米，未知距离不显示测距线', () => {
  for (const [mm, text, contact] of [
    [-1, '已贴墙（0 cm）', true],
    [0, '已贴墙（0 cm）', true],
    [.1, '最近墙距 <1 cm', false],
    [5, '最近墙距 <1 cm', false],
    [9.9, '最近墙距 <1 cm', false],
    [9.999999, '最近墙距 1 cm', false],
    [10, '最近墙距 1 cm', false],
    [10.1, '最近墙距 1.01 cm', false],
    [96, '最近墙距 9.6 cm', false],
  ] as const) {
    assert.deepEqual(clearance(mm / 1000), { text, contact, showRuler: !contact }, mm + ' mm');
  }
  for (const distance of [Infinity, NaN]) {
    assert.deepEqual(clearance(distance), { text: '墙距未知', contact: false, showRuler: false });
  }
});

test('客厅沙发贴东墙和距墙 1 cm 不受尺寸与坐标浮点尾差影响', () => {
  const sofa = plan.items.find(i => i.id === 'f_sofa_1')!;
  const read = (w: number, x: number) => clearance(nearestWall({ ...sofa, w, x }, walls).distance);
  const touching = { text: '已贴墙（0 cm）', contact: true, showRuler: false };
  const oneCm = { text: '最近墙距 1 cm', contact: false, showRuler: true };
  assert.deepEqual(read(1.8, 4.136), oneCm);
  assert.deepEqual(read(1.7, 4.196), touching);
  // The east wall's inner face is at 5046 mm. Keep test inputs on the 1 mm editor grid.
  for (let width = 1400; width <= 2400; width += 2) {
    const x = 5046 - width / 2;
    assert.deepEqual(read(width / 1000, x / 1000), touching, width + ' mm');
    assert.deepEqual(read(width / 1000, (x - 10) / 1000), oneCm, width + ' mm');
  }
});
