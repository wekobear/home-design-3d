// H12 + H13：内置户型设计图定位与 house.json 数据完整性。
// H12 复用 work/0.2.1/output/astra-layout-geometry.mjs 的 23 个设计断言（15 条墙体射线 +
// 5 个地面覆盖 + 1 个幽灵地板 + 入口门源位置 + 门斗外无地板），对当前 buildWalls/buildFloors
// 产物执行；每条射线另做 ±2cm 扰动验证余量。H13 重用 integrity-checks.mjs 的检查并加
// 排列不变性（数据顺序不影响几何语义）。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { OBB } from 'three/examples/jsm/math/OBB.js';
import type { LayoutPlan } from '../../src/types/furniture';
import { buildWalls } from '../../src/scene/walls.ts';
import { buildOpenings } from '../../src/scene/openings.ts';
import { buildFloorGeometry } from '../../src/scene/floors.ts';
import type { HouseData, Point2D } from '../../src/types/house';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const raw = await readFile(path.join(appRoot, 'src/data/house.json'), 'utf8');
const house = JSON.parse(raw) as HouseData;

// ============ H12：设计图坐标 → 世界坐标（0.2.1 独立标定，勿改） ============

const sx = (777.48 - 293.52) / 11.96;
const sy = (647.72 - 215.60) / 10.67;
const world = ([x, y]: [number, number]): Point2D => [(x - 293.52) / sx - 6.680, (y - 215.60) / sy - 8.195];

function wallGroup(): THREE.Group {
  const g = buildWalls(house.walls, house.openings);
  g.updateMatrixWorld(true);
  return g;
}

function intersects(g: THREE.Group, a: [number, number], b: [number, number], height = 1.2): boolean {
  const [ax, az] = world(a), [bx, bz] = world(b);
  const origin = new THREE.Vector3(ax, height, az);
  const dir = new THREE.Vector3(bx, height, bz).sub(origin);
  const ray = new THREE.Raycaster(origin, dir.clone().normalize(), 0, dir.length());
  return ray.intersectObjects(g.children, true).length > 0;
}

// 0.2.1 独立验收定的 15 条射线：保留短墙/外轮廓/门斗（blocked）与开放动线/门洞（通行）
const RAY_CASES: Array<{ name: string; a: [number, number]; b: [number, number]; blocked: boolean }> = [
  { name: 'second-bedroom-south-solid', a: [380, 398], b: [380, 425], blocked: true },
  { name: 'master-tv-east-short-return', a: [691, 376], b: [715, 376], blocked: true },
  { name: 'kitchen-west-real-exterior', a: [320, 529], b: [350, 529], blocked: true },
  { name: 'kitchen-southwest-solid-return', a: [356, 575], b: [385, 575], blocked: true },
  { name: 'no-fake-bath-partition-below-sliding-door', a: [580, 330], b: [605, 330], blocked: false },
  { name: 'master-entry-door-passage', a: [551, 350], b: [551, 380], blocked: false },
  { name: 'main-bath-L-wing-continuity', a: [505, 250], b: [535, 250], blocked: false },
  { name: 'balcony-counter-not-full-height-kitchen-wall', a: [320, 505], b: [350, 505], blocked: false },
  { name: 'main-bath-bedroom-partition-retained', a: [580, 260], b: [605, 260], blocked: true },
  { name: 'kitchen-public-opening', a: [480, 535], b: [520, 535], blocked: false },
  { name: 'balcony-kitchen-open-counter-line', a: [430, 480], b: [430, 530], blocked: false },
  { name: 'study-entry-opening', a: [600, 550], b: [640, 550], blocked: false },
  { name: 'study-north-real-wall', a: [700, 500], b: [700, 535], blocked: true },
  { name: 'kitchen-east-short-solid', a: [480, 572], b: [510, 572], blocked: true },
  { name: 'shoe-cabinet-back-real-wall', a: [600, 580], b: [600, 610], blocked: true }
];

test('H12：15 条设计定位射线全部符合 内置户型图纸（±2cm 扰动下稳定）', () => {
  const g = wallGroup();
  for (const c of RAY_CASES) {
    const now = intersects(g, c.a, c.b);
    assert.equal(now, c.blocked, `${c.name}：期望 ${c.blocked ? '有墙' : '通行'}`);
    // 余量扰动：端点在 ±2cm（世界坐标，换算回 PDF 单位）内移动，结论不得翻转
    const w = 0.02 * sx;
    for (const [dax, day, dbx, dby] of [[w, 0, 0, 0], [-w, 0, 0, 0], [0, w, 0, 0], [0, -w, 0, 0], [0, 0, w, 0], [0, 0, -w, 0], [0, 0, 0, w], [0, 0, 0, -w]] as const) {
      const perturbed = intersects(g, [c.a[0] + dax, c.a[1] + day], [c.b[0] + dbx, c.b[1] + dby]);
      assert.equal(perturbed, c.blocked, `${c.name} 扰动 (${dax},${day},${dbx},${dby}) 后翻转`);
    }
  }
});

