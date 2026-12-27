import test from 'node:test';
import assert from 'node:assert/strict';
import { Adapter, testConnection } from '../../src/smarthome/adapter';
import { defaultSettings, httpUrl, mapHA, parseSnapshot, readSettings, serviceCalls, SETTINGS_KEY, validMapping } from '../../src/smarthome/protocol';
import { accrue, Demo, dryRooms, emptyHome, localMidnight, route } from '../../src/smarthome/simulation';
import { lightColor } from '../../src/smarthome/sceneSmartLayer';
import { lightIds, type HAEntity } from '../../src/smarthome/types';
import { encodeSharePayload } from '../../src/data/planSchema';
import plan from '../../src/data/default-layout.json';

const key = 'light.living.main';
const { entities } = defaultSettings();
const entry = (id: string, state: string, attributes = {}): HAEntity => ({ entity_id: entities[id], state, attributes });

test('本地模拟覆盖 10 个房间与三种光源，情景与单灯独立可控', async () => {
  const adapter = new Adapter();
  const s = adapter.state;
  assert.equal(s.status,'demo');
  assert.equal(Object.keys(s.presence).length,10);
  assert.equal(Object.keys(s.lights).length,30);
  for (const scene of ['回家','观影','晚安','全关'] as const) {
    await adapter.command({ type:'scene', scene });
    assert.equal(lightIds.filter(id => s.lights[id]?.on).length,{'回家':4,'观影':2,'晚安':2,'全关':0}[scene]);
  }
  await adapter.command({ type:'light', id:key, patch:{ on:true, brightness:51, kelvin:2700 } });
  assert.deepEqual(s.lights[key],{ on:true, brightness:51, kelvin:2700 });
  assert.equal(s.lights['light.living.strip']?.on,false);
  assert.ok(lightColor(2700).r > lightColor(6500).r && lightColor(2700).b < lightColor(6500).b);
});

test('HA 快照映射亮度、色温、独立温湿度、冰箱、扫地机、摄像头和猫位',() => {
  const data = mapHA(entities,[
    entry(key,'on',{ brightness:128, color_temp_kelvin:3500 }),
    entry('light.living.strip','on',{ color_temp:250 }),entry('climate','heat',{ temperature:23, current_temperature:20 }),
    entry('humidity','45'),entry('fridge.fresh','4'),entry('fridge.frozen','-18'),entry('fridge.door','on'),
    entry('fridge.mode','eco'),entry('vacuum','cleaning',{ battery_level:76, floor_point:[1,-3] }),
    entry('area','13.5'),entry('camera.living','idle'),entry('camera.nest','unavailable'),entry('presence.living','off'),
    entry('cat.orange','tower'),entry('cat.black','unknown')
  ]);
  assert.deepEqual(data[key],{ on:true, brightness:50, kelvin:3500 });
  assert.equal(data['light.living.strip']?.kelvin,4000);
  assert.deepEqual(data.climate,{ on:true, mode:'heat', target:23, current:20, humidity:45 });
  assert.deepEqual(data.fridge,{ fresh:4, frozen:-18, door:true, mode:'eco' });
  assert.deepEqual(data.vacuum,{ status:'cleaning', battery:76, area:13.5, point:[1,-3] });
  assert.equal(data['camera.living'],true);
  assert.equal(data['camera.nest'],undefined);
  assert.equal(data['presence.living'],false);
  assert.equal(data['cat.orange']?.room,'tower');
  assert.equal(data['cat.black'],undefined);
});

test('HA 只向映射的服务下发动作，选房不会变成全屋指令',() => {
  const available = { [key]:{ on:false } };
  assert.ok(validMapping(entities));
  assert.ok(!validMapping({ [key]:'script.wrong' }));
  assert.ok(!validMapping({ [key]:'light.some/other' }));
  const [call] = serviceCalls({ type:'light',id:key,patch:{ on:true,brightness:48,kelvin:4200 } },entities,available);
  assert.equal(call.path,'/api/services/light/turn_on');
  assert.deepEqual(call.body,{ entity_id:entities[key],brightness_pct:48,color_temp_kelvin:4200 });
  assert.equal(serviceCalls({ type:'scene',scene:'全关' },entities,available).length,1);
  assert.equal(serviceCalls({ type:'climate',patch:{ mode:'dry' } },entities,available)[0].path,'/api/services/climate/set_hvac_mode');
  assert.equal(serviceCalls({ type:'fridge',patch:{ frozen:-21 } },entities,available)[0].body.value,-21);
  assert.equal(serviceCalls({ type:'vacuum',action:'start',room:'study' },entities,available)[0].path,'/api/services/script/turn_on');
  assert.throws(() => serviceCalls({ type:'vacuum',action:'start',room:'study' },{},available));
});

