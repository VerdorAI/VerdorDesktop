/**
 * `[Renderer]` 悬浮预览与只读源码画布组件（CodeMirror 6 · 复用 `UnifiedCodeEditor` 同一高亮管线，对应 `design/0059`）。
 *
 * @remarks
 * 与 `<UnifiedCodeEditor />` 严格共享：
 * - 唯一语言识别真源 `resolveLanguageProfile`；
 * - 唯一语义高亮器 `verdorSyntaxHighlighting`（`verdorTagHighlighter`）；
 * - 唯一异步语言包、18 家族 CSS 渲染器与视口级增强器 `loadLanguageBundle`（支持 `contextPrefix` 前文衔接）；
 * - 唯一 `--syn-*` 动态色盘与 `.verdor-code-editor` 基底样式。
 * 差异仅在只读交互、真实起始行号偏移（`startLine`）、目标行高光与紧凑悬浮卡排版。
 */

import * as React from 'react';
import { Compartment, EditorState, RangeSetBuilder, type Extension } from '@codemirror/state';
import { Decoration, EditorView, lineNumbers } from '@codemirror/view';
import { cn } from '@/lib/utils';
import './renderers/base.css';
import { ExternalSyncAnnotation, verdorSyntaxHighlighting } from './extensions/highlighter';
import { createIndentGuidesAndBracketsExtension } from './extensions/indentGuides';
import { loadLanguageBundle } from './languages/loadLanguage';
import { extractFirstLine, resolveLanguageProfile } from './languages/registry';

// ==============================
// 导出只读源码预览属性契约与组件
// ==============================

/** {@link CodeSourcePreview} 组件输入属性。 */
export interface CodeSourcePreviewProps {
  /** 目标文件路径（用于统一语言识别与渲染器选择）。 */
  readonly filePath: string;
  /** 当前展示的源码文本（可为完整正文或裁剪后的预览窗口正文）。 */
  readonly value: string;
  /** 可选完整文件首行文本（窗口从嵌套段落开始时仍保留 Shebang 识别能力）。 */
  readonly firstLine?: string;
  /** 可选完整文件位于当前预览窗口之前的前置文本，供 YAML/JSON 等增强器延续层级上下文。 */
  readonly contextPrefix?: string;
  /** 当前窗口首行对应的 1-based 原始文件行号。 @defaultValue `1` */
  readonly startLine?: number;
  /** 可选 1-based 目标高亮起始行号（原始文件行号）。 */
  readonly highlightStartLine?: number;
  /** 可选 1-based 目标高亮结束行号（原始文件行号）。 */
  readonly highlightEndLine?: number;
  /** 是否开启自动换行。 */
  readonly wrapLines: boolean;
  /** 缩进宽度（用于缩进参考线对齐）。 @defaultValue `2` */
  readonly tabSize?: number;
  /** 是否为惰性只读态（用于右键菜单内嵌预览，禁止交互与文本选择）。 @defaultValue `false` */
  readonly inert?: boolean;
  /** 追加至宿主容器的自定义类名。 */
  readonly className?: string;
}

class CodeSourcePreviewErrorBoundary extends React.Component<
  { readonly fallbackValue: string; readonly children: React.ReactNode },
  { readonly failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <pre
          data-slot="code-source-preview-fallback"
          className="h-full w-full overflow-auto p-3 font-mono text-xs text-foreground select-text"
        >
          {this.props.fallbackValue}
        </pre>
      );
    }
    return this.props.children;
  }
}

/**
 * `[Renderer]` 基于 CodeMirror 6 的只读源码预览组件（自带异常边界，异常时回退纯 `<pre>` 展示）。
 */
export function CodeSourcePreview(props: CodeSourcePreviewProps) {
  return (
    <CodeSourcePreviewErrorBoundary fallbackValue={props.value}>
      <CodeSourcePreviewInner {...props} />
    </CodeSourcePreviewErrorBoundary>
  );
}

// ==============================
// 私有高亮行装饰构建与视图封装
// ==============================

const MAX_HIGHLIGHT_SPAN_LINES = 40;
const HIGHLIGHT_LINE_DECO = Decoration.line({ class: 'verdor-cm-reveal-line' });

function buildHighlightLinesExtension(
  startLine: number,
  highlightStartLine?: number,
  highlightEndLine?: number,
): Extension {
  if (highlightStartLine === undefined || highlightStartLine < 1) {
    return [];
  }
  const safeStartLine = Math.max(1, Math.floor(startLine));
  const rawEnd = Math.max(highlightStartLine, highlightEndLine ?? highlightStartLine);
  const cappedEnd = Math.min(rawEnd, highlightStartLine + MAX_HIGHLIGHT_SPAN_LINES);
  const relStart = highlightStartLine - safeStartLine + 1;
  const relEnd = cappedEnd - safeStartLine + 1;

  return EditorView.decorations.compute(['doc'], (state) => {
    const doc = state.doc;
    const fromLine = Math.max(1, relStart);
    const toLine = Math.min(doc.lines, relEnd);
    if (fromLine > toLine) {
      return Decoration.none;
    }
    const builder = new RangeSetBuilder<Decoration>();
    for (let ln = fromLine; ln <= toLine; ln += 1) {
      const lineObj = doc.line(ln);
      builder.add(lineObj.from, lineObj.from, HIGHLIGHT_LINE_DECO);
    }
    return builder.finish();
  });
}

