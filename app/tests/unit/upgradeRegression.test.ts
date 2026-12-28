import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installLocalStorage, installLocation } from './helpers';
import { planStore, setPlanProject } from '../../src/state/planStore';
import { buildShareUrl, encodeSharePayload, decodeSharePayload, validatePlan, viewParams } from '../../src/data/planSchema';
import { layoutCatalog } from '../../src/data/furnitureCatalog';
import { buildWalls } from '../../src/scene/walls';
import { findPlacement, fitsRoom, nearestWall, wallFootprints } from '../../src/scene/furnitureStaging';
import { createTransparency } from '../../src/scene/mepXrayLayer';
import { Adapter } from '../../src/smarthome/adapter';
import { checkedEntity, defaultSettings, mapHA, serviceCalls } from '../../src/smarthome/protocol';
import { Demo, dryRooms, emptyHome, route, routeClearance, ROBOT_RADIUS } from '../../src/smarthome/simulation';
import { placePin } from '../../src/smarthome/sceneSmartLayer';
import { nextIndex, updateButtonGroup } from '../../src/ui/focus';
import plan from '../../src/data/default-layout.json';
import house from '../../src/data/house.json';
import type { HouseData } from '../../src/types/house';

const floor = house as unknown as HouseData;
const walls = wallFootprints(buildWalls(floor.walls, floor.openings));
const rooms = new Map(floor.rooms.map(room => [room.id, room]));

test('B1 草稿与原方案关联，配额写入失败不会改变上次存档或工作副本', t => {
  const backing = installLocalStorage();
  setPlanProject(null);
  const a = planStore.upsert({ name: 'A', items: [] });
  const b = planStore.upsert({ name: 'B', items: plan.items });
  planStore.autosave('B', plan.items.slice(1), b.id);
  assert.equal(planStore.getAutosave()?.dirty, true);
  const before = [...backing.entries()];
  const writes = t.mock.method(localStorage, 'setItem', () => { throw new DOMException('', 'QuotaExceededError'); });
  assert.throws(() => planStore.upsert({ name: 'C', items: [] }), /存储/);
  assert.throws(() => planStore.setCurrent(a.id), /存储/);
  assert.throws(() => planStore.remove(b.id), /存储/);
  assert.deepEqual([...backing.entries()], before);
  writes.mock.restore();
  planStore.setCurrent(a.id);
  assert.equal(planStore.getAutosave(), null);
});

test('B1 分享预览读取草稿不改存档，检查始终使用最近的本地版本', () => {
  const backing = installLocalStorage();
  setPlanProject(null);
  const saved = planStore.upsert({ name:'B', items:plan.items.slice(0, 12) });
  assert.equal(planStore.workingCopy(plan).autosave, null);
  planStore.autosave('B', plan.items, saved.id);
  const before = [...backing.entries()];
  const { current, autosave } = planStore.workingCopy(plan);
  assert.equal(current?.id, saved.id);
  assert.equal(autosave?.dirty, true);
  assert.deepEqual(autosave?.items, plan.items);
  assert.deepEqual([...backing.entries()], before);
  planStore.autosave('更新后的草稿', [], null);
  assert.equal(planStore.workingCopy(plan).autosave?.name, '更新后的草稿');
  assert.equal(planStore.workingCopy(plan).current, undefined);
});

test('B1 旧版无 dirty 标记的草稿以本地方案为准，不能与分享内容比较', () => {
  const backing = installLocalStorage();
  setPlanProject(null);
  const saved = planStore.upsert({ name:'B', items:plan.items.slice(1) });
  const [key, json] = [...backing.entries()][0];
  const data = JSON.parse(json);
  for (const [items, changed] of [[saved.items,false], [plan.items,true]] as const) {
    const raw = JSON.stringify({ ...data, autosave:{ name:'B', items } });
    backing.set(key,raw);
    assert.equal(planStore.workingCopy(plan).autosave?.dirty,changed);
    assert.equal(backing.get(key),raw);
  }
});

test('B2 只接受公开视图值，不透传额外参数、重复值和隐藏导航开关', () => {
  installLocation();
  location.search = '?top=1&labels=1&hideHud=1&debug=123&top=999';
  const url = new URL(buildShareUrl(plan));
  assert.equal(url.search, '?top=1&labels=1');
  assert.equal(viewParams('?top=1%26other&labels=2&hideHud=1').toString(), 'hideHud=1');
});

