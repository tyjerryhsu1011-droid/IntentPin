import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { intentPinBridgePlugin } from './server/bridgePlugin';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss(), intentPinBridgePlugin()],
  server: {
    port: 5174,
    strictPort: false,
  },
  build: {
    rollupOptions: {
      input: {
        pin2d: path.resolve(__dirname, '2d.html'),
        pin3d: path.resolve(__dirname, '3d.html'),
      },
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('three') || id.includes('@react-three')) return 'vendor-three';
          if (id.includes('react')) return 'vendor-react';
          return undefined;
        },
      },
    },
  },
});
