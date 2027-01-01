/**
 * `[Renderer]` 桌面壳层主题、动效、侧栏、右侧双分栏与全局遮挡状态类型定义。
 */

import type { BoardCardId } from '@shared/board-preferences';
import type {
  AiOutputLocalePreference,
  SupportedLocale,
  UiLanguagePreference,
} from '@shared/i18n/index';
import type { TimelineDisplayMode } from '@shared/types/preferences';

import type {
  AmbientBackgroundMode,
  CodeFontScale,
  ColorPalette,
  DesktopFontPreferences,
  DesktopPreferences,
  FontPreferenceValue,
  LocalRuntimeLaunchMode,
  MarkdownReadingScale,
  NotificationPreferences,
  NotificationPreferencesPatch,
  PersistedRightPaneState,
  PluginChromeModeDto,
  PluginRegisteredViewDto,
  PluginSurfaceActivationDto,
  PluginUiNavigateTargetDto,
  RightSideFsViewMode,
  RightSideModuleId,
  RunningSendModePreference,
} from '@shared/types/index';
import type { FontDomain, ResolvedFontState } from '@/lib/fonts';

// ==============================
// 共享基础类型重导出
// ==============================

export type {
  AiOutputLocalePreference,
  AmbientBackgroundMode,
  CodeFontScale,
  ColorPalette,
  DesktopFontPreferences,
  FontDomain,
  FontPreferenceValue,
  LocalRuntimeLaunchMode,
  MarkdownReadingScale,
  ResolvedFontState,
  RightSideModuleId,
  RightSideFsViewMode,
  RunningSendModePreference,
  PersistedRightPaneState,
  SupportedLocale,
  UiLanguagePreference,
};

// ==============================
// 导出主题、动效与标签标识类型
// ==============================

/** 用户可配置的主题偏好模式。 */
export type ThemeMode = 'dark' | 'light' | 'system';

/** 解析系统偏好后实际生效的主题取值。 */
export type ResolvedTheme = 'dark' | 'light';

/** 用户可配置的动效减弱偏好模式。 */
export type MotionMode = 'system' | 'full' | 'reduced' | 'off';

/** 解析窗口可见性与系统设置后实际应用的动效等级。 */
export type ResolvedMotionMode = 'full' | 'reduced' | 'off';

/** 右侧栏注册插件页签的标准化前缀标识符，固定形如 `plugin:<pluginId>`。 */
export type PluginTabId = `plugin:${string}`;

/** 右侧栏分栏支持打开的标签页标识（内置模块或已注册插件页签）。 */
export type RightSideTabId = RightSideModuleId | PluginTabId;

/** 插件通过 `ui.right_side@v1` 声明展开全高详情 Sheet 的交互策略。 */
export type PluginSheetPolicy = 'locked-compact' | 'sheet-on-select' | 'sheet-on-open';

/** 右侧内置模块在右侧栏展开全高详情 Sheet 的交互策略（含内置独有的可选大屏 `sheet-optional`）。 */
export type RightModuleSheetPolicy = 'sheet-on-select' | 'sheet-optional' | 'locked-compact';

/** 侧边栏单条对话行的互斥状态指示灯枚举，优先级由高到低依次为 `approval_needed > running > failed > unread > idle`。 */
export type SidebarSessionIndicator = 'approval_needed' | 'running' | 'failed' | 'unread' | 'idle';

/** 侧边栏顶部三段式会话类型筛选枚举（全部 / 自由对话 / 项目）。 */
export type SidebarKindFilter = 'all' | 'free' | 'project';

/** 左侧边栏列表组织视角：按状态流优先级（默认）、按虚拟工作区分组或仅查看纯自由对话。 */
export type SidebarViewMode = 'status' | 'workspace' | 'free';

/** 右侧 Git 变更视图组织模式：类 GitHub 压缩文件树（默认）或扁平列表。 */
export type GitChangesViewMode = 'tree' | 'list';

/** 设置分类所属作用域：`'app'` 为本机桌面端/浏览器生效，`'device'` 为随目标设备服务联动。 */
export type SettingsScope = 'app' | 'device';

/** 「插件、MCP 与指令」页内顶栏分段子页签标识。 */
export type ExtensionsSubTabId = 'plugins' | 'mcp' | 'skills' | 'instructions';

/** 设置中心的一级分类标识（共 15 项；含设备专属 `'marketplace'` 应用市场总控与 `'proxy'` 网络代理，见 `design/0087`、`design/0089`）。 */
export type SettingsSectionId =
  | 'appearance'
  | 'typography'
  | 'shortcuts'
  | 'notifications'
  | 'models'
  | 'agents'
  | 'advanced'
  | 'marketplace'
  | 'instructions'
  | 'conversations'
  | 'browser'
  | 'computer'
  | 'proxy'
  | 'devices'
  | 'about';

/** 历史设置分类别名（向后兼容深链与外部入口：`fonts -> typography`、`harnesses -> agents`、`extensions -> instructions`、`projects -> conversations`）。 */
export type LegacySettingsSectionAlias = 'fonts' | 'harnesses' | 'extensions' | 'projects';

/** 打开或切换设置大卡片时接受的分类标识（含历史兼容别名）。 */
export type SettingsSectionInput = SettingsSectionId | LegacySettingsSectionAlias;

// ==============================
// 导出通知、模块与插件槽位模型
// ==============================

/** 全局 Toast 轻提示严重级别枚举（5 级语义，含固定完成绿 `success` 与原位异步态 `loading`）。 */
export type UiToastLevel = 'info' | 'success' | 'warning' | 'error' | 'loading';

/** 全局 Toast 尾部快捷行动按钮定义（如归档「撤销」、拖拽「撤回」、失败「重试」）。 */
export interface UiToastAction {
  /** 按钮面向用户的简短动词文案。 */
  readonly label: string;
  /** 点击回调，支持同步或异步 Promise（`dismissOnClick: false` 时自动启用防连点 `pending` 态）。 */
  readonly onClick: () => void | Promise<void>;
  /** 点击后是否自动关闭当前 Toast，默认 `true`。 */
  readonly dismissOnClick?: boolean;
}

/** 全局 Toast 轻提示条目数据结构（对应 `design/0099`）。 */
export interface UiToast {
  /** 自动生成的本地唯一提示 ID。 */
  readonly id: string;
  /** 提示严重级别。 */
  readonly level: UiToastLevel;
  /** 向用户展示的主提示正文内容。 */
  readonly message: string;
  /** 可选简洁副文说明（最多 2 行，严禁工程黑话）。 */
  readonly description?: string;
  /** 显式附加的排障详情（渲染前须经脱敏守卫处理，展开时自动锁停倒计时）。 */
  readonly errorDetail?: string;
  /** 对接 `design/0079` 结构化错误的原因码。 */
  readonly errorReason?: string | null;
  /** 对接 `design/0079` 结构化错误的本地化模板参数。 */
  readonly errorMetadata?: Readonly<Record<string, string>> | null;
  /** 可选尾部快捷动作按钮（带动作的定时条目在底沿显示 1.5px 同心倒计时微丝）。 */
  readonly action?: UiToastAction;
  /** 仅在用户主动点击关闭按钮或滑动消除时触发的回调（定时器到期、程序移除与队列淘汰均不触发）。 */
  readonly onUserDismiss?: () => void;
  /** 自动关闭时长（毫秒）；`<= 0` 表示不自动关闭；`undefined` 时按 `level` 与 `action` 推导。 */
  readonly durationMs?: number;
  /** 同类提示去重键；命中在场条目时移至队列末尾刷新计时并递增 `repeatCount`。 */
  readonly dedupeKey?: string;
  /** 经 `dedupeKey` 合并累加的重复触发次数（初始为 `1`）。 */
  readonly repeatCount: number;
  /** 创建该提示时的 Unix 毫秒时间戳。 */
  readonly createdUnixMs: number;
  /** 最近一次创建、去重刷新或原位更新时的 Unix 毫秒时间戳（作为单调计时器重置锚点）。 */
  readonly updatedUnixMs: number;
}

