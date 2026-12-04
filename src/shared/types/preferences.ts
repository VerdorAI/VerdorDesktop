/**
 * `[Shared]` 桌面本地非敏感 UI 偏好、远程节点档案与脱敏配置响应类型。
 *
 * @remarks
 * 严格遵循 `design/0002` 安全边界：所有本地持久化接口（{@link RemoteNodeProfile} 与
 * {@link DesktopPreferences}）绝不保存任何模型配置、API Key、OAuth Token 或 Bearer Token；
 * 主进程 `DesktopStore` 在写入磁盘前会对字段做白名单过滤与边界钳位。
 */

import type { GetConfigSummaryResponse__Output } from '../gen/verdor/core/v1/GetConfigSummaryResponse';
import type { GetDiagnosticsResponse__Output } from '../gen/verdor/core/v1/GetDiagnosticsResponse';
import type { GetIdentityResponse__Output } from '../gen/verdor/core/v1/GetIdentityResponse';
import type { HarnessConfigSummary__Output } from '../gen/verdor/core/v1/HarnessConfigSummary';
import type { HarnessIsolationMode__Output as ProtoHarnessIsolationMode__Output } from '../gen/verdor/core/v1/HarnessIsolationMode';
import type { HarnessKind } from '../gen/verdor/core/v1/HarnessKind';
import type { ConnectionMode, RemoteTransportKind } from './connection';

// ==============================
// Proto 脱敏配置类型重导出
// ==============================

export type {
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetIdentityResponse__Output,
  HarnessConfigSummary__Output,
};

// ==============================
// 执行引擎（Harness）隔离与配置模型
// ==============================

/**
 * 外部执行引擎（Harness）配置隔离模式。
 *
 * - `'verdor_managed'`（默认）：屏蔽外部引擎宿主机全局 Skill 与 MCP，仅保留合法登录认证；
 * - `'passthrough'`：透传保留外部引擎原有宿主机全局配置。
 */
export type HarnessIsolationMode = 'verdor_managed' | 'passthrough';

/**
 * 解析服务端明确确认的外部执行引擎隔离模式；
 * 当后端省略该字段或返回 `UNSPECIFIED`（`0` / `''` / `'HARNESS_ISOLATION_MODE_UNSPECIFIED'`）时返回 `undefined`，
 * 用于区分「旧版 Daemon 忽略该字段」与「后端明确确认 `'verdor_managed' | 'passthrough'`」。
 */
export function parseConfirmedHarnessIsolationMode(
  mode?: string | number | null,
): HarnessIsolationMode | undefined {
  if (mode === 1) {
    return 'verdor_managed';
  }
  if (mode === 2) {
    return 'passthrough';
  }
  const normalized = String(mode ?? '')
    .trim()
    .toLowerCase();
  if (
    normalized === '1' ||
    normalized === 'verdor_managed' ||
    normalized === 'harness_isolation_mode_verdor_managed'
  ) {
    return 'verdor_managed';
  }
  if (
    normalized === '2' ||
    normalized === 'passthrough' ||
    normalized === 'harness_isolation_mode_passthrough'
  ) {
    return 'passthrough';
  }
  return undefined;
}

/**
 * 将字符串、数字或线协议枚举值归一化为前端标准 {@link HarnessIsolationMode}，空值默认回退 `'verdor_managed'`。
 */
export function normalizeHarnessIsolationMode(mode?: string | number | null): HarnessIsolationMode {
  return parseConfirmedHarnessIsolationMode(mode) ?? 'verdor_managed';
}

/**
 * 将服务端返回的线协议隔离模式归一化为 Proto 枚举字符串，并诚实保留 `HARNESS_ISOLATION_MODE_UNSPECIFIED`。
 *
 * @remarks
 * 绝不将缺失或 `UNSPECIFIED` 值伪造为 `HARNESS_ISOLATION_MODE_VERDOR_MANAGED`，
 * 以便调用方准确识别旧版 Daemon 忽略 `isolationMode` 字段的情形。
 */
