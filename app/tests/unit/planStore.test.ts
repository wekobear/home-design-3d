// planStore 属性测试：命名方案持久化。
// 覆盖的历史 bug 面：
//  - localStorage 损坏/被禁用导致白屏（保留原文，读取不抛）
//  - 业主本地数据兼容：公开版使用新前缀 'home3d.'，绝不读写旧 'legacyhome.' 键
//  - 重名方案：允许并存（同名不同 id），覆盖策略由 UI confirm 决定
//  - 删除当前方案后 currentPlanId 必须清理（否则下次启动指向幽灵）

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { installLocalStorage } from './helpers';

const backing = installLocalStorage();
// planStore 在模块加载时绑定 LS_KEY（含 @profile 前缀），必须在 shim 之后动态导入
const { planStore, setPlanProject } = await import('../../src/state/planStore.ts');
import type { FurnitureItem } from '../../src/types/furniture';

const mkItems = (k: number): FurnitureItem[] =>
  Array.from({ length: k }, (_, i) => ({ id: `f${i}`, assetId: 'sofa', roomId: 'living', x: i, z: 0, rotY: 0, w: 1, d: 1, h: 1 }));

beforeEach(() => {
  backing.clear(); setPlanProject(null);
});

test('重复另存分享方案生成不同且不超过40字符的名字，保留之前的方案', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 40 }), fc.integer({ min: 2, max: 15 }), (length, count) => {
    backing.clear(); setPlanProject(null);
    const base = '家'.repeat(length);
    const names = new Set<string>();
    for (let i = 0; i < count; i++) {
      const name = planStore.unusedName(base);
      assert.ok(!names.has(name) && name.length <= 40);
      planStore.upsert({ name, items: mkItems(1) });
      names.add(name);
    }
    assert.equal(planStore.list().length, count);
  }));
});

test('upsert 新建/更新/重名并存语义', () => {
  fc.assert(
    fc.property(
      fc.array(fc.record({ name: fc.string({ minLength: 1, maxLength: 12 }), k: fc.integer({ min: 0, max: 5 }) }), { maxLength: 15 }),
      ops => {
        backing.clear(); setPlanProject(null);
        const byName = new Map<string, number>(); // 名字 → 期望件数（最后一次 upsert）
        for (const op of ops) {
          const existing = planStore.findByName(op.name);
          const saved = planStore.upsert(existing ? { id: existing.id, name: op.name, items: mkItems(op.k) } : { name: op.name, items: mkItems(op.k) });
          byName.set(op.name, op.k);
          assert.ok(saved.id.startsWith('pl_'));
          assert.equal(saved.items.length, op.k);
          assert.equal(planStore.getCurrentId(), saved.id, 'upsert 后当前方案指向它');
        }
        // 重名并存：若 ops 中同名出现但从未按 id 更新（findByName 命中即更新），则每种名字恰一条
        for (const [name, k] of byName) {
          assert.equal(planStore.findByName(name)?.items.length, k, `方案「${name}」件数错误`);
        }
      }
    ),
    { numRuns: 100 }
  );
});

test('remove 清理 currentPlanId 与幽灵引用', () => {
  const a = planStore.upsert({ name: 'A', items: mkItems(1) });
  const b = planStore.upsert({ name: 'B', items: mkItems(2) });
  planStore.setCurrent(a.id);
  planStore.remove(a.id);
  assert.equal(planStore.getCurrentId(), null, '删除当前方案后 currentPlanId 未清理');
  assert.equal(planStore.find(a.id), undefined);
  assert.ok(planStore.find(b.id));
  planStore.remove('pl_ghost'); // 无副作用
  assert.equal(planStore.list().length, 1);
});

test('list 按更新时间倒序（最近编辑在最前）', async () => {
  const t0 = planStore.upsert({ name: 'old', items: mkItems(1) });
  await new Promise(r => setTimeout(r, 5));
  planStore.upsert({ name: 'new', items: mkItems(2) });
  const list = planStore.list();
  assert.equal(list[0].name, 'new');
  assert.equal(list[1].id, t0.id);
});