/** 调用 {@link UiStoreState.pushToast} 时的扩展对象入参。 */
export interface PushToastOptions {
  /** 向用户展示的主提示正文内容。 */
  readonly message: string;
  /** 提示严重级别，默认 `'info'`。 */
  readonly level?: UiToastLevel;
  /** 可选简洁副文说明。 */
  readonly description?: string;
  /** 可选尾部快捷动作按钮。 */
  readonly action?: UiToastAction;
  /** 仅在用户主动点击关闭按钮或滑动消除时触发的回调。 */
  readonly onUserDismiss?: () => void;
  /** 自动关闭时长（毫秒）；`<= 0` 表示不自动关闭；缺省按 `level` 与 `action` 自动推导。 */
  readonly durationMs?: number;
  /** 同类提示去重键。 */
  readonly dedupeKey?: string;
  /** 可选显式排障详情（渲染与复制前须经脱敏清洗）。 */
  readonly errorDetail?: string;
  /** 可选结构化错误原因码（`design/0079`）。 */
  readonly errorReason?: string | null;
  /** 可选结构化错误参数映射（`design/0079`）。 */
  readonly errorMetadata?: Readonly<Record<string, string>> | null;
}

/** 调用 {@link UiStoreState.updateToast} 原位更新在场 Toast 时的局部补丁。 */
export type UpdateToastPatch = Partial<Omit<PushToastOptions, 'dedupeKey'>>;

/** 右侧栏内置功能模块的元数据描述。 */
export interface RightSideModuleMeta {
  /** 内置模块唯一标识。 */
  readonly id: RightSideModuleId;
  /** 标签栏与启动台展示的中文标题。 */
  readonly label: string;
  /** 启动台卡片中展示的简短能力说明。 */
  readonly description: string;
  /** 对应 Lucide 图标语义名称。 */
  readonly lucideIcon:
    | 'git-branch'
    | 'folder-tree'
    | 'layers'
    | 'activity'
    | 'kanban'
    | 'square-terminal'
    | 'globe';
  /** 该内置模块的详情 Sheet 展开策略（选中即弹 / 按需可选大屏 / 紧凑常驻）。 */
  readonly policy: RightModuleSheetPolicy;
  /** 是否属于 v2 后置设计阶段引入的模块能力。 */
  readonly postDesign: boolean;
}

/**
 * 插件通过 `ui.right_side@v1` 声明注册的 Sheet 扩展契约（对应 `spec/0005` 与 `design/0014 §4.1`）。
 */
export interface PluginRightSideSheetConfig {
  /** 插件是否允许弹出右侧 Sheet 详情层。 */
  readonly enabled: boolean;
  /** 触发 Sheet 展开与折叠的策略。 */
  readonly policy: PluginSheetPolicy;
  /**
   * 期望占视口宽度的默认比例，宿主会自动限幅至 `[0.45, 0.80]`（缺省为 `0.75`）。
   */
  readonly defaultWidthRatio?: number;
}

/**
 * 归一化后存储在 {@link UiStoreState.rightSidePluginSlots} 中的右侧栏插件槽位配置。
 */
export interface RightSidePluginSlot {
  /** 插件唯一标识（未带 `plugin:` 前缀）。 */
  readonly pluginId: string;
  /** 标准化后的页签标识 `plugin:<pluginId>`。 */
  readonly tabId: PluginTabId;
  /** 当为 `false` 时，插件严禁出现在右侧栏 Tab、加号菜单或启动台中。 */
  readonly register: boolean;
  /** 右侧栏页签与启动台展示标题。 */
  readonly title: string;
  /** 可选功能描述文案。 */
  readonly description?: string;
  /** 可选图标名称或资源标识。 */
  readonly icon?: string;
  /** 归一化后的 Sheet 展开配置。 */
  readonly sheet: PluginRightSideSheetConfig;
  /** 面板外壳边距模式（`'default'` 标准内边距 | `'edge'` 全出血无缝，归一化默认 `'default'`，`design/0078`）。 */
  readonly chromeMode?: PluginChromeModeDto;
  /** 切离页签时是否纳入右侧栏轻量保活池（归一化默认 `false`，`design/0078`）。 */
  readonly keepAlive?: boolean;
  /** 插件预声明的紧凑与 Sheet 视图蓝图清单（归一化默认 `[]`，`design/0078`）。 */
  readonly registeredViews?: readonly PluginRegisteredViewDto[];
  /** 插件是否支持实况看板「状态」分组会话级登记（归一化默认 `false`，`design/0078`）。 */
  readonly supportsBoardTracking?: boolean;
  /** 可选右侧栏声明式激活规则（未下发表示旧版守护进程，消费者默认仅对话内可用，`design/0102`）。 */
  readonly activation?: PluginSurfaceActivationDto;
}

/** {@link RightSidePluginSlot} 的同义导出别名。 */
export type PluginRightSideSlot = RightSidePluginSlot;

/**
 * 调用 `registerRightSidePluginSlot` 注册或更新插件槽位时传入的原始输入结构。
 */
export interface RightSidePluginSlotInput {
  /** 插件唯一标识。 */
  readonly pluginId: string;
  /** 是否注册展示到右侧栏。 */
  readonly register: boolean;
  /** 页签展示标题（为空时回退为 `pluginId`）。 */
  readonly title: string;
  /** 可选插件说明文本。 */
  readonly description?: string;
  /** 可选图标标识。 */
  readonly icon?: string;
  /** 可选的局部 Sheet 配置，由宿主补齐默认策略与限幅比例。 */
  readonly sheet?: Partial<PluginRightSideSheetConfig>;
  /** 可选面板外壳边距模式（缺省 `'default'`）。 */
  readonly chromeMode?: PluginChromeModeDto;
  /** 可选是否纳入右侧栏轻量保活池（缺省 `false`）。 */
  readonly keepAlive?: boolean;
  /** 可选预声明视图蓝图清单（缺省 `[]`）。 */
  readonly registeredViews?: readonly PluginRegisteredViewDto[];
  /** 可选是否支持实况看板状态登记（缺省 `false`）。 */
  readonly supportsBoardTracking?: boolean;
  /** 可选右侧栏声明式激活规则（`design/0102`）。 */
  readonly activation?: PluginSurfaceActivationDto;
}

/**
 * 调用 {@link UiStoreState.openPluginInPane} 一步激活插件视图并触发 0ms 乐观展开的可选参数（`design/0078`）。
 */
export interface OpenPluginInPaneOptions {
  /** 目标激活视图 ID（如 `'pr-owner/repo#251'`）；写入分栏 `selectedItemPath`。 */
  readonly viewId?: string;
  /** 是否在打开插件标签的同时同步展开右侧宽屏 Sheet（仍受 `locked-compact` 策略约束）。 */
  readonly openSheet?: boolean;
  /** 0ms 乐观 Sheet 主标题快照（不等后端 RPC 立即呈现）。 */
  readonly optimisticTitle?: string;
  /** 0ms 乐观 Sheet 副标题快照。 */
  readonly optimisticSubtitle?: string;
  /** 0ms 乐观 Sheet 骨架屏形态（如 `'diff'`、`'commits'`、`'thread'`）。 */
  readonly skeletonKind?: string;
  /** 可选规范化外部链接（用于标签拖拽入对话与看板登记）。 */
  readonly canonicalUrl?: string;
  /** 可选插件实体目标键（如 `'pr:owner/repo#973'`）。 */
  readonly targetKey?: string;
  /** 可选初始实体类别（如 `'pr'` / `'issue'` / `'run'` / `'commit'`）。 */
  readonly entityKind?: string;
  /** 可选初始实体状态（如 `'open'` / `'merged'` / `'closed'` / `'draft'` / `'success'` / `'failure'`）。 */
  readonly entityState?: string;
}

/**
 * 最近一次经 {@link UiStoreState.executePluginNavigateTarget} 执行成功的宿主原生面板跳转记录。
 */
