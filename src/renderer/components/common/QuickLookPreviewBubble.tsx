/**
 * `[Renderer]` 复用现有 `LinkHoverCard`（`@base-ui/react/preview-card` + `HoverCardOverlayContent` +
 * `ImageHoverCard` + `FileHoverCard` + `popover-glass`）的 Quick Look 指向浮卡适配器（`design/0086`、`design/0015`）。
 *
 * @remarks
 * - 绝不另起炉灶重复造悬浮预览壳体：直接复用 `@base-ui/react/preview-card` 碰撞定位与 `PreviewCard.Arrow`
 *   精准指向箭头、`HoverCardOverlayContent` 原生浏览器避让与遮挡引用计数（`setHoverCardOpen`），
 *   以及现有 `ImageHoverCard` / `FileHoverCard` 渲染图片与本地文件；
 * - 悬停停留 `1.2s`（`QUICK_LOOK_HOVER_DELAY_MS`）自动呼出，或按 `Space` 空格键 0ms 提前打开；
 * - 审阅意见批次与 GitHub/扩展实体引用共用同一套 `popover-glass` 视觉容器并保留批注原位编辑能力。
 */

import * as React from 'react';
import { PreviewCard } from '@base-ui/react/preview-card';
import {
  ArrowUpRight,
  Loader2,
  MessageSquareQuote,
  MousePointerClick,
  PanelRightOpen,
  Pencil,
  X,
} from 'lucide-react';
import { FileTypeColorIcon } from '@/components/icons';
import { VerdorMarkdown } from '@/components/markdown';
import { InlineReviewCommentEditor, shouldEnterInlineEditOnBodyClick } from '@/components/ui/inline-review-comment-editor';
import { useIsInsideModal } from '@/components/ui/modal-layer-context';
import {
  HoverCardOverlayContent,
  useHoverCardOverlayBridge,
} from '@/components/ui/OverlayPortalHoverSurface';
import { FileHoverCard } from '@/features/link-preview/FileHoverCard';
import { ImageHoverCard } from '@/features/link-preview/ImageHoverCard';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import {
  buildReviewQuoteUpdate,
  isReviewCommentsQuote,
  useWorkspaceStore,
  type PendingReviewComment,
} from '@/stores/workspace.store';
import { isArtifactReviewComment } from '@/stores/workspace/helpers';
import {
  extractFileExtBadge,
  useResolvedImageAsset,
  useResolvedTextFilePreview,
} from './mediaAssetLoader';
import {
  useMediaLightboxStore,
  type MediaLightboxCodeQuoteItem,
  type MediaLightboxFileItem,
  type MediaLightboxImageItem,
  type MediaLightboxItem,
  type MediaLightboxPluginMentionItem,
  type MediaLightboxReviewItem,
} from './mediaLightbox.store';
import {
  canOpenPluginMentionInRightPanel,
  openPluginMentionInRightPanel,
  renderPluginMentionStatusIcon,
} from './pluginMentionVisual';

// ==============================
// 导出常量与 Hook（1.2s 悬停 + Space 0ms 即开）
// ==============================

/** 悬停触发 Quick Look 大略缩预览的停留时长（毫秒）；按空格键可 0ms 提前打开。 */
export const QUICK_LOOK_HOVER_DELAY_MS = 1200;

/** Quick Look 浮卡当前锚定的条目与宿主触发元素。 */
export interface QuickLookActiveTarget {
  /** 待快速预览的媒体或结构化引用条目。 */
  readonly item: MediaLightboxItem;
  /** 用于箭头定位与碰撞检测的宿主锚点元素。 */
  readonly anchorElement: HTMLElement;
}

/**
 * 统一管理展开态略缩项的「1.2s 悬停触发 + 空格键提前开启 + 移入浮卡保活」状态机。
 */
