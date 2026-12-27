// planSchema 属性测试：方案校验 + 分享链接编解码。
// 覆盖的历史 bug 面：
//  - 外部输入（导入 JSON / URL 分享）格式破坏曾导致白屏 → 任何篡改都必须得到结构化错误而非异常
//  - 分享链接跨版本兼容（紧凑格式 {v:1,n,i} 不含 schema 字符串）
//  - 公开版替代不变量：旧软装备份可导入，公开导出使用中性 schema

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { installLocation } from './helpers';

installLocation();
const { validatePlan, encodeSharePayload, decodeSharePayload, PLAN_SCHEMA, MAX_ITEMS } =
  await import('../../src/data/planSchema.ts');
import rawCatalog from '../../src/data/catalog.json';
import rawHouse from '../../src/data/house.json';
import type { AssetCatalog, LayoutPlan, FurnitureItem } from '../../src/types/furniture';
import type { HouseData } from '../../src/types/house';

const catalog = rawCatalog as unknown as AssetCatalog;
const house = rawHouse as unknown as HouseData;
const roomIds = new Set(house.rooms.map(r => r.id));
const assetIds = catalog.assets.map(a => a.id);

// ---- 生成器：与真实目录/房间约束一致的合法家具 ----
const arbAssetId = fc.constantFrom(...assetIds);
const arbRoomId = fc.constantFrom(...roomIds);
const arbItem = fc.uniqueArray(
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 20 }).map(s => `f_${s}`),
    assetId: arbAssetId,
    roomId: arbRoomId,
    x: fc.double({ min: -7, max: 6, noNaN: true }),
    z: fc.double({ min: -8.5, max: 3, noNaN: true }),
    rotY: fc.double({ min: -4000, max: 4000, noNaN: true }),
    w: fc.double({ min: 0.01, max: 5, noNaN: true }),
    d: fc.double({ min: 0.01, max: 5, noNaN: true }),
    h: fc.double({ min: 0.01, max: 5, noNaN: true })
  }),
  { selector: i => i.id, maxLength: 20 }
);
const arbName = fc
  .tuple(fc.constantFrom('方', '案', 'A', '客', '北'), fc.string({ maxLength: 20 }))
  .map(([head, tail]) => head + tail); // 首字符非空白 → trim 后必非空
const arbPlan: fc.Arbitrary<LayoutPlan> = fc.record({
  schema: fc.constant(PLAN_SCHEMA),
  name: arbName,
  updatedAt: fc.option(fc.string({ minLength: 8, maxLength: 30 }), { nil: undefined }),
  items: arbItem
}).map(p => ({
  schema: p.schema,
  name: p.name || '默认',
  updatedAt: p.updatedAt ?? new Date().toISOString(),
  items: p.items as FurnitureItem[]
}));

test('合法方案通过校验；分享编解码往返后语义等价', () => {
  fc.assert(
    fc.property(arbPlan, plan => {
      const v1 = validatePlan(plan, catalog, roomIds);
      assert.ok(v1.ok, `合法方案被拒绝：${v1.ok ? '' : v1.errors.join(';')}`);

      const payload = encodeSharePayload(plan);
      const decoded = decodeSharePayload(payload);
      const v2 = validatePlan(decoded, catalog, roomIds);
      assert.ok(v2.ok, `解码方案被拒绝：${v2.ok ? '' : v2.errors.join(';')}`);

      // 语义等价：数量、id、资产、房间逐一对应；坐标为编码时的舍入（mm / 0.1°）
      assert.equal(v2.plan.items.length, v1.plan.items.length);
      const byId = new Map(v1.plan.items.map(i => [i.id, i]));
      for (const it of v2.plan.items) {
        const src = byId.get(it.id);
        assert.ok(src, `往返丢失条目 ${it.id}`);
        assert.equal(it.assetId, src.assetId);
        assert.equal(it.roomId, src.roomId);
        assert.ok(Math.abs(it.x - src.x) <= 0.0005 + 1e-9, `x 偏差 ${(it.x - src.x).toExponential(2)}`);
        assert.ok(Math.abs(it.z - src.z) <= 0.0005 + 1e-9);
        assert.ok(Math.abs(it.w - src.w) <= 0.0005 + 1e-9);
        assert.ok(Math.abs(it.d - src.d) <= 0.0005 + 1e-9);
        assert.ok(Math.abs(it.h - src.h) <= 0.0005 + 1e-9);
        // 旋转角按环形距离比较（359.98° 与 0.02° 是同一朝向）
        const dRot = Math.abs(it.rotY - src.rotY) % 360;
        assert.ok(Math.min(dRot, 360 - dRot) <= 0.05 + 1e-9, `rotY 偏差 ${it.rotY - src.rotY}`);
      }
      assert.equal(v2.plan.name, plan.name.trim(), '往返后名字应等于 trim 后原名');
    }),
    { numRuns: 200 }
  );
});

test('rotY 总被归一化到 [0, 360)', () => {
  fc.assert(
    fc.property(arbPlan, plan => {
      const v = validatePlan(plan, catalog, roomIds);
      assert.ok(v.ok);
      for (const it of v.plan.items) {
        assert.ok(it.rotY >= 0 && it.rotY < 360, `rotY=${it.rotY} 未归一化`);
      }
    }),
    { numRuns: 200 }
  );
});