test('autosave 往返与清除', () => {
  assert.equal(planStore.getAutosave(), null);
  planStore.autosave('工作副本', mkItems(3));
  const got = planStore.getAutosave();
  assert.ok(got);
  assert.equal(got.name, '工作副本');
  assert.equal(got.items.length, 3);
  assert.ok(got.savedAt);
  planStore.clearAutosave();
  assert.equal(planStore.getAutosave(), null);
});

test('损坏的持久化数据保留原文、只读降级（不白屏）', () => {
  // 写入坏 JSON / 非法结构后，任何读操作都得到空态
  for (const bad of ['{broken json', 'null', '"str"', '{"version":99,"plans":[]}', '{"plans":"x"}']) {
    backing.clear(); setPlanProject(null);
    backing.set('home3d.planStore.v1', bad);
    assert.deepEqual(planStore.list(), [], `坏数据 "${bad}" 未被重置`);
    assert.equal(planStore.getAutosave(), null);
  }
  // 部分损坏（plans 数组中混入垃圾条目）：合法条目保留，垃圾跳过
  backing.clear(); setPlanProject(null);
  backing.set('home3d.planStore.v1', JSON.stringify({
    version: 1,
    currentPlanId: 'pl_ok',
    autosave: null,
    plans: [
      { id: 'pl_ok', name: '完好', updatedAt: '2026-12-03T00:00:00Z', items: mkItems(1) },
      42,
      { name: '缺 id' },
      { id: 'pl_noitems', name: '缺 items' }
    ]
  }));
  const list = planStore.list();
  assert.equal(list.length, 1, `半损坏数据应保留 1 条，实际 ${list.length}`);
  assert.equal(list[0].name, '完好');
});

test('同源升级后并存新旧软装方案，原始软装存档不被写回', () => {
  // 预置业主浏览器里的旧私有数据（私有本地版使用）
  backing.set('legacyhome.planStore.v1', JSON.stringify({ version: 1, currentPlanId: 'old', autosave: null, plans: [{ id: 'old', name: '业主旧方案', updatedAt: '', items: mkItems(2) }] }));
  const legacyRaw = backing.get('legacyhome.planStore.v1');

  // 公开版一切操作
  planStore.upsert({ name: '公开站方案', items: mkItems(1) });
  planStore.autosave('公开 autosave', mkItems(1));
  assert.deepEqual(planStore.list().map(p => p.name).sort(), ['业主旧方案', '公开站方案'].sort());
  assert.equal(planStore.getAutosave()?.name, '公开 autosave');

  // 旧键原封不动（公开站复制旧软装记录，源数据保持原状）
  assert.equal(backing.get('legacyhome.planStore.v1'), legacyRaw, '公开版篡改了旧私有键！');
  assert.deepEqual([...backing.keys()].filter(k => k.startsWith('legacyhome.')), ['legacyhome.planStore.v1']);
});

test('持久化跨实例往返（刷新语义）', () => {
  const saved = planStore.upsert({ name: '持久', items: mkItems(4) });
  planStore.autosave('自动', mkItems(2));
  // 模拟页面刷新：同一 backing 存储，重新走全部读取路径
  const again = planStore.list();
  assert.equal(again.length, 1);
  assert.equal(again[0].id, saved.id);
  assert.equal(again[0].items.length, 4);
  assert.equal(planStore.getAutosave()?.items.length, 2);
});

