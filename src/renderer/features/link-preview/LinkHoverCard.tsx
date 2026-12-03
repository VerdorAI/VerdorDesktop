import * as React from 'react';
import { PreviewCard } from '@base-ui/react/preview-card';
import { ExternalLink, Globe } from 'lucide-react';
import type { LinkCardData, PreviewLinkSourceKind } from '@shared/types/index';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { FileHoverCard, type FileSnippetSource } from './FileHoverCard';
import { createInlineVirtualAnchor, type PointerCoords } from './inlineAnchor';
import { LinkContextMenu } from './LinkContextMenu';
import type { ClassifiedLinkTarget } from './linkRouter';
import { UniversalLinkCard } from './UniversalLinkCard';
import { isCoarsePointerDevice } from './useLinkPreviewCache';

// ==============================
// 导出延迟常量与悬浮预览组件属性
// ==============================

/** 富文本卡片与本地文件预览的默认悬停打开延迟（毫秒）。 */
export const HOVER_CARD_OPEN_DELAY_MS = 400;

/** 富文本卡片与本地文件预览的默认移出关闭延迟（毫秒）。 */
export const HOVER_CARD_CLOSE_DELAY_MS = 300;

/** 降级纯文本 Tooltip（内网、禁预览或失败态）的打开延迟（毫秒）。 */
export const FALLBACK_TOOLTIP_DELAY_MS = 500;

/** 降级纯文本 Tooltip 的移出关闭延迟（毫秒）。 */
export const FALLBACK_TOOLTIP_CLOSE_DELAY_MS = 140;

/**
 * {@link LinkHoverCard} 统一悬浮预览卡片组件属性。
 */
export interface LinkHoverCardProps {
  /** 规范化或原始目标链接地址。 */
  readonly href: string;
  /** 路由器返回的链接分类结果。 */
  readonly route: ClassifiedLinkTarget;
  /** 预取成功的富卡片载荷；尚未就绪或无卡片数据时渲染降级 Tooltip。 */
  readonly card?: LinkCardData | null;
  /** 卡片解析来源类别。 */
  readonly source?: PreviewLinkSourceKind;
  /** 归属插件标识。 */
  readonly pluginId?: string;
  /** 链接纯文本显示名，透传给右键菜单的「复制 Markdown」操作。 */
  readonly linkText?: string;
  /** 可选覆盖工作区根目录，透传给 {@link FileHoverCard}。 */
  readonly workspaceRoot?: string;
  /** 可选覆盖文件片段数据源，透传给 {@link FileHoverCard}。 */
  readonly fileSnippetSource?: FileSnippetSource;
  /** 外部传入的锚点元素 Ref（用于视口预取观察器共享同一个 `<a>` 节点）。 */
  readonly triggerRef?: React.RefObject<HTMLAnchorElement | null>;
  /** 追加至 `<a>` 触发元素的自定义 CSS 类名。 */
  readonly className?: string;
  /** 原生 HTML `title` 提示属性。 */
  readonly title?: string;
  /** 左键点击链接触发元素时的回调。 */
  readonly onLinkClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  /** 鼠标首次移入触发元素时的回调（常用于兜底触发即时预取）。 */
  readonly onHoverStart?: () => void;
  /** 从内嵌卡片或右键菜单点击「在 Right Side 打开」时的回调。 */
  readonly onOpenInRightSide?: () => void;
  /** 渲染于 `<a>` 标签内部的子内容。 */
  readonly children: React.ReactNode;
}

// ==============================
// 私有降级 Tooltip 文案构造辅助
// ==============================

function getFallbackTooltipLabel(route: ClassifiedLinkTarget): {
  readonly host: string;
  readonly hint: string;
} {
  if (route.kind === 'fallback_tooltip') {
    switch (route.reason) {
      case 'intranet_or_non_public':
        return {
          host: route.displayHost || route.href,
          hint: '内网或非公网地址 · 点击打开',
        };
      case 'web_preview_disabled':
        return {
          host: route.displayHost || route.href,
          hint: '网页预览已关闭 · 点击打开',
        };
      default:
        return {
          host: route.displayHost || route.href,
          hint: '点击打开目标链接',
        };
    }
  }
  return {
    host: route.displayHost || route.href,
    hint: '点击在新窗口打开',
  };
}

