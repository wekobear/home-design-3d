import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { visibleRoomLabels } from '../../src/ui/labels';

test('手机可见房间标签完整且不重叠，选中房间有优先权', () => {
  const viewport = { left: 0, top: 0, right: 320, bottom: 568 };
  const boxes = fc.array(fc.record({
    x: fc.integer({ min: -45, max: 315 }), y: fc.integer({ min: -20, max: 565 }),
    w: fc.integer({ min: 35, max: 85 }), h: fc.integer({ min: 19, max: 32 })
  }), { minLength: 1, maxLength: 15 });
  fc.assert(fc.property(boxes, fc.nat(), (boxes, pick) => {
    const items = boxes.map(({ x, y, w, h }, i) => ({
      id: String(i), bounds: { left: x, top: y, right: x + w, bottom: y + h }
    }));
    const active = items[pick % items.length];
    const visible = visibleRoomLabels(items, viewport, active.id);
    const inside = (i: typeof active) => i.bounds.left >= 0 && i.bounds.top >= 0 &&
      i.bounds.right <= viewport.right && i.bounds.bottom <= viewport.bottom;
    assert.equal(visible.has(active.id), inside(active));
    const kept = items.filter(i => visible.has(i.id));
    for (const [index, item] of kept.entries()) {
      assert.ok(inside(item));
      const a = item.bounds;
      for (const { bounds: b } of kept.slice(index + 1)) {
        assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
      }
    }
  }));
});
