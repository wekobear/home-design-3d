// 端到端测试（Playwright + 系统 Chrome，跑真实构建产物 dist/ 与 dist-private/）。
// 覆盖任务要求的历史 bug 替代不变量：
//  - 公开无需登录：无任何密码门/登录表单（旧 Netlify 受保护部署的替代验证）
//  - 深链接保留：#plan= 分享链接直接打开且只读、可另存
//  - 无私密披露：页面文本与网络层不出现档案/房号/本机路径；私密文件线上 404
//  - 桌面编辑与保存、多方案切换/删除/重名、undo/redo、移动端编辑与分享预览只读
//  - autosave 数据恢复、历史 legacyhome.* 本地数据在公开版隔离 / 私有版兼容
// 运行：npm run test:e2e（先自动 npm run build）
//
// 注：抽屉打开时外部入口按钮被抽屉覆盖（z-index 20 > 12，与 v0.3.0 行为一致），
// 打开状态下切换标签走抽屉内的 drawer-tab —— 即真实用户路径。

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { archiveProperties, interactionProperties } from './interactionProperties';
import layout from '../../src/data/default-layout.json';

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof chromium.launch>>['newPage']>>;

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const distPublic = path.join(appRoot, 'dist');
const distPrivate = path.join(appRoot, 'dist-private');
const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml'
};

function staticServer(root: string, defaultFile = 'index.html') {
  return createServer(async (req, res) => {
    const route = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    const rel = route === '/' ? `/${defaultFile}` : route;
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    try {
      const data = await readFile(file);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
        'Content-Length': data.length,
        'Cache-Control': 'no-store'
      }).end(data);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
}

// ---- 断言与统计 ----
let passed = 0;
const failures: string[] = [];
async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  ✔ ${name}`);
  } catch (e) {
    failures.push(name);
    console.error(`  ✖ ${name}\n    ${(e as Error).message?.split('\n').join('\n    ')}`);
  }
}
function ok(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const eq = (actual: unknown, expected: unknown, msg: string) => {
  if (actual !== expected) throw new Error(`${msg}：实际 ${JSON.stringify(actual)} 期望 ${JSON.stringify(expected)}`);
};

// 渲染观察器（与 bench 同法：补丁 THREE devtools 钩子）。
// count 每帧持续更新（放置/删除后也能读到最新件数）；complete 在 ≥13 件时点亮一次。
const OBSERVER = () => {
  const m = (window.__bench = { details: undefined as import('three').Object3D | undefined, firstScene: null as number | null, complete: null as number | null, count: 0, renders: 0, viewWidth: 0, cameraX: 0, cameraY: 0, cameraZ: 0, counter: null as number | null });
  (window as unknown as { __THREE_DEVTOOLS__: EventTarget }).__THREE_DEVTOOLS__ = new EventTarget();
  (window as unknown as { __THREE_DEVTOOLS__: EventTarget }).__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }: Event & { detail: unknown }) => {
    const renderer = detail as { isWebGLRenderer?: boolean; render?: (s: unknown, c: unknown) => unknown; domElement?: HTMLElement; getRenderTarget?: () => unknown };
    if (!renderer.isWebGLRenderer || !renderer.render) return;
    const orig = renderer.render.bind(renderer);
    renderer.render = (scene, camera) => {
      const r = orig(scene, camera);
      if (!renderer.domElement?.isConnected || renderer.getRenderTarget?.()) return r;
      const sc = scene as { isScene?: boolean; traverse?: (cb: (o: { userData?: { itemId?: string } }) => void) => void };
      if (!sc.isScene) return r;
      Object.assign(m, {scene, camera});
      m.renders++;
      m.counter=null;
      m.details=(scene as import('three').Scene).getObjectByName('RoomDetails');
      m.details?.traverseVisible(obj=>{
        const mat=(obj as import('three').Mesh).material;
        if(mat && !Array.isArray(mat) && mat.name==='Kitchen worktop')
          m.counter=(mat as import('three').MeshStandardMaterial).color.getHex();
      });
      m.viewWidth = innerWidth;
      m.cameraX = (camera as { position: { x: number } }).position.x;
      m.cameraZ = (camera as { position: { z: number } }).position.z;
      m.cameraY = (camera as { position: { y: number } }).position.y;
      if (m.firstScene === null) m.firstScene = performance.now();
      const ids = new Set<string>();
      sc.traverse?.(o => { if (o.userData?.itemId) ids.add(o.userData.itemId); });
      m.count = ids.size;
      if (m.complete === null && ids.size >= 13) m.complete = performance.now();
      return r;
    };
  });
};

async function waitForScene(page: Page, timeout = 45000) {
  await page.waitForFunction(() => {
    const b = (window as unknown as { __bench?: { complete: number | null } }).__bench;
    return b !== undefined && b.complete !== null;
  }, undefined, { timeout });
}

/** 打开指定面板：抽屉未开走外部入口；已开走抽屉内 tab（真实用户路径） */
async function openTab(page: Page, tab: 'edit' | 'plans' | 'archive') {
  const drawerOpen = await page.evaluate(() => document.getElementById('side-drawer')?.classList.contains('open'));
  const sel = drawerOpen
    ? `#side-drawer .drawer-tab[data-tab="${tab}"]`
    : tab === 'edit' ? '[data-workspace="staging"]' : `#panel-entries button[data-tab="${tab}"]`;
  await page.locator(sel).click();
  await page.waitForFunction(t => {
    const pane = document.querySelector(`.drawer-pane[data-tab="${t}"]`);
    return pane?.classList.contains('active');
  }, tab, { timeout: 10000 });
}

// =====================================================================

// Run the two profiles sequentially to keep the test servers isolated, even
// when both must use the same explicit loopback port.
const port = Number(process.env.E2E_PORT ?? 0);
const publicSrv = staticServer(distPublic);
await new Promise<void>(r => publicSrv.listen(port, '127.0.0.1', r));
const PUB = `http://127.0.0.1:${(publicSrv.address() as { port: number }).port}/`;
// Replay only the generated public query and fragment on the test origin.
function localShare(url: string) {
  const { pathname, search, hash } = new URL(url);
  eq(pathname, '/', '分享入口路径');
  return PUB + search + hash;
}

const browser = await chromium.launch({
  ...(chrome ? { executablePath: chrome } : { channel: 'chrome' }),
  headless: true,
  args: process.platform === 'darwin'
    ? ['--use-gl=angle', '--use-angle=metal', '--enable-gpu']
    : ['--enable-unsafe-swiftshader', '--no-first-run'],
});

async function newPage(opts: { viewport?: { width: number; height: number }; mobile?: boolean; storage?: Record<string, string>; noAutoDialog?: boolean } = {}) {
  const ctx = await browser.newContext({
    viewport: opts.viewport ?? { width: 1280, height: 850 },
    ...(opts.mobile ? { isMobile: true, hasTouch: true } : {})
  });
  if (opts.storage) {
    await ctx.addInitScript((seed: Record<string, string>) => {
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
    }, opts.storage);
  }
  await ctx.addInitScript(OBSERVER);
  const page = await ctx.newPage();
  if (!opts.noAutoDialog) page.on('dialog', d => { void d.accept().catch(() => {}); });
  return { ctx, page };
}

console.log('== 公开版（dist/）==');

await test('公开站无登录门：直达可交互、无密码表单/认证请求', async () => {
  const { ctx, page } = await newPage();
  const authHits: string[] = [];
  page.on('request', req => { if (req.url().includes('__access') || req.url().includes('login')) authHits.push(req.url()); });
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  eq(authHits.length, 0, '出现了认证请求');
  eq(await page.locator('input[type="password"]').count(), 0, '存在密码输入框');
  // The inline bundle contains optional HA settings. Check the actual entry UI.
  eq(await page.locator('form[action*="login"],input[autocomplete="current-password"]').count(), 0, '出现登录表单');
  ok(!/password|输入密码|请登录/i.test(await page.locator('body').innerText()), '出现登录提示');
  await ctx.close();
});

await test('公开站无私密披露：渲染文本无身份词，私密文件 404', async () => {
  const { ctx, page } = await newPage();
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  const text = await page.evaluate(() => document.body.innerText);
  for (const word of ['sample-private-project', 'private-unit-id', '家庭档案', '水电', 'private-owner-id', '/Users/']) {
    ok(!text.includes(word), `页面文本泄漏 "${word}"`);
  }
  eq(await page.title(), '我的 3D 家居 · 户型软装预览', '公开 title');
  for (const secretPath of ['/data/archive.json', '/reference/private-floor-plan.png', '/private.html']) {
    const status = await page.evaluate(async p => (await fetch(p)).status, secretPath);
    eq(status, 404, `私密路径 ${secretPath} 应 404`);
  }
  await ctx.close();
});

await test('场景 13 件家具齐全；导航点击切换房间', async () => {
  const { ctx, page } = await newPage({ viewport: { width: 390, height: 844 }, mobile: true });
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  eq(await page.evaluate(() => (window as unknown as { __bench: { count: number } }).__bench.count), 13, '场景家具数');
  await page.locator('[data-room="living"]').click();
  await page.waitForFunction(() => document.querySelector('[data-room="living"]')?.classList.contains('active'));
  await page.locator('[data-room="master_bedroom"]').click();
  await page.waitForFunction(() => document.querySelector('[data-room="master_bedroom"]')?.classList.contains('active'));
  await ctx.close();
});

await test('轻点标签进入房间，拖动不换房，净览退出后保留视图和图层', async () => {
  const { ctx, page } = await newPage({ viewport: { width: 390, height: 844 }, mobile: true });
  try {
    await page.goto(PUB + '?labels=1');
    await waitForScene(page);
    const label = page.locator('[data-target-room="master_bedroom"]');
    const rect = await label.boundingBox();
    ok(rect, '主卧标签可见');
    await page.touchscreen.tap(rect!.x + rect!.width / 2, rect!.y + rect!.height / 2);
    eq(await page.locator('#current-mode').innerText(), '主卧');
    await page.locator('#btn-fit').tap();
    await page.mouse.move(90, 320);
    await page.mouse.down();
    await page.mouse.move(245, 440, { steps: 5 });
    await page.mouse.up();
    eq(await page.locator('#current-mode').innerText(), '主卧');
    for (const id of ['#btn-toggle-walls', '#btn-fittings', '#btn-focus']) await page.locator(id).tap();
    ok(await page.locator('#room-nav').isHidden(), '净览隐藏房间栏');
    await page.keyboard.press('Escape');
    ok(await page.locator('#room-nav').isVisible(), '退出净览恢复房间栏');
    eq(await page.locator('#btn-toggle-walls').getAttribute('aria-pressed'), 'true');
    eq(await page.locator('#btn-fittings').getAttribute('aria-pressed'), 'false');
    eq(await page.locator('#current-mode').innerText(), '主卧');
  } finally { await ctx.close(); }
});

await test('竖屏窗口高度或宽度变化后，真实总览镜头仍能看见整屋', async () => {
  const { ctx, page } = await newPage({ viewport: { width: 320, height: 660 }, mobile: true });
  try {
    await page.goto(PUB);
    await waitForScene(page);
    const initialHeight = await page.evaluate(() => window.__bench.cameraY);
    for (const width of [330, 390, 321, 360]) {
      await page.setViewportSize({ width, height: 660 + width % 20 });
      await page.waitForFunction(w => window.__bench.viewWidth === w, width);
      const height = await page.evaluate(() => window.__bench.cameraY);
      ok(height > initialHeight * 0.7 && height < initialHeight * 1.2, '窗口变化把镜头拉离全屋取景位置');
    }
  } finally { await ctx.close(); }
});