test('B3 先校验首个快照，坏 JSON、无有效数据、HA 未映射、断网、配额失败均保留旧数据', async t => {
  const a = new Adapter();
  t.after(() => a.dispose());
  const old = { ...defaultSettings(), source: 'json' as const, jsonUrl: 'https://fixture.invalid/good' };
  const request = t.mock.method(globalThis,'fetch', async () => Response.json({ 'presence.study': true }));
  const signal = new AbortController().signal;
  let commits = 0;
  const commit = { signal, save: () => { commits++; return true; } };
  await a.connect(old,commit);
  assert.equal(request.mock.callCount(),1);
  const before = a.state;
  const candidate = { ...old, jsonUrl: 'https://fixture.invalid/new' };
  for (const body of ['{', '{}', 'null', '{"presence.study":1}']) {
    request.mock.mockImplementation(async () => new Response(body));
    await assert.rejects(a.connect(candidate,commit));
  }
  request.mock.mockImplementation(async () => Response.json([{entity_id:'light.living_main',attributes:'invalid'}]));
  await assert.rejects(a.connect({ ...candidate,source:'ha',haUrl:old.jsonUrl,token:'test' },commit));
  request.mock.mockImplementation(async () => { throw new Error('offline'); });
  await assert.rejects(a.connect(candidate,commit));
  request.mock.mockImplementation(async () => Response.json({ 'presence.study': false }));
  await a.connect(candidate, { signal, save: () => false });
  assert.equal(commits,1);
  assert.equal(a.state,before);
  assert.equal(a.state.presence.study,true);
  assert.deepEqual(a.settings,old);
});

test('B3 后发配置先完成时，迟到的成功探测也不能覆盖新配置', async t => {
  const a = new Adapter();
  t.after(() => a.dispose());
  let release!: (res: Response) => void;
  t.mock.method(globalThis,'fetch', () => new Promise<Response>(resolve => { release = resolve; }));
  const first = a.connect({ ...defaultSettings(), source:'json', jsonUrl:'https://fixture.invalid/' },
    { signal: new AbortController().signal, save: () => assert.fail('不应写入旧请求') });
  await a.connect({ ...defaultSettings(),source:'webhook' });
  release(Response.json({ 'presence.study':true }));
  await first;
  assert.equal(a.state.source,'webhook');
});

test('B4 控制协议再次钳制温度，拒绝非有限值', () => {
  const { entities } = defaultSettings();
  const set = (target: number) => serviceCalls({ type:'climate', patch:{ target } },entities,{})[0].body.temperature;
  assert.equal(set(30.5),30);
  assert.equal(set(15.5),16);
  assert.equal(set(29.5),29.5);
  assert.throws(() => set(NaN));
  assert.equal(serviceCalls({ type:'fridge',patch:{ frozen:-24.5 } },entities,{})[0].body.value,-24);
});

test('B4 畸形实体不替换旧状态，单个坏字段不拦截本次合法更新', () => {
  const { entities } = defaultSettings();
  const key = 'light.living.main';
  const row = { entity_id: entities[key], state:'on', attributes:{ brightness:204, color_temp_kelvin:2400 } };
  for (const raw of [{...row,state:undefined},{...row,state:'invalid'},{...row,attributes:'!'}]) {
    assert.equal(checkedEntity(key,raw,row),undefined);
  }
  const next = checkedEntity(key,{ ...row,attributes:{brightness:999,color_temp_kelvin:5000} },row)!;
  assert.deepEqual(mapHA(entities,[next])[key], { on:true,brightness:80,kelvin:5000 });
  assert.equal(mapHA(entities,[checkedEntity(key,{ ...row,state:'unavailable' },row)!])[key],undefined);
});

test('B5 旋转后换房、墙面相切、外墙越界和凹形房间围栏', () => {
  const bedroom = rooms.get('master_bedroom')!;
  const sofa = { ...plan.items[1], w:2.1, d:.92, rotY:90 };
  assert.equal(fitsRoom({ ...sofa,x:3.03,z:-5.26 },bedroom,walls),false);
  const spot = findPlacement(bedroom,sofa,plan.items,walls);
  assert.ok(spot && fitsRoom({ ...sofa,...spot },bedroom,walls));
  const living = rooms.get('living')!;
  assert.ok(fitsRoom({ ...plan.items[1],x:4.146 },living,walls));
  assert.ok(!fitsRoom({ ...plan.items[1],x:4.147 },living,walls));
  const notched = { ...living,boundary:[[0,0],[6,0],[6,6],[5,6],[5,2],[4,2],[4,6],[0,6]] } as typeof living;
  assert.ok(!fitsRoom({ x:3,z:3,w:5,d:2,rotY:0 },notched,[]));
});

test('B5 所有方案入口使用同一校验，旧损坏条目、错误房间和越界坐标均被拦截', () => {
  const validate = (items: unknown[]) => validatePlan({ ...plan,items },layoutCatalog,new Set(rooms.keys()),
    item => fitsRoom(item,rooms.get(item.roomId)!,walls));
  assert.ok(validate(plan.items).ok);
  for (const item of [null, { ...plan.items[1],roomId:'kitchen' }, { ...plan.items[1],x:5.01 },
    { ...plan.items[1],roomId:'kitchen',x:6.05,z:3.1,w:.5,d:.5 }]) {
    assert.ok(!validate([item]).ok);
  }
});

test('B6 淡化过程中补挂材质，重复扫描不叠加，退出时精确还原', () => {
  const group = new THREE.Group();
  const first = new THREE.Mesh();
  group.add(first);
  const fade = createTransparency([[group,.09]]);
  fade(.5);
  const late = new THREE.Mesh();
  late.material.opacity = .8;
  group.add(late);
  fade(.5,true);
  assert.ok(late.material.transparent && !late.material.depthWrite);
  fade(1,true);
  assert.ok(Math.abs(late.material.opacity-.072) < 1e-6);
  assert.ok(Math.abs(first.material.opacity-.09) < 1e-6);
  fade(0);
  assert.equal(late.material.opacity,.8);
  assert.ok(!late.material.transparent && late.material.depthWrite);
});

