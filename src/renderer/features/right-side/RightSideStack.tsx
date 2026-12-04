import * as React from 'react';
import { m, type Transition } from 'motion/react';
import { cn } from '@/lib/utils';
import {
  RIGHT_MIN_WIDTH,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
  selectGlobalOverlayOccluded,
  selectPaneOccludedForBrowser,
  useUiStore,
} from '@/stores/ui.store';
import { RightSideCard } from './RightSideCard';
import { computeKeepAliveKeys } from './rightSideHelpers';

export { computeKeepAliveKeys };

const SPRING_RIGHT_OPEN: Transition = { type: 'spring', stiffness: 360, damping: 28, mass: 0.9 };
const SPRING_RIGHT_CLOSE: Transition = { type: 'spring', stiffness: 460, damping: 38, mass: 0.85 };
const REDUCED_RIGHT_TRANSITION: Transition = { duration: 0.12, ease: 'easeOut' };
const INSTANT_RIGHT_TRANSITION: Transition = { duration: 0 };

// ==============================
// 导出常量、事件载荷与组件 Props
// ==============================

/**
 * 右侧面板遮挡状态变化时派发给宿主的全局 `CustomEvent` 事件名。
 *
 * @remarks
 * Electron 宿主监听该事件用于同步挂起或恢复内嵌原生 `WebContentsView` 的显示与渲染帧率。
 */
export const RIGHT_SIDE_OCCLUSION_EVENT = 'verdor:right-side-occlusion';

/**
 * {@link RIGHT_SIDE_OCCLUSION_EVENT} 事件的 `detail` 载荷结构。
 */
export interface RightSideOcclusionEventDetail {
  /** 是否触发了任意全局顶层遮挡（命令面板、Popover、模态弹窗、拖拽或链接悬停卡）。 */
  readonly globalOccluded: boolean;

  /** 上方/主面板（`paneIdx = 0`）内嵌浏览器槽位当前是否处于被遮挡状态。 */
  readonly pane0Occluded: boolean;

  /** 下方副面板（`paneIdx = 1`）内嵌浏览器槽位当前是否处于被遮挡状态（含上方全高 Sheet 覆盖场景）。 */
  readonly pane1Occluded: boolean;

  /** 全局命令面板（`⌘K`）当前是否处于打开状态。 */
  readonly commandPaletteOpen: boolean;

  /** 设置悬浮大卡片模态窗当前是否处于打开状态。 */
  readonly settingsModalOpen: boolean;

  /** 编辑对话模态弹窗当前是否处于打开状态。 */
  readonly editSessionModalOpen?: boolean;

  /** 当前活跃打开的 Popover 浮层数量。 */
  readonly popoverOpenCount: number;

  /** 当前活跃打开的模态对话框数量。 */
  readonly modalOpenCount: number;

  /** 当前是否正在拖拽调整右侧面板宽度或上下分栏比例。 */
  readonly rightDragging: boolean;

  /** 链接悬停预览卡当前是否处于打开状态。 */
  readonly hoverCardOpen: boolean;

  /** 右侧面板当前是否启用桌面端「上下一分二」布局。 */
  readonly rightSplit: boolean;
}

/**
 * {@link RightSideStack} 组件属性。
 */
export interface RightSideStackProps {
  /** 当前路由上下文是否允许展示右侧面板栈（在独立全页设置、连接与工作区视图中为 `false`）。 */
  visible: boolean;

  /** 当前视口总宽度（像素），透传给子级 {@link RightSideCard} 计算自适应 Sheet 宽度。 */
  viewportWidth: number;

  /**
   * 是否处于窄屏断点（`< 1024px`）。
   *
   * @defaultValue false
   */
  isNarrowViewport?: boolean;

  /**
   * 是否处于移动 Web 小屏断点（`< 768px`），启用全屏布局并禁用分栏与拖拽。
   *
   * @defaultValue false
   */
  isMobileViewport?: boolean;