await test('手机横竖屏看全屋：画布避开工具栏，平面图可按房间切换', async () => {
  const { ctx, page } = await newPage({ viewport: { width: 390, height: 844 }, mobile: true });
  try {
    await page.goto(PUB);
    await waitForScene(page);
    for (const viewport of [{ width: 320, height: 568 }, { width: 667, height: 375 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.waitForFunction(() => {
        const r = document.querySelector('canvas')!.getBoundingClientRect();
        const hud = document.querySelector('.hud')!.getBoundingClientRect();
        const rooms = document.querySelector('#room-nav')!.getBoundingClientRect();
        return r.height > 100 && r.top >= hud.bottom - 1 && r.bottom <= rooms.top + 1;
      });
      const room = page.locator('#room-nav [data-room="living"]');
      await room.tap();
      await page.locator('#btn-toggle-view').tap();
      eq(await page.locator('body').getAttribute('data-view'), 'top', '进入平面视图');
      eq(await room.getAttribute('aria-pressed'), 'true', '切换视角应保留当前房间');
      const balcony = page.locator('#room-nav [data-room="balcony_living"]');
      await balcony.tap();
      eq(await page.locator('#current-mode').innerText(), '阳台', '平面图可以切换到最后一个房间');
      await page.locator('#btn-iso').tap();
      eq(await balcony.getAttribute('aria-pressed'), 'true', '返回 3D 后仍选中阳台');
      await page.locator('#room-nav [data-room="__all__"]').tap();
    }
  } finally { await ctx.close(); }
});

await test('横向选房时全屋保持独立，停靠后的标签可触选，键盘焦点能滚回', async () => {
  const {ctx,page}=await newPage({viewport:{width:390,height:568},mobile:true});
  try {
    await page.goto(PUB);
    await waitForScene(page);
    const all=page.locator('#room-nav [data-room=__all__]');
    const living=page.locator('#room-nav [data-room=living]');
    for(const height of [568,844]){
      await page.setViewportSize({width:390,height});
      await page.waitForFunction(()=>window.__bench.viewWidth===390 && document.querySelector('#room-nav')!.clientHeight>0);
      const fixed=(await all.boundingBox())!;
      const strip=page.locator('#room-nav .room-strip');
      await strip.evaluate(el=>{el.scrollLeft=45});
      const master=page.locator('#room-nav [data-room=master_bedroom]');
      const list=(await strip.boundingBox())!, part=(await master.boundingBox())!;
      eq((await all.boundingBox())!.x,fixed.x,'全屋跟随列表移动');
      ok(fixed.x+fixed.width<=list.x && Math.abs(part.x-list.x)<1 && part.width>=44,'标签没有独立裁剪');
      await page.touchscreen.tap(list.x+5,part.y+part.height/2);
      eq(await master.getAttribute('aria-pressed'),'true','标签边缘误触全屋');
      await strip.evaluate(el=>{el.scrollLeft=el.scrollWidth});
      await all.tap();
      eq(await all.getAttribute('aria-pressed'),'true','全屋在列表末尾不可用');
      await all.focus();
      await strip.evaluate(el=>{el.scrollLeft=el.scrollWidth});
      await page.keyboard.press('Tab');
      ok(await living.evaluate(el=>el===document.activeElement && el.getBoundingClientRect().left>=el.parentElement!.getBoundingClientRect().left),'键盘焦点停在裁切区域');
    }
  } finally {await ctx.close();}
});

await test('房间栏完整放下时位置稳定，触摸和鼠标均能点中原位置', async () => {
  for(const mobile of [true,false]){
    const viewport=mobile ? {width:844,height:390} : {width:1440,height:900};
    const {ctx,page}=await newPage({viewport,mobile});
    try {
      await page.goto(PUB);
      await waitForScene(page);
      const master=page.locator('#room-nav [data-room=master_bedroom]');
      const points=await master.evaluate(async node=>{
        const samples=[];
        for(let i=0;i<12;i++){
          await new Promise(requestAnimationFrame);
          const b=node.getBoundingClientRect();
          samples.push([b.x+b.width/2,b.y+b.height/2]);
        }
        return samples;
      });
      const [x,y]=points[0];
      ok(points.every(p=>p[0]===x && p[1]===y),'房间栏在完整宽度和多余留白之间反复跳动');
      if(mobile)await page.touchscreen.tap(x,y);
      else await page.mouse.click(x,y);
      eq(await master.getAttribute('aria-pressed'),'true','房间标签位置漂移导致误触');
    } finally {await ctx.close();}
  }
});

await test('按图预览不写方案，十个空间可从图纸进入，模型只按需加载一次', async () => {
  const {ctx,page}=await newPage();
  const errors:string[]=[];
  let downloads=0;
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().endsWith('/models/interior.glb'))downloads++;});
  try {
    await page.goto(PUB);
    await waitForScene(page);
    const saved=()=>page.evaluate(()=>localStorage.getItem('home3d.planStore.v1'));
    const before=await saved();
    await page.click('#btn-cad');
    await page.click('#btn-drawing');
    const rooms=await page.locator('[data-space]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-space')));
    eq(rooms.length,10,'可进入房间数');
    await page.click('#btn-toggle-view');
    eq(downloads,0,'平面预览不需要室内模型');
    for(const id of rooms){
      await page.locator('[data-space="'+id+'"] text').click();
      await page.waitForSelector('body.inside-room');
      await page.waitForFunction(()=>Math.abs(window.__bench.cameraY-1.49)<.01);
      eq(await page.locator('#room-nav .active').getAttribute('data-room'),id,'选中房间');
      if(id==='kitchen'){
        await page.click('#btn-sun');
        await page.click('[data-hour="21"]');
        ok((await page.innerText('.sun-facts')).includes('太阳已落下'),'夜景提示');
        await page.click('.light-tabs button:last-child');
        await page.click('[data-finish="Kitchen worktop"]:last-child');
        await page.waitForFunction(()=>window.__bench.counter===0x464343);
        await page.click('.sun-head > button');
      }
      await page.click('#btn-leave');
      await page.waitForSelector('body.view-paper');
    }
    await page.click('#btn-white');
    eq(await page.locator('#btn-white').getAttribute('aria-pressed'),'true','切换白模');
    await page.click('#btn-iso');
    await page.waitForFunction(()=>window.__bench.counter===0x464343);
    await page.click('button[data-workspace="staging"]');
    await page.waitForFunction(()=>window.__bench.counter===null && window.__bench.count===13);
    eq(await saved(),before,'预览污染原方案');
    eq(downloads,1,'重复下载室内模型');
    eq(errors.length,0,errors.join('；'));
  } finally {await ctx.close();}
});

await test('按住漫游按钮边缘仍命中原按钮，光照时间与预设分离', async () => {
  for (const mobile of [true,false]) {
    const viewport = mobile ? {width:390,height:568} : {width:1440,height:900};
    const {ctx,page} = await newPage({viewport,mobile});
    try {
      await page.goto(PUB);
      await waitForScene(page);
      const input = await ctx.newCDPSession(page);
      const press = async (id:string) => {
        const button = page.locator(id);
        const r = (await button.boundingBox())!;
        const x = Math.round(r.x+r.width-1), y = Math.round(r.y+r.height/2);
        if (mobile) await input.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
        else { await page.mouse.move(x,y); await page.mouse.down(); }
        await page.waitForTimeout(140);
        const held = await button.evaluate((node,[x,y])=>{
          const b = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(x,y)) && b.height>=44 && b.width>=44;
        },[x,y]);
        if (mobile) await input.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        else await page.mouse.up();
        ok(held,id+' 按压时热区收缩');
      };
      await press('#btn-enter');
      await page.waitForSelector('#btn-leave');
      await press('#btn-sun');
      await page.waitForSelector('#sun-hour');
      const slider = (await page.locator('#sun-hour').boundingBox())!;
      const morning = (await page.locator('[data-hour="8.5"]').boundingBox())!;
      ok(morning.y >= slider.y + slider.height + 2, '预设贴住时间滑块');
      if (mobile) {
        await page.touchscreen.tap(79,484);
        eq(await page.inputValue('#sun-hour'),'3.25','时间滑块底边串到晨光');
        await page.tap('[data-hour="8.5"]');
        eq(await page.inputValue('#sun-hour'),'8.5','晨光预设不可用');
      }
      await page.keyboard.press('Escape');
      await page.waitForSelector('#sun-panel',{state:'hidden'});
      await press('#btn-leave');
      await page.waitForSelector('#btn-enter');
      if (mobile) {
        await page.tap('[data-workspace=staging]');
        const project = page.locator('.project-entry');
        await project.tap({trial:true});
        const r = (await project.boundingBox())!;
        const x=Math.round(r.x+r.width/2), y=Math.floor(r.y+r.height)-1;
        await input.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
        await page.waitForTimeout(140);
        const fullHeight=await project.evaluate(node=>{
          const b=node.getBoundingClientRect();
          return Array.from({length:44},(_,i)=>node.contains(document.elementFromPoint(b.x+b.width/2,b.y+i+.5))).every(Boolean);
        });
        await input.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        ok(fullHeight,'切换项目热区被下方工具遮住');
        await page.waitForSelector('dialog[open]');
      }
    } finally { await ctx.close(); }
  }
});

await test('短横屏鼠标可从软装抽屉首行切换项目', async () => {
  const {ctx,page}=await newPage({viewport:{width:568,height:320},mobile:false});
  try {
    await page.goto(PUB);
    await waitForScene(page);
    await page.click('[data-workspace=staging]');
    const project=page.locator('.project-entry');
    await project.waitFor();
    const r=(await project.boundingBox())!;
    ok(r.y>=0 && r.y+r.height<=320 && r.height>=44,'软装抽屉首行越出短横屏');
    const x=Math.round(r.x+r.width/2), y=Math.floor(r.y+r.height)-1;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.waitForTimeout(140);
    const hit=await project.evaluate((node,[x,y])=>node.contains(document.elementFromPoint(x,y)),[x,y]);
    await page.mouse.up();
    ok(hit,'项目按钮下缘被遮挡');
    await page.waitForSelector('dialog[open]');
  } finally { await ctx.close(); }
});

await test('放大平面后跨房返回，键盘焦点随裁切窗口和旋转保持可见', async () => {
  for (const mobile of [true,false]) {
    const viewport = mobile ? {width:390,height:568} : {width:1440,height:900};
    const {ctx,page} = await newPage({viewport,mobile});
    try {
      await page.goto(PUB);
      await waitForScene(page);
      await page.click('#btn-toggle-view');
      await page.click('#room-nav [data-room=master_bedroom]');
      const master = page.locator('[data-space=master_bedroom]');
      const framed = await page.getAttribute('.plan-board > svg','viewBox');
      await master.press('Enter');
      await page.waitForSelector('#btn-leave:focus');
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-space=master_bedroom]:focus');
      eq(await page.getAttribute('.plan-board > svg','viewBox'),framed,'原房间回焦不应丢失缩放');
      await page.keyboard.press('Enter');
      await page.locator('.room-locator select').selectOption('kitchen');
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-space=kitchen].chosen:focus');
      const inFrame = () => {
        const el = document.activeElement;
        if (!el?.matches('[data-space]')) return false;
        const r = el.getBoundingClientRect(), v = el.closest('svg')!.getBoundingClientRect();
        const label = el.querySelector('text')!.getBoundingClientRect();
        return r.left>=v.left && r.right<=v.right && r.top>=v.top && r.bottom<=v.bottom &&
          el.contains(document.elementFromPoint(label.x+label.width/2,label.y+label.height/2));
      };
      await page.waitForFunction(inFrame);
      if (mobile) {
        await page.setViewportSize({width:568,height:390});
        await page.waitForFunction(inFrame);
      }
      for (const key of ['Tab','Tab','Shift+Tab','Shift+Tab']) {
        await page.keyboard.press(key);
        ok(await page.evaluate(inFrame),key+' 聚焦了图纸之外的房间');
      }
      await page.waitForSelector('[data-space=kitchen]:focus');
    } finally { await ctx.close(); }
  }
});

await test('短屏漫游：平面图操作不压住房间，光照与室内退出时归还键盘焦点', async () => {
  const { ctx, page } = await newPage({ viewport: { width: 390, height: 568 }, mobile: true });
  try {
    await page.goto(PUB);
    await waitForScene(page);
    await page.tap('#btn-toggle-view');
    const sheet = await page.locator('.plan-board > svg').boundingBox();
    const action = await page.locator('#btn-drawing').boundingBox();
    ok(sheet && action && action.y + action.height <= sheet.y, '布置操作遮盖平面图');
    const study = page.locator('[data-space=study]');
    await study.press('Enter');
    await page.waitForSelector('#btn-leave:focus');
    await page.locator('#btn-sun').press('Enter');
    await page.waitForSelector('.light-tabs button:focus');
    await page.tap('[data-hour="21"]');
    await page.tap('.sun-panel summary');
    await page.locator('#sun-latitude').press('Home');
    ok((await page.innerText('.sun-panel summary')).includes('75°S'), '纬度仍显示为默认估算');
    const small = await page.locator('.sun-panel :is(button,input,summary):visible').evaluateAll(nodes =>
      nodes.filter(n => n.getBoundingClientRect().height < 44 || n.getBoundingClientRect().width < 44)
        .map(n => n.id || n.textContent));
    eq(small.length, 0, '光照控件尺寸不足 ' + small.join(','));
    await page.keyboard.press('Escape');
    await page.waitForSelector('#btn-sun:focus');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-space=study]:focus');
    await page.tap('#btn-cad');
    const readable = await page.locator('.plan-board > svg > g:first-child text').evaluateAll(labels => {
      const area = labels[0].closest('svg')!.getBoundingClientRect();
      return labels.length > 0 && labels.every(label => {
        const r = label.getBoundingClientRect();
        return Math.min(r.width,r.height) >= 10 && r.top >= area.top && r.bottom <= area.bottom;
      });
    });
    ok(readable, 'CAD 默认视图尺寸过小或裁切');
    await page.locator('.plan-board .room-picker').selectOption('bath_second_wet');
    await page.waitForSelector('#btn-leave:focus');
    await page.locator('.room-locator .room-picker').selectOption('bath_second_dry');
    await page.waitForSelector('#room-nav [data-room=bath_second_dry].active');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-space=bath_second_dry]:focus');
  } finally { await ctx.close(); }
});

