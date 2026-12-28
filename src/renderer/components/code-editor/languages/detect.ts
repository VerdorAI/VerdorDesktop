/**
 * `[Renderer]` 统一源码语言元数据与识别真源（零 `@codemirror/*` / `@lezer/*` 依赖）。
 *
 * @remarks
 * 本模块同时服务于右侧 `<UnifiedCodeEditor />`、悬浮预览 `<CodeSourcePreview />` 与
 * `fileSnippetCache` 文件片段读取链路，彻底消除多处手写扩展名映射的重复维护与漂移风险
 * （承接 `design/0059 §二.3.2` 与 BUG 0143）。
 * 严禁在此引入任何 CodeMirror 或 Lezer 依赖，确保首屏主包零体积膨胀。
 */

// ==============================
// 导出语言标识、元数据契约与识别表
// ==============================

/** 统一代码编辑器与语法高亮管线支持的全部规范化语言标识联合类型（`design/0059`）。 */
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

/** 语言所属的视觉与语义家族分类（用于对应动态色板与家族 CSS 渲染策略）。 */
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

/** 可选视口级轻量语法增强装饰器类型标识。 */
export type LanguageEnhancerKind =
  | 'json-depth'
  | 'yaml-depth'
  | 'css-swatch'
  | 'go-struct-tag'
  | 'rust-semantics'
  | 'tsx-components'
  | 'sfc-directives';

/** 零解析器依赖的语言基础描述元数据。 */
export interface LanguageMetadata {
  readonly id: SupportedLanguageId;
  readonly family: LanguageFamily;
  readonly displayName: string;
  readonly extensions: readonly string[];
  readonly fileNames?: readonly string[];
  readonly shebangPattern?: RegExp;
  /** 对应的家族 CSS 渲染器文件名（位于 `renderers/` 目录下）。 */
  readonly rendererCssFile: string;
  /** 可选视口级轻量增强装饰器类型。 */
  readonly enhancerKind?: LanguageEnhancerKind;
}

