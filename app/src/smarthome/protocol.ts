import defaults from '../data/smartHomeDefaults.json';
import { cameras, cats, climateModes, fridgeModes, lightIds, rooms, vacuumStates,
  type HAEntity, type Settings, type Snapshot, type Command, type Place, type Light } from './types';
import { dryRooms, preset } from './simulation';

export const SETTINGS_KEY = 'smart-home.settings.v1';

export function defaultSettings(): Settings {
  const entities: Settings['entities'] = {
    climate: 'climate.living', temperature: 'sensor.living_temperature', humidity: 'sensor.living_humidity',
    'fridge.fresh': 'number.fridge_fresh', 'fridge.frozen': 'number.fridge_frozen',
    'fridge.mode': 'select.fridge_mode', 'fridge.door': 'binary_sensor.fridge_door',
    vacuum: 'vacuum.robot', battery: 'sensor.robot_battery', area: 'sensor.robot_area'
  };
  for (const id of lightIds) entities[id] = id.replace(/\.([^.]+)$/, '_$1');
  for (const id of rooms) entities[`presence.${id}`] = 'binary_sensor.' + id + '_presence';
  for (const id of dryRooms) entities[`clean.${id}`] = 'script.clean_' + id;
  for (const id of cameras) entities[`camera.${id}`] = 'camera.' + id;
  for (const id of cats) entities[`cat.${id}`] = 'sensor.cat_' + id;
  return { source: 'demo', token: '', haUrl: '', jsonUrl: '', streams: {}, entities,
    names: { orange: defaults.cats.orange.name, black: defaults.cats.black.name } };
}

export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
export function validMapping(value: unknown): value is Settings['entities'] {
  if (!record(value) || !Object.keys(value).length) return false;
  const allowed = defaultSettings().entities;
  return Object.entries(value).every(([key, id]) => {
    if (!Object.hasOwn(allowed,key) || typeof id !== 'string' || !/^[a-z_]+\.[a-z0-9_]+$/.test(id)) return false;
    const domain = id.split('.')[0];
    return domain === allowed[key].split('.')[0] || (key.startsWith('light.') && domain === 'switch') ||
      (key.startsWith('cat.') && domain === 'input_select') || (key.startsWith('camera.') && domain === 'binary_sensor');
  });
}

export function readSettings(storage: Pick<Storage,'getItem'>): Settings {
  const base = defaultSettings();
  try {
    const s = JSON.parse(storage.getItem(SETTINGS_KEY) ?? 'null');
    if (!record(s) || !['demo','ha','json','webhook'].includes(String(s.source)) ||
      !validMapping(s.entities) || !record(s.names) || !record(s.streams)) return base;
    for (const key of ['token','haUrl','jsonUrl'] as const) if (typeof s[key] === 'string') base[key] = s[key];
    for (const id of cats) if (typeof s.names[id] === 'string') base.names[id] = s.names[id].slice(0,10);
    for (const id of cameras) if (typeof s.streams[id] === 'string') base.streams[id] = s.streams[id];
    return { ...base, source: s.source as Settings['source'], entities: s.entities };
  } catch { return base; }
}

export function httpUrl(value: string, baseOnly = false): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('请输入完整的 HTTP 或 HTTPS 地址'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash ||
      (baseOnly && url.search)) throw new Error('请检查地址，不要在地址中填写账号或密码');
  if (globalThis.location?.protocol === 'https:' && url.protocol === 'http:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname))
    throw new Error('HTTPS 页面请使用 HTTPS 代理地址');
  return baseOnly ? url.href.replace(/\/+$/, '') : url.href;
}

const within = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
function member<T extends string>(v: unknown, options: readonly T[]): v is T {
  return typeof v === 'string' && options.includes(v as T);
}
const places: Place[] = [...rooms, 'tower'];

export const limits = {
  target: [16,30], fresh: [2,8], frozen: [-24,-14], kelvin: [2700,6500], brightness: [0,100],
} as const;
export function bounded(n: number, min: number, max: number) {
  if (!Number.isFinite(n)) throw new Error('控制值必须是有限数字');
  return Math.max(min, Math.min(max,n));
}