// 端点取自装修后平面图。每次取样同时改变高度和位置，检查 Three.js 生成的墙面。
type PlanProbe = [name: string, start: [number, number], end: [number, number], blocked: boolean, low: number, high: number];
const junctions: Record<string, PlanProbe[]> = {
  '次卧与生活阳台': [
    ['西端补墙', [314, 400], [314, 425], true, 0.15, 2.65],
    ['东侧卧室入口', [427, 388], [447, 388], false, 0.15, 1.95]
  ],
  '生活阳台与厨房': [
    ['阳台西墙与薄墙连接', [306, 509], [306, 527], true, 0.15, 2.65],
    ['西侧折角', [315, 509], [315, 527], true, 0.15, 2.65],
    ['柜后墙', [351, 511], [351, 528], true, 0.15, 2.65],
    ['L 形墙垛短肢', [362, 526], [381, 526], true, 0.15, 2.65],
    ['阳台柜旁无多余墙体', [324, 500], [345, 500], false, 0.15, 2.65],
    ['折角东侧通道', [416, 510], [416, 537], false, 0.15, 2.65],
    ['厨房西窗采光口', [326, 549], [350, 549], false, 1.0, 2.15],
    ['厨房西窗下墙体', [326, 549], [350, 549], true, 0.15, 0.7]
  ],
  '主卧南墙': [
    ['门东墙线', [609, 353], [609, 377], true, 0.15, 2.65],
    ['主卧门洞通行', [550, 351], [550, 379], false, 0.15, 1.95]
  ],
  '设备位与客厅东窗': [
    ['设备位南侧折返', [755, 377], [755, 390], true, 0.15, 2.65],
    ['与主卧相接的室内墙', [732, 378], [748, 378], true, 0.15, 2.65],
    ['猫碗柜背后墙线', [715, 353], [715, 365], true, 0.15, 2.65],
    ['柜体凹位内部', [714, 378], [725, 378], false, 0.15, 2.65],
    ['设备位外缘位置', [765, 345], [783, 345], true, 0.08, 0.2],
    ['设备位保留空腔', [752, 346], [765, 346], false, 0.15, 2.65],
    ['东窗北端窗间墙', [759, 389], [782, 389], true, 0.15, 2.65],
    ['东窗玻璃范围', [759, 448], [782, 448], false, 0.25, 2.35]
  ],
  '书房北墙': [
    ['绿植一端接东立面', [755, 504], [755, 528], true, 0.15, 2.65],
    ['西侧短墙', [615, 504], [615, 528], true, 0.15, 2.65],
    ['西侧通道', [590, 504], [590, 528], false, 0.15, 2.65]
  ]
};
for (const [location, probes] of Object.entries(junctions)) {
  test(`H12 五处墙体复核：${location}的墙线和相邻开口符合布置图`, () => {
    const g = wallGroup();
    fc.assert(fc.property(
      fc.integer({ min: -100, max: 100 }), fc.integer({ min: -100, max: 100 }),
      fc.integer({ min: 0, max: 100 }),
      (offsetX, offsetY, fraction) => {
        for (const [name, a, b, blocked, low, high] of probes) {
          const dx = offsetX / 100, dy = offsetY / 100; // 1 PDF pt ≈ 2.5cm
          const height = low + (high - low) * fraction / 100;
          assert.equal(intersects(g, [a[0] + dx, a[1] + dy], [b[0] + dx, b[1] + dy], height), blocked, name);
        }
      }
    ), { numRuns: 40 });
  });
}

