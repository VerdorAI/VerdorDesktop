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
import { useArchiveStore } from '@/stores/archive.store';
import {
  hasAnyLiveDeviceInStore,
  isNodeLiveInStore,
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import { isSessionRecentlyDeleted, useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useWorkspaceStore, type InspectorTab } from '@/stores/workspace.store';

// ==============================
// 导出路由参数类型与 Search 校验器
// ==============================

/** `/connect` 路由允许的连接引导页签模式。 */
export type ConnectRouteMode = 'local' | 'remote' | 'hub';

/** 节点布局路由通过 Search 参数打开的辅助抽屉类型。 */
export type NodeDrawerKind = 'harnesses' | 'config';

/** 全屏工作区检查器路由的子视图页签标识。 */
export type WorkspaceRouteTab = 'changes' | 'worktrees' | 'checkpoints';

/** 设置路由的子分区标识（覆盖全局设置模态窗 15 大分类，并向后兼容 `fonts` / `harnesses` / `extensions` / `diagnostics` 深链）。 */
export type SettingsRouteSection =
  | 'appearance'
  | 'typography'
  | 'fonts'
  | 'shortcuts'
  | 'notifications'
  | 'models'
  | 'agents'
  | 'advanced'
  | 'marketplace'
  | 'harnesses'
  | 'instructions'
  | 'extensions'
  | 'projects'
  | 'conversations'
  | 'browser'
  | 'computer'
  | 'proxy'
  | 'devices'
  | 'about'
  | 'diagnostics';

/** 市场画布路由的主视图枚举（`verdor` = Verdor 插件市场、`agent` = Claude/Codex 插件市场、`installed` = 已安装；向后兼容 `discover` / `sources`）。 */
export type MarketRouteView = 'verdor' | 'agent' | 'installed' | 'discover' | 'sources';

/** 市场「已安装」子页签枚举。 */
export type MarketRouteInstalledTab = 'all' | 'plugins' | 'agent_plugins' | 'mcp' | 'skills';

/** 市场「发现」分区过滤枚举。 */
export type MarketRouteSection = 'plugins' | 'agent_plugins' | 'mcp_skills';

/** `/nodes/$nodeId/market` 路由的 URL Search 参数结构。 */
export interface MarketSearch {
  /** 市场主视图（发现 / 已安装 / 市场源）。 */
  view?: MarketRouteView;
  /** 「已安装」子页签（插件与信任 / MCP 服务 / 托管技能）。 */
  tab?: MarketRouteInstalledTab;
  /** 「发现」分区预设过滤。 */
  section?: MarketRouteSection;
  /** 深链定位的 `<sourceId>/<listingId>` 条目键。 */
  item?: string;
  /** 深链定位已安装插件详情抽屉的 `pluginId`（例如从 `PLUGIN_SECRET_REQUIRED` 恢复按钮直达凭据配置）。 */
  plugin?: string;
}

/** 用量画布路由的有界统计时间范围枚举。 */
export type UsageRouteRange = 'today' | 'yesterday' | '24h' | '7d' | '30d';

/** `/nodes/$nodeId/usage` 路由的 URL Search 参数结构。 */
export interface UsageSearch {
  /** 本地消耗统计时间范围（7 天 / 30 天 / 全部）。 */
  range?: UsageRouteRange;
  /** 深链展开右侧详情抽屉的目标智能体/服务商 ID。 */
  provider?: string;
}

/** 自动化画布路由详情页签枚举。 */
export type AutomationsRouteTab = 'config' | 'runs';

/** `/nodes/$nodeId/automations` 路由的 URL Search 参数结构。 */
export interface AutomationsSearch {
  /** 深链选中的自动化计划 ID。 */
  schedule?: string;
  /** 详情页签（配置详情 / 运行记录）。 */
  tab?: AutomationsRouteTab;
  /** 是否在进入页面后立即弹出新建自动化计划表单。 */
  create?: boolean;
}

/** 全局「产物」画布的子视图枚举。 */
export type ArtifactsCanvasView = 'viewer' | 'history' | 'diff' | 'raw' | 'trash';

/** `/nodes/$nodeId/artifacts` 路由的 URL Search 参数结构。 */
export interface ArtifactsSearch {
  /** 深链选中的产物 ID（`art_<ULID>`）。 */
  artifact?: string;
  /** 可选指定查看的版本号（正整数）。 */
  version?: number;
  /** 可选画布子视图（预览 / 历史 / 对比 / 原始文件 / 回收站）。 */
  view?: ArtifactsCanvasView;
  /** 可选类型过滤（如 `document`、`web` 或扩展类型标识）。 */
  type?: string;
}

/** 「项目」板块一级视图枚举（全部项目库 / 全局标签管理 / 虚拟工作区画板）。 */
export type ProjectsCanvasView = 'library' | 'tags' | 'workspace';

/** 「标签管理」同屏双栏右侧主区内容页签枚举（关联对话 / 关联项目）。 */
export type ProjectsTagTab = 'sessions' | 'projects';

/** 「项目」板块工作区画板的主视图页签枚举。 */
export type ProjectsCanvasTab = 'overview' | 'changes' | 'board';

/** 「项目」板块工作区画板的交互模式枚举（画板模式 / 内嵌直接对话模式）。 */
export type ProjectsCanvasMode = 'board' | 'chat';

/** `/nodes/$nodeId/projects` 路由的 URL Search 参数结构。 */
export interface ProjectsSearch {
  /** 一级视图：`'library'` 为「全部项目」；`'tags'` 为同屏双栏「标签管理」；缺省或 `'workspace'` 为虚拟工作区画板。 */
  view?: ProjectsCanvasView;
  /** 进入「全部项目」时是否自动弹出「添加项目」弹窗。 */
  add?: boolean;
  /** 进入「全部项目」时下钻展示的目标单项目详情 ID。 */
  detailRepo?: string;
  /** 「标签管理」左列当前聚焦的标签标识（`'__all__'`、`'__untagged__'` 或全局 `tagId`）。 */
  tag?: string;
  /** 「标签管理」右侧主区当前页签（`'sessions'` 或 `'projects'`）。 */
  tagTab?: ProjectsTagTab;
  /** 「全部项目」顶栏当前筛选的全局标签 `tagId`。 */
  tagFilter?: string;
  /** 当前选中的工作区 ID。 */
  ws?: string;
  /** 当前聚焦的已登记项目 ID（或 `'all'`）。 */
  repo?: string;
  /** 画板主视图页签（总览 / 变更 / 看板）。 */
  tab?: ProjectsCanvasTab;
  /** 画板或内嵌对话模式。 */
  mode?: ProjectsCanvasMode;
  /** 内嵌直接对话模式下的目标会话 ID。 */
  session?: string;
}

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
  'typography',
  'fonts',
  'shortcuts',
  'notifications',
  'models',
  'agents',
  'advanced',
  'marketplace',
  'harnesses',
  'instructions',
  'extensions',
  'projects',
  'conversations',
  'browser',
  'computer',
  'proxy',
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

/**
 * 校验并清洗 `/nodes/$nodeId/market` 路由的原始 URL Search 参数。
 */
export function validateMarketSearch(search: Record<string, unknown>): MarketSearch {
  const result: MarketSearch = {};
  if (
    search.view === 'verdor' ||
    search.view === 'agent' ||
    search.view === 'installed' ||
    search.view === 'discover' ||
    search.view === 'sources'
  ) {
    result.view = search.view;
  }
  if (
    search.tab === 'all' ||
    search.tab === 'plugins' ||
    search.tab === 'agent_plugins' ||
    search.tab === 'mcp' ||
    search.tab === 'skills'
  ) {
    result.tab = search.tab;
  }
  if (
    search.section === 'plugins' ||
    search.section === 'agent_plugins' ||
    search.section === 'mcp_skills'
  ) {
    result.section = search.section;
  }
  if (typeof search.item === 'string' && search.item.trim().length > 0 && search.item.length <= 200) {
    result.item = search.item.trim();
  }
  if (typeof search.plugin === 'string' && search.plugin.trim().length > 0 && search.plugin.length <= 128) {
    result.plugin = search.plugin.trim();
  }
  return result;
}

/**
 * 校验并清洗 `/nodes/$nodeId/usage` 路由的原始 URL Search 参数。
 */
export function validateUsageSearch(search: Record<string, unknown>): UsageSearch {
  const result: UsageSearch = {};
  if (
    search.range === 'today' ||
    search.range === 'yesterday' ||
    search.range === '24h' ||
    search.range === '7d' ||
    search.range === '30d'
  ) {
    result.range = search.range;
  }
  if (
    typeof search.provider === 'string' &&
    search.provider.trim().length > 0 &&
    search.provider.length <= 128
  ) {
    result.provider = search.provider.trim();
  }
  return result;
}

/**
 * 校验并清洗 `/nodes/$nodeId/automations` 路由的原始 URL Search 参数。
 */
export function validateAutomationsSearch(search: Record<string, unknown>): AutomationsSearch {
  const result: AutomationsSearch = {};
  if (typeof search.schedule === 'string') {
    const trimmed = search.schedule.trim();
    if (trimmed.length > 0 && trimmed.length <= 128) {
      result.schedule = trimmed;
    }
  }
  if (search.tab === 'config' || search.tab === 'runs') {
    result.tab = search.tab;
  }
  if (typeof search.create === 'boolean') {
    result.create = search.create;
  } else if (search.create === 'true' || search.create === '1') {
    result.create = true;
  }
  return result;
}

const ARTIFACTS_SEARCH_MAX_ID_LEN = 128;

/**
 * 校验并清洗 `/nodes/$nodeId/artifacts` 路由的原始 URL Search 参数（严格白名单与长度限流）。
 */
export function validateArtifactsSearch(search: Record<string, unknown>): ArtifactsSearch {
  const result: ArtifactsSearch = {};
  if (typeof search.artifact === 'string') {
    const trimmed = search.artifact.trim();
    if (trimmed.length > 0 && trimmed.length <= ARTIFACTS_SEARCH_MAX_ID_LEN) {
      result.artifact = trimmed;
    }
  }
  if (typeof search.version === 'number' && Number.isInteger(search.version) && search.version > 0) {
    result.version = search.version;
  } else if (typeof search.version === 'string' && /^\d+$/.test(search.version.trim())) {
    const parsed = Number.parseInt(search.version.trim(), 10);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      result.version = parsed;
    }
  }
  if (
    search.view === 'viewer' ||
    search.view === 'history' ||
    search.view === 'diff' ||
    search.view === 'raw' ||
    search.view === 'trash'
  ) {
    result.view = search.view;
  }
  if (typeof search.type === 'string') {
    const trimmed = search.type.trim();
    if (trimmed.length > 0 && trimmed.length <= ARTIFACTS_SEARCH_MAX_ID_LEN) {
      result.type = trimmed;
    }
  }
  return result;
}

