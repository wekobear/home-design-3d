// H01 + H08：真实 GLB 实例几何与共享资源回收。
// H01 历史 bug：GLB 原点被外层变换覆盖 → 穿墙/错位/拾取落空。
//   用真实 public/models/*.glb（12 资产）经 FurnitureLayer（modelsPack 内联，无网络）放置实例，
//   以实例世界包围盒验证：底面贴地 y≈0、中心对准 (x,z)、0°/90° 包围盒宽深互换、随机旋转后仍贴地居中。
// H08 历史 bug：共享 GLB 资源未回收 → 删除单件不得销毁共享原型；dispose 恰好一次。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { FurnitureLayer } from '../../src/scene/furniture.ts';
import type { AssetCatalog, FurnitureItem } from '../../src/types/furniture';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const catalog = JSON.parse(await readFile(path.join(appRoot, 'src/data/catalog.json'), 'utf8')) as AssetCatalog;

// 全部 12 个资产的真实 GLB 以 ArrayBuffer 注入（绕过 fetch，走生产解析/归一化代码）
const modelsPack: Record<string, ArrayBuffer> = {};
for (const asset of catalog.assets) {
  modelsPack[asset.glb] = await readFile(path.join(appRoot, 'public', asset.glb)).then(b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

let loadErrors: string[] = [];
function makeLayer(): FurnitureLayer {
  loadErrors = [];
  return new FurnitureLayer(catalog, name => loadErrors.push(name), modelsPack);
}

const worldBoxOf = (layer: FurnitureLayer, itemId: string): THREE.Box3 => {
  layer.group.updateMatrixWorld(true);
  const obj = (layer.group.children as THREE.Object3D[]).find(o => o.userData.itemId === itemId);
  assert.ok(obj, `实例 ${itemId} 不在场景中`);
  return new THREE.Box3().setFromObject(obj!);
};

const mkItem = (over: Partial<FurnitureItem>): FurnitureItem => ({
  id: 'it_test', assetId: catalog.assets[0].id, roomId: 'living',
  x: 0, z: 0, rotY: 0, w: 1, d: 1, h: 1, ...over
});

function settle(layer: FurnitureLayer, items: FurnitureItem[]): Promise<void> {
  return new Promise(resolve => {
    layer.syncItems(items, () => {
      // 等 mount 完成后下一拍（syncItems 的 onSettled 在挂载后调用）
      resolve();
    });
  });
}

test('H01：12 个真实 GLB 放置后底面贴地、中心对准（含外层变换的原点归一化）', async () => {
  const layer = makeLayer();
  const items = catalog.assets.map((a, i) => mkItem({
    id: `it_${a.id}`, assetId: a.id,
    x: -5 + (i % 6) * 2, z: -6 + Math.floor(i / 6) * 3,
    w: a.defaultSize.w, d: a.defaultSize.d, h: a.defaultSize.h
  }));
  await settle(layer, items);
  assert.equal(loadErrors.length, 0, `GLB 加载失败：${loadErrors.join(',')}`);
  for (const item of items) {
    const box = worldBoxOf(layer, item.id);
    assert.ok(Math.abs(box.min.y) < 0.01, `${item.assetId} 底面 y=${box.min.y.toFixed(4)}（应贴地 ≈0）`);
    const center = box.getCenter(new THREE.Vector3());
    assert.ok(Math.abs(center.x - item.x) < 0.01, `${item.assetId} 中心 x 偏移 ${(center.x - item.x).toFixed(4)}`);
    assert.ok(Math.abs(center.z - item.z) < 0.01, `${item.assetId} 中心 z 偏移 ${(center.z - item.z).toFixed(4)}`);
  }
});

test('H01：0° 与 90° 旋转的包围盒宽深互换（拾取/包围盒正确性）', async () => {
  const layer = makeLayer();
  await settle(layer, []);
  for (const a of catalog.assets) {
    const sizeOf = async (rotY: number) => {
      const item = mkItem({ id: `r_${a.id}_${rotY}`, assetId: a.id, rotY, w: a.defaultSize.w, d: a.defaultSize.d, h: a.defaultSize.h });
      layer.syncItems([item]);
      await new Promise(r => setTimeout(r, 30));
      const box = worldBoxOf(layer, item.id);
      const s = box.getSize(new THREE.Vector3());
      return { w: s.x, d: s.z, h: s.y };
    };
    const at0 = await sizeOf(0);
    const at90 = await sizeOf(90);
    // 旋转 90° 后：宽↔深互换，高不变
    assert.ok(Math.abs(at90.w - at0.d) < 0.02, `${a.id} 90° 宽 ${at90.w.toFixed(3)} ≠ 0° 深 ${at0.d.toFixed(3)}`);
    assert.ok(Math.abs(at90.d - at0.w) < 0.02, `${a.id} 90° 深 ${at90.d.toFixed(3)} ≠ 0° 宽 ${at0.w.toFixed(3)}`);
    assert.ok(Math.abs(at90.h - at0.h) < 0.02, `${a.id} 高度随旋转变化`);
  }
});

test('H01 属性：随机旋转/尺寸/位置下底面恒贴地且中心对准（拾取不落空）', async () => {
  const layer = makeLayer();
  await settle(layer, []);
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...catalog.assets),
      fc.double({ min: -6, max: 5, noNaN: true }),
      fc.double({ min: -8, max: 2, noNaN: true }),
      fc.integer({ min: 0, max: 359 }),
      fc.double({ min: 0.3, max: 2.5, noNaN: true }),
      fc.double({ min: 0.3, max: 2.5, noNaN: true }),
      fc.double({ min: 0.3, max: 2.5, noNaN: true }),
      async (asset, x, z, rotY, w, d, h) => {
        const item = mkItem({ id: `p_${asset.id}`, assetId: asset.id, x, z, rotY, w, d, h });
        layer.syncItems([item]);
        await new Promise(r => setTimeout(r, 20));
        const box = worldBoxOf(layer, item.id);
        assert.ok(Math.abs(box.min.y) < 0.015, `${asset.id} rotY=${rotY} 底面 y=${box.min.y.toFixed(4)}`);
        const center = box.getCenter(new THREE.Vector3());
        assert.ok(Math.abs(center.x - x) < 0.02 && Math.abs(center.z - z) < 0.02, `${asset.id} rotY=${rotY} 中心偏移`);
      }
    ),
    { numRuns: 60 }
  );
});

