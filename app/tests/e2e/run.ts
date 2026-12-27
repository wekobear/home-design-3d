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
  const m = (window.__bench = { firstScene: null as number | null, complete: null as number | null, count: 0, renders: 0, viewWidth: 0, cameraY: 0 });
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
      m.renders++;
      m.viewWidth = innerWidth;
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
