/**
 * `[Renderer]` `@react-symbols/icons` 文件与目录图标两级资产注册表（唯一包导入网关）。
 *
 * @remarks
 * 本文件是全仓**唯一允许导入 `@react-symbols/icons/*`** 的收口模块（受 `spec/0011` 与
 * `scripts/check-ui-sop.mjs` 规则 E 静态门禁强制守护；严禁导入 `@react-symbols/icons/utils`）：
 * - **Tier 1（高频核心集）**：静态按需导入约 40 枚最高频文件与核心目录图标，首屏 `0ms` 同步直出；
 * - **Tier 2（长尾全集）**：通过动态 `import('@react-symbols/icons/files')` /
 *   `import('@react-symbols/icons/folders')` 按需加载并写入模块级缓存与去重在途表；
 * - **浅色主题对比度保护**：对浅黄/含白底高亮度图标维护 `LIGHT_CONTRAST_KEYS` 白名单，
 *   在「日和竹影」暖白纸面上自动施加轻柔轮廓阴影以维持高辨识度。
 *
 * @packageDocumentation
 */

import type * as React from 'react';
import {
  BracketsSky,
  BracketsYellow,
  CLang,
  Claude,
  CodeOrange,
  Database,
  Docker,
  Document,
  Dts,
  Gear,
  Git,
  Go,
  GoMod,
  Image as SymbolsImage,
  Js,
  Lock,
  MDX,
  Markdown,
  Node as NodeIcon,
  PDF,
  PNPM,
  Proto,
  Python,
  Reactjs,
  Reactts,
  Rust,
  SVG as SvgFile,
  Sass,
  Shell,
  Text,
  TsTest,
  Tsconfig,
  TypeScript,
  Vite,
  XML,
  Yaml,
  Zip,
} from '@react-symbols/icons/files';
import {
  Folder,
  FolderApp,
  FolderAssets,
  FolderBuild,
  FolderConfig,
  FolderCore,
  FolderDocuments,
  FolderGithub,
  FolderHooks,
  FolderNodeModules,
  FolderOpen,
  FolderReact,
  FolderShared,
  FolderSrc,
  FolderUtils,
} from '@react-symbols/icons/folders';
import type { SymbolFileIconKey, SymbolFolderIconKey } from './fileTypeIconResolver';

// ==============================
// 导出图标组件与解析结果契约
// ==============================

/** Symbols SVG React 组件统一签名。 */
export type SymbolSvgComponent = React.ComponentType<React.SVGProps<SVGSVGElement>>;

/** 已就绪的图标渲染条目。 */
export interface ResolvedSymbolIconEntry {
  /** 可直接渲染的 Symbols React SVG 组件。 */
  readonly Component: SymbolSvgComponent;
  /** 资产加载层级。 */
  readonly tier: 'tier1' | 'tier2';
  /** 是否在浅色主题下需要轻柔对比度保护。 */
  readonly needsLightContrast: boolean;
}

// ==============================
// Tier 1 高频静态表与浅色对比度白名单
// ==============================

/** 在暖白浅色主题（「日和竹影」）下偏浅、需要轻微光学轮廓保护的图标键名集合。 */
const LIGHT_CONTRAST_KEYS = new Set<string>([
  'js',
  'json',
  'node',
  'archive',
  'zig',
  'bun',
  'font',
  'folder-services',
]);

/** Tier 1 高频文件图标静态直出表（首屏 0ms 同步渲染）。 */
const TIER1_FILE_ICONS: Readonly<Record<string, SymbolSvgComponent>> = Object.freeze({
  ts: TypeScript,
  'ts-def': Dts,
  'ts-test': TsTest,
  'react-ts': Reactts,
  js: Js,
  react: Reactjs,
  go: Go,
  'go-mod': GoMod,
  rust: Rust,
  python: Python,
  c: CLang,
  html: CodeOrange,
  css: BracketsSky,
  sass: Sass,
  json: BracketsYellow,
  yaml: Yaml,
  toml: Gear,
  xml: XML,
  markdown: Markdown,
  mdx: MDX,
  proto: Proto,
  shell: Shell,
  docker: Docker,
  git: Git,
  env: Gear,
  lock: Lock,
  test: TsTest,
  pdf: PDF,
  image: SymbolsImage,
  svg: SvgFile,
  archive: Zip,
  database: Database,
  text: Text,
  node: NodeIcon,
  pnpm: PNPM,
  vite: Vite,
  tsconfig: Tsconfig,
  claude: Claude,
  generic: Document,
});

