import original from './catalog.json';
import type { AssetCatalog, AssetCatalogEntry } from '../types/furniture';

// A finish is an asset variant. Existing plans, undo, JSON and share links all keep
// their original schema, including the unsuffixed IDs used by earlier layouts.
export const finishes = [
  { name: '原色', suffix: '', color: '#e6cfb1' },
  { name: '鼠尾草', suffix: '~sage', color: '#88a694' },
  { name: '胡桃木', suffix: '~walnut', color: '#92674d' },
  { name: '雾蓝', suffix: '~mist', color: '#849eb6' },
] as const;

export function baseAsset(id: string) { return id.split('~')[0]; }
export function finishOf(id: string) {
  return finishes.find(f => f.suffix && id.endsWith(f.suffix)) ?? finishes[0];
}

function model(id: string, name: string, category: string, w: number, d: number, h: number): AssetCatalogEntry {
  const size = { w, d, h };
  return { id, name, category, baseSize: size, defaultSize: size, glb: 'builtin:' + id };
}

const collection = [
  model('sofa_long', '奶油风直排沙发', '客厅', 2.1, .92, .82),
  model('coffee_table', '岩板茶几', '客厅', 1.05, .58, .4),
  model('dining_table', '实木餐桌', '餐厅', 1.45, .8, .75),
  model('cat_tree', '实木猫爬架', '宠物', .68, .55, 1.48),
  model('floor_lamp', '落地氛围灯', '灯具', .4, .4, 1.6),
  model('plant', '龟背竹绿植', '绿植', .66, .6, 1.18),
  model('bed_double', '双人床', '卧室', 1.8, 2.05, .9),
  model('wardrobe', '极简衣柜', '收纳', 1.6, .59, 2.28),
  model('custom_cabinet', '定制收纳柜', '收纳', 1.6, .6, 2.4),
  model('tv_cabinet', '悬脚电视柜', '收纳', 1.8, .4, .46),
  model('desk_set', '书桌椅', '书房', 1.3, 1.06, .85),
  model('chair', '曲背餐椅', '餐厅', .46, .5, .84),
  model('dining_table_oval', '椭圆餐桌', '餐厅', 1.1, 1.3, .75),
];

export const furnitureCatalog: AssetCatalogEntry[] = [
  ...collection,
  ...original.assets.filter(a => !collection.some(b => b.id === a.id))
    .map(a => ({ ...a, name: a.name.replace(/（示意）$/, '') })),
];

export const layoutCatalog: AssetCatalog = {
  ...original,
  assets: furnitureCatalog.flatMap(a => finishes.map(f => ({ ...a, id: a.id + f.suffix }))),
};
