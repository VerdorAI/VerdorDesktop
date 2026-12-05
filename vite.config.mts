import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import svgr from 'vite-plugin-svgr';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * 将 `@react-symbols/icons/files` 与 `/folders` 的动态 `import()` 隔离至独立虚拟模块，
 * 避免与 Tier 1 静态导入共享底层单文件产物而导致长尾图标被动打入首屏 `modulepreload` chunk。
 */
function splitReactSymbolsTier2(): Plugin {
  const pkgBuildDir = path.resolve(rootDir, 'node_modules/@react-symbols/icons/build');
  const VIRTUAL_FILES = '\0verdor-symbols-tier2:files';
  const VIRTUAL_FOLDERS = '\0verdor-symbols-tier2:folders';
  const VIRTUAL_FILES_CHUNK = '\0verdor-symbols-tier2:files-impl';
  const VIRTUAL_FOLDERS_CHUNK = '\0verdor-symbols-tier2:folders-impl';

  const readRewrittenIndex = (sub: 'files' | 'folders', targetChunkId: string) => {
    const indexSrc = fs.readFileSync(path.join(pkgBuildDir, sub, 'index.mjs'), 'utf8');
    return indexSrc.replace(/from\s*["']\.\.\/[^"']+["']/, `from ${JSON.stringify(targetChunkId)}`);
  };

  const readChunkBundle = (prefix: 'files-' | 'folders-') => {
    const entry = fs
      .readdirSync(pkgBuildDir)
      .find((name) => name.startsWith(prefix) && name.endsWith('.mjs'));
    if (!entry) {
      throw new Error(`Unable to locate @react-symbols/icons build chunk (${prefix}*.mjs)`);
    }
    return fs.readFileSync(path.join(pkgBuildDir, entry), 'utf8');
  };

  return {
    name: 'verdor-split-react-symbols-tier2',
    apply: 'build',
    resolveDynamicImport(specifier) {
      if (specifier === '@react-symbols/icons/files') return VIRTUAL_FILES;
      if (specifier === '@react-symbols/icons/folders') return VIRTUAL_FOLDERS;
      return null;
    },
    resolveId(source) {
      if (
        source === VIRTUAL_FILES ||
        source === VIRTUAL_FOLDERS ||
        source === VIRTUAL_FILES_CHUNK ||
        source === VIRTUAL_FOLDERS_CHUNK
      ) {
        return source;
      }
      return null;
    },
    load(id) {
      if (id === VIRTUAL_FILES) return readRewrittenIndex('files', VIRTUAL_FILES_CHUNK);
      if (id === VIRTUAL_FOLDERS) return readRewrittenIndex('folders', VIRTUAL_FOLDERS_CHUNK);
      if (id === VIRTUAL_FILES_CHUNK) return readChunkBundle('files-');
      if (id === VIRTUAL_FOLDERS_CHUNK) return readChunkBundle('folders-');
      return null;
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), svgr(), splitReactSymbolsTier2()],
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
