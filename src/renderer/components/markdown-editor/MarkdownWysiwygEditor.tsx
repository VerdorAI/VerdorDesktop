/**
 * `[Renderer]` Markdown 混合块级所见即所得（WYSIWYG）编辑器主组件（`design/0055`）。
 *
 * @remarks
 * - 经 `React.lazy()` 独立分包懒加载，严格单点收口 `@tiptap/*`，严禁进入聊天流首屏；
 * - 复用 `.verdor-markdown` 纸墨轩排版体系，额外样式严格限定于 `.verdor-markdown-editor` 命名空间；
 * - 左侧常驻 `ParagraphGutter` 顶级内容块段落号轨道，支持点击 / `Shift+点击` 连续多段与划选文本添加待发批注；
 * - 严守无正文修改零 `onChange` 契约：挂载、选区变化、增删批注、点击定位绝不触发草稿脏写或磁盘写回。
 */

import * as React from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type {
  MarkdownDocumentMeta,
  MarkdownReadingScale,
  MarkdownTypographyPreset,
} from '@/components/markdown';
import { cn } from '@/lib/utils';
import type { PendingReviewComment, RevealMarkdownBlockRequest } from '@/stores/workspace.store';
import {
  INLINE_REVIEW_PLUGIN_KEY,
  buildMarkdownEditorExtensions,
} from './nodes/editorExtensions';
import { FrontmatterEditorCard } from './nodes/FrontmatterEditorCard';
import { ParagraphGutter, type GutterRowPosition } from './ParagraphGutter';
import { ReviewDraftPopover, type ParagraphReviewDraftTarget } from './ReviewDraftPopover';
import {
  SelectionBubbleToolbar,
  type SelectionToolbarCoords,
} from './SelectionBubbleToolbar';
import {
  extractHeadingsFromDoc,
  extractTopLevelBlocksFromDoc,
  matchCommentsToBlocks,
  parseMarkdownToEditorDoc,
  serializeEditorDocToMarkdown,
  toReadonlyFrontmatter,
  type ParsedEditorFrontmatter,
  type TopLevelBlockMeta,
} from './serializer';

export interface MarkdownWysiwygEditorProps {
  /** 当前文档的 Markdown 草稿文本。 */
  readonly value: string;
  /** 文件相对工作区路径（用于工作区图片解析与批注草稿标题）。 */
  readonly filePath: string;
  /** 工作区物理根目录。 */
  readonly workspaceRoot?: string;
  /** 纸墨轩排版风格预设。 */
  readonly preset: MarkdownTypographyPreset;
  /** 阅读字号尺度。 */
  readonly scale: MarkdownReadingScale;
  /** 当前文件的待发审阅批注列表。 */
  readonly comments: readonly PendingReviewComment[];
  /** 正文被用户真实编辑后触发（仅序列化结果发生实质变更时调用）。 */
  readonly onChange: (nextMarkdown: string) => void;
  /** `Command/Ctrl + S` 立即保存回调。 */
  readonly onSave: () => void;
  /** 提交段落或划选批注回调。 */
  readonly onAddComment: (target: ParagraphReviewDraftTarget, comment: string) => void;
  /** 移除某条待发审阅批注回调。 */
  readonly onRemoveComment: (id: string) => void;
  /** 同步文档大纲与 Frontmatter 元数据给顶栏 `DocumentTocPopover`。 */
  readonly onMetaChange?: (meta: MarkdownDocumentMeta) => void;
  /** 来自审阅坞或跨面板跳转的定位请求。 */
  readonly revealRequest?: RevealMarkdownBlockRequest | null;
  /** 消费完定位请求后的清理回调。 */
  readonly onRevealHandled?: (nonce: number) => void;
  /** 附加外层容器类名。 */
  readonly className?: string;
}

