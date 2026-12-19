/**
 * `[Renderer]` 渲染进程根应用装配组件，串联错误边界、全局运行时协调器与懒加载 Hash 路由器。
 */

import React from 'react';
import { LayoutGroup } from 'motion/react';
import { RouterProvider } from '@tanstack/react-router';
import { QuitGuardHud } from '@/components/common/QuitGuardHud';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { NotificationsCoordinator } from '@/app/NotificationsCoordinator';
import { Providers } from '@/app/Providers';
import { WorkbenchShell, WelcomeStage } from '@/app/layout';
import { createVerdorRouter, validateProjectsSearch } from '@/app/routes';
import { SessionChatPage } from '@/features/chat-timeline';
import { ConnectionPage, DeepLinkCoordinator } from '@/features/connection';
import { WorkspacePage } from '@/features/workspace-inspector';
import {
  CHOREO_SPLASH_EXIT_FADE_MS,
  CHOREO_SPLASH_SETTLE_HOLD_MS,
  CHOREO_SPLASH_SETTLE_HOLD_REDUCED_MS,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出根应用组件
// ==============================

/**
 * `[Renderer]` 幽篁桌面端与 Web 端渲染进程根应用入口组件。
 *
 * @remarks
 * 自顶向下按固定层级包裹 {@link ErrorBoundary}、{@link TooltipProvider}、{@link Providers}
 * 与路由器宿主，无需调用方在外层额外提供其他 React Context。启动完成后若浏览器初始 Hash
 * 并非显式深链向导（`#/connect` 或 `#/overlay/pet`），且宿主已恢复连接状态，将自动执行一次
 * 首跳同步跳转至对应节点工作台或活跃会话。
 */
export const App: React.FC = () => (
  <ErrorBoundary>
    <TooltipProvider>
      <Providers>
        <LayoutGroup id="verdor-app-launch">
          <NotificationsCoordinator />
          <AppRouterHost />
        </LayoutGroup>
        <DeepLinkCoordinator router={appRouter} />
        <QuitGuardHud />
      </Providers>
    </TooltipProvider>
  </ErrorBoundary>
);

export default App;

// ==============================
// 私有路由懒加载与启动导航宿主
// ==============================

// 懒加载路由分片下载期间展示的无障碍状态提示占位。
function RouteSuspenseFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex h-full min-h-[200px] w-full items-center justify-center bg-background text-[13px] text-muted-foreground"
    >
      正在载入视图…
    </div>
  );
}

// 构造带 Suspense 兜底的 React.lazy 路由视图包装组件，减小首屏核心包体积。
function createLazyRouteView(
  loader: () => Promise<{ default: React.ComponentType }>,
): React.FC {
  const LazyComponent = React.lazy(loader);
  const LazyRouteView: React.FC = () => (
    <React.Suspense fallback={<RouteSuspenseFallback />}>
      <LazyComponent />
    </React.Suspense>
  );
  return LazyRouteView;
}

const LazySettingsView = createLazyRouteView(() =>
  import('@/features/harness-config').then((mod) => ({ default: mod.SettingsPage })),
);

const LazyMarketView = createLazyRouteView(() =>
  import('@/features/market').then((mod) => ({ default: mod.MarketCanvas })),
);

const LazyUsageView = createLazyRouteView(() =>
  import('@/features/usage').then((mod) => ({ default: mod.UsageCanvas })),
);

const LazyProjectsView = createLazyRouteView(() =>
  import('@/features/projects').then((mod) => ({ default: mod.ProjectsCanvas })),
);

const LazyAutomationsView = createLazyRouteView(() =>
  import('@/features/automation').then((mod) => ({ default: mod.AutomationCanvas })),
);

const SessionRouteView: React.FC = () => {
  const handleOpenProjectSettings = React.useCallback(() => {
    useUiStore.getState().openSettingsModal('projects');
  }, []);
  return (
    <SessionChatPage
      composerProps={{
        onOpenProjectSettings: handleOpenProjectSettings,
      }}
    />
  );
};

