import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { sceneAssets } from '../vite-assets.ts';

export default defineConfig({
  plugins: [react(), sceneAssets()],
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:4040' } },
  build: { rollupOptions: { input: { main: 'index.html' } } },
});