// ==============================
// 导出统一悬浮预览门面组件
// ==============================

/**
 * `[Renderer]` 基于 `@base-ui/react/preview-card` 的统一链接悬浮预览原语。
 *
 * @remarks
 * 集成多端边界与交互协同机制：
 * - **分级时序策略**：本地文件与富卡片采用 400ms 打开 / 300ms 关闭延迟；内网、禁预览或暂无卡片的链接
 *   自动降级为 500ms 打开 / 140ms 关闭纯文本 Tooltip（并设置 `role="tooltip"`）；
 * - **跨行精确锚定**：通过 {@link createInlineVirtualAnchor} 追踪实时指针坐标与折行 `getClientRects()`，
 *   防止跨行链接的浮层向空白包围盒中心漂移；
 * - **Electron 原生视图遮挡协同**：浮层开合时同步更新 `useUiStore.getState().setHoverCardOpen(open)`，
 *   以指示主进程/布局临时避让右侧 `WebContentsView`；组件卸载时强制复位为 `false` 防止遮挡死锁；
 * - **触控设备与右键菜单**：粗指针设备（{@link isCoarsePointerDevice}）自动退化为普通 `<a>`；
 *   外层包裹 {@link LinkContextMenu}，右键展开时立即强关预览弹层。
 *
 * @param props - 悬浮预览配置属性，详见 {@link LinkHoverCardProps}
 * @returns 带有悬浮预览和右键菜单能力的链接元素树
 */
