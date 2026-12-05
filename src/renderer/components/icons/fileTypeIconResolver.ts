/**
 * `[Renderer]` 零 React 依赖的文件与语义目录类型图标路径解析器。
 *
 * @remarks
 * 实现 `design/0029` 规定的 `O(1)` 哈希查表解析管线（精确文件名 → 有限前缀规则 → 复合后缀 →
 * 常规扩展名 → `'generic'` 兜底），严禁在虚拟滚动渲染路径上循环扫描正则数组。
 * 本模块不导入任何 React 或 `@react-symbols/icons` 资产，可独立运行于单测与同构场景。
 *
 * @packageDocumentation
 */

// ==============================
// 导出文件与目录图标规范键类型
// ==============================

/**
 * `[Renderer]` 向后兼容的旧版多色文档图标类型枚举（10 项）。
 */
export type FileTypeIconKind =
  | 'ts'
  | 'tsx'
  | 'go'
  | 'rust'
  | 'json'
  | 'markdown'
  | 'css'
  | 'shell'
  | 'proto'
  | 'generic';

/**
 * `[Renderer]` 基于 `@react-symbols/icons` 的规范文件类型图标键名。
 */
export type SymbolFileIconKey =
  | 'ts'
  | 'ts-def'
  | 'ts-test'
  | 'react-ts'
  | 'react-test'
  | 'js'
  | 'js-test'
  | 'react'
  | 'go'
  | 'go-mod'
  | 'rust'
  | 'python'
  | 'java'
  | 'kotlin'
  | 'swift'
  | 'dart'
  | 'c'
  | 'h'
  | 'cpp'
  | 'csharp'
  | 'ruby'
  | 'php'
  | 'lua'
  | 'zig'
  | 'scala'
  | 'elixir'
  | 'erlang'
  | 'haskell'
  | 'r'
  | 'solidity'
  | 'nix'
  | 'terraform'
  | 'graphql'
  | 'prisma'
  | 'cmake'
  | 'notebook'
  | 'tex'
  | 'sql'
  | 'vue'
  | 'svelte'
  | 'astro'
  | 'html'
  | 'css'
  | 'sass'
  | 'stylus'
  | 'json'
  | 'yaml'
  | 'toml'
  | 'xml'
  | 'markdown'
  | 'mdx'
  | 'proto'
  | 'shell'
  | 'docker'
  | 'git'
  | 'github'
  | 'env'
  | 'lock'
  | 'test'
  | 'vitest'
  | 'jest'
  | 'pdf'
  | 'image'
  | 'gif'
  | 'svg'
  | 'video'
  | 'audio'
  | 'archive'
  | 'database'
  | 'font'
  | 'csv'
  | 'patch'
  | 'text'
  | 'http'
  | 'node'
  | 'npm'
  | 'pnpm'
  | 'yarn'
  | 'bun'
  | 'vite'
  | 'tsconfig'
  | 'tailwind'
  | 'eslint'
  | 'prettier'
  | 'biome'
  | 'editorconfig'
  | 'next'
  | 'nuxt'
  | 'postcss'
  | 'storybook'
  | 'license'
  | 'claude'
  | 'cursor'
  | 'robot'
  | 'generic'
  | (string & {});

/**
 * `[Renderer]` 基于 `@react-symbols/icons` 的规范语义目录图标键名。
 */
export type SymbolFolderIconKey =
  | 'folder-default'
  | 'folder-open'
  | 'folder-src'
  | 'folder-components'
  | 'folder-hooks'
  | 'folder-utils'
  | 'folder-helpers'
  | 'folder-stores'
  | 'folder-features'
  | 'folder-app'
  | 'folder-routes'
  | 'folder-layout'
  | 'folder-core'
  | 'folder-shared'
  | 'folder-tests'
  | 'folder-proto'
  | 'folder-assets'
  | 'folder-images'
  | 'folder-fonts'
  | 'folder-docs'
  | 'folder-scripts'
  | 'folder-config'
  | 'folder-github'
  | 'folder-git'
  | 'folder-node-modules'
  | 'folder-dist'
  | 'folder-target'
  | 'folder-docker'
  | 'folder-database'
  | 'folder-models'
  | 'folder-services'
  | 'folder-providers'
  | 'folder-claude'
  | 'folder-vscode'
  | 'folder-i18n';

// ==============================
// 私有 O(1) 映射查表与路径标准化
// ==============================

