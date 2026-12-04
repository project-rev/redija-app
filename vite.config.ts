import { defineConfig, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const projectRoot = import.meta.dirname;
const fsAllowList = [searchForWorkspaceRoot(projectRoot), projectRoot];
try {
  const realNodeModules = fs.realpathSync(path.resolve(projectRoot, 'node_modules'));
  if (!fsAllowList.includes(realNodeModules)) {
    fsAllowList.push(realNodeModules);
  }
} catch {
  // Ignora se node_modules ainda não existir
}

// https://vitejs.dev/config/
export default defineConfig({
  base: '/',
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'dev-api-feedback-mock',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url === '/api/feedback' && req.method === 'POST') {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: true, mock: true, message: 'Dev mock response' }));
            return;
          }
          next();
        });
      },
    },
    {
      name: 'redija-pwa-precache',
      closeBundle() {
        const distDir = path.resolve(projectRoot, 'dist');
        const swPath = path.join(distDir, 'sw.js');
        if (!fs.existsSync(swPath)) return;

        const shellUrls = new Set<string>([
          '/',
          '/index.html',
          '/manifest.webmanifest',
          '/offline.html',
          '/favicon.svg',
          '/theme-init.js',
          '/icons/icon-192.png',
          '/icons/icon-512.png',
        ]);

        const assetsDir = path.join(distDir, 'assets');
        if (fs.existsSync(assetsDir)) {
          for (const file of fs.readdirSync(assetsDir)) {
            // Exclui .wasm do precache inicial (RDJ-04.2: .wasm usa cache-first sob demanda)
            if (file.endsWith('.js') || file.endsWith('.css')) {
              shellUrls.add(`/assets/${file}`);
            }
          }
        }

        const sortedUrls = Array.from(shellUrls).sort();
        const versionHash = crypto
          .createHash('sha256')
          .update(sortedUrls.join('|'))
          .digest('hex')
          .slice(0, 12);

        const swSource = fs.readFileSync(swPath, 'utf8');
        const updatedSw = swSource
          .replace("'__REDIJA_PWA_VERSION__'", JSON.stringify(versionHash))
          .replace('__REDIJA_PRECACHE_URLS__', JSON.stringify(sortedUrls));
        fs.writeFileSync(swPath, updatedSw, 'utf8');
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'tiptap-vendor',
              test: /node_modules[\\/]@tiptap[\\/]/,
            },
            {
              name: 'storage-vendor',
              test: /node_modules[\\/]dexie[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 3000,
    open: false,
    fs: {
      allow: fsAllowList,
    },
  },
});
