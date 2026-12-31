/**
 * `[Renderer]` `diff_viewer` 原语的行内审阅评论卡片、行下批注编辑器与底部毛玻璃 `Pending Review` 汇总坞。
 *
 * @remarks
 * 承接 `design/0009`、`design/0078` 与 `spec/0007` / `spec/0008`：
 * - 行内评论正文采用 `<VerdorMarkdown profile="plugin-sdui" />` 流式呈现并显式开放 `select-text`；
 * - 待发批注本地暂存于 `pendingReviews`，底部悬浮汇总条采用语义毛玻璃层级（`z-[var(--z-local-float)]`），
 *   支持一键汇总引用至对话输入舱（`compose_quote`）或提交至插件审阅动作（`reviewSubmitActionId`）。
 */

import * as React from 'react';
import {
  CheckCircle2,
  ChevronDown,
  FileWarning,
  MessageSquare,
  MessageSquareQuote,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { VerdorMarkdown } from '@/components/markdown';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  formatLocalizedDateTimeString,
  formatLocalizedDateTimeTooltip,
} from '@/lib/formatIntl';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import { useSduiHostContext, type SduiActionHandler } from './context';
import { SduiUserAvatar } from './SduiUserAvatar';

// ==============================
// 导出差异审阅数据结构契约
// ==============================

/** 差异行所属侧别（对齐 CM6 差异视图与 GitHub Review API `RIGHT`/`LEFT`）。 */
export type SduiDiffLineSide = 'additions' | 'deletions';

/**
 * 远端或已持久化在单文件某行上的审阅评论条目。
 */
export interface SduiDiffCommentItem {
  /** 评论唯一标识。 */
  readonly id: string;
  /** 关联的 1-based 目标行号（多行时为结束行）。 */
  readonly line: number;
  /** 可选多行评论起始行号。 */
  readonly startLine?: number;
  /** 行所属侧别（缺省按 `'additions'`）。 */
  readonly side?: SduiDiffLineSide;
  /** 可选多行评论起始行侧别（跨增删侧选区时保存 `LEFT` / `RIGHT` 起点侧）。 */
  readonly startSide?: SduiDiffLineSide;
  /** 评论作者显示名或登录名。 */
  readonly author: string;
  /** 可选评论作者头像 URL 或安全 `data:image/*`。 */
  readonly authorAvatar?: string;
  /** 可选展示时间戳文本。 */
  readonly createdAt?: string;
  /** Markdown 格式评论正文。 */
  readonly body: string;
}

/**
 * `diff_viewer` 原语单文件差异描述结构。
 */
export interface SduiDiffFileEntry {
  /** 文件相对路径。 */
  readonly path: string;
  /** 重命名变更前的旧路径。 */
  readonly previousPath?: string;
  /** Git 变更状态码（`'A'` / `'M'` / `'D'` / `'R'` 等）。 */
  readonly status?: string;
  /** 新增行数。 */
  readonly additions?: number;
  /** 删除行数。 */
  readonly deletions?: number;
  /** 内联 Unified Diff 补丁文本；大补丁可留空并通过 `patchDataKey` 按需拉取。 */
  readonly unifiedDiff?: string;
  /** 按需拉取单文件补丁的 `QueryPluginData` 切片键。 */
  readonly patchDataKey?: string;
  /** 单文件差异超出默认自动展示阈值，延迟待人工点击后再主动加载。 */
  readonly deferredLargeDiff?: boolean;
  /** 可选原始补丁字节体积（供大文件占位提示展示）。 */
  readonly patchBytes?: number;
  /** 可选服务端单文件差异硬上限字节数（供截断提示动态展示）。 */
  readonly maxDiffBytes?: number;
  /** 是否因超过单文件硬上限被安全截断。 */
  readonly truncated?: boolean;
  /** 是否为二进制文件。 */
  readonly isBinary?: boolean;
  /** 已存在的行内审阅评论列表。 */
  readonly comments?: readonly SduiDiffCommentItem[];
}

/**
 * 用户在本地新建、待统一提交或引用至对话的单条行级审阅草稿。
 */
export interface SduiPendingReviewDraft {
  /** 本地草稿唯一 ID。 */
  readonly id: string;
  /** 所属文件相对路径。 */
  readonly path: string;
  /** 1-based 目标行号（多行选区时为结束行）。 */
  readonly line: number;
  /** 可选多行选区起始行号。 */
  readonly startLine?: number;
  /** 选区结束行所属侧别（`'additions'` 对应 GitHub `RIGHT`，`'deletions'` 对应 `LEFT`）。 */
  readonly side?: SduiDiffLineSide;
  /** 选区起始行所属侧别（跨增删侧多行批注时独立保留起点侧别）。 */
  readonly startSide?: SduiDiffLineSide;
  /** 批注正文内容。 */
  readonly body: string;
}

function formatLineRangeLabel(
  line: number,
  startLine?: number,
  side?: SduiDiffLineSide,
  startSide?: SduiDiffLineSide,
): string {
  const end = Math.max(1, Math.trunc(line || 1));
  if (!startLine || startLine <= 0) return `L${end}`;
  const cleanStart = Math.trunc(startLine);
  if (startSide && side && startSide !== side) {
    return `L${cleanStart}–L${end}`;
  }
  const start = Math.min(cleanStart, end);
  return start < end ? `L${start}–L${end}` : `L${end}`;
}

