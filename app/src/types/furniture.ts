export interface AssetSize { w: number; d: number; h: number; }
export interface AssetCatalogEntry { id: string; name: string; category: string; glb: string; baseSize: AssetSize; defaultSize: AssetSize; sourceModel?: string; }
export interface AssetCatalog { schema: string; source: { name: string; url: string; license: string; licenseUrl: string; [k: string]: string | undefined }; recolor?: Record<string, string>; assets: AssetCatalogEntry[]; }
export interface FurnitureItem {
  id: string; assetId: string; roomId: string; x: number; z: number; rotY: number; w: number; d: number; h: number;
  /** 程序化家具规格（可选，当前仅 custom_cabinet）：分列字符 d 门板 / r 抽屉 / o 开放格，见 data/cabinetConfig */
  custom?: string;
}
export interface LayoutPlan { schema: string; name: string; updatedAt: string; items: FurnitureItem[]; }
export interface ArchiveRecord { id: string; roomId: string; category: 'drawing' | 'reference' | 'utility' | string; title: string; date: string | null; note?: string; ref?: string | null; }
export interface ArchiveData { schema: string; status: { label: string; asOf: string; timezone?: string; note?: string }; records: ArchiveRecord[]; }