export function LinkHoverCard({
  href,
  route,
  card,
  source,
  pluginId,
  linkText,
  workspaceRoot,
  fileSnippetSource,
  triggerRef: externalTriggerRef,
  className,
  title,
  onLinkClick,
  onHoverStart,
  onOpenInRightSide,
  children,
}: LinkHoverCardProps) {
  const internalRef = React.useRef<HTMLAnchorElement | null>(null);
  const triggerRef = externalTriggerRef ?? internalRef;
  const pointerRef = React.useRef<PointerCoords | null>(null);
  const hoverWasOpenRef = React.useRef(false);

  const [hoverOpen, setHoverOpen] = React.useState(false);
  const [contextMenuOpen, setContextMenuOpen] = React.useState(false);

  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const coarsePointer = React.useMemo(() => isCoarsePointerDevice(), []);

  const virtualAnchor = React.useMemo(
    () =>
      createInlineVirtualAnchor(
        () => triggerRef.current,
        () => pointerRef.current,
      ),
    [triggerRef],
  );

  const syncHoverOcclusion = React.useCallback((nextOpen: boolean) => {
    if (hoverWasOpenRef.current !== nextOpen) {
      hoverWasOpenRef.current = nextOpen;
      useUiStore.getState().setHoverCardOpen(nextOpen);
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (hoverWasOpenRef.current) {
        hoverWasOpenRef.current = false;
        useUiStore.getState().setHoverCardOpen(false);
      }
    };
  }, []);

  const handlePreviewOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (contextMenuOpen && nextOpen) {
        setHoverOpen(false);
        syncHoverOcclusion(false);
        return;
      }
      setHoverOpen(nextOpen);
      syncHoverOcclusion(nextOpen);
    },
    [contextMenuOpen, syncHoverOcclusion],
  );

  const handleContextMenuOpenChange = React.useCallback(
    (open: boolean) => {
      setContextMenuOpen(open);
      if (open) {
        setHoverOpen(false);
        syncHoverOcclusion(false);
      }
    },
    [syncHoverOcclusion],
  );

  const handlePointerTrack = React.useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      pointerRef.current = { x: e.clientX, y: e.clientY };
    },
    [],
  );

  const handleMouseEnter = React.useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      pointerRef.current = { x: e.clientX, y: e.clientY };
      onHoverStart?.();
    },
    [onHoverStart],
  );

  const isFileLink = route.kind === 'file';
  const isHttpLink = /^https?:\/\//i.test(href);
  const linkClassName = cn(
    'thread-link text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary cursor-pointer',
    className,
  );

  // 粗指针触控设备跳过 PreviewCard 挂载，直接渲染原生 <a> 链接
  if (coarsePointer) {
    return (
      <a
        ref={triggerRef}
        href={href}
        target={isHttpLink ? '_blank' : undefined}
        rel={isHttpLink ? 'noreferrer noopener' : undefined}
        title={title}
        onClick={onLinkClick}
        className={linkClassName}
      >
        {children}
      </a>
    );
  }

  const hasRichCard = Boolean(card);
  const useFallbackTooltip = !isFileLink && !hasRichCard;
  const openDelay = useFallbackTooltip ? FALLBACK_TOOLTIP_DELAY_MS : HOVER_CARD_OPEN_DELAY_MS;
  const closeDelay = useFallbackTooltip
    ? FALLBACK_TOOLTIP_CLOSE_DELAY_MS
    : HOVER_CARD_CLOSE_DELAY_MS;
  const fallbackTip = useFallbackTooltip ? getFallbackTooltipLabel(route) : null;

  const popupMotionClass =
    resolvedMotionMode === 'full'
      ? 'transition-[opacity,transform] duration-200 ease-[var(--ease-standard)] data-[starting-style]:opacity-0 data-[starting-style]:translate-y-1 data-[starting-style]:scale-[0.985] data-[ending-style]:opacity-0 data-[ending-style]:translate-y-1 data-[ending-style]:scale-[0.985]'
      : resolvedMotionMode === 'reduced'
        ? 'transition-opacity duration-100 ease-linear data-[starting-style]:opacity-0 data-[ending-style]:opacity-0'
        : '';

  return (
    <LinkContextMenu
      href={href}
      linkText={linkText}
      route={route}
      card={card}
      source={source}
      pluginId={pluginId}
      onOpenChange={handleContextMenuOpenChange}
      onOpenInRightSide={onOpenInRightSide}
    >
      <PreviewCard.Root
        open={contextMenuOpen ? false : hoverOpen}
        onOpenChange={handlePreviewOpenChange}
      >
        <PreviewCard.Trigger
          ref={triggerRef}
          href={href}
          target={isHttpLink ? '_blank' : undefined}
          rel={isHttpLink ? 'noreferrer noopener' : undefined}
          delay={openDelay}
          closeDelay={closeDelay}
          title={title}
          onMouseEnter={handleMouseEnter}
          onMouseMove={handlePointerTrack}
          onClick={onLinkClick}
          className={linkClassName}
        >
          {children}
        </PreviewCard.Trigger>

        <PreviewCard.Portal>
          <PreviewCard.Positioner
            anchor={virtualAnchor}
            positionMethod="fixed"
            side="bottom"
            align="start"
            sideOffset={8}
            collisionPadding={12}
            className="z-[var(--z-popover)] outline-none"
          >
            <PreviewCard.Popup
              data-link-hover-card="true"
              data-link-fallback-tooltip={useFallbackTooltip ? 'true' : undefined}
              role={useFallbackTooltip ? 'tooltip' : undefined}
              className={cn('outline-none', popupMotionClass)}
            >
              {isFileLink ? (
                <FileHoverCard
                  target={route.file}
                  workspaceRoot={workspaceRoot}
                  snippetSource={fileSnippetSource}
                  onOpenInRightSide={onOpenInRightSide}
                />
              ) : hasRichCard && card ? (
                <UniversalLinkCard card={card} source={source} pluginId={pluginId} />
              ) : fallbackTip ? (
                <div className="flex max-w-[300px] items-center gap-2 rounded-lg border border-border bg-popover px-2.5 py-1.5 text-[12px] text-popover-foreground shadow-[var(--shadow-popover)]">
                  <Globe className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[11.5px] font-medium text-foreground">
                      {fallbackTip.host}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {fallbackTip.hint}
                    </div>
                  </div>
                  {isHttpLink ? (
                    <ExternalLink
                      className="size-3 shrink-0 text-muted-foreground/80"
                      strokeWidth={1.75}
                    />
                  ) : null}
                </div>
              ) : null}
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        </PreviewCard.Portal>
      </PreviewCard.Root>
    </LinkContextMenu>
  );
}
