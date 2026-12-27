import { version } from './package.json';
import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { modelsPackPlugin } from './vite.shared';

const root = path.dirname(fileURLToPath(import.meta.url));
const localDir = path.join(root, 'private');
const privateDir = fs.existsSync(path.join(localDir, 'data/archive.json')) ? localDir : path.join(root, 'sample-archive');
const outDir = path.join(root, 'dist-private');
const MIME: Record<string, string> = {
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp'
};

function privateAssets(): Plugin {
  return {
    name: 'private-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rel = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
        const file = path.join(privateDir, rel);
        if (!file.startsWith(privateDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        res.setHeader('Content-Type', MIME[path.extname(file)] ?? 'application/octet-stream');
        fs.createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      fs.cpSync(privateDir, outDir, { recursive: true });
    }
  };
}

export default defineConfig({
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(version) },
  // 私有档案版只绑定回环地址：业主档案/图纸/水电数据绝不对局域网或外网暴露。
  // dev:private（server）与 preview:private（preview）都固定 127.0.0.1。
  server: { port: 5174, host: '127.0.0.1' },
  preview: { host: '127.0.0.1', port: 4175, strictPort: true },
  build: { target: 'esnext', outDir: 'dist-private', emptyOutDir: true, rollupOptions: { input: path.join(root, 'private.html') } },
  resolve: { alias: { '@profile': fileURLToPath(new URL('./src/profile.private.ts', import.meta.url)) } },
  plugins: [modelsPackPlugin(root), privateAssets()]
});
