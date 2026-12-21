import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built site works from any sub-path (GitHub Pages, file shares, etc.).
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
  build: {
    sourcemap: true,
    // Rapier's -compat package inlines its WebAssembly, so the bundle is ~3.4 MB before gzip.
    chunkSizeWarningLimit: 3600,
  },
});
