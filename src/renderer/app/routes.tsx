/**
 * `[Renderer]` 基于代码声明的集中式 TanStack Hash 路由树、参数校验与跨运行时连接守卫。
 */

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

// ==============================
// 导出路由参数类型与 Search 校验器
// ==============================

/** `/connect` 路由允许的连接引导页签模式。 */
export type ConnectRouteMode = 'local' | 'remote' | 'hub';

/** `/hub` 账号中心路由允许的默认分区标识。 */
export type HubRouteSection = 'devices' | 'tokens' | 'security';

/** `/hub` 路由的 URL Search 参数结构。 */
export interface HubSearch {
  /** 指定进入 `/hub` 后默认定位的管理分区页签。 */
  section?: HubRouteSection;
}

/** 节点布局路由通过 Search 参数打开的辅助抽屉类型。 */
export type NodeDrawerKind = 'harnesses' | 'config';

/** 全屏工作区检查器路由的子视图页签标识。 */
export type WorkspaceRouteTab = 'changes' | 'worktrees' | 'checkpoints';

/** 设置路由的子分区标识（覆盖全局设置大卡片七大分类，并向后兼容 `models` 与 `diagnostics` 深链）。 */
export type SettingsRouteSection =
  | 'appearance'
  | 'fonts'
  | 'projects'
  | 'harnesses'
  | 'models'
  | 'extensions'
  | 'devices'
  | 'about'
  | 'diagnostics';

/** `/connect` 路由的 URL Search 参数结构。 */
export interface ConnectSearch {
  /** 指定连接引导向导默认定位的模式页签。 */
  mode?: ConnectRouteMode;
}

/** `/nodes/$nodeId` 布局路由的 URL Search 参数结构。 */
export interface NodeLayoutSearch {
  /** 是否在路由进入时强制同步底部/右侧终端抽屉开关态。 */
  terminal?: boolean;
  /** 可选需要唤起的节点全局辅助抽屉类型。 */
  drawer?: NodeDrawerKind;
}

/** `/nodes/$nodeId/workspace` 路由的 URL Search 参数结构。 */
export interface WorkspaceSearch {
  /** 工作区检查器默认切换的页签视图。 */
  tab?: WorkspaceRouteTab;
}

/** `/nodes/$nodeId/settings` 路由的 URL Search 参数结构。 */
export interface SettingsSearch {
  /** 设置页默认定位的配置章节。 */
  section?: SettingsRouteSection;
}

/**
 * 校验并清洗 `/connect` 路由的原始 URL Search 参数，非法取值将被静默剔除。
 */
export function validateConnectSearch(search: Record<string, unknown>): ConnectSearch {
  const mode = search.mode;
  if (mode === 'local' || mode === 'remote' || mode === 'hub') {
    return { mode };
  }
  return {};
}

/**
 * 校验并清洗 `/hub` 路由的原始 URL Search 参数，非法取值将被静默剔除。
 */
export function validateHubSearch(search: Record<string, unknown>): HubSearch {
  const section = search.section;
  if (section === 'devices' || section === 'tokens' || section === 'security') {
    return { section };
  }
  return {};
}

/**
 * 校验并归一化 `/nodes/$nodeId` 布局路由的 URL Search 参数（兼容布尔值与 `'true'`/`'false'` 字符串）。
 */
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

/**
 * 校验并清洗 `/nodes/$nodeId/workspace` 路由的原始 Search 参数。
 */
export function validateWorkspaceSearch(search: Record<string, unknown>): WorkspaceSearch {
  const tab = search.tab;
  if (tab === 'changes' || tab === 'worktrees' || tab === 'checkpoints') {
    return { tab };
  }
  return {};
}

const VALID_SETTINGS_ROUTE_SECTIONS: ReadonlySet<string> = new Set<SettingsRouteSection>([
  'appearance',
  'fonts',
  'projects',
  'harnesses',
  'models',
  'extensions',
  'devices',
  'about',
  'diagnostics',
]);

/**
 * 校验并清洗 `/nodes/$nodeId/settings` 路由的原始 Search 参数。
 */
export function validateSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  const section = search.section;
  if (typeof section === 'string' && VALID_SETTINGS_ROUTE_SECTIONS.has(section)) {
    return { section: section as SettingsRouteSection };
  }
  return {};
}

// ==============================
// 导出视图注入契约与路由器工厂
// ==============================

