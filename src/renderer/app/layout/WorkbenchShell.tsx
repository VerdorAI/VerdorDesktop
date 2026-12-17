/**
 * `[Renderer]` 幽篁工作台双全高浮层（Floating Shell v2）核心布局壳层组件。
 */

import * as React from 'react';
import { Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { AnimatePresence, m, type Transition } from 'motion/react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useArchiveStore } from '@/stores/archive.store';
import { ArchiveProvider } from '@/features/archive/ArchiveProvider';
import { CommandPalette } from '@/components/common/CommandPalette';
import { ToastViewport } from '@/components/common/ToastViewport';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { MagicSendGenieOverlay } from '@/components/ui/magic-send-genie';
import { serializeEditorToMarkup } from '@/features/composer';
import { DiagnosticsModal } from '@/features/harness-config';
import { FloatingBoardOverlay, RightSideStack } from '@/features/right-side';
import { resolveFloatingBoardMetrics } from '@/features/right-side/board/boardPlacement';
import { SettingsModal } from '@/features/settings';
import { ActivityBar, EditSessionModal, SidebarHoverPeek, SidebarPanel } from '@/features/sidebar';
import { dismissTopmostEscapeLayer, isMacPlatform, registerKeybindings } from '@/lib/keybindings';
import { detectRuntime } from '@/platform/runtime';
import {
  CHOREO_DELAY_SIDEBAR_REDUCED_MS,
  CHOREO_DELAY_SIDEBAR_SEC,
  CHOREO_STAGGER_MAX_SPAN_SEC,
  TRANSITION_INSTANT,
  EASE_PANEL,
  SPRING_VELVET_DISMISS,
  SPRING_VELVET_PANEL,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { isSessionRecentlyDeleted, useSessionStore } from '@/stores/session.store';
import {
  ACTIVITY_BAR_WIDTH,
  MOBILE_BREAKPOINT_PX,
  computeCorridorInsets,
  useUiStore,
} from '@/stores/ui.store';
import { activeBoardPane } from '@/stores/ui/boardVisibility';
import { StatusBar } from './StatusBar';
import { TitleBar } from './TitleBar';
import { WorkbenchAmbientCanvas } from './WorkbenchAmbientCanvas';
import { WorkbenchCorridorContext } from './corridorContext';

// 面板与安全走廊弹簧唯一真源统一来自 `@/lib/motion`（spec/0020 条款 2–4）
const STARTUP_INTRO_SETTLE_MS = 1350;

// ==============================
// 导出 Props 契约与工作台布局壳层
// ==============================

/**
 * {@link WorkbenchShell} 的组件属性接口。
 */
export interface WorkbenchShellProps {
  /** 可选自定义主内容区子节点；缺省时渲染 TanStack Router `<Outlet />`。 */
  children?: React.ReactNode;
  /**
   * 是否在底层画布底部渲染低噪 {@link StatusBar}。
   *
   * @defaultValue false
   */
  showStatusBar?: boolean;
  /** 可选追加至根布局壳层容器的自定义类名。 */
  className?: string;
}

/**
 * `[Renderer]` 幽篁工作台 v2 双全高浮层布局壳层组件（对应 `design/0007` 与 `design/0008`）。
 *
 * @remarks
 * - **安全走廊与几何约束**：底层 `Left Side` 画布恒占 `100vw × 100vh`，通过
 *   {@link computeCorridorInsets} 仅依据左右浮动面板的基础宽度计算左右内边距，
 *   不受右侧全高弹出 Sheet 或左侧 Hover Peek 影响，保证对话时间线横向稳定不跳动；
 * - **多端响应式策略**：
 *   - 桌面宽屏（`>= 1024px`）：左侧常驻全局图标栏并展开 `SidebarPanel`，收起二级栏后挂载 `SidebarHoverPeek`；
 *   - 窄屏（`< 1024px`）：左侧边栏降级为滑动 `Drawer`，且主画布安全走廊自动归零；
 *   - 移动端（`< 768px`）：首次进入自动折叠两侧面板让出全屏聊天宽度，不覆写后续用户手动切换；
 * - **右侧栏与 Keep-Alive 协调**：挂载 `RightSideStack`（在 `/workspace`、`/settings`、`/connect`
 *   全屏路由下自动隐藏），其内部维持离线 Keep-Alive 宿主槽位并广播遮挡事件协调原生 `WebContentsView` 冻结；
 * - **快捷键与单层 Escape 栈**：挂载后自动注册 `mod+k`（命令面板）、`mod+,`（打开设置）、
 *   `mod+.`（右侧栏）、`mod+\`（左侧栏）、`mod+n`（新建会话）以及按「L3 诊断 → 设置大卡片 →
 *   命令面板 → 右侧 Sheet → 侧栏 Hover Peek → 侧栏搜索词」递进退出的单层 `Escape` 栈，卸载时清理全部快捷键监听。
 */
export const WorkbenchShell: React.FC<WorkbenchShellProps> = ({
  children,
  showStatusBar = false,
  className,
}) => {
  const location = useLocation();
  const navigate = useNavigate();

  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const sidebarDragging = useUiStore((s) => s.sidebarDragging);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const rightBaseWidth = useUiStore((s) => s.rightBaseWidth);
  const rightDragging = useUiStore((s) => s.rightDragging);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const boardPane = useUiStore(activeBoardPane);
  const floatingVisible = useUiStore((s) => s.floatingBoardVisible);
  const toggleBoard = useUiStore((s) => s.toggleBoardVisibility);
  const boardPlacement = useUiStore((s) => s.boardPlacement);
  const floatingBoardWidthPx = useUiStore((s) => s.floatingBoardWidthPx);
  // 捕获一次性的冷启动 Act II 入场标志；编排结束后自动清空，日常切换路由不重播（spec/0020 条款 6）。
  const [playStartupIntro] = React.useState(() => useUiStore.getState().startupIntroPending);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  // Act II 三拍刚体编排：冷启动首进时同时隐藏图标栏和会话栏，主画布不预留左侧空间，
  // 让品牌印记垂直归位并使问候语与居中对话框在全屏正中显示完毕，随后在 T+560ms 推入 Sidebar 并整体刚体向右平移。
  const [startupSidebarRevealed, setStartupSidebarRevealed] = React.useState(() => {
    const ui = useUiStore.getState();
    const initialEffective = resolveEffectiveMotionMode(ui.resolvedMotionMode, ui.isWindowVisible);
    return !(ui.startupIntroPending && initialEffective !== 'off');
  });

  React.useEffect(() => {
    if (startupSidebarRevealed) return undefined;
    if (effectiveMotionMode === 'off') {
      setStartupSidebarRevealed(true);
      return undefined;
    }
    const delayMs =
      effectiveMotionMode === 'reduced'
        ? CHOREO_DELAY_SIDEBAR_REDUCED_MS
        : Math.round(CHOREO_DELAY_SIDEBAR_SEC * 1000);
    const timer = window.setTimeout(() => {
      setStartupSidebarRevealed(true);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [effectiveMotionMode, startupSidebarRevealed]);

  React.useEffect(() => {
    if (!playStartupIntro) return undefined;
    const timer = window.setTimeout(() => {
      useUiStore.getState().clearStartupIntroPending();
    }, STARTUP_INTRO_SETTLE_MS);
    return () => {
      window.clearTimeout(timer);
      useUiStore.getState().clearStartupIntroPending();
    };
  }, [playStartupIntro]);
  const [floatingBoardDraftWidthPx, setFloatingBoardDraftWidthPx] = React.useState<number | null>(
    null,
  );

  const [viewportWidth, setViewportWidth] = React.useState<number>(readViewportWidth);
  const [mobileSidebarOpen, setMobileSidebarOpen] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      setViewportWidth(readViewportWidth());
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  const isNarrowViewport = viewportWidth < NARROW_VIEWPORT_BREAKPOINT;
  const isMobileViewport = viewportWidth < MOBILE_BREAKPOINT_PX;
  const desktopBoardLayout = !isMobileViewport;
  const mobileAutoCollapsedRef = React.useRef(false);

  // 首次进入移动端 Web 视口（< 768px）时默认折叠两侧边栏让出对话全宽，且不覆盖后续手动展开操作。
  React.useEffect(() => {
    if (isMobileViewport && !mobileAutoCollapsedRef.current) {
      mobileAutoCollapsedRef.current = true;
      const ui = useUiStore.getState();
      if (ui.sidebarOpen) {
        ui.setSidebarOpen(false);
      }
      if (ui.rightOpen) {
        ui.setRightOpen(false);
      }
      setMobileSidebarOpen(false);
    } else if (!isMobileViewport) {
      mobileAutoCollapsedRef.current = false;
    }
  }, [isMobileViewport]);

  // 视口拉宽回桌面断点以上时自动关闭移动端 Drawer，避免浮层残留。
  React.useEffect(() => {
    if (!isNarrowViewport && mobileSidebarOpen) {
      setMobileSidebarOpen(false);
    }
  }, [isNarrowViewport, mobileSidebarOpen]);

  // 使用 ref 承载瞬时窄屏标识与路径，确保全局快捷键注册 effect 仅随 navigate 绑定一次。
  const isNarrowRef = React.useRef(isNarrowViewport);
  isNarrowRef.current = isNarrowViewport;
  const pathnameRef = React.useRef(location.pathname);
  pathnameRef.current = location.pathname;

  const customKeybindings = useUiStore((s) => s.customKeybindings);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const loadingSnapshot = useSessionStore((s) => s.loadingSnapshot);
  const archivedItems = useArchiveStore((s) => s.items);
  const archivedView = useSessionStore((s) => Number(s.view.session?.archivedUnixMs) > 0);
  const viewingHistory = archivedView || archivedItems.some((item) => item.sessionId === activeSessionId);

  // 若当前处于某个会话路由下且该会话刚被删除/已失效，自动将路由迁回父会话或默认欢迎页，防止残留旧对话界面或重入 NOT_FOUND。
  React.useEffect(() => {
    const match = /^\/nodes\/([^/]+)\/sessions\/([^/?#]+)/.exec(location.pathname);
    if (!match || loadingSnapshot) return;
    const routeNodeId = decodeURIComponent(match[1]);
    const routeSessionId = decodeURIComponent(match[2]);
    const inactiveArchive = !activeSessionId && archivedItems.some((item) => item.sessionId === routeSessionId);
    if (activeSessionId === routeSessionId || (!inactiveArchive && !isSessionRecentlyDeleted(routeSessionId))) {
      return;
    }
    if (activeSessionId) {
      void navigate({
        to: '/nodes/$nodeId/sessions/$sessionId',
        params: { nodeId: routeNodeId, sessionId: activeSessionId },
        replace: true,
      });
      return;
    }
    useProjectStore.getState().setDraftRepoIds([]);
    void navigate({
      to: '/nodes/$nodeId',
      params: { nodeId: routeNodeId },
      replace: true,
    });
  }, [activeSessionId, archivedItems, loadingSnapshot, location.pathname, navigate]);

  // 注册工作台全局快捷键与单层 Escape 逐层退出栈（design/0007 §2，实时响应自定义键位覆盖）。
  React.useEffect(() => {
    return registerKeybindings([
      {
        id: 'workbench.commandPalette',
        combo: customKeybindings['command-palette'] || 'mod+k',
        description: '打开 / 关闭全局命令面板',
        allowInInput: true,
        handler: () => {
          useUiStore.getState().toggleCommandPalette();
        },
      },
      {
        id: 'workbench.openSettings',
        combo: customKeybindings['open-settings'] || 'mod+,',
        description: '打开设置',
        allowInInput: true,
        handler: () => {
          useUiStore.getState().openSettingsModal();
        },
      },
      {
        id: 'workbench.toggleRightSide',
        combo: customKeybindings['toggle-right-panel'] || 'mod+.',
        description: '展开 / 收起右侧面板',
        allowInInput: true,
        handler: () => {
          if (!pathnameRef.current.includes('/sessions/')) {
            useUiStore.getState().pushToast('开启对话后可使用右侧协作面板');
            return;
          }
          useUiStore.getState().toggleRight();
        },
      },
      {
        id: 'workbench.toggleSidebar',
        combo: customKeybindings['toggle-sidebar'] || 'mod+\\',
        description: '展开 / 收起左侧边栏',
        allowInInput: true,
        handler: () => {
          if (isNarrowRef.current) {
            setMobileSidebarOpen((prev) => !prev);
          } else {
            useUiStore.getState().toggleSidebar();
          }
        },
      },
      {
        id: 'workbench.newSession',
        combo: customKeybindings['new-session'] || 'mod+n',
        description: '新建对话',
        allowInInput: true,
        handler: (event) => {
          const ui = useUiStore.getState();
          if (ui.commandPaletteOpen) ui.setCommandPaletteOpen(false);
          if (ui.settingsModalOpen) ui.closeSettingsModal();
          if (ui.editSessionModalId) ui.closeEditSessionModal();
          if (ui.diagnosticsModalOpen) ui.setDiagnosticsModalOpen(false);

          const focusedDraft = extractFocusedComposerDraft(event.target, pathnameRef.current);
          const sessionStore = useSessionStore.getState();
          const alreadyOnWelcome =
            !sessionStore.activeSessionId &&
            /^\/nodes\/[^/]+\/?$/.test(pathnameRef.current);

          if (focusedDraft?.mode === 'welcome' && alreadyOnWelcome) {
            focusedDraft.editorEl.focus?.();
            return;
          }

          sessionStore.openNewSessionDraft('');
          if (focusedDraft && focusedDraft.markup.trim().length > 0) {
            sessionStore.setWelcomeDraftMarkup(focusedDraft.markup);
          }
          useProjectStore.getState().setDraftRepoIds([]);
          const nodeId =
            useConnectionStore.getState().activeNodeId ??
            extractNodeIdFromPath(pathnameRef.current);
          if (nodeId) {
            void navigate({
              to: '/nodes/$nodeId',
              params: { nodeId },
            });
          } else {
            void navigate({ to: '/connect' });
          }
        },
      },
      {
        id: 'workbench.escapeStack',
        combo: 'escape',
        description: '逐层关闭当前最顶层浮层',
        allowInInput: true,
        preventDefault: false,
        handler: (event) => {
          const ui = useUiStore.getState();
          const dismissed = dismissTopmostEscapeLayer([
            {
              id: 'diagnostics-modal',
              isActive: () => ui.diagnosticsModalOpen,
              dismiss: () => ui.setDiagnosticsModalOpen(false),
            },
            {
              id: 'edit-session-modal',
              isActive: () => Boolean(ui.editSessionModalId),
              dismiss: () => ui.closeEditSessionModal(),
            },
            {
              id: 'settings-modal',
              isActive: () => ui.settingsModalOpen,
              dismiss: () => ui.closeSettingsModal(),
            },
            {
              id: 'command-palette',
              isActive: () => ui.commandPaletteOpen,
              dismiss: () => ui.setCommandPaletteOpen(false),
            },
            {
              id: 'right-side-sheet',
              isActive: () => ui.panes[0].sheetOpen || ui.panes[1].sheetOpen,
              dismiss: () => ui.collapseAllSheets(),
            },
            {
              id: 'sidebar-hover-peek',
              isActive: () => ui.sidebarPeekOpen,
              dismiss: () => ui.setSidebarPeekOpen(false),
            },
            {
              id: 'sidebar-search-query',
              isActive: () => ui.sidebarQuery.trim().length > 0,
              dismiss: () => ui.setSidebarQuery(''),
            },
          ]);
          if (dismissed) {
            event.preventDefault();
          }
        },
      },
    ]);
  }, [customKeybindings, navigate]);

  const isFullWorkspaceRoute = location.pathname.endsWith('/workspace');
  const isSettingsRoute = location.pathname.endsWith('/settings');
  const isMarketRoute = location.pathname.endsWith('/market');
  const hasOwnTitleBar = isMarketRoute || location.pathname.endsWith('/usage');
  const isConnectRoute = location.pathname === '/connect';
  const isSessionRoute = location.pathname.includes('/sessions/');
  // 未开启对话（欢迎空态/新对话草稿页）及独立全屏页/市场画布禁止展示与挂载右侧协作面板。
  // Act III 丝绒同步编排（对齐 0061 v7）：新建会话进入路由瞬间即与 BootstrapTimeline 折叠动画同步展开
  // RightSideStack（RSide）与 FloatingBoardOverlay，待两者完全展开落稳（460ms）后再解锁输入舱并发射首条消息。
  const rightSideRouteVisible =
    isSessionRoute &&
    !viewingHistory &&
    !isFullWorkspaceRoute &&
    !isSettingsRoute &&
    !isMarketRoute &&
    !isConnectRoute;

  const effectiveRightSideRouteVisible = rightSideRouteVisible;
  const showRightSide = rightOpen && effectiveRightSideRouteVisible;
  // 冷启动首进且位于欢迎舞台时，前 560ms 保持侧栏待命与 paddingLeft=0，对话框显毕后再同源弹簧整体右移。
  const holdSidebarForWelcomeIntro = playStartupIntro && !startupSidebarRevealed && !isSessionRoute;
  const effectiveSidebarOpen = sidebarOpen && !holdSidebarForWelcomeIntro;

  const insets = React.useMemo(
    () =>
      computeCorridorInsets({
        sidebarOpen: effectiveSidebarOpen,
        sidebarWidth,
        rightOpen: showRightSide,
        rightBaseWidth,
        viewportWidth,
      }),
    [effectiveSidebarOpen, sidebarWidth, showRightSide, rightBaseWidth, viewportWidth],
  );

  const floating = desktopBoardLayout && boardPlacement === 'floating';
  const boardExpanded = floating ? floatingVisible : rightOpen && boardPane !== null;
  const keepDockWidth = !floating && effectiveRightSideRouteVisible && boardPane !== null;
  // 顶栏随真实走廊伸缩，对话按展开态排版，只平移半个让位宽度。
  const layoutRight = keepDockWidth && !rightOpen
    ? computeCorridorInsets({
        sidebarOpen: effectiveSidebarOpen, sidebarWidth, rightOpen: true, rightBaseWidth, viewportWidth,
      }).right
    : insets.right;
  // 首屏必须按整个视口居中，不能把折叠态的 52px 也算进去。两栏作为同一个整体入场。
  const navigationWidth = holdSidebarForWelcomeIntro ? 0 : insets.left;
  // 顶栏是窗口的一部分，不随会话栏的开关换底色或改变高度。
  const macWorkbench = !isNarrowViewport && detectRuntime() === 'electron' && isMacPlatform();
  const sidebarToggleLabel = sidebarOpen ? '折叠侧边栏' : '展开侧边栏';
  const SidebarToggleIcon = sidebarOpen ? PanelLeftClose : PanelLeftOpen;
  // 标题跟随正文边缘移动，同时让出固定折叠键（x=92，宽 32，间隔 8）。
  const titleInset = Math.max(16, 132 - navigationWidth);
  const chatAvailWidth = Math.max(0, viewportWidth - navigationWidth - layoutRight);
  const floatingBoardMetrics = React.useMemo(
    () =>
      resolveFloatingBoardMetrics({
        placement: boardPlacement,
        chatAvailWidth,
        desktop: desktopBoardLayout,
        widthPx: floatingBoardWidthPx,
        draftWidthPx: floatingBoardDraftWidthPx,
        rightSideRouteVisible: effectiveRightSideRouteVisible,
      }),
    [
      boardPlacement,
      chatAvailWidth,
      desktopBoardLayout,
      effectiveRightSideRouteVisible,
      floatingBoardDraftWidthPx,
      floatingBoardWidthPx,
    ],
  );
  const corridorContextValue = React.useMemo(
    () => ({
      chatAvailWidth,
      rightSideRouteVisible: effectiveRightSideRouteVisible,
      floatingBoardColumnReservePx: floatingBoardMetrics.columnReservePx,
    }),
    [chatAvailWidth, effectiveRightSideRouteVisible, floatingBoardMetrics.columnReservePx],
  );

  const handleOpenSidebar = React.useCallback(() => {
    if (isNarrowViewport) {
      setMobileSidebarOpen(true);
    } else {
      setSidebarOpen(true);
    }
  }, [isNarrowViewport, setSidebarOpen]);

  const leftCorridorTransition: Transition = resolveVelvetTransition(
    resolvedMotionMode,
    effectiveSidebarOpen ? SPRING_VELVET_PANEL : SPRING_VELVET_DISMISS,
    { dragging: sidebarDragging, isWindowVisible },
  );

  // 右侧安全走廊与 RightSideStack / FloatingBoardOverlay 共享同源丝绒弹簧（随初始化折叠同步展开）
  const rightCorridorTransition: Transition = resolveVelvetTransition(
    resolvedMotionMode,
    showRightSide ? SPRING_VELVET_PANEL : SPRING_VELVET_DISMISS,
    {
      dragging: rightDragging,
      isWindowVisible,
    },
  );

  const boardReserve = keepDockWidth ? layoutRight : floatingBoardMetrics.columnReservePx;
  const chatShift = boardExpanded ? 0 : boardReserve / 2;
  const chatTransition = effectiveMotionMode !== 'full' || !boardReserve
    ? TRANSITION_INSTANT
    : resolveVelvetTransition(
        resolvedMotionMode,
        boardExpanded ? SPRING_VELVET_PANEL : SPRING_VELVET_DISMISS,
        {
          dragging: rightDragging || sidebarDragging || floatingBoardDraftWidthPx !== null,
          isWindowVisible,
          delaySec: floating && !boardExpanded ? CHOREO_STAGGER_MAX_SPAN_SEC : 0,
        },
      );

  const corridorTransition: Transition = {
    marginLeft: leftCorridorTransition,
    '--workbench-title-inset': leftCorridorTransition,
    paddingRight: rightCorridorTransition,
  };

  // Sidebar 与 LeftSide 安全走廊严格同步启动（560ms 延后已由 startupSidebarRevealed 统一门控，绝不二次叠延迟）
  const sidebarEnterTransition: Transition = resolveVelvetTransition(
    resolvedMotionMode,
    SPRING_VELVET_PANEL,
    { isWindowVisible },
  );

  const sidebarExitTransition: Transition = resolveVelvetTransition(
    resolvedMotionMode,
    SPRING_VELVET_DISMISS,
    { isWindowVisible },
  );

  const titleBarTransition: Transition =
    effectiveMotionMode === 'off'
      ? { duration: 0 }
      : effectiveMotionMode === 'reduced'
        ? { duration: 0.12, ease: 'easeOut' }
        : { duration: 0.24, ease: EASE_PANEL };

  const sidebarSlideOffset = -sidebarWidth;

  return (
    <ArchiveProvider>
    <div
      data-slot="workbench-shell"
      data-mobile-viewport={isMobileViewport ? 'true' : 'false'}
      data-mac-workbench={macWorkbench || undefined}
      className={cn(
        'relative h-screen w-screen overflow-hidden bg-sidebar text-foreground',
        className,
      )}
    >
      {/* 主画布直接让出左侧导航空间；右侧仍在画布内浮动。 */}
      <m.main
        data-slot="left-side"
        className={cn(
          'contain-panel relative isolate flex h-full flex-col overflow-hidden',
          macWorkbench ? 'bg-sidebar rounded-bl-xl' : 'bg-background',
          !macWorkbench && navigationWidth > 0 && 'rounded-l-xl',
        )}
        initial={false}
        animate={{
          marginLeft: navigationWidth,
          '--workbench-title-inset': `${titleInset}px`,
          paddingRight: insets.right,
        }}
        transition={corridorTransition}
      >
        {/* 两态共享 L 形底面，环境光和正文圆角恒定从顶栏下方开始。 */}
        <WorkbenchAmbientCanvas
          className={cn('absolute -z-10', macWorkbench && 'top-[52px] rounded-tl-xl bg-background')}
        />
        {!hasOwnTitleBar ? (
          <m.div
            initial={false}
            animate={{
              opacity: holdSidebarForWelcomeIntro ? 0 : 1,
              y: holdSidebarForWelcomeIntro && effectiveMotionMode === 'full' ? -4 : 0,
            }}
            transition={titleBarTransition}
            className={cn('shrink-0', holdSidebarForWelcomeIntro && 'pointer-events-none')}
          >
            <TitleBar
              board={effectiveRightSideRouteVisible ? {
                expanded: boardExpanded,
                controls: floating ? 'floating-board' : boardPane !== null ? `right-board-${boardPane}` : undefined,
                onToggle: () => toggleBoard(floating),
              } : undefined}
              isNarrowViewport={isNarrowViewport}
              onOpenSidebar={handleOpenSidebar}
            />
          </m.div>
        ) : null}

        <div
          data-slot="workbench-content"
          className={cn('relative flex min-h-0 flex-1 overflow-hidden', macWorkbench && !hasOwnTitleBar && 'rounded-tl-xl')}
        >
          <WorkbenchCorridorContext.Provider value={corridorContextValue}>
            <m.div
              data-slot="chat-board-stage"
              initial={false}
              animate={{ x: chatShift }}
              transition={chatTransition}
              style={keepDockWidth && layoutRight ? { flex: `0 0 ${chatAvailWidth}px` } : undefined}
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            >
              {children ?? <Outlet />}
            </m.div>
            {effectiveRightSideRouteVisible ? (
              <FloatingBoardOverlay
                chatAvailWidth={chatAvailWidth}
                onDraftWidthChange={setFloatingBoardDraftWidthPx}
              />
            ) : null}
          </WorkbenchCorridorContext.Provider>
        </div>

        {showStatusBar ? <StatusBar /> : null}
      </m.main>

      {/* 冷启动只让外层入场，之后折叠/展开只移动二级导航，避免两重弹簧叠加。 */}
      {!isNarrowViewport && !holdSidebarForWelcomeIntro ? (
        <m.div
          data-slot="workbench-navigation"
          className="fixed inset-y-0 left-0 z-[var(--z-side-float)]"
          style={{ width: ACTIVITY_BAR_WIDTH }}
          initial={
            !playStartupIntro || effectiveMotionMode === 'off'
              ? false
              : { x: effectiveMotionMode === 'full' ? -navigationWidth : 0, opacity: 0 }
          }
          animate={{ x: 0, opacity: 1 }}
          transition={sidebarEnterTransition}
        >
          <AnimatePresence initial={false}>
            {effectiveSidebarOpen ? (
              <m.div
                key="sidebar-spring"
                data-slot="floating-sidebar-motion"
                className="absolute inset-y-0 left-full"
                style={{ width: sidebarWidth }}
                initial={effectiveMotionMode === 'off' ? false : {
                  x: effectiveMotionMode === 'full' ? sidebarSlideOffset : 0,
                  opacity: 0,
                }}
                animate={{ x: 0, opacity: 1, transition: sidebarEnterTransition }}
                exit={{
                  x: effectiveMotionMode === 'full' ? sidebarSlideOffset : 0,
                  opacity: 0,
                  transition: sidebarExitTransition,
                }}
              >
                <SidebarPanel integrated onCollapse={() => setSidebarOpen(false)} className="h-full" />
              </m.div>
            ) : null}
          </AnimatePresence>
          <div className="relative h-full bg-sidebar">
            <ActivityBar settings={false} />
          </div>
        </m.div>
      ) : null}

      {!isNarrowViewport && !holdSidebarForWelcomeIntro && !sidebarOpen ? (
        <SidebarHoverPeek enabled onPinSidebar={() => setSidebarOpen(true)} />
      ) : null}

      {macWorkbench && !holdSidebarForWelcomeIntro ? (
        <button
          type="button"
          data-slot="workbench-sidebar-toggle"
          aria-label={sidebarToggleLabel}
          aria-expanded={sidebarOpen}
          title={`${sidebarToggleLabel} (⌘\\)`}
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="fixed top-[15px] left-[92px] z-[var(--z-side-float)] flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground [-webkit-app-region:no-drag]"
        >
          <SidebarToggleIcon className="size-4" strokeWidth={1.75} aria-hidden />
        </button>
      ) : null}

      {isNarrowViewport ? (
        <Drawer open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
          <DrawerContent side="left" showCloseButton={false} className="p-0">
            <DrawerTitle className="sr-only">幽篁导航侧边栏</DrawerTitle>
            <SidebarPanel
              inDrawer
              onCollapse={() => setMobileSidebarOpen(false)}
              onNavigateDone={() => setMobileSidebarOpen(false)}
            />
          </DrawerContent>
        </Drawer>
      ) : null}

      {/* 3. 右侧全高浮动双分栏与 Keep-Alive 容器 */}
      <RightSideStack
        visible={effectiveRightSideRouteVisible}
        viewportWidth={viewportWidth}
        isNarrowViewport={isNarrowViewport}
        isMobileViewport={isMobileViewport}
      />

      {/* 4. 全局最高层级浮层：Genie 消息飞行层、命令面板、编辑对话弹窗、全局设置大卡片、L3 诊断弹窗（Z-40）与 Toast 队列（Z-50） */}
      <MagicSendGenieOverlay />
      <CommandPalette />
      <EditSessionModal />
      <SettingsModal activityBar={<ActivityBar settings />} />
      <DiagnosticsModal />
      <ToastViewport />
    </div>
    </ArchiveProvider>
  );
};
WorkbenchShell.displayName = 'WorkbenchShell';

// ==============================
// 私有视口读取与路径解析辅助
// ==============================

const DEFAULT_VIEWPORT_WIDTH = 1440;     // SSR 或无 window 环境回退视口宽度（像素）
const NARROW_VIEWPORT_BREAKPOINT = 1024; // 左侧边栏切换 Drawer 模式的窄屏断点（像素）

// 安全读取当前浏览器窗口内宽，无 DOM 环境回退为 1440。
function readViewportWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_VIEWPORT_WIDTH;
  const width = window.innerWidth;
  return Number.isFinite(width) && width > 0 ? width : DEFAULT_VIEWPORT_WIDTH;
}

// 从 `/nodes/$nodeId/...` 路由路径中提取当前节点标识。
function extractNodeIdFromPath(pathname: string): string | null {
  const match = /^\/nodes\/([^/]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

// 若触发全局新建快捷键时焦点正位于对话输入框内，则提取其当前实时排版的 markup 与所处模式。
function extractFocusedComposerDraft(
  target: EventTarget | null,
  pathname: string,
): { editorEl: HTMLElement; mode: 'welcome' | 'chat'; markup: string } | null {
  const candidate =
    (target && typeof target === 'object' ? target : null) ??
    (typeof document !== 'undefined' ? document.activeElement : null);
  if (!candidate || typeof candidate !== 'object') {
    return null;
  }
  const el = candidate as {
    closest?: (selector: string) => Element | null;
  };
  if (typeof el.closest !== 'function') {
    return null;
  }

  const directEditor = el.closest('[data-slot="composer-inline-editor"]') as HTMLElement | null;
  const cardEditor = directEditor
    ? null
    : ((el.closest('[data-slot="composer-floating-card"]')?.querySelector?.(
        '[data-slot="composer-inline-editor"]',
      ) as HTMLElement | null) ?? null);
  const editorEl = directEditor ?? cardEditor;
  if (!editorEl) {
    return null;
  }

  const rawMode = editorEl.dataset?.composerMode;
  const mode: 'welcome' | 'chat' =
    rawMode === 'welcome' || rawMode === 'chat'
      ? rawMode
      : pathname.includes('/sessions/') || Boolean(useSessionStore.getState().activeSessionId)
        ? 'chat'
        : 'welcome';
  const markup = serializeEditorToMarkup(editorEl);
  return { editorEl, mode, markup };
}
