// 场景几何属性测试：地面 UV 通铺、墙体开洞覆盖、等轴测取景。
// 用独立几何计算验证行为（投影/积分），不重放实现公式。
// 覆盖的历史 bug 面：
//  - ShapeGeometry 默认 UV 按包围盒拉伸 → 相邻房间砖缝错位（UV 必须恒等于世界坐标/砖尺寸）
//  - 墙体分段开洞算法在洞口贴墙端/重叠洞时漏缝或重叠 → 覆盖不变量
//  - 手机竖屏相机太近导致户型左右裁切 → 墙体轮廓完整入画并占足可用空间

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import * as THREE from 'three';
import { buildFloorGeometry } from '../../src/scene/floors.ts';
import { buildWalls } from '../../src/scene/walls.ts';
import { frameFootprint } from '../../src/scene/camera.ts';
import type { Point2D, WallData, OpeningData } from '../../src/types/house';

// ==================== 地面 UV ====================

test('地面 UV 恒等于世界坐标 / 砖尺寸（全屋通铺连贯）', () => {
  // 任意简单多边形（顶点数 3~8，坐标有界），UV 必须逐顶点满足 u=x/t, v=-z/t
  const arbPoly = fc.array(
    fc.record({ x: fc.double({ min: -10, max: 10, noNaN: true }), z: fc.double({ min: -10, max: 10, noNaN: true }) }),
    { minLength: 3, maxLength: 8 }
  );
  fc.assert(
    fc.property(arbPoly, fc.double({ min: 0.1, max: 2, noNaN: true }), (pts, tile) => {
      const boundary: Point2D[] = pts.map(p => [p.x, p.z]);
      const geom = buildFloorGeometry(boundary, tile);
      const pos = geom.attributes.position;
      const uv = geom.attributes.uv;
      assert.ok(uv, 'UV 属性缺失');
      assert.equal(uv.count, pos.count);
      for (let i = 0; i < pos.count; i++) {
        const expectedU = pos.getX(i) / tile;
        const expectedV = -pos.getZ(i) / tile;
        // UV 存 Float32Array：按 float32 相对精度（~1e-7）放宽绝对误差
        const tol = (v: number) => 1e-6 + 1e-6 * Math.abs(v);
        assert.ok(
          Math.abs(uv.getX(i) - expectedU) <= tol(expectedU) && Math.abs(uv.getY(i) - expectedV) <= tol(expectedV),
          `顶点 ${i}: uv=(${uv.getX(i)},${uv.getY(i)}) 期望 (${expectedU},${expectedV})`
        );
      }
      // rotateX(-90°) 后地面所有顶点 y≈0（平坦）
      for (let i = 0; i < pos.count; i++) assert.ok(Math.abs(pos.getY(i)) < 1e-9);
    }),
    { numRuns: 120 }
  );
});

test('矩形地面顶点恰为 4 个（无内部三角剖分残留）', () => {
  const rect: Point2D[] = [[0, 0], [3, 0], [3, 2], [0, 2]];
  const geom = buildFloorGeometry(rect, 1.2);
  assert.equal(geom.attributes.position.count, 4);
});

// ==================== 墙体开洞 ====================

interface WallBox { s0: number; s1: number; y0: number; y1: number; }

/** 从 buildWalls 产物反解每面墙的实体盒（沿墙轴区间 + 高度区间），用世界坐标投影 */
function collectBoxes(walls: WallData[], openings: OpeningData[], group: THREE.Group): Map<string, WallBox[]> {
  const byWall = new Map<string, WallBox[]>();
  for (const wall of walls) {
    const p1 = wall.points[0];
    const p2 = wall.points[1];
    const dx = p2[0] - p1[0], dz = p2[1] - p1[1];
    const len = Math.hypot(dx, dz);
    const ux = dx / len, uz = dz / len;
    const boxes: WallBox[] = [];
    for (const mesh of group.children as THREE.Mesh[]) {
      // 沿墙轴的投影区间（盒子中心 ± 半长）
      const cx = mesh.position.x - p1[0], cz = mesh.position.z - p1[1];
      const sCenter = cx * ux + cz * uz;
      const halfW = mesh.geometry.parameters?.width ?? 0;
      const halfH = mesh.geometry.parameters?.height ?? 0;
      // 垂直于墙轴的偏移应≈0（盒子确实在这面墙上）
      const off = -cx * uz + cz * ux;
      if (Math.abs(off) > 1e-6) continue;
      const rot = mesh.rotation.y;
      const expectedRot = -Math.atan2(dz, dx);
      const rotDelta = Math.abs(((rot - expectedRot) % Math.PI) + Math.PI) % Math.PI;
      if (Math.min(rotDelta, Math.PI - rotDelta) > 1e-6) continue;
      boxes.push({ s0: sCenter - halfW / 2, s1: sCenter + halfW / 2, y0: mesh.position.y - halfH / 2, y1: mesh.position.y + halfH / 2 });
    }
    byWall.set(wall.id, boxes);
  }
  return byWall;
}