// Distinguish an explicit HA removal/unavailable signal from a corrupt update.
// Only copy fields actually consumed by the mapper. A single broken attribute
// must not invalidate its siblings or overwrite the last good measurement.
export function checkedEntity(key: string, raw: Record<string,unknown>, previous?: HAEntity): HAEntity | undefined {
  const { entity_id, state, attributes } = raw;
  if (typeof entity_id !== 'string' || typeof state !== 'string' || !state.trim()) return;
  if (state === 'unknown' || state === 'unavailable') return { entity_id, state };
  if (attributes !== undefined && !record(attributes)) return;
  const binary = state === 'on' || state === 'off';
  const numeric: Record<string, [number, number]> = {
    temperature: [-40,70], humidity: [0,100], battery: [0,100], area: [0,10000],
    'fridge.fresh': [-5,15], 'fridge.frozen': [-40,0],
  };
  if (numeric[key]) {
    if (!within(Number(state), ...numeric[key])) return;
  } else if (key === 'climate') {
    if (state !== 'off' && !Object.hasOwn(climateModes,state)) return;
  } else if (key === 'fridge.mode') {
    if (!Object.hasOwn(fridgeModes,state)) return;
  } else if (key === 'vacuum') {
    if (!Object.hasOwn(vacuumStates,state)) return;
  } else if (key.startsWith('cat.')) {
    if (!member(state,places)) return;
  } else if (key.startsWith('camera.')) {
    if (!binary && !['idle','recording','streaming'].includes(state)) return;
  } else if (!binary) return;

  const next = { ...previous?.attributes };
  const a = attributes ?? {};
  const fields: Record<string,[number,number]> = {
    brightness: [0,255], color_temp_kelvin: [1000,12000], color_temp: [84,1000],
    temperature: [5,45], current_temperature: [-40,70], current_humidity: [0,100],
    battery_level: [0,100], cleaned_area: [0,10000],
  };
  for (const [field, range] of Object.entries(fields)) if (within(a[field], ...range)) next[field] = a[field];
  if (within(a.color_temp,84,1000) && !within(a.color_temp_kelvin,1000,12000)) delete next.color_temp_kelvin;
  const p = a.floor_point;
  if (Array.isArray(p) && within(p[0],-6.53,5.17) && within(p[1],-7.96,2.36)) next.floor_point = [p[0],p[1]];
  return { entity_id, state, attributes: next, last_changed: typeof raw.last_changed === 'string' ? raw.last_changed : undefined };
}

// Only admit measured fields. Never spread an untrusted object into the live model.
export function parseSnapshot(raw: unknown): Snapshot {
  const out: Snapshot = {};
  if (!record(raw)) return out;
  for (const id of lightIds) {
    const l = raw[id];
    if (!record(l) || typeof l.on !== 'boolean') continue;
    const light: Light = { on: l.on };
    if (within(l.brightness,0,100)) light.brightness = l.brightness;
    if (within(l.kelvin,1000,12000)) light.kelvin = l.kelvin;
    out[id] = light;
  }
  for (const room of rooms) {
    const value = raw[`presence.${room}`];
    if (typeof value === 'boolean') out[`presence.${room}`] = value;
  }
  for (const id of cameras) {
    const value = raw[`camera.${id}`];
    if (typeof value === 'boolean') out[`camera.${id}`] = value;
  }
  for (const id of cats) {
    const value = raw[`cat.${id}`];
    if (record(value) && member(value.room, places)) out[`cat.${id}`] = {
      room: value.room, lastSeen: within(value.lastSeen,1,Date.now()+60000) ? value.lastSeen : undefined
    };
  }
  const c = raw.climate, f = raw.fridge, v = raw.vacuum;
  if (record(c)) {
    const ac: Snapshot['climate'] = {};
    if (typeof c.on === 'boolean') ac.on = c.on;
    if (member(c.mode, Object.keys(climateModes))) ac.mode = c.mode as typeof ac.mode;
    if (within(c.target,5,45)) ac.target = c.target;
    if (within(c.current,-40,70)) ac.current = c.current;
    if (within(c.humidity,0,100)) ac.humidity = c.humidity;
    if (Object.keys(ac).length) out.climate = ac;
  }
  if (record(f)) {
    const fridge: Snapshot['fridge'] = {};
    if (within(f.fresh,-5,15)) fridge.fresh = f.fresh;
    if (within(f.frozen,-40,0)) fridge.frozen = f.frozen;
    if (member(f.mode, Object.keys(fridgeModes))) fridge.mode = f.mode as typeof fridge.mode;
    if (typeof f.door === 'boolean') fridge.door = f.door;
    if (Object.keys(fridge).length) out.fridge = fridge;
  }
  if (record(v)) {
    const vacuum: Snapshot['vacuum'] = {};
    if (member(v.status, Object.keys(vacuumStates))) vacuum.status = v.status as typeof vacuum.status;
    if (within(v.area,0,10000)) vacuum.area = v.area;
    if (within(v.battery,0,100)) vacuum.battery = v.battery;
    if (Array.isArray(v.point) && within(v.point[0],-6.53,5.17) && within(v.point[1],-7.96,2.36))
      vacuum.point = [v.point[0],v.point[1]];
    if (Object.keys(vacuum).length) out.vacuum = vacuum;
  }
  return out;
}