// ==============================
// 导出行内评论与草稿输入组件
// ==============================

/**
 * {@link SduiDiffLineThread} 行下审阅卡片与草稿输入属性。
 */
export interface SduiDiffLineThreadProps {
  /** 所属文件路径。 */
  readonly filePath: string;
  /** 目标行号（多行选区时为结束行）。 */
  readonly line: number;
  /** 可选多行选区起始行号。 */
  readonly startLine?: number;
  /** 所属差异侧别（`'additions'` 或 `'deletions'`）。 */
  readonly side?: SduiDiffLineSide;
  /** 可选多行选区起始行所属侧别。 */
  readonly startSide?: SduiDiffLineSide;
  /** 该行已有的远端评论集合。 */
  readonly comments: readonly SduiDiffCommentItem[];
  /** 该行已加入本地待发队列的草稿集合。 */
  readonly pendingDrafts: readonly SduiPendingReviewDraft[];
  /** 当前行是否展开新建批注输入框。 */
  readonly isComposing: boolean;
  /** 是否允许调整行号（从文件头发起批注时开放）。 */
  readonly editableLine?: boolean;
  /** 提交新草稿至本地 `pendingReviews` 队列。 */
  readonly onAddDraft: (
    line: number,
    body: string,
    meta?: {
      readonly startLine?: number;
      readonly side?: SduiDiffLineSide;
      readonly startSide?: SduiDiffLineSide;
    },
  ) => void;
  /** 移除单条本地草稿。 */
  readonly onRemoveDraft: (draftId: string) => void;
  /** 可选批量头像解析切片键。 */
  readonly avatarResolveDataKey?: string;
  /** 可选切片去重 `avatarMap` 字典。 */
  readonly inlineAvatarMap?: Readonly<Record<string, string>>;
  /** 关闭当前行新建输入框。 */
  readonly onCancelCompose: () => void;
}

/**
 * `[Renderer]` 渲染单行下方的审阅评论列表与轻量批注输入框。
 */
