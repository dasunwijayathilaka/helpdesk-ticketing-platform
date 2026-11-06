import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  server: {
    port: 5177,
    host: '0.0.0.0',
    proxy: { '/api': { target: 'http://127.0.0.1:3007', changeOrigin: false } }
  }
});