export function normalizeProtoHarnessIsolationMode(
  mode?: string | number | null,
): ProtoHarnessIsolationMode__Output {
  const confirmed = parseConfirmedHarnessIsolationMode(mode);
  if (confirmed === 'passthrough') {
    return 'HARNESS_ISOLATION_MODE_PASSTHROUGH';
  }
  if (confirmed === 'verdor_managed') {
    return 'HARNESS_ISOLATION_MODE_VERDOR_MANAGED';
  }
  return 'HARNESS_ISOLATION_MODE_UNSPECIFIED';
}

/**
 * 将前端 {@link HarnessIsolationMode}（或兼容字符串/数字）编码为 Proto 线协议枚举字符串。
 */
export function toProtoHarnessIsolationMode(
  mode?: HarnessIsolationMode | string | number | null,
): Exclude<ProtoHarnessIsolationMode__Output, 'HARNESS_ISOLATION_MODE_UNSPECIFIED'> {
  return normalizeHarnessIsolationMode(mode) === 'passthrough'
    ? 'HARNESS_ISOLATION_MODE_PASSTHROUGH'
    : 'HARNESS_ISOLATION_MODE_VERDOR_MANAGED';
}

/**
 * 更新指定执行引擎（Harness）非敏感配置的请求载荷（`ConfigService.UpdateHarnessConfig`）。
 */
export interface UpdateHarnessConfigInput {
  /** 目标执行引擎类型枚举。 */
  readonly kind: HarnessKind;
  /** 可选：是否启用该执行引擎。 */
  readonly enabled?: boolean;
  /** 可选：外部驱动二进制路径覆盖项。 */
  readonly binaryPath?: string;
  /** 可选：该引擎的默认权限审批模式。 */
  readonly defaultPermissionMode?: string;
  /** 可选：是否向引擎注入 Verdor 托管 API 配置。 */
  readonly injectVerdorApi?: boolean;
  /** 可选：透传给执行引擎驱动的扩展键值选项。 */
  readonly options?: Record<string, string>;
  /** 可选：外部引擎配置隔离模式（`'verdor_managed'` 默认 | `'passthrough'` 透传）。 */
  readonly isolationMode?: HarnessIsolationMode;
}

/**
 * `settings.json` 中单个执行引擎的配置条目结构（与守护进程 `HarnessConfigEntry` 对齐）。
 */
export interface HarnessConfigEntry {
  /** 标识该执行引擎是否允许调度使用。 */
  enabled: boolean;
  /** 可选的外部驱动二进制绝对路径覆盖项。 */
  binaryPath?: string;
  /** 该引擎的默认权限审批模式。 */
  defaultPermissionMode?: string;
  /** 是否向引擎注入 Verdor 托管模型与 API 配置。 */
  injectVerdorApi?: boolean;
  /** 透传给具体执行引擎驱动的扩展键值对选项。 */
  options?: Record<string, string>;
  /** 外部引擎隔离模式（默认为 `'verdor_managed'`）。 */
  isolationMode?: HarnessIsolationMode;
}

// ==============================
// 桌面本地 UI 偏好与远程节点档案
// ==============================

/**
 * 工作台右侧多标签扩展面板（Right Side）支持的内置模块标识。
 */
export type RightSideModuleId = 'git' | 'files' | 'board' | 'terminal' | 'browser';

/**
 * 右侧文件预览面板支持的视图展示模式（富内容、源码、Git 差异、渲染预览）。
 */
export type RightSideFsViewMode = 'content' | 'source' | 'diff' | 'render';

/**
 * 持久化保存的右侧单个分栏标签页与文件视图状态。
 */