export const SduiDiffLineThread: React.FC<SduiDiffLineThreadProps> = ({
  filePath,
  line,
  startLine,
  side = 'additions',
  startSide,
  comments,
  pendingDrafts,
  isComposing,
  editableLine = false,
  avatarResolveDataKey,
  inlineAvatarMap,
  onAddDraft,
  onRemoveDraft,
  onCancelCompose,
}) => {
  const { t, i18n } = useAppTranslation('rightSide');
  const activeLocale = i18n.language;
  const { reportInlineEditing } = useSduiHostContext();
  const [draftBody, setDraftBody] = React.useState('');
  const [targetLine, setTargetLine] = React.useState<number>(line > 0 ? line : 1);
  const submitShortcut = isMacPlatform() ? '⌘↵' : 'Ctrl+↵';

  React.useEffect(() => {
    const dirty = draftBody.trim().length > 0;
    if (!dirty || !reportInlineEditing) return;
    reportInlineEditing(true);
    return () => {
      reportInlineEditing(false);
    };
  }, [draftBody, reportInlineEditing]);

  React.useEffect(() => {
    if (line > 0) setTargetLine(line);
  }, [line]);

  const submitDraft = () => {
    const clean = draftBody.trim();
    if (!clean) return;
    const resolvedEnd = Math.max(1, Math.trunc(targetLine || 1));
    const effectiveStartSide = editableLine ? side : (startSide ?? side);
    const resolvedStart =
      editableLine || !startLine || startLine <= 0
        ? resolvedEnd
        : effectiveStartSide === side
          ? Math.min(startLine, resolvedEnd)
          : Math.trunc(startLine);
    onAddDraft(resolvedEnd, clean, {
      startLine: resolvedStart,
      side,
      startSide: effectiveStartSide,
    });
    setDraftBody('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitDraft();
  };

  if (comments.length === 0 && pendingDrafts.length === 0 && !isComposing) {
    return null;
  }

  const composeRangeLabel = formatLineRangeLabel(
    targetLine,
    editableLine ? undefined : startLine,
    side,
    editableLine ? undefined : startSide,
  );

  return (
    <div
      data-slot="sdui-diff-line-thread"
      data-file-path={filePath}
      data-line={line}
      data-side={side}
      className="space-y-2 border-y border-border/60 bg-muted/25 px-3.5 py-2.5 font-sans text-[12px]"
    >
      {comments.map((c) => (
        <div key={c.id} data-sdui-review-comment={c.id} className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground select-none">
            <div className="flex items-center gap-1.5">
              <SduiUserAvatar
                name={c.author}
                avatarUrl={c.authorAvatar}
                resolveDataKey={avatarResolveDataKey}
                inlineAvatarMap={inlineAvatarMap}
                size="xs"
              />
              <span className="font-medium text-foreground">{c.author}</span>
              {c.line > 0 ? (
                <span className="font-mono">
                  {formatLineRangeLabel(c.line, c.startLine, c.side, c.startSide)}
                </span>
              ) : null}
            </div>
            {c.createdAt ? (
              <span
                title={formatLocalizedDateTimeTooltip(c.createdAt, activeLocale)}
                className="font-mono text-[10.5px] tabular-nums"
              >
                {formatLocalizedDateTimeString(c.createdAt, activeLocale)}
              </span>
            ) : null}
          </div>
          <div className="text-[12px] text-foreground select-text">
            <VerdorMarkdown profile="plugin-sdui" content={c.body} />
          </div>
        </div>
      ))}

      {pendingDrafts.map((d) => (
        <div
          key={d.id}
          data-sdui-pending-review-item={d.id}
          className="flex items-start justify-between gap-2 rounded-lg border border-review/40 bg-card px-3 py-2 shadow-xs"
        >
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-review select-none">
              <span>{t('sdui.review.pendingCommentBadge')}</span>
              <span className="font-mono">
                {formatLineRangeLabel(d.line, d.startLine, d.side, d.startSide)}
              </span>
              {d.side === 'deletions' ? (
                <span className="rounded bg-muted px-1.5 py-px text-[10px] text-muted-foreground">
                  {t('sdui.review.deletionSideBadge')}
                </span>
              ) : null}
            </div>
            <p className="whitespace-pre-wrap break-words text-[12px] text-foreground select-text">
              {d.body}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onRemoveDraft(d.id)}
            aria-label={t('sdui.review.removeDraftAria')}
            className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground cursor-pointer hover:text-destructive"
          >
            <Trash2 className="size-3" />
          </button>
        </div>
      ))}

      {isComposing ? (
        <form
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              onCancelCompose();
            }
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submitDraft();
            }
          }}
          className="space-y-2 rounded-lg border border-review/40 bg-card p-2.5 shadow-xs select-none"
        >
          <div className="flex items-center justify-between gap-2 text-[11px] text-review">
            <div className="flex items-center gap-1.5">
              <span>{t('sdui.review.addLineCommentTitle')}</span>
              {editableLine ? (
                <label className="inline-flex items-center gap-1 font-mono text-muted-foreground">
                  <span>{t('sdui.review.lineNumberLabel')}</span>
                  <input
                    type="number"
                    min={1}
                    value={targetLine}
                    onChange={(e) => setTargetLine(Number(e.target.value) || 1)}
                    className="h-5 w-14 rounded border border-input bg-background px-1.5 font-mono text-[11px] text-foreground focus:border-review focus:outline-none select-text"
                  />
                </label>
              ) : (
                <span className="font-mono">{composeRangeLabel}</span>
              )}
              {side === 'deletions' ? (
                <span className="rounded bg-muted px-1.5 py-px text-[10px] text-muted-foreground">
                  {t('sdui.review.deletionSideBadge')}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onCancelCompose}
              aria-label={t('sdui.review.cancelCommentAria')}
              className="flex size-5 items-center justify-center rounded text-muted-foreground cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
          <textarea
            rows={2}
            autoFocus
            data-sdui-inline-comment-input={filePath}
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            placeholder={t('sdui.review.inlinePlaceholder', { shortcut: submitShortcut })}
            className="w-full resize-none rounded-md border border-border bg-background px-2.5 py-1.5 text-[12px] text-foreground placeholder:text-muted-foreground focus:border-review focus:outline-none select-text"
          />
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={onCancelCompose}
              className="inline-flex h-6.5 items-center rounded-md px-2.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {t('sdui.review.cancel')}
            </button>
            <button
              type="submit"
              data-sdui-inline-comment-add={filePath}
              disabled={!draftBody.trim()}
              className="inline-flex h-6.5 items-center rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t('sdui.review.addDraftBtn')}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
};

// ==============================
// 导出锚定选中行上/下方的悬浮审阅批注浮卡（1:1 对齐 GitDiffSheet ReviewDraft）
// ==============================

/**
 * 在单文件 Diff 段落中按侧别优先级精准定位对应行 DOM 元素（先查专属侧别容器，未命中再回退通用行）。
 */
export function findMatchingDiffLineElement(
  section: HTMLElement | undefined,
  line: number,
  side: SduiDiffLineSide,
): HTMLElement | null {
  if (!section || line <= 0) return null;
  const ribbon = section.querySelector<HTMLElement>('[data-slot="ribbon-diff-editor"]');
  if (ribbon) {
    const diffSide = side === 'deletions' ? 'deletions' : 'additions';
    const marker =
      ribbon.querySelector<HTMLElement>(
        `[data-line-number="${line}"][data-diff-side="${diffSide}"]`,
      ) ?? ribbon.querySelector<HTMLElement>(`[data-line-number="${line}"]`);
    if (marker) {
      return marker.closest<HTMLElement>('.cm-gutterElement') ?? marker;
    }
    const paneSelector =
      diffSide === 'deletions'
        ? '[data-slot="ribbon-diff-left-pane"]'
        : '[data-slot="ribbon-diff-right-pane"]';
    const selectedFallback =
      ribbon.querySelector<HTMLElement>(`${paneSelector} .verdor-diff-selected-gutter`) ??
      ribbon.querySelector<HTMLElement>('.verdor-diff-selected-gutter');
    if (selectedFallback) return selectedFallback;
  }
  const query = `[data-slot="diff-code-line"][data-line="${line}"]`;
  if (side === 'deletions') {
    return (
      section.querySelector<HTMLElement>(
        `[data-slot="diff-code-line"][data-side="deletions"][data-line="${line}"]`,
      ) ??
      section.querySelector<HTMLElement>(`${query}[data-line-type="change-deletion"]`) ??
      section.querySelector<HTMLElement>(`[data-slot="diff-code-line"][data-alt-line="${line}"]`)
    );
  }
  return (
    section.querySelector<HTMLElement>(
      `[data-slot="diff-code-line"][data-side="additions"][data-line="${line}"]`,
    ) ??
    section.querySelector<HTMLElement>(`${query}:not([data-line-type="change-deletion"])`)
  );
}