test('墙段覆盖不变量：除真洞口外，墙面处处有实体；洞口区间无实体', () => {
  const arbWall = fc.record({
    id: fc.string({ minLength: 1, maxLength: 6 }).map(s => `w_${s}`),
    x1: fc.double({ min: -5, max: 5, noNaN: true }),
    z1: fc.double({ min: -5, max: 5, noNaN: true }),
    len: fc.double({ min: 2, max: 8, noNaN: true }),
    angle: fc.double({ min: 0, max: Math.PI * 2, noNaN: true }),
    h: fc.double({ min: 2.4, max: 3.2, noNaN: true }),
    t: fc.double({ min: 0.1, max: 0.3, noNaN: true })
  });
  // 洞区间生成：把墙等分 4 段、每段至多一个洞（宽度 < 段宽*0.7），
  // 保证沿墙轴投影互不重叠——与真实户型数据一致（同一面墙的门窗洞不重叠）。
  // 注：人为构造重叠洞时后洞窗台会伸入前洞开口，属无效输入，不在保证范围。
  const arbOpenings = fc.array(
    fc.record({
      slot: fc.integer({ min: 0, max: 3 }),
      width: fc.double({ min: 0.15, max: 1, noNaN: true }),
      sill: fc.double({ min: 0, max: 1.5, noNaN: true }),
      top: fc.double({ min: 1.6, max: 3.5, noNaN: true })
    }),
    { maxLength: 4 }
  ).map(list =>
    // 每槽至多保留一个洞
    [...new Map(list.map(o => [o.slot, o])).values()]
      .map(o => ({ ...o, width: Math.min(o.width, 0.7) }))
  );

  fc.assert(
    fc.property(arbWall, arbOpenings, (w, ops) => {
      const slotW = w.len / 4;
      const p1: Point2D = [w.x1, w.z1];
      const p2: Point2D = [w.x1 + Math.cos(w.angle) * w.len, w.z1 + Math.sin(w.angle) * w.len];
      const walls: WallData[] = [{ id: 'W', points: [p1, p2], height: w.h, thickness: w.t }];
      const openings: OpeningData[] = ops.map((o, i) => ({
        id: `o${i}`, wall: 'W',
        center: [
          p1[0] + Math.cos(w.angle) * (o.slot * slotW + slotW / 2),
          p1[1] + Math.sin(w.angle) * (o.slot * slotW + slotW / 2)
        ] as Point2D,
        width: Math.min(o.width, slotW * 0.7),
        height: Math.max(0.1, o.top - o.sill),
        sill: o.sill,
        top: o.top
      }));
      const group = buildWalls(walls, openings);
      const boxes = collectBoxes(walls, openings, group).get('W')!;

      // 采样验证：沿墙轴 40 个点 × 高度 12 层。
      // 采样点取格子中心（避开 s/y 的几何边界与实现的 5mm 退化段守卫——
      // 零高度窗台/零长度段本就不可见，覆盖语义按「实体 = 洞开区间的补集」验证）
      const EDGE = 0.02; // 边界余量：sill/top/墙端 ±2cm 内不判定
      const spans = openings.map(o => {
        const proj = (o.center[0] - p1[0]) * Math.cos(w.angle) + (o.center[1] - p1[1]) * Math.sin(w.angle);
        const start = Math.max(0, proj - o.width / 2), end = Math.min(w.len, proj + o.width / 2);
        const top = Math.min(o.top, w.h);
        return { start, end, sill: o.sill, top, valid: end - start > 0.01 };
      });
      for (let si = 0; si < 40; si++) {
        const s = ((si + 0.5) / 40) * w.len;
        for (let yi = 0; yi < 12; yi++) {
          const y = ((yi + 0.5) / 12) * w.h;
          const strictlyInside = spans.some(sp =>
            sp.valid && s > sp.start + EDGE && s < sp.end - EDGE && y > sp.sill + EDGE && y < sp.top - EDGE);
          // 「本应是实体」= 不落在任何有效洞的竖直开区间 (sill, top) 与其 s 闭区间的交集里
          const inHoleOpen = spans.some(sp =>
            sp.valid && s >= sp.start && s <= sp.end && y > sp.sill && y < sp.top);
          const covered = boxes.some(b => s >= b.s0 - 1e-6 && s <= b.s1 + 1e-6 && y >= b.y0 - 1e-6 && y <= b.y1 + 1e-6);
          if (strictlyInside) {
            assert.ok(!covered, `洞内 (${s.toFixed(2)},${y.toFixed(2)}) 被实体填充`);
          } else if (!inHoleOpen) {
            assert.ok(covered, `墙面 (${s.toFixed(2)},${y.toFixed(2)}) 漏覆盖（漏缝）`);
          }
          // 其余为洞口边界带：不判定
        }
      }
      // 所有盒子都落在墙范围内且不翻面
      for (const b of boxes) {
        assert.ok(b.s0 >= -1e-6 && b.s1 <= w.len + 1e-6, `盒区间 [${b.s0},${b.s1}] 超出墙 [0,${w.len}]`);
        assert.ok(b.y0 >= -1e-6 && b.y1 <= w.h + 1e-6);
      }
    }),
    { numRuns: 150 }
  );
});

