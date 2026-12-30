import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const shopServer = `http://localhost:${process.env['DEMO_SHOP_PORT'] ?? '4100'}`;

export default defineConfig({
  root: 'web',
  plugins: [react(), tailwindcss()],
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: { port: 5174, strictPort: true, proxy: { '/shop': shopServer } },
  test: { root: '.', environment: 'node' },
});