export interface ExecutedPluginNavigateRecord extends PluginUiNavigateTargetDto {
  /** 经授权挂载上下文解析后的物理工作区根目录（单仓未绑定时可为空串）。 */
  readonly resolvedRoot: string;
  /** 单调递增跳转序号，支持同一路径/行号重复跳转重新定位。 */
  readonly nonce: number;
}

// ==============================
// 导出分栏、遮挡与 Store 契约
// ==============================

/** 右侧文件面板当前有效的三种规范视图模式（旧值 `'content'` 在写入与水合时自动归一化为 `'source'`）。 */
export type CanonicalRightSideFsViewMode = 'source' | 'diff' | 'render';

/** 实况看板的双栖承载形态（`design/0011`）。 */
export type BoardPlacement = 'embedded' | 'floating';

/** 右侧文件系统多文件预览标签项（支持单击预览替换与双击固定常驻）。 */
export interface RightFileTabEntry {
  /** 归属工作区物理根路径（多挂载场景下按根路径隔离，外部临时文件固定使用 `EXTERNAL_WORKSPACE_ROOT`）。 */
  readonly root: string;
  /** 相对工作区根的规范 POSIX 文件路径；外部临时文件为规范绝对或 `~/` 路径。 */
  readonly path: string;
  /** 是否已固定为常驻标签（`false` 为单击触发的临时预览槽位）。 */
  readonly pinned: boolean;
  /** 该文件标签记忆的预览模式（源码 / Diff / 渲染）。 */
  readonly mode: CanonicalRightSideFsViewMode;
  /** 是否为当前选中仓库之外的外部临时只读文件标签。 */
  readonly isExternal?: boolean;
}

/** 右侧插件多视图详情标签项（按规范化唯一实体键去重，避免同一 PR/Issue/Commit/Run 重复开 Tab）。 */
export interface RightPluginViewTabEntry {
  /** 归属插件唯一标识（如 `'verdor-github'`）。 */
  readonly pluginId: string;
  /** 归一化后的唯一实体键（如 `'entity:owner/repo#973'`、`'commit:owner/repo@8a96102'`、`'run:owner/repo#9001'`）。 */
  readonly entityKey: string;
  /** 当前绑定到插件后端的规范视图 ID（如 `'pr-owner/repo#973'`）。 */
  readonly viewId: string;
  /** 可选乐观或实时水合的展示标题。 */
  readonly title?: string;
  /** 可选副标题或来源说明。 */
  readonly subtitle?: string;
  /** 可选实时实体状态（如 `'open'` / `'merged'` / `'closed'` / `'draft'` / `'success'` / `'failure'`）。 */
  readonly entityState?: string;
  /** 可选实时实体类型覆盖（如 `'pr'` / `'issue'`）。 */
  readonly entityKind?: string;
  /** 可选规范化外部 URL（用于从标签拖入对话或看板引用，兼容自建企业域名）。 */
  readonly canonicalUrl?: string;
  /** 可选插件实体目标键（如 `'pr:owner/repo#973'`）。 */
  readonly targetKey?: string;
}

/**
 * 右侧浮层单张卡片分栏的运行时状态（上/左主卡片为 `panes[0]`，分屏副卡片为 `panes[1]`）。
 */
export interface RightPaneState {
  /** 当前分栏已打开的内置模块页签有序列表。 */
  openTabs: RightSideModuleId[];
  /** 当前激活的内置模块页签；处于 Launchpad 空台或激活插件页签时可为 `null`。 */
  activeTab: RightSideModuleId | null;
  /** 当前分栏已打开的已注册插件页签列表（`plugin:<plugin-id>`）。 */
  openPluginTabs: PluginTabId[];
  /** 当前激活的插件页签标识；与内置 `activeTab` 渲染互斥。 */
  activePluginTabId: PluginTabId | null;
  /** 文件系统模块当前已打开的多文件标签列表（支持预览替换与双击固定）。 */
  openFileTabs: RightFileTabEntry[];
  /** 插件模块当前已打开的多视图详情标签列表（按唯一实体键跨入口去重）。 */
  openPluginViewTabs?: RightPluginViewTabEntry[];
  /** 各插件最近一次激活的详情视图 ID 记忆映射（跨模块切走后再点回该插件时自动恢复详情上下文，显式收起回列表时清空）。 */
  lastActivePluginViewByPlugin?: Readonly<Record<string, string>>;
  /** 是否已弹出全高自适应 Sheet 覆盖层。 */
  sheetOpen: boolean;
  /** 用户拖拽 Sheet 左缘后记录的自定义宽度；为 `null` 时按视口自适应占满默认宽（内置 3/4 屏或插件 `defaultWidthRatio`）。 */
  customSheetWidth: number | null;
  /** 当前选中用于在 Sheet 中审阅或预览的文件/条目路径。 */
  selectedItemPath: string | null;
  /** 当前选中文件/条目归属的工作区根路径（多项目纵向列示时精确区分不同仓库下的同名相对路径）。 */
  selectedItemRoot?: string | null;
  /** 文件与 Diff 视图当前展示模式（源码 / Diff 对比 / 渲染预览）。 */
  fsViewMode: CanonicalRightSideFsViewMode;
  /** 文件或变更列表的搜索过滤关键字。 */
  fsFilter: string;
}

/**
 * 用于纯函数推导全局浮层或兄弟分栏是否遮挡原生嵌入视图（如 `WebContentsView`）的只读快照。
 */
export interface OverlayOcclusionSnapshot {
  /** 全局命令面板（`⌘K`）是否打开。 */
  readonly commandPaletteOpen: boolean;
  /** 设置悬浮大卡片模态窗是否打开。 */
  readonly settingsModalOpen?: boolean;
  /** 编辑对话弹窗是否打开。 */
  readonly editSessionModalId?: string | null;
  /** 文件预览应用内最大化聚焦浏览中的目标分栏索引（纯运行时态，`null` 表示未最大化）。 */
  readonly filePreviewMaximizedPane?: 0 | 1 | null;
  /** 当前打开的 Popover 浮层引用计数。 */
  readonly popoverOpenCount: number;
  /** 当前打开的模态对话框引用计数。 */
  readonly modalOpenCount: number;
  /** 是否正在拖拽右侧栏边框调整宽度或分栏比例。 */
  readonly rightDragging: boolean;
  /** 链接或文件悬浮预览卡片（HoverCard）是否打开。 */
  readonly hoverCardOpen: boolean;
  /** 右侧栏当前是否处于 1:2 上下分栏模式。 */
  readonly rightSplit: boolean;
  /** 右侧双分栏状态元组。 */
  readonly panes: readonly [RightPaneState, RightPaneState];
}

/**
 * 界面壳层与全局偏好状态库（`useUiStore`）的状态字段与操作契约。
 */
export interface UiStoreState {
  /** 当前配置的主题模式。 */
  theme: ThemeMode;
  /** 经系统偏好解析后的当前有效主题。 */
  resolvedTheme: ResolvedTheme;
  /** 当前界面配色方案（`'qinqi'` 琴漆朱批，默认 / `'moon'` 月下竹影），与 {@link theme} 正交组合。 */
  colorPalette: ColorPalette;
  /** 当前配置的界面显示语言偏好（`'system' | 'zh-CN' | 'en-US'`）。 */
  uiLanguage: UiLanguagePreference;
  /** 解析系统偏好后当前实际生效的规范语言标识（`'zh-CN' | 'en-US'`）。 */
  resolvedLocale: SupportedLocale;
  /** 每次界面语言热切换成功后递增的单调序号，供插件 SDUI 视图重载联动。 */
  localeChangeSeq: number;
  /** 当前配置的动效模式。 */
  motionMode: MotionMode;
  /** 结合窗口可见性与系统偏好解析后的有效动效等级。 */
  resolvedMotionMode: ResolvedMotionMode;

