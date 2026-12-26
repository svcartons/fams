import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Serves MediaPipe's engine from this site. Copied from the installed package, not committed. */
function mediapipeEngine() {
  const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
  return {
    name: 'copy-mediapipe-engine',
    buildStart() {
      mkdirSync(at('./public/mediapipe'), { recursive: true });
      for (const file of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
        copyFileSync(at(`./node_modules/@mediapipe/tasks-vision/wasm/${file}`), at(`./public/mediapipe/${file}`));
      }
    },
  };
}

export default defineConfig({
  // Which release a fault report came from
  define: { __APP_VERSION__: JSON.stringify((process.env.VERCEL_GIT_COMMIT_SHA || 'dev').slice(0, 7)) },
  plugins: [
    mediapipeEngine(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['vite.svg'],
      workbox: {
        // The public website is not part of the app, so the app must not answer for its pages
        navigateFallbackDenylist: [/^\/welcome(?:\/|$)/, /^\/api\//],
        globIgnores: ['**/models/**', '**/mediapipe/**', '**/vendor-faceapi*.js'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            // The owner's reports, the audit log, backup files and payslips are never kept in the browser's cache
            urlPattern: /^\/api\/(owner|reports|audit|backup|payslips)(?:\/|$)/,
            handler: 'NetworkOnly',
          },
          {
            // Session and login responses must never be replayed from a service-worker cache.
            urlPattern: /^\/api\/auth(?:\/|$)/,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /^\/api\/.*/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-cache',
              networkTimeoutSeconds: 5,
            },
          },
        ],
      },
      manifest: {
        name: 'FAMS Attendance Kiosk',
        short_name: 'FAMS Kiosk',
        description: 'Factory floor face attendance — install on tablets',
        theme_color: '#1D4ED8',
        background_color: '#F5F5F4',
        display: 'standalone',
        orientation: 'any',
        start_url: '/kiosk',
        scope: '/',
        lang: 'en',
        categories: ['business', 'productivity'],
        icons: [
          {
            src: '/vite.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': 'http://localhost:3007',
      '/socket.io': {
        target: 'http://localhost:3007',
        ws: true,
      },
    },
  },
  build: {
    // ── Bundle size optimizations ──────────────────────────────────
    target: 'es2020',
    sourcemap: false,           // No source maps in production (saves ~4 MB)
    minify: 'esbuild',          // esbuild is 20x faster than terser, same output
    cssMinify: true,
    chunkSizeWarningLimit: 1800, // Suppress warning for the large face-api chunk

    rollupOptions: {
      output: {
        // ── Manual Chunking Strategy ───────────────────────────────
        // Splits the bundle so browsers can cache framework code separately
        // from app code. When you update the app, only app chunks re-download.
        manualChunks: {
          // React core — changes rarely, will be cached for a long time
          'vendor-react': ['react', 'react-dom', 'react-router'],
          // Charting library — large but rarely updated
          'vendor-charts': ['recharts'],
          // face-api.js is ~5 MB minified; isolate it so it's cached separately
          'vendor-faceapi': ['face-api.js'],
          // UI libraries
          'vendor-ui': ['lucide-react', 'sonner'],
        },
      },
    },
  },
});