export function useQuickLookController(options: {
  /** 仅当所在展开层处于活跃可见状态时监听 `Space` 快捷键。 */
  readonly enabled: boolean;
}) {
  const { enabled } = options;
  const [quickLook, setQuickLook] = React.useState<QuickLookActiveTarget | null>(null);
  const hoveredRef = React.useRef<{ item: MediaLightboxItem; el: HTMLElement } | null>(null);
  const dwellTimerRef = React.useRef<number | null>(null);
  const closeTimerRef = React.useRef<number | null>(null);
  const overBubbleRef = React.useRef(false);

  const clearDwellTimer = React.useCallback(() => {
    if (dwellTimerRef.current !== null) {
      window.clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
  }, []);

  const clearCloseTimer = React.useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const dismissQuickLook = React.useCallback(() => {
    clearDwellTimer();
    clearCloseTimer();
    overBubbleRef.current = false;
    hoveredRef.current = null;
    setQuickLook(null);
  }, [clearCloseTimer, clearDwellTimer]);

  React.useEffect(() => {
    if (!enabled) {
      dismissQuickLook();
    }
  }, [dismissQuickLook, enabled]);

  React.useEffect(() => () => dismissQuickLook(), [dismissQuickLook]);

  const openForElement = React.useCallback(
    (item: MediaLightboxItem, el: HTMLElement) => {
      clearDwellTimer();
      clearCloseTimer();
      setQuickLook({ item, anchorElement: el });
    },
    [clearCloseTimer, clearDwellTimer],
  );

  const handleItemEnter = React.useCallback(
    (item: MediaLightboxItem, el: HTMLElement) => {
      clearCloseTimer();
      clearDwellTimer();
      hoveredRef.current = { item, el };
      // 若 Quick Look 已经处于开启态，滑到邻近卡片时立即跟随切换，零二次等待
      setQuickLook((prev) => (prev ? { item, anchorElement: el } : prev));
      dwellTimerRef.current = window.setTimeout(() => {
        dwellTimerRef.current = null;
        if (hoveredRef.current?.item.id === item.id) {
          openForElement(item, el);
        }
      }, QUICK_LOOK_HOVER_DELAY_MS);
    },
    [clearCloseTimer, clearDwellTimer, openForElement],
  );

  const handleItemLeave = React.useCallback(
    (itemId: string) => {
      clearDwellTimer();
      if (hoveredRef.current?.item.id === itemId) {
        hoveredRef.current = null;
      }
      clearCloseTimer();
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        if (!overBubbleRef.current && !hoveredRef.current) {
          setQuickLook(null);
        }
      }, 220);
    },
    [clearCloseTimer, clearDwellTimer],
  );

  const handleBubbleEnter = React.useCallback(() => {
    overBubbleRef.current = true;
    clearCloseTimer();
  }, [clearCloseTimer]);

  const handleBubbleLeave = React.useCallback(() => {
    overBubbleRef.current = false;
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      if (!overBubbleRef.current && !hoveredRef.current) {
        setQuickLook(null);
      }
    }, 160);
  }, [clearCloseTimer]);

  // 空格键即时呼出/关闭 Quick Look（绝不抢占输入框、IME 组合或非 Quick Look 交互控件）
  React.useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.code !== 'Space' && event.key !== ' ') return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const ui = useUiStore.getState();
      if (
        useMediaLightboxStore.getState().open ||
        ui.modalOpenCount > 0 ||
        ui.commandPaletteOpen
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target?.isContentEditable ||
        target?.closest?.(
          'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"]',
        )
      ) {
        return;
      }
      if (
        target?.closest?.(
          'button:not([data-quick-look-trigger]), a, [role="menuitem"], [role="option"]',
        )
      ) {
        return;
      }
      const current = hoveredRef.current;
      if (!current && !quickLook) return;
      event.preventDefault();
      event.stopPropagation();
      if (quickLook && (!current || quickLook.item.id === current.item.id)) {
        setQuickLook(null);
        return;
      }
      if (current) {
        openForElement(current.item, current.el);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [enabled, openForElement, quickLook]);

  return {
    quickLook,
    openForElement,
    dismissQuickLook,
    handleItemEnter,
    handleItemLeave,
    handleBubbleEnter,
    handleBubbleLeave,
  };
}