export function MarkdownWysiwygEditor({
  value,
  filePath,
  workspaceRoot,
  preset,
  scale,
  comments,
  onChange,
  onSave,
  onAddComment,
  onRemoveComment,
  onMetaChange,
  revealRequest = null,
  onRevealHandled,
  className,
}: MarkdownWysiwygEditorProps) {
  const initialParsed = React.useMemo(() => parseMarkdownToEditorDoc(value), []);
  const [frontmatter, setFrontmatter] = React.useState<ParsedEditorFrontmatter | null>(
    initialParsed.frontmatter,
  );
  const [topBlocks, setTopBlocks] = React.useState<readonly TopLevelBlockMeta[]>(
    initialParsed.topBlocks,
  );
  const [gutterPositions, setGutterPositions] = React.useState<GutterRowPosition[]>([]);
  const [hoveredBlock, setHoveredBlock] = React.useState<number | null>(null);
  const [anchorBlock, setAnchorBlock] = React.useState<number | null>(null);
  const [draftTarget, setDraftTarget] = React.useState<ParagraphReviewDraftTarget | null>(null);
  const [selectionCoords, setSelectionCoords] = React.useState<SelectionToolbarCoords | null>(null);
  const [highlightedBlock, setHighlightedBlock] = React.useState<number | null>(null);

  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const lastSyncedMarkdownRef = React.useRef<string>(value);
  const frontmatterRef = React.useRef<ParsedEditorFrontmatter | null>(initialParsed.frontmatter);
  const trailingNewlineRef = React.useRef<boolean>(initialParsed.trailingNewline);
  const lineEndingRef = React.useRef<'\n' | '\r\n'>(initialParsed.lineEnding);
  const applyingExternalRef = React.useRef<boolean>(false);
  const onChangeRef = React.useRef(onChange);
  const onSaveRef = React.useRef(onSave);
  const onRemoveCommentRef = React.useRef(onRemoveComment);
  const onMetaChangeRef = React.useRef(onMetaChange);

  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onRemoveCommentRef.current = onRemoveComment;
  onMetaChangeRef.current = onMetaChange;
  frontmatterRef.current = frontmatter;

  const extensions = React.useMemo(
    () =>
      buildMarkdownEditorExtensions({
        workspaceRoot,
        sourceFilePath: filePath,
        onRemoveComment: (id) => onRemoveCommentRef.current(id),
      }),
    [filePath, workspaceRoot],
  );

  const measureGutterRows = React.useCallback((blocks: readonly TopLevelBlockMeta[]) => {
    const stage = stageRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const next: GutterRowPosition[] = blocks.map((block, idx) => {
      const el = stage.querySelector(
        `.ProseMirror > [data-block-index="${block.blockIndex}"]`,
      ) as HTMLElement | null;
      if (!el) {
        return { blockIndex: block.blockIndex, top: idx * 28, height: 24 };
      }
      const rect = el.getBoundingClientRect();
      return {
        blockIndex: block.blockIndex,
        top: Math.max(0, rect.top - stageRect.top),
        height: Math.max(24, rect.height),
      };
    });
    setGutterPositions(next);
  }, []);

  const editor = useEditor(
    {
      extensions,
      content: initialParsed.doc,
      immediatelyRender: true,
      editorProps: {
        attributes: {
          'data-slot': 'markdown-wysiwyg-prosemirror',
          'aria-label': `编辑文档 ${filePath}`,
          class: 'verdor-markdown-editor-canvas outline-none min-h-[280px]',
        },
        handleKeyDown(_view, event) {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            onSaveRef.current();
            return true;
          }
          if (event.key === 'Escape') {
            setSelectionCoords(null);
            setDraftTarget(null);
          }
          return false;
        },
      },
      onUpdate({ editor: ed, transaction }) {
        if (applyingExternalRef.current || !transaction.docChanged) return;
        const json = ed.getJSON();
        const blocks = extractTopLevelBlocksFromDoc(json);
        setTopBlocks(blocks);
        const headings = extractHeadingsFromDoc(json);
        onMetaChangeRef.current?.({
          frontmatter: toReadonlyFrontmatter(frontmatterRef.current),
          headings,
        });

        const nextMarkdown = serializeEditorDocToMarkdown(json, frontmatterRef.current, {
          trailingNewline: trailingNewlineRef.current,
          lineEnding: lineEndingRef.current,
        });
        if (nextMarkdown !== lastSyncedMarkdownRef.current) {
          lastSyncedMarkdownRef.current = nextMarkdown;
          onChangeRef.current(nextMarkdown);
        }
        window.requestAnimationFrame(() => measureGutterRows(blocks));
      },
      onSelectionUpdate({ editor: ed }) {
        const { from, to, empty } = ed.state.selection;
        if (empty || ed.isActive('codeBlock') || !stageRef.current) {
          setSelectionCoords(null);
          return;
        }
        const selectedText = ed.state.doc.textBetween(from, to, ' ').trim();
        if (!selectedText) {
          setSelectionCoords(null);
          return;
        }
        try {
          const startCoords = ed.view.coordsAtPos(from);
          const stageRect = stageRef.current.getBoundingClientRect();
          setSelectionCoords({
            top: startCoords.top - stageRect.top,
            left: Math.max(48, startCoords.left - stageRect.left),
            selectedText,
          });
        } catch {
          setSelectionCoords(null);
        }
      },
    },
    [extensions],
  );

  // 初始化完成后推送首份 TOC 与 Frontmatter 元数据给顶栏大纲
  React.useEffect(() => {
    onMetaChangeRef.current?.({
      frontmatter: toReadonlyFrontmatter(initialParsed.frontmatter),
      headings: initialParsed.headings,
    });
  }, [initialParsed]);

  // 当外部草稿文本因切换文件 / 从源码切回 / 加载远程版本发生实质变更时，同步重建 ProseMirror 文档（绝不触发 onChange）
  React.useEffect(() => {
    if (!editor || value === lastSyncedMarkdownRef.current) return;
    const parsed = parseMarkdownToEditorDoc(value);
    lastSyncedMarkdownRef.current = value;
    frontmatterRef.current = parsed.frontmatter;
    trailingNewlineRef.current = parsed.trailingNewline;
    lineEndingRef.current = parsed.lineEnding;
    setFrontmatter(parsed.frontmatter);
    setTopBlocks(parsed.topBlocks);
    onMetaChangeRef.current?.({
      frontmatter: toReadonlyFrontmatter(parsed.frontmatter),
      headings: parsed.headings,
    });

    applyingExternalRef.current = true;
    try {
      editor.commands.setContent(parsed.doc, { emitUpdate: false });
    } finally {
      applyingExternalRef.current = false;
    }
    window.requestAnimationFrame(() => measureGutterRows(parsed.topBlocks));
  }, [editor, measureGutterRows, value]);

  // 同步待发段落批注与高亮状态至 ProseMirror Decoration（零源码变更）
  const matchedComments = React.useMemo(
    () => matchCommentsToBlocks(comments, topBlocks),
    [comments, topBlocks],
  );

  const commentCountByBlock = React.useMemo(() => {
    const map = new Map<number, number>();
    matchedComments.byBlockIndex.forEach((list, idx) => map.set(idx, list.length));
    return map;
  }, [matchedComments.byBlockIndex]);

  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const tr = editor.state.tr.setMeta(INLINE_REVIEW_PLUGIN_KEY, {
      byBlockIndex: matchedComments.byBlockIndex,
      highlightedBlock,
      onRemoveComment: (id: string) => onRemoveCommentRef.current(id),
    });
    editor.view.dispatch(tr);
    window.requestAnimationFrame(() => measureGutterRows(topBlocks));
  }, [editor, highlightedBlock, matchedComments.byBlockIndex, measureGutterRows, topBlocks]);

  // 监听容器尺寸变化以保持段落号轨道基线严丝合缝
  React.useLayoutEffect(() => {
    const frame = window.requestAnimationFrame(() => measureGutterRows(topBlocks));
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') {
      return () => window.cancelAnimationFrame(frame);
    }
    const ro = new ResizeObserver(() => measureGutterRows(topBlocks));
    ro.observe(stage);
    return () => {
      window.cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [measureGutterRows, topBlocks]);

  // 响应审阅坞/跨面板跳转定位至指定段落并短暂高亮
  React.useEffect(() => {
    if (!revealRequest) return;
    if (revealRequest.filePath !== filePath) return;
    if (revealRequest.workspaceRoot && workspaceRoot && revealRequest.workspaceRoot !== workspaceRoot) {
      return;
    }

    let targetBlock = revealRequest.startBlock;
    if (revealRequest.blockTextHash) {
      const byHash = topBlocks.find((b) => b.textHash === revealRequest.blockTextHash);
      if (byHash) targetBlock = byHash.blockIndex;
    }
    if (targetBlock < 1 || targetBlock > topBlocks.length) {
      targetBlock = Math.max(1, Math.min(topBlocks.length, targetBlock));
    }

    setHighlightedBlock(targetBlock);
    const el = stageRef.current?.querySelector(
      `.ProseMirror > [data-block-index="${targetBlock}"]`,
    ) as HTMLElement | null;
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    onRevealHandled?.(revealRequest.nonce);

    const timer = window.setTimeout(() => {
      setHighlightedBlock((prev) => (prev === targetBlock ? null : prev));
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [filePath, onRevealHandled, revealRequest, topBlocks, workspaceRoot]);

  const handleFrontmatterChange = React.useCallback(
    (nextFm: ParsedEditorFrontmatter) => {
      setFrontmatter(nextFm);
      frontmatterRef.current = nextFm;
      if (!editor) return;
      const json = editor.getJSON();
      onMetaChangeRef.current?.({
        frontmatter: toReadonlyFrontmatter(nextFm),
        headings: extractHeadingsFromDoc(json),
      });
      const nextMarkdown = serializeEditorDocToMarkdown(json, nextFm, {
        trailingNewline: trailingNewlineRef.current,
        lineEnding: lineEndingRef.current,
      });
      if (nextMarkdown !== lastSyncedMarkdownRef.current) {
        lastSyncedMarkdownRef.current = nextMarkdown;
        onChangeRef.current(nextMarkdown);
      }
    },
    [editor],
  );

  const handleRequestGutterComment = React.useCallback(
    (blockIndex: number, shiftKey: boolean) => {
      const startIdx = shiftKey && anchorBlock !== null ? Math.min(anchorBlock, blockIndex) : blockIndex;
      const endIdx = shiftKey && anchorBlock !== null ? Math.max(anchorBlock, blockIndex) : blockIndex;
      setAnchorBlock(blockIndex);
      const startMeta = topBlocks[startIdx - 1];
      const endMeta = topBlocks[endIdx - 1] ?? startMeta;
      setDraftTarget({
        startBlock: startIdx,
        endBlock: endIdx,
        approxStartLine: startMeta?.approxStartLine ?? 0,
        approxEndLine: endMeta?.approxEndLine ?? startMeta?.approxEndLine ?? 0,
        blockTextHash: endMeta?.textHash ?? '',
      });
    },
    [anchorBlock, topBlocks],
  );

  const handleRequestSelectionComment = React.useCallback(
    (selectedText: string) => {
      if (!editor) return;
      const { from, to } = editor.state.selection;
      const resolveTopBlockIndex = (pos: number): number => {
        let idx = 0;
        let found = 1;
        editor.state.doc.forEach((child, offset) => {
          idx += 1;
          if (pos >= offset && pos <= offset + child.nodeSize) {
            found = idx;
          }
        });
        return found;
      };
      const startIdx = resolveTopBlockIndex(from);
      const endIdx = Math.max(startIdx, resolveTopBlockIndex(to));
      const startMeta = topBlocks[startIdx - 1];
      const endMeta = topBlocks[endIdx - 1] ?? startMeta;
      setDraftTarget({
        startBlock: startIdx,
        endBlock: endIdx,
        approxStartLine: startMeta?.approxStartLine ?? 0,
        approxEndLine: endMeta?.approxEndLine ?? startMeta?.approxEndLine ?? 0,
        blockTextHash: endMeta?.textHash ?? '',
        quoteText: selectedText.slice(0, 240),
      });
    },
    [editor, topBlocks],
  );

  const handleFocusBlockComment = React.useCallback((blockIndex: number) => {
    setHighlightedBlock(blockIndex);
    const slot = stageRef.current?.querySelector(
      `[data-slot="markdown-inline-comment-slot"][data-block-index="${blockIndex}"]`,
    ) as HTMLElement | null;
    slot?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      setHighlightedBlock((prev) => (prev === blockIndex ? null : prev));
    }, 1500);
  }, []);

  const handleCanvasMouseMove = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const blockEl = target?.closest?.('.ProseMirror > [data-block-index]') as HTMLElement | null;
    if (!blockEl) return;
    const idx = Number(blockEl.dataset.blockIndex);
    if (Number.isFinite(idx) && idx > 0) {
      setHoveredBlock((prev) => (prev === idx ? prev : idx));
    }
  }, []);

  return (
    <div
      data-slot="markdown-wysiwyg-editor"
      className={cn('verdor-markdown-editor relative flex flex-col', className)}
    >
      {/* 顶部 YAML Frontmatter 独立卡片（不计入正文顶级块序号 1, 2, 3…） */}
      {frontmatter ? (
        <div className="pl-[44px]">
          <FrontmatterEditorCard frontmatter={frontmatter} onChange={handleFrontmatterChange} />
        </div>
      ) : null}

      {/* 段落/划选批注草稿浮层 */}
      {draftTarget ? (
        <div className="sticky top-2 z-[var(--z-popover)] mb-2 flex justify-end">
          <ReviewDraftPopover
            filePath={filePath}
            target={draftTarget}
            onSubmit={(commentText) => {
              onAddComment(draftTarget, commentText);
              setDraftTarget(null);
            }}
            onClose={() => setDraftTarget(null)}
          />
        </div>
      ) : null}

      {/* 主编辑舞台：左侧段落号轨道 + 右侧纸墨轩 WYSIWYG 画布 */}
      <div
        ref={stageRef}
        onMouseMove={handleCanvasMouseMove}
        onMouseLeave={() => setHoveredBlock(null)}
        className="relative flex items-start"
      >
        {editor ? (
          <SelectionBubbleToolbar
            editor={editor}
            coords={selectionCoords}
            onComment={handleRequestSelectionComment}
            onDismiss={() => setSelectionCoords(null)}
          />
        ) : null}

        <ParagraphGutter
          blocks={topBlocks}
          positions={gutterPositions}
          commentCountByBlock={commentCountByBlock}
          hoveredBlock={hoveredBlock}
          selectedRange={
            draftTarget
              ? { startBlock: draftTarget.startBlock, endBlock: draftTarget.endBlock }
              : null
          }
          onHoverBlock={setHoveredBlock}
          onRequestComment={handleRequestGutterComment}
          onFocusComment={handleFocusBlockComment}
        />

        <div
          className="verdor-markdown min-w-0 flex-1"
          data-md-profile="file-reader"
          data-md-preset={preset}
          data-md-scale={scale}
        >
          <EditorContent editor={editor} />
        </div>
      </div>
    </div>
  );
}

export default MarkdownWysiwygEditor;