const LEGACY_KIND_TO_SYMBOL_KEY: Readonly<Record<FileTypeIconKind, SymbolFileIconKey>> = {
  ts: 'ts',
  tsx: 'react-ts',
  go: 'go',
  rust: 'rust',
  json: 'json',
  markdown: 'markdown',
  css: 'css',
  shell: 'shell',
  proto: 'proto',
  generic: 'generic',
};

/** 精确文件名（小写）映射表。 */
const EXACT_FILE_NAME_MAP: Readonly<Record<string, SymbolFileIconKey>> = {
  // AI 与工程文档生态
  'claude.md': 'claude',
  'agents.md': 'markdown',
  'gemini.md': 'markdown',
  'codex.md': 'markdown',
  'verdor.json': 'json',
  'readme': 'markdown',
  'readme.md': 'markdown',
  'readme.txt': 'markdown',
  'changelog': 'markdown',
  'changelog.md': 'markdown',
  'license': 'license',
  'license.md': 'license',
  'license.txt': 'license',
  'copying': 'license',
  'robots.txt': 'robot',

  // 包管理与锁文件
  'package.json': 'node',
  'package-lock.json': 'npm',
  '.npmrc': 'npm',
  '.npmignore': 'npm',
  'pnpm-lock.yaml': 'pnpm',
  'pnpm-workspace.yaml': 'pnpm',
  '.pnpmfile.cjs': 'pnpm',
  'yarn.lock': 'yarn',
  '.yarnrc': 'yarn',
  '.yarnrc.yml': 'yarn',
  'bun.lock': 'bun',
  'bun.lockb': 'bun',
  'bunfig.toml': 'bun',
  'cargo.toml': 'rust',
  'cargo.lock': 'lock',
  'go.mod': 'go-mod',
  'go.sum': 'go-mod',
  'go.work': 'go-mod',
  'go.work.sum': 'go-mod',
  'pyproject.toml': 'python',
  'requirements.txt': 'python',
  'pipfile': 'python',
  'uv.lock': 'lock',
  'poetry.lock': 'lock',
  'pubspec.yaml': 'dart',
  'pubspec.lock': 'dart',
  'gemfile': 'ruby',
  'gemfile.lock': 'ruby',
  'composer.json': 'php',
  'composer.lock': 'lock',

  // 构建、容器、代码规范与 Git
  'dockerfile': 'docker',
  'containerfile': 'docker',
  '.dockerignore': 'docker',
  'docker-compose.yml': 'docker',
  'docker-compose.yaml': 'docker',
  'compose.yml': 'docker',
  'compose.yaml': 'docker',
  'makefile': 'shell',
  'gnumakefile': 'shell',
  'justfile': 'shell',
  'cmakelists.txt': 'cmake',
  'tsconfig.json': 'tsconfig',
  'jsconfig.json': 'tsconfig',
  '.gitignore': 'git',
  '.gitattributes': 'git',
  '.gitmodules': 'git',
  '.gitkeep': 'git',
  '.editorconfig': 'editorconfig',
  '.eslintrc': 'eslint',
  '.eslintrc.json': 'eslint',
  '.eslintrc.js': 'eslint',
  '.eslintrc.cjs': 'eslint',
  '.eslintignore': 'eslint',
  '.prettierrc': 'prettier',
  '.prettierrc.json': 'prettier',
  '.prettierrc.yml': 'prettier',
  '.prettierrc.yaml': 'prettier',
  '.prettierrc.js': 'prettier',
  '.prettierrc.cjs': 'prettier',
  '.prettierignore': 'prettier',
  'biome.json': 'biome',
  'biome.jsonc': 'biome',
  '.cursorrules': 'cursor',
  '.cursorignore': 'cursor',
  'codeowners': 'github',
};

/** 复合双后缀（不含前导点，小写）映射表。 */
const DOUBLE_EXT_MAP: Readonly<Record<string, SymbolFileIconKey>> = {
  'd.ts': 'ts-def',
  'd.mts': 'ts-def',
  'd.cts': 'ts-def',
  'test.ts': 'ts-test',
  'test.mts': 'ts-test',
  'test.cts': 'ts-test',
  'spec.ts': 'ts-test',
  'spec.mts': 'ts-test',
  'spec.cts': 'ts-test',
  'test.tsx': 'react-test',
  'spec.tsx': 'react-test',
  'test.jsx': 'react-test',
  'spec.jsx': 'react-test',
  'test.js': 'js-test',
  'test.mjs': 'js-test',
  'test.cjs': 'js-test',
  'spec.js': 'js-test',
  'spec.mjs': 'js-test',
  'spec.cjs': 'js-test',
  'stories.ts': 'storybook',
  'stories.tsx': 'storybook',
  'stories.js': 'storybook',
  'stories.jsx': 'storybook',
  'tar.gz': 'archive',
  'tar.bz2': 'archive',
  'tar.xz': 'archive',
  'tar.zst': 'archive',
};

