import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWalls } from '../../src/scene/walls';
import { wallFootprints } from '../../src/scene/furnitureStaging';
import { houseWalls, inspectLayout, suggestLayout } from '../../src/scene/layoutCheck';
import type { LayoutIssue } from '../../src/scene/layoutCheck';
import rawHouse from '../../src/data/house.json';
import plan from '../../src/data/default-layout.json';
import type { FurnitureItem } from '../../src/types/furniture';
import type { HouseData, WallData } from '../../src/types/house';

const house = rawHouse as unknown as HouseData;
const base = plan.items as FurnitureItem[];
const uiWalls = wallFootprints(buildWalls(house.walls, house.openings));

const item = (id: string, assetId: string, x: number, z: number, w: number, d: number,
  rotY = 0, h = 0.8): FurnitureItem => ({ id, assetId, roomId: 'r', x, z, rotY, w, d, h });

/** 合成户型：内净 width×depth，墙厚 0.24，门洞 1m 宽居中在南/北墙 */
function room(width: number, depth: number, doorWall: 's' | 'n' | null = 's'): HouseData {
  const wall = (id: string, p1: [number, number], p2: [number, number]): WallData =>
    ({ id, points: [p1, p2], thickness: 0.24, height: 2.8, kind: 'exterior' });
  return {
    meta: { version: 1, units: 'meters', origin: 'test', north: '-Z', bounds: { width: width + 0.48, depth: depth + 0.48 } },
    walls: [
      wall('w_south', [-0.3, 0], [width + 0.3, 0]),
      wall('w_north', [-0.3, depth], [width + 0.3, depth]),
      wall('w_west', [0, 0], [0, depth]),
      wall('w_east', [width, 0], [width, depth]),
    ],
    openings: doorWall ? [{
      id: 'door_1', wall: doorWall === 's' ? 'w_south' : 'w_north',
      type: 'door', center: [width / 2, doorWall === 's' ? 0 : depth], width: 1, sill: 0, top: 2.1,
    }] : [],
    rooms: [{
      id: 'r', name: '测试房', boundary: [[0, 0], [width, 0], [width, depth], [0, depth]],
      floor: { material: 'oak' }, cameraIso: { pos: [1, 6, 6], target: [1, 0, 2] },
    }],
    items: [],
  };
}

const near = (v: number, expect: number, tol = 1e-6, msg = '') => {
  assert.ok(Math.abs(v - expect) < tol, `${msg} ${v} ≈ ${expect}`);
  return true;
};
const kinds = (issues: readonly LayoutIssue[]) => issues.map(i => i.kind).sort();
const involving = (issues: readonly LayoutIssue[], id: string) => issues.filter(i => i.ids.includes(id));
const area = (poly: readonly { x: number; y: number }[]) =>
  Math.abs(poly.reduce((s, p, i) => {
    const q = poly[(i + 1) % poly.length];
    return s + (p.x * q.y - q.x * p.y) / 2;
  }, 0));
const totalArea = (polys: readonly (readonly { x: number; y: number }[])[]) => polys.reduce((s, p) => s + area(p), 0);

test('houseWalls 与渲染墙组的地面实体完全等面积（含门洞、窗台段）', () => {
  assert.ok(Math.abs(totalArea(houseWalls(house)) - totalArea(uiWalls)) < 1e-6);
});

test('示范方案无占地冲突，原沙发位置的 17.5cm 重叠仍会报告', () => {
  assert.deepEqual(inspectLayout(base,house),[]);
  const old = base.map(i => i.id==='f_sofa_1' ? {...i,z:-1.75} : i);
  const issues = inspectLayout(old, house);
  assert.equal(issues.length, 1);
  assert.deepEqual(issues[0].ids, ['f_sofa_1', 'f_plant_1']);
  assert.equal(issues[0].kind, 'overlap');
  near(issues[0].cm, 17.5, 0.2);
  assert.ok(issues[0].message.includes('沙发') && issues[0].message.includes('绿植') && issues[0].message.includes('17.5 cm'));
});

test('主卧床加宽 1.8：与两床头柜各重叠约 10cm，message 含家具名与间距', () => {
  const widened = base.map(i => i.id === 'f_bed_1' ? { ...i, w: 1.8 } : i);
  const bed = involving(inspectLayout(widened, house), 'f_bed_1');
  assert.equal(bed.length, 2);
  assert.ok(bed.every(i => i.kind === 'overlap'));
  assert.deepEqual(bed.map(i => i.ids[1]).sort(), ['f_side_1', 'f_side_2']);
  assert.ok(bed.every(i => near(i.cm, 10, 0.2)));
  assert.ok(bed.every(i => i.message.includes('双人床') && i.message.includes('床头柜') && i.message.includes('10 cm')));
});