// ==============================
// 私有复用现有 HoverCard 与独立结构化卡体
// ==============================

function formatReviewLoc(item: PendingReviewComment): string {
  const ver =
    isArtifactReviewComment(item) && item.artifactVersion && item.artifactVersion > 0
      ? ` · v${item.artifactVersion}`
      : '';
  if (item.anchorKind === 'paragraph') {
    const s = Math.max(1, item.startBlock ?? 1);
    const e = Math.max(s, item.endBlock ?? s);
    return `${item.filePath}${ver} · ${e > s ? `§${s}–§${e}` : `§${s}`}`;
  }
  if (isArtifactReviewComment(item) && !(item.startLine > 0)) {
    return `${item.filePath}${ver}`;
  }
  return `${item.filePath}${ver}:${item.endLine > item.startLine ? `L${item.startLine}–L${item.endLine}` : `L${item.startLine}`}`;
}

/** 复用现有 `ImageHoverCard`（大略缩形态），点击打开进入大屏查看器而非文件系统。 */
const QuickLookImageAdapter: React.FC<{
  readonly item: MediaLightboxImageItem;
  readonly onOpenFullscreen: () => void;
}> = ({ item, onOpenFullscreen }) => {
  const { t } = useAppTranslation('composer');
  const asset = useResolvedImageAsset({
    enabled: true,
    initialSrc: item.src,
    localPath: item.localPath,
    baseDir: item.baseDir,
    workspaceRoot: item.workspaceRoot,
    preferFullResolution: true,
  });

  if (asset.loading && !asset.src) {
    return (
      <div className="popover-glass flex h-44 w-[344px] items-center justify-center gap-2 rounded-xl border border-[var(--popover-border,var(--border))] text-xs text-muted-foreground select-none">
        <Loader2 className="size-4 spin-slow text-emphasis" />
        <span>{t('mediaStack.loadingPreview')}</span>
      </div>
    );
  }

  return (
    <ImageHoverCard
      src={asset.src ?? ''}
      name={item.name}
      filePath={item.localPath}
      formatLabel={item.metaLabel}
      large
      openLabel={t('mediaStack.openFullscreenTitle')}
      onOpenInRightSide={onOpenFullscreen}
    />
  );
};

