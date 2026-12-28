// 家具 3D 层：轻量 GLB 2.0 解析 + 原型缓存（底部居中/重着色/阴影）+ 共享资源统一释放。
// 定制柜（custom_cabinet）的分列规格参与原型缓存键：同款同规格共享原型，改规格即重建。
import * as THREE from 'three';
import { finishOf } from '../data/furnitureCatalog';
import { cabinetSpecOf, CABINET_PLINTH, drawerRows } from '../data/cabinetConfig';
import { stagedModel } from './stagedModels';
import type { AssetCatalog, AssetCatalogEntry, FurnitureItem } from '../types/furniture';

const COMP_ARR = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array } as const;
const TYPE_SIZE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const ATTR_MAP: Record<string, string> = { POSITION: 'position', NORMAL: 'normal', TEXCOORD_0: 'uv' };

interface GlbJson {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: { name?: string; mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[] }[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; material?: number }[] }[];
  accessors?: { bufferView: number; byteOffset?: number; componentType: keyof typeof COMP_ARR; count: number; type: string }[];
  bufferViews?: { byteOffset?: number; byteLength: number }[];
  materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[]; roughnessFactor?: number; metallicFactor?: number }; emissiveFactor?: number[]; doubleSided?: boolean; alphaMode?: string }[];
}

