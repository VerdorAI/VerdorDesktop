import type * as React from 'react';
import {
  Activity,
  CalendarClock,
  CircleOff,
  Download,
  FolderTree,
  Gauge,
  GitBranch,
  Globe,
  Kanban,
  Layers,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Rows2,
  Server,
  Settings,
  Sparkles,
  SquareTerminal,
  Store,
  Sun,
} from 'lucide-react';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { extractProjectName } from '@/lib/format';
import type { NodeConnectionEntry } from '@/stores/connection.store';
import {
  selectVisibleRightSideModules,
  useUiStore,
  type BoardPlacement,
  type MotionMode,
  type ResolvedMotionMode,
  type ResolvedTheme,
  type RightSideModuleId,
  type SettingsSectionId,
} from '@/stores/ui.store';

// ==============================
// 内部命令构建类型与静态注册表
// ==============================

// 命令项内 Lucide 图标组件通用签名。
type CommandIconComponent = React.ComponentType<{ className?: string; strokeWidth?: number }>;

// 右侧内置模块与 Lucide 图标映射表。
const MODULE_ICONS: Record<RightSideModuleId, CommandIconComponent> = {
  git: GitBranch,           // Git 变更视图
  files: FolderTree,        // 文件树浏览器
  artifacts: Layers,        // 产物工作台
  board: Kanban,            // 看板任务视图
  terminal: SquareTerminal, // 集成终端
  browser: Globe,           // 内置预览浏览器
};

// 右侧内置模块与命令面板关键词键映射表。
const MODULE_KEYWORD_KEYS: Record<RightSideModuleId, string> = {
  git: 'commandPalette.keywords.moduleGit',
  files: 'commandPalette.keywords.moduleFiles',
  artifacts: 'commandPalette.keywords.moduleArtifacts',
  board: 'commandPalette.keywords.moduleBoard',
  terminal: 'commandPalette.keywords.moduleTerminal',
  browser: 'commandPalette.keywords.moduleBrowser',
};

/** 翻译函数签名（默认绑定 `nav` 命名空间）。 */
export type CommandPaletteTranslator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

// 默认基于全局 rendererI18n 与当前生效语种构造 nav 命名空间翻译器，确保无参/单测调用零破坏兼容。
function defaultNavTranslator(key: string, options?: Record<string, unknown>): string {
  const result = rendererI18n.t(key, {
    ns: 'nav',
    lng: getActiveRendererLocale(),
    ...(options ?? {}),
  });
  return typeof result === 'string' ? result : String(result);
}

// 会话摘要对象最小字段约束。
interface CommandSessionLike {
  sessionId: string;       // 会话唯一标识
  title?: string;          // 服务端返回的会话标题
  workspaceRoot?: string;  // 绑定的工作区根目录路径
  updatedUnixMs?: string;  // 最近更新时间字符串（Unix 毫秒）
  createdUnixMs?: string;  // 创建时间字符串（Unix 毫秒）
}

// ==============================
// 内部导出类型与辅助构造器（@internal）
// ==============================

/**
 * `[Renderer]` 全局命令面板单条动作描述结构，供分组列表渲染遍历。
 *
 * @internal
 */
export interface CommandActionItem {
  /** 列表渲染稳定键。 */
  key: string;

  /** 传给 `cmdk` 用于模糊匹配的中文与英文检索关键字拼接串。 */
  value: string;

  /** 命令项主展示文案。 */
  label: string;

  /** 前置 Lucide 图标组件。 */
  icon: CommandIconComponent;

  /** 前置图标样式类名；省略时默认应用 `'text-muted-foreground'`。 */
  iconClassName?: string;

  /** 尾部快捷键提示文本（渲染为 `CommandShortcut`）。 */
  shortcut?: string;

  /** 尾部等宽副标签文本（如模块 ID 或节点状态）。 */
  trailingTag?: string;

  /** 是否在尾部显示已选中对勾图标（优先级高于 `trailingTag`）。 */
  selected?: boolean;

  /** 可选稳定测试定位属性（渲染为 `data-slot`）。 */
  dataSlot?: string;

  /** 选中并激活该命令条目时的回调。 */
  onSelect: () => void;
}

/**
 * `[Renderer]` 已解析待渲染的会话列表条目视图模型。
 *
 * @internal
 */
export interface CommandSessionItemMeta {
  /** 会话唯一标识。 */
  sessionId: string;

  /** 用于 `cmdk` 过滤的标题、项目名与 ID 组合检索值。 */
  searchValue: string;

