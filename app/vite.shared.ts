import type { Plugin } from 'vite';
import path from 'node:path';
import fs from 'node:fs';

const VIRTUAL_ID = 'virtual:models-pack';
const RESOLVED_ID = '\0' + VIRTUAL_ID;

/** 仅内联默认布局首屏用到的 GLB 模型（消除首屏 9 次 HTTP 往返），其余目录模型按需 fetch */
export function modelsPackPlugin(rootDir: string): Plugin {
  const modelsDir = path.join(rootDir, 'public/models');
  return {
    name: 'models-pack',
    resolveId: id => (id === VIRTUAL_ID ? RESOLVED_ID : null),
    load(id) {
      if (id !== RESOLVED_ID) return null;
      const defaultPlan = JSON.parse(fs.readFileSync(path.join(rootDir, 'src/data/default-layout.json'), 'utf8'));
      const catalog = JSON.parse(fs.readFileSync(path.join(rootDir, 'src/data/catalog.json'), 'utf8'));
      const usedAssets = new Set<string>(defaultPlan.items.map((i: { assetId: string }) => i.assetId));
      const entries: Record<string, string> = {};
      for (const a of catalog.assets as { id: string; glb: string }[]) {
        if (!usedAssets.has(a.id)) continue;
        const file = path.join(modelsDir, path.basename(a.glb));
        if (fs.existsSync(file)) entries[a.glb] = fs.readFileSync(file).toString('base64');
      }
      return `export default ${JSON.stringify(entries)};`;
    }
  };
}
