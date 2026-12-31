import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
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

/**
 * 将 `lucide-react/dynamicIconImports` 的全套 `2,465` 枚图标隔离为单一独立懒加载 chunk，
 * 避免命中 `vendor-ui` 首屏分包正则造成启动体积暴涨，或散落成两千余个碎片文件。
 */
function splitLucideTier2(): Plugin {
  const pkgEsmDir = path.resolve(rootDir, 'node_modules/lucide-react/dist/esm');
  const VIRTUAL_CATALOG = '\0verdor-lucide-tier2:catalog';

  const buildVirtualCatalog = (): string => {
    const importsSrc = fs.readFileSync(path.join(pkgEsmDir, 'dynamicIconImports.mjs'), 'utf8');
    const entryRe = /"([^"]+)":\s*\(\)\s*=>\s*import\('\.\/icons\/([^']+)\.mjs'\)/g;
    const aliases: Record<string, string> = {};
    const targets = new Set<string>();
    let match: RegExpExecArray | null;
    while ((match = entryRe.exec(importsSrc))) {
      aliases[match[1]] = match[2];
      targets.add(match[2]);
    }

    const nodes: Record<string, unknown> = {};
    for (const target of targets) {
      const iconSrc = fs.readFileSync(path.join(pkgEsmDir, 'icons', `${target}.mjs`), 'utf8');
      const dataMatch = iconSrc.match(/const __iconData = (\{[\s\S]*?\n\});/);
      if (!dataMatch) {
        throw new Error(`Unable to extract __iconData from lucide-react icon: ${target}`);
      }
      const parsed = vm.runInNewContext(`(${dataMatch[1]})`) as { node: unknown };
      nodes[target] = parsed.node;
    }

    return [
      `import { createLucideIcon } from 'lucide-react';`,
      `const NODES = ${JSON.stringify(nodes)};`,
      `const ALIASES = ${JSON.stringify(aliases)};`,
      `const cache = new Map();`,
      `function resolveIcon(name) {`,
      `  const target = ALIASES[name];`,
      `  if (!target) return null;`,
      `  let comp = cache.get(target);`,
      `  if (!comp) {`,
      `    comp = createLucideIcon({ name: target, size: 24, node: NODES[target] });`,
      `    cache.set(target, comp);`,
      `  }`,
      `  return comp;`,
      `}`,
      `const dynamicIconImports = Object.fromEntries(`,
      `  Object.keys(ALIASES).map((name) => [`,
      `    name,`,
      `    () => Promise.resolve({ default: resolveIcon(name) }),`,
      `  ]),`,
      `);`,
      `export default dynamicIconImports;`,
    ].join('\n');
  };

  return {
    name: 'verdor-split-lucide-tier2',
    apply: 'build',
    resolveDynamicImport(specifier) {
      if (specifier === 'lucide-react/dynamicIconImports') return VIRTUAL_CATALOG;
      return null;
    },
    resolveId(source) {
      if (source === VIRTUAL_CATALOG) return source;
      return null;
    },
    load(id) {
      if (id === VIRTUAL_CATALOG) return buildVirtualCatalog();
      return null;
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), svgr(), splitReactSymbolsTier2(), splitLucideTier2()],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src/renderer'),
      '@shared': path.resolve(rootDir, 'src/shared'),
    },
  },
  base: './',
  root: rootDir,
  worker: {
    format: 'es',
  },
  build: {
    outDir: path.resolve(rootDir, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome130',
    rolldownOptions: {
      input: {
        main: path.resolve(rootDir, 'index.html'),
        'plugin-window': path.resolve(rootDir, 'plugin-window.html'),
      },
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](?:react|react-dom|scheduler|use-sync-external-store)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-tanstack',
              test: /node_modules[\\/]@tanstack[\\/]/,
              priority: 25,
            },
            {
              name: 'vendor-motion',
              test: /node_modules[\\/](?:motion|motion-dom|motion-utils|framer-motion)[\\/]/,
              priority: 22,
            },
            {
              name: 'vendor-ui',
              test: /node_modules[\\/](?:@base-ui|@floating-ui|@radix-ui|lucide-react|cmdk|react-resizable-panels|class-variance-authority|clsx|tailwind-merge)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-rpc',
              test: /node_modules[\\/](?:@connectrpc|@bufbuild|zustand)[\\/]/,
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
