/**
 * `[Renderer]` 统一一体化代码编辑器薄封装（CodeMirror 6 · `design/0059`）。
 *
 * @remarks
 * 严格单点收口全部 `@codemirror/*` / `@lezer/*` 依赖并通过 `React.lazy()` 独立异步分包加载：
 * - 5 个独立 `Compartment`（`language` / `readOnly` / `lineWrapping` / `tabSize` / `enhancer`）原地热重配；
 * - 5 条 React 19 生命周期不变式：异步语言加载代次守卫、`ExternalSyncAnnotation` 不触发回显且不污撤销栈、
 *   StrictMode 卸载 `view.destroy()`、降级明文 ErrorBoundary、全部 Hook 置于条件 return 之前；
 * - 快捷键边界：`Mod+S` 消费并阻止默认行为，`Escape` 先关闭评论框/查找条再交全局。
 */

import * as React from 'react';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from '@codemirror/language';
import { Compartment, EditorState, Prec, Transaction } from '@codemirror/state';
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import { AtSign, Check, Copy, Link2, MessageSquarePlus } from 'lucide-react';
import {
  isFileOrFolderDragPayload,
  lookupCachedMarkdownContentForDrop,
  resolveEditorDropText,
  useLabelDropZone,
} from '@/components/label-drag';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import type { PendingReviewComment } from '@/stores/workspace.store';
import { SourceReviewDraftDialog } from '@/features/right-side/files/SourceReviewDraftDialog';
import './renderers/base.css';
import {
  ExternalSyncAnnotation,
  verdorSyntaxHighlighting,
  type SourceLineRange,
} from './extensions/highlighter';
import { createIndentGuidesAndBracketsExtension } from './extensions/indentGuides';
import {
  createReviewGutterExtension,
  setRevealLineEffect,
  setReviewCommentsEffect,
  setSelectedLineRangeEffect,
  type ReviewGutterCallbacks,
} from './extensions/reviewGutter';
import type { FindRange, ReplaceChange } from '@/components/find-bar/findEngine';
import {
  createVerdorSearchExtension,
  setVerdorFindHighlightEffect,
} from './extensions/searchPanel';
import {
  computeSelectionBubbleSnapshot,
  type SelectionBubbleSnapshot,
} from './extensions/selectionBubble';
import { loadLanguageBundle } from './languages/loadLanguage';
import { resolveLanguageProfile } from './languages/registry';

// ==============================
// 导出统一代码编辑器属性契约与组件
// ==============================

/** 供统一悬浮查找条（`FloatingFindBar`）操作源码编辑器的命令句柄（BUG 0139）。 */
export interface CodeEditorFindHandle {
  /** 读取当前编辑器中的完整文本（含未保存修改）。 */
  readonly getDocText: () => string;
  /** 读取当前主选区偏移区间；若光标未划选则返回 `null`。 */
  readonly getSelectionRange: () => FindRange | null;
  /** 读取单行选中文本（供按 `⌘F` 时预填查找词，多行选区返回空串）。 */
  readonly getSelectedInlineText: () => string;
  /** 读取当前主光标偏移位置。 */
  readonly getCaretOffset: () => number;
  /** 更新编辑器内的普通命中、当前命中与选区范围高亮。 */
  readonly setHighlights: (
    matches: readonly FindRange[],
    currentIndex: number,
    scope?: FindRange | null,
  ) => void;
  /** 滚动并选中当前命中区间。 */
  readonly scrollToMatch: (match: FindRange) => void;
  /** 替换单处匹配（写入 CM6 撤销历史，不自动写盘）。 */
  readonly replaceRange: (range: FindRange, replacement: string) => boolean;
  /** 原子批量替换全部匹配（单次事务进 CM6 撤销历史，支持一次撤销）。 */
  readonly replaceAll: (changes: readonly ReplaceChange[]) => boolean;
  /** 归还焦点至编辑器。 */
  readonly focus: () => void;
}

