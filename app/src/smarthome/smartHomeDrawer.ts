import { button, el, select } from '../ui/dom';
import { reveal, updateButtonGroup } from '../ui/focus';
import { icon } from '../ui/icons';
import defaults from '../data/smartHomeDefaults.json';
import { showPreview, showSettings } from './dialogs';
import { bounded, limits } from './protocol';
import { dryRooms } from './simulation';
import { cameras, cats, channels, climateModes, fridgeModes, rooms, roomName, scenes, vacuumStates,
  type Channel, type Command, type LightId, type Place, type Room, type SmartHomeAdapter, type Tab, type View } from './types';

const sections: Record<Tab, [string,string]> = {
  lights: ['灯光','M9 17h6m-5 4h4m-5-7c0-2-4-2-4-6a7 6 0 1 1 14 0c0 4-4 4-4 6Z'],
  appliances: ['家电','M3 4h18v10H3ZM6 10h12M8 17q0 3-3 3m7-3v4m4-4q0 3 3 3'],
  robot: ['扫地机','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M14 9a2 2 0 1 1-4 0 2 2 0 1 1 4 0M6 15q6 4 12 0'],
  security: ['安防','M3 8h11v10H3ZM14 11l6-3v10l-6-3M6 5h5'],
  cats: ['猫咪在哪','M3 11V3l6 4h6l6-4v10c0 10-18 10-18 0ZM8 12v1m8-1v1m-5 3h2']
};
const row = (...children: Node[]) => el('div','sh-row',undefined,children);
const card = (...children: Node[]) => el('section','sh-card',undefined,children);
const title = (text: string) => el('h3','',text);
const sub = (text = '') => el('p','sh-muted',text);
const value = (n?: number, unit = '', fixed = 0) => n == null ? '—' : n.toFixed(fixed) + unit;
const selectRoom = (list: Room[]) => select('sh-room',list.map(id => [id,roomName(id)]));
const duration = (ms: number) => ms < 60000 ? Math.floor(ms/1000)+' 秒' : ms < 3600000 ? Math.floor(ms/60000)+' 分' :
  Math.floor(ms/3600000)+' 时 '+Math.floor(ms/60000%60)+' 分';
const label = <E extends HTMLElement>(node: E, text: string) => { node.setAttribute('aria-label',text); return node; };

