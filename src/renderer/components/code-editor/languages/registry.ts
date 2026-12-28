/**
 * `[Renderer]` 统一代码编辑器 24+ 主流语言三档注册表（`design/0059 §二.3.2` · BUG 0143）。
 *
 * @remarks
 * 元数据（扩展名 / 特殊文件名 / Shebang / CSS 家族 / 增强器类型）唯一定义于 `./detect.ts`；
 * 本模块在此基础上绑定三档异步解析器加载器、家族 CSS 渲染器与视口级增强器，
 * 供右侧 `<UnifiedCodeEditor />` 与悬浮预览 `<CodeSourcePreview />` 共同消费。
 */

import { StreamLanguage } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import {
  LANGUAGE_METADATA_LIST,
  extractFirstLine,
  resolveLanguageMetadata,
  type LanguageEnhancerKind,
  type LanguageFamily,
  type LanguageMetadata,
  type SupportedLanguageId,
} from './detect';
import { createLanguageEnhancer, type LanguageEnhancerOptions } from './enhancers';

// ==============================
// 导出语言标识、描述契约与解析函数
// ==============================

export {
  LANGUAGE_METADATA_LIST,
  extractFirstLine,
  resolveLanguageMetadata,
  resolveLanguageMetadataByHint,
  resolveLanguageMetadataForSource,
  type LanguageEnhancerKind,
  type LanguageFamily,
  type LanguageMetadata,
  type SupportedLanguageId,
} from './detect';

/** 扩展自 {@link LanguageMetadata} 的完整语言运行时配置（含解析器与家族 CSS 懒加载器，对应 `design/0059`）。 */
export interface LanguageProfile extends LanguageMetadata {
  /** 按需异步加载语言解析扩展（Tier A Lezer / Tier B legacy-modes / Tier C 平滑复用）。 */
  readonly loadSupport: () => Promise<Extension>;
  /** 按需异步加载该语言专属 CSS 渲染器。 */
  readonly loadRendererCss: () => Promise<void>;
  /** 可选直接构造视口级轻量增强装饰器扩展（支持传入局部预览前文上下文）。 */
  readonly enhancer?: (options?: LanguageEnhancerOptions) => Extension;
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

const supportLoaders: Record<SupportedLanguageId, () => Promise<Extension>> = {
  tsx: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true }),
  typescript: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: false }),
  jsx: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: false, jsx: true }),
  javascript: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: false, jsx: false }),
  go: async () => (await import('@codemirror/lang-go')).go(),
  rust: async () => (await import('@codemirror/lang-rust')).rust(),
  python: async () => (await import('@codemirror/lang-python')).python(),
  java: async () => (await import('@codemirror/lang-java')).java(),
  kotlin: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).kotlin),
  csharp: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).csharp),
  swift: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/swift')).swift),
  dart: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).dart),
  c: async () => (await import('@codemirror/lang-cpp')).cpp(),
  cpp: async () => (await import('@codemirror/lang-cpp')).cpp(),
  html: async () => (await import('@codemirror/lang-html')).html(),
  xml: async () => (await import('@codemirror/lang-xml')).xml(),
  vue: async () => (await import('@codemirror/lang-vue')).vue(),
  svelte: async () => (await import('@codemirror/lang-html')).html(),
  css: async () => (await import('@codemirror/lang-css')).css(),
  scss: async () => (await import('@codemirror/lang-sass')).sass({ indented: false }),
  json: async () => (await import('@codemirror/lang-json')).json(),
  jsonc: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: false, jsx: false }),
  yaml: async () => (await import('@codemirror/lang-yaml')).yaml(),
  toml: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/toml')).toml),
  ini: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/properties')).properties),
  markdown: async () => (await import('@codemirror/lang-markdown')).markdown(),
  sql: async () => (await import('@codemirror/lang-sql')).sql(),
  shell: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/shell')).shell),
  dockerfile: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/dockerfile')).dockerFile),
  protobuf: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/protobuf')).protobuf),
  php: async () => (await import('@codemirror/lang-php')).php(),
  ruby: async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/ruby')).ruby),
  graphql: async () => [],
  plaintext: async () => [],
};

function makeProfile(meta: LanguageMetadata): LanguageProfile {
  const cssLoader = cssLoaders[meta.rendererCssFile] ?? cssLoaders['fallback.css']!;
  const loadSupport = supportLoaders[meta.id] ?? supportLoaders.plaintext;
  const enhancerKind: LanguageEnhancerKind | undefined = meta.enhancerKind;
  return {
    ...meta,
    loadSupport,
    loadRendererCss: async () => {
      await cssLoader();
    },
    enhancer: enhancerKind
      ? (options?: LanguageEnhancerOptions) => createLanguageEnhancer(enhancerKind, options)
      : undefined,
  };
}

/** 24+ 主流语言完整注册表（唯一衍生自 {@link LANGUAGE_METADATA_LIST}）。 */
export const LANGUAGE_REGISTRY: readonly LanguageProfile[] = LANGUAGE_METADATA_LIST.map(makeProfile);

const PROFILE_BY_ID = new Map<SupportedLanguageId, LanguageProfile>(
  LANGUAGE_REGISTRY.map((profile) => [profile.id, profile]),
);
const PLAINTEXT_PROFILE = PROFILE_BY_ID.get('plaintext')!;

/**
 * 依据文件路径（特殊文件名 → 扩展名 → 首行 Shebang）解析匹配的 {@link LanguageProfile}；
 * 未命中时平滑回退 `plaintext`。
 */
export function resolveLanguageProfile(filePath: string, firstLine?: string): LanguageProfile {
  const meta = resolveLanguageMetadata(filePath, firstLine);
  return PROFILE_BY_ID.get(meta.id) ?? PLAINTEXT_PROFILE;
}