await test('无可移动站位时不进柜体，保留原房间选择和本地方案', async () => {
  const key = 'home3d.planStore.v1';
  const cabinet = {id:'demo',assetId:'wardrobe',roomId:'bath_second_wet',x:-2.26,z:-6,w:1.25,d:.8,h:2.2,rotY:0};
  const draft = JSON.stringify({version:1,plans:[],legacyMigrated:true,currentPlanId:null,
    autosave:{name:'窄通道',items:[cabinet],dirty:true}});
  const {ctx,page} = await newPage({viewport:{width:390,height:568},mobile:true,storage:{[key]:draft}});
  try {
    const payload = {v:1,n:'预览',i:layout.items.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
    await page.goto(PUB+'#plan='+Buffer.from(JSON.stringify(payload)).toString('base64url'));
    await waitForScene(page);
    await page.tap('#btn-toggle-view');
    const picker = page.locator('.plan-board select');
    await picker.selectOption(cabinet.roomId);
    await page.waitForSelector('#btn-leave');
    await page.tap('#share-banner-close');
    await page.waitForSelector('[data-category=station]');
    ok(await picker.isVisible(),'退出分享仍困在本地柜体');
    await page.waitForFunction(()=>{
      const notice=document.querySelector('[data-category=station]')?.getBoundingClientRect();
      return notice && notice.bottom <= document.querySelector('.tools')!.getBoundingClientRect().top;
    });
    await picker.selectOption(cabinet.roomId);
    ok(await picker.isVisible(),'堵死的房间不能进入');
    await picker.selectOption('kitchen');
    const selector = page.locator('.room-locator select');
    await selector.selectOption(cabinet.roomId);
    eq(await selector.inputValue(),'kitchen','失败后切房菜单与站位不一致');
    await page.tap('#room-nav [data-room=bath_second_wet]');
    await page.waitForSelector('#room-nav [data-room=kitchen].active');
    eq(await selector.inputValue(),'kitchen');
    await page.tap('#btn-leave');
    eq(await page.evaluate(k=>localStorage.getItem(k),key),draft,'站位调整修改了本地存档');
  } finally { await ctx.close(); }
});

await test('实景沙发跟随示范位置，旧分享仍显示原位并保留重叠提示', async () => {
  const {ctx,page} = await newPage();
  try {
    const old = layout.items.map(i=>i.id==='f_sofa_1'?{...i,z:-1.75}:i);
    const payload = {v:1,n:'旧版摆放',i:old.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
    await page.goto(PUB+'#plan='+Buffer.from(JSON.stringify(payload)).toString('base64url'));
    await waitForScene(page);
    await page.click('#btn-enter');
    const sofaAt = (z:number) => page.waitForFunction(z=>{
      const sofa = window.__bench.details?.getObjectByName('f_sofa_1');
      if (!sofa?.visible) return false;
      let low=Infinity,high=-Infinity;
      sofa.traverseVisible((o:import('three').Object3D)=>{
        const box=(o as import('three').Mesh).geometry?.boundingBox?.clone().applyMatrix4(o.matrixWorld);
        if (box) {low=Math.min(low,box.min.z);high=Math.max(high,box.max.z);}
      });
      return Math.abs((low+high)/2-z)<.01;
    },z);
    await sofaAt(-1.75);
    await page.click('#share-banner-close');
    await sofaAt(-1.95);
    await page.click('#btn-leave');
    await openTab(page,'plans');
    await page.locator('.drawer-pane[data-tab=plans] input[type=file]').setInputFiles({
      name:'old.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...layout,items:old}))
    });
    await page.waitForSelector('.toast:has-text("已导入")');
    await openTab(page,'edit');
    await page.click('.design-tabs button:nth-child(2)');
    await page.waitForSelector('.design-issues:has-text("17.5 cm")');
  } finally { await ctx.close(); }
});

await test('普通 3D 标签只选房，白模与光照标签直接入室', async () => {
  const {ctx,page} = await newPage({viewport:{width:390,height:844},mobile:true});
  try {
    await page.goto(PUB);
    await waitForScene(page);
    await page.tap('#btn-iso');
    const tapLabel = async () => {
      const box = (await page.locator('.room-label[data-target-room=living]').boundingBox())!;
      await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
    };
    await tapLabel();
    await page.waitForSelector('#room-nav [data-room=living].active');
    await tapLabel();
    ok(!await page.isVisible('#btn-leave'),'重复选房意外进入');
    eq(await page.innerText('#btn-enter'),'进入客厅');
    await page.tap('#btn-enter');
    await page.tap('#btn-leave');
    await page.tap('#btn-white');
    await tapLabel();
    await page.tap('#btn-leave');
    await page.tap('#btn-iso');
    await page.tap('#btn-sun');
    await page.tap('.sun-head > button');
    await tapLabel();
    await page.waitForSelector('#btn-leave');
    eq(await page.innerText('#current-mode'),'客厅');
  } finally { await ctx.close(); }
});

await test('收起调光的当次点击就能取得正确的客厅标签坐标', async () => {
  for (const viewport of [{width:390,height:844},{width:844,height:390}]) {
    const {ctx,page} = await newPage({viewport,mobile:true});
    try {
      await page.goto(PUB);
      await waitForScene(page);
      await page.tap('#btn-iso');
      await page.tap('#room-nav [data-room=living]');
      await page.tap('#btn-enter');
      await page.tap('#btn-leave');
      await page.tap('#btn-sun');
      await page.waitForFunction(() => {
        const box = document.querySelector('#canvas-container')!.getBoundingClientRect();
        const panel = document.querySelector('#sun-panel')!.getBoundingClientRect();
        return box.right <= panel.left || box.bottom <= panel.top;
      });
      const button = page.locator('.sun-head > button');
      await button.evaluate(el => {
        el.addEventListener('click', () => {
          const r = document.querySelector('.room-label[data-target-room=living]')!.getBoundingClientRect();
          el.setAttribute('data-probe', JSON.stringify([r.x+r.width/2,r.y+r.height/2]));
        }, {once:true});
      });
      await button.tap();
      const [x,y] = JSON.parse((await button.getAttribute('data-probe'))!);
      // The old panel and canvas observers could update in successive frames.
      // Replay the original position after both have had a chance to run.
      await page.evaluate(() => new Promise<void>(done =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done())))));
      await page.touchscreen.tap(x,y);
      eq(await page.innerText('#current-mode'),'客厅',viewport.width+' 收起光照后误入其他房间');
      ok(await page.isVisible('#btn-leave'),'收起光照后点标签未进入客厅');
    } finally { await ctx.close(); }
  }
});

await test('短横屏图纸尺寸完整且可放大，净览可收起和恢复摇杆', async () => {
  const {ctx,page} = await newPage({viewport:{width:568,height:320},mobile:true});
  try {
    await page.goto(PUB);
    await waitForScene(page);
    await page.tap('#btn-cad');
    const labels=page.locator('.plan-board > svg > g:first-child text');
    await labels.first().waitFor();
    const bounds=await labels.evaluateAll(nodes=>{
      const v=nodes[0].closest('svg')!.getBoundingClientRect();
      const tools=document.querySelector('.tools')!.getBoundingClientRect();
      return nodes.map(n=>{
        const r=n.getBoundingClientRect();
        return r.top>=v.top && r.bottom<=v.bottom && r.left>=v.left && r.right<=v.right &&
          (r.left>=tools.right || r.bottom<=tools.top);
      });
    });
    ok(bounds.every(Boolean),'横屏标注被裁切或工具遮挡');
    const textSize = () => labels.first().evaluate(n=>n.getBoundingClientRect().height);
    const start=await textSize();
    await page.tap('#btn-zoom-in');
    await page.tap('#btn-zoom-in');
    ok(await textSize() > start,'仅放大线条，尺寸文字未放大');
    await page.locator('.plan-board select').selectOption('living');
    await page.tap('#btn-focus');
    ok(!await page.isVisible('.walk-pad'),'净览未收起摇杆');
    await page.tap('#btn-focus');
    await page.waitForSelector('.walk-pad');
    await page.tap('#btn-leave');
  } finally { await ctx.close(); }
});

await test('短屏分享光照不误存，退出预览立即按本地柜体重新定位', async () => {
  const key = 'home3d.planStore.v1';
  const wardrobe = { id:'cab', assetId:'wardrobe', x:1.28, z:-3.65, w:1.6, d:.59, h:2.28, rotY:0, roomId:'living' };
  const draft = JSON.stringify({version:1, plans:[], legacyMigrated:true, currentPlanId:null,
    autosave:{name:'本地柜体',items:[wardrobe],dirty:true}});
  const { ctx, page } = await newPage({viewport:{width:390,height:568},mobile:true,storage:{[key]:draft}});
  try {
    const share = {v:1,n:'方案一',i:layout.items.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
    await page.goto(PUB + '#plan=' + Buffer.from(JSON.stringify(share)).toString('base64url'));
    await waitForScene(page);
    await page.tap('#btn-enter');
    await page.waitForFunction(()=>Math.abs(window.__bench.cameraZ + 3.65) < .001);
    const banner = page.locator('#share-banner.show');
    for (const id of ['.walk-pad','.room-locator']) {
      const box = await page.locator(id).boundingBox();
      ok(box && box.y + box.height <= (await banner.boundingBox())!.y, id + ' 被横幅遮挡');
    }
    await page.tap('#btn-sun');
    await page.tap('[data-season=summer]');
    await page.tap('[data-season=winter]');
    await page.waitForSelector('[data-season=winter][aria-pressed=true]');
    await page.keyboard.press('Escape');
    await page.tap('#share-banner-close');
    await page.waitForFunction(()=>window.__bench.count === 1 && window.__bench.cameraZ > -3.355);
    eq(await page.evaluate(k=>localStorage.getItem(k),key), draft, '退出预览更改了草稿');
  } finally { await ctx.close(); }
});

await test('模型不可用时保留草稿和件数，恢复载入后撤销缺失标识', async () => {
  const { ctx, page } = await newPage({viewport:{width:390,height:844},mobile:true});
  try {
    const asset = '**/models/sofa_double.glb';
    await page.route(asset, route => route.fulfill({status:404,body:'not found'}));
    await page.goto(PUB);
    await waitForScene(page);
    await openTab(page,'edit');
    await page.tap('[data-asset=sofa_double]');
    await page.waitForSelector('#canvas-container .model-status:visible');
    await page.waitForFunction(()=>JSON.parse(localStorage['home3d.planStore.v1']).autosave?.items.length === 14);
    await openTab(page,'plans');
    ok((await page.innerText('.plan-hero .model-status')).includes('双人沙发'),'方案未标识缺失家具');
    eq(await page.evaluate(()=>window.__bench.count),13,'场景挂载了丢失的模型');
    await page.unroute(asset);
    await openTab(page,'edit');
    await page.tap('[data-asset=plant]');
    await page.waitForFunction(()=>window.__bench.count===15);
    eq(await page.locator('.model-status:visible').count(),0,'恢复后仍显示失败');
  } finally { await ctx.close(); }
});

await test('重复切换 3D 和往返平面图均保留用户的光照与夜景选择', async () => {
  const {ctx,page} = await newPage();
  try {
    await page.goto(PUB);
    await waitForScene(page);
    for (const simulated of [false,true,false]) {
      if (simulated) {
        await page.click('#btn-sun');
        await page.click('[data-hour="13"]');
        await page.keyboard.press('Escape');
      } else if (await page.getAttribute('#btn-sun','aria-pressed') === 'true') {
        await page.click('#btn-sun');
        await page.getByText('恢复原夜景',{exact:true}).click();
      }
      for (const id of ['#btn-iso','#btn-toggle-view','#btn-iso']) await page.click(id);
      eq(await page.getAttribute('#btn-sun','aria-pressed'),String(simulated),'视图切换改写光照');
      if (simulated) ok((await page.innerText('#btn-sun')).includes('13:00'),'丢失已选时段');
    }
  } finally { await ctx.close(); }
});

await test('横屏智能面板可操作，房间、零亮度和缺失读数与实际状态一致', async () => {
  const { ctx, page } = await newPage({ viewport: { width: 844, height: 390 }, mobile: true });
  try {
    await page.goto(PUB);
    await waitForScene(page);
    await page.tap('#smart-entry');
    await page.locator('.sh-room').selectOption('kitchen');
    eq(await page.getAttribute('#room-nav .active', 'data-room'), 'kitchen', '房间未同步');
    await page.locator('.sh-brightness').press('Home');
    eq(await page.getAttribute('.sh-switch', 'aria-checked'), 'false', '零亮度未关灯');
    await page.locator('.sh-kelvin').press('End');
    ok(Number(await page.inputValue('.sh-brightness')) > 0, '模拟开灯后亮度仍为零');
    await page.tap('.sh-head .sh-link');
    await page.locator('dialog select').selectOption('webhook');
    await page.tap('dialog .sh-primary');
    await page.waitForSelector('.sh-head .sh-link:focus');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('smart-home:snapshot', {
      detail: { 'presence.living': false }
    })));
    ok((await page.innerText('.sh-body')).includes('暂无灯光读数'), '缺失灯光状态被显示为关灯');
    ok(await page.locator('.sh-switch').isDisabled(), '只读时仍可控制');
    await page.tap('[data-section=appliances]');
    await page.tap('[data-section=lights]');
  } finally { await ctx.close(); }
});

await test('桌面编辑中缩到手机宽度，保留软装搭配页签和编辑能力', async () => {
  const { ctx, page } = await newPage();
  try {
    await page.goto(PUB);
    await openTab(page, 'edit');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.drawer-pane.active[data-tab="edit"] .stage-list').waitFor();
    eq(await page.locator('body').getAttribute('data-workspace'), 'staging', '缩屏后仍在搭配');
    await page.locator('[data-asset="cat_tree"]').click();
    await page.locator('.stage-selection').waitFor();
    await page.locator('.drawer-close').click();
    await page.locator('#panel-entries [data-tab="plans"]').click();
    await page.locator('input[placeholder^="方案名"]').fill('手机方案');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.locator('.plan-row').waitFor();
    eq(await page.locator('.plan-row').count(), 1, '断点切换后保存方案');
  } finally { await ctx.close(); }
});