test('H01：syncItems 更新位置即拖拽语义（不重挂对象、变换即时生效）', async () => {
  const layer = makeLayer();
  const a = catalog.assets[0];
  const item = mkItem({ id: 'drag', assetId: a.id, x: 0, z: 0, w: a.defaultSize.w, d: a.defaultSize.d, h: a.defaultSize.h });
  await settle(layer, [item]);
  const objBefore = (layer.group.children as THREE.Object3D[]).find(o => o.userData.itemId === 'drag');
  layer.syncItems([{ ...item, x: 3.5, z: -2.25 }]);
  await new Promise(r => setTimeout(r, 20));
  const objAfter = (layer.group.children as THREE.Object3D[]).find(o => o.userData.itemId === 'drag');
  assert.equal(objAfter, objBefore, '位置更新重挂了对象（应复用实例）');
  const box = worldBoxOf(layer, 'drag');
  const center = box.getCenter(new THREE.Vector3());
  assert.ok(Math.abs(center.x - 3.5) < 0.01 && Math.abs(center.z - (-2.25)) < 0.01, '拖拽后包围盒未跟随');
});

test('H08：删除单件保留共享原型；随机添加/删除/重建序列后 dispose 恰好一次', async () => {
  const layer = makeLayer();
  const [a, b] = catalog.assets;
  const itemA1 = mkItem({ id: 'a1', assetId: a.id, x: 0, z: 0 });
  const itemA2 = mkItem({ id: 'a2', assetId: a.id, x: 2, z: 0 });
  const itemB = mkItem({ id: 'b1', assetId: b.id, x: -2, z: 0 });
  await settle(layer, [itemA1, itemA2, itemB]);

  // 删除 a1：a2 与 b 不受影响（共享原型保留）
  layer.syncItems([itemA2, itemB]);
  await new Promise(r => setTimeout(r, 20));
  assert.ok(worldBoxOf(layer, 'a2'), '删除同资产另一件后实例丢失');
  assert.ok(worldBoxOf(layer, 'b1'), '删除波及其它资产');

  // 重建 a1（原型复用，不重新 parse）
  layer.syncItems([itemA1, itemA2, itemB]);
  await new Promise(r => setTimeout(r, 20));
  assert.ok(worldBoxOf(layer, 'a1'), '重建实例失败');

  // 统计每个共享资源的 dispose 次数
  const disposeCount = new Map<THREE.BufferGeometry | THREE.Material | THREE.Texture, number>();
  const track = <T extends THREE.BufferGeometry | THREE.Material | THREE.Texture>(obj: T): T => {
    const orig = obj.dispose.bind(obj);
    obj.dispose = () => { disposeCount.set(obj, (disposeCount.get(obj) ?? 0) + 1); orig(); };
    return obj;
  };
  for (const proto of (layer as unknown as { prototypes: Map<string, THREE.Object3D> }).prototypes.values()) {
    proto.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return;
      track(o.geometry);
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        track(m as THREE.Material);
        for (const v of Object.values(m as THREE.Material)) if (v instanceof THREE.Texture) track(v);
      }
    });
  }
  layer.dispose();
  assert.ok(disposeCount.size > 0, '未追踪到任何共享资源');
  for (const [res, n] of disposeCount) {
    assert.equal(n, 1, `资源 ${res.uuid} dispose ${n} 次（应恰好一次）`);
  }
  // dispose 后场景为空
  assert.equal(layer.group.children.length, 0, 'dispose 后场景残留对象');
});

test('等待模型下载时撤销或替换方案，只显示最后一次布局', async t => {
  let release = () => {};
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>(resolve => {
    release = () => resolve(new Response(modelsPack[catalog.assets[0].glb]));
  }));
  await fc.assert(fc.asyncProperty(fc.array(fc.integer({ min: -4, max: 4 }), { maxLength: 8 }), async xs => {
    const layer = new FurnitureLayer(catalog, () => assert.fail('模型下载失败'));
    const first = settle(layer, [mkItem({})]);
    const latest = xs.map((x, index) => mkItem({ id: 'last-' + index, x }));
    const last = settle(layer, latest);
    release();
    await Promise.all([first, last]);
    assert.deepEqual(layer.group.children.map(o => [o.userData.itemId, o.position.x]), latest.map(i => [i.id, i.x]));
    layer.dispose();
  }));
});