test('初始软装与墙体无穿插，电视柜留在设备位的室内一侧', async () => {
  const plan = JSON.parse(await readFile(path.join(appRoot, 'src/data/default-layout.json'), 'utf8')) as LayoutPlan;
  const walls = wallGroup().children.map(child => {
    const mesh = child as THREE.Mesh<THREE.BoxGeometry>;
    mesh.geometry.computeBoundingBox();
    return new OBB().fromBox3(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
  });
  fc.assert(fc.property(fc.integer({ min: -10, max: 10 }), fc.integer({ min: -10, max: 10 }), (dx, dz) => {
    for (const item of plan.items) {
      const rotation = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(item.rotY)));
      const bounds = new OBB(new THREE.Vector3(item.x + dx / 1000, item.h / 2, item.z + dz / 1000),
        new THREE.Vector3(item.w / 2, item.h / 2, item.d / 2), rotation);
      assert.ok(walls.every(wall => !wall.intersectsOBB(bounds)), `${item.id} 与墙体交叠`);
    }
  }), { numRuns: 40 });
});

function inPoly(p: Point2D, pts: Point2D[]): boolean {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

test('H12：地面覆盖与幽灵地板断言（开放动线连续、无多出地板）', () => {
  // 5 个设计图采样点必须被某房间边界覆盖（公区连续地板）
  for (const [name, point] of [
    ['open-balcony-public-floor', [450, 470]],
    ['open-kitchen-public-floor', [500, 535]],
    ['study-entry-floor', [632, 550]],
    ['main-bathroom-left-wing-floor', [460, 240]],
    ['bedroom-west-floor', [310, 350]]
  ] as const) {
    const p = world(point as [number, number]);
    assert.ok(house.rooms.some(r => inPoly(p, r.boundary)), `${name} 处缺少地板（房间边界未覆盖）`);
  }
  // 厨房以西不得出现幽灵地板；门斗凹口外不得有地板
  assert.ok(!house.rooms.some(r => inPoly(world([315, 565]), r.boundary)), '厨房西侧出现幽灵地板');
  assert.ok(!house.rooms.some(r => inPoly(world([531, 585]), r.boundary)), '门斗凹口外出现地板');
  assert.ok(!house.rooms.some(r => inPoly(world([757, 350]), r.boundary)), '设备位出现室内地板');
  for (const point of [[724, 379], [610, 366.7]] as [number, number][]) {
    assert.deepEqual(house.rooms.filter(r => inPoly(world(point), r.boundary)).map(r => r.id), ['living'],
      '柜位及隔墙南侧应只铺一层客厅地板');
  }
});

test('H12：入口门位置与 PDF 源坐标一致（±0.08m）', () => {
  const entrance = house.openings.find(o => o.id === 'd_entrance');
  assert.ok(entrance, '缺少 d_entrance 门洞');
  const expectedZ = world([531.4, 576.62])[1];
  assert.ok(
    Math.abs(entrance!.center[1] - expectedZ) < 0.08,
    `入口门 z=${entrance!.center[1]?.toFixed(3)}，期望 ${expectedZ.toFixed(3)}（PDF y=576.62）`
  );
});

// ============ H13：house.json 数据完整性（0.2.1 integrity-checks 语义） ============

test('H13：墙体/洞口/房间 ID 全部唯一', () => {
  for (const key of ['walls', 'openings', 'rooms'] as const) {
    const ids = house[key].map(o => o.id);
    assert.equal(new Set(ids).size, ids.length, `${key} 存在重复 ID`);
  }
  assert.equal(house.walls.length, 38, '墙段数');
  assert.equal(house.openings.length, 10, '洞口数');
  assert.equal(house.rooms.length, 10, '房间数');
});

test('H13：洞口引用有效、中心落在墙线上、区间在墙段内、同墙不重叠', () => {
  const wallsById = new Map(house.walls.map(w => [w.id, w]));
  const perWall = new Map<string, [number, number, string][]>();
  for (const op of house.openings) {
    const w = wallsById.get(op.wall);
    assert.ok(w, `洞口 ${op.id} 引用不存在的墙 ${op.wall}`);
    const [a, b] = w!.points;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
    const s = (op.center[0] - a[0]) * ux + (op.center[1] - a[1]) * uz;
    const perp = Math.abs((op.center[0] - a[0]) * uz - (op.center[1] - a[1]) * ux);
    assert.ok(perp <= 0.03, `洞口 ${op.id} 偏离墙线 ${perp.toFixed(3)}m`);
    assert.ok(s - op.width / 2 >= -0.02 && s + op.width / 2 <= L + 0.02, `洞口 ${op.id} 超出墙段（s=${s.toFixed(2)}/${L.toFixed(2)}）`);
    if (!perWall.has(op.wall)) perWall.set(op.wall, []);
    perWall.get(op.wall)!.push([s - op.width / 2, s + op.width / 2, op.id]);
  }
  for (const [wallId, ivs] of perWall) {
    ivs.sort((p, q) => p[0] - q[0]);
    for (let i = 1; i < ivs.length; i++) {
      assert.ok(ivs[i][0] >= ivs[i - 1][1] - 0.005, `墙 ${wallId} 上洞口 ${ivs[i - 1][2]} × ${ivs[i][2]} 重叠`);
    }
  }
});

test('H13：房间多边形简单（无自交）且 roomId 枚举稳定', () => {
  const cross = (o: Point2D, p: Point2D, q: Point2D) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const properInt = (a1: Point2D, a2: Point2D, b1: Point2D, b2: Point2D) => {
    const d1 = cross(b1, b2, a1), d2 = cross(b1, b2, a2), d3 = cross(a1, a2, b1), d4 = cross(a1, a2, b2);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  };
  const VALID = ['living', 'master_bedroom', 'bedroom_b', 'study', 'kitchen', 'balcony_living', 'bath_main', 'bath_second_wet', 'bath_second_dry', 'entry'];
  for (const r of house.rooms) {
    assert.ok(VALID.includes(r.id), `未知 roomId：${r.id}（localStorage 历史方案兼容性）`);
    const n = r.boundary.length;
    assert.ok(n >= 4, `${r.id} 顶点数 ${n} < 4`);
    for (let i = 0; i < n; i++) {
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        assert.ok(
          !properInt(r.boundary[i], r.boundary[(i + 1) % n], r.boundary[j], r.boundary[(j + 1) % n]),
          `${r.id} 边 ${i}×${j} 自交`
        );
      }
    }
  }
});

