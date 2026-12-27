// editorStore 属性测试：命令序列下的撤销/重做不变量。
// 覆盖的历史 bug 面：
//  - 拖拽中每次 mousemove 都入撤销栈 → 一次 undo 只后退 1 厘米（事务必须合并为一步）
//  - undo 把损坏快照直接应用导致白屏（这里验证快照往返始终有效）
//  - 手机/分享只读态误操作（UI 层禁用在 editorPanel，本测试锁定 store 语义）
//
// 采用行为不变量而非重放模型：undo/redo 的可逆性、事务合并、幂等守卫。

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { EditorStore } from '../../src/state/editorStore.ts';
import type { FurnitureItem } from '../../src/types/furniture';

const ASSETS = ['bed', 'sofa', 'table', 'rug'];
const ROOMS = ['living', 'bedroom', 'kitchen'];

let n = 0;
function mkItem(over: Partial<FurnitureItem> = {}): FurnitureItem {
  return { id: `f${++n}`, assetId: ASSETS[n % ASSETS.length], roomId: ROOMS[n % ROOMS.length], x: 0, z: 0, rotY: 0, w: 1, d: 1, h: 1, ...over };
}

const snapshot = (s: EditorStore) => JSON.stringify([...s.items]);

beforeEach(() => { n = 0; });

test('undo/redo 完全可逆：任意命令序列后 N 次 undo + N 次 redo 恢复原状', () => {
  const arbCmd = fc.constantFrom<'add' | 'remove' | 'update' | 'begin' | 'end'>('add', 'add', 'remove', 'update', 'update', 'begin', 'end');
  fc.assert(
    fc.property(fc.array(arbCmd, { minLength: 0, maxLength: 40 }), fc.integer({ min: 0, max: 60 }), (cmds, undos) => {
      const s = new EditorStore();
      const run = (c: string) => {
        if (c === 'add') s.add(mkItem());
        else if (c === 'remove' && s.items.length > 0) s.remove(s.items[Math.floor(Math.random() * s.items.length)].id);
        else if (c === 'update' && s.items.length > 0) s.update(s.items[0].id, { x: Math.random() * 5 });
        else if (c === 'begin') s.beginInteraction();
        else if (c === 'end') s.endInteraction();
      };
      for (const c of cmds) run(c);
      s.endInteraction(); // 清掉悬挂事务，避免与后续 undo 交错
      const after = snapshot(s);
      for (let i = 0; i < undos; i++) s.undo();
      for (let i = 0; i < undos; i++) s.redo();
      assert.equal(snapshot(s), after, `undo×${undos}+redo×${undos} 未恢复（cmds=${cmds.join(',')}）`);
    }),
    { numRuns: 300 }
  );
});

test('undo 到头/redo 到头是幂等无操作', () => {
  const s = new EditorStore();
  s.add(mkItem());
  s.undo();
  s.undo(); // 已到底，第二次应无操作
  const afterUndo = snapshot(s);
  assert.equal(s.items.length, 0);
  s.undo();
  assert.equal(snapshot(s), afterUndo, '到底后再 undo 不得变更状态');
  s.redo();
  const afterRedo = snapshot(s);
  assert.equal(s.items.length, 1);
  s.redo(); // 已到顶，应无操作
  assert.equal(snapshot(s), afterRedo, '到顶后再 redo 不得变更状态');
});

test('拖拽事务合并：begin → 任意次 update → end 只产生一个撤销步', () => {
  fc.assert(
    fc.property(fc.array(fc.double({ min: -50, max: 50, noNaN: true }), { maxLength: 30 }), moves => {
      const s = new EditorStore();
      const item = mkItem();
      const beforeAdd = snapshot(s);
      s.add(item);
      const beforeDrag = snapshot(s);

      s.beginInteraction();
      for (const dx of moves) s.update(item.id, { x: dx });
      s.endInteraction();

      const finalX = s.items.find(i => i.id === item.id)!.x;
      const dragChanged = moves.length > 0 && finalX !== 0; // 初始 x=0；未变化的事务不占撤销步

      s.undo();
      if (dragChanged) {
        // 有实际变化的整段拖拽：一步 undo 整体回到拖拽起点（不得只回退最后一帧）
        assert.equal(snapshot(s), beforeDrag, '一次 undo 未回到拖拽起点（事务被拆散）');
      } else {
        // 无变化事务不入栈：undo 弹出的是 add 那一步
        assert.equal(snapshot(s), beforeAdd, '无变化事务错误地占用了撤销步');
      }
      s.redo();
      if (dragChanged) {
        const last = s.items.find(i => i.id === item.id);
        assert.ok(last);
        assert.equal(last.x, moves[moves.length - 1]);
      }
    }),
    { numRuns: 200 }
  );
});

test('update 归一化 rotY 到 [0,360) 且绝不产生非法值', () => {
  fc.assert(
    fc.property(fc.double({ min: -1e6, max: 1e6, noNaN: true }), deg => {
      const s = new EditorStore();
      const item = mkItem();
      s.add(item);
      s.update(item.id, { rotY: deg });
      const got = s.items.find(i => i.id === item.id)!.rotY;
      assert.ok(Number.isFinite(got) && got >= 0 && got < 360, `rotY=${got}`);
    }),
    { numRuns: 300 }
  );
});

test('对不存在的 id 操作是无操作；remove 清理选中', () => {
  const s = new EditorStore();
  const item = mkItem();
  s.add(item);
  const before = snapshot(s);
  s.update('ghost', { x: 99 });
  s.remove('ghost');
  assert.equal(snapshot(s), before, '幽灵 id 操作改变了状态');
  assert.equal(s.selected?.id, item.id);
  s.remove(item.id);
  assert.equal(s.selected, null, '删除选中物件后 selected 必须清空');
  assert.equal(s.items.length, 0);
});

test('setAll 加载方案默认重置历史（加载后 undo 不得跨方案回退）', () => {
  const s = new EditorStore();
  s.add(mkItem()); // 产生历史
  s.setAll([mkItem(), mkItem()], { planName: '方案B', originPlanId: 'pl_2', resetHistory: true });
  assert.equal(s.canUndo, false, '加载方案后仍可 undo（会跨方案回退）');
  assert.equal(s.planName, '方案B');
  assert.equal(s.originPlanId, 'pl_2');
  assert.equal(s.dirty, false);
  // 选中指向已不存在的 id 时被清空
  s.select('gone');
  assert.equal(s.selectedId, 'gone');
  s.setAll([], {});
  assert.equal(s.selectedId, null);
});

test('历史深度上限 50：超限后最老快照被丢弃且不崩溃', () => {
  const s = new EditorStore();
  for (let i = 0; i < 80; i++) s.add(mkItem());
  let undone = 0;
  while (s.canUndo) { s.undo(); undone++; }
  assert.equal(undone, 50, `可撤销步数 ${undone} ≠ 50`);
  assert.equal(s.items.length, 80 - 50);
});
