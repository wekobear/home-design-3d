import test from 'node:test';
import assert from 'node:assert/strict';
import raw from '../../../docs/examples/reading-flat.project.json';
import house from '../../src/data/house.json';
import plan from '../../src/data/default-layout.json';
import { area, makeProject, readProject, PROJECT_SCHEMA } from '../../src/data/designProject';
import { drawCabinet } from '../../src/scene/cabinetRun';
import { buildWalls } from '../../src/scene/walls';
import { wallFootprints, fitsRoom } from '../../src/scene/furnitureStaging';
import { placeTemplate } from '../../src/scene/furnitureTemplate';
import { EditorStore } from '../../src/state/editorStore';
import { planStore, setPlanProject } from '../../src/state/planStore';

const zone = (name: string, width: number) => ({ name, width, material: 'herringbone_wood' });
const two = () => makeProject('客户家', 8, 5, 2.8, [zone('起居区', 4), zone('睡眠区', 3.88)]);
test('户型和当前布局可一起往返，不传递自定义之外的元数据', () => {
  const p = readProject({ schema: PROJECT_SCHEMA, name: '测试', house: { ...house, extra: 'extra' }, plan });
  assert.equal(p.plan.items.length, plan.items.length);
  assert.equal('extra' in p.house, false);
  assert.deepEqual(readProject(JSON.parse(JSON.stringify(p))), p);
  assert.equal(readProject(house).plan.items.length, 0);
});
test('导入与原户型坐标不重合的 L 形三空间，重建相机、包围盒与非标准层高', () => {
  const p = readProject(raw);
  assert.deepEqual(
    p.house.rooms.map((r) => r.id),
    ['lounge', 'studio', 'suite']
  );
  assert.ok(Math.abs(p.house.rooms[2].cameraIso.target[0] - 16.92) < 1e-6);
  assert.ok(Math.abs(area(p.house.rooms[0].boundary) - 25.6) < 1e-6);
  assert.equal(p.house.walls[0].height, 3.1);
  assert.equal(p.plan.items.length, 9);
  assert.deepEqual(readProject(p), p);
});
test('比对房间几何、门洞及家具，非法项目不会悄悄套用默认户型', () => {
  const p = two();
  assert.equal(p.house.rooms[1].boundary[0][0], 0.12);
  assert.throws(() => makeProject('小房间', 4, 3, 2.8, [zone('起居', 3), zone('书房', 1)]));
  assert.throws(
    () => readProject({ ...p, house: { ...p.house, rooms: [p.house.rooms[0], p.house.rooms[0]] } }),
    /重复/
  );
  const broken = two();
  broken.house.rooms[0].boundary = [
    [0, 0],
    [3, 2],
    [3, 0],
    [0, 2],
  ];
  assert.throws(() => readProject(broken), /轮廓/);
  const shifted = two();
  shifted.house.openings[0].center = [1, 2];
  assert.throws(() => readProject(shifted), /所属墙/);
  assert.throws(() => readProject({ ...p, plan }), /房间/);
});
test('沿墙绘柜遵守真实墙厚、房间方向和门窗占位', () => {
  const h = two().house;
  const walls = wallFootprints(buildWalls(h.walls, h.openings));
  const cabinet = drawCabinet(h, walls, [-4, -1.6], [-4, 1.4], 'test')!;
  assert.equal(cabinet.roomId, 'room1');
  assert.equal(cabinet.w, 3);
  assert.equal(cabinet.rotY, 90);
  assert.ok(fitsRoom(cabinet, h.rooms[0], walls));
  assert.equal(drawCabinet(h, walls, [-3, -2.5], [-1, -2.5], 'test'), null);
  assert.equal(drawCabinet(h, walls, [-2.5, 2.5], [-1, 2.5], 'test'), null);
});
test('整组套用保留朝向、相对位置与实际尺寸，可以一次撤销，放不下时不添加', () => {
  const h = two().house;
  const walls = wallFootprints(buildWalls(h.walls, h.openings));
  const bed = plan.items.filter((i) => i.roomId === 'master_bedroom' && i.assetId !== 'wardrobe');
  const result = placeTemplate(bed, h.rooms[1], walls, [])!;
  assert.ok(result && result.length >= 3);
  for (const [i, item] of result.entries()) {
    assert.notEqual(item.id, bed[i].id);
    assert.equal(item.roomId, h.rooms[1].id);
    assert.equal(item.rotY, bed[i].rotY);
    assert.equal(item.w, bed[i].w);
    assert.ok(Math.abs(item.x - result[0].x - (bed[i].x - bed[0].x)) < 1e-6);
  }
  const store = new EditorStore();
  store.addMany(result);
  store.undo();
  assert.equal(store.items.length, 0);
  store.redo();
  assert.equal(store.items.length, result.length);
  assert.equal(placeTemplate([{ ...bed[0], w: 8, d: 9 }], h.rooms[0], walls, []), null);
});
test('同名方案和草稿按项目隔离，原始住宅继续读取原来的存档', () => {
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    },
  });
  planStore.upsert({ name: '客户方案', items: plan.items });
  planStore.autosave('原始草稿', plan.items);
  setPlanProject('project1');
  assert.equal(planStore.list().length, 0);
  assert.equal(planStore.getAutosave(), null);
  planStore.upsert({ name: '客户方案', items: [] });
  setPlanProject('project2');
  assert.equal(planStore.list().length, 0);
  setPlanProject(null);
  assert.equal(planStore.getAutosave()?.name, '原始草稿');
  assert.equal(planStore.list()[0].items.length, plan.items.length);
});
