/**
 * `[Renderer]` 对话时间轴用户消息气泡上方的横向多媒体堆叠组件（`design/0086`）。
 *
 * @remarks
 * - 用户已发送的图片与文件附件统一上移至文字气泡上方横向微错叠展示（气泡内部仅保留文字与审阅卡片）；
 * - 单张附件直接呈现稍大略缩卡：悬停 1.2s 或按空格弹出带指向箭头的 Quick Look 预览，点击直接进入大屏查看器；
 * - 多张附件常态横向微重叠堆叠：悬停 2s 或直接点击原地展开（`<= 8` 张横向摊开，`> 8` 张切换网格），
 *   展开后悬停 1.2s / 按空格触发 Quick Look 预览，再点击卡片进入全屏大屏查看器（绝不误触右侧文件系统打开图片）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import { ChevronUp } from 'lucide-react';
import { isImageFilePath } from '@/components/common/mediaAssetLoader';
import {
  openMediaLightbox,
  useMediaLightboxStore,
  type MediaLightboxItem,
} from '@/components/common/mediaLightbox.store';
import { MediaStackThumbCard } from '@/components/common/MediaStackThumbCard';
import {
  QuickLookPreviewBubble,
  useQuickLookController,
} from '@/components/common/QuickLookPreviewBubble';
import type { TimelineAttachment } from '@/entities/timeline/types';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { SPRING_VELVET_CARD, resolveVelvetTransition } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useSessionEffectiveWorkspaceRoot } from './sessionWorkspaceRootContext';

// ==============================
// 导出常量与属性契约
// ==============================

/** 时间轴气泡上方横向堆叠悬停自动展开的停留时长（毫秒）。 */
export const TIMELINE_STACK_HOVER_EXPAND_MS = 2000;
/** 超过该数量展开时自动切为网格视图。 */
export const TIMELINE_STACK_GRID_THRESHOLD = 8;

/** {@link TimelineMediaStack} 组件属性。 */
export interface TimelineMediaStackProps {
  /** 用户该条消息附带的图片与文件附件列表。 */
  readonly attachments: readonly TimelineAttachment[];
  /** 可选覆盖工作区根目录（用于解析相对路径本地文件与图片预览）。 */
  readonly workspaceRoot?: string;
  /** 附加到外层堆叠容器的样式类名。 */
  readonly className?: string;
}

// ==============================
// 私有体积格式化与条目映射辅助
// ==============================

function formatTimelineAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isTimelineAttachmentImage(att: TimelineAttachment): boolean {
  return (
    att.kind === 'ATTACHMENT_KIND_IMAGE' ||
    att.mimeType.toLowerCase().startsWith('image/') ||
    isImageFilePath(att.name)
  );
}

const COLLAPSED_HORIZONTAL_ROTATIONS = [-3, 2, -1.5, 2.5, -2] as const;

// ==============================
// 导出时间轴横向堆叠组件
// ==============================

/**
 * `[Renderer]` 渲染于用户消息文字气泡上方的横向多媒体/附件堆叠条。
 */
