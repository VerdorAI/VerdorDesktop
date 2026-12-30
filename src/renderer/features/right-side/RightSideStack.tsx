/**
 * `[Renderer]` 右侧悬浮双全高工作台容器栈（管理单/双栏布局、分割线拖拽、页签拖放分栏与原生浏览器遮挡广播）。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0063`、`design/0084`、`spec/0008`、`spec/0020` 与 `incidents/0017`；
 * 负责将全局浮层与分栏覆盖状态实时汇总为 {@link RIGHT_SIDE_OCCLUSION_EVENT} 广播至原生 `WebContentsView` 协调层。
 */

import * as React from 'react';
import {
  AnimatePresence,
  animate,
  m,
  motionValue,
  type MotionValue,
  type Transition,
} from 'motion/react';
import { Rows2 } from 'lucide-react';
import { useActiveLabelDrag } from '@/components/label-drag';
import { renderAnchoredPortal } from '@/components/ui/anchored-portal';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  EASE_OUT_EXPO,
  SPRING_VELVET_DISMISS,
  SPRING_VELVET_PANEL,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { recordActiveDragGeometry } from '@/stores/right-side-session.coordinator';
import { useSessionStore } from '@/stores/session.store';
import {
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
  getRightSideModuleMeta,
  isPluginTabId,
  isRightInlineDetailWidth,
  resolveEffectiveRightBaseWidth,
  selectGlobalOverlayOccluded,
  selectPaneOccludedForBrowser,
  useUiStore,
  type RightSideTabId,
} from '@/stores/ui.store';
import { RightModuleIcon, RightPluginIcon } from './RightModuleIcon';
import { RightSideCard } from './RightSideCard';
import {
  RightTabDragContext,
  type ActiveRightTabDrag,
  type RightTabDragContextValue,
} from './RightTabDragContext';
import {
  computeKeepAliveKeys,
  resolveRightTabDropTarget,
  type RightBoxRect,
  type RightTabDropTarget,
  type RightTabRectSnapshot,
} from './rightSideHelpers';

