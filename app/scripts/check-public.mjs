// 公开构建守卫：dist/ 不得包含任何私密信息或私有资产。
// 双重防线（静态服务器上 dist/ 内任何文件都可直接链接，不能只靠关键词）：
//  1) 产物清单白名单：只允许 index.html、assets/ 下的内容哈希 bundle、
//     与 public/models 完全一致的模型清单；任何其它文件（如误拷的 dist-private
//     产物、档案 JSON、参考图、测试产物）一律判失败；
//  2) 身份标识关键词扫描（UTF-8 与二进制 latin1 双重扫描）。
// npm run build 自动执行；失败即中断（Netlify 部署同样会被拦下）。

import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(appRoot, 'dist');
const modelsSource = path.join(appRoot, 'public/models');

// 允许精确出现的旧线上协议常量（同源升级/旧备份导入所需；机器识别码，非小区名称）。
// 扫描前先移除这些常量，'legacyhome' 等关键词仍能命中其它任何用法。
const ALLOWED_CONSTANTS = ['legacyhome.layout/1', 'legacyhome.planStore.v1'];

// 身份标识 / 私密路径 / 认证残留
const FORBIDDEN_TEXT = [
  'sample-private-project', 'private-unit-id',
  'legacyhome', 'private-owner-id', '/Users/', '私人照片',
  'utilityRecords', 'archive.json', 'reference/', '家庭档案',
  '__access-login', '__access-logout', 'house-access', 'HOUSE_ACCESS'
];

// 私有资产绝不允许出现在公开产物目录
const FORBIDDEN_PATHS = ['private.html', 'data/archive.json', 'reference'];

// Vite 内容哈希 bundle：name-<8位hash>.js|css（hash 字符集含 - 和 _，见 dist/assets 实际产物）
const HASHED_ASSET_RE = /^[\w.-]+-[A-Za-z0-9_-]{8}\.(?:js|css)$/;

async function walk(dir) {
  const out = [];
  for (const name of await readdir(dir)) {
    const full = path.join(dir, name);
    if ((await stat(full)).isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

const files = await walk(dist);
const problems = [];

// ---- 防线 1：产物清单白名单 ----
const modelSourceFiles = new Set((await walk(modelsSource)).map(f => path.relative(modelsSource, f)));
const distModelFiles = new Set();
for (const file of files) {
  const rel = path.relative(dist, file);
  const parts = rel.split(path.sep);
  if (rel === 'index.html') continue; // 唯一允许的根文件
  if (parts[0] === 'assets') {
    if (!HASHED_ASSET_RE.test(parts[parts.length - 1])) {
      problems.push(`assets/ 内非内容哈希文件（可能是误拷的私有 bundle 或测试产物）: ${rel}`);
    }
    continue;
  }
  if (parts[0] === 'models') {
    distModelFiles.add(rel.slice('models'.length + 1));
    continue;
  }
  problems.push(`产物不在白名单清单（仅允许 index.html / assets/<哈希>bundle / models/）: ${rel}`);
}
// 模型清单必须与 public/models 完全一致：多余即泄漏，缺失即完整性破坏
for (const extra of [...distModelFiles].filter(f => !modelSourceFiles.has(f))) {
  problems.push(`dist/models 含来源清单之外的文件: models/${extra}`);
}
for (const missing of [...modelSourceFiles].filter(f => !distModelFiles.has(f))) {
  problems.push(`dist/models 缺少来源清单文件: models/${missing}`);
}

// ---- 防线 2：路径与内容关键词 ----
for (const rel of FORBIDDEN_PATHS) {
  if (files.some(f => f === path.join(dist, rel) || f.startsWith(path.join(dist, rel) + '/'))) {
    problems.push(`私有资产泄漏: ${rel}`);
  }
}

const stripAllowed = (t) => ALLOWED_CONSTANTS.reduce((acc, c) => acc.split(c).join(''), t);
for (const file of files) {
  const rel = path.relative(dist, file);
  const buf = await readFile(file);
  const asText = stripAllowed(buf.toString('utf8'));
  const asLatin = stripAllowed(buf.toString('latin1'));
  for (const needle of FORBIDDEN_TEXT) {
    if (asText.includes(needle) || asLatin.includes(needle)) {
      problems.push(`身份/私密标识 "${needle}" 出现在 ${rel}`);
    }
  }
}

// 基本完整性：入口存在（白名单已限定根目录仅此一个文件）
if (!files.some(f => path.relative(dist, f) === 'index.html')) {
  problems.push('缺少 index.html');
}

if (problems.length > 0) {
  console.error('[check-public] 公开构建检查失败：');
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log(`[check-public] 通过：${files.length} 个文件符合产物清单白名单，无私密泄漏。`);
