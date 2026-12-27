// 方案（LayoutPlan）schema 校验与分享链接编解码（紧凑 base64url 格式）。
import type { AssetCatalog, FurnitureItem, LayoutPlan } from '../types/furniture';
import { isCabinetAsset, parseCabinetSpec } from './cabinetConfig';
import { PLAN_SCHEMA, ACCEPTED_SCHEMAS } from '@profile';

export { PLAN_SCHEMA };
export const MAX_ITEMS = 60;

// Geometric containment is checked against the active project's rooms below.
const POS_LIMIT = { xMin: -50, xMax: 50, zMin: -50, zMax: 50 };
const SIZE_LIMIT = { min: 0.01, max: 5.0 };
const NAME_MAX = 40;
const ID_MAX = 64;
const PLAN_KEYS = new Set(['schema', 'name', 'updatedAt', 'note', 'items']);
const ITEM_KEYS = new Set(['id', 'assetId', 'roomId', 'x', 'z', 'rotY', 'w', 'd', 'h', 'custom']);

export type ValidateResult = { ok: true; plan: LayoutPlan } | { ok: false; errors: string[] };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const normRot = (deg: number) => ((deg % 360) + 360) % 360;

export function validatePlan(input: unknown, catalog: AssetCatalog, roomIds: ReadonlySet<string>, fits?: (item: FurnitureItem) => boolean): ValidateResult {
  if (!isObj(input)) return { ok: false, errors: ['方案必须是 JSON 对象'] };
  const errors: string[] = [];

  if (typeof input.schema !== 'string' || !ACCEPTED_SCHEMAS.includes(input.schema)) {
    errors.push(`schema 不识别：期望 "${ACCEPTED_SCHEMAS.join('" 或 "')}"，实际为 ${JSON.stringify(input.schema) ?? '缺失'}`);
  }
  if (typeof input.name !== 'string' || input.name.trim().length === 0 || input.name.length > NAME_MAX) {
    errors.push(`方案名必须为 1-${NAME_MAX} 个字符`);
  }
  if (!Array.isArray(input.items)) return { ok: false, errors: [...errors, 'items 必须是数组'] };
  if (input.items.length > MAX_ITEMS) errors.push(`家具数量过多：${input.items.length} 件，上限 ${MAX_ITEMS} 件`);

  const extraPlan = Object.keys(input).filter(k => !PLAN_KEYS.has(k));
  if (extraPlan.length > 0) errors.push(`方案包含未知字段：${extraPlan.join(', ')}`);

  const assetIds = new Set(catalog.assets.map(a => a.id));
  const seenIds = new Set<string>();
  const items: FurnitureItem[] = [];

  input.items.forEach((raw, i) => {
    const label = (k: string) => `第 ${i + 1} 件家具的 ${k}`;
    if (!isObj(raw)) { errors.push(`${label('条目')}必须是对象`); return; }
    const extra = Object.keys(raw).filter(k => !ITEM_KEYS.has(k));
    if (extra.length > 0) errors.push(`${label('条目')}包含未知字段：${extra.join(', ')}`);
    if (typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > ID_MAX) { errors.push(`${label('id')}无效`); return; }
    if (seenIds.has(raw.id)) { errors.push(`${label('id')}重复：${raw.id}`); return; }
    seenIds.add(raw.id);

    if (typeof raw.assetId !== 'string' || !assetIds.has(raw.assetId)) errors.push(`${label('assetId')}未知资产：${JSON.stringify(raw.assetId)}`);
    if (typeof raw.roomId !== 'string' || !roomIds.has(raw.roomId)) errors.push(`${label('roomId')}未知房间：${JSON.stringify(raw.roomId)}`);

    // 定制柜分列规格（可选字段）：仅柜体可携带且必须是合法紧凑规格；
    // 未写 custom 的柜体（仅 assetId + 常规几何字段）始终合法，渲染时按柜宽推导默认分列。
    if (raw.custom !== undefined) {
      if (typeof raw.custom !== 'string' || !parseCabinetSpec(raw.custom)) errors.push(`${label('分列规格')}无效`);
      else if (typeof raw.assetId === 'string' && !isCabinetAsset(raw.assetId)) errors.push(`${label('分列规格')}仅定制柜支持`);
    }

    for (const k of ['x', 'z', 'rotY', 'w', 'd', 'h'] as const) {
      if (!isNum(raw[k])) errors.push(`${label(k)}必须是有限数字`);
    }
    if (errors.length > 30) return;

    const item: FurnitureItem = {
      id: raw.id, assetId: raw.assetId as string, roomId: raw.roomId as string,
      x: raw.x as number, z: raw.z as number, rotY: normRot(raw.rotY as number),
      w: raw.w as number, d: raw.d as number, h: raw.h as number
    };
    if (parseCabinetSpec(raw.custom)) item.custom = raw.custom as string;
    if (item.x < POS_LIMIT.xMin || item.x > POS_LIMIT.xMax) errors.push(`${label('x')}越界：${item.x}`);
    if (item.z < POS_LIMIT.zMin || item.z > POS_LIMIT.zMax) errors.push(`${label('z')}越界：${item.z}`);
    for (const k of ['w', 'd', 'h'] as const) {
      if (isNum(item[k]) && (item[k] < SIZE_LIMIT.min || item[k] > SIZE_LIMIT.max)) errors.push(`${label(k)}越界：${item[k]}`);
    }
    if (!errors.length && fits && !fits(item)) errors.push(`${label('位置')}越出房间或穿墙`);
    items.push(item);
  });

  if (errors.length > 0) return { ok: false, errors };
  if (items.length !== input.items.length) return { ok: false, errors: ['部分家具条目校验失败'] };
  return {
    ok: true,
    plan: {
      schema: PLAN_SCHEMA,
      name: (input.name as string).trim(),
      updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : new Date().toISOString(),
      items
    }
  };
}

