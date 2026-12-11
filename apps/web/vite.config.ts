import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // Same-origin in development: the API runs on :8787 behind this proxy.
    proxy: {
      '/v1': 'http://localhost:8787',
      '/media': 'http://localhost:8787',
    },
  },
  build: {
    target: 'es2022',
    // Maps are generated for debugging but not referenced from the bundles; deploys skip *.map.
    sourcemap: 'hidden',
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router'],
          query: ['@tanstack/react-query'],
        },
      },
    },
  },
});