test('一键修正：床加宽 1.8 后两柜各外移 15cm 留 5cm 间隙，其余家具引用不变', () => {
  const widened = base.map(i => i.id === 'f_bed_1' ? { ...i, w: 1.8 } : i);
  const fixed = suggestLayout(widened, 'f_bed_1', house, uiWalls)!;
  const bed = fixed.find(i => i.id === 'f_bed_1')!;
  const side1 = fixed.find(i => i.id === 'f_side_1')!;
  const side2 = fixed.find(i => i.id === 'f_side_2')!;
  assert.equal(bed, widened.find(i => i.id === 'f_bed_1'));
  near(side1.x, 1.4);
  near(side2.x, 3.8);
  near(side1.z, -7.6);
  near(side2.z, -7.6);
  assert.deepEqual({ ...side1, x: 0 }, { ...widened.find(i => i.id === 'f_side_1')!, x: 0 });
  near(bed.x - bed.w / 2 - (side1.x + side1.w / 2), 0.05, 1e-6, '左柜与床间隙');
  near(side2.x - side2.w / 2 - (bed.x + bed.w / 2), 0.05, 1e-6, '右柜与床间隙');
  assert.equal(fixed.find(i => i.id === 'f_sofa_1'), widened.find(i => i.id === 'f_sofa_1'));
  const after = inspectLayout(fixed, house);
  assert.deepEqual(involving(after, 'f_bed_1'), []);
  assert.deepEqual(involving(after, 'f_side_1'), []);
  assert.deepEqual(involving(after, 'f_side_2'), []);
  const repeat = suggestLayout(widened, 'f_bed_1', house, uiWalls);
  assert.deepEqual(repeat, fixed);
  assert.equal(widened.find(i => i.id === 'f_side_1')!.x, 1.55, '输入未被修改');
});

test('修正量随重叠量推导而非硬编码：床加宽 1.65 时外移 = 重叠 + 5cm', () => {
  const narrowed = base.map(i => i.id === 'f_bed_1' ? { ...i, w: 1.65 } : i);
  const [issue] = involving(inspectLayout(narrowed, house), 'f_side_1');
  near(issue.cm, 2.5, 0.2);
  const fixed = suggestLayout(narrowed, 'f_bed_1', house, uiWalls)!;
  const moved = narrowed.find(i => i.id === 'f_side_1')!.x - fixed.find(i => i.id === 'f_side_1')!.x;
  near(moved, issue.cm / 100 + 0.05, 1e-6, '外移量');
  near(fixed.find(i => i.id === 'f_side_1')!.x, 1.475);
});

test('旋转家具按 OBB 判定：45° 旋转菱形相离不报，相交报 SAT 最小深度', () => {
  const box = room(3, 4);
  const walls = houseWalls(box);
  const apart = [item('a', 'side_table', 1.5, 1.5, 0.6, 0.6, 45), item('b', 'side_table', 2.0, 2.0, 0.6, 0.6, 45)];
  assert.deepEqual(inspectLayout(apart, box), []);
  const crossed = [apart[0], item('b', 'side_table', 1.75, 1.75, 0.6, 0.6, 45)];
  const issues = inspectLayout(crossed, box);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].kind, 'overlap');
  near(issues[0].cm, 24.6, 0.3, '菱形相交深度');
  const fixed = suggestLayout(crossed, 'a', box, walls)!;
  near(fixed.find(i => i.id === 'a')!.x, 1.5, 1e-6, '选中件不动');
  assert.deepEqual(inspectLayout(fixed, box).filter(i => i.kind === 'overlap'), []);
});

test('墙边界：压外墙报重叠量，中心出房间报轮廓之外', () => {
  const box = room(3, 4);
  const against = inspectLayout([item('a', 'side_table', 0.05, 2, 0.5, 0.5)], box);
  assert.equal(against.length, 1);
  assert.equal(against[0].kind, 'overlap');
  near(against[0].cm, 24, 0.2);
  assert.ok(against[0].message.includes('墙体重叠'));
  const outside = inspectLayout([item('a', 'side_table', 5, 2, 0.5, 0.5)], box);
  assert.equal(outside.length, 1);
  assert.equal(outside[0].cm, 0);
  assert.ok(outside[0].message.includes('房间轮廓之外'));
});

test('门洞：家具压门洞条带报遮挡，挪开 5cm 转为通道提示，完全让开则静默', () => {
  const box = room(3, 4);
  const blocking = inspectLayout([item('c', 'tv_cabinet', 1.5, 0, 1.6, 0.45, 90)], box);
  assert.deepEqual(kinds(blocking), ['door']);
  near(blocking[0].cm, 24, 0.2);
  assert.ok(blocking[0].message.includes('悬脚电视柜') && blocking[0].message.includes('door_1') && blocking[0].message.includes('门洞'));
  const aside = inspectLayout([item('c', 'tv_cabinet', 1.5, 0.97, 1.6, 0.45, 90)], box);
  assert.deepEqual(kinds(aside), ['passage']);
  near(aside[0].cm, 27.5, 0.2, '剩余通行宽度');
  assert.ok(aside[0].message.includes('通行宽度'));
  // Reversing the endpoints flips the wall normal without changing the opening.
  const reversed = structuredClone(box);
  reversed.walls.forEach(w=>w.points.reverse());
  assert.deepEqual(inspectLayout([item('c','tv_cabinet',1.5,0.97,1.6,0.45,90)],reversed),aside);
  assert.deepEqual(inspectLayout([item('c', 'tv_cabinet', 1.5, 1.6, 1.6, 0.45, 90)], box), []);
  const rug = item('m', 'rug_rect', 1.5, 0, 2, 1.4, 0, 0.012);
  assert.deepEqual(inspectLayout([rug], box), []);
});