test('篡改任何关键字段都被拒绝且不抛异常', () => {
  const base: LayoutPlan = {
    schema: PLAN_SCHEMA,
    name: '基线方案',
    updatedAt: '2026-12-03T00:00:00.000Z',
    items: [{ id: 'f1', assetId: assetIds[0], roomId: [...roomIds][0], x: 1, z: 1, rotY: 90, w: 1, d: 1, h: 1 }]
  };
  const rejections: Array<[string, unknown]> = [
    ['schema 缺失', { ...base, schema: undefined }],
    ['schema 错版本', { ...base, schema: 'home.layout/2' }],
    ['非对象', 'just a string'],
    ['数组', [base]],
    ['items 非数组', { ...base, items: 'x' }],
    ['items 超上限', { ...base, items: Array.from({ length: MAX_ITEMS + 1 }, (_, i) => ({ ...base.items[0], id: `f${i}` })) }],
    ['名字为空', { ...base, name: '   ' }],
    ['名字超长', { ...base, name: 'x'.repeat(41) }],
    ['未知顶层字段', { ...base, secretPath: '/Users/leak' }],
    ['条目未知字段', { ...base, items: [{ ...base.items[0], photo: 'x' }] }],
    ['条目非对象', { ...base, items: [42] }],
    ['未知资产', { ...base, items: [{ ...base.items[0], assetId: 'nope' }] }],
    ['未知房间', { ...base, items: [{ ...base.items[0], roomId: 'mars' }] }],
    ['x 越界', { ...base, items: [{ ...base.items[0], x: 99 }] }],
    ['z 越界', { ...base, items: [{ ...base.items[0], z: -99 }] }],
    ['宽为零', { ...base, items: [{ ...base.items[0], w: 0 }] }],
    ['高为 NaN', { ...base, items: [{ ...base.items[0], h: Number.NaN }] }],
    ['id 重复', { ...base, items: [base.items[0], base.items[0]] }],
    ['id 为空', { ...base, items: [{ ...base.items[0], id: '' }] }]
  ];
  for (const [label, input] of rejections) {
    const result = validatePlan(input, catalog, roomIds);
    assert.equal(result.ok, false, `「${label}」应被拒绝`);
    assert.ok(result.errors.length > 0);
  }
});

test('旧软装备份归一化到当前公开格式', () => {
  const legacy = {
    schema: 'legacyhome.layout/1',
    name: '业主旧方案',
    items: [{ id: 'f1', assetId: assetIds[0], roomId: [...roomIds][0], x: 0, z: 0, rotY: 0, w: 1, d: 1, h: 1 }]
  };
  const r = validatePlan(legacy, catalog, roomIds);
  assert.ok(r.ok);
  assert.equal(r.plan.schema, PLAN_SCHEMA);
});

test('损坏的分享 payload 抛出可读错误（不返回半解析对象）', () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 1, maxLength: 64 }),
      raw => {
        // 随机字节几乎不可能是合法 UTF-8 JSON；即使偶然可解析，结构校验也应拦住
        const b64 = Buffer.from(raw).toString('base64url');
        let threw = false;
        try {
          const out = decodeSharePayload(b64);
          // 偶然合法：必须是对象且经得起再校验的格式约束
          assert.equal(typeof out, 'object');
        } catch (e) {
          threw = true;
          assert.ok(e instanceof Error && e.message.length > 0, '错误必须带中文信息');
        }
        // 两种出路都合法：抛错 或 返回对象——不允许 undefined/原始字符串
      }
    ),
    { numRuns: 300 }
  );
  // 确定性的坏样本
  for (const bad of ['', '!!!!', 'e30', 'eyJ2IjoyfQ']) {
    assert.throws(() => decodeSharePayload(bad), Error, `payload="${bad}"`);
  }
});

test('分享 payload 不含私密标识且长度受控', () => {
  fc.assert(
    fc.property(arbPlan, plan => {
      const payload = encodeSharePayload(plan);
      // 链接会公开传播：任何身份词都不可出现
      for (const word of ['sample-private-project', 'private-unit-id', 'legacyhome', 'private-owner-id', 'Users']) {
        assert.ok(!payload.includes(word), `分享链接泄漏 "${word}"`);
      }
      // 上限场景：MAX_ITEMS 件（宽松字段）必须仍在浏览器 URL 安全上限（8KB）内
      const worst: LayoutPlan = {
        schema: PLAN_SCHEMA,
        name: 'n'.repeat(40),
        updatedAt: new Date().toISOString(),
        items: Array.from({ length: MAX_ITEMS }, (_, i) => ({
          id: `f_${i}_paddingpad`, assetId: assetIds[0], roomId: [...roomIds][0],
          x: 1.234, z: -2.345, rotY: 123.4, w: 0.567, d: 0.678, h: 0.789
        }))
      };
      assert.ok(encodeSharePayload(worst).length < 8192, `极限方案分享码 ${encodeSharePayload(worst).length} 字符超 URL 安全上限`);
    }),
    { numRuns: 100 }
  );
});

test('内置户型的默认布局通过校验', async () => {
  const raw = await import('../../src/data/default-layout.json', { with: { type: 'json' } });
  const plan = (raw.default ?? raw) as unknown;
  const v = validatePlan(plan, catalog, roomIds);
  assert.ok(v.ok, `默认布局被拒绝：${v.ok ? '' : v.errors.join(';')}`);
  assert.equal(v.plan.items.length, 13, '默认布局必须恰好 13 件家具');
});