/** 常规单扩展名（不含前导点，小写）映射表。 */
const SINGLE_EXT_MAP: Readonly<Record<string, SymbolFileIconKey>> = {
  // 编程语言
  ts: 'ts',
  mts: 'ts',
  cts: 'ts',
  tsx: 'react-ts',
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'react',
  go: 'go',
  rs: 'rust',
  py: 'python',
  pyi: 'python',
  pyw: 'python',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  swift: 'swift',
  dart: 'dart',
  c: 'c',
  h: 'h',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  php: 'php',
  lua: 'lua',
  zig: 'zig',
  scala: 'scala',
  ex: 'elixir',
  exs: 'elixir',
  erl: 'erlang',
  hs: 'haskell',
  r: 'r',
  sol: 'solidity',
  nix: 'nix',
  tf: 'terraform',
  tfvars: 'terraform',
  graphql: 'graphql',
  gql: 'graphql',
  prisma: 'prisma',
  cmake: 'cmake',
  ipynb: 'notebook',
  tex: 'tex',
  sql: 'sql',

  // 前端框架、样式与标记/配置
  vue: 'vue',
  svelte: 'svelte',
  astro: 'astro',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'sass',
  sass: 'sass',
  less: 'css',
  styl: 'stylus',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'mdx',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  ini: 'toml',
  conf: 'toml',
  cfg: 'toml',
  properties: 'toml',
  xml: 'xml',
  plist: 'xml',
  proto: 'proto',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  fish: 'shell',
  ps1: 'shell',
  bat: 'shell',
  cmd: 'shell',
  lock: 'lock',
  env: 'env',
  csv: 'csv',
  tsv: 'csv',
  diff: 'patch',
  patch: 'patch',
  txt: 'text',
  log: 'text',
  http: 'http',
  rest: 'http',

  // 媒体、文档、压缩包、数据库与字体
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  ico: 'image',
  avif: 'image',
  bmp: 'image',
  tiff: 'image',
  tif: 'image',
  gif: 'gif',
  svg: 'svg',
  mp4: 'video',
  mov: 'video',
  webm: 'video',
  mkv: 'video',
  avi: 'video',
  mp3: 'audio',
  wav: 'audio',
  ogg: 'audio',
  flac: 'audio',
  aac: 'audio',
  m4a: 'audio',
  pdf: 'pdf',
  zip: 'archive',
  rar: 'archive',
  '7z': 'archive',
  gz: 'archive',
  tar: 'archive',
  bz2: 'archive',
  xz: 'archive',
  tgz: 'archive',
  sqlite: 'database',
  sqlite3: 'database',
  db: 'database',
  duckdb: 'database',
  woff: 'font',
  woff2: 'font',
  ttf: 'font',
  otf: 'font',
  eot: 'font',
};

