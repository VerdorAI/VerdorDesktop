/**
 * `[Renderer]` 内置浏览器底部居中悬浮的毛玻璃人机共驾图标控制条（`design/0061`、`design/0090`）。
 *
 * @remarks
 * - 采用 `spec/0015` 8px/6px 同心圆角与纯 Lucide 图标按钮，极致紧凑不占视口纵向空间；
 * - 承接 `design/0090` 智能体临时让渡（`temp_release:<reason>`）视觉与一键「完成并交还」恢复交互；
 * - **macOS / Windows 原生可见态**：自动提升至同进程专用透明子窗口 Portal
 *   （`verdor-browser-pill-portal`）真实悬浮在 `WebContentsView` 底部居中之上，绝不被原生层遮挡，
 *   且使用显式像素 `maxWidth` + `w-max` 消除 `1×1` 子窗口首帧测量死锁，并关闭跨窗 `backdrop-filter` 避免 Windows DWM 伪影；
 * - **Linux 原生可见态（`dockedBelowViewport: true`）**：因 Linux Wayland `xdg-shell` 与 X11 CSD 无法保证独立透明子窗口跟随主窗定位
 *   （见 `bugs/0170`），自动停靠在 `BrowserDepthFrame` 正下方零遮挡紧凑槽位，既不被原生 `WebContentsView` 遮盖也绝不产生游离窗口；
 * - **Web SPA / 遮挡快照态 / 无原生子窗口环境**：自动无缝降级为视口内 `absolute` 悬浮层。
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, Hand, MousePointerClick, Play, RotateCcw, Wrench, X } from 'lucide-react';
import {
  extractBrowserTempReleaseReason,
  type BrowserTabControlAction,
} from '@shared/types/browser';
import { ControlStatusPill, type ControlStatusPillAction } from '@/components/ui/ControlStatusPill';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  acquireBrowserPillPortalHost,
  isElectronBrowserPillPortalAvailable,
  releaseBrowserPillPortalHost,
  syncBrowserPillPortalBounds,
  type OverlayPortalSlotHandle,
} from '@/lib/electronOverlayPortal';
import type { BrowserDepthVisualMode } from './BrowserDepthFrame';

// ==============================
// 私有 Portal 几何内边距与尺寸常量
// ==============================

const PILL_PORTAL_PADDING_PX = 14;
const PILL_BOTTOM_INSET_PX = 12;
const PILL_HORIZONTAL_INSET_PX = 10;
const PILL_DEFAULT_MAX_WIDTH_PX = 420;

// ==============================
// 导出悬浮控制条属性与组件
// ==============================

/**
 * {@link BrowserControlPill} 组件属性。
 */
export interface BrowserControlPillProps {
  /** 当前浏览器视口所处的视觉与协作模式。 */
  readonly mode: BrowserDepthVisualMode;
  /** 开发者工具窗口当前是否仍处于打开态（决定提示文案与恢复按钮状态）。 */
  readonly devtoolsOpened?: boolean;
  /** 当前页签是否由用户手工移交给智能体。 */
  readonly handedOffFromUser?: boolean;
  /** 可选暂停或智能体主动临时释放原因（例如 `temp_release:<reason>`）。 */
  readonly pauseReason?: string;
  /** 浏览器视口宿主容器引用，用于计算原生透明子窗口底部居中定位矩形。 */
  readonly hostRef?: React.RefObject<HTMLElement | null>;
  /** 原生 `WebContentsView` 当前是否处于真实可见态（为 `true` 时使用专用透明子窗口浮在原生层之上）。 */
  readonly useNativePortal?: boolean;
  /** 为 `true` 时渲染为视口外紧邻底部的零遮挡紧凑停靠槽（Linux 原生浏览器防游离窗口专用）。 */
  readonly dockedBelowViewport?: boolean;
  /** 当前控制条所属分栏租约标识（用于双分栏并发隔离）。 */
  readonly ownerId?: string;
  /** 用户点击控制权切换按钮时触发。 */
  readonly onAction: (action: BrowserTabControlAction) => void;
  /** 用户在标注模式点击退出圈选时触发。 */
  readonly onCancelAnnotation?: () => void;
}

/**
 * `[Renderer]` 悬浮于浏览器视口底部居中（Linux 原生态自动停靠在视口下方零遮挡槽）的纯图标人机共驾状态控制条。
 */