test('扫地机出发、暂停、继续、循原路回充和单房间完工',() => {
  const s = emptyHome('demo'), demo = new Demo(s,0);
  const v = s.vacuum, dock = v.point;
  demo.command({ type:'vacuum',action:'start' });
  demo.tick(1,1000);
  assert.notDeepEqual(v.point,dock);
  assert.ok(v.area! > 0 && v.battery! < 96);
  demo.command({ type:'vacuum',action:'pause' });
  const paused = structuredClone(v);
  demo.tick(1,2000);
  assert.deepEqual(v,paused);
  demo.command({ type:'vacuum',action:'start' });
  for (let i=3;i<10;i++) demo.tick(1,i*1000);
  assert.ok(v.trail.length > 1);
  demo.command({ type:'vacuum',action:'return_to_base' });
  const area = v.area;
  for (let i=10;i<22;i++) demo.tick(1,i*1000);
  assert.deepEqual(v.point,dock);
  assert.equal(v.status,'docked');
  assert.equal(v.area,area);
  assert.ok(dryRooms.every(room => route(room).length < route().length));
  demo.command({ type:'vacuum',action:'start',room:'master_bedroom' });
  for (let i=22;i<85;i++) demo.tick(1,i*1000);
  assert.equal(v.status,'docked');
  assert.ok(v.trail.some(([,z]) => z < -6));
});

test('双猫走动、暂停、当日累计与跨午夜清零',() => {
  const s = emptyHome('demo');
  const day = localMidnight(Date.now()), demo = new Demo(s,day);
  for (let i=1;i<=25;i++) {
    accrue(s,day+(i-1)*1000,day+i*1000);
    demo.tick(1,day+i*1000);
  }
  for (const cat of Object.values(s.cats)) {
    assert.ok(Object.keys(cat.dwell).length >= 2);
    assert.equal(Object.values(cat.dwell).reduce((a,b) => a+b,0),25000);
    assert.ok(cat.lastSeen! > day);
  }
  demo.command({ type:'walk' });
  const before = structuredClone(s.cats);
  demo.tick(1,day+26000);
  assert.deepEqual(s.cats,before);
  accrue(s,day-3000,day+7000);
  assert.deepEqual(s.cats.orange.dwell,{ [s.cats.orange.room!]:7000 });
  s.status = 'error';
  accrue(s,day+7000,day+11000);
  assert.equal(Object.values(s.cats.black.dwell)[0],7000);
});

test('真实 Webhook 无演示残留，拒绝坏字段，断更后离线，可切回模拟', async () => {
  const a = new Adapter();
  assert.equal(a.inject({ 'presence.living':true }),false);
  await a.connect({ ...defaultSettings(),source:'webhook' });
  assert.equal(a.state.status,'pending');
  assert.deepEqual(a.state.lights,{});
  assert.equal(a.state.cats.orange.room,undefined);
  assert.equal(a.inject({ 'cat.black':{ room:'invalid' },climate:{ humidity:500 },vacuum:{ point:[999,2] } }),false);
  assert.equal(a.inject({ 'cat.black':{ room:'study' },'presence.living':false }),true);
  assert.equal(a.state.status,'live');
  assert.equal(a.state.cats.black.room,'study');
  assert.deepEqual(parseSnapshot({ [key]:{ on:true,brightness:NaN,privateText:'omit' } }),{ [key]:{ on:true } });
  a.tick(Date.now()+61000);
  assert.equal(a.state.status,'error');
  await a.connect(defaultSettings());
  assert.equal(a.state.status,'demo');
  assert.equal(a.state.cats.orange.room,'living');
});

test('地址与凭据仅在独立设置键，JSON 请求无 HA 认证，软装分享不含接入配置',async t => {
  const settings = defaultSettings();
  settings.source = 'json';
  settings.token = crypto.randomUUID();
  settings.jsonUrl = new URL('/snapshot','https://fixture.invalid').href;
  const saved = readSettings({ getItem(k) { assert.equal(k,SETTINGS_KEY);return JSON.stringify(settings); } });
  assert.equal(saved.token,settings.token);
  assert.throws(() => httpUrl('data:text/plain,wrong'));
  const adapter = new Adapter();
  t.after(() => adapter.dispose());
  t.mock.method(globalThis,'fetch',async (_url:string,init: RequestInit) => {
    assert.ok(!new Headers(init.headers).has('Authorization'));
    return Response.json({ 'presence.study':true,token:settings.token });
  });
  await adapter.connect(saved);
  assert.equal(adapter.state.status,'live');
  const payload = Buffer.from(encodeSharePayload(plan),'base64url').toString() + JSON.stringify(adapter.state);
  for (const value of [settings.token,settings.jsonUrl]) assert.ok(!payload.includes(value));
});

