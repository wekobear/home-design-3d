// 旧线上协议（legacyhome.*，内部机器识别码而非小区名称）兼容性测试。
// 对应主验收第 2 条：公共合约不能丢历史软装计划。
//  - 线上同源升级：旧键 legacyhome.planStore.v1 的已存方案 / autosave / current 在公开新键
//    home3d.planStore.v1 首次加载时一次性迁移，多个旧名字与件数均可读取
//  - 迁移幂等（可重复读取不重复拷贝）、不覆盖公开版已有 current/autosave
//  - 旧键原样保留为源；legacyhome.utilityRecords.v1（水电）等其余旧键一律不读不写不删
//  - 旧 schema 'legacyhome.layout/1' 备份 JSON 可导入，保存统一写当前 schema
//  - 旧版生成的分享链接（紧凑 {v:1,n,i}，不含 schema 字段）照常打开

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installLocalStorage } from './helpers';

const backing = installLocalStorage();
// planStore / planSchema 在模块加载时经 @profile（tsconfig 指向 profile.public.ts）
// 绑定公开前缀，必须在 shim 之后动态导入
const { planStore, setPlanProject } = await import('../../src/state/planStore.ts');
const { validatePlan, encodeSharePayload, decodeSharePayload, PLAN_SCHEMA } =
  await import('../../src/data/planSchema.ts');
import rawCatalog from '../../src/data/catalog.json';
import rawHouse from '../../src/data/house.json';
import type { AssetCatalog, LayoutPlan, FurnitureItem } from '../../src/types/furniture';
import type { HouseData } from '../../src/types/house';

const catalog = rawCatalog as unknown as AssetCatalog;
const house = rawHouse as unknown as HouseData;
const roomIds = new Set(house.rooms.map(r => r.id));

const NEW_KEY = 'home3d.planStore.v1';
const LEGACY_KEY = 'legacyhome.planStore.v1';
const UTILITY_KEY = 'legacyhome.utilityRecords.v1';

const mkItem = (i: number): FurnitureItem => ({
  id: `f${i}`, assetId: catalog.assets[0]!.id, roomId: house.rooms[0]!.id,
  x: 0.5, z: -1.5, rotY: 90, w: 1.2, d: 0.8, h: 0.75
});
const mkItems = (k: number): FurnitureItem[] => Array.from({ length: k }, (_, i) => mkItem(i));

const writeLegacy = (shape: unknown) => backing.set(LEGACY_KEY, JSON.stringify(shape));

beforeEach(() => {
  backing.clear(); setPlanProject(null);
});

test('线上同源升级：旧已存方案/autosave/current 一次性迁移到新键，源原样保留', () => {
  writeLegacy({
    version: 1,
    currentPlanId: 'pl_b',
    autosave: { name: '未命名草稿', items: mkItems(2), savedAt: '2026-11-01T08:00:00Z' },
    plans: [
      { id: 'pl_a', name: '客厅初版', updatedAt: '2026-10-01T00:00:00Z', items: mkItems(3) },
      { id: 'pl_b', name: '餐厅改稿', updatedAt: '2026-10-05T00:00:00Z', items: mkItems(7) },
      { id: 'pl_c', name: '空房间尝试', updatedAt: '2026-10-09T00:00:00Z', items: [] },
      { id: 'pl_d', name: '卧室最终稿', updatedAt: '2026-11-20T00:00:00Z', items: mkItems(12) }
    ]
  });
  const legacyRaw = backing.get(LEGACY_KEY)!;

  // 首次任意读取即触发迁移；多个旧名字/件数全部可读
  assert.deepEqual(new Set(planStore.list().map(p => p.name)), new Set(['客厅初版', '餐厅改稿', '空房间尝试', '卧室最终稿']));
  assert.equal(planStore.find('pl_b')?.items.length, 7, '件数应原样迁移');
  assert.equal(planStore.find('pl_c')?.items.length, 0, '空方案也应保留');
  assert.equal(planStore.getCurrentId(), 'pl_b', '旧 current 应迁移');
  const auto = planStore.getAutosave();
  assert.equal(auto?.name, '未命名草稿', '旧 autosave 应迁移');
  assert.equal(auto?.items.length, 2);

  // 源不删不改；新键已持久化迁移结果
  assert.equal(backing.get(LEGACY_KEY), legacyRaw, '旧键被篡改！');
  assert.ok(backing.has(NEW_KEY));
});