  /** 可选附加根容器类名。 */
  className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 悬浮双全高工作台的右侧面板栈容器。
 *
 * @remarks
 * 布局与协同契约：
 * - **双平台视口模式**：桌面端悬浮于 `fixed top-2.5 right-2.5 bottom-2.5`；移动 Web（`< 768px`）切换为全屏 `fixed inset-0`；
 * - **单卡与一分二模式**：桌面开启 `rightSplit` 时渲染上下两个 {@link RightSideCard} 与水平分隔拖拽条，容器故意**不设** `overflow-hidden`，
 *   使任一卡片展开 Sheet 时可同时向左延伸并纵向扩张至 `100%` 覆盖同侧兄弟卡片；
 * - **离屏 Keep-Alive 宿主**：维护隐藏 `[data-keep-alive-host="true"]` 槽位以在标签切换期间保持 `terminal` 与插件实例身份；
 * - **原生浏览器遮挡协同**：汇总全局浮层与分栏 Sheet 覆盖状态，标注 `data-overlay-occluded`、`data-pane0-browser-occluded`、
 *   `data-pane1-browser-occluded` 属性，仅在遮挡布尔快照实际变更时在 `window` 上派发 {@link RIGHT_SIDE_OCCLUSION_EVENT}；
 * - **资源清理**：组件卸载时兜底清理未结束的纵向分栏拖拽事件与 `resizing-row` / `rightDragging` 状态。
 *
 * @param props - 组件属性 {@link RightSideStackProps}
 * @returns 右侧面板栈容器元素；当 `visible === false` 时返回 `null`
 */
export const RightSideStack: React.FC<RightSideStackProps> = ({
  visible,
  viewportWidth,
  isNarrowViewport = false,
  isMobileViewport = false,
  className,
}) => {
  const rightOpen = useUiStore((s) => s.rightOpen);
  const rightBaseWidth = useUiStore((s) => s.rightBaseWidth);
  const rightSplit = useUiStore((s) => s.rightSplit);
  const splitRatio = useUiStore((s) => s.splitRatio);
  const panes = useUiStore((s) => s.panes);
  const commandPaletteOpen = useUiStore((s) => s.commandPaletteOpen);
  const settingsModalOpen = useUiStore((s) => s.settingsModalOpen);
  const editSessionModalId = useUiStore((s) => s.editSessionModalId);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const popoverOpenCount = useUiStore((s) => s.popoverOpenCount);
  const modalOpenCount = useUiStore((s) => s.modalOpenCount);
  const rightDragging = useUiStore((s) => s.rightDragging);
  const hoverCardOpen = useUiStore((s) => s.hoverCardOpen);
  const setSplitRatio = useUiStore((s) => s.setSplitRatio);

  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const splitDragCleanupRef = React.useRef<(() => void) | null>(null);

  const effectiveRightSplit = rightSplit && !isMobileViewport;
  const pane0SheetOpen = panes[0].sheetOpen;
  const pane1SheetOpen = panes[1].sheetOpen;

  const occlusionSnapshot = React.useMemo(
    () => ({
      commandPaletteOpen,
      settingsModalOpen,
      editSessionModalId,
      popoverOpenCount,
      modalOpenCount,
      rightDragging,
      hoverCardOpen,
      rightSplit: effectiveRightSplit,
      panes,
    }),
    [
      commandPaletteOpen,
      settingsModalOpen,
      editSessionModalId,
      popoverOpenCount,
      modalOpenCount,
      rightDragging,
      hoverCardOpen,
      effectiveRightSplit,
      panes,
    ],
  );

  const globalOccluded = selectGlobalOverlayOccluded(occlusionSnapshot);
  const pane0Occluded = selectPaneOccludedForBrowser(occlusionSnapshot, 0);
  const pane1Occluded = selectPaneOccludedForBrowser(occlusionSnapshot, 1);

  const keepAliveKeys = React.useMemo(() => computeKeepAliveKeys(panes), [panes]);

  const prevOcclusionRef = React.useRef<{
    globalOccluded: boolean;
    pane0Occluded: boolean;
    pane1Occluded: boolean;
  } | null>(null);

  React.useEffect(() => {
    if (!visible || typeof window === 'undefined' || typeof CustomEvent === 'undefined') {
      return;
    }
    const prev = prevOcclusionRef.current;
    if (
      prev &&
      prev.globalOccluded === globalOccluded &&
      prev.pane0Occluded === pane0Occluded &&
      prev.pane1Occluded === pane1Occluded
    ) {
      return;
    }
    prevOcclusionRef.current = { globalOccluded, pane0Occluded, pane1Occluded };
    const detail: RightSideOcclusionEventDetail = {
      globalOccluded,
      pane0Occluded,
      pane1Occluded,
      commandPaletteOpen,
      settingsModalOpen,
      editSessionModalOpen: Boolean(editSessionModalId),
      popoverOpenCount,
      modalOpenCount,
      rightDragging,
      hoverCardOpen,
      rightSplit: effectiveRightSplit,
    };
    window.dispatchEvent(new CustomEvent<RightSideOcclusionEventDetail>(RIGHT_SIDE_OCCLUSION_EVENT, { detail }));
  }, [
    visible,
    globalOccluded,
    pane0Occluded,
    pane1Occluded,
    commandPaletteOpen,
    settingsModalOpen,
    editSessionModalId,
    popoverOpenCount,
    modalOpenCount,
    rightDragging,
    hoverCardOpen,
    effectiveRightSplit,
  ]);

  React.useEffect(() => {
    return () => {
      splitDragCleanupRef.current?.();
    };
  }, []);

  if (!visible) {
    return null;
  }

  const anySheetOpen = pane0SheetOpen || (effectiveRightSplit && pane1SheetOpen);
  const splitPercent = Math.round(splitRatio * 1000) / 10;

  const handleSplitDividerMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || isMobileViewport) return;
    event.preventDefault();
    event.stopPropagation();