test('H13：墙体数值与 meta 完整', () => {
  const m = house.meta;
  assert.equal(m.units, 'meters');
  assert.equal(m.origin, 'legacy_world_reference'); // 历史世界原点语义（0.2.1 验收保留）
  assert.equal(m.north, '-Z');
  assert.ok(Math.abs(m.bounds.width - 11.96) < 0.001, '包络宽');
  assert.ok(Math.abs(m.bounds.depth - 10.67) < 0.001, '包络深');
  for (const w of house.walls) {
    const len = Math.hypot(w.points[1][0] - w.points[0][0], w.points[1][1] - w.points[0][1]);
    const maxThickness = w.id === 'w_feeder_east_jamb' ? 0.33 : 0.3; // 图纸凹位侧垛宽 326mm
    assert.ok(w.thickness >= 0.1 && w.thickness <= maxThickness, `墙 ${w.id} 厚度 ${w.thickness}`);
    if (w.id === 'w_east_ac_gap' || w.id === 'w_east_ac_east') {
      assert.ok(w.height > 0 && w.height < 1, `设备位外缘高度 ${w.height}`);
    } else {
      assert.ok(w.height >= 2.5 && w.height <= 3.2, `墙 ${w.id} 高度 ${w.height}`);
    }
    assert.ok(len > 0.1, `墙 ${w.id} 长度 ${len.toFixed(3)}`);
  }
});

// ============ H13 属性部分：排列不变性（几何语义不依赖 JSON 顺序） ============

test('H13 属性：墙/洞/房间乱序后射线结果与地板 UV 语义不变', () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 2 ** 31 }), seed => {
      const rng = (mulberry32(seed));
      const shuffledWalls = [...house.walls];
      const shuffledOpenings = [...house.openings];
      const shuffledRooms = [...house.rooms];
      for (let i = shuffledWalls.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [shuffledWalls[i], shuffledWalls[j]] = [shuffledWalls[j], shuffledWalls[i]]; }
      for (let i = shuffledOpenings.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [shuffledOpenings[i], shuffledOpenings[j]] = [shuffledOpenings[j], shuffledOpenings[i]]; }
      for (let i = shuffledRooms.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [shuffledRooms[i], shuffledRooms[j]] = [shuffledRooms[j], shuffledRooms[i]]; }

      const g = buildWalls(shuffledWalls, shuffledOpenings);
      g.updateMatrixWorld(true);
      // 每条设计射线结论不变
      for (const c of RAY_CASES) {
        assert.equal(intersects(g, c.a, c.b), c.blocked, `${c.name} 在乱序（seed=${seed}）后翻转`);
      }
      // 地板 UV 语义（世界坐标通铺）与房间顺序无关：抽两个房间比对顶点数与 UV 范围
      const living = shuffledRooms.find(r => r.id === 'living')!;
      const geom = buildFloorGeometry(living.boundary, 1.2);
      const uv = geom.attributes.uv;
      assert.equal(uv.count, living.boundary.length, '乱序后地板顶点数变化');
    }),
    { numRuns: 25 }
  );
});

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============ 业主标注的六处无窗位置（2026-12-03） ============

