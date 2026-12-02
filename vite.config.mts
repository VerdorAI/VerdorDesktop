import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import svgr from 'vite-plugin-svgr';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss(), svgr()],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src/renderer'),
      '@shared': path.resolve(rootDir, 'src/shared'),
    },
  },
  base: './',
  root: rootDir,
  build: {
    outDir: path.resolve(rootDir, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome130',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules\/(?:react|react-dom|scheduler)\//,
              priority: 30,
            },
            {
              name: 'vendor-tanstack',
              test: /node_modules\/@tanstack\//,
              priority: 25,
            },
            {
              name: 'vendor-ui',
              test: /node_modules\/(?:@radix-ui|lucide-react|cmdk|react-resizable-panels|class-variance-authority|clsx|tailwind-merge)\//,
              priority: 20,
            },
            {
              name: 'vendor-rpc',
              test: /node_modules\/(?:@connectrpc|@bufbuild|zustand)\//,
              priority: 15,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
