// H11(favicon)、H12(示例户型 23 项几何对位 + 排列不变性)、H13(数据完整性)、H14(私人档案)、R01/R02(去登录与隔离)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ArchiveData, LayoutPlan } from '../../src/types/furniture';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const repoRoot = path.resolve(appRoot, '..');
const house = JSON.parse(fs.readFileSync(path.join(appRoot, 'src/data/house.json'), 'utf8')) as { rooms: { id: string }[] };
const defaultPlan: LayoutPlan = JSON.parse(fs.readFileSync(path.join(appRoot, 'src/data/default-layout.json'), 'utf8'));

test('默认软装方案的 13 件家具有独立标识', () => {
  assert.equal(defaultPlan.items.length, 13);
  assert.equal(new Set(defaultPlan.items.map(item => item.id)).size, 13);
});

test('H14: 私有档案房间映射有效、附件齐全且水电保持待补不造点', () => {
  const archive: ArchiveData = JSON.parse(fs.readFileSync(path.join(appRoot, 'sample-archive/data/archive.json'), 'utf8'));
  const roomIds = new Set(house.rooms.map(r => r.id));
  assert.ok(archive.records.length >= 9);
  for (const rec of archive.records) {
    assert.ok(roomIds.has(rec.roomId), `档案 ${rec.id} 指向未知房间 ${rec.roomId}`);
    if (rec.ref) assert.ok(fs.existsSync(path.join(appRoot, 'sample-archive', rec.ref)), `私有附件缺失: ${rec.ref}`);
  }
  const utilities = archive.records.filter(r => r.category === 'utility');
  assert.ok(utilities.length >= 1 && utilities.every(u => !u.ref), '水电条目未实测时不得伪造点位图纸');
});

test('H11 & R01: 内联 data-uri favicon 且线上密码层已彻底移除', () => {
  const html = fs.readFileSync(path.join(appRoot, 'index.html'), 'utf8');
  assert.ok(html.includes('rel="icon" href="data:image/svg+xml,'), '缺少内联 favicon');
  const netlifyToml = fs.readFileSync(path.join(repoRoot, 'netlify.toml'), 'utf8');
  assert.ok(!netlifyToml.includes('edge_functions') && !netlifyToml.includes('house-access'), 'netlify.toml 仍残留登录密码层');
  assert.ok(!fs.existsSync(path.join(repoRoot, 'netlify')), 'netlify/ 登录函数目录应已移除');
});