export interface PersistedRightPaneState {
  /** 当前分栏内已打开的模块标签列表（持久化时会去重并校验白名单）。 */
  openTabs: RightSideModuleId[];
  /** 当前处于激活状态的标签标识；无激活标签时为 `null`。 */
  activeTab: RightSideModuleId | null;
  /** 文件面板当前的展示模式（持久化仅保留白名单有效值）。 */
  fsViewMode?: RightSideFsViewMode;
}

/**
 * 保存在 `~/.verdor/desktop/profiles.json`（纯 Web 模式下为 `localStorage`）的远程节点地址档案。
 *
 * @remarks
 * 依据 `design/0002` 约定，本结构仅存放网络地址、SSH 参数与叶证书指纹等非敏感连接元数据，
 * 绝不保存模型配置、API Key、OAuth Token 或 `direct_tcp` 的 Bearer Token（仅会话期内存持有）。
 * 主进程保存时会自动将 `certSha256` 规范化为去掉冒号的小写十六进制字符串。
 */
export interface RemoteNodeProfile {
  /** 档案唯一标识（新建时若为空由主进程生成 UUID）。 */
  id: string;
  /** 面向用户展示的远程节点备注名称。 */
  name: string;
  /** 该档案使用的远程传输协议类型。 */
  transport: RemoteTransportKind;
  /** `direct_tcp` 模式下的远程 `host:port` 地址。 */
  address?: string;
  /** `direct_tcp` 模式下钉扎的服务端叶证书 SHA-256 指纹。 */
  certSha256?: string;
  /** `direct_tcp` 模式下可选覆盖的 TLS SNI 主机名。 */
  serverName?: string;
  /** `ssh_tunnel` 模式下的 SSH 目标（`user@host` 或别名）。 */
  sshTarget?: string;
  /** `ssh_tunnel` 模式下远端守护进程 Unix Socket 绝对路径。 */
  remoteSocketPath?: string;
  /** `ssh_tunnel` 模式下可选 SSH 端口号（仅正整数有效）。 */
  sshPort?: number;
  /** `ssh_tunnel` 模式下可选 SSH 私钥文件路径（`-i`）。 */
  identityFile?: string;
  /** 档案最近一次保存或更新的 Unix 毫秒时间戳。 */
  updatedUnixMs: number;
}

/**
 * 本机守护进程运行时启动方式偏好。
 *
 * - `'ephemeral'`（默认，「直接启动」）：无运行中的本机常驻 Daemon 时启动隔离临时运行时（`--ephemeral`），关闭即回收；
 * - `'persistent'`（「后台运行」）：使用本机常驻 Daemon（未运行时在后台分离拉起，关闭桌面端后继续运行）。
 */
export type LocalRuntimeLaunchMode = 'ephemeral' | 'persistent';

/**
 * 纯对话主区三套可选视觉风格（`design/0019`）。
 *
 * - `'quiet-tactile'`（默认，「静谧裱框」）：极简裱框卡片与输入舱顶沿实时脉搏条；
 * - `'editorial-study'`（「书斋宣纸」）：衬线章节报头、可折叠操作日志与正文尾标 12 格心跳卡；
 * - `'precision-workbench'`（「精密手账」）：顶部居中悬浮遥测仪、左侧 78px 时间码列与内联权限速切。
 */
export type ChatStageStyle = 'quiet-tactile' | 'editorial-study' | 'precision-workbench';

/**
 * Markdown 纸墨轩排版风格预设（`design/0023`）。
 *
 * - `'crisp'`（默认，「清朗现代」）：全无衬线干净利落，适合高频编码问答与技术排障；
 * - `'editorial'`（「纸墨书卷」）：H1–H3 与引用启用衬线字体并适度舒展行距，适合长文精读；
 * - `'compact'`（「紧凑工程」）：收敛标题级差与段距，适合窄屏对比与高密度审阅。
 */
export type MarkdownTypographyPreset = 'crisp' | 'editorial' | 'compact';