  /** 最终展示标题（本地别名优先，其次远端标题或回退占位名）。 */
  title: string;

  /** 工作区项目名称；未绑定工作区时回退为 `'未绑定工作区'`。 */
  projectName: string;

  /** 是否已在侧栏置顶。 */
  isPinned: boolean;

  /** 是否为当前激活会话。 */
  isActive: boolean;
}

/**
 * `[Renderer]` 构建右侧面板、工作台与节点三组命令条目所需的运行态与动作上下文。
 *
 * @internal
 */
export interface CommandPaletteBuildInput {
  /** 实际解析的目标节点 ID（当前活跃节点或路由节点回退）。 */
  effectiveNodeId: string | null;

  /** 当前连接 Store 中的活跃节点 ID。 */
  activeNodeId: string | null;

  /** 已配置的节点连接列表。 */
  nodes: readonly NodeConnectionEntry[];

  /** 当前已连接节点握手宣告的能力位列表（用于按 `artifacts.v1` 过滤右侧模块入口）。 */
  daemonCapabilities?: readonly string[] | null;

  /** 当前生效主题明暗模式。 */
  resolvedTheme: ResolvedTheme;

  /** 左侧边栏当前是否展开。 */
  sidebarOpen: boolean;

  /** 右侧面板当前是否展开。 */
  rightOpen: boolean;

  /** 右侧面板当前是否处于一分二布局。 */
  rightSplit: boolean;

  boardPlacement: BoardPlacement;
  setBoardPlacement: (placement: BoardPlacement) => void;
  createWorkspaceShell?: () => void;

  /** 用户配置的动效档位。 */
  motionMode: MotionMode;

  /** 系统解析后生效的动效档位。 */
  resolvedMotionMode: ResolvedMotionMode;

  /** 格式化后的侧边栏快捷键提示。 */
  shortcutSidebar: string;

  /** 格式化后的右侧面板快捷键提示。 */
  shortcutRight: string;

  /** 关闭面板并执行指定动作的统一包装器。 */
  runAndClose: (action: () => void) => void;

  /** 打开指定右侧面板内置模块。 */
  openModuleInPane: (paneIndex: 0 | 1, moduleId: RightSideModuleId) => void;

  /** 设置右侧面板展开状态。 */
  setRightOpen: (open: boolean) => void;

  /** 切换右侧面板一分二模式。 */
  toggleRightSplit: () => void;

  /** 切换右侧面板展开/收起。 */
  toggleRight: () => void;

  /** 切换主题模式。 */
  setTheme: (theme: 'dark' | 'light') => void;

  /** 折叠/展开左侧边栏。 */
  toggleSidebar: () => void;

  /** 切换动效档位。 */
  setMotionMode: (mode: Exclude<MotionMode, 'system'>) => void;

  /** 推送全局 Toast 通知。 */
  pushToast: (message: string, level?: 'info' | 'warning' | 'error') => void;

  /** 打开 L3 按需系统诊断与排障详情弹窗。 */
  openDiagnosticsModal: () => void;

  /** 打开设置「关于与更新」诊断日志导出弹层（design/0077）。 */
  openExportLogsModal?: () => void;

  /** 可选：打开居中悬浮设置大卡片（支持指定初始分类）。 */
  openSettingsModal?: (section?: SettingsSectionId) => void;

  /** 可选：来自 `useAppTranslation('nav')` 的翻译函数；省略时默认回退至 `rendererI18n`。 */
  t?: CommandPaletteTranslator;

  /** 前端路由跳转函数。 */
  navigateTo: (target: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
  }) => void;
}

/**
 * `[Renderer]` 命令面板三个静态/运行态动作分组集合。
 *
 * @internal
 */
export interface CommandPaletteActionGroups {
  /** 第二组：右侧面板模块与布局操作。 */
  rightSideItems: CommandActionItem[];

  /** 第三组：工作台主题、侧栏与动效操作。 */
  workbenchItems: CommandActionItem[];

  /** 第四组：节点切换、连接管理与偏好设置。 */
  nodeItems: CommandActionItem[];
}

/**
 * `[Renderer]` 从前端路由路径中提取当前所在节点 ID（`/nodes/:nodeId`）。
 *
 * @internal
 * @param pathname - 当前路由 `pathname`
 * @returns 解码后的节点 ID；路由未命中 `/nodes/` 前缀时返回 `null`
 */