/**
 * 可注入的路由槽位视图映射表。
 *
 * @remarks
 * 允许业务壳层与功能页（如 `WorkbenchShell`、`ConnectionPage`、`SessionChatPage`、
 * `InspectorPanel`、`SettingsPage`、`PetOverlayPage`）以依赖反转方式接入集中式 Hash 路由树，
 * 同时让单元测试能基于占位槽位直接验证守卫行为而不强依赖全部 UI 渲染。
 */
export interface VerdorRouteViews {
  /** 根布局容器，需包含 `<Outlet />`。 */
  RootLayout: React.ComponentType;
  /** `/connect` 节点连接向导视图。 */
  ConnectView: React.ComponentType;
  /** `/hub` VerdorHub 账号中心、二次验证与设备管理视图。 */
  HubView: React.ComponentType<{ readonly initialSection?: HubRouteSection }>;
  /** `/nodes/$nodeId` 主工作台布局壳层，需包含 `<Outlet />`。 */
  WorkbenchLayout: React.ComponentType;
  /** `/nodes/$nodeId` 无选中会话时的居中欢迎空态视图。 */
  SessionEmptyView: React.ComponentType;
  /** `/nodes/$nodeId/sessions/$sessionId` 对话时间线视图。 */
  SessionView: React.ComponentType;
  /** `/nodes/$nodeId/workspace` 全屏工作区检查器视图。 */
  WorkspaceView: React.ComponentType;
  /** `/nodes/$nodeId/settings` 设置、Harness 矩阵与脱敏诊断视图。 */
  SettingsView: React.ComponentType;
  /** `/overlay/pet` 独立透明桌宠悬浮窗视图（仅 Electron 可访问）。 */
  PetOverlayView: React.ComponentType;
}

/**
 * 默认路由视图槽位映射（`/hub` 默认采用懒加载真实视图，其余供测试覆写）。
 */
export const DEFAULT_ROUTE_VIEWS: VerdorRouteViews = {
  RootLayout: DefaultRootLayout,
  ConnectView: createPlaceholderSlot('connect'),
  HubView: DefaultLazyHubView,
  WorkbenchLayout: DefaultWorkbenchLayout,
  SessionEmptyView: createPlaceholderSlot('session-empty'),
  SessionView: createPlaceholderSlot('session'),
  WorkspaceView: createPlaceholderSlot('workspace'),
  SettingsView: createPlaceholderSlot('settings'),
  PetOverlayView: createPlaceholderSlot('pet-overlay'),
};

/**
 * {@link createVerdorRouter} 的可选路由器构造配置。
 */
export interface CreateVerdorRouterOptions {
  /** 自定义历史记录实例；测试环境通常传入 `createMemoryHistory`，未提供时浏览器使用 HashHistory。 */
  history?: RouterHistory;
}

/**
 * 构建集中式 TanStack Router 实例，装配 `design/0005 §1` 全部 7 条路由与守卫契约。
 *
 * @remarks
 * 路由拓扑与核心守卫包括：
 * 1. `/`：根据连接状态自动重定向至 `/nodes/$nodeId` 或 `/connect`；
 * 2. `/connect`：纯 Web 运行时下若请求 `?mode=local` 且无本机探测/边车能力，自动回退重定向至 `?mode=remote`；
 * 3. `/nodes/$nodeId`：校验目标节点处于 `'connected'` 状态（未连接则回退 `/connect`），并同步 `terminal` Search 态；
 * 4. `/nodes/$nodeId/`：渲染新建对话欢迎舞台空态；
 * 5. `/nodes/$nodeId/sessions/$sessionId`：若目标会话非当前活跃会话，自动触发 `selectSession`；
 * 6. `/nodes/$nodeId/workspace`：同步工作区检查器页签并异步拉取当前工作区 Git 与 Worktree 状态；
 * 7. `/nodes/$nodeId/settings`：渲染设置与诊断页；
 * 8. `/overlay/pet`：受 `canFloatPetWindow` 能力保护，纯 Web 运行时直接重定向回 `/`（进而落入 `/connect`）。
 *
 * @param customViews - 按需覆盖默认占位槽位的真实组件视图映射
 * @param options - 路由器构造选项（如自定义历史实现）
 * @returns 已注册完整路由树的 TanStack Router 实例
 */