const appRouter = createVerdorRouter({
  ConnectView: ConnectionPage,
  WorkbenchLayout: WorkbenchShell,
  SessionEmptyView: WelcomeStage,
  SessionView: SessionRouteView,
  WorkspaceView: WorkspacePage,
  SettingsView: LazySettingsView,
  MarketView: LazyMarketView,
  UsageView: LazyUsageView,
  ProjectsView: LazyProjectsView,
  AutomationsView: LazyAutomationsView,
});

// 挂载集中式路由器，并在应用首屏连接态水合完成后执行一次性的默认入口自动导航。
const AppRouterHost: React.FC = () => {
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const suppressStartupRedirect = useConnectionStore((s) => s.suppressStartupRedirect);
  const bundledDaemonSync = useConnectionStore((s) => s.bundledDaemonSync);
  const bundledSyncDismissedBusy = useConnectionStore((s) => s.bundledSyncDismissedBusy);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);

  const initialHashRef = React.useRef<string>(
    typeof window !== 'undefined' ? window.location.hash : '',
  );
  const startupSyncDoneRef = React.useRef(false);
  const sawStartupSplashRef = React.useRef(false);

  const isBundledSyncBlocking =
    bundledDaemonSync?.syncStatus === 'syncing' ||
    (bundledDaemonSync?.syncStatus === 'blocked_busy' && !bundledSyncDismissedBusy);

  // 若冷启动阶段发生过自动连接或随包服务同步更新，则在首跳进入工作台时保留一次性 Act II 三拍入场编排标志。
  const startupAutoConnecting = useConnectionStore((s) => s.startupAutoConnecting);
  React.useEffect(() => {
    if (startupAutoConnecting || isBundledSyncBlocking) {
      sawStartupSplashRef.current = true;
      useUiStore.getState().markStartupIntroPending();
    }
  }, [isBundledSyncBlocking, startupAutoConnecting]);

  React.useEffect(() => {
    if (startupSyncDoneRef.current) return;

    if (suppressStartupRedirect) {
      startupSyncDoneRef.current = true;
      return;
    }

    const initialHash = initialHashRef.current;
    if (initialHash.startsWith('#/connect')) {
      startupSyncDoneRef.current = true;
      return;
    }

    // 随包内置本机服务正在更新或等待忙碌确认时，严格停留在启动加载屏，禁止提前进入工作台。
    if (isBundledSyncBlocking) {
      return;
    }

    if (connectionStatus === 'connected' && activeNodeId) {
      startupSyncDoneRef.current = true;
      const marketMatch = /^#\/nodes\/[^/?]+\/market(?:\?([^#]*))?/.exec(initialHash);
      if (marketMatch) {
        const searchParams = new URLSearchParams(marketMatch[1] ?? '');
        const view = searchParams.get('view') ?? undefined;
        const tab = searchParams.get('tab') ?? undefined;
        const section = searchParams.get('section') ?? undefined;
        const item = searchParams.get('item') ?? undefined;
        void appRouter.navigate({
          to: '/nodes/$nodeId/market',
          params: { nodeId: activeNodeId },
          search: {
            ...(view === 'discover' || view === 'installed' || view === 'sources' ? { view } : {}),
            ...(tab === 'plugins' || tab === 'mcp' || tab === 'skills' ? { tab } : {}),
            ...(section === 'plugins' || section === 'mcp_skills' ? { section } : {}),
            ...(item ? { item } : {}),
          },
          replace: true,
        });
        return;
      }

      const usageMatch = /^#\/nodes\/[^/?]+\/usage(?:\?([^#]*))?/.exec(initialHash);
      if (usageMatch) {
        const searchParams = new URLSearchParams(usageMatch[1] ?? '');
        const range = searchParams.get('range') ?? undefined;
        const provider = searchParams.get('provider')?.trim() ?? undefined;
        void appRouter.navigate({
          to: '/nodes/$nodeId/usage',
          params: { nodeId: activeNodeId },
          search: {
            ...(range === '7d' || range === '30d' || range === 'all' ? { range } : {}),
            ...(provider && provider.length <= 128 ? { provider } : {}),
          },
          replace: true,
        });
        return;
      }

      const projectsMatch = /^#\/nodes\/[^/?]+\/projects(?:\?([^#]*))?/.exec(initialHash);
      if (projectsMatch) {
        const searchParams = new URLSearchParams(projectsMatch[1] ?? '');
        const search = validateProjectsSearch({
          ws: searchParams.get('ws') ?? undefined,
          repo: searchParams.get('repo') ?? undefined,
          tab: searchParams.get('tab') ?? undefined,
          mode: searchParams.get('mode') ?? undefined,
          session: searchParams.get('session') ?? undefined,
        });
        void appRouter.navigate({
          to: '/nodes/$nodeId/projects',
          params: { nodeId: activeNodeId },
          search,
          replace: true,
        });
        return;
      }

      const settingsMatch = /^#\/nodes\/[^/?]+\/settings(?:\?([^#]*))?/.exec(initialHash);
      if (settingsMatch) {
        const searchParams = new URLSearchParams(settingsMatch[1] ?? '');
        const sectionParam = searchParams.get('section') ?? undefined;
        const validSections = new Set([
          'appearance',
          'typography',
          'fonts',
          'shortcuts',
          'projects',
          'conversations',
          'browser',
          'computer',
          'agents',
          'advanced',
          'harnesses',
          'models',
          'instructions',
          'extensions',
          'devices',
          'about',
          'diagnostics',
        ]);
        void appRouter.navigate({
          to: '/nodes/$nodeId/settings',
          params: { nodeId: activeNodeId },
          search: sectionParam && validSections.has(sectionParam)
            ? { section: sectionParam as never }
            : {},
          replace: true,
        });
        return;
      }

      const currentPath = appRouter.state.location.pathname;
      if (currentPath === '/' || currentPath === '/connect') {
        const navigateToEntry = () => {
          startupSyncDoneRef.current = true;
          if (activeSessionId) {
            void appRouter.navigate({
              to: '/nodes/$nodeId/sessions/$sessionId',
              params: { nodeId: activeNodeId, sessionId: activeSessionId },
              replace: true,
            });
          } else {
            void appRouter.navigate({
              to: '/nodes/$nodeId',
              params: { nodeId: activeNodeId },
              replace: true,
            });
          }
        };

        // 经过启卷冷启动屏且将进入欢迎舞台时，保留 160ms 满轨确认礼仪 + 150ms 文案/光环柔和上隐，
        // 使 LaunchSplash 与 WelcomeStage 在同一 React 批次无缝交接纯净的 layoutId="verdor-launch-emblem"。
        if (sawStartupSplashRef.current && !activeSessionId) {
          const uiState = useUiStore.getState();
          const effectiveMotion = resolveEffectiveMotionMode(
            uiState.resolvedMotionMode,
            uiState.isWindowVisible,
          );
          const handoffDelayMs =
            effectiveMotion === 'off'
              ? 0
              : effectiveMotion === 'reduced'
                ? CHOREO_SPLASH_SETTLE_HOLD_REDUCED_MS
                : CHOREO_SPLASH_SETTLE_HOLD_MS + CHOREO_SPLASH_EXIT_FADE_MS;
          if (handoffDelayMs > 0) {
            // 延后置位 startupSyncDoneRef，防止等待窗口内依赖变更触发 cleanup 吞掉首跳导航
            startupSyncDoneRef.current = false;
            const timer = window.setTimeout(navigateToEntry, handoffDelayMs);
            return () => window.clearTimeout(timer);
          }
        }
        navigateToEntry();
      }
    }
  }, [connectionStatus, activeNodeId, activeSessionId, suppressStartupRedirect, isBundledSyncBlocking]);

  return <RouterProvider router={appRouter} />;
};