test('迁移幂等：重复读取不重复拷贝，迁移后旧键更新也不回流', () => {
  writeLegacy({
    version: 1, currentPlanId: 'pl_a',
    autosave: { name: '草稿', items: mkItems(1), savedAt: '2026-11-01T00:00:00Z' },
    plans: [{ id: 'pl_a', name: '旧方案', updatedAt: '2026-10-01T00:00:00Z', items: mkItems(2) }]
  });
  assert.equal(planStore.list().length, 1);

  // 二次访问（同一存储重新走全部读取路径）：不翻倍
  assert.equal(planStore.list().length, 1);
  assert.equal(planStore.list().filter(p => p.name === '旧方案').length, 1);

  // 公开版继续保存后再刷新：仍不翻倍
  planStore.upsert({ name: '公开新稿', items: mkItems(1) });
  assert.equal(planStore.list().length, 2);

  // 旧版本页面此后再写旧键（含新方案 pl_e）：一次性迁移已完成，不回流、也不清除
  writeLegacy({
    version: 1, currentPlanId: 'pl_e', autosave: null,
    plans: [
      { id: 'pl_a', name: '旧方案', updatedAt: '', items: mkItems(2) },
      { id: 'pl_e', name: '别处新增', updatedAt: '', items: mkItems(4) }
    ]
  });
  assert.equal(planStore.list().length, 2, '迁移后的旧键更新不应被再次拷贝');
  assert.equal(planStore.find('pl_e'), undefined);
  assert.notEqual(backing.get(LEGACY_KEY), null, '旧键不得被清除');
});

test('公开版已有数据时不被覆盖：仅合并缺失方案，保留公开 current/autosave', () => {
  backing.set(NEW_KEY, JSON.stringify({
    version: 1, currentPlanId: 'pl_new',
    autosave: { name: '公开草稿', items: mkItems(1), savedAt: '2026-12-01T00:00:00Z' },
    plans: [{ id: 'pl_new', name: '公开方案', updatedAt: '2026-12-02T00:00:00Z', items: mkItems(2) }]
  }));
  writeLegacy({
    version: 1, currentPlanId: 'pl_old',
    autosave: { name: '旧草稿', items: mkItems(3), savedAt: '2026-11-01T00:00:00Z' },
    plans: [{ id: 'pl_old', name: '旧方案', updatedAt: '2026-11-01T00:00:00Z', items: mkItems(5) }]
  });

  assert.equal(planStore.list().length, 2, '新旧方案并存');
  assert.equal(planStore.getCurrentId(), 'pl_new', '公开版 current 优先');
  assert.equal(planStore.getAutosave()?.name, '公开草稿', '公开版 autosave 优先');
});

test('无效/损坏旧数据：静默跳过不迁移，源仍原样保留', () => {
  for (const bad of ['{broken json', 'null', '"str"', '{"version":99,"plans":[]}', '{"plans":"x"}']) {
    backing.clear(); setPlanProject(null);
    backing.set(LEGACY_KEY, bad);
    assert.deepEqual(planStore.list(), [], `坏旧数据 "${bad}" 不应迁移`);
    assert.equal(backing.get(LEGACY_KEY), bad, '损坏的旧键也不得被改写');
  }

  // 部分损坏：合法条目迁移，垃圾条目跳过；幽灵 current 不迁移
  backing.clear(); setPlanProject(null);
  writeLegacy({
    version: 1, currentPlanId: 'pl_ghost',
    autosave: 42,
    plans: [
      { id: 'pl_ok', name: '完好', updatedAt: '2026-10-01T00:00:00Z', items: mkItems(1) },
      42,
      { name: '缺 id' },
      { id: 'pl_noitems', name: '缺 items' }
    ]
  });
  const list = planStore.list();
  assert.equal(list.length, 1, `半损坏旧数据应保留 1 条，实际 ${list.length}`);
  assert.equal(list[0].name, '完好');
  assert.equal(planStore.getCurrentId(), null, '幽灵 current 不应迁移');
  assert.equal(planStore.getAutosave(), null, '损坏 autosave 不应迁移');
});

