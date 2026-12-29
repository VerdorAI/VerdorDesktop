/**
 * `[Renderer]` 渲染进程根应用装配组件，串联错误边界、全局运行时协调器与懒加载 Hash 路由器。
 */

import React from 'react';
import { I18nextProvider } from 'react-i18next';
import { Outlet, RouterProvider, useLocation } from '@tanstack/react-router';
import { rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { QuitGuardHud } from '@/components/common/QuitGuardHud';
import { ToastViewport } from '@/components/common/ToastViewport';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { NotificationsCoordinator } from '@/app/NotificationsCoordinator';
import { Providers } from '@/app/Providers';
import { UpdateToastCoordinator } from '@/app/UpdateToastCoordinator';
import { RootAmbientCanvasProvider, WorkbenchShell, WelcomeStage } from '@/app/layout';
import {
  createVerdorRouter,
  validateArtifactsSearch,
  validateAutomationsSearch,
  validateProjectsSearch,
  validateUsageSearch,
} from '@/app/routes';
import { SessionChatPage } from '@/features/chat-timeline';
import { ConnectionPage, DeepLinkCoordinator } from '@/features/connection';
import { DiagnosticsModal } from '@/features/harness-config';
import { ExportLogsDialog, SettingsModal } from '@/features/settings';
import { ActivityBar } from '@/features/sidebar';
import { WorkspacePage } from '@/features/workspace-inspector';
import {
  clearLaunchEmblemSnapshot,
  deferNavigationUntilSplashExit,
} from '@/lib/launchHandoff';
import {
  hasAnyLiveDeviceInStore,
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useOpenProjectsHub } from '@/features/projects';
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
  <I18nextProvider i18n={rendererI18n}>
    <ErrorBoundary>
      <TooltipProvider>
        <Providers>
          <RootAmbientCanvasProvider>
            <AppRouterHost />
          </RootAmbientCanvasProvider>
          <DeepLinkCoordinator router={appRouter} />
          <NotificationsCoordinator router={appRouter} />
          <QuitGuardHud />
        </Providers>
      </TooltipProvider>
    </ErrorBoundary>
  </I18nextProvider>
);

export default App;

// ==============================
// 私有路由懒加载与启动导航宿主
// ==============================

