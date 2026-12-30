import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The page and the API share one address, as they will behind Nginx, so cookies simply work.
const proxy = { '/api': `http://localhost:${process.env['PORT'] ?? '4000'}` };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true, proxy },
  preview: { proxy },
  test: { environment: 'node' },
});
