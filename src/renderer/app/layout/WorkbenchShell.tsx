/**
 * `[Renderer]` 幽篁工作台双全高浮层（Floating Shell v2）核心布局壳层组件。
 */

import * as React from 'react';
import { Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { AnimatePresence, m, motionValue, type Transition } from 'motion/react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useArchiveStore } from '@/stores/archive.store';
import { ArchiveProvider } from '@/features/archive/ArchiveProvider';
import { CommandPalette } from '@/components/common/CommandPalette';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { MagicSendGenieOverlay } from '@/components/ui/magic-send-genie';
import { serializeEditorToMarkup } from '@/features/composer';
import { GlobalMediaLightboxHost } from '@/components/common/MediaLightboxModal';
import { useMediaLightboxStore } from '@/components/common/mediaLightbox.store';
import { FloatingBoardOverlay, RightSideStack } from '@/features/right-side';
import { PluginFloatingPanelLayer } from '@/features/plugins/PluginFloatingPanelLayer';
import { WebTaskManagerFloatingPanel } from '@/features/task-manager/WebTaskManagerFloatingPanel';
import { resolveFloatingBoardMetrics } from '@/features/right-side/board/boardPlacement';
import { WorkspaceSidebarPanel } from '@/features/projects';
import { ArtifactsSidebarPanel } from '@/features/artifacts/ArtifactsSidebarPanel';
import { AutomationSidebarPanel } from '@/features/automation/AutomationSidebarPanel';
import { UsageSidebarPanel } from '@/features/usage/UsageSidebarPanel';
import { MarketSidebarPanel } from '@/features/market/MarketSidebarPanel';
import { ActivityBar, EditSessionModal, SidebarHoverPeek, SidebarPanel } from '@/features/sidebar';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  DEFAULT_OPEN_TASK_MANAGER_COMBO,
  dismissTopmostEscapeLayer,
  isMacPlatform,
  OPEN_TASK_MANAGER_SHORTCUT_ID,
  registerKeybindings,
} from '@/lib/keybindings';
import { detectRuntime, getVerdorClient } from '@/platform/runtime';
import { clearLaunchEmblemSnapshot } from '@/lib/launchHandoff';
import {
  CHOREO_DELAY_SIDEBAR_REDUCED_MS,
  CHOREO_DELAY_SIDEBAR_SEC,
  TRANSITION_INSTANT,
  EASE_PANEL,
  SPRING_VELVET_DISMISS,
  SPRING_VELVET_PANEL,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useBrowserStore } from '@/stores/browser.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import {
  enterWelcomeStage,
  leaveWelcomeStage,
} from '@/stores/right-side-session.coordinator';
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
import { WorkbenchAmbientCanvas, useHasRootAmbientCanvas } from './WorkbenchAmbientCanvas';
import { CorridorMotion } from './CorridorMotion';
import { isWelcomeNodeRoute } from './welcomeFocusBridge';
import { isBrowserAsyncRenderRuntime } from '@/lib/asyncRender';
import {
  beginConversationEntrance,
  cancelConversationEntrance,
  isRightSideDeferredForSession,
  setRightSideStageMounted,
  useConversationEntranceGateSelector,
} from './conversationEntranceGate';
import { WorkbenchCorridorContext } from './corridorContext';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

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
  const { t } = useAppTranslation('nav');
  const location = useLocation();
  const navigate = useNavigate();

  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const handleCollapseSidebar = React.useCallback(() => setSidebarOpen(false), [setSidebarOpen]);
  const handlePinSidebar = React.useCallback(() => setSidebarOpen(true), [setSidebarOpen]);
  const sidebarDragging = useUiStore((s) => s.sidebarDragging);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const rightBaseWidth = useUiStore((s) => s.rightBaseWidth);
  const rightDragging = useUiStore((s) => s.rightDragging);
  const chatWidthDragging = useUiStore((s) => s.chatContentWidthDraftPx !== null);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);
  const boardPane = useUiStore(activeBoardPane);
  const floatingVisible = useUiStore((s) => s.floatingBoardVisible);
  const toggleBoard = useUiStore((s) => s.toggleBoardVisibility);
  const boardPlacement = useUiStore((s) => s.boardPlacement);
  const floatingBoardWidthPx = useUiStore((s) => s.floatingBoardWidthPx);
  // 捕获一次性的冷启动 Act II 两段式一镜到底入场标志；编排结束后自动清空，日常切换路由不重播（spec/0020 条款 5–6）。
  const [playStartupIntro] = React.useState(() => useUiStore.getState().startupIntroPending);
  const hasRootAmbient = useHasRootAmbientCanvas();
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  // Act II 两段刚体编排：前 560ms 左侧导航、圆角补片与顶栏色带保持待命，主画布不预留左侧空间，
  // 让品牌印记沿全屏中轴纯垂直一次性 FLIP 落印、问候语与输入舱在正中完整展卷；随后 T+560ms 推入 Sidebar，
  // 整个欢迎舞台（不含永久 layoutId）作为一块单一刚体由 CorridorMotion 同步丝滑右移零闪跳。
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
      clearLaunchEmblemSnapshot();
    }, STARTUP_INTRO_SETTLE_MS);
    return () => {
      window.clearTimeout(timer);
      useUiStore.getState().clearStartupIntroPending();
      clearLaunchEmblemSnapshot();
    };
  }, [playStartupIntro]);
  const [floatingBoardDraftWidthPx, setFloatingBoardDraftWidthPx] = React.useState<number | null>(
    null,
  );

  // 与窗口尺寸在同一次提交中切换看板断点，避免并发渲染保留上一帧的列宽。
  const viewportWidth = React.useSyncExternalStore(subscribeViewport, readViewportWidth, readViewportWidth);
  const [mobileSidebarOpen, setMobileSidebarOpen] = React.useState(false);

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
        description: t('app.workbench.keybindingCommandPalette'),
        allowInInput: true,
        handler: () => {
          useUiStore.getState().toggleCommandPalette();
        },
      },
      {
        id: 'workbench.openSettings',
        combo: customKeybindings['open-settings'] || 'mod+,',
        description: t('app.workbench.keybindingOpenSettings'),
        allowInInput: true,
        handler: () => {
          useUiStore.getState().openSettingsModal();
        },
      },
      {
        id: 'workbench.toggleRightSide',
        combo: customKeybindings['toggle-right-panel'] || 'mod+.',
        description: t('app.workbench.keybindingToggleRightSide'),
        allowInInput: true,
        handler: () => {
          if (pathnameRef.current.endsWith('/projects')) {
            useUiStore.getState().pushToast(t('app.workbench.toastProjectsNoRightSide'));
            return;
          }
          if (
            !pathnameRef.current.includes('/sessions/') &&
            !isWelcomeNodeRoute(pathnameRef.current)
          ) {
            useUiStore.getState().pushToast(t('app.workbench.toastUnavailableInCurrentPage'));
            return;
          }
          useUiStore.getState().toggleRight();
        },
      },
      {
        id: 'workbench.toggleSidebar',
        combo: customKeybindings['toggle-sidebar'] || 'mod+\\',
        description: t('app.workbench.keybindingToggleSidebar'),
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
        description: t('app.workbench.keybindingNewSession'),
        allowInInput: true,
        handler: (event) => {
          const ui = useUiStore.getState();
          if (ui.commandPaletteOpen) ui.setCommandPaletteOpen(false);
          if (ui.settingsModalOpen) ui.closeSettingsModal();
          if (ui.editSessionModalId) ui.closeEditSessionModal();
          if (ui.diagnosticsModalOpen) ui.setDiagnosticsModalOpen(false);
          if (ui.exportLogsModalOpen) ui.setExportLogsModalOpen(false);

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
        id: 'workbench.openTaskManager',
        combo: customKeybindings[OPEN_TASK_MANAGER_SHORTCUT_ID] || DEFAULT_OPEN_TASK_MANAGER_COMBO,
        description: t('commandPalette.actions.openTaskManager'),
        allowInInput: true,
        handler: () => {
          const conn = useConnectionStore.getState();
          const targetNodeId =
            conn.getPreferredTargetNodeId() ??
            conn.focusedNodeId ??
            conn.activeNodeId ??
            extractNodeIdFromPath(pathnameRef.current) ??
            undefined;
          void getVerdorClient()
            .openTaskManager?.(targetNodeId)
            .catch(() => {});
        },
      },
      {
        id: 'workbench.escapeStack',
        combo: 'escape',
        description: t('app.workbench.keybindingEscapeStack'),
        allowInInput: true,
        preventDefault: false,
        handler: (event) => {
          const ui = useUiStore.getState();
          const lightbox = useMediaLightboxStore.getState();
          const dismissed = dismissTopmostEscapeLayer([
            {
              id: 'export-logs-modal',
              isActive: () => ui.exportLogsModalOpen,
              dismiss: () => ui.setExportLogsModalOpen(false),
            },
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
              id: 'media-lightbox',
              isActive: () => lightbox.open,
              dismiss: () => lightbox.close(),
            },
            {
              id: 'file-preview-maximized',
              isActive: () => ui.popoverOpenCount === 0 && ui.filePreviewMaximizedPane !== null,
              dismiss: () => ui.exitFilePreviewMaximize(),
            },
            {
              id: 'right-side-sheet',
              isActive: () =>
                ui.popoverOpenCount === 0 && (ui.panes[0].sheetOpen || ui.panes[1].sheetOpen),
              dismiss: () => ui.collapseAllSheets(),
            },
            {
              id: 'sidebar-hover-peek',
              isActive: () => ui.popoverOpenCount === 0 && ui.sidebarPeekOpen,
              dismiss: () => ui.setSidebarPeekOpen(false),
            },
            {
              id: 'sidebar-search-query',
              isActive: () => ui.popoverOpenCount === 0 && ui.sidebarQuery.trim().length > 0,
              dismiss: () => ui.setSidebarQuery(''),
            },
          ]);
          if (dismissed) {
            event.preventDefault();
          }
        },
      },
    ]);
  }, [customKeybindings, navigate, t]);

  const isMarketRoute = location.pathname.endsWith('/market');
  const isUsageRoute = location.pathname.endsWith('/usage');
  const isProjectsRoute = location.pathname.endsWith('/projects');
  const isArtifactsRoute = location.pathname.endsWith('/artifacts');
  const isAutomationsRoute = location.pathname.endsWith('/automations');
  const hasOwnTitleBar =
    isMarketRoute || isUsageRoute || isProjectsRoute || isArtifactsRoute || isAutomationsRoute;
  const isSessionRoute = location.pathname.includes('/sessions/');
  const isWelcomeRoute = isWelcomeNodeRoute(location.pathname);
  const routeNodeId = React.useMemo(
    () => extractNodeIdFromPath(location.pathname),
    [location.pathname],
  );
  // 欢迎路由（/nodes/$nodeId/?）与活跃对话路由均放行右侧协作面板；独立全屏管理页与归档查看态禁止挂载（design/0102）。
  const rightSideRouteVisible = isRightSideRouteVisible(location.pathname, viewingHistory);

  // 窄订阅对话优先门禁模式切片：仅在当前会话的门禁激活/模式跃迁时重渲染，忽略无关 `dataReady` 噪声（BUG 0207）。
  const activeEntranceMode = useConversationEntranceGateSelector((snap) =>
    activeSessionId && snap.active && snap.sessionId === activeSessionId ? snap.mode : null,
  );
  const browserActiveSessionId = useBrowserStore((s) => s.activeSessionId);
  const effectiveBrowserBucketId =
    activeSessionId ??
    (browserActiveSessionId && browserActiveSessionId !== '__default__'
      ? browserActiveSessionId
      : null);

  // 进入/离开欢迎舞台时激活或挂起该节点的内存右侧栏槽与欢迎浏览器桶（design/0102）。
  React.useEffect(() => {
    if (isWelcomeRoute && !activeSessionId) {
      const targetNode =
        routeNodeId ||
        useConnectionStore.getState().focusedNodeId ||
        useConnectionStore.getState().activeNodeId;
      if (targetNode) {
        enterWelcomeStage(targetNode);
      }
      return;
    }
    if (!isWelcomeRoute && !isSessionRoute) {
      leaveWelcomeStage();
    }
  }, [isWelcomeRoute, isSessionRoute, activeSessionId, routeNodeId]);

  const prevRightSideVisibleRef = React.useRef(rightSideRouteVisible);
  const prevSessionIdForRightSideRef = React.useRef<string | null>(null);
  // 离开对话工作区或进入移动窄屏视口时自动退出应用内文件预览最大化（BUG 0178），避免状态悬空遮挡非对话页面。
  React.useEffect(() => {
    if (!rightSideRouteVisible || isMobileViewport) {
      useUiStore.getState().exitFilePreviewMaximize();
    }
  }, [rightSideRouteVisible, isMobileViewport]);
  // 跨画布离开右侧栏可用舞台时（如切到「用量」「市场」「工作区」「设置」「连接页」），
  // 主动挂起当前会话或欢迎桶原生浏览器表面：手动视图隐藏零截帧，受控活跃表面迁入离屏宿主保活（BUG 0163 / design/0102）。
  React.useEffect(() => {
    const currentBucketId = effectiveBrowserBucketId;
    if (rightSideRouteVisible) {
      prevSessionIdForRightSideRef.current = currentBucketId || null;
    } else if (prevRightSideVisibleRef.current) {
      const sidToSuspend = prevSessionIdForRightSideRef.current ?? currentBucketId;
      if (sidToSuspend) {
        void getVerdorClient().browser?.suspendSessionSurfaces?.(sidToSuspend)?.catch(() => {});
      }
      prevSessionIdForRightSideRef.current = null;
    }
    prevRightSideVisibleRef.current = rightSideRouteVisible;
  }, [rightSideRouteVisible, effectiveBrowserBucketId]);

  // 仅在 useLayoutEffect 中同步全局舞台探针与跨路由门禁开关（严禁在 Render 期调用 notifyListeners 或写 ref），
  // 成对 setup/cleanup 彻底免疫 React 19 <StrictMode> 模拟卸载导致舞台探针误清零与 Keep-Alive 销毁（P0-1）。
  const prevCommittedRouteRightVisibleRef = React.useRef(rightSideRouteVisible);
  const enteringRightSideRouteOnThisCommit =
    !prevCommittedRouteRightVisibleRef.current && rightSideRouteVisible;

  useIsomorphicLayoutEffect(() => {
    setRightSideStageMounted(rightSideRouteVisible);
    return () => {
      setRightSideStageMounted(false);
    };
  }, [rightSideRouteVisible]);

  useIsomorphicLayoutEffect(() => {
    const wasVisible = prevCommittedRouteRightVisibleRef.current;
    prevCommittedRouteRightVisibleRef.current = rightSideRouteVisible;
    if (!wasVisible && rightSideRouteVisible) {
      if (
        activeSessionId &&
        effectiveMotionMode !== 'off' &&
        !isRightSideDeferredForSession(activeSessionId)
      ) {
        beginConversationEntrance(activeSessionId, { mode: 'route-enter' });
      }
    } else if (wasVisible && !rightSideRouteVisible) {
      cancelConversationEntrance();
    }
  }, [activeSessionId, effectiveMotionMode, rightSideRouteVisible]);

  const isEntranceGateActiveForSession = Boolean(
    rightSideRouteVisible && activeEntranceMode !== null,
  );
  // 若从非对话页直接返回同一个已有活跃会话（未走 selectSession），首帧纯派生先行隐匿右侧，
  // 紧接着同帧绘制前 useLayoutEffect 正式开闸接棒，做到零 Render 副作用且零首帧闪出。
  const holdForPendingRouteEnterCommit = Boolean(
    enteringRightSideRouteOnThisCommit &&
      activeSessionId &&
      effectiveMotionMode !== 'off' &&
      isBrowserAsyncRenderRuntime(),
  );
  // welcome-handoff 模式下右侧栏自欢迎态无缝延续，绝不隐匿闪断（design/0102）。
  const holdRightSideUntilConversationSettled =
    (holdForPendingRouteEnterCommit && activeEntranceMode !== 'welcome-handoff') ||
    (isEntranceGateActiveForSession &&
      (activeEntranceMode === 'route-enter' || activeEntranceMode === 'new-session'));
  const isRouteEnterHold =
    holdForPendingRouteEnterCommit ||
    (isEntranceGateActiveForSession && activeEntranceMode === 'route-enter');
  const deferRightSideContentForSwitch =
    !holdForPendingRouteEnterCommit &&
    isEntranceGateActiveForSession &&
    activeEntranceMode === 'session-switch';
  const rightSideMountedForStage = rightSideRouteVisible && !holdRightSideUntilConversationSettled;
  // BUG 0207 (P0-Perf-2): route-enter 切入已有会话时提前预留悬浮看板占列宽度（new-session 保持 0 占列以配合 MagicSendGenie），
  // 杜绝对话内容首帧按全宽排版、T+420ms 门禁释放时突缩 388px 触发全会话 Markdown 重排与 ResizeObserver 抖动。
  const reserveFloatingBoardColumn =
    rightSideRouteVisible && (rightSideMountedForStage || isRouteEnterHold);

  const showRightSide = rightOpen && rightSideMountedForStage;
  // 走廊只认本次布局，绝不依赖浮层退场回调释放占位（BUG 0153 / 0154）。
  const holdSidebarForWelcomeIntro = playStartupIntro && !startupSidebarRevealed && !isSessionRoute;
  const animateStartupNavigationReveal =
    playStartupIntro && !isSessionRoute && effectiveMotionMode !== 'off';
  const effectiveSidebarOpen = sidebarOpen && !holdSidebarForWelcomeIntro;
  const animateNavigation = effectiveMotionMode === 'full' && !isNarrowViewport && !sidebarDragging;
  const floating = desktopBoardLayout && boardPlacement === 'floating';
  const boardExpanded = floating
    ? rightSideMountedForStage && floatingVisible
    : showRightSide && boardPane !== null;
  const target = computeCorridorInsets({
    sidebarOpen: effectiveSidebarOpen,
    sidebarWidth,
    rightOpen: showRightSide,
    rightBaseWidth,
    viewportWidth,
  });
  const navigationWidth = holdSidebarForWelcomeIntro ? 0 : target.left;
  const rightInset = target.right;
  const [rightEdgeX] = React.useState(() => motionValue(0));
  // 顶栏是窗口的一部分，不随会话栏的开关换底色或改变高度。
  const isElectron = detectRuntime() === 'electron';
  const isMacElectron = isElectron && isMacPlatform();
  const hasMacTrafficLights = isMacElectron && !isWindowFullscreen;
  const macWorkbench = !isNarrowViewport && isMacElectron;
  const showFixedSidebarToggle = !isNarrowViewport && !holdSidebarForWelcomeIntro;
  const sidebarToggleLabel = sidebarOpen
    ? t('app.workbench.collapseSidebar')
    : t('app.workbench.expandSidebar');
  const SidebarToggleIcon = sidebarOpen ? PanelLeftClose : PanelLeftOpen;
  const chatAvailWidth = Math.max(0, viewportWidth - navigationWidth - rightInset);
  const floatingBoardMetrics = React.useMemo(
    () =>
      resolveFloatingBoardMetrics({
        placement: boardPlacement,
        chatAvailWidth,
        desktop: desktopBoardLayout,
        widthPx: floatingBoardWidthPx,
        draftWidthPx: floatingBoardDraftWidthPx,
        rightSideRouteVisible: reserveFloatingBoardColumn,
      }),
    [
      boardPlacement,
      chatAvailWidth,
      desktopBoardLayout,
      reserveFloatingBoardColumn,
      floatingBoardDraftWidthPx,
      floatingBoardWidthPx,
    ],
  );
  // 跨 960px 断点时同步计入占列宽度，侧栏与看板合成一次归中；new-session 门禁期归零，route-enter 提前稳态占列防二次重排。
  const floatingBoardColumnReservePx =
    reserveFloatingBoardColumn && floatingVisible ? floatingBoardMetrics.columnReservePx : 0;
  const corridorContextValue = React.useMemo(
    () => ({
      chatAvailWidth,
      rightSideRouteVisible: reserveFloatingBoardColumn,
      floatingBoardColumnReservePx,
      isRouteEnterHold,
    }),
    [chatAvailWidth, reserveFloatingBoardColumn, floatingBoardColumnReservePx, isRouteEnterHold],
  );

  const handleOpenSidebar = React.useCallback(() => {
    if (isNarrowViewport) {
      setMobileSidebarOpen(true);
    } else {
      setSidebarOpen(true);
    }
  }, [isNarrowViewport, setSidebarOpen]);

  const leftCorridorTransition = animateNavigation
    ? (effectiveSidebarOpen ? SPRING_VELVET_PANEL : SPRING_VELVET_DISMISS)
    : TRANSITION_INSTANT;

  // Sidebar、圆角补片与 CorridorMotion 安全走廊严格同步在 T+560ms 启动（由 startupSidebarRevealed 统一门控，绝不二次叠延迟）。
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
      data-mac-window-chrome={hasMacTrafficLights || undefined}
      data-compact-navigation={
        (hasMacTrafficLights && hasOwnTitleBar && navigationWidth === ACTIVITY_BAR_WIDTH) ||
        undefined
      }
      className={cn(
        'relative isolate h-screen w-screen overflow-hidden text-foreground',
        hasRootAmbient ? 'bg-transparent' : 'bg-background',
        className,
      )}
    >
      {/* 全窗底板始终不变：根壳层已常驻唯一画布时直接透出零重挂载，独立挂载时回退本地画布。 */}
      {!hasRootAmbient ? <WorkbenchAmbientCanvas /> : null}
      {macWorkbench ? (
        <m.div
          aria-hidden="true"
          data-slot="mac-topbar-backdrop"
          initial={false}
          animate={{ opacity: holdSidebarForWelcomeIntro ? 0 : 1 }}
          transition={titleBarTransition}
          className="absolute inset-x-0 top-0 h-[52px] bg-sidebar"
        />
      ) : null}
      <main
        data-slot="left-side"
        className="contain-panel relative isolate flex h-full w-full flex-col overflow-hidden"
      >
        {!hasOwnTitleBar ? (
          <m.div
            initial={false}
            animate={{
              opacity: holdSidebarForWelcomeIntro ? 0 : 1,
              y: holdSidebarForWelcomeIntro && effectiveMotionMode === 'full' ? -4 : 0,
            }}
            transition={titleBarTransition}
            style={{ marginRight: rightInset }}
            className={cn('shrink-0', holdSidebarForWelcomeIntro && 'pointer-events-none')}
          >
            <TitleBar
              navigation={{ width: navigationWidth, transition: leftCorridorTransition }}
              rightActionsX={rightEdgeX}
              board={rightSideRouteVisible ? {
                expanded: boardExpanded,
                controls: floating ? 'floating-board' : boardPane !== null ? `right-board-${boardPane}` : undefined,
                onToggle: () => toggleBoard(floating),
              } : undefined}
              showWindowControls={!showRightSide}
              isNarrowViewport={isNarrowViewport}
              onOpenSidebar={handleOpenSidebar}
            />
          </m.div>
        ) : null}

        <div data-slot="workbench-content" className="relative flex min-h-0 flex-1 overflow-hidden">
          <WorkbenchCorridorContext.Provider value={corridorContextValue}>
            <CorridorMotion
              viewportWidth={viewportWidth}
              left={navigationWidth}
              right={rightInset + floatingBoardColumnReservePx}
              rightInset={rightInset}
              edgeX={rightEdgeX}
              enabled={
                animateNavigation &&
                !rightDragging &&
                !chatWidthDragging &&
                floatingBoardDraftWidthPx === null
              }
            >
              <div
                data-slot="content-corridor"
                style={{ marginLeft: navigationWidth, marginRight: rightInset }}
                className="flex min-h-0 min-w-0 flex-1"
              >
                <div data-slot="chat-board-stage" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                  {children ?? <Outlet />}
                </div>
              </div>
            </CorridorMotion>
            {rightSideMountedForStage ? (
              <FloatingBoardOverlay
                rightInset={rightInset}
                rightX={rightEdgeX}
                chatAvailWidth={chatAvailWidth}
                deferred={deferRightSideContentForSwitch}
                onDraftWidthChange={setFloatingBoardDraftWidthPx}
              />
            ) : null}
          </WorkbenchCorridorContext.Provider>
        </div>

        {showStatusBar ? (
          <div style={{ marginLeft: navigationWidth, marginRight: rightInset }}>
            <StatusBar />
          </div>
        ) : null}
      </main>

      {navigationWidth > 0 ? (
        <m.div
          aria-hidden="true"
          data-slot="navigation-corners"
          className={cn('pointer-events-none absolute bottom-0 left-0', macWorkbench ? 'top-[52px]' : 'top-0')}
          initial={
            !animateStartupNavigationReveal
              ? false
              : effectiveMotionMode === 'full'
                ? { x: 0, opacity: 0 }
                : { opacity: 0 }
          }
          animate={{ x: navigationWidth, opacity: 1 }}
          transition={leftCorridorTransition}
        />
      ) : null}

      {/* 冷启动在 T+560ms 让外层与圆角补片同步入场，之后折叠/展开只移动二级导航，避免两重弹簧叠加。 */}
      {!isNarrowViewport && !holdSidebarForWelcomeIntro ? (
        <m.div
          data-slot="workbench-navigation"
          className="fixed inset-y-0 left-0 z-[var(--z-side-float)]"
          style={{ width: ACTIVITY_BAR_WIDTH }}
          initial={
            !animateStartupNavigationReveal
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
                className="absolute inset-y-0 left-full bg-sidebar"
                style={{ width: sidebarWidth }}
                initial={
                  effectiveMotionMode === 'off'
                    ? false
                    : effectiveMotionMode === 'full'
                      ? { x: sidebarSlideOffset }
                      : { x: 0, opacity: 0 }
                }
                animate={{ x: 0, opacity: 1, transition: sidebarEnterTransition }}
                exit={
                  effectiveMotionMode === 'full'
                    ? { x: sidebarSlideOffset, transition: sidebarExitTransition }
                    : { x: 0, opacity: 0, transition: sidebarExitTransition }
                }
              >
                <m.div
                  className="h-full w-full"
                  initial={effectiveMotionMode === 'full' ? { opacity: 0.25 } : false}
                  animate={{ opacity: 1, transition: sidebarEnterTransition }}
                  exit={
                    effectiveMotionMode === 'full'
                      ? { opacity: 0.25, transition: sidebarExitTransition }
                      : undefined
                  }
                >
                  {isProjectsRoute ? (
                    <WorkspaceSidebarPanel
                      integrated
                      onCollapse={handleCollapseSidebar}
                      className="h-full"
                    />
                  ) : isArtifactsRoute ? (
                    <ArtifactsSidebarPanel
                      integrated
                      onCollapse={handleCollapseSidebar}
                      className="h-full"
                    />
                  ) : isAutomationsRoute ? (
                    <AutomationSidebarPanel
                      integrated
                      onCollapse={handleCollapseSidebar}
                      className="h-full"
                    />
                  ) : isUsageRoute ? (
                    <UsageSidebarPanel
                      integrated
                      onCollapse={handleCollapseSidebar}
                      className="h-full"
                    />
                  ) : isMarketRoute ? (
                    <MarketSidebarPanel
                      integrated
                      onCollapse={handleCollapseSidebar}
                      className="h-full"
                    />
                  ) : (
                    <SidebarPanel integrated onCollapse={handleCollapseSidebar} className="h-full" />
                  )}
                </m.div>
              </m.div>
            ) : null}
          </AnimatePresence>
          <div className="relative h-full bg-sidebar">
            <ActivityBar settings={false} />
          </div>
        </m.div>
      ) : null}

      {!isNarrowViewport && !holdSidebarForWelcomeIntro && !sidebarOpen ? (
        <SidebarHoverPeek
          enabled
          onPinSidebar={handlePinSidebar}
          renderContent={
            isProjectsRoute
              ? ({ onPinSidebar, onOverlayLockChange }) => (
                  <WorkspaceSidebarPanel
                    isPeek
                    onPinSidebar={onPinSidebar}
                    onOverlayLockChange={onOverlayLockChange}
                    onNavigateDone={() => useUiStore.getState().setSidebarPeekOpen(false)}
                  />
                )
              : isArtifactsRoute
                ? ({ onPinSidebar, onOverlayLockChange }) => (
                    <ArtifactsSidebarPanel
                      isPeek
                      onPinSidebar={onPinSidebar}
                      onOverlayLockChange={onOverlayLockChange}
                      onNavigateDone={() => useUiStore.getState().setSidebarPeekOpen(false)}
                    />
                  )
                : isAutomationsRoute
                  ? ({ onPinSidebar, onOverlayLockChange }) => (
                      <AutomationSidebarPanel
                        isPeek
                        onPinSidebar={onPinSidebar}
                        onOverlayLockChange={onOverlayLockChange}
                        onNavigateDone={() => useUiStore.getState().setSidebarPeekOpen(false)}
                      />
                    )
                  : isUsageRoute
                    ? ({ onPinSidebar, onOverlayLockChange }) => (
                        <UsageSidebarPanel
                          isPeek
                          onPinSidebar={onPinSidebar}
                          onOverlayLockChange={onOverlayLockChange}
                          onNavigateDone={() => useUiStore.getState().setSidebarPeekOpen(false)}
                        />
                      )
                    : isMarketRoute
                      ? ({ onPinSidebar, onOverlayLockChange }) => (
                          <MarketSidebarPanel
                            isPeek
                            onPinSidebar={onPinSidebar}
                            onOverlayLockChange={onOverlayLockChange}
                            onNavigateDone={() => useUiStore.getState().setSidebarPeekOpen(false)}
                          />
                        )
                      : undefined
          }
        />
      ) : null}

      {showFixedSidebarToggle ? (
        <m.button
          type="button"
          data-slot="workbench-sidebar-toggle"
          data-placement={hasMacTrafficLights ? 'after-traffic-lights' : 'activity-bar'}
          aria-label={sidebarToggleLabel}
          aria-expanded={sidebarOpen}
          title={`${sidebarToggleLabel} (⌘\\)`}
          initial={!animateStartupNavigationReveal ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={titleBarTransition}
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className={cn(
            'fixed z-[var(--z-side-float)] flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground [-webkit-app-region:no-drag]',
            isElectron ? 'top-[10px]' : 'top-[8px]',
            hasMacTrafficLights ? 'left-[92px]' : 'left-[10px]',
          )}
        >
          <SidebarToggleIcon className="size-4" strokeWidth={1.75} aria-hidden />
        </m.button>
      ) : null}

      {isNarrowViewport ? (
        <Drawer open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
          <DrawerContent side="left" showCloseButton={false} className="p-0">
            <DrawerTitle className="sr-only">{t('app.workbench.mobileDrawerTitle')}</DrawerTitle>
            {isProjectsRoute ? (
              <WorkspaceSidebarPanel
                inDrawer
                onCollapse={() => setMobileSidebarOpen(false)}
                onNavigateDone={() => setMobileSidebarOpen(false)}
              />
            ) : isArtifactsRoute ? (
              <ArtifactsSidebarPanel
                inDrawer
                onCollapse={() => setMobileSidebarOpen(false)}
                onNavigateDone={() => setMobileSidebarOpen(false)}
              />
            ) : isAutomationsRoute ? (
              <AutomationSidebarPanel
                inDrawer
                onCollapse={() => setMobileSidebarOpen(false)}
                onNavigateDone={() => setMobileSidebarOpen(false)}
              />
            ) : isUsageRoute ? (
              <UsageSidebarPanel
                inDrawer
                onCollapse={() => setMobileSidebarOpen(false)}
                onNavigateDone={() => setMobileSidebarOpen(false)}
              />
            ) : isMarketRoute ? (
              <MarketSidebarPanel
                inDrawer
                onCollapse={() => setMobileSidebarOpen(false)}
                onNavigateDone={() => setMobileSidebarOpen(false)}
              />
            ) : (
              <SidebarPanel
                inDrawer
                onCollapse={() => setMobileSidebarOpen(false)}
                onNavigateDone={() => setMobileSidebarOpen(false)}
              />
            )}
          </DrawerContent>
        </Drawer>
      ) : null}

      {/* 3. 右侧全高浮动双分栏与 Keep-Alive 容器（保持路由级常驻挂载以维系 panelX/prevMotionStateRef 与 Keep-Alive 宿主连续性，BUG 0207 · P1-Perf-4） */}
      <RightSideStack
        openingX={!isNarrowViewport ? rightEdgeX : undefined}
        visible={rightSideRouteVisible}
        hiddenForEntrance={holdRightSideUntilConversationSettled}
        deferred={holdRightSideUntilConversationSettled || deferRightSideContentForSwitch}
        viewportWidth={viewportWidth}
        isNarrowViewport={isNarrowViewport}
        isMobileViewport={isMobileViewport}
      />

      {/* 4. 工作台专属浮层（全局设置大卡片、L3 诊断弹窗、日志导出与 Toast 队列已统一常驻挂载于 AppRootLayout） */}
      <PluginFloatingPanelLayer />
      <WebTaskManagerFloatingPanel />
      <MagicSendGenieOverlay />
      <CommandPalette />
      <EditSessionModal />
      <GlobalMediaLightboxHost />
    </div>
    </ArchiveProvider>
  );
};
WorkbenchShell.displayName = 'WorkbenchShell';

