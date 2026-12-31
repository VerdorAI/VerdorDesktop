/**
 * `[Renderer]` 基于 `@base-ui/react/preview-card` 的统一线程链接悬浮预览门面组件模块。
 *
 * @remarks
 * 承接 `design/0015`（五路卡片分流、400ms/500ms 延迟与移动端禁用）、`design/0078`（插件多候选切换与直开面板）、
 * `spec/0011`（统一 `@base-ui/react` 无头原语）及 `incidents/0004`、`incidents/0014`。
 */

import * as React from 'react';
import { PreviewCard } from '@base-ui/react/preview-card';
import { ArrowUpRight, Folder, Globe, ShieldOff } from 'lucide-react';
import type { LinkCardData, PreviewLinkSourceKind } from '@shared/types/index';
import {
  HoverCardOverlayContent,
  useHoverCardOverlayBridge,
} from '@/components/ui/OverlayPortalHoverSurface';
import { useIsInsideModal } from '@/components/ui/modal-layer-context';
import { shouldSuppressLabelDragClick, useActiveLabelDrag } from '@/components/label-drag';
import {
  clampTransientBlurPx,
  EASE_OUT_EXPO,
  REDUCED_FADE_MAX_MS,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useBrowserStore } from '@/stores/browser.store';
import { MountLabel } from '@/components/common/MountLabel';
import { formatProjectPathDisplay, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { FileHoverCard, type FileSnippetSource } from './FileHoverCard';
import type { ToolEditChangeSet } from './editDiffModel';
import { ImageHoverCard, type ImageHoverCardProps } from './ImageHoverCard';
import { createInlineVirtualAnchor, type PointerCoords } from './inlineAnchor';
import { LinkContextMenu } from './LinkContextMenu';
import { openShellTaskLink, type ClassifiedLinkTarget } from './linkRouter';
import { ShellRefHoverCard } from './ShellRefHoverCard';
import { UniversalLinkCard, type LinkCardCandidateSwitcher } from './UniversalLinkCard';
import { useHoverCardDisabled } from './useLinkPreviewCache';

// ==============================
// 导出延迟常量、方位类型与悬浮预览组件属性
// ==============================

/** 富文本卡片与本地文件预览的默认悬停打开延迟（毫秒）。 */
export const HOVER_CARD_OPEN_DELAY_MS = 400;

/** 富文本卡片与本地文件预览的默认移出关闭延迟（毫秒）。 */
export const HOVER_CARD_CLOSE_DELAY_MS = 300;

/** 降级纯文本 Tooltip（内网、禁预览或失败态）的打开延迟（毫秒）。 */
export const FALLBACK_TOOLTIP_DELAY_MS = 500;

/** 降级纯文本 Tooltip 的移出关闭延迟（毫秒）。 */
export const FALLBACK_TOOLTIP_CLOSE_DELAY_MS = 140;

/** HoverCard 首选弹出方位。 */
export type HoverCardSide = 'top' | 'bottom' | 'left' | 'right';

/** HoverCard 首选对齐方式。 */
export type HoverCardAlign = 'start' | 'center' | 'end';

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
  /** 可选当前文档所在目录（用于相对外部路径拼接与嵌套链接解析），透传给 {@link FileHoverCard}。 */
  readonly baseDir?: string;
  /** 目标路径是否为当前仓库之外的外部文件夹。 */
  readonly isExternalFolder?: boolean;
  /** 可选覆盖文件片段数据源，透传给 {@link FileHoverCard}。 */
  readonly fileSnippetSource?: FileSnippetSource;
  /** 可选 Unified Diff 补丁内容；传入时 {@link FileHoverCard} 切换至 Diff 预览模式。 */
  readonly patch?: string;
  /** 可选结构化编辑变更集（适配 `edit_file` / `Edits` / `write_file` 等非原生 Patch 工具调用）。 */
  readonly editChangeSet?: ToolEditChangeSet;
  /** 可选本地图片预览载荷；传入时直接渲染单层无嵌套 {@link ImageHoverCard}。 */
  readonly imagePreview?: Omit<ImageHoverCardProps, 'inert' | 'onOpenInRightSide' | 'className'> | null;
  /**
   * 浮层默认优先弹出方位（如时间轴节点可传 `'right'`）。
   *
   * @defaultValue `'bottom'`
   */
  readonly defaultSide?: HoverCardSide;
  /**
   * 浮层默认对齐方式（如时间轴节点可传 `'start'`）。
   *
   * @defaultValue `'start'`
   */
  readonly defaultAlign?: HoverCardAlign;
  /** 当子内容已是独立芯片（如 {@link InlineLabel}）时移除外层链接下划线。 @defaultValue `false` */
  readonly bareTrigger?: boolean;
  /** 禁用浏览器原生 `<a>` HTML 拖拽（当内嵌物理 Label 拖拽时启用，防止拖出带 CSS 残影）。 @defaultValue `false` */
  readonly disableNativeDrag?: boolean;
  /** 外部传入的锚点元素 Ref（用于视口预取观察器共享同一个 `<a>` 节点）。 */
  readonly triggerRef?: React.RefObject<HTMLAnchorElement | null>;
  /** 追加至 `<a>` 触发元素的自定义 CSS 类名。 */
  readonly className?: string;
  /** 可选覆盖外层右键菜单触发包装的类名（用于 Flex 收缩路径左侧省略防溢出，BUG 0141）。 */
  readonly triggerWrapperClassName?: string;
  /** 可选内联样式（用于承接流式逐词揭示的 `--sd-animation` / `--sd-delay` 等变量）。 */
  readonly style?: React.CSSProperties;
  /** 流式高斯模糊揭示标记（由 `streamBlurPlugin` 透传，确保整颗链接/Label 与正文同步浮现）。 */
  readonly 'data-sd-animate'?: boolean | string;
  /** 原生 HTML `title` 提示属性。 */
  readonly title?: string;
  /** 左键点击链接触发元素时的回调。 */
  readonly onLinkClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  /** 鼠标首次移入触发元素时的回调（常用于兜底触发即时预取）。 */
  readonly onHoverStart?: () => void;
  /** 从内嵌卡片或右键菜单点击「在 Right Side 打开」时的回调。 */
  readonly onOpenInRightSide?: () => void;
  /** 从插件卡片点击查看详情时的回调。 */
  readonly onOpenPlugin?: (pluginId?: string, canonicalUrl?: string) => void;
  /** 可选多候选切换条配置（供缺省 `#编号` 跨仓消歧使用）。 */
  readonly candidateSwitcher?: LinkCardCandidateSwitcher;
  /** 渲染于 `<a>` 标签内部的子内容。 */
  readonly children: React.ReactNode;
}