test('未配置、无匹配实体、网络异常和迟到的响应均不能制造连接成功',async t => {
  const a = new Adapter();
  t.after(() => a.dispose());
  const cfg = defaultSettings();
  cfg.source = 'ha';
  await a.connect(cfg);
  assert.equal(a.state.status,'error');
  cfg.haUrl = 'https://fixture.invalid';
  cfg.token = crypto.randomUUID();
  const signal = new AbortController().signal;
  const mock = t.mock.method(globalThis,'fetch',async () => Response.json([]));
  assert.match(await testConnection(cfg,signal),/未匹配/);
  mock.mock.mockImplementation(async () => { throw new TypeError(cfg.token); });
  await a.connect(cfg);
  assert.equal(a.state.status,'error');
  assert.ok(!JSON.stringify(a.state).includes(cfg.token));
  let resolve!: (response:Response) => void;
  mock.mock.mockImplementation(() => new Promise<Response>(done => { resolve = done; }));
  const task = a.connect(cfg);
  await a.connect(defaultSettings());
  resolve(Response.json([entry(key,'off')]));
  await task;
  assert.equal(a.state.status,'demo');
  assert.equal(a.state.lights[key]?.on,true);
});

test('HA 订阅经认证与确认后才成为实时状态，删除实体后清空该读数', async t => {
  const adapter = new Adapter();
  const token = crypto.randomUUID();
  const config = { ...defaultSettings(),source:'ha' as const,haUrl:'https://fixture.invalid',token };
  const previous = globalThis.WebSocket;
  let socket!: Socket;
  class Socket {
    static OPEN = 1;
    readyState = 1;
    sent: Record<string,unknown>[] = [];
    onmessage?: (e: { data:string }) => void;
    onclose?: () => void;
    constructor() { socket = this; }
    send(text: string) { this.sent.push(JSON.parse(text)); }
    close() { this.onclose?.(); }
    receive(data:object) { this.onmessage?.({ data:JSON.stringify(data) }); }
  }
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  t.after(() => { adapter.dispose();globalThis.WebSocket = previous; });
  t.mock.method(globalThis,'fetch',async () => Response.json([entry(key,'on',{ brightness:51 }),entry('presence.study','on')]));
  await adapter.connect(config);
  assert.match(adapter.state.detail,/REST/);
  socket.receive({ type:'auth_required' });
  assert.ok(socket.sent[0].access_token === token);
  socket.receive({ type:'auth_ok' });
  assert.equal(socket.sent[1].event_type,'state_changed');
  socket.receive({ type:'result',id:1,success:true });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(adapter.state.detail,/实时/);
  const change = (row: HAEntity | null) => socket.receive({ type:'event',id:1,event:{
    event_type:'state_changed',data:{ entity_id:entities[key],new_state:row }
  } });
  change(entry(key,'on',{ brightness:204 }));
  assert.equal(adapter.state.lights[key]?.brightness,80);
  change(null);
  assert.equal(adapter.state.lights[key],undefined);
  assert.equal(adapter.state.presence.study,true);
  socket.close();
  assert.match(adapter.state.detail,/REST/);
});

test('同一数据源重开保留当天时长，断流最多计 60 秒，切换数据源不混算',async t => {
  const noon = new Date(2026,0,1,12).getTime();
  t.mock.method(Date,'now',() => noon);
  const adapter = new Adapter();
  const config = { ...defaultSettings(),source:'webhook' as const };
  await adapter.connect(config);
  adapter.inject({ 'cat.orange':{ room:'living' } });
  adapter.tick(Date.now()+90000);
  const duration = adapter.state.cats.orange.dwell.living!;
  assert.equal(duration,60000);
  await adapter.connect(config);
  assert.equal(adapter.state.cats.orange.dwell.living,duration);
  assert.equal(adapter.state.cats.orange.room,undefined);
  await adapter.connect(defaultSettings());
  assert.deepEqual(adapter.state.cats.orange.dwell,{});
});