export function mapHA(entities: Settings['entities'], rows: HAEntity[]): Snapshot {
  const states = new Map(rows.filter(e => e && typeof e.state === 'string' &&
    !['unknown','unavailable'].includes(e.state)).map(e => [e.entity_id, e]));
  const get = (key: string) => states.get(entities[key]);
  const number = (key: string) => {
    const state = get(key)?.state;
    return state?.trim() && Number.isFinite(+state) ? +state : undefined;
  };
  const binary = (key: string) => ({ on: true, off: false } as Record<string,boolean>)[get(key)?.state ?? ''];
  const result: Record<string, unknown> = {};
  for (const key of lightIds) {
    const l = get(key);
    if (!l) continue;
    const a = l.attributes ?? {};
    result[key] = { on: binary(key),
      brightness: within(a.brightness,0,255) ? Math.round(a.brightness * 100 / 255) : undefined,
      kelvin: a.color_temp_kelvin ?? (within(a.color_temp,1,1000) ? Math.round(1e6 / a.color_temp) : undefined) };
  }
  const ac = get('climate'), attrs = ac?.attributes ?? {};
  result.climate = { on: ac ? ac.state !== 'off' : undefined, mode: ac?.state, target: attrs.temperature,
    current: number('temperature') ?? attrs.current_temperature, humidity: number('humidity') ?? attrs.current_humidity };
  result.fridge = { fresh: number('fridge.fresh'), frozen: number('fridge.frozen'),
    mode: get('fridge.mode')?.state, door: binary('fridge.door') };
  const robot = get('vacuum');
  result.vacuum = { status: robot?.state, area: number('area') ?? robot?.attributes?.cleaned_area,
    battery: number('battery') ?? robot?.attributes?.battery_level, point: robot?.attributes?.floor_point };
  for (const room of rooms) result[`presence.${room}`] = binary(`presence.${room}`);
  for (const id of cameras) {
    const key = `camera.${id}`, e = get(key);
    if (e) result[key] = binary(key) ?? ['idle','recording','streaming'].includes(e.state);
  }
  for (const id of cats) {
    const key = `cat.${id}`, e = get(key);
    if (e) result[key] = { room: e.state, lastSeen: Date.parse(e.last_changed ?? '') };
  }
  return parseSnapshot(result);
}

export function serviceCalls(cmd: Command, entities: Settings['entities'], available: Snapshot) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const call = (key: string, service: string, data = {}) => {
    const entity_id = entities[key];
    if (!entity_id) throw new Error('请先配置对应的实体 ID');
    calls.push({ path: '/api/services/' + entity_id.split('.')[0] + '/' + service, body: { entity_id, ...data } });
  };
  const light = (key: string, patch: Partial<Light>) => {
    const adjustable = entities[key]?.startsWith('light.');
    const off = patch.on === false || patch.brightness === 0;
    call(key, off ? 'turn_off' : 'turn_on', adjustable && !off ?
      { brightness_pct: patch.brightness === undefined ? undefined : bounded(patch.brightness, ...limits.brightness),
        color_temp_kelvin: patch.kelvin === undefined ? undefined : bounded(patch.kelvin, ...limits.kelvin) } : {});
  };
  if (cmd.type === 'scene') {
    for (const key of lightIds) if (available[key]) light(key, preset(cmd.scene, key));
  } else if (cmd.type === 'light') light(cmd.id, cmd.patch);
  else if (cmd.type === 'climate') {
    const p = cmd.patch;
    if (p.on !== undefined) call('climate',p.on ? 'turn_on' : 'turn_off');
    if (p.mode) call('climate','set_hvac_mode',{ hvac_mode: p.mode });
    if (p.target !== undefined) call('climate','set_temperature',{ temperature: bounded(p.target, ...limits.target) });
  } else if (cmd.type === 'fridge') {
    const p = cmd.patch;
    if (p.mode) call('fridge.mode','select_option',{ option: p.mode });
    for (const key of ['fresh','frozen'] as const) if (p[key] !== undefined) call('fridge.' + key,'set_value',{ value: bounded(p[key], limits[key][0], limits[key][1]) });
  } else if (cmd.type === 'vacuum') {
    if (cmd.room) call('clean.' + cmd.room,'turn_on');
    else call('vacuum', cmd.action);
  }
  if (!calls.length) throw new Error('暂无可控制的映射实体');
  return calls;
}
