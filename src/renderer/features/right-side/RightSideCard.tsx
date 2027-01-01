/**
 * `[Renderer]` 右侧协作面板单张悬浮卡片容器（承载标签头、Sheet 展开、Keep-Alive 离屏槽位与瞬态局部模糊动效）。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0063`、`design/0078`、`design/0084`、`spec/0008` 与 `incidents/0017`；
 * 管理单张右侧卡片的 3/4 屏自适应 Sheet 宽度计算、左缘双模式调宽手柄、外部点击自动收起以及插件 Keep-Alive LRU 上限。
 */

import * as React from 'react';
import { AnimatePresence, animate, m } from 'motion/react';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  EASE_OUT_EXPO,
  REDUCED_FADE_MAX_MS,
  cancelElementMotion,
  clampTransientBlurPx,
  clampTransientDurationMs,
  clearInlineMotionFilter,
  createBlurViewSwitchMotionPreset,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import {
  hasActiveDropZoneOfKind,
  shouldAutoCollapseOverlaySheetOnDrag,
  useActiveLabelDrag,
} from '@/components/label-drag';
import {
  isBrowserAsyncRenderRuntime,
  useDeferredMount,
  useDelayedTransitionStage,
} from '@/lib/asyncRender';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useRightSideActivationDecision } from '@/stores/right-side-activation';
import { recordActiveDragGeometry } from '@/stores/right-side-session.coordinator';
import { useSessionStore } from '@/stores/session.store';
import {
  FLOATING_EDGE_GAP,
  RIGHT_INLINE_DETAIL_MIN_WIDTH,
  RIGHT_MIN_WIDTH,
  computeRightBaseMaxWidth,
  computeSheetMaxWidth,
  getEffectiveActiveTab,
  isRightInlineDetailWidth,
  resolveEffectiveRightBaseWidth,
  useUiStore,
  type PluginTabId,
  type ResolvedMotionMode,
  type RightPaneState,
  type RightSidePluginSlot,
} from '@/stores/ui.store';
import { RightArtifactsPane } from './artifacts/RightArtifactsPane';
import { RightFilesPane } from './RightFilesPane';
import { RightGitPane } from './RightGitPane';
import { RightInactiveSurfaceGate } from './RightInactiveSurfaceGate';
import { RightModuleLaunchpad } from './RightModuleLaunchpad';
import { RightPluginSlotPane } from './RightPluginSlotPane';
import { RightSideBoardTab } from './RightSideBoardTab';
import { RightSideBrowserTab } from './RightSideBrowserTab';
import { RightSideCardHeader } from './RightSideCardHeader';
import { RightSideTerminalTab } from './RightSideTerminalTab';
import { useRightTabDragContext } from './RightTabDragContext';
import {
  computePaneVerticalGeometry,
  computeRightCardWidth,
  shouldTriggerBlurTransition,
  shouldTriggerSheetItemContentBlur,
  type RightBlurTransitionSnapshot,
} from './rightSideHelpers';
import { SheetContentLoading } from './SheetContentLoading';
import { SheetExpandContext, useSheetExpandPhase } from './sheetExpandPhase';
import { useOutsideSheetCollapse } from './useOutsideSheetCollapse';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link RightSideCard} 组件属性。
 */
export interface RightSideCardProps {
  /** 右侧面板槽位索引（`0` 为上方主卡片，`1` 为一分二模式下的下方卡片）。 */
  paneIdx: 0 | 1;

  /** 当前窗口或浏览器视口宽度（像素），用于计算 3/4 屏自适应 Sheet 上限。 */
  viewportWidth: number;

  /**
   * 是否处于窄屏断点（`< 1024px`），此时计算 Sheet 上限不再扣除桌面侧栏宽度。
   *
   * @defaultValue false
   */
  isNarrowViewport?: boolean;

  /**
   * 是否处于移动 Web 断点（`< 768px`），启用全屏推进式 Sheet 并禁用左缘拖拽与外部点击收起。
   *
   * @defaultValue false
   */
  isMobileViewport?: boolean;

  /**
   * 是否处于 `session-switch` 对话优先入场门禁期（保持卡片外壳占位不动，延后新会话正文加载，`spec/0020`）。
   *
   * @defaultValue false
   */
  deferred?: boolean;

  /** 可选附加容器类名。 */
  className?: string;
}

// ==============================
// 私有命令式瞬态模糊动画控制器
// ==============================

interface ImperativeBlurSlot {
  controls: ReturnType<typeof animate> | null; // 当前进行中的 Motion 动画控制器
  element: HTMLElement | null; // 绑定该控制器的目标 DOM 元素
  fallbackTimer: ReturnType<typeof setTimeout> | null; // 防止后台挂起吞掉结束回调的兜底计时器
}

interface ImperativeBlurConfig {
  radiusPx: number; // full 档模糊半径（将经 clampTransientBlurPx 钳制）
  yPx?: number; // 可选垂直位移（默认 0，RSide 统一采用原地高斯模糊切换）
  fromOpacity: number; // full 档起始不透明度
  durationMs: number; // 动画时长（毫秒，将经 clampTransientDurationMs 钳制）
}

/** 单个右侧卡片内最多同时挂载保活的 `keepAlive: true` 插件槽位数（LRU 淘汰上限）。 */
const MAX_KEEP_ALIVE_PLUGIN_SLOTS = 3;

function resetTransientBlurStyles(el: HTMLElement | null | undefined): void {
  cancelElementMotion(el);
}

function stopImperativeBlurSlot(slotRef: React.MutableRefObject<ImperativeBlurSlot>): void {
  const { controls, element, fallbackTimer } = slotRef.current;
  slotRef.current = { controls: null, element: null, fallbackTimer: null };
  if (fallbackTimer !== null) {
    clearTimeout(fallbackTimer);
  }
  if (controls) {
    if (typeof controls.cancel === 'function') {
      controls.cancel();
    } else {
      controls.stop();
    }
  }
  resetTransientBlurStyles(element);
}

