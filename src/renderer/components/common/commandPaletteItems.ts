/**
 * `[Renderer]` 全局命令面板（`CommandPalette`）内部动作注册清单、快捷键匹配与分组排序辅助模块。
 */

import type * as React from 'react';
import {
  Activity,
  AppWindow,
  CalendarClock,
  CircleOff,
  Download,
  Eye,
  EyeOff,
  FolderTree,
  Gauge,
  GitBranch,
  Globe,
  Kanban,
  Layers,
  Moon,
  Network,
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
  X,
} from 'lucide-react';
import type {
  DeviceColorId,
  DeviceRecord,
  PluginOpenWindowInstanceDto,
} from '@shared/types/index';
import {
  resolveDeviceDisplayName,
  resolveDeviceLinkLabel,
  sortDevicesForSwitcher,
} from '@/features/sidebar/deviceDisplayHelpers';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { extractProjectName } from '@/lib/format';
import type { NodeConnectionEntry } from '@/stores/connection.store';
import {
  getLocalSessionAlias,
  isSessionPinned,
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

// 默认基于全局 rendererI18n 构造 common 命名空间翻译器，供自然语言设备链路标签解析使用。
function defaultCommonTranslator(key: string, options?: Record<string, unknown>): string {
  const result = rendererI18n.t(key, {
    ns: 'common',
    lng: getActiveRendererLocale(),
    ...(options ?? {}),
  });
  return typeof result === 'string' ? result : String(result);
}

// 默认基于全局 rendererI18n 构造 settings 命名空间翻译器，供设置分区直达条目复用。
function defaultSettingsTranslator(key: string, options?: Record<string, unknown>): string {
  const result = rendererI18n.t(key, {
    ns: 'settings',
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
  nodeId?: string;         // 多设备聚合模式下会话真实归属设备 ID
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

  /** 可选设备语义色令牌（用于多设备视角快捷切换条目前置圆点）。 */
  deviceColorToken?: DeviceColorId;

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

  /** 可选会话归属设备 ID（多设备下用于精准导航）。 */
  nodeId?: string;

  /** 可选会话归属设备展示名称（纳入搜索词与跨设备微标渲染）。 */
  deviceAlias?: string;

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

  /** 可选多设备并行连接池记录清单（存在多台设备时自动生成快捷设备视角切换命令）。 */
  devices?: readonly DeviceRecord[];

  /** 可选当前侧栏/工作台设备视角（`'all'` 或单台设备 ID）。 */
  viewScope?: 'all' | string;

  /** 可选在命令面板中快捷切换设备视角的回调（不主动断开任何设备）。 */
  onSelectViewScope?: (scope: 'all' | string) => void;

  /** 可选单设备强约束入口（如插件市场）的首选具体在线设备 ID（绝不落到 `'all'`）。 */
  preferredTargetNodeId?: string | null;

  /** 可选 `common` 命名空间翻译函数（用于设备自然语言链路标签）。 */
  tCommon?: CommandPaletteTranslator;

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

  /** 推送全局 Toast 通知（支持位置式与扩展对象式入参）。 */
  pushToast: (
    messageOrOptions:
      | string
      | {
          readonly message: string;
          readonly level?: 'info' | 'success' | 'warning' | 'error' | 'loading';
          readonly dedupeKey?: string;
        },
    level?: 'info' | 'success' | 'warning' | 'error' | 'loading',
  ) => void;

  /** 打开 L3 按需系统诊断与排障详情弹窗。 */
  openDiagnosticsModal: () => void;

  /** 打开原生只读任务管理器（`design/0101`）。 */
  openTaskManager?: () => void;

  /** 格式化后的任务管理器快捷键提示。 */
  shortcutTaskManager?: string;

  /** 打开设置「关于与更新」诊断日志导出弹层（design/0077）。 */
  openExportLogsModal?: () => void;

  /** 可选：打开居中悬浮设置大卡片（支持指定初始分类）。 */
  openSettingsModal?: (section?: SettingsSectionId) => void;

  /** 可选：来自 `useAppTranslation('nav')` 的翻译函数；省略时默认回退至 `rendererI18n`。 */
  t?: CommandPaletteTranslator;

  /** 可选：当前已打开的插件独立窗口脱敏快照列表（`design/0091`）。 */
  openPluginWindows?: readonly PluginOpenWindowInstanceDto[];

  /** 可选：全局悬浮扩展当前是否处于一键隐藏态。 */
  pluginOverlaysHidden?: boolean;

  /** 可选：是否存在已启用且声明悬浮扩展的插件（用于在窗口隐藏时仍保留恢复入口）。 */
  hasOverlayCapablePlugin?: boolean;

  /** 可选：一键隐藏 / 恢复全部悬浮扩展回调。 */
  onToggleAllPluginOverlays?: () => void;

  /** 可选：定位并聚焦某个已开启插件独立窗口的回调。 */
  onFocusPluginWindow?: (win: PluginOpenWindowInstanceDto) => void;

  /** 可选：关闭某个已开启插件独立窗口的回调。 */
  onClosePluginWindow?: (win: PluginOpenWindowInstanceDto) => void;

  /** 可选：关闭全部已开启插件独立窗口的回调。 */
  onCloseAllPluginWindows?: () => void;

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

  /** 扩展独立窗口与悬浮挂件全局治理操作（`design/0091`）。 */
  pluginWindowItems: CommandActionItem[];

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
  return [...sessions]
    .sort((a, b) => {
      const aPinned = isSessionPinned(pinnedSessionIds, a.nodeId, a.sessionId) ? 1 : 0;
      const bPinned = isSessionPinned(pinnedSessionIds, b.nodeId, b.sessionId) ? 1 : 0;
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
  options?: {
    readonly nodeId?: string;
    readonly deviceAlias?: string;
    readonly activeSessionNodeId?: string | null;
  },
): CommandSessionItemMeta {
  const effectiveNodeId = options?.nodeId ?? session.nodeId;
  const alias = getLocalSessionAlias(localSessionAliases, effectiveNodeId, session.sessionId)?.trim();
  const title = alias || session.title?.trim() || t('commandPalette.unnamedSession');
  const projectName = session.workspaceRoot
    ? extractProjectName(session.workspaceRoot)
    : t('commandPalette.unboundWorkspace');
  const deviceAlias = options?.deviceAlias?.trim() || undefined;
  const isActive =
    session.sessionId === activeSessionId &&
    (!options?.activeSessionNodeId ||
      !effectiveNodeId ||
      options.activeSessionNodeId === effectiveNodeId);

  return {
    sessionId: session.sessionId,
    ...(effectiveNodeId ? { nodeId: effectiveNodeId } : {}),
    ...(deviceAlias ? { deviceAlias } : {}),
    searchValue: deviceAlias
      ? `${title} ${projectName} ${deviceAlias} ${session.sessionId}`
      : `${title} ${projectName} ${session.sessionId}`,
    title,
    projectName,
    isPinned: isSessionPinned(pinnedSessionIds, effectiveNodeId, session.sessionId),
    isActive,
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
  const tCommon = input.tCommon ?? defaultCommonTranslator;
  const hasMultiDevicePool = Boolean(input.devices && input.devices.length > 0);
  const scopeRouteNodeId =
    hasMultiDevicePool && input.viewScope === 'all'
      ? 'all'
      : input.viewScope && input.viewScope !== 'all'
        ? input.viewScope
        : input.effectiveNodeId;
  const concreteTargetNodeId =
    input.preferredTargetNodeId ??
    (input.effectiveNodeId && input.effectiveNodeId !== 'all' ? input.effectiveNodeId : null);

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
      iconClassName: 'text-emphasis',
      dataSlot: 'command-item-artifacts',
      onSelect: () =>
        input.runAndClose(() => {
          if (scopeRouteNodeId) {
            input.navigateTo({
              to: '/nodes/$nodeId/artifacts',
              params: { nodeId: scopeRouteNodeId },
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
      iconClassName: 'text-emphasis',
      dataSlot: 'command-item-automations',
      onSelect: () =>
        input.runAndClose(() => {
          if (scopeRouteNodeId) {
            input.navigateTo({
              to: '/nodes/$nodeId/automations',
              params: { nodeId: scopeRouteNodeId },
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
      iconClassName: 'text-emphasis',
      dataSlot: 'command-item-usage',
      onSelect: () =>
        input.runAndClose(() => {
          if (scopeRouteNodeId) {
            input.navigateTo({
              to: '/nodes/$nodeId/usage',
              params: { nodeId: scopeRouteNodeId },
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
      iconClassName: 'text-emphasis',
      dataSlot: 'command-item-market',
      onSelect: () =>
        input.runAndClose(() => {
          if (concreteTargetNodeId) {
            input.navigateTo({
              to: '/nodes/$nodeId/market',
              params: { nodeId: concreteTargetNodeId },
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
          if (concreteTargetNodeId) {
            input.navigateTo({
              to: '/nodes/$nodeId/market',
              params: { nodeId: concreteTargetNodeId },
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
          input.pushToast({
            message:
              next === 'dark'
                ? t('commandPalette.toasts.switchedToDark')
                : t('commandPalette.toasts.switchedToLight'),
            level: 'info',
            dedupeKey: 'theme-switch',
          });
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
          input.pushToast({
            message: t('commandPalette.toasts.motionSwitched', { label: toastLabel }),
            level: 'info',
            dedupeKey: 'motion-mode-switch',
          });
        }),
    })),
  ];

  const switchNodeKeywords = t('commandPalette.keywords.switchNode');
  const localDeviceFallback = tCommon('deviceScope.linkLocal');
  const deviceScopeItems: CommandActionItem[] =
    input.devices && input.devices.length > 1 && input.onSelectViewScope
      ? [
          {
            key: 'scope-all',
            value: `${switchNodeKeywords} ${t('commandPalette.switchToAllDevices')} ${tCommon('deviceScope.allDevices')} all devices`,
            label: t('commandPalette.switchToAllDevices'),
            icon: Layers,
            iconClassName: input.viewScope === 'all' ? 'text-emphasis' : 'text-muted-foreground',
            selected: input.viewScope === 'all',
            dataSlot: 'command-item-scope-all',
            onSelect: () =>
              input.runAndClose(() => {
                input.onSelectViewScope?.('all');
              }),
          },
          ...sortDevicesForSwitcher(input.devices, localDeviceFallback).map((device) => {
            const displayName = resolveDeviceDisplayName(device, localDeviceFallback);
            const linkLabel = resolveDeviceLinkLabel(device, tCommon);
            const isSelected = input.viewScope === device.deviceId;
            return {
              key: `scope-device-${device.deviceId}`,
              value: `${switchNodeKeywords} ${displayName} ${device.hostname ?? ''} ${device.deviceId} ${linkLabel}`,
              label: t('commandPalette.switchToDevice', { name: displayName }),
              icon: Server,
              iconClassName: isSelected ? 'text-emphasis' : 'text-muted-foreground',
              selected: isSelected,
              trailingTag: isSelected ? undefined : linkLabel,
              deviceColorToken: device.colorToken,
              dataSlot: `command-item-scope-${device.deviceId}`,
              onSelect: () =>
                input.runAndClose(() => {
                  input.onSelectViewScope?.(device.deviceId);
                }),
            };
          }),
        ]
      : input.nodes.map((node) => {
          const isActive = node.nodeId === input.activeNodeId;
          return {
            key: node.nodeId,
            value: `${switchNodeKeywords} ${node.label} ${node.nodeId} ${node.hostname ?? ''}`,
            label: t('commandPalette.actions.nodeLabel', { label: node.label }),
            icon: Server,
            iconClassName: isActive ? 'text-emphasis' : 'text-muted-foreground',
            selected: isActive,
            trailingTag: isActive ? undefined : node.status,
            onSelect: () =>
              input.runAndClose(() => {
                input.navigateTo({ to: '/nodes/$nodeId', params: { nodeId: node.nodeId } });
              }),
          };
        });

  const nodeItems: CommandActionItem[] = [
    ...deviceScopeItems,
    {
      key: 'open-connect',
      value: t('commandPalette.keywords.openConnect'),
      label: t('commandPalette.actions.openConnect'),
      icon: Server,
      onSelect: () =>
        input.runAndClose(() => {
          if ((input.effectiveNodeId || concreteTargetNodeId) && input.openSettingsModal) {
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
          if (input.effectiveNodeId || concreteTargetNodeId) {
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
      key: 'open-proxy-settings',
      value: `${defaultSettingsTranslator('searchIndex.sections.proxy.title')} ${defaultSettingsTranslator('searchIndex.sections.proxy.subtitle')} ${defaultSettingsTranslator('searchIndex.items.proxy-mode.keywords')}`,
      label: defaultSettingsTranslator('searchIndex.sections.proxy.title'),
      icon: Network,
      dataSlot: 'command-item-proxy-settings',
      onSelect: () =>
        input.runAndClose(() => {
          if (input.openSettingsModal) {
            input.openSettingsModal('proxy');
          } else {
            useUiStore.getState().openSettingsModal('proxy');
          }
        }),
    },
    {
      key: 'open-task-manager',
      value: t('commandPalette.keywords.openTaskManager'),
      label: t('commandPalette.actions.openTaskManager'),
      icon: Activity,
      shortcut: input.shortcutTaskManager,
      dataSlot: 'command-item-task-manager',
      onSelect: () => input.runAndClose(() => input.openTaskManager?.()),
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

  const openPluginWindows = input.openPluginWindows ?? [];
  const hasAnyOverlay =
    Boolean(input.pluginOverlaysHidden) ||
    Boolean(input.hasOverlayCapablePlugin) ||
    openPluginWindows.some((w) => w.preset === 'overlay');
  const multiDeviceOnline = (input.devices?.length ?? 0) > 1;
  const pluginWindowItems: CommandActionItem[] = [];

  if (hasAnyOverlay && input.onToggleAllPluginOverlays) {
    const overlaysHidden = Boolean(input.pluginOverlaysHidden);
    pluginWindowItems.push({
      key: 'plugin-overlays-toggle',
      value: `${t('commandPalette.keywords.toggleOverlays')} ${
        overlaysHidden
          ? t('commandPalette.actions.restoreAllPluginOverlays')
          : t('commandPalette.actions.hideAllPluginOverlays')
      }`,
      label: overlaysHidden
        ? t('commandPalette.actions.restoreAllPluginOverlays')
        : t('commandPalette.actions.hideAllPluginOverlays'),
      icon: overlaysHidden ? Eye : EyeOff,
      iconClassName: 'text-emphasis',
      dataSlot: 'command-item-toggle-plugin-overlays',
      onSelect: () => input.runAndClose(() => input.onToggleAllPluginOverlays?.()),
    });
  }

  for (const win of openPluginWindows) {
    const baseTitle = win.title || win.pluginDisplayName || win.pluginId || win.windowKey;
    const displayTitle =
      multiDeviceOnline && win.deviceAlias ? `${baseTitle} · ${win.deviceAlias}` : baseTitle;
    const runtimeKey = `${win.nodeId ?? 'local'}::${win.pluginId ?? ''}::${win.windowKey}`;
    if (input.onFocusPluginWindow) {
      pluginWindowItems.push({
        key: `plugin-window-focus-${runtimeKey}`,
        value: `${t('commandPalette.keywords.pluginWindow')} ${displayTitle} ${win.pluginId ?? ''} ${win.windowKey}`,
        label: t('commandPalette.actions.focusPluginWindow', { title: displayTitle }),
        icon: AppWindow,
        deviceColorToken: multiDeviceOnline ? win.deviceColorToken : undefined,
        trailingTag: win.preset,
        dataSlot: `command-item-focus-plugin-window-${win.windowKey}`,
        onSelect: () => input.runAndClose(() => input.onFocusPluginWindow?.(win)),
      });
    }
    if (input.onClosePluginWindow) {
      pluginWindowItems.push({
        key: `plugin-window-close-${runtimeKey}`,
        value: `${t('commandPalette.keywords.pluginWindow')} close 关闭 ${displayTitle} ${win.pluginId ?? ''} ${win.windowKey}`,
        label: t('commandPalette.actions.closePluginWindow', { title: displayTitle }),
        icon: X,
        dataSlot: `command-item-close-plugin-window-${win.windowKey}`,
        onSelect: () => input.runAndClose(() => input.onClosePluginWindow?.(win)),
      });
    }
  }

  if (openPluginWindows.length > 1 && input.onCloseAllPluginWindows) {
    pluginWindowItems.push({
      key: 'plugin-windows-close-all',
      value: `${t('commandPalette.keywords.closeAllPluginWindows')} ${t('commandPalette.actions.closeAllPluginWindows', { count: openPluginWindows.length })}`,
      label: t('commandPalette.actions.closeAllPluginWindows', {
        count: openPluginWindows.length,
      }),
      icon: X,
      iconClassName: 'text-destructive',
      dataSlot: 'command-item-close-all-plugin-windows',
      onSelect: () => input.runAndClose(() => input.onCloseAllPluginWindows?.()),
    });
  }

  return { rightSideItems, pluginWindowItems, workbenchItems, nodeItems };
}
