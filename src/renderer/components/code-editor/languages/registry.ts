/**
 * `[Renderer]` 统一代码编辑器 24+ 主流语言三档注册表（`design/0059 §二.3.2`）。
 *
 * @remarks
 * 本模块是语言识别（扩展名 / 特殊文件名 / Shebang）、三档异步解析器加载、
 * 18 家族 CSS 渲染器与视口级增强器的唯一真源。
 */

import { StreamLanguage } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { createLanguageEnhancer, type LanguageEnhancerKind } from './enhancers';

// ==============================
// 导出语言标识、描述契约与解析函数
// ==============================

export type SupportedLanguageId =
  | 'typescript'
  | 'tsx'
  | 'javascript'
  | 'jsx'
  | 'go'
  | 'rust'
  | 'python'
  | 'java'
  | 'kotlin'
  | 'csharp'
  | 'swift'
  | 'dart'
  | 'c'
  | 'cpp'
  | 'html'
  | 'xml'
  | 'vue'
  | 'svelte'
  | 'css'
  | 'scss'
  | 'json'
  | 'jsonc'
  | 'yaml'
  | 'toml'
  | 'ini'
  | 'markdown'
  | 'sql'
  | 'shell'
  | 'dockerfile'
  | 'protobuf'
  | 'graphql'
  | 'php'
  | 'ruby'
  | 'plaintext';

export type LanguageFamily =
  | 'script'
  | 'systems'
  | 'markup'
  | 'stylesheet'
  | 'data'
  | 'query'
  | 'config'
  | 'doc'
  | 'plain';

export interface LanguageProfile {
  readonly id: SupportedLanguageId;
  readonly family: LanguageFamily;
  readonly displayName: string;
  readonly extensions: readonly string[];
  readonly fileNames?: readonly string[];
  readonly shebangPattern?: RegExp;
  /** 对应的家族 CSS 渲染器文件名（位于 `renderers/` 目录下）。 */
  readonly rendererCssFile: string;
  /** 按需异步加载语言解析扩展（Tier A Lezer / Tier B legacy-modes / Tier C 平滑复用）。 */
  readonly loadSupport: () => Promise<Extension>;
  /** 按需异步加载该语言专属 CSS 渲染器。 */
  readonly loadRendererCss: () => Promise<void>;
  /** 可选视口级轻量增强装饰器类型。 */
  readonly enhancerKind?: LanguageEnhancerKind;
  /** 可选直接构造视口级轻量增强装饰器扩展。 */
  readonly enhancer?: () => Extension;
}

const cssLoaders: Record<string, () => Promise<unknown>> = {
  'typescript.css': () => import('../renderers/typescript.css'),
  'javascript.css': () => import('../renderers/javascript.css'),
  'go.css': () => import('../renderers/go.css'),
  'rust.css': () => import('../renderers/rust.css'),
  'python.css': () => import('../renderers/python.css'),
  'java.css': () => import('../renderers/java.css'),
  'cpp.css': () => import('../renderers/cpp.css'),
  'html.css': () => import('../renderers/html.css'),
  'css.css': () => import('../renderers/css.css'),
  'json.css': () => import('../renderers/json.css'),
  'yaml.css': () => import('../renderers/yaml.css'),
  'toml.css': () => import('../renderers/toml.css'),
  'markdown.css': () => import('../renderers/markdown.css'),
  'sql.css': () => import('../renderers/sql.css'),
  'shell.css': () => import('../renderers/shell.css'),
  'dockerfile.css': () => import('../renderers/dockerfile.css'),
  'protobuf.css': () => import('../renderers/protobuf.css'),
  'fallback.css': () => import('../renderers/fallback.css'),
};

function makeProfile(
  def: Omit<LanguageProfile, 'loadRendererCss' | 'enhancer'>,
): LanguageProfile {
  const loader = cssLoaders[def.rendererCssFile] ?? cssLoaders['fallback.css']!;
  return {
    ...def,
    loadRendererCss: async () => {
      await loader();
    },
    enhancer: def.enhancerKind ? () => createLanguageEnhancer(def.enhancerKind!) : undefined,
  };
}

