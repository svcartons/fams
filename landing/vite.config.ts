import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

// The landing page builds into the app's public folder, so Vercel serves it at /welcome-next/
// next to the current /welcome/ page until it replaces it.
export default defineConfig({
  base: '/welcome-next/',
  plugins: [react()],
  build: {outDir: '../frontend/public/welcome-next', emptyOutDir: true},
});
