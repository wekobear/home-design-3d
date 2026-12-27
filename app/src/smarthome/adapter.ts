import { accrue, Demo, emptyHome, localMidnight } from './simulation';
import { defaultSettings, httpUrl, checkedEntity, mapHA, parseSnapshot, record, serviceCalls, validMapping } from './protocol';
import { cameras, cats, center, lightIds, rooms, type Command, type HAEntity, type Settings, type SettingsCommit,
  type SmartHomeAdapter, type Snapshot } from './types';

class ConnectionError extends Error {}
const explain = (e: unknown) => e instanceof ConnectionError ? e.message : '连接失败，请检查地址、网络、代理和跨域设置';

async function request(config: Settings, signal: AbortSignal, service?: ReturnType<typeof serviceCalls>[number]) {
  const ha = config.source === 'ha';
  let url: string;
  try { url = ha ? httpUrl(config.haUrl, true) + (service?.path ?? '/api/states') : httpUrl(config.jsonUrl); }
  catch (error) { throw new ConnectionError((error as Error).message); }
  if (ha && !config.token.trim()) throw new ConnectionError('请填写 Home Assistant Token');
  if (ha && !validMapping(config.entities)) throw new ConnectionError('请检查实体映射');
  if (globalThis.navigator?.onLine === false) throw new ConnectionError('当前网络已离线');
  const timeout = AbortSignal.timeout(8000);
  const res = await fetch(url, {
    method: service ? 'POST' : 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([timeout,signal]),
    headers: ha ? { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' } : {},
    body: service ? JSON.stringify(service.body) : undefined
  });
  if (!res.ok) throw new ConnectionError([401,403].includes(res.status) ? '认证失败，请检查访问权限和 Token' :
    `请求失败（HTTP ${res.status}），请检查地址、实体或服务支持`);
  if (service) return;
  try { return await res.json() as unknown; }
  catch { throw new ConnectionError('响应不是有效 JSON，请检查接口路径'); }
}

function decode(settings: Settings, raw: unknown, previous?: Map<string, HAEntity>) {
  if (settings.source !== 'ha') return { data: parseSnapshot(raw), rows: [] };
  if (!Array.isArray(raw)) throw new ConnectionError('未收到 HA 实体列表，请检查地址');
  const keys = new Map(Object.entries(settings.entities).map(([key, id]) => [id, key]));
  const rows: HAEntity[] = [];
  for (const row of raw) {
    if (!record(row) || typeof row.entity_id !== 'string') continue;
    const key = keys.get(row.entity_id);
    if (!key) continue;
    const before = previous?.get(row.entity_id);
    const next = checkedEntity(key, row, before) ?? before;
    if (next) rows.push(next);
  }
  return { data: mapHA(settings.entities, rows), rows };
}

export async function testConnection(settings: Settings, signal: AbortSignal) {
  if (settings.source === 'demo') return '本地演示模拟，无需网络';
  if (settings.source === 'webhook') return '等待本页收到有效事件后才会显示已接入';
  try {
    const { data } = decode(settings, await request(settings,signal));
    const count = Object.keys(data).length;
    return count ? `读取成功，匹配 ${count} 组状态` : '未匹配到有效状态，请检查数据格式和实体 ID';
  } catch (e) { return explain(e); }
}

export class Adapter implements SmartHomeAdapter {
  settings = defaultSettings();
  state = emptyHome('demo');
  private demo?: Demo;
  private clock = Date.now();
  private controller = new AbortController();
  private socket?: WebSocket;
  private poll?: ReturnType<typeof setTimeout>;
  private latest = new Map<string,HAEntity>();
  private subscribed = false;
  private received = 0;
  private requestId = 0;
  private revision = 0;
  private attempt = 0;

  constructor(private changed: () => void = () => {}) {
    this.demo = new Demo(this.state, this.clock);
  }

  dispose() {
    this.attempt++;
    this.controller.abort();
    clearTimeout(this.poll);
    this.socket?.close();
    this.socket = undefined;
    this.latest.clear();
    this.subscribed = false;
    this.received = 0;
  }

  resumeDemo() {
    const now = Date.now();
    if (localMidnight(now) !== localMidnight(this.clock)) {
      for (const id of cats) this.state.cats[id].dwell = {};
    }
    this.clock = now;
  }

  async connect(settings: Settings, commit?: SettingsCommit) {
    // Probe without disturbing the running source. The exact response that
    // passed validation becomes the first reading, without a second GET.
    const attempt = ++this.attempt;
    let initial: ReturnType<typeof decode> | undefined;
    if (commit || (this.state.status === 'live' && !this.controller.signal.aborted)) {
      if (settings.source === 'json' || settings.source === 'ha') {
        try {
          initial = decode(settings, await request(settings, commit?.signal ?? this.controller.signal));
          if (!Object.keys(initial.data).length) throw new ConnectionError('未匹配到有效状态，请检查接口或实体映射');
        } catch (error) {
          if (commit?.signal.aborted || attempt !== this.attempt) return;
          throw new Error(explain(error));
        }
      }
      if (attempt !== this.attempt || commit?.signal.aborted || (commit && !commit.save())) return;
    }
    const sameSource = this.settings.source === settings.source &&
      this.settings.haUrl === settings.haUrl && this.settings.jsonUrl === settings.jsonUrl &&
      JSON.stringify(this.settings.entities) === JSON.stringify(settings.entities);
    const previous = this.state.cats;
    const sameDay = localMidnight(this.clock) === localMidnight(Date.now());
    this.dispose();
    this.controller = new AbortController();
    this.settings = structuredClone(settings);
    this.state = emptyHome(settings.source);
    this.clock = Date.now();
    this.demo = settings.source === 'demo' ? new Demo(this.state,this.clock) : undefined;
    if (sameSource && sameDay && !this.demo) {
      for (const id of cats) this.state.cats[id].dwell = previous[id].dwell;
    }
    if (settings.source === 'webhook') this.state.detail = '等待数据';
    if (initial) {
      this.latest = new Map(initial.rows.map(row => [row.entity_id, row]));
      this.apply(initial.data);
      if (settings.source === 'ha') this.subscribe(this.controller.signal);
      this.poll = setTimeout(() => void this.refresh(), 5000);
    } else {
      this.changed();
      if (!this.demo && settings.source !== 'webhook') await this.refresh();
    }
  }

  tick(now: number) {
    if (now <= this.clock) return;
    const elapsed = now - this.clock;
    const until = this.state.source === 'webhook' && this.received ? Math.min(now,this.received + 60000) : now;
    accrue(this.state, this.clock, until);
    this.clock = now;
    // Background tabs must not teleport the models through several rooms.
    this.demo?.tick(Math.min(elapsed / 1000, 1), now);
    if (this.state.source === 'webhook' && this.received && now - this.received > 60000) {
      this.received = 0;
      this.fail('超过 60 秒没有收到数据');
    }
  }

  private fail(detail: string) {
    this.state.status = 'error';
    this.state.detail = detail;
    this.changed();
  }

  inject(raw: unknown) {
    if (this.state.source !== 'webhook' || this.controller.signal.aborted) return false;
    const data = parseSnapshot(raw);
    if (!Object.keys(data).length) return false;
    this.apply(data);
    return true;
  }

  // A snapshot replaces all measured fields, so disappearance or unavailable
  // never leaves demo values or stale readings masquerading as live devices.
  private apply(data: Snapshot) {
    const s = this.state;
    const now = Date.now();
    this.tick(now);
    if (!Object.keys(data).length) {
      this.fail('没有可用状态，请检查实体映射或数据格式');
      return;
    }
    this.received = now;
    s.lastReadAt = now;
    s.status = 'live';
    s.detail = s.source === 'ha' ? (this.subscribed ? 'HA · 实时' : 'HA · REST 轮询') :
      s.source === 'json' ? 'JSON · 只读' : 'Webhook · 只读';
    s.lights = {};
    for (const key of lightIds) if (data[key]) s.lights[key] = data[key];
    s.climate = data.climate ?? {};
    s.fridge = data.fridge ?? {};
    const before = s.vacuum;
    const v = data.vacuum;
    const trail = v?.point && before.point && v.status === 'cleaning' && before.status === 'cleaning'
      ? before.trail.slice(-511) : [];
    if (v?.point && v.status === 'cleaning' && (trail.length === 0 ||
      trail.at(-1)![0] !== v.point[0] || trail.at(-1)![1] !== v.point[1])) trail.push(v.point);
    s.vacuum = { ...v, trail };
    for (const room of rooms) s.presence[room] = data[`presence.${room}`];
    for (const id of cameras) s.cameras[id] = data[`camera.${id}`];
    for (const id of cats) {
      const loc = data[`cat.${id}`], cat = s.cats[id];
      cat.lastSeen = loc ? loc.lastSeen ?? (loc.room === cat.room ? cat.lastSeen : now) : undefined;
      cat.room = loc?.room;
      cat.point = loc && center(loc.room);
    }
    this.changed();
  }

  private async refresh() {
    const signal = this.controller.signal;
    const id = ++this.requestId, version = this.revision;
    clearTimeout(this.poll);
    try {
      const raw = await request(this.settings,signal);
      if (signal.aborted || id !== this.requestId || version !== this.revision) return;
      const { data, rows } = decode(this.settings,raw,this.latest);
      if (!Object.keys(data).length) throw new ConnectionError('没有可用状态，请检查实体映射或数据格式');
      this.latest = new Map(rows.map(row => [row.entity_id,row]));
      this.apply(data);
      if (this.settings.source === 'ha' && !this.socket) this.subscribe(signal);
    } catch (e) {
      if (!signal.aborted && id === this.requestId && version === this.revision) this.fail(explain(e));
    } finally {
      if (!signal.aborted && id === this.requestId)
        this.poll = setTimeout(() => void this.refresh(), this.subscribed ? 30000 : 5000);
    }
  }

  private subscribe(signal: AbortSignal) {
    const { haUrl, token, entities } = this.settings;
    const ids = new Set(Object.values(entities));
    let ws: WebSocket;
    try { ws = new WebSocket(httpUrl(haUrl,true).replace(/^http/,'ws') + '/api/websocket'); }
    catch { return; } // REST polling remains active.
    this.socket = ws;
    const timeout = setTimeout(() => { if (!signal.aborted && !this.subscribed) ws.close(); },8000);
    ws.onclose = () => {
      clearTimeout(timeout);
      if (signal.aborted) return;
      this.socket = undefined;
      this.subscribed = false;
      if (this.state.status === 'live') {
        this.state.detail = 'HA · REST 轮询';
        this.changed();
      }
      clearTimeout(this.poll);
      this.poll = setTimeout(() => void this.refresh(),5000);
    };
    ws.onmessage = event => {
      if (signal.aborted || ws.readyState !== WebSocket.OPEN) return;
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (!record(msg)) return;
      if (msg.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
      if (msg.type === 'auth_invalid') {
        this.fail('WebSocket 认证失败，请检查 Token');
        ws.close();
      }
      if (msg.type === 'auth_ok') ws.send(JSON.stringify({ id: 1, type: 'subscribe_events', event_type: 'state_changed' }));
      if (msg.type === 'result' && msg.id === 1) {
        if (!msg.success) { ws.close(); return; }
        this.subscribed = true;
        clearTimeout(timeout);
        void this.refresh(); // Close the gap between the initial GET and subscription.
      }
      if (msg.type !== 'event' || !this.subscribed || !record(msg.event) || !record(msg.event.data)) return;
      if (msg.event.event_type !== undefined && msg.event.event_type !== 'state_changed') return;
      const { entity_id, new_state } = msg.event.data;
      if (typeof entity_id !== 'string' || !ids.has(entity_id)) return;
      if (new_state === null) this.latest.delete(entity_id);
      else {
        const key = Object.keys(entities).find(k => entities[k] === entity_id);
        if (!key || !record(new_state) || new_state.entity_id !== entity_id) return;
        const next = checkedEntity(key, new_state, this.latest.get(entity_id));
        if (!next) return;
        this.latest.set(entity_id, next);
      }
      this.revision++;
      this.apply(mapHA(entities,[...this.latest.values()]));
    };
  }

  async command(cmd: Command) {
    if (this.demo) {
      this.demo.command(cmd);
      this.changed();
      return;
    }
    if (this.state.source !== 'ha' || this.state.status !== 'live') return;
    const signal = this.controller.signal;
    this.state.error = '';
    try {
      const calls = serviceCalls(cmd, this.settings.entities, this.state.lights);
      await Promise.all(calls.map(call => request(this.settings,signal,call)));
    } catch (e) {
      if (signal.aborted) return;
      this.state.error = e instanceof ConnectionError ? e.message : '控制失败，请检查网络、映射和设备支持的服务';
      this.changed();
    }
    if (!signal.aborted) await this.refresh();
  }
}