    const mountEl = mountRef.current;
    if (!mountEl) return;

    splitDragCleanupRef.current?.();
    document.body.classList.add('resizing-row');
    useUiStore.getState().setRightDragging(true);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const rect = mountEl.getBoundingClientRect();
      if (rect.height <= 0) return;
      const rawRatio = (moveEvent.clientY - rect.top) / rect.height;
      const clamped = Math.max(SPLIT_RATIO_MIN, Math.min(SPLIT_RATIO_MAX, rawRatio));
      setSplitRatio(clamped);
    };

    const cleanup = () => {
      document.body.classList.remove('resizing-row');
      useUiStore.getState().setRightDragging(false);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      splitDragCleanupRef.current = null;
    };

    splitDragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const effectiveRightWidth = Math.max(RIGHT_MIN_WIDTH, Math.round(rightBaseWidth));
  const rightTransition: Transition =
    rightDragging || resolvedMotionMode === 'off'
      ? INSTANT_RIGHT_TRANSITION
      : resolvedMotionMode === 'reduced'
        ? REDUCED_RIGHT_TRANSITION
        : rightOpen
          ? SPRING_RIGHT_OPEN
          : SPRING_RIGHT_CLOSE;
  const closedOffsetX = isMobileViewport ? viewportWidth + 24 : effectiveRightWidth + 24;

  return (
    <m.div
      data-slot="right-side-stack"
      data-right-open={rightOpen ? 'true' : 'false'}
      data-right-split={effectiveRightSplit ? 'true' : 'false'}
      data-mobile-viewport={isMobileViewport ? 'true' : 'false'}
      data-overlay-occluded={String(globalOccluded)}
      data-pane0-browser-occluded={String(pane0Occluded)}
      data-pane1-browser-occluded={String(pane1Occluded)}
      aria-hidden={!rightOpen}
      initial={false}
      animate={
        resolvedMotionMode === 'full'
          ? {
              x: rightOpen ? 0 : closedOffsetX,
              opacity: rightOpen ? 1 : 0,
            }
          : {
              x: 0,
              opacity: rightOpen ? 1 : 0,
            }
      }
      transition={rightTransition}
      onAnimationComplete={() => {
        if (rightOpen && typeof window !== 'undefined') {
          window.dispatchEvent(new Event('resize'));
        }
      }}
      className={cn(
        'fixed flex flex-col',
        isMobileViewport ? 'inset-0' : 'top-2.5 right-2.5 bottom-2.5',
        anySheetOpen ? 'z-[var(--z-sheet-float)]' : 'z-[var(--z-side-float)]',
        rightOpen ? 'pointer-events-auto' : 'pointer-events-none',
        className,
      )}
      style={{
        width: isMobileViewport ? '100%' : `${effectiveRightWidth}px`,
      }}
    >
      {/* 离屏 Keep-Alive 宿主：在标签切换期间保活终端 PTY 与已注册插件槽位身份 */}
      <div
        data-keep-alive-host="true"
        aria-hidden="true"
        className="pointer-events-none fixed -left-[9999px] top-0 h-0 w-0 overflow-hidden opacity-0"
      >
        {keepAliveKeys.map((slotKey) => (
          <div key={slotKey} data-keep-alive-slot={slotKey} />
        ))}
      </div>

      {/* 故意保留可见溢出边界，使子卡片可以同时向左并向全高平滑展开 Sheet */}
      <div ref={mountRef} className="relative flex min-h-0 flex-1 flex-col">
        <RightSideCard
          paneIdx={0}
          viewportWidth={viewportWidth}
          isNarrowViewport={isNarrowViewport}
          isMobileViewport={isMobileViewport}
        />

        {effectiveRightSplit && !anySheetOpen ? (
          <div
            data-split-divider="true"
            role="separator"
            aria-orientation="horizontal"
            aria-label="拖拽调整上下分栏高度比例"
            title="拖拽调整上下两个 Right Side 高度比例"
            onMouseDown={handleSplitDividerMouseDown}
            className="group absolute right-0 left-0 z-[calc(var(--z-side-float)+1)] flex h-[10px] cursor-row-resize items-center justify-center"
            style={{ top: `calc(${splitPercent}% - 5px)` }}
          >
            <div className="h-1 w-12 rounded-full bg-border tx-fast group-hover:bg-primary/60" />
          </div>
        ) : null}

        {effectiveRightSplit ? (
          <RightSideCard
            paneIdx={1}
            viewportWidth={viewportWidth}
            isNarrowViewport={isNarrowViewport}
            isMobileViewport={isMobileViewport}
          />
        ) : null}
      </div>
    </m.div>
  );
};
RightSideStack.displayName = 'RightSideStack';