// 懒加载路由分片下载期间展示的无障碍状态提示占位。
function RouteSuspenseFallback() {
  const { t } = useAppTranslation('nav');
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex h-full min-h-[200px] w-full items-center justify-center bg-background text-[13px] text-muted-foreground"
    >
      {t('app.routeLoading')}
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

const LazyArtifactsView = createLazyRouteView(() =>
  import('@/features/artifacts').then((mod) => ({ default: mod.ArtifactsCanvas })),
);

const SessionRouteView: React.FC = () => {
  const openProjectsHub = useOpenProjectsHub();
  const handleOpenProjectSettings = React.useCallback(() => {
    openProjectsHub({ view: 'library' });
  }, [openProjectsHub]);
  return (
    <SessionChatPage
      composerProps={{
        onOpenProjectSettings: handleOpenProjectSettings,
      }}
    />
  );
};

/**
 * 顶层路由根布局：在非透明浮窗（排除 `/overlay/*`）路由下单一常驻挂载 {@link SettingsModal}、
 * {@link DiagnosticsModal}、{@link ExportLogsDialog} 与 {@link ToastViewport}；
 * 进入 `/nodes/*` 时原地注入工作台 `activityBar` 而不卸载重挂，确保 `#/connect` 切至 `/nodes/*`
 * 期间绝不丢失未保存的网络代理草稿（`design/0089 §1`）。
 */
export const AppRootLayout: React.FC = () => {
  const location = useLocation();
  const isOverlayRoute =
    location.pathname === '/overlay' || location.pathname.startsWith('/overlay/');
  const isWorkbenchRoute = location.pathname.startsWith('/nodes/');
  return (
    <>
      <Outlet />
      {!isOverlayRoute ? (
        <>
          <SettingsModal activityBar={isWorkbenchRoute ? <ActivityBar settings /> : undefined} />
          <DiagnosticsModal />
          <ExportLogsDialog />
          <UpdateToastCoordinator />
          <ToastViewport
            hasActivityBar={isWorkbenchRoute}
            isConnectRoute={location.pathname === '/connect'}
          />
        </>
      ) : null}
    </>
  );
};

const appRouter = createVerdorRouter({
  RootLayout: AppRootLayout,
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
  ArtifactsView: LazyArtifactsView,
});

// 挂载集中式路由器，并在应用首屏连接态水合完成后执行一次性的默认入口自动导航。
const AppRouterHost: React.FC = () => {
  const hasAnyLiveDevice = useConnectionStore((s) => hasAnyLiveDeviceInStore(s));
  const preferredConcreteNodeId = useConnectionStore((s) => resolvePreferredTargetNodeId(s));
  const viewScope = useConnectionStore((s) => s.viewScope);
  const devicesCount = useConnectionStore((s) => s.devices.length);
  const suppressStartupRedirect = useConnectionStore((s) => s.suppressStartupRedirect);
  const bundledDaemonSync = useConnectionStore((s) => s.bundledDaemonSync);
  const bundledSyncDismissedBusy = useConnectionStore((s) => s.bundledSyncDismissedBusy);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activeSessionNodeId = useSessionStore((s) => s.activeSessionKey?.nodeId ?? null);

  const initialHashRef = React.useRef<string>(
    typeof window !== 'undefined' ? window.location.hash : '',
  );
  const startupSyncDoneRef = React.useRef(false);

  const isBundledSyncBlocking =
    bundledDaemonSync?.syncStatus === 'syncing' ||
    (bundledDaemonSync?.syncStatus === 'blocked_busy' && !bundledSyncDismissedBusy);

  // 若冷启动阶段经过启卷屏（水合预判、自动连接或随包服务同步更新），在首跳进入工作台时保留一次性 Act II 一镜到底编排标志。
  const startupAutoConnecting = useConnectionStore((s) => s.startupAutoConnecting);
  const startupHydrating = useConnectionStore((s) => s.startupHydrating);
  const startupSplashHint = useConnectionStore((s) => s.startupSplashHint);
  React.useEffect(() => {
    if (
      startupAutoConnecting ||
      isBundledSyncBlocking ||
      (startupHydrating && startupSplashHint)
    ) {
      useUiStore.getState().markStartupIntroPending();
    }
  }, [isBundledSyncBlocking, startupAutoConnecting, startupHydrating, startupSplashHint]);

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

    if (hasAnyLiveDevice && preferredConcreteNodeId) {
      const resolveMultiScopeNodeParam = (hashNodeSegment?: string): string => {
        if (hashNodeSegment === 'all') return 'all';
        return preferredConcreteNodeId;
      };

      const executeStartupNavigation = () => {
        startupSyncDoneRef.current = true;
        const marketMatch = /^#\/nodes\/([^/?]+)\/market(?:\?([^#]*))?/.exec(initialHash);
        if (marketMatch) {
          clearLaunchEmblemSnapshot();
          const searchParams = new URLSearchParams(marketMatch[2] ?? '');
          const view = searchParams.get('view') ?? undefined;
          const tab = searchParams.get('tab') ?? undefined;
          const section = searchParams.get('section') ?? undefined;
          const item = searchParams.get('item') ?? undefined;
          void appRouter.navigate({
            to: '/nodes/$nodeId/market',
            params: { nodeId: preferredConcreteNodeId },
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

        const usageMatch = /^#\/nodes\/([^/?]+)\/usage(?:\?([^#]*))?/.exec(initialHash);
        if (usageMatch) {
          clearLaunchEmblemSnapshot();
          const searchParams = new URLSearchParams(usageMatch[2] ?? '');
          const search = validateUsageSearch({
            range: searchParams.get('range') ?? undefined,
            provider: searchParams.get('provider') ?? undefined,
          });
          void appRouter.navigate({
            to: '/nodes/$nodeId/usage',
            params: { nodeId: resolveMultiScopeNodeParam(usageMatch[1]) },
            search,
            replace: true,
          });
          return;
        }

        const projectsMatch = /^#\/nodes\/([^/?]+)\/projects(?:\?([^#]*))?/.exec(initialHash);
        if (projectsMatch) {
          clearLaunchEmblemSnapshot();
          const searchParams = new URLSearchParams(projectsMatch[2] ?? '');
          const search = validateProjectsSearch({
            ws: searchParams.get('ws') ?? undefined,
            repo: searchParams.get('repo') ?? undefined,
            tab: searchParams.get('tab') ?? undefined,
            mode: searchParams.get('mode') ?? undefined,
            session: searchParams.get('session') ?? undefined,
          });
          void appRouter.navigate({
            to: '/nodes/$nodeId/projects',
            params: { nodeId: resolveMultiScopeNodeParam(projectsMatch[1]) },
            search,
            replace: true,
          });
          return;
        }

        const automationsMatch = /^#\/nodes\/([^/?]+)\/automations(?:\?([^#]*))?/.exec(initialHash);
        if (automationsMatch) {
          clearLaunchEmblemSnapshot();
          const searchParams = new URLSearchParams(automationsMatch[2] ?? '');
          const search = validateAutomationsSearch({
            schedule: searchParams.get('schedule') ?? undefined,
            tab: searchParams.get('tab') ?? undefined,
            create: searchParams.get('create') ?? undefined,
          });
          void appRouter.navigate({
            to: '/nodes/$nodeId/automations',
            params: { nodeId: resolveMultiScopeNodeParam(automationsMatch[1]) },
            search,
            replace: true,
          });
          return;
        }

        const artifactsMatch = /^#\/nodes\/([^/?]+)\/artifacts(?:\?([^#]*))?/.exec(initialHash);
        if (artifactsMatch) {
          clearLaunchEmblemSnapshot();
          const searchParams = new URLSearchParams(artifactsMatch[2] ?? '');
          const search = validateArtifactsSearch({
            artifact: searchParams.get('artifact') ?? undefined,
            version: searchParams.get('version') ?? undefined,
            view: searchParams.get('view') ?? undefined,
            type: searchParams.get('type') ?? undefined,
          });
          void appRouter.navigate({
            to: '/nodes/$nodeId/artifacts',
            params: { nodeId: resolveMultiScopeNodeParam(artifactsMatch[1]) },
            search,
            replace: true,
          });
          return;
        }

        const settingsMatch = /^#\/nodes\/([^/?]+)\/settings(?:\?([^#]*))?/.exec(initialHash);
        if (settingsMatch) {
          clearLaunchEmblemSnapshot();
          const searchParams = new URLSearchParams(settingsMatch[2] ?? '');
          const sectionParam = searchParams.get('section') ?? undefined;
          const validSections = new Set([
            'appearance',
            'typography',
            'fonts',
            'shortcuts',
            'notifications',
            'projects',
            'conversations',
            'browser',
            'computer',
            'proxy',
            'agents',
            'advanced',
            'marketplace',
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
            params: { nodeId: preferredConcreteNodeId },
            search: sectionParam && validSections.has(sectionParam)
              ? { section: sectionParam as never }
              : {},
            replace: true,
          });
          return;
        }

        const allRootMatch = /^#\/nodes\/all\/?(?:\?|$)/.exec(initialHash);
        if (allRootMatch) {
          void appRouter.navigate({
            to: '/nodes/$nodeId',
            params: { nodeId: 'all' },
            replace: true,
          });
          return;
        }

        const currentPath = appRouter.state.location.pathname;
        if (currentPath === '/' || currentPath === '/connect') {
          if (activeSessionId) {
            clearLaunchEmblemSnapshot();
            void appRouter.navigate({
              to: '/nodes/$nodeId/sessions/$sessionId',
              params: {
                nodeId: activeSessionNodeId || preferredConcreteNodeId,
                sessionId: activeSessionId,
              },
              replace: true,
            });
          } else {
            const defaultNodeParam =
              devicesCount > 0 && viewScope === 'all' ? 'all' : preferredConcreteNodeId;
            void appRouter.navigate({
              to: '/nodes/$nodeId',
              params: { nodeId: defaultNodeParam },
              replace: true,
            });
          }
        }
      };

      // 若启卷冷启动屏当前正处于活跃态，由单一启卷状态机完成满轨礼仪与柔和退场并捕获品牌印记坐标后
      // 在同一同步批次回调执行首跳，杜绝双定时器竞态或秒连硬切。
      const cancelDeferred = deferNavigationUntilSplashExit(executeStartupNavigation);
      if (cancelDeferred) {
        return cancelDeferred;
      }

      executeStartupNavigation();
    }
  }, [
    hasAnyLiveDevice,
    preferredConcreteNodeId,
    viewScope,
    devicesCount,
    activeSessionId,
    activeSessionNodeId,
    suppressStartupRedirect,
    isBundledSyncBlocking,
  ]);

  return <RouterProvider router={appRouter} />;
};