/** 复用现有 `FileHoverCard` 渲染带路径的本地/工作区文件，纯内存文件回退同源 `popover-glass` 卡片。 */
const QuickLookFileAdapter: React.FC<{
  readonly item: MediaLightboxFileItem;
  readonly onOpenFullscreen: () => void;
}> = ({ item, onOpenFullscreen }) => {
  const { t } = useAppTranslation('composer');
  const textPreview = useResolvedTextFilePreview({
    enabled: !item.localPath,
    name: item.name,
    mimeType: item.mimeType,
    file: item.file,
  });

  if (item.localPath) {
    return (
      <FileHoverCard
        target={{ filePath: item.localPath }}
        workspaceRoot={item.workspaceRoot}
        baseDir={item.baseDir}
        onOpenInRightSide={onOpenFullscreen}
      />
    );
  }

  return (
    <div className="popover-glass w-[min(380px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border,var(--border))] text-popover-foreground select-none">
      {textPreview.text !== null ? (
        <pre className="max-h-[260px] overflow-auto border-b border-[var(--hovercard-hairline)] bg-[var(--hovercard-well)] p-3 font-mono text-[11.5px] leading-relaxed text-foreground select-text">
          {textPreview.text.slice(0, 4000)}
        </pre>
      ) : (
        <div className="flex flex-col items-center gap-2 border-b border-[var(--hovercard-hairline)] bg-[var(--hovercard-well)] px-4 py-6 text-center">
          <div className="relative flex size-14 items-center justify-center rounded-xl border border-border bg-card shadow-xs">
            <FileTypeColorIcon filePath={item.name} size={26} />
            <span className="absolute -bottom-1.5 rounded border border-border bg-popover px-1 py-px font-mono text-[9.5px] font-semibold text-muted-foreground">
              {extractFileExtBadge(item.name)}
            </span>
          </div>
          <div className="text-xs text-muted-foreground">
            {[item.metaLabel, item.sizeLabel].filter(Boolean).join(' · ')}
          </div>
        </div>
      )}
      <div className="flex items-center justify-between gap-2 p-3 text-[11.5px] leading-none">
        <span className="truncate font-mono font-medium text-foreground">{item.name}</span>
        <button
          type="button"
          onClick={onOpenFullscreen}
          title={t('mediaStack.openFullscreenTitle')}
          aria-label={t('mediaStack.openFullscreenAria', { name: item.name })}
          className="-my-1 -mr-1 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-foreground/[0.06] hover:text-foreground"
        >
          <ArrowUpRight className="size-[13px]" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
};

/** 复用现有 `FileHoverCard` 渲染真实文件路径的代码摘录，虚拟路径回退同源 `popover-glass` 代码卡。 */
const QuickLookCodeQuoteAdapter: React.FC<{
  readonly item: MediaLightboxCodeQuoteItem;
  readonly onOpenFullscreen: () => void;
}> = ({ item, onOpenFullscreen }) => {
  const { t } = useAppTranslation('composer');
  const rawPath = (item.quote.filePath ?? '').trim();
  const isRealPath = Boolean(rawPath) && !/^[a-z]+:\/\//i.test(rawPath);
  const startLine = 'startLine' in item.quote ? item.quote.startLine : undefined;
  const endLine = 'endLine' in item.quote ? item.quote.endLine : undefined;

  if (isRealPath) {
    return (
      <FileHoverCard
        target={{ filePath: rawPath, startLine, endLine }}
        onOpenInRightSide={onOpenFullscreen}
      />
    );
  }

  return (
    <div className="popover-glass w-[min(380px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border,var(--border))] text-popover-foreground select-none">
      <pre className="max-h-[260px] overflow-auto border-b border-[var(--hovercard-hairline)] bg-[var(--hovercard-well)] p-3 font-mono text-[11.5px] leading-relaxed text-foreground select-text">
        {item.quote.snippet ?? ''}
      </pre>
      <div className="flex items-center justify-between gap-2 p-3 text-[11.5px] leading-none">
        <span className="truncate font-mono font-medium text-foreground">
          {item.lineRange ? `${item.name}:${item.lineRange}` : item.name}
        </span>
        <button
          type="button"
          onClick={onOpenFullscreen}
          title={t('mediaStack.openFullscreenTitle')}
          aria-label={t('mediaStack.openFullscreenAria', { name: item.name })}
          className="-my-1 -mr-1 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-foreground/[0.06] hover:text-foreground"
        >
          <ArrowUpRight className="size-[13px]" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
};

/** 审阅意见批次独立 HoverCard（沿用 `popover-glass` 壳体，支持多条批注逐条编辑与删除）。 */
const QuickLookReviewHoverCard: React.FC<{
  readonly item: MediaLightboxReviewItem;
  readonly onOpenFullscreen: () => void;
  readonly onClose: () => void;
}> = ({ item, onOpenFullscreen, onClose }) => {
  const { t } = useAppTranslation('composer');
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const liveQuote = useWorkspaceStore((s) =>
    s.composerQuotes.find((q) => q.id === item.quote.id),
  );
  const effectiveQuote =
    liveQuote && isReviewCommentsQuote(liveQuote) ? liveQuote : item.quote;
  const reviewItems = effectiveQuote.reviewItems ?? [];

  const handleSave = (commentId: string, nextComment: string) => {
    if (!item.onUpdateQuote) return;
    const next = reviewItems.map((entry) =>
      entry.id === commentId ? { ...entry, comment: nextComment } : entry,
    );
    item.onUpdateQuote(effectiveQuote.id, buildReviewQuoteUpdate(next));
    setEditingId(null);
  };

  const handleRemove = (commentId: string) => {
    const next = reviewItems.filter((entry) => entry.id !== commentId);
    if (next.length === 0) {
      item.onRemoveQuote?.(effectiveQuote.id);
      onClose();
      return;
    }
    item.onUpdateQuote?.(effectiveQuote.id, buildReviewQuoteUpdate(next));
    setEditingId(null);
  };

  return (
    <div className="popover-glass w-[min(390px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border,var(--border))] text-popover-foreground select-none">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--hovercard-hairline)] px-3 py-2 text-[12px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <MessageSquareQuote
            className="size-3.5 shrink-0 text-[var(--verdor-lapis)]"
            strokeWidth={1.85}
          />
          <span className="truncate font-medium text-foreground">{effectiveQuote.label}</span>
        </div>
        <button
          type="button"
          onClick={onOpenFullscreen}
          title={t('mediaStack.openFullscreenTitle')}
          aria-label={t('mediaStack.openFullscreenAria', { name: effectiveQuote.label })}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-foreground/[0.06] hover:text-foreground"
        >
          <ArrowUpRight className="size-[13px]" strokeWidth={1.75} />
        </button>
      </div>
      <ul
        data-slot="composer-review-quote-list"
        className="max-h-[300px] space-y-1.5 overflow-y-auto bg-[var(--hovercard-well)] p-2.5"
      >
        {reviewItems.map((entry) => {
          const isEditing = editingId === entry.id;
          const loc = formatReviewLoc(entry);
          return (
            <li
              key={entry.id}
              data-slot="composer-review-quote-item"
              data-thread-id={entry.threadId ?? undefined}
              data-target-kind={entry.targetKind ?? undefined}
              className="rounded-lg border border-border/75 bg-card/95 px-2.5 py-2"
            >
              <div className="mb-1 flex items-center justify-between gap-2 select-none">
                <span
                  className="truncate font-mono text-[10.5px] font-medium text-[var(--verdor-lapis)]"
                  title={loc}
                >
                  {loc}
                </span>
                {!isEditing ? (
                  <div className="flex shrink-0 items-center gap-0.5">
                    {item.onUpdateQuote ? (
                      <button
                        type="button"
                        data-slot="review-comment-edit-btn"
                        aria-label={t('attachments.editCommentAriaLabel')}
                        onClick={() => setEditingId(entry.id)}
                        className="rounded p-0.5 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                      >
                        <Pencil className="size-3" strokeWidth={1.75} />
                      </button>
                    ) : null}
                    {item.onRemoveQuote || item.onUpdateQuote ? (
                      <button
                        type="button"
                        aria-label={t('attachments.removeCommentAriaLabel')}
                        onClick={() => handleRemove(entry.id)}
                        className="rounded p-0.5 text-muted-foreground tx-fast cursor-pointer hover:text-destructive"
                      >
                        <X className="size-3" strokeWidth={1.75} />
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {isEditing && item.onUpdateQuote ? (
                <InlineReviewCommentEditor
                  initialValue={entry.comment}
                  compact
                  onSave={(nextText) => handleSave(entry.id, nextText)}
                  onCancel={() => setEditingId(null)}
                  onRemove={() => handleRemove(entry.id)}
                />
              ) : (
                <p
                  title={item.onUpdateQuote ? t('attachments.clickToEditCommentTitle') : undefined}
                  onClick={() => {
                    if (item.onUpdateQuote && shouldEnterInlineEditOnBodyClick()) {
                      setEditingId(entry.id);
                    }
                  }}
                  className={cn(
                    'select-text whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-foreground/90',
                    item.onUpdateQuote && 'cursor-text',
                  )}
                >
                  {entry.comment}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

/** 插件实体引用实时订阅 HoverCard（自动跟踪 `resolving -> resolved / failed` 状态变化）。 */
const QuickLookPluginMentionHoverCard: React.FC<{
  readonly item: MediaLightboxPluginMentionItem;
  readonly onOpenFullscreen: () => void;
  readonly onClose: () => void;
}> = ({ item, onOpenFullscreen, onClose }) => {
  const { t } = useAppTranslation('composer');
  const liveQuote = useWorkspaceStore((s) =>
    s.composerQuotes.find((q) => q.id === item.quote.id),
  );
  const quote =
    liveQuote && liveQuote.kind === 'plugin_mention' ? liveQuote : item.quote;
  const title = quote.title || quote.label || item.name;
  const md = (quote.previewMarkdown || quote.resolvedContext || '').trim();
  const canOpenPanel = canOpenPluginMentionInRightPanel(quote);

  return (
    <div className="popover-glass w-[min(400px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border,var(--border))] text-popover-foreground select-none">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--hovercard-hairline)] px-3 py-2 text-[12px]">
        <div className="flex min-w-0 items-center gap-1.5">
          {renderPluginMentionStatusIcon(quote, 'size-3.5')}
          <span className="truncate font-medium text-foreground">{title}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {canOpenPanel ? (
            <button
              type="button"
              data-slot="quick-look-open-plugin-panel"
              onClick={() => {
                if (openPluginMentionInRightPanel(quote)) {
                  onClose();
                }
              }}
              title={t('mediaStack.openInPluginPanel')}
              aria-label={t('mediaStack.openInPluginPanelAria', { name: title })}
              className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <PanelRightOpen className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('mediaStack.openInPluginPanel')}</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={onOpenFullscreen}
            title={t('mediaStack.openFullscreenTitle')}
            aria-label={t('mediaStack.openFullscreenAria', { name: title })}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <ArrowUpRight className="size-[13px]" strokeWidth={1.75} />
          </button>
        </div>
      </div>
      <div className="max-h-[300px] overflow-y-auto bg-[var(--hovercard-well)] p-3 text-[12px] leading-relaxed text-foreground select-text">
        {quote.status === 'resolving' ? (
          <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground select-none">
            <Loader2 className="size-3.5 spin-slow text-emphasis" />
            <span>{t('attachments.resolvingPreview')}</span>
          </div>
        ) : quote.status === 'failed' ? (
          <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
            {quote.errorMessage || t('attachments.resolveFailed')}
          </div>
        ) : md ? (
          <VerdorMarkdown profile="plugin-sdui" content={md} />
        ) : (
          <span className="text-muted-foreground">{t('mediaStack.emptyPreview')}</span>
        )}
      </div>
    </div>
  );
};

// ==============================
// 导出复用 PreviewCard + HoverCardOverlayContent 的 Quick Look 浮卡
// ==============================

/** {@link QuickLookPreviewBubble} 组件输入属性。 */
export interface QuickLookPreviewBubbleProps {
  /** 当前激活的预览目标；为 `null` 时隐藏浮卡。 */
  readonly target: QuickLookActiveTarget | null;
  /** 首选弹出方位：扇形右侧传 `'left'`，网格与时间轴传 `'top'`。 */
  readonly preferredSide?: 'left' | 'top';
  /** 点击右上角大屏图标进入全屏查看器的回调。 */
  readonly onOpenFullscreen: (item: MediaLightboxItem) => void;
  /** 指针移入浮卡时保活预览的回调。 */
  readonly onPointerEnter?: () => void;
  /** 指针移出浮卡时调度关闭的回调。 */
  readonly onPointerLeave?: () => void;
  /** 主动关闭 Quick Look 浮卡的回调。 */
  readonly onClose: () => void;
}

/**
 * `[Renderer]` 复用 `@base-ui/react/preview-card`、`HoverCardOverlayContent` 与现有
 * `ImageHoverCard` / `FileHoverCard` 的锚定 Quick Look 悬浮预览卡片（带 `PreviewCard.Arrow` 指向箭头）。
 */
export const QuickLookPreviewBubble: React.FC<QuickLookPreviewBubbleProps> = ({
  target,
  preferredSide = 'left',
  onOpenFullscreen,
  onPointerEnter,
  onPointerLeave,
  onClose,
}) => {
  const { t } = useAppTranslation('composer');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const insideModal = useIsInsideModal();
  const hoverWasOpenRef = React.useRef(false);
  const isOpen = Boolean(target);

  React.useEffect(() => {
    if (hoverWasOpenRef.current !== isOpen) {
      hoverWasOpenRef.current = isOpen;
      useUiStore.getState().setHoverCardOpen(isOpen);
    }
  }, [isOpen]);

  React.useEffect(
    () => () => {
      if (hoverWasOpenRef.current) {
        hoverWasOpenRef.current = false;
        useUiStore.getState().setHoverCardOpen(false);
      }
    },
    [],
  );

  // Quick Look 浮卡打开时注册捕获期 Escape 关闭，防止透传至下层 ApprovalDock（误拒审批）或 SubagentConversationView（误退视图）
  React.useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const ui = useUiStore.getState();
      if (
        useMediaLightboxStore.getState().open ||
        (!insideModal && ui.modalOpenCount > 0) ||
        ui.commandPaletteOpen
      ) {
        return;
      }
      const eventTarget = event.target as HTMLElement | null;
      if (
        eventTarget?.closest?.(
          '[data-slot="inline-review-comment-textarea"], input, textarea, [contenteditable="true"]',
        )
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [insideModal, isOpen, onClose]);

  const overlayBridge = useHoverCardOverlayBridge({
    open: isOpen,
    closeDelayMs: 200,
    getTriggerElement: () => target?.anchorElement ?? null,
    onRequestClose: onClose,
    minCorridorWidthPx: 420,
  });

  if (!target) return null;

  const { item, anchorElement } = target;
  const popupMotionClass =
    resolvedMotionMode === 'full'
      ? 'transition-[opacity,transform] duration-200 ease-[var(--ease-standard)] data-[starting-style]:opacity-0 data-[starting-style]:scale-[0.985] data-[ending-style]:opacity-0 data-[ending-style]:scale-[0.985]'
      : resolvedMotionMode === 'reduced'
        ? 'transition-opacity duration-100 ease-linear data-[starting-style]:opacity-0 data-[ending-style]:opacity-0'
        : '';

  const renderCardBody = () => {
    switch (item.kind) {
      case 'image':
        return (
          <QuickLookImageAdapter
            key={item.id}
            item={item}
            onOpenFullscreen={() => onOpenFullscreen(item)}
          />
        );
      case 'file':
        return (
          <QuickLookFileAdapter
            key={item.id}
            item={item}
            onOpenFullscreen={() => onOpenFullscreen(item)}
          />
        );
      case 'code_quote':
        return (
          <QuickLookCodeQuoteAdapter
            key={item.id}
            item={item}
            onOpenFullscreen={() => onOpenFullscreen(item)}
          />
        );
      case 'review_comments':
        return (
          <QuickLookReviewHoverCard
            key={item.id}
            item={item}
            onOpenFullscreen={() => onOpenFullscreen(item)}
            onClose={onClose}
          />
        );
      case 'plugin_mention':
        return (
          <QuickLookPluginMentionHoverCard
            key={item.id}
            item={item}
            onOpenFullscreen={() => onOpenFullscreen(item)}
            onClose={onClose}
          />
        );
      case 'browser_annotation':
        return (
          <div
            key={item.id}
            className="popover-glass w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border,var(--border))] text-popover-foreground select-none"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--hovercard-hairline)] px-3 py-2 text-[12px]">
              <div className="flex min-w-0 items-center gap-1.5">
                <MousePointerClick className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} />
                <span className="truncate font-medium text-foreground">{item.name}</span>
              </div>
              <button
                type="button"
                onClick={() => onOpenFullscreen(item)}
                title={t('mediaStack.openFullscreenTitle')}
                aria-label={t('mediaStack.openFullscreenAria', { name: item.name })}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-foreground/[0.06] hover:text-foreground"
              >
                <ArrowUpRight className="size-[13px]" strokeWidth={1.75} />
              </button>
            </div>
            <div className="max-h-[300px] space-y-2 overflow-y-auto bg-[var(--hovercard-well)] p-3 text-xs">
              {item.quote.elementSnapshotDataUrl ? (
                <img
                  src={item.quote.elementSnapshotDataUrl}
                  alt={item.name}
                  className="max-h-[190px] w-full rounded-lg border border-border/70 object-contain"
                />
              ) : null}
              {item.quote.selector ? (
                <div className="rounded bg-card/85 px-2 py-1 font-mono text-[10.5px] text-foreground select-text">
                  {item.quote.selector}
                </div>
              ) : null}
              {item.quote.note ? (
                <p className="text-foreground/90 select-text">{item.quote.note}</p>
              ) : null}
            </div>
          </div>
        );
    }
  };

  return (
    <PreviewCard.Root
      open={isOpen}
      onOpenChange={(nextOpen, eventDetails) => {
        if (!nextOpen && !overlayBridge.shouldSuppressClose(eventDetails)) {
          onClose();
        }
      }}
    >
      <PreviewCard.Portal>
        <PreviewCard.Positioner
          anchor={anchorElement}
          positionMethod="fixed"
          side={preferredSide}
          align="center"
          sideOffset={12}
          collisionPadding={overlayBridge.collisionPadding}
          className={
            insideModal
              ? 'z-[calc(var(--z-modal)+1)] outline-none'
              : 'z-[var(--z-popover)] outline-none'
          }
        >
          <PreviewCard.Popup
            data-slot="quick-look-preview-bubble"
            onPointerEnter={onPointerEnter}
            onPointerLeave={onPointerLeave}
            className={cn(
              'relative outline-none',
              overlayBridge.isElevated ? 'pointer-events-none' : popupMotionClass,
            )}
          >
            {/* 贴靠目标缩略卡片边缘的精准指向小三角箭头（由 Floating UI 自动追踪） */}
            {!overlayBridge.isElevated ? (
              <PreviewCard.Arrow
                data-slot="quick-look-arrow"
                className="z-[1] flex items-center justify-center data-[side=left]:-right-[5px] data-[side=right]:-left-[5px] data-[side=top]:-bottom-[5px] data-[side=bottom]:-top-[5px] data-[side=left]:[&>span]:border-b-0 data-[side=left]:[&>span]:border-l-0 data-[side=right]:[&>span]:border-t-0 data-[side=right]:[&>span]:border-r-0 data-[side=top]:[&>span]:border-t-0 data-[side=top]:[&>span]:border-l-0 data-[side=bottom]:[&>span]:border-r-0 data-[side=bottom]:[&>span]:border-b-0"
              >
                <span
                  aria-hidden="true"
                  className="block size-2.5 rotate-45 border border-[var(--popover-border,var(--border))] bg-popover"
                />
              </PreviewCard.Arrow>
            ) : null}

            <HoverCardOverlayContent
              open={isOpen}
              bridge={overlayBridge}
              dataAttributes={{
                'data-link-hover-card': 'true',
                'data-quick-look-hover-card': 'true',
              }}
              className="outline-none"
            >
              {renderCardBody()}
            </HoverCardOverlayContent>
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
};
