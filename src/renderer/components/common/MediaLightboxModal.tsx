/**
 * `[Renderer]` 幽篁无框全屏媒体与结构化引用大屏查看器（`design/0086`、`spec/0008` 无感顶底栏与留白画布哲学）。
 *
 * @remarks
 * - **无感 Header / Footer**：彻底移除传统横贯全宽的顶栏与底栏分割线，以全视口柔雾留白画布承托内容，
 *   仅在顶部居中放置轻量标题胶囊（自然避让 macOS 左上角红绿灯）、右上角极简关闭钮，底部悬浮紧凑缩放/缩略胶囊；
 * - **图片模式**：支持滚轮缩放（25%–500%）、拖拽平移、双击/按钮切换 `1:1` 原尺寸与重置、左右悬浮翻页与点击画布空白处关闭；
 * - **结构化引用**：审阅意见批次支持大屏逐条原位编辑（`InlineReviewCommentEditor`）与单条删除；
 *   GitHub Issue/PR、代码摘录与文本文件以居中悬浮留白阅读卡呈现（绝不自动跳转文件系统）。
 */

import * as React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { m } from 'motion/react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode2,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MessageSquareQuote,
  Minimize2,
  MousePointerClick,
  PanelRightOpen,
  Pencil,
  RotateCcw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { FileTypeColorIcon } from '@/components/icons';
import { VerdorMarkdown } from '@/components/markdown';
import {
  InlineReviewCommentEditor,
  shouldEnterInlineEditOnBodyClick,
} from '@/components/ui/inline-review-comment-editor';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { SPRING_VELVET_PANEL, resolveVelvetTransition } from '@/lib/motion';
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
  type MediaLightboxBrowserAnnotationItem,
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
// 私有常量与位置格式化辅助
// ==============================

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 5;
const ZOOM_STEP = 0.25;

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
}

function formatReviewLocation(item: PendingReviewComment): string {
  const verSuffix =
    isArtifactReviewComment(item) && item.artifactVersion && item.artifactVersion > 0
      ? ` · v${item.artifactVersion}`
      : '';
  if (item.anchorKind === 'paragraph') {
    const s = Math.max(1, item.startBlock ?? 1);
    const e = Math.max(s, item.endBlock ?? s);
    return `${item.filePath}${verSuffix} · ${e > s ? `§${s}–§${e}` : `§${s}`}`;
  }
  if (isArtifactReviewComment(item) && !(item.startLine > 0)) {
    return `${item.filePath}${verSuffix}`;
  }
  const ln = item.endLine > item.startLine ? `L${item.startLine}–L${item.endLine}` : `L${item.startLine}`;
  return `${item.filePath}${verSuffix}:${ln}`;
}

