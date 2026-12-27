// 定制柜 custom_cabinet：分列规格解析、目录兼容、planSchema/分享链路往返、3D 原型与图层同步。
// 覆盖的关键面：
//  - 仅 assetId + 常规几何字段的柜体条目始终合法（无 custom 按柜宽推导默认分列）
//  - 分享链接第 10 位（custom）向后兼容：旧链接照常打开，篡改得到结构化错误
//  - 渲染端对非法规格永不抛错（本地存储被篡改时回退默认分列）
//  - 同款同规格共享原型，改规格重建实例；dispose 释放全部 GPU 资源

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import * as THREE from 'three';
import { installLocation } from './helpers';

installLocation();
const { validatePlan, encodeSharePayload, decodeSharePayload, MAX_ITEMS, PLAN_SCHEMA } =
  await import('../../src/data/planSchema.ts');
const cab = await import('../../src/data/cabinetConfig.ts');
import { furnitureCatalog, layoutCatalog } from '../../src/data/furnitureCatalog';
import { stagedModel } from '../../src/scene/stagedModels';
import { FurnitureLayer } from '../../src/scene/furniture';
import { EditorStore } from '../../src/state/editorStore';
import rawHouse from '../../src/data/house.json';
import type { HouseData } from '../../src/types/house';
import type { AssetCatalogEntry, FurnitureItem, LayoutPlan } from '../../src/types/furniture';

const roomIds = new Set((rawHouse as unknown as HouseData).rooms.map(r => r.id));

const mkCabinet = (over: Partial<FurnitureItem> = {}): FurnitureItem => ({
  id: 'f_cab', assetId: 'custom_cabinet', roomId: [...roomIds][0]!,
  x: 0, z: 0, rotY: 0, w: 1.6, d: 0.6, h: 2.4, ...over,
});
const mkPlan = (items: FurnitureItem[]): LayoutPlan => ({
  schema: PLAN_SCHEMA, name: '柜体测试', updatedAt: '2026-12-27T00:00:00.000Z', items,
});
const cabinetEntry = furnitureCatalog.find(a => a.id === cab.CABINET_ASSET)!;
const vertexCount = (asset: AssetCatalogEntry, custom?: string) =>
  (stagedModel(asset, custom).geometry.attributes.position as THREE.BufferAttribute).count;

// ==================== 分列规格纯逻辑 ====================

test('规格解析只接受 1~6 个 d/r/o 字符，非法输入回退 null', () => {
  for (const good of ['d', 'o', 'r', 'ddro', 'oooooo']) assert.equal(cab.parseCabinetSpec(good), good);
  for (const bad of ['', 'ddddddd', 'dx', 'DD', ' d ', 5, null, undefined, {}, ['d']]) {
    assert.equal(cab.parseCabinetSpec(bad), null, JSON.stringify(bad ?? 'null'));
  }
});

test('默认分列随柜宽自适应且全部为门板；非法 custom 的柜体回退默认（加载安全）', () => {
  assert.equal(cab.defaultCabinetSpec(0.01), 'dd');
  assert.equal(cab.defaultCabinetSpec(1.2), 'dd');
  assert.equal(cab.defaultCabinetSpec(1.6), 'ddd');
  assert.equal(cab.defaultCabinetSpec(5), 'dddddd');
  fc.assert(fc.property(fc.double({ min: 0.01, max: 5, noNaN: true }), w => {
    const spec = cab.defaultCabinetSpec(w);
    assert.match(spec, /^d{2,6}$/);
  }));
  assert.equal(cab.cabinetSpecOf(mkCabinet({ custom: 'xx' })), 'ddd');
  assert.equal(cab.cabinetSpecOf(mkCabinet({ custom: undefined })), 'ddd');
  assert.equal(cab.cabinetSpecOf(mkCabinet({ custom: 'dr' })), 'dr');
  assert.equal(cab.cabinetSpecOf(mkCabinet({ assetId: 'wardrobe', custom: 'dr' })), null);
  assert.equal(cab.cabinetSpecOf(mkCabinet({ assetId: 'custom_cabinet~sage' })), 'ddd');
});