function getFileBasename(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx >= 0 ? filePath.slice(idx + 1) : filePath;
}

/** {@link SduiDiffFloatingReviewCard} 锚定悬浮批注浮卡属性。 */
export interface SduiDiffFloatingReviewCardProps {
  readonly filePath: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly side: SduiDiffLineSide;
  readonly startSide?: SduiDiffLineSide;
  readonly editableLine?: boolean;
  readonly pointer?: { readonly x: number; readonly y: number };
  readonly sheetRef: React.RefObject<HTMLDivElement | null>;
  readonly scrollRef: React.RefObject<HTMLDivElement | null>;
  readonly findSection: () => HTMLElement | undefined;
  readonly reserveBottomPx: number;
  /** 可选同步当前浮卡是否包含未提交非空文本，供外部 `pointerdown` 防误销草稿（P2-2）。 */
  readonly draftDirtyRef?: React.MutableRefObject<boolean>;
  readonly onSubmit: (
    line: number,
    body: string,
    meta: {
      readonly startLine: number;
      readonly side: SduiDiffLineSide;
      readonly startSide: SduiDiffLineSide;
    },
  ) => void;
  readonly onClose: () => void;
}

/**
 * `[Renderer]` 锚定在选中差异行下方或上方的轻量悬浮批注浮卡（不撑开分栏代码行，1:1 对齐 `GitDiffSheet`）。
 */