/** {@link UnifiedCodeEditor} 组件输入属性。 */
export interface UnifiedCodeEditorProps {
  /** 目标文件路径（用于语言检测、审阅绑定与拖入路径计算）。 */
  readonly filePath: string;
  /** 可选所属工作区物理根目录（用于拖入文件时计算相对/绝对路径）。 */
  readonly workspaceRoot?: string;
  /** 当前编辑文件是否为工作区外外部文件。 */
  readonly isExternal?: boolean;
  /** 当前编辑器受控源码正文。 */
  readonly value: string;
  /** 是否处于只读展示态。 */
  readonly readOnly: boolean;
  /** 是否启用自动换行。 */
  readonly wrapLines: boolean;
  /** 缩进宽度与制表符空格数（默认 `2`）。 */
  readonly tabSize?: number;
  /** 文件是否正在落盘保存中。 */
  readonly saving?: boolean;
  /** 是否允许在行号槽位新增审阅批注。 */
  readonly canAddPendingReview?: boolean;
  /** 当前文件关联的待发布审阅批注列表。 */
  readonly comments: readonly PendingReviewComment[];
  /** 编辑内容变更时触发的受控回调。 */
  readonly onChange?: (nextValue: string) => void;
  /** 触发 `Mod+S` 保存快捷键时的回调。 */
  readonly onSave?: () => void;
  /** 在指定代码行范围新增审阅批注的回调。 */
  readonly onAddComment?: (range: SourceLineRange, comment: string) => void;
  /** 原位更新既有审阅批注内容的回调。 */
  readonly onUpdateComment?: (id: string, comment: string) => void;
  /** 将选中代码行摘录引用到对话输入舱的回调。 */
  readonly onQuoteLines?: (startLine: number, endLine: number, snippet: string) => void;
  /** 删除指定审阅批注的回调。 */
  readonly onRemoveComment?: (id: string) => void;
  /** 外部请求滚动并高亮指定 1-based 行号的指令对象。 */
  readonly revealLineRequest?: { readonly line: number; readonly nonce: number } | null;
  /** 外部递增触发在当前选区打开批注表单的序号。 */
  readonly openCommentRequest?: number;
  /** 供外层 `FilePreviewSheet` 统一悬浮查找条绑定的编辑器句柄 ref。 */
  readonly findHandleRef?: React.MutableRefObject<CodeEditorFindHandle | null>;
  /** 编辑器内是否存在非空文本选区变化回调（用于启用/禁用「仅在选区中查找」）。 */
  readonly onSelectionHasRangeChange?: (hasRange: boolean) => void;
}

class CodeEditorErrorBoundary extends React.Component<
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
          data-slot="unified-code-editor-fallback"
          className="h-full w-full overflow-auto p-4 font-mono text-xs text-foreground select-text"
        >
          {this.props.fallbackValue}
        </pre>
      );
    }
    return this.props.children;
  }
}

/**
 * `[Renderer]` 统一一体化代码编辑器组件（CodeMirror 6 + 审阅批注 + 查找替换句柄 + 异常边界降级，对应 `design/0059`）。
 */
export function UnifiedCodeEditor(props: UnifiedCodeEditorProps) {
  return (
    <CodeEditorErrorBoundary fallbackValue={props.value}>
      <UnifiedCodeEditorInner {...props} />
    </CodeEditorErrorBoundary>
  );
}

