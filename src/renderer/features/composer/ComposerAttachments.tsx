/**
 * `[Renderer]` 输入舱右侧统一媒体与结构化引用堆叠坞（垂直笔直向上纯缩略图列 / 网格 + Quick Look + 大屏查看器，`design/0086`）。
 *
 * @remarks
 * - 彻底废弃输入舱顶部托盘（`composer-attachments-tray`），所有外部图片、外部文件、审阅意见批次、
 *   GitHub Issue/PR 插件引用、代码摘录与网页标注全部收口于正文右侧自然微错叠卡片堆；
 * - 一次发布的审阅意见保留为 1 张独立审阅卡（带条数角标），多次发布独立并存；
 * - 点击堆叠按数量自适应展开：`<= 8` 张采用垂直笔直向上纯缩略图列（Fan），`> 8` 张自动切至毛玻璃网格（Grid）；
 * - 展开后悬停 1.2s 或按空格键（`Space`）弹出带指向箭头的 Quick Look 大略缩浮卡；直接点击卡片进入全屏大屏查看器（绝不跳转文件系统）。
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import { m } from 'motion/react';
import { ChevronDown, X } from 'lucide-react';
import {
  extractFileLineRangeFromPath,
  formatFileLineRangeLabel,
  hasExplicitLineRangeInText,
} from '@shared/types/index';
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
import {
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
} from '@/components/label-drag';
import { createInlineLabelPresentation } from '@/features/link-preview/resolveLabelPresentation';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { SPRING_VELVET_CARD, resolveVelvetTransition } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import {
  isReviewCommentsQuote,
  type CodeComposerQuote,
  type ComposerQuote,
  type ReviewCommentsComposerQuote,
} from '@/stores/workspace.store';
import { formatAttachmentBytes } from './composerDraft';

export { formatAttachmentBytes };

// ==============================
// 导出常量与外部附件/堆叠契约
// ==============================

/** 右侧堆叠超过该阈值后，点击默认由垂直笔直向上纯缩略图列（Fan）自动切换为网格（Grid，`design/0086`）。 */
export const COMPOSER_STACK_GRID_THRESHOLD = 8;

/**
 * 拖入、粘贴或经 `+` 菜单上传的真实外部附件条目（统一收口于正文右侧堆叠坞）。
 */
export interface ExternalAttachmentItem {
  /** 本地唯一标识。 */
  readonly id: string;
  /** 附件类别：图片或常规外部文件。 */
  readonly kind: 'image' | 'file';
  /** 原始文件名。 */
  readonly name: string;
  /** 可读体积字符串（如 `'312 KB'`）。 */
  readonly sizeLabel: string;
  /** 可选类型或尺寸副标（如 `'1440×900'`、`'PDF'`）。 */
  readonly metaLabel?: string;
  /** 可选本地预览 Data URL / Object URL（图片缩略图用）。 */
  readonly previewUrl?: string;
  /** 可选本机磁盘绝对路径（由 Electron `webUtils.getPathForFile` 提取，供压缩包/大文件走路径链接）。 */
  readonly localPath?: string;
  /** 标识该外部文件位于当前工作区/已挂载仓内（发送时自动归一化并入 `@mention` 零拷贝引用）。 */
  readonly isWorkspaceFile?: boolean;
  /** 原始浏览器 `File` 对象引用（供多模态图片或轻量文档编码消费）。 */
  readonly file?: File;
}

import type { ComposerImageSupportStatus } from './providerCatalog';

/**
 * {@link ComposerAttachments} 组件的输入属性。
 */