/** Tier 2 长尾文件键名集合（用于判断同步未命中时是否需要触发按需异步分包加载）。 */
const TIER2_FILE_KEYS = new Set<string>([
  'react-test',
  'js-test',
  'java',
  'kotlin',
  'swift',
  'dart',
  'h',
  'cpp',
  'csharp',
  'ruby',
  'php',
  'lua',
  'zig',
  'scala',
  'elixir',
  'erlang',
  'haskell',
  'r',
  'solidity',
  'nix',
  'terraform',
  'graphql',
  'prisma',
  'cmake',
  'notebook',
  'tex',
  'sql',
  'vue',
  'svelte',
  'astro',
  'stylus',
  'github',
  'vitest',
  'jest',
  'gif',
  'video',
  'audio',
  'font',
  'csv',
  'patch',
  'http',
  'npm',
  'yarn',
  'bun',
  'tailwind',
  'eslint',
  'prettier',
  'biome',
  'editorconfig',
  'next',
  'nuxt',
  'postcss',
  'storybook',
  'license',
  'cursor',
  'robot',
]);

/** Tier 1 高频目录图标静态直出表（首屏 0ms 同步渲染）。 */
const TIER1_FOLDER_ICONS: Readonly<Record<string, SymbolSvgComponent>> = Object.freeze({
  'folder-default': Folder,
  'folder-open': FolderOpen,
  'folder-src': FolderSrc,
  'folder-components': FolderReact,
  'folder-hooks': FolderHooks,
  'folder-utils': FolderUtils,
  'folder-app': FolderApp,
  'folder-core': FolderCore,
  'folder-shared': FolderShared,
  'folder-assets': FolderAssets,
  'folder-docs': FolderDocuments,
  'folder-config': FolderConfig,
  'folder-github': FolderGithub,
  'folder-node-modules': FolderNodeModules,
  'folder-dist': FolderBuild,
});

/** Tier 2 长尾目录键名集合。 */
const TIER2_FOLDER_KEYS = new Set<string>([
  'folder-helpers',
  'folder-stores',
  'folder-features',
  'folder-routes',
  'folder-layout',
  'folder-tests',
  'folder-proto',
  'folder-images',
  'folder-fonts',
  'folder-scripts',
  'folder-git',
  'folder-target',
  'folder-docker',
  'folder-database',
  'folder-models',
  'folder-services',
  'folder-providers',
  'folder-claude',
  'folder-vscode',
  'folder-i18n',
]);

// ==============================
// Tier 2 模块级去重懒加载缓存
// ==============================

type Tier2SymbolMap = Readonly<Record<string, SymbolSvgComponent>>;

const tier2FileCache = new Map<string, ResolvedSymbolIconEntry>();
const tier2FolderCache = new Map<string, ResolvedSymbolIconEntry>();

let tier2FilesPromise: Promise<Tier2SymbolMap | null> | null = null;
let tier2FoldersPromise: Promise<Tier2SymbolMap | null> | null = null;

function loadTier2FilesMap(): Promise<Tier2SymbolMap | null> {
  if (!tier2FilesPromise) {
    tier2FilesPromise = import('@react-symbols/icons/files')
      .then((m): Tier2SymbolMap => ({
        'react-test': m.ReactTest,
        'js-test': m.JsTest,
        java: m.Java,
        kotlin: m.Kotlin,
        swift: m.Swift,
        dart: m.Dart,
        h: m.H,
        cpp: m.Cplus,
        csharp: m.Csharp,
        ruby: m.Ruby,
        php: m.PHP,
        lua: m.Lua,
        zig: m.Zig,
        scala: m.Scala,
        elixir: m.Elixir,
        erlang: m.Erlang,
        haskell: m.Haskell,
        r: m.R,
        solidity: m.Solidity,
        nix: m.Nix,
        terraform: m.Terraform,
        graphql: m.Graphql,
        prisma: m.Prisma,
        cmake: m.CMake,
        notebook: m.Notebook,
        tex: m.Tex,
        sql: m.Database,
        vue: m.Vue,
        svelte: m.Svelte,
        astro: m.Astro,
        stylus: m.Stylus,
        github: m.Github,
        vitest: m.Vitest,
        jest: m.Jest,
        gif: m.Gif,
        video: m.Video,
        audio: m.Audio,
        font: m.Font,
        csv: m.Csv,
        patch: m.Patch,
        http: m.Http,
        npm: m.NPM,
        yarn: m.Yarn,
        bun: m.Bun,
        tailwind: m.Tailwind,
        eslint: m.Eslint,
        prettier: m.Prettier,
        biome: m.Biome,
        editorconfig: m.EditorConfig,
        next: m.Next,
        nuxt: m.Nuxt,
        postcss: m.PostCSS,
        storybook: m.Storybook,
        license: m.License,
        cursor: m.Cursor,
        robot: m.Robot,
      }))
      .catch(() => {
        tier2FilesPromise = null;
        return null;
      });
  }
  return tier2FilesPromise;
}

