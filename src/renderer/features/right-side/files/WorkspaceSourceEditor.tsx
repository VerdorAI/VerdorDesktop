import * as React from 'react';
import { MessageSquarePlus } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { PendingReviewComment } from '@/stores/workspace.store';
import { SourceInlineCommentCard, SourceReviewDraftDialog } from './SourceReviewDraftDialog';

// ==============================
// 导出属性契约与行号辅助
// ==============================

export interface SourceLineRange {
  readonly startLine: number;
  readonly endLine: number;
}

export interface WorkspaceSourceEditorProps {
  /** 文件相对工作区路径。 */
  filePath: string;
  /** 当前编辑器草稿文本。 */
  value: string;
  /** 文本编辑变更回调。 */
  onChange: (nextValue: string) => void;
  /** 快捷键 `Mod+S` 保存回调。 */
  onSave: () => void;
  /** 是否正在保存。 */
  saving?: boolean;
  /** 当前文件已添加的待发审阅批注。 */
  comments: readonly PendingReviewComment[];
  /** 提交行选审阅评论回调。 */
  onAddComment: (range: SourceLineRange, comment: string) => void;
  /** 将选中行代码片段引用到对话。 */
  onQuoteLines: (startLine: number, endLine: number, snippet: string) => void;
  /** 移除某条待发审阅批注。 */
  onRemoveComment: (id: string) => void;
  /** 由外部顶栏按钮等主动触发打开评论框的信号（递增触发）。 */
  openCommentRequest?: number;
}

/** 计算给定字符偏移区间对应的 1-based 起止行号。 */
export function computeLineRangeFromOffsets(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): SourceLineRange {
  const safeStart = Math.max(0, Math.min(selectionStart, text.length));
  const safeEnd = Math.max(safeStart, Math.min(selectionEnd, text.length));
  let startLine = 1;
  for (let i = 0; i < safeStart; i++) {
    if (text.charCodeAt(i) === 10) startLine++;
  }
  let endLine = startLine;
  // 若选区正好停在某行开头（紧随换行符之后且跨了字符），结束行归属上一行更符合直觉
  const effectiveEnd =
    safeEnd > safeStart && text.charCodeAt(safeEnd - 1) === 10 ? safeEnd - 1 : safeEnd;
  for (let i = safeStart; i < effectiveEnd; i++) {
    if (text.charCodeAt(i) === 10) endLine++;
  }
  return { startLine, endLine };
}

// ==============================
// 导出工作区可编辑源码编辑器组件
// ==============================

/**
 * `[Renderer]` 工作区源码模式直接编辑器（`bugs/0085`）：
 * 支持直接点击正文编辑、Tab/Shift+Tab 缩进、`Mod+S` 保存，以及点击/拖选行号或选中正文代码
 * 弹出与 Diff 视图同款的行选评论对话框（可「加入待发批注」或「引用到对话」）。
 */