const PROJECTS_SEARCH_MAX_ID_LEN = 128;

/**
 * 校验并清洗 `/nodes/$nodeId/projects` 路由的原始 URL Search 参数（严格白名单与长度限流）。
 */
export function validateProjectsSearch(search: Record<string, unknown>): ProjectsSearch {
  const result: ProjectsSearch = {};
  if (search.view === 'library' || search.view === 'tags' || search.view === 'workspace') {
    result.view = search.view;
  }
  if (search.add === true || search.add === 'true' || search.add === '1') {
    result.add = true;
  }
  if (typeof search.detailRepo === 'string') {
    const trimmed = search.detailRepo.trim();
    if (trimmed.length > 0 && trimmed.length <= PROJECTS_SEARCH_MAX_ID_LEN) {
      result.detailRepo = trimmed;
    }
  }
  if (typeof search.tag === 'string') {
    const trimmed = search.tag.trim();
    if (trimmed.length > 0 && trimmed.length <= PROJECTS_SEARCH_MAX_ID_LEN) {
      result.tag = trimmed;
    }
  }
  if (search.tagTab === 'sessions' || search.tagTab === 'projects') {
    result.tagTab = search.tagTab;
  }
  if (typeof search.tagFilter === 'string') {
    const trimmed = search.tagFilter.trim();
    if (trimmed.length > 0 && trimmed.length <= PROJECTS_SEARCH_MAX_ID_LEN) {
      result.tagFilter = trimmed;
    }
  }
  if (typeof search.ws === 'string') {
    const trimmed = search.ws.trim();
    if (trimmed.length > 0 && trimmed.length <= PROJECTS_SEARCH_MAX_ID_LEN) {
      result.ws = trimmed;
    }
  }
  if (typeof search.repo === 'string') {
    const trimmed = search.repo.trim();
    if (trimmed.length > 0 && trimmed.length <= PROJECTS_SEARCH_MAX_ID_LEN) {
      result.repo = trimmed;
    }
  }
  if (search.tab === 'overview' || search.tab === 'changes' || search.tab === 'board') {
    result.tab = search.tab;
  }
  if (search.mode === 'board' || search.mode === 'chat') {
    result.mode = search.mode;
  }
  if (typeof search.session === 'string') {
    const trimmed = search.session.trim();
    if (trimmed.length > 0 && trimmed.length <= PROJECTS_SEARCH_MAX_ID_LEN) {
      result.session = trimmed;
    }
  }
  return result;
}