/** 24+ 主流语言完整注册表（单一真源）。 */
export const LANGUAGE_REGISTRY: readonly LanguageProfile[] = [
  makeProfile({
    id: 'tsx',
    family: 'script',
    displayName: 'TSX',
    extensions: ['.tsx'],
    rendererCssFile: 'typescript.css',
    enhancerKind: 'tsx-components',
    loadSupport: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true }),
  }),
  makeProfile({
    id: 'typescript',
    family: 'script',
    displayName: 'TypeScript',
    extensions: ['.ts', '.mts', '.cts'],
    rendererCssFile: 'typescript.css',
    enhancerKind: 'tsx-components',
    loadSupport: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: false }),
  }),
  makeProfile({
    id: 'jsx',
    family: 'script',
    displayName: 'JSX',
    extensions: ['.jsx'],
    rendererCssFile: 'javascript.css',
    enhancerKind: 'tsx-components',
    loadSupport: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: false, jsx: true }),
  }),
  makeProfile({
    id: 'javascript',
    family: 'script',
    displayName: 'JavaScript',
    extensions: ['.js', '.mjs', '.cjs'],
    shebangPattern: /\b(?:node|deno|bun)\b/i,
    rendererCssFile: 'javascript.css',
    loadSupport: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: false, jsx: false }),
  }),
  makeProfile({
    id: 'go',
    family: 'systems',
    displayName: 'Go',
    extensions: ['.go'],
    rendererCssFile: 'go.css',
    enhancerKind: 'go-struct-tag',
    loadSupport: async () => (await import('@codemirror/lang-go')).go(),
  }),
  makeProfile({
    id: 'rust',
    family: 'systems',
    displayName: 'Rust',
    extensions: ['.rs'],
    rendererCssFile: 'rust.css',
    enhancerKind: 'rust-semantics',
    loadSupport: async () => (await import('@codemirror/lang-rust')).rust(),
  }),
  makeProfile({
    id: 'python',
    family: 'script',
    displayName: 'Python',
    extensions: ['.py', '.pyi', '.pyw'],
    shebangPattern: /\bpython[23]?\b/i,
    rendererCssFile: 'python.css',
    loadSupport: async () => (await import('@codemirror/lang-python')).python(),
  }),
  makeProfile({
    id: 'java',
    family: 'systems',
    displayName: 'Java',
    extensions: ['.java'],
    rendererCssFile: 'java.css',
    loadSupport: async () => (await import('@codemirror/lang-java')).java(),
  }),
  makeProfile({
    id: 'kotlin',
    family: 'systems',
    displayName: 'Kotlin',
    extensions: ['.kt', '.kts'],
    rendererCssFile: 'java.css',
    loadSupport: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).kotlin),
  }),
  makeProfile({
    id: 'csharp',
    family: 'systems',
    displayName: 'C#',
    extensions: ['.cs'],
    rendererCssFile: 'java.css',
    loadSupport: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).csharp),
  }),
  makeProfile({
    id: 'swift',
    family: 'systems',
    displayName: 'Swift',
    extensions: ['.swift'],
    rendererCssFile: 'java.css',
    loadSupport: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/swift')).swift),
  }),
  makeProfile({
    id: 'dart',
    family: 'systems',
    displayName: 'Dart',
    extensions: ['.dart'],
    rendererCssFile: 'java.css',
    loadSupport: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).dart),
  }),
  makeProfile({
    id: 'c',
    family: 'systems',
    displayName: 'C',
    extensions: ['.c', '.h'],
    rendererCssFile: 'cpp.css',
    loadSupport: async () => (await import('@codemirror/lang-cpp')).cpp(),
  }),
  makeProfile({
    id: 'cpp',
    family: 'systems',
    displayName: 'C++',
    extensions: ['.cc', '.cpp', '.cxx', '.hpp', '.hh', '.hxx'],
    rendererCssFile: 'cpp.css',
    loadSupport: async () => (await import('@codemirror/lang-cpp')).cpp(),
  }),
  makeProfile({
    id: 'html',
    family: 'markup',
    displayName: 'HTML',
    extensions: ['.html', '.htm'],
    rendererCssFile: 'html.css',
    loadSupport: async () => (await import('@codemirror/lang-html')).html(),
  }),
  makeProfile({
    id: 'xml',
    family: 'markup',
    displayName: 'XML',
    extensions: ['.xml', '.svg', '.plist', '.xaml'],
    rendererCssFile: 'html.css',
    loadSupport: async () => (await import('@codemirror/lang-xml')).xml(),
  }),
  makeProfile({
    id: 'vue',
    family: 'markup',
    displayName: 'Vue',
    extensions: ['.vue'],
    rendererCssFile: 'html.css',
    enhancerKind: 'sfc-directives',
    loadSupport: async () => (await import('@codemirror/lang-vue')).vue(),
  }),
  makeProfile({
    id: 'svelte',
    family: 'markup',
    displayName: 'Svelte',
    extensions: ['.svelte'],
    rendererCssFile: 'html.css',
    enhancerKind: 'sfc-directives',
    loadSupport: async () => (await import('@codemirror/lang-html')).html(),
  }),
  makeProfile({
    id: 'css',
    family: 'stylesheet',
    displayName: 'CSS',
    extensions: ['.css', '.less'],
    rendererCssFile: 'css.css',
    enhancerKind: 'css-swatch',
    loadSupport: async () => (await import('@codemirror/lang-css')).css(),
  }),
  makeProfile({
    id: 'scss',
    family: 'stylesheet',
    displayName: 'SCSS',
    extensions: ['.scss', '.sass'],
    rendererCssFile: 'css.css',
    enhancerKind: 'css-swatch',
    loadSupport: async () => (await import('@codemirror/lang-sass')).sass({ indented: false }),
  }),
  makeProfile({
    id: 'json',
    family: 'data',
    displayName: 'JSON',
    extensions: ['.json'],
    rendererCssFile: 'json.css',
    enhancerKind: 'json-depth',
    loadSupport: async () => (await import('@codemirror/lang-json')).json(),
  }),
  makeProfile({
    id: 'jsonc',
    family: 'data',
    displayName: 'JSONC',
    extensions: ['.jsonc', '.json5'],
    rendererCssFile: 'json.css',
    loadSupport: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: false, jsx: false }),
  }),
  makeProfile({
    id: 'yaml',
    family: 'data',
    displayName: 'YAML',
    extensions: ['.yml', '.yaml'],
    rendererCssFile: 'yaml.css',
    enhancerKind: 'yaml-depth',
    loadSupport: async () => (await import('@codemirror/lang-yaml')).yaml(),
  }),
  makeProfile({
    id: 'toml',
    family: 'config',
    displayName: 'TOML',
    extensions: ['.toml'],
    fileNames: ['cargo.lock'],
    rendererCssFile: 'toml.css',
    loadSupport: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/toml')).toml),
  }),
  makeProfile({
    id: 'ini',
    family: 'config',
    displayName: 'INI / Env',
    extensions: ['.ini', '.cfg', '.conf', '.properties', '.env'],
    fileNames: ['.env', '.env.local', '.env.development', '.env.production', '.env.example', '.editorconfig'],
    rendererCssFile: 'toml.css',
    loadSupport: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/properties')).properties),
  }),
  makeProfile({
    id: 'markdown',
    family: 'doc',
    displayName: 'Markdown',
    extensions: ['.md', '.mdx', '.markdown'],
    rendererCssFile: 'markdown.css',
    loadSupport: async () => (await import('@codemirror/lang-markdown')).markdown(),
  }),
  makeProfile({
    id: 'sql',
    family: 'query',
    displayName: 'SQL',
    extensions: ['.sql'],
    rendererCssFile: 'sql.css',
    loadSupport: async () => (await import('@codemirror/lang-sql')).sql(),
  }),
  makeProfile({
    id: 'shell',
    family: 'script',
    displayName: 'Shell',
    extensions: ['.sh', '.bash', '.zsh', '.fish'],
    fileNames: ['.bashrc', '.zshrc', '.profile', 'makefile', 'gnumakefile'],
    shebangPattern: /\b(?:ba|z|da|k|a)?sh\b/i,
    rendererCssFile: 'shell.css',
    loadSupport: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/shell')).shell),
  }),
  makeProfile({
    id: 'dockerfile',
    family: 'config',
    displayName: 'Dockerfile',
    extensions: ['.dockerfile'],
    fileNames: ['dockerfile', 'containerfile'],
    rendererCssFile: 'dockerfile.css',
    loadSupport: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/dockerfile')).dockerFile),
  }),
  makeProfile({
    id: 'protobuf',
    family: 'data',
    displayName: 'Protobuf',
    extensions: ['.proto'],
    rendererCssFile: 'protobuf.css',
    loadSupport: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/protobuf')).protobuf),
  }),
  makeProfile({
    id: 'php',
    family: 'script',
    displayName: 'PHP',
    extensions: ['.php'],
    shebangPattern: /\bphp\b/i,
    rendererCssFile: 'fallback.css',
    loadSupport: async () => (await import('@codemirror/lang-php')).php(),
  }),
  makeProfile({
    id: 'ruby',
    family: 'script',
    displayName: 'Ruby',
    extensions: ['.rb', '.rake'],
    fileNames: ['gemfile', 'rakefile'],
    shebangPattern: /\bruby\b/i,
    rendererCssFile: 'fallback.css',
    loadSupport: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/ruby')).ruby),
  }),
  makeProfile({
    id: 'graphql',
    family: 'query',
    displayName: 'GraphQL',
    extensions: ['.graphql', '.gql'],
    rendererCssFile: 'fallback.css',
    loadSupport: async () => [],
  }),
  makeProfile({
    id: 'plaintext',
    family: 'plain',
    displayName: '纯文本',
    extensions: ['.txt', '.log'],
    rendererCssFile: 'fallback.css',
    loadSupport: async () => [],
  }),
];

