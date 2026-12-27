import defaults from '../data/smartHomeDefaults.json';
import { cycleFocus, keepFocusVisible, reveal } from '../ui/focus';
import { button, el, select } from '../ui/dom';
import { testConnection } from './adapter';
import { defaultSettings, httpUrl, SETTINGS_KEY, validMapping } from './protocol';
import { cats, type CameraId, type Settings, type SmartHomeAdapter, type Source } from './types';

function dialog(title: string) {
  const trigger = document.activeElement as HTMLElement | null;
  const box = el('dialog','sh-ui sh-dialog');
  const close = button('×','sh-close',() => box.close());
  close.setAttribute('aria-label','关闭弹窗');
  box.setAttribute('aria-label',title);
  const body = el('div','sh-dialog-body');
  box.append(el('div','sh-row sh-dialog-head',undefined,[el('h2','',title),close]),body);
  document.body.append(box);
  keepFocusVisible(box);
  box.addEventListener('close',() => {
    box.remove();
    if (trigger?.isConnected && trigger.getClientRects().length) reveal(trigger);
  });
  box.addEventListener('keydown', e => { e.stopPropagation(); cycleFocus(e,box); });
  box.showModal();
  return { box,body };
}
const field = (name: string, child: HTMLElement) => el('label','sh-field',name,[child]);
function input(value: string, placeholder = '') {
  const node = el('input');
  node.autocomplete = 'off';
  node.spellcheck = false;
  node.value = value;
  node.placeholder = placeholder;
  return node;
}
function save(settings: Settings, message: HTMLElement) {
  try {
    localStorage.setItem(SETTINGS_KEY,JSON.stringify(settings));
    return true;
  } catch { message.textContent = '浏览器无法保存设置，请检查本地存储权限'; return false; }
}