test('列型循环与列数调整收敛在合法区间，非法输入不抛错', () => {
  assert.equal(cab.cycleColumn('dddd', 1), 'drdd');
  assert.equal(cab.cycleColumn('drdd', 1), 'dodd');
  assert.equal(cab.cycleColumn('dodd', 1), 'dddd');
  assert.equal(cab.cycleColumn('bad spec', 0), 'rd'); // 回退默认 'dd' 后再循环首列
  assert.equal(cab.cycleColumn('dd', 9), 'dd');
  assert.equal(cab.withColumnCount('dd', 4), 'dddd');
  assert.equal(cab.withColumnCount('dddo', 2), 'dd');
  assert.equal(cab.withColumnCount('dd', 99), 'dddddd');
  assert.equal(cab.withColumnCount('dddddd', 0), 'd');
  assert.equal(cab.cabinetColumns('bad', 1.6).join(','), 'door,door,door');
  assert.equal(cab.cabinetColumns('dro', 1.6).join(','), 'door,drawer,open');
});

test('抽屉/开放格行数随柜高自适应且有界', () => {
  assert.equal(cab.drawerRows(0.2), 1);
  assert.equal(cab.drawerRows(0.7), 2);
  assert.equal(cab.drawerRows(5), 6);
  fc.assert(fc.property(fc.double({ min: 0.01, max: 5, noNaN: true }), h => {
    assert.ok(cab.drawerRows(h) >= 1 && cab.drawerRows(h) <= 6);
  }));
});

// ==================== 目录与 schema 兼容 ====================

test('目录条目为内建模型，配色变体齐全可校验', () => {
  assert.equal(cabinetEntry.category, '收纳');
  assert.ok(cabinetEntry.glb.startsWith('builtin:'));
  for (const suffix of ['', '~sage', '~walnut', '~mist']) {
    assert.ok(layoutCatalog.assets.some(a => a.id === 'custom_cabinet' + suffix));
  }
  assert.ok(validatePlan(mkPlan([mkCabinet({ assetId: 'custom_cabinet~walnut', custom: 'dro' })]), layoutCatalog, roomIds).ok);
});

test('仅 assetId + 常规几何字段的柜体条目合法，custom 字段原样保留', () => {
  const bare = validatePlan(mkPlan([mkCabinet()]), layoutCatalog, roomIds);
  assert.ok(bare.ok, bare.ok ? '' : bare.errors.join(';'));
  assert.ok(bare.ok && !('custom' in bare.plan.items[0]));

  const customed = validatePlan(mkPlan([mkCabinet({ custom: 'ddro' })]), layoutCatalog, roomIds);
  assert.ok(customed.ok, customed.ok ? '' : customed.errors.join(';'));
  assert.equal(customed.ok && customed.plan.items[0].custom, 'ddro');
});

test('非法规格与跨资产携带都被结构化拒绝（不抛异常）', () => {
  for (const [label, item] of [
    ['规格非法字符', mkCabinet({ custom: 'dx' })],
    ['规格为空串', mkCabinet({ custom: '' })],
    ['规格超长', mkCabinet({ custom: 'ddddddd' })],
    ['规格非字符串', mkCabinet({ custom: 3 as unknown as string })],
    ['非柜体携带', mkCabinet({ assetId: 'wardrobe', custom: 'dd' })],
    ['未知字段仍在', { ...mkCabinet({ custom: 'dd' }), photo: 'x' }],
  ] as [string, FurnitureItem][]) {
    const result = validatePlan(mkPlan([item]), layoutCatalog, roomIds);
    assert.equal(result.ok, false, `「${label}」应被拒绝`);
    assert.ok(result.errors.length > 0);
  }
});