  /** 左侧浮动导航栏是否处于固定展开态。 */
  sidebarOpen: boolean;
  /** 左侧边栏当前宽度（像素）。 */
  sidebarWidth: number;
  /** 左侧边栏收起状态下是否正通过鼠标悬停触发 Hover Peek 预览。 */
  sidebarPeekOpen: boolean;
  /** 左侧边栏搜索过滤关键词。 */
  sidebarQuery: string;
  /** 左侧边栏列表组织视角（状态优先级流 / 虚拟工作区分组 / 自由对话）。 */
  sidebarViewMode: SidebarViewMode;
  /** 侧边栏「分组」视图每个分组默认先展示的对话条数上限（`0` 表示全部显示，`3`–`20` 为分批载入条数，默认 `5`）。 */
  sidebarWorkspaceGroupLimit: number;
  /** 侧边栏「分组」视图用户自定义拖拽排列的工作区/项目分组顺序列表。 */
  sidebarWorkspaceOrder: string[];
  /** 左侧边栏三段类型筛选（全部 / 自由对话 / 项目）。 */
  sidebarKindFilter: SidebarKindFilter;
  /** 左侧边栏按特定仓库细筛的仓库名或标识（空表示全部项目）。 */
  sidebarRepoFilter: string | null;
  /** 已置顶对话 ID 列表（严禁对项目/文件夹进行置顶）。 */
  pinnedSessionIds: string[];
  /** 本地会话别名映射表（当后端未实现元数据修改接口时作为本地回退）。 */
  localSessionAliases: Record<string, string>;
  /** 各会话最新已读序列号映射表，用于推导未读小圆点指示器。 */
  sessionReadSeq: Record<string, number>;

  /** v2 右侧浮层容器整体展开状态。 */
  rightOpen: boolean;
  /** 右侧 Git 变更面板列表组织模式（类 GitHub 压缩文件树或扁平列表，默认 `'tree'`，持久化至本地存储）。 */
  gitChangesViewMode: GitChangesViewMode;
  /** 右侧基础模式宽度（像素，>= 340）。 */
  rightBaseWidth: number;
  /** 右侧栏是否启用上下 1:2 分栏模式。 */
  rightSplit: boolean;
  /** 上下分栏高度比例（限幅 `[0.28, 0.72]`）。 */
  splitRatio: number;
  /** 实况看板承载形态（内嵌右侧 Tab 或外部悬浮于主对话区）。 */
  boardPlacement: BoardPlacement;
  floatingBoardVisible: boolean;
  /** 实况看板窄屏覆盖态是否临时收束为 36px 单行微缩胶囊（纯运行时会话态，不落盘）。 */
  floatingOverlayCompact: boolean;
  /** 实况看板窄屏覆盖悬浮高度百分比（限幅 `[20, 85]`，默认 `30`）。 */
  floatingOverlayHeightPct: number;
  /** 实况看板外部悬浮宽度像素值（限幅 `[300, 520]`，默认 `356`）。 */
  floatingBoardWidthPx: number;
  /** 内嵌与悬浮共享的活动卡顺序。 */
  boardCardOrder: readonly BoardCardId[];
  /** 活动状态最大显示条数。 */
  boardStatusLimit: number;
  /** 新 SubAgent 出现触发看板被动打开与智能体卡片展开的单调递增信号序号。 */
  subagentRevealSeq: number;
  /** 新对话开启触发右侧实况看板自动弹出编排的单调递增信号序号（仅运行时，不持久化）。 */
  sessionBoardRevealSeq: number;
  /** 冷启动自动连接完成进入工作台时的一次性 Act II 三段入场编排标志（仅运行时，不持久化）。 */
  startupIntroPending: boolean;
  /** 右侧双分栏状态数组 `[pane0, pane1]`。 */
  panes: [RightPaneState, RightPaneState];
  /** 最近一次跨分栏页签迁移信号（供 `useBrowserStore` 等订阅者区分关闭与跨栏转移）。 */
  lastTabTransfer: {
    readonly from: 0 | 1;
    readonly to: 0 | 1;
    readonly tabId: RightSideTabId;
    readonly promotedFromSplit: boolean;
    readonly kind?: 'move' | 'close-collapse';
    readonly seq: number;
  } | null;

  /** 已注册的 `ui.right_side@v1` 插件槽位字典，键为 `plugin:<plugin-id>`。 */
  rightSidePluginSlots: Record<string, RightSidePluginSlot>;
  /** 右侧栏当前所处的宿主路由语境（`'welcome'` 欢迎首页或 `'session'` 对话会话，`design/0102`）。 */
  rightSideContextKind: 'session' | 'welcome';
  /** 最近一次由插件 `ui:navigate` 触发的原生 `files` / `git` 面板安全跳转记录（不持久化）。 */
  lastPluginNavigateTarget: ExecutedPluginNavigateRecord | null;

  /** 全局命令面板（`⌘K`）打开状态。 */
  commandPaletteOpen: boolean;
  /** L3 按需系统诊断与排障详情弹窗打开状态（不持久化）。 */
  diagnosticsModalOpen: boolean;
  /** 设置「关于与更新」诊断日志导出弹层打开状态（不持久化，`design/0077`）。 */
  exportLogsModalOpen: boolean;
  /** 设置悬浮大卡片是否打开（纯运行时交互态，不持久化）。 */
  settingsModalOpen: boolean;
  /** 设置悬浮大卡片当前激活的一级分类（默认 `'appearance'`，不持久化）。 */
  settingsActiveSection: SettingsSectionId;
  /** 「插件、MCP 与指令」当前激活的顶栏子页签（默认 `'plugins'`，不持久化）。 */
  settingsExtensionsTab: ExtensionsSubTabId;
  /** 从搜索或外部入口直达设置大卡片时需滚动并高亮的目标行标识（不持久化）。 */
  settingsFocusRowId: string | null;
  /** 「编辑对话」居中弹窗当前编辑的目标会话 ID（`null` 表示关闭）。 */
  editSessionModalId: string | null;
  /** 打开「编辑对话」弹窗时是否自动展开并聚焦「新建自定义标签」内联表单。 */
  editSessionModalFocusCreateTag: boolean;
  /** 文件预览应用内最大化聚焦浏览中的目标分栏索引（纯运行时交互态，不持久化，`BUG 0178`）。 */
  filePreviewMaximizedPane: 0 | 1 | null;
  /** 活跃 Popover 计数（用于原生嵌入式浏览器冻结遮挡判断）。 */
  popoverOpenCount: number;
  /** 活跃 Modal 对话框计数（用于原生嵌入式浏览器冻结遮挡判断）。 */
  modalOpenCount: number;
  /** 是否正在拖拽左侧边栏边缘。 */
  sidebarDragging: boolean;
  /** 是否正在拖拽右侧浮层边缘。 */
  rightDragging: boolean;
  /** 活跃悬浮预览卡片引用计数（避免多卡交错开合时旧卡关闭误清状态）。 */
  hoverCardOpenCount: number;
  /** 悬浮预览卡片是否处于展示态（由 `hoverCardOpenCount > 0` 派生，不再触发原生浏览器冻结）。 */
  hoverCardOpen: boolean;