// ==============================
// 导出视图注入契约与路由器工厂
// ==============================

/**
 * 可注入的路由槽位视图映射表。
 *
 * @remarks
 * 允许业务壳层与功能页（如 `WorkbenchShell`、`ConnectionPage`、`SessionChatPage`、
 * `InspectorPanel`、`SettingsPage`）以依赖反转方式接入集中式 Hash 路由树，
 * 同时让单元测试能基于占位槽位直接验证守卫行为而不强依赖全部 UI 渲染。
 */
export interface VerdorRouteViews {
  /** 根布局容器，需包含 `<Outlet />`。 */
  RootLayout: React.ComponentType;
  /** `/connect` 节点连接向导视图。 */
  ConnectView: React.ComponentType;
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
  /** `/nodes/$nodeId/market` 独立市场画布视图（发现 / 已安装 / 市场源）。 */
  MarketView: React.ComponentType;
  /** `/nodes/$nodeId/usage` 独立用量与订阅额度画布视图（Usage LSide + Usage RSide）。 */
  UsageView: React.ComponentType;
  /** `/nodes/$nodeId/projects` 独立项目管理工作区画板视图。 */
  ProjectsView: React.ComponentType;
  /** `/nodes/$nodeId/automations` 独立自动化计划与运行历史视图。 */
  AutomationsView: React.ComponentType;
  /** `/nodes/$nodeId/artifacts` 全局产物库双栏工作台视图。 */
  ArtifactsView: React.ComponentType;
}