export function showSettings(adapter: SmartHomeAdapter) {
  const saved = adapter.settings;
  const { box,body } = dialog('接入设置');
  const message = el('p','sh-message');
  message.setAttribute('role','status');
  const source = select('',[['demo','本地演示模拟'],['ha','真实接入 · Home Assistant'],
    ['json','真实接入 · JSON 轮询'],['webhook','真实接入 · Webhook 注入']]);
  source.value = saved.source;
  const haUrl = input(saved.haUrl,'Home Assistant 根地址');
  const token = input('');
  token.type = 'password';
  token.autocomplete = 'new-password';
  const jsonUrl = input(saved.jsonUrl,'返回完整状态的 HTTP(S) 地址');
  const mapping = el('textarea');
  mapping.rows = 7;
  mapping.spellcheck = false;
  mapping.value = JSON.stringify(saved.entities,null,2);
  const fields = el('div','sh-fields',undefined,[
    field('HA 地址',haUrl),field('长期访问令牌 Token',token),
    field('实体 ID 映射 · JSON',mapping),
    button('载入示例映射','sh-link',() => { cancel(); mapping.value = JSON.stringify(defaultSettings().entities,null,2); })
  ]);
  const json = field('JSON 轮询地址 · 每 5 秒读取',jsonUrl);
  const hint = el('p','sh-muted');
  const names = cats.map(id => {
    const node = input(saved.names[id]);
    node.maxLength = 10;
    return node;
  });
  const tokenHint = () => {
    token.placeholder = haUrl.value.trim() === saved.haUrl && saved.token ? '已保存，留空沿用' : '填写当前地址的令牌';
  };
  haUrl.addEventListener('input',() => { token.value = ''; tokenHint(); });
  tokenHint();
  function sync() {
    fields.hidden = source.value !== 'ha';
    json.hidden = source.value !== 'json';
    hint.textContent = ({
      demo: '仅在此浏览器模拟设备与走动，不向设备发送指令。',
      ha: '保存后订阅 HA 实体变化。控制操作将发送到对应设备，未匹配的设备不显示模拟读数。',
      json: '只读。接口应返回完整状态，遗漏的字段显示为未知。',
      webhook: '只读。通过本页的 smart-home:snapshot 事件注入完整状态，60 秒没有更新会提示断线。'
    })[source.value as Source];
  }
  source.onchange = sync;
  sync();
  function draft(): Settings | undefined {
    const next = structuredClone(saved);
    next.source = source.value as Source;
    cats.forEach((id,i) => { next.names[id] = names[i].value.trim() || defaults.cats[id].name; });
    if (next.source === 'ha') {
      next.haUrl = haUrl.value.trim();
      next.token = token.value.trim() || (next.haUrl === saved.haUrl ? saved.token : '');
      try {
        const map = JSON.parse(mapping.value);
        if (!validMapping(map)) throw new Error();
        next.entities = map;
      } catch { message.textContent = '实体映射无效，请按示例填写 JSON 键名和实体 ID'; return; }
    }
    if (next.source === 'json') next.jsonUrl = jsonUrl.value.trim();
    try {
      if (next.source === 'ha') {
        httpUrl(next.haUrl,true);
        if (!next.token) throw new Error('请填写 Home Assistant Token');
      }
      if (next.source === 'json') httpUrl(next.jsonUrl);
    } catch (e) { message.textContent = (e as Error).message; return; }
    return next;
  }
  let pending: AbortController | undefined;
  const cancel = () => { pending?.abort(); message.textContent = ''; };
  box.addEventListener('input',cancel);
  box.addEventListener('close',cancel);
  box.addEventListener('cancel',cancel);
  const test = button('测试连接','sh-soft',async () => {
    cancel();
    const config = draft();
    if (!config) return;
    pending = new AbortController();
    const { signal } = pending;
    message.textContent = '正在测试…';
    const result = await testConnection(config,signal);
    if (!signal.aborted) message.textContent = result;
  });
  const apply = button('保存并应用','sh-primary',async () => {
    cancel();
    const config = draft();
    if (!config) return;
    if (saved.source === 'demo' && config.source === 'demo') {
      if (!save(config,message)) return;
      adapter.settings.names = config.names;
      box.close();
      return;
    }
    pending = new AbortController();
    const { signal } = pending;
    message.textContent = '正在验证连接…';
    try {
      await adapter.connect(config, { signal, save: () => {
        if (signal.aborted || !box.open || !save(config,message)) return false;
        box.close();
        return true;
      } });
    } catch (error) {
      if (box.open && !signal.aborted) message.textContent = '未保存，仍使用原配置。' + (error as Error).message;
    }
  });
  const clear = button('清除本机接入信息','sh-link',() => {
    cancel();
    const config = defaultSettings();
    config.names = saved.names;
    if (!save(config,message)) return;
    box.close();
    void adapter.connect(config);
  });
  body.append(field('数据来源',source),hint,fields,json,
    el('div','sh-row',undefined,names.map((node,i) => field(i ? '黑猫昵称' : '橘猫昵称',node))),
    el('p','sh-muted','地址和令牌仅存在本机浏览器，不随软装方案分享。'),clear);
  box.append(el('div','sh-dialog-actions',undefined,[message,el('div','sh-row',undefined,[test,apply])]));
}

export function showPreview(id: CameraId, adapter: SmartHomeAdapter) {
  const { box,body } = dialog(defaults.cameras[id].name + ' · 摄像头');
  const view = el('div','sh-preview');
  const url = input(adapter.settings.streams[id] ?? '','本地代理的 MJPEG / JPEG 地址');
  const message = el('p','sh-message');
  const render = () => {
    view.replaceChildren();
    const src = adapter.settings.streams[id];
    if (adapter.state.source === 'demo') {
      const art = el('div','sh-placeholder',undefined,[el('i'),el('i'),el('i')]);
      view.append(art,el('strong','','本地模拟占位画面'));
    } else if (src) {
      const img = el('img');
      img.alt = '正在加载代理画面';
      img.referrerPolicy = 'no-referrer';
      img.onerror = () => { view.textContent = '代理画面不可用，请检查地址'; };
      try { img.src = httpUrl(src); view.append(img); }
      catch { view.textContent = '代理地址无效'; }
    } else view.textContent = '尚未配置代理画面';
  };
  const apply = button('保存代理地址','sh-primary',() => {
    const next = structuredClone(adapter.settings);
    try { next.streams[id] = url.value.trim() ? httpUrl(url.value.trim()) : ''; }
    catch (e) { message.textContent = (e as Error).message; return; }
    if (!save(next,message)) return;
    adapter.settings.streams = next.streams;
    message.textContent = '已保存到本机';
    render();
  });
  box.addEventListener('close',() => view.querySelector('img')?.removeAttribute('src'));
  body.append(view,field('本地代理流 URL',url),
    el('p','sh-muted','仅在真实接入时加载，请使用无需在地址中附带令牌的本地代理。'),message,apply);
  render();
}
