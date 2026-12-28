/**
 * `[Renderer]` 统一 Lezer/CodeMirror 6 行级只读语法高亮服务（供 `CodeBlock` 与 `DiffViewer` 共享）。
 *
 * @remarks
 * - 严格单点收口于 `src/renderer/components/code-editor/`，经动态 `import()` 懒加载，零首屏污染；
 * - 100% 复用 `registry.ts`、`loadLanguage.ts`、`verdorTagHighlighter`、`enhancers.ts`（含 YAML 4 级深度、
 *   无引号标量分类、JSON 4 级深度、Go Tag、Rust 生命周期/宏、TSX 组件等）与 18 家族 CSS 渲染器；
 * - 确保编辑器、悬浮预览、对话代码块与 Git Diff/冲突视图在全部语言与双主题下呈现 100% 一致的词法着色。
 */

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { highlightTree } from '@lezer/highlight';
import './renderers/base.css';
import { verdorTagHighlighter } from './extensions/highlighter';
import {
  extractFirstLine,
  resolveLanguageMetadataForSource,
  type SupportedLanguageId,
} from './languages/detect';
import { collectEnhancerMarksForState } from './languages/enhancers';
import { loadLanguageBundle } from './languages/loadLanguage';
import { LANGUAGE_REGISTRY, type LanguageProfile } from './languages/registry';

// ==============================
// 导出行级高亮结果契约与异步高亮入口
// ==============================

/** 单行内的一个词法着色片段。 */
export interface HighlightedCodeSpan {
  readonly text: string;
  readonly className?: string;
}

/** 整段源码按行切分的高亮结果。 */
export interface HighlightedCodeLinesResult {
  readonly languageId: SupportedLanguageId;
  readonly family: LanguageProfile['family'];
  readonly lines: readonly (readonly HighlightedCodeSpan[])[];
}

/** {@link highlightCodeLines} 异步行级语法高亮的可选输入参数。 */
export interface HighlightCodeLinesOptions {
  /** 可选目标文件路径（用于精确识别语言）。 */
  readonly filePath?: string;
  /** 可选显式语言提示（如 Markdown 围栏 `yml` / `ts` / `bash`）。 */
  readonly languageHint?: string;
  /** 可选完整文件首行文本（用于 Shebang 识别）。 */
  readonly firstLine?: string;
  /** 可选前文上下文（用于局部片段延续 YAML/JSON 嵌套深度）。 */
  readonly contextPrefix?: string;
}

const PROFILE_BY_ID = new Map<SupportedLanguageId, LanguageProfile>(
  LANGUAGE_REGISTRY.map((profile) => [profile.id, profile]),
);
const PLAINTEXT_PROFILE = PROFILE_BY_ID.get('plaintext')!;

const HIGHLIGHT_CACHE_MAX_ENTRIES = 128;
const MAX_HIGHLIGHT_TOTAL_CHARS = 300_000;
const highlightCache = new Map<string, HighlightedCodeLinesResult>();

function makePlainResult(
  profile: LanguageProfile,
  lines: readonly string[],
): HighlightedCodeLinesResult {
  return {
    languageId: profile.id,
    family: profile.family,
    lines: lines.map((text) => (text.length > 0 ? [{ text }] : [])),
  };
}

function getCachedResult(key: string): HighlightedCodeLinesResult | undefined {
  const hit = highlightCache.get(key);
  if (!hit) return undefined;
  highlightCache.delete(key);
  highlightCache.set(key, hit);
  return hit;
}

function setCachedResult(key: string, value: HighlightedCodeLinesResult): void {
  highlightCache.delete(key);
  highlightCache.set(key, value);
  while (highlightCache.size > HIGHLIGHT_CACHE_MAX_ENTRIES) {
    const oldest = highlightCache.keys().next().value;
    if (oldest === undefined) break;
    highlightCache.delete(oldest);
  }
}

/**
 * 异步对多行源码执行与 `<UnifiedCodeEditor />` 100% 同源的 Lezer 语法高亮与语言增强着色。
 *
 * @remarks
 * 会自动加载对应语言解析器与家族 CSS 渲染器（`renderers/<lang>.css`），并对结果做轻量 LRU 缓存；
 * 超长文本（`> 300,000` 字符）或纯文本语言自动短路返回明文行，避免阻塞主线程。
 */