export interface ComposerAttachmentsProps {
  /** 从外部拖入、粘贴或上传的真实图片与文件附件列表。 */
  externalFiles?: readonly ExternalAttachmentItem[];
  /** 点击移除单个外部附件时触发。 */
  onRemoveExternalFile?: (attachmentId: string) => void;
  /** 当前 Provider 是否支持多模态图像输入（不支持时诚实提示仅作非图像附件）。 */
  supportsMultimodalImage?: boolean;
  /** 可选：Provider 硬门禁 × Model 软提示双层裁决结果（缺省时由 `supportsMultimodalImage` 推导）。 */
  imageSupportStatus?: ComposerImageSupportStatus;
  /** 从右侧工作区视图回注的审阅意见批次、GitHub/扩展实体引用、代码摘录与网页标注。 */
  quotes?: readonly ComposerQuote[];
  /** 更新待发送审阅意见等结构化引用载荷时触发（BUG 0176 / 0177）。 */
  onUpdateQuote?: (
    quoteId: string,
    patch:
      | Partial<Omit<CodeComposerQuote, 'id' | 'kind'>>
      | Partial<Omit<ReviewCommentsComposerQuote, 'id' | 'kind'>>,
  ) => void;
  /** 点击引用移除按钮时触发。 */
  onRemoveQuote?: (quoteId: string) => void;
  /** 所属输入舱投放区唯一标识（用于拖拽拎出附件/摘录时豁免自源重投，`design/0084`）。 */
  originContainerId?: string;
  /** 是否处于发送锁定或只读禁用态（禁用时不挂载可移除拖拽契约）。 */
  disabled?: boolean;
  /** 从顶部回收坞撤回被移除的外部附件时的恢复回调。 */
  onRestoreExternalFile?: (attachment: ExternalAttachmentItem, index: number) => void;
  /** 从顶部回收坞撤回被移除的代码/审阅引用摘录时的恢复回调。 */
  onRestoreQuote?: (quote: ComposerQuote) => void;
}

// ==============================
// 私有统一堆叠条目建模与自然错叠几何计算
// ==============================

interface ComposerStackEntry {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly badgeText?: string;
  readonly warningTone?: boolean;
  readonly lightboxItem: MediaLightboxItem;
  readonly onRemove?: () => void;
  readonly onStartDrag: (event: React.PointerEvent<HTMLElement>) => void;
}