export const TimelineMediaStack: React.FC<TimelineMediaStackProps> = ({
  attachments,
  workspaceRoot,
  className,
}) => {
  const { t: tChat } = useAppTranslation('chat');
  const { t: tComposer } = useAppTranslation('composer');
  const motionMode = useUiStore((s) => s.resolvedMotionMode);
  const storeWorkspaceRoot = useSessionEffectiveWorkspaceRoot();
  const sessionCwd = useSessionStore(
    (s) => s.view?.session?.effectiveCwd || s.view?.session?.workspaceRoot || '',
  );
  const effectiveWorkspaceRoot =
    (workspaceRoot ?? (storeWorkspaceRoot || sessionCwd)).trim() || undefined;
  const [expanded, setExpanded] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const hoverExpandTimerRef = React.useRef<number | null>(null);

  const isSingle = attachments.length === 1;
  const isInteractiveOpen = isSingle || expanded;
  const quickLookCtrl = useQuickLookController({ enabled: isInteractiveOpen });

  const clearHoverExpandTimer = React.useCallback(() => {
    if (hoverExpandTimerRef.current !== null) {
      window.clearTimeout(hoverExpandTimerRef.current);
      hoverExpandTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => () => clearHoverExpandTimer(), [clearHoverExpandTimer]);

  // 展开态下点击外部或按 Escape 自动收起回横向堆叠
  React.useEffect(() => {
    if (!expanded || isSingle) return;
    const onPointerDown = (event: PointerEvent) => {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
      const keepOpen = path.some((node) => {
        if (!(node instanceof Element)) return false;
        if (containerRef.current?.contains(node)) return true;
        const slot = node.getAttribute('data-slot');
        return slot === 'quick-look-preview-bubble' || slot === 'media-lightbox-dialog';
      });
      if (!keepOpen) {
        quickLookCtrl.dismissQuickLook();
        setExpanded(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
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
        target?.closest?.(
          '[data-slot="inline-review-comment-textarea"], input, textarea, [contenteditable="true"]',
        )
      ) {
        return;
      }
      if (quickLookCtrl.quickLook) {
        event.preventDefault();
        event.stopPropagation();
        quickLookCtrl.dismissQuickLook();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [expanded, isSingle, quickLookCtrl]);

  const mappedItems = React.useMemo(() => {
    return attachments.map((att, idx) => {
      const isImage = isTimelineAttachmentImage(att);
      const sizeLabel = formatTimelineAttachmentSize(att.sizeBytes);
      const localPath = (att.localPath ?? '').trim();
      const typeLabel =
        att.kind === 'ATTACHMENT_KIND_FILE_LINK'
          ? tChat('message.attachmentLocalPath')
          : isImage
            ? tChat('message.attachmentImage')
            : tChat('message.attachmentFile');
      const subtitle = [typeLabel, sizeLabel].filter(Boolean).join(' · ');

      const lightboxItem: MediaLightboxItem = isImage
        ? {
            id: `tl-att-${idx}-${att.name}`,
            kind: 'image',
            name: att.name,
            src: att.thumbnailDataUrl || undefined,
            localPath: localPath || undefined,
            workspaceRoot: effectiveWorkspaceRoot,
            sizeLabel,
            metaLabel: typeLabel,
            mimeType: att.mimeType,
          }
        : {
            id: `tl-att-${idx}-${att.name}`,
            kind: 'file',
            name: att.name,
            localPath: localPath || undefined,
            workspaceRoot: effectiveWorkspaceRoot,
            sizeLabel,
            metaLabel: typeLabel,
            mimeType: att.mimeType,
            allowOpenInFiles: Boolean(localPath),
          };

      return {
        att,
        idx,
        isImage,
        localPath,
        typeLabel,
        subtitle,
        lightboxItem,
      };
    });
  }, [attachments, effectiveWorkspaceRoot, tChat]);

  if (mappedItems.length === 0) return null;

  const allLightboxItems = mappedItems.map((entry) => entry.lightboxItem);
  const transition = resolveVelvetTransition(motionMode, SPRING_VELVET_CARD);
  const isGridMode = mappedItems.length > TIMELINE_STACK_GRID_THRESHOLD;

  const openFullscreenAt = (index: number) => {
    quickLookCtrl.dismissQuickLook();
    openMediaLightbox(allLightboxItems, index);
  };

  // 单附件场景：直接展示略大精致略缩卡，点击即大屏预览（支持 1.2s 悬停 / 空格 Quick Look）
  if (isSingle) {
    const single = mappedItems[0]!;
    return (
      <div
        ref={containerRef}
        data-slot="user-message-attachments"
        data-timeline-media-mode="single"
        className={cn('mb-1.5 flex justify-end select-none', className)}
      >
        <button
          type="button"
          data-slot="user-message-attachment"
          data-attachment-kind={single.att.kind}
          data-open-file={!single.isImage && Boolean(single.localPath) ? 'true' : undefined}
          data-quick-look-trigger="true"
          title={single.localPath || single.att.name}
          aria-label={tComposer('mediaStack.openFullscreenAria', { name: single.att.name })}
          onMouseEnter={(e) =>
            quickLookCtrl.handleItemEnter(single.lightboxItem, e.currentTarget)
          }
          onMouseLeave={() => quickLookCtrl.handleItemLeave(single.lightboxItem.id)}
          onFocus={(e) =>
            quickLookCtrl.handleItemEnter(single.lightboxItem, e.currentTarget)
          }
          onBlur={() => quickLookCtrl.handleItemLeave(single.lightboxItem.id)}
          onClick={() => openFullscreenAt(0)}
          className={cn(
            'group relative flex cursor-pointer items-center overflow-hidden rounded-xl border border-border/85 bg-card text-left shadow-sm tx-fast hover:border-ring/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            single.isImage ? 'h-[76px] w-[96px] p-0' : 'max-w-[260px] gap-2.5 py-1.5 pr-3 pl-1.5',
          )}
        >
          {single.isImage ? (
            <>
              <MediaStackThumbCard
                item={single.lightboxItem}
                size="lg"
                className="size-full rounded-none border-0 shadow-none transition-transform duration-150 ease-out group-hover:scale-[1.03]"
              />
              <span className="sr-only">
                {single.att.name} · {single.subtitle}
              </span>
            </>
          ) : (
            <>
              <MediaStackThumbCard item={single.lightboxItem} size="sm" className="shadow-none" />
              <div className="min-w-0 leading-tight">
                <div className="max-w-[170px] truncate text-[12px] font-medium text-foreground">
                  {single.att.name}
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                  {single.subtitle}
                </div>
              </div>
            </>
          )}
        </button>

        <QuickLookPreviewBubble
          target={quickLookCtrl.quickLook}
          preferredSide="top"
          onOpenFullscreen={() => openFullscreenAt(0)}
          onPointerEnter={quickLookCtrl.handleBubbleEnter}
          onPointerLeave={quickLookCtrl.handleBubbleLeave}
          onClose={quickLookCtrl.dismissQuickLook}
        />
      </div>
    );
  }

  // 多附件收起态：气泡上方横向微重叠堆叠（hover 2s 或点击展开）
  if (!expanded) {
    const previewSlice = mappedItems.slice(0, 5);
    return (
      <div
        ref={containerRef}
        data-slot="user-message-attachments"
        data-timeline-media-mode="collapsed-stack"
        className={cn('mb-1.5 flex justify-end select-none', className)}
      >
        <button
          type="button"
          data-slot="timeline-media-stack-trigger"
          aria-expanded={false}
          aria-label={tComposer('mediaStack.expandTimelineAria', { count: mappedItems.length })}
          onMouseEnter={() => {
            clearHoverExpandTimer();
            hoverExpandTimerRef.current = window.setTimeout(() => {
              hoverExpandTimerRef.current = null;
              setExpanded(true);
            }, TIMELINE_STACK_HOVER_EXPAND_MS);
          }}
          onMouseLeave={clearHoverExpandTimer}
          onClick={() => {
            clearHoverExpandTimer();
            setExpanded(true);
          }}
          className="group relative flex cursor-pointer items-center rounded-2xl py-1 pr-2 pl-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {previewSlice.map((entry, idx) => {
            const rot = COLLAPSED_HORIZONTAL_ROTATIONS[idx % COLLAPSED_HORIZONTAL_ROTATIONS.length]!;
            return (
              <span
                key={entry.lightboxItem.id}
                data-slot="user-message-attachment"
                data-attachment-kind={entry.att.kind}
                data-open-file={!entry.isImage && Boolean(entry.localPath) ? 'true' : undefined}
                style={{
                  transform: `rotate(${rot}deg)`,
                  zIndex: idx + 1,
                }}
                className="relative -ml-6 first:ml-0 transition-transform duration-200 ease-out group-hover:-ml-4 group-hover:first:ml-0"
              >
                <MediaStackThumbCard
                  item={entry.lightboxItem}
                  size="lg"
                  className="size-16 shadow-md"
                />
                <span className="sr-only">
                  {entry.att.name} · {entry.subtitle}
                </span>
              </span>
            );
          })}
          <span
            aria-hidden="true"
            className="absolute right-0 bottom-0 z-[6] flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 font-mono text-[10.5px] font-semibold leading-none text-background shadow-sm tabular-nums"
          >
            {mappedItems.length}
          </span>
        </button>
      </div>
    );
  }

  // 多附件展开态：<= 8 横向摊开，> 8 网格面板；展开下悬停 1.2s/空格出 Quick Look，再点击进入全屏大屏
  return (
    <m.div
      ref={containerRef}
      data-slot="user-message-attachments"
      data-timeline-media-mode={isGridMode ? 'expanded-grid' : 'expanded-row'}
      initial={motionMode === 'off' ? false : { opacity: 0.6, scale: 0.96, y: 4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={transition}
      className={cn(
        'mb-2 flex max-w-[min(86%,540px)] flex-col items-end gap-1.5 select-none',
        isGridMode &&
          'rounded-2xl border border-border bg-popover/92 p-3 shadow-lg backdrop-blur-xl',
        className,
      )}
    >
      <div
        className={cn(
          isGridMode
            ? 'grid w-full grid-cols-3 gap-2.5 sm:grid-cols-4'
            : 'flex flex-wrap items-start justify-end gap-2',
        )}
      >
        {mappedItems.map((entry, idx) => (
          <button
            key={entry.lightboxItem.id}
            type="button"
            data-slot="user-message-attachment"
            data-attachment-kind={entry.att.kind}
            data-open-file={!entry.isImage && Boolean(entry.localPath) ? 'true' : undefined}
            data-quick-look-trigger="true"
            title={entry.localPath || entry.att.name}
            aria-label={tComposer('mediaStack.openFullscreenAria', { name: entry.att.name })}
            onMouseEnter={(e) =>
              quickLookCtrl.handleItemEnter(entry.lightboxItem, e.currentTarget)
            }
            onMouseLeave={() => quickLookCtrl.handleItemLeave(entry.lightboxItem.id)}
            onFocus={(e) =>
              quickLookCtrl.handleItemEnter(entry.lightboxItem, e.currentTarget)
            }
            onBlur={() => quickLookCtrl.handleItemLeave(entry.lightboxItem.id)}
            onClick={() => openFullscreenAt(idx)}
            className="group flex w-[84px] cursor-pointer flex-col items-center gap-1 rounded-xl p-1 text-center tx-fast hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <MediaStackThumbCard
              item={entry.lightboxItem}
              size="lg"
              className="transition-transform duration-150 ease-out group-hover:scale-[1.04]"
            />
            <span className="max-w-full truncate rounded-full px-1.5 py-px text-[10.5px] font-medium text-foreground/90">
              {entry.att.name}
            </span>
            <span className="sr-only">{entry.subtitle}</span>
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => {
          quickLookCtrl.dismissQuickLook();
          setExpanded(false);
        }}
        aria-label={tComposer('mediaStack.collapseTimelineAria')}
        className="inline-flex h-6 items-center gap-1 rounded-full border border-border/75 bg-card/85 px-2 text-[10.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
      >
        <ChevronUp className="size-3" strokeWidth={2} />
        <span>{tComposer('attachments.collapse')}</span>
      </button>

      <QuickLookPreviewBubble
        target={quickLookCtrl.quickLook}
        preferredSide="top"
        onOpenFullscreen={(item) => {
          const idx = mappedItems.findIndex((entry) => entry.lightboxItem.id === item.id);
          openFullscreenAt(idx >= 0 ? idx : 0);
        }}
        onPointerEnter={quickLookCtrl.handleBubbleEnter}
        onPointerLeave={quickLookCtrl.handleBubbleLeave}
        onClose={quickLookCtrl.dismissQuickLook}
      />
    </m.div>
  );
};
