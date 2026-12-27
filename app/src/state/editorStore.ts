// 软装编辑会话状态：items 快照 + 选择 + 事务合并撤销/重做（深度上限 50）。
import type { FurnitureItem } from '../types/furniture';

const HISTORY_LIMIT = 50;

export class EditorStore {
  private _items: FurnitureItem[] = [];
  private _selectedId: string | null = null;
  private _planName = '未命名方案';
  private _originPlanId: string | null = null;
  private _dirty = false;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private listeners = new Set<() => void>();
  private pendingSnapshot: string | null = null;

  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(): void { for (const fn of this.listeners) fn(); }

  get items(): readonly FurnitureItem[] { return this._items; }
  get selectedId(): string | null { return this._selectedId; }
  get selected(): FurnitureItem | null { return this._items.find(i => i.id === this._selectedId) ?? null; }
  get planName(): string { return this._planName; }
  get originPlanId(): string | null { return this._originPlanId; }
  get dirty(): boolean { return this._dirty; }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }

  beginInteraction(): void {
    if (this.pendingSnapshot === null) this.pendingSnapshot = JSON.stringify(this._items);
  }

  endInteraction(): void {
    if (this.pendingSnapshot === null) return;
    const before = this.pendingSnapshot;
    this.pendingSnapshot = null;
    if (before !== JSON.stringify(this._items)) {
      this.undoStack.push(before);
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
      this.redoStack = [];
      this._dirty = true;
      this.emit();
    }
  }

  setAll(items: FurnitureItem[], opts: { planName?: string; originPlanId?: string | null; resetHistory?: boolean; markDirty?: boolean } = {}): void {
    this._items = items.map(it => ({ ...it }));
    if (opts.planName !== undefined) this._planName = opts.planName;
    if (opts.originPlanId !== undefined) this._originPlanId = opts.originPlanId;
    if (opts.resetHistory !== false) { this.undoStack = []; this.redoStack = []; this.pendingSnapshot = null; }
    this._dirty = opts.markDirty ?? false;
    if (this._selectedId && !this._items.some(i => i.id === this._selectedId)) this._selectedId = null;
    this.emit();
  }

  add(item: FurnitureItem): void {
    this.addMany([item]);
  }

  addMany(items: FurnitureItem[]): void {
    if (!items.length) return;
    this.beginInteraction();
    this._items = [...this._items, ...items];
    this._selectedId = items[0].id;
    this.endInteraction();
  }

  update(id: string, patch: Partial<FurnitureItem>): void {
    const idx = this._items.findIndex(i => i.id === id);
    if (idx < 0) return;
    const next = { ...this._items[idx], ...patch };
    if (typeof next.rotY === 'number') next.rotY = ((next.rotY % 360) + 360) % 360;
    this._items = this._items.slice();
    this._items[idx] = next;
    this._dirty = true;
    this.emit();
  }

  remove(id: string): void {
    this.beginInteraction();
    this._items = this._items.filter(i => i.id !== id);
    if (this._selectedId === id) this._selectedId = null;
    this.endInteraction();
    this.emit();
  }

  select(id: string | null): void {
    if (this._selectedId === id) return;
    this._selectedId = id;
    this.emit();
  }

  markSaved(planId: string, name: string): void {
    this._originPlanId = planId;
    this._planName = name;
    this._dirty = false;
    this.emit();
  }

  undo(): void { this.step(this.undoStack, this.redoStack); }
  redo(): void { this.step(this.redoStack, this.undoStack); }

  private step(from: string[], to: string[]): void {
    const snapshot = from.pop();
    if (!snapshot) return;
    to.push(JSON.stringify(this._items));
    try {
      this._items = JSON.parse(snapshot) as FurnitureItem[];
      if (this._selectedId && !this._items.some(i => i.id === this._selectedId)) this._selectedId = null;
      this._dirty = true;
      this.emit();
    } catch { /* 忽略损坏快照 */ }
  }
}

export const newItemId = () => `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