export function WorkspaceSourceEditor({
  filePath,
  value,
  onChange,
  onSave,
  saving = false,
  comments,
  onAddComment,
  onQuoteLines,
  onRemoveComment,
  openCommentRequest = 0,
}: WorkspaceSourceEditorProps) {
  const lines = React.useMemo(() => value.split('\n'), [value]);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = React.useRef<HTMLDivElement | null>(null);

  const [caretRange, setCaretRange] = React.useState<SourceLineRange>({
    startLine: 1,
    endLine: 1,
  });
  const [hasTextSelection, setHasTextSelection] = React.useState(false);
  const [dragAnchorLine, setDragAnchorLine] = React.useState<number | null>(null);
  const [gutterSelection, setGutterSelection] = React.useState<SourceLineRange | null>(null);
  const [reviewDraftRange, setReviewDraftRange] = React.useState<SourceLineRange | null>(null);

  const commentedLines = React.useMemo(() => {
    const set = new Set<number>();
    for (const c of comments) {
      const start = Math.max(1, Math.min(c.startLine, c.endLine));
      const end = Math.max(c.startLine, c.endLine);
      for (let ln = start; ln <= end; ln++) set.add(ln);
    }
    return set;
  }, [comments]);

  // 响应外部顶栏「评论」按钮主动弹出当前光标/选区行评论对话框
  const lastRequestRef = React.useRef(openCommentRequest);
  React.useEffect(() => {
    if (openCommentRequest === lastRequestRef.current) return;
    lastRequestRef.current = openCommentRequest;
    setReviewDraftRange(gutterSelection ?? caretRange);
  }, [openCommentRequest, gutterSelection, caretRange]);

  // 结束行号拖拽选择后立刻弹出评论对话框
  React.useEffect(() => {
    if (dragAnchorLine === null) return;
    const handleMouseUp = () => {
      setDragAnchorLine(null);
      setGutterSelection((current) => {
        if (current) setReviewDraftRange(current);
        return current;
      });
    };
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, [dragAnchorLine]);

  const syncSelectionFromTextarea = React.useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? start;
    setCaretRange(computeLineRangeFromOffsets(el.value, start, end));
    setHasTextSelection(end > start);
  }, []);

  const handleScroll = React.useCallback(() => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  }, []);

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!saving) onSave();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        const el = event.currentTarget;
        const start = el.selectionStart ?? 0;
        const end = el.selectionEnd ?? start;
        const indent = '  ';
        if (!event.shiftKey && start === end) {
          const next = value.slice(0, start) + indent + value.slice(end);
          onChange(next);
          window.requestAnimationFrame(() => {
            el.selectionStart = el.selectionEnd = start + indent.length;
          });
          return;
        }
        // 多行缩进 / Shift+Tab 反缩进
        const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
        const block = value.slice(lineStart, end);
        const blockLines = block.split('\n');
        let deltaStart = 0;
        let deltaEnd = 0;
        const updatedLines = blockLines.map((line, idx) => {
          if (event.shiftKey) {
            if (line.startsWith(indent)) {
              if (idx === 0) deltaStart -= indent.length;
              deltaEnd -= indent.length;
              return line.slice(indent.length);
            }
            if (line.startsWith('\t') || line.startsWith(' ')) {
              if (idx === 0) deltaStart -= 1;
              deltaEnd -= 1;
              return line.slice(1);
            }
            return line;
          }
          if (idx === 0) deltaStart += indent.length;
          deltaEnd += indent.length;
          return indent + line;
        });
        const next = value.slice(0, lineStart) + updatedLines.join('\n') + value.slice(end);
        onChange(next);
        window.requestAnimationFrame(() => {
          el.selectionStart = Math.max(lineStart, start + deltaStart);
          el.selectionEnd = Math.max(el.selectionStart, end + deltaEnd);
        });
      }
    },
    [onChange, onSave, saving, value],
  );

  const jumpToLine = React.useCallback((lineNumber: number) => {
    const el = textareaRef.current;
    if (!el) return;
    const clamped = Math.max(1, Math.min(lines.length, lineNumber));
    let offset = 0;
    for (let i = 0; i < clamped - 1; i++) {
      offset += lines[i]!.length + 1;
    }
    el.focus();
    el.selectionStart = el.selectionEnd = offset;
    const approxLineHeight = 20.8;
    el.scrollTop = Math.max(0, (clamped - 4) * approxLineHeight);
    if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
    setCaretRange({ startLine: clamped, endLine: clamped });
  }, [lines]);

  const activeHighlightRange = reviewDraftRange ?? gutterSelection;
  const activeSelectionLabel =
    caretRange.startLine === caretRange.endLine
      ? `L${caretRange.startLine}`
      : `L${caretRange.startLine}–L${caretRange.endLine}`;

  const extractSnippet = React.useCallback(
    (range: SourceLineRange) => {
      const start = Math.max(1, Math.min(range.startLine, range.endLine));
      const end = Math.min(lines.length, Math.max(range.startLine, range.endLine));
      return lines.slice(start - 1, end).join('\n');
    },
    [lines],
  );

  return (
    <div
      data-slot="workspace-source-editor"
      className="relative flex min-h-full flex-col bg-background"
    >
      {/* 正文划选快捷评论胶囊（不抢焦点，点击立即弹出与 Diff 同款的评论对话框） */}
      {hasTextSelection && !reviewDraftRange ? (
        <div className="pointer-events-none sticky top-2 z-[var(--z-local-float)] flex justify-end px-3">
          <button
            type="button"
            data-slot="source-selection-comment-trigger"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setReviewDraftRange(caretRange)}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-lg border border-review/40 bg-card px-2.5 py-1 text-xs font-medium text-review shadow-sm tx-fast cursor-pointer hover:bg-accent"
          >
            <MessageSquarePlus className="size-3.5" />
            <span>评论 {activeSelectionLabel}</span>
          </button>
        </div>
      ) : null}

      {/* 行选评论弹出对话框（与 GitDiffSheet ReviewDraft 同源风格） */}
      {reviewDraftRange ? (
        <div className="sticky top-2 z-[var(--z-popover)] flex justify-end px-3 pt-1">
          <SourceReviewDraftDialog
            filePath={filePath}
            startLine={reviewDraftRange.startLine}
            endLine={reviewDraftRange.endLine}
            canAddPendingReview
            onSubmitComment={(commentText) => {
              onAddComment(reviewDraftRange, commentText);
              setReviewDraftRange(null);
              setGutterSelection(null);
            }}
            onQuoteToChat={() => {
              const start = Math.min(reviewDraftRange.startLine, reviewDraftRange.endLine);
              const end = Math.max(reviewDraftRange.startLine, reviewDraftRange.endLine);
              onQuoteLines(start, end, extractSnippet(reviewDraftRange));
              setReviewDraftRange(null);
              setGutterSelection(null);
            }}
            onClose={() => {
              setReviewDraftRange(null);
              setGutterSelection(null);
            }}
          />
        </div>
      ) : null}

      <div className="relative flex min-h-[280px] flex-1 overflow-hidden font-mono text-[length:var(--code-font-size)] leading-[1.6]">
        {/* 左侧行号列：支持单击/按住拖动划选多行直接弹出评论框 */}
        <div
          ref={gutterRef}
          aria-label="源码行号（点击或拖动选择行以添加评论）"
          className="w-12 shrink-0 overflow-hidden border-r border-border/70 bg-muted/20 py-3 text-right select-none"
        >
          {lines.map((_, index) => {
            const lineNum = index + 1;
            const isSelected =
              activeHighlightRange !== null &&
              lineNum >= Math.min(activeHighlightRange.startLine, activeHighlightRange.endLine) &&
              lineNum <= Math.max(activeHighlightRange.startLine, activeHighlightRange.endLine);
            const isActiveCaret =
              activeHighlightRange === null &&
              lineNum >= caretRange.startLine &&
              lineNum <= caretRange.endLine;
            const hasComment = commentedLines.has(lineNum);

            return (
              <div
                key={lineNum}
                data-slot="source-editor-line-number"
                data-line={lineNum}
                title={`点击或拖动选择 L${lineNum} 添加评论`}
                onMouseDown={(event) => {
                  event.preventDefault();
                  setDragAnchorLine(lineNum);
                  setGutterSelection({ startLine: lineNum, endLine: lineNum });
                }}
                onMouseEnter={() => {
                  if (dragAnchorLine !== null) {
                    setGutterSelection({
                      startLine: Math.min(dragAnchorLine, lineNum),
                      endLine: Math.max(dragAnchorLine, lineNum),
                    });
                  }
                }}
                className={cn(
                  'relative flex h-[1.6em] items-center justify-end pr-2.5 text-[11.5px] tabular cursor-pointer hover:bg-accent/70 hover:text-foreground',
                  isSelected
                    ? 'bg-review/15 font-medium text-review'
                    : isActiveCaret
                      ? 'text-foreground/85'
                      : 'text-muted-foreground/65',
                )}
              >
                {hasComment ? (
                  <span
                    aria-hidden="true"
                    className="absolute left-1.5 size-1.5 rounded-full bg-[var(--verdor-lapis)]"
                  />
                ) : null}
                <span>{lineNum}</span>
              </div>
            );
          })}
        </div>

        {/* 右侧可编辑源码正文区 */}
        <textarea
          ref={textareaRef}
          data-slot="workspace-source-textarea"
          aria-label={`编辑源码 ${filePath}`}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          onSelect={syncSelectionFromTextarea}
          onKeyUp={syncSelectionFromTextarea}
          onClick={syncSelectionFromTextarea}
          style={{ tabSize: 2 }}
          className="min-h-full w-full flex-1 resize-none overflow-auto bg-transparent px-3.5 py-3 font-mono text-[length:var(--code-font-size)] leading-[1.6] text-foreground outline-none select-text whitespace-pre"
        />
      </div>

      {/* 当前文件已添加的待发审阅批注清单 */}
      {comments.length > 0 ? (
        <div data-slot="source-editor-comments" className="border-t border-border bg-muted/15">
          {comments.map((item) => (
            <SourceInlineCommentCard
              key={item.id}
              comment={item}
              onJump={(c) => jumpToLine(c.startLine)}
              onRemove={onRemoveComment}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