  /** 代码与 Diff 预览默认是否自动换行（对应 `design/0015 v2`）。 */
  codeWrap: boolean;
  /** 是否启用公网 Web URL OpenGraph 链接预览卡片（对应 `design/0015`）。 */
  webPreviewEnabled: boolean;
  /** {@link webPreviewEnabled} 的向后兼容镜像字段。 */
  webLinkPreviewEnabled: boolean;
  /** Markdown 阅读字号尺度（对应 `design/0023`）。 */
  markdownScale: MarkdownReadingScale;
  /** 右侧文件面板可写 Markdown 编辑态是否开启 800ms 停顿自动保存（对应 `design/0055`，默认 `true`）。 */
  markdownAutoSave: boolean;
  /** 右侧文件面板可写普通源码编辑态是否开启 1000ms 停顿自动保存（对应 `design/0059`，默认 `false`）。 */
  sourceAutoSave: boolean;
  /** 文件预览打开时右侧文件树是否折叠收纳（`BUG 0178`，默认 `false`，关闭最后文件标签时自动显出不改偏好）。 */
  filesTreeCollapsed: boolean;
  /** 文件预览打开时右侧「工作区项目」文件树面板持久化宽度（像素，限幅 `[220, 560]`，默认 `280`，见 `VerdorDesktop#25`）。 */
  filesTreeWidthPx: number;
  /** 网页类产物沙箱是否开启纯离线模式（`true` 时切断全部外部静态资源访问，默认 `false`）。 */
  artifactWebOfflineOnly: boolean;
  /** 渲染帧率与动效品质档位（`'native'` 原生高刷 / `'balanced'` 均衡节能，见 BUG 0105）。 */
  renderFrameRateMode: import('@shared/types/index').RenderFrameRateMode;
  /** 工作台背景光影模式（`'dynamic'` 动态光影 / `'static'` 静态柔光 / `'off'` 完全关闭）。 */
  ambientBackgroundMode: AmbientBackgroundMode;
  timelineDisplayMode: TimelineDisplayMode;
  timelineRecentCount: number;
  /** 对话运行中提交新消息时的默认发送方式（`'steer'` 插入发送 / `'follow_up'` 排队发送），由设置页直接控制。 */
  runningSendMode: RunningSendModePreference;
  realtimeDeliveryEnabled: boolean;
  /** 主对话与输入区自定义最大宽度像素值（`null` 表示遵循默认 `740px` 基线，持久化至偏好）。 */
  chatContentMaxWidthPx: number | null;
  /** 拖拽主对话容器左右边缘时的实时草稿宽度像素值（纯运行时交互态，不持久化）。 */
  chatContentWidthDraftPx: number | null;
  /** 插件详情页居中正文与回复坞自定义最大宽度像素值（`null` 表示遵循默认 `840px` 基线，持久化至偏好）。 */
  pluginDetailContentMaxWidthPx: number | null;
  /** 拖拽插件详情页居中正文左右边缘时的实时草稿宽度像素值（纯运行时交互态，不持久化）。 */
  pluginDetailContentWidthDraftPx: number | null;
  /** 插件详情双栏展开态右侧语境导航轨持久化宽度像素值（限幅 `[220, 480]`，默认 `280`）。 */
  pluginRailWidthPx: number;
  /** 市场画布右侧详情浮卡持久化宽度像素值（限幅 `[360, 1200]`，默认 `440`）。 */
  marketDetailWidthPx: number;
  /** 三域字体与代码排版持久化偏好快照（对应 `design/0024`）。 */
  fontPreferences: Required<DesktopFontPreferences>;
  /** 解析后的三域字体栈、代码像素尺度与变更版本号快照（对应 `design/0024`）。 */
  resolvedFonts: ResolvedFontState;

  /** 是否已完成首次启动欢迎引导并保存初始接入偏好。 */
  onboardingCompleted: boolean;
  /** 本机守护进程运行时默认启动方式：`'ephemeral'`（直接启动）或 `'persistent'`（后台运行）。 */
  localLaunchMode: LocalRuntimeLaunchMode;
  /** 跨平台系统通知与 macOS 刘海灵动岛偏好配置（`design/0073`）。 */
  notifications: NotificationPreferences;

  /** 与 `rightOpen` 同步维护的 v1 检查器开关兼容镜像。 */
  inspectorOpen: boolean;
  /** 与 `rightBaseWidth` 同步维护的 v1 检查器宽度兼容镜像。 */
  inspectorWidth: number;

  /** 当前桌面窗口是否处于聚焦且屏幕可见态（用于离屏动效节能降频）。 */
  isWindowVisible: boolean;
  /** 当前 Electron 主窗口是否处于系统原生全屏态（用于 macOS 全屏隐藏红绿灯后的顶栏重排）。 */
  isWindowFullscreen: boolean;
  /** 当前 Electron 主窗口是否处于最大化态（用于 Windows/Linux 自绘窗口最大化/还原图标同步）。 */
  isWindowMaximized: boolean;
  /** 当前展示中的 Toast 轻提示队列（时间升序尾部追加，最新位于 `.at(-1)`，上限 10 条）。 */
  toasts: UiToast[];

  /** 从宿主偏好存储水合主题、动效、侧栏与右侧双分栏布局配置，并同步 DOM 属性。 */
  hydrateFromPreferences: () => Promise<DesktopPreferences | null>;
  /** 切换主题模式，同步更新 `document.documentElement` 属性并异步持久化。 */
  setTheme: (theme: ThemeMode) => void;
  /** 切换界面配色方案，同步更新 `html[data-palette]` 与代码高亮色板并异步持久化。 */
  setColorPalette: (palette: ColorPalette) => void;
  /** 热切换界面显示语言：更新 i18next、DOM 语言与标题、主进程菜单/托盘与出站请求头、触发插件视图重载，且仅在本机受管节点写回 Daemon `locale`。 */
  setUiLanguage: (next: UiLanguagePreference) => Promise<void>;
  /** 切换动效模式，同步更新 `document.documentElement` 属性并异步持久化。 */
  setMotionMode: (motionMode: MotionMode) => void;
  /** 切换渲染帧率与动效品质档位（原生高刷 / 均衡节能）并异步持久化。 */
  setRenderFrameRateMode: (mode: import('@shared/types/index').RenderFrameRateMode) => void;
  /** 切换工作台背景光影模式（动态光影 / 静态柔光 / 完全关闭）并异步持久化。 */
  setAmbientBackgroundMode: (mode: AmbientBackgroundMode) => void;
  /** 设置代码与 Diff 预览自动换行开关并异步持久化。 */
  setCodeWrap: (wrap: boolean) => void;
  /** 反转代码与 Diff 预览自动换行开关并异步持久化。 */
  toggleCodeWrap: () => void;
  /** 启用或禁用公网链接 OpenGraph 预览并异步持久化。 */
  setWebPreviewEnabled: (enabled: boolean) => void;
  /** 启用或禁用公网链接 OpenGraph 预览（{@link setWebPreviewEnabled} 的兼容别名）。 */
  setWebLinkPreviewEnabled: (enabled: boolean) => void;
  /** 切换 Markdown 阅读字号尺度并异步持久化。 */
  setMarkdownScale: (scale: MarkdownReadingScale) => void;
  /** 开启或关闭可写 Markdown 编辑态的 800ms 停顿自动保存并异步持久化。 */
  setMarkdownAutoSave: (enabled: boolean) => void;
  /** 开启或关闭可写普通源码编辑态的 1000ms 停顿自动保存并异步持久化。 */
  setSourceAutoSave: (enabled: boolean) => void;
  /** 设置文件预览打开时右侧文件树的折叠收纳偏好并异步持久化（`BUG 0178`）。 */
  setFilesTreeCollapsed: (collapsed: boolean) => void;
  /** 反转文件预览打开时右侧文件树的折叠收纳偏好并异步持久化。 */
  toggleFilesTreeCollapsed: () => void;
  /** 设置右侧「工作区项目」文件树面板宽度（限幅 `[220, 560]`，拖拽中可传 `{ persist: false }` 仅更新内存态）。 */
  setFilesTreeWidthPx: (widthPx: number, options?: { readonly persist?: boolean }) => void;
  /** 将右侧「工作区项目」文件树面板宽度重置回默认值（`280px`）并异步持久化。 */
  resetFilesTreeWidthPx: () => void;
  /** 切换网页类产物纯离线模式并异步持久化至宿主偏好（主进程网络守卫与沙箱策略即时生效）。 */
  setArtifactWebOfflineOnly: (offlineOnly: boolean) => void;
  setTimelineDisplayMode: (mode: TimelineDisplayMode) => void;
  setTimelineRecentCount: (count: number) => void;
  /** 设置对话运行中提交新消息的默认方式（插入发送或排队发送）并异步持久化。 */
  setRunningSendMode: (mode: RunningSendModePreference) => void;
  setRealtimeDeliveryEnabled: (enabled: boolean) => void;
  /** 设置主对话与输入区容器最大宽度像素值（传 `null` 复位为当前风格默认基线）并异步持久化。 */
  setChatContentMaxWidthPx: (widthPx: number | null) => void;
  /** 复位主对话容器宽度为当前风格默认基线并异步持久化。 */
  resetChatContentMaxWidthPx: () => void;
  /** 更新拖拽调宽期间的实时草稿宽度（仅内存态，用于同步所有同宽对话容器，不落盘）。 */
  setChatContentWidthDraftPx: (widthPx: number | null) => void;
  /** 设置插件详情页居中正文自定义最大宽度像素值（传 `null` 复位至默认 `840px`）并异步持久化。 */
  setPluginDetailContentMaxWidthPx: (widthPx: number | null) => void;
  /** 复位插件详情页居中正文宽度为默认 `840px` 并异步持久化。 */
  resetPluginDetailContentMaxWidthPx: () => void;
  /** 更新拖拽插件详情页左右边缘期间的实时草稿宽度（仅内存态，不落盘）。 */
  setPluginDetailContentWidthDraftPx: (widthPx: number | null) => void;
  /** 设置插件详情双栏展开态右侧语境导航轨宽度（限幅 `[220, 480]`，拖拽中可传 `{ persist: false }`）。 */
  setPluginRailWidthPx: (widthPx: number, options?: { readonly persist?: boolean }) => void;
  /** 将插件详情右侧语境导航轨宽度重置回默认值（`280px`）并异步持久化。 */
  resetPluginRailWidthPx: () => void;
  /** 调整市场画布右侧详情浮卡宽度（自动限幅至 `[360, 1200]`）并异步持久化。 */
  setMarketDetailWidthPx: (widthPx: number) => void;
  /** 设置指定语义域（界面 / 对话内容 / 代码）的字体偏好，同步更新 DOM 变量并异步持久化。 */
  setFontPreference: (domain: FontDomain, value: FontPreferenceValue) => void;
  /** 设置软件界面字号（11–16px），同步更新 DOM 变量并异步持久化。 */
  setUiFontSizePx: (px: number) => void;
  /** 设置对话与文档阅读字号（12–20px），同步更新 DOM 变量与兼容尺度并异步持久化。 */
  setProseFontSizePx: (px: number) => void;
  /** 设置代码区域字号（10–18px），同步更新 DOM 变量、文件树行高与终端度量并异步持久化。 */
  setCodeFontSizePx: (px: number) => void;
  /** 将三域字号一键还原为默认像素值（界面 13px / 阅读 15px / 代码 12px），保留自定义字体族。 */
  resetFontSizes: () => void;
  /** 切换代码字号三档尺度（紧凑 / 标准 / 舒展），同步更新 DOM 变量与异构渲染载体并异步持久化。 */
  setCodeFontScale: (scale: CodeFontScale) => void;
  /** 开启或关闭代码连字，同步更新 DOM 变量并异步持久化。 */
  setCodeLigatures: (enabled: boolean) => void;
  /** 内置等宽字体首帧就绪后递增代码字体度量版本号，促使终端与 Diff 校准字符宽度。 */
  bumpCodeFontRevision: () => void;
  /** 将三域字体、代码字号与代码连字一键还原为默认值并异步持久化。 */
  resetFontPreferences: () => void;
  /** 标记是否已完成首次启动欢迎引导并异步持久化。 */
  setOnboardingCompleted: (completed: boolean) => void;
  /** 切换本机运行时默认启动方式（`'ephemeral'` 直接启动 / `'persistent'` 后台运行）并异步持久化。 */
  setLocalLaunchMode: (mode: LocalRuntimeLaunchMode) => void;
  /** 按局部补丁更新并持久化通知偏好配置（自动通过白名单清洗并热刷新主进程通知通道）。 */
  updateNotificationPreferences: (patch: NotificationPreferencesPatch) => void;