// ==============================
// 私有视口读取与路径解析辅助
// ==============================

export { isWelcomeNodeRoute };

/** 判断当前路由是否允许展示并挂载右侧协作面板（放行活跃对话路由与首页欢迎路由，排除管理子页与归档查看态，`design/0102`）。 */
export function isRightSideRouteVisible(pathname: string, viewingHistory: boolean): boolean {
  const clean = (pathname || '').split(/[?#]/)[0] ?? '';
  return (
    (clean.includes('/sessions/') || isWelcomeNodeRoute(clean)) &&
    !viewingHistory &&
    !clean.endsWith('/workspace') &&
    !clean.endsWith('/settings') &&
    !clean.endsWith('/market') &&
    !clean.endsWith('/usage') &&
    !clean.endsWith('/projects') &&
    !clean.endsWith('/artifacts') &&
    !clean.endsWith('/automations') &&
    clean !== '/connect'
  );
}

const DEFAULT_VIEWPORT_WIDTH = 1440;     // SSR 或无 window 环境回退视口宽度（像素）
const NARROW_VIEWPORT_BREAKPOINT = 1024; // 左侧边栏切换 Drawer 模式的窄屏断点（像素）

function subscribeViewport(onResize: () => void): () => void {
  window.addEventListener('resize', onResize);
  return () => window.removeEventListener('resize', onResize);
}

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