/**
 * Markdown 阅读字号尺度（`design/0023`）：`'sm'`（紧凑 14px）/ `'md'`（标准 15px）/ `'lg'`（舒展 16px）。
 */
export type MarkdownReadingScale = 'sm' | 'md' | 'lg';

/**
 * Markdown 实时流式呈现策略（`design/0023`）：`'smooth'`（柔和流式，默认）或 `'instant'`（即时直出）。
 */
export type MarkdownStreamingStyle = 'smooth' | 'instant';

/**
 * 单个字体槽位的持久化选择值（`design/0024`）：
 * - `'default'`：使用该域默认字体栈（代码域默认优先内置 `JetBrains Mono` 拉丁子集 + 系统 CJK）；
 * - `'inherit-ui'`：仅 `prose` 槽位有效，表示跟随「软件界面字体」；
 * - `'preset:<id>'`：使用内置跨平台精选字体预设；
 * - `'system:<family>'`：指定宿主机已安装字体族名（经严格白名单清洗）。
 */
export type FontPreferenceValue =
  | 'default'
  | 'inherit-ui'
  | `preset:${string}`
  | `system:${string}`;

/** 代码区域三档字号尺度（`design/0024`）：`'sm'`（11px）/ `'md'`（12px，默认）/ `'lg'`（13px）。 */
export type CodeFontScale = 'sm' | 'md' | 'lg';

/**
 * 三域字体与代码排版偏好配置（`design/0024`，非敏感客户端本地 UI 偏好）。
 */
export interface DesktopFontPreferences {
  /** 软件界面字体（默认 `'default'`；不支持 `'inherit-ui'`）。 */
  ui?: Exclude<FontPreferenceValue, 'inherit-ui'>;
  /** 对话输出内容与输入编辑区字体（默认 `'inherit-ui'`，跟随软件界面字体）。 */
  prose?: FontPreferenceValue;
  /** 代码字体，含 Right Side Git / 文件系统 / 终端 / Diff（默认 `'default'`）。 */
  code?: Exclude<FontPreferenceValue, 'inherit-ui'>;
  /** 代码字号尺度（默认 `'md'`，12px）。 */
  codeScale?: CodeFontScale;
  /** 是否启用代码连字（默认 `true`）。 */
  codeLigatures?: boolean;
}

/**
 * 保存在 `~/.verdor/desktop/preferences.json`（纯 Web 模式下为 `localStorage`）的非敏感桌面 UI 偏好设置。
 *
 * @remarks
 * 主进程 `DesktopStore` 会保留既有稳定 `clientId` 并在写入前按白名单清洗与钳位所有尺寸参数。
 */