export { computeKeepAliveKeys };
// 面板开关弹簧唯一真源统一来自 `@/lib/motion`（spec/0020 条款 2–4）
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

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
  /** 是否触发了任意重遮挡全局浮层（命令面板、设置/编辑模态弹窗、Popover 或边缘拖拽；HoverCard 不再触发冻结）。 */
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

  /**
   * 是否处于 `route-enter` / `new-session` 对话优先入场隐匿期：保持外壳与 Keep-Alive 宿主挂载不断链，
   * 但以 `content-visibility: hidden` + `opacity: 0` 离屏休眠、暂停遮挡广播与展示动画，
   * 待对话入场落稳后再平滑展开（BUG 0207 · P1-Perf-4）。
   *
   * @defaultValue false
   */
  hiddenForEntrance?: boolean;

  /**
   * 是否处于对话优先入场门禁期（保持壳体与保活宿主不动，延后内部正文渲染与数据加载，`spec/0020`）。
   *
   * @defaultValue false
   */
  deferred?: boolean;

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

  /**
   * 桌面端与对话区裁切右界共用的只读双向位移真源（由 `CorridorMotion` 独占驱动：
   * 展开态 `> 0 -> 0`、收起态 `< 0 -> 0`；本组件仅只读镜像而不交由自身 `initial`/`animate` 接管，
   * 避免两个弹簧错帧、收起撕裂或回退劫持）。
   */
  openingX?: MotionValue<number>;

  /** 通知调用方退场已完成；工作台走廊不依赖此回调计算可用宽度。 */
  onCloseAnimationComplete?: () => void;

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
  hiddenForEntrance = false,
  deferred = false,
  viewportWidth,
  isNarrowViewport = false,
  isMobileViewport = false,
  openingX,
  onCloseAnimationComplete,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const rightOpen = useUiStore((s) => s.rightOpen);
  const rightBaseWidth = useUiStore((s) => s.rightBaseWidth);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const rightSplit = useUiStore((s) => s.rightSplit);
  const splitRatio = useUiStore((s) => s.splitRatio);
  const panes = useUiStore((s) => s.panes);
  const commandPaletteOpen = useUiStore((s) => s.commandPaletteOpen);
  const settingsModalOpen = useUiStore((s) => s.settingsModalOpen);
  const editSessionModalId = useUiStore((s) => s.editSessionModalId);
  const filePreviewMaximizedPane = useUiStore((s) => s.filePreviewMaximizedPane);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const sessionBoardRevealSeq = useUiStore((s) => s.sessionBoardRevealSeq);
  const popoverOpenCount = useUiStore((s) => s.popoverOpenCount);
  const modalOpenCount = useUiStore((s) => s.modalOpenCount);
  const rightDragging = useUiStore((s) => s.rightDragging);
  const hoverCardOpen = useUiStore((s) => s.hoverCardOpen);
  const setSplitRatio = useUiStore((s) => s.setSplitRatio);
  const collapseAllSheets = useUiStore((s) => s.collapseAllSheets);
  const activeLabelDrag = useActiveLabelDrag();
  const isLabelDragging = activeLabelDrag?.phase === 'dragging';

  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const splitDragCleanupRef = React.useRef<(() => void) | null>(null);
  const tabDragCleanupRef = React.useRef<(() => void) | null>(null);

  const [activeTabDrag, setActiveTabDrag] = React.useState<ActiveRightTabDrag | null>(null);
  const [tabDropTarget, setTabDropTarget] = React.useState<RightTabDropTarget | null>(null);

  const effectiveVisible = visible && !hiddenForEntrance;
  const effectiveRightOpen = rightOpen && !hiddenForEntrance;
  const effectiveRightSplit = rightSplit && !isMobileViewport;
  const pane0SheetOpen = panes[0].sheetOpen;
  const pane1SheetOpen = panes[1].sheetOpen;
  const effectiveMaximizedPane =
    effectiveRightOpen &&
    !isMobileViewport &&
    filePreviewMaximizedPane !== null &&
    (filePreviewMaximizedPane === 0 || effectiveRightSplit)
      ? filePreviewMaximizedPane
      : null;

  const occlusionSnapshot = React.useMemo(
    () => ({
      commandPaletteOpen,
      settingsModalOpen,
      editSessionModalId,
      filePreviewMaximizedPane: effectiveMaximizedPane,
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
      effectiveMaximizedPane,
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
    if (!effectiveVisible || typeof window === 'undefined' || typeof CustomEvent === 'undefined') {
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
    effectiveVisible,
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
      tabDragCleanupRef.current?.();
    };
  }, []);

  const startTabPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLElement>, fromPaneIdx: 0 | 1, tabId: RightSideTabId) => {
      if (event.button !== 0 || isMobileViewport) return;
      const targetEl = event.target as HTMLElement | null;
      if (targetEl?.closest('button[data-tab-close="true"]')) return;

      tabDragCleanupRef.current?.();

      const startX = event.clientX;
      const startY = event.clientY;
      let draggingStarted = false;
      let latestDropTarget: RightTabDropTarget | null = null;

      const toBoxRect = (rect: DOMRect | undefined): RightBoxRect | null =>
        rect
          ? {
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
              width: rect.width,
              height: rect.height,
            }
          : null;

      const readPaneTabs = (paneIdx: 0 | 1): RightTabRectSnapshot[] => {
        const listEl = mountRef.current?.querySelector<HTMLElement>(
          `[data-pane-tablist="${paneIdx}"]`,
        );
        if (!listEl) return [];
        const items = listEl.querySelectorAll<HTMLElement>('[data-tab-id]');
        const snapshots: RightTabRectSnapshot[] = [];
        items.forEach((el, index) => {
          const id = el.getAttribute('data-tab-id') as RightSideTabId | null;
          if (!id) return;
          const r = el.getBoundingClientRect();
          snapshots.push({ index, left: r.left, right: r.right, tabId: id });
        });
        return snapshots;
      };

      const computeCurrentDrop = (clientX: number, clientY: number): RightTabDropTarget | null => {
        const mountEl = mountRef.current;
        if (!mountEl) return null;
        const ui = useUiStore.getState();
        const sourcePane = ui.panes[fromPaneIdx];
        const sourceTabCount = sourcePane.openTabs.length + sourcePane.openPluginTabs.length;
        const splitActive = ui.rightSplit && !isMobileViewport;
        const pane0El = mountEl.querySelector<HTMLElement>('[data-pane-card="0"]');
        const pane1El = mountEl.querySelector<HTMLElement>('[data-pane-card="1"]');
        const list0El = mountEl.querySelector<HTMLElement>('[data-pane-tablist="0"]');
        const list1El = mountEl.querySelector<HTMLElement>('[data-pane-tablist="1"]');

        return resolveRightTabDropTarget({
          clientX,
          clientY,
          fromPaneIdx,
          sourceTabCount,
          rightSplit: splitActive,
          stackRect: toBoxRect(mountEl.getBoundingClientRect()),
          paneRects: [
            toBoxRect(pane0El?.getBoundingClientRect()),
            toBoxRect(pane1El?.getBoundingClientRect()),
          ],
          tablistRects: [
            toBoxRect(list0El?.getBoundingClientRect()),
            toBoxRect(list1El?.getBoundingClientRect()),
          ],
          tabsByPane: [readPaneTabs(0), readPaneTabs(1)],
        });
      };

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (!draggingStarted) {
          if (Math.hypot(dx, dy) < 6) return;
          draggingStarted = true;
          useUiStore.getState().setRightDragging(true);
        }

        const nextTarget = computeCurrentDrop(moveEvent.clientX, moveEvent.clientY);
        latestDropTarget = nextTarget;
        setActiveTabDrag({
          fromPaneIdx,
          tabId,
          clientX: moveEvent.clientX,
          clientY: moveEvent.clientY,
        });
        setTabDropTarget(nextTarget);
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handleCancel);
        window.removeEventListener('blur', handleCancel);
        window.removeEventListener('keydown', handleKeyDown);
        tabDragCleanupRef.current = null;
        if (draggingStarted) {
          useUiStore.getState().setRightDragging(false);
        }
        setActiveTabDrag(null);
        setTabDropTarget(null);
      };

      const handleCancel = () => {
        latestDropTarget = null;
        cleanup();
      };

      const handleKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === 'Escape') {
          keyEvent.preventDefault();
          handleCancel();
        }
      };

      const handlePointerUp = (upEvent: PointerEvent) => {
        const wasDragging = draggingStarted;
        const resolvedTarget = wasDragging
          ? (computeCurrentDrop(upEvent.clientX, upEvent.clientY) ?? latestDropTarget)
          : null;
        cleanup();

        if (!wasDragging) return;

        // 抑制拖拽松手后紧随其后的合成 click 事件，避免误点标签或卡片按钮。
        const suppressClick = (clickEvent: MouseEvent) => {
          clickEvent.preventDefault();
          clickEvent.stopPropagation();
        };
        window.addEventListener('click', suppressClick, true);
        setTimeout(() => {
          window.removeEventListener('click', suppressClick, true);
        }, 0);

        if (!resolvedTarget) return;
        const ui = useUiStore.getState();
        if (resolvedTarget.kind === 'split-bottom') {
          ui.moveTabToPane(fromPaneIdx, 1, tabId, { splitIfNeeded: true });
        } else if (resolvedTarget.kind === 'move-pane') {
          ui.moveTabToPane(fromPaneIdx, resolvedTarget.targetPaneIdx, tabId, {
            targetIndex: resolvedTarget.insertIndex,
          });
        } else if (resolvedTarget.kind === 'reorder') {
          const pane = ui.panes[resolvedTarget.paneIdx];
          const allTabs: RightSideTabId[] = [...pane.openTabs, ...pane.openPluginTabs];
          const currentIndex = allTabs.indexOf(tabId);
          if (currentIndex !== -1) {
            const finalIndex =
              resolvedTarget.insertIndex > currentIndex
                ? resolvedTarget.insertIndex - 1
                : resolvedTarget.insertIndex;
            ui.reorderTabInPane(resolvedTarget.paneIdx, tabId, finalIndex);
          }
        }
      };

      tabDragCleanupRef.current = cleanup;
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handleCancel);
      window.addEventListener('blur', handleCancel);
      window.addEventListener('keydown', handleKeyDown);
    },
    [isMobileViewport],
  );

  const tabDragContextValue = React.useMemo<RightTabDragContextValue>(
    () => ({
      activeDrag: activeTabDrag,
      dropTarget: tabDropTarget,
      startTabPointerDown,
    }),
    [activeTabDrag, tabDropTarget, startTabPointerDown],
  );

  const rightSidePluginSlots = useUiStore((s) => s.rightSidePluginSlots);
  const draggingGhostInfo = React.useMemo(() => {
    if (!activeTabDrag) return null;
    if (isPluginTabId(activeTabDrag.tabId)) {
      const slot = rightSidePluginSlots[activeTabDrag.tabId];
      return {
        isPlugin: true as const,
        icon: slot?.icon,
        label: slot?.title ?? activeTabDrag.tabId,
      };
    }
    return {
      isPlugin: false as const,
      moduleId: activeTabDrag.tabId,
      label: t(`modules.${activeTabDrag.tabId}`, {
        defaultValue: getRightSideModuleMeta(activeTabDrag.tabId).label,
      }),
    };
  }, [activeTabDrag, rightSidePluginSlots, t]);

  // 记录从不可见路由/门禁态（effectiveVisible: false -> true）或新建会话自动展开（sessionBoardRevealSeq > 0）的弹出状态，
  // 确保桌面端复用 CorridorMotion 共享 rightEdgeX、窄屏端自主播放 SPRING_VELVET_PANEL 丝绒滑入（spec/0020 · P0-4）。
  const prevVisibleRef = React.useRef(effectiveVisible);
  const revealedFromHiddenRef = React.useRef(false);
  const mountRevealSeqRef = React.useRef<number>(
    effectiveVisible && effectiveRightOpen && sessionBoardRevealSeq > 0 ? sessionBoardRevealSeq : 0,
  );
  if (effectiveVisible && !prevVisibleRef.current) {
    revealedFromHiddenRef.current = effectiveRightOpen;
    mountRevealSeqRef.current =
      effectiveRightOpen && sessionBoardRevealSeq > 0 ? sessionBoardRevealSeq : 0;
  } else if (!effectiveVisible || !effectiveRightOpen) {
    revealedFromHiddenRef.current = false;
  }
  prevVisibleRef.current = effectiveVisible;
  const shouldPlayAutoReveal =
    effectiveVisible &&
    effectiveRightOpen &&
    (revealedFromHiddenRef.current ||
      (mountRevealSeqRef.current > 0 && mountRevealSeqRef.current === sessionBoardRevealSeq));

  const effectiveViewportWidth =
    viewportWidth > 0
      ? viewportWidth
      : typeof window !== 'undefined'
        ? window.innerWidth
        : 1440;
  const effectiveRightWidth = resolveEffectiveRightBaseWidth({
    rightBaseWidth,
    viewportWidth: effectiveViewportWidth,
    sidebarOpen: isNarrowViewport ? false : sidebarOpen,
    sidebarWidth,
  });
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const closedOffsetX = isMobileViewport ? effectiveViewportWidth + 24 : effectiveRightWidth + 24;
  const sharedEdgeX = effectiveMotionMode === 'full' ? openingX : undefined;

  // 独立持有面板横向位移 MotionValue：禁止把共享 openingX（rightEdgeX）直接绑到本组件的
  // motion initial/animate 上，避免 motion-dom 移除 animate.x 时触发回退动画劫持 rightEdgeX
  // 或首挂 initial.x 在渲染期污染 rightEdgeX 导致双倍甩偏（BUG 0158）。
  const [panelX] = React.useState(() =>
    motionValue(
      effectiveVisible && !effectiveRightOpen && effectiveMotionMode === 'full'
        ? closedOffsetX
        : !effectiveVisible && effectiveMotionMode === 'full'
          ? closedOffsetX
          : 0,
    ),
  );
  const stackRef = React.useRef<HTMLDivElement | null>(null);
  const prevMotionStateRef = React.useRef<{ visible: boolean; rightOpen: boolean } | null>(null);
  const closedOffsetRef = React.useRef(closedOffsetX);
  closedOffsetRef.current = closedOffsetX;

  useIsomorphicLayoutEffect(() => {
    const stackEl = stackRef.current;
    if (!stackEl) return;
    if (effectiveRightOpen) {
      stackEl.style.contentVisibility = '';
    } else if (hiddenForEntrance || effectiveMotionMode === 'off' || !prevMotionStateRef.current) {
      stackEl.style.contentVisibility = 'hidden';
    }
  }, [effectiveVisible, effectiveRightOpen, hiddenForEntrance, effectiveMotionMode]);

  useIsomorphicLayoutEffect(() => {
    const prev = prevMotionStateRef.current;
    prevMotionStateRef.current = { visible: effectiveVisible, rightOpen: effectiveRightOpen };

    if (!effectiveVisible) {
      panelX.stop();
      if (hiddenForEntrance && effectiveMotionMode === 'full') {
        panelX.jump(closedOffsetRef.current);
      }
      return undefined;
    }

    if (effectiveMotionMode !== 'full') {
      panelX.jump(0);
      return undefined;
    }

    if (effectiveRightOpen) {
      if (sharedEdgeX) {
        // 桌面展开态只读镜像 CorridorMotion 的共享 rightEdgeX（截断负值确保展开态下右缘贴边不漏缝），
        // 保持滚动条、顶栏按钮、悬浮看板与面板左缘同源零缝同步。
        panelX.jump(Math.max(0, sharedEdgeX.get()));
        return sharedEdgeX.on('change', (latest) => {
          panelX.set(Math.max(0, latest));
        });
      }

      // 窄屏 / 移动端（无走廊共享右界位移）或独立挂载：由 panelX 自行完成丝绒入场。
      const justRevealed = Boolean(
        (!prev && shouldPlayAutoReveal) || (prev && !prev.visible),
      );
      const justOpened = Boolean(prev?.visible && !prev.rightOpen);
      if (justRevealed) {
        panelX.jump(closedOffsetRef.current);
      }
      if ((justRevealed || justOpened || panelX.get() !== 0) && !rightDragging) {
        const controls = animate(panelX, 0, {
          ...SPRING_VELVET_PANEL,
          restDelta: 0.5,
          restSpeed: 10,
        });
        return () => {
          controls.stop();
        };
      }
      panelX.jump(0);
      return undefined;
    }

    // 关闭态：仅在可见且刚由展开切向关闭时播放退场滑出；首挂关闭或已关闭状态宽变直接落位。
    const justClosed = Boolean(prev?.visible && prev.rightOpen);
    if (justClosed && !rightDragging) {
      const startEdge = sharedEdgeX ? sharedEdgeX.get() : 0;
      if (sharedEdgeX && startEdge < -0.5) {
        // 桌面收起态同样只读派生自共享 rightEdgeX（startEdge < 0 -> 0），
        // 保持面板左缘与退场中的滚动条、顶栏按钮、悬浮看板 100% 同源单弹簧零穿模同步。
        const startPanelX = panelX.get();
        const endPanelX = closedOffsetX;
        const syncClosingPanelX = (latestEdge: number) => {
          const progress = Math.max(0, Math.min(1, 1 - latestEdge / startEdge));
          panelX.set(startPanelX + (endPanelX - startPanelX) * progress);
        };
        syncClosingPanelX(startEdge);
        return sharedEdgeX.on('change', syncClosingPanelX);
      }

      const controls = animate(panelX, closedOffsetX, {
        ...SPRING_VELVET_DISMISS,
        restDelta: 0.5,
        restSpeed: 10,
      });
      return () => {
        controls.stop();
      };
    }

    panelX.jump(closedOffsetX);
    return undefined;
  }, [
    effectiveVisible,
    effectiveRightOpen,
    hiddenForEntrance,
    effectiveMotionMode,
    sharedEdgeX,
    rightDragging,
    shouldPlayAutoReveal,
    // 展开态屏蔽 closedOffsetX 依赖，避免拖拽改宽或侧栏联动钳制宽时重复触发。
    effectiveRightOpen ? 0 : closedOffsetX,
    panelX,
  ]);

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

    let lastDraggedRatio: number | null = null;
    let pendingClientY: number | null = null;
    let splitRafId: number | null = null;

    const applyRatioAtClientY = (clientY: number) => {
      const rect = mountEl.getBoundingClientRect();
      if (rect.height <= 0) return;
      const rawRatio = (clientY - rect.top) / rect.height;
      const clamped = Math.max(SPLIT_RATIO_MIN, Math.min(SPLIT_RATIO_MAX, rawRatio));
      lastDraggedRatio = clamped;
      setSplitRatio(clamped);
    };

    const handleMouseMove = (moveEvent: MouseEvent) => {
      pendingClientY = moveEvent.clientY;
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        if (splitRafId !== null) return;
        splitRafId = window.requestAnimationFrame(() => {
          splitRafId = null;
          if (pendingClientY !== null) {
            const nextY = pendingClientY;
            pendingClientY = null;
            applyRatioAtClientY(nextY);
          }
        });
      } else {
        const nextY = pendingClientY;
        pendingClientY = null;
        applyRatioAtClientY(nextY);
      }
    };

    const cleanup = () => {
      if (splitRafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(splitRafId);
        splitRafId = null;
      }
      if (pendingClientY !== null) {
        const finalY = pendingClientY;
        pendingClientY = null;
        applyRatioAtClientY(finalY);
      }
      document.body.classList.remove('resizing-row');
      useUiStore.getState().setRightDragging(false);
      if (lastDraggedRatio !== null) {
        const activeSid = useSessionStore.getState().activeSessionId;
        if (activeSid) {
          recordActiveDragGeometry(activeSid, { splitRatio: lastDraggedRatio });
        }
      }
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

  const hasMaximizedFilePreview = effectiveMaximizedPane !== null;
  const isInlineDetail =
    !isMobileViewport && isRightInlineDetailWidth(effectiveRightWidth, effectiveViewportWidth);
  // 仅在桌面端真正的覆盖式 Sheet 展开且未处于应用内最大化态时挂载背后遮罩层；最大化态本体铺满 inset-0（BUG 0137 / BUG 0178）。
  const hasOverlaySheetOpen =
    effectiveRightOpen && !isMobileViewport && !isInlineDetail && anySheetOpen && !hasMaximizedFilePreview;
  // 340ms 首条消息落稳等待已由 WorkbenchShell 门控统一计时，此处与 LeftSide paddingRight 同步 0ms 起步滑入。
  const rightTransition: Transition = resolveVelvetTransition(
    resolvedMotionMode,
    effectiveRightOpen ? SPRING_VELVET_PANEL : SPRING_VELVET_DISMISS,
    {
      dragging: rightDragging,
      isWindowVisible,
    },
  );
  const initialMountState =
    shouldPlayAutoReveal && effectiveMotionMode !== 'off' ? { opacity: 0 } : false;

  return (
    <>
      {/* 覆盖式 Sheet 专属交互遮罩层：位于 RightSideStack 之前的同级 z-[var(--z-sheet-float)] 节点，
          阻断背后主画布、输入框、左侧导航栏与侧栏拖拽手柄的 hover/拖拽/点击穿透；物理标签拖拽时放行落点（BUG 0137 / BUG 0126）。 */}
      <AnimatePresence>
        {hasOverlaySheetOpen ? (
          <m.div
            key="right-sheet-backdrop"
            data-slot="right-sheet-backdrop"
            data-dragging-passthrough={isLabelDragging ? 'true' : 'false'}
            role="presentation"
            aria-label={t('shell.closeDetailBackdropAria')}
            initial={effectiveMotionMode === 'off' ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={effectiveMotionMode === 'off' ? undefined : { opacity: 0 }}
            transition={
              effectiveMotionMode === 'off'
                ? { duration: 0 }
                : { duration: 0.16, ease: EASE_OUT_EXPO }
            }
            className={cn(
              'fixed inset-0 z-[var(--z-sheet-float)] select-none bg-foreground/10 dark:bg-black/35 [-webkit-app-region:no-drag]',
              isLabelDragging ? 'pointer-events-none' : 'pointer-events-auto cursor-default',
            )}
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              collapseAllSheets();
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              collapseAllSheets();
            }}
            onWheel={(event) => {
              event.stopPropagation();
            }}
          />
        ) : null}
      </AnimatePresence>

      <m.div
        ref={stackRef}
        data-slot="right-side-stack"
        data-right-open={effectiveRightOpen ? 'true' : 'false'}
        data-right-entrance-hidden={hiddenForEntrance ? 'true' : undefined}
        data-right-split={effectiveRightSplit ? 'true' : 'false'}
        data-mobile-viewport={isMobileViewport ? 'true' : 'false'}
        data-file-preview-maximized={hasMaximizedFilePreview ? 'true' : 'false'}
        data-overlay-occluded={String(globalOccluded)}
        data-pane0-browser-occluded={String(pane0Occluded)}
        data-pane1-browser-occluded={String(pane1Occluded)}
        aria-hidden={!effectiveRightOpen}
        initial={initialMountState}
        animate={{ opacity: effectiveRightOpen ? 1 : 0 }}
        transition={hiddenForEntrance ? { duration: 0 } : rightTransition}
        onAnimationComplete={() => {
          if (effectiveRightOpen) {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new Event('resize'));
            }
          } else {
            // BUG 0190：收起退场动画落稳后命令式启用 content-visibility: hidden 彻底休眠离屏重型 DOM
            // 布局与绘制，零额外 React re-render，同时 100% 保留终端/浏览器/看板保活实例与滚动位置。
            if (stackRef.current) {
              stackRef.current.style.contentVisibility = 'hidden';
            }
            if (!hiddenForEntrance) {
              onCloseAnimationComplete?.();
            }
          }
        }}
        className={cn(
          'fixed flex flex-col',
          isMobileViewport || hasMaximizedFilePreview ? 'inset-0' : 'top-2.5 right-2.5 bottom-2.5',
          hasOverlaySheetOpen || hasMaximizedFilePreview
            ? 'z-[var(--z-sheet-float)]'
            : 'z-[var(--z-side-float)]',
          effectiveRightOpen ? 'pointer-events-auto' : 'pointer-events-none',
          className,
        )}
        style={{
          x: hasMaximizedFilePreview ? 0 : panelX,
          width:
            isMobileViewport || hasMaximizedFilePreview ? '100%' : `${effectiveRightWidth}px`,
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
      <RightTabDragContext.Provider value={tabDragContextValue}>
        <div ref={mountRef} className="relative flex min-h-0 flex-1 flex-col">
          <RightSideCard
            paneIdx={0}
            viewportWidth={viewportWidth}
            isNarrowViewport={isNarrowViewport}
            isMobileViewport={isMobileViewport}
            deferred={deferred}
          />

          {effectiveRightSplit && !anySheetOpen && !hasMaximizedFilePreview ? (
            <ResizeHandle
              orientation="horizontal"
              idleVisible
              data-split-divider="true"
              aria-label={t('shell.splitDividerAria')}
              title={t('shell.splitDividerTitle')}
              onMouseDown={handleSplitDividerMouseDown}
              className="absolute right-0 left-0 z-[calc(var(--z-side-float)+1)] h-[10px]"
              style={{ top: `calc(${splitPercent}% - 5px)` }}
            />
          ) : null}

          {effectiveRightSplit ? (
            <RightSideCard
              paneIdx={1}
              viewportWidth={viewportWidth}
              isNarrowViewport={isNarrowViewport}
              isMobileViewport={isMobileViewport}
              deferred={deferred}
            />
          ) : null}

          {tabDropTarget?.kind === 'split-bottom' ? (
            <div
              data-slot="right-split-drop-zone"
              aria-hidden="true"
              className={cn(
                floatingShellVariants({ surface: 'dropzone' }),
                'pointer-events-none absolute right-0 bottom-0 left-0 z-[var(--z-sheet-float)] flex flex-col items-center justify-center gap-1.5',
              )}
              style={{ top: 'calc(52% + 5px)' }}
            >
              <Rows2 className="size-5 text-emphasis" strokeWidth={1.75} />
              <span className="text-[12px] font-medium text-emphasis">{t('shell.dropToSplit')}</span>
            </div>
          ) : null}
        </div>
      </RightTabDragContext.Provider>

      {activeTabDrag && draggingGhostInfo
        ? renderAnchoredPortal(
            <div
              data-slot="right-tab-drag-ghost"
              aria-hidden="true"
              className="popover-glass pointer-events-none fixed z-[var(--z-popover)] inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-[12px] font-medium text-foreground shadow-[var(--shadow-popover)]"
              style={{
                left: `${activeTabDrag.clientX + 12}px`,
                top: `${activeTabDrag.clientY - 14}px`,
              }}
            >
              {draggingGhostInfo.isPlugin ? (
                <RightPluginIcon icon={draggingGhostInfo.icon} className="size-3.5 text-emphasis" />
              ) : (
                <RightModuleIcon moduleId={draggingGhostInfo.moduleId} className="size-3.5 text-emphasis" />
              )}
              <span className="whitespace-nowrap">{draggingGhostInfo.label}</span>
            </div>,
          )
        : null}
      </m.div>
    </>
  );
};
RightSideStack.displayName = 'RightSideStack';