function resolveCodeQuoteDisplay(quote: CodeComposerQuote | ReviewCommentsComposerQuote): {
  readonly displayName: string;
  readonly lineRange?: string;
} {
  const parsedFromLabel = extractFileLineRangeFromPath(quote.label);
  const rawStart = 'startLine' in quote ? quote.startLine : undefined;
  const rawEnd = 'endLine' in quote ? quote.endLine : undefined;
  const effectiveStart = rawStart ?? parsedFromLabel?.startLine;
  const effectiveEnd = rawEnd ?? parsedFromLabel?.endLine;
  const formattedRange = formatFileLineRangeLabel(effectiveStart, effectiveEnd);
  const cleanPath = (quote.filePath || '').trim().replace(/\\/g, '/');
  const baseName = cleanPath.split('/').filter(Boolean).pop() || cleanPath;
  const labelWithoutLine = quote.label
    .trim()
    .replace(/(?:#L\d+(?:C\d+)?(?:[-–]L?\d+(?:C\d+)?)?|:(?:L?\d+(?:[-–]L?\d+|:\d+)?))$/i, '')
    .trim();
  const labelMatchesPath =
    !labelWithoutLine ||
    labelWithoutLine.replace(/\\/g, '/') === cleanPath ||
    labelWithoutLine.replace(/\\/g, '/') === baseName;

  if (formattedRange) {
    const displayName = labelMatchesPath
      ? baseName || labelWithoutLine || quote.label
      : hasExplicitLineRangeInText(quote.label, effectiveStart)
        ? labelWithoutLine || baseName || quote.label
        : quote.label;
    return { displayName, lineRange: formattedRange };
  }
  return {
    displayName:
      baseName && quote.label.trim().replace(/\\/g, '/') === cleanPath ? baseName : quote.label,
  };
}

/** 模拟自然随意堆叠摞起来的微倾与偏移参数（最多展示顶部 3 层）。 */
function getCollapsedPileTransform(indexFromBack: number, visibleCount: number): React.CSSProperties {
  if (visibleCount <= 1) {
    return { transform: 'rotate(-1.5deg)', zIndex: 3 };
  }
  if (visibleCount === 2) {
    return indexFromBack === 0
      ? { transform: 'translate(-5px, -2px) rotate(-7deg)', zIndex: 1 }
      : { transform: 'translate(2px, 1px) rotate(2deg)', zIndex: 2 };
  }
  if (indexFromBack === 0) {
    return { transform: 'translate(-7px, -3px) rotate(-9deg)', zIndex: 1 };
  }
  if (indexFromBack === 1) {
    return { transform: 'translate(5px, -2px) rotate(6deg)', zIndex: 2 };
  }
  return { transform: 'translate(0px, 1px) rotate(-1.5deg)', zIndex: 3 };
}

// ==============================
// 导出输入舱右侧统一媒体与引用堆叠组件
// ==============================

/**
 * `[Renderer]` 输入舱正文右侧的统一媒体/附件/审阅/扩展引用堆叠坞。
 */
export function ComposerAttachments({
  externalFiles = [],
  onRemoveExternalFile,
  supportsMultimodalImage = true,
  imageSupportStatus,
  quotes = [],
  onUpdateQuote,
  onRemoveQuote,
  originContainerId,
  disabled = false,
  onRestoreExternalFile,
  onRestoreQuote,
}: ComposerAttachmentsProps) {
  const { t } = useAppTranslation('composer');
  const effectiveImageStatus: ComposerImageSupportStatus =
    imageSupportStatus ?? (supportsMultimodalImage ? 'supported' : 'provider_unsupported');
  const motionMode = useUiStore((s) => s.resolvedMotionMode);
  const [expanded, setExpanded] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const overlayRef = React.useRef<HTMLDivElement | null>(null);
  const [anchorRect, setAnchorRect] = React.useState<DOMRect | null>(null);
  const quickLookCtrl = useQuickLookController({ enabled: expanded });
  const dismissQuickLook = quickLookCtrl.dismissQuickLook;

  const visibleQuotes = React.useMemo(
    () => quotes.filter((quote) => (quote.kind as string) !== 'file'),
    [quotes],
  );

  const stackEntries = React.useMemo<ComposerStackEntry[]>(() => {
    const out: ComposerStackEntry[] = [];

    externalFiles.forEach((att, idx) => {
      const imageUnsupported = att.kind === 'image' && effectiveImageStatus !== 'supported';
      const fileType = att.isWorkspaceFile
        ? t('attachments.typeWorkspaceRef')
        : att.kind === 'file' && att.localPath
          ? t('attachments.typeLocalPath')
          : att.metaLabel;
      const unsupportedNotice = imageUnsupported
        ? effectiveImageStatus === 'model_unsupported'
          ? t('attachments.modelImageUnsupported')
          : att.localPath
            ? t('attachments.imageUnsupportedWithPath')
            : t('attachments.imageUnsupported')
        : undefined;
      const subtitle = unsupportedNotice || [fileType, att.sizeLabel].filter(Boolean).join(' · ');

      const lightboxItem: MediaLightboxItem =
        att.kind === 'image'
          ? {
              id: `ext:${att.id}`,
              kind: 'image',
              name: att.name,
              src: att.previewUrl,
              localPath: att.localPath,
              sizeLabel: att.sizeLabel,
              metaLabel: att.metaLabel,
              mimeType: att.file?.type,
              unsupportedNotice,
            }
          : {
              id: `ext:${att.id}`,
              kind: 'file',
              name: att.name,
              localPath: att.localPath,
              sizeLabel: att.sizeLabel,
              metaLabel: fileType,
              mimeType: att.file?.type,
              file: att.file,
              allowOpenInFiles: Boolean(att.localPath),
            };

      out.push({
        id: `ext:${att.id}`,
        title: att.name,
        subtitle,
        warningTone: imageUnsupported,
        lightboxItem,
        onRemove: onRemoveExternalFile ? () => onRemoveExternalFile(att.id) : undefined,
        onStartDrag: (event) => {
          if (disabled || !onRemoveExternalFile) return;
          const target = event.target as HTMLElement | null;
          if (target?.closest?.('button[data-attachment-remove="true"]')) return;
          dismissQuickLook();
          const targetKey = `${att.kind === 'image' ? 'img' : 'file'}:${att.localPath || att.name}`;
          startPendingLabelDrag(event, {
            sourceId: `composer-attachment:${originContainerId || 'composer'}:${att.id}`,
            presentation: createInlineLabelPresentation({
              kind: att.kind === 'image' ? 'image' : 'file',
              displayName: att.name,
              targetKey,
            }),
            chipPayload: { targetKey, displayName: att.name },
            compact: true,
            discard: {
              kind: 'composer-attachment',
              originContainerId,
              itemLabel: att.name,
              confirmHint: t('trash.removeAttachment'),
              onDiscard: () => {
                onRemoveExternalFile(att.id);
                return onRestoreExternalFile ? () => onRestoreExternalFile(att, idx) : undefined;
              },
            },
          });
        },
      });
    });

    for (const quote of visibleQuotes) {
      const makeQuoteDrag = (displayName: string, lineRange?: string) => (
        event: React.PointerEvent<HTMLElement>,
      ) => {
        if (disabled || !onRemoveQuote) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest?.('button[data-attachment-remove="true"]')) return;
        dismissQuickLook();
        const isPlugin = quote.kind === 'plugin_mention';
        const filePath = 'filePath' in quote && quote.filePath ? quote.filePath : displayName;
        const targetKey = isPlugin ? `plugin:${quote.id}` : `diff:${filePath}`;
        startPendingLabelDrag(event, {
          sourceId: `composer-quote:${originContainerId || 'composer'}:${quote.id}`,
          presentation: createInlineLabelPresentation({
            kind: isPlugin ? 'plugin' : 'diff',
            displayName,
            ...(lineRange ? { lineRange } : {}),
            targetKey,
          }),
          chipPayload: { targetKey, displayName },
          compact: true,
          discard: {
            kind: 'composer-quote',
            originContainerId,
            itemLabel: displayName,
            confirmHint: t('trash.removeQuote'),
            onDiscard: () => {
              onRemoveQuote(quote.id);
              return onRestoreQuote ? () => onRestoreQuote(quote) : undefined;
            },
          },
        });
      };

      if (isReviewCommentsQuote(quote) && quote.reviewItems && quote.reviewItems.length > 0) {
        const count = quote.reviewItems.length;
        const firstPath = quote.reviewItems[0]?.filePath ?? '';
        out.push({
          id: `quote:${quote.id}`,
          title: quote.label,
          subtitle: firstPath ? `${firstPath}${count > 1 ? ` · ${count}` : ''}` : '',
          badgeText: t('mediaStack.kindReviewBadge'),
          lightboxItem: {
            id: `quote:${quote.id}`,
            kind: 'review_comments',
            name: quote.label,
            quote,
            onUpdateQuote: onUpdateQuote
              ? (qId, patch) => onUpdateQuote(qId, patch)
              : undefined,
            onRemoveQuote,
          },
          onRemove: onRemoveQuote ? () => onRemoveQuote(quote.id) : undefined,
          onStartDrag: makeQuoteDrag(quote.label),
        });
        continue;
      }

      if (quote.kind === 'plugin_mention') {
        const title = quote.title || quote.label;
        const badge = quote.pluginDisplayName || quote.pluginId;
        const subtitle =
          quote.status === 'resolving'
            ? t('attachments.resolvingPreview')
            : quote.status === 'failed'
              ? quote.errorMessage || t('attachments.resolveFailed')
              : badge;
        out.push({
          id: `quote:${quote.id}`,
          title,
          subtitle,
          badgeText: badge,
          warningTone: quote.status === 'failed',
          lightboxItem: {
            id: `quote:${quote.id}`,
            kind: 'plugin_mention',
            name: title,
            quote,
            onRemoveQuote,
          },
          onRemove: onRemoveQuote ? () => onRemoveQuote(quote.id) : undefined,
          onStartDrag: makeQuoteDrag(title),
        });
        continue;
      }

      if (quote.kind === 'browser_annotation') {
        out.push({
          id: `quote:${quote.id}`,
          title: quote.label,
          subtitle: quote.selector || quote.url,
          badgeText: t('mediaStack.kindBrowserBadge'),
          lightboxItem: {
            id: `quote:${quote.id}`,
            kind: 'browser_annotation',
            name: quote.label,
            quote,
            onRemoveQuote,
          },
          onRemove: onRemoveQuote ? () => onRemoveQuote(quote.id) : undefined,
          onStartDrag: makeQuoteDrag(quote.label),
        });
        continue;
      }

      const { displayName, lineRange } = resolveCodeQuoteDisplay(quote);
      out.push({
        id: `quote:${quote.id}`,
        title: lineRange ? `${displayName}:${lineRange}` : displayName,
        subtitle: quote.filePath,
        badgeText: t('mediaStack.kindCodeBadge'),
        lightboxItem: {
          id: `quote:${quote.id}`,
          kind: 'code_quote',
          name: displayName,
          lineRange,
          quote,
          onRemoveQuote,
        },
        onRemove: onRemoveQuote ? () => onRemoveQuote(quote.id) : undefined,
        onStartDrag: makeQuoteDrag(displayName, lineRange),
      });
    }

    return out;
  }, [
    disabled,
    dismissQuickLook,
    externalFiles,
    onRemoveExternalFile,
    onRemoveQuote,
    onRestoreExternalFile,
    onRestoreQuote,
    onUpdateQuote,
    originContainerId,
    effectiveImageStatus,
    t,
    visibleQuotes,
  ]);

  React.useEffect(() => {
    const activeId = quickLookCtrl.quickLook?.item.id;
    if (!activeId) return;
    if (!stackEntries.some((entry) => entry.id === activeId)) {
      dismissQuickLook();
    }
  }, [dismissQuickLook, quickLookCtrl.quickLook?.item.id, stackEntries]);

  React.useEffect(() => {
    if (stackEntries.length === 0 && expanded) {
      setExpanded(false);
    }
  }, [expanded, stackEntries.length]);

  // 展开态跟踪触发按钮位置，自适应窗口缩放
  React.useLayoutEffect(() => {
    if (!expanded || typeof window === 'undefined') return;
    const syncRect = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect) setAnchorRect(rect);
    };
    syncRect();
    window.addEventListener('resize', syncRect);
    window.addEventListener('scroll', syncRect, true);
    return () => {
      window.removeEventListener('resize', syncRect);
      window.removeEventListener('scroll', syncRect, true);
    };
  }, [expanded, stackEntries.length]);

  // 点击外部或按 Escape 自动收起（保留 Quick Look 浮卡、右键/本地文件菜单与全屏灯箱内的点击交互）
  React.useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (event: PointerEvent) => {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
      const keepOpen = path.some((node) => {
        if (!(node instanceof Element)) return false;
        if (triggerRef.current?.contains(node) || overlayRef.current?.contains(node)) return true;
        const slot = node.getAttribute('data-slot');
        if (slot === 'quick-look-preview-bubble' || slot === 'media-lightbox-dialog') return true;
        const role = node.getAttribute('role');
        if (role === 'menu' || role === 'menuitem') return true;
        return node.hasAttribute('data-local-file-actions-menu');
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
  }, [expanded, quickLookCtrl]);

  if (stackEntries.length === 0) {
    return null;
  }

  const hasImageAttachment = externalFiles.some((file) => file.kind === 'image');
  const unsupportedAriaSuffix =
    hasImageAttachment && effectiveImageStatus === 'provider_unsupported'
      ? t('attachments.viewStackUnsupportedSuffix')
      : hasImageAttachment && effectiveImageStatus === 'model_unsupported'
        ? t('attachments.viewStackModelUnsupportedSuffix')
        : '';
  const isGridMode = stackEntries.length > COMPOSER_STACK_GRID_THRESHOLD;
  const visiblePile = stackEntries.slice(-3);
  const allLightboxItems = stackEntries.map((entry) => entry.lightboxItem);
  const springTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_CARD);

  const openEntryFullscreen = (entryIdx: number) => {
    quickLookCtrl.dismissQuickLook();
    openMediaLightbox(allLightboxItems, entryIdx);
  };

  // 计算垂直缩略图列与网格浮层锚定坐标，并严格钳位至视口上/左边界：
  // <= 8 张且上方可视空间足够时采用零滚动、overflow-visible 的垂直缩略图列（绝不因阴影/角标/弹簧入场挤出滚动条）；
  // 超过 8 张或窗口极矮放不下整列时自动切至毛玻璃网格浮层承载。
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const availAbove = anchorRect ? Math.max(160, Math.floor(anchorRect.top - 24)) : 540;
  const estimatedFanHeight =
    stackEntries.length * 56 + Math.max(0, stackEntries.length - 1) * 8 + 12;
  const shouldRenderGrid =
    isGridMode || (anchorRect !== null && estimatedFanHeight > availAbove);
  const overlayMaxHeight = Math.min(460, availAbove);
  const fanWidth = anchorRect ? Math.max(56, Math.round(anchorRect.width)) : 56;
  const overlayWidth = shouldRenderGrid
    ? Math.min(560, Math.max(240, viewportW - 32))
    : fanWidth;
  const rawRightEdgePx = anchorRect ? viewportW - anchorRect.right : 20;
  const rightEdgePx = Math.max(
    12,
    Math.min(Math.max(12, viewportW - overlayWidth - 12), rawRightEdgePx),
  );
  const bottomAnchorPx = anchorRect ? Math.max(16, viewportH - anchorRect.top + 12) : 96;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-slot="composer-attachment-stack"
        data-stack-expanded={expanded ? 'true' : 'false'}
        data-stack-mode={isGridMode ? 'grid' : 'fan'}
        aria-expanded={expanded}
        aria-label={
          expanded
            ? t('mediaStack.collapseStackAria')
            : t('attachments.viewStackAriaLabel', {
                count: stackEntries.length,
                unsupportedSuffix: unsupportedAriaSuffix,
              })
        }
        onPointerDown={
          stackEntries.length === 1 ? (e) => stackEntries[0]!.onStartDrag(e) : undefined
        }
        onClick={(e) => {
          if (shouldSuppressLabelDragClick()) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          setExpanded((prev) => !prev);
        }}
        className="group relative flex h-[50px] w-[56px] shrink-0 cursor-pointer items-center justify-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring select-none"
      >
        {expanded ? (
          <span
            aria-hidden="true"
            data-slot="composer-attachment-stack-collapse"
            className="flex size-11 items-center justify-center rounded-xl border border-border/80 bg-accent/75 text-foreground shadow-xs tx-fast group-hover:bg-accent"
          >
            <ChevronDown className="size-4.5" strokeWidth={2} />
          </span>
        ) : (
          <>
            {visiblePile.map((entry, idx) => (
              <span
                key={entry.id}
                aria-hidden="true"
                style={getCollapsedPileTransform(idx, visiblePile.length)}
                className="pointer-events-none absolute transition-transform duration-150 ease-out group-hover:scale-[1.04]"
              >
                <MediaStackThumbCard
                  item={entry.lightboxItem}
                  size="sm"
                  warningTone={entry.warningTone}
                  className="shadow-md"
                />
              </span>
            ))}
            {stackEntries.length > 1 ? (
              <span
                aria-hidden="true"
                data-slot="composer-attachment-stack-count"
                className="absolute -right-1 -bottom-0.5 z-[4] flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 font-mono text-[10.5px] font-semibold leading-none text-background shadow-sm tabular-nums"
              >
                {stackEntries.length}
              </span>
            ) : null}
          </>
        )}
      </button>

      {expanded && anchorRect && typeof document !== 'undefined'
        ? createPortal(
            shouldRenderGrid ? (
              /* > 8 项或极矮窗口：macOS Dock 风格毛玻璃网格浮层 */
              <m.div
                ref={overlayRef}
                data-slot="composer-media-grid"
                role="dialog"
                aria-label={t('mediaStack.gridAriaLabel')}
                initial={motionMode === 'off' ? false : { opacity: 0, y: 10, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={springTransition}
                style={{
                  position: 'fixed',
                  right: rightEdgePx,
                  bottom: bottomAnchorPx,
                  maxHeight: overlayMaxHeight,
                }}
                className="z-[var(--z-popover)] flex w-[min(560px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-border bg-popover/94 text-popover-foreground shadow-2xl backdrop-blur-xl select-none"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-4 py-2.5 text-xs">
                  <span className="font-medium text-foreground">
                    {t('mediaStack.gridHeaderTitle', { count: stackEntries.length })}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      quickLookCtrl.dismissQuickLook();
                      setExpanded(false);
                    }}
                    aria-label={t('mediaStack.collapseStackAria')}
                    className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-3.5" strokeWidth={1.8} />
                  </button>
                </div>

                <div className="no-scrollbar grid min-h-0 flex-1 grid-cols-4 gap-2.5 overflow-y-auto p-3.5 sm:grid-cols-5">
                  {stackEntries.map((entry, idx) => (
                    <div
                      key={entry.id}
                      data-slot="composer-stack-item"
                      data-item-kind={entry.lightboxItem.kind}
                      data-quick-look-trigger="true"
                      tabIndex={0}
                      title={entry.title}
                      aria-label={entry.title}
                      onPointerDown={entry.onStartDrag}
                      onMouseEnter={(e) =>
                        quickLookCtrl.handleItemEnter(entry.lightboxItem, e.currentTarget)
                      }
                      onMouseLeave={() => quickLookCtrl.handleItemLeave(entry.id)}
                      onFocus={(e) =>
                        quickLookCtrl.handleItemEnter(entry.lightboxItem, e.currentTarget)
                      }
                      onBlur={() => quickLookCtrl.handleItemLeave(entry.id)}
                      onClick={(e) => {
                        if (shouldSuppressLabelDragClick()) {
                          e.preventDefault();
                          e.stopPropagation();
                          return;
                        }
                        openEntryFullscreen(idx);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          openEntryFullscreen(idx);
                        }
                      }}
                      className="group relative flex items-center justify-center rounded-xl p-1.5 tx-fast cursor-pointer hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="relative">
                        <MediaStackThumbCard
                          item={entry.lightboxItem}
                          size="lg"
                          warningTone={entry.warningTone}
                          className="transition-transform duration-150 ease-out group-hover:scale-[1.04]"
                        />
                        {entry.onRemove ? (
                          <button
                            type="button"
                            data-attachment-remove="true"
                            aria-label={t('attachments.removeExternalAriaLabel', {
                              name: entry.title,
                            })}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              quickLookCtrl.dismissQuickLook();
                              entry.onRemove?.();
                            }}
                            className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-popover text-muted-foreground opacity-0 shadow-sm tx-fast cursor-pointer group-hover:opacity-100 focus-visible:opacity-100 hover:bg-destructive hover:text-destructive-foreground"
                          >
                            <X className="size-3" strokeWidth={2} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </m.div>
            ) : (
              /* <= 8 项：垂直笔直向上展开的纯缩略图列（零滚动 overflow-visible，绝不裁切角标/阴影或挤出滚动条，`design/0086`） */
              <div
                ref={overlayRef}
                data-slot="composer-media-fan"
                role="dialog"
                aria-label={t('mediaStack.fanAriaLabel')}
                style={{
                  position: 'fixed',
                  right: rightEdgePx,
                  bottom: bottomAnchorPx,
                  width: fanWidth,
                }}
                className="pointer-events-auto z-[var(--z-popover)] flex flex-col-reverse items-center gap-2 overflow-visible select-none"
              >
                {stackEntries.map((entry, idx) => {
                  const itemTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_CARD, {
                    delaySec: idx * 0.022,
                  });

                  return (
                    <m.div
                      key={entry.id}
                      data-slot="composer-stack-item"
                      data-item-kind={entry.lightboxItem.kind}
                      data-quick-look-trigger="true"
                      tabIndex={0}
                      title={entry.title}
                      aria-label={entry.title}
                      initial={
                        motionMode === 'off'
                          ? false
                          : { opacity: 0, y: 14, scale: 0.9 }
                      }
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={itemTransition}
                      onPointerDown={entry.onStartDrag}
                      onMouseEnter={(e) =>
                        quickLookCtrl.handleItemEnter(entry.lightboxItem, e.currentTarget)
                      }
                      onMouseLeave={() => quickLookCtrl.handleItemLeave(entry.id)}
                      onFocus={(e) =>
                        quickLookCtrl.handleItemEnter(entry.lightboxItem, e.currentTarget)
                      }
                      onBlur={() => quickLookCtrl.handleItemLeave(entry.id)}
                      onClick={(e) => {
                        if (shouldSuppressLabelDragClick()) {
                          e.preventDefault();
                          e.stopPropagation();
                          return;
                        }
                        openEntryFullscreen(idx);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          openEntryFullscreen(idx);
                        }
                      }}
                      className="pointer-events-auto group relative flex cursor-pointer items-center justify-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <MediaStackThumbCard
                        item={entry.lightboxItem}
                        size="md"
                        warningTone={entry.warningTone}
                        className="shadow-md transition-transform duration-150 ease-out group-hover:scale-[1.05]"
                      />
                      {entry.onRemove ? (
                        <button
                          type="button"
                          data-attachment-remove="true"
                          aria-label={t('attachments.removeExternalAriaLabel', {
                            name: entry.title,
                          })}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            quickLookCtrl.dismissQuickLook();
                            entry.onRemove?.();
                          }}
                          className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-popover text-muted-foreground opacity-0 shadow-sm tx-fast cursor-pointer group-hover:opacity-100 focus-visible:opacity-100 hover:bg-destructive hover:text-destructive-foreground"
                        >
                          <X className="size-3" strokeWidth={2} />
                        </button>
                      ) : null}
                    </m.div>
                  );
                })}
              </div>
            ),
            document.body,
          )
        : null}

      <QuickLookPreviewBubble
        target={quickLookCtrl.quickLook}
        preferredSide={shouldRenderGrid ? 'top' : 'left'}
        onOpenFullscreen={(item) => {
          const idx = stackEntries.findIndex((e) => e.lightboxItem.id === item.id);
          openEntryFullscreen(idx >= 0 ? idx : 0);
        }}
        onPointerEnter={quickLookCtrl.handleBubbleEnter}
        onPointerLeave={quickLookCtrl.handleBubbleLeave}
        onClose={quickLookCtrl.dismissQuickLook}
      />
    </>
  );
}
