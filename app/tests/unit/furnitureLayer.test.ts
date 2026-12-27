// H01（真实 GLB 底部居中/变换/拾取）与 H08（共享 GLB 资源精确 dispose）属性测试。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import * as THREE from 'three';
import { FurnitureLayer } from '../../src/scene/furniture';
import { EditorStore } from '../../src/state/editorStore';
import type { AssetCatalog, FurnitureItem } from '../../src/types/furniture';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const catalog: AssetCatalog = JSON.parse(fs.readFileSync(path.join(appRoot, 'src/data/catalog.json'), 'utf8'));
const SEED = 20261203;

// 读取全部 12 个真实 GLB 资产到内存字典，无需网络即可跑生产代码
const realModelsPack: Record<string, ArrayBuffer> = {};
for (const a of catalog.assets) {
  const buf = fs.readFileSync(path.join(appRoot, 'public', a.glb));
  realModelsPack[a.glb] = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

test('H01: 全部 12 种真实 GLB 底部居中(y=0)、中心对齐(x,z)且 0°/90° 长宽对应/互换', () => {
  const layer = new FurnitureLayer(catalog, () => {}, realModelsPack);
  fc.assert(
    fc.property(
      fc.constantFrom(...catalog.assets),
      fc.double({ min: -5, max: 4, noNaN: true }),
      fc.double({ min: -7, max: 2, noNaN: true }),
      fc.double({ min: 0.3, max: 2.5, noNaN: true }),
      fc.double({ min: 0.3, max: 2.5, noNaN: true }),
      fc.double({ min: 0.012, max: 2.2, noNaN: true }),
      fc.constantFrom(0, 90, 180, 270),
      (asset, x, z, w, d, h, rotY) => {
        const item: FurnitureItem = { id: 'it_1', assetId: asset.id, roomId: 'living', x, z, rotY, w, d, h };
        layer.syncItems([item]);
        const obj = layer.pickTargets[0];
        assert.ok(obj, `资产 ${asset.id} 未挂载`);
        obj.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(obj);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());

        assert.ok(Math.abs(box.min.y) < 0.02, `${asset.id} 底面应贴地 y=0，实际 ${box.min.y}`);
        assert.ok(Math.abs(center.x - x) < 0.02, `${asset.id} 中心 x 偏移: ${center.x} vs ${x}`);
        assert.ok(Math.abs(center.z - z) < 0.02, `${asset.id} 中心 z 偏移: ${center.z} vs ${z}`);

        const expectedX = rotY % 180 === 0 ? w : d;
        const expectedZ = rotY % 180 === 0 ? d : w;
        assert.ok(Math.abs(size.x - expectedX) < 0.05, `${asset.id} rot=${rotY} 宽度失配: ${size.x} vs ${expectedX}`);
        assert.ok(Math.abs(size.z - expectedZ) < 0.05, `${asset.id} rot=${rotY} 深度失配: ${size.z} vs ${expectedZ}`);
        assert.ok(Math.abs(size.y - h) < 0.05, `${asset.id} 高度失配: ${size.y} vs ${h}`);

        // 任意子 Mesh 均可上溯拾取到所属 itemId
        let meshCount = 0;
        obj.traverse(n => {
          if (n instanceof THREE.Mesh) {
            meshCount++;
            assert.equal(layer.itemIdOf(n), 'it_1');
          }
        });
        assert.ok(meshCount > 0, `${asset.id} 无网格`);
      }
    ),
    { numRuns: 60, seed: SEED }
  );
  layer.dispose();
});

test('H01: 放置 → 拖拽 → 撤销 → 重做后 3D 实例 Box3 精确还原', () => {
  const store = new EditorStore();
  const layer = new FurnitureLayer(catalog, () => {}, realModelsPack);
  const item: FurnitureItem = { id: 'f_drag', assetId: 'sofa_long', roomId: 'living', x: 1.0, z: -2.0, rotY: 0, w: 2.0, d: 0.95, h: 0.8 };

  store.add(item);
  layer.syncItems(store.items);
  store.beginInteraction();
  store.update('f_drag', { x: 2.5, z: -3.2, rotY: 90 });
  store.endInteraction();
  layer.syncItems(store.items);

  let box = new THREE.Box3().setFromObject(layer.pickTargets[0]);
  assert.ok(Math.abs(box.getCenter(new THREE.Vector3()).x - 2.5) < 0.02);

  store.undo();
  layer.syncItems(store.items);
  box = new THREE.Box3().setFromObject(layer.pickTargets[0]);
  assert.ok(Math.abs(box.getCenter(new THREE.Vector3()).x - 1.0) < 0.02);

  store.redo();
  layer.syncItems(store.items);
  box = new THREE.Box3().setFromObject(layer.pickTargets[0]);
  assert.ok(Math.abs(box.getCenter(new THREE.Vector3()).x - 2.5) < 0.02);
  layer.dispose();
});

test('H08: 共享 GLB 删单件不释放共享资源，layer.dispose() 每份几何/材质恰好释放一次', () => {
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom('chair', 'side_table', 'sofa_long', 'plant'), { minLength: 2, maxLength: 8 }),
      assetIds => {
        const layer = new FurnitureLayer(catalog, () => {}, realModelsPack);
        const items: FurnitureItem[] = assetIds.map((assetId, idx) => ({
          id: `it_${idx}`, assetId, roomId: 'living', x: idx * 0.5 - 2, z: -2, rotY: 0, w: 0.6, d: 0.6, h: 0.8
        }));
        layer.syncItems(items);

        // 统计所有共享几何与材质的 dispose 调用次数
        const geoCounts = new Map<THREE.BufferGeometry, number>();
        const matCounts = new Map<THREE.Material, number>();
        for (const obj of layer.pickTargets) {
          obj.traverse(n => {
            if (!(n instanceof THREE.Mesh)) return;
            if (!geoCounts.has(n.geometry)) {
              geoCounts.set(n.geometry, 0);
              const orig = n.geometry.dispose.bind(n.geometry);
              n.geometry.dispose = () => { geoCounts.set(n.geometry, (geoCounts.get(n.geometry) ?? 0) + 1); orig(); };
            }
            for (const m of Array.isArray(n.material) ? n.material : [n.material]) {
              if (!matCounts.has(m)) {
                matCounts.set(m, 0);
                const orig = m.dispose.bind(m);
                m.dispose = () => { matCounts.set(m, (matCounts.get(m) ?? 0) + 1); orig(); };
              }
            }
          });
        }

        // 删除第一件，其余实例共享资源不得被 dispose
        layer.syncItems(items.slice(1));
        for (const c of geoCounts.values()) assert.equal(c, 0, '删单件误释放了共享几何');
        for (const c of matCounts.values()) assert.equal(c, 0, '删单件误释放了共享材质');

        // 释放整个图层：每份共享资源恰好 dispose 一次
        layer.dispose();
        assert.ok(geoCounts.size > 0 && matCounts.size > 0);
        for (const c of geoCounts.values()) assert.equal(c, 1, '共享几何 dispose 次数应恰好为 1');
        for (const c of matCounts.values()) assert.equal(c, 1, '共享材质 dispose 次数应恰好为 1');
      }
    ),
    { numRuns: 20, seed: SEED }
  );
});
