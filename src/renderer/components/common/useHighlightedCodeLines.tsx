/**
 * `[Renderer]` 异步调用主力 Lezer/CodeMirror 6 行级高亮服务的轻量 React Hook。
 *
 * @remarks
 * 严禁顶层导入 `@codemirror/*` 或 `@lezer/*`，仅通过动态 `import('@/components/code-editor/highlightLines')`
 * 按需拉起统一代码高亮分包，确保首屏零体积膨胀并满足 `spec/0011` 单点收口规则。
 */

import * as React from 'react';
import {
  extractFirstLine,
  resolveLanguageMetadataForSource,
  type LanguageFamily,
  type SupportedLanguageId,
} from '@/components/code-editor/languages/detect';

// ==============================
// 导出行级高亮 Span 类型与 Hook
// ==============================

/** 单行内的一个语义词法片段。 */
export interface HighlightedCodeSpan {
  readonly text: string;
  readonly className?: string;
}

/** {@link useHighlightedCodeLines} 异步行级语法高亮 Hook 的输入参数。 */
export interface UseHighlightedCodeLinesParams {
  /** 待高亮的源码行数组。 */
  readonly lines: readonly string[];
  /** 可选文件路径（用于扩展名与文件名识别）。 */
  readonly filePath?: string;
  /** 可选显式语言提示标识。 */
  readonly languageHint?: string;
  /** 可选完整文件首行文本（用于 Shebang 识别）。 */
  readonly firstLine?: string;
  /** 可选局部预览前文上下文（用于延续 YAML/JSON 嵌套层级）。 */
  readonly contextPrefix?: string;
  /** 为 `true` 时暂缓语法高亮（例如流式未闭合输出期间），直接返回明文。 */
  readonly disabled?: boolean;
}

/** {@link useHighlightedCodeLines} 返回的语言识别结果与逐行高亮片段数组。 */
export interface UseHighlightedCodeLinesResult {
  /** 规范化语言标识。 */
  readonly languageId: SupportedLanguageId;
  /** 所属语言视觉家族。 */
  readonly family: LanguageFamily;
  /** 面向展示的语言名称。 */
  readonly displayName: string;
  /** 长度与 `lines` 对齐的高亮片段数组；未就绪或禁用时为 `null`。 */
  readonly highlightedLines: readonly (readonly HighlightedCodeSpan[])[] | null;
}

type HighlightModule = typeof import('@/components/code-editor/highlightLines');
let cachedModulePromise: Promise<HighlightModule> | null = null;

function loadHighlightModule(): Promise<HighlightModule> {
  if (!cachedModulePromise) {
    cachedModulePromise = import('@/components/code-editor/highlightLines');
  }
  return cachedModulePromise;
}

/**
 * 异步为代码块或 Diff 侧边行序列计算与 `<UnifiedCodeEditor />` 同源的 `.tok-*` 词法片段。
 */
export function useHighlightedCodeLines({
  lines,
  filePath,
  languageHint,
  firstLine,
  contextPrefix = '',
  disabled = false,
}: UseHighlightedCodeLinesParams): UseHighlightedCodeLinesResult {
  const joined = React.useMemo(() => lines.join('\n'), [lines]);
  const effectiveFirstLine = React.useMemo(
    () => firstLine ?? extractFirstLine(joined),
    [firstLine, joined],
  );
  const meta = React.useMemo(
    () => resolveLanguageMetadataForSource(filePath, languageHint, effectiveFirstLine),
    [filePath, languageHint, effectiveFirstLine],
  );

  const [state, setState] = React.useState<{
    readonly signature: string;
    readonly lines: readonly (readonly HighlightedCodeSpan[])[];
  } | null>(null);

  const signature = `${meta.id}\0${contextPrefix.length}\0${joined}`;

  React.useEffect(() => {
    if (disabled || meta.id === 'plaintext' || lines.length === 0) {
      setState(null);
      return;
    }
    let cancelled = false;
    void loadHighlightModule()
      .then((mod) =>
        mod.highlightCodeLines(lines, {
          filePath,
          languageHint,
          firstLine: effectiveFirstLine,
          contextPrefix,
        }),
      )
      .then((res) => {
        if (cancelled) return;
        setState({ signature, lines: res.lines });
      })
      .catch(() => {
        if (!cancelled) {
          setState(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [disabled, meta.id, lines, filePath, languageHint, effectiveFirstLine, contextPrefix, signature]);

  const highlightedLines =
    !disabled && state && state.signature === signature && state.lines.length === lines.length
      ? state.lines
      : null;

  return {
    languageId: meta.id,
    family: meta.family,
    displayName: meta.displayName,
    highlightedLines,
  };
}

/**
 * 将单行词法片段渲染为 React 节点，可选在 `[inlineStart, inlineEnd)` 区间叠加行内增删底纹类。
 */
export function renderHighlightedLineSpans(
  rawText: string,
  spans: readonly HighlightedCodeSpan[] | undefined,
  inlineEmphasis?: { readonly start: number; readonly end: number; readonly className: string } | null,
): React.ReactNode {
  const sourceSpans: readonly HighlightedCodeSpan[] =
    spans && spans.length > 0 ? spans : rawText.length > 0 ? [{ text: rawText }] : [];
  if (sourceSpans.length === 0) {
    return ' ';
  }

  if (!inlineEmphasis || inlineEmphasis.start >= inlineEmphasis.end) {
    return sourceSpans.map((span, idx) =>
      span.className ? (
        <span key={idx} className={span.className}>
          {span.text}
        </span>
      ) : (
        <React.Fragment key={idx}>{span.text}</React.Fragment>
      ),
    );
  }

  const { start, end, className: emphasisClass } = inlineEmphasis;
  const out: React.ReactNode[] = [];
  let cursor = 0;
  let keyIdx = 0;

  for (const span of sourceSpans) {
    const spanFrom = cursor;
    const spanTo = cursor + span.text.length;
    cursor = spanTo;

    if (spanTo <= start || spanFrom >= end) {
      out.push(
        span.className ? (
          <span key={keyIdx++} className={span.className}>
            {span.text}
          </span>
        ) : (
          <React.Fragment key={keyIdx++}>{span.text}</React.Fragment>
        ),
      );
      continue;
    }

    const beforeLen = Math.max(0, start - spanFrom);
    const midEnd = Math.min(spanTo, end) - spanFrom;

    if (beforeLen > 0) {
      const part = span.text.slice(0, beforeLen);
      out.push(
        span.className ? (
          <span key={keyIdx++} className={span.className}>
            {part}
          </span>
        ) : (
          <React.Fragment key={keyIdx++}>{part}</React.Fragment>
        ),
      );
    }

    if (midEnd > beforeLen) {
      const part = span.text.slice(beforeLen, midEnd);
      const mergedClass = span.className ? `${span.className} ${emphasisClass}` : emphasisClass;
      out.push(
        <span key={keyIdx++} className={mergedClass}>
          {part}
        </span>,
      );
    }

    if (midEnd < span.text.length) {
      const part = span.text.slice(midEnd);
      out.push(
        span.className ? (
          <span key={keyIdx++} className={span.className}>
            {part}
          </span>
        ) : (
          <React.Fragment key={keyIdx++}>{part}</React.Fragment>
        ),
      );
    }
  }

  return out;
}
