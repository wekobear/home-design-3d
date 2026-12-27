// 命名方案本地持久化（localStorage），key 前缀按构建 profile 物理隔离。
import type { FurnitureItem } from '../types/furniture';
import { STORE_PREFIX } from '@profile';

const originalKey = `${STORE_PREFIX}.planStore.v1`;
let LS_KEY = originalKey;
// One tab opens one project. Project IDs are local and never used for legacy migration.
export function setPlanProject(id: string | null) {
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

function parseStore(raw: string | null): StoreShape | null {
  if (!raw) return null;
  try {
    const obj: unknown = JSON.parse(raw);
    if (!isObj(obj) || obj.version !== 1 || !Array.isArray(obj.plans)) return null;
    const plans: StoredPlan[] = [];
    for (const p of obj.plans) {
      if (isObj(p) && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.items)) {
        plans.push({ id: p.id, name: p.name, updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : '', items: p.items as FurnitureItem[] });
      }
    }
    const a = obj.autosave;
    const autosave = isObj(a) && typeof a.name === 'string' && Array.isArray(a.items)
      ? { name: a.name, items: a.items as FurnitureItem[], dirty: typeof a.dirty === 'boolean' ? a.dirty : undefined, savedAt: typeof a.savedAt === 'string' ? a.savedAt : '' }
      : null;
    return { version: 1, currentPlanId: typeof obj.currentPlanId === 'string' ? obj.currentPlanId : null, autosave, plans, legacyMigrated: obj.legacyMigrated === true };
  } catch { return null; }
}

function writeStore(s: StoreShape, required = false): void {
  try { localStorage.setItem(LS_KEY, JSON.stringify(s)); } catch {
    if (required) throw new Error('本地存储空间不足或无写入权限，请导出 JSON 备份');
  }
}

function loadStore(): StoreShape {
  let s: StoreShape | null = null;
  try { s = parseStore(localStorage.getItem(LS_KEY)); } catch { /* 忽略 */ }
  if (!s) { s = fresh(); writeStore(s); }
  migrateLegacy(s);
  return s;
}

// 线上同源升级：旧版把软装方案存于 legacyhome.planStore.v1。公开版首次读取时把其中
// 可解析出的有效旧方案一次性拷贝进当前键（按 id 去重，不覆盖已有 current/autosave）。
// 旧键保留为源、绝不写回或删除；legacyhome.* 其余键（如水电记录）完全不读不写。
// 幂等：迁移标记持久化在当前键中，重复加载不会重复拷贝。
function migrateLegacy(s: StoreShape): void {
  // 私有本地版：当前键即旧键，无需迁移（模板字面量类型无法与常量比较，此处放宽为 string）
  if (LS_KEY !== originalKey || LS_KEY === LEGACY_LS_KEY) return;
  if (s.legacyMigrated) return;
  let legacy: StoreShape | null = null;
  try { legacy = parseStore(localStorage.getItem(LEGACY_LS_KEY)); } catch { /* 旧数据损坏视为无 */ }
  if (legacy) {
    const have = new Set(s.plans.map(p => p.id));
    for (const p of legacy.plans) {
      if (!have.has(p.id)) { s.plans.push(p); have.add(p.id); }
    }
    if (!s.autosave) s.autosave = legacy.autosave;
    if (!s.currentPlanId && legacy.currentPlanId && have.has(legacy.currentPlanId)) s.currentPlanId = legacy.currentPlanId;
  }
  s.legacyMigrated = true;
  writeStore(s);
}

const mutate = <T>(fn: (s: StoreShape) => T): T => { const s = loadStore(); const r = fn(s); writeStore(s, true); return r; };

export const planStore = {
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