test('窄通道（家具间）：两端封闭的 45cm 走廊提示，开放两端或 70cm/10cm 间隙不报', () => {
  const closed = room(2.8, 4, 'n');
  const corridor = [item('wf', 'wardrobe', 1.4, 0.5, 2.4, 0.6), item('bd', 'bed_double', 1.4, 2.25, 2.4, 2.0)];
  const issues = inspectLayout(corridor, closed);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].kind, 'passage');
  near(issues[0].cm, 45, 0.2);
  assert.deepEqual(issues[0].ids.sort(), ['bd', 'wf']);
  assert.ok(issues[0].message.includes('通道仅 45 cm') && issues[0].message.includes('60'));
  const openEnds = room(4, 4, 'n');
  assert.deepEqual(inspectLayout([corridor[0], item('bd', 'bed_double', 2, 2.25, 2.4, 2.0)], openEnds), []);
  const wide = room(2.8, 5, 'n');
  assert.deepEqual(inspectLayout([corridor[0], item('bd', 'bed_double', 1.4, 2.5, 2.4, 2.0)], wide), []);
  const tight = room(2.8, 4, 'n');
  assert.deepEqual(inspectLayout([corridor[0], item('bd', 'bed_double', 1.4, 1.9, 2.4, 2.0)], tight), []);
});

test('窄通道（门前）：仅剩 25cm 通行宽度提示，条带被堵时只报门洞，畅通静默', () => {
  const box = room(3, 4);
  const pinched = inspectLayout([item('wf', 'wardrobe', 1.15, 0.5, 1.2, 0.6)], box);
  assert.equal(pinched.length, 1);
  assert.equal(pinched[0].kind, 'passage');
  near(pinched[0].cm, 25, 0.2);
  assert.deepEqual(pinched[0].ids, ['wf']);
  assert.ok(pinched[0].message.includes('door_1') && pinched[0].message.includes('通行宽度仅 25 cm'));
  const sealed = inspectLayout([item('wf', 'wardrobe', 1.5, 0.05, 1.2, 0.6)], box);
  assert.ok(kinds(sealed).includes('door') && !kinds(sealed).includes('passage'));
  assert.deepEqual(inspectLayout([item('wf', 'wardrobe', 1.5, 1.6, 1.2, 0.6)], box), []);
});

test('级联修正：A 让位后再推 B，全部合法；推入墙体则返回 null', () => {
  const hall = room(6, 4);
  const walls = houseWalls(hall);
  const items = [item('bd', 'bed_double', 1.2, 2, 1.8, 2.0),
    item('sa', 'side_table', 2.25, 2, 0.5, 0.42), item('sb', 'side_table', 2.65, 2, 0.5, 0.42)];
  const fixed = suggestLayout(items, 'bd', hall, walls)!;
  near(fixed.find(i => i.id === 'sa')!.x, 2.4, 1e-6, '柜 A 外移');
  near(fixed.find(i => i.id === 'sb')!.x, 2.95, 1e-6, '柜 B 级联外移');
  assert.equal(fixed.find(i => i.id === 'bd'), items[0]);
  assert.deepEqual(inspectLayout(fixed, hall), []);
  const pinned = room(2.8, 4);
  const pinnedItems = [item('bd', 'bed_double', 1.05, 2, 1.7, 2.0), item('sa', 'side_table', 2.2, 2, 0.8, 0.42)];
  assert.equal(suggestLayout(pinnedItems, 'bd', pinned, houseWalls(pinned)), null);
});

test('无解与空输入：选中件压墙、堵门、地毯或未知 id 均返回 null', () => {
  const box = room(3, 4);
  const walls = houseWalls(box);
  assert.equal(suggestLayout([item('bd', 'bed_double', 0.05, 2, 1.7, 2.0)], 'bd', box, walls), null);
  assert.equal(suggestLayout([item('bd', 'bed_double', 1.5, 0.5, 1.7, 2.0)], 'bd', box, walls), null);
  assert.equal(suggestLayout([item('rg', 'rug_rect', 1.5, 2, 2, 1.4, 0, 0.012)], 'rg', box, walls), null);
  assert.equal(suggestLayout([], 'bd', box, walls), null);
});

test('检测与建议均可重复，两次运行结果逐项一致', () => {
  const widened = base.map(i => i.id === 'f_bed_1' ? { ...i, w: 1.8 } : i);
  assert.deepEqual(inspectLayout(widened, house), inspectLayout(widened, house));
  const [a, b] = [suggestLayout(widened, 'f_bed_1', house, uiWalls), suggestLayout(widened, 'f_bed_1', house, uiWalls)];
  assert.deepEqual(a, b);
});