/** 工程语义目录名（小写）映射表。 */
const FOLDER_NAME_MAP: Readonly<Record<string, SymbolFolderIconKey>> = {
  src: 'folder-src',
  source: 'folder-src',
  components: 'folder-components',
  component: 'folder-components',
  ui: 'folder-components',
  hooks: 'folder-hooks',
  hook: 'folder-hooks',
  utils: 'folder-utils',
  util: 'folder-utils',
  lib: 'folder-utils',
  libs: 'folder-utils',
  helpers: 'folder-helpers',
  helper: 'folder-helpers',
  stores: 'folder-stores',
  store: 'folder-stores',
  state: 'folder-stores',
  features: 'folder-features',
  feature: 'folder-features',
  modules: 'folder-features',
  module: 'folder-features',
  app: 'folder-app',
  apps: 'folder-app',
  pages: 'folder-routes',
  routes: 'folder-routes',
  router: 'folder-routes',
  layout: 'folder-layout',
  layouts: 'folder-layout',
  core: 'folder-core',
  internal: 'folder-core',
  shared: 'folder-shared',
  common: 'folder-shared',
  pkg: 'folder-shared',
  tests: 'folder-tests',
  test: 'folder-tests',
  __tests__: 'folder-tests',
  spec: 'folder-tests',
  specs: 'folder-tests',
  e2e: 'folder-tests',
  proto: 'folder-proto',
  protos: 'folder-proto',
  contracts: 'folder-proto',
  types: 'folder-proto',
  interfaces: 'folder-proto',
  assets: 'folder-assets',
  public: 'folder-assets',
  static: 'folder-assets',
  resources: 'folder-assets',
  images: 'folder-images',
  img: 'folder-images',
  icons: 'folder-images',
  media: 'folder-images',
  fonts: 'folder-fonts',
  font: 'folder-fonts',
  docs: 'folder-docs',
  doc: 'folder-docs',
  documentation: 'folder-docs',
  scripts: 'folder-scripts',
  script: 'folder-scripts',
  bin: 'folder-scripts',
  cmd: 'folder-scripts',
  config: 'folder-config',
  configs: 'folder-config',
  settings: 'folder-config',
  '.config': 'folder-config',
  '.github': 'folder-github',
  '.git': 'folder-git',
  node_modules: 'folder-node-modules',
  dist: 'folder-dist',
  build: 'folder-dist',
  out: 'folder-dist',
  output: 'folder-dist',
  target: 'folder-target',
  docker: 'folder-docker',
  '.docker': 'folder-docker',
  db: 'folder-database',
  database: 'folder-database',
  migrations: 'folder-database',
  storage: 'folder-database',
  models: 'folder-models',
  model: 'folder-models',
  entities: 'folder-models',
  services: 'folder-services',
  service: 'folder-services',
  api: 'folder-services',
  providers: 'folder-providers',
  provider: 'folder-providers',
  '.claude': 'folder-claude',
  '.vscode': 'folder-vscode',
  i18n: 'folder-i18n',
  locales: 'folder-i18n',
  locale: 'folder-i18n',
};

/** 从任意 Unix/Windows 路径中提取小写末段名称（忽略尾部斜杠）。 */
function extractLowerBasename(rawPath?: string): string {
  if (!rawPath) return '';
  const trimmed = rawPath.trim();
  if (!trimmed) return '';
  let end = trimmed.length;
  while (end > 0 && (trimmed[end - 1] === '/' || trimmed[end - 1] === '\\')) {
    end -= 1;
  }
  if (end === 0) return '';
  const lastSlash = Math.max(trimmed.lastIndexOf('/', end - 1), trimmed.lastIndexOf('\\', end - 1));
  return trimmed.slice(lastSlash + 1, end).toLowerCase();
}

/** 有限前缀规则匹配（常量级判断，无正则数组扫描）。 */
function matchFilePrefixRule(base: string): SymbolFileIconKey | null {
  if (base.startsWith('.env')) return 'env';
  if (base.startsWith('dockerfile.')) return 'docker';
  if (base.startsWith('docker-compose.') || base.startsWith('compose.')) return 'docker';
  if (base.startsWith('tsconfig.') && base.endsWith('.json')) return 'tsconfig';
  if (base.startsWith('vite.config.')) return 'vite';
  if (base.startsWith('vitest.config.')) return 'vitest';
  if (base.startsWith('jest.config.')) return 'jest';
  if (base.startsWith('tailwind.config.')) return 'tailwind';
  if (base.startsWith('eslint.config.')) return 'eslint';
  if (base.startsWith('prettier.config.')) return 'prettier';
  if (base.startsWith('next.config.')) return 'next';
  if (base.startsWith('nuxt.config.')) return 'nuxt';
  if (base.startsWith('astro.config.')) return 'astro';
  if (base.startsWith('svelte.config.')) return 'svelte';
  if (base.startsWith('postcss.config.')) return 'postcss';
  if (base.startsWith('.cursor')) return 'cursor';
  if (base.startsWith('license')) return 'license';
  if (base.startsWith('readme')) return 'markdown';
  if (base.startsWith('changelog')) return 'markdown';
  return null;
}

// ==============================
// 导出 O(1) 路径与目录解析函数
// ==============================

/**
 * `[Renderer]` 向后兼容的旧版文件类型解析函数（返回 10 项 {@link FileTypeIconKind}）。
 *
 * @param filePath - 文件名、相对路径或绝对路径（兼容 `/` 与 `\` 分隔符）
 * @returns 匹配到的旧版文件类型枚举；空值或未知后缀统一回退为 `'generic'`
 */