test('水电与其余 legacyhome.* 旧键完全不读不写', () => {
  const utilityRaw = JSON.stringify([{ id: 'ur1', title: '厨房水电点位', roomId: 'kitchen', date: '2026-10-01', note: '', sourceUrl: '', createdAt: '2026-10-01T00:00:00Z' }]);
  backing.set(UTILITY_KEY, utilityRaw);
  backing.set('legacyhome.someOther.v9', 'stay');
  writeLegacy({
    version: 1, currentPlanId: null, autosave: null,
    plans: [{ id: 'pl_a', name: '旧方案', updatedAt: '', items: mkItems(1) }]
  });

  planStore.list();
  planStore.upsert({ name: '新方案', items: mkItems(1) });
  planStore.autosave('公开草稿', mkItems(1));

  assert.equal(backing.get(UTILITY_KEY), utilityRaw, '水电键被篡改！');
  assert.equal(backing.get('legacyhome.someOther.v9'), 'stay');
  assert.deepEqual(
    [...backing.keys()].filter(k => k.startsWith('legacyhome.')).sort(),
    ['legacyhome.planStore.v1', 'legacyhome.someOther.v9', 'legacyhome.utilityRecords.v1'],
    'legacyhome.* 键集合不得增删'
  );
});

test('旧 schema 备份导入：legacyhome.layout/1 可读，多个名字/件数均通过并归一化到当前 schema', () => {
  const cases: Array<{ name: string; n: number }> = [
    { name: '旧备份一', n: 1 },
    { name: '旧备份二', n: 6 },
    { name: '空方案备份', n: 0 }
  ];
  for (const { name, n } of cases) {
    const backup = { schema: 'legacyhome.layout/1', name, updatedAt: '2026-09-01T00:00:00Z', items: mkItems(n) };
    const res = validatePlan(backup, catalog, roomIds);
    assert.ok(res.ok, `旧备份「${name}」应可导入：${res.ok ? '' : res.errors.join('；')}`);
    assert.equal(res.plan.schema, PLAN_SCHEMA, '导入后统一写当前 schema');
    assert.equal(res.plan.items.length, n);
  }
  // 新 schema 仍是一等公民；全新公开协议不受影响
  assert.ok(validatePlan({ schema: PLAN_SCHEMA, name: '新方案', items: mkItems(2) }, catalog, roomIds).ok);
});

test('旧版分享链接照常打开：紧凑格式不含 schema，解码后通过公开校验', () => {
  const oldSitePlan: LayoutPlan = {
    schema: 'legacyhome.layout/1', // 旧版编码时也只写 {v,n,i}，schema 不进链接；此处仅模拟旧数据来源
    name: '旧站分享',
    updatedAt: '2026-10-01T00:00:00Z',
    items: mkItems(4)
  };
  // 旧版与新版编码算法相同：链接只含 {v,n,i} 紧凑数据，schema 不进链接
  const payload = encodeSharePayload(oldSitePlan);
  assert.ok(!payload.includes('legacyhome'), '链接内不得出现旧协议常量');
  const res = validatePlan(decodeSharePayload(payload), catalog, roomIds);
  assert.ok(res.ok, `旧分享链接应可打开：${res.ok ? '' : res.errors.join('；')}`);
  assert.equal(res.plan.items.length, 4);
});
