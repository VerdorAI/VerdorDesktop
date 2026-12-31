/**
 * `[Renderer]` Markdown WordPress Gutenberg 块级编排 + Typora 块级源码/渲染即时切换编辑器（`design/0055` / BUG 0103）。
 *
 * @remarks
 * - 阅读态 100% 复用全仓统一 `<VerdorMarkdown profile="file-reader" />` 逐块渲染，彻底保留自适应表格切换、
 *   智能链接标签、GFM Alerts、KaTeX 公式、Mermaid 图表与工作区图片；
 * - 点击任意块的非交互区域即刻切换为该块的原始 Markdown 源码编辑区，失焦 / `Esc` / 切块自动恢复富渲染，
 *   未修改块 100% 逐字节保真，零多余 Diff；
 * - 评论草稿框与块级待发批注卡片全部采用相对当前块锚定的独立浮层（`z-[var(--z-popover)]`），绝不挤压正文流；
 * - 严守无正文修改零 `onChange` 契约：挂载、选区变化、增删批注、点击定位绝不触发草稿脏写或磁盘写回。
 */

import * as React from 'react';
import {
  Check,
  MessageSquarePlus,
  MessageSquareQuote,
  PencilLine,
  Plus,
  X,
} from 'lucide-react';
import {
  VerdorMarkdown,
  type MarkdownDocumentMeta,
  type MarkdownReadingScale,
} from '@/components/markdown';
import {
  isFileOrFolderDragPayload,
  lookupCachedMarkdownContentForDrop,
  resolveEditorDropText,
  useLabelDropZone,
} from '@/components/label-drag';
import {
  InlineReviewCommentEditor,
  shouldEnterInlineEditOnBodyClick,
} from '@/components/ui/inline-review-comment-editor';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import type { PendingReviewComment, RevealMarkdownBlockRequest } from '@/stores/workspace.store';
import {
  BLOCK_KIND_LABELS,
  assembleMarkdownFromBlocks,
  buildHighlightedEditorTokens,
  buildListSlicePreviewMarkdown,
  detectEditingBlockVisualMeta,
  extractDocumentMetaFromBlocks,
  insertBlockAfterInDoc,
  parseMarkdownToBlocks,
  replaceBlockRawInDoc,
  replaceListItemInRaw,
  splitListBlockIntoTopItems,
  type MarkdownBlockSlice,
  type MarkdownListItemSlice,
} from './blockModel';
import { FrontmatterEditorCard } from './nodes/FrontmatterEditorCard';
import { ReviewDraftPopover, type ParagraphReviewDraftTarget } from './ReviewDraftPopover';
import { matchCommentsToBlocks, type ParsedEditorFrontmatter } from './serializer';

// ==============================
// 导出属性契约与主编辑器组件
// ==============================

/** {@link MarkdownWysiwygEditor} 组件输入属性。 */
export interface MarkdownWysiwygEditorProps {
  /** 当前文档的 Markdown 草稿文本。 */
  readonly value: string;
  /** 文件相对工作区路径（用于工作区图片解析与批注草稿标题）。 */
  readonly filePath: string;
  /** 工作区物理根目录。 */
  readonly workspaceRoot?: string;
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
  /** 原位更新某条待发审阅批注正文回调（BUG 0177）。 */
  readonly onUpdateComment?: (id: string, comment: string) => void;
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
  /** 是否禁用内联审阅批注（如 Welcome 主目录模式无关联会话时）。 */
  readonly disableReviewComments?: boolean;
}

// ==============================
// 私有选区浮标与交互命中辅助
// ==============================

interface SelectionCommentBadge {
  readonly top: number;
  readonly left: number;
  readonly startBlock: number;
  readonly endBlock: number;
  readonly selectedText: string;
}

const INTERACTIVE_CLICK_SELECTOR = [
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  '[role="button"]',
  '[data-slot="markdown-table-mode-toggle"]',
  '[data-slot="markdown-block-toolbar"]',
  '[data-slot="markdown-block-comment-pill"]',
  '[data-slot="markdown-block-add-comment"]',
  '[data-slot="markdown-block-comments-popover"]',
  '[data-slot="markdown-review-floating-anchor"]',
].join(', ');

function computeBaseDir(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx <= 0 ? '' : normalized.slice(0, idx);
}

/**
 * 解析点击事件命中的最外层顶级 `<li>` 下标（位于指定渲染容器 `container` 内），
 * 使多级嵌套列表被点击时可精准仅展开该顶级列表项，保持兄弟列表项继续富文本渲染（BUG 0120）。
 */
function resolveClickedTopListItemIndex(
  target: HTMLElement | null,
  container: HTMLElement | null,
): number | null {
  if (!target || !container) return null;
  let currentLi = target.closest('li');
  if (!currentLi || !container.contains(currentLi)) return null;

  let topLi: HTMLElement = currentLi;
  while (true) {
    const ancestorLi = topLi.parentElement?.closest('li');
    if (!ancestorLi || !container.contains(ancestorLi)) break;
    topLi = ancestorLi;
  }

  const parentList = topLi.parentElement;
  if (!parentList) return null;
  const directItems = Array.from(parentList.children).filter(
    (child): child is HTMLElement => child.tagName === 'LI',
  );
  const idx = directItems.indexOf(topLi);
  return idx >= 0 ? idx : null;
}

// ==============================
// 导出混合块级所见即所得编辑器组件
// ==============================

/**
 * `[Renderer]` 混合块级 Markdown 所见即所得编辑器组件，支持按块原位编辑、段落审阅批注与 Frontmatter 折叠编辑（`design/0055`）。
 */
