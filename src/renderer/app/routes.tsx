import React from 'react';
import {
  Outlet,
  createHashHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useWorkspaceStore, type InspectorTab } from '@/stores/workspace.store';

export type ConnectRouteMode = 'local' | 'remote' | 'hub';
export type NodeDrawerKind = 'harnesses' | 'config';
export type WorkspaceRouteTab = 'changes' | 'worktrees' | 'checkpoints';
export type SettingsRouteSection = 'harnesses' | 'models' | 'diagnostics';

export interface ConnectSearch {
  mode?: ConnectRouteMode;
}

export interface NodeLayoutSearch {
  terminal?: boolean;
  drawer?: NodeDrawerKind;
}

export interface WorkspaceSearch {
  tab?: WorkspaceRouteTab;
}

export interface SettingsSearch {
  section?: SettingsRouteSection;
}

export function validateConnectSearch(search: Record<string, unknown>): ConnectSearch {
  const mode = search.mode;
  if (mode === 'local' || mode === 'remote' || mode === 'hub') {
    return { mode };
  }
  return {};
}

export function validateNodeLayoutSearch(search: Record<string, unknown>): NodeLayoutSearch {
  const result: NodeLayoutSearch = {};
  if (typeof search.terminal === 'boolean') {
    result.terminal = search.terminal;
  } else if (search.terminal === 'true' || search.terminal === 'false') {
    result.terminal = search.terminal === 'true';
  }
  if (search.drawer === 'harnesses' || search.drawer === 'config') {
    result.drawer = search.drawer;
  }
  return result;
}

export function validateWorkspaceSearch(search: Record<string, unknown>): WorkspaceSearch {
  const tab = search.tab;
  if (tab === 'changes' || tab === 'worktrees' || tab === 'checkpoints') {
    return { tab };
  }
  return {};
}

export function validateSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  const section = search.section;
  if (section === 'harnesses' || section === 'models' || section === 'diagnostics') {
    return { section };
  }
  return {};
}

function mapWorkspaceRouteTabToInspector(tab: WorkspaceRouteTab): InspectorTab {
  return tab === 'changes' ? 'diff' : tab;
}

/**
 * Injectable view table so Wave 2/3 feature components (`WorkbenchShell`, `ConnectionPage`,
 * `ChatTimeline`, `InspectorPanel`, `SettingsPage`, `PetOverlayPage`) can plug directly into
 * the centralized Hash route tree without rewriting routing guards.
 */
export interface ZephyrRouteViews {
  RootLayout: React.ComponentType;
  ConnectView: React.ComponentType;
  WorkbenchLayout: React.ComponentType;
  SessionEmptyView: React.ComponentType;
  SessionView: React.ComponentType;
  WorkspaceView: React.ComponentType;
  SettingsView: React.ComponentType;
  PetOverlayView: React.ComponentType;
}

const DefaultRootLayout: React.FC = () => <Outlet />;

const DefaultWorkbenchLayout: React.FC = () => (
  <div data-zephyr-slot="workbench-shell">
    <Outlet />
  </div>
);

const createPlaceholderSlot = (slotName: string): React.FC => {
  const PlaceholderSlot: React.FC = () => <div data-zephyr-slot={slotName} />;
  PlaceholderSlot.displayName = `Slot(${slotName})`;
  return PlaceholderSlot;
};

export const DEFAULT_ROUTE_VIEWS: ZephyrRouteViews = {
  RootLayout: DefaultRootLayout,
  ConnectView: createPlaceholderSlot('connect'),
  WorkbenchLayout: DefaultWorkbenchLayout,
  SessionEmptyView: createPlaceholderSlot('session-empty'),
  SessionView: createPlaceholderSlot('session'),
  WorkspaceView: createPlaceholderSlot('workspace'),
  SettingsView: createPlaceholderSlot('settings'),
  PetOverlayView: createPlaceholderSlot('pet-overlay'),
};

export interface CreateZephyrRouterOptions {
  history?: RouterHistory;
}

/**
 * Builds the centralized Code-Based TanStack Router with `createHashHistory()`
 * and all 7 design/0005 §1 routes + capability & connection guards.
 */