  /** 展开或收起左侧固定边栏（展开时自动关闭 Hover Peek）并异步持久化。 */
  setSidebarOpen: (open: boolean) => void;
  /** 反转左侧固定边栏展开状态。 */
  toggleSidebar: () => void;
  /** 调整左侧边栏宽度（自动限幅至 `[220, 340]`）并异步持久化。 */
  setSidebarWidth: (width: number) => void;
  /** 控制侧边栏收起态下的 Hover Peek 预览浮层显隐。 */
  setSidebarPeekOpen: (open: boolean) => void;
  /** 更新左侧边栏对话搜索过滤关键字。 */
  setSidebarQuery: (query: string) => void;
  /** 切换左侧边栏列表组织视角（按状态流或按虚拟工作区分组），并持久化至本地存储。 */
  setSidebarViewMode: (mode: SidebarViewMode) => void;
  /** 切换右侧 Git 变更面板组织模式（文件树或扁平列表），并持久化至本地存储。 */
  setGitChangesViewMode: (mode: GitChangesViewMode) => void;
  /** 设置侧边栏「分组」视图每组默认展示对话条数上限（`0` 表示不限，`3`–`20` 自动限幅）并异步持久化。 */
  setSidebarWorkspaceGroupLimit: (limit: number) => void;
  /** 更新侧边栏「分组」视图自定义项目/工作区分组顺序并异步持久化（自动去重清洗）。 */
  setSidebarWorkspaceOrder: (order: readonly string[]) => void;
  /** 切换左侧边栏三段类型筛选（全部 / 自由对话 / 项目）。 */
  setSidebarKindFilter: (kind: SidebarKindFilter) => void;
  /** 切换左侧边栏按特定项目仓库细筛（传 `null` 清除）。 */
  setSidebarRepoFilter: (repoName: string | null) => void;
  /** 切换指定对话的置顶状态并异步持久化（忽略空白 ID；提供 `nodeId` 时按 `${nodeId}::${sessionId}` 隔离存储）。 */
  togglePinSession: (sessionId: string, nodeId?: string | null) => void;
  /** 直接写入规范化后的已置顶对话顺序表并异步持久化至本地偏好（用于拖拽重排与跨区置顶精确落位，不重复触发服务端元数据 RPC）。 */
  setPinnedSessionIds: (pinnedSessionIds: readonly string[]) => void;
  /** 设置或清除指定对话的本地自定义别名（最大 160 字符）并异步持久化（支持多设备复合键）。 */
  setLocalSessionAlias: (sessionId: string, alias: string, nodeId?: string | null) => void;
  /** 单调递增记录指定会话的已读序号并节流持久化，彻底消除重启回跳与高频流式写盘风暴（支持多设备复合键，BUG 0198）。 */
  markSessionRead: (
    sessionId: string,
    seq: number,
    nodeId?: string | null,
    options?: { readonly immediate?: boolean },
  ) => void;
  /** 立即冲刷待落盘的已读位点队列（用于切离会话、窗口隐藏或退出前保底）。 */
  flushPendingSessionReadSync: () => void;
  /** 会话显式删除时精确移除指定节点对应的已读位点键与待发队列（不误伤已归档或分页外旧会话）。 */
  removeSessionReadSeq: (sessionId: string, nodeId?: string | null) => void;
  /** 按指定节点的最新有效会话 ID 集合严格按节点隔离裁剪本地 `sessionReadSeq`，绝不误删其他设备条目。 */
  pruneSessionReadSeq: (validSessionIds: ReadonlySet<string>, nodeId?: string | null) => void;
  /** 批量标记多条会话为已读并持久化（供「已完成待查看 → 全部已读」调用）。 */
  markSessionsReadBatch: (
    entries: ReadonlyArray<{ sessionId: string; seq: number; nodeId?: string | null }>,
  ) => void;
  /** 将远端会话列表中的持久化 `lastReadSeq` 合并进本地已读映射（取最大值）。 */
  mergeRemoteReadSeqs: (
    entries: ReadonlyArray<{ sessionId: string; seq: number; nodeId?: string | null }>,
  ) => void;
  /** 打开「编辑对话」居中弹窗（支持可选自动展开新建标签表单）。 */
  openEditSessionModal: (sessionId: string, focusCreateTag?: boolean) => void;
  /** 关闭「编辑对话」居中弹窗。 */
  closeEditSessionModal: () => void;