await test('按需渲染：空闲时渲染计数不增', async () => {
  const { ctx, page } = await newPage();
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  await page.waitForTimeout(600);
  const before = await page.evaluate(() => (window as unknown as { __bench: { renders: number } }).__bench.renders);
  await page.waitForTimeout(800);
  const after = await page.evaluate(() => (window as unknown as { __bench: { renders: number } }).__bench.renders);
  eq(after, before, '空闲期间产生了渲染帧（应按需渲染）');
  await ctx.close();
});

await test('顶视/等轴切换是原地相机切换，不整页重载', async () => {
  const { ctx, page } = await newPage();
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  const navBefore = await page.evaluate(() => performance.getEntriesByType('navigation').length);
  const rendersBefore = await page.evaluate(() => (window as unknown as { __bench: { renders: number } }).__bench.renders);
  await page.locator('#btn-toggle-view').click();
  // 切换是相机原地切换：更新平面图选中态+ 触发渲染帧
  await page.waitForFunction(before => {
    const b = (window as unknown as { __bench: { renders: number } }).__bench;
    const btn = document.querySelector('#btn-toggle-view');
    return b.renders > before && btn?.getAttribute('aria-pressed') === 'true';
  }, rendersBefore, { timeout: 10000 });
  const navAfter = await page.evaluate(() => performance.getEntriesByType('navigation').length);
  eq(navAfter, navBefore, '视角切换导致整页 reload');
  await ctx.close();
});

await test('桌面编辑：放置家具 → undo 撤销 → redo 恢复', async () => {
  const { ctx, page } = await newPage();
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  await openTab(page, 'edit');
  await page.waitForSelector('.stage-list');

  // 件数以「方案」面板的状态行为准（“N 件家具”）
  const readCount = async () => {
    await openTab(page, 'plans');
    const t = await page.locator('.drawer-pane[data-tab="plans"] .panel-hint').first().textContent();
    return Number(/(\d+) 件/.exec(t ?? '')?.[1] ?? -1);
  };
  const base = await readCount();
  eq(base, 13, '初始应 13 件');

  await openTab(page, 'edit');
  await page.locator('[data-asset="floor_lamp"]').click();
  eq(await readCount(), 14, '放置后件数未 +1');

  await openTab(page, 'edit');
  await page.locator('.drawer-pane[data-tab="edit"] button:has-text("撤销")').click();
  eq(await readCount(), 13, 'undo 未撤销放置');

  await openTab(page, 'edit');
  await page.locator('.drawer-pane[data-tab="edit"] button:has-text("重做")').click();
  eq(await readCount(), 14, 'redo 未恢复');
  await ctx.close();
});

await test('多方案：保存/加载/删除/重名覆盖', async () => {
  const { ctx, page } = await newPage();
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  await openTab(page, 'plans');
  const nameInput = page.locator('input[placeholder*="方案名"]');
  const saveBtn = page.locator('.drawer-pane[data-tab="plans"] .panel-row button:has-text("保存")');
  await nameInput.fill('方案一');
  await saveBtn.click();
  await page.waitForSelector('.plan-row');
  eq(await page.locator('.plan-row').count(), 1, '保存后列表应有 1 条');

  // 重名保存 → confirm（自动接受）→ 覆盖而非新增
  await nameInput.fill('方案一');
  await saveBtn.click();
  await page.waitForTimeout(300);
  eq(await page.locator('.plan-row').count(), 1, '同名保存应覆盖不新增');

  await nameInput.fill('方案二');
  await saveBtn.click();
  await page.waitForFunction(() => document.querySelectorAll('.plan-row').length === 2);
  await page.locator('.plan-row').filter({ hasText: '方案一' }).locator('button:has-text("加载")').click();
  await page.waitForTimeout(300);
  await page.locator('.plan-row').filter({ hasText: '方案二' }).locator('button:has-text("删除")').click();
  await page.waitForFunction(() => document.querySelectorAll('.plan-row').length === 1);
  eq(await page.locator('.plan-row').count(), 1, '删除后剩 1 条');
  await ctx.close();
});

await test('H03：重名覆盖确认「取消」时零写入（A 不被 B 覆盖）', async () => {
  const { ctx, page } = await newPage({ noAutoDialog: true });
  // 仅对「覆盖同名方案」的确认框选择取消；其余 confirm（保存确认无）默认接受
  page.on('dialog', d => {
    void (d.message().includes('覆盖') ? d.dismiss() : d.accept());
  });
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  await openTab(page, 'plans');
  const nameInput = page.locator('input[placeholder*="方案名"]');
  const saveBtn = page.locator('.drawer-pane[data-tab="plans"] .panel-row button:has-text("保存")');
  await nameInput.fill('A');
  await saveBtn.click();
  await page.waitForSelector('.plan-row');
  // 加载 A → 改动（+1 件）→ 输入新名 B 保存 → 另存新方案；再输 A 重名 → confirm 取消 → A 原样
  await openTab(page, 'edit');
  await page.locator('[data-asset="floor_lamp"]').click();
  await openTab(page, 'plans');
  await nameInput.fill('B');
  await saveBtn.click();
  await page.waitForFunction(() => document.querySelectorAll('.plan-row').length === 2);

  await nameInput.fill('A');
  // 该 confirm 被「取消」：覆盖其它同名方案须确认，取消零写入
  await saveBtn.click();
  await page.waitForTimeout(300);
  // A 仍是 13 件（未被 B 的 14 件覆盖）
  const metaA = await page.locator('.plan-row').filter({ hasText: 'A' }).locator('.plan-meta').first().textContent();
  ok(/13 件/.test(metaA ?? ''), `取消覆盖后 A 应保持 13 件，实际「${metaA}」`);
  eq(await page.locator('.plan-row').count(), 2, '取消后不应新增方案');
  await ctx.close();
});

await test('分享链接：生成 → 新访客只读预览 → 另存解除只读', async () => {
  const { ctx, page } = await newPage();
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  await openTab(page, 'plans');
  await page.locator('button:has-text("生成分享链接")').click();
  await page.waitForSelector('.share-box input');
  const shareUrl = await page.locator('.share-input').inputValue();
  ok(shareUrl.includes('#plan='), '分享 URL 缺 #plan=');
  ok(shareUrl.length < 8192, '分享 URL 过长');
  await ctx.close();

  // 新访客（干净存储）打开分享链接
  const guest = await newPage();
  await guest.page.goto(localShare(shareUrl), { waitUntil: 'commit' });
  await waitForScene(guest.page);
  await guest.page.waitForSelector('#share-banner.show');
  await openTab(guest.page, 'edit');
  const tools = guest.page.locator('.stage-tools');
  const add = guest.page.locator('[data-asset="cat_tree"]');
  const remove = guest.page.getByRole('button', { name: '删除这件家具' });
  ok(await guest.page.locator('.staging-panel .empty-note').isVisible(), '分享预览缺少只读提示');
  ok(await tools.isHidden() && await add.isHidden() && await remove.isHidden(), '分享预览不应开放编辑控件');
  await guest.page.locator('#share-banner-save').click();
  await guest.page.locator('#share-banner').waitFor({ state:'hidden' });
  ok(await tools.isVisible() && await add.isEnabled(), '另存后应可编辑');
  await add.click();
  await remove.click();
  await openTab(guest.page,'plans');
  ok((await guest.page.locator('.plan-hero .panel-hint').innerText()).includes('13 件家具'), '另存后增删未还原');
  await guest.ctx.close();
});

await test('H04：分享预览未另存时——关闭横幅/刷新都不写本地（A 与命名表原样）', async () => {
  // 访客带着已有本地方案 A 打开分享 B
  const { ctx, page } = await newPage();
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  await openTab(page, 'plans');
  await page.locator('input[placeholder*="方案名"]').fill('A');
  await page.locator('.drawer-pane[data-tab="plans"] .panel-row button:has-text("保存")').click();
  await page.waitForSelector('.plan-row');
  await page.waitForTimeout(1200); // 等保存触发的 autosave（debounce 800ms）落盘，之后再取基线
  const storeBefore = await page.evaluate(() => localStorage.getItem('home3d.planStore.v1'));

  // 打开分享（模拟收到别人的分享）
  await openTab(page, 'plans');
  await page.locator('button:has-text("生成分享链接")').click();
  await page.waitForSelector('.share-box input');
  const shareUrl = await page.locator('.share-input').inputValue();
  await page.goto(localShare(shareUrl), { waitUntil: 'commit' });
  await waitForScene(page);
  await page.waitForSelector('#share-banner.show');

  // 关闭横幅：不写本地
  await page.locator('#share-banner-close').click();
  await page.waitForFunction(() => !document.getElementById('share-banner')?.classList.contains('show'));
  const storeAfterClose = await page.evaluate(() => localStorage.getItem('home3d.planStore.v1'));
  eq(storeAfterClose, storeBefore, '关闭分享横幅写入了本地存储');

  // 再次进入分享（hash 回放）→ 刷新：仍是 A（未另存不持久化 B）
  await page.goto(localShare(shareUrl), { waitUntil: 'commit' });
  await waitForScene(page);
  await page.reload({ waitUntil: 'commit' });
  await waitForScene(page);
  const restored = await page.evaluate(() => {
    const raw = localStorage.getItem('home3d.planStore.v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { autosave: { items: unknown[] } | null; plans: { name: string }[] };
    return { autosaveItems: parsed.autosave?.items.length ?? null, planNames: parsed.plans.map(p => p.name) };
  });
  // 刷新后回到本地 A（13 件 + 方案 A；分享 B 未被写入）
  eq(restored?.planNames.includes('A'), true, '方案 A 丢失');
  ok(!restored?.planNames.some(n => n.includes('分享')), '分享方案被静默写入命名表');
  await ctx.close();
});

await test('H05：同页变更 #plan= hash 触发整页重载回放（不丢布局）', async () => {
  const { ctx, page } = await newPage();
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  await openTab(page, 'plans');
  await page.locator('button:has-text("生成分享链接")').click();
  await page.waitForSelector('.share-box input');
  const payload = await page.locator('.share-input').inputValue();
  const hash = payload.slice(payload.indexOf('#'));
  await page.evaluate(() => { (window as unknown as { __h05Marker?: number }).__h05Marker = 1; });
  await page.evaluate(h => { location.hash = h; }, hash);
  // 整页 reload：窗口标记随文档销毁而消失
  await page.waitForFunction(() => (window as unknown as { __h05Marker?: number }).__h05Marker === undefined, undefined, { timeout: 15000 });
  await waitForScene(page);
  await page.waitForSelector('#share-banner.show');
  await ctx.close();
});

await test('H11：可观测卫生——favicon 内联、无页面错误/控制台错误', async () => {
  const { ctx, page } = await newPage();
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const faviconReqs: string[] = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('request', r => { if (r.url().includes('favicon')) faviconReqs.push(r.url()); });
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  await page.locator('[data-room="living"]').click();
  await page.waitForTimeout(400);
  eq(faviconReqs.length, 0, 'favicon 走了网络请求（应内联 data: URI）');
  eq(pageErrors.length, 0, `页面错误：${pageErrors.join(' | ')}`);
  eq(consoleErrors.length, 0, `控制台错误：${consoleErrors.join(' | ')}`);
  await ctx.close();
});

const planKey = 'home3d.planStore.v1';

// The gate is a separate client of the origin lock. Both real pages must
// queue before either can commit. No timer ordering or patched Storage calls.
async function holdWrites(page: Page) {
  await page.evaluate(k => new Promise<void>(held => {
    void navigator.locks.request(k, () => new Promise<void>(release => {
      window.addEventListener('release-writes', () => release(), { once:true });
      held();
    }));
  }), planKey);
  return () => page.evaluate(() => { window.dispatchEvent(new Event('release-writes')); });
}
async function queued(page: Page, clients: number) {
  // waitForFunction tests the Promise itself for truthiness in some
  // Playwright versions. Wait for the actual lock snapshot on every frame.
  await page.evaluate(async ([key, count]) => {
    const deadline = performance.now() + 4000;
    while (performance.now() < deadline) {
      const { pending } = await navigator.locks.query();
      if (new Set(pending?.filter(lock => lock.name === key).map(lock => lock.clientId)).size >= count) return;
      await new Promise(requestAnimationFrame);
    }
    throw new Error('写锁等待队列未达到预期页数 ' + count);
  }, [planKey, clients] as const);
}

for (const [width,height,guest,mode,touch,dpr] of [
  [844,240,false,'cad',true,2],
  [844,240,true,'toggle-view',true,2],
  [320,480,true,'cad',true,1.25],
  [912,280,false,'cad',false,1.25],
] as const) {
  await test('房名字框与相邻地面分别选房 '+mode+' '+width+'×'+height, async () => {
    const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,isMobile:touch,deviceScaleFactor:dpr});
    try {
      await ctx.addInitScript(OBSERVER);
      const page=await ctx.newPage();
      const share={v:1,n:'房名',i:layout.items.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
      await page.goto(PUB+(guest?'#plan='+Buffer.from(JSON.stringify(share)).toString('base64url'):''));
      await waitForScene(page);
      await page.locator('#btn-'+mode)[touch?'tap':'click']();
      for (const id of ['bath_second_wet','bath_main']) {
        const text=page.locator('[data-space='+id+'] text');
        await text.waitFor({state:'visible'});
        // Both characters can straddle the neighbouring bedroom at overview scale.
        const points=await text.evaluate((el,id)=>{
          const n=el as SVGTextElement, rect=n.getBoundingClientRect();
          const pts=Array.from({length:n.getNumberOfChars()},(_,i)=>{
            const r=n.getExtentOfChar(i);
            const {x,y}=new DOMPoint(r.x+r.width/2,r.y+r.height/2).matrixTransform(n.getScreenCTM()!);
            return {x,y,room:id};
          });
          const x=id==='bath_main'?rect.right+1:rect.left-1,y=rect.y+rect.height/2;
          const under=document.elementFromPoint(x,y);
          const adjacent=under?.closest<SVGGElement>('[data-space]')?.dataset.space;
          if (adjacent && adjacent!==id && under?.tagName==='polygon') pts.push({x,y,room:adjacent});
          return pts;
        },id);
        for (const {x,y,room} of points) {
          if (touch) await page.touchscreen.tap(x,y); else await page.mouse.click(x,y);
          await page.waitForFunction(()=>window.__bench.details?.visible);
          eq(await page.inputValue('.room-locator select'),room,'指向 '+room+' 却进入相邻房间');
          eq(await page.getAttribute('#room-nav .active','data-room'),room,'底栏房间');
          eq(await page.evaluate(()=>document.activeElement?.id),'btn-leave','入室焦点');
          ok(!await page.isVisible('#sun-panel') && await page.getAttribute('#btn-spin','aria-pressed')==='false','调光或环视误启');
          await page.locator('#btn-leave')[touch?'tap':'click']();
          eq(await page.evaluate(()=>document.activeElement?.getAttribute('data-space')),room,'返回房间焦点');
        }
      }
    } finally { await ctx.close(); }
  });
}