/** 24+ 主流语言完整识别元数据注册表（全应用唯一真源）。 */
export const LANGUAGE_METADATA_LIST: readonly LanguageMetadata[] = [
  {
    id: 'tsx',
    family: 'script',
    displayName: 'TSX',
    extensions: ['.tsx'],
    rendererCssFile: 'typescript.css',
    enhancerKind: 'tsx-components',
  },
  {
    id: 'typescript',
    family: 'script',
    displayName: 'TypeScript',
    extensions: ['.ts', '.mts', '.cts'],
    rendererCssFile: 'typescript.css',
    enhancerKind: 'tsx-components',
  },
  {
    id: 'jsx',
    family: 'script',
    displayName: 'JSX',
    extensions: ['.jsx'],
    rendererCssFile: 'javascript.css',
    enhancerKind: 'tsx-components',
  },
  {
    id: 'javascript',
    family: 'script',
    displayName: 'JavaScript',
    extensions: ['.js', '.mjs', '.cjs'],
    shebangPattern: /\b(?:node|deno|bun)\b/i,
    rendererCssFile: 'javascript.css',
  },
  {
    id: 'go',
    family: 'systems',
    displayName: 'Go',
    extensions: ['.go'],
    rendererCssFile: 'go.css',
    enhancerKind: 'go-struct-tag',
  },
  {
    id: 'rust',
    family: 'systems',
    displayName: 'Rust',
    extensions: ['.rs'],
    rendererCssFile: 'rust.css',
    enhancerKind: 'rust-semantics',
  },
  {
    id: 'python',
    family: 'script',
    displayName: 'Python',
    extensions: ['.py', '.pyi', '.pyw'],
    shebangPattern: /\bpython[23]?\b/i,
    rendererCssFile: 'python.css',
  },
  {
    id: 'java',
    family: 'systems',
    displayName: 'Java',
    extensions: ['.java'],
    rendererCssFile: 'java.css',
  },
  {
    id: 'kotlin',
    family: 'systems',
    displayName: 'Kotlin',
    extensions: ['.kt', '.kts'],
    rendererCssFile: 'java.css',
  },
  {
    id: 'csharp',
    family: 'systems',
    displayName: 'C#',
    extensions: ['.cs'],
    rendererCssFile: 'java.css',
  },
  {
    id: 'swift',
    family: 'systems',
    displayName: 'Swift',
    extensions: ['.swift'],
    rendererCssFile: 'java.css',
  },
  {
    id: 'dart',
    family: 'systems',
    displayName: 'Dart',
    extensions: ['.dart'],
    rendererCssFile: 'java.css',
  },
  {
    id: 'c',
    family: 'systems',
    displayName: 'C',
    extensions: ['.c', '.h'],
    rendererCssFile: 'cpp.css',
  },
  {
    id: 'cpp',
    family: 'systems',
    displayName: 'C++',
    extensions: ['.cc', '.cpp', '.cxx', '.hpp', '.hh', '.hxx'],
    rendererCssFile: 'cpp.css',
  },
  {
    id: 'html',
    family: 'markup',
    displayName: 'HTML',
    extensions: ['.html', '.htm'],
    rendererCssFile: 'html.css',
  },
  {
    id: 'xml',
    family: 'markup',
    displayName: 'XML',
    extensions: ['.xml', '.svg', '.plist', '.xaml'],
    rendererCssFile: 'html.css',
  },
  {
    id: 'vue',
    family: 'markup',
    displayName: 'Vue',
    extensions: ['.vue'],
    rendererCssFile: 'html.css',
    enhancerKind: 'sfc-directives',
  },
  {
    id: 'svelte',
    family: 'markup',
    displayName: 'Svelte',
    extensions: ['.svelte'],
    rendererCssFile: 'html.css',
    enhancerKind: 'sfc-directives',
  },
  {
    id: 'css',
    family: 'stylesheet',
    displayName: 'CSS',
    extensions: ['.css', '.less'],
    rendererCssFile: 'css.css',
    enhancerKind: 'css-swatch',
  },
  {
    id: 'scss',
    family: 'stylesheet',
    displayName: 'SCSS',
    extensions: ['.scss', '.sass'],
    rendererCssFile: 'css.css',
    enhancerKind: 'css-swatch',
  },
  {
    id: 'json',
    family: 'data',
    displayName: 'JSON',
    extensions: ['.json'],
    rendererCssFile: 'json.css',
    enhancerKind: 'json-depth',
  },
  {
    id: 'jsonc',
    family: 'data',
    displayName: 'JSONC',
    extensions: ['.jsonc', '.json5'],
    rendererCssFile: 'json.css',
  },
  {
    id: 'yaml',
    family: 'data',
    displayName: 'YAML',
    extensions: ['.yml', '.yaml'],
    rendererCssFile: 'yaml.css',
    enhancerKind: 'yaml-depth',
  },
  {
    id: 'toml',
    family: 'config',
    displayName: 'TOML',
    extensions: ['.toml'],
    fileNames: ['cargo.lock'],
    rendererCssFile: 'toml.css',
  },
  {
    id: 'ini',
    family: 'config',
    displayName: 'INI / Env',
    extensions: ['.ini', '.cfg', '.conf', '.properties', '.env'],
    fileNames: ['.env', '.env.local', '.env.development', '.env.production', '.env.example', '.editorconfig'],
    rendererCssFile: 'toml.css',
  },
  {
    id: 'markdown',
    family: 'doc',
    displayName: 'Markdown',
    extensions: ['.md', '.mdx', '.markdown'],
    rendererCssFile: 'markdown.css',
  },
  {
    id: 'sql',
    family: 'query',
    displayName: 'SQL',
    extensions: ['.sql'],
    rendererCssFile: 'sql.css',
  },
  {
    id: 'shell',
    family: 'script',
    displayName: 'Shell',
    extensions: ['.sh', '.bash', '.zsh', '.fish'],
    fileNames: ['.bashrc', '.zshrc', '.profile', 'makefile', 'gnumakefile'],
    shebangPattern: /\b(?:ba|z|da|k|a)?sh\b/i,
    rendererCssFile: 'shell.css',
  },
  {
    id: 'dockerfile',
    family: 'config',
    displayName: 'Dockerfile',
    extensions: ['.dockerfile'],
    fileNames: ['dockerfile', 'containerfile'],
    rendererCssFile: 'dockerfile.css',
  },
  {
    id: 'protobuf',
    family: 'data',
    displayName: 'Protobuf',
    extensions: ['.proto'],
    rendererCssFile: 'protobuf.css',
  },
  {
    id: 'php',
    family: 'script',
    displayName: 'PHP',
    extensions: ['.php'],
    shebangPattern: /\bphp\b/i,
    rendererCssFile: 'fallback.css',
  },
  {
    id: 'ruby',
    family: 'script',
    displayName: 'Ruby',
    extensions: ['.rb', '.rake'],
    fileNames: ['gemfile', 'rakefile'],
    shebangPattern: /\bruby\b/i,
    rendererCssFile: 'fallback.css',
  },
  {
    id: 'graphql',
    family: 'query',
    displayName: 'GraphQL',
    extensions: ['.graphql', '.gql'],
    rendererCssFile: 'fallback.css',
  },
  {
    id: 'plaintext',
    family: 'plain',
    displayName: '纯文本',
    extensions: ['.txt', '.log'],
    rendererCssFile: 'fallback.css',
  },
];

const PLAINTEXT_METADATA = LANGUAGE_METADATA_LIST[LANGUAGE_METADATA_LIST.length - 1]!;
const METADATA_BY_ID = new Map<SupportedLanguageId, LanguageMetadata>(
  LANGUAGE_METADATA_LIST.map((item) => [item.id, item]),
);