function UnifiedCodeEditorInner({
  filePath,
  workspaceRoot,
  isExternal = false,
  value,
  readOnly,
  wrapLines,
  tabSize = 2,
  canAddPendingReview = true,
  comments,
  onChange,
  onSave,
  onAddComment,
  onUpdateComment,
  onQuoteLines,
  onRemoveComment,
  revealLineRequest = null,
  openCommentRequest = 0,
  findHandleRef,
  onSelectionHasRangeChange,
}: UnifiedCodeEditorProps) {
  const { t } = useAppTranslation('common');
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const editorMountRef = React.useRef<HTMLDivElement | null>(null);
  const reviewDialogWrapRef = React.useRef<HTMLDivElement | null>(null);
  const viewRef = React.useRef<EditorView | null>(null);

  const compartmentsRef = React.useRef<{
    language: Compartment;
    readOnly: Compartment;
    lineWrapping: Compartment;
    tabSize: Compartment;
    enhancer: Compartment;
  } | null>(null);
  if (!compartmentsRef.current) {
    compartmentsRef.current = {
      language: new Compartment(),
      readOnly: new Compartment(),
      lineWrapping: new Compartment(),
      tabSize: new Compartment(),
      enhancer: new Compartment(),
    };
  }

  const callbacksRef = React.useRef({
    onChange,
    onSave,
    onAddComment,
    onUpdateComment,
    onQuoteLines,
    onRemoveComment,
    onSelectionHasRangeChange,
    readOnly,
  });
  callbacksRef.current = {
    onChange,
    onSave,
    onAddComment,
    onUpdateComment,
    onQuoteLines,
    onRemoveComment,
    onSelectionHasRangeChange,
    readOnly,
  };
  const lastHasSelectionRangeRef = React.useRef(false);

  const [selectionBubble, setSelectionBubble] = React.useState<SelectionBubbleSnapshot | null>(
    null,
  );
  const [reviewDraftRange, setReviewDraftRange] = React.useState<SourceLineRange | null>(null);
  const [editingCommentId, setEditingCommentId] = React.useState<string | null>(null);
  const isGutterDraggingRef = React.useRef(false);
  const editingComment = React.useMemo(
    () => (editingCommentId ? (comments.find((item) => item.id === editingCommentId) ?? null) : null),
    [comments, editingCommentId],
  );
  const [copiedAction, setCopiedAction] = React.useState<'code' | 'ref' | null>(null);
  const [reviewDialogPos, setReviewDialogPos] = React.useState<{
    readonly top: number;
    readonly left: number;
    readonly width: number;
  }>({ top: 12, left: 12, width: 344 });

  // 按选中/编辑代码行的实际屏幕坐标，将审阅批注浮卡精准锚定在选中行下方或上方（对齐 GitDiffSheet ReviewDraft）
  const activeDialogAnchorRange = React.useMemo<SourceLineRange | null>(() => {
    if (reviewDraftRange) return reviewDraftRange;
    if (editingComment && onUpdateComment) {
      return { startLine: editingComment.startLine, endLine: editingComment.endLine };
    }
    return null;
  }, [editingComment, onUpdateComment, reviewDraftRange]);

  // 同步当前批注/编辑区间至整行与行号槽高亮（拖拽行号期间由 reviewGutter 实时驱动，不抢写）
  React.useEffect(() => {
    if (isGutterDraggingRef.current) return;
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: setSelectedLineRangeEffect.of(activeDialogAnchorRange) });
  }, [activeDialogAnchorRange, filePath]);

  React.useLayoutEffect(() => {
    if (!activeDialogAnchorRange) return;
    const view = viewRef.current;
    const host = hostRef.current;
    if (!view || !host) return;

    const updatePosition = () => {
      const hostRect = host.getBoundingClientRect();
      if (hostRect.width <= 0 || hostRect.height <= 0) return;
      const doc = view.state.doc;
      const totalLines = Math.max(1, doc.lines);
      const startLine = Math.max(1, Math.min(activeDialogAnchorRange.startLine, totalLines));
      const endLine = Math.max(startLine, Math.min(activeDialogAnchorRange.endLine, totalLines));
      const startPos = doc.line(startLine).from;
      const endPos = doc.line(endLine).to;
      const startCoords = view.coordsAtPos(startPos);
      const endCoords = view.coordsAtPos(endPos);

      const gutterEl = view.dom.querySelector<HTMLElement>('.cm-gutters');
      const gutterRightRel = gutterEl
        ? gutterEl.getBoundingClientRect().right - hostRect.left + 10
        : 52;

      const docTop =
        typeof view.documentTop === 'number' && Number.isFinite(view.documentTop)
          ? view.documentTop
          : view.scrollDOM.getBoundingClientRect().top - view.scrollDOM.scrollTop;
      const startBlock = view.lineBlockAt(startPos);
      const endBlock = view.lineBlockAt(endPos);

      const startTopRel = startCoords
        ? startCoords.top - hostRect.top
        : docTop + startBlock.top - hostRect.top;
      const endBottomRel = endCoords
        ? endCoords.bottom - hostRect.top
        : docTop + endBlock.bottom - hostRect.top;

      const width = Math.min(360, Math.max(220, Math.round(hostRect.width - 24)));
      const height = reviewDialogWrapRef.current?.offsetHeight || 168;
      const maxTop = Math.max(8, hostRect.height - height - 8);
      const fitsBelow = endBottomRel + 8 + height <= hostRect.height - 8;
      const rawTop = fitsBelow ? endBottomRel + 8 : startTopRel - height - 8;
      const top = Math.max(8, Math.min(maxTop, Math.round(rawTop)));
      const rawLeft = startCoords ? startCoords.left - hostRect.left : gutterRightRel;
      const left = Math.max(
        12,
        Math.min(Math.max(12, hostRect.width - width - 12), Math.round(rawLeft)),
      );

      setReviewDialogPos((prev) =>
        prev.top === top && prev.left === left && prev.width === width
          ? prev
          : { top, left, width },
      );
    };

    updatePosition();
    const scroller = view.scrollDOM;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePosition);
    observer?.observe(host);
    if (reviewDialogWrapRef.current) observer?.observe(reviewDialogWrapRef.current);
    scroller.addEventListener('scroll', updatePosition, { passive: true });
    window.addEventListener('resize', updatePosition);
    return () => {
      observer?.disconnect();
      scroller.removeEventListener('scroll', updatePosition);
      window.removeEventListener('resize', updatePosition);
    };
  }, [activeDialogAnchorRange]);

  // 切换文件或目标批注被切会话/底部审阅坞移除时自动收起编辑与行选批注弹层，避免陈旧快照错改其他条目（BUG 0177）。
  React.useEffect(() => {
    isGutterDraggingRef.current = false;
    setEditingCommentId(null);
    setReviewDraftRange(null);
  }, [filePath]);

  React.useEffect(() => {
    if (editingCommentId && !editingComment) {
      setEditingCommentId(null);
    }
  }, [editingComment, editingCommentId]);
  const copyTimerRef = React.useRef<number | null>(null);
  const dropZoneId = React.useId();

  const { isHovered: isLabelDropHovered, hoverPoint: labelDropHoverPoint } = useLabelDropZone({
    id: `editor-drop-zone-code-${dropZoneId}`,
    kind: 'editor',
    priority: 20,
    elementRef: hostRef,
    disabled: readOnly,
    accepts: isFileOrFolderDragPayload,
    onDrop: (payload, point) => {
      if (callbacksRef.current.readOnly) return false;
      const view = viewRef.current;
      if (!view) return false;
      const insertText = resolveEditorDropText({
        payload,
        targetFilePath: filePath,
        targetWorkspaceRoot: workspaceRoot,
        targetIsExternal: isExternal,
        sourceMarkdownContent: lookupCachedMarkdownContentForDrop(payload),
      });
      if (!insertText) return false;
      const pos =
        view.posAtCoords({ x: point.x, y: point.y }) ?? view.state.selection.main.head;
      view.dispatch({
        changes: { from: pos, to: pos, insert: insertText },
        selection: { anchor: pos + insertText.length },
      });
      view.focus();
      return true;
    },
  });

  const dropCaretStyle = React.useMemo<{ top: number; left: number; height: number } | null>(() => {
    if (!isLabelDropHovered || !labelDropHoverPoint || !viewRef.current || !hostRef.current) {
      return null;
    }
    const view = viewRef.current;
    const pos = view.posAtCoords({ x: labelDropHoverPoint.x, y: labelDropHoverPoint.y });
    if (pos === null) return null;
    const coords = view.coordsAtPos(pos);
    if (!coords) return null;
    const hostRect = hostRef.current.getBoundingClientRect();
    return {
      top: Math.max(0, coords.top - hostRect.top),
      left: Math.max(0, coords.left - hostRect.left),
      height: Math.max(14, coords.bottom - coords.top),
    };
  }, [isLabelDropHovered, labelDropHoverPoint]);

  React.useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const clearEditorSelectionAndPopups = React.useCallback(() => {
    isGutterDraggingRef.current = false;
    setReviewDraftRange(null);
    setEditingCommentId(null);
    setSelectionBubble(null);
    const view = viewRef.current;
    if (view) {
      view.dispatch({
        ...(view.state.selection.main.empty ? {} : { selection: { anchor: view.state.selection.main.head } }),
        effects: setSelectedLineRangeEffect.of(null),
      });
    }
  }, []);

  // 点击空白处或编辑器外部时释放选中区域与弹出框（支持评论框、已有批注编辑框与选区快捷浮条）
  React.useEffect(() => {
    if (!selectionBubble && !reviewDraftRange && !editingComment) return;
    const handlePointerDown = (event: PointerEvent) => {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
      const isInsidePopup = path.some((node) => {
        if (!(node instanceof HTMLElement)) return false;
        const slot = node.dataset?.slot;
        return (
          slot === 'code-editor-selection-bubble' ||
          slot === 'code-editor-review-dialog-wrap' ||
          slot === 'source-review-draft' ||
          slot === 'source-review-draft-dialog'
        );
      });
      if (isInsidePopup) return;

      const targetEl = event.target instanceof HTMLElement ? event.target : null;
      // 正在点击行号列重新拖选整行时交由 reviewGutter 接管，避免提前清空选区打断拖拽
      if (targetEl?.closest?.('.cm-lineNumbers')) return;

      const host = hostRef.current;
      const isInsideHost = Boolean(host && path.includes(host));
      if (!isInsideHost) {
        clearEditorSelectionAndPopups();
        return;
      }

      // 点击编辑器内部：先收起已打开的评论草稿框与批注编辑框；若点击在空白滚动区或非代码行空白处，同步释放选区
      if (reviewDraftRange) {
        setReviewDraftRange(null);
      }
      if (editingComment) {
        setEditingCommentId(null);
      }
      const view = viewRef.current;
      const isOnLineOrGutter = Boolean(
        targetEl?.closest?.('.cm-line, .cm-lineNumbers, .cm-foldGutter, .cm-panels'),
      );
      if (!isOnLineOrGutter) {
        setSelectionBubble(null);
        if (view && !view.state.selection.main.empty) {
          view.dispatch({ selection: { anchor: view.state.selection.main.head } });
        }
      }
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [clearEditorSelectionAndPopups, editingComment, reviewDraftRange, selectionBubble]);

  const handleCopyText = React.useCallback((kind: 'code' | 'ref', text: string) => {
    if (!text) return;
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedAction(kind);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedAction(null);
      copyTimerRef.current = null;
    }, 1200);
  }, []);

  const reviewGutterCallbacksRef = React.useRef<ReviewGutterCallbacks>({
    canAddPendingReview,
    onEditComment: (comment) => {
      if (!callbacksRef.current.onUpdateComment) return;
      setSelectionBubble(null);
      setReviewDraftRange(null);
      setEditingCommentId(comment.id);
    },
    onRemoveComment: (id) => {
      setEditingCommentId((prev) => (prev === id ? null : prev));
      callbacksRef.current.onRemoveComment?.(id);
    },
    onGutterLineDragStart: () => {
      isGutterDraggingRef.current = true;
      setSelectionBubble(null);
      setReviewDraftRange(null);
      setEditingCommentId(null);
    },
    onGutterLineSelectionEnd: (range) => {
      isGutterDraggingRef.current = false;
      setSelectionBubble(null);
      setEditingCommentId(null);
      setReviewDraftRange(range);
    },
  });
  reviewGutterCallbacksRef.current = {
    canAddPendingReview,
    onEditComment: callbacksRef.current.onUpdateComment
      ? (comment) => {
          setSelectionBubble(null);
          setReviewDraftRange(null);
          setEditingCommentId(comment.id);
        }
      : undefined,
    onRemoveComment: (id) => {
      setEditingCommentId((prev) => (prev === id ? null : prev));
      callbacksRef.current.onRemoveComment?.(id);
    },
    onGutterLineDragStart: () => {
      isGutterDraggingRef.current = true;
      setSelectionBubble(null);
      setReviewDraftRange(null);
      setEditingCommentId(null);
    },
    onGutterLineSelectionEnd: (range) => {
      isGutterDraggingRef.current = false;
      setSelectionBubble(null);
      setEditingCommentId(null);
      setReviewDraftRange(range);
    },
  };

  const firstLine = React.useMemo(() => {
    const nl = value.indexOf('\n');
    return nl >= 0 ? value.slice(0, nl) : value.slice(0, 160);
  }, [value]);
  const profile = React.useMemo(
    () => resolveLanguageProfile(filePath, firstLine),
    [filePath, firstLine],
  );

  // 1. 挂载唯一 EditorView 并在 StrictMode/卸载时严格 destroy
  React.useEffect(() => {
    const mount = editorMountRef.current;
    if (!mount || !compartmentsRef.current) return;
    const comps = compartmentsRef.current;

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        foldGutter(),
        createReviewGutterExtension(reviewGutterCallbacksRef),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        dropCursor(),
        rectangularSelection(),
        history(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        verdorSyntaxHighlighting,
        createVerdorSearchExtension(),
        Prec.high(
          keymap.of([
            {
              key: 'Mod-s',
              run: () => {
                if (!callbacksRef.current.readOnly) {
                  callbacksRef.current.onSave?.();
                }
                return true;
              },
            },
          ]),
        ),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const isExternal = update.transactions.every((tr) =>
              Boolean(tr.annotation(ExternalSyncAnnotation)),
            );
            if (!isExternal) {
              callbacksRef.current.onChange?.(update.state.doc.toString());
            }
          }
          if (update.selectionSet || update.docChanged) {
            const hasRange = !update.state.selection.main.empty;
            if (hasRange !== lastHasSelectionRangeRef.current) {
              lastHasSelectionRangeRef.current = hasRange;
              callbacksRef.current.onSelectionHasRangeChange?.(hasRange);
            }
          }
          if (update.selectionSet || update.docChanged || update.viewportChanged) {
            setSelectionBubble(computeSelectionBubbleSnapshot(update.view, hostRef.current));
          }
        }),
        comps.language.of([]),
        comps.readOnly.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
        comps.lineWrapping.of(wrapLines ? EditorView.lineWrapping : []),
        comps.tabSize.of([
          EditorState.tabSize.of(tabSize),
          createIndentGuidesAndBracketsExtension(tabSize),
        ]),
        comps.enhancer.of([]),
      ],
    });

    const view = new EditorView({ state, parent: mount });
    viewRef.current = view;
    view.dispatch({ effects: setReviewCommentsEffect.of(comments) });

    if (findHandleRef) {
      findHandleRef.current = {
        getDocText: () => view.state.doc.toString(),
        getSelectionRange: () => {
          const main = view.state.selection.main;
          return main.empty ? null : { from: main.from, to: main.to };
        },
        getSelectedInlineText: () => {
          const main = view.state.selection.main;
          if (main.empty || main.to - main.from > 200) return '';
          const text = view.state.doc.sliceString(main.from, main.to);
          return text.includes('\n') ? '' : text;
        },
        getCaretOffset: () => view.state.selection.main.head,
        setHighlights: (matches, currentIndex, scope = null) => {
          view.dispatch({
            effects: setVerdorFindHighlightEffect.of({ matches, currentIndex, scope }),
          });
        },
        scrollToMatch: (match) => {
          const docLen = view.state.doc.length;
          const from = Math.max(0, Math.min(match.from, docLen));
          const to = Math.max(from, Math.min(match.to, docLen));
          view.dispatch({
            effects: EditorView.scrollIntoView(from, { y: 'center' }),
          });
          // 轻微对齐目标区间尾部保证长行横向可见
          if (to > from) {
            view.dispatch({
              effects: EditorView.scrollIntoView(to, { y: 'nearest' }),
            });
          }
        },
        replaceRange: (range, replacement) => {
          if (callbacksRef.current.readOnly) return false;
          const docLen = view.state.doc.length;
          if (range.from < 0 || range.to > docLen || range.from > range.to) return false;
          view.dispatch({
            changes: { from: range.from, to: range.to, insert: replacement },
            selection: { anchor: range.from + replacement.length },
            userEvent: 'input.replace',
          });
          return true;
        },
        replaceAll: (changes) => {
          if (callbacksRef.current.readOnly || changes.length === 0) return false;
          view.dispatch({
            changes: changes.map((ch) => ({ from: ch.from, to: ch.to, insert: ch.insert })),
            userEvent: 'input.replace.all',
          });
          return true;
        },
        focus: () => {
          view.focus();
        },
      };
    }

    return () => {
      if (findHandleRef) {
        findHandleRef.current = null;
      }
      view.destroy();
      viewRef.current = null;
    };
    // 仅在切换文件（filePath）时重建实例；其余配置经 Compartment 原地热更新以保留光标与撤销栈
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath]);

  // 2. 外部 value 同步：附带 ExternalSyncAnnotation 且不进入撤销栈
  React.useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value },
      annotations: [ExternalSyncAnnotation.of(true), Transaction.addToHistory.of(false)],
    });
  }, [value]);

  // 3. Compartment 原地热更新 readOnly / lineWrapping / tabSize
  React.useEffect(() => {
    const view = viewRef.current;
    const comps = compartmentsRef.current;
    if (!view || !comps) return;
    view.dispatch({
      effects: [
        comps.readOnly.reconfigure([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
        ]),
        comps.lineWrapping.reconfigure(wrapLines ? EditorView.lineWrapping : []),
        comps.tabSize.reconfigure([
          EditorState.tabSize.of(tabSize),
          createIndentGuidesAndBracketsExtension(tabSize),
        ]),
      ],
    });
  }, [readOnly, wrapLines, tabSize]);

  // 4. 异步语言与 CSS 渲染器加载（(filePath, languageId, generation) 代次守卫防串台）
  const langGenRef = React.useRef(0);
  React.useEffect(() => {
    const gen = ++langGenRef.current;
    const expectedPath = filePath;
    const expectedLangId = profile.id;
    let cancelled = false;

    void loadLanguageBundle(profile).then((bundle) => {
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
  }, [filePath, profile]);

  // 5. 同步行内审阅批注到 StateField
  React.useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: setReviewCommentsEffect.of(comments) });
  }, [comments]);

  // 6. 响应跨面板跳行请求（revealLineRequest）
  const lastRevealNonceRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (!revealLineRequest || revealLineRequest.nonce === lastRevealNonceRef.current) return;
    const view = viewRef.current;
    if (!view) return;
    lastRevealNonceRef.current = revealLineRequest.nonce;
    const targetLine = Math.max(1, Math.min(revealLineRequest.line, view.state.doc.lines));
    const lineObj = view.state.doc.line(targetLine);
    view.dispatch({
      selection: { anchor: lineObj.from },
      effects: [
        EditorView.scrollIntoView(lineObj.from, { y: 'center' }),
        setRevealLineEffect.of(targetLine),
      ],
    });
    const timer = window.setTimeout(() => {
      viewRef.current?.dispatch({ effects: setRevealLineEffect.of(null) });
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [revealLineRequest]);

  // 7. 响应外部顶栏「评论」按钮主动弹出评论框
  const lastCommentReqRef = React.useRef(openCommentRequest);
  React.useEffect(() => {
    if (openCommentRequest === lastCommentReqRef.current) return;
    lastCommentReqRef.current = openCommentRequest;
    setEditingCommentId(null);
    const view = viewRef.current;
    if (view) {
      const sel = view.state.selection.main;
      const startLine = view.state.doc.lineAt(sel.from).number;
      const endLine = view.state.doc.lineAt(sel.to).number;
      setReviewDraftRange({ startLine, endLine });
    } else {
      setReviewDraftRange({ startLine: 1, endLine: 1 });
    }
  }, [openCommentRequest]);

  const extractRangeSnippet = React.useCallback((range: SourceLineRange): string => {
    const view = viewRef.current;
    if (!view) return '';
    const doc = view.state.doc;
    const s = Math.max(1, Math.min(range.startLine, doc.lines));
    const e = Math.max(s, Math.min(range.endLine, doc.lines));
    return doc.sliceString(doc.line(s).from, doc.line(e).to);
  }, []);

  return (
    <div
      ref={hostRef}
      data-slot="unified-code-editor"
      data-lang={profile.id}
      data-lang-family={profile.family}
      data-readonly={readOnly ? 'true' : 'false'}
      data-drop-hovered={isLabelDropHovered ? 'true' : undefined}
      className={cn(
        'verdor-code-editor',
        isLabelDropHovered && 'ring-1 ring-inset ring-emphasis/50',
      )}
      onKeyDownCapture={(ev) => {
        if (ev.key === 'Escape' && (reviewDraftRange || selectionBubble || editingComment)) {
          ev.preventDefault();
          ev.stopPropagation();
          clearEditorSelectionAndPopups();
        }
      }}
    >
      <div ref={editorMountRef} className="min-h-0 flex-1 overflow-hidden" />
      {dropCaretStyle ? (
        <div
          aria-hidden="true"
          data-slot="code-editor-drop-caret"
          style={{
            top: `${dropCaretStyle.top}px`,
            left: `${dropCaretStyle.left}px`,
            height: `${dropCaretStyle.height}px`,
          }}
          className="pointer-events-none absolute z-[var(--z-local-float)] w-0.5 rounded-full bg-primary"
        />
      ) : null}

      {selectionBubble && !reviewDraftRange && !editingComment ? (
        <div
          data-slot="code-editor-selection-bubble"
          style={{ top: selectionBubble.top, left: selectionBubble.left }}
          className="absolute z-[var(--z-local-float)] flex items-center gap-0.5 rounded-xl border border-popover-border bg-popover p-1 text-xs text-popover-foreground shadow-md select-none"
        >
          <span
            data-slot="code-editor-bubble-range"
            className="px-1.5 font-mono text-[10.5px] text-muted-foreground tabular"
          >
            {selectionBubble.startLine === selectionBubble.endLine
              ? `L${selectionBubble.startLine}`
              : `L${selectionBubble.startLine}–L${selectionBubble.endLine}`}
          </span>

          {canAddPendingReview ? (
            <button
              type="button"
              data-slot="code-editor-bubble-comment-btn"
              title={t('codeEditor.commentLinesTitle', {
                range:
                  selectionBubble.startLine === selectionBubble.endLine
                    ? `L${selectionBubble.startLine}`
                    : `L${selectionBubble.startLine}–L${selectionBubble.endLine}`,
              })}
              aria-label={t('codeEditor.addReviewCommentAria')}
              className="inline-flex size-7 items-center justify-center rounded-md text-review tx-fast cursor-pointer hover:bg-accent"
              onMouseDown={(ev) => {
                ev.preventDefault();
                setReviewDraftRange({
                  startLine: selectionBubble.startLine,
                  endLine: selectionBubble.endLine,
                });
                setSelectionBubble(null);
              }}
            >
              <MessageSquarePlus className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}

          <button
            type="button"
            data-slot="code-editor-bubble-copy-btn"
            title={
              copiedAction === 'code'
                ? t('codeEditor.copiedCode')
                : t('codeEditor.copySelectedCode')
            }
            aria-label={t('codeEditor.copySelectedCode')}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            onMouseDown={(ev) => {
              ev.preventDefault();
              handleCopyText('code', selectionBubble.selectedText || selectionBubble.snippet);
            }}
          >
            {copiedAction === 'code' ? (
              <Check className="size-3.5 text-emphasis" strokeWidth={2} />
            ) : (
              <Copy className="size-3.5" strokeWidth={1.75} />
            )}
          </button>

          <button
            type="button"
            data-slot="code-editor-bubble-copy-ref-btn"
            title={
              copiedAction === 'ref'
                ? t('codeEditor.copiedPathRef')
                : t('codeEditor.copyPathRef')
            }
            aria-label={t('codeEditor.copyPathRef')}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            onMouseDown={(ev) => {
              ev.preventDefault();
              const refText =
                selectionBubble.startLine === selectionBubble.endLine
                  ? `${filePath}:L${selectionBubble.startLine}`
                  : `${filePath}:L${selectionBubble.startLine}-L${selectionBubble.endLine}`;
              handleCopyText('ref', refText);
            }}
          >
            {copiedAction === 'ref' ? (
              <Check className="size-3.5 text-emphasis" strokeWidth={2} />
            ) : (
              <Link2 className="size-3.5" strokeWidth={1.75} />
            )}
          </button>

          {onQuoteLines ? (
            <button
              type="button"
              data-slot="code-editor-bubble-quote-btn"
              title={t('codeEditor.quoteToChat')}
              aria-label={t('codeEditor.quoteToChat')}
              className="inline-flex size-7 items-center justify-center rounded-md text-emphasis tx-fast cursor-pointer hover:bg-accent"
              onMouseDown={(ev) => {
                ev.preventDefault();
                onQuoteLines(
                  selectionBubble.startLine,
                  selectionBubble.endLine,
                  selectionBubble.snippet,
                );
                clearEditorSelectionAndPopups();
              }}
            >
              <AtSign className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
      ) : null}

      {reviewDraftRange ? (
        <div
          ref={reviewDialogWrapRef}
          data-slot="code-editor-review-dialog-wrap"
          style={{
            top: `${reviewDialogPos.top}px`,
            left: `${reviewDialogPos.left}px`,
            width: `${reviewDialogPos.width}px`,
          }}
          className="absolute z-[var(--z-local-float)] select-none"
        >
          <SourceReviewDraftDialog
            filePath={filePath}
            startLine={reviewDraftRange.startLine}
            endLine={reviewDraftRange.endLine}
            canAddPendingReview={canAddPendingReview}
            onSubmitComment={(commentText) => {
              onAddComment?.(reviewDraftRange, commentText);
              setReviewDraftRange(null);
            }}
            onQuoteToChat={() => {
              onQuoteLines?.(
                reviewDraftRange.startLine,
                reviewDraftRange.endLine,
                extractRangeSnippet(reviewDraftRange),
              );
              setReviewDraftRange(null);
            }}
            onClose={() => setReviewDraftRange(null)}
          />
        </div>
      ) : editingComment && onUpdateComment ? (
        <div
          ref={reviewDialogWrapRef}
          data-slot="code-editor-review-dialog-wrap"
          style={{
            top: `${reviewDialogPos.top}px`,
            left: `${reviewDialogPos.left}px`,
            width: `${reviewDialogPos.width}px`,
          }}
          className="absolute z-[var(--z-local-float)] select-none"
        >
          <SourceReviewDraftDialog
            key={editingComment.id}
            mode="edit"
            filePath={filePath}
            startLine={editingComment.startLine}
            endLine={editingComment.endLine}
            initialComment={editingComment.comment}
            canAddPendingReview
            onSubmitComment={(nextText) => {
              onUpdateComment(editingComment.id, nextText);
              setEditingCommentId(null);
            }}
            onRemoveComment={() => {
              onRemoveComment?.(editingComment.id);
              setEditingCommentId(null);
            }}
            onClose={() => setEditingCommentId(null)}
          />
        </div>
      ) : null}
    </div>
  );
}

/** 默认导出的一体化代码编辑器组件（等价于 {@link UnifiedCodeEditor}）。 */
export default UnifiedCodeEditor;