function decodeBase64(b64: string): ArrayBuffer {
  const bin = atob(b64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** 极简 GLB 2.0 解析器：覆盖静态网格 + PBR 纯色材质，替代 45KB GLTFLoader */
export function parseGlb(buf: ArrayBuffer): THREE.Group {
  const view = new DataView(buf);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('无效 GLB 头');
  const jsonLen = view.getUint32(12, true);
  const json: GlbJson = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const binOff = 20 + jsonLen + 8;

  const readAcc = (idx: number) => {
    const acc = json.accessors![idx], bv = json.bufferViews![acc.bufferView];
    const Ctor = COMP_ARR[acc.componentType], size = TYPE_SIZE[acc.type] ?? 1;
    const off = binOff + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    return { arr: new Ctor(buf.slice(off, off + acc.count * size * Ctor.BYTES_PER_ELEMENT)), size };
  };

  const mats = (json.materials ?? []).map(m => {
    const pbr = m.pbrMetallicRoughness ?? {}, c = pbr.baseColorFactor ?? [1, 1, 1, 1];
    const mat = new THREE.MeshLambertMaterial({
      color: new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace),
      side: m.doubleSided ? THREE.DoubleSide : THREE.FrontSide
    });
    if (m.emissiveFactor) mat.emissive.setRGB(m.emissiveFactor[0], m.emissiveFactor[1], m.emissiveFactor[2], THREE.LinearSRGBColorSpace);
    if (m.alphaMode === 'BLEND' || c[3] < 1) { mat.transparent = true; mat.opacity = c[3]; }
    return mat;
  });
  const fallbackMat = new THREE.MeshLambertMaterial({ color: 0xffffff });

  const buildNode = (idx: number): THREE.Object3D => {
    const n = json.nodes![idx], obj = new THREE.Group();
    if (n.name) obj.name = n.name;
    if (n.matrix) obj.applyMatrix4(new THREE.Matrix4().fromArray(n.matrix));
    else {
      if (n.translation) obj.position.set(n.translation[0], n.translation[1], n.translation[2]);
      if (n.rotation) obj.quaternion.set(n.rotation[0], n.rotation[1], n.rotation[2], n.rotation[3]);
      if (n.scale) obj.scale.set(n.scale[0], n.scale[1], n.scale[2]);
    }
    if (n.mesh !== undefined) {
      for (const prim of json.meshes![n.mesh].primitives) {
        const geo = new THREE.BufferGeometry();
        for (const [k, accIdx] of Object.entries(prim.attributes)) {
          if (!ATTR_MAP[k]) continue;
          const { arr, size } = readAcc(accIdx);
          geo.setAttribute(ATTR_MAP[k], new THREE.BufferAttribute(arr, size));
        }
        if (prim.indices !== undefined) geo.setIndex(new THREE.BufferAttribute(readAcc(prim.indices).arr, 1));
        if (!geo.attributes.normal) geo.computeVertexNormals();
        obj.add(new THREE.Mesh(geo, prim.material !== undefined ? mats[prim.material] : fallbackMat));
      }
    }
    for (const c of n.children ?? []) obj.add(buildNode(c));
    return obj;
  };

  const root = new THREE.Group();
  for (const ni of json.scenes?.[json.scene ?? 0]?.nodes ?? []) root.add(buildNode(ni));
  return root;
}

export class FurnitureLayer {
  readonly group = new THREE.Group();
  private prototypes = new Map<string, THREE.Object3D>();
  private loading = new Map<string, Promise<THREE.Object3D>>();
  private objects = new Map<string, THREE.Object3D>();
  private failedAssets = new Set<string>();
  private selectionHelper: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial> | null = null;
  private closeDoors?: () => void;
  private selectedId: string | null = null;
  private revision = 0;
  private disposed = false;
  private recolorMap: Map<string, THREE.Color>;

  constructor(
    private catalog: AssetCatalog,
    private onLoadError: (assetName: string) => void,
    private modelsPack?: Record<string, string | ArrayBuffer>
  ) {
    this.recolorMap = new Map(
      Object.entries(catalog.recolor ?? {}).map(([from, to]) => [from.replace(/^#/, '').toLowerCase(), new THREE.Color(`#${to.replace(/^#/, '')}`)])
    );
  }

  private entryById(id: string): AssetCatalogEntry | undefined { return this.catalog.assets.find(a => a.id === id); }

  private buildPrototype(assetId: string, buf: ArrayBuffer): THREE.Object3D {
    const root = parseGlb(buf);
    const box = new THREE.Box3().setFromObject(root);
    const center = box.getCenter(new THREE.Vector3());
    root.position.set(-center.x, -box.min.y, -center.z);
    const pivot = new THREE.Object3D();
    pivot.add(root);

    const finish = finishOf(assetId);
    const painted = new Set<THREE.Material>();
    root.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = obj.receiveShadow = true;
      for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
        if (mat instanceof THREE.MeshLambertMaterial && !painted.has(mat)) {
          painted.add(mat);
          const target = this.recolorMap.get(mat.color.getHexString().toLowerCase());
          if (target) mat.color.copy(target);
          if (finish.suffix) mat.color.lerp(new THREE.Color(finish.color), .78);
        }
      }
    });
    this.prototypes.set(assetId, pivot);
    return pivot;
  }

  /** 缓存键：定制柜带分列规格（spec 只在柜体资产上非空，因此 GLB 路径始终按 assetId 缓存）。 */
  private protoKeyFor(item: FurnitureItem): string {
    const spec = cabinetSpecOf(item);
    if (!spec) return item.assetId;
    const rows = drawerRows(item.h - CABINET_PLINTH);
    return item.assetId + '|' + spec + (rows === 6 || !/[ro]/.test(spec) ? '' : '|' + rows);
  }

  private getSyncPrototype(assetId: string, item?: FurnitureItem): THREE.Object3D | null {
    const key = item ? this.protoKeyFor(item) : assetId;
    const cached = this.prototypes.get(key);
    if (cached) return cached;
    const entry = this.entryById(assetId);
    if (entry?.glb.startsWith('builtin:')) {
      const model = stagedModel(entry, item ? cabinetSpecOf(item) ?? undefined : undefined, item?.h);
      this.prototypes.set(key, model);
      return model;
    }
    const packed = entry && this.modelsPack?.[entry.glb];
    if (!packed) return null;
    return this.buildPrototype(assetId, typeof packed === 'string' ? decodeBase64(packed) : packed);
  }

  private async ensurePrototype(assetId: string): Promise<THREE.Object3D> {
    const sync = this.getSyncPrototype(assetId);
    if (sync) return sync;
    const inflight = this.loading.get(assetId);
    if (inflight) return inflight;
    const entry = this.entryById(assetId);
    if (!entry) throw new Error(`目录中无此资产: ${assetId}`);
    const task = fetch(entry.glb)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); })
      .then(buf => {
        if (this.disposed) throw new Error('家具图层已释放');
        const model = this.buildPrototype(assetId, buf);
        this.failedAssets.delete(assetId);
        return model;
      });
    this.loading.set(assetId, task);
    try { return await task; }
    catch (error) {
      if (!this.disposed) { this.failedAssets.add(assetId); this.onLoadError(entry.name); }
      throw error;
    }
    finally { this.loading.delete(assetId); }
  }

  private mount(item: FurnitureItem, proto: THREE.Object3D): void {
    const inst = proto.clone(true);
    inst.userData.itemId = item.id;
    inst.userData.assetId = item.assetId;
    inst.userData.protoKey = this.protoKeyFor(item);
    this.applyTransform(inst, item);
    this.group.add(inst);
    this.objects.set(item.id, inst);
  }

  previewDoors(item: FurnitureItem | null) {
    this.closeDoors?.();
    this.closeDoors = undefined;
    if (!item) return;
    const mesh = this.objects.get(item.id);
    const entry = this.entryById(item.assetId);
    const spec = cabinetSpecOf(item);
    if (!entry || !spec?.includes('d') || !(mesh instanceof THREE.Mesh)) return;
    const normal = mesh.geometry;
    const open = stagedModel(entry, spec, item.h, mesh.scale);
    open.material.dispose();
    mesh.geometry = open.geometry;
    this.closeDoors = () => {
      mesh.geometry = normal;
      open.geometry.dispose();
    };
  }

  syncItems(items: readonly FurnitureItem[], onSettled?: () => void): void {
    this.previewDoors(null);
    const revision = ++this.revision;
    const wanted = new Map(items.map(i => [i.id, this.protoKeyFor(i)]));
    for (const [id, obj] of this.objects) {
      if (wanted.get(id) !== obj.userData.protoKey) { this.group.remove(obj); this.objects.delete(id); }
    }
    // Custom configurations can be edited repeatedly. Retain only live variants.
    const live = new Set(wanted.values());
    for (const [key, proto] of this.prototypes) {
      if (!key.includes('|') || live.has(key) || !(proto instanceof THREE.Mesh)) continue;
      proto.geometry.dispose();
      proto.material.dispose();
      this.prototypes.delete(key);
    }
    const missing: FurnitureItem[] = [];
    for (const item of items) {
      const existing = this.objects.get(item.id);
      if (existing) this.applyTransform(existing, item);
      else {
        const proto = this.getSyncPrototype(item.assetId, item);
        if (proto) this.mount(item, proto);
        else missing.push(item);
      }
    }
    if (missing.length === 0) { this.refreshSelectionHelper(); onSettled?.(); return; }
    void Promise.all(missing.map(item => this.ensurePrototype(item.assetId).catch(() => null)))
      .then(prototypes => {
        if (revision !== this.revision) return;
        for (const [index, proto] of prototypes.entries()) {
          if (proto) this.mount(missing[index], proto);
        }
        this.refreshSelectionHelper();
      })
      .finally(onSettled);
  }

  private applyTransform(obj: THREE.Object3D, item: FurnitureItem): void {
    const base = this.entryById(item.assetId)?.baseSize;
    obj.position.set(item.x, 0, item.z);
    obj.rotation.y = (item.rotY * Math.PI) / 180;
    if (base && base.w > 0 && base.d > 0 && base.h > 0) obj.scale.set(item.w / base.w, item.h / base.h, item.d / base.d);
  }

  select(id: string | null): void {
    if (id === this.selectedId) return;
    this.selectedId = id;
    this.refreshSelectionHelper();
  }

  private refreshSelectionHelper(): void {
    const obj = this.selectedId !== null ? this.objects.get(this.selectedId) : undefined;
    if (!obj) {
      if (this.selectionHelper) this.selectionHelper.visible = false;
      return;
    }
    if (!this.selectionHelper) {
      const box = new THREE.BoxGeometry().translate(0, .5, 0);
      const edges = new THREE.EdgesGeometry(box);
      box.dispose();
      this.selectionHelper = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({
        color: 0xffcc80, depthTest: false, depthWrite: false, toneMapped: false, transparent: true, opacity: .94,
      }));
      this.selectionHelper.renderOrder = 5;
      this.group.add(this.selectionHelper);
    }
    // Use the item's local dimensions instead of an axis-aligned world box.
    const { w, d, h } = this.entryById(obj.userData.assetId)!.baseSize;
    const helper = this.selectionHelper;
    helper.visible = true;
    helper.position.copy(obj.position);
    helper.quaternion.copy(obj.quaternion);
    helper.scale.set(w, h, d).multiply(obj.scale);
  }

  itemIdOf(object: THREE.Object3D | null): string | null {
    for (let cur = object; cur; cur = cur.parent) if (typeof cur.userData?.itemId === 'string') return cur.userData.itemId;
    return null;
  }

  get pickTargets(): THREE.Object3D[] { return [...this.objects.values()]; }
  get failedAssetIds(): string[] { return [...this.failedAssets]; }

  dispose(): void {
    this.previewDoors(null);
    this.disposed = true;
    ++this.revision;
    for (const obj of this.objects.values()) this.group.remove(obj);
    this.objects.clear();
    if (this.selectionHelper) {
      this.selectionHelper.geometry.dispose();
      this.selectionHelper.material.dispose();
      this.group.remove(this.selectionHelper);
      this.selectionHelper = null;
    }
    const geos = new Set<THREE.BufferGeometry>(), mats = new Set<THREE.Material>(), texs = new Set<THREE.Texture>();
    for (const proto of this.prototypes.values()) {
      proto.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return;
        geos.add(obj.geometry);
        for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
          if (!(mat instanceof THREE.Material)) continue;
          for (const v of Object.values(mat)) if (v instanceof THREE.Texture) texs.add(v);
          mats.add(mat);
        }
      });
    }
    for (const t of texs) t.dispose();
    for (const m of mats) m.dispose();
    for (const g of geos) g.dispose();
    this.prototypes.clear();
    this.loading.clear();
    this.failedAssets.clear();
  }
}