/**
 * 默认路由视图槽位映射（供测试覆写）。
 */
export const DEFAULT_ROUTE_VIEWS: VerdorRouteViews = {
  RootLayout: DefaultRootLayout,
  ConnectView: createPlaceholderSlot('connect'),
  WorkbenchLayout: DefaultWorkbenchLayout,
  SessionEmptyView: createPlaceholderSlot('session-empty'),
  SessionView: createPlaceholderSlot('session'),
  WorkspaceView: createPlaceholderSlot('workspace'),
  SettingsView: createPlaceholderSlot('settings'),
  MarketView: createPlaceholderSlot('market'),
  UsageView: createPlaceholderSlot('usage'),
  ProjectsView: createPlaceholderSlot('projects'),
  AutomationsView: createPlaceholderSlot('automations'),
  ArtifactsView: createPlaceholderSlot('artifacts'),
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

  // 1. `/` — 入口重定向：支持多设备混合视图 `/nodes/all` 与单节点 `/nodes/$nodeId`，无在线设备时进入 `/connect`
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    beforeLoad: () => {
      const conn = useConnectionStore.getState();
      if (hasAnyLiveDeviceInStore(conn)) {
        if (conn.devices.length > 0 && conn.viewScope === 'all') {
          throw redirect({
            to: '/nodes/$nodeId',
            params: { nodeId: 'all' },
            replace: true,
          });
        }
        const preferredNodeId = resolvePreferredTargetNodeId(conn);
        if (preferredNodeId) {
          throw redirect({
            to: '/nodes/$nodeId',
            params: { nodeId: preferredNodeId },
            replace: true,
          });
        }
      }
      throw redirect({
        to: '/connect',
        replace: true,
      });
    },
    component: () => null,
  });

  // 2. `/connect` — 节点连接向导（纯 Web 运行时将 local 能力探测重定向至 remote）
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

  // 3. `/nodes/$nodeId` — 持久工作台壳层布局路由（支持 `/nodes/all` 混合视图，只要 ≥1 台设备在线/重连绝不踢回 `/connect`）
  const nodeLayoutRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/nodes/$nodeId',
    validateSearch: validateNodeLayoutSearch,
    beforeLoad: ({ params, search, location }) => {
      const conn = useConnectionStore.getState();
      const anyLive = hasAnyLiveDeviceInStore(conn);

      if (params.nodeId === 'all') {
        if (!anyLive) {
          throw redirect({
            to: '/connect',
            replace: true,
          });
        }
      } else {
        const nodeLive = isNodeLiveInStore(conn, params.nodeId);
        const retainedPassiveSessionRoute =
          location.pathname.includes('/sessions/') &&
          (conn.devices.length > 0
            ? Boolean(
                conn.devicesById[params.nodeId]?.status === 'error' &&
                  conn.devicesById[params.nodeId]?.passiveDisconnect,
              )
            : conn.connection.status === 'error' && Boolean(conn.connection.passiveDisconnect));
        if (!nodeLive && !retainedPassiveSessionRoute) {
          if (conn.devices.length > 0 && anyLive) {
            const fallbackNodeId =
              conn.viewScope === 'all' ? 'all' : (resolvePreferredTargetNodeId(conn) ?? 'all');
            throw redirect({
              to: '/nodes/$nodeId',
              params: { nodeId: fallbackNodeId },
              replace: true,
            });
          }
          throw redirect({
            to: '/connect',
            replace: true,
          });
        }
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

  // 4. `/nodes/$nodeId/sessions/$sessionId` — 活跃对话时间线（严格归属具体 `$nodeId`，同步 `focusedNodeId` 且不修改 `viewScope`）
  const sessionRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/sessions/$sessionId',
    beforeLoad: ({ params }) => {
      if (params.nodeId === 'all') {
        const concreteNodeId =
          useSessionStore.getState().getSessionNodeId(params.sessionId) ??
          useConnectionStore.getState().getPreferredTargetNodeId();
        if (concreteNodeId) {
          throw redirect({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: concreteNodeId, sessionId: params.sessionId },
            replace: true,
          });
        }
        throw redirect({
          to: '/connect',
          replace: true,
        });
      }

      const archiveState = useArchiveStore.getState();
      const isArchivingTarget =
        Boolean(archiveState.archivingSessionIds[params.sessionId]) ||
        Boolean(archiveState.byNode[params.nodeId]?.archivingSessionIds?.[params.sessionId]);
      if (isSessionRecentlyDeleted(params.sessionId) || isArchivingTarget) {
        throw redirect({
          to: '/nodes/$nodeId',
          params: { nodeId: params.nodeId },
          replace: true,
        });
      }

      // 强制不变式：进入具名会话时同步 focusedNodeId 至 params.nodeId，绝不篡改 viewScope。
      useConnectionStore.getState().syncFocusedNodeForSession(params.nodeId);

      const store = useSessionStore.getState();
      if (
        store.activeSessionId !== params.sessionId ||
        (store.activeSessionKey?.nodeId && store.activeSessionKey.nodeId !== params.nodeId)
      ) {
        void store.selectSession(params.sessionId, params.nodeId);
      } else if (store.activeSubagentId) {
        store.focusExternalSubagent(null);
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

  // 6. `/nodes/$nodeId/settings` — 单设备设置视图（`/nodes/all/settings` 自动重定向至首选已连接节点）
  const settingsRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/settings',
    validateSearch: validateSettingsSearch,
    beforeLoad: ({ params, search }) => {
      if (params.nodeId === 'all') {
        const targetNodeId = useConnectionStore.getState().getPreferredTargetNodeId();
        if (targetNodeId) {
          throw redirect({
            to: '/nodes/$nodeId/settings',
            params: { nodeId: targetNodeId },
            search,
            replace: true,
          });
        }
        throw redirect({
          to: '/connect',
          replace: true,
        });
      }
    },
    component: () => {
      const SettingsComponent = views.SettingsView;
      return <SettingsComponent />;
    },
  });

  // 7. `/nodes/$nodeId/market` — 单设备市场视图（`/nodes/all/market` 自动重定向至首选已连接节点）
  const marketRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/market',
    validateSearch: validateMarketSearch,
    beforeLoad: ({ params, search }) => {
      if (params.nodeId === 'all') {
        const targetNodeId = useConnectionStore.getState().getPreferredTargetNodeId();
        if (targetNodeId) {
          throw redirect({
            to: '/nodes/$nodeId/market',
            params: { nodeId: targetNodeId },
            search,
            replace: true,
          });
        }
        throw redirect({
          to: '/connect',
          replace: true,
        });
      }
    },
    component: () => {
      const MarketComponent = views.MarketView;
      return <MarketComponent />;
    },
  });

  // 8. `/nodes/$nodeId/usage` — 独立「用量与订阅额度」工作台画布（Usage LSide + Usage RSide）
  const usageRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/usage',
    validateSearch: validateUsageSearch,
    component: () => {
      const UsageComponent = views.UsageView;
      return <UsageComponent />;
    },
  });

  // 9. `/nodes/$nodeId/projects` — 独立「项目管理」工作区画板与内嵌对话视图
  const projectsRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/projects',
    validateSearch: validateProjectsSearch,
    component: () => {
      const ProjectsComponent = views.ProjectsView;
      return <ProjectsComponent />;
    },
  });

  // 10. `/nodes/$nodeId/automations` — 独立「自动化管理」双栏画布
  const automationsRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/automations',
    validateSearch: validateAutomationsSearch,
    component: () => {
      const AutomationsComponent = views.AutomationsView;
      return <AutomationsComponent />;
    },
  });

  // 11. `/nodes/$nodeId/artifacts` — 独立「产物」全局双栏画布
  const artifactsRoute = createRoute({
    getParentRoute: () => nodeLayoutRoute,
    path: '/artifacts',
    validateSearch: validateArtifactsSearch,
    component: () => {
      const ArtifactsComponent = views.ArtifactsView;
      return <ArtifactsComponent />;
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
      marketRoute,
      usageRoute,
      projectsRoute,
      automationsRoute,
      artifactsRoute,
    ]),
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

// 为默认视图表构造带命名调试标识的空占位槽位组件。
function createPlaceholderSlot(slotName: string): React.FC {
  const PlaceholderSlot: React.FC = () => <div data-verdor-slot={slotName} />;
  PlaceholderSlot.displayName = `Slot(${slotName})`;
  return PlaceholderSlot;
}