// ==============================
// 私有降级 Tooltip 文案构造辅助
// ==============================

function getFallbackTooltipLabel(route: ClassifiedLinkTarget): {
  readonly host: string;
  readonly hint: string;
  readonly previewDisabled?: boolean;
} {
  if (route.kind === 'fallback_tooltip') {
    switch (route.reason) {
      case 'intranet_or_non_public':
        return {
          host: route.displayHost || route.href,
          hint: '内网地址不自动预取 · 点击打开',
        };
      case 'web_preview_disabled':
        return {
          host: route.displayHost || route.href,
          hint: '网页预览已在偏好中关闭 · 点击直接打开',
          previewDisabled: true,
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
    hint: '点击在右侧浏览器打开',
  };
}

function FolderHoverCard({
  folderPath,
  isExternalFolder = false,
  onOpenInRightSide,
}: {
  readonly folderPath: string;
  readonly isExternalFolder?: boolean;
  readonly onOpenInRightSide?: () => void;
}) {
  const currentSession = useSessionStore((s) => s.view.session);
  const projectsById = useProjectStore((s) => s.projectsById);
  const display = React.useMemo(
    () => formatProjectPathDisplay(folderPath, currentSession, projectsById),
    [currentSession, folderPath, projectsById],
  );
  const shownPath = display.fullPath || folderPath;
  const displayPath = (display.displayPath || shownPath).replace(/\/+$/, '');
  const slashIdx = displayPath.lastIndexOf('/');
  const folderName = slashIdx >= 0 ? displayPath.slice(slashIdx + 1) : displayPath;
  const parentPath = slashIdx >= 0 ? displayPath.slice(0, slashIdx + 1) : '';
  const folderHint = isExternalFolder
    ? '外部文件夹 · 暂不支持浏览目录树'
    : parentPath
      ? `${parentPath} · 项目目录`
      : '项目文件夹 · 点击在文件树中定位';

  return (
    <div
      data-slot="folder-hover-card"
      className="popover-glass flex w-[min(344px,calc(100vw-24px))] max-w-[344px] items-center gap-2.5 rounded-xl border border-[var(--popover-border,var(--border))] p-3 text-left text-[12px] text-popover-foreground select-none"
    >
      <span
        aria-hidden="true"
        className="inline-flex shrink-0 items-center justify-center text-[var(--label-folder,var(--verdor-lapis))]"
      >
        <Folder className="size-[17px]" strokeWidth={1.75} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5" aria-description={shownPath}>
          <MountLabel alias={display.mountAlias} />
          <span className="truncate font-mono text-[12.5px] font-medium leading-[1.3] text-foreground">
            {folderName || shownPath}
          </span>
        </div>
        <div className="mt-0.5 truncate font-mono text-[11px] leading-[1.35] text-muted-foreground">
          {folderHint}
        </div>
      </div>
      {onOpenInRightSide ? (
        <button
          type="button"
          data-slot="folder-hover-open"
          title={isExternalFolder ? '查看外部目录说明' : '在文件系统树中选中'}
          aria-label={isExternalFolder ? '查看外部目录说明' : '在文件系统树中选中'}
          onClick={onOpenInRightSide}
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-foreground/[0.06] px-2 text-[11.5px] font-medium leading-none text-foreground tx-fast hover:bg-foreground/[0.11] cursor-pointer"
        >
          <span>{isExternalFolder ? '详情' : '定位'}</span>
          <ArrowUpRight className="-mr-0.5 size-3" strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

// ==============================
// 导出统一悬浮预览门面组件
// ==============================

const HOVER_CARD_MORPH_BLUR_PX = clampTransientBlurPx(2.4);
const HOVER_CARD_MORPH_DURATION_MS = 220;
const HOVER_CARD_MORPH_REDUCED_DURATION_MS = Math.min(100, REDUCED_FADE_MAX_MS);
const HOVER_CARD_MORPH_EASING = `cubic-bezier(${EASE_OUT_EXPO.join(',')})`;

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

/** 当已展开的悬浮卡片由慢速回退提示水合为正式插件卡片，或切换多仓候选时，执行柔和的高斯模糊溶解。 */
function HoverCardContentMorph({
  morphKey,
  open,
  children,
}: {
  readonly morphKey: string;
  readonly open: boolean;
  readonly children: React.ReactNode;
}) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const prevStateRef = React.useRef<{ readonly open: boolean; readonly key: string }>({
    open,
    key: morphKey,
  });

  useIsomorphicLayoutEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = { open, key: morphKey };
    if (!open || !prev.open || prev.key === morphKey) return;
    const el = hostRef.current;
    if (!el || typeof el.animate !== 'function') return;
    const ui = useUiStore.getState();
    const effectiveMode = resolveEffectiveMotionMode(ui.resolvedMotionMode, ui.isWindowVisible);
    if (effectiveMode === 'off') return;

    const animation =
      effectiveMode === 'full'
        ? el.animate(
            [
              { filter: `blur(${HOVER_CARD_MORPH_BLUR_PX}px)`, opacity: 0.42 },
              { filter: 'none', opacity: 1 },
            ],
            {
              duration: HOVER_CARD_MORPH_DURATION_MS,
              easing: HOVER_CARD_MORPH_EASING,
            },
          )
        : el.animate([{ opacity: 0.58 }, { opacity: 1 }], {
            duration: HOVER_CARD_MORPH_REDUCED_DURATION_MS,
            easing: 'ease-out',
          });
    return () => {
      animation.cancel();
    };
  }, [morphKey, open]);

  return <div ref={hostRef}>{children}</div>;
}

/**
 * `[Renderer]` 基于 `@base-ui/react/preview-card` 的统一链接悬浮预览原语。
 *
 * @remarks
 * - **方位优先级**：支持 `defaultSide` / `defaultAlign`（例如时间轴节点传 `defaultSide="right" defaultAlign="start"`），
 *   空间不足时由 Floating UI 自动碰撞翻转；
 * - **手机端与粗指针严格禁显**：视口宽度 `<768px` 或命中 `(hover: none), (pointer: coarse)` 时跳过
 *   `PreviewCard` 挂载，仅渲染保留完整点击交互的原生 `<a>`；
 * - **Hook 顺序严格合规**：全部 React Hook 均声明在早期 `return` 之前（遵守 `incidents/0004`）；
 * - **浏览器避让与同进程透明子窗口分流（`bugs/0156`）**：非重叠态零开销留在主窗口 DOM，与右侧活跃原生浏览器
 *   重叠时无缝提升至预热同进程透明子窗口 Portal，全程不冻结浏览器；并维持引用计数 `setHoverCardOpen` 与右键互斥。
 */
export function LinkHoverCard({
  href,
  route,
  card,
  source,
  pluginId,
  linkText,
  workspaceRoot,
  baseDir,
  isExternalFolder = false,
  fileSnippetSource,
  patch,
  editChangeSet,
  imagePreview,
  defaultSide = 'bottom',
  defaultAlign = 'start',
  bareTrigger = false,
  disableNativeDrag = false,
  triggerRef: externalTriggerRef,
  className,
  triggerWrapperClassName,
  style,
  'data-sd-animate': sdAnimate,
  title,
  onLinkClick,
  onHoverStart,
  onOpenInRightSide,
  onOpenPlugin,
  candidateSwitcher,
  children,
}: LinkHoverCardProps) {
  const internalRef = React.useRef<HTMLAnchorElement | null>(null);
  const triggerRef = externalTriggerRef ?? internalRef;
  const pointerRef = React.useRef<PointerCoords | null>(null);
  const hoverWasOpenRef = React.useRef(false);

  const [hoverOpen, setHoverOpen] = React.useState(false);
  const [contextMenuOpen, setContextMenuOpen] = React.useState(false);
  const childMenuOpenRef = React.useRef(false);

  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const hoverDisabled = useHoverCardDisabled();
  const insideModal = useIsInsideModal();
  const activeLabelDrag = useActiveLabelDrag();
  const isLabelDragging = activeLabelDrag?.phase === 'dragging';

  const virtualAnchor = React.useMemo(
    () =>
      createInlineVirtualAnchor(
        () => triggerRef.current,
        () => pointerRef.current,
      ),
    [triggerRef],
  );

  const isFileLink = route.kind === 'file';
  const isFolderLink = route.kind === 'folder';
  const isShellLink = route.kind === 'shell';
  const hasImagePreview = Boolean(imagePreview && imagePreview.src);
  const isHttpLink = /^https?:\/\//i.test(href);
  const hasRichCard = Boolean(card);
  const useFallbackTooltip =
    !hasImagePreview && !isFileLink && !isFolderLink && !isShellLink && !hasRichCard;
  const openDelay = useFallbackTooltip ? FALLBACK_TOOLTIP_DELAY_MS : HOVER_CARD_OPEN_DELAY_MS;
  const closeDelay = useFallbackTooltip
    ? FALLBACK_TOOLTIP_CLOSE_DELAY_MS
    : HOVER_CARD_CLOSE_DELAY_MS;
  const effectiveOpen = !hoverDisabled && !contextMenuOpen && hoverOpen;

  const syncHoverOcclusion = React.useCallback((nextOpen: boolean) => {
    if (hoverWasOpenRef.current !== nextOpen) {
      hoverWasOpenRef.current = nextOpen;
      useUiStore.getState().setHoverCardOpen(nextOpen);
    }
  }, []);

  const closeHoverCardNow = React.useCallback(() => {
    setHoverOpen(false);
    syncHoverOcclusion(false);
  }, [syncHoverOcclusion]);

  const overlayBridge = useHoverCardOverlayBridge({
    open: effectiveOpen,
    closeDelayMs: closeDelay,
    getTriggerElement: () => triggerRef.current,
    onRequestClose: closeHoverCardNow,
    minCorridorWidthPx: isFileLink ? 460 : 380,
  });

  // 当视口缩小至手机端、切入粗指针环境或正在进行物理 Label 拖拽时，主动复位已打开的悬浮态与遮挡计数
  React.useEffect(() => {
    if ((hoverDisabled || isLabelDragging) && (hoverOpen || hoverWasOpenRef.current)) {
      setHoverOpen(false);
      syncHoverOcclusion(false);
    }
  }, [hoverDisabled, hoverOpen, isLabelDragging, syncHoverOcclusion]);

  React.useEffect(() => {
    return () => {
      if (hoverWasOpenRef.current) {
        hoverWasOpenRef.current = false;
        useUiStore.getState().setHoverCardOpen(false);
      }
    };
  }, []);

  const handlePreviewOpenChange = React.useCallback(
    (
      nextOpen: boolean,
      eventDetails?: { readonly reason?: string; cancel?: () => void },
    ) => {
      if (!nextOpen && (childMenuOpenRef.current || overlayBridge.shouldSuppressClose(eventDetails))) {
        return;
      }
      if (hoverDisabled || isLabelDragging || (contextMenuOpen && nextOpen)) {
        setHoverOpen(false);
        syncHoverOcclusion(false);
        return;
      }
      setHoverOpen(nextOpen);
      syncHoverOcclusion(nextOpen);
    },
    [hoverDisabled, isLabelDragging, contextMenuOpen, overlayBridge, syncHoverOcclusion],
  );

  const handleChildMenuOpenChange = React.useCallback((open: boolean) => {
    childMenuOpenRef.current = open;
  }, []);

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
      overlayBridge.onTriggerEnter();
      if (!hoverDisabled) {
        onHoverStart?.();
      }
    },
    [hoverDisabled, onHoverStart, overlayBridge],
  );

  const handleMouseLeave = React.useCallback(() => {
    overlayBridge.onTriggerLeave();
  }, [overlayBridge]);

  const handleOpenInRightSideResolved = React.useCallback(() => {
    setHoverOpen(false);
    syncHoverOcclusion(false);
    if (route.kind === 'shell') {
      useTerminalStore.getState().setActiveTask(route.shell.taskId);
      const ui = useUiStore.getState();
      ui.openModuleInPane(0, 'terminal');
      ui.selectItemForSheet(0, route.shell.taskId);
      return;
    }
    if (onOpenInRightSide) {
      onOpenInRightSide();
      return;
    }
    if (isHttpLink) {
      useBrowserStore.getState().openUrlInRightBrowser(href, undefined, {
        openSheet: true,
        title: card?.title || linkText || undefined,
      });
    }
  }, [card?.title, href, isHttpLink, linkText, onOpenInRightSide, route, syncHoverOcclusion]);

  const handleOpenPluginResolved = React.useCallback(
    (targetPluginId?: string, canonicalUrl?: string) => {
      setHoverOpen(false);
      syncHoverOcclusion(false);
      onOpenPlugin?.(targetPluginId, canonicalUrl);
    },
    [onOpenPlugin, syncHoverOcclusion],
  );

  const handleEffectiveLinkClick = React.useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (shouldSuppressLabelDragClick()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      onLinkClick?.(e);
      if (e.defaultPrevented) return;
      if (
        route.kind === 'shell' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        e.button === 0
      ) {
        e.preventDefault();
        openShellTaskLink(route.shell.taskId);
        return;
      }
      if (
        isHttpLink &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        e.button === 0
      ) {
        e.preventDefault();
        handleOpenInRightSideResolved();
      }
    },
    [handleOpenInRightSideResolved, isHttpLink, onLinkClick, route],
  );

  const handleNativeDragStart = React.useCallback(
    (e: React.DragEvent<HTMLAnchorElement>) => {
      if (disableNativeDrag) {
        e.preventDefault();
      }
    },
    [disableNativeDrag],
  );

  const linkClassName = cn(
    bareTrigger
      ? 'thread-link inline-flex max-w-full align-baseline no-underline cursor-pointer'
      : 'thread-link text-emphasis underline decoration-emphasis/40 underline-offset-4 hover:decoration-emphasis cursor-pointer',
    className,
  );

  // 手机端（<768px）与粗指针触摸环境严格不挂载 HoverCard，同时完整保留点击交互
  if (hoverDisabled) {
    return (
      <a
        ref={triggerRef}
        href={href}
        draggable={disableNativeDrag ? false : undefined}
        onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
        target={isHttpLink ? '_blank' : undefined}
        rel={isHttpLink ? 'noreferrer noopener' : undefined}
        title={title}
        style={style}
        data-sd-animate={sdAnimate}
        data-hover-disabled="true"
        data-open-browser={isHttpLink ? 'true' : undefined}
        onClick={handleEffectiveLinkClick}
        className={linkClassName}
      >
        {children}
      </a>
    );
  }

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
      isExternalFolder={isExternalFolder}
      workspaceRoot={workspaceRoot}
      baseDir={baseDir}
      triggerClassName={triggerWrapperClassName}
      onOpenChange={handleContextMenuOpenChange}
      onOpenInRightSide={handleOpenInRightSideResolved}
    >
      <PreviewCard.Root
        open={contextMenuOpen ? false : hoverOpen}
        onOpenChange={handlePreviewOpenChange}
      >
        <PreviewCard.Trigger
          ref={triggerRef}
          href={href}
          draggable={disableNativeDrag ? false : undefined}
          onDragStart={disableNativeDrag ? handleNativeDragStart : undefined}
          target={isHttpLink ? '_blank' : undefined}
          rel={isHttpLink ? 'noreferrer noopener' : undefined}
          delay={openDelay}
          closeDelay={closeDelay}
          aria-description={title}
          style={style}
          data-sd-animate={sdAnimate}
          data-default-side={defaultSide}
          data-default-align={defaultAlign}
          data-open-browser={isHttpLink ? 'true' : undefined}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onMouseMove={handlePointerTrack}
          onClick={handleEffectiveLinkClick}
          className={linkClassName}
        >
          {children}
        </PreviewCard.Trigger>

        <PreviewCard.Portal>
          <PreviewCard.Positioner
            anchor={virtualAnchor}
            positionMethod="fixed"
            side={defaultSide}
            align={defaultAlign}
            sideOffset={8}
            collisionPadding={overlayBridge.collisionPadding}
            className={insideModal ? 'z-[calc(var(--z-modal)+1)] outline-none' : 'z-[var(--z-popover)] outline-none'}
          >
            <PreviewCard.Popup
              className={cn(
                'outline-none',
                overlayBridge.isElevated ? 'pointer-events-none' : popupMotionClass,
              )}
            >
              <HoverCardOverlayContent
                open={effectiveOpen}
                bridge={overlayBridge}
                role={useFallbackTooltip ? 'tooltip' : undefined}
                dataAttributes={{
                  'data-link-hover-card': 'true',
                  'data-link-fallback-tooltip': useFallbackTooltip ? 'true' : undefined,
                }}
                className="outline-none"
              >
                {hasImagePreview && imagePreview ? (
                  <ImageHoverCard
                    {...imagePreview}
                    onOpenInRightSide={handleOpenInRightSideResolved}
                  />
                ) : isShellLink && route.kind === 'shell' ? (
                  <ShellRefHoverCard
                    taskId={route.shell.taskId}
                    label={linkText}
                    onOpenInTerminal={handleOpenInRightSideResolved}
                  />
                ) : isFolderLink ? (
                  <FolderHoverCard
                    folderPath={route.folder.folderPath}
                    isExternalFolder={isExternalFolder}
                    onOpenInRightSide={handleOpenInRightSideResolved}
                  />
                ) : isFileLink ? (
                  <FileHoverCard
                    target={route.file}
                    patch={patch}
                    editChangeSet={editChangeSet}
                    workspaceRoot={workspaceRoot}
                    baseDir={baseDir}
                    snippetSource={fileSnippetSource}
                    onChildMenuOpenChange={handleChildMenuOpenChange}
                    onOpenInRightSide={handleOpenInRightSideResolved}
                  />
                ) : hasRichCard && card ? (
                  <HoverCardContentMorph
                    open={effectiveOpen}
                    morphKey={`card:${card.canonicalUrl}|${card.title}|${card.badges[0]?.text ?? ''}|${card.badges[0]?.tone ?? ''}|${card.badges[0]?.icon ?? ''}|${candidateSwitcher?.activeId ?? ''}`}
                  >
                    <UniversalLinkCard
                      card={card}
                      source={source}
                      iconHint={route.kind === 'plugin' ? route.plugin.icon : undefined}
                      pluginId={pluginId}
                      candidateSwitcher={candidateSwitcher}
                      onOpenPlugin={onOpenPlugin ? handleOpenPluginResolved : undefined}
                      onOpenInRightSide={isHttpLink ? handleOpenInRightSideResolved : undefined}
                    />
                  </HoverCardContentMorph>
                ) : fallbackTip ? (
                  <HoverCardContentMorph open={effectiveOpen} morphKey={`fallback:${fallbackTip.host}`}>
                    {isHttpLink ? (
                      <button
                        type="button"
                        data-slot="link-fallback-open-browser"
                        data-open-browser="true"
                        onClick={handleOpenInRightSideResolved}
                        className="popover-glass group/hc flex max-w-[344px] items-center gap-2.5 rounded-xl border border-[var(--popover-border,var(--border))] p-3 text-left text-[12px] text-popover-foreground select-none tx-fast cursor-pointer hover:bg-accent/55"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'inline-flex shrink-0 items-center justify-center',
                            fallbackTip.previewDisabled
                              ? 'text-[var(--verdor-amber)]'
                              : 'text-muted-foreground',
                          )}
                        >
                          {fallbackTip.previewDisabled ? (
                            <ShieldOff className="size-[15px]" strokeWidth={1.75} />
                          ) : (
                            <Globe className="size-[15px]" strokeWidth={1.75} />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-mono text-[12px] font-medium leading-[1.3] text-foreground">
                            {fallbackTip.host}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] leading-[1.35] text-muted-foreground">
                            {fallbackTip.hint}
                          </div>
                        </div>
                        <ArrowUpRight
                          className="-mr-0.5 size-[13px] shrink-0 text-muted-foreground/75 tx-fast group-hover/hc:text-foreground"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      </button>
                    ) : (
                      <div className="popover-glass flex max-w-[344px] items-center gap-2.5 rounded-xl border border-[var(--popover-border,var(--border))] p-3 text-left text-[12px] text-popover-foreground select-none">
                        <span
                          aria-hidden="true"
                          className={cn(
                            'inline-flex shrink-0 items-center justify-center',
                            fallbackTip.previewDisabled
                              ? 'text-[var(--verdor-amber)]'
                              : 'text-muted-foreground',
                          )}
                        >
                          {fallbackTip.previewDisabled ? (
                            <ShieldOff className="size-[15px]" strokeWidth={1.75} />
                          ) : (
                            <Globe className="size-[15px]" strokeWidth={1.75} />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-mono text-[12px] font-medium leading-[1.3] text-foreground">
                            {fallbackTip.host}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] leading-[1.35] text-muted-foreground">
                            {fallbackTip.hint}
                          </div>
                        </div>
                      </div>
                    )}
                  </HoverCardContentMorph>
                ) : null}
              </HoverCardOverlayContent>
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        </PreviewCard.Portal>
      </PreviewCard.Root>
    </LinkContextMenu>
  );
}