  /** 展开或收起右侧浮层容器（收起时同步折叠所有分栏 Sheet）并异步持久化。 */
  setRightOpen: (open: boolean) => void;
  /** 反转右侧浮层容器展开状态。 */
  toggleRight: () => void;
  /** 调整右侧浮层基础宽度（自动限幅至 `[340, 720]`）并异步持久化。 */
  setRightBaseWidth: (width: number) => void;
  /** 切换右侧 1:2 上下分栏模式。 */
  toggleRightSplit: () => void;
  /** 显式开启或关闭右侧分栏模式（切换时自动折叠两侧 Sheet）并异步持久化。 */
  setRightSplit: (split: boolean) => void;
  /**
   * 跨分栏迁移或拖动拆分内置/插件页签。
   *
   * @remarks
   * 单卡模式下仅当源面板至少存在 2 个已打开页签且传入 `splitIfNeeded: true` 时才允许拆分至下方副面板；
   * 分栏模式下若移出后某侧无剩余页签则自动合并回单卡模式。
   */
  moveTabToPane: (
    fromPaneIdx: 0 | 1,
    toPaneIdx: 0 | 1,
    tabId: RightSideTabId,
    options?: { readonly splitIfNeeded?: boolean; readonly targetIndex?: number },
  ) => boolean;
  /** 在单个右侧分栏内重排已打开内置模块或插件页签顺序。 */
  reorderTabInPane: (paneIdx: 0 | 1, tabId: RightSideTabId, targetIndex: number) => void;
  /** 调整右侧分栏上下高度分割比例（限幅 `[0.28, 0.72]`）并异步持久化。 */
  setSplitRatio: (ratio: number) => void;
  /** 切换实况看板的内嵌右侧或外部悬浮形态并异步持久化。 */
  setBoardPlacement: (placement: BoardPlacement) => void;
  /** 调节实况看板外部覆盖悬浮高度百分比（限幅 `[20, 85]`）并异步持久化。 */
  setFloatingOverlayHeightPct: (pct: number) => void;
  /** 调节实况看板外部悬浮宽度像素值（限幅 `[300, 520]`）并异步持久化。 */
  setFloatingBoardWidthPx: (widthPx: number) => void;
  /** 切换实况看板窄屏覆盖态的微缩实况胶囊临时收束状态（纯内存，不落盘）。 */
  setFloatingOverlayCompact: (compact: boolean) => void;
  /** 保存看板活动分组顺序。 */
  setBoardCardOrder: (order: readonly BoardCardId[]) => void;
  /** 保存活动状态上限。 */
  setBoardStatusLimit: (limit: number) => void;
  /** 悬浮独立开关；内嵌联动整个右栏。 */
  toggleBoardVisibility: (floating: boolean) => void;
  /** 对话冷启动完成进入会话时，按 `boardPlacement` 设置默认展开内部看板或保持悬浮看板并收起残留右侧文件系统。 */
  applySessionStartBoard: () => void;
  /** 当新 SubAgent 创建时被动打开实况看板（若当前关闭或停留在其他模块），并递增智能体展开信号。 */
  revealBoardForSubagent: () => void;

  /** 在指定分栏打开并激活内置模块页签，自动确保右侧栏可见并强制约束 Sheet 策略。 */
  openModuleInPane: (paneIdx: 0 | 1, moduleId: RightSideModuleId) => void;
  /** 关闭指定分栏中的某个内置模块页签，并按索引回退激活相邻内置或插件页签。 */
  closeTabInPane: (paneIdx: 0 | 1, moduleId: RightSideModuleId) => void;
  /** 在指定分栏打开已注册插件页签（支持可选 `viewId` 与 0ms 乐观展开 Sheet）；若插件未注册或 `register=false` 返回 `false`。 */
  openPluginInPane: (
    paneIdx: 0 | 1,
    pluginIdOrTabId: string,
    options?: OpenPluginInPaneOptions,
  ) => boolean;
  /** 安全执行插件 `ui:navigate` 宿主跳转指令，切换右侧面板至 `'files'` 或 `'git'` 并定位 `mountId + relativePath + line`（越界路径返回 `false`）。 */
  executePluginNavigateTarget: (
    target: PluginUiNavigateTargetDto,
    paneIdx?: 0 | 1,
  ) => boolean;
  /** 关闭指定分栏中的某个插件页签，并按策略回退激活其余页签。 */
  closePluginTabInPane: (paneIdx: 0 | 1, pluginIdOrTabId: string) => void;
  /** 注册或更新插件右侧栏槽位；当 `register=false` 时自动从双分栏清理并卸载对应页签。 */
  registerRightSidePluginSlot: (input: RightSidePluginSlotInput) => RightSidePluginSlot;
  /** 注销指定插件槽位并从双分栏移除其已打开页签与 Sheet 状态。 */
  unregisterRightSidePluginSlot: (pluginIdOrTabId: string) => void;
  /** 请求为已注册插件打开全高 Sheet；若插件策略为 `locked-compact` 或未启用 Sheet 则被拒并返回 `false`。 */
  requestPluginSheetOpen: (
    paneIdx: 0 | 1,
    pluginIdOrTabId: string,
    itemPath?: string | null,
  ) => boolean;
  /** 激活指定分栏中某个已打开的插件详情标签页并展开其视图。 */
  activatePluginViewTabInPane: (
    paneIdx: 0 | 1,
    pluginIdOrTabId: string,
    entityKey: string,
  ) => boolean;
  /** 关闭指定分栏中某个已打开的插件详情标签页；若关闭当前激活标签则自动切至相邻标签，全部关闭后折叠详情。 */
  closePluginViewTabInPane: (
    paneIdx: 0 | 1,
    pluginIdOrTabId: string,
    entityKey: string,
  ) => void;
  /** 调整指定分栏中同插件已打开详情标签页的横向展示顺序（`insertIndex` 为插入槽位 `0..N`）。 */
  reorderPluginViewTabInPane: (
    paneIdx: 0 | 1,
    pluginIdOrTabId: string,
    entityKey: string,
    insertIndex: number,
  ) => void;
  /** 原地同步水合后的插件详情标签标题、状态、实体类型与规范链接（无变化时零重绘）。 */
  updatePluginViewTabMetaInPane: (
    paneIdx: 0 | 1,
    pluginIdOrTabId: string,
    viewId: string,
    patch: {
      readonly title?: string;
      readonly subtitle?: string;
      readonly entityState?: string;
      readonly entityKind?: string;
      readonly canonicalUrl?: string;
      readonly targetKey?: string;
    },
  ) => void;

