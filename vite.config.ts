import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    rollupOptions: {
      output: { manualChunks: { katex: ['katex'] } },
    },
  },
  server: {
    port: 5179,
    proxy: {
      '/api': 'http://127.0.0.1:4321',
    },
  },
});