function renderItemIcon(item: MediaLightboxItem, sizeClass = 'size-3.5'): React.ReactNode {
  switch (item.kind) {
    case 'image':
      return <ImageIcon className={cn(sizeClass, 'shrink-0 text-emphasis')} strokeWidth={1.75} aria-hidden="true" />;
    case 'review_comments':
      return (
        <MessageSquareQuote
          className={cn(sizeClass, 'shrink-0 text-[var(--verdor-lapis)]')}
          strokeWidth={1.8}
          aria-hidden="true"
        />
      );
    case 'plugin_mention':
      return renderPluginMentionStatusIcon(item.quote, sizeClass);
    case 'code_quote':
      return <FileCode2 className={cn(sizeClass, 'shrink-0 text-emphasis')} strokeWidth={1.75} aria-hidden="true" />;
    case 'browser_annotation':
      return (
        <MousePointerClick
          className={cn(sizeClass, 'shrink-0 text-emphasis')}
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    case 'file':
      return <FileTypeColorIcon filePath={item.name} size={15} className="shrink-0" />;
  }
}

// ==============================
// 私有无框图像缩放平移画布
// ==============================

const ImageZoomStage: React.FC<{
  readonly item: MediaLightboxImageItem;
  readonly scale: number;
  readonly actualSize: boolean;
  readonly offset: { readonly x: number; readonly y: number };
  readonly onScaleChange: React.Dispatch<React.SetStateAction<number>>;
  readonly onOffsetChange: React.Dispatch<React.SetStateAction<{ readonly x: number; readonly y: number }>>;
  readonly onToggleActualSize: () => void;
  readonly onNaturalSize: (size: { readonly width: number; readonly height: number } | null) => void;
  readonly onBackdropClose: () => void;
}> = ({
  item,
  scale,
  actualSize,
  offset,
  onScaleChange,
  onOffsetChange,
  onToggleActualSize,
  onNaturalSize,
  onBackdropClose,
}) => {
  const { t } = useAppTranslation('composer');
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const movedRef = React.useRef(false);
  const dragOriginRef = React.useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const asset = useResolvedImageAsset({
    enabled: true,
    initialSrc: item.src,
    localPath: item.localPath,
    baseDir: item.baseDir,
    workspaceRoot: item.workspaceRoot,
    preferFullResolution: true,
  });

  React.useEffect(() => {
    onNaturalSize(null);
  }, [item.id, onNaturalSize]);

  const hasImageStage = !asset.loading && Boolean(asset.src);
  React.useEffect(() => {
    if (!hasImageStage) return;
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const dir = event.deltaY < 0 ? 1 : -1;
      const step = event.ctrlKey || event.metaKey ? 0.12 : 0.18;
      onScaleChange((prev) => clampZoom(prev + dir * step));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [hasImageStage, onScaleChange]);

  const handlePointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLImageElement>) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      movedRef.current = false;
      dragOriginRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: offset.x,
        originY: offset.y,
      };
      setDragging(true);
    },
    [offset.x, offset.y],
  );

  const handlePointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLImageElement>) => {
      const drag = dragOriginRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        movedRef.current = true;
      }
      onOffsetChange({ x: drag.originX + dx, y: drag.originY + dy });
    },
    [onOffsetChange],
  );

  const handlePointerEnd = React.useCallback((event: React.PointerEvent<HTMLImageElement>) => {
    const drag = dragOriginRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragOriginRef.current = null;
    setDragging(false);
  }, []);

  if (asset.loading) {
    return (
      <div
        onClick={onBackdropClose}
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-xs text-muted-foreground select-none"
      >
        <Loader2 className="size-5 spin-slow text-emphasis" aria-hidden="true" />
        <span>{t('mediaStack.loadingPreview')}</span>
      </div>
    );
  }

  if (!asset.src) {
    return (
      <div
        onClick={onBackdropClose}
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-muted-foreground select-none"
      >
        <ImageIcon className="size-8 opacity-50" strokeWidth={1.5} aria-hidden="true" />
        <p className="font-medium text-foreground">{item.name}</p>
        <p>
          {asset.truncated
            ? t('mediaStack.imageTooLargePreview')
            : t('mediaStack.imageLoadUnavailable')}
        </p>
      </div>
    );
  }

  return (
    <div
      ref={stageRef}
      data-slot="media-lightbox-image-stage"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget && !movedRef.current) {
          onBackdropClose();
        }
      }}
      className="relative flex min-h-0 flex-1 select-none items-center justify-center overflow-hidden px-14 pt-16 pb-20"
    >
      <img
        src={asset.src}
        alt={item.name}
        draggable={false}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onDoubleClick={(ev) => {
          ev.stopPropagation();
          onToggleActualSize();
        }}
        onClick={(ev) => ev.stopPropagation()}
        onLoad={(ev) => {
          const img = ev.currentTarget;
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            onNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
          }
        }}
        style={{
          transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
        }}
        className={cn(
          'block shrink-0 origin-center rounded-xl shadow-2xl',
          dragging ? 'cursor-grabbing' : 'cursor-grab',
          actualSize
            ? 'max-h-none max-w-none'
            : 'max-h-[calc(100vh-148px)] max-w-[calc(100vw-112px)] object-contain',
        )}
      />
      {item.unsupportedNotice ? (
        <div className="pointer-events-none absolute bottom-20 left-1/2 -translate-x-1/2 rounded-full border border-amber/40 bg-popover/92 px-3.5 py-1 text-[11.5px] text-foreground shadow-sm backdrop-blur-md">
          {item.unsupportedNotice}
        </div>
      ) : null}
    </div>
  );
};

// ==============================
// 私有居中留白浮卡（审阅批次 / 插件实体 / 代码摘录 / 网页标注 / 文件）
// ==============================

