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
import { extractProjectName } from '@/lib/format';
import type { NodeConnectionEntry } from '@/stores/connection.store';
import {
  RIGHT_SIDE_MODULES,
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
  board: Kanban,            // 看板任务视图
  terminal: SquareTerminal, // 集成终端
  browser: Globe,           // 内置预览浏览器
};

// 动效档位静态配置（含菜单文案与切换后的提示标签）。
const MOTION_OPTIONS: ReadonlyArray<{
  mode: Exclude<MotionMode, 'system'>;
  label: string;
  toastLabel: string;
  icon: CommandIconComponent;
}> = [
  { mode: 'full', label: '动效档位：完整动效', toastLabel: '完整动效', icon: Sparkles },
  { mode: 'reduced', label: '动效档位：减弱动效', toastLabel: '减弱动效', icon: Gauge },
  { mode: 'off', label: '动效档位：关闭动效', toastLabel: '关闭动效', icon: CircleOff },
];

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
): CommandSessionItemMeta {
  const alias = localSessionAliases[session.sessionId]?.trim();
  const title = alias || session.title?.trim() || '未命名对话';
  const projectName = session.workspaceRoot
    ? extractProjectName(session.workspaceRoot)
    : '未绑定工作区';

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
  const rightSideItems: CommandActionItem[] = [
    ...RIGHT_SIDE_MODULES.map((mod) => ({
      key: mod.id,
      value: `打开右侧面板 ${mod.label} ${mod.id} ${mod.description}`,
      label: `打开 ${mod.label}`,
      icon: MODULE_ICONS[mod.id],
      trailingTag: mod.id,
      onSelect: () => input.runAndClose(() => input.openModuleInPane(0, mod.id)),
    })),
    {
      key: 'board-placement',
      value: '看板 实况看板 外部悬浮 停靠右侧 board placement',
      label: input.boardPlacement === 'floating' ? '看板：停靠右侧' : '看板：切换外部悬浮',
      icon: Kanban,
      onSelect: () => input.runAndClose(() => {
        const placement = input.boardPlacement === 'floating' ? 'embedded' : 'floating';
        input.setBoardPlacement(placement);
        if (placement === 'embedded') input.openModuleInPane(0, 'board');
      }),
    },
    ...(input.createWorkspaceShell ? [{
      key: 'terminal-new-shell',
      value: '终端 新建工作区 Shell terminal',
      label: '终端：新建工作区 Shell',
      icon: SquareTerminal,
      onSelect: () => input.runAndClose(() => {
        input.openModuleInPane(0, 'terminal');
        input.createWorkspaceShell?.();
      }),
    }] : []),
    {
      key: 'right-split',
      value: '切换右侧面板一分二 上下双面板 split right side',
      label: input.rightSplit ? '合并右侧面板（关闭一分二）' : '切换右侧面板一分二（上下双面板）',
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
      value: '展开 收起 右侧面板 toggle right side',
      label: input.rightOpen ? '收起右侧面板' : '展开右侧面板',
      icon: input.rightOpen ? PanelRightClose : PanelRightOpen,
      shortcut: input.shortcutRight,
      onSelect: () => input.runAndClose(input.toggleRight),
    },
  ];

  const workbenchItems: CommandActionItem[] = [
    {
      key: 'open-automations',
      value: '自动化 定时任务 调度 分支触发 外部回调 automation schedule cron webhook',
      label: '打开自动化管理',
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
            input.pushToast('请先连接设备后再管理自动化', 'warning');
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'open-usage',
      value: '用量 额度 订阅额度 剩余配额 消耗统计 usage quota tokens cost',
      label: '查看用量与订阅额度',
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
            input.pushToast('请先连接设备后再查看用量', 'warning');
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'open-market',
      value: '市场 应用市场 插件市场 发现 扩展 MCP 技能 market store marketplace plugins',
      label: '打开市场（发现扩展与技能）',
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
            input.pushToast('请先连接设备后再打开市场', 'warning');
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'open-market-installed',
      value: '已安装 插件 信任 MCP 服务 托管技能 market installed plugins mcp skills',
      label: '打开市场 · 已安装（插件 / MCP / 技能）',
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
            input.pushToast('请先连接设备后再打开市场', 'warning');
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'toggle-theme',
      value: '切换明暗主题 日和竹影 墨竹夜露 theme dark light',
      label:
        input.resolvedTheme === 'dark'
          ? '切换至日和竹影（浅色主题）'
          : '切换至墨竹夜露（暗色主题）',
      icon: input.resolvedTheme === 'dark' ? Sun : Moon,
      onSelect: () =>
        input.runAndClose(() => {
          const next = input.resolvedTheme === 'dark' ? 'light' : 'dark';
          input.setTheme(next);
          input.pushToast(
            next === 'dark' ? '已切换至墨竹夜露（暗色主题）' : '已切换至日和竹影（浅色主题）',
          );
        }),
    },
    {
      key: 'toggle-sidebar',
      value: '折叠 展开 侧边栏 toggle sidebar',
      label: input.sidebarOpen ? '折叠左侧边栏' : '展开左侧边栏',
      icon: input.sidebarOpen ? PanelLeftClose : PanelLeftOpen,
      shortcut: input.shortcutSidebar,
      onSelect: () => input.runAndClose(input.toggleSidebar),
    },
    ...MOTION_OPTIONS.map(({ mode, label, toastLabel, icon }) => ({
      key: mode,
      value: `切换动效档位 ${label} motion ${mode}`,
      label,
      icon,
      selected:
        input.motionMode === mode ||
        (input.motionMode === 'system' && input.resolvedMotionMode === mode),
      onSelect: () =>
        input.runAndClose(() => {
          input.setMotionMode(mode);
          input.pushToast(`动效档位已切换为：${toastLabel}`);
        }),
    })),
  ];

  const nodeItems: CommandActionItem[] = [
    ...input.nodes.map((node) => {
      const isActive = node.nodeId === input.activeNodeId;
      return {
        key: node.nodeId,
        value: `切换节点 ${node.label} ${node.nodeId} ${node.hostname ?? ''}`,
        label: `节点：${node.label}`,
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
      value: '设备与连接 节点与连接 设置 connect devices daemon hub remote local',
      label: '打开设备与连接',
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
      value: '偏好设置 设置 外观 字体 项目 设备 settings appearance fonts harnesses models devices',
      label: '打开偏好设置',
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
            input.pushToast('请先连接节点后再打开偏好设置', 'warning');
            input.navigateTo({ to: '/connect' });
          }
        }),
    },
    {
      key: 'open-diagnostics-modal',
      value: '诊断 系统诊断 排障 守护进程 diagnostics debug pid socket',
      label: '系统诊断与排障详情',
      icon: Activity,
      dataSlot: 'command-item-diagnostics',
      onSelect: () => input.runAndClose(input.openDiagnosticsModal),
    },
    {
      key: 'open-export-logs-modal',
      value: '导出日志 诊断日志 日志 日志包 报错 反馈 export logs zip',
      label: '导出诊断日志',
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