function startImperativeBlurSlot(
  slotRef: React.MutableRefObject<ImperativeBlurSlot>,
  element: HTMLElement | null,
  effectiveMode: ResolvedMotionMode,
  config: ImperativeBlurConfig,
  onSettled?: () => void,
): boolean {
  stopImperativeBlurSlot(slotRef);
  if (!element || effectiveMode === 'off') {
    resetTransientBlurStyles(element);
    onSettled?.();
    return false;
  }

  const clampedDurationMs = clampTransientDurationMs(config.durationMs);
  const actualDurationMs =
    effectiveMode === 'reduced' ? Math.min(REDUCED_FADE_MAX_MS, clampedDurationMs) : clampedDurationMs;

  const effectiveRadius = clampTransientBlurPx(config.radiusPx);
  const yOffset = config.yPx ?? 0;
  const fullKeyframes: Record<string, readonly (number | string)[]> = {
    opacity: [config.fromOpacity, 1],
  };
  if (yOffset !== 0) {
    fullKeyframes.y = [yOffset, 0];
  }
  if (effectiveRadius > 0) {
    fullKeyframes.filter = [`blur(${effectiveRadius}px)`, 'blur(0px)'];
  }
  const controls =
    effectiveMode === 'reduced'
      ? animate(
          element,
          { opacity: [0.25, 1] },
          {
            duration: actualDurationMs / 1000,
            ease: EASE_OUT_EXPO,
          },
        )
      : animate(
          element,
          fullKeyframes,
          {
            duration: actualDurationMs / 1000,
            ease: EASE_OUT_EXPO,
          },
        );

  const settle = () => {
    if (slotRef.current.controls !== controls) return;
    const timer = slotRef.current.fallbackTimer;
    slotRef.current = { controls: null, element: null, fallbackTimer: null };
    if (timer !== null) {
      clearTimeout(timer);
    }
    if (typeof controls.cancel === 'function') {
      controls.cancel();
    } else {
      controls.stop();
    }
    resetTransientBlurStyles(element);
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        if (slotRef.current.controls === null) {
          resetTransientBlurStyles(element);
        }
      });
    }
    onSettled?.();
  };

  const fallbackTimer = setTimeout(settle, actualDurationMs + 120);
  slotRef.current = { controls, element, fallbackTimer };
  void controls.then(settle, settle);
  return true;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 单个悬浮右侧圆角面板卡片容器，承接宽度调节、分层模糊与模块槽位路由。
 *
 * @remarks
 * 核心职责与交互契约：
 * - **双模式左缘 6px 拖拽调宽**：基础态同步缩放主画布安全走廊（`>= 340px`），Sheet 展开态则仅调节自身左缘宽度并记录 `customSheetWidth`（不挤压底层 Left Side）；
 * - **3/4 屏自适应 Sheet**：依据 {@link computeRightCardWidth} 计算内置模块与 `ui.right_side@v1` 插件槽位宽度（钳制 `[0.45, 0.80]`）；
 * - **双向弹簧形变与分栏纵深**：通过 `.tx-sheet` 与 {@link computePaneVerticalGeometry} 在分栏态实现 Sheet 展开时覆盖同侧兄弟面板；
 * - **命令式分层瞬时高斯模糊**：借助 `motion/react` 的 `animate()` 原地驱动模糊（不切换 `bodyRef` React `key`，
 *   确保终端 PTY / 浏览器等有状态子树零销毁重建），Sheet 开关 / Tab 切换 / `fsViewMode` 切换触发整卡 `<= 3.5px` 模糊；
 *   Sheet 保持展开仅切条目时则保持右侧列表静止，仅对顶栏与左侧详情槽位分别施加 `<= 2.5px` / `<= 3px` 局部模糊，
 *   并在动画结束或中断时调用 {@link clearInlineMotionFilter} 回收内联 `filter` 与 `willChange`；
 * - **外部点击自动收起**：通过 {@link useOutsideSheetCollapse} 监听卡片外部 `mousedown`（移动 Web `< 768px` 自动禁用）；
 * - **资源清理**：组件卸载时兜底停止所有命令式动画并销毁未释放的全局 `mousemove`/`mouseup`/`blur` 拖拽监听。
 *
 * @param props - 组件属性 {@link RightSideCardProps}
 * @returns 单个右侧面板 `<aside>` 元素
 */