// ---- 分享链接紧凑编解码：{v:1, n, i:[[id,assetId,roomId,x,z,rotY,w,d,h, custom?],...]} ----
// 第 10 位是定制柜分列规格（可选）：旧链接没有该位照常打开，旧版本读取新链接会忽略它。
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r1 = (n: number) => Math.round(n * 10) / 10;

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  let bin: string;
  try { bin = atob(b64 + (b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4)))); } catch { throw new Error('base64 数据损坏'); }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodeSharePayload(plan: LayoutPlan): string {
  const compact = {
    v: 1,
    n: plan.name,
    i: plan.items.map(it => {
      const row: unknown[] = [it.id, it.assetId, it.roomId, r3(it.x), r3(it.z), r1(it.rotY), r3(it.w), r3(it.d), r3(it.h)];
      if (it.custom) row.push(it.custom);
      return row;
    })
  };
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(compact)));
}

export function decodeSharePayload(payload: string): unknown {
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payload))); } catch { throw new Error('链接内数据不是合法 JSON'); }
  if (!isObj(parsed) || parsed.v !== 1 || typeof parsed.n !== 'string' || !Array.isArray(parsed.i)) {
    throw new Error('链接内数据版本或字段不正确');
  }
  if (parsed.i.length > MAX_ITEMS) throw new Error('链接内家具数量超限');
  return {
    schema: PLAN_SCHEMA,
    name: parsed.n,
    updatedAt: new Date().toISOString(),
    items: parsed.i.map((row: unknown[]) => ({
      id: row[0], assetId: row[1], roomId: row[2],
      x: row[3], z: row[4], rotY: row[5], w: row[6], d: row[7], h: row[8],
      // 越界的第 10 位（含非字符串篡改）交给 validatePlan 统一报错
      ...(row.length > 9 ? { custom: row[9] } : {})
    }))
  };
}

export function viewParams(search: string, sharing = false) {
  const params = new URLSearchParams(search);
  const clean = new URLSearchParams();
  for (const key of sharing ? ['top', 'labels'] : ['top', 'labels', 'hideHud']) {
    if (params.get(key) === '1') clean.set(key, '1');
  }
  return clean;
}

export function buildShareUrl(plan: LayoutPlan): string {
  const origin = import.meta.env?.VITE_PUBLIC_SHARE_ORIGIN || location.origin;
  const query = viewParams(location.search, true).toString();
  return `${origin}${location.pathname}${query ? '?' + query : ''}#plan=${encodeSharePayload(plan)}`;
}