export function resolveFileTypeKind(filePath?: string): FileTypeIconKind {
  const base = extractLowerBasename(filePath);
  if (!base) return 'generic';
  if (base.endsWith('.tsx') || base.endsWith('.jsx')) return 'tsx';
  if (base.endsWith('.ts') || base.endsWith('.mts') || base.endsWith('.cts')) return 'ts';
  if (base.endsWith('.go')) return 'go';
  if (base.endsWith('.rs')) return 'rust';
  if (base.endsWith('.json') || base.endsWith('.jsonc')) return 'json';
  if (base.endsWith('.md') || base.endsWith('.mdx')) return 'markdown';
  if (base.endsWith('.css') || base.endsWith('.scss') || base.endsWith('.less')) return 'css';
  if (
    base.endsWith('.sh') ||
    base.endsWith('.bash') ||
    base.endsWith('.zsh') ||
    base === 'makefile'
  ) {
    return 'shell';
  }
  if (base.endsWith('.proto')) return 'proto';
  return 'generic';
}

/**
 * `[Renderer]` 解析文件路径或显式枚举对应的规范 Symbols 文件图标键名。
 *
 * @remarks
 * 解析优先级：`explicitKind` > 精确文件名表 > 有限前缀规则 > 复合后缀（含 `_test.go`）>
 * 常规单扩展名表 > `'generic'`。全程 `O(1)` 哈希查表，适用于虚拟滚动高频渲染。
 *
 * @param filePath - 文件名、相对路径或绝对路径（兼容 `/` 与 `\` 分隔符）
 * @param explicitKind - 可选显式旧枚举或 Symbols 规范键名，优先级高于 `filePath`
 * @returns 规范 {@link SymbolFileIconKey}
 */
export function resolveFileTypeSymbolKey(
  filePath?: string,
  explicitKind?: FileTypeIconKind | SymbolFileIconKey,
): SymbolFileIconKey {
  if (explicitKind) {
    const normalized = explicitKind.trim().toLowerCase();
    if (normalized) {
      if (Object.prototype.hasOwnProperty.call(LEGACY_KIND_TO_SYMBOL_KEY, normalized)) {
        return LEGACY_KIND_TO_SYMBOL_KEY[normalized as FileTypeIconKind];
      }
      return normalized as SymbolFileIconKey;
    }
  }

  const base = extractLowerBasename(filePath);
  if (!base) return 'generic';

  // 1. 精确文件名命中（最高优先级）
  const exactHit = EXACT_FILE_NAME_MAP[base];
  if (exactHit) return exactHit;

  // 2. 有限前缀规则命中（如 .env.local / vite.config.mts / Dockerfile.prod）
  const prefixHit = matchFilePrefixRule(base);
  if (prefixHit) return prefixHit;

  // 3. 复合后缀命中（防 .d.ts / .test.ts / _test.go / .tar.gz 被单后缀吞掉）
  if (base.endsWith('_test.go')) return 'test';
  const lastDot = base.lastIndexOf('.');
  if (lastDot > 0 && lastDot < base.length - 1) {
    const prevDot = base.lastIndexOf('.', lastDot - 1);
    if (prevDot > 0) {
      const doubleExt = base.slice(prevDot + 1);
      const doubleHit = DOUBLE_EXT_MAP[doubleExt];
      if (doubleHit) return doubleHit;
    }

    // 4. 常规单扩展名命中
    const singleExt = base.slice(lastDot + 1);
    const singleHit = SINGLE_EXT_MAP[singleExt];
    if (singleHit) return singleHit;
  }

  return 'generic';
}

/**
 * `[Renderer]` 解析目录路径对应的语义文件夹图标键名（支持展开/收起态）。
 *
 * @remarks
 * 常见工程目录（`src`、`components`、`hooks`、`tests`、`proto`、`docs`、`.github` 等）
 * 映射到专属彩色圆角语义文件夹键；未命中语义目录时按 `open` 状态返回 `'folder-open'`
 * 或 `'folder-default'`。
 *
 * @param folderPath - 目录名、相对路径或绝对路径
 * @param open - 目录是否处于展开态
 * @returns 规范 {@link SymbolFolderIconKey}
 */
export function resolveFolderSymbolKey(
  folderPath?: string,
  open = false,
): SymbolFolderIconKey {
  const base = extractLowerBasename(folderPath);
  if (base) {
    const semanticHit = FOLDER_NAME_MAP[base];
    if (semanticHit) return semanticHit;
  }
  return open ? 'folder-open' : 'folder-default';
}