export function MarkdownWysiwygEditor({
  value,
  filePath,
  workspaceRoot,
  scale,
  comments,
  onChange,
  onSave,
  onAddComment,
  onUpdateComment,
  onRemoveComment,
  onMetaChange,
  revealRequest = null,
  onRevealHandled,
  className,
  disableReviewComments = false,
}: MarkdownWysiwygEditorProps) {
  const { t } = useAppTranslation('rightSide');
  const blockDoc = React.useMemo(() => parseMarkdownToBlocks(value), [value]);
  const baseDir = React.useMemo(() => computeBaseDir(filePath), [filePath]);

  const [hoveredBlock, setHoveredBlock] = React.useState<number | null>(null);
  const [anchorBlock, setAnchorBlock] = React.useState<number | null>(null);
  const [editingBlockIndex, setEditingBlockIndex] = React.useState<number | null>(null);
  const [editingListItemIndex, setEditingListItemIndex] = React.useState<number | null>(null);
  const [editingRaw, setEditingRaw] = React.useState<string>('');
  const [draftTarget, setDraftTarget] = React.useState<ParagraphReviewDraftTarget | null>(null);
  const [openCommentsBlock, setOpenCommentsBlock] = React.useState<number | null>(null);
  const [editingCommentId, setEditingCommentId] = React.useState<string | null>(null);
  const [selectionBadge, setSelectionBadge] = React.useState<SelectionCommentBadge | null>(null);
  const [highlightedBlock, setHighlightedBlock] = React.useState<number | null>(null);

  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const dropZoneId = React.useId();
  const valueRef = React.useRef<string>(value);
  const blockDocRef = React.useRef(blockDoc);
  const editingBlockRef = React.useRef<number | null>(editingBlockIndex);
  const editingListItemRef = React.useRef<number | null>(editingListItemIndex);
  const editingRawRef = React.useRef<string>(editingRaw);
  const onChangeRef = React.useRef(onChange);
  const onSaveRef = React.useRef(onSave);
  const onMetaChangeRef = React.useRef(onMetaChange);
  const lastMetaSigRef = React.useRef<string>('');

  valueRef.current = value;
  blockDocRef.current = blockDoc;
  editingBlockRef.current = editingBlockIndex;
  editingListItemRef.current = editingListItemIndex;
  editingRawRef.current = editingRaw;
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onMetaChangeRef.current = onMetaChange;

  // 同步文档大纲与 Frontmatter 元数据给顶栏 DocumentTocPopover（按签名去重避免抖动）
  React.useEffect(() => {
    const meta = extractDocumentMetaFromBlocks(blockDoc);
    const sig = JSON.stringify({
      fm: meta.frontmatter?.raw ?? null,
      headings: meta.headings.map((h) => `${h.level}:${h.id}:${h.text}`),
    });
    if (sig === lastMetaSigRef.current) return;
    lastMetaSigRef.current = sig;
    onMetaChangeRef.current?.(meta);
  }, [blockDoc]);

  // 外部文档切换或块数量收缩时校正编辑焦点
  React.useEffect(() => {
    if (editingBlockIndex !== null && editingBlockIndex > blockDoc.blocks.length) {
      setEditingBlockIndex(null);
      setEditingListItemIndex(null);
      setEditingRaw('');
    }
  }, [blockDoc.blocks.length, editingBlockIndex]);

  // 同步待发段落批注与顶级块防漂移重匹配（零源码变更）
  const matchedComments = React.useMemo(
    () => matchCommentsToBlocks(comments, blockDoc.topBlocks),
    [comments, blockDoc.topBlocks],
  );

  const commentCountByBlock = React.useMemo(() => {
    const map = new Map<number, number>();
    matchedComments.byBlockIndex.forEach((list, idx) => map.set(idx, list.length));
    return map;
  }, [matchedComments.byBlockIndex]);

  // 当前打开的评论浮层若已无批注则自动收起
  React.useEffect(() => {
    if (openCommentsBlock !== null && !matchedComments.byBlockIndex.get(openCommentsBlock)?.length) {
      setOpenCommentsBlock(null);
    }
  }, [matchedComments.byBlockIndex, openCommentsBlock]);

  // 聚焦编辑框（高度由双层同尺 Grid 镜面自动同步撑开，零高度闪烁）
  React.useLayoutEffect(() => {
    if (editingBlockIndex === null) return;
    textareaRef.current?.focus();
  }, [editingBlockIndex, editingListItemIndex]);

  // 响应审阅坞/跨面板跳转定位至指定段落并短暂高亮（如有批注则同时弹出浮层查看）
  React.useEffect(() => {
    if (!revealRequest) return;
    if (revealRequest.filePath !== filePath) return;
    if (revealRequest.workspaceRoot && workspaceRoot && revealRequest.workspaceRoot !== workspaceRoot) {
      return;
    }

    const blocks = blockDoc.topBlocks;
    let targetBlock = revealRequest.startBlock;
    let matchedExplicitly = false;
    if (revealRequest.blockTextHash) {
      const byHash = blocks.find((b) => b.textHash === revealRequest.blockTextHash);
      if (byHash) {
        targetBlock = byHash.blockIndex;
        matchedExplicitly = true;
      }
    }
    // BUG 0176：已发送的历史审阅消息不携带 blockTextHash；当文档段落发生增删偏移时，优先按 quoteText 子串兜底寻路。
    if (!matchedExplicitly && revealRequest.quoteText && blocks.length > 0) {
      const normalizedQuote = revealRequest.quoteText.replace(/\s+/g, ' ').trim();
      if (normalizedQuote.length >= 4) {
        const needle = normalizedQuote.slice(0, 64);
        const matchesBlock = (blockIndex: number): boolean => {
          const meta = blocks[blockIndex - 1];
          const rawBlock = blockDoc.blocks[blockIndex - 1];
          const previewNorm = (meta?.previewText ?? '').replace(/\s+/g, ' ').trim();
          const rawNorm = (rawBlock?.raw ?? '').replace(/\s+/g, ' ').trim();
          return (
            (previewNorm.length > 0 && (previewNorm.includes(needle) || needle.includes(previewNorm))) ||
            (rawNorm.length > 0 && rawNorm.includes(needle))
          );
        };
        const clampedInitial = Math.max(1, Math.min(blocks.length, targetBlock));
        if (!matchesBlock(clampedInitial)) {
          const matchedMeta = blocks.find((b) => matchesBlock(b.blockIndex));
          if (matchedMeta) {
            targetBlock = matchedMeta.blockIndex;
          }
        }
      }
    }
    if (blocks.length > 0) {
      targetBlock = Math.max(1, Math.min(blocks.length, targetBlock));
    }

    setHighlightedBlock(targetBlock);
    if (matchedComments.byBlockIndex.get(targetBlock)?.length) {
      setOpenCommentsBlock(targetBlock);
    }
    const el = stageRef.current?.querySelector<HTMLElement>(
      `[data-slot="markdown-block-item"][data-block-index="${targetBlock}"]`,
    );
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    onRevealHandled?.(revealRequest.nonce);

    const timer = window.setTimeout(() => {
      setHighlightedBlock((prev) => (prev === targetBlock ? null : prev));
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [blockDoc.blocks, blockDoc.topBlocks, filePath, matchedComments.byBlockIndex, onRevealHandled, revealRequest, workspaceRoot]);

  // 计算当前正在编辑块（或列表单项）提交后的最新整篇文档文本
  const buildCommittedMarkdown = React.useCallback((): string | null => {
    const idx = editingBlockRef.current;
    if (idx === null) return null;
    const currentDoc = blockDocRef.current;
    const currentBlock = currentDoc.blocks[idx - 1];
    const itemIdx = editingListItemRef.current;
    const nextBlockRaw =
      currentBlock?.kind === 'list' && itemIdx !== null
        ? replaceListItemInRaw(currentBlock.raw, itemIdx, editingRawRef.current)
        : editingRawRef.current;
    return replaceBlockRawInDoc(currentDoc, idx, nextBlockRaw);
  }, []);

  // 提交当前正在编辑的块改动（严守：内容未变化绝不调用 onChange）
  const commitEditingBlock = React.useCallback(
    (exitEdit: boolean) => {
      const nextMarkdown = buildCommittedMarkdown();
      if (nextMarkdown !== null && nextMarkdown !== valueRef.current) {
        valueRef.current = nextMarkdown;
        onChangeRef.current(nextMarkdown);
      }
      if (exitEdit) {
        setEditingBlockIndex(null);
        setEditingListItemIndex(null);
        setEditingRaw('');
      }
    },
    [buildCommittedMarkdown],
  );

  const enterBlockEdit = React.useCallback(
    (block: MarkdownBlockSlice, listItemIndex: number | null = null) => {
      const isSameBlock = editingBlockRef.current === block.blockIndex;
      const isSameTarget = isSameBlock && editingListItemRef.current === listItemIndex;
      if (isSameTarget) return;

      let latestBlock = block;
      let targetItemIndex = listItemIndex;
      if (editingBlockRef.current !== null) {
        const prevBlockIdx = editingBlockRef.current;
        const prevItemIdx = editingListItemRef.current;
        const prevWasCleared = editingRawRef.current.trim().length === 0;
        const committed = buildCommittedMarkdown();
        if (committed !== null && committed !== valueRef.current) {
          valueRef.current = committed;
          onChangeRef.current(committed);
          const reparsed = parseMarkdownToBlocks(committed);
          blockDocRef.current = reparsed;
          latestBlock = reparsed.blocks[block.blockIndex - 1] ?? block;
          if (
            prevBlockIdx === block.blockIndex &&
            prevWasCleared &&
            prevItemIdx !== null &&
            targetItemIndex !== null &&
            prevItemIdx < targetItemIndex
          ) {
            targetItemIndex = Math.max(0, targetItemIndex - 1);
          }
        }
      }

      setSelectionBadge(null);
      setOpenCommentsBlock(null);
      setEditingBlockIndex(latestBlock.blockIndex);

      if (latestBlock.kind === 'list' && targetItemIndex !== null) {
        const items = splitListBlockIntoTopItems(latestBlock.raw);
        if (items.length >= 2 && targetItemIndex >= 0 && targetItemIndex < items.length) {
          setEditingListItemIndex(targetItemIndex);
          setEditingRaw(items[targetItemIndex]!.raw);
          return;
        }
      }

      setEditingListItemIndex(null);
      setEditingRaw(latestBlock.raw);
    },
    [buildCommittedMarkdown],
  );

  const handleInsertBlockAfter = React.useCallback(
    (afterBlockIndex: number) => {
      let baseDoc = blockDocRef.current;
      if (editingBlockRef.current !== null) {
        const committed = buildCommittedMarkdown();
        if (committed !== null && committed !== valueRef.current) {
          valueRef.current = committed;
          onChangeRef.current(committed);
          baseDoc = parseMarkdownToBlocks(committed);
        }
      }
      const defaultParagraph = t('markdownEditor.newParagraph');
      const { markdown, insertedBlockIndex } = insertBlockAfterInDoc(
        baseDoc,
        afterBlockIndex,
        defaultParagraph,
      );
      valueRef.current = markdown;
      onChangeRef.current(markdown);
      setEditingBlockIndex(insertedBlockIndex);
      setEditingListItemIndex(null);
      setEditingRaw(defaultParagraph);
    },
    [buildCommittedMarkdown, t],
  );

  const handleFrontmatterChange = React.useCallback((nextFm: ParsedEditorFrontmatter) => {
    const nextMarkdown = assembleMarkdownFromBlocks({
      ...blockDocRef.current,
      frontmatter: nextFm,
    });
    if (nextMarkdown !== valueRef.current) {
      valueRef.current = nextMarkdown;
      onChangeRef.current(nextMarkdown);
    }
  }, []);

  const resolveBlockIndexAtClientY = React.useCallback((clientY: number): number | null => {
    const stage = stageRef.current;
    if (!stage) return null;
    const nodes = stage.querySelectorAll<HTMLElement>('[data-slot="markdown-block-item"]');
    if (nodes.length === 0) return null;
    let bestIdx: number | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const node of nodes) {
      const idx = Number.parseInt(node.dataset.blockIndex ?? '', 10);
      if (!Number.isFinite(idx)) continue;
      const rect = node.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) {
        return idx;
      }
      const dist = clientY < rect.top ? rect.top - clientY : clientY - rect.bottom;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    }
    return bestIdx;
  }, []);

  const { isHovered: isLabelDropHovered, hoverPoint: labelDropHoverPoint } = useLabelDropZone({
    id: `editor-drop-zone-md-${dropZoneId}`,
    kind: 'editor',
    priority: 20,
    elementRef: stageRef,
    accepts: isFileOrFolderDragPayload,
    onDrop: (payload, point) => {
      const insertText = resolveEditorDropText({
        payload,
        targetFilePath: filePath,
        targetWorkspaceRoot: workspaceRoot,
        sourceMarkdownContent: lookupCachedMarkdownContentForDrop(payload),
        asMarkdown: true,
      });
      if (!insertText) return false;

      // 分支 A：正在块源码编辑态，直接在当前 textarea 光标位置插入并即时同步文档
      const activeEditIdx = editingBlockRef.current;
      if (activeEditIdx !== null) {
        const textarea = textareaRef.current;
        const curRaw = editingRawRef.current;
        const selStart = textarea ? textarea.selectionStart : curRaw.length;
        const selEnd = textarea ? textarea.selectionEnd : curRaw.length;
        const nextRaw = `${curRaw.slice(0, selStart)}${insertText}${curRaw.slice(selEnd)}`;
        editingRawRef.current = nextRaw;
        setEditingRaw(nextRaw);

        const currentDoc = blockDocRef.current;
        const currentBlock = currentDoc.blocks[activeEditIdx - 1];
        const itemIdx = editingListItemRef.current;
        const nextBlockRaw =
          currentBlock?.kind === 'list' && itemIdx !== null
            ? replaceListItemInRaw(currentBlock.raw, itemIdx, nextRaw)
            : nextRaw;
        const nextMarkdown = replaceBlockRawInDoc(currentDoc, activeEditIdx, nextBlockRaw);
        if (nextMarkdown !== valueRef.current) {
          valueRef.current = nextMarkdown;
          onChangeRef.current(nextMarkdown);
        }
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          const caret = selStart + insertText.length;
          el.setSelectionRange(caret, caret);
        });
        return true;
      }

      // 分支 B：富渲染态投放，依据落点命中块进行智能块内追加或独立块插入
      const currentDoc = blockDocRef.current;
      if (currentDoc.blocks.length === 0) {
        const { markdown } = insertBlockAfterInDoc(currentDoc, 0, insertText);
        valueRef.current = markdown;
        onChangeRef.current(markdown);
        return true;
      }

      const targetIdx =
        resolveBlockIndexAtClientY(point.y) ??
        currentDoc.blocks[currentDoc.blocks.length - 1]!.blockIndex;
      const targetBlock = currentDoc.blocks[targetIdx - 1];
      const isStandaloneBlockInsert =
        insertText.startsWith('![') ||
        insertText.includes('\n') ||
        !targetBlock ||
        (targetBlock.kind !== 'paragraph' && targetBlock.kind !== 'blockquote');

      if (isStandaloneBlockInsert) {
        const { markdown } = insertBlockAfterInDoc(currentDoc, targetIdx, insertText);
        valueRef.current = markdown;
        onChangeRef.current(markdown);
        return true;
      }

      const separator = targetBlock.raw.endsWith(' ') || targetBlock.raw.endsWith('\n') ? '' : ' ';
      const nextMarkdown = replaceBlockRawInDoc(
        currentDoc,
        targetIdx,
        `${targetBlock.raw}${separator}${insertText}`,
      );
      valueRef.current = nextMarkdown;
      onChangeRef.current(nextMarkdown);
      return true;
    },
  });

  const dropHoveredBlockIndex = React.useMemo(() => {
    if (!isLabelDropHovered || !labelDropHoverPoint) return null;
    return resolveBlockIndexAtClientY(labelDropHoverPoint.y);
  }, [isLabelDropHovered, labelDropHoverPoint, resolveBlockIndexAtClientY]);

  const handleRequestGutterComment = React.useCallback(
    (blockIndex: number, shiftKey: boolean) => {
      const startIdx = shiftKey && anchorBlock !== null ? Math.min(anchorBlock, blockIndex) : blockIndex;
      const endIdx = shiftKey && anchorBlock !== null ? Math.max(anchorBlock, blockIndex) : blockIndex;
      setAnchorBlock(blockIndex);
      setSelectionBadge(null);
      setOpenCommentsBlock(null);
      const startMeta = blockDocRef.current.topBlocks[startIdx - 1];
      const endMeta = blockDocRef.current.topBlocks[endIdx - 1] ?? startMeta;
      setDraftTarget({
        startBlock: startIdx,
        endBlock: endIdx,
        approxStartLine: startMeta?.approxStartLine ?? 0,
        approxEndLine: endMeta?.approxEndLine ?? startMeta?.approxEndLine ?? 0,
        blockTextHash: endMeta?.textHash ?? '',
      });
    },
    [anchorBlock],
  );

  const handleFocusBlockComment = React.useCallback((blockIndex: number) => {
    setDraftTarget(null);
    setSelectionBadge(null);
    setHighlightedBlock(blockIndex);
    setOpenCommentsBlock((prev) => (prev === blockIndex ? null : blockIndex));
    const el = stageRef.current?.querySelector<HTMLElement>(
      `[data-slot="markdown-block-item"][data-block-index="${blockIndex}"]`,
    );
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      setHighlightedBlock((prev) => (prev === blockIndex ? null : prev));
    }, 1500);
  }, []);

  const handleStageMouseUp = React.useCallback(() => {
    if (editingBlockRef.current !== null || typeof window === 'undefined') return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      setSelectionBadge(null);
      return;
    }
    const text = sel.toString().trim();
    if (!text) {
      setSelectionBadge(null);
      return;
    }
    const stage = stageRef.current;
    if (!stage || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);
    if (!stage.contains(range.commonAncestorContainer)) {
      setSelectionBadge(null);
      return;
    }

    const resolveBlockIndex = (node: Node | null): number | null => {
      const el = node instanceof HTMLElement ? node : node?.parentElement ?? null;
      const blockEl = el?.closest<HTMLElement>('[data-slot="markdown-block-item"]');
      if (!blockEl) return null;
      const idx = Number(blockEl.dataset.blockIndex);
      return Number.isFinite(idx) && idx > 0 ? idx : null;
    };

    const startBlock = resolveBlockIndex(range.startContainer);
    const endBlock = resolveBlockIndex(range.endContainer) ?? startBlock;
    if (startBlock === null || endBlock === null) {
      setSelectionBadge(null);
      return;
    }

    const rect = range.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    setSelectionBadge({
      top: Math.max(4, rect.top - stageRect.top - 34),
      left: Math.max(8, Math.min(stageRect.width - 96, rect.left - stageRect.left)),
      startBlock: Math.min(startBlock, endBlock),
      endBlock: Math.max(startBlock, endBlock),
      selectedText: text.slice(0, 240),
    });
  }, []);

  const handleRequestSelectionComment = React.useCallback(() => {
    if (!selectionBadge) return;
    const startMeta = blockDocRef.current.topBlocks[selectionBadge.startBlock - 1];
    const endMeta = blockDocRef.current.topBlocks[selectionBadge.endBlock - 1] ?? startMeta;
    setOpenCommentsBlock(null);
    setDraftTarget({
      startBlock: selectionBadge.startBlock,
      endBlock: selectionBadge.endBlock,
      approxStartLine: startMeta?.approxStartLine ?? 0,
      approxEndLine: endMeta?.approxEndLine ?? startMeta?.approxEndLine ?? 0,
      blockTextHash: endMeta?.textHash ?? '',
      quoteText: selectionBadge.selectedText,
    });
    setSelectionBadge(null);
    window.getSelection()?.removeAllRanges();
  }, [selectionBadge]);

  const resolveBlockAnchorTop = React.useCallback((blockIndex: number): number => {
    const stage = stageRef.current;
    if (!stage) return 8;
    const blockEl = stage.querySelector<HTMLElement>(
      `[data-slot="markdown-block-item"][data-block-index="${blockIndex}"]`,
    );
    if (!blockEl) return 8;
    const stageRect = stage.getBoundingClientRect();
    const blockRect = blockEl.getBoundingClientRect();
    return Math.max(4, blockRect.top - stageRect.top);
  }, []);

  const openBlockComments =
    openCommentsBlock !== null ? matchedComments.byBlockIndex.get(openCommentsBlock) ?? [] : [];

  const highlightedEditTokens = React.useMemo(
    () => (editingBlockIndex !== null ? buildHighlightedEditorTokens(editingRaw) : []),
    [editingBlockIndex, editingRaw],
  );

  return (
    <div
      data-slot="markdown-wysiwyg-editor"
      className={cn('verdor-markdown-editor relative flex flex-col', className)}
    >
      {/* 顶部 YAML Frontmatter 独立卡片（全宽对齐正文画布，无左侧数字轨道缩进） */}
      {blockDoc.frontmatter ? (
        <FrontmatterEditorCard
          frontmatter={blockDoc.frontmatter}
          onChange={handleFrontmatterChange}
        />
      ) : null}

      {/* 主编辑舞台：全宽 Gutenberg/Typora 块画布 + 锚定浮层（遵循 .verdor-markdown 原始渲染 CSS） */}
      <div
        ref={stageRef}
        data-drop-hovered={isLabelDropHovered ? 'true' : undefined}
        onMouseUp={handleStageMouseUp}
        onMouseLeave={() => setHoveredBlock(null)}
        className={cn(
          'relative rounded-lg',
          isLabelDropHovered && 'ring-1 ring-inset ring-emphasis/45',
        )}
      >
        {/* 划选文本浮层评论触发胶囊（独立浮层，零挤压正文流） */}
        {!disableReviewComments && selectionBadge ? (
          <div
            data-slot="markdown-selection-comment-pill"
            style={{ top: `${selectionBadge.top}px`, left: `${selectionBadge.left}px` }}
            className="popover-glass pointer-events-auto absolute z-[var(--z-popover)] rounded-lg border border-[var(--verdor-lapis)]/45 bg-popover px-1 py-0.5 shadow-[var(--shadow-popover)] select-none"
          >
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleRequestSelectionComment}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:bg-accent"
            >
              <MessageSquarePlus className="size-3.5" strokeWidth={1.75} />
              <span>{t('markdownEditor.comment')}</span>
            </button>
          </div>
        ) : null}

        {/* 锚定浮层：段落/划选批注草稿框（绝对定位，绝不挤压正文） */}
        {!disableReviewComments && draftTarget ? (
          <div
            data-slot="markdown-review-floating-anchor"
            style={{ top: `${resolveBlockAnchorTop(draftTarget.startBlock)}px` }}
            className="pointer-events-auto absolute right-2 z-[var(--z-popover)] w-full max-w-[380px]"
          >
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

        {/* 锚定浮层：块级已有待发批注查看卡片（绝对定位，绝不挤压正文） */}
        {openCommentsBlock !== null && openBlockComments.length > 0 ? (
          <div
            data-slot="markdown-block-comments-popover"
            data-block-index={openCommentsBlock}
            style={{ top: `${resolveBlockAnchorTop(openCommentsBlock)}px` }}
            onClick={(e) => e.stopPropagation()}
            className="popover-glass pointer-events-auto absolute right-2 z-[var(--z-popover)] w-full max-w-[360px] rounded-xl border border-[var(--verdor-lapis)]/40 bg-popover p-2.5 text-xs text-foreground shadow-[var(--shadow-popover)] select-none"
          >
            <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/60 pb-1.5">
              <div className="flex items-center gap-1.5">
                <MessageSquareQuote className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                <span className="font-semibold text-foreground">{t('markdownEditor.reviewComments')}</span>
                <StatusMicroBadge tone="lapis" className="font-mono tabular">
                  §{openCommentsBlock}
                </StatusMicroBadge>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleRequestGutterComment(openCommentsBlock, false)}
                  className="inline-flex h-5 items-center gap-0.5 rounded px-1.5 text-[11px] text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:bg-accent"
                >
                  <Plus className="size-3" strokeWidth={1.75} />
                  <span>{t('markdownEditor.addMore')}</span>
                </button>
                <button
                  type="button"
                  aria-label={t('markdownEditor.collapseCommentsAria')}
                  onClick={() => setOpenCommentsBlock(null)}
                  className="inline-flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>

            <div className="max-h-[260px] space-y-2 overflow-y-auto">
              {openBlockComments.map((item) => {
                const start = item.startBlock ?? openCommentsBlock;
                const end = item.endBlock ?? start;
                const rangeLabel = start === end ? `§${start}` : `§${start}–§${end}`;
                const isEditing = editingCommentId === item.id;
                return (
                  <div
                    key={item.id}
                    data-slot="markdown-inline-comment-card"
                    className="rounded-lg border border-border/75 bg-card/85 px-2.5 py-2"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <StatusMicroBadge tone="lapis" className="font-mono tabular">
                          {rangeLabel}
                        </StatusMicroBadge>
                        <StatusMicroBadge tone="primary">{t('markdownEditor.pendingSend')}</StatusMicroBadge>
                      </div>
                      {!isEditing ? (
                        <div className="flex items-center gap-1">
                          {onUpdateComment ? (
                            <button
                              type="button"
                              data-slot="review-comment-edit-btn"
                              aria-label={t('markdownEditor.editCommentAria')}
                              onClick={() => setEditingCommentId(item.id)}
                              className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                            >
                              {t('markdownEditor.edit')}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            aria-label={t('markdownEditor.deleteCommentAria')}
                            onClick={() => onRemoveComment(item.id)}
                            className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive"
                          >
                            {t('markdownEditor.remove')}
                          </button>
                        </div>
                      ) : null}
                    </div>
                    {item.quoteText?.trim() ? (
                      <div className="mb-1 truncate text-[11px] text-muted-foreground">
                        「{item.quoteText.trim().replace(/\s+/g, ' ')}」
                      </div>
                    ) : null}
                    {isEditing && onUpdateComment ? (
                      <InlineReviewCommentEditor
                        initialValue={item.comment}
                        compact
                        onSave={(nextText) => {
                          onUpdateComment(item.id, nextText);
                          setEditingCommentId(null);
                        }}
                        onCancel={() => setEditingCommentId(null)}
                        onRemove={() => {
                          onRemoveComment(item.id);
                          setEditingCommentId(null);
                        }}
                      />
                    ) : (
                      <p
                        title={onUpdateComment ? t('markdownEditor.clickToEditComment') : undefined}
                        onClick={() => {
                          if (onUpdateComment && shouldEnterInlineEditOnBodyClick()) {
                            setEditingCommentId(item.id);
                          }
                        }}
                        className={cn(
                          'select-text whitespace-pre-wrap break-words text-[12px] leading-relaxed text-foreground/90',
                          onUpdateComment && 'cursor-text',
                        )}
                      >
                        {item.comment}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        <div
          data-slot="markdown-block-canvas"
          className="verdor-markdown min-w-0"
          data-md-profile="file-reader"
          data-md-scale={scale}
        >
          {blockDoc.blocks.length === 0 ? (
            <div
              data-slot="markdown-empty-canvas"
              className="flex min-h-[160px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border/80 bg-muted/20 p-6 text-center select-none"
            >
              <p className="text-xs text-muted-foreground">{t('markdownEditor.emptyDocument')}</p>
              <button
                type="button"
                onClick={() => handleInsertBlockAfter(0)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
              >
                <Plus className="size-3.5" strokeWidth={1.75} />
                <span>{t('markdownEditor.startWriting')}</span>
              </button>
            </div>
          ) : (
            blockDoc.blocks.map((block) => {
              const isEditing = editingBlockIndex === block.blockIndex;
              const isHovered = hoveredBlock === block.blockIndex;
              const isHighlighted = highlightedBlock === block.blockIndex;
              const blockCommentCount = commentCountByBlock.get(block.blockIndex) ?? 0;
              const liveVisual = isEditing
                ? detectEditingBlockVisualMeta(editingRaw, block.kind)
                : { kind: block.kind, headingLevel: block.headingLevel, listStyle: undefined };
              const activeListItems: readonly MarkdownListItemSlice[] =
                isEditing && block.kind === 'list' && editingListItemIndex !== null
                  ? splitListBlockIntoTopItems(block.raw)
                  : [];
              const isEditingSingleListItem =
                isEditing &&
                block.kind === 'list' &&
                editingListItemIndex !== null &&
                activeListItems.length >= 2 &&
                editingListItemIndex >= 0 &&
                editingListItemIndex < activeListItems.length;
              const beforeListItems = isEditingSingleListItem
                ? activeListItems.slice(0, editingListItemIndex!)
                : [];
              const afterListItems = isEditingSingleListItem
                ? activeListItems.slice(editingListItemIndex! + 1)
                : [];
              // 仅重名标题（带 -2/-3 后缀）把去重 id 挂在块外层，避免与内部 h1~h4 默认 id 冲突
              const duplicateHeadingId =
                block.headingId && /-\d+$/.test(block.headingId) ? block.headingId : undefined;

              const renderEditSurfaceBlock = () => (
                <div
                  className={cn('relative', isEditingSingleListItem && 'verdor-md-list-item-editing')}
                  data-slot={isEditingSingleListItem ? 'markdown-list-item-editor' : undefined}
                  data-list-item-index={isEditingSingleListItem ? String(editingListItemIndex) : undefined}
                >
                  {/* Gutenberg 风格块级锚定悬浮工具栏（零挤压正文） */}
                  <div
                    data-slot="markdown-block-toolbar"
                    className="popover-glass absolute -top-9 right-0 z-[var(--z-popover)] flex items-center gap-1 rounded-lg border border-border bg-popover px-1.5 py-1 font-sans text-[11px] font-normal leading-normal tracking-normal text-foreground shadow-[var(--shadow-popover)] select-none"
                  >
                    <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-muted-foreground">
                      {BLOCK_KIND_LABELS[liveVisual.kind]}
                    </span>
                    <span className="mx-0.5 h-3 w-px bg-border" aria-hidden="true" />
                    {!disableReviewComments ? (
                      <button
                        type="button"
                        title={t('markdownEditor.commentCurrentParagraphTitle')}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleRequestGutterComment(block.blockIndex, false)}
                        className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                      >
                        <MessageSquarePlus className="size-3" strokeWidth={1.75} />
                        <span>{t('markdownEditor.comment')}</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      title={t('markdownEditor.insertParagraphBelowTitle')}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleInsertBlockAfter(block.blockIndex)}
                      className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                    >
                      <Plus className="size-3" strokeWidth={1.75} />
                      <span>{t('markdownEditor.insert')}</span>
                    </button>
                    <button
                      type="button"
                      title={t('markdownEditor.donePreviewTitle')}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => commitEditingBlock(true)}
                      className="inline-flex h-5 items-center gap-1 rounded bg-emphasis/12 px-1.5 font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/20"
                    >
                      <Check className="size-3" strokeWidth={2} />
                      <span>{t('markdownEditor.done')}</span>
                    </button>
                  </div>

                  {/* 双层同尺编辑面：完整继承渲染器 CSS 标题/正文/列表/引用尺度与语义着色，零缩放与零光标偏移 */}
                  <div
                    data-slot="markdown-block-edit-surface"
                    data-edit-kind={liveVisual.kind}
                    data-heading-level={liveVisual.headingLevel ? String(liveVisual.headingLevel) : undefined}
                    data-list-style={liveVisual.listStyle}
                    className="verdor-md-edit-surface"
                  >
                    <div
                      aria-hidden="true"
                      data-slot="markdown-block-edit-backdrop"
                      className="verdor-md-edit-layer verdor-md-edit-backdrop"
                    >
                      {highlightedEditTokens.map((tok, tokenIdx) =>
                        tok.styles.length > 0 ? (
                          <span
                            key={tokenIdx}
                            className={tok.styles.map((s) => `verdor-md-edit-tok-${s}`).join(' ')}
                          >
                            {tok.text}
                          </span>
                        ) : (
                          <React.Fragment key={tokenIdx}>{tok.text}</React.Fragment>
                        ),
                      )}
                      {'\u200B'}
                    </div>

                    <textarea
                      ref={textareaRef}
                      data-slot="markdown-block-source-editor"
                      aria-label={t('markdownEditor.editBlockAria', {
                        index: block.blockIndex,
                        kind: BLOCK_KIND_LABELS[liveVisual.kind],
                      })}
                      value={editingRaw}
                      spellCheck={false}
                      rows={1}
                      onChange={(e) => {
                        setEditingRaw(e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                          e.preventDefault();
                          commitEditingBlock(false);
                          onSaveRef.current();
                          return;
                        }
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          commitEditingBlock(true);
                          return;
                        }
                        if (
                          e.key === 'ArrowUp' &&
                          !e.shiftKey &&
                          !e.altKey &&
                          !e.metaKey &&
                          !e.ctrlKey &&
                          e.currentTarget.selectionStart === 0 &&
                          e.currentTarget.selectionEnd === 0
                        ) {
                          if (isEditingSingleListItem && editingListItemIndex! > 0) {
                            e.preventDefault();
                            enterBlockEdit(block, editingListItemIndex! - 1);
                            return;
                          }
                          if (block.blockIndex > 1) {
                            e.preventDefault();
                            const prevBlock = blockDocRef.current.blocks[block.blockIndex - 2];
                            if (prevBlock) {
                              const prevListCount =
                                prevBlock.kind === 'list'
                                  ? splitListBlockIntoTopItems(prevBlock.raw).length
                                  : 0;
                              enterBlockEdit(
                                prevBlock,
                                prevListCount >= 2 ? prevListCount - 1 : null,
                              );
                            }
                            return;
                          }
                        }
                        if (
                          e.key === 'ArrowDown' &&
                          !e.shiftKey &&
                          !e.altKey &&
                          !e.metaKey &&
                          !e.ctrlKey &&
                          e.currentTarget.selectionStart === e.currentTarget.value.length &&
                          e.currentTarget.selectionEnd === e.currentTarget.value.length
                        ) {
                          if (
                            isEditingSingleListItem &&
                            editingListItemIndex! < activeListItems.length - 1
                          ) {
                            e.preventDefault();
                            enterBlockEdit(block, editingListItemIndex! + 1);
                            return;
                          }
                          if (block.blockIndex < blockDocRef.current.blocks.length) {
                            e.preventDefault();
                            const nextBlock = blockDocRef.current.blocks[block.blockIndex];
                            if (nextBlock) {
                              const nextListCount =
                                nextBlock.kind === 'list'
                                  ? splitListBlockIntoTopItems(nextBlock.raw).length
                                  : 0;
                              enterBlockEdit(nextBlock, nextListCount >= 2 ? 0 : null);
                            }
                          }
                        }
                      }}
                      className="verdor-md-edit-layer verdor-md-edit-input"
                    />
                  </div>
                </div>
              );

              return (
                <div
                  key={`${block.blockIndex}-${block.kind}`}
                  id={duplicateHeadingId}
                  data-slot="markdown-block-item"
                  data-block-index={block.blockIndex}
                  data-block-kind={liveVisual.kind}
                  data-heading-level={liveVisual.headingLevel ? String(liveVisual.headingLevel) : undefined}
                  data-editing={isEditing ? 'true' : 'false'}
                  data-editing-list-item={isEditingSingleListItem ? 'true' : undefined}
                  data-drop-target={dropHoveredBlockIndex === block.blockIndex ? 'true' : undefined}
                  onMouseEnter={() => setHoveredBlock(block.blockIndex)}
                  onClick={(event) => {
                    if (isEditing) return;
                    const target = event.target as HTMLElement | null;
                    if (target?.closest(INTERACTIVE_CLICK_SELECTOR)) return;
                    const selected = typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : '';
                    if (selected) return;
                    const clickedItemIdx =
                      block.kind === 'list'
                        ? resolveClickedTopListItemIndex(target, event.currentTarget)
                        : null;
                    enterBlockEdit(block, clickedItemIdx);
                  }}
                  className={cn(
                    'verdor-md-block-shell group relative rounded-lg transition-colors duration-150 ease-out',
                    isHighlighted && 'verdor-md-block-highlight',
                    dropHoveredBlockIndex === block.blockIndex &&
                      'bg-emphasis/8 ring-1 ring-emphasis/45',
                    isEditingSingleListItem
                      ? 'bg-transparent'
                      : isEditing
                        ? 'bg-muted/28 ring-1 ring-emphasis/22'
                        : isHovered
                          ? 'bg-muted/22'
                          : 'bg-transparent',
                  )}
                >
                  {isEditing ? (
                    <div
                      className="relative"
                      onBlur={(event) => {
                        const nextFocus = event.relatedTarget as Node | null;
                        if (nextFocus && event.currentTarget.contains(nextFocus)) return;
                        commitEditingBlock(true);
                      }}
                    >
                      {isEditingSingleListItem ? (
                        <div data-slot="markdown-list-partial-edit" className="relative">
                          {beforeListItems.length > 0 ? (
                            <div
                              data-slot="markdown-list-sibling-before"
                              className="verdor-md-list-sibling-chunk"
                              onMouseDown={(e) => {
                                const target = e.target as HTMLElement | null;
                                if (!target?.closest(INTERACTIVE_CLICK_SELECTOR)) {
                                  e.preventDefault();
                                }
                              }}
                              onClick={(e) => {
                                const target = e.target as HTMLElement | null;
                                if (target?.closest(INTERACTIVE_CLICK_SELECTOR)) return;
                                const relIdx = resolveClickedTopListItemIndex(target, e.currentTarget);
                                if (relIdx !== null) {
                                  enterBlockEdit(block, relIdx);
                                }
                              }}
                            >
                              <VerdorMarkdown
                                content={buildListSlicePreviewMarkdown(beforeListItems)}
                                profile="file-reader"
                                workspaceRoot={workspaceRoot}
                                baseDir={baseDir}
                                scaleOverride={scale}
                                className="verdor-md-block-render"
                              />
                            </div>
                          ) : null}

                          {renderEditSurfaceBlock()}

                          {afterListItems.length > 0 ? (
                            <div
                              data-slot="markdown-list-sibling-after"
                              className="verdor-md-list-sibling-chunk"
                              onMouseDown={(e) => {
                                const target = e.target as HTMLElement | null;
                                if (!target?.closest(INTERACTIVE_CLICK_SELECTOR)) {
                                  e.preventDefault();
                                }
                              }}
                              onClick={(e) => {
                                const target = e.target as HTMLElement | null;
                                if (target?.closest(INTERACTIVE_CLICK_SELECTOR)) return;
                                const relIdx = resolveClickedTopListItemIndex(target, e.currentTarget);
                                if (relIdx !== null) {
                                  enterBlockEdit(block, editingListItemIndex! + 1 + relIdx);
                                }
                              }}
                            >
                              <VerdorMarkdown
                                content={buildListSlicePreviewMarkdown(afterListItems)}
                                profile="file-reader"
                                workspaceRoot={workspaceRoot}
                                baseDir={baseDir}
                                scaleOverride={scale}
                                className="verdor-md-block-render"
                              />
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        renderEditSurfaceBlock()
                      )}
                    </div>
                  ) : (
                    <div className="relative">
                      {/* 块右上角轻量悬浮操作胶囊（独立绝对定位，零挤压正文高度） */}
                      <div className="pointer-events-none absolute top-0.5 right-0.5 z-[var(--z-sticky)] flex items-center gap-1 select-none">
                        {blockCommentCount > 0 ? (
                          <button
                            type="button"
                            data-slot="markdown-block-comment-pill"
                            title={t('markdownEditor.viewBlockCommentsTitle', {
                              index: block.blockIndex,
                              count: blockCommentCount,
                            })}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleFocusBlockComment(block.blockIndex);
                            }}
                            className="pointer-events-auto inline-flex h-5 items-center gap-1 rounded-full border border-[var(--verdor-lapis)]/35 bg-popover/95 px-1.5 font-mono text-[10.5px] font-medium text-[var(--verdor-lapis)] shadow-[var(--shadow-subtle)] tx-fast cursor-pointer hover:bg-accent"
                          >
                            <MessageSquareQuote className="size-3" strokeWidth={1.75} />
                            <span className="tabular">{blockCommentCount}</span>
                          </button>
                        ) : null}

                        {!disableReviewComments ? (
                          <button
                            type="button"
                            data-slot="markdown-block-add-comment"
                            aria-label={t('markdownEditor.addBlockCommentAria', {
                              index: block.blockIndex,
                            })}
                            title={t('markdownEditor.addBlockCommentTitle')}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRequestGutterComment(block.blockIndex, e.shiftKey);
                            }}
                            className={cn(
                              'pointer-events-auto inline-flex size-5 items-center justify-center rounded-md border border-border/80 bg-popover/95 text-[var(--verdor-lapis)] shadow-[var(--shadow-subtle)] transition-opacity duration-120 ease-out cursor-pointer hover:bg-accent',
                              isHovered ? 'opacity-100' : 'opacity-0 pointer-events-none',
                            )}
                          >
                            <MessageSquarePlus className="size-3" strokeWidth={1.75} />
                          </button>
                        ) : null}

                        <button
                          type="button"
                          data-slot="markdown-block-edit-trigger"
                          aria-label={t('markdownEditor.editBlockShortAria', {
                            index: block.blockIndex,
                          })}
                          title={t('markdownEditor.clickEditBlockTitle', {
                            index: block.blockIndex,
                            kind: BLOCK_KIND_LABELS[block.kind],
                          })}
                          onClick={(e) => {
                            e.stopPropagation();
                            enterBlockEdit(block);
                          }}
                          className={cn(
                            'pointer-events-auto inline-flex h-5 items-center gap-0.5 rounded-md border border-border/80 bg-popover/95 px-1.5 text-[10.5px] text-muted-foreground shadow-[var(--shadow-subtle)] transition-opacity duration-120 ease-out cursor-pointer hover:bg-accent hover:text-foreground',
                            isHovered ? 'opacity-100' : 'opacity-0 pointer-events-none',
                          )}
                        >
                          <PencilLine className="size-3" strokeWidth={1.75} />
                          <span>{BLOCK_KIND_LABELS[block.kind]}</span>
                        </button>
                      </div>

                      {/* 100% 复用统一渲染引擎 <VerdorMarkdown profile="file-reader" /> */}
                      <VerdorMarkdown
                        content={block.raw}
                        profile="file-reader"
                        workspaceRoot={workspaceRoot}
                        baseDir={baseDir}
                        scaleOverride={scale}
                        className="verdor-md-block-render"
                      />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

/** 默认导出的 Markdown 所见即所得编辑器组件（等价于 {@link MarkdownWysiwygEditor}）。 */
export default MarkdownWysiwygEditor;