export interface DesktopPreferences {
  /** 上次使用的守护进程连接模式；首次启动尚未连接时为 `null`。 */
  lastMode: ConnectionMode | null;
  /** 是否已完成首次启动欢迎引导并保存初始接入偏好（为 `true` 时后续打开直接自动连接进入工作台）。 */
  onboardingCompleted?: boolean;
  /** 本机运行时默认启动方式：`'ephemeral'`（直接启动，默认）或 `'persistent'`（后台运行）。 */
  localLaunchMode?: LocalRuntimeLaunchMode;
  /** 上次打开的工作区根目录绝对路径。 */
  lastWorkspaceRoot: string;
  /** 左侧边栏宽度（像素），写入时要求 `>= 200`。 */
  sidebarWidth: number;
  /** 底部终端面板高度（像素），写入时要求 `>= 140`。 */
  terminalHeight: number;
  /** 底部终端抽屉是否展开。 */
  terminalOpen: boolean;
  /** 桌面客户端持久化生成的稳定唯一标识（用于断流恢复、视口锁与命令归因）。 */
  clientId: string;
  /** 界面外观主题模式。 */
  theme?: 'dark' | 'light' | 'system';
  /** 界面动效减弱与开关策略。 */
  motionMode?: 'system' | 'full' | 'reduced' | 'off';
  /**
   * 旧版 v1 检查器面板宽度（像素，范围 `240`–`800`）。
   * @deprecated 已迁移至 {@link DesktopPreferences.rightBaseWidth}（不小于 `340` 像素），新代码请勿继续写入。
   */
  inspectorWidth?: number;
  /**
   * 旧版 v1 检查器展开开关。
   * @deprecated 已迁移至 {@link DesktopPreferences.rightOpen}，新代码请勿继续依赖。
   */
  inspectorOpen?: boolean;
  /** 左侧边栏是否处于展开状态。 */
  sidebarOpen?: boolean;
  /** 桌面端看板伴侣（Pet）的停靠或浮窗显示位置。 */
  petPlacement?: 'docked' | 'overlay' | 'hidden';
  /** v2 工作台右侧扩展面板（Right Side）展开状态开关。 */
  rightOpen?: boolean;
  /** v2 工作台右侧面板基准宽度（像素），主进程会钳位至 `>= 340`（上限 `960`）。 */
  rightBaseWidth?: number;
  /** v2 工作台右侧面板是否启用上下分栏（1 分 2 模式）。 */
  rightSplit?: boolean;
  /** v2 右侧上下分栏顶部占比，主进程钳位至 `[0.28, 0.72]` 区间。 */
  splitRatio?: number;
  /** v2 右侧上下两个分栏（索引 `0` 为主/上方，索引 `1` 为下方）的标签持久化状态。 */
  rightPanes?: [PersistedRightPaneState, PersistedRightPaneState];
  /** v2 侧栏置顶会话 ID 列表（严格禁止置顶工作区目录/项目）。 */
  pinnedSessionIds?: string[];
  /** v2 本地会话标题别名映射（当远端守护进程未实现标题修改 RPC 时的本地兜底，单值截断至 160 字符）。 */
  localSessionAliases?: Record<string, string>;
  /** 各会话持久化已读事件序号映射表（与 Daemon `last_read_seq` 取最大值，根治重启后历史会话状态回跳）。 */
  sessionReadSeq?: Record<string, number>;
  /** 代码与 Diff 预览是否默认启用自动换行（`design/0015 v2`，默认 `true`）。 */
  codeWrap?: boolean;
  /** 是否允许对公网 HTTP/HTTPS 链接发起 OpenGraph 预览卡片抓取（`design/0015`，默认 `true`）。 */
  webPreviewEnabled?: boolean;
  /** 是否允许对公网 HTTP/HTTPS 链接发起 OpenGraph 预览卡片抓取（`webPreviewEnabled` 的兼容字段，默认 `true`）。 */
  webLinkPreviewEnabled?: boolean;
  /** 实况看板承载形态（`design/0011`）：内嵌右侧 Tab（`'embedded'`）或外部悬浮于对话区（`'floating'`）。 */
  boardPlacement?: 'embedded' | 'floating';
  /** 实况看板在窄对话宽度下外部覆盖悬浮的默认高度百分比（`20`–`85`，默认 `30`）。 */
  floatingOverlayHeightPct?: number;
  /** Markdown 排版风格预设（`design/0023`，默认 `'crisp'`）。 */
  markdownPreset?: MarkdownTypographyPreset;
  /** Markdown 阅读字号尺度（`design/0023`，默认 `'md'`）。 */
  markdownScale?: MarkdownReadingScale;
  /** Markdown 实时流式呈现策略（`design/0023`，默认 `'smooth'`）。 */
  markdownStreamingStyle?: MarkdownStreamingStyle;
  /** 纯对话主区视觉风格预设（`design/0019`，默认 `'quiet-tactile'`）。 */
  chatStageStyle?: ChatStageStyle;
  /** 三域字体适配与代码排版偏好（`design/0024`，缺省时全部回退至各域默认值）。 */
  fonts?: DesktopFontPreferences;
}