export const SduiDiffFloatingReviewCard: React.FC<SduiDiffFloatingReviewCardProps> = ({
  filePath,
  startLine,
  endLine,
  side,
  startSide,
  editableLine = false,
  pointer,
  sheetRef,
  scrollRef,
  findSection,
  reserveBottomPx,
  draftDirtyRef,
  onSubmit,
  onClose,
}) => {
  const { t, i18n } = useAppTranslation('rightSide');
  const activeLocale = i18n.language;
  const { reportInlineEditing } = useSduiHostContext();
  const cardRef = React.useRef<HTMLFormElement>(null);
  const [position, setPosition] = React.useState({ left: 12, top: 48, width: 344 });
  const [draftBody, setDraftBody] = React.useState('');
  const [targetLine, setTargetLine] = React.useState(Math.max(1, endLine));
  const submitShortcut = isMacPlatform() ? '⌘↵' : 'Ctrl+↵';

  React.useEffect(() => {
    setTargetLine(Math.max(1, endLine));
    setDraftBody('');
    if (draftDirtyRef) draftDirtyRef.current = false;
  }, [draftDirtyRef, endLine, filePath, side, startLine, startSide]);

  React.useEffect(() => {
    const dirty = draftBody.trim().length > 0;
    if (draftDirtyRef) {
      draftDirtyRef.current = dirty;
    }
    if (!dirty || !reportInlineEditing) return;
    reportInlineEditing(true);
    return () => {
      reportInlineEditing(false);
    };
  }, [draftBody, draftDirtyRef, reportInlineEditing]);

  React.useEffect(
    () => () => {
      if (draftDirtyRef) draftDirtyRef.current = false;
    },
    [draftDirtyRef],
  );

  React.useLayoutEffect(() => {
    const update = () => {
      const viewport = sheetRef.current?.getBoundingClientRect();
      if (!viewport || viewport.width <= 0 || viewport.height <= 0) return;
      const section = findSection();
      const effectiveStartSide = startSide ?? side;
      const startEl = findMatchingDiffLineElement(section, startLine, effectiveStartSide);
      const endEl = findMatchingDiffLineElement(section, endLine, side);
      const startRow = startEl?.getBoundingClientRect();
      const endRow = endEl?.getBoundingClientRect();
      const anchorEl = endEl ?? startEl;
      const fallback = section?.getBoundingClientRect();
      // 无匹配行时锚定动态 section.getBoundingClientRect() 而非静态 pointer.y，确保滚动跟随（P2-2）。
      const sectionAnchorY = fallback ? fallback.top + 36 : undefined;

      const anchorTop =
        (startRow && endRow
          ? Math.min(startRow.top, endRow.top)
          : (startRow?.top ?? endRow?.top ?? sectionAnchorY ?? pointer?.y ?? viewport.top + 48)) -
        viewport.top;
      const anchorBottom =
        (startRow && endRow
          ? Math.max(startRow.bottom, endRow.bottom)
          : (endRow?.bottom ?? startRow?.bottom ?? sectionAnchorY ?? pointer?.y ?? viewport.top + 48)) -
        viewport.top;

      const paneEl = anchorEl?.closest<HTMLElement>(
        '[data-slot="ribbon-diff-left-pane"], [data-slot="ribbon-diff-right-pane"], [data-slot="ribbon-diff-unified-pane"]',
      );
      const paneRect = paneEl?.getBoundingClientRect();
      const width = paneRect
        ? Math.min(344, Math.max(220, Math.round(Math.min(paneRect.width - 16, viewport.width - 16))))
        : Math.min(344, Math.max(220, Math.round(viewport.width - 16)));
      const height = cardRef.current?.offsetHeight || 152;
      const topMin = 44;
      const limit = viewport.height - reserveBottomPx - 8;
      const belowTop = anchorBottom + 8;
      const aboveTop = anchorTop - height - 8;
      let rawTop: number;
      if (belowTop + height <= limit) {
        rawTop = Math.max(topMin, belowTop);
      } else if (aboveTop >= topMin) {
        rawTop = aboveTop;
      } else {
        const spaceBelow = limit - anchorBottom;
        const spaceAbove = anchorTop - topMin;
        rawTop =
          spaceBelow >= spaceAbove
            ? Math.max(topMin, Math.min(limit - height, belowTop))
            : Math.max(topMin, Math.min(limit - height, aboveTop));
      }
      const top = Math.max(topMin, Math.min(Math.max(topMin, limit - height), Math.round(rawTop)));

      let anchorLeftViewport: number;
      if (paneEl && paneRect) {
        const leadingGutter = paneEl.querySelector<HTMLElement>('.cm-gutters-before');
        const gutterRight =
          leadingGutter && leadingGutter.getBoundingClientRect().width > 0
            ? leadingGutter.getBoundingClientRect().right + 8
            : paneRect.left + 10;
        anchorLeftViewport = gutterRight - viewport.left;
      } else {
        anchorLeftViewport =
          (pointer?.x ?? endRow?.left ?? startRow?.left ?? fallback?.left ?? viewport.left + 12) -
          viewport.left;
      }
      const left = Math.max(
        8,
        Math.min(Math.max(8, viewport.width - width - 8), Math.round(anchorLeftViewport)),
      );

      setPosition((prev) =>
        prev.top === top && prev.left === left && prev.width === width
          ? prev
          : { top, left, width },
      );
    };

    const sheetEl = sheetRef.current;
    const scroller = scrollRef.current;
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    if (sheetEl) observer?.observe(sheetEl);
    if (cardRef.current) observer?.observe(cardRef.current);
    scroller?.addEventListener('scroll', update, { passive: true });
    sheetEl?.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      scroller?.removeEventListener('scroll', update);
      sheetEl?.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [endLine, findSection, pointer, reserveBottomPx, scrollRef, sheetRef, side, startLine, startSide]);

  const submit = () => {
    const clean = draftBody.trim();
    if (!clean) return;
    const effectiveStartSide = editableLine ? side : (startSide ?? side);
    const resolvedEnd = Math.max(1, Math.trunc(targetLine || 1));
    const resolvedStart = editableLine
      ? resolvedEnd
      : effectiveStartSide === side
        ? Math.min(startLine, resolvedEnd)
        : Math.max(1, Math.trunc(startLine || resolvedEnd));
    if (draftDirtyRef) draftDirtyRef.current = false;
    onSubmit(resolvedEnd, clean, {
      startLine: resolvedStart,
      side,
      startSide: effectiveStartSide,
    });
    setDraftBody('');
  };

  const rangeLabel = formatLineRangeLabel(
    targetLine,
    editableLine ? undefined : startLine,
    side,
    editableLine ? undefined : startSide,
  );

  return (
    <form
      ref={cardRef}
      data-slot="sdui-diff-floating-review"
      data-file-path={filePath}
      data-side={side}
      style={position}
      className="absolute z-[var(--z-popover)] rounded-xl border border-review/40 bg-card p-2.5 font-sans text-xs text-foreground shadow-md select-none"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-review">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-mono text-[length:var(--code-font-size)] font-medium">
            {getFileBasename(filePath)} · {editableLine ? '' : rangeLabel}
          </span>
          {editableLine ? (
            <label className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground">
              <span>L</span>
              <input
                type="number"
                min={1}
                value={targetLine}
                onChange={(e) => setTargetLine(Number(e.target.value) || 1)}
                className="h-5 w-14 rounded border border-input bg-background px-1.5 font-mono text-[11px] text-foreground focus:border-review focus:outline-none select-text"
              />
            </label>
          ) : null}
          {side === 'deletions' ? (
            <span className="shrink-0 rounded bg-muted px-1.5 py-px text-[10px] text-muted-foreground">
              {t('sdui.review.deletionSideBadge')}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('sdui.review.cancelCommentAria')}
          className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <textarea
        rows={3}
        autoFocus
        data-sdui-inline-comment-input={filePath}
        value={draftBody}
        onChange={(e) => setDraftBody(e.target.value)}
        placeholder={t('sdui.review.inlinePlaceholder', { shortcut: submitShortcut })}
        className="w-full resize-none rounded-md border border-border bg-background p-2 text-xs text-foreground placeholder:text-muted-foreground outline-none select-text focus:border-review"
      />
      <div className="mt-1.5 flex items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-6.5 items-center rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          {t('sdui.review.cancel')}
        </button>
        <button
          type="submit"
          data-sdui-inline-comment-add={filePath}
          disabled={!draftBody.trim()}
          className="inline-flex h-6.5 items-center rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {t('sdui.review.addDraftBtn')}
        </button>
      </div>
    </form>
  );
};

// ==============================
// 导出统一 PR 审阅审批浮层与底部毛玻璃 Pending Review 汇总坞
// ==============================

/**
 * GitHub PR 审阅提交结论枚举（对齐 Pull Request Reviews REST API `event` 字段）。
 */
export type SduiPrReviewEvent = 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';

/**
 * {@link SduiPrReviewPopover} 统一 PR 审批提交浮层属性。
 */
export interface SduiPrReviewPopoverProps {
  /** 插件审阅提交动作 ID（如 `submit_pr_review_comments`）。 */
  readonly reviewSubmitActionId: string;
  /** 可选目标仓库标识（`owner/repo`），随动作载荷透传以防视图上下文切换丢失。 */
  readonly repo?: string;
  /** 可选目标 PR 编号。 */
  readonly targetNumber?: number;
  /** 可选共享视图草稿键（传入后自动与 `usePluginStore.reviewDraftsByView` 同步评论与总结草稿）。 */
  readonly draftViewKey?: string;
  /** 当前累积的待发审阅草稿队列（支持 0 条直接审批或附带 N 条行级批注一并提交）。 */
  readonly drafts?: readonly SduiPendingReviewDraft[];
  /** 提交确认成功后清空草稿队列回调。 */
  readonly onClearDrafts?: () => void;
  /** SDUI 动作派发器（确认成功返回 `true`，失败返回 `false`）。 */
  readonly onAction: SduiActionHandler;
  /** 当前登录用户是否为该 PR 作者（作者不可批准或请求修改自己的变更，仅允许评论）。 */
  readonly viewerIsAuthor?: boolean;
  /** 自定义触发器元素（注入 Base UI `PopoverTrigger` 的 `render` 槽位，零嵌套 button）。 */
  readonly trigger: React.ReactElement;
  /** 浮层水平对齐方向。 */
  readonly align?: 'start' | 'center' | 'end';
  /** 浮层相对触发器的弹出方位。 */
  readonly side?: 'top' | 'bottom' | 'left' | 'right';
}

const PR_REVIEW_EVENT_KEYS: ReadonlyArray<{
  readonly value: SduiPrReviewEvent;
  readonly labelKey: string;
  readonly hintKey: string;
  readonly submitKey: string;
}> = [
  {
    value: 'COMMENT',
    labelKey: 'sdui.review.eventCommentLabel',
    hintKey: 'sdui.review.eventCommentHint',
    submitKey: 'sdui.review.eventCommentSubmit',
  },
  {
    value: 'APPROVE',
    labelKey: 'sdui.review.eventApproveLabel',
    hintKey: 'sdui.review.eventApproveHint',
    submitKey: 'sdui.review.eventApproveSubmit',
  },
  {
    value: 'REQUEST_CHANGES',
    labelKey: 'sdui.review.eventRequestChangesLabel',
    hintKey: 'sdui.review.eventRequestChangesHint',
    submitKey: 'sdui.review.eventRequestChangesSubmit',
  },
];

const EMPTY_REVIEW_DRAFTS: readonly SduiPendingReviewDraft[] = [];

function renderReviewEventIcon(event: SduiPrReviewEvent): React.ReactNode {
  switch (event) {
    case 'APPROVE':
      return <CheckCircle2 className="size-3.5 shrink-0 text-diff-add-fg" strokeWidth={1.85} />;
    case 'REQUEST_CHANGES':
      return <FileWarning className="size-3.5 shrink-0 text-[var(--diff-del-fg)]" strokeWidth={1.85} />;
    default:
      return <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.8} />;
  }
}

/**
 * `[Renderer]` 统一 PR 审批与审阅提交浮层（支持批准通过 / 请求修改 / 仅评论 + 可选整体意见与行级批注）。
 */
export const SduiPrReviewPopover: React.FC<SduiPrReviewPopoverProps> = ({
  reviewSubmitActionId,
  repo,
  targetNumber,
  draftViewKey,
  drafts,
  onClearDrafts,
  onAction,
  viewerIsAuthor = false,
  trigger,
  align = 'end',
  side = 'bottom',
}) => {
  const { t } = useAppTranslation('rightSide');
  const storeDraftState = usePluginStore((s) =>
    draftViewKey ? s.reviewDraftsByView[draftViewKey] : undefined,
  );
  const setReviewDraftSummary = usePluginStore((s) => s.setReviewDraftSummary);
  const clearReviewDrafts = usePluginStore((s) => s.clearReviewDrafts);

  const [open, setOpen] = React.useState(false);
  const [event, setEvent] = React.useState<SduiPrReviewEvent>('COMMENT');
  const [localSummary, setLocalSummary] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);

  React.useEffect(() => {
    if (viewerIsAuthor && event !== 'COMMENT') {
      setEvent('COMMENT');
    }
  }, [event, viewerIsAuthor]);

  const effectiveEvent: SduiPrReviewEvent = viewerIsAuthor ? 'COMMENT' : event;
  const effectiveDrafts = drafts ?? storeDraftState?.comments ?? EMPTY_REVIEW_DRAFTS;
  const summary = draftViewKey ? (storeDraftState?.summary ?? '') : localSummary;
  const updateSummary = React.useCallback(
    (nextVal: string) => {
      if (draftViewKey) {
        setReviewDraftSummary(draftViewKey, nextVal);
      } else {
        setLocalSummary(nextVal);
      }
    },
    [draftViewKey, setReviewDraftSummary],
  );

  const cleanSummary = summary.trim();
  const canSubmit =
    effectiveEvent === 'APPROVE' || cleanSummary.length > 0 || effectiveDrafts.length > 0;
  const activeOption =
    PR_REVIEW_EVENT_KEYS.find((opt) => opt.value === effectiveEvent) ?? PR_REVIEW_EVENT_KEYS[0]!;
  const submitShortcut = isMacPlatform() ? '⌘↵' : 'Ctrl+↵';

  const handleSubmit = React.useCallback(async () => {
    if (!canSubmit || !reviewSubmitActionId || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const ok = await onAction({
        actionId: reviewSubmitActionId,
        actionKind: 'call_plugin_action',
        payloadJson: JSON.stringify({
          ...(repo ? { repo } : {}),
          ...(targetNumber && targetNumber > 0 ? { number: targetNumber } : {}),
          event: effectiveEvent,
          body: cleanSummary,
          comments: effectiveDrafts.map((d) => {
            const endSide = d.side === 'deletions' ? 'LEFT' : 'RIGHT';
            const resolvedStartSide = (d.startSide ?? d.side) === 'deletions' ? 'LEFT' : 'RIGHT';
            const hasMultiLine =
              Boolean(d.startLine && d.startLine > 0) &&
              (resolvedStartSide !== endSide || (d.startLine as number) < d.line);
            return {
              path: d.path,
              line: d.line,
              side: endSide,
              ...(hasMultiLine ? { startLine: d.startLine, startSide: resolvedStartSide } : {}),
              body: d.body,
            };
          }),
        }),
      });
      if (ok === true) {
        if (draftViewKey) {
          clearReviewDrafts(draftViewKey);
        }
        if (effectiveDrafts.length > 0) {
          onClearDrafts?.();
        }
        setLocalSummary('');
        setEvent('COMMENT');
        setOpen(false);
      }
    } catch {
      // 失败或异常时完整保留所有草稿（spec/0008）
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [
    canSubmit,
    cleanSummary,
    clearReviewDrafts,
    draftViewKey,
    effectiveDrafts,
    effectiveEvent,
    onAction,
    onClearDrafts,
    repo,
    reviewSubmitActionId,
    targetNumber,
  ]);

  const activeSubmitText = t(activeOption.submitKey);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        side={side}
        align={align}
        sideOffset={6}
        data-slot="sdui-pr-review-popover"
        className="w-[320px] p-3 select-none"
      >
        <form
          className="space-y-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void handleSubmit();
            }
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-foreground">
              {t('sdui.review.popoverTitle')}
            </span>
            {effectiveDrafts.length > 0 ? (
              <span className="inline-flex h-5 items-center rounded-md bg-[var(--verdor-amber)]/15 px-1.5 font-mono text-[10.5px] font-medium text-[var(--verdor-amber)] tabular-nums">
                {t('sdui.review.attachedCommentsBadge', { count: effectiveDrafts.length })}
              </span>
            ) : null}
          </div>

          <textarea
            rows={3}
            data-sdui-pr-review-body="true"
            value={summary}
            disabled={submitting}
            onChange={(e) => updateSummary(e.target.value)}
            placeholder={t('sdui.review.summaryPlaceholder', { shortcut: submitShortcut })}
            className="w-full resize-none rounded-md border border-border bg-background px-2.5 py-2 text-[12px] text-foreground placeholder:text-muted-foreground outline-none select-text focus:border-ring disabled:opacity-60"
          />

          <div role="radiogroup" aria-label={t('sdui.review.eventGroupAria')} className="space-y-1">
            {PR_REVIEW_EVENT_KEYS.map((opt) => {
              const isSelfBlocked = viewerIsAuthor && opt.value !== 'COMMENT';
              const selected = effectiveEvent === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  disabled={submitting || isSelfBlocked}
                  aria-checked={selected}
                  data-sdui-pr-review-event={opt.value}
                  data-sdui-pr-review-event-disabled={isSelfBlocked ? 'true' : undefined}
                  onClick={() => {
                    if (!isSelfBlocked) setEvent(opt.value);
                  }}
                  className={cn(
                    'flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
                    selected
                      ? 'border-border bg-accent/75 text-foreground'
                      : 'border-transparent bg-transparent text-foreground/85 hover:bg-accent/40',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border',
                      selected ? 'border-primary' : 'border-muted-foreground/45',
                    )}
                  >
                    {selected ? <span className="size-1.5 rounded-full bg-primary" /> : null}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-[12px] font-medium">
                      {renderReviewEventIcon(opt.value)}
                      <span>{t(opt.labelKey)}</span>
                    </div>
                    <p className="text-[11px] leading-snug text-muted-foreground">
                      {isSelfBlocked
                        ? t('sdui.review.selfReviewDisabledHint')
                        : t(opt.hintKey)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[10.5px] text-muted-foreground">
              {!canSubmit ? t('sdui.review.validationHint') : null}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setOpen(false)}
                className="inline-flex h-7 items-center rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
              >
                {t('sdui.review.cancel')}
              </button>
              <button
                type="submit"
                data-sdui-pr-review-confirm="true"
                disabled={!canSubmit || submitting}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Send className="size-3" strokeWidth={1.8} />
                <span>
                  {submitting
                    ? t('sdui.review.submitting')
                    : effectiveDrafts.length > 0
                      ? `${activeSubmitText} (${effectiveDrafts.length})`
                      : activeSubmitText}
                </span>
              </button>
            </div>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
};

/**
 * {@link SduiPendingReviewDock} 底部待发审阅汇总条属性。
 */
export interface SduiPendingReviewDockProps {
  /** 当前累积的待发审阅草稿队列。 */
  readonly drafts: readonly SduiPendingReviewDraft[];
  /** 可选共享视图草稿键。 */
  readonly draftViewKey?: string;
  /** 可选提交至插件侧审批/发表的动作 ID。 */
  readonly reviewSubmitActionId?: string;
  /** 可选目标仓库标识（`owner/repo`）。 */
  readonly repo?: string;
  /** 可选目标 PR 编号。 */
  readonly targetNumber?: number;
  /** 清空草稿队列回调。 */
  readonly onClearDrafts: () => void;
  /** 实测高度变化回调，用于动态预留悬浮批注卡底部避让空间（P2-2）。 */
  readonly onHeightChange?: (heightPx: number) => void;
  /** SDUI 动作派发器。 */
  readonly onAction: SduiActionHandler;
}

/**
 * `[Renderer]` 底部毛玻璃 `Pending Review` 悬浮汇总坞（双路径分流：引用给 AI 修复 vs 提交审批）。
 */
export const SduiPendingReviewDock: React.FC<SduiPendingReviewDockProps> = ({
  drafts,
  draftViewKey,
  reviewSubmitActionId,
  repo,
  targetNumber,
  onClearDrafts,
  onHeightChange,
  onAction,
}) => {
  const { t } = useAppTranslation('rightSide');
  const dockRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!onHeightChange) return;
    if (drafts.length === 0) {
      onHeightChange(0);
      return;
    }
    const el = dockRef.current;
    if (!el) return;
    const report = () => {
      const h = el.getBoundingClientRect().height;
      onHeightChange(Math.max(0, Math.round(h)));
    };
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [drafts.length, onHeightChange]);

  if (drafts.length === 0) return null;

  const handleQuoteToChat = () => {
    const formatted = drafts
      .map(
        (d) =>
          `- \`${d.path}:${formatLineRangeLabel(d.line, d.startLine, d.side, d.startSide)}\`: ${d.body}`,
      )
      .join('\n');
    const header = t('sdui.review.quoteHeader', { count: drafts.length });
    void onAction({
      actionId: 'quote_pending_reviews',
      actionKind: 'compose_quote',
      payloadJson: JSON.stringify({ text: `${header}\n${formatted}` }),
    });
  };

  return (
    <div
      ref={dockRef}
      data-slot="sdui-pending-review-dock"
      className="sticky bottom-2 z-[var(--z-local-float)] mx-3 mt-2 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-popover/90 px-3 py-2 shadow-sm backdrop-blur-md select-none"
    >
      <div className="flex items-center gap-2 text-[12px]">
        <span className="inline-flex h-5 items-center rounded-md bg-[var(--verdor-amber)]/15 px-1.5 font-mono text-[11px] font-medium text-[var(--verdor-amber)] tabular-nums">
          {drafts.length}
        </span>
        <span className="font-medium text-foreground">{t('sdui.review.pendingDockLabel')}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          data-sdui-review-quote-btn="true"
          onClick={handleQuoteToChat}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/45 hover:text-emphasis"
        >
          <MessageSquareQuote className="size-3.5" strokeWidth={1.75} />
          <span>{t('sdui.review.quoteToChatBtn')}</span>
        </button>
        {reviewSubmitActionId ? (
          <SduiPrReviewPopover
            side="top"
            align="end"
            repo={repo}
            targetNumber={targetNumber}
            draftViewKey={draftViewKey}
            drafts={drafts}
            onClearDrafts={onClearDrafts}
            reviewSubmitActionId={reviewSubmitActionId}
            onAction={onAction}
            trigger={
              <button
                type="button"
                data-sdui-review-submit-btn="true"
                className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
              >
                <CheckCircle2 className="size-3.5" strokeWidth={1.85} />
                <span>{t('sdui.review.submitReviewBtn')}</span>
                <ChevronDown className="size-3 opacity-80" strokeWidth={2} />
              </button>
            }
          />
        ) : null}
      </div>
    </div>
  );
};
