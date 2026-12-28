import assert from 'node:assert/strict';
import fc from 'fast-check';
import type { Browser, Page } from 'playwright';
import layout from '../../src/data/default-layout.json';
import { encodeSharePayload } from '../../src/data/planSchema';
import type { LayoutPlan } from '../../src/types/furniture';

const options = { seed: 9132026, numRuns: 10 };
const names = fc.array(fc.constantFrom('窗', '茶', 'A', ' ', '🌿', '间'), { minLength: 1, maxLength: 15 }).map(chars => '方案' + chars.join('').trim());
async function clickable(page: Page, selector: string) {
  const button = page.locator(selector);
  await button.click({ trial: true, timeout: 4000 });
  const r = await button.boundingBox();
  assert.ok(r && r.x >= -1 && r.y >= -1 && r.x + r.width <= page.viewportSize()!.width + 1);
}

export async function interactionProperties(browser: Browser, url: string) {
  await fc.assert(fc.asyncProperty(
    fc.integer({ min: 320, max: 460 }), fc.integer({ min: 660, max: 940 }), names,
    fc.integer({ min: 1, max: 60 }), fc.boolean(), fc.integer({ min: 1, max: 4 }),
    async (width, height, name, count, labels, toggles) => {
      const context = await browser.newContext({ viewport: { width, height } });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      const items = Array.from({ length: count }, (_, i) => ({ ...layout.items[i % layout.items.length], id: 'item-' + i }));
      const hash = '#plan=' + encodeSharePayload({ ...layout, name, items } as LayoutPlan);
      try {
        await page.goto(url + '?labels=' + Number(labels) + hash);
        await page.waitForSelector('#share-banner.show');
        assert.ok((await page.locator('#share-banner-text').innerText()).includes(name + '」（' + count + ' 件'));
        assert.equal(new URL(page.url()).hash, hash);
        const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('home3d.planStore.v1') || '{"plans":[],"autosave":null}'));
        const before = await saved();
        await clickable(page, '#share-banner-save');
        await clickable(page, '#share-banner-close');
        await clickable(page, '#panel-entries button[data-tab="plans"]');
        const testLabels = page.locator('#btn-toggle-labels');
        let visible = labels;
        for (let i = 0; i < toggles; i++) {
          assert.equal(await testLabels.getAttribute('aria-pressed'), String(visible));
          assert.equal(await testLabels.getAttribute('aria-label'), visible ? '隐藏标签' : '显示标签');
          await testLabels.click(); visible = !visible;
        }
        await page.keyboard.press('Control+z');
        await page.keyboard.press('Delete');
        assert.deepEqual(await saved(), before);
        const plansEntry = page.locator('#panel-entries button[data-tab="plans"]');
        await plansEntry.click();
        const planName = page.locator('input[placeholder^="方案名"]');
        await planName.click({ timeout: 4000 });
        assert.ok(await planName.evaluate(node => node === document.activeElement));
        await page.keyboard.press('Escape');
        assert.ok(await plansEntry.evaluate(node => node === document.activeElement));
        await page.locator('#share-banner-close').click();
        assert.equal(new URL(page.url()).hash, '');
        assert.equal(new URL(page.url()).search, labels ? '?labels=1' : '');
        await plansEntry.click();
        assert.equal(await page.locator('#side-drawer').getAttribute('aria-hidden'), 'false');
        await page.getByRole('button', { name: '关闭面板' }).click();
        assert.equal(await page.locator('#side-drawer').evaluate(node => node.inert), true);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    }
  ), options);

  await fc.assert(fc.asyncProperty(names, fc.integer({ min: 0, max: 11 }), async (name, index) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(url);
      await page.locator('#room-nav [data-room="living"]').waitFor();
      for (let i = 0; i < 7; i++) {
        await page.keyboard.press('Tab');
        assert.equal(await page.locator('#share-banner :focus').count(), 0);
      }
      await page.locator('[data-workspace="staging"]').click();
      const balcony = page.locator('#room-nav [data-room="balcony_living"]');
      await balcony.click();
      assert.equal(await balcony.getAttribute('aria-pressed'), 'true');
      const placement = page.getByLabel('放置到房间');
      assert.equal(await placement.inputValue(), 'balcony_living');
      // The balcony cannot fit every generated asset. Place in the large room.
      await placement.selectOption('living');
      await page.locator('.stage-list .stage-card').nth(index).click();
      const selected = page.locator('.stage-selection');
      await selected.waitFor();
      assert.ok(await selected.evaluate(node => !!(node.compareDocumentPosition(document.querySelector('.stage-list')!) & Node.DOCUMENT_POSITION_FOLLOWING)));
      await page.locator('.drawer-tab[data-tab="plans"]').click();
      const input = page.locator('input[placeholder^="方案名"]');
      const save = page.getByRole('button', { name: '保存', exact: true });
      await input.fill(name);
      await save.click();
      await page.locator('.plan-row').waitFor();
      await input.fill(name + '乙');
      await save.click();
      await page.locator('.plan-row').nth(1).waitFor();
      assert.equal(await page.locator('.plan-row').count(), 2);
      const records = () => page.evaluate(() => JSON.parse(localStorage.getItem('home3d.planStore.v1')!).plans);
      const before = await records();
      await input.fill(name);
      page.once('dialog', dialog => dialog.dismiss());
      await save.click();
      assert.deepEqual(await records(), before);
    } finally { await context.close(); }
  }), { ...options, numRuns: 5 });
}

export async function archiveProperties(browser: Browser, privateUrl: string) {
  await fc.assert(fc.asyncProperty(names, fc.integer({ min: 0, max: 9 }), async (name, roomIndex) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(privateUrl);
      const openArchive = () => page.locator('#panel-entries button[data-tab="archive"]').click();
      await openArchive();
      await page.locator('.utility-form input').first().fill(name);
      await page.locator('.utility-form select').selectOption({ index: roomIndex });
      await page.getByRole('button', { name: '添加水电记录' }).click();
      await page.reload();
      await openArchive();
      const card = page.locator('.record-card').filter({ has: page.getByText(name, { exact: true }) });
      await card.waitFor({ state: 'visible', timeout: 5000 });
      assert.equal(await card.count(), 1);
      page.once('dialog', dialog => dialog.accept());
      await card.getByRole('button', { name: /删除/ }).click();
      assert.equal(await card.count(), 0);
    } finally { await context.close(); }
  }), { ...options, numRuns: 4 });
}
