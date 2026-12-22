import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

// Served at /welcome/pilot/, inside the landing page's folder and with its fonts and logo.
export default defineConfig({
  base: '/welcome/pilot/',
  plugins: [react()],
  build: {outDir: '../public/welcome/pilot', emptyOutDir: true, rollupOptions: {external: [/^\/welcome\//]}},
});