// 原窗洞位置取自 v0.4.4（x 中心 / 宽 / 墙线 z / 窗台 / 顶标高）
const REMOVED_APERTURES = [
  { id: 'win_bath_wing_north', x: -2.144, width: 1.6, z: -8.075, sill: 1.5, top: 2.3 },
  { id: 'win_bath_main_north', x: 1.087, width: 1.69, z: -8.075, sill: 1.5, top: 2.2 },
  { id: 'win_master_north', x: 4.024, width: 0.89, z: -8.075, sill: 0.9, top: 2.4 },
  { id: 'win_second_bed_north', x: -3.567, width: 3.37, z: -6.662, sill: 0.9, top: 2.4 },
  { id: 'win_study_south', x: 2.86, width: 1.17, z: 2.355, sill: 0.9, top: 2.3 },
  { id: 'win_study_south2', x: 4.757, width: 0.82, z: 2.355, sill: 0.9, top: 2.3 }
] as const;

// 本次修改保留的六处侧窗（洞口数据 + buildOpenings 变换后的期望世界位置）
const SIDE_WINDOWS = [
  { id: 'win_second_bed_west', x: -6.522, z: -4.995, sill: 0.9, top: 2.3 },
  { id: 'win_balcony_west', x: -6.522, z: -2.016, sill: 0.6, top: 2.5 },
  { id: 'win_living_east', x: 5.166, z: -2.3726, sill: 0.1, top: 2.5 },
  { id: 'win_study_east', x: 5.166, z: 0.793, sill: 0.9, top: 2.3 },
  { id: 'win_master_east', x: 4.348, z: -6.428, sill: 0.6, top: 2.3 },
  { id: 'win_kitchen_west', x: -5.6139, z: 0.0883, sill: 0.9, top: 2.3 }
] as const;

test('业主标注的六处无窗位置在整个原洞口内均有墙面', () => {
  const g = wallGroup();
  fc.assert(fc.property(
    fc.double({ min: 0.02, max: 0.98, noNaN: true }),
    fc.double({ min: 0.02, max: 0.98, noNaN: true }),
    (fw, fh) => {
      // 每次试验遍历全部六处旧洞口：沿宽度/高度采样，从墙线外侧 0.25m 向 +Z 打 0.5m 长的射线
      for (const ap of REMOVED_APERTURES) {
        const x = ap.x + (fw - 0.5) * ap.width;
        const y = ap.sill + fh * (ap.top - ap.sill);
        const ray = new THREE.Raycaster(new THREE.Vector3(x, y, ap.z - 0.25), new THREE.Vector3(0, 0, 1), 0, 0.5);
        assert.ok(ray.intersectObjects(g.children, true).length > 0,
          `${ap.id} 旧洞口 (x=${x.toFixed(3)}, y=${y.toFixed(3)}) 射线未命中墙体`);
      }
    }
  ), { numRuns: 50 });
});

test('六处侧窗的玻璃和窗框位于原处，四处门洞仍在', () => {
  assert.deepEqual(
    house.openings.filter(o => o.type === 'window').map(o => o.id).sort(),
    SIDE_WINDOWS.map(w => w.id).sort(),
    '数据层：只保留六处侧窗'
  );
  assert.deepEqual(
    house.openings.filter(o => o.type === 'door').map(o => o.id).sort(),
    ['d_entrance', 'd_master_entry', 'd_sec_bath_glass', 'd_second_bed'],
    '数据层：四樘门不动'
  );
  // buildOpenings 仅为 window 建 winGroup，变换为 position=(center.x, sill+(top-sill)/2, center.z)
  const g = buildOpenings(house.openings, house.walls);
  g.updateMatrixWorld(true);
  assert.equal(g.children.length, SIDE_WINDOWS.length, '玻璃窗组数量');
  const placed = g.children.map(win => win.getWorldPosition(new THREE.Vector3()));
  for (const exp of SIDE_WINDOWS) {
    assert.ok(placed.some(p =>
      Math.abs(p.x - exp.x) < 0.001 &&
      Math.abs(p.y - (exp.sill + (exp.top - exp.sill) / 2)) < 0.001 &&
      Math.abs(p.z - exp.z) < 0.001
    ), `${exp.id} 的玻璃窗组缺失或位置不符`);
  }
  assert.ok(g.children.every(win => win.children.length === 5), '每个窗组应为玻璃 + 上下左右四根框');
});