  /** 在允许 Sheet 的当前页签中选中条目并展开全高 Sheet，同时自动折叠兄弟分栏 Sheet（互斥）。 */
  selectItemForSheet: (paneIdx: 0 | 1, itemPath: string) => void;
  /** 在右侧栏目标分栏激活 `'files'` 模块并选中目标文件夹（不打开文件内容预览 Sheet，同时清空过滤词以展示目录树）。 */
  selectFolderInFilesPane: (paneIdx: 0 | 1, folderPath: string | null) => void;
  /** 在指定分栏的文件系统中打开或激活文件标签（默认以预览态打开，双击或传 `pinned: true` 固定）。 */
  openFileTabInPane: (
    paneIdx: 0 | 1,
    root: string,
    path: string,
    options?: {
      readonly pinned?: boolean;
      readonly mode?: RightSideFsViewMode;
      readonly isExternal?: boolean;
    },
  ) => void;
  /** 将指定分栏中已打开的预览文件标签固定为常驻标签。 */
  pinFileTabInPane: (paneIdx: 0 | 1, root: string, path: string) => void;
  /** 激活指定分栏中已打开的某个文件标签并恢复其记忆的视图模式。 */
  activateFileTabInPane: (paneIdx: 0 | 1, root: string, path: string) => void;
  /** 关闭指定分栏中的某个文件标签；若关闭当前激活标签则自动切至相邻可见标签，全部关闭后折叠预览。 */
  closeFileTabInPane: (
    paneIdx: 0 | 1,
    root: string,
    path: string,
    options?: { readonly activeRoot?: string },
  ) => void;
  /** 带脏草稿保护的异步打开或替换文件标签；若被替换的未固定预览标签或当前活跃标签保存失败/冲突，返回 `false` 并保持原状。 */
  openFileTabGuarded: (
    paneIdx: 0 | 1,
    root: string,
    path: string,
    options?: {
      readonly pinned?: boolean;
      readonly mode?: RightSideFsViewMode;
      readonly isExternal?: boolean;
    },
  ) => Promise<boolean>;
  /** 带脏草稿保护的异步切换文件标签；若当前活跃文件标签保存失败/冲突，返回 `false` 并保持原标签。 */
  activateFileTabGuarded: (paneIdx: 0 | 1, root: string, path: string) => Promise<boolean>;
  /** 带脏草稿保护的异步关闭文件标签；若目标文件标签存在未落盘脏草稿且保存失败/冲突，返回 `false` 并阻止关闭。 */
  closeFileTabGuarded: (
    paneIdx: 0 | 1,
    root: string,
    path: string,
    options?: { readonly activeRoot?: string },
  ) => Promise<boolean>;
  /** 将外部临时文件标签路径与激活态就地归一化为服务端返回的真实规范路径，并合并重复标签。 */
  resolveExternalFileTabPath: (oldPath: string, canonicalPath: string) => void;
  /** 更新用户手动拖拽后的自定义 Sheet 宽度（`null` 表示恢复视口自适应），最小不低于 `340`。 */
  setPaneSheetWidth: (paneIdx: 0 | 1, width: number | null) => void;
  /** 折叠指定分栏当前展开的 Sheet。 */
  collapsePaneSheet: (paneIdx: 0 | 1) => void;
  /** 折叠右侧双分栏中全部展开的 Sheet。 */
  collapseAllSheets: () => void;
  /** 进入指定分栏文件预览的应用内最大化聚焦浏览态（纯运行时态，需目标分栏处于 `'files'` 且已打开文件，`BUG 0178`）。 */
  enterFilePreviewMaximize: (paneIdx: 0 | 1) => void;
  /** 退出文件预览应用内最大化聚焦浏览态并原位还原多栏布局。 */
  exitFilePreviewMaximize: () => void;
  /** 切换指定分栏文件预览的应用内最大化聚焦浏览态。 */
  toggleFilePreviewMaximize: (paneIdx: 0 | 1) => void;
  /** 切换指定分栏文件系统视图模式（`'source'` / `'diff'` / `'render'`，兼容旧值 `'content'`）并异步持久化。 */
  setPaneFsViewMode: (paneIdx: 0 | 1, mode: RightSideFsViewMode) => void;
  /** 更新指定分栏的变更/文件过滤关键字。 */
  setPaneFsFilter: (paneIdx: 0 | 1, filter: string) => void;

  /** 设置全局命令面板开关状态。 */
  setCommandPaletteOpen: (open: boolean) => void;
  /** 反转全局命令面板开关状态。 */
  toggleCommandPalette: () => void;
  /** 设置 L3 按需系统诊断弹窗开关状态（不持久化）。 */
  setDiagnosticsModalOpen: (open: boolean) => void;
  /** 设置诊断日志导出弹层开关状态（不持久化，`design/0077`）。 */
  setExportLogsModalOpen: (open: boolean) => void;
  /** 用户自定义快捷键覆盖映射（键为快捷键动作 ID，值为标准化组合键字符串如 `mod+shift+k`）。 */
  customKeybindings: Record<string, string>;

  /** 打开设置悬浮大卡片，可选指定目标分类（自动兼容历史别名）与滚动定位行标识。 */
  openSettingsModal: (section?: SettingsSectionInput, focusRowId?: string | null) => void;
  /** 切换设置悬浮大卡片当前分类（自动兼容历史别名）并清除残留定位行。 */
  setSettingsSection: (section: SettingsSectionInput) => void;
  /** 切换「插件、MCP 与指令」页内分段子页签。 */
  setSettingsExtensionsTab: (tab: ExtensionsSubTabId) => void;
  /** 关闭设置悬浮大卡片并清除定位行。 */
  closeSettingsModal: () => void;
  /** 写入或更新单条自定义快捷键绑定并持久化到本地存储。 */
  setCustomKeybinding: (id: string, combo: string) => void;
  /** 还原单条快捷键为默认组合键。 */
  resetCustomKeybinding: (id: string) => void;
  /** 一键还原全部自定义快捷键为默认方案。 */
  resetAllCustomKeybindings: () => void;
  /** 按增量增减活跃 Popover 计数（下限钳位为 `0`）。 */
  adjustPopoverOpenCount: (delta: number) => void;
  /** 以布尔开关形式步进活跃 Popover 计数（`true` 加 1，`false` 减 1）。 */
  setPopoverOpen: (open: boolean) => void;
  /** 按增量增减活跃 Modal 对话框计数（下限钳位为 `0`）。 */
  adjustModalOpenCount: (delta: number) => void;
  /** 以布尔开关形式步进活跃 Modal 对话框计数。 */
  setModalOpen: (open: boolean) => void;
  /** 标记是否正在拖拽左侧边栏边缘，用于切回 0ms 零延迟跟手。 */
  setSidebarDragging: (dragging: boolean) => void;
  /** 标记是否正在拖拽右侧浮层边缘，用于暂停原生 `WebContentsView` 更新防止撕裂。 */
  setRightDragging: (dragging: boolean) => void;
  /** 标记链接/文件悬浮预览卡片是否打开。 */
  setHoverCardOpen: (open: boolean) => void;

  /** v1 检查器开关兼容别名，直接代理至 {@link UiStoreState.setRightOpen}。 */
  setInspectorOpen: (open: boolean) => void;
  /** v1 检查器反转兼容别名，直接代理至 {@link UiStoreState.toggleRight}。 */
  toggleInspector: () => void;
  /** v1 检查器宽度设置兼容别名，直接代理至 {@link UiStoreState.setRightBaseWidth}。 */
  setInspectorWidth: (width: number) => void;

  /** 更新窗口可见/聚焦状态并同步刷新 `html[data-motion]` 节能标志。 */
  setWindowVisible: (visible: boolean) => void;
  /** 更新主窗口原生全屏态标志。 */
  setWindowFullscreen: (fullscreen: boolean) => void;
  /** 更新主窗口最大化态标志。 */
  setWindowMaximized: (maximized: boolean) => void;
  /** 响应系统深色模式或减弱动效媒体查询变化，重新解析并同步文档属性。 */
  syncSystemMediaQueries: () => void;
  /**
   * 推送一条 Toast 通知（时间升序尾部追加、最多保留最近 10 条，支持同 `dedupeKey` 原地去重递增），
   * 返回生成或命中的通知 ID。
   */
  pushToast: (
    messageOrOptions: string | PushToastOptions,
    level?: UiToastLevel,
    action?: UiToastAction,
  ) => string;
  /** 按 ID 原位更新在场 Toast（如 `loading → success/error` 平滑变身并重置计时）。 */
  updateToast: (id: string, patch: UpdateToastPatch) => void;
  /** 按 ID 关闭并移除指定 Toast 通知。 */
  dismissToast: (id: string) => void;
  /** 清空当前全部 Toast 通知。 */
  dismissAllToasts: () => void;
  /** 标记即将从冷启动开屏进入工作台，开启一次性的 Act II 三段入场编排（`spec/0020` 条款 6）。 */
  markStartupIntroPending: () => void;
  /** 清除冷启动一次性入场编排标志，避免日常切换会话重复播放。 */
  clearStartupIntroPending: () => void;
  /** 将全部 UI 布局、主题、插件槽位与浮层状态还原为默认值并同步 DOM 属性。 */
  reset: () => void;
}