export async function highlightCodeLines(
  lines: readonly string[],
  options: HighlightCodeLinesOptions = {},
): Promise<HighlightedCodeLinesResult> {
  const joined = lines.join('\n');
  const effectiveFirstLine = options.firstLine ?? extractFirstLine(joined);
  const meta = resolveLanguageMetadataForSource(
    options.filePath,
    options.languageHint,
    effectiveFirstLine,
  );
  const profile = PROFILE_BY_ID.get(meta.id) ?? PLAINTEXT_PROFILE;

  if (
    lines.length === 0 ||
    profile.id === 'plaintext' ||
    joined.length > MAX_HIGHLIGHT_TOTAL_CHARS
  ) {
    return makePlainResult(profile, lines);
  }

  const contextPrefix = options.contextPrefix ?? '';
  const cacheKey = `${profile.id}\0${contextPrefix.length}:${contextPrefix.slice(-128)}\0${joined}`;
  const cached = getCachedResult(cacheKey);
  if (cached) {
    return cached;
  }

  const bundle = await loadLanguageBundle(profile, { contextPrefix });
  const state = EditorState.create({
    doc: joined,
    extensions: [bundle.support],
  });

  // 确保完整语法树就绪（超时上限 120ms，防病态输入卡死）
  const tree = ensureSyntaxTree(state, state.doc.length, 120) ?? syntaxTree(state);
  if (tree.length === 0) {
    const plain = makePlainResult(profile, lines);
    setCachedResult(cacheKey, plain);
    return plain;
  }

  interface RawMark {
    readonly from: number;
    readonly to: number;
    readonly classes: readonly string[];
  }

  const rawMarks: RawMark[] = [];
  highlightTree(tree, verdorTagHighlighter, (from, to, classes) => {
    if (from >= to) return;
    const clsList = classes.split(/\s+/).filter(Boolean);
    if (clsList.length > 0) {
      rawMarks.push({ from, to, classes: clsList });
    }
  });

  if (profile.enhancerKind && profile.enhancerKind !== 'css-swatch') {
    const enhMarks = collectEnhancerMarksForState(
      state,
      profile.enhancerKind,
      [{ from: 0, to: state.doc.length }],
      { contextPrefix },
    );
    for (const span of enhMarks) {
      if (span.from < span.to) {
        rawMarks.push({ from: span.from, to: span.to, classes: [span.className] });
      }
    }
  }

  const highlightedLines = sliceMarksIntoLines(state, rawMarks);
  const result: HighlightedCodeLinesResult = {
    languageId: profile.id,
    family: profile.family,
    lines: highlightedLines,
  };
  setCachedResult(cacheKey, result);
  return result;
}

// ==============================
// 私有区间合并与逐行切片辅助
// ==============================

function sliceMarksIntoLines(
  state: EditorState,
  marks: readonly { readonly from: number; readonly to: number; readonly classes: readonly string[] }[],
): readonly (readonly HighlightedCodeSpan[])[] {
  const doc = state.doc;
  const lineBuckets: Array<Array<{ from: number; to: number; classes: readonly string[] }>> =
    Array.from({ length: doc.lines }, () => []);

  for (const mark of marks) {
    const startLine = doc.lineAt(mark.from).number;
    const endLine = doc.lineAt(Math.max(mark.from, mark.to - 1)).number;
    for (let ln = startLine; ln <= endLine; ln += 1) {
      const lineObj = doc.line(ln);
      const segFrom = Math.max(mark.from, lineObj.from) - lineObj.from;
      const segTo = Math.min(mark.to, lineObj.to) - lineObj.from;
      if (segFrom < segTo) {
        lineBuckets[ln - 1]!.push({ from: segFrom, to: segTo, classes: mark.classes });
      }
    }
  }

  const out: HighlightedCodeSpan[][] = [];
  for (let ln = 1; ln <= doc.lines; ln += 1) {
    const lineText = doc.line(ln).text;
    const bucket = lineBuckets[ln - 1]!;
    if (lineText.length === 0) {
      out.push([]);
      continue;
    }
    if (bucket.length === 0) {
      out.push([{ text: lineText }]);
      continue;
    }

    // 收集行内全部区间边界点，构造无重叠且合并同类名的有序 span 切片
    const pointSet = new Set<number>([0, lineText.length]);
    for (const item of bucket) {
      pointSet.add(item.from);
      pointSet.add(item.to);
    }
    const points = Array.from(pointSet).sort((a, b) => a - b);
    const spans: HighlightedCodeSpan[] = [];

    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i]!;
      const b = points[i + 1]!;
      if (a >= b) continue;
      const classSet = new Set<string>();
      for (const item of bucket) {
        if (item.from <= a && item.to >= b) {
          for (const cls of item.classes) {
            classSet.add(cls);
          }
        }
      }
      const className = classSet.size > 0 ? Array.from(classSet).join(' ') : undefined;
      const text = lineText.slice(a, b);
      const prev = spans[spans.length - 1];
      if (prev && prev.className === className) {
        spans[spans.length - 1] = {
          text: prev.text + text,
          ...(className ? { className } : {}),
        };
      } else {
        spans.push(className ? { text, className } : { text });
      }
    }
    out.push(spans);
  }

  return out;
}