test('B7 动态控件列表的首末循环和焦点丢失后双向恢复', () => {
  for (const n of [1,2,16,44]) {
    assert.equal(nextIndex(n-1,n,false),0);
    assert.equal(nextIndex(0,n,true),n-1);
    assert.equal(nextIndex(-1,n,false),0);
    assert.equal(nextIndex(-1,n,true),n-1);
  }
});

test('B7 调温到两端先移交焦点再禁用，读数失效转交页签且不抢其他焦点', t => {
  // Fail at the point of disabling rather than relying on when blur fires.
  class Control {
    private off = false;
    get disabled() { return this.off; }
    set disabled(value: boolean) {
      if (value) assert.notEqual(doc.activeElement, this, '禁用前应已移交焦点');
      this.off = value;
    }
    closest() { return null; }
    focus() { assert.ok(!this.disabled); doc.activeElement = this; }
  }
  const lower = new Control(), higher = new Control(), tab = new Control(), other = new Control();
  const doc = { activeElement: higher };
  for (const [name, value] of Object.entries({ document:doc, HTMLElement:Control })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{ value, configurable:true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis,name,previous);
      else Reflect.deleteProperty(globalThis,name);
    });
  }
  const set = (down: boolean, up: boolean) => updateButtonGroup([
    [lower as unknown as HTMLButtonElement,down], [higher as unknown as HTMLButtonElement,up],
  ],tab as unknown as HTMLElement);
  set(true,false);
  assert.equal(doc.activeElement,lower);
  assert.ok(higher.disabled);
  set(false,true);
  assert.equal(doc.activeElement,higher);
  assert.ok(lower.disabled);
  set(false,false);
  assert.equal(doc.activeElement,tab);
  other.focus();
  set(true,false);
  assert.equal(doc.activeElement,other);
});

test('B8 短屏告警、摄像头与猫标签挤在同一角落时均有可见位置', () => {
  const used: NonNullable<ReturnType<typeof placePin>>[] = [];
  for (const [width,height] of [[84,26],[64,44],[64,44],[64,44]]) {
    const p = placePin({ left:-8,top:-4,width,height },used,390,120);
    assert.ok(p && p.left >= 0 && p.top >= 0 && p.left+width <= 390 && p.top+height <= 120);
    assert.ok(used.every(r => r.left >= p.left+width || r.top >= p.top+height || r.left+r.width <= p.left || r.top+r.height <= p.top));
    used.push(p);
  }
});

test('B9 实际落地墙体独立复测全屋与八条单房路线，含回充和拐角', () => {
  assert.ok(routeClearance([2.59,1.51],[1.9,-.23]) < ROBOT_RADIUS);
  for (const id of [undefined,...dryRooms]) {
    const points = route(id);
    assert.ok(points.length > 4);
    // Sample against rendered wall boxes, independently of the planner.
    for (let i=1;i<points.length;i++) {
      const [a,b] = points[i-1], [x,z] = points[i];
      for (let j=0;j<=40;j++) {
        const distance = nearestWall({ x:a+(x-a)*j/40,z:b+(z-b)*j/40,w:1e-6,d:1e-6,rotY:0 },walls).distance;
        assert.ok(distance > ROBOT_RADIUS+.019, String(id)+' '+i+' '+distance);
      }
    }
  }
});

test('B9 书房清扫中途回充沿安全段返航，最终入座', () => {
  const home = emptyHome('demo'), demo = new Demo(home,0);
  const dock = home.vacuum.point;
  demo.command({ type:'vacuum',action:'start',room:'study' });
  let turned = false;
  for (let i=1;i<=800 && home.vacuum.status !== 'docked';i++) {
    const prior = home.vacuum.point!;
    if (!turned && prior[0] < 2.7 && prior[1] > 1.25) {
      demo.command({ type:'vacuum',action:'return_to_base' });
      turned = true;
    }
    demo.tick(.1,i*100);
    assert.ok(routeClearance(prior,home.vacuum.point!) > ROBOT_RADIUS);
  }
  assert.ok(turned);
  assert.deepEqual(home.vacuum.point,dock);
});

test('高精度贴墙方案分享无损，穿墙版本仍被接收端拒绝', () => {
  const sofa = { ...plan.items.find(item => item.id === 'f_sofa_1')!, x:4.14651, w:1.7989 };
  const check = (raw: unknown) => validatePlan(raw, layoutCatalog, new Set(rooms.keys()),
    item => fitsRoom(item, rooms.get(item.roomId)!, walls));
  const source = check({ ...plan, items:[sofa] });
  assert.ok(source.ok);
  const restored = check(decodeSharePayload(encodeSharePayload(source.plan)));
  assert.ok(restored.ok);
  assert.deepEqual(restored.plan.items, [sofa]);
  assert.equal(check({ ...plan, items:[{ ...sofa, x:4.147, w:1.799 }] }).ok, false);
});