export const BrowserControlPill: React.FC<BrowserControlPillProps> = ({
  mode,
  devtoolsOpened = false,
  handedOffFromUser = false,
  pauseReason,
  hostRef,
  useNativePortal = false,
  dockedBelowViewport = false,
  ownerId = 'browser-pill-pane-0',
  onAction,
  onCancelAnnotation,
}) => {
  const { t } = useAppTranslation('rightSide');
  const pillMeasureRef = React.useRef<HTMLDivElement>(null);
  const [portalSlot, setPortalSlot] = React.useState<OverlayPortalSlotHandle | null>(null);
  const [portalMaxWidthPx, setPortalMaxWidthPx] = React.useState<number>(PILL_DEFAULT_MAX_WIDTH_PX);

  const shouldPortal =
    mode !== 'idle' &&
    !dockedBelowViewport &&
    Boolean(useNativePortal) &&
    Boolean(hostRef) &&
    isElectronBrowserPillPortalAvailable();

  React.useLayoutEffect(() => {
    if (!shouldPortal) {
      releaseBrowserPillPortalHost(ownerId);
      setPortalSlot(null);
      return undefined;
    }
    const handle = acquireBrowserPillPortalHost(ownerId);
    setPortalSlot(handle);
    return () => {
      releaseBrowserPillPortalHost(ownerId);
      setPortalSlot(null);
    };
  }, [shouldPortal, ownerId]);

  React.useLayoutEffect(() => {
    if (!portalSlot || !shouldPortal) return undefined;
    const hostEl = hostRef?.current;
    const measureEl = pillMeasureRef.current;
    if (!hostEl || !measureEl) return undefined;

    let rafId: number | null = null;
    const syncPosition = () => {
      if (portalSlot.portalWindow.closed) {
        setPortalSlot(null);
        return;
      }
      const hostRect = hostEl.getBoundingClientRect();
      if (hostRect.width <= 0 || hostRect.height <= 0) {
        releaseBrowserPillPortalHost(ownerId);
        return;
      }
      const nextMaxWidth = Math.max(180, Math.floor(hostRect.width - PILL_HORIZONTAL_INSET_PX * 2));
      setPortalMaxWidthPx((prev) => (prev === nextMaxWidth ? prev : nextMaxWidth));
      // 立即同步内联 maxWidth，确保即使子窗口尚未扩容（1×1）也能在同帧测出完整单行自然宽度。
      measureEl.style.maxWidth = `${nextMaxWidth}px`;

      const pillRect = measureEl.getBoundingClientRect();
      const width = Math.min(Math.ceil(pillRect.width), nextMaxWidth);
      const height = Math.ceil(pillRect.height);
      if (width <= 0 || height <= 0) {
        return;
      }
      const centeredX = hostRect.left + (hostRect.width - width) / 2;
      const clampedX = Math.max(
        hostRect.left + PILL_HORIZONTAL_INSET_PX,
        Math.min(hostRect.right - width - PILL_HORIZONTAL_INSET_PX, centeredX),
      );
      const clampedY = Math.max(
        hostRect.top + PILL_HORIZONTAL_INSET_PX,
        hostRect.bottom - height - PILL_BOTTOM_INSET_PX,
      );
      void syncBrowserPillPortalBounds(ownerId, {
        x: clampedX,
        y: clampedY,
        width,
        height,
        paddingPx: PILL_PORTAL_PADDING_PX,
      });
    };

    const scheduleSync = () => {
      syncPosition();
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          syncPosition();
        });
      }
    };

    const mainObserver =
      typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleSync) : null;
    mainObserver?.observe(hostEl);

    const portalResizeObserverCtor =
      (portalSlot.portalWindow as Window & { ResizeObserver?: typeof ResizeObserver })
        .ResizeObserver ?? (typeof ResizeObserver === 'function' ? ResizeObserver : null);
    const portalObserver = portalResizeObserverCtor
      ? new portalResizeObserverCtor(scheduleSync)
      : null;
    portalObserver?.observe(measureEl);

    window.addEventListener('resize', scheduleSync);
    window.addEventListener('scroll', scheduleSync, true);
    window.addEventListener('transitionend', scheduleSync, true);
    scheduleSync();

    return () => {
      if (rafId !== null && typeof window !== 'undefined') window.cancelAnimationFrame(rafId);
      mainObserver?.disconnect();
      portalObserver?.disconnect();
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('scroll', scheduleSync, true);
      window.removeEventListener('transitionend', scheduleSync, true);
    };
  }, [portalSlot, shouldPortal, hostRef, ownerId, mode, devtoolsOpened, handedOffFromUser, pauseReason]);

  if (mode === 'idle') return null;

  const isAgent = mode === 'agent_controlled';
  const isStandby = mode === 'agent_standby';
  const isHuman = mode === 'paused_by_human';
  const isDevTools = mode === 'paused_by_devtools';
  const isAnnotating = mode === 'annotating';
  const tempReleaseReason = isHuman ? extractBrowserTempReleaseReason(pauseReason) : null;
  const isTempReleased = tempReleaseReason !== null;

  const statusText = isAnnotating
    ? t('browser.pill.annotating')
    : isAgent
      ? handedOffFromUser
        ? t('browser.pill.agentHandedOff')
        : t('browser.pill.agentControlled')
      : isStandby
        ? handedOffFromUser
          ? t('browser.pill.agentStandbyHandedOff')
          : t('browser.pill.agentStandby')
        : isHuman
          ? isTempReleased
            ? tempReleaseReason
              ? t('browser.pill.tempReleased', { reason: tempReleaseReason })
              : t('browser.pill.tempReleasedDefault')
            : t('browser.pill.pausedByHuman')
          : devtoolsOpened
            ? t('browser.pill.pausedByDevtoolsOpen')
            : t('browser.pill.pausedByDevtoolsClosed');

  const leadingIcon = isAnnotating ? (
    <MousePointerClick className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
  ) : isDevTools ? (
    <Wrench className="size-3.5 shrink-0 text-destructive" strokeWidth={1.8} aria-hidden="true" />
  ) : null;

  const actions: ControlStatusPillAction[] = [];
  if (isAnnotating) {
    actions.push({
      id: 'exit-annotation',
      label: t('browser.pill.exitAnnotation'),
      icon: <X className="size-3.5" strokeWidth={1.85} aria-hidden="true" />,
      iconOnly: true,
      dataSlot: 'browser-pill-exit-annotation',
      onClick: onCancelAnnotation,
    });
  } else if (isAgent || isStandby) {
    actions.push(
      {
        id: 'pause',
        label: t('browser.pill.pauseControl'),
        icon: <Hand className="size-3.5" strokeWidth={1.8} aria-hidden="true" />,
        iconOnly: true,
        dataSlot: 'browser-pill-pause',
        onClick: () => onAction('pause'),
      },
      {
        id: 'reclaim',
        label: t('browser.pill.reclaimTab'),
        icon: <RotateCcw className="size-3.5" strokeWidth={1.8} aria-hidden="true" />,
        iconOnly: true,
        dataSlot: 'browser-pill-reclaim',
        onClick: () => onAction('reclaim'),
      },
    );
  } else if (isHuman) {
    actions.push(
      {
        id: 'resume',
        label: isTempReleased
          ? t('browser.pill.completeAndResume')
          : t('browser.pill.resumeAgent'),
        icon: isTempReleased ? (
          <Check className="size-3.5" strokeWidth={2} aria-hidden="true" />
        ) : (
          <Play className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
        ),
        variant: 'primary',
        iconOnly: true,
        dataSlot: 'browser-pill-resume',
        onClick: () => onAction('resume'),
      },
      {
        id: 'reclaim',
        label: t('browser.pill.reclaimTab'),
        icon: <RotateCcw className="size-3.5" strokeWidth={1.8} aria-hidden="true" />,
        iconOnly: true,
        dataSlot: 'browser-pill-reclaim',
        onClick: () => onAction('reclaim'),
      },
    );
  } else if (isDevTools) {
    actions.push(
      {
        id: 'resume',
        label: t('browser.pill.resumeControl'),
        icon: <Play className="size-3.5" strokeWidth={1.85} aria-hidden="true" />,
        variant: 'primary',
        disabled: devtoolsOpened,
        iconOnly: true,
        dataSlot: 'browser-pill-resume',
        onClick: () => onAction('resume'),
      },
      {
        id: 'reclaim',
        label: t('browser.pill.reclaimTab'),
        icon: <RotateCcw className="size-3.5" strokeWidth={1.8} aria-hidden="true" />,
        iconOnly: true,
        dataSlot: 'browser-pill-reclaim',
        onClick: () => onAction('reclaim'),
      },
    );
  }

  const isElevatedPortal = Boolean(portalSlot && shouldPortal && !portalSlot.portalWindow.closed);

  const pillContent = (
    <div
      ref={pillMeasureRef}
      data-slot="browser-control-pill-slot"
      data-control-mode={mode}
      data-browser-pill-portal={isElevatedPortal ? 'true' : undefined}
      style={
        isElevatedPortal
          ? { width: 'max-content', maxWidth: `${portalMaxWidthPx}px` }
          : undefined
      }
      className={
        isElevatedPortal
          ? 'pointer-events-auto inline-flex whitespace-nowrap'
          : 'pointer-events-auto inline-flex max-w-full'
      }
    >
      <ControlStatusPill
        tone={mode}
        statusText={statusText}
        leadingIcon={leadingIcon}
        actions={actions}
        iconOnlyActions
        dataSlot="browser-control-pill"
      />
    </div>
  );

  if (isElevatedPortal && portalSlot) {
    return createPortal(pillContent, portalSlot.slotElement);
  }

  if (dockedBelowViewport) {
    return (
      <div
        data-slot="browser-control-pill-docked"
        className="flex shrink-0 items-center justify-center px-3 pt-0.5 pb-2"
      >
        {pillContent}
      </div>
    );
  }

  return (
    <div
      data-slot="browser-control-pill-overlay"
      className="pointer-events-none absolute inset-x-3 bottom-3 z-[var(--z-local-float)] flex justify-center"
    >
      {pillContent}
    </div>
  );
};
BrowserControlPill.displayName = 'BrowserControlPill';