export function createZephyrRouter(
  customViews?: Partial<ZephyrRouteViews>,
  options?: CreateZephyrRouterOptions,
) {
  const views: ZephyrRouteViews = {
    ...DEFAULT_ROUTE_VIEWS,
    ...customViews,
  };

  const rootRoute = createRootRoute({
    component: () => {
      const RootComponent = views.RootLayout;
      return <RootComponent />;
    },
  });

  // 1. `/` — Entry redirect: connected node -> `/nodes/$nodeId`, otherwise `/connect`
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    beforeLoad: () => {
      const { connection, activeNodeId } = useConnectionStore.getState();
      if (connection.status === 'connected' && activeNodeId) {
        throw redirect({
          to: '/nodes/$nodeId',
          params: { nodeId: activeNodeId },
          replace: true,
        });
      }
      throw redirect({
        to: '/connect',
        replace: true,
      });
    },
    component: () => null,
  });

  // 2. `/connect` — Connection wizard with runtime capability fallback (Web `local` -> `remote`)
  const connectRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/connect',
    validateSearch: validateConnectSearch,
    beforeLoad: ({ search }) => {
      const caps = getPlatformCapabilities();
      if (search.mode === 'local' && !caps.canProbeLocalDaemon && !caps.canSpawnSidecar) {
        throw redirect({
          to: '/connect',
          search: { mode: 'remote' },
          replace: true,
        });
      }
    },
    component: () => {
      const ConnectComponent = views.ConnectView;
      return <ConnectComponent />;
    },
  });

  // 3. `/nodes/$nodeId` — Persistent WorkbenchShell layout route (guards disconnected nodes)
  const nodeLayoutRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/nodes/$nodeId',
    validateSearch: validateNodeLayoutSearch,
    beforeLoad: ({ params, search }) => {
      const { connection, activeNodeId, nodes } = useConnectionStore.getState();
      const nodeConnected =
        connection.status === 'connected' &&
        (activeNodeId === params.nodeId ||
          nodes.some((n) => n.nodeId === params.nodeId && n.status === 'connected'));

      if (!nodeConnected) {
        throw redirect({
          to: '/connect',
          replace: true,
        });
      }

      if (typeof search.terminal === 'boolean') {
        useTerminalStore.getState().setDrawerOpen(search.terminal);
      }
    },
    component: () => {
      const WorkbenchComponent = views.WorkbenchLayout;
      return <WorkbenchComponent />;
    },
  });

  // Index child of `/nodes/$nodeId` — centered new-session welcome empty state
  const nodeIndexRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/',
    component: () => {
      const EmptyView = views.SessionEmptyView;
      return <EmptyView />;
    },
  });

  // 4. `/nodes/$nodeId/sessions/$sessionId` — Active conversation timeline + composer + approval
  const sessionRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/sessions/$sessionId',
    beforeLoad: ({ params }) => {
      const store = useSessionStore.getState();
      if (store.activeSessionId !== params.sessionId) {
        void store.selectSession(params.sessionId);
      }
    },
    component: () => {
      const SessionComponent = views.SessionView;
      return <SessionComponent />;
    },
  });

  // 5. `/nodes/$nodeId/workspace` — Workspace inspector (changes / worktrees / checkpoints)
  const workspaceRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/workspace',
    validateSearch: validateWorkspaceSearch,
    beforeLoad: ({ search }) => {
      const wsStore = useWorkspaceStore.getState();
      if (search.tab) {
        wsStore.setInspectorTab(mapWorkspaceRouteTabToInspector(search.tab));
      }
      const sess = useSessionStore.getState().view.session;
      const targetRoot =
        sess?.effectiveCwd || sess?.workspaceRoot || wsStore.workspaceRoot;
      if (targetRoot) {
        void wsStore.loadWorkspaceGit(targetRoot);
      }
    },
    component: () => {
      const WorkspaceComponent = views.WorkspaceView;
      return <WorkspaceComponent />;
    },
  });

  // 6. `/nodes/$nodeId/settings` — Harnesses matrix, redacted model summary & diagnostics
  const settingsRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/settings',
    validateSearch: validateSettingsSearch,
    component: () => {
      const SettingsComponent = views.SettingsView;
      return <SettingsComponent />;
    },
  });

  // 7. `/overlay/pet` — Standalone transparent pet window route (Electron-only)
  const petOverlayRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/overlay/pet',
    beforeLoad: () => {
      const caps = getPlatformCapabilities();
      if (!caps.canFloatPetWindow) {
        throw redirect({
          to: '/',
          replace: true,
        });
      }
    },
    component: () => {
      const PetOverlayComponent = views.PetOverlayView;
      return <PetOverlayComponent />;
    },
  });

  const routeTree = rootRoute.addChildren([
    indexRoute,
    connectRoute,
    nodeLayoutRoute.addChildren([
      nodeIndexRoute,
      sessionRoute,
      workspaceRoute,
      settingsRoute,
    ]),
    petOverlayRoute,
  ]);

  const history =
    options?.history ??
    (typeof window !== 'undefined'
      ? createHashHistory()
      : createMemoryHistory({ initialEntries: ['/'] }));

  const origin =
    typeof window !== 'undefined' && window.origin && window.origin !== 'null'
      ? window.origin
      : 'http://localhost';

  return createRouter({
    routeTree,
    history,
    origin,
    isServer: false,
    defaultPreload: false,
  });
}

export type ZephyrRouter = ReturnType<typeof createZephyrRouter>;

export const router: ZephyrRouter = createZephyrRouter();

declare module '@tanstack/react-router' {
  interface Register {
    router: ZephyrRouter;
  }
}