await test('短屏 CAD 缩放时房名和两行毫米标注不相交', async () => {
  const {ctx,page}=await newPage({viewport:{width:844,height:240},mobile:true});
  try {
    await page.goto(PUB);
    await waitForScene(page);
    await page.tap('#btn-cad');
    for (const action of ['zoom-out','zoom-out','fit','zoom-in','zoom-in']) {
      await page.tap('#btn-'+action);
      ok(await page.locator('.plan-board > svg').evaluate(svg=>{
        const boxes=Array.from(svg.querySelectorAll('text'),n=>n.getBoundingClientRect());
        return boxes.length===24 && boxes.every((a,i)=>a.width>=10 && a.height>=10 &&
          boxes.slice(0,i).every(b=>b.right<=a.left || a.right<=b.left || b.bottom<=a.top || a.bottom<=b.top));
      }), '缩放后文字重叠 '+action);
    }
  } finally { await ctx.close(); }
});

for (const id of ['study','bath_second_wet']) {
  await test('白模飞行余帧不改变按下时命中的房名 '+id, async () => {
    const ctx=await browser.newContext({viewport:{width:390,height:568},isMobile:true,hasTouch:true,deviceScaleFactor:1.25});
    try {
      await ctx.addInitScript(OBSERVER);
      const page=await ctx.newPage();
      await page.clock.install();
      await page.goto(PUB);
      await waitForScene(page);
      await page.tap('#btn-white');
      // Drive the real flight in animation frames. Keep the sampled label still
      // until touchStart, then let any already queued render run before release.
      await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now())+1000));
      const select=(room:string)=>page.evaluate(key=>document.querySelector<HTMLButtonElement>('[data-room='+key+']')!.click(),room);
      await select(id);
      await page.clock.runFor(640);
      await select('__all__');
      await page.clock.runFor((id==='study'?10:7)*16);
      const tag=page.locator('[data-target-room='+id+']');
      ok(await tag.isVisible(),'起点标签不可见');
      const point=await tag.evaluate((n,room)=>{
        const b=n.getBoundingClientRect();
        return room==='study'?{x:b.left+4,y:b.top+b.height/2}:{x:b.left+b.width/2,y:b.bottom-4};
      },id);
      const cdp=await ctx.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
      await page.clock.runFor(605);
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await page.clock.resume();
      ok(await page.locator('body').evaluate(n=>n.classList.contains('inside-room')),'飞行余帧丢失标签点击');
      await page.waitForFunction(()=>window.__bench.details?.visible,undefined,{timeout:4000});
      eq(await page.inputValue('.room-locator select'),id,'松开时改选了相邻房间');
      eq(await page.evaluate(()=>document.activeElement?.id),'btn-leave','入室焦点');
    } finally { await ctx.close(); }
  });
}

for (const [width,height,dpr,guest,x,y] of [
  [390,568,1.25,false,321,303], [390,568,2,false,323,304],
  [844,240,2,false,712,138], [320,480,2,true,188,225],
] as const) {
  await test('室内小地图按真实落点选房 '+width+'×'+height+' @'+dpr, async () => {
    const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:dpr,hasTouch:true,isMobile:true});
    try {
      await ctx.addInitScript(OBSERVER);
      const page=await ctx.newPage();
      const share={v:1,n:'小地图只读分享'.repeat(5),i:layout.items.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
      await page.goto(PUB+(guest?'#plan='+Buffer.from(JSON.stringify(share)).toString('base64url'):''));
      await waitForScene(page);
      await page.tap('#btn-cad');
      await page.tap('[data-space=bedroom_b] text');
      await page.waitForFunction(()=>window.__bench.details?.visible);
      // The dry bathroom can be the browser's adjusted touch target while the
      // actual point belongs to the living room. Verify the SVG fill separately.
      const dry=await page.evaluate(([x,y])=>{
        const svg=document.querySelector<SVGSVGElement>('.room-locator svg')!;
        const polygons=Array.from(svg.querySelectorAll('polygon'));
        const options=document.querySelector<HTMLSelectElement>('.room-locator select')!.options;
        const ids=Array.from(options,o=>o.value);
        const b=polygons[ids.indexOf('bath_second_dry')].getBoundingClientRect();
        const u=Math.round(b.left+b.width/2),v=Math.round(b.top+b.height/2);
        // A named local function here would capture tsx's Node-side __name helper.
        const inverse=svg.getScreenCTM()!.inverse();
        const [first,second]=[[x,y],[u,v]].map(([px,py])=>{
          const p=new DOMPoint(px,py).matrixTransform(inverse);
          return polygons.flatMap((s,i)=>s.isPointInFill(p)?[ids[i]]:[]).join();
        });
        return {u,v,first,second};
      },[x,y]);
      eq(dry.first,'living','回归点不在客厅内');
      eq(dry.second,'bath_second_dry','反向回归点不在干区内');
      const choose=async (x:number,y:number,id:string)=>{
        await page.touchscreen.tap(x,y);
        await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
        eq(await page.inputValue('.room-locator select'),id,'小地图误选邻房');
        eq(await page.getAttribute('#room-nav .active','data-room'),id,'底栏选房不同步');
        eq(await page.evaluate(()=>document.activeElement?.id),'btn-leave','小地图切房后丢失返回焦点');
        ok(await page.evaluate(()=>{
          const {cameraX,cameraZ,details}=window.__bench;
          const pose=document.querySelector('.room-locator path')!.getAttribute('transform')!;
          return details?.visible && pose.startsWith('translate('+cameraX+' '+cameraZ+')');
        }),'室内镜头和位置标记未同步');
      };
      await choose(x,y,'living');
      await choose(dry.u,dry.v,'bath_second_dry');
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-space=bath_second_dry]:focus');
    } finally {await ctx.close();}
  });
}

