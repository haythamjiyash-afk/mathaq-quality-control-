import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

// The app is deployed on Netlify at the domain root ("/"), but the GitHub Pages
// workflow serves it from the repository sub-path. Hardcoding the sub-path made
// every asset URL 404 on Netlify, leaving a blank white screen.
const GITHUB_PAGES_BASE = '/mathaq-quality-control-/';
const base =
  process.env.VITE_BASE_PATH ||
  (process.env.GITHUB_ACTIONS === 'true' && !process.env.NETLIFY ? GITHUB_PAGES_BASE : '/');

export default defineConfig(() => {
  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'icon.svg',
          'logo-mathaq.png',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: base,
          name: 'إنتاج المذاق',
          short_name: 'إنتاج المذاق',
          description:
            'نظام إداري وتشغيلي متكامل لمراقبة وتقييم أداء أقسام الإنتاج في مطاعم المذاق اليمني.',
          dir: 'rtl',
          lang: 'ar',
          theme_color: '#4A200D',
          background_color: '#F4F1E0',
          display: 'standalone',
          orientation: 'any',
          start_url: base,
          scope: base,
          icons: [
            {
              src: './pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: './pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: './pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,jpg,woff,woff2}'],
          navigateFallbackDenylist: [/^\/api\//, /^\/health$/],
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
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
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
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      fs: {
        strict: true,
        allow: [
          path.resolve(__dirname, 'src'),
          path.resolve(__dirname, 'shared'),
          path.resolve(__dirname, 'public'),
          path.resolve(__dirname, 'node_modules'),
          path.resolve(__dirname, 'dev-dist'),
          path.resolve(__dirname, 'index.html'),
        ],
        deny: [
          '**/data/**',
          '**/server/**',
          '**/server.ts',
          '**/server.js',
          '**/.env*',
          '**/.git/**',
          '**/.aistudio/**',
          '**/.github/**',
          '**/*.db',
          '**/*.db-*',
          '**/*.sqlite*',
          '**/*.bak',
          '**/backup_log.json',
          '**/package.json',
          '**/package-lock.json',
          '**/bun.lock',
          '**/tsconfig.json',
          '**/vite.config.*',
          '**/netlify.toml',
          '**/metadata.json',
          '**/firestore.rules',
        ],
      },
    },
  };
});
