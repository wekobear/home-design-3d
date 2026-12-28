// 命名方案本地持久化（localStorage），key 前缀按构建 profile 物理隔离。
import type { FurnitureItem, LayoutPlan } from '../types/furniture';
import { PLAN_SCHEMA, STORE_PREFIX } from '@profile';

const originalKey = `${STORE_PREFIX}.planStore.v1`;
let LS_KEY = originalKey;
// One tab opens one project. Project IDs are local and never used for legacy migration.
type CheckPlan = (plan: Pick<StoredPlan, 'name' | 'items'>) => boolean;
let validateStored: CheckPlan | undefined;
let expected: string | null | undefined, migrationSource: string | null | undefined;
let issue = '', original: string | null = null;
let notify: (() => void) | undefined;
let pendingChanged: (() => void) | undefined;
let writing = false;
const canCommit = () => writing || typeof window === 'undefined'; // isolated, non-browser stores have no other tabs
const pending = new Set<AbortController>();
function cancelWrites() {
  for (const request of pending) request.abort();
}

export function setPlanProject(id: string | null, check?: CheckPlan) {
  cancelWrites();
  expected = migrationSource = undefined;
  validateStored = check;
  issue = '';
  original = null;
  notify = pendingChanged = undefined;
  LS_KEY = id ? originalKey + '.' + id : originalKey;
}

// 线上同源旧版使用的存储键（内部协议常量，机器识别码而非小区名称）。
// 公开版仅只读该键做一次性迁移；私有本地版的当前键即此键，迁移自然跳过。
// 显式放宽为 string：各 profile 的 LS_KEY 是字面量类型，直接比较会被 TS 判为无交集。
const LEGACY_LS_KEY: string = 'legacyhome.planStore.v1';

export interface StoredPlan {
  id: string;
  name: string;
  updatedAt: string;
  items: FurnitureItem[];
}