export function createVerdorRouter(
  customViews?: Partial<VerdorRouteViews>,
  options?: CreateVerdorRouterOptions,
) {
  const views: VerdorRouteViews = {
    ...DEFAULT_ROUTE_VIEWS,
    ...customViews,
  };

  const rootRoute = createRootRoute({
    component: () => {
      const RootComponent = views.RootLayout;
      return <RootComponent />;
    },
  });

  // 1. `/` — 入口重定向：已连接节点进入 `/nodes/$nodeId`，纯 Web 未连节点默认落地 `/hub`，桌面端回退 `/connect`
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
      const caps = getPlatformCapabilities();
      if (caps.runtime === 'web') {
        throw redirect({
          to: '/hub',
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

  // 2. `/hub` — 统一 VerdorHub 账号中心、强制二次验证、设备目录与令牌管理视图
  const hubRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/hub',
    validateSearch: validateHubSearch,
    component: function HubRouteComponent() {
      const search = hubRoute.useSearch();
      const HubComponent = views.HubView;
      return <HubComponent initialSection={search.section} />;
    },
  });

  // 3. `/connect` — 节点连接向导（纯 Web 运行时将 local 能力探测重定向至 remote）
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

  // 3. `/nodes/$nodeId` — 持久工作台壳层布局路由（拦截未连接节点的非法访问）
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

  // `/nodes/$nodeId/` 默认子路由 — 居中新对话欢迎舞台空态
  const nodeIndexRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/',
    component: () => {
      const EmptyView = views.SessionEmptyView;
      return <EmptyView />;
    },
  });

  // 4. `/nodes/$nodeId/sessions/$sessionId` — 活跃对话时间线、输入区与审批交互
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

  // 5. `/nodes/$nodeId/workspace` — 全屏工作区检查器（变更 / Worktree / 检查点）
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

  // 6. `/nodes/$nodeId/settings` — 执行引擎矩阵、脱敏模型配置摘要与诊断视图
  const settingsRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/settings',
    validateSearch: validateSettingsSearch,
    component: () => {
      const SettingsComponent = views.SettingsView;
      return <SettingsComponent />;
    },
  });

  // 8. `/overlay/pet` — 独立透明桌面桌宠悬浮窗路由（仅 Electron 环境可用）
  const petOverlayRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/overlay/pet',
    beforeLoad: () => {
      const caps = getPlatformCapabilities();
      if (!caps.canFloatPetWindow) {
        throw redirect({
          to: '/connect',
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
    hubRoute,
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

/** 幽篁桌面端集中式路由器实例类型。 */
export type VerdorRouter = ReturnType<typeof createVerdorRouter>;

/** 默认占位视图构建的全局路由器实例，供类型注册及无 UI 测试参考。 */
export const router: VerdorRouter = createVerdorRouter();

declare module '@tanstack/react-router' {
  interface Register {
    router: VerdorRouter;
  }
}

// ==============================
// 私有路由布局占位与映射辅助
// ==============================

// 将路由查询参数 tab 枚举映射到 WorkspaceStore 使用的检查器页签键值。
function mapWorkspaceRouteTabToInspector(tab: WorkspaceRouteTab): InspectorTab {
  return tab === 'changes' ? 'diff' : tab;
}

// 默认根容器占位：直接渲染子路由出口。
function DefaultRootLayout(): React.ReactElement {
  return <Outlet />;
}

// 默认工作台壳层占位：附带标准插槽标识用于测试断言。
function DefaultWorkbenchLayout(): React.ReactElement {
  return (
    <div data-verdor-slot="workbench-shell">
      <Outlet />
    </div>
  );
}

// 默认 `/hub` 懒加载真实视图：无需修改调用方即可在 Electron 与纯 Web 中直接呈现完整账号中心。
const LazyHubPageComponent = React.lazy(() =>
  import('@/features/hub').then((mod) => ({ default: mod.HubPage })),
);

function DefaultLazyHubView({
  initialSection,
}: {
  readonly initialSection?: HubRouteSection;
}): React.ReactElement {
  return (
    <React.Suspense
      fallback={
        <div
          role="status"
          aria-live="polite"
          className="flex h-full min-h-[200px] w-full items-center justify-center bg-background text-[13px] text-muted-foreground"
        >
          正在载入账号中心…
        </div>
      }
    >
      <LazyHubPageComponent initialSection={initialSection} />
    </React.Suspense>
  );
}

// 为默认视图表构造带命名调试标识的空占位槽位组件。
function createPlaceholderSlot(slotName: string): React.FC {
  const PlaceholderSlot: React.FC = () => <div data-verdor-slot={slotName} />;
  PlaceholderSlot.displayName = `Slot(${slotName})`;
  return PlaceholderSlot;
}