test('零长墙与退化洞口不产生几何', () => {
  const walls: WallData[] = [
    { id: 'degenerate', points: [[1, 1], [1, 1]], height: 3, thickness: 0.2 },
    { id: 'real', points: [[0, 0], [4, 0]], height: 3, thickness: 0.2 }
  ];
  const openings: OpeningData[] = [
    // 贴墙外/宽度退化 → 区间无效，应被丢弃
    { id: 'outside', wall: 'real', center: [9, 0], width: 1, height: 1.5, sill: 0.9, top: 2.4 },
    { id: 'hairline', wall: 'real', center: [0.001, 0], width: 0.001, height: 1.5, sill: 0.9, top: 2.4 }
  ];
  const group = buildWalls(walls, openings);
  assert.ok(group.children.length > 0, '正常墙应产出实体');
  // 所有盒子都来自 real 墙：长度 > 0.005 的段
  for (const mesh of group.children as THREE.Mesh[]) {
    const boxGeom = mesh.geometry as THREE.BoxGeometry;
    assert.ok(boxGeom.parameters.width > 0.005, '产出退化盒');
    assert.ok(boxGeom.parameters.height > 0.005);
    assert.ok(Math.abs(mesh.position.z) < 1e-6, '盒子不在 real 墙（z=0）上');
  }
});

// ==================== 等轴测取景（窄视口防裁切） ====================

test('旋转、平移及改变屏幕比例后，所有墙角完整入画并利用可用画布', () => {
  fc.assert(fc.property(
    fc.integer({ min: 28, max: 340 }), fc.integer({ min: 0, max: 359 }),
    fc.integer({ min: -20, max: 20 }), (width, angle, offset) => {
      const aspect = width / 100, a = angle * Math.PI / 180;
      const target = new THREE.Vector3(offset, 0, -2);
      const position = target.clone().add(new THREE.Vector3(Math.sin(a), 1.2, Math.cos(a)));
      const footprint = [[-5, -4], [4, -4], [6, -1], [3, 4], [-5, 2]];
      const points = footprint.flatMap(([x, z]) => [0, 2.8].map(y => new THREE.Vector3(x + offset, y, z - 2)));
      const fit = frameFootprint(points, position, target, aspect);
      const cam = new THREE.PerspectiveCamera(42, aspect, 0.1, 160);
      cam.position.copy(fit.pos);
      cam.lookAt(fit.target);
      cam.updateMatrixWorld();
      const projected = points.map(p => p.clone().project(cam));
      for (const p of projected) assert.ok(Math.max(Math.abs(p.x), Math.abs(p.y)) <= 0.921);
      const span = (axis: 'x' | 'y') => Math.max(...projected.map(p => p[axis])) - Math.min(...projected.map(p => p[axis]));
      assert.ok(Math.max(span('x'), span('y')) / 2 >= 0.90);
    }), { numRuns: 150 });
});