export function extractNodeIdFromPath(pathname: string): string | null {
  const match = /^\/nodes\/([^/]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * `[Renderer]` 对会话列表按“置顶优先 + 最近活跃时间倒序”排序并截取前 40 条。
 *
 * @internal
 * @typeParam TSession - 满足最小会话标识与时间字段约束的对象类型
 * @param sessions - 原始会话摘要数组
 * @param pinnedSessionIds - 已置顶会话 ID 列表
 * @returns 排序且截断后的新数组（不修改原数组）
 */
export function sortCommandPaletteSessions<TSession extends CommandSessionLike>(
  sessions: readonly TSession[],
  pinnedSessionIds: readonly string[],
  limit = 40,
): TSession[] {
  const pinnedSet = new Set(pinnedSessionIds);
  return [...sessions]
    .sort((a, b) => {
      const aPinned = pinnedSet.has(a.sessionId) ? 1 : 0;
      const bPinned = pinnedSet.has(b.sessionId) ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      const ta = Number.parseInt(a.updatedUnixMs || a.createdUnixMs || '0', 10) || 0;
      const tb = Number.parseInt(b.updatedUnixMs || b.createdUnixMs || '0', 10) || 0;
      return tb - ta;
    })
    .slice(0, limit);
}

/**
 * `[Renderer]` 解析单条会话在命令面板中的展示元数据与搜索索引词。
 *
 * @internal
 */
export function resolveCommandSessionMeta(
  session: CommandSessionLike,
  localSessionAliases: Readonly<Record<string, string>>,
  pinnedSessionIds: readonly string[],
  activeSessionId: string | null,
  t: CommandPaletteTranslator = defaultNavTranslator,
): CommandSessionItemMeta {
  const alias = localSessionAliases[session.sessionId]?.trim();
  const title = alias || session.title?.trim() || t('commandPalette.unnamedSession');
  const projectName = session.workspaceRoot
    ? extractProjectName(session.workspaceRoot)
    : t('commandPalette.unboundWorkspace');

  return {
    sessionId: session.sessionId,
    searchValue: `${title} ${projectName} ${session.sessionId}`,
    title,
    projectName,
    isPinned: pinnedSessionIds.includes(session.sessionId),
    isActive: session.sessionId === activeSessionId,
  };
}

/**
 * `[Renderer]` 一次性构造全局命令面板除会话历史外的三组动作条目清单。
 *
 * @internal
 */
export function buildCommandPaletteActionGroups(
  input: CommandPaletteBuildInput,
): CommandPaletteActionGroups {
  const t = input.t ?? defaultNavTranslator;

  const motionOptions: ReadonlyArray<{
    mode: Exclude<MotionMode, 'system'>;
    label: string;
    toastLabel: string;
    keywordKey: string;
    icon: CommandIconComponent;
  }> = [
    {
      mode: 'full',
      label: t('commandPalette.motion.fullLabel'),
      toastLabel: t('commandPalette.motion.fullToast'),
      keywordKey: 'commandPalette.keywords.motionFull',
      icon: Sparkles,
    },
    {
      mode: 'reduced',
      label: t('commandPalette.motion.reducedLabel'),
      toastLabel: t('commandPalette.motion.reducedToast'),
      keywordKey: 'commandPalette.keywords.motionReduced',
      icon: Gauge,
    },
    {
      mode: 'off',
      label: t('commandPalette.motion.offLabel'),
      toastLabel: t('commandPalette.motion.offToast'),
      keywordKey: 'commandPalette.keywords.motionOff',
      icon: CircleOff,
    },
  ];

  const visibleRightSideModules = selectVisibleRightSideModules(input.daemonCapabilities);

  const rightSideItems: CommandActionItem[] = [
    ...visibleRightSideModules.map((mod) => {
      const moduleLabel = t(`commandPalette.modules.${mod.id}.label`, { defaultValue: mod.label });
      const moduleKeywords = t(MODULE_KEYWORD_KEYS[mod.id], {
        defaultValue: `${mod.label} ${mod.id} ${mod.description}`,
      });
      return {
        key: mod.id,
        value: `${moduleLabel} ${moduleKeywords} ${mod.id}`,
        label: t('commandPalette.actions.openModule', { label: moduleLabel }),
        icon: MODULE_ICONS[mod.id],
        trailingTag: mod.id,
        dataSlot: `command-item-module-${mod.id}`,
        onSelect: () => input.runAndClose(() => input.openModuleInPane(0, mod.id)),
      };
    }),
    {
      key: 'board-placement',
      value: t('commandPalette.keywords.boardPlacement'),
      label:
        input.boardPlacement === 'floating'
          ? t('commandPalette.actions.boardDockRight')
          : t('commandPalette.actions.boardFloatExternal'),
      icon: Kanban,
      onSelect: () => input.runAndClose(() => {
        const placement = input.boardPlacement === 'floating' ? 'embedded' : 'floating';
        input.setBoardPlacement(placement);
        if (placement === 'embedded') input.openModuleInPane(0, 'board');
      }),
    },
    ...(input.createWorkspaceShell ? [{
      key: 'terminal-new-shell',
      value: t('commandPalette.keywords.terminalNewShell'),
      label: t('commandPalette.actions.terminalNewShell'),
      icon: SquareTerminal,
      onSelect: () => input.runAndClose(() => {
        input.openModuleInPane(0, 'terminal');
        input.createWorkspaceShell?.();
      }),
    }] : []),
    {
      key: 'right-split',
      value: t('commandPalette.keywords.rightSplit'),
      label: input.rightSplit
        ? t('commandPalette.actions.rightSplitMerge')
        : t('commandPalette.actions.rightSplitEnable'),
      icon: Rows2,
      shortcut: 'Split',
      onSelect: () =>
        input.runAndClose(() => {
          if (!input.rightOpen) input.setRightOpen(true);
          input.toggleRightSplit();
        }),
    },
    {
      key: 'right-toggle',
      value: t('commandPalette.keywords.rightToggle'),
      label: input.rightOpen
        ? t('commandPalette.actions.rightCollapse')
        : t('commandPalette.actions.rightExpand'),
      icon: input.rightOpen ? PanelRightClose : PanelRightOpen,
      shortcut: input.shortcutRight,
      onSelect: () => input.runAndClose(input.toggleRight),
    },
  ];

  const workbenchItems: CommandActionItem[] = [
    {
      key: 'open-artifacts',
      value: t('commandPalette.keywords.openArtifacts'),
      label: t('commandPalette.actions.openArtifacts'),
      icon: Layers,
      iconClassName: 'text-primary',
      dataSlot: 'command-item-artifacts',
      onSelect: () =>
        input.runAndClose(() => {
          if (input.effectiveNodeId) {
            input.navigateTo({
              to: '/nodes/$nodeId/artifacts',
              params: { nodeId: input.effectiveNodeId },
            });
          } else {
            input.pushToast(t('commandPalette.toasts.connectBeforeArtifacts'), 'warning');
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'open-automations',
      value: t('commandPalette.keywords.openAutomations'),
      label: t('commandPalette.actions.openAutomations'),
      icon: CalendarClock,
      iconClassName: 'text-primary',
      dataSlot: 'command-item-automations',
      onSelect: () =>
        input.runAndClose(() => {
          if (input.effectiveNodeId) {
            input.navigateTo({
              to: '/nodes/$nodeId/automations',
              params: { nodeId: input.effectiveNodeId },
            });
          } else {
            input.pushToast(t('commandPalette.toasts.connectBeforeAutomations'), 'warning');
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'open-usage',
      value: t('commandPalette.keywords.openUsage'),
      label: t('commandPalette.actions.openUsage'),
      icon: Gauge,
      iconClassName: 'text-primary',
      dataSlot: 'command-item-usage',
      onSelect: () =>
        input.runAndClose(() => {
          if (input.effectiveNodeId) {
            input.navigateTo({
              to: '/nodes/$nodeId/usage',
              params: { nodeId: input.effectiveNodeId },
            });
          } else {
            input.pushToast(t('commandPalette.toasts.connectBeforeUsage'), 'warning');
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'open-market',
      value: t('commandPalette.keywords.openMarket'),
      label: t('commandPalette.actions.openMarket'),
      icon: Store,
      iconClassName: 'text-primary',
      dataSlot: 'command-item-market',
      onSelect: () =>
        input.runAndClose(() => {
          if (input.effectiveNodeId) {
            input.navigateTo({
              to: '/nodes/$nodeId/market',
              params: { nodeId: input.effectiveNodeId },
              search: { view: 'discover' },
            });
          } else {
            input.pushToast(t('commandPalette.toasts.connectBeforeMarket'), 'warning');
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'open-market-installed',
      value: t('commandPalette.keywords.openMarketInstalled'),
      label: t('commandPalette.actions.openMarketInstalled'),
      icon: Store,
      dataSlot: 'command-item-market-installed',
      onSelect: () =>
        input.runAndClose(() => {
          if (input.effectiveNodeId) {
            input.navigateTo({
              to: '/nodes/$nodeId/market',
              params: { nodeId: input.effectiveNodeId },
              search: { view: 'installed', tab: 'plugins' },
            });
          } else {
            input.pushToast(t('commandPalette.toasts.connectBeforeMarket'), 'warning');
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'toggle-theme',
      value: t('commandPalette.keywords.toggleTheme'),
      label:
        input.resolvedTheme === 'dark'
          ? t('commandPalette.actions.switchToLight')
          : t('commandPalette.actions.switchToDark'),
      icon: input.resolvedTheme === 'dark' ? Sun : Moon,
      onSelect: () =>
        input.runAndClose(() => {
          const next = input.resolvedTheme === 'dark' ? 'light' : 'dark';
          input.setTheme(next);
          input.pushToast(
            next === 'dark'
              ? t('commandPalette.toasts.switchedToDark')
              : t('commandPalette.toasts.switchedToLight'),
          );
        }),
    },
    {
      key: 'toggle-sidebar',
      value: t('commandPalette.keywords.toggleSidebar'),
      label: input.sidebarOpen
        ? t('commandPalette.actions.collapseSidebar')
        : t('commandPalette.actions.expandSidebar'),
      icon: input.sidebarOpen ? PanelLeftClose : PanelLeftOpen,
      shortcut: input.shortcutSidebar,
      onSelect: () => input.runAndClose(input.toggleSidebar),
    },
    ...motionOptions.map(({ mode, label, toastLabel, keywordKey, icon }) => ({
      key: mode,
      value: `${label} ${t(keywordKey)}`,
      label,
      icon,
      selected:
        input.motionMode === mode ||
        (input.motionMode === 'system' && input.resolvedMotionMode === mode),
      onSelect: () =>
        input.runAndClose(() => {
          input.setMotionMode(mode);
          input.pushToast(t('commandPalette.toasts.motionSwitched', { label: toastLabel }));
        }),
    })),
  ];

  const switchNodeKeywords = t('commandPalette.keywords.switchNode');
  const nodeItems: CommandActionItem[] = [
    ...input.nodes.map((node) => {
      const isActive = node.nodeId === input.activeNodeId;
      return {
        key: node.nodeId,
        value: `${switchNodeKeywords} ${node.label} ${node.nodeId} ${node.hostname ?? ''}`,
        label: t('commandPalette.actions.nodeLabel', { label: node.label }),
        icon: Server,
        iconClassName: isActive ? 'text-primary' : 'text-muted-foreground',
        selected: isActive,
        trailingTag: isActive ? undefined : node.status,
        onSelect: () =>
          input.runAndClose(() => {
            input.navigateTo({ to: '/nodes/$nodeId', params: { nodeId: node.nodeId } });
          }),
      };
    }),
    {
      key: 'open-connect',
      value: t('commandPalette.keywords.openConnect'),
      label: t('commandPalette.actions.openConnect'),
      icon: Server,
      onSelect: () =>
        input.runAndClose(() => {
          if (input.effectiveNodeId && input.openSettingsModal) {
            input.openSettingsModal('devices');
          } else {
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'open-settings',
      value: t('commandPalette.keywords.openSettings'),
      label: t('commandPalette.actions.openSettings'),
      icon: Settings,
      onSelect: () =>
        input.runAndClose(() => {
          if (input.effectiveNodeId) {
            if (input.openSettingsModal) {
              input.openSettingsModal('appearance');
            } else {
              useUiStore.getState().openSettingsModal('appearance');
            }
          } else {
            input.pushToast(t('commandPalette.toasts.connectBeforeSettings'), 'warning');
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'open-diagnostics-modal',
      value: t('commandPalette.keywords.openDiagnostics'),
      label: t('commandPalette.actions.openDiagnostics'),
      icon: Activity,
      dataSlot: 'command-item-diagnostics',
      onSelect: () => input.runAndClose(input.openDiagnosticsModal),
    },
    {
      key: 'open-export-logs-modal',
      value: t('commandPalette.keywords.openExportLogs'),
      label: t('commandPalette.actions.openExportLogs'),
      icon: Download,
      dataSlot: 'command-item-export-logs',
      onSelect: () =>
        input.runAndClose(() => {
          if (input.openExportLogsModal) {
            input.openExportLogsModal();
          } else {
            useUiStore.getState().setExportLogsModalOpen(true);
          }
        }),
    },
  ];

  return { rightSideItems, workbenchItems, nodeItems };
}