const CenteredFloatingCardShell: React.FC<{
  readonly onBackdropClose: () => void;
  readonly maxWidthClass?: string;
  readonly children: React.ReactNode;
}> = ({ onBackdropClose, maxWidthClass = 'max-w-3xl', children }) => (
  <div
    onClick={(ev) => {
      if (ev.target === ev.currentTarget) onBackdropClose();
    }}
    className="flex min-h-0 flex-1 items-center justify-center overflow-hidden px-14 pt-16 pb-20"
  >
    <div
      onClick={(ev) => ev.stopPropagation()}
      className={cn(
        'popover-glass flex max-h-full w-full flex-col overflow-hidden rounded-2xl border border-[var(--popover-border,var(--border))] text-foreground shadow-2xl',
        maxWidthClass,
      )}
    >
      {children}
    </div>
  </div>
);

/** @internal 供单测直接挂载验证大屏审阅批次原位编辑与删空闭环。 */
export const ReviewBatchStage: React.FC<{
  readonly item: MediaLightboxReviewItem;
  readonly onClose: () => void;
  readonly onRemoveItem: () => void;
}> = ({ item, onClose, onRemoveItem }) => {
  const { t } = useAppTranslation('composer');
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const liveQuote = useWorkspaceStore((s) =>
    s.composerQuotes.find((q) => q.id === item.quote.id),
  );
  const effectiveQuote =
    liveQuote && isReviewCommentsQuote(liveQuote) ? liveQuote : item.quote;
  const reviewItems = effectiveQuote.reviewItems ?? [];

  React.useEffect(() => {
    if (
      item.onUpdateQuote &&
      (!liveQuote || !isReviewCommentsQuote(liveQuote) || (liveQuote.reviewItems?.length ?? 0) === 0)
    ) {
      onRemoveItem();
    }
  }, [item.onUpdateQuote, liveQuote, onRemoveItem]);

  const handleSave = (commentId: string, nextComment: string) => {
    if (!item.onUpdateQuote) return;
    const next = reviewItems.map((entry) =>
      entry.id === commentId ? { ...entry, comment: nextComment } : entry,
    );
    item.onUpdateQuote(effectiveQuote.id, buildReviewQuoteUpdate(next));
    setEditingId(null);
  };

  const handleRemoveSingle = (commentId: string) => {
    const next = reviewItems.filter((entry) => entry.id !== commentId);
    if (next.length === 0) {
      item.onRemoveQuote?.(effectiveQuote.id);
      onRemoveItem();
      return;
    }
    item.onUpdateQuote?.(effectiveQuote.id, buildReviewQuoteUpdate(next));
    setEditingId(null);
  };

  return (
    <CenteredFloatingCardShell onBackdropClose={onClose}>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <div className="mb-3 flex items-center justify-between gap-2 select-none">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="inline-flex h-5 items-center rounded-full bg-[var(--verdor-lapis)]/14 px-2 font-mono text-[11px] font-medium text-[var(--verdor-lapis)] tabular-nums">
              {reviewItems.length}
            </span>
            <span>{t('mediaStack.reviewBatchSummary', { count: reviewItems.length })}</span>
          </div>
          {item.onRemoveQuote ? (
            <button
              type="button"
              onClick={() => {
                item.onRemoveQuote?.(effectiveQuote.id);
                onRemoveItem();
              }}
              className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3.5" strokeWidth={1.75} />
              <span>{t('attachments.removeAllReviewCommentsTitle')}</span>
            </button>
          ) : null}
        </div>

        <ul data-slot="composer-review-quote-list" className="space-y-2.5">
          {reviewItems.map((entry) => {
            const isEditing = editingId === entry.id;
            const loc = formatReviewLocation(entry);
            return (
              <li
                key={entry.id}
                data-slot="composer-review-quote-item"
                data-thread-id={entry.threadId ?? undefined}
                data-target-kind={entry.targetKind ?? undefined}
                className="rounded-xl border border-border/70 bg-card/85 p-3.5"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 select-none">
                  <span
                    className="truncate font-mono text-[11.5px] font-medium text-[var(--verdor-lapis)]"
                    title={loc}
                  >
                    {loc}
                  </span>
                  {!isEditing ? (
                    <div className="flex shrink-0 items-center gap-1">
                      {item.onUpdateQuote ? (
                        <button
                          type="button"
                          data-slot="review-comment-edit-btn"
                          aria-label={t('attachments.editCommentAriaLabel')}
                          onClick={() => setEditingId(entry.id)}
                          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                        >
                          <Pencil className="size-3.5" strokeWidth={1.75} />
                        </button>
                      ) : null}
                      {item.onRemoveQuote || item.onUpdateQuote ? (
                        <button
                          type="button"
                          aria-label={t('attachments.removeCommentAriaLabel')}
                          onClick={() => handleRemoveSingle(entry.id)}
                          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive"
                        >
                          <X className="size-3.5" strokeWidth={1.75} />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {isEditing && item.onUpdateQuote ? (
                  <InlineReviewCommentEditor
                    initialValue={entry.comment}
                    onSave={(nextText) => handleSave(entry.id, nextText)}
                    onCancel={() => setEditingId(null)}
                    onRemove={() => handleRemoveSingle(entry.id)}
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
                      'select-text whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground/95',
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
    </CenteredFloatingCardShell>
  );
};

const PluginMentionStage: React.FC<{
  readonly item: MediaLightboxPluginMentionItem;
  readonly onClose: () => void;
}> = ({ item, onClose }) => {
  const { t } = useAppTranslation('composer');
  const liveQuote = useWorkspaceStore((s) =>
    s.composerQuotes.find((q) => q.id === item.quote.id),
  );
  const quote =
    liveQuote && liveQuote.kind === 'plugin_mention' ? liveQuote : item.quote;
  const content = (quote.previewMarkdown || quote.resolvedContext || '').trim();
  const title = quote.title || quote.label;
  const canOpenPanel = canOpenPluginMentionInRightPanel(quote);
  return (
    <CenteredFloatingCardShell onBackdropClose={onClose}>
      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 select-none">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-muted/85 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {renderPluginMentionStatusIcon(quote, 'size-3')}
              <span>{quote.pluginDisplayName || quote.pluginId}</span>
            </span>
            <span className="text-[14px] font-semibold text-foreground">{title}</span>
          </div>
          {canOpenPanel ? (
            <button
              type="button"
              data-slot="lightbox-open-plugin-panel"
              onClick={() => {
                if (openPluginMentionInRightPanel(quote)) {
                  onClose();
                }
              }}
              aria-label={t('mediaStack.openInPluginPanelAria', { name: title })}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border/75 bg-card/85 px-3 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
            >
              <PanelRightOpen className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('mediaStack.openInPluginPanel')}</span>
            </button>
          ) : null}
        </div>
        {quote.status === 'resolving' ? (
          <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground select-none">
            <Loader2 className="size-4 spin-slow text-emphasis" />
            <span>{t('attachments.resolvingPreview')}</span>
          </div>
        ) : quote.status === 'failed' ? (
          <div className="rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
            {quote.errorMessage || t('attachments.resolveFailed')}
          </div>
        ) : content ? (
          <div className="select-text text-[13px] leading-relaxed text-foreground">
            <VerdorMarkdown profile="plugin-sdui" content={content} />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{t('mediaStack.emptyPreview')}</p>
        )}
      </div>
    </CenteredFloatingCardShell>
  );
};

const CodeQuoteStage: React.FC<{
  readonly item: MediaLightboxCodeQuoteItem;
  readonly onClose: () => void;
}> = ({ item, onClose }) => {
  const { t } = useAppTranslation('common');
  const [copied, setCopied] = React.useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(item.quote.snippet ?? '').catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <CenteredFloatingCardShell onBackdropClose={onClose} maxWidthClass="max-w-4xl">
      <div className="relative min-h-0 flex-1 overflow-auto p-5">
        <button
          type="button"
          onClick={handleCopy}
          className="absolute top-3 right-3 inline-flex h-7 items-center gap-1 rounded-full border border-border/70 bg-popover/90 px-2.5 text-[11px] text-muted-foreground shadow-xs backdrop-blur-md tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          {copied ? <Check className="size-3 text-emphasis" /> : <Copy className="size-3" />}
          <span>{copied ? t('actions.copied') : t('actions.copy')}</span>
        </button>
        <pre className="pr-16 font-mono text-[12.5px] leading-relaxed text-foreground select-text">
          {item.quote.snippet ?? ''}
        </pre>
      </div>
    </CenteredFloatingCardShell>
  );
};

const BrowserAnnotationStage: React.FC<{
  readonly item: MediaLightboxBrowserAnnotationItem;
  readonly onClose: () => void;
}> = ({ item, onClose }) => {
  const { quote } = item;
  return (
    <CenteredFloatingCardShell onBackdropClose={onClose}>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
        {quote.elementSnapshotDataUrl ? (
          <div className="flex items-center justify-center overflow-hidden rounded-xl bg-background/60 p-3">
            <img
              src={quote.elementSnapshotDataUrl}
              alt={quote.label}
              className="max-h-[420px] max-w-full rounded-lg object-contain"
            />
          </div>
        ) : null}
        <div className="space-y-1.5 text-xs">
          {quote.url ? (
            <div className="font-mono text-[11.5px] text-muted-foreground select-text break-all">
              {quote.url}
            </div>
          ) : null}
          {quote.selector ? (
            <div className="rounded-lg bg-muted/50 px-3 py-2 font-mono text-[11.5px] text-foreground select-text">
              {quote.selector}
            </div>
          ) : null}
          {quote.note ? (
            <p className="pt-1 text-[13px] leading-relaxed text-foreground select-text">
              {quote.note}
            </p>
          ) : null}
        </div>
      </div>
    </CenteredFloatingCardShell>
  );
};

const FilePreviewStage: React.FC<{
  readonly item: MediaLightboxFileItem;
  readonly onClose: () => void;
}> = ({ item, onClose }) => {
  const { t } = useAppTranslation('composer');
  const preview = useResolvedTextFilePreview({
    enabled: true,
    name: item.name,
    mimeType: item.mimeType,
    localPath: item.localPath,
    baseDir: item.baseDir,
    workspaceRoot: item.workspaceRoot,
    file: item.file,
  });

  if (preview.loading) {
    return (
      <div
        onClick={onClose}
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-xs text-muted-foreground select-none"
      >
        <Loader2 className="size-5 spin-slow text-emphasis" />
        <span>{t('mediaStack.loadingPreview')}</span>
      </div>
    );
  }

  if (preview.text !== null) {
    return (
      <CenteredFloatingCardShell onBackdropClose={onClose} maxWidthClass="max-w-4xl">
        <div className="min-h-0 flex-1 overflow-auto p-5">
          <pre className="font-mono text-[12.5px] leading-relaxed text-foreground select-text">
            {preview.text}
          </pre>
          {preview.truncated ? (
            <div className="mt-3 text-[11px] text-muted-foreground select-none">
              {t('mediaStack.previewTruncatedNotice')}
            </div>
          ) : null}
        </div>
      </CenteredFloatingCardShell>
    );
  }

  return (
    <CenteredFloatingCardShell onBackdropClose={onClose} maxWidthClass="max-w-md">
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        <div className="relative flex size-24 items-center justify-center rounded-2xl border border-border/80 bg-card shadow-sm select-none">
          <FileTypeColorIcon filePath={item.name} size={42} />
          <span className="absolute -bottom-2 rounded-md border border-border bg-popover px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground shadow-xs">
            {extractFileExtBadge(item.name)}
          </span>
        </div>
        <div className="max-w-full space-y-1">
          <div className="text-[14px] font-medium text-foreground select-text break-all">
            {item.name}
          </div>
          <div className="text-xs text-muted-foreground">
            {[item.metaLabel, item.sizeLabel].filter(Boolean).join(' · ') || item.mimeType || ''}
          </div>
          {item.localPath ? (
            <div className="pt-1 font-mono text-[11px] text-muted-foreground/85 select-text break-all">
              {item.localPath}
            </div>
          ) : null}
        </div>
        {item.allowOpenInFiles && item.localPath ? (
          <button
            type="button"
            onClick={() => {
              useWorkspaceStore.getState().openRightSideForFile(item.localPath!, 0);
              onClose();
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            <ExternalLink className="size-3.5" strokeWidth={1.75} />
            <span>{t('mediaStack.openInFilesPanel')}</span>
          </button>
        ) : null}
      </div>
    </CenteredFloatingCardShell>
  );
};

// ==============================
// 导出全局无感顶底栏大屏查看器宿主
// ==============================

/**
 * `[Renderer]` 挂载于 `WorkbenchShell` 顶层的全局无框大屏查看器（无实体 Header/Footer，浮岛微控件）。
 */
export const GlobalMediaLightboxHost: React.FC = () => {
  const { t } = useAppTranslation(['composer', 'common']);
  const motionMode = useUiStore((s) => s.resolvedMotionMode);
  const open = useMediaLightboxStore((s) => s.open);
  const items = useMediaLightboxStore((s) => s.items);
  const activeIndex = useMediaLightboxStore((s) => s.activeIndex);
  const setActiveIndex = useMediaLightboxStore((s) => s.setActiveIndex);
  const step = useMediaLightboxStore((s) => s.step);
  const removeItem = useMediaLightboxStore((s) => s.removeItem);
  const close = useMediaLightboxStore((s) => s.close);

  const [scale, setScale] = React.useState(1);
  const [actualSize, setActualSize] = React.useState(false);
  const [offset, setOffset] = React.useState({ x: 0, y: 0 });
  const [naturalSize, setNaturalSize] = React.useState<{
    readonly width: number;
    readonly height: number;
  } | null>(null);
  const modalTrackedRef = React.useRef(false);

  const activeItem = items[activeIndex] ?? null;
  const liveActiveTitle = useWorkspaceStore((s) => {
    if (activeItem?.kind === 'review_comments') {
      const matched = s.composerQuotes.find((q) => q.id === activeItem.quote.id);
      return matched && isReviewCommentsQuote(matched) ? matched.label : null;
    }
    if (activeItem?.kind === 'plugin_mention') {
      const matched = s.composerQuotes.find((q) => q.id === activeItem.quote.id);
      return matched && matched.kind === 'plugin_mention' ? matched.title || matched.label : null;
    }
    return null;
  });

  React.useEffect(() => {
    setScale(1);
    setActualSize(false);
    setOffset({ x: 0, y: 0 });
    setNaturalSize(null);
  }, [activeItem?.id, open]);

  React.useEffect(() => {
    if (open && !modalTrackedRef.current) {
      modalTrackedRef.current = true;
      useUiStore.getState().setModalOpen(true);
    } else if (!open && modalTrackedRef.current) {
      modalTrackedRef.current = false;
      useUiStore.getState().setModalOpen(false);
    }
  }, [open]);

  React.useEffect(
    () => () => {
      if (modalTrackedRef.current) {
        modalTrackedRef.current = false;
        useUiStore.getState().setModalOpen(false);
      }
    },
    [],
  );

  // 键盘导航：←/→ 翻页、+/- 缩放、0 重置
  React.useEffect(() => {
    if (!open || !activeItem) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, [contenteditable="true"]')) return;
      if (event.key === 'ArrowLeft' && items.length > 1) {
        event.preventDefault();
        step(-1);
      } else if (event.key === 'ArrowRight' && items.length > 1) {
        event.preventDefault();
        step(1);
      } else if (activeItem.kind === 'image' && (event.key === '+' || event.key === '=')) {
        event.preventDefault();
        setScale((prev) => clampZoom(prev + ZOOM_STEP));
      } else if (activeItem.kind === 'image' && event.key === '-') {
        event.preventDefault();
        setScale((prev) => clampZoom(prev - ZOOM_STEP));
      } else if (activeItem.kind === 'image' && event.key === '0') {
        event.preventDefault();
        setScale(1);
        setActualSize(false);
        setOffset({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeItem, items.length, open, step]);

  if (!open || !activeItem) return null;

  const isImage = activeItem.kind === 'image';
  const subtitle =
    activeItem.kind === 'image'
      ? [
          naturalSize ? `${naturalSize.width} × ${naturalSize.height}` : activeItem.metaLabel,
          activeItem.sizeLabel,
        ]
          .filter(Boolean)
          .join(' · ')
      : activeItem.kind === 'file'
        ? [activeItem.metaLabel, activeItem.sizeLabel].filter(Boolean).join(' · ')
        : activeItem.kind === 'code_quote' && activeItem.lineRange
          ? activeItem.lineRange
          : '';
  const hasGallery = items.length > 1;
  const panelTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_PANEL);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[var(--z-modal)] bg-background/88 backdrop-blur-xl transition-opacity duration-150 ease-out" />
        <Dialog.Popup
          data-slot="media-lightbox-dialog"
          data-item-kind={activeItem.kind}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className="fixed inset-0 z-[var(--z-modal)] flex flex-col overflow-hidden text-foreground outline-none select-none"
        >
          {/* 无感顶部悬浮微胶囊：居中避开 macOS 左上角红绿灯，零整行边框顶栏 */}
          <div className="pointer-events-none fixed inset-x-0 top-3.5 z-[2] flex items-center justify-center px-24">
            <div className="pointer-events-auto popover-glass flex max-w-[min(560px,64vw)] items-center gap-2 rounded-full border border-[var(--popover-border,var(--border))] px-3.5 py-1.5 text-xs shadow-sm">
              {renderItemIcon(activeItem)}
              <Dialog.Title className="truncate font-medium text-foreground">
                {liveActiveTitle || activeItem.name}
              </Dialog.Title>
              {subtitle ? (
                <span className="hidden shrink-0 font-mono text-[11px] text-muted-foreground tabular sm:inline">
                  {subtitle}
                </span>
              ) : null}
              {hasGallery ? (
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground/85 tabular-nums">
                  {activeIndex + 1}/{items.length}
                </span>
              ) : null}
            </div>
          </div>

          {/* 右上角独立极简悬浮操作 */}
          <div className="fixed top-3.5 right-4 z-[2] flex items-center gap-1.5">
            {activeItem.kind === 'file' && activeItem.allowOpenInFiles && activeItem.localPath ? (
              <button
                type="button"
                onClick={() => {
                  useWorkspaceStore.getState().openRightSideForFile(activeItem.localPath!, 0);
                  close();
                }}
                title={t('mediaStack.openInFilesPanel')}
                aria-label={t('mediaStack.openInFilesPanel')}
                className="popover-glass inline-flex size-8 items-center justify-center rounded-full border border-[var(--popover-border,var(--border))] text-muted-foreground shadow-sm tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <ExternalLink className="size-3.5" strokeWidth={1.75} />
              </button>
            ) : null}
            <Dialog.Close
              className="popover-glass inline-flex size-8 items-center justify-center rounded-full border border-[var(--popover-border,var(--border))] text-muted-foreground shadow-sm tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              aria-label={t('mediaStack.closeLightboxAria')}
            >
              <X className="size-4" strokeWidth={1.8} />
            </Dialog.Close>
          </div>

          {/* 左右边缘轻浮翻页钮（仅多条目时出现，零顶栏堆叠） */}
          {hasGallery ? (
            <>
              <button
                type="button"
                onClick={() => step(-1)}
                aria-label={t('mediaStack.prevItemAria')}
                className="popover-glass fixed top-1/2 left-4 z-[2] inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--popover-border,var(--border))] text-muted-foreground opacity-75 shadow-sm tx-fast cursor-pointer hover:bg-accent hover:text-foreground hover:opacity-100"
              >
                <ChevronLeft className="size-4.5" strokeWidth={1.85} />
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                aria-label={t('mediaStack.nextItemAria')}
                className="popover-glass fixed top-1/2 right-4 z-[2] inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--popover-border,var(--border))] text-muted-foreground opacity-75 shadow-sm tx-fast cursor-pointer hover:bg-accent hover:text-foreground hover:opacity-100"
              >
                <ChevronRight className="size-4.5" strokeWidth={1.85} />
              </button>
            </>
          ) : null}

          {/* 全视口主内容舞台 */}
          <m.div
            key={activeItem.id}
            initial={motionMode === 'off' ? false : { opacity: 0, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={panelTransition}
            className="flex min-h-0 flex-1 flex-col"
          >
            {activeItem.kind === 'image' ? (
              <ImageZoomStage
                item={activeItem}
                scale={scale}
                actualSize={actualSize}
                offset={offset}
                onScaleChange={setScale}
                onOffsetChange={setOffset}
                onToggleActualSize={() => {
                  setActualSize((prev) => !prev);
                  setScale(1);
                  setOffset({ x: 0, y: 0 });
                }}
                onNaturalSize={setNaturalSize}
                onBackdropClose={close}
              />
            ) : activeItem.kind === 'review_comments' ? (
              <ReviewBatchStage
                item={activeItem}
                onClose={close}
                onRemoveItem={() => removeItem(activeItem.id)}
              />
            ) : activeItem.kind === 'plugin_mention' ? (
              <PluginMentionStage item={activeItem} onClose={close} />
            ) : activeItem.kind === 'code_quote' ? (
              <CodeQuoteStage item={activeItem} onClose={close} />
            ) : activeItem.kind === 'browser_annotation' ? (
              <BrowserAnnotationStage item={activeItem} onClose={close} />
            ) : (
              <FilePreviewStage item={activeItem} onClose={close} />
            )}
          </m.div>

          {/* 无感底部悬浮浮岛：纯缩略图胶片胶囊 + 图像缩放胶囊，零横贯整行 Footer */}
          {isImage || hasGallery ? (
            <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[2] flex flex-wrap items-center justify-center gap-2 px-6">
              {hasGallery ? (
                <div
                  data-slot="media-lightbox-filmstrip"
                  className="pointer-events-auto popover-glass flex max-w-[min(460px,68vw)] items-center gap-1.5 overflow-x-auto rounded-full border border-[var(--popover-border,var(--border))] px-2.5 py-1.5 shadow-sm"
                >
                  {items.map((entry, idx) => {
                    const selected = idx === activeIndex;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => setActiveIndex(idx)}
                        title={entry.name}
                        aria-label={entry.name}
                        aria-current={selected ? 'true' : undefined}
                        className={cn(
                          'relative flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg border tx-fast cursor-pointer',
                          selected
                            ? 'scale-105 border-primary bg-accent opacity-100 shadow-xs'
                            : 'border-border/60 bg-card/70 opacity-60 hover:border-border hover:opacity-100',
                        )}
                      >
                        {entry.kind === 'image' && entry.src ? (
                          <img
                            src={entry.src}
                            alt=""
                            draggable={false}
                            className="size-full object-cover"
                          />
                        ) : (
                          renderItemIcon(entry, 'size-3.5')
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {isImage ? (
                <div className="pointer-events-auto popover-glass flex items-center gap-0.5 rounded-full border border-[var(--popover-border,var(--border))] px-2 py-1 shadow-sm">
                  <button
                    type="button"
                    onClick={() => setScale((prev) => clampZoom(prev - ZOOM_STEP))}
                    disabled={scale <= ZOOM_MIN}
                    className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={t('common:mermaid.zoomOutAria')}
                    title={t('common:mermaid.zoomOut')}
                  >
                    <ZoomOut className="size-3.5" strokeWidth={1.75} />
                  </button>
                  <span className="min-w-[4.5ch] text-center font-mono text-[11px] text-foreground tabular">
                    {Math.round(scale * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setScale((prev) => clampZoom(prev + ZOOM_STEP))}
                    disabled={scale >= ZOOM_MAX}
                    className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={t('common:mermaid.zoomInAria')}
                    title={t('common:mermaid.zoomIn')}
                  >
                    <ZoomIn className="size-3.5" strokeWidth={1.75} />
                  </button>
                  <span className="mx-0.5 h-3.5 w-px bg-border/70" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => {
                      setActualSize((prev) => !prev);
                      setScale(1);
                      setOffset({ x: 0, y: 0 });
                    }}
                    aria-pressed={actualSize}
                    title={actualSize ? t('mediaStack.fitWindow') : t('mediaStack.actualSize')}
                    aria-label={actualSize ? t('mediaStack.fitWindow') : t('mediaStack.actualSize')}
                    className={cn(
                      'inline-flex size-7 items-center justify-center rounded-full tx-fast cursor-pointer hover:bg-accent hover:text-foreground',
                      actualSize ? 'bg-accent text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {actualSize ? (
                      <Minimize2 className="size-3.5" strokeWidth={1.75} />
                    ) : (
                      <Maximize2 className="size-3.5" strokeWidth={1.75} />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScale(1);
                      setActualSize(false);
                      setOffset({ x: 0, y: 0 });
                    }}
                    className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                    aria-label={t('common:mermaid.resetViewAria')}
                    title={t('common:mermaid.resetViewTitle')}
                  >
                    <RotateCcw className="size-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
