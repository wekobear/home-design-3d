// 单元测试共享脚手架：给纯浏览器 API 依赖的模块提供最小 shim。
// 生产代码本身不变——这里只补齐 Node 环境缺的全局对象。

/** 极简 localStorage shim（同步、持久于内存，可导出内部状态做断言） */
export function installLocalStorage(): Map<string, string> {
  const store = new Map<string, string>();
  const shim: Storage = {
    get length(): number { return store.size; },
    clear: () => store.clear(),
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    key: (i: number) => [...store.keys()][i] ?? null,
    removeItem: (k: string) => { store.delete(k); },
    setItem: (k: string, v: string) => { store.set(k, String(v)); }
  };
  Object.defineProperty(globalThis, 'localStorage', { value: shim, configurable: true, writable: true });
  return store;
}

/** buildShareUrl 依赖 location；给一个确定性的假地址 */
export function installLocation(origin = 'http://bench.local', pathname = '/'): void {
  Object.defineProperty(globalThis, 'location', {
    value: { origin, pathname, search: '', hash: '' },
    configurable: true,
    writable: true
  });
}
