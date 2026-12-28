// Run after the public build with node tests/e2e/upgradeRegression.mjs.
// This suite never opens a private entry or contacts a real smart device.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { preview } from 'vite';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';

const { furnitureCatalog } = await tsImport('../../src/data/furnitureCatalog.ts',import.meta.url);

const root = 'http://127.0.0.1:5229/';
const planKey = 'home3d.planStore.v1';
const configKey = 'smart-home.settings.v1';
const sizes = [[1920,1080],[390,568],[390,844],[1440,900]];
const index = await readFile('dist/index.html');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function check(browser, width, height) {
  const tag = width+'x'+height;
  const mobile = width === 390;
  const context = await browser.newContext({ viewport: { width,height }, hasTouch:mobile,
    isMobile:mobile,deviceScaleFactor:mobile ? 2 : 1, locale:'zh-CN' });
  const errors = [], dialogs = [], commands = [];
  let socket, temperature = 29.5, acceptNext = false;
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  // Give a cold browser its normal navigation budget without relaxing UI interaction checks.
  page.setDefaultNavigationTimeout(30000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => {
    if (!['warning','error'].includes(msg.type())) return;
    errors.push(msg.text());
  });
  page.on('dialog', async d => {
    dialogs.push(d.message());
    const accept = acceptNext;
    acceptNext = false;
    if (accept && d.type() === 'confirm') await d.accept();
    else await d.dismiss();
  });
  await page.addInitScript(() => {
    // Observe the application's scene without adding a production test API.
    window.__THREE_DEVTOOLS__ = new EventTarget();
    window.__THREE_DEVTOOLS__.addEventListener('observe', ({detail}) => {
      if (detail.isScene && !window.homeScene) {
        window.homeScene = detail;
        const after = detail.onAfterRender;
        detail.onAfterRender = function(renderer, scene, camera, ...args) {
          window.homeCamera = camera;
          return after.call(this, renderer, scene, camera, ...args);
        };
      }
    });
    document.addEventListener('focusout', e => {
      if (!e.target.matches('#share-banner button, .sh-step button')) return;
      if (e.relatedTarget == null) requestAnimationFrame(() => {
        if (document.activeElement === document.body) console.error('Lost focus after '+e.target.outerHTML);
      });
    });
  });
  await context.route('**/*', r => {
    const url = r.request().url();
    if (url.startsWith(root)) return r.continue();
    errors.push('Unexpected request '+url);
    return r.abort();
  });
  await page.route(root+'good', r => r.fulfill({ json:{ 'light.living.main':{ on:true, brightness:84 } } }));
  await page.route(root+'broken', r => r.fulfill({ contentType:'application/json',body:'{' }));
  await page.route(root+'bad/api/states', r => r.fulfill({ json:[{entity_id:'climate.living',attributes:0}] }));
  await page.route(root+'api/states', r => r.fulfill({ json:[
    { entity_id:'light.living_main',state:'on',attributes:{brightness:204,color_temp_kelvin:2400} },
    { entity_id:'climate.living',state:'cool',attributes:{temperature,current_temperature:22.2} },
  ] }));
  await page.route(root+'api/services/**', r => {
    const command = r.request().postDataJSON();
    commands.push(command);
    temperature = command.temperature;
    return r.fulfill({json:[]});
  });
  await page.routeWebSocket('**/api/websocket', ws => {
    socket = ws;
    ws.onMessage(msg => {
      const { type } = JSON.parse(msg);
      if (type === 'auth') ws.send(JSON.stringify({ type:'auth_ok' }));
      if (type === 'subscribe_events') ws.send(JSON.stringify({ type:'result',id:1,success:true }));
    });
    ws.send(JSON.stringify({ type:'auth_required' }));
  });

  const loc = selector => page.locator(selector);
  const btn = name => page.getByRole('button',{name,exact:true});
  const click = selector => {
    const node = typeof selector === 'string' ? loc(selector) : selector;
    return mobile ? node.tap() : node.click();
  };
  const key = name => page.keyboard.press(name);
  const wait = ms => page.waitForTimeout(ms);
  const checkSofaClearance = async () => {
    await click('.stage-fields summary');
    const fields = loc('.stage-fields input');
    const width = fields.nth(0), east = fields.nth(3);
    const checkGap = async (text, contact = false) => {
      const labels = await loc('.plan-dimension strong, .stage-gap').evaluateAll(nodes => nodes.map(el => ({
        text: el.textContent, contact: el.classList.contains('contact'), color: getComputedStyle(el).color,
      })));
      const expected = { text, contact, color: contact ? 'rgb(255, 122, 107)' : 'rgb(130, 236, 209)' };
      assert.deepEqual(labels,[expected,expected]);
      assert.equal(await loc('.plan-annotation line').evaluate(el => getComputedStyle(el).display === 'none'),contact);
    };
    await checkGap('最近墙距 9.6 cm');
    for (const via of ['Tab','Enter','blur']) {
      const commit = async (field, value, accepted = value) => {
        await field.fill(String(value));
        if (via === 'blur') await click(fields.nth(4));
        else await field.press(via);
        assert.equal(await field.inputValue(),String(accepted),tag+' '+via+' '+value);
      };
      await commit(east,4.135);
      await checkGap('最近墙距 1.1 cm');
      await commit(east,4.136);
      await checkGap('最近墙距 1 cm');
      await commit(east,4.137);
      await checkGap('最近墙距 <1 cm');
      await commit(width,1.7);
      await commit(east,4.195);
      await checkGap('最近墙距 <1 cm');
      await commit(east,4.196);
      await checkGap('已贴墙（0 cm）',true);
      if (via === 'Tab') await capture('wall-contact');
      await commit(east,4.197,4.196);
      await checkGap('已贴墙（0 cm）',true);
      await commit(east,4.05);
      await commit(width,1.8);
      await checkGap('最近墙距 9.6 cm');
    }
    await click('.stage-fields summary');
    console.log(tag,'wall clearance: blueprint, inspector, contact and rejected overlap passed via Tab, Enter and blur');
  };
  // Chromium may apply :active only during the compatibility mouse events
  // after touchEnd. Sample those as well as the held touch and actual click.
  const edgePress = async button => {
    await button.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
    await wait(120);
    const probe = await button.evaluateHandle(el => {
      const initial = el.getBoundingClientRect();
      const x = initial.left + 2, y = Math.floor(initial.top + initial.height/2);
      const samples = [];
      const sample = event => {
        const {left,top,width,height} = el.getBoundingClientRect();
        samples.push({event,active:el.matches(':active'),hit:el.contains(document.elementFromPoint(x,y)),
          rect:[left,top,width,height]});
      };
      for (const event of ['pointerdown','pointerup','mousedown','mouseup','click']) {
        el.addEventListener(event,() => sample(event),{capture:true,once:true});
      }
      sample('rest');
      return {x,y,sample,samples};
    });
    const {x,y} = await probe.evaluate(({x,y}) => ({x,y}));
    const cdp = mobile && await context.newCDPSession(page);
    if (mobile) await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
    else { await page.mouse.move(x,y); await page.mouse.down(); }
    await wait(140);
    await probe.evaluate(p => p.sample('held'));
    if (mobile) {
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await cdp.detach();
    } else await page.mouse.up();
    const samples = await probe.evaluate(p => p.samples);
    await probe.dispose();
    const events = samples.map(s => s.event);
    for (const type of ['pointerdown','held','pointerup','click']) assert.ok(events.includes(type),JSON.stringify(samples));
    assert.ok(samples.some(s => s.active),JSON.stringify(samples));
    for (const s of samples) {
      assert.deepEqual(s.rect,samples[0].rect,s.event+' hit area moved');
      assert.ok(s.hit && s.rect[2] >= 44 && s.rect[3] >= 44,JSON.stringify(s));
    }
    return samples[0].rect;
  };
  const stored = k => page.evaluate(k => JSON.parse(localStorage.getItem(k)),k);
  const capture = async name => {
    if (process.env.SCREEN_DIR) await page.screenshot({path: process.env.SCREEN_DIR+'/'+tag+'-'+name+'.png',scale:'css'});
  };
  const load = async (url=root) => {
    const response = await page.goto(url);
    assert.equal(hash(await response.body()),hash(index));
    await loc('#loading').waitFor({ state:'detached' });
    await loc('#room-nav .active').waitFor();
  };
  const entry = name => 'button[data-workspace="'+name+'"]';
  const mode = async name => {
    await click(entry(name));
    await loc('body[data-workspace="'+name+'"]').waitFor();
    await wait(name === 'xray' ? 460 : 270);
  };
  const tab = name => click('[data-section="'+name+'"]');
  const plans = '#panel-entries [data-tab=plans]';
  const drawer = '#side-drawer';
  const dialog = 'dialog[open]';
  const focus = async selector => {
    const result = await page.evaluate(sel => {
      const a = document.activeElement;
      const r = a.getBoundingClientRect();
      const inside = document.hasFocus() && a.matches(sel) && r.width > 0 && r.top >= 0 &&
        r.bottom <= innerHeight && a.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      const clipped = [...document.querySelectorAll('.drawer-body,.sh-body,.sh-dialog-body')].some(el => {
        const b = el.getBoundingClientRect();
        return el.contains(a) && (r.top < b.top-1 || r.bottom > b.bottom+1);
      });
      return inside && !clipped ? null : [a.tagName,a.className,a.getAttribute('aria-label'),r.toJSON(),clipped,document.hasFocus()];
    }, selector);
    assert.equal(result,null,selector+' focus '+JSON.stringify(result));
  };
  const loop = async (surface=drawer) => {
    const items = loc(surface).locator('button:enabled:visible,input:enabled:visible,select:enabled:visible,textarea:enabled:visible,summary:visible');
    assert.ok(await items.count() > 1);
    await items.first().focus();
    await key('Shift+Tab');
    assert.ok(await items.last().evaluate(e => e === document.activeElement),surface+' reverse');
    await focus(surface+' *');
    await key('Tab');
    assert.ok(await items.first().evaluate(e => e === document.activeElement),surface+' forward');
    await focus(surface+' *');
  };
  const esc = async trigger => {
    await key('Escape');
    await wait(90);
    await focus(trigger);
  };
  const audit = async (state, expectedPins = 0) => {
    const issues = await page.evaluate(expectedPins => {
      const issues = [];
      const box = el => el.getBoundingClientRect();
      const area = document.querySelector('dialog[open]') || document;
      const desc = el => [el.tagName,el.id,el.className,el.innerText?.slice(0,10)].join('/');
      const overlaps = (a,b) => Math.min(a.right,b.right)-Math.max(a.left,b.left) > .5 &&
        Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top) > .5;
      for (const el of document.querySelectorAll('html,body,#side-drawer,.drawer-body,.sh-body,.sh-dialog-body,.workspace-switch,.stage-list')) {
        if (el.clientWidth && el.scrollWidth > el.clientWidth+1) issues.push('overflow '+desc(el));
      }
      const controls = [];
      for (const el of area.querySelectorAll('button,summary,select,input:not([type=file]):not([type=checkbox]),.xray-filters label')) {
        if (!el.checkVisibility({visibilityProperty:true}) || (el.closest('details:not([open])') && !el.matches('summary'))) continue;
        const r = box(el);
        if (!r.width || !r.height) continue;
        if (r.width < 43.99 || r.height < 43.99) issues.push('small '+desc(el)+' '+r.width+'x'+r.height);
        let clipped = false;
        for (let p=el.parentElement;p;p=p.parentElement) {
          const b = box(p);
          if (getComputedStyle(p).overflowX !== 'visible' && (r.left < b.left-1 || r.right > b.right+1)) clipped = true;
          if (getComputedStyle(p).overflowY !== 'visible' && (r.top < b.top-1 || r.bottom > b.bottom+1)) clipped = true;
        }
        if (clipped) continue;
        const hit = document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        if (!el.contains(hit) && !el.closest('[inert]') && getComputedStyle(el).pointerEvents !== 'none') issues.push('covered '+desc(el));
        for (const other of controls) if (overlaps(r,box(other))) issues.push('overlap '+desc(el)+' '+desc(other));
        controls.push(el);
      }
      if (expectedPins) {
        const frame = box(document.querySelector('.sh-overlay'));
        const pins = [...document.querySelectorAll('.sh-pin:not([hidden])')];
        if (pins.length !== expectedPins) issues.push('pin count '+pins.length);
        for (const [i,pin] of pins.entries()) {
          const r = box(pin);
          if (r.left < frame.left || r.top < frame.top || r.right > frame.right || r.bottom > frame.bottom) issues.push('clipped '+desc(pin));
          for (const other of [...pins.slice(i+1),...document.querySelectorAll('.hud,#side-drawer,#room-nav,.room-label')].filter(el => el.checkVisibility({visibilityProperty:true})))
            if (overlaps(r,box(other))) issues.push('pin overlap '+desc(pin)+' '+desc(other));
        }
      }
      return issues;
    },expectedPins);
    assert.deepEqual(issues,[],tag+' '+state+' '+issues.join(', '));
  };

  const lighting = async (state, solid = false) => {
    const actual = await page.evaluate(() => {
      const scene = window.homeScene;
      const wall = scene.getObjectByName('Walls').children[0].material;
      const floor = scene.getObjectByName('Floor_living').material;
      const lamps = [];
      scene.traverseVisible(o => { if (o.isPointLight && !o.name.startsWith('SmartLight.')) lamps.push(o); });
      return {
        scheme: getComputedStyle(document.body).colorScheme,
        overview: document.body.classList.contains('home-overview'),
        tourLighting: wall.uniforms?.tourLighting?.value ?? false,
        editing: wall.uniforms?.staging?.value ?? false,
        blueprint: scene.getObjectByName('PlanGrid').visible,
        lamps: lamps.length, sun: scene.children.find(o => o.isDirectionalLight).visible,
        glass: !!wall.uniforms?.solidWall, solid: wall.uniforms?.solidWall?.value ?? false,
        wall: Math.round(100*wall.opacity), floor: Math.round(100*floor.opacity),
        litFloor: !!floor.isMeshLambertMaterial, smart: !!scene.getObjectByName('SmartHome')?.visible,
        xray: scene.getObjectByName('MepXray').visible,
      };
    });
    const tour = state === 'night', smart = state === 'smart' || state === 'smart-plan', xray = state === 'xray';
    const editing = state === 'staging', blueprint = state === 'blueprint', warm = tour || editing;
    // Smart 3D shares the tour glass shell but replaces all four static light pools.
    // X-ray uses the same backdrop with the original, fadeable wall material.
    assert.deepEqual(actual,{scheme:'dark', overview:warm || blueprint || smart || xray, tourLighting:warm, editing, blueprint,
      lamps:warm ? 4 : 0, sun:!warm, glass:warm || state === 'smart', solid,
      wall:xray ? 26 : 100, floor:xray ? 38 : 100, litFloor:smart, smart, xray});
  };

  try {
    await load();
    await page.waitForFunction(() => {
      const items = new Set();
      window.homeScene.traverse(o => { if (o.userData.itemId) items.add(o.userData.itemId); });
      return items.size >= 13;
    });
    await lighting('night');
    await click('#btn-iso');
    await lighting('night');
    await audit('night');
    await capture('night');
    await click('#btn-toggle-walls');
    await lighting('night',true);
    await click('#btn-toggle-walls');
    // 分房间漫游沿用同一夜景风格，不再退回日景。
    await click('#room-nav [data-room=living]');
    await lighting('night');
    await click('#room-nav [data-room=master_bedroom]');
    await lighting('night');
    await click('#room-nav [data-room=bedroom_b]');
    await lighting('night');
    await click('#room-nav [data-room=__all__]');
    await lighting('night');
    await click('#btn-toggle-view');
    await lighting('plan');
    await click('#btn-iso');
    await lighting('night');
    await mode('staging');
    await lighting('staging');
    if (!mobile) await page.mouse.move(4,4);
    await wait(300);
    await audit('staging night');
    const cards = await loc('.stage-card').evaluateAll(nodes => nodes.map(card => ({
      id:card.dataset.asset, path:card.querySelector('.symbol:first-child[viewBox="0 0 64 40"] path')?.getAttribute('d'),
    })));
    const expected = furnitureCatalog.map(asset => asset.id);
    assert.deepEqual(cards.map(card => card.id).sort(), expected.sort());
    assert.equal(new Set(expected).size, expected.length, '家具目录 ID 重复');
    assert.ok(cards.every(card => card.path?.trim()), '有家具缺少专用图标');
    assert.equal(new Set(cards.map(card => card.path)).size, expected.length, '家具图标路径重复');
    await capture('staging');
    await click('#btn-toggle-view');
    await wait(520);
    await lighting('blueprint');
    const center = await page.evaluate(() => {
      const rect = document.querySelector('#canvas-container canvas').getBoundingClientRect();
      let position;
      window.homeScene.traverse(o => {
        if (o.userData.itemId === 'f_sofa_1') position = o.position.clone().project(window.homeCamera);
      });
      return [rect.left + (position.x + 1)*rect.width/2, rect.top + (1 - position.y)*rect.height/2];
    });
    if (mobile) await page.touchscreen.tap(...center);
    else await page.mouse.click(...center);
    await loc('.plan-dimension').waitFor();
    assert.match(await loc('.stage-name').textContent(),/沙发/);
    assert.equal(await loc('.plan-dimension span').textContent(),await loc('.stage-size').textContent());
    assert.equal(await loc('.plan-dimension strong').textContent(),await loc('.stage-gap').textContent());
    assert.equal(await loc('.plan-annotation circle').count(),4);
    assert.ok(await loc('.plan-dimension').evaluate(el => {
      const rect = el.getBoundingClientRect(), area = el.parentElement.getBoundingClientRect();
      const bounds = el.parentElement.querySelector('polygon').getBoundingClientRect();
      return rect.top >= area.top && rect.left >= area.left && rect.bottom <= area.bottom && rect.right <= area.right &&
        (rect.bottom <= bounds.top || rect.top >= bounds.bottom || rect.right <= bounds.left || rect.left >= bounds.right);
    }));
    await audit('blueprint');
    await capture('blueprint');
    await checkSofaClearance();
    await click('#room-nav [data-room=living]');
    await lighting('blueprint');
    await click('#btn-iso');
    await wait(520);
    await lighting('staging');
    assert.ok(await loc('.plan-dimension').isHidden());
    await capture('staging-room');
    await click('#room-nav [data-room=__all__]');
    await wait(540);
    await lighting('staging');
    await mode('tour');
    await lighting('night');
    // A reduced-motion X-ray switches materials synchronously on the first click.
    await page.emulateMedia({reducedMotion:'reduce'});
    await mode('xray');
    await lighting('xray');
    const filters = loc('.xray-filters label');
    assert.equal(await filters.count(),5);
    const records = await loc('.xray-record').count();
    for (let i=0;i<5;i++) {
      await click(filters.nth(i));
      const visible = await page.evaluate(() => window.homeScene.getObjectByName('MepXray')
        .children.filter(o => o.visible).map(o => o.name).sort());
      assert.ok(visible.length > 0 && visible.length < records);
      assert.deepEqual(visible,await loc('.xray-record:not([hidden])').evaluateAll(rows => rows.map(r => r.dataset.record).sort()));
      await click(filters.nth(i));
    }
    await page.emulateMedia({reducedMotion:'no-preference'});
    await mode('smart');
    await lighting('smart');
    await capture('smart');
    const lamp = () => page.evaluate(() => {
      const light = window.homeScene.getObjectByName('SmartLight.living');
      return [light.intensity,light.color.getHex()];
    });
    await loc('.sh-brightness').press('Home');
    const dim = await lamp();
    await loc('.sh-brightness').press('End');
    const bright = await lamp();
    assert.ok(bright[0] > dim[0]);
    await loc('.sh-kelvin').press('Home');
    const warm = await lamp();
    await loc('.sh-kelvin').press('End');
    assert.notEqual((await lamp())[1],warm[1]);
    const adjusted = await lamp();
    await click('#btn-toggle-view');
    await lighting('smart-plan');
    await click('#btn-iso');
    await lighting('smart');
    assert.deepEqual(await lamp(),adjusted);
    await mode('xray');
    await lighting('xray');
    await mode('tour');
    await lighting('night');
    await mode('smart');
    await lighting('smart');
    assert.deepEqual(await lamp(),adjusted);
    await esc(entry('smart'));
    await lighting('night');
    console.log(tag,'night, walls, view, 5 X-ray filters and smart lighting isolation passed');

    await load(root+'?top=1&test_private_marker=DEMO_ONLY&top=ignored');
    await lighting('plan');
    assert.equal(new URL(page.url()).search,'?top=1');
    const gl = await page.evaluate(() => {
      const gl = document.querySelector('#canvas-container canvas').getContext('webgl2');
      return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    });
    console.log(tag,gl);
    assert.match(gl,/Metal/);
    assert.doesNotMatch(gl,/SwiftShader/);
    await audit('tour');
    // The illustrated plan already names every room. Exercise the CSS2D
    // label toggle in its actual 3D view, then return to the original plan.
    await loc('.plan-board [data-space] text').first().waitFor();
    await click('#btn-iso');
    await lighting('night');
    await click('#btn-toggle-labels');
    await loc('.room-label:visible').first().waitFor({state:'hidden'});
    await click('#btn-toggle-labels');
    await loc('.room-label:visible').first().waitFor();
    assert.ok(await loc('.room-label:visible').evaluateAll(nodes => nodes.every(el => {
      const rect = el.getBoundingClientRect();
      // CSS2D's fractional translation can round a 44px edge to 43.99997.
      return el.offsetWidth >= 44 && el.offsetHeight >= 44 &&
        rect.width >= 44 - 1e-4 && rect.height >= 44 - 1e-4;
    })));
    await click('#btn-toggle-labels');
    await click('#btn-toggle-view');
    await lighting('plan');
    await click(plans);
    await wait(300);
    await lighting('blueprint');
    await loop();
    const settled = () => loc('.drawer-pane[data-tab=plans][aria-busy=false]').waitFor({state:'attached'});
    const save = async name => { await page.getByLabel('方案名称').fill(name); await click(btn('保存')); await settled(); };
    const loadPlan = async name => { await click(loc('.plan-row').filter({hasText:name}).locator('.btn-warm')); await settled(); };
    const status = () => loc('.plan-hero .panel-hint').innerText();
    const share = async name => {
      await click('.btn-share');
      const url = new URL(await loc('.share-input').inputValue());
      assert.equal(url.search,'?top=1');
      assert.equal(JSON.parse(Buffer.from(url.hash.slice(6),'base64url').toString()).n,name);
      assert.ok(!url.href.includes('DEMO_ONLY'));
      return root + url.search + url.hash;
    };
    await save('A');
    const sharedA = await share('A');
    await audit('plans');
    await capture('plans');
    await esc(plans);
    await mode('staging');
    await loop();
    await edgePress(loc('[data-asset=cat_tree]'));
    await focus('.stage-done');
    await click('.drawer-tab[data-tab=plans]');
    await save('B');
    assert.equal(await loc('.share-input').inputValue(),'');
    assert.ok(await loc('.share-box').isHidden());
    await share('B');
    await loadPlan('A');
    assert.ok(await loc('.share-box').isHidden());
    await focus('.current button');
    await loadPlan('B');
    await click('.drawer-tab[data-tab=edit]');
    await click('[data-asset=floor_lamp]');
    await page.waitForFunction(k => JSON.parse(localStorage[k]).autosave?.items.length === 15,planKey);
    await load();
    await click(plans);
    await wait(280);
    assert.match(await status(),/15 件家具.*未保存/);
    assert.equal(await loc('.badge-current').count(),0);
    await loadPlan('A');
    assert.equal(dialogs.length,1);
    assert.match(dialogs[0],/未保存/);
    assert.match(await status(),/15 件家具/);
    assert.equal((await stored(planKey)).autosave.items.length,15);
    const fillQuota = () => page.evaluate(k => {
      const native = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key,value) {
        if (key === k) throw new DOMException('test','QuotaExceededError');
        native.call(this,key,value);
      };
    },planKey);
    await fillQuota();
    await save('配额检查');
    await loc('.toast-error').filter({hasText:'保存失败'}).waitFor();
    assert.equal((await stored(planKey)).plans.length,2);
    assert.match(await status(),/未保存/);
    assert.doesNotMatch(await loc('#toasts').innerText(),/已保存/);
    console.log(tag,'B1/B2 draft, quota, current link and URL policy passed');

    const draft = await stored(planKey);
    assert.ok(draft.autosave.dirty && draft.autosave.items.some(i => i.assetId === 'floor_lamp'));
    const openShare = async (stage = false) => {
      await load(sharedA);
      await loc('#share-banner.show').waitFor();
      assert.deepEqual(await stored(planKey),draft);
      if (stage) await mode('staging');
      else { await click(plans); await wait(300); }
    };
    const checkPrompt = async (action, accept, expected) => {
      acceptNext = accept;
      await Promise.all([page.waitForEvent('dialog'), action()]);
      assert.equal(dialogs.length,2);
      const warning = dialogs.pop();
      assert.match(warning,/「B」.*未保存.*15 件家具.*丢弃.*\n.*取消.*退出分享/);
      assert.ok(warning.includes(expected),warning);
      if (!accept) {
        assert.deepEqual(await stored(planKey),draft);
        assert.ok(await loc('#share-banner.show').isVisible());
        assert.ok(page.url().includes('#plan='));
      }
    };
    const importPlan = (items = draft.plans[0].items) => loc('input[type=file]').setInputFiles({
      name:'valid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
        name:'导入测试',schema:'home.layout/1',items,
      })),
    });
    await openShare();
    await checkPrompt(() => loadPlan('A'),false,'加载「A」');
    await checkPrompt(() => click(btn('另存方案')),false,'另存为');
    await checkPrompt(importPlan,false,'导入');
    await click('#share-banner-close');
    await focus('.drawer-close');
    await wait(950);
    await focus('.drawer-close');
    assert.match(await status(),/15 件家具.*未保存/);
    assert.deepEqual(await stored(planKey),draft);
    await load();
    await click(plans);
    assert.match(await status(),/15 件家具.*未保存/);
    await openShare(true);
    const adopt = () => click('#share-banner-save');
    await checkPrompt(adopt,false,'另存为');
    await fillQuota();
    await checkPrompt(adopt,true,'另存为');
    await loc('.toast-error').filter({hasText:'保存失败'}).waitFor();
    assert.deepEqual(await stored(planKey),draft);
    await focus('#share-banner-save');
    await load();

    // Use the actual per-origin limit in this isolated context. The incoming
    // draft must be larger than the stored one, as smaller writes still fit.
    await openShare();
    const larger = Array.from({length:20},(_,i) => ({...draft.autosave.items[i%15],id:'quota-'+i}));
    await page.evaluate(() => {
      let size = 0;
      for (let step = 2**22; step >= 1; step /= 2) {
        try {
          localStorage.setItem('quota-fill','x'.repeat(size+step));
          size += step;
        } catch (error) { if (error.name !== 'QuotaExceededError') throw error; }
      }
    });
    await checkPrompt(() => importPlan(larger),true,'导入');
    await loc('#share-banner').waitFor({state:'hidden'});
    await settled();
    const alert = await page.evaluate(() => {
      const el = document.querySelector('#toasts .toast-error[role=alert]');
      const rect = el?.getBoundingClientRect();
      return rect && rect.height && rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 &&
        rect.right <= innerWidth && getComputedStyle(el).opacity === '1' && el.innerText;
    });
    assert.match(alert,/草稿自动保存失败.*存储/);
    assert.doesNotMatch(await loc('#toasts').innerText(),/已导入/);
    assert.match(await status(),/20 件家具.*未保存/);
    assert.deepEqual(await stored(planKey),draft);
    await page.evaluate(() => localStorage.removeItem('quota-fill'));
    await load();
    assert.deepEqual(await stored(planKey),draft);
    console.log(tag,'R3 real storage quota failure immediately visible, 15-item draft preserved');

    // Replay the same draft independently for each destructive transition.
    for (const action of ['加载','横幅另存','面板另存','导入']) {
      await page.evaluate(([k, data]) => localStorage.setItem(k,JSON.stringify(data)),[planKey,draft]);
      await openShare(action === '横幅另存');
      if (action === '加载') await checkPrompt(() => loadPlan('A'),true,'加载「A」');
      if (action === '横幅另存') await checkPrompt(adopt,true,'另存为');
      if (action === '面板另存') {
        await click(page.getByLabel('方案名称'));
        await page.getByLabel('方案名称').fill('另存测试');
        await checkPrompt(() => key('Enter'),true,'另存为「另存测试」');
      }
      if (action === '导入') await checkPrompt(importPlan,true,'导入');
      await loc('#share-banner').waitFor({state:'hidden'});
      assert.equal(new URL(page.url()).hash,'');
      const destination = action === '横幅另存' ? '.drawer-close' :
        action === '加载' ? '.current button' : '.plan-hero button.btn-warm';
      await focus(destination);
      await wait(150);
      await focus(destination);
      const saved = await stored(planKey);
      assert.equal(saved.plans.find(p => p.name === 'B').items.length,14);
      assert.equal(saved.plans.length,action.endsWith('另存') ? 3 : 2);
      const name = {加载:'A',横幅另存:'A（2）',面板另存:'另存测试',导入:'导入测试'}[action];
      if (action === '导入') assert.equal(saved.autosave.name,name);
      else {
        assert.equal(saved.autosave,null);
        assert.equal(saved.plans.find(p => p.id === saved.currentPlanId).name,name);
      }
      await load();
      await click(plans);
      assert.equal(await page.getByLabel('方案名称').inputValue(),name);
      assert.match(await status(),/13 件家具/);
    }
    console.log(tag,'B1/B7 preview cancel, exit, quota, confirm and reload passed');

    await page.evaluate(k => {
      localStorage.removeItem(k);
      localStorage.setItem('legacyhome.planStore.v1',JSON.stringify({version:1,plans:[{id:'bad',name:'损坏旧方案',items:[null]}]}));
    },planKey);
    await load();
    await click(plans);
    await loadPlan('损坏旧方案');
    await loc('.toast-error').filter({hasText:'加载失败'}).waitFor();
    const outside = {schema:'home.layout/1',name:'越界',items:[
      {id:'f',assetId:'sofa_long',roomId:'kitchen',x:6.05,z:3.1,w:.5,d:.5,h:.5,rotY:0}]};
    await loc('input[type=file]').setInputFiles({ name:'bad.json', mimeType:'application/json',buffer:Buffer.from(JSON.stringify(outside)) });
    await loc('.toast-error').filter({hasText:'导入失败'}).waitFor();
    assert.match(await status(),/13 件/);
    await mode('staging');
    await click('[data-asset=sofa_long]');
    await click(loc('.stage-selection button').filter({hasText:'90°'}));
    await click('.stage-fields summary');
    await page.getByLabel('家具所在房间').selectOption('master_bedroom');
    const fields = loc('.stage-fields input');
    const [w,d,,,z,angle] = await fields.evaluateAll(nodes => nodes.map(n => n.valueAsNumber));
    assert.deepEqual([w,d,angle],[2.1,.92,90]);
    assert.ok(z+w/2 < -4.56,'穿过主卧南墙 '+z);
    await fields.nth(3).fill('5.01');
    await key('Tab');
    assert.notEqual(await fields.nth(3).inputValue(),'5.01');
    await audit('inspector');
    await click('[aria-label=删除这件家具]');
    await focus('.stage-row button');
    await esc(entry('staging'));
    console.log(tag,'B5 import, legacy, rotated footprint and coordinate edit passed');

    // Locator screenshots include overlapping DOM toasts on wide viewports.
    // Let the real import errors expire before comparing X-ray pixels.
    await page.waitForFunction(() => !document.querySelector('#toasts .toast'),null,{ timeout:8000 });
    await click('#btn-iso');
    await wait(480);
    await mode('staging');
    let release;
    const gate = new Promise(resolve => { release=resolve; });
    const asset = root+'models/sofa_double.glb';
    await page.route(asset,async route => { await gate; await route.continue(); });
    const requested = page.waitForRequest(asset);
    await click('[data-asset=sofa_double]');
    await requested;
    await mode('xray');
    // Compare the complete central furniture region. Shadows on the outer
    // 10 px of the canvas belong to adjacent HUD controls, not the scene.
    const canvas = async () => {
      const {x,y,width,height} = await loc('#canvas-container canvas').boundingBox();
      const clip = {x:x+10,y:y+10,width:width-20,height:height-20};
      // Wait for two identical frames before comparing separate X-ray entries.
      // A compositor frame can lag behind a finished texture or HUD transition.
      let previous;
      for (let i=0;i<8;i++) {
        const frame = hash(await page.screenshot({scale:'css',clip}));
        if (frame === previous) return frame;
        previous = frame;
      }
      assert.fail('X 光画布未稳定');
    };
    // Keep a failed baseline assertion visible. An outstanding response
    // waiter otherwise rejects on teardown and masks the original error.
    let before;
    try { before = await canvas(); }
    catch (error) { release(); throw error; }
    // A material can already have its X-ray settings before the next draw.
    // Require the visible sofa in a completed screen pass before taking the
    // existing two-frame pixel comparison, even on a busy compositor.
    await page.evaluate(() => {
      const scene = window.homeScene, previous = scene.onAfterRender;
      scene.onAfterRender = function(renderer,...args) {
        previous.call(this,renderer,...args);
        if (renderer.getRenderTarget()) return;
        let drawn = false;
        scene.traverseVisible(object => {
          if (object.userData.assetId === 'sofa_double') object.traverseVisible(child => {
            if (child.isMesh && child.material.transparent && !child.material.depthWrite &&
                child.material.opacity <= .091) drawn = true;
          });
        });
        if (drawn) {
          scene.onAfterRender = previous;
          requestAnimationFrame(() => { window.lateSofaPainted = true; });
        }
      };
    });
    const response = page.waitForResponse(asset);
    release();
    assert.ok((await response).ok());
    await page.waitForFunction(() => {
      const surfaces = [];
      window.homeScene.traverse(o => {
        if (o.userData.assetId === 'sofa_double') o.traverse(child => {
          if (child.isMesh) surfaces.push(child.material);
        });
      });
      return surfaces.length > 0 && surfaces.every(m => m.transparent && !m.depthWrite && m.opacity <= .091);
    });
    await page.waitForFunction(() => window.lateSofaPainted);
    const late = await canvas();
    await capture('late');
    assert.notEqual(before,late,'模型未挂载');
    await mode('tour');
    await mode('xray');
    await capture('again');
    assert.equal(await canvas(),late,'延迟挂载着色与重新进入不一致');
    await loop();
    await audit('xray');
    await click('.xray-record:last-child');
    await focus('.xray-close');
    await click('.xray-close');
    await focus('.xray-record:last-child');
    await key('Enter');
    await focus('.xray-close');
    await esc(entry('xray'));
    await mode('xray');
    await esc(entry('xray'));
    console.log(tag,'B6/B7 late model, drawer loops and annotation focus passed');

    await page.clock.install();
    await click('#btn-toggle-labels');
    await mode('smart');
    await loop();
    await audit('lights');
    await click('.sh-grid button:last-child');
    await focus('[aria-label=照明房间]');
    await click('#room-nav [data-room=living]');
    await click('#room-nav > .nav-chip:first-child[data-room=__all__]');
    await wait(800);
    await tab('robot');
    await page.getByLabel('清扫房间').selectOption('study');
    await click(btn('选房清扫'));
    await focus('.sh-body button');
    const bot = loc('.sh-pin.sh-robot');
    await bot.waitFor();
    const start = await bot.boundingBox();
    for (let i=0;i<6;i++) await page.clock.fastForward(1000);
    await wait(120);
    const moved = await bot.boundingBox();
    assert.ok(Math.hypot(moved.x-start.x,moved.y-start.y) > 3,'扫地机没有移动');
    if (!mobile) {
      await page.setViewportSize({width:390,height:844});
      await wait(250);
      assert.equal(await loc('body').getAttribute('data-workspace'),'smart');
      assert.match(await loc('.sh-body').innerText(),/清扫中/);
      assert.equal(await page.getByLabel('清扫房间').inputValue(),'study');
      await page.setViewportSize({width,height});
      await wait(250);
    }
    await audit('robot');
    await click(btn('回充'));
    await focus('.sh-body select');
    for (let i=0;i<9;i++) await page.clock.fastForward(1000);
    await wait(130);
    assert.match(await loc('.sh-body').innerText(),/充电座/);
    await click(btn('全屋清扫'));
    await focus('.sh-body button');
    await click(btn('暂停'));
    await click(btn('回充'));
    await tab('appliances');
    const raise = '[aria-label=目标温度升高]', lower = '[aria-label=目标温度降低]';
    const readTarget = () => loc('.sh-step strong').first().innerText();
    const atLimit = async (n, disabled, active) => {
      await loc('.sh-step strong').first().filter({hasText:n+'°C'}).waitFor();
      assert.equal(await readTarget(),n+'°C');
      assert.ok(await loc(disabled).isDisabled());
      assert.ok(await loc(active).isEnabled());
      await focus(active);
      await wait(950);
      await focus(active);
    };
    assert.equal(await readTarget(),'25°C');
    await click(raise);
    for (let i=0;i<4;i++) await key('Enter');
    await atLimit(30,raise,lower);
    for (let i=0;i<14;i++) await key('Enter');
    await atLimit(16,lower,raise);
    await key('Tab');
    await focus('.sh-step button:enabled');
    const doorRect = await edgePress(btn('模拟门未关'));
    await btn('模拟关门').waitFor();
    console.log(tag,'R3 fridge 2px press, fixed bounds and toggle passed',doorRect);
    await wait(150);
    await audit('appliances',2);
    await tab('security');
    await wait(250);
    await capture('security');
    await audit('security',4);
    await click(btn('客厅预览'));
    await loop(dialog);
    await audit('preview');
    await esc('[aria-label=客厅预览]');
    await click('#btn-toggle-view');
    await wait(500);
    await audit('security 2D',4);
    await page.evaluate(() => {
      document.querySelector('[data-section=cats]').addEventListener('click', () => {
        window.catPinsOnSwitch = document.querySelectorAll('.sh-pin.sh-cat:not([hidden])').length;
      }, { once:true });
    });
    await tab('cats');
    assert.equal(await page.evaluate(() => window.catPinsOnSwitch),2,tag+' cats on tab change');
    await audit('cats 2D',3);
    // A settled screenshot misses a blank frame during projection flight.
    await page.evaluate(() => {
      document.querySelector('#btn-iso').addEventListener('click', () => {
        window.catPinFrames = [];
        requestAnimationFrame(function sample() {
          const count = document.querySelectorAll('.sh-pin:not([hidden])').length;
          window.catPinFrames.push(count);
          if (window.homeCamera?.isPerspectiveCamera && window.homeCamera.fov === 42) window.catViewReady = true;
          else requestAnimationFrame(sample);
        });
      }, { once:true });
    });
    await click('#btn-iso');
    await page.waitForFunction(() => window.catViewReady);
    const frames = await page.evaluate(() => window.catPinFrames);
    assert.ok(frames.length && frames.every(count => count === 3),tag+' cats transition '+frames);
    await audit('cats 3D',3);
    await esc(entry('smart'));
    console.log(tag,'B6–B9 robot, breakpoint, hit areas, pins and focus passed');

    await load();
    await mode('smart');
    const settings = '.sh-head .sh-link';
    const submit = () => click(btn('保存并应用'));
    const saved = async () => { await submit(); await loc(dialog).waitFor({state:'detached'}); };
    const source = value => loc('dialog select').selectOption(value);
    const changeJson = async path => {
      await click(settings);
      await source('json');
      await loc('dialog [placeholder^=返回完整]').fill(root+path);
    };
    const checkOriginal = async () => {
      await loc('.sh-message').filter({hasText:'未保存'}).waitFor();
      assert.equal((await stored(configKey)).jsonUrl,root+'good');
      assert.equal(await loc('[aria-label=灯光开关]').getAttribute('aria-checked'),'true');
      assert.equal(await loc('.sh-brightness').inputValue(),'84');
      assert.ok(await loc('.sh-body').isVisible());
      await esc(settings);
    };
    await click(settings);
    await loop(dialog);
    await audit('settings');
    await esc(settings);
    await changeJson('good');
    await saved();
    await changeJson('broken');
    await submit();
    await checkOriginal();
    await changeJson('offline');
    await context.setOffline(true);
    await submit();
    await checkOriginal();
    await page.clock.fastForward(5500);
    await loc('#smart-home > .sh-alert').filter({hasText:'上次读数'}).waitFor();
    assert.equal(await loc('.sh-brightness').inputValue(),'84');
    assert.ok(await loc('.sh-body').isVisible());
    await context.setOffline(false);
    const changeHA = async address => {
      await click(settings);
      await source('ha');
      await loc('dialog [placeholder^="Home Assistant"]').fill(address);
      await loc('dialog input[type=password]').fill('fixture-only');
    };
    await changeHA(root+'bad');
    await submit();
    await checkOriginal();
    await changeHA(root);
    await saved();
    await loc('.sh-badge').filter({hasText:'实时'}).waitFor();
    assert.equal(await loc('.sh-kelvin').inputValue(),'2400');
    await tab('appliances');
    assert.equal(await loc('.sh-step strong').first().innerText(),'29.5°C');
    await Promise.all([page.waitForResponse(root+'api/states'), click(btn('目标温度升高'))]);
    await atLimit(30,raise,lower);
    temperature = 16.5;
    const climate = { entity_id:'climate.living',state:'cool',attributes:{temperature} };
    socket.send(JSON.stringify({type:'event',id:1,event:{event_type:'state_changed',
      data:{entity_id:climate.entity_id,new_state:climate}}}));
    await loc('.sh-step strong').first().filter({hasText:'16.5°C'}).waitFor();
    await Promise.all([page.waitForResponse(root+'api/states'),click(lower)]);
    await atLimit(16,lower,raise);
    assert.deepEqual(commands,[30,16].map(temperature => ({entity_id:'climate.living',temperature})));
    console.log(tag,'B7 demo and HA readback at 30°C and 16°C retained visible focus');
    await tab('lights');
    const entity_id = 'light.living_main';
    const send = new_state => socket.send(JSON.stringify({type:'event',id:1,
      event:{event_type:'state_changed',data:{entity_id,new_state}}}));
    socket.send('{');
    send({entity_id,attributes:'bad'});
    await wait(130);
    assert.equal(await loc('[aria-label=灯光开关]').getAttribute('aria-checked'),'true');
    send({entity_id,state:'on',attributes:{brightness:999,color_temp_kelvin:4100}});
    await page.waitForFunction(() => document.querySelector('.sh-kelvin').value === '4100');
    assert.equal(await loc('.sh-brightness').inputValue(),'80');
    assert.deepEqual(errors,[]);
    assert.equal(dialogs.length,1);
    console.log(tag,'B3/B4 failed source changes, HA command and WS corruption passed');
  } catch (error) {
    await capture('failure');
    console.error(tag,errors);
    throw error;
  } finally { await context.close(); }
}

const server = await preview({ preview:{host:'127.0.0.1',port:5229,strictPort:true,open:false} });
let browser;
try {
  browser = await chromium.launch({
    executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromium.executablePath(),
    headless:true,args:['--use-gl=angle','--use-angle=metal','--enable-gpu','--disable-background-networking'],
  });
  const {gpu} = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo');
  console.log(browser.version(),gpu.devices[0].deviceString,gpu.featureStatus.webgl,hash(index));
  assert.match(JSON.stringify(gpu.devices),/Metal/);
  for (const [width,height] of sizes) await check(browser,width,height);
} finally {
  await browser?.close();
  await server.close();
}
