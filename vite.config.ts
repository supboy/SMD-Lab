import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

function fixClipperUtf8Plugin() {
  return {
    name: 'fix-js-clipper-utf8',
    enforce: 'pre' as const,
    load(id: string) {
      const cleanId = id.split('?')[0];
      if (cleanId.endsWith('/js-clipper/clipper.js') || cleanId.endsWith('\\js-clipper\\clipper.js')) {
        return fs.readFileSync(cleanId, 'latin1');
      }
      return null;
    },
  };
}

const packageJson = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')
) as { version?: string };

export default defineConfig(() => {
  return {
    define: {
      __APP_VERSION__: JSON.stringify(process.env.APP_VERSION || packageJson.version || '1.0.0'),
    },
    plugins: [
      fixClipperUtf8Plugin(),
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'SMD Lab 贴片元件库存',
          short_name: 'SMD Lab',
          description: '支持本地 SQLite 存储、个人 NAS 数据库同步与 ESP32 RGB 亮灯找料的贴片元件库存管理软件。',
          theme_color: '#0B1117',
          background_color: '#0B1117',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 35 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,wasm}'],
          globIgnores: ['**/ort-wasm-*.wasm', 'ort/**'],
          navigateFallbackDenylist: [/^\/api\//, /^\/ocr-models\//, /^\/ort\//, /^\/sqljs\//],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^\/ocr-models\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ocr-models-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^\/ort\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ort-wasm-cache',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^\/sqljs\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'sqljs-wasm-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
        type: 'module',
      },
    }),
    {
      name: 'serve-and-copy-ocr-assets',
      configureServer(server) {
        const modelsDir = path.resolve(__dirname, 'node_modules/@gutenye/ocr-models/assets');
        const ortDir = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
        server.middlewares.use('/ocr-models', (req, res, next) => {
          const cleanPath = (req.url || '').split('?')[0].replace(/^\/+/, '');
          if (!cleanPath || cleanPath.includes('..')) return next();
          const fullPath = path.join(modelsDir, cleanPath);
          if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
            if (fullPath.endsWith('.txt')) {
              res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            } else {
              res.setHeader('Content-Type', 'application/octet-stream');
            }
            fs.createReadStream(fullPath).pipe(res);
            return;
          }
          next();
        });
        server.middlewares.use('/ort', (req, res, next) => {
          const cleanPath = (req.url || '').split('?')[0].replace(/^\/+/, '');
          if (!cleanPath || cleanPath.includes('..')) return next();
          const fullPath = path.join(ortDir, cleanPath);
          if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
            if (fullPath.endsWith('.wasm')) {
              res.setHeader('Content-Type', 'application/wasm');
            } else if (fullPath.endsWith('.mjs') || fullPath.endsWith('.js')) {
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            }
            fs.createReadStream(fullPath).pipe(res);
            return;
          }
          next();
        });
        const sqljsDir = path.resolve(__dirname, 'node_modules/sql.js/dist');
        server.middlewares.use('/sqljs', (req, res, next) => {
          const cleanPath = (req.url || '').split('?')[0].replace(/^\/+/, '');
          if (!cleanPath || cleanPath.includes('..')) return next();
          const fullPath = path.join(sqljsDir, cleanPath);
          if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
            if (fullPath.endsWith('.wasm')) {
              res.setHeader('Content-Type', 'application/wasm');
            } else if (fullPath.endsWith('.js')) {
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            }
            fs.createReadStream(fullPath).pipe(res);
            return;
          }
          next();
        });
      },
      closeBundle(error?: Error): void {
        if (error) return;
        const distDir = path.resolve(__dirname, 'dist');
        if (!fs.existsSync(distDir)) return;

        const modelsSrc = path.resolve(__dirname, 'node_modules/@gutenye/ocr-models/assets');
        const modelsDest = path.resolve(distDir, 'ocr-models');
        if (fs.existsSync(modelsSrc)) {
          fs.mkdirSync(modelsDest, { recursive: true });
          for (const name of ['ch_PP-OCRv4_det_infer.onnx', 'ch_PP-OCRv4_rec_infer.onnx', 'ppocr_keys_v1.txt']) {
            const srcFile = path.join(modelsSrc, name);
            if (fs.existsSync(srcFile)) {
              fs.copyFileSync(srcFile, path.join(modelsDest, name));
            }
          }
        }

        const ortSrc = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
        const ortDest = path.resolve(distDir, 'ort');
        if (fs.existsSync(ortSrc)) {
          fs.mkdirSync(ortDest, { recursive: true });
          for (const file of fs.readdirSync(ortSrc)) {
            if (
              file.startsWith('ort-wasm-simd-threaded') &&
              (file.endsWith('.wasm') || file.endsWith('.mjs'))
            ) {
              fs.copyFileSync(path.join(ortSrc, file), path.join(ortDest, file));
            }
          }
        }

        const sqljsSrc = path.resolve(__dirname, 'node_modules/sql.js/dist');
        const sqljsDest = path.resolve(distDir, 'sqljs');
        if (fs.existsSync(sqljsSrc)) {
          fs.mkdirSync(sqljsDest, { recursive: true });
          for (const file of ['sql-wasm-browser.wasm', 'sql-wasm.wasm']) {
            const srcFile = path.join(sqljsSrc, file);
            if (fs.existsSync(srcFile)) {
              fs.copyFileSync(srcFile, path.join(sqljsDest, file));
            }
          }
        }
      },
    },
    {
      name: 'copy-unbundled-src-assets',
      apply: 'build',
      closeBundle(error?: Error): void {
        if (error) {
          return;
        }
        const distDir = path.resolve(__dirname, 'dist');
        const srcAssets = path.resolve(__dirname, 'src/assets');
        const distAssets = path.resolve(distDir, 'src/assets');
        if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
          fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
        }
      },
    },
  ],
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    exclude: ['onnxruntime-web', '@gutenye/ocr-browser', '@gutenye/ocr-common'],
  },
  worker: {
    format: 'es',
    plugins: () => [fixClipperUtf8Plugin()],
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  server: {
    hmr: process.env.DISABLE_HMR !== 'true',
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
  },
};
});
