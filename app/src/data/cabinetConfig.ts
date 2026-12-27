// 定制柜（custom_cabinet）分列规格：纯数据逻辑，供 3D 原型、立面面板与 schema 校验共用。
// 规格存于 FurnitureItem.custom 的紧凑字符串，每列一个字符：d 门板 / r 抽屉 / o 开放格，
// 如 'ddro' = 两列门板 + 一列抽屉 + 一列开放格。条目未写 custom 时按柜宽推导默认分列，
// 因此「仅 assetId + 常规几何字段」的柜体条目始终合法，渲染与存储路径无需迁移。

import type { FurnitureItem } from '../types/furniture';

export const CABINET_ASSET = 'custom_cabinet';
export const CABINET_MIN_COLUMNS = 1;
export const CABINET_MAX_COLUMNS = 6;
/** 柜体底座高度：3D 原型与立面分格计算共用同一常量，保证两侧行数一致。 */
export const CABINET_PLINTH = 0.08;

const SPEC_RE = /^[dro]{1,6}$/;
const CHAR_COLUMN = { d: 'door', r: 'drawer', o: 'open' } as const;
export type CabinetColumn = (typeof CHAR_COLUMN)[keyof typeof CHAR_COLUMN];
export const COLUMN_LABEL: Record<CabinetColumn, string> = { door: '门板', drawer: '抽屉', open: '开放格' };

// 资产 id 去掉配色后缀（与 furnitureCatalog 的 '~' 约定一致）；本地实现避免依赖环。
const baseId = (id: string) => id.split('~')[0];
export const isCabinetAsset = (assetId: string): boolean => baseId(assetId) === CABINET_ASSET;

/** 解析规格；缺失或非法（分享链接/本地存储被篡改）返回 null，由调用方回退默认。 */
export function parseCabinetSpec(raw: unknown): string | null {
  return typeof raw === 'string' && SPEC_RE.test(raw) ? raw : null;
}

/** 无规格时的默认分列：全门板，约每 0.6 m 一列（2~6 列），随柜宽自适应。 */
export function defaultCabinetSpec(width: number): string {
  return 'd'.repeat(Math.min(CABINET_MAX_COLUMNS, Math.max(2, Math.round(width / 0.6))));
}

/** 抽屉列与开放格的纵向分格数随柜身高度自适应（每格约 0.2–0.6 m，1~6 格）。 */
export function drawerRows(height: number): number {
  return Math.min(6, Math.max(1, Math.round(height / 0.35)));
}

/** 家具条目当前生效的规格（非法 custom 回退默认）；非柜体资产返回 null。 */
export function cabinetSpecOf(item: Pick<FurnitureItem, 'assetId' | 'custom' | 'w'>): string | null {
  return isCabinetAsset(item.assetId) ? parseCabinetSpec(item.custom) ?? defaultCabinetSpec(item.w) : null;
}

/** 展开为列型数组（非法输入同样回退默认，渲染路径永不抛错）。 */
export function cabinetColumns(spec: string | null | undefined, width: number): CabinetColumn[] {
  const parsed = parseCabinetSpec(spec) ?? defaultCabinetSpec(width);
  return [...parsed].map(ch => CHAR_COLUMN[ch as keyof typeof CHAR_COLUMN]);
}

/** 面板点击：指定列循环切换 门板 → 抽屉 → 开放格 → 门板。 */
export function cycleColumn(spec: string, index: number): string {
  const valid = parseCabinetSpec(spec) ?? defaultCabinetSpec(1.2);
  const chars = [...valid];
  if (index < 0 || index >= chars.length) return valid;
  const order: Record<string, string> = { d: 'r', r: 'o', o: 'd' };
  chars[index] = order[chars[index]]!;
  return chars.join('');
}

/** 调整列数：尾部增删，新增列默认门板；列数收敛到 [MIN, MAX]。 */
export function withColumnCount(spec: string, count: number): string {
  const valid = parseCabinetSpec(spec) ?? defaultCabinetSpec(1.2);
  const clamped = Math.round(Math.min(CABINET_MAX_COLUMNS, Math.max(CABINET_MIN_COLUMNS, count)));
  return clamped <= valid.length ? valid.slice(0, clamped) : valid + 'd'.repeat(clamped - valid.length);
}