for (const [guest,x,y,next] of [[false,276,291,'master_bedroom'],[true,266,273,'entry']] as const) {
  await test('按住小地图旋屏后松开不激活底栏，下一次轻点有效 '+(guest?'分享':'本地'), async()=>{
    const ctx=await browser.newContext({viewport:{width:320,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true});
    try {
      await ctx.addInitScript(OBSERVER);
      const page=await ctx.newPage();
      const share={v:1,n:'小地图只读分享'.repeat(5),i:layout.items.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
      await page.goto(PUB+(guest?'#plan='+Buffer.from(JSON.stringify(share)).toString('base64url'):''));
      await waitForScene(page);
      await page.tap('#btn-cad');
      await page.tap('[data-space=bedroom_b] text');
      await page.waitForFunction(()=>window.__bench.details?.visible);
      const pose=()=>page.evaluate(()=>[window.__bench.cameraX,window.__bench.cameraZ,
        document.querySelector('.room-locator path')!.getAttribute('transform')]);
      const initial=await pose();
      const frames=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      const cdp=await ctx.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
      await page.setViewportSize({width:568,height:320});
      await frames();
      eq(await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-room]')?.dataset.room,[x,y]),'study','未覆盖旋屏后底栏位置');
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await frames();
      eq(await page.inputValue('.room-locator select'),'bedroom_b','松手误切房间');
      eq(await page.getAttribute('#room-nav .active','data-room'),'bedroom_b','底栏误选');
      eq(await page.textContent('#current-mode'),'次卧','房间标题改变');
      eq(await page.evaluate(()=>document.activeElement?.id),'btn-leave','旋屏后丢失返回焦点');
      eq(JSON.stringify(await pose()),JSON.stringify(initial),'镜头或位置标记改变');
      eq(await page.isVisible('#share-banner'),guest,'分享状态改变');
      await page.setViewportSize({width:320,height:568});
      await frames();
      await page.touchscreen.tap(x,y);
      await frames();
      eq(await page.inputValue('.room-locator select'),next,'同点新手势被拦截');
    } finally {await ctx.close();}
  });
}

await test('小地图跨界、双指和取消不切房，下一次主动轻点仅切一次', async()=>{
  const ctx=await browser.newContext({viewport:{width:390,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  try {
    const page=await ctx.newPage();
    await page.goto(PUB);
    await page.waitForSelector('#loading',{state:'detached'});
    await page.tap('#btn-cad');
    await page.tap('[data-space=bedroom_b] text');
    const svg=page.locator('.room-locator svg');
    await svg.waitFor({state:'visible'});
    await page.evaluate(()=>{
      const label=document.querySelector('#current-mode')!;
      document.body.dataset.visits='';
      new MutationObserver(records=>{
        for (const _ of records) document.body.dataset.visits+=label.textContent+'|';
      }).observe(label,{childList:true});
    });
    const cdp=await ctx.newCDPSession(page);
    const send=(type:'touchStart'|'touchMove'|'touchEnd'|'touchCancel',...pts:number[][])=>
      cdp.send('Input.dispatchTouchEvent',{type,touchPoints:pts.map(([x,y],id)=>({x,y,id}))});
    const point=[321,303];
    // Less than a pixel of movement can cross a shared wall.
    await send('touchStart',[325,301.3]);
    await send('touchMove',[325,300.4]);
    await send('touchEnd');
    await send('touchStart',point);
    await send('touchMove',[347,311]);
    await send('touchMove',point);
    await send('touchEnd');
    await send('touchStart',point,[351,314]);
    await send('touchEnd');
    await send('touchStart',point);
    await send('touchCancel');
    eq(await page.getAttribute('body','data-visits'),'','取消手势触发了切房');
    await page.touchscreen.tap(321,303);
    await page.touchscreen.tap(323,298);
    eq(await page.getAttribute('body','data-visits'),'客厅|次卫·干区|','相邻轻点重复或漏切');
    eq(await page.inputValue('.room-locator select'),'bath_second_dry','最终房间错误');
    const picker=page.locator('.room-locator select');
    const mapBox=(await svg.boundingBox())!, selectBox=(await picker.boundingBox())!;
    const x=mapBox.x+mapBox.width/2;
    await page.touchscreen.tap(x,(mapBox.y+mapBox.height+selectBox.y)/2);
    eq(await page.evaluate(()=>document.activeElement?.id),'btn-leave','地图与选房器之间的空隙抢走了焦点');
    await page.touchscreen.tap(x,selectBox.y+2);
    ok(await picker.evaluate(node=>node===document.activeElement),'选房器自身的触摸被拦截');
    eq(await page.getAttribute('body','data-visits'),'客厅|次卫·干区|','空白或打开选房器触发了切房');
  } finally {await ctx.close();}
});

await test('小地图描边不抢鼠标悬停或点击，辅助激活仍可换房',async()=>{
  const ctx=await browser.newContext({viewport:{width:912,height:280}});
  try {
    const page=await ctx.newPage();
    await page.goto(PUB);
    await page.waitForSelector('#loading',{state:'detached'});
    await page.click('#btn-cad');
    await page.click('[data-space=bedroom_b] text');
    const living=page.locator('.room-locator polygon').first();
    const [x,y]=await living.evaluate(node=>{
      const shape=node as SVGPolygonElement;
      const p=shape.points.getItem(0).matrixTransform(shape.getScreenCTM()!);
      return [p.x+3,p.y+.35];
    });
    const fill=await living.evaluate(node=>getComputedStyle(node).fill);
    await page.mouse.move(x,y);
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    ok(await living.evaluate(node=>getComputedStyle(node).fill)!==fill,'描边抢走悬停高亮');
    for (const button of ['middle','right'] as const) {
      await page.mouse.click(x,y,{button});
      eq(await page.inputValue('.room-locator select'),'bedroom_b','非主键触发了换房');
      eq(await page.evaluate(()=>document.activeElement?.id),'btn-leave','非主键移走了返回焦点');
    }
    await page.mouse.click(x,y);
    eq(await page.inputValue('.room-locator select'),'living','描边抢走点击');
    await page.locator('.room-locator polygon').nth(2).dispatchEvent('click',{detail:0});
    eq(await page.inputValue('.room-locator select'),'bedroom_b','无坐标辅助点击失效');
    eq(await page.evaluate(()=>document.activeElement?.id),'btn-leave','未保留返回焦点');
  } finally {await ctx.close();}
});

for (const [width,height,guest,mode,id,next] of [
  [320,480,false,'cad','study','map'],
  [320,480,true,'toggle-view','bath_main','sun'],
  [568,320,false,'toggle-view','bath_second_wet','spin'],
] as const) {
  await test('单次触摸入室不穿透，下一次触摸可操作 '+next, async () => {
    const ctx = await browser.newContext({viewport:{width,height},hasTouch:true,isMobile:true,deviceScaleFactor:2});
    try {
      await ctx.addInitScript(OBSERVER);
      const page = await ctx.newPage();
      const share = {v:1,n:'小屏',i:layout.items.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
      await page.goto(PUB+(guest?'#plan='+Buffer.from(JSON.stringify(share)).toString('base64url'):''));
      await waitForScene(page);
      await page.tap('#btn-'+mode);
      const room = page.locator('[data-space='+id+'] text');
      await room.waitFor({state:'visible'});
      const point = await room.evaluate(node=>{
        const b=node.getBoundingClientRect();
        document.addEventListener('click',event=>{
          if (event.isTrusted && (event.target as Element).closest('.room-locator,.tour-dock'))
            document.body.dataset.extraAction='yes';
        },true);
        return {x:b.x+b.width/2,y:b.y+b.height/2};
      });
      await page.touchscreen.tap(point.x,point.y);
      // Observe the actual indoor frame, after touchend and any compatibility click.
      await page.waitForFunction(()=>window.__bench.details?.visible);
      eq(await page.locator('.room-locator select').inputValue(),id,'房间跳转错误');
      eq(await page.locator('#room-nav .active').getAttribute('data-room'),id,'底栏不一致');
      eq(await page.evaluate(()=>document.activeElement?.id),'btn-leave','未聚焦返回');
      ok(!await page.isVisible('#sun-panel') && await page.getAttribute('#btn-spin','aria-pressed')==='false','误调光或环视');
      eq(await page.getAttribute('body','data-extra-action'),null,'新控件接收了同一触点');
      if (next==='map') {
        await page.touchscreen.tap(point.x,point.y);
        await page.waitForFunction(()=>document.querySelector<HTMLSelectElement>('.room-locator select')!.value==='living');
      } else {
        await page.tap('#btn-'+next);
        await page.waitForSelector(next==='spin'?'#btn-spin[aria-pressed=true]':'#sun-panel:visible');
      }
    } finally { await ctx.close(); }
  });
}

for (const stop of ['Escape','touchCancel','lostpointercapture','drop'] as const) {
  await test('沙发拖动只在正常松手后提交一次 '+stop, async () => {
    const touch=stop==='touchCancel';
    const {ctx,page}=await newPage({viewport:{width:1440,height:900},mobile:touch});
    try {
      await page.goto(PUB);
      await waitForScene(page);
      await openTab(page,'edit');
      await page.click('#btn-toggle-view');
      const point=()=>page.evaluate(()=>{
        const {scene,camera}=window.__bench as unknown as {scene:import('three').Scene;camera:import('three').Camera};
        let sofa!:import('three').Object3D;
        scene.traverse(o=>{if(o.userData.itemId==='f_sofa_1')sofa=o;});
        const v=sofa.position.clone().project(camera);
        const b=document.querySelector('#canvas-container canvas')!.getBoundingClientRect();
        return {x:b.x+(1+v.x)*b.width/2,y:b.y+(1-v.y)*b.height/2,pos:sofa.position.x};
      });
      await page.waitForFunction(()=>window.__bench.cameraY>20 &&
        (window.__bench as unknown as {camera:import('three').OrthographicCamera}).camera.isOrthographicCamera);
      const peer=await ctx.newPage();
      await peer.goto(PUB);
      await waitForScene(peer);
      const before=await peer.evaluate(k=>{
        document.body.dataset.writes='0';
        window.addEventListener('storage',e=>{
          if (e.key?.startsWith(k)) document.body.dataset.writes=String(Number(document.body.dataset.writes)+1);
        });
        return localStorage.getItem(k);
      },planKey);
      await page.bringToFront();
      const start=await point();
      if (stop==='lostpointercapture') await page.locator('#canvas-container canvas').evaluate((n:HTMLCanvasElement)=>{
        n.addEventListener('gotpointercapture',ev=>n.dataset.captured=String(ev.pointerId),{once:true});
      });
      const cdp=await ctx.newCDPSession(page);
      if (touch) {
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:start.x,y:start.y}]});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x-35,y:start.y}]});
      } else {
        await page.mouse.move(start.x,start.y);
        await page.mouse.down();
        await page.mouse.move(start.x-32,start.y,{steps:6});
      }
      const east=page.locator('.stage-fields input').nth(3);
      const moved=Number(await east.inputValue());
      ok(moved<start.pos,'未拖动沙发');
      const untouched=async()=>{
        eq(await peer.evaluate(k=>localStorage.getItem(k),planKey),before,'预览改写了原档');
        eq(await peer.getAttribute('body','data-writes'),'0','有额外存储事件');
      };
      if(stop==='drop') {
        // Cross the autosave deadline in the page while the pointer is still down.
        await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,1100)));
        await untouched();
      }
      if(stop==='Escape') await page.keyboard.press('Escape');
      if(stop==='lostpointercapture') {
        await page.locator('#canvas-container canvas').evaluate((n:HTMLCanvasElement)=>{
          const id=Number(n.dataset.captured);
          if(!n.hasPointerCapture(id))throw new Error('缺少真实的指针捕获');
          n.releasePointerCapture(id);
        });
        await page.mouse.move(start.x-34,start.y);
      }
      if (touch) await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
      else await page.mouse.up();
      if (stop==='drop') await peer.waitForFunction(()=>document.body.dataset.writes!=='0');
      else await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,950)));
      const undo=page.getByRole('button',{name:'撤销',exact:true});
      if(stop==='drop'){
        eq(await peer.getAttribute('body','data-writes'),'1','松手后需恰好一次写入');
        eq(await peer.evaluate(k=>JSON.parse(localStorage[k]).autosave.items.find(
          (it:{id:string})=>it.id==='f_sofa_1').x,planKey),moved,'落点未保存');
        eq((await point()).pos,moved,'落点不一致');
        await undo.click();
        eq(Number(await east.inputValue()),start.pos,'撤销未恢复原位置');
        ok(!await undo.isEnabled(),'一次放下产生多条历史');
        const back=await point();
        await page.mouse.move(back.x,back.y);
        await page.mouse.down();
        await page.mouse.move(back.x-20,back.y,{steps:4});
        ok(Number(await east.inputValue())<start.pos,'撤销后未开始第二次拖动');
        await page.keyboard.press('Escape');
        await page.mouse.up();
        eq(Number(await east.inputValue()),start.pos,'取消第二次拖动后位置不一致');
        ok(!await undo.isEnabled(),'取消第二次拖动改变了历史');
        await page.getByRole('button',{name:'重做',exact:true}).click();
        eq(Number(await east.inputValue()),moved,'重做未恢复落点');
      }else{
        await untouched();
        eq((await point()).pos,start.pos,'取消后模型没有复位');
        eq(Number(await east.inputValue()),start.pos,'取消后面板没有复位');
      }
      ok(await undo.isVisible(),'中断不应关闭抽屉');
      eq(await undo.isEnabled(),stop==='drop','多出撤销记录或丢失落点');
    } finally { await ctx.close(); }
  });
}

await test('持久化草稿取消选择、撤销重做及离开不改写，同源另一页仍能命名保存', async () => {
  const { ctx, page } = await newPage();
  try {
    await page.goto(PUB);
    await waitForScene(page);
    await openTab(page, 'edit');
    await page.click('[data-asset=plant]');
    await page.waitForFunction(k => JSON.parse(localStorage[k]).autosave?.items.length === 14, planKey);
    const other = await ctx.newPage();
    await other.goto(PUB);
    await waitForScene(other);
    await openTab(other, 'plans');
    const raw = await other.evaluate(k => {
      window.addEventListener('storage', e => {
        if (e.key?.startsWith(k)) document.body.dataset.externalWrite = e.key;
      });
      return localStorage[k];
    }, planKey);
    const unchanged = async () => {
      // Cross the real debounce deadline. A write followed by a rollback is also a failure.
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 900)));
      ok(await other.evaluate(([k, before]) => localStorage[k] === before && !document.body.dataset.externalWrite,
        [planKey, raw]), '未改动布局却写入了存档');
    };
    await page.click('.stage-selection .stage-done');
    await unchanged();
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await page.click('.drawer-close');
    await unchanged();
    await page.goto('about:blank');
    ok(!await other.isVisible('.plan-recovery'), '另一页误报冲突');
    eq(await other.evaluate(() => document.body.dataset.externalWrite), undefined, '离页生成了多余副本');
    await other.getByLabel('方案名称').fill('共用草稿');
    await other.getByRole('button', { name:'保存', exact:true }).click();
    await other.locator('.plan-row.current').waitFor();
    await other.reload();
    await waitForScene(other);
    const db = await other.evaluate(k => JSON.parse(localStorage[k]), planKey);
    eq(db.plans[0].name, '共用草稿', '名称未恢复');
    eq(JSON.stringify(db.plans[0].items), JSON.stringify(JSON.parse(raw).autosave.items), '家具未恢复');
    eq(db.autosave, null, '命名后仍有旧草稿');
  } finally { await ctx.close(); }
});

await test('窄屏和短屏触摸控件在分享、净览与室内切换时各有连续热区', async () => {
  const { ctx, page } = await newPage({ mobile:true, viewport:{width:844,height:240} });
  try {
    const cdp = await ctx.newCDPSession(page);
    const hold = async (selector:string, edge = false) => {
      const box = await page.locator(selector).evaluate(n => {
        const b = n.getBoundingClientRect(), x = b.x + b.width/2, y = b.y + b.height/2;
        for (let i = -21.5; i < 22; i++) {
          if (!n.contains(document.elementFromPoint(x+i, y)) || !n.contains(document.elementFromPoint(x, y+i))) return null;
        }
        return {x,y,right:b.right};
      });
      ok(box, selector+' 连续热区不足');
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:edge ? box.right-3 : box.x,y:box.y}]});
      await page.waitForTimeout(140); // keep contact through :active
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    };
    await page.goto(PUB);
    await waitForScene(page);
    await hold('#btn-enter');
    await page.waitForSelector('body.inside-room');
    await hold('#btn-leave');
    await page.setViewportSize({width:320,height:568});
    await hold('#btn-focus', true);
    await page.waitForSelector('body.focus-mode');
    await page.keyboard.press('Escape');
    const preview = {v:1,n:'预览',i:layout.items.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
    await page.setViewportSize({width:320,height:480});
    await page.goto(PUB+'#plan='+Buffer.from(JSON.stringify(preview)).toString('base64url'));
    await page.waitForSelector('#share-banner.show');
    await page.tap('#btn-cad');
    await page.locator('.plan-board select').selectOption('bath_second_wet');
    await hold('#btn-spin');
    await page.waitForSelector('#btn-spin[aria-pressed=true]');
    await hold('#btn-leave');
    await page.waitForSelector('.plan-board[data-paper=cad]');
  } finally { await ctx.close(); }
});

await test('白模与光照标签触摸入室后的兼容鼠标事件不移走键盘焦点', async () => {
  const { ctx, page } = await newPage({ mobile:true, viewport:{width:390,height:568} });
  try {
    for (const mode of ['white','sun']) {
      await page.goto(PUB+'?labels=1');
      await waitForScene(page);
      await page.tap('#btn-'+mode);
      if (mode==='sun') await page.tap('.sun-head > button');
      const b = await page.locator('[data-target-room=living]').first().boundingBox();
      ok(b, '客厅标签不可见');
      await page.touchscreen.tap(b.x+b.width/2,b.y+b.height/2);
      await page.waitForSelector('body.inside-room');
      eq(await page.evaluate(()=>document.activeElement?.id), 'btn-leave', '退出按钮失焦');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      eq(await page.evaluate(()=>document.activeElement?.id), 'btn-leave', '逆向焦点错误');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#btn-enter:focus');
    }
  } finally { await ctx.close(); }
});

await test('超短 CAD 复位后全部房名与毫米标注仍互不相交', async () => {
  const { ctx, page } = await newPage({ viewport:{width:844,height:240} });
  try {
    await page.goto(PUB);
    await waitForScene(page);
    await page.click('#btn-cad');
    for (const [width,height] of [[844,240],[912,280]]) {
      await page.setViewportSize({width,height});
      await page.click('#btn-zoom-in');
      await page.click('#btn-fit');
      ok(await page.locator('.plan-board > svg').evaluate(svg=>{
        const tags=[...svg.querySelectorAll('text')].map(t=>t.getBoundingClientRect());
        return tags.length===24 && tags.every((a,i)=>a.width>=10 && a.height>=10 &&
          tags.slice(0,i).every(b=>b.right<=a.left || b.left>=a.right || b.top>=a.bottom || b.bottom<=a.top));
      }), '房名或尺寸交叠 '+width);
    }
  } finally { await ctx.close(); }
});