const storageKey = 'home3d.planStore.v1';
test('外页更新、改名、删除、清库或另存草稿后所有旧页写入均被拒绝，重读列表不会解锁', () => {
  for (const action of ['更新', '改名', '删除', '清库', '草稿']) {
    backing.clear();
    setPlanProject(null);
    const { id } = planStore.upsert({ name:'A', items:mkItems(1) });
    const first = backing.get(storageKey)!;
    const data = JSON.parse(first);
    if (action === '更新') data.plans[0].items = mkItems(2);
    if (action === '改名') data.plans[0].name = 'B';
    if (action === '删除') { data.plans = []; data.currentPlanId = null; }
    if (action === '草稿') data.autosave = { name:'B', items:mkItems(3), dirty:true };
    if (action === '清库') backing.delete(storageKey);
    else backing.set(storageKey, JSON.stringify(data));
    const changed = backing.get(storageKey);
    assert.notEqual(changed, first);
    planStore.list();
    planStore.getAutosave();
    for (const write of [
      () => planStore.upsert({id, name:'A', items:mkItems(1)}),
      () => planStore.upsert({name:'C', items:[]}),
      () => planStore.autosave('A', [], id),
      () => planStore.setCurrent(id),
      () => planStore.remove(id),
      () => planStore.clearAutosave()
    ]) {
      assert.throws(write, /其他页面/);
      assert.equal(backing.get(storageKey), changed);
    }
    setPlanProject(null);
    assert.ok(planStore.upsert({name:'重载', items:[]}));
  }
});

test('损坏、部分损坏、未知版本或无效草稿均保留原文，不能保存或回写迁移标记', () => {
  for (const raw of ['', '{broken', '{"version":2,"plans":[]}', '{"version":1,"plans":[42]}',
    '{"version":1,"plans":[{"id":"A","name":"A","items":[],"updatedAt":42}]}',
    '{"version":1,"plans":[],"autosave":{"name":"A","items":[null]}}']) {
    setPlanProject(null, plan => plan.items.every(Boolean));
    backing.set(storageKey, raw);
    planStore.workingCopy({name:'default', items:[]});
    assert.equal(planStore.original, raw);
    assert.equal(planStore.paused, true);
    assert.throws(() => planStore.autosave('新', []), /暂停保存/);
    assert.throws(() => planStore.upsert({name:'新', items:[]}), /暂停保存/);
    assert.equal(backing.get(storageKey), raw);
  }
});

test('迁移写满或存储不可读不写空库，恢复后再迁移，源键不变', t => {
  const legacy = JSON.stringify({version:1,plans:[{id:'old',name:'旧方案',items:mkItems(1)}]});
  backing.set('legacyhome.planStore.v1', legacy);
  const reads = t.mock.method(localStorage, 'getItem', () => { throw new Error(); });
  assert.throws(() => planStore.autosave('A', []), /无法读取/);
  reads.mock.restore();
  assert.equal(backing.get(storageKey), undefined);
  setPlanProject(null);
  const writes = t.mock.method(localStorage, 'setItem', () => { throw new DOMException('', 'QuotaExceededError'); });
  assert.equal(planStore.list().length, 1);
  assert.throws(() => planStore.remove('old'), /存储/);
  assert.equal(planStore.paused, false);
  assert.equal(backing.get(storageKey), undefined);
  writes.mock.restore();
  assert.equal(planStore.list().length, 1);
  assert.equal(JSON.parse(backing.get(storageKey)!).legacyMigrated, true);
  assert.equal(backing.get('legacyhome.planStore.v1'), legacy);
});

test('旧库中校验失败的方案仍可查看和备份，重复读取不落盘', () => {
  const raw = JSON.stringify({version:1, plans:[{id:'bad', name:'坏方案', items:[null]}]});
  backing.set('legacyhome.planStore.v1', raw);
  setPlanProject(null, plan => plan.items.every(Boolean));
  planStore.workingCopy({ name:'A', items:[] });
  assert.equal(planStore.list()[0].name, '坏方案');
  assert.equal(planStore.original, raw);
  assert.equal(backing.has(storageKey), false);
  assert.throws(() => planStore.autosave('A', []), /暂停保存/);
});
