import React from 'react';
import { RouterProvider } from '@tanstack/react-router';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { Providers } from '@/app/Providers';
import { WorkbenchShell, WelcomeStage } from '@/app/layout';
import { createZephyrRouter } from '@/app/routes';
import { SessionChatPage } from '@/features/chat-timeline';
import { ConnectionPage } from '@/features/connection';
import { WorkspacePage } from '@/features/workspace-inspector';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';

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

const LazyPetOverlayView = createLazyRouteView(() =>
  import('@/features/pet/PetOverlayPage').then((mod) => ({ default: mod.PetOverlayPage })),
);

const appRouter = createZephyrRouter({
  ConnectView: ConnectionPage,
  WorkbenchLayout: WorkbenchShell,
  SessionEmptyView: WelcomeStage,
  SessionView: SessionChatPage,
  WorkspaceView: WorkspacePage,
  SettingsView: LazySettingsView,
  PetOverlayView: LazyPetOverlayView,
});

const AppRouterHost: React.FC = () => {
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);

  const initialHashRef = React.useRef<string>(
    typeof window !== 'undefined' ? window.location.hash : '',
  );
  const startupSyncDoneRef = React.useRef(false);

  React.useEffect(() => {
    if (startupSyncDoneRef.current) return;

    const initialHash = initialHashRef.current;
    if (initialHash.startsWith('#/connect') || initialHash.startsWith('#/overlay/pet')) {
      startupSyncDoneRef.current = true;
      return;
    }

    if (connectionStatus === 'connected' && activeNodeId) {
      startupSyncDoneRef.current = true;
      const currentPath = appRouter.state.location.pathname;
      if (currentPath === '/' || currentPath === '/connect') {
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
      }
    }
  }, [connectionStatus, activeNodeId, activeSessionId]);

  return <RouterProvider router={appRouter} />;
};

export const App: React.FC = () => (
  <ErrorBoundary>
    <TooltipProvider>
      <Providers>
        <AppRouterHost />
      </Providers>
    </TooltipProvider>
  </ErrorBoundary>
);

export default App;