test('分享链接第 10 位往返保留分列规格；旧格式行（9 位）照常解码', () => {
  fc.assert(fc.property(
    fc.array(fc.constantFrom('d', 'r', 'o'), { minLength: 1, maxLength: 6 }).map(a => a.join('')),
    fc.array(fc.constantFrom('d', 'r', 'o'), { minLength: 1, maxLength: 6 }).map(a => a.join('')),
    (s1, s2) => {
      const plan = mkPlan([mkCabinet({ id: 'a', custom: s1 }), mkCabinet({ id: 'b', assetId: 'custom_cabinet~mist', custom: s2 })]);
      const payload = encodeSharePayload(plan);
      const decoded = decodeSharePayload(payload);
      const v = validatePlan(decoded, layoutCatalog, roomIds);
      assert.ok(v.ok, v.ok ? '' : v.errors.join(';'));
      assert.deepEqual(v.plan.items.map(i => i.custom), [s1, s2]);
    }
  ), { numRuns: 120 });

  const bare = validatePlan(decodeSharePayload(encodeSharePayload(mkPlan([mkCabinet()]))), layoutCatalog, roomIds);
  assert.ok(bare.ok);
  assert.ok(bare.ok && !('custom' in bare.plan.items[0]));

  // 篡改第 10 位为非字符串 → 校验拒绝而非崩溃
  const evil = mkPlan([mkCabinet({ custom: 'dd' })]);
  const raw = JSON.parse(new TextDecoder().decode(
    Buffer.from(encodeSharePayload(evil).replace(/-/g, '+').replace(/_/g, '/'), 'base64')));
  raw.i[0][9] = 42;
  const tampered = Buffer.from(JSON.stringify(raw)).toString('base64url');
  assert.equal(validatePlan(decodeSharePayload(tampered), layoutCatalog, roomIds).ok, false);
});

// ==================== 3D 原型 ====================

test('任意规格与配色的柜体原型都收敛到目录尺寸且贴地', () => {
  fc.assert(fc.property(
    fc.array(fc.constantFrom('d', 'r', 'o'), { minLength: 1, maxLength: 6 }).map(a => a.join('')),
    fc.constantFrom('', '~sage', '~walnut', '~mist'),
    (spec, suffix) => {
      const asset = layoutCatalog.assets.find(a => a.id === 'custom_cabinet' + suffix)!;
      const geo = stagedModel(asset, spec).geometry;
      geo.computeBoundingBox();
      const { min, max } = geo.boundingBox!;
      const { w, d, h } = asset.baseSize;
      for (const [axis, lo, hi] of [['x', -w / 2, w / 2], ['y', 0, h], ['z', -d / 2, d / 2]] as const) {
        assert.ok(Math.abs(min[axis] - lo) < 1e-4 && Math.abs(max[axis] - hi) < 1e-4,
          `${suffix}/${spec} ${axis}: ${min[axis]}..${max[axis]}`);
      }
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        for (const v of [pos.getX(i), pos.getY(i), pos.getZ(i)]) assert.ok(Number.isFinite(v));
      }
    }
  ), { numRuns: 60 });
});

test('规格决定几何：同规格确定性复现，异规格不同，篡改规格回退默认', () => {
  const count = (custom?: string) => vertexCount(cabinetEntry, custom);
  assert.equal(count('dr'), count('dr'));
  assert.notEqual(count('dddd'), count('oooo'));
  assert.notEqual(count('dd'), count('ddddd'));
  assert.equal(count('bad spec!'), count(undefined), '非法规格应与默认分列一致');
});

// ==================== 图层同步与资源释放 ====================