await test('桌面双行工具栏与长名分享预览各占独立空间，CAD 和调光可操作', async () => {
  const {ctx,page}=await newPage({ viewport:{width:701,height:531} });
  try {
    const preview={v:1,n:'长名称测试玄关湿区方案'.repeat(3),i:layout.items.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
    await page.goto(PUB+'#plan='+Buffer.from(JSON.stringify(preview)).toString('base64url'));
    await waitForScene(page);
    const clear = async (selector:string) => {
      const hit = await page.locator(selector).evaluateAll(nodes => nodes.length>0 && nodes.every(n=>{
        const b=n.getBoundingClientRect();
        return n.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2));
      }));
      ok(hit,selector+' 被分享预览遮挡');
    };
    await clear('.workspace-switch button:not([hidden]), #share-banner button');
    await page.click('#btn-cad');
    await clear('.plan-board select');
    ok(await page.locator('.plan-board > svg > g:first-child text').evaluateAll(labels=>{
      const picker=document.querySelector('.plan-board select')!.getBoundingClientRect();
      return labels.length===14 && labels.every(n=>{
        const b=n.getBoundingClientRect();
        return b.right<=picker.left || b.left>=picker.right || b.top>=picker.bottom || b.bottom<=picker.top;
      });
    }),'选房压住毫米标注');
    await page.locator('.plan-board select').selectOption('bath_second_wet');
    await page.click('#btn-sun');
    for (const width of [701,1100,1101]) {
      await page.setViewportSize({width,height:531});
      await clear('.sun-head button, .workspace-switch button:not([hidden]), #share-banner button');
    }
    await page.click('.sun-head > button');
    await page.click('#share-banner-close');
    await page.waitForSelector('#btn-leave');
  } finally { await ctx.close(); }
});

await test('短屏分享调光展开朝向后，滚动结束仍能用键盘和指针完整调节', async () => {
  const {ctx,page}=await newPage({mobile:true,viewport:{width:844,height:240}});
  try {
    const preview={v:1,n:'预览',i:layout.items.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
    await page.goto(PUB+'#plan='+Buffer.from(JSON.stringify(preview)).toString('base64url'));
    await waitForScene(page);
    await page.tap('#btn-sun');
    await page.tap('.light-options details summary');
    for (const [width,height] of [[844,240],[320,480]]) {
      await page.setViewportSize({width,height});
      await page.locator('.light-options details summary').focus();
      for (const selector of ['#sun-north','#sun-latitude']) {
        await page.keyboard.press('Tab');
        // Observe the result of instant scrolling and its scrollend handler.
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
        ok(await page.locator(selector).evaluate(n=>{
          const b=n.getBoundingClientRect();
          return n===document.activeElement && Array.from({length:44},(_,i)=>i+.5)
            .every(d=>n.contains(document.elementFromPoint(b.x+b.width/2,b.y+d)));
        }), selector+' 在滚动后移焦或被裁切');
        const value=await page.inputValue(selector);
        await page.keyboard.press('ArrowRight');
        ok(await page.inputValue(selector)!==value,selector+' 未响应按键');
      }
    }
  } finally { await ctx.close(); }
});

await test('同源双页同时保存只确认落盘的一份，另一页能导出自己的修改', async () => {
  const { ctx, page } = await newPage();
  try {
    const other = await ctx.newPage();
    const pages = [page, other];
    await Promise.all(pages.map(async p => {
      await p.goto(PUB);
      await waitForScene(p);
      await openTab(p,'edit');
    }));
    const raw = (p: Page) => p.evaluate(k => localStorage.getItem(k),planKey);
    const baseline = await raw(page);
    eq(await raw(other),baseline,'两个页面的初始版本不同');
    const release = await holdWrites(page);
    const assets = ['plant','floor_lamp'];
    await Promise.all(pages.map((p,i) => p.evaluate(asset => {
      document.querySelector<HTMLButtonElement>('[data-asset="'+asset+'"]')!.click();
      document.querySelector<HTMLButtonElement>('.drawer-tab[data-tab=plans]')!.click();
      document.querySelector<HTMLInputElement>('[aria-label=方案名称]')!.value = '双页测试';
      document.querySelector<HTMLButtonElement>('.plan-hero .btn-warm')!.click();
    },assets[i])));
    await queued(page,2);
    eq(await raw(page),baseline,'未获得锁即写入');
    await release();
    await Promise.all(pages.map(p => p.waitForSelector('.toast-info,.plan-recovery:not([hidden])')));
    const saved = await Promise.all(pages.map(p => p.locator('.toast-info').filter({hasText:'已保存'}).count()));
    eq(saved[0] + saved[1],1,'同一版本被重复确认');
    const winner = saved.indexOf(1), loser = pages[1-winner];
    await loser.locator('.plan-recovery').filter({hasText:'其他页面'}).waitFor();
    ok((await loser.innerText('.plan-hero .panel-hint')).includes('未保存'),'冲突页被标为已保存');
    const download = loser.waitForEvent('download');
    await loser.getByText('导出当前布局',{exact:true}).click();
    const copy = JSON.parse(await readFile(await (await download).path(),'utf8'));
    eq(copy.items.at(-1).assetId,assets[1-winner],'未保留冲突页内容');
    await pages[winner].reload();
    await waitForScene(pages[winner]);
    const stored = JSON.parse((await raw(pages[winner]))!);
    eq(stored.plans.length,1,'同名记录数量');
    eq(stored.plans[0].items.at(-1).assetId,assets[winner],'成功方案未保留');
    eq(stored.autosave,null,'旧草稿覆盖了手动保存');
  } finally { await ctx.close(); }
});

await test('等待写锁时继续编辑会取消旧保存，后续草稿仍保留新内容和取消提示', async () => {
  const { ctx, page } = await newPage();
  try {
    await page.goto(PUB);
    await waitForScene(page);
    await openTab(page,'plans');
    const release = await holdWrites(page);
    await page.getByLabel('方案名称').fill('旧操作');
    await page.getByRole('button',{name:'保存',exact:true}).click();
    await queued(page,1);
    await openTab(page,'edit');
    await page.click('[data-asset=plant]');
    await release();
    await page.waitForFunction(k=>JSON.parse(localStorage[k]).autosave?.items.length === 14,planKey);
    eq(await page.evaluate(k=>JSON.parse(localStorage[k]).plans.length,planKey),0,'过期操作落盘');
    eq(await page.locator('.toast-error').filter({hasText:'已变化'}).count(),1,'自动保存清除了操作取消提示');
    eq(await page.locator('.toast-info').count(),0,'过期操作误报成功');
  } finally { await ctx.close(); }
});

await test('排队保存期间离开页面不抢写，保留可导入的独立副本', async () => {
  const { ctx, page } = await newPage();
  try {
    await page.goto(PUB);
    await waitForScene(page);
    const other = await ctx.newPage();
    await other.goto(PUB);
    await waitForScene(other);
    await openTab(page,'edit');
    await openTab(other,'plans');
    const release = await holdWrites(other);
    const before = await other.evaluate(k => localStorage.getItem(k),planKey);
    await page.click('[data-asset=plant]');
    await queued(other,1); // real debounced autosave
    await page.goto('about:blank');
    await release();
    await other.locator('.plan-copies summary').click();
    const download = other.waitForEvent('download');
    await other.getByText('下载副本',{exact:true}).click();
    const copy = JSON.parse(await readFile(await (await download).path(),'utf8'));
    eq(copy.items.at(-1).assetId,'plant','退出副本缺少最后的编辑');
    eq(await other.evaluate(k=>localStorage.getItem(k),planKey),before,'离开页面抢写了主档');
  } finally { await ctx.close(); }
});

await test('损坏或未来版本的方案只读，下载保留原始字节', async () => {
  const key='home3d.planStore.v1';
  for(const raw of [' {"version":2,"plans":[]}  ','{"version":1,"plans":[{"name":"保留"}]',
    JSON.stringify({version:1,plans:[],autosave:{name:'X',items:[null]}})]){
    const {ctx,page}=await newPage({storage:{[key]:raw}});
    try {
      await page.goto(PUB);
      await waitForScene(page);
      await openTab(page,'plans');
      await page.locator('.plan-recovery').waitFor();
      eq(await page.evaluate(k=>localStorage.getItem(k),key),raw,'启动改写了原档');
      await page.getByRole('button',{name:'保存',exact:true}).click();
      await page.waitForSelector('.drawer-pane[data-tab=plans][aria-busy=false]');
      const download=page.waitForEvent('download');
      await page.getByText('下载原档',{exact:true}).click();
      ok((await readFile(await (await download).path())).equals(Buffer.from(raw)),'下载与原档不一致');
      eq(await page.evaluate(k=>localStorage.getItem(k),key),raw,'手动保存覆盖原档');
    } finally {await ctx.close();}
  }
});

await test('缺少跨页协调能力时原档只读，仍能导出布局', async () => {
  const { ctx, page } = await newPage();
  const raw = JSON.stringify({version:1,plans:[],legacyMigrated:true});
  try {
    await page.addInitScript(([key,value]) => {
      Object.defineProperty(navigator,'locks',{value:undefined});
      localStorage.setItem(key,value);
    },[planKey,raw]);
    await page.goto(PUB);
    await waitForScene(page);
    await openTab(page,'plans');
    await page.getByRole('button',{name:'保存',exact:true}).click();
    await page.locator('.plan-recovery').filter({hasText:'暂停保存'}).waitFor();
    eq(await page.evaluate(k=>localStorage.getItem(k),planKey),raw,'缺少锁时覆盖了原档');
    eq(await page.locator('.toast-info').count(),0,'未写入却声称成功');
    const download = page.waitForEvent('download');
    await page.getByText('导出当前布局',{exact:true}).click();
    eq(JSON.parse(await readFile(await (await download).path(),'utf8')).items.length,13,'只读时导出失败');
  } finally { await ctx.close(); }
});

await test('autosave：编辑后刷新恢复工作副本', async () => {
  const { ctx, page } = await newPage();
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  await openTab(page, 'edit');
  await page.locator('[data-asset="floor_lamp"]').click();
  await page.waitForTimeout(1500); // autosave debounce 800ms + 余量
  await page.reload({ waitUntil: 'commit' });
  await waitForScene(page);
  await openTab(page, 'plans');
  const text = await page.locator('.drawer-pane[data-tab="plans"] .panel-hint').first().textContent();
  eq(Number(/(\d+) 件/.exec(text ?? '')?.[1] ?? -1), 14, '刷新后未恢复 14 件');
  await ctx.close();
});

await test('移动端：可从软装搭配放置家具并切换到方案抽屉', async () => {
  const { ctx, page } = await newPage({ viewport: { width: 390, height: 844 }, mobile: true });
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  await page.locator('[data-workspace="staging"]').tap();
  await page.locator('[data-asset="floor_lamp"]').tap();
  ok(await page.locator('.stage-selection').isVisible(), '移动端未选中新家具');
  await openTab(page, 'plans');
  const status = await page.locator('.plan-hero .panel-hint').innerText();
  ok(/14 件家具.*未保存/.test(status), '移动端放置未计入方案');
  await ctx.close();
});

await test('H06/H09/H10: 抽屉无障碍 inert、标签开关一致性、320px 窄屏无横向溢出', async () => {
  const { ctx, page } = await newPage({ viewport: { width: 320, height: 720 }, mobile: true });
  await page.goto(PUB, { waitUntil: 'commit' });
  await waitForScene(page);
  // H10: 320px 无横向溢出
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  ok(!overflow, '320px 窄屏出现横向溢出');
  // H06: 关闭态抽屉 aria-hidden=true 且 inert=true
  const closedState = await page.evaluate(() => {
    const d = document.getElementById('side-drawer') as HTMLElement | null;
    return { hidden: d?.getAttribute('aria-hidden'), inert: d?.inert };
  });
  eq(closedState.hidden, 'true', '关闭态抽屉应 aria-hidden=true');
  eq(closedState.inert, true, '关闭态抽屉应为 inert');
  // H09: 默认标签隐藏，连续切换与按钮文案一致
  const btn = page.locator('#btn-toggle-labels');
  eq(await btn.getAttribute('aria-label'), '显示标签');
  await btn.click();
  eq(await btn.getAttribute('aria-label'), '隐藏标签');
  await btn.click();
  eq(await btn.getAttribute('aria-label'), '显示标签');
  await ctx.close();
});

await test('原站升级时恢复旧软装方案与自动保存，私人水电数据不参与迁移', async () => {
  const legacy = JSON.stringify({
    version: 1, currentPlanId: 'pl_old',
    autosave: { name: '业主自动保存', items: [{ ...layout.items.find(i => i.assetId === 'sofa_long')!, assetId:'sofa_double' }], savedAt: '2026-09-01T00:00:00Z' },
    plans: [{ id: 'pl_old', name: '业主旧方案', updatedAt: '2026-09-01T00:00:00Z', items: [] }]
  });
  const { ctx, page } = await newPage({ storage: { 'legacyhome.planStore.v1': legacy, 'legacyhome.utilityRecords.v1': '[]' } });
  await page.goto(PUB, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__bench?.count === 1);
  // 同源升级保留工作副本，地址栏与发布文件不携带用户本地数据。
  eq(await page.evaluate(() => (window as unknown as { __bench: { count: number } }).__bench.count), 1, '软装自动保存未恢复');
  await openTab(page, 'plans');
  eq(await page.locator('.plan-row', { hasText: '业主旧方案' }).count(), 1, '原有已保存方案不可见');
  const untouched = await page.evaluate(() => localStorage.getItem('legacyhome.planStore.v1'));
  eq(untouched, legacy, '公开版改写了旧私有键');
  await ctx.close();
});

await test('多组视口、标签、分享布局和软装方案操作序列', () => interactionProperties(browser, PUB));

await test('短横屏鼠标下图纸工具、毫米标注、视图下缘和室内调光可操作', async () => {
  const {ctx,page}=await newPage({viewport:{width:844,height:390}});
  try {
    await page.goto(PUB);
    await waitForScene(page);
    const hit = (selector:string) => page.locator(selector).evaluate(n=>{
      const b=n.getBoundingClientRect();
      return b.height>=44 && b.width>=44 && Array.from({length:44},(_,i)=>i+.5).every(d=>
        n.contains(document.elementFromPoint(b.left+b.width/2,b.top+d)) &&
        n.contains(document.elementFromPoint(b.left+d,b.top+b.height/2)));
    });
    const bottom = async (selector:string) => {
      const box=await page.locator(selector).boundingBox();
      ok(box && await hit(selector),selector+' 的连续热区不足');
      await page.mouse.move(box.x+box.width/2,box.y+box.height-1);
      await page.mouse.down();
      await page.waitForTimeout(140); // hold through the pressed state
      await page.mouse.up();
    };
    const sheet=page.locator('.plan-board > svg');
    for (const [width,height] of [[844,390],[912,480],[701,530],[740,531],[480,320],[912,280],[844,240]]) {
      await page.setViewportSize({width,height});
      await bottom('#btn-cad');
      await page.waitForSelector('.plan-board[data-paper=cad]');
      for (const id of ['#btn-fit','#btn-zoom-in','#btn-zoom-out','#btn-focus']) ok(await hit(id),id+' 无法命中');
      ok(await hit('.plan-board .room-picker') && await hit('#smart-entry'),'选房或智能入口被遮挡');
      const box=await sheet.getAttribute('viewBox');
      await page.click('#btn-zoom-in');
      ok(await sheet.getAttribute('viewBox')!==box,'放大无效');
      await page.click('#btn-fit');
      eq(await sheet.getAttribute('viewBox'),box,'复位后图纸不一致');
      ok(await sheet.evaluate(svg=>{
        const v=svg.getBoundingClientRect();
        const dims=[...svg.querySelectorAll(':scope>g:first-child text')];
        const boxes=dims.map(n=>n.getBoundingClientRect());
        return boxes.length>0 && boxes.every((b,i)=>{
          if (boxes.slice(0,i).some(a=>a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top)) return false;
          return b.left>=v.left && b.right<=v.right && b.top>=v.top && b.bottom<=v.bottom &&
            svg.contains(document.elementFromPoint(b.left+1,b.top+b.height/2));
        });
      }),'标注被裁切或遮住');
      await bottom('#btn-toggle-view');
      await page.waitForSelector('.plan-board[data-paper=color]');
      ok(await hit('#btn-zoom-in') && await hit('#btn-fit'),'2D 工具不可见');
    }
    await page.setViewportSize({width:844,height:390});
    await page.locator('.plan-board select').selectOption('living');
    await page.click('#btn-sun');
    await page.waitForSelector('#sun-panel');
    ok(await hit('#btn-spin'),'调光盖住环视');
    await page.setViewportSize({width:480,height:320});
    await page.waitForFunction(()=>document.querySelector('#canvas-container')!.clientWidth<240);
    ok(await hit('#btn-spin'),'窄屏调光盖住环视');
    await page.setViewportSize({width:844,height:390});
    await page.waitForFunction(()=>document.querySelector('#canvas-container')!.clientWidth>500);
    ok(!await page.isVisible('#room-nav [data-room=bath_main]'),'调光时保留了可误触的底栏');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#btn-sun:focus');
    ok(await hit('#room-nav [data-room=bath_main]'),'关闭调光后房间栏未恢复');
  } finally {await ctx.close();}
});

await test('旋屏后旧画布尚未缩小时，反向 Tab 不会滚动图纸容器', async () => {
  const {ctx,page}=await newPage({viewport:{width:390,height:568},mobile:true});
  try {
    await page.goto(PUB);
    await waitForScene(page);
    await page.click('#btn-toggle-view');
    await page.click('#room-nav [data-room=master_bedroom]');
    await page.locator('[data-space=master_bedroom]').press('Enter');
    await page.locator('.room-locator select').selectOption('kitchen');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-space=kitchen].chosen:focus');
    await page.setViewportSize({width:701,height:531});
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.evaluate(()=>{
      // Reproduce a resize between keydown and the next ResizeObserver delivery.
      const clip=document.getElementById('canvas-container')!;
      document.addEventListener('keydown',e=>{
        if(e.key!=='Tab')return;
        clip.style.bottom='298px';
        clip.querySelector('canvas')!.style.height='405px';
      },true);
      document.addEventListener('focusin',()=>{
        const label=document.activeElement!.querySelector('text')!.getBoundingClientRect();
        const hit=document.elementFromPoint(label.x+label.width/2,label.y+label.height/2);
        clip.dataset.visible=String(!clip.scrollTop && !clip.scrollLeft && document.activeElement!.contains(hit));
      },{once:true});
    });
    await page.keyboard.press('Shift+Tab');
    eq(await page.getAttribute('#canvas-container','data-visible'),'true','反向焦点滚出容器');
    await page.waitForSelector('[data-space=balcony_living]:focus');
  } finally {await ctx.close();}
});