export function smartHomeDrawer(adapter: SmartHomeAdapter, view: View, onClose: () => void, onSection: () => void) {
  const root = el('section','sh-ui sh-drawer');
  root.id = 'smart-home';
  root.setAttribute('aria-label','全屋智能与猫咪追踪');
  const badge = el('span','sh-badge');
  const close = label(button('×','sh-close',onClose),'关闭全屋智能');
  const head = el('header','sh-row sh-head',undefined,[el('h2','','全屋智能'),badge,
    button('接入设置','sh-link',() => showSettings(adapter)),close]);
  const errors = el('p','sh-alert');
  errors.setAttribute('role','status');
  const tabs = el('div','sh-tabs');
  const body = el('div','sh-body');
  root.append(head,errors,tabs,body);

  const watches: (() => void)[] = [];
  const watch = (fn: () => void) => watches.push(fn);
  const send = (cmd: Command) => void adapter.command(cmd);
  const demo = () => adapter.state.source === 'demo';
  const writable = () => demo() || (adapter.state.source === 'ha' && adapter.state.status === 'live');
  const measured = () => demo() || adapter.state.status === 'live';
  function text<E extends HTMLElement>(node: E, get: () => string) {
    watch(() => {
      const next = get();
      if (node.textContent !== next) node.textContent = next;
    });
    return node;
  }
  function switcher(name: string, get: () => boolean | undefined, change: (on: boolean) => void) {
    const btn = label(button('','sh-switch',() => change(!get())),name);
    btn.setAttribute('role','switch');
    watch(() => {
      const on = get();
      btn.disabled = !writable() || on === undefined;
      btn.toggleAttribute('data-unknown', on === undefined);
      btn.setAttribute('aria-label', on === undefined ? name + ' · 状态未知' : name);
      btn.setAttribute('aria-checked',String(!!on));
    });
    return btn;
  }
  function choices<K extends string>(options: Record<K,string>, get: () => K | undefined,
    set: (k: K) => void, enabled: () => boolean) {
    return el('div','sh-choices',undefined,(Object.keys(options) as K[]).map(key => {
      const btn = button(options[key],'',() => set(key));
      watch(() => {
        btn.setAttribute('aria-pressed',String(key === get()));
        btn.disabled = !enabled();
      });
      return btn;
    }));
  }
  function stepper(name: string, get: () => number | undefined, min: number, max: number, set: (next: number) => void) {
    const minus = label(button('−','sh-soft',() => set(bounded(get()!-1,min,max))),name+'降低');
    const plus = label(button('+','sh-soft',() => set(bounded(get()!+1,min,max))),name+'升高');
    watch(() => {
      const n = get();
      const ready = writable() && n != null;
      updateButtonGroup([[minus, ready && n > min], [plus, ready && n < max]],
        tabs.querySelector('[aria-pressed=true]'));
    });
    const node = row(el('span','',name),minus,text(el('strong'),() => get() == null ? '—' : get() + '°C'),plus);
    node.classList.add('sh-step');
    return node;
  }

  function lights() {
    const buttons = scenes.map((scene,i) => {
      const btn = button(scene,'',() => send({ type: 'scene', scene }));
      btn.prepend(icon(['home','living','master_bedroom','close'][i]));
      watch(() => { btn.disabled = !writable() || !Object.keys(adapter.state.lights).length; });
      return btn;
    });
    const select = label(selectRoom(rooms),'照明房间');
    select.value = view.room;
    watch(() => { select.value = view.room; });
    const visit = (room: Room) => {
      document.querySelector<HTMLButtonElement>(`#room-nav [data-room="${room}"]`)?.click();
    };
    select.onchange = () => { visit(select.value as Room); reveal(select); };
    const key = (): LightId => `light.${view.room}.${view.channel}`;
    const get = () => adapter.state.lights[key()];
    const power = switcher('灯光开关',() => get()?.on,on =>
      send({ type:'light', id:key(), patch: on && get()?.brightness === 0 ? { on, brightness: 70 } : { on } }));
    const state = text(sub(),() => !get() ? '状态未知' : get()!.on ? '已开启' : '已关闭');
    const modes = choices(channels,() => view.channel,(k: Channel) => { view.channel = k; update(); },() => true);
    function slider(name: string, prop: 'brightness'|'kelvin', min: number, max: number, step: number, suffix: string) {
      const output = el('strong');
      const input = label(el('input','sh-slider sh-' + prop),name);
      Object.assign(input,{ type:'range', min, max, step });
      let editing = false;
      const submit = () => {
        const n = bounded(input.valueAsNumber,min,max);
        input.value = String(n);
        // Simulated lights remember zero after dimming. A colour adjustment
        // turns them back on at the same default as the power switch.
        const restore = demo() && prop === 'kelvin' && get()?.brightness === 0;
        send({ type:'light', id:key(), patch: restore ? { kelvin:n, on:true, brightness:70 } : { [prop]: n, on: n > 0 } });
      };
      const paint = () => {
        input.style.setProperty('--fill',(input.valueAsNumber-Number(input.min))*100/(Number(input.max)-Number(input.min))+'%');
        output.textContent = input.value + suffix;
        input.setAttribute('aria-valuetext', output.textContent);
      };
      input.oninput = () => { editing = true; paint(); if (demo()) submit(); };
      input.onchange = () => { editing = false; if (!demo()) submit(); };
      input.onblur = input.onpointercancel = () => { editing = false; };
      watch(() => {
        input.disabled = !writable() || !get() || (!demo() && adapter.settings.entities[key()]?.startsWith('switch.'));
        if (input.disabled) editing = false;
        if (editing) return;
        const n = get()?.[prop];
        // A real reading can exceed the app's control range. Show that reading
        // exactly, while keeping user commands inside the supported limits.
        input.min = String(Math.min(min,n ?? min));
        input.max = String(Math.max(max,n ?? max));
        input.step = String(n != null && (n-min) % step !== 0 ? 'any' : step);
        input.value = String(n ?? min);
        paint();
        output.textContent = value(n,suffix);
        input.setAttribute('aria-valuetext', n == null ? '未知' : output.textContent);
      });
      return el('div','sh-range',undefined,[row(el('span','',name),output),input]);
    }
    const count = text(sub(),() => {
      const readings = Object.values(adapter.state.lights);
      if (!readings.length) return '暂无灯光读数';
      const lit = readings.filter(l => l?.on).length;
      return demo() ? lit + ' 盏开启' : `已知 ${readings.length} 盏 · ${lit} 盏开启`;
    });
    const grid = el('div','sh-grid');
    for (const room of rooms) {
      const n = el('span');
      const btn = button('','',() => {
        view.channel = 'main';
        visit(room);
        reveal(select);
      });
      btn.append(icon(room),el('span','',roomName(room)),n);
      watch(() => {
        const items = (Object.keys(channels) as Channel[]).map(c => adapter.state.lights[`light.${room}.${c}`]);
        const num = items.filter(l => l?.on).length;
        const known = items.filter(Boolean).length;
        n.textContent = num ? num + ' 盏' : known === items.length ? '关' : known ? '0 / ' + known + ' 开' : '—';
        btn.classList.toggle('lit',!!num);
      });
      grid.append(btn);
    }
    body.append(el('div','sh-presets',undefined,buttons),
      card(row(select,state,power),modes,slider('亮度','brightness',0,100,1,'%'),slider('色温','kelvin',...limits.kelvin,100,' K')),
      card(row(title('全屋照明'),count),grid));
  }

  function appliances() {
    const ac = () => adapter.state.climate, fridge = () => adapter.state.fridge;
    const room = text(el('div','sh-reading'),() => value(ac().current,'°C',1)+'  ·  '+value(ac().humidity,'%'));
    const door = text(sub(),() => fridge().door == null ? '门磁未知' : fridge().door ? '门未关' : '门已关');
    const toggleDoor = text(button('','sh-soft',() => send({ type:'fridge', patch:{ door: !fridge().door } })),
      () => fridge().door ? '模拟关门' : '模拟门未关');
    watch(() => { toggleDoor.hidden = !demo(); door.classList.toggle('sh-danger',!!fridge().door); });
    body.append(card(row(title('客厅空调'),text(sub(),() => ac().on == null ? '开关未知' : ac().on ? '已开启' : '已关闭'),
      switcher('空调开关',() => ac().on,on => send({ type:'climate',patch:{ on } }))),
      row(sub('室内温湿度'),room),
      choices(climateModes,() => ac().mode,mode => send({ type:'climate', patch:{ mode } }),() => writable() && ac().on === true),
      stepper('目标温度',() => ac().target,...limits.target,target => send({ type:'climate', patch:{ target } }))),
    card(row(title('冰箱'),door),
      stepper('冷藏室',() => fridge().fresh,...limits.fresh,fresh => send({ type:'fridge', patch:{ fresh } })),
      stepper('冷冻室',() => fridge().frozen,...limits.frozen,frozen => send({ type:'fridge', patch:{ frozen } })),
      choices(fridgeModes,() => fridge().mode,mode => send({ type:'fridge', patch:{ mode } }),() => writable() && !!fridge().mode),
      toggleDoor));
  }

  function robot() {
    const get = () => adapter.state.vacuum;
    const room = label(selectRoom(dryRooms),'清扫房间');
    const start = text(button('','sh-primary',() => send({ type:'vacuum', action:'start' })),
      () => get().status === 'paused' ? '继续清扫' : '全屋清扫');
    const clean = button('选房清扫','sh-soft',() => send({ type:'vacuum', action:'start',room:room.value as Room }));
    const pause = button('暂停','sh-soft',() => send({ type:'vacuum', action:'pause' }));
    const dock = button('回充','sh-soft',() => send({ type:'vacuum', action:'return_to_base' }));
    const note = sub();
    watch(() => {
      const { status,battery } = get();
      const ready = writable() && !!status;
      const low = demo() && battery! < 15;
      const canStart = ready && !low && ['docked','idle','paused'].includes(status!);
      updateButtonGroup([
        [pause, ready && status === 'cleaning'],
        [start, canStart],
        [dock, ready && status !== 'docked' && status !== 'returning'],
        [clean, canStart && status !== 'paused' && (demo() || !!adapter.settings.entities['clean.'+room.value])],
      ], room);
      note.textContent = low ? '电量低于 15%，请先充电' : demo() ? '演示路线经过 8 个可通行区域，绕开次卫干湿区。' :
        get().point ? '按设备上报的位置绘制轨迹' : '设备未上报户型坐标，地图不显示模拟位置。';
    });
    room.onchange = update;
    body.append(card(row(title('扫地机器人'),text(sub(),() => get().status ? vacuumStates[get().status!] : '状态未知')),
      el('div','sh-stats',undefined,[
        el('div','',undefined,[sub('剩余电量'),text(el('strong'),() => value(get().battery,'%'))]),
        el('div','',undefined,[sub('已清扫'),text(el('strong'),() => value(get().area,' m²',1))])]),
      row(start,pause,dock),row(room,clean),note));
  }

  function security() {
    const list = card(title('摄像头'));
    for (const id of cameras) {
      const name = defaults.cameras[id].name;
      const fov = label(button('视角锥','sh-soft',() => {
        if (view.fov.has(id)) view.fov.delete(id); else view.fov.add(id);
        update();
      }),name+'视角锥');
      watch(() => { fov.disabled = adapter.state.cameras[id] === undefined; fov.setAttribute('aria-pressed',String(view.fov.has(id))); });
      const camera = el('div','',undefined,[el('strong','',name),text(sub(),() => adapter.state.cameras[id] == null ? '未知' : adapter.state.cameras[id] ? '在线' : '离线')]);
      list.append(row(camera,fov,label(button('预览','sh-soft',() => showPreview(id,adapter)),name+'预览')));
    }
    const grid = el('div','sh-grid');
    for (const room of rooms) {
      const sensor = el('div');
      watch(() => {
        const occupied = adapter.state.presence[room];
        sensor.textContent = roomName(room) + (occupied == null ? ' · —' : occupied ? ' · 有人' : ' · 无人');
        sensor.classList.toggle('sh-present',!!occupied);
      });
      grid.append(sensor);
    }
    body.append(list,card(title('毫米波人体存在'),grid));
  }

  function tracking() {
    const walk = text(button('','sh-soft',() => send({ type:'walk' })),() => '模拟走动：' + (adapter.state.walking ? '开' : '停'));
    watch(() => { walk.hidden = !demo(); walk.setAttribute('aria-pressed',String(adapter.state.walking)); });
    body.append(row(title('今日活动'),walk));
    for (const id of cats) {
      const cat = () => adapter.state.cats[id];
      const bars = el('div','sh-bars');
      const places: Place[] = [...rooms,'tower'];
      for (const room of places) {
        const fill = el('i'), time = el('span');
        const line = row(el('span','',roomName(room)),el('div','',undefined,[fill]),time);
        bars.append(line);
        watch(() => {
          const amount = cat().dwell[room] ?? 0;
          line.hidden = !amount && cat().room !== room;
          const total = Object.values(cat().dwell).reduce((a,b) => a+b,0);
          fill.style.width = Math.round(amount*100/(total || 1))+'%';
          time.textContent = duration(amount);
        });
      }
      const node = card(row(el('span','sh-face'),text(title(''),() => adapter.settings.names[id]),
        text(el('strong'),() => cat().room ? roomName(cat().room!) : '位置未知')),
        text(sub(),() => cat().lastSeen ? '最后触发　' + new Date(cat().lastSeen!).toLocaleTimeString('zh-CN',{ hour12:false }) : '等待定位传感器'),
        bars);
      node.classList.add('sh-'+id);
      body.append(node);
    }
    body.append(sub('今日停留分布 · 按本页接入后的有效观测时间统计'));
  }

  const panes = { lights, appliances, robot, security, cats:tracking };
  function build() {
    watches.length = 0;
    body.replaceChildren();
    body.scrollTop = 0;
    for (const btn of tabs.querySelectorAll('button')) btn.setAttribute('aria-pressed',String(btn.dataset.section === view.tab));
    panes[view.tab]();
    update();
  }
  function update() {
    const active = document.activeElement;
    const s = adapter.state;
    badge.textContent = demo() ? '本地演示模拟' : '真实接入 · ' + (s.status === 'error' ? '未连接' : s.detail);
    badge.classList.toggle('sh-live',s.status === 'live');
    const last = s.status === 'error' && s.lastReadAt;
    const stamp = last ? new Date(last).toLocaleTimeString('zh-CN', { hour12:false }) : '';
    errors.textContent = s.status === 'error' ? s.detail + (last ? ' · 上次读数 ' + stamp : '') : s.error;
    errors.hidden = !errors.textContent;
    body.hidden = !measured() && !last;
    for (const fn of watches) fn();
    if (active && body.contains(active) && (document.activeElement === document.body ||
      (document.activeElement === active && (active.matches(':disabled') || active.closest('[hidden]'))))) {
      reveal(tabs.querySelector('[aria-pressed=true]'));
    }
  }
  for (const key of Object.keys(sections) as Tab[]) {
    const [name,path] = sections[key];
    const btn = button(name,'',() => { view.tab = key; build(); onSection(); });
    const svg = icon('home');
    svg.querySelector('path')!.setAttribute('d',path);
    btn.prepend(svg);
    btn.dataset.section = key;
    tabs.append(btn);
  }
  document.getElementById('room-nav')!.addEventListener('click',e => {
    const id = (e.target as Element).closest<HTMLElement>('[data-room]')?.dataset.room as Room;
    if (rooms.includes(id)) {
      view.room = id;
      if (!root.hidden && view.tab === 'lights') {
        update();
        body.scrollTop = 0;
      }
    }
  });
  return { root, update, open() {
    const selected = document.querySelector<HTMLElement>('#room-nav .active')?.dataset.room as Room;
    if (rooms.includes(selected)) view.room = selected;
    build();
  } };
}