interface StoreShape {
  version: 1;
  currentPlanId: string | null;
  autosave: { name: string; items: FurnitureItem[]; savedAt: string; dirty?: boolean } | null;
  plans: StoredPlan[];
  /** 旧键 legacyhome.planStore.v1 → 当前键的一次性迁移标记（仅公开版使用） */
  legacyMigrated?: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fresh = (): StoreShape => ({ version: 1, currentPlanId: null, autosave: null, plans: [] });

const conflict = '其他页面已更改本地方案。已暂停保存，请先导出当前布局，再重新载入。';
const quota = '本地存储空间不足或无写入权限，请导出 JSON 备份';
function report(message: string, raw: string | null = null) {
  if (issue === message && original === raw) return;
  issue = message;
  original = raw;
  notify?.();
}

// Retain readable rows for inspection, but never serialize a partial recovery.
function parseStore(raw: string | null, source: string): StoreShape {
  if (raw === null) return fresh();
  const damaged = () => report(source + '无法完整读取。原文已保留，暂停保存，请下载原档备份。', raw);
  let obj: unknown;
  try { obj = JSON.parse(raw); } catch { damaged(); return fresh(); }
  if (isObj(obj) && typeof obj.version === 'number' && obj.version > 1) {
    report(source + '来自较新版本。已保留原文，暂停保存，请用新版打开。', raw);
    return fresh();
  }
  if (!isObj(obj) || obj.version !== 1 || !Array.isArray(obj.plans)) { damaged(); return fresh(); }
  const plans: StoredPlan[] = [];
  const ids = new Set<string>();
  for (const p of obj.plans) {
    if (!isObj(p) || typeof p.id !== 'string' || !p.id || ids.has(p.id) || typeof p.name !== 'string' ||
        !Array.isArray(p.items)) { damaged(); continue; }
    if ((p.updatedAt !== undefined && typeof p.updatedAt !== 'string') || p.items.some(item => !isObj(item))) damaged();
    ids.add(p.id);
    plans.push({ ...p, id:p.id, name:p.name, updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : '', items:p.items });
  }
  const a = obj.autosave;
  const autosave = isObj(a) && typeof a.name === 'string' && Array.isArray(a.items)
    ? { ...a, name:a.name, items:a.items, dirty: typeof a.dirty === 'boolean' ? a.dirty : undefined, savedAt: typeof a.savedAt === 'string' ? a.savedAt : '' }
    : null;
  const currentPlanId = typeof obj.currentPlanId === 'string' && ids.has(obj.currentPlanId) ? obj.currentPlanId : null;
  const check = validateStored;
  if ((a != null && !autosave) ||
      (isObj(a) && a.dirty !== undefined && typeof a.dirty !== 'boolean') ||
      (isObj(a) && a.savedAt !== undefined && typeof a.savedAt !== 'string') ||
      (autosave?.items.some(item => !isObj(item))) ||
      (obj.legacyMigrated !== undefined && typeof obj.legacyMigrated !== 'boolean') ||
      (obj.currentPlanId != null && currentPlanId === null) ||
      (check && (plans.some(p => !check(p)) || (autosave && !check(autosave))))) damaged();
  return { ...obj, version:1, currentPlanId, autosave, plans, legacyMigrated:obj.legacyMigrated === true };
}

function read(key: string) {
  try { return localStorage.getItem(key); }
  catch { report('无法读取本地存储，已暂停保存。请检查浏览器权限后重新载入。'); return null; }
}

// Pin the exact bytes at project open. Reading a newer list (including via a
// storage event) does not authorize the old editor to replace that revision.
function unchanged() {
  const raw = read(LS_KEY);
  if (expected === undefined && (!issue || issue === unavailable)) expected = raw;
  if (raw !== expected && (!issue || issue === quota)) report(conflict);
  return raw;
}

// A per-origin Web Lock covers the last read, validation and setItem. Never
// fall back to an unlocked browser write, even on pagehide or during migration.
const unavailable = '浏览器无法协调多页写入，已暂停保存。请导出当前布局，在支持安全存储的浏览器中打开。';
async function write<T>(commit: () => T): Promise<T> {
  if (issue && issue !== quota) throw new Error(issue);
  const request = new AbortController();
  pending.add(request);
  pendingChanged?.();
  const timer = setTimeout(() => request.abort(), 5000);
  let entered = false;
  try {
    return await navigator.locks.request(LS_KEY, { signal: request.signal }, () => {
      if (request.signal.aborted) throw new Error('保存已取消');
      entered = writing = true;
      try { return commit(); }
      finally { writing = false; }
    });
  } catch (error) {
    if (entered) throw error;
    if (request.signal.aborted) throw new Error('保存等待已取消，请重试或导出当前布局');
    report(unavailable);
    throw new Error(unavailable);
  } finally {
    clearTimeout(timer);
    pending.delete(request);
    pendingChanged?.();
  }
}

function writeStore(s: StoreShape) {
  if (!canCommit()) throw new Error(unavailable);
  const raw = JSON.stringify(s);
  if (migrationSource !== undefined && read(LEGACY_LS_KEY) !== migrationSource) report(conflict);
  unchanged();
  if (issue && issue !== quota) throw new Error(issue);
  try { localStorage.setItem(LS_KEY, raw); }
  catch { report(quota); throw new Error(quota); }
  expected = raw;
  migrationSource = undefined;
  report('');
}

function loadStore(): StoreShape {
  const s = parseStore(unchanged(), '本地存档');
  // Migration is a single guarded write. A failed copy must not leave an
  // empty store or a migration marker that prevents retrying the source.
  if (LS_KEY !== originalKey || LS_KEY === LEGACY_LS_KEY || s.legacyMigrated ||
      (issue && issue !== quota && issue !== unavailable && migrationSource === undefined)) return s;
  const source = read(LEGACY_LS_KEY);
  if (migrationSource === undefined) migrationSource = source;
  const legacy = parseStore(source, '旧版存档');
  const have = new Set(s.plans.map(p => p.id));
  for (const p of legacy.plans) if (!have.has(p.id)) s.plans.push(p);
  s.autosave ??= legacy.autosave;
  s.currentPlanId ??= legacy.currentPlanId;
  if (canCommit() && (!issue || issue === quota)) {
    s.legacyMigrated = true;
    try { writeStore(s); } catch { /* Keep the in-memory copy and expose the failure via status. */ }
  }
  return s;
}

function mutate<T>(fn: (s: StoreShape) => T): T {
  const s = loadStore();
  if (issue && issue !== quota) throw new Error(issue);
  const result = fn(s);
  writeStore(s);
  return result;
}

// pagehide cannot wait for a lock. Keep one importable file in a unique key,
// never an unlocked write to the shared document. Only an unchanged, same-tab
// refresh may promote it to an autosave, under the usual lock and validation.
const copyPrefix = () => LS_KEY + ':recovery:';
function keepCopy(plan: LayoutPlan, origin: string | null) {
  const prefix = copyPrefix();
  let key: string;
  try {
    key = prefix + Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    if (localStorage.getItem(key) !== null) return false;
    localStorage.setItem(key, JSON.stringify(plan));
  } catch {
    if (!issue) report(quota);
    return false;
  }
  try {
    if (!issue && expected !== undefined) sessionStorage.setItem(prefix, JSON.stringify({ key, expected, origin }));
  } catch { /* The standalone copy is still available. */ }
  return true;
}

function openStore() {
  const s = loadStore();
  const prefix = copyPrefix();
  try {
    const marker = sessionStorage.getItem(prefix);
    if (!marker) return;
    sessionStorage.removeItem(prefix);
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (issue || location.hash.startsWith('#plan=') || navigation?.type !== 'reload') return;
    const token = JSON.parse(marker);
    if (token?.expected !== expected || typeof token.key !== 'string' || !token.key.startsWith(prefix) ||
        (token.origin !== null && !s.plans.some(p => p.id === token.origin))) return;
    const data = JSON.parse(localStorage.getItem(token.key) ?? 'null');
    if (data?.schema !== PLAN_SCHEMA || !validateStored?.(data)) return;
    s.autosave = { name:data.name, items:data.items, dirty:true, savedAt:new Date().toISOString() };
    s.currentPlanId = token.origin;
    writeStore(s);
    localStorage.removeItem(token.key);
  } catch { /* On failure keep the copy for explicit download. */ }
}

export const planStore = {
  async open() {
    window.addEventListener('pagehide', cancelWrites);
    try { await write(openStore); }
    catch {
      // Reading and exporting stay available when the lock is unavailable.
      loadStore();
    }
  },
  write,
  assertCurrent() {
    unchanged();
    if (issue) throw new Error(issue);
  },
  keepCopy,
  get copyPrefix() { return copyPrefix(); },
  get busy() { return pending.size > 0; },
  onPending(listener: () => void) { pendingChanged = listener; },
  get warning() { return issue; },
  get paused() { return !!issue && issue !== quota; },
  get original() { return original; },
  onWarning(listener: () => void) {
    notify = listener;
    if (issue) listener();
    window.addEventListener('storage', event => {
      if (event.key === LS_KEY || event.key === null) unchanged();
    });
  },
  list: (): StoredPlan[] => loadStore().plans.slice().sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
  unusedName(base: string): string {
    const names = new Set(loadStore().plans.map(plan => plan.name));
    let name = base.slice(0, 40);
    for (let i = 2; names.has(name); i++) {
      const suffix = `（${i}）`;
      name = base.slice(0, 40 - suffix.length) + suffix;
    }
    return name;
  },
  findByName: (name: string) => loadStore().plans.find(p => p.name === name),
  find: (id: string) => loadStore().plans.find(p => p.id === id),
  getCurrentId: () => loadStore().currentPlanId,
  getAutosave: () => loadStore().autosave,
  // Restore and share adoption must agree on which local changes are at risk.
  // Older autosaves did not distinguish a dirty draft from a saved copy.
  workingCopy(initial: Pick<StoredPlan, 'name' | 'items'>) {
    const { plans, currentPlanId, autosave } = loadStore();
    const current = plans.find(plan => plan.id === currentPlanId);
    const base = current ?? initial;
    if (autosave && autosave.dirty === undefined) {
      autosave.dirty = base.name !== autosave.name || JSON.stringify(base.items) !== JSON.stringify(autosave.items);
    }
    return { current, autosave };
  },
  upsert(input: { id?: string; name: string; items: FurnitureItem[] }): StoredPlan {
    return mutate(s => {
      const now = new Date().toISOString();
      let plan: StoredPlan;
      if (input.id) {
        const idx = s.plans.findIndex(p => p.id === input.id);
        if (idx < 0) throw new Error(`方案不存在：${input.id}`);
        plan = s.plans[idx] = { ...s.plans[idx], name: input.name, items: input.items, updatedAt: now };
      } else {
        plan = { id: `pl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, name: input.name, items: input.items, updatedAt: now };
        s.plans.push(plan);
      }
      s.currentPlanId = plan.id;
      // Commit the selected plan and retire any older working copy in one write.
      s.autosave = null;
      return plan;
    });
  },
  remove: (id: string) => mutate(s => { s.plans = s.plans.filter(p => p.id !== id); if (s.currentPlanId === id) s.currentPlanId = null; }),
  setCurrent: (id: string | null) => mutate(s => { s.currentPlanId = id; s.autosave = null; }),
  autosave: (name: string, items: FurnitureItem[], origin?: string | null) => mutate(s => {
    if (origin !== undefined) s.currentPlanId = origin;
    s.autosave = { name, items, dirty: true, savedAt: new Date().toISOString() };
  }),
  clearAutosave: () => mutate(s => { s.autosave = null; })
};