test('图层按规格缓存原型：同规格共享几何，异规格独立实例，改规格即重建', () => {
  const layer = new FurnitureLayer(layoutCatalog, assert.fail);
  const a = mkCabinet({ id: 'a', custom: 'dr' });
  const b = mkCabinet({ id: 'b', custom: 'dr' });
  const c = mkCabinet({ id: 'c', custom: 'oo' });
  layer.syncItems([a, b, c]);
  assert.equal(layer.pickTargets.length, 3);
  const [oa, ob, oc] = layer.pickTargets;
  assert.equal(oa!.userData.protoKey, 'custom_cabinet|dr');
  assert.equal(oa!.geometry, ob!.geometry);
  assert.notEqual(oa!.geometry, oc!.geometry);
  assert.equal(oc!.userData.protoKey, 'custom_cabinet|oo');

  // 未写 custom 的柜体按宽推导默认（1.6m → 3 列），加宽后键随宽变化
  const bare = mkCabinet({ id: 'd' });
  layer.syncItems([a, b, c, bare]);
  const od = layer.pickTargets[3]!;
  assert.equal(od.userData.protoKey, 'custom_cabinet|ddd');
  layer.syncItems([a, b, c, { ...bare, w: 2.4 }]);
  assert.equal(layer.pickTargets[3]!.userData.protoKey, 'custom_cabinet|dddd');
  assert.notEqual(layer.pickTargets[3]!.uuid, od.uuid);

  // 改规格：实例被替换为新几何（重建的实例会追加到对象表尾部，按 id 查找）
  const before = oa!.uuid;
  layer.syncItems([{ ...a, custom: 'or' }, b, c, { ...bare, w: 2.4 }]);
  const replaced = layer.pickTargets.find(o => o.userData.itemId === 'a')!;
  assert.notEqual(replaced.uuid, before);
  assert.equal(replaced.userData.protoKey, 'custom_cabinet|or');
  layer.dispose();
  assert.equal(layer.group.children.length, 0);
});

test('柜体与旧家具混排、带配色变体可同步与释放', () => {
  const layer = new FurnitureLayer(layoutCatalog, assert.fail);
  const sofa = furnitureCatalog.find(a => a.id === 'sofa_long')!;
  const items: FurnitureItem[] = [
    mkCabinet({ id: 'cab', assetId: 'custom_cabinet~sage', custom: 'rro' }),
    { id: 'sofa', assetId: sofa.id, roomId: [...roomIds][0]!, x: 1, z: 1, rotY: 45, ...sofa.defaultSize },
  ];
  layer.syncItems(items);
  assert.equal(layer.pickTargets.length, 2);
  assert.equal(layer.pickTargets[0]!.userData.protoKey, 'custom_cabinet~sage|rro');
  layer.syncItems([]);
  assert.equal(layer.group.children.length, 0);
  layer.dispose();
});

// ==================== 撤销链路 ====================

test('分列变更走既有撤销/重做快照，恢复后 custom 消失', () => {
  const store = new EditorStore();
  const item = mkCabinet();
  store.setAll([item], { planName: '测试' });
  store.beginInteraction();
  store.update(item.id, { custom: 'oro' });
  store.endInteraction();
  assert.equal(store.items[0]!.custom, 'oro');
  assert.ok(store.dirty);
  store.undo();
  assert.equal('custom' in store.items[0]!, false);
  store.redo();
  assert.equal(store.items[0]!.custom, 'oro');
});

test('柜体不挤占方案容量预算之外的字段：MAX_ITEMS 件柜体分享码仍在 URL 上限内', () => {
  const items = Array.from({ length: MAX_ITEMS }, (_, i) => mkCabinet({ id: `f_${i}`, custom: 'ddrooo' }));
  const payload = encodeSharePayload(mkPlan(items));
  assert.ok(payload.length < 8192, `分享码 ${payload.length} 字符超限`);
});

test('开门只影响当前柜体，关闭恢复原型，矮柜抽屉分格随高度变化', () => {
  const layer = new FurnitureLayer(layoutCatalog, () => assert.fail());
  const a=mkCabinet({id:'left',custom:'dr'}), b=mkCabinet({id:'right',custom:'dr'});
  layer.syncItems([a,b]);
  const [first,second] = layer.pickTargets as THREE.Mesh[];
  const closed=first.geometry;
  layer.previewDoors(a);
  assert.notEqual(first.geometry,closed);
  assert.equal(second.geometry,closed);
  assert.ok(first.geometry.boundingBox!.max.z > .65);
  layer.previewDoors(null);
  assert.equal(first.geometry,closed);
  layer.syncItems([{...a,h:.78},b]);
  const short=layer.pickTargets.find(mesh=>mesh.userData.itemId==='left') as THREE.Mesh;
  assert.ok(short.geometry.attributes.position.count < closed.attributes.position.count);
  layer.dispose();
});
