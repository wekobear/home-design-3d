import { version } from './package.json';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { modelsPackPlugin } from './vite.shared';

const root = path.dirname(fileURLToPath(import.meta.url));

// 公开构建（默认）：产物 dist/ 白名单物理隔离，不含 app/private/ 与 private.html
export default defineConfig({
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(version) },
  server: { port: 5173, host: true },
  build: { target: 'esnext' },
  resolve: {
    alias: { '@profile': fileURLToPath(new URL('./src/profile.public.ts', import.meta.url)) }
  },
  plugins: [
    modelsPackPlugin(root),
    {
      name: 'inline-public-viewer',
      apply: 'build',
      transformIndexHtml: {
        order: 'post',
        handler(html, { bundle }) {
          if (!bundle) return html;
          // A single public document avoids a second round trip on a cold start.
          // Keep the external entry if a future build adds imports that need a file URL.
          const page = html.replace(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (tag, href: string) => {
            const key = href.replace(/^\//, '');
            const asset = bundle[key];
            if (asset?.type !== 'asset') return tag;
            delete bundle[key];
            return '<style>' + asset.source + '</style>';
          });
          let script = '';
          const shell = page.replace(/<script\b[^>]*type="module"[^>]*src="([^"]+)"[^>]*><\/script>/, (tag, src: string) => {
            const key = src.replace(/^\//, '');
            const entry = bundle[key];
            if (entry?.type !== 'chunk' || !entry.isEntry || entry.imports.length || entry.dynamicImports.length) return tag;
            script = '<script type="module">' + entry.code.replace(/<\/script/gi, '<\\/script') + '</script>';
            delete bundle[key];
            return '';
          });
          return shell.replace('</body>', () => script + '</body>');
        }
      }
    }
  ]
});
