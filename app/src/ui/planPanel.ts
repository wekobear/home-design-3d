// 方案面板：命名保存 / 加载切换 / 删除 / 导出导入 JSON / 分享链接。
// 性能：拖拽等高频 store 变更只更新状态行；方案列表按签名增量重绘，避免每次扫描存档重铺 DOM。
import type { LayoutPlan } from '../types/furniture';
import type { EditorStore } from '../state/editorStore';
import { planStore } from '../state/planStore';
import { buildShareUrl, type ValidateResult, PLAN_SCHEMA } from '../data/planSchema';
import { reveal } from './focus';
import { el, button } from './dom';
import { toast } from './toast';

export interface PlanPanel {
  refresh(): void;
  prefillName(name: string): void;
}

const fmtDate = (iso: string) => {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleString('zh-CN', { hour12: false }); } catch { return iso; }
};

export function createPlanPanel(opts: {
  root: HTMLElement;
  store: EditorStore;
  validate: (raw: unknown) => ValidateResult;
  isShared: () => boolean;
  confirmReplacement: (action: string) => boolean;
  onAdopted?: () => void;
  saveDraft: () => boolean;
  openPanel?: () => void;
  exportProject?: () => void;
}): PlanPanel {
  const { root, store, validate } = opts;

  const statusLine = el('div', 'panel-hint'); // 面板里第一个 .panel-hint：件数状态行
  const nameInput = el('input', 'input');
  nameInput.setAttribute('aria-label', '方案名称');
  nameInput.enterKeyHint = 'done';
  nameInput.maxLength = 40;
  nameInput.placeholder = '方案名（如：客厅朝南版）';

  const currentPlan = (): LayoutPlan => ({
    schema: PLAN_SCHEMA,
    name: (nameInput.value.trim() || store.planName || '未命名方案').slice(0, 40),
    updatedAt: new Date().toISOString(),
    items: store.items.map(i => ({ ...i }))
  });

  function savePlan(): void {
    let name = nameInput.value.trim();
    if (!name) { toast('请先填写方案名', 'error'); nameInput.focus(); return; }
    if (opts.isShared()) {
      name = planStore.unusedName(name);
      if (!opts.confirmReplacement(`另存为「${name}」`)) return;
    }
    const conflict = planStore.findByName(name);
    let targetId: string | undefined;
    if (conflict && conflict.id === store.originPlanId) {
      targetId = conflict.id;
    } else if (conflict) {
      if (!window.confirm(`已存在同名方案「${name}」。覆盖它？（原内容将被替换，此操作不可撤销）`)) return;
      targetId = conflict.id;
    }
    try {
      const saved = planStore.upsert({ id: targetId, name, items: [...store.items] });
      store.markSaved(saved.id, saved.name);
      nameInput.value = saved.name;
      opts.onAdopted?.();
      bumpList();
      refresh();
      reveal(saveButton);
      toast(targetId && conflict ? `方案「${name}」已更新（${saved.items.length} 件家具）` : `新方案「${name}」已保存（${saved.items.length} 件家具）`);
    } catch (e) {
      toast(`保存失败：${(e as Error).message}`, 'error');
    }
  }

  const planList = el('div', 'plan-list');
  function renderList(plans: ReturnType<typeof planStore.list>): void {
    planList.textContent = '';
    if (plans.length === 0) {
      planList.appendChild(el('div', 'empty-note', '还没有保存过方案。布置好家具后，在上面起个名字保存，就能随时回来切换对比。'));
      return;
    }
    for (const p of plans) {
      const isCurrent = p.id === store.originPlanId;
      const nameEl = el('div', 'plan-name', p.name, [
        isCurrent && !store.dirty ? el('span', 'badge-current', '当前') : null
      ]);
      const row = el('div', isCurrent ? 'plan-row current' : 'plan-row', undefined, [
        el('div', 'plan-info', undefined, [nameEl, el('div', 'plan-meta', `${p.items.length} 件 · ${fmtDate(p.updatedAt)}`)]),
        el('div', 'btn-group', undefined, [
          button('加载', 'btn-warm sm', () => {
            const checked = validate({ schema: PLAN_SCHEMA, name: p.name, items: p.items });
            if (!checked.ok) { toast('加载失败：' + checked.errors[0], 'error'); return; }
            if (!opts.confirmReplacement(`加载「${p.name}」`)) return;
            try { planStore.setCurrent(p.id); }
            catch (error) { toast('加载失败：' + (error as Error).message, 'error'); return; }
            store.setAll(checked.plan.items, { planName: p.name, originPlanId: p.id, resetHistory: true });
            nameInput.value = p.name;
            opts.onAdopted?.();
            bumpList();
            refresh();
            reveal(planList.querySelector('.current button'));
            toast(`已加载方案「${p.name}」`);
          }),
          button('删除', 'btn-ghost sm', () => {
            if (!window.confirm(`删除方案「${p.name}」？此操作不可恢复。`)) return;
            try { planStore.remove(p.id); }
            catch (error) { toast('删除失败：' + (error as Error).message, 'error'); return; }
            if (store.originPlanId === p.id) store.setAll([...store.items], { originPlanId: null, resetHistory: false, markDirty: true });
            bumpList();
            refresh();
            reveal(planList.querySelector('button') ?? saveButton);
            toast(`已删除方案「${p.name}」`);
          })
        ])
      ]);
      planList.appendChild(row);
    }
  }

  // 列表签名：只有「会影响列表显示」的信号变化时才重读存档并重铺列表。
  // localRev 由本面板内的保存/加载/删除/导入动作递增；外部写入（如分享横幅另存）会改变
  // originPlanId/dirty/items.length 之一，同样能触发重绘；纯拖拽坐标更新三者皆不变 → 零开销。
  let listKey = '';
  let localRev = 0;
  const bumpList = () => { localRev++; };
  function syncList(): void {
    const key = `${store.originPlanId}|${store.dirty}|${store.items.length}|${localRev}`;
    if (key === listKey) return;
    listKey = key;
    renderList(planStore.list());
  }

  const importInput = el('input');
  importInput.type = 'file';
  importInput.accept = 'application/json,.json';
  importInput.style.display = 'none';
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    let parsed: unknown;
    try { parsed = JSON.parse(await file.text()); } catch { toast('导入失败：文件不是合法 JSON', 'error'); return; }
    const result = validate(parsed);
    if (!result.ok) {
      toast(`导入失败：${result.errors.slice(0, 3).join('；')}${result.errors.length > 3 ? `（共 ${result.errors.length} 处问题）` : ''}`, 'error', 6000);
      return;
    }
    if (!opts.confirmReplacement(`导入「${result.plan.name}」`)) return;
    store.setAll(result.plan.items, { planName: result.plan.name, originPlanId: null, resetHistory: true, markDirty: true });
    nameInput.value = result.plan.name;
    opts.onAdopted?.();
    bumpList();
    refresh();
    reveal(saveButton);
    // Persist imports immediately. A success toast must not mask a failed write.
    if (opts.saveDraft()) toast(`已导入方案「${result.plan.name}」（${result.plan.items.length} 件家具）`);
  });

  const exportPlan = () => {
    const plan = currentPlan();
    const url = URL.createObjectURL(new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' }));
    const a = el('a');
    a.href = url;
    a.download = `软装方案-${plan.name.replace(/[\\/:*?"<>|]/g, '_')}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast(`已导出「${plan.name}」（${plan.items.length} 件）`);
  };

  const shareInput = el('input', 'input share-input');
  shareInput.readOnly = true;
  shareInput.setAttribute('aria-label', '分享链接');
  const shareLen = el('div', 'share-len');
  const copyUrl = (url: string) => {
    const fallback = () => { shareInput.focus(); shareInput.select(); toast('剪贴板不可用，已选中链接，请手动复制', 'info', 5000); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(() => toast('分享链接已复制'), fallback);
    else fallback();
  };
  const shareBox = el('div', 'share-box', undefined, [
    el('div', 'share-row', undefined, [shareInput, button('复制', 'btn-warm sm', () => shareInput.value && copyUrl(shareInput.value))]),
    shareLen
  ]);
  function invalidateShare() {
    shareBox.style.display = 'none';
    shareInput.value = '';
    shareLen.textContent = '';
  }
  nameInput.addEventListener('input', invalidateShare);
  invalidateShare();

  const saveButton = button('保存', 'btn-warm', savePlan);
  const nameHeading = el('div', 'plan-hero-title', '当前方案');
  nameInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      saveButton.click();
    }
  });
  // 首屏：当前方案 + 命名保存 + 一键生成分享链接（导入导出收进底部备份区）
  root.append(
    el('div', 'plan-hero', undefined, [
      nameHeading, statusLine,
      el('div', 'panel-row', undefined, [nameInput, saveButton]),
      el('div', 'panel-row plan-share-actions', undefined, [opts.exportProject ? button('导出户型与当前方案', 'btn-share', opts.exportProject) : button('生成分享链接', 'btn-share', () => {
        if (store.items.length === 0) { toast('当前没有家具可分享', 'error'); return; }
        const url = buildShareUrl(currentPlan());
        shareBox.style.display = '';
        shareInput.value = url;
        shareLen.textContent = `链接长度 ${url.length} 字符，打开即为只读预览`;
        copyUrl(url);
      })]),
      shareBox
    ]),
    el('div', 'section-title', '已保存方案'), planList,
    el('div', 'plan-backup', undefined, [
      el('div', 'section-title', '备份（JSON 文件）'),
      el('div', 'panel-row', undefined, [button('导出当前布局', 'btn-ghost sm', exportPlan), button('导入 JSON', 'btn-ghost sm', () => importInput.click()), importInput])
    ])
  );

  function refresh(): void {
    if (shareInput.value) invalidateShare();
    const shared = opts.isShared();
    nameHeading.textContent = shared ? '保存到我的方案' : '当前方案';
    saveButton.textContent = shared ? '另存方案' : '保存';
    if (document.activeElement !== nameInput) nameInput.value = shared ? store.planName.replace(/^分享·/, '') : store.planName;
    statusLine.textContent = `${store.items.length} 件家具${store.dirty ? ' · 有未保存修改' : ''}`;
    syncList();
  }
  refresh();

  return {
    refresh,
    prefillName: name => { invalidateShare(); nameInput.value = name; opts.openPanel?.(); nameInput.focus(); }
  };
}