export const RightSideCard: React.FC<RightSideCardProps> = ({
  paneIdx,
  viewportWidth,
  isNarrowViewport = false,
  isMobileViewport = false,
  deferred = false,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const rightOpen = useUiStore((s) => s.rightOpen);
  const pane = useUiStore((s) => s.panes[paneIdx]);
  const siblingPaneSheetOpen = useUiStore((s) => Boolean(s.panes[paneIdx === 0 ? 1 : 0]?.sheetOpen));
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const plugins = usePluginStore((s) => s.plugins);
  const rightBaseWidth = useUiStore((s) => s.rightBaseWidth);
  const rightSplit = useUiStore((s) => s.rightSplit);
  const splitRatio = useUiStore((s) => s.splitRatio);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const rightSidePluginSlots = useUiStore((s) => s.rightSidePluginSlots);
  const filePreviewMaximizedPane = useUiStore((s) => s.filePreviewMaximizedPane);

  const setRightBaseWidth = useUiStore((s) => s.setRightBaseWidth);
  const setPaneSheetWidth = useUiStore((s) => s.setPaneSheetWidth);
  const collapsePaneSheet = useUiStore((s) => s.collapsePaneSheet);

  const cardRef = React.useRef<HTMLElement | null>(null);
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const stageMotionRef = React.useRef<HTMLDivElement | null>(null);
  const headerTitleRef = React.useRef<HTMLDivElement | null>(null);
  const dragCleanupRef = React.useRef<(() => void) | null>(null);

  const wholeBlurSlotRef = React.useRef<ImperativeBlurSlot>({ controls: null, element: null, fallbackTimer: null });
  const headerBlurSlotRef = React.useRef<ImperativeBlurSlot>({ controls: null, element: null, fallbackTimer: null });
  const sheetBodyBlurSlotRef = React.useRef<ImperativeBlurSlot>({ controls: null, element: null, fallbackTimer: null });

  const [isBlurAnimating, setIsBlurAnimating] = React.useState(false);
  const [isSheetBodyBlurAnimating, setIsSheetBodyBlurAnimating] = React.useState(false);

  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const viewSwitchPreset = React.useMemo(
    () => createBlurViewSwitchMotionPreset(resolvedMotionMode, isWindowVisible),
    [isWindowVisible, resolvedMotionMode],
  );
  const effectiveActiveTab = getEffectiveActiveTab(pane);
  const activeTabDecision = useRightSideActivationDecision(effectiveActiveTab);
  const activeTabInactive = Boolean(effectiveActiveTab && !activeTabDecision.active);

  // 已打开页签因上下文变化转为不可激活态时，自动收起悬浮 Sheet（保留页签与 Keep-Alive 实例，design/0102）。
  React.useEffect(() => {
    if (activeTabInactive && pane.sheetOpen) {
      collapsePaneSheet(paneIdx);
    }
  }, [activeTabInactive, pane.sheetOpen, collapsePaneSheet, paneIdx]);

  const registeredPluginSlots = React.useMemo(
    () => Object.values(rightSidePluginSlots).filter((slot) => slot.register),
    [rightSidePluginSlots],
  );

  const activePluginSlot: RightSidePluginSlot | null = React.useMemo(() => {
    if (!pane.activePluginTabId) return null;
    const slot = rightSidePluginSlots[pane.activePluginTabId];
    return slot && slot.register ? slot : null;
  }, [pane.activePluginTabId, rightSidePluginSlots]);

  const effectiveViewportWidth =
    viewportWidth > 0
      ? viewportWidth
      : typeof window !== 'undefined'
        ? window.innerWidth
        : 1440;
  const effectiveSidebarOpen = isNarrowViewport ? false : sidebarOpen;
  const maxBaseWidth = computeRightBaseMaxWidth(
    effectiveViewportWidth,
    effectiveSidebarOpen,
    sidebarWidth,
  );
  const effectiveBaseWidth = resolveEffectiveRightBaseWidth({
    rightBaseWidth,
    viewportWidth: effectiveViewportWidth,
    sidebarOpen: effectiveSidebarOpen,
    sidebarWidth,
  });
  const isInlineDetail =
    !isMobileViewport &&
    !activeTabInactive &&
    isRightInlineDetailWidth(effectiveBaseWidth, effectiveViewportWidth);
  const isOverlaySheet = pane.sheetOpen && !isInlineDetail && !activeTabInactive;
  const siblingOverlaySheetOpen = Boolean(rightSplit && siblingPaneSheetOpen && !isInlineDetail);
  const isFilePreviewMaximized = !isMobileViewport && filePreviewMaximizedPane === paneIdx;
  const effectiveInlineDetail = isInlineDetail || isFilePreviewMaximized;
  const isSiblingFilePreviewMaximized =
    !isMobileViewport && filePreviewMaximizedPane !== null && filePreviewMaximizedPane !== paneIdx;
  // Windows / Linux 无边框桌面态下，RSide 全高悬浮卡占据窗口右上角：
  // 最大化时由最大化分栏独占窗口控制三键；常规与 1:2 分屏由 pane 0 承载，若 pane 1 展开全高覆盖式 Sheet 则自动接力至 pane 1。
  const ownsWindowControls =
    !isMobileViewport &&
    (isFilePreviewMaximized
      ? true
      : isSiblingFilePreviewMaximized
        ? false
        : paneIdx === 0
          ? !siblingOverlaySheetOpen
          : isOverlaySheet);

  const sheetExpand = useSheetExpandPhase({
    cardRef,
    sheetOpen: isOverlaySheet,
    inlineDetail: isInlineDetail,
    effectiveMotionMode,
    isMobileViewport,
  });

  // RSide 全部业务标签（git/files/board/terminal/browser/插件）在首次挂载、跨界面跳转或切入重型标签时，
  // 均先让出首帧完成路由、顶栏高亮与轻壳绘制，再经 rAF + React.startTransition 异步刷新内部内容；
  // 对已挂载保活的 board/terminal/browser 以及声明了 keepAlive: true 的插件槽位（LRU 上限 3 个），
  // 切会话或切回不再闪现 1 帧骨架占位，实现 0ms 零延迟瞬切并完整保留滚动位置与局部过滤词。
  const browserRuntime = isBrowserAsyncRenderRuntime();
  const [mountedKeepAliveTabs, setMountedKeepAliveTabs] = React.useState<
    Readonly<Partial<Record<'board' | 'terminal' | 'browser', true>>>
  >(() => ({}));
  const [mountedKeepAlivePluginTabs, setMountedKeepAlivePluginTabs] = React.useState<
    readonly PluginTabId[]
  >(() => []);
  const prevKeepAliveNodeRef = React.useRef(activeNodeId);

  const disabledPluginIds = React.useMemo(() => {
    const set = new Set<string>();
    for (const p of plugins) {
      if (!p.enabled || !p.trusted || p.state === 'untrusted') {
        set.add(p.pluginId);
      }
    }
    return set;
  }, [plugins]);

  const eligibleKeepAlivePluginTabIds = React.useMemo(() => {
    const set = new Set<PluginTabId>();
    for (const tabId of pane.openPluginTabs) {
      const slot = rightSidePluginSlots[tabId];
      if (!slot || !slot.register || !slot.keepAlive) continue;
      if (disabledPluginIds.has(slot.pluginId)) continue;
      set.add(tabId);
    }
    return set;
  }, [disabledPluginIds, pane.openPluginTabs, rightSidePluginSlots]);

  const isActiveKeepAlivePlugin = Boolean(
    activePluginSlot &&
      activePluginSlot.keepAlive &&
      eligibleKeepAlivePluginTabIds.has(activePluginSlot.tabId),
  );

  const isAlreadyMountedKeepAlive = Boolean(
    (effectiveActiveTab === 'board' && mountedKeepAliveTabs.board) ||
      (effectiveActiveTab === 'terminal' && mountedKeepAliveTabs.terminal) ||
      (effectiveActiveTab === 'browser' && mountedKeepAliveTabs.browser) ||
      (isActiveKeepAlivePlugin &&
        activePluginSlot &&
        mountedKeepAlivePluginTabs.includes(activePluginSlot.tabId)),
  );
  const paneTransitionKey = `${activeSessionId ?? 'none'}::${effectiveActiveTab ?? 'launchpad'}::${activePluginSlot?.tabId ?? ''}`;
  const rawPaneBodyReady = useDeferredMount(paneTransitionKey, {
    immediate: effectiveActiveTab === null || isAlreadyMountedKeepAlive,
  });
  // BUG 0207 (P1-Perf-4): 浏览器运行时右侧栏处于收起态（rightOpen=false）不提前实例化未挂载的重型业务面板，
  // 会话切换对话入场动画期间同步暂停新会话右侧正文挂载与数据请求，外壳占位不动防走廊抖动（spec/0020）。
  const paneContentActive = !browserRuntime || rightOpen;
  const paneBodyReady = !deferred && paneContentActive && rawPaneBodyReady;

  // BUG 0166：统一三段式切换状态机（旧非保活面板快速退场 -> < 1s 静默空白缓冲 / >= 1s 无转圈骨架屏 -> 新内容入场）；
  // 严格保持对保活标签（board / terminal / browser / keepAlive 插件槽位）零销毁重建契约。
  const isCurrentNonKeepAliveTab =
    effectiveActiveTab !== null &&
    ((Boolean(activePluginSlot) && !isActiveKeepAlivePlugin) ||
      effectiveActiveTab === 'git' ||
      effectiveActiveTab === 'files' ||
      effectiveActiveTab === 'artifacts');
  const frozenNonKeepAliveRef = React.useRef<{
    readonly key: string;
    readonly tab: 'git' | 'files' | 'artifacts' | 'plugin';
    readonly pluginSlot: RightSidePluginSlot | null;
  } | null>(null);
  const canExitPreviousNonKeepAlive = Boolean(
    !deferred &&
      isCurrentNonKeepAliveTab &&
      frozenNonKeepAliveRef.current &&
      frozenNonKeepAliveRef.current.key !== paneTransitionKey &&
      !isAlreadyMountedKeepAlive,
  );
  const paneTransition = useDelayedTransitionStage(paneTransitionKey, {
    ready: paneBodyReady,
    motionMode: effectiveMotionMode,
    enableExit: canExitPreviousNonKeepAlive,
    enableEnter: !isAlreadyMountedKeepAlive,
  });
  const isPaneExiting = paneTransition.stage === 'exiting';
  const isPaneLiveVisible = paneTransition.showContent && !isPaneExiting;

  if (isPaneLiveVisible && isCurrentNonKeepAliveTab) {
    frozenNonKeepAliveRef.current = {
      key: paneTransitionKey,
      tab: activePluginSlot
        ? 'plugin'
        : effectiveActiveTab === 'git'
          ? 'git'
          : effectiveActiveTab === 'artifacts'
            ? 'artifacts'
            : 'files',
      pluginSlot: activePluginSlot,
    };
  }

  React.useEffect(() => {
    if (
      !isPaneExiting &&
      frozenNonKeepAliveRef.current &&
      frozenNonKeepAliveRef.current.key !== paneTransitionKey
    ) {
      frozenNonKeepAliveRef.current = null;
    }
  }, [isPaneExiting, paneTransitionKey]);

  // 保活型标签（board / terminal / browser）在浏览器端实行「按需懒挂载 + 挂载后保活」：
  // 未曾激活过的标签绝不在首帧提前实例化 Xterm / 看板快照 / 浏览器宿主，一旦激活挂载后切离仅隐藏不卸载，关闭标签时才回收。
  const hasBoardOpen = pane.openTabs.includes('board');
  const hasTerminalOpen = pane.openTabs.includes('terminal');
  const hasBrowserOpen = pane.openTabs.includes('browser');
  React.useEffect(() => {
    if (!browserRuntime) return;
    setMountedKeepAliveTabs((prev) => {
      let changed = false;
      const next: Partial<Record<'board' | 'terminal' | 'browser', true>> = { ...prev };
      if (!hasBoardOpen && next.board) {
        delete next.board;
        changed = true;
      }
      if (!hasTerminalOpen && next.terminal) {
        delete next.terminal;
        changed = true;
      }
      if (!hasBrowserOpen && next.browser) {
        delete next.browser;
        changed = true;
      }
      if (
        paneBodyReady &&
        !isPaneExiting &&
        (effectiveActiveTab === 'board' ||
          effectiveActiveTab === 'terminal' ||
          effectiveActiveTab === 'browser') &&
        !next[effectiveActiveTab]
      ) {
        next[effectiveActiveTab] = true;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [
    browserRuntime,
    effectiveActiveTab,
    hasBoardOpen,
    hasBrowserOpen,
    hasTerminalOpen,
    isPaneExiting,
    paneBodyReady,
  ]);

  const isBoardKeepAliveMounted = !browserRuntime || Boolean(mountedKeepAliveTabs.board);
  const shouldMountBoard =
    hasBoardOpen &&
    (isBoardKeepAliveMounted ||
      (effectiveActiveTab === 'board' && paneBodyReady && !isPaneExiting));
  const shouldMountTerminal =
    hasTerminalOpen &&
    (!browserRuntime ||
      Boolean(mountedKeepAliveTabs.terminal) ||
      (effectiveActiveTab === 'terminal' && paneBodyReady && !isPaneExiting));
  const shouldMountBrowser =
    hasBrowserOpen &&
    (!browserRuntime ||
      Boolean(mountedKeepAliveTabs.browser) ||
      (effectiveActiveTab === 'browser' && paneBodyReady && !isPaneExiting));

  React.useEffect(() => {
    const nodeChanged = prevKeepAliveNodeRef.current !== activeNodeId;
    prevKeepAliveNodeRef.current = activeNodeId;

    setMountedKeepAlivePluginTabs((prev) => {
      const base = nodeChanged
        ? []
        : prev.filter((tabId) => eligibleKeepAlivePluginTabIds.has(tabId));
      const activeReadyTabId =
        isActiveKeepAlivePlugin &&
        activePluginSlot &&
        (!browserRuntime || (paneBodyReady && !isPaneExiting))
          ? activePluginSlot.tabId
          : null;

      let next = base;
      if (activeReadyTabId) {
        const withoutActive = base.filter((id) => id !== activeReadyTabId);
        const promoted = [...withoutActive, activeReadyTabId];
        next =
          promoted.length > MAX_KEEP_ALIVE_PLUGIN_SLOTS
            ? promoted.slice(promoted.length - MAX_KEEP_ALIVE_PLUGIN_SLOTS)
            : promoted;
      }

      if (next.length === prev.length && next.every((id, idx) => id === prev[idx])) {
        return prev;
      }
      return next;
    });
  }, [
    activeNodeId,
    activePluginSlot,
    browserRuntime,
    eligibleKeepAlivePluginTabIds,
    isActiveKeepAlivePlugin,
    isPaneExiting,
    paneBodyReady,
  ]);

  const hiddenKeepAlivePluginPane = React.useMemo<RightPaneState>(
    () => ({
      ...pane,
      sheetOpen: false,
      selectedItemPath: null,
    }),
    // 隐藏态保活插件冻结副本仅同步非选区结构字段，严禁透传其他模块（文件/变更/产物）的 selectedItemPath / sheetOpen（P1-9）。
    [
      pane.activePluginTabId,
      pane.activeTab,
      pane.customSheetWidth,
      pane.fsFilter,
      pane.fsViewMode,
      pane.openFileTabs,
      pane.openPluginTabs,
      pane.openPluginViewTabs,
      pane.openTabs,
      pane.selectedItemRoot,
    ],
  );

  // 按 pane.openPluginTabs 稳定顺序输出当前处于 LRU 保活池的插件槽位，避免切标签重排 DOM 导致滚动位置重置。
  const keepAlivePluginSlotsToMount = React.useMemo(() => {
    const lru = mountedKeepAlivePluginTabs.filter((id) =>
      eligibleKeepAlivePluginTabIds.has(id),
    );
    const activeReadyTabId =
      isActiveKeepAlivePlugin &&
      activePluginSlot &&
      (!browserRuntime || (paneBodyReady && !isPaneExiting))
        ? activePluginSlot.tabId
        : null;
    let effectivePool = lru;
    if (activeReadyTabId && !lru.includes(activeReadyTabId)) {
      const appended = [...lru, activeReadyTabId];
      effectivePool =
        appended.length > MAX_KEEP_ALIVE_PLUGIN_SLOTS
          ? appended.slice(appended.length - MAX_KEEP_ALIVE_PLUGIN_SLOTS)
          : appended;
    }
    const poolSet = new Set<PluginTabId>(effectivePool);
    const orderedSlots: RightSidePluginSlot[] = [];
    for (const tabId of pane.openPluginTabs) {
      if (!poolSet.has(tabId)) continue;
      const slot = rightSidePluginSlots[tabId];
      if (slot && slot.register && slot.keepAlive) {
        orderedSlots.push(slot);
      }
    }
    return orderedSlots;
  }, [
    activePluginSlot,
    browserRuntime,
    eligibleKeepAlivePluginTabIds,
    isActiveKeepAlivePlugin,
    isPaneExiting,
    mountedKeepAlivePluginTabs,
    pane.openPluginTabs,
    paneBodyReady,
    rightSidePluginSlots,
  ]);

  const effectiveSheetExpand = React.useMemo(
    () =>
      paneBodyReady && !isPaneExiting
        ? sheetExpand
        : {
            ...sheetExpand,
            contentReady: false,
          },
    [isPaneExiting, paneBodyReady, sheetExpand],
  );

  const { cardWidth, sheetMax } = computeRightCardWidth({
    viewportWidth: effectiveViewportWidth,
    sidebarOpen: effectiveSidebarOpen,
    sidebarWidth,
    rightBaseWidth,
    sheetOpen: isOverlaySheet,
    customSheetWidth: pane.customSheetWidth,
    activePluginSlot,
  });

  const verticalGeometry =
    isMobileViewport || isFilePreviewMaximized
      ? { top: '0px', height: '100%', zIndex: isOverlaySheet || isFilePreviewMaximized ? 1 : 0 }
      : computePaneVerticalGeometry({
          paneIdx,
          rightSplit,
          splitRatio,
          sheetOpen: isOverlaySheet,
        });
  const cardZIndex = isSiblingFilePreviewMaximized
    ? 'var(--z-side-float)'
    : isFilePreviewMaximized || isOverlaySheet || (!isMobileViewport && verticalGeometry.zIndex >= 25)
      ? 'var(--z-sheet-float)'
      : 'var(--z-side-float)';

  // 稳定传给 useOutsideSheetCollapse 的收起回调，并在移动端全屏态、宽屏内嵌态与文件预览最大化态自动停用外部点击收起
  const handleCollapse = React.useCallback(() => {
    collapsePaneSheet(paneIdx);
  }, [collapsePaneSheet, paneIdx]);

  useOutsideSheetCollapse({
    cardRef,
    sheetOpen: isOverlaySheet,
    onCollapse: handleCollapse,
    disabled: isMobileViewport || isInlineDetail || isFilePreviewMaximized,
  });

  // 覆盖式 Sheet 态发起物理 Label 拖拽时自动收起 Sheet 露出主对话输入舱（同时保留向已展开编辑器直接拖入的能力）。
  const activeLabelDrag = useActiveLabelDrag();
  const autoCollapsedDragSessionRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (!activeLabelDrag || activeLabelDrag.phase !== 'dragging') {
      autoCollapsedDragSessionRef.current = null;
      return;
    }
    if (isMobileViewport || !isOverlaySheet || isFilePreviewMaximized) return;
    if (autoCollapsedDragSessionRef.current === activeLabelDrag.sessionId) return;

    const cardRect = cardRef.current?.getBoundingClientRect() ?? null;
    const hasEditorZone = hasActiveDropZoneOfKind(
      'editor',
      activeLabelDrag.source.chipPayload,
    );
    const isHoveredOnEditor = Boolean(
      activeLabelDrag.hoveredZoneId &&
        activeLabelDrag.hoveredZoneId.startsWith('editor-drop-zone-'),
    );

    if (
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet,
        dragSession: activeLabelDrag,
        hasActiveEditorDropZone: hasEditorZone,
        isHoveredOnEditorZone: isHoveredOnEditor,
        sheetRect: cardRect
          ? {
              left: cardRect.left,
              top: cardRect.top,
              width: cardRect.width,
              height: cardRect.height,
            }
          : null,
      })
    ) {
      autoCollapsedDragSessionRef.current = activeLabelDrag.sessionId;
      collapsePaneSheet(paneIdx);
    }
  }, [activeLabelDrag, collapsePaneSheet, isMobileViewport, isOverlaySheet, paneIdx]);

  // 动效切出 full（切至 reduced / off 或窗口不可见）时，立刻停止全部命令式瞬态模糊并清理内联滤镜。
  React.useEffect(() => {
    if (effectiveMotionMode === 'full') return;
    stopImperativeBlurSlot(wholeBlurSlotRef);
    stopImperativeBlurSlot(headerBlurSlotRef);
    stopImperativeBlurSlot(sheetBodyBlurSlotRef);
    resetTransientBlurStyles(bodyRef.current);
    resetTransientBlurStyles(stageMotionRef.current);
    resetTransientBlurStyles(headerTitleRef.current);
    setIsBlurAnimating(false);
    setIsSheetBodyBlurAnimating(false);
  }, [effectiveMotionMode]);

  // 稳态 idle 下确保非保活切换容器不残留内联 filter: blur(0px)（spec/0008 GPU 滤镜及时回收，防 fixed 浮层偏移）。
  React.useEffect(() => {
    if (paneTransition.stage === 'idle') {
      clearInlineMotionFilter(stageMotionRef.current);
    }
  }, [paneTransition.stage, paneTransitionKey]);

  // 命令式分层瞬时高斯模糊状态机：区分整卡模式切换模糊与 Sheet 保持展开态的局部切换模糊（绝不切换 bodyRef key）。
  const prevSnapshotRef = React.useRef<RightBlurTransitionSnapshot | null>(null);

  React.useEffect(() => {
    const prevSnapshot = prevSnapshotRef.current;
    const currentSnapshot: RightBlurTransitionSnapshot = {
      sheetOpen: isOverlaySheet,
      inlineDetail: isInlineDetail,
      activeTab: effectiveActiveTab,
      fsViewMode: pane.fsViewMode,
      selectedItemPath: pane.selectedItemPath,
    };

    // 文件系统维持详情态切换文件或切换预览模式时，禁止整卡与整块 Sheet 模糊，
    // 交由斜体预览标签文件名、差异路径后缀与右侧按钮划入/渐隐动效各自精细呈现。
    const staysInFilesDetail =
      prevSnapshot !== null &&
      prevSnapshot.activeTab === 'files' &&
      currentSnapshot.activeTab === 'files' &&
      prevSnapshot.sheetOpen === currentSnapshot.sheetOpen &&
      Boolean(prevSnapshot.inlineDetail) === Boolean(currentSnapshot.inlineDetail) &&
      (currentSnapshot.sheetOpen || Boolean(currentSnapshot.inlineDetail));

    // 仅当目标确实由非保活 stage-motion 承载（git / files / artifacts / 非保活插件）时交由其原地高斯模糊切换，
    // 其余（保活 Tab 首次/复切、启动台、fsViewMode 等）统一由整卡原地高斯模糊承接，保证 RSide 全链路无死角。
    const handledByPaneViewSwitch =
      prevSnapshot !== null &&
      prevSnapshot.activeTab !== currentSnapshot.activeTab &&
      isCurrentNonKeepAliveTab &&
      !isAlreadyMountedKeepAlive &&
      currentSnapshot.activeTab !== null;

    const shouldWholeBlur =
      !staysInFilesDetail &&
      !handledByPaneViewSwitch &&
      shouldTriggerBlurTransition(prevSnapshot, currentSnapshot);
    const shouldItemBlur =
      !staysInFilesDetail && shouldTriggerSheetItemContentBlur(prevSnapshot, currentSnapshot);
    prevSnapshotRef.current = currentSnapshot;

    if (effectiveMotionMode === 'off') {
      return;
    }

    if (shouldWholeBlur) {
      stopImperativeBlurSlot(headerBlurSlotRef);
      stopImperativeBlurSlot(sheetBodyBlurSlotRef);
      setIsSheetBodyBlurAnimating(false);
      // BUG 0190：Sheet 开关期间 .tx-sheet 同步执行 420ms width 过渡；跳过整卡 GPU filter: blur()
      // 改为纯合成层原地淡入，彻底消除布局重排 × 全画布高斯模糊离屏光栅化双杀。
      const isSheetWidthTransition = prevSnapshot !== null && prevSnapshot.sheetOpen !== currentSnapshot.sheetOpen;

      const started = startImperativeBlurSlot(
        wholeBlurSlotRef,
        bodyRef.current,
        effectiveMotionMode,
        {
          radiusPx: isSheetWidthTransition ? 0 : 3.5,
          yPx: 0,
          fromOpacity: isSheetWidthTransition ? 0.88 : 0.72,
          durationMs: isSheetWidthTransition ? 180 : 240,
        },
        () => setIsBlurAnimating(false),
      );
      if (started) {
        setIsBlurAnimating(true);
      }
      return;
    }

    if (shouldItemBlur) {
      startImperativeBlurSlot(headerBlurSlotRef, headerTitleRef.current, effectiveMotionMode, {
        radiusPx: 2.5,
        yPx: 0,
        fromOpacity: 0.25,
        durationMs: 200,
      });

      const detailEl =
        bodyRef.current?.querySelector<HTMLElement>(
          '[data-slot="right-git-sheet"], [data-slot="right-files-sheet"], [data-slot="right-artifacts-sheet"], [data-slot="right-terminal-sheet"], [data-slot="right-plugin-sheet"]',
        ) ?? null;

      const startedBody = startImperativeBlurSlot(
        sheetBodyBlurSlotRef,
        detailEl,
        effectiveMotionMode,
        {
          radiusPx: 3,
          yPx: 0,
          fromOpacity: 0.72,
          durationMs: 220,
        },
        () => setIsSheetBodyBlurAnimating(false),
      );
      setIsSheetBodyBlurAnimating(startedBody);
    }
  }, [
    isOverlaySheet,
    isInlineDetail,
    effectiveActiveTab,
    pane.fsViewMode,
    pane.selectedItemPath,
    effectiveMotionMode,
  ]);

  React.useEffect(() => {
    return () => {
      stopImperativeBlurSlot(wholeBlurSlotRef);
      stopImperativeBlurSlot(headerBlurSlotRef);
      stopImperativeBlurSlot(sheetBodyBlurSlotRef);
      dragCleanupRef.current?.();
    };
  }, []);

  // 双模式左缘 6px 拖拽调宽入口（基础态同步推拉底层 Left Side，Sheet 态仅更新 customSheetWidth）
  const handleResizeMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || isMobileViewport) return;
    event.preventDefault();
    event.stopPropagation();

    dragCleanupRef.current?.();
    document.body.classList.add('resizing-col');
    useUiStore.getState().setRightDragging(true);

    const isSheetDrag = isOverlaySheet;
    let lastDraggedWidth: number | null = null;
    let pendingClientX: number | null = null;
    let dragRafId: number | null = null;

    const applyWidthAtClientX = (clientX: number) => {
      const vw =
        typeof window !== 'undefined' && window.innerWidth > 0
          ? window.innerWidth
          : effectiveViewportWidth;
      const rawTarget = vw - clientX - FLOATING_EDGE_GAP;
      const uiState = useUiStore.getState();
      const sidebarActiveForBase = vw < 1024 ? false : uiState.sidebarOpen;
      const currentSheetMax = computeSheetMaxWidth(vw, sidebarActiveForBase, uiState.sidebarWidth);

      if (isSheetDrag) {
        // 覆盖详情模式：在 [RIGHT_MIN_WIDTH, sheetMax] 内独立拖拽，不挤压主对话走廊
        const clamped = Math.max(RIGHT_MIN_WIDTH, Math.min(currentSheetMax, Math.round(rawTarget)));
        lastDraggedWidth = clamped;
        setPaneSheetWidth(paneIdx, clamped);
      } else {
        // 基础模式：受当前视口与主对话最小留白动态约束，拉宽达到阈值后自动内嵌双栏直显
        const maxBase = computeRightBaseMaxWidth(vw, sidebarActiveForBase, uiState.sidebarWidth);
        const clamped = Math.max(RIGHT_MIN_WIDTH, Math.min(maxBase, Math.round(rawTarget)));
        lastDraggedWidth = clamped;
        setRightBaseWidth(clamped);
      }
    };

    const handleMouseMove = (moveEvent: MouseEvent) => {
      pendingClientX = moveEvent.clientX;
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        if (dragRafId !== null) return;
        dragRafId = window.requestAnimationFrame(() => {
          dragRafId = null;
          if (pendingClientX !== null) {
            const nextX = pendingClientX;
            pendingClientX = null;
            applyWidthAtClientX(nextX);
          }
        });
      } else {
        const nextX = pendingClientX;
        pendingClientX = null;
        applyWidthAtClientX(nextX);
      }
    };

    const cleanup = () => {
      if (dragRafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(dragRafId);
        dragRafId = null;
      }
      if (pendingClientX !== null) {
        const finalX = pendingClientX;
        pendingClientX = null;
        applyWidthAtClientX(finalX);
      }
      document.body.classList.remove('resizing-col');
      useUiStore.getState().setRightDragging(false);
      if (lastDraggedWidth !== null) {
        const activeSid = useSessionStore.getState().activeSessionId ?? '';
        if (isSheetDrag) {
          recordActiveDragGeometry(activeSid, {
            customSheetWidth: { paneIdx, width: lastDraggedWidth },
          });
        } else {
          recordActiveDragGeometry(activeSid, { rightBaseWidth: lastDraggedWidth });
        }
      }
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const resizeTitle = isOverlaySheet
    ? t('shell.resizeSheetTitle', { max: sheetMax })
    : t('shell.resizeBaseTitle', { min: RIGHT_INLINE_DETAIL_MIN_WIDTH, max: maxBaseWidth });

  const isMobileFullscreenSheet = isMobileViewport && isOverlaySheet;
  const { dropTarget } = useRightTabDragContext();
  const isCrossPaneDropHighlight =
    dropTarget?.kind === 'move-pane' && dropTarget.targetPaneIdx === paneIdx;

  const renderedNonKeepAlive = isPaneExiting
    ? frozenNonKeepAliveRef.current
    : isPaneLiveVisible && isCurrentNonKeepAliveTab
      ? {
          key: paneTransition.renderedKey || paneTransitionKey,
          tab: activePluginSlot
            ? ('plugin' as const)
            : effectiveActiveTab === 'git'
              ? ('git' as const)
              : effectiveActiveTab === 'artifacts'
                ? ('artifacts' as const)
                : ('files' as const),
          pluginSlot: activePluginSlot,
        }
      : null;

  const nonKeepAliveAnimateTarget = isPaneExiting
    ? viewSwitchPreset.exit.animate
    : paneTransition.stage === 'entering'
      ? viewSwitchPreset.enter.animate
      : { opacity: 1 };
  const nonKeepAliveTransition = isPaneExiting
    ? viewSwitchPreset.exit.transition
    : paneTransition.stage === 'entering'
      ? viewSwitchPreset.enter.transition
      : { duration: 0 };

  const activeSkeletonVariant =
    effectiveActiveTab === 'git'
      ? 'diff'
      : effectiveActiveTab === 'files' || effectiveActiveTab === 'terminal'
        ? 'code'
        : effectiveActiveTab === 'board' || effectiveActiveTab === 'artifacts'
          ? 'document'
          : effectiveActiveTab === 'browser'
            ? 'browser'
            : 'plugin';
  const activeSkeletonLabel =
    effectiveActiveTab === 'git'
      ? t('shell.loadingChanges')
      : effectiveActiveTab === 'files'
        ? t('shell.loadingFileTree')
        : effectiveActiveTab === 'artifacts'
          ? t('shell.loadingArtifacts')
          : effectiveActiveTab === 'board'
            ? t('shell.loadingBoard')
            : effectiveActiveTab === 'terminal'
              ? t('shell.preparingTerminal')
              : effectiveActiveTab === 'browser'
                ? t('shell.preparingBrowser')
                : t('shell.preparingContent');

  return (
    <aside
      ref={cardRef}
      data-slot="right-side-card"
      data-pane-card={paneIdx}
      data-sheet-open={isOverlaySheet ? 'true' : 'false'}
      data-inline-detail={isInlineDetail ? 'true' : 'false'}
      data-file-preview-maximized={isFilePreviewMaximized ? 'true' : 'false'}
      data-sheet-phase={sheetExpand.phase}
      data-mobile-viewport={isMobileViewport ? 'true' : 'false'}
      data-mobile-sheet-fullscreen={isMobileFullscreenSheet ? 'true' : 'false'}
      data-drop-target={isCrossPaneDropHighlight ? 'true' : undefined}
      className={cn(
        'contain-panel tx-sheet absolute right-0 flex flex-col overflow-hidden bg-card text-card-foreground [-webkit-app-region:no-drag]',
        isMobileViewport || isFilePreviewMaximized
          ? 'inset-0 rounded-none border-0'
          : floatingShellVariants({ surface: 'card' }),
        isCrossPaneDropHighlight && 'ring-2 ring-emphasis/70 ring-inset',
        className,
      )}
      style={{
        top: verticalGeometry.top,
        height: verticalGeometry.height,
        width: isMobileViewport || isFilePreviewMaximized ? '100%' : `${cardWidth}px`,
        zIndex: cardZIndex,
        boxShadow:
          isMobileViewport || isFilePreviewMaximized
            ? 'none'
            : isOverlaySheet
              ? 'var(--shadow-sheet-panel)'
              : 'var(--shadow-float-panel)',
      }}
    >
      {/* 桌面端左缘 6px 双模式调宽拖拽手柄（应用内最大化时停用） */}
      {!isMobileViewport && !isFilePreviewMaximized ? (
        <ResizeHandle
          orientation="vertical"
          data-pane-resize="true"
          data-pane-idx={paneIdx}
          aria-label={isOverlaySheet ? t('shell.resizeSheetAria') : t('shell.resizeBaseAria')}
          title={resizeTitle}
          onMouseDown={handleResizeMouseDown}
          className="absolute left-0 top-3 bottom-3 z-[var(--z-local-float)] w-[6px] justify-start pl-[1px]"
        />
      ) : null}

      <RightSideCardHeader
        paneIdx={paneIdx}
        pane={pane}
        effectiveActiveTab={effectiveActiveTab}
        registeredPluginSlots={registeredPluginSlots}
        activePluginSlot={activePluginSlot}
        isMobileViewport={isMobileViewport}
        isMobileFullscreenSheet={isMobileFullscreenSheet}
        inlineDetail={isInlineDetail}
        isFilePreviewMaximized={isFilePreviewMaximized}
        activeTabInactive={activeTabInactive}
        showWindowControls={ownsWindowControls}
        headerTitleRef={headerTitleRef}
      />

      {/* 卡片内容主体：在模式切换时原地命令式执行整卡模糊，并通过 SheetExpandContext 解耦展开动画与重型正文渲染 */}
      <SheetExpandContext.Provider value={effectiveSheetExpand}>
        <div
          ref={bodyRef}
          data-pane-body={paneIdx}
          data-pane-async-ready={paneBodyReady ? 'true' : 'false'}
          data-pane-transition-stage={paneTransition.stage}
          data-sheet-item-blur={isSheetBodyBlurAnimating ? 'true' : 'false'}
          data-motion-settling={isBlurAnimating ? 'true' : undefined}
          className={cn(
            'relative flex min-h-0 flex-1 flex-col overflow-hidden',
            isMobileFullscreenSheet &&
              '[&_[data-slot=right-git-list]]:hidden [&_[data-slot=right-files-list-shell]]:hidden [&_[data-slot=right-files-list]]:hidden [&_[data-slot=right-artifacts-list]]:hidden [&_[data-slot=right-terminal-list]]:hidden [&_[data-slot=right-browser-list]]:hidden',
          )}
        >
          {shouldMountBoard ? (
            <React.Activity
              mode={
                !activeTabInactive &&
                effectiveActiveTab === 'board' &&
                paneContentActive &&
                ((isBoardKeepAliveMounted && deferred) ||
                  (isPaneLiveVisible && !deferred))
                  ? 'visible'
                  : 'hidden'
              }
            >
              <RightSideBoardTab paneIdx={paneIdx} deferred={deferred || !paneContentActive || activeTabInactive} />
            </React.Activity>
          ) : null}
          {shouldMountTerminal ? (
            <RightSideTerminalTab
              paneIdx={paneIdx}
              visible={!activeTabInactive && effectiveActiveTab === 'terminal' && paneContentActive && isPaneLiveVisible && !deferred}
              inlineDetail={effectiveInlineDetail}
            />
          ) : null}
          {shouldMountBrowser ? (
            <RightSideBrowserTab
              paneIdx={paneIdx}
              visible={!activeTabInactive && effectiveActiveTab === 'browser' && paneContentActive && isPaneLiveVisible && !deferred}
              inlineDetail={effectiveInlineDetail}
            />
          ) : null}
          {keepAlivePluginSlotsToMount.map((pluginSlot) => {
            const isPluginVisible =
              !activeTabInactive &&
              !deferred &&
              paneContentActive &&
              activePluginSlot?.tabId === pluginSlot.tabId &&
              (!browserRuntime || isPaneLiveVisible);
            const isolatedPane =
              !activeTabInactive && pane.activePluginTabId === pluginSlot.tabId
                ? pane
                : hiddenKeepAlivePluginPane;
            return (
              <React.Activity
                key={pluginSlot.tabId}
                mode={isPluginVisible ? 'visible' : 'hidden'}
              >
                <div
                  data-slot="right-plugin-keepalive-slot"
                  data-plugin-id={pluginSlot.pluginId}
                  data-keepalive-active={isPluginVisible ? 'true' : 'false'}
                  className={cn(
                    'flex min-h-0 flex-1 flex-col overflow-hidden',
                    !isPluginVisible && 'hidden',
                  )}
                >
                  <RightPluginSlotPane
                    paneIdx={paneIdx}
                    pane={isolatedPane}
                    slot={pluginSlot}
                    isMobileViewport={isMobileViewport}
                    inlineDetail={effectiveInlineDetail}
                    isSlotVisible={isPluginVisible && rightOpen}
                  />
                </div>
              </React.Activity>
            );
          })}
          {effectiveActiveTab === null && !isPaneExiting ? (
            <RightModuleLaunchpad paneIdx={paneIdx} />
          ) : activeTabInactive && effectiveActiveTab !== null ? (
            <RightInactiveSurfaceGate
              tabId={effectiveActiveTab}
              pluginSlot={activePluginSlot}
              decision={activeTabDecision}
            />
          ) : renderedNonKeepAlive ? (
            <m.div
              ref={stageMotionRef}
              key={`right-pane-stage:${renderedNonKeepAlive.key}`}
              data-slot="right-pane-stage-motion"
              data-stage={paneTransition.stage}
              initial={paneTransition.stage === 'entering' ? viewSwitchPreset.enter.initial : false}
              animate={nonKeepAliveAnimateTarget}
              transition={nonKeepAliveTransition}
              onAnimationComplete={() => {
                if (paneTransition.stage === 'entering') {
                  clearInlineMotionFilter(stageMotionRef.current);
                  paneTransition.markEnterSettled();
                }
              }}
              className={cn(
                'flex min-h-0 flex-1 flex-col overflow-hidden',
                isPaneExiting && 'pointer-events-none',
              )}
            >
              {renderedNonKeepAlive.tab === 'plugin' && renderedNonKeepAlive.pluginSlot ? (
                <RightPluginSlotPane
                  paneIdx={paneIdx}
                  pane={pane}
                  slot={renderedNonKeepAlive.pluginSlot}
                  isMobileViewport={isMobileViewport}
                  inlineDetail={effectiveInlineDetail}
                  isSlotVisible={!isPaneExiting && isPaneLiveVisible && rightOpen}
                />
              ) : renderedNonKeepAlive.tab === 'git' ? (
                <RightGitPane
                  paneIdx={paneIdx}
                  pane={pane}
                  inlineDetail={effectiveInlineDetail}
                  isMobileViewport={isMobileViewport}
                />
              ) : renderedNonKeepAlive.tab === 'artifacts' ? (
                <RightArtifactsPane
                  paneIdx={paneIdx}
                  pane={pane}
                  inlineDetail={effectiveInlineDetail}
                  isMobileViewport={isMobileViewport}
                />
              ) : (
                <RightFilesPane
                  paneIdx={paneIdx}
                  pane={pane}
                  inlineDetail={effectiveInlineDetail}
                  isMobileViewport={isMobileViewport}
                />
              )}
            </m.div>
          ) : effectiveActiveTab !== null &&
            paneTransition.showBlank &&
            !(
              effectiveActiveTab === 'board' &&
              shouldMountBoard &&
              isBoardKeepAliveMounted &&
              deferred
            ) ? (
            <div
              data-slot="right-pane-async-blank"
              className="min-h-0 flex-1"
              aria-hidden="true"
            />
          ) : null}

          {/* 满 1s 仍未就绪时才柔和淡入结构化无转圈骨架屏；常规 < 1s 切换全程零 Loading 闪烁（BUG 0166）。
              session-switch 门禁期内（deferred=true）或右侧栏隐藏态保持静默空白不误显骨架屏（P1-4）。 */}
          <AnimatePresence>
            {effectiveActiveTab !== null && !activeTabInactive && paneContentActive && !deferred && paneTransition.showSkeleton ? (
              <m.div
                key={`right-pane-skeleton:${paneTransitionKey}`}
                data-slot="right-pane-skeleton-layer"
                initial={viewSwitchPreset.skeleton.initial}
                animate={viewSwitchPreset.skeleton.animate}
                exit={viewSwitchPreset.skeleton.exit}
                transition={viewSwitchPreset.skeleton.transition}
                className="pointer-events-none absolute inset-0 flex flex-col overflow-hidden bg-card"
              >
                <SheetContentLoading
                  variant={activeSkeletonVariant}
                  label={activeSkeletonLabel}
                />
              </m.div>
            ) : null}
          </AnimatePresence>
        </div>
      </SheetExpandContext.Provider>
    </aside>
  );
};
RightSideCard.displayName = 'RightSideCard';