function buildLineNumbersExtension(startLine: number): Extension {
  const offset = Math.max(1, Math.floor(startLine)) - 1;
  return lineNumbers({
    formatNumber: (lineNo) => String(lineNo + offset),
  });
}

function CodeSourcePreviewInner({
  filePath,
  value,
  firstLine,
  contextPrefix = '',
  startLine = 1,
  highlightStartLine,
  highlightEndLine,
  wrapLines,
  tabSize = 2,
  inert = false,
  className,
}: CodeSourcePreviewProps) {
  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const viewRef = React.useRef<EditorView | null>(null);

  const compartmentsRef = React.useRef<{
    language: Compartment;
    enhancer: Compartment;
    lineWrapping: Compartment;
    lineNumbers: Compartment;
    highlightLines: Compartment;
    tabSize: Compartment;
  } | null>(null);
  if (!compartmentsRef.current) {
    compartmentsRef.current = {
      language: new Compartment(),
      enhancer: new Compartment(),
      lineWrapping: new Compartment(),
      lineNumbers: new Compartment(),
      highlightLines: new Compartment(),
      tabSize: new Compartment(),
    };
  }

  const effectiveFirstLine = React.useMemo(
    () => firstLine ?? extractFirstLine(value),
    [firstLine, value],
  );
  const profile = React.useMemo(
    () => resolveLanguageProfile(filePath, effectiveFirstLine),
    [filePath, effectiveFirstLine],
  );

  // 1. 挂载唯一只读 EditorView 并在 StrictMode / 卸载时严格 destroy
  React.useEffect(() => {
    const mount = mountRef.current;
    const comps = compartmentsRef.current;
    if (!mount || !comps) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        verdorSyntaxHighlighting,
        comps.lineNumbers.of(buildLineNumbersExtension(startLine)),
        comps.highlightLines.of(
          buildHighlightLinesExtension(startLine, highlightStartLine, highlightEndLine),
        ),
        comps.lineWrapping.of(wrapLines ? EditorView.lineWrapping : []),
        comps.tabSize.of([
          EditorState.tabSize.of(tabSize),
          createIndentGuidesAndBracketsExtension(tabSize),
        ]),
        comps.language.of([]),
        comps.enhancer.of([]),
      ],
    });

    const view = new EditorView({ state, parent: mount });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // 仅在切换文件（filePath）时重建实例，其余参数经 Compartment 原地热更新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath]);

  // 2. 外部 value 同步（附带 ExternalSyncAnnotation）
  React.useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value },
      annotations: [ExternalSyncAnnotation.of(true)],
    });
  }, [value]);

  // 3. Compartment 原地热更新换行、行号偏移、高亮区间与缩进宽度
  React.useEffect(() => {
    const view = viewRef.current;
    const comps = compartmentsRef.current;
    if (!view || !comps) return;
    view.dispatch({
      effects: [
        comps.lineWrapping.reconfigure(wrapLines ? EditorView.lineWrapping : []),
        comps.lineNumbers.reconfigure(buildLineNumbersExtension(startLine)),
        comps.highlightLines.reconfigure(
          buildHighlightLinesExtension(startLine, highlightStartLine, highlightEndLine),
        ),
        comps.tabSize.reconfigure([
          EditorState.tabSize.of(tabSize),
          createIndentGuidesAndBracketsExtension(tabSize),
        ]),
      ],
    });
  }, [wrapLines, startLine, highlightStartLine, highlightEndLine, tabSize]);

  // 4. 异步加载与右侧编辑器完全一致的语言解析器、家族 CSS 与增强器（附代次守卫与前文上下文）
  const langGenRef = React.useRef(0);
  React.useEffect(() => {
    const gen = ++langGenRef.current;
    const expectedPath = filePath;
    const expectedLangId = profile.id;
    let cancelled = false;

    void loadLanguageBundle(profile, { contextPrefix }).then((bundle) => {
      if (cancelled || langGenRef.current !== gen) return;
      const view = viewRef.current;
      const comps = compartmentsRef.current;
      if (!view || !comps) return;
      if (expectedPath !== filePath || bundle.languageId !== expectedLangId) return;
      view.dispatch({
        effects: [
          comps.language.reconfigure(bundle.support),
          comps.enhancer.reconfigure(bundle.enhancer),
        ],
      });
    });

    return () => {
      cancelled = true;
    };
  }, [filePath, profile, contextPrefix]);

  // 5. 当存在目标定位行时，自动将其滚动居中显示
  React.useEffect(() => {
    const view = viewRef.current;
    if (!view || highlightStartLine === undefined || highlightStartLine < 1) return;
    const relLine = Math.max(
      1,
      Math.min(highlightStartLine - Math.max(1, Math.floor(startLine)) + 1, view.state.doc.lines),
    );
    const lineObj = view.state.doc.line(relLine);
    view.dispatch({
      effects: EditorView.scrollIntoView(lineObj.from, { y: 'center' }),
    });
  }, [filePath, value, startLine, highlightStartLine]);

  return (
    <div
      data-slot="code-source-preview"
      data-surface="hover-preview"
      data-lang={profile.id}
      data-lang-family={profile.family}
      data-readonly="true"
      data-inert={inert ? 'true' : undefined}
      className={cn('verdor-code-editor verdor-code-editor--hover-preview', className)}
    >
      <div ref={mountRef} className="flex min-h-0 flex-1 flex-col overflow-hidden" />
    </div>
  );
}

/** 默认导出的只读源码预览组件（等价于 {@link CodeSourcePreview}）。 */
export default CodeSourcePreview;