function loadTier2FoldersMap(): Promise<Tier2SymbolMap | null> {
  if (!tier2FoldersPromise) {
    tier2FoldersPromise = import('@react-symbols/icons/folders')
      .then((m): Tier2SymbolMap => ({
        'folder-helpers': m.FolderHelpers,
        'folder-stores': m.FolderPurple,
        'folder-features': m.FolderModules,
        'folder-routes': m.FolderRouter,
        'folder-layout': m.FolderLayout,
        'folder-tests': m.FolderGreen,
        'folder-proto': m.FolderInterfaces,
        'folder-images': m.FolderImages,
        'folder-fonts': m.FolderFonts,
        'folder-scripts': m.FolderYellow,
        'folder-git': m.FolderRed,
        'folder-target': m.FolderTarget,
        'folder-docker': m.FolderDocker,
        'folder-database': m.FolderDatabase,
        'folder-models': m.FolderModels,
        'folder-services': m.FolderServices,
        'folder-providers': m.FolderProviders,
        'folder-claude': m.FolderClaude,
        'folder-vscode': m.FolderVSCode,
        'folder-i18n': m.FolderI18n,
      }))
      .catch(() => {
        tier2FoldersPromise = null;
        return null;
      });
  }
  return tier2FoldersPromise;
}

// ==============================
// 导出查询、兜底与按需加载 API
// ==============================

/** `[Renderer]` 返回柔和圆角通用文档兜底图标。 */
export function getFallbackFileSymbol(): SymbolSvgComponent {
  return Document;
}

/** `[Renderer]` 返回柔和圆角通用文件夹兜底图标（支持展开态）。 */
export function getFallbackFolderSymbol(open = false): SymbolSvgComponent {
  return open ? FolderOpen : Folder;
}

/** `[Renderer]` 判断给定文件键名是否属于 Tier 2 长尾按需加载集。 */
export function isTier2FileSymbolKey(key: SymbolFileIconKey): boolean {
  return TIER2_FILE_KEYS.has(key);
}

/** `[Renderer]` 判断给定目录键名是否属于 Tier 2 长尾按需加载集。 */
export function isTier2FolderSymbolKey(key: SymbolFolderIconKey): boolean {
  return TIER2_FOLDER_KEYS.has(key);
}

/**
 * `[Renderer]` 同步读取可直接渲染的文件图标（命中 Tier 1 静态表或 Tier 2 内存缓存）。
 */
export function getSyncFileSymbol(key: SymbolFileIconKey): ResolvedSymbolIconEntry | null {
  const tier1 = TIER1_FILE_ICONS[key];
  if (tier1) {
    return {
      Component: tier1,
      tier: 'tier1',
      needsLightContrast: LIGHT_CONTRAST_KEYS.has(key),
    };
  }
  return tier2FileCache.get(key) ?? null;
}

/**
 * `[Renderer]` 异步加载 Tier 2 长尾文件图标并写入模块级去重缓存。
 */
export async function loadTier2FileSymbol(
  key: SymbolFileIconKey,
): Promise<ResolvedSymbolIconEntry | null> {
  const syncHit = getSyncFileSymbol(key);
  if (syncHit) return syncHit;

  if (!TIER2_FILE_KEYS.has(key)) return null;

  const map = await loadTier2FilesMap();
  const cached = tier2FileCache.get(key);
  if (cached) return cached;

  const candidate = map?.[key];
  if (typeof candidate !== 'function') return null;

  const resolved: ResolvedSymbolIconEntry = {
    Component: candidate,
    tier: 'tier2',
    needsLightContrast: LIGHT_CONTRAST_KEYS.has(key),
  };
  tier2FileCache.set(key, resolved);
  return resolved;
}

/**
 * `[Renderer]` 同步读取可直接渲染的语义目录图标（命中 Tier 1 静态表或 Tier 2 内存缓存）。
 */
export function getSyncFolderSymbol(key: SymbolFolderIconKey): ResolvedSymbolIconEntry | null {
  const tier1 = TIER1_FOLDER_ICONS[key];
  if (tier1) {
    return {
      Component: tier1,
      tier: 'tier1',
      needsLightContrast: LIGHT_CONTRAST_KEYS.has(key),
    };
  }
  return tier2FolderCache.get(key) ?? null;
}

/**
 * `[Renderer]` 异步加载 Tier 2 长尾语义目录图标并写入模块级去重缓存。
 */
export async function loadTier2FolderSymbol(
  key: SymbolFolderIconKey,
): Promise<ResolvedSymbolIconEntry | null> {
  const syncHit = getSyncFolderSymbol(key);
  if (syncHit) return syncHit;

  if (!TIER2_FOLDER_KEYS.has(key)) return null;

  const map = await loadTier2FoldersMap();
  const cached = tier2FolderCache.get(key);
  if (cached) return cached;

  const candidate = map?.[key];
  if (typeof candidate !== 'function') return null;

  const resolved: ResolvedSymbolIconEntry = {
    Component: candidate,
    tier: 'tier2',
    needsLightContrast: LIGHT_CONTRAST_KEYS.has(key),
  };
  tier2FolderCache.set(key, resolved);
  return resolved;
}

/**
 * `[Renderer]` 仅用于测试重置 Tier 2 内存缓存与在途模块引用。
 *
 * @internal
 */
export function resetFileTypeIconRegistryForTests(): void {
  tier2FileCache.clear();
  tier2FolderCache.clear();
  tier2FilesPromise = null;
  tier2FoldersPromise = null;
}