const PLAINTEXT_PROFILE = LANGUAGE_REGISTRY[LANGUAGE_REGISTRY.length - 1]!;

/**
 * 依据文件路径（特殊文件名 → 扩展名 → 首行 Shebang）解析匹配的 {@link LanguageProfile}；
 * 未命中时平滑回退 `plaintext`。
 */
export function resolveLanguageProfile(filePath: string, firstLine?: string): LanguageProfile {
  const normalized = (filePath ?? '').trim().replace(/\\/g, '/');
  const baseName = (normalized.split('/').pop() ?? '').toLowerCase();

  if (baseName) {
    // 1. 特殊文件名精确匹配（含 Dockerfile.* / .env.* 前缀）
    for (const profile of LANGUAGE_REGISTRY) {
      if (profile.fileNames?.includes(baseName)) {
        return profile;
      }
    }
    if (baseName.startsWith('dockerfile.')) {
      return LANGUAGE_REGISTRY.find((p) => p.id === 'dockerfile') ?? PLAINTEXT_PROFILE;
    }
    if (baseName.startsWith('.env.')) {
      return LANGUAGE_REGISTRY.find((p) => p.id === 'ini') ?? PLAINTEXT_PROFILE;
    }

    // 2. 扩展名匹配（处理末尾扩展名）
    const lastDot = baseName.lastIndexOf('.');
    if (lastDot > 0) {
      const ext = baseName.slice(lastDot);
      for (const profile of LANGUAGE_REGISTRY) {
        if (profile.extensions.includes(ext)) {
          return profile;
        }
      }
    }
  }

  // 3. 首行 Shebang 匹配
  const head = (firstLine ?? '').trim();
  if (head.startsWith('#!')) {
    for (const profile of LANGUAGE_REGISTRY) {
      if (profile.shebangPattern?.test(head)) {
        return profile;
      }
    }
  }

  return PLAINTEXT_PROFILE;
}