await test('导入 620 mm 湿区柜，平面入室、跨房和退出分享均回到可用窄带', async () => {
  const {ctx,page}=await newPage({viewport:{width:390,height:568},mobile:true});
  const item={id:'narrow',assetId:'wardrobe',roomId:'bath_second_wet',x:-2.26,z:-5.9,w:1.25,d:.62,h:2.2,rotY:0};
  const data={schema:'home.layout/1',name:'窄带',items:[item]};
  const stored=()=>page.evaluate(()=>localStorage.getItem('home3d.planStore.v1'));
  const entered=async()=>{
    await page.waitForSelector('#room-nav [data-room=bath_second_wet].active');
    await page.waitForFunction(()=>window.__bench?.details?.visible &&
      window.__bench.cameraZ>=-6.38200001 && window.__bench.cameraZ<=-6.36999999);
    ok(!await page.isVisible('[data-category=station]'),'误报无站位');
  };
  try {
    await page.goto(PUB);
    await waitForScene(page);
    await openTab(page,'plans');
    await page.locator('.drawer-pane[data-tab=plans] input[type=file]').setInputFiles({
      name:'wet.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))
    });
    await page.waitForSelector('.toast:has-text("已导入")');
    const before=await stored();
    ok(before?.includes('narrow'),'未保留导入家具');
    await page.keyboard.press('Escape');
    await page.tap('#btn-toggle-view');
    const picker=page.locator('.plan-board select');
    await picker.selectOption(item.roomId);
    await entered();
    const initialX=await page.evaluate(()=>window.__bench.cameraX);
    await page.keyboard.down('w');
    try {
      await page.waitForFunction(start=>window.__bench.cameraX>start+1.2,initialX,{timeout:3000});
    } finally {await page.keyboard.up('w');}
    await entered();
    const menu=page.locator('.room-locator select');
    await menu.selectOption('kitchen');
    await page.waitForSelector('#room-nav [data-room=kitchen].active');
    await menu.selectOption(item.roomId);
    await entered();
    const preview={v:1,n:'预览',i:layout.items.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
    await page.goto(PUB+'?labels=1#plan='+Buffer.from(JSON.stringify(preview)).toString('base64url'));
    await waitForScene(page);
    await page.tap('#btn-toggle-view');
    await picker.selectOption(item.roomId);
    await page.tap('#share-banner-close');
    await entered();
    eq(await stored(),before,'退出分享或切房改写了本地方案');
  } finally {await ctx.close();}
});

await test('斜柜旁转向时，横移步长超过剩余间隙也能走完 1.2 米', async () => {
  const item={id:'angled',assetId:'wardrobe',roomId:'bath_second_wet',x:-2.26,z:-5.9,w:1.25,d:.62,h:2.2,rotY:.4};
  const key='home3d.planStore.v1';
  const draft=JSON.stringify({version:1,plans:[],legacyMigrated:true,currentPlanId:null,
    autosave:{name:'斜柜',items:[item],dirty:true}});
  const {ctx,page}=await newPage({viewport:{width:390,height:568},mobile:true,storage:{[key]:draft}});
  try {
    await page.goto(PUB);
    await page.tap('#btn-toggle-view');
    await page.locator('.plan-board select').selectOption(item.roomId);
    await page.waitForFunction(()=>window.__bench?.details?.visible && window.__bench.cameraZ<-6.36);
    const x=await page.evaluate(()=>window.__bench.cameraX);
    await page.keyboard.down('w');
    try {
      // Forward alone points into the angled face. Steer away from it.
      await page.waitForFunction(start=>window.__bench.cameraX>start,x,{timeout:3000});
      await page.keyboard.down('a');
      await page.waitForFunction(start=>window.__bench.cameraX>start+.06,x,{timeout:3000});
      await page.waitForFunction(start=>window.__bench.cameraX>start+1.2,x,{timeout:3000});
      const z=await page.evaluate(()=>window.__bench.cameraZ);
      ok(z>=-6.38200001 && z<=-6.37,'横移穿过墙面或斜柜');
    } finally { await page.keyboard.up('a'); await page.keyboard.up('w'); }
    eq(await page.evaluate(k=>localStorage.getItem(k),key),draft,'横移改写了存档');
  } finally {await ctx.close();}
});

publicSrv.closeAllConnections();
await new Promise<void>(r => publicSrv.close(() => r()));

console.log('== 私有版（dist-private/）==');
const privateSrv = staticServer(distPrivate, 'private.html');
await new Promise<void>(r => privateSrv.listen(port, '127.0.0.1', r));
const PRIV = `http://127.0.0.1:${(privateSrv.address() as { port: number }).port}/private.html`;

await test('私有版：档案页懒加载档案示例卡片', async () => {
  const { ctx, page } = await newPage();
  await page.goto(PRIV, { waitUntil: 'commit' });
  await waitForScene(page);
  ok(await page.locator('#panel-entries button[data-tab="archive"]').count() > 0, '私有版缺少档案入口');
  await openTab(page, 'archive');
  await page.waitForSelector('.record-card', { timeout: 15000 });
  const cards = await page.locator('.record-card').count();
  ok(cards >= 9, `档案卡片 ${cards} < 9（示例档案卡片）`);
  await ctx.close();
});

await test('私有版：兼容业主旧 legacyhome.* 方案数据', async () => {
  const legacy = JSON.stringify({
    version: 1, currentPlanId: null, autosave: null,
    plans: [{ id: 'pl_old', name: '业主旧方案', updatedAt: '2026-09-01T00:00:00Z', items: [layout.items.find(i => i.assetId === 'bed_double')!] }]
  });
  const { ctx, page } = await newPage({ storage: { 'legacyhome.planStore.v1': legacy } });
  await page.goto(PRIV, { waitUntil: 'commit' });
  await waitForScene(page);
  await openTab(page, 'plans');
  await page.waitForSelector('.plan-row');
  eq(await page.locator('.plan-row', { hasText: '业主旧方案' }).count(), 1, '私有版未显示旧方案');
  await page.locator('.plan-row button:has-text("加载")').click();
  await page.waitForTimeout(400);
  const text = await page.locator('.drawer-pane[data-tab="plans"] .panel-hint').first().textContent();
  eq(Number(/(\d+) 件/.exec(text ?? '')?.[1] ?? -1), 1, '加载旧方案后应为 1 件');
  await ctx.close();
});

await test('H14：水电记录本地增删（待补状态不伪造、删除保留其他条目）', async () => {
  const { ctx, page } = await newPage({ storage: { 'legacyhome.utilityRecords.v1': JSON.stringify([{ id: 'ur_old', title: '既有记录', roomId: 'living', date: '', note: '', sourceUrl: '', createdAt: '2026-09-01T00:00:00Z' }]) } });
  await page.goto(PRIV, { waitUntil: 'commit' });
  await waitForScene(page);
  await openTab(page, 'archive');
  await page.waitForSelector('.record-card', { timeout: 15000 });
  // 待补状态如实显示（水电无实测不造点）
  const body = await page.locator('.drawer-pane[data-tab="archive"]').innerText();
  ok(body.includes('待补'), '未显示待补状态');
  ok(await page.locator('.record-card', { hasText: '既有记录' }).count() === 1, '既有水电记录未显示');
  // 手工新增
  await page.locator('.utility-form input').first().fill('客厅东墙插座');
  await page.locator('.utility-form button:has-text("添加")').click();
  await page.waitForFunction(() => document.querySelectorAll('.drawer-pane[data-tab="archive"] .record-card').length >= 1);
  eq(await page.locator('.record-card', { hasText: '客厅东墙插座' }).count(), 1, '新增水电记录未出现');
  // 删除新记录 → 既有记录保留
  await page.locator('.record-card').filter({ hasText: '客厅东墙插座' }).locator('button:has-text("删除")').click();
  await page.waitForFunction(() => document.querySelectorAll('.record-card').length >= 1);
  eq(await page.locator('.record-card', { hasText: '客厅东墙插座' }).count(), 0, '删除失败');
  ok(await page.locator('.record-card', { hasText: '既有记录' }).count() === 1, '删除波及既有记录');
  await ctx.close();
});

await test('多组本地水电记录操作序列', () => archiveProperties(browser, PRIV));

await browser.close();
privateSrv.closeAllConnections();
await new Promise<void>(r => privateSrv.close(() => r()));

console.log(`\n${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
  console.error('失败用例：\n - ' + failures.join('\n - '));
  process.exit(1);
}