/** Markdown 围栏与工具调用常见短语言别名映射（全部收敛回唯一 {@link LANGUAGE_METADATA_LIST}）。 */
const LANGUAGE_HINT_ALIASES: Readonly<Record<string, SupportedLanguageId>> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  golang: 'go',
  rs: 'rust',
  py: 'python',
  py3: 'python',
  kt: 'kotlin',
  kts: 'kotlin',
  cs: 'csharp',
  'c#': 'csharp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  htm: 'html',
  svg: 'xml',
  less: 'css',
  sass: 'scss',
  json5: 'jsonc',
  yml: 'yaml',
  env: 'ini',
  dotenv: 'ini',
  conf: 'ini',
  cfg: 'ini',
  properties: 'ini',
  md: 'markdown',
  mdx: 'markdown',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  fish: 'shell',
  shellscript: 'shell',
  console: 'shell',
  docker: 'dockerfile',
  proto: 'protobuf',
  rb: 'ruby',
  gql: 'graphql',
  text: 'plaintext',
  txt: 'plaintext',
  plain: 'plaintext',
};

/** 从文件内容提取首行文本（最多 160 字符），供 Shebang 识别使用。 */
export function extractFirstLine(content?: string): string {
  if (!content) return '';
  const nl = content.indexOf('\n');
  const raw = nl >= 0 ? content.slice(0, nl) : content.slice(0, 160);
  return raw.endsWith('\r') ? raw.slice(0, -1) : raw;
}

/**
 * 依据显式语言短别名或 ID（如 Markdown 围栏 `yml` / `ts` / `bash`）解析 {@link LanguageMetadata}；
 * 未命中时返回 `null`。
 */
export function resolveLanguageMetadataByHint(hint?: string): LanguageMetadata | null {
  const normalized = (hint ?? '').trim().toLowerCase();
  if (!normalized) return null;
  const direct = METADATA_BY_ID.get(normalized as SupportedLanguageId);
  if (direct) return direct;
  const aliasId = LANGUAGE_HINT_ALIASES[normalized];
  if (aliasId) {
    return METADATA_BY_ID.get(aliasId) ?? null;
  }
  const dotExt = normalized.startsWith('.') ? normalized : `.${normalized}`;
  for (const meta of LANGUAGE_METADATA_LIST) {
    if (meta.extensions.includes(dotExt)) {
      return meta;
    }
  }
  return null;
}

/**
 * 综合文件路径、显式语言提示与首行 Shebang 解析唯一 {@link LanguageMetadata}。
 *
 * @remarks
 * 优先按文件路径识别（覆盖特殊文件名与扩展名），路径未命中或为空时再按显式语言提示与首行 Shebang 识别。
 */
export function resolveLanguageMetadataForSource(
  filePath?: string,
  languageHint?: string,
  firstLine?: string,
): LanguageMetadata {
  if (filePath) {
    const byPath = resolveLanguageMetadata(filePath, firstLine);
    if (byPath.id !== 'plaintext') {
      return byPath;
    }
  }
  const byHint = resolveLanguageMetadataByHint(languageHint);
  if (byHint) {
    return byHint;
  }
  return resolveLanguageMetadata(filePath ?? '', firstLine);
}

/**
 * 依据文件路径（特殊文件名 → 扩展名 → 首行 Shebang）解析匹配的 {@link LanguageMetadata}；
 * 未命中时平滑回退 `plaintext`。
 */
export function resolveLanguageMetadata(filePath: string, firstLine?: string): LanguageMetadata {
  const normalized = (filePath ?? '').trim().replace(/\\/g, '/');
  const baseName = (normalized.split('/').pop() ?? '').toLowerCase();

  if (baseName) {
    // 1. 特殊文件名精确匹配（含 Dockerfile.* / .env.* 前缀）
    for (const meta of LANGUAGE_METADATA_LIST) {
      if (meta.fileNames?.includes(baseName)) {
        return meta;
      }
    }
    if (baseName.startsWith('dockerfile.')) {
      return METADATA_BY_ID.get('dockerfile') ?? PLAINTEXT_METADATA;
    }
    if (baseName.startsWith('.env.')) {
      return METADATA_BY_ID.get('ini') ?? PLAINTEXT_METADATA;
    }

    // 2. 扩展名匹配（处理末尾扩展名）
    const lastDot = baseName.lastIndexOf('.');
    if (lastDot > 0) {
      const ext = baseName.slice(lastDot);
      for (const meta of LANGUAGE_METADATA_LIST) {
        if (meta.extensions.includes(ext)) {
          return meta;
        }
      }
    }
  }

  // 3. 首行 Shebang 匹配
  const head = (firstLine ?? '').trim();
  if (head.startsWith('#!')) {
    for (const meta of LANGUAGE_METADATA_LIST) {
      if (meta.shebangPattern?.test(head)) {
        return meta;
      }
    }
  }

  return PLAINTEXT_METADATA;
}
