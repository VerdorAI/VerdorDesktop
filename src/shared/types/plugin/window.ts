/**
 * `[Shared]` 开放插件独立窗口与自由悬浮表面（`ui.window@v1` / `host.window@v1`）共享契约与桥接类型。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型定义与无副作用的偏好白名单清洗纯函数，
 * 零 Node、Electron、DOM 或 React 运行时依赖，供 `main`、`preload` 与 `renderer` 共用。
 * 对应规范与设计见 `spec/0005`、`design/0057`、`design/0085` 与 `design/0091`。
 *
 * @packageDocumentation
 */

import type { QuitGuardState } from '../../contracts/apis/quit-guard';
import type { SupportedLocale } from '../../i18n/index';
import type { DeviceColorId } from '../connection';
import type { ColorPalette } from '../preferences';
import type {
  AuxiliaryPanelWindowKind,
  NativePanelViewId,
  TaskManagerPreloadApi,
} from '../task-manager';
import type {
  GetPluginViewInput,
  GetPluginViewResult,
  InvokePluginActionInput,
  InvokePluginActionResult,
  PluginUiNavigateTargetDto,
  PluginViewDocumentDto,
  QueryPluginDataInput,
  QueryPluginDataResult,
} from './view';

// ==============================
// 导出独立窗口蓝图、摘要与实例 DTO（design/0091）
// ==============================

/** 插件独立窗口预设形态：`'panel'`（可缩放可聚焦独立面板）或 `'overlay'`（无边框透明悬浮挂件）。 */
export type PluginWindowPresetDto = 'panel' | 'overlay';

/** `panel` 独立窗口边框形态：`'standard'`（36px 四态宿主身份顶栏）或 `'frameless'`（右上角安全胶囊）。 */
export type PluginWindowChromeModeDto = 'standard' | 'frameless';

/** `overlay` 窗口点击穿透模式。 */
export type PluginWindowClickThroughModeDto = 'none' | 'regions' | 'dynamic_hit_test';

/** 移动端 / Web / CLI 跨端映射策略模式。 */
export type PluginWindowPlatformModeDto = 'declarative' | 'in_workbench' | 'badge' | 'hidden';

/** 独立窗口/悬浮挂件紧凑状态摘要色调令牌（显式含 `'done'`）。 */
export type PluginWindowSummaryToneDto =
  | 'default'
  | 'primary'
  | 'muted'
  | 'amber'
  | 'done'
  | 'destructive';

/** `overlay` 形态附属无头弹出卡（`popoverWin`）蓝图约束（`design/0057`、`design/0091`）。 */
export interface PluginWindowPopoverDto {
  /** 是否允许该悬浮挂件呼出附属无头弹出卡。 */
  readonly enabled: boolean;
  /** `declarative` 模式下点击默认请求的弹出卡 `viewId`。 */
  readonly viewId: string;
  /** 弹出卡最大逻辑宽度（钳制于 `[160, 320]`，默认 `280`）。 */
  readonly maxWidth: number;
  /** 弹出卡最大逻辑高度（钳制于 `[80, 240]`，默认 `160`）。 */
  readonly maxHeight: number;
}

/** 移动端 / Web / TUI 端的跨端承载回退配置（`design/0091`）。 */
export interface PluginWindowPlatformDto {
  /** 目标端面承载模式。 */
  readonly mode: PluginWindowPlatformModeDto;
  /** 对应端面请求的 SDUI `viewId`。 */
  readonly viewId: string;
  /** `assets` 静态插件可选的相对 `ui/` JSON 视图路径。 */
  readonly staticViewPath: string;
  /** `overlay` 退后台时是否将 `windowSummary` 同步至系统实况胶囊。 */
  readonly liveCapsuleSync: boolean;
}

/** `ui.window@v1` 插件清单 `windows[]` 声明的单个独立窗口或悬浮挂件蓝图 DTO。 */
export interface PluginWindowBlueprintDto {
  /** 蓝图唯一标识（`^[a-z][a-z0-9_-]{0,47}$`）。 */
  readonly windowKey: string;
  /** 窗口形态预设：`'panel'` 或 `'overlay'`。 */
  readonly preset: PluginWindowPresetDto;
  /** 窗口展示标题。 */
  readonly title: string;
  /** 窗口图标名或相对资源路径。 */
  readonly icon: string;
  /** 用户启用该插件时是否默认打开此窗口（单插件至多 1 个）。 */
  readonly autoOpenOnEnable: boolean;
  /** `panel` 专属：是否在 Right Side 页签顶栏显示「拆出为独立窗口」入口。 */
  readonly allowPopOutFromTab: boolean;
  /** 渲染模式：`'declarative'`（SDUI）或 `'html'`（隔离 iframe）。 */
  readonly uiMode: 'declarative' | 'html';
  /** `html` 模式下相对 `ui/` 目录的入口路径。 */
  readonly entry: string;
  /** `declarative` 模式下的 SDUI `viewId`。 */
  readonly viewId: string;
  /** `assets` 静态插件相对 `ui/` 的静态视图 JSON 路径。 */
  readonly staticViewPath: string;
  /** `panel` 专属顶栏形态（`'standard'` | `'frameless'`）。 */
  readonly chromeMode: PluginWindowChromeModeDto;
  /** 默认逻辑宽度（CSS px）。 */
  readonly defaultWidth: number;
  /** 默认逻辑高度（CSS px）。 */
  readonly defaultHeight: number;
  /** 最小逻辑宽度（CSS px）。 */
  readonly minWidth: number;
  /** 最小逻辑高度（CSS px）。 */
  readonly minHeight: number;
  /** 最大逻辑宽度（CSS px；`panel` 为 `0` 表示跟随 85% `workArea`）。 */
  readonly maxWidth: number;
  /** 最大逻辑高度（CSS px；`panel` 为 `0` 表示跟随 85% `workArea`）。 */
  readonly maxHeight: number;
  /** 是否允许用户自由拉伸缩放。 */
  readonly resizable: boolean;
  /** 默认是否置顶显示（上限 `'floating'`）。 */
  readonly alwaysOnTop: boolean;
  /** 是否采用透明窗口背景。 */
  readonly transparent: boolean;
  /** `overlay` 专属点击穿透策略。 */
  readonly clickThrough: PluginWindowClickThroughModeDto;
  /** `overlay` 拖拽松手靠近屏边是否自动吸附。 */
  readonly snapToEdge: boolean;
  /** 是否在操作系统全部虚拟桌面空间可见。 */
  readonly showOnAllWorkspaces: boolean;
  /** 可选附属无头弹出卡配置。 */
  readonly popover?: PluginWindowPopoverDto | null;
  /** 可选移动端承载配置。 */
  readonly mobile?: PluginWindowPlatformDto | null;
  /** 可选 Web 端承载配置。 */
  readonly web?: PluginWindowPlatformDto | null;
  /** 可选 CLI TUI 承载配置。 */
  readonly tui?: PluginWindowPlatformDto | null;
}

/** 独立窗口与悬浮挂件的脱敏紧凑摘要（对齐 `PluginViewDocument #12` 与实况胶囊同步）。 */
export interface PluginWindowSummaryDto {
  /** 语义色调令牌（支持 `'done'`）。 */
  readonly tone: PluginWindowSummaryToneDto;
  /** 紧凑主标题纯文本（<= 40 字符）。 */
  readonly title: string;
  /** 紧凑副标题纯文本（<= 80 字符）。 */
  readonly subtitle: string;
  /** 可选角标计数。 */
  readonly badgeCount: number;
  /** 点击跳转关联的会话 ID。 */
  readonly targetSessionId: string;
}

/** 客户端当前已打开的单个插件独立窗口运行态脱敏实例快照。 */
export interface PluginOpenWindowInstanceDto {
  /** 实例唯一键（同一插件内可按 `windowKey` 并行多开）。 */
  readonly windowKey: string;
  /** 窗口形态预设。 */
  readonly preset: PluginWindowPresetDto;
  /** 当前展示标题。 */
  readonly title: string;
  /** 当前是否可见（未隐藏）。 */
  readonly visible: boolean;
  /** 当前是否持有输入焦点。 */
  readonly focused: boolean;
  /** 当前是否处于置顶态（`'floating'`）。 */
  readonly alwaysOnTop: boolean;
  /** 当前逻辑宽度（CSS px）。 */
  readonly logicalWidth: number;
  /** 当前逻辑高度（CSS px）。 */
  readonly logicalHeight: number;
  /** 可选：归属连接节点 ID（桌面多设备并行时填充，`design/0085`）。 */
  readonly nodeId?: string;
  /** 可选：归属守护进程权威 ID。 */
  readonly daemonId?: string;
  /** 可选：归属插件 ID。 */
  readonly pluginId?: string;
  /** 可选：插件可读展示名。 */
  readonly pluginDisplayName?: string;
  /** 可选：归属设备别名。 */
  readonly deviceAlias?: string;
  /** 可选：归属设备 8 档语义色 ID。 */
  readonly deviceColorToken?: DeviceColorId;
  /** 可选：`overlay` 当前吸附边缘。 */
  readonly dockedEdge?: 'left' | 'right' | null;
  /** 可选：该窗口是否支持一键收拢回右侧栏。 */
  readonly allowDockToRightSide?: boolean;
}

/** `NoticeFrame #37 PluginWindowCommandNotice` 归一化事件载荷（`design/0091`）。 */
export interface PluginWindowCommandEvent {
  /** 目标插件 ID。 */
  readonly pluginId: string;
  /** 可选工作区根目录。 */
  readonly workspaceRoot: string;
  /** 可选关联会话 ID。 */
  readonly sessionId: string;
  /** 调度指令类型：`'open'`、`'update'` 或 `'close'`。 */
  readonly op: 'open' | 'update' | 'close';
  /** 目标窗口实例键。 */
  readonly windowKey: string;
  /** 窗口预设形态。 */
  readonly preset: PluginWindowPresetDto;
  /** 可选引用的静态蓝图键。 */
  readonly blueprintKey: string;
  /** 可选窗口标题。 */
  readonly title: string;
  /** 可选声明式视图 ID。 */
  readonly viewId: string;
  /** 可选 HTML 入口路径。 */
  readonly entry: string;
  /** 可选初始状态 JSON 字符串。 */
  readonly stateJson: string;
  /** 可选期望逻辑宽度。 */
  readonly preferredWidth: number;
  /** 可选期望逻辑高度。 */
  readonly preferredHeight: number;
  /** 可选是否置顶。 */
  readonly alwaysOnTop?: boolean;
  /** 可选是否可拉伸缩放。 */
  readonly resizable?: boolean;
  /** 是否源自用户直接交互手势；`false` 时强制 `showInactive()` 并受抑制名单约束。 */
  readonly userInitiated: boolean;
  /** 可选显隐切换指令。 */
  readonly visible?: boolean;
  /** 可选紧凑状态摘要。 */
  readonly summary?: PluginWindowSummaryDto | null;
  /** 是否提示已打开窗口刷新视图内容。 */
  readonly refreshView: boolean;
  /** 发射该指令的归属连接节点 ID（透传自多设备流中心）。 */
  readonly nodeId?: string;
}

// ==============================
// 分片静态资产读取与窗口状态回执 RPC 契约
// ==============================

/** `PluginService.ReadPluginAssetChunk` 分片读取请求载荷（上限 `64 MiB`，单片 `<= 1 MiB`）。 */
export interface ReadPluginAssetChunkInput {
  /** 目标插件 ID。 */
  readonly pluginId: string;
  /** 可选所属工作区根目录。 */
  readonly workspaceRoot?: string;
  /** 相对插件沙盒 `ui/`（或外部静态包白名单）的资源路径。 */
  readonly assetPath: string;
  /** 读取起始字节偏移量（默认 `0`）。 */
  readonly offset?: number;
  /** 单片最大返回字节数（默认 `1048576`，服务端硬上限 `1 MiB`）。 */
  readonly maxBytes?: number;
  /** 可选协商缓存 `ETag`（仅首片 `offset === 0` 时用于 `304` 协商）。 */
  readonly ifNoneMatch?: string;
  /** 可选定向设备节点 ID。 */
  readonly nodeId?: string;
}

/** `PluginService.ReadPluginAssetChunk` 分片读取响应载荷。 */
export interface ReadPluginAssetChunkResult {
  /** 命中 `ifNoneMatch` 且内容未变更时为 `true`。 */
  readonly notModified: boolean;
  /** 资源 MIME 内容类型。 */
  readonly contentType: string;
  /** 服务端返回的强 ETag（基于 `manifest_hash` / 文件指纹）。 */
  readonly etag: string;
  /** 完整文件的 64 位小写十六进制 SHA-256 摘要。 */
  readonly fileSha256: string;
  /** 完整文件总字节数。 */
  readonly totalBytes: number;
  /** 当前分片字节内容。 */
  readonly chunk: Uint8Array;
  /** 是否已读取至文件末尾。 */
  readonly eof: boolean;
}

/** `PluginService.ReportPluginWindowState` 客户端窗口状态上报请求载荷。 */
export interface ReportPluginWindowStateInput {
  /** 可选客户端稳定标识（主进程未传时自动填充当前 `clientId`）。 */
  readonly clientId?: string;
  /** 归属插件 ID。 */
  readonly pluginId: string;
  /** 可选所属工作区根目录。 */
  readonly workspaceRoot?: string;
  /** 该插件在本机当前存活的独立窗口脱敏快照列表。 */
  readonly windows: readonly PluginOpenWindowInstanceDto[];
  /** 可选定向设备节点 ID。 */
  readonly nodeId?: string;
}

/** `PluginService.ReportPluginWindowState` 响应载荷。 */
export interface ReportPluginWindowStateResult {
  readonly ok: boolean;
  readonly unimplemented?: boolean;
}

// ==============================
// 桌面端独立窗口控制与偏好持久化契约
// ==============================

/** 持久化保存的单个插件独立窗口跨屏归一化几何位置（按 `(daemonId, pluginId, windowKey)` 索引）。 */
export interface PluginWindowPlacementDto {
  /** 上次所在显示器 ID（字符串或数字序列化）。 */
  readonly displayId?: string;
  /** 相对目标显示器 `workArea` 的归一化横坐标 `[0, 1]`。 */
  readonly normX: number;
  /** 相对目标显示器 `workArea` 的归一化纵坐标 `[0, 1]`。 */
  readonly normY: number;
  /** 逻辑宽度（CSS px）。 */
  readonly width: number;
  /** 逻辑高度（CSS px）。 */
  readonly height: number;
  /** 用户最后一次切换的置顶状态。 */
  readonly alwaysOnTop?: boolean;
  /** `overlay` 贴边吸附状态。 */
  readonly dockedEdge?: 'left' | 'right' | null;
  /** 最近一次更新时间戳（Unix ms）。 */
  readonly updatedUnixMs?: number;
}

/** `DesktopPreferences.pluginWindows` 持久化非密配置（`design/0091`）。 */
export interface PluginWindowDesktopPreferences {
  /** 按 `${daemonId}::${pluginId}::${windowKey}` 索引的独立窗口几何记忆（上限 `200` 条）。 */
  readonly placements?: Readonly<Record<string, PluginWindowPlacementDto>>;
  /** 已一键禁止后台自动弹出窗口的插件键集合（`${daemonId}::${pluginId}` 或 `pluginId`，上限 `200` 条）。 */
  readonly suppressedAutoPopupPlugins?: readonly string[];
  /** 全局悬浮扩展是否处于一键隐藏状态。 */
  readonly overlaysHidden?: boolean;
}

/** 渲染层或宿主请求打开/激活插件独立窗口的输入参数。 */
export interface OpenPluginWindowInput {
  readonly nodeId?: string;
  readonly daemonId?: string;
  readonly pluginId: string;
  readonly pluginDisplayName?: string;
  readonly pluginIcon?: string;
  readonly workspaceRoot?: string;
  readonly sessionId?: string;
  readonly windowKey: string;
  readonly blueprintKey?: string;
  readonly blueprint?: PluginWindowBlueprintDto;
  readonly preset?: PluginWindowPresetDto;
  readonly uiMode?: 'declarative' | 'html';
  readonly chromeMode?: PluginWindowChromeModeDto;
  readonly title?: string;
  readonly viewId?: string;
  readonly entry?: string;
  readonly initialState?: Readonly<Record<string, unknown>>;
  readonly width?: number;
  readonly height?: number;
  readonly alwaysOnTop?: boolean;
  readonly resizable?: boolean;
  readonly userInitiated?: boolean;
  readonly allowDockToRightSide?: boolean;
  readonly grantedPermissions?: readonly string[];
}

/** 打开或激活独立窗口后的结果载荷。 */
export interface OpenPluginWindowResult {
  readonly ok: boolean;
  readonly window?: PluginOpenWindowInstanceDto;
  readonly errorReason?: string;
  readonly suppressed?: boolean;
}

/** 更新已打开插件独立窗口属性或状态的输入参数。 */
export interface UpdatePluginWindowInput {
  readonly nodeId?: string;
  readonly pluginId: string;
  readonly windowKey: string;
  readonly title?: string;
  readonly width?: number;
  readonly height?: number;
  readonly alwaysOnTop?: boolean;
  readonly visible?: boolean;
  readonly contentProtection?: boolean;
  readonly summary?: PluginWindowSummaryDto | null;
  readonly refreshView?: boolean;
}

/** 更新独立窗口结果载荷。 */
export interface UpdatePluginWindowResult {
  readonly ok: boolean;
  readonly window?: PluginOpenWindowInstanceDto;
  readonly errorReason?: string;
}

/** 关闭指定插件独立窗口（或某插件/某节点下全部窗口）的输入参数。 */
export interface ClosePluginWindowInput {
  readonly nodeId?: string;
  readonly pluginId?: string;
  readonly windowKey?: string;
}

/** 关闭独立窗口结果载荷。 */
export interface ClosePluginWindowResult {
  readonly ok: boolean;
  readonly closedCount: number;
}

/** 枚举本机当前已打开插件独立窗口的过滤参数。 */
export interface ListPluginWindowsInput {
  readonly nodeId?: string;
  readonly pluginId?: string;
  readonly preset?: PluginWindowPresetDto;
}

/** 枚举独立窗口结果载荷。 */
export interface ListPluginWindowsResult {
  readonly windows: readonly PluginOpenWindowInstanceDto[];
  readonly overlaysHidden: boolean;
}

/** 设置或取消指定插件「禁止自动弹出独立窗口」抑制开关的输入参数。 */
export interface SetPluginAutoPopupSuppressedInput {
  readonly nodeId?: string;
  readonly daemonId?: string;
  readonly pluginId: string;
  readonly suppressed: boolean;
}

/** 设置自动弹窗抑制开关结果载荷。 */
export interface SetPluginAutoPopupSuppressedResult {
  readonly ok: boolean;
  readonly suppressed: boolean;
  readonly suppressedAutoPopupPlugins: readonly string[];
}

/** 一键切换「隐藏 / 恢复全部悬浮扩展」的输入参数。 */
export interface ToggleAllPluginOverlaysInput {
  /** 指定目标隐藏态；省略时在当前状态上取反。 */
  readonly hidden?: boolean;
}

/** 一键隐藏/恢复全部悬浮扩展的结果载荷。 */
export interface ToggleAllPluginOverlaysResult {
  readonly overlaysHidden: boolean;
  readonly affectedCount: number;
}

/** 将工作台右侧栏插件页签一键拆出为独立 `panel` 窗口的输入参数。 */
export interface PopOutPluginTabInput {
  readonly nodeId?: string;
  readonly daemonId?: string;
  readonly pluginId: string;
  readonly pluginDisplayName?: string;
  readonly pluginIcon?: string;
  readonly workspaceRoot?: string;
  readonly sessionId?: string;
  readonly windowKey?: string;
  readonly blueprint?: PluginWindowBlueprintDto;
  readonly title?: string;
  readonly uiMode?: 'declarative' | 'html';
  readonly viewId?: string;
  readonly entry?: string;
  readonly initialState?: Readonly<Record<string, unknown>>;
  readonly grantedPermissions?: readonly string[];
}

/** 拆出独立窗口结果载荷。 */
export interface PopOutPluginTabResult {
  readonly ok: boolean;
  readonly window?: PluginOpenWindowInstanceDto;
  readonly errorReason?: string;
}

/** 将独立 `panel` 窗口一键收拢回工作台右侧栏的输入参数。 */
export interface DockPluginWindowInput {
  readonly nodeId?: string;
  readonly pluginId: string;
  readonly windowKey: string;
}

/** 收拢独立窗口回右侧栏结果载荷。 */
export interface DockPluginWindowResult {
  readonly ok: boolean;
  readonly pluginId: string;
  readonly windowKey: string;
  readonly viewId?: string;
}

/** 独立窗口收拢回右侧栏时主进程向主工作台广播的恢复事件。 */
export interface PluginWindowDockedEvent {
  readonly nodeId: string;
  readonly pluginId: string;
  readonly windowKey: string;
  readonly workspaceRoot: string;
  readonly viewId: string;
}

/** 独立窗口集合变化时主进程向主工作台广播的实时列表快照事件。 */
export interface PluginWindowListChangedEvent {
  readonly windows: readonly PluginOpenWindowInstanceDto[];
  readonly overlaysHidden: boolean;
}

// ==============================
// WindowHostBridge（verdor-plugin-v1 扩展）与极简 Preload 契约
// ==============================

/** `overlay` 像素穿透矩形区域定义（CSS px）。 */
export interface PluginWindowInteractiveRegionDto {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** `overlay` 网格位图点击穿透载荷（最大 `64 × 64` = `512 Bytes`）。 */
export interface PluginWindowHitBitmapPayload {
  readonly cols: number;
  readonly rows: number;
  readonly bitmaskBase64: string;
}

/** `overlay` 主进程原生逃生右键菜单顶部插件自定义动作项（上限 `4` 项）。 */
export interface PluginWindowContextMenuItemDto {
  readonly actionId: string;
  readonly label: string;
  readonly disabled?: boolean;
}

/** `overlay` 独立无头弹出卡打开请求载荷。 */
export interface PluginWindowOpenPopoverPayload {
  readonly document: PluginViewDocumentDto;
  readonly preferredPlacement?: 'auto' | 'top' | 'bottom' | 'left' | 'right';
}

/** 宿主推送的拖拽位移与速度实时状态。 */
export interface PluginWindowDragStatePayload {
  readonly phase: 'start' | 'move' | 'end';
  readonly dx: number;
  readonly dy: number;
  readonly vx: number;
  readonly vy: number;
  readonly dockedEdge: 'left' | 'right' | null;
}

/** 宿主推送的脱敏相对光标极角载荷（绝不含屏幕绝对像素坐标）。 */
export interface PluginWindowPointerVectorPayload {
  /** `[0, 360)`，12 点钟正上方为 `0°`，顺时针递增。 */
  readonly angleDeg: number;
  /** `[0, 1]` 归一化距离。 */
  readonly normalizedDistance: number;
  /** 光标是否处于 `<= 1 CSS px` 中心死区。 */
  readonly inDeadzone: boolean;
}

/** 宿主推送给插件沙箱的窗口环境与能力上下文。 */
export interface PluginWindowHostContextPayload {
  readonly pluginId: string;
  readonly windowKey: string;
  readonly preset: PluginWindowPresetDto;
  readonly palette: ColorPalette;
  readonly theme: 'light' | 'dark';
  readonly motionMode: 'full' | 'reduced' | 'off';
  readonly reducedMotion: boolean;
  readonly powerState: 'ac' | 'battery' | 'locked' | 'hidden';
  readonly focused: boolean;
  readonly alwaysOnTop: boolean;
  readonly initialState?: Readonly<Record<string, unknown>>;
  readonly summary?: PluginWindowSummaryDto | null;
  readonly viewRefreshSeq?: number;
  readonly capabilities: {
    readonly independentOsWindow: boolean;
    readonly pixelClickThrough: boolean;
    readonly pointerVectorGranted: boolean;
  };
  readonly tokens: Readonly<Record<string, string>>;
}

/**
 * 插件沙箱 -> 宿主壳的 `verdor-plugin-v1` 窗口扩展消息联合类型（`design/0091 §数据与接口.3`）。
 */
export type PluginWindowToHostMessage =
  | {
      readonly type: 'window:open';
      readonly id: string;
      readonly payload: {
        readonly windowKey: string;
        readonly blueprintKey?: string;
        readonly preset?: PluginWindowPresetDto;
        readonly title?: string;
        readonly viewId?: string;
        readonly entry?: string;
        readonly initialState?: Record<string, unknown>;
        readonly width?: number;
        readonly height?: number;
        readonly alwaysOnTop?: boolean;
        readonly resizable?: boolean;
      };
    }
  | {
      readonly type: 'window:update';
      readonly id?: string;
      readonly payload: {
        readonly windowKey?: string;
        readonly title?: string;
        readonly width?: number;
        readonly height?: number;
        readonly alwaysOnTop?: boolean;
        readonly visible?: boolean;
        readonly contentProtection?: boolean;
        readonly summary?: PluginWindowSummaryDto | null;
      };
    }
  | { readonly type: 'window:close'; readonly id?: string; readonly payload?: { readonly windowKey?: string } }
  | { readonly type: 'window:list'; readonly id: string }
  | { readonly type: 'window:beginDrag'; readonly payload?: { readonly pointerId?: number } }
  | { readonly type: 'window:dragHeartbeat' }
  | { readonly type: 'window:endDrag' }
  | { readonly type: 'window:reportContentHeight'; readonly payload: { readonly height: number } }
  | {
      readonly type: 'queryData';
      readonly id: string;
      readonly payload: {
        readonly dataKey: string;
        readonly paramsJson?: string;
        readonly knownEtag?: string;
      };
    }
  | {
      readonly type: 'window:setInteractiveRegions';
      readonly payload: { readonly regions: readonly PluginWindowInteractiveRegionDto[] };
    }
  | { readonly type: 'window:setHitBitmap'; readonly payload: PluginWindowHitBitmapPayload }
  | { readonly type: 'window:setHitTestResult'; readonly payload: { readonly opaque: boolean } }
  | { readonly type: 'window:openPopover'; readonly payload: PluginWindowOpenPopoverPayload }
  | { readonly type: 'window:closePopover' }
  | {
      readonly type: 'window:setContextMenuItems';
      readonly payload: { readonly items: readonly PluginWindowContextMenuItemDto[] };
    }
  | {
      readonly type: 'window:subscribePointerVector';
      readonly payload: { readonly enabled: boolean };
    };

/**
 * 宿主壳 -> 插件沙箱的 `verdor-plugin-v1` 窗口扩展消息联合类型（`design/0091 §数据与接口.3`）。
 */
export type HostToPluginWindowMessage =
  | { readonly type: 'host:windowContext'; readonly payload: PluginWindowHostContextPayload }
  | { readonly type: 'host:windowDragState'; readonly payload: PluginWindowDragStatePayload }
  | { readonly type: 'host:windowPointerVector'; readonly payload: PluginWindowPointerVectorPayload }
  | { readonly type: 'host:windowMenuAction'; readonly payload: { readonly actionId: string } }
  | {
      readonly type: 'host:windowRefresh';
      readonly payload: {
        readonly seq: number;
        readonly summary?: PluginWindowSummaryDto | null;
      };
    };

/** 独立插件窗口宿主壳（`plugin-window.html`）初始化与增量刷新载荷。 */
export interface PluginWindowBootstrapPayload {
  readonly windowId: string;
  readonly role: 'window' | 'popover';
  /** 窗口归属分类：缺省或 `'plugin'` 为开放插件独立窗口；`'native'` 为 Verdor 原生内置窗口（`design/0101`）。 */
  readonly windowKind?: AuxiliaryPanelWindowKind;
  /** `windowKind === 'native'` 时的原生内置视图标识（当前仅 `'task-manager'`）。 */
  readonly nativeViewId?: NativePanelViewId;
  /** `windowKind === 'native'` 时当前观测的目标设备节点 ID。 */
  readonly targetNodeId?: string;
  readonly nodeId: string;
  readonly daemonId: string;
  readonly pluginId: string;
  readonly pluginDisplayName: string;
  readonly pluginIcon: string;
  readonly windowKey: string;
  readonly preset: PluginWindowPresetDto;
  readonly uiMode: 'declarative' | 'html';
  readonly chromeMode: PluginWindowChromeModeDto;
  readonly title: string;
  readonly viewId: string;
  readonly entry: string;
  readonly iframeUrl: string;
  readonly expectedOrigin: string;
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly initialState?: Readonly<Record<string, unknown>>;
  readonly deviceAlias: string;
  readonly deviceColorToken?: DeviceColorId;
  readonly connectedDeviceCount: number;
  readonly palette: ColorPalette;
  readonly theme: 'light' | 'dark';
  readonly motionMode: 'full' | 'reduced' | 'off';
  readonly reducedMotion: boolean;
  readonly powerState: 'ac' | 'battery' | 'locked' | 'hidden';
  readonly focused: boolean;
  readonly alwaysOnTop: boolean;
  readonly resizable: boolean;
  readonly allowDockToRightSide: boolean;
  readonly autoOpenedNotice: boolean;
  readonly autoPopupSuppressed: boolean;
  readonly locale: SupportedLocale;
  readonly capabilities: {
    readonly independentOsWindow: boolean;
    readonly pixelClickThrough: boolean;
    readonly pointerVectorGranted: boolean;
  };
  readonly summary?: PluginWindowSummaryDto | null;
  readonly viewRefreshSeq?: number;
}

/** 独立无头弹出卡次级窗（`popoverWin`）接收的渲染载荷。 */
export interface PluginWindowPopoverBootstrapPayload {
  readonly nodeId: string;
  readonly pluginId: string;
  readonly pluginDisplayName: string;
  readonly windowKey: string;
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly document: PluginViewDocumentDto;
  readonly placement: 'top' | 'bottom' | 'left' | 'right';
  readonly palette: ColorPalette;
  readonly theme: 'light' | 'dark';
  readonly motionMode: 'full' | 'reduced' | 'off';
  readonly reducedMotion: boolean;
  readonly locale: SupportedLocale;
}

/**
 * 独立插件窗口极简 Preload 暴露至 `window.verdorPluginWindow` 的白名单契约。
 *
 * @remarks
 * 由 `src/preload/plugin-window.ts` 实现并挂载，仅供 `plugin-window.html` 宿主壳消费；
 * 严禁暴露裸 `ipcRenderer` 或主工作台 `window.verdor` 全局 RPC。
 */
export interface PluginWindowPreloadApi {
  /** 通知主进程独立窗口宿主壳已挂载并拉取当前窗口完整上下文载荷。 */
  notifyReady(): Promise<PluginWindowBootstrapPayload | null>;
  /** 订阅主进程推送的上下文更新（主题、配色、焦点、置顶、设备数、电量、权限等）。 */
  onContext(cb: (payload: PluginWindowBootstrapPayload) => void): () => void;
  /** 订阅主进程推送的拖拽实时位移与速度事件。 */
  onDragState(cb: (payload: PluginWindowDragStatePayload) => void): () => void;
  /** 订阅主进程推送的脱敏相对光标极角事件。 */
  onPointerVector(cb: (payload: PluginWindowPointerVectorPayload) => void): () => void;
  /** 订阅用户点击主进程原生右键菜单中插件自定义动作项的事件。 */
  onMenuAction(cb: (payload: { readonly actionId: string }) => void): () => void;
  /** 订阅聚焦 `plugin-panel` 时的防误退（`⌘Q`/`Ctrl+Q`）提示状态。 */
  onQuitGuardState(cb: (state: QuitGuardState) => void): () => void;
  /** 订阅无头弹出卡次级窗（`popoverWin`）文档与象限刷新事件。 */
  onPopoverDocument(cb: (payload: PluginWindowPopoverBootstrapPayload | null) => void): () => void;
  /** 由当前插件窗口请求打开本插件另一个独立窗口（受配额与蓝图约束）。 */
  openWindow(
    payload: Extract<PluginWindowToHostMessage, { type: 'window:open' }>['payload'],
  ): Promise<OpenPluginWindowResult>;
  /** 更新当前或指定同插件窗口属性。 */
  updateWindow(
    payload: Extract<PluginWindowToHostMessage, { type: 'window:update' }>['payload'],
  ): Promise<UpdatePluginWindowResult>;
  /** 关闭当前或指定同插件窗口。 */
  closeWindow(payload?: { readonly windowKey?: string }): Promise<ClosePluginWindowResult>;
  /** 列出当前插件在本节点上已打开的脱敏窗口快照列表。 */
  listWindows(): Promise<readonly PluginOpenWindowInstanceDto[]>;
  /** 将当前独立 `panel` 窗口收拢回主工作台右侧栏。 */
  dockToRightSide(): Promise<DockPluginWindowResult>;
  /** 切换当前 `panel` 窗口置顶（Pin 至 `'floating'` / 取消置顶）。 */
  togglePin(): Promise<{ readonly ok: boolean; readonly alwaysOnTop: boolean }>;
  /** 一键禁止当前插件在后台自动弹出独立窗口。 */
  suppressAutoPopup(): Promise<SetPluginAutoPopupSuppressedResult>;
  /** 激活并聚焦主工作台窗口。 */
  focusMainWindow(): Promise<void>;
  /** 开始主进程驱动的指针拖拽（`overlay` 与 `frameless panel`）。 */
  beginDrag(payload?: { readonly pointerId?: number }): void;
  /** 拖拽进行期续期心跳（供主进程检测丢失 `pointerup` 时自动释放，防浮窗粘连鼠标）。 */
  heartbeatDrag?(): void;
  /** 结束主进程指针拖拽（`overlay` 触发贴边吸附）。 */
  endDrag(): void;
  /** 同步实时命中检测布尔结果（主进程仅在翻转时调用 `setIgnoreMouseEvents`）。 */
  setHitTestResult(opaque: boolean): void;
  /** 注册交互热区矩形列表（`regions` 模式）。 */
  setInteractiveRegions(regions: readonly PluginWindowInteractiveRegionDto[]): Promise<void>;
  /** 注册紧凑网格位图穿透掩码（`<= 64×64` = `512 B`）。 */
  setHitBitmap(payload: PluginWindowHitBitmapPayload): Promise<void>;
  /** 请求打开独立无头次级弹出卡（`popoverWin`）。 */
  openPopover(payload: PluginWindowOpenPopoverPayload): Promise<{ readonly ok: boolean }>;
  /** 关闭独立无头次级弹出卡。 */
  closePopover(): Promise<void>;
  /** 更新主进程原生逃生右键菜单顶部插件动作项（最多 4 项）。 */
  setContextMenuItems(items: readonly PluginWindowContextMenuItemDto[]): Promise<void>;
  /** 弹出由主进程渲染的不可屏蔽原生安全右键菜单。 */
  showContextMenu(coords?: { readonly x?: number; readonly y?: number }): Promise<void>;
  /** 订阅或取消订阅脱敏相对光标极角（强制核验 `window:pointer_vector` 权限）。 */
  subscribePointerVector(enabled: boolean): Promise<{ readonly granted: boolean }>;
  /** 为声明式窗口与 `popoverWin` 拉取本插件 SDUI 视图文档（主进程强锁当前窗口所属 `nodeId`/`pluginId`）。 */
  getPluginView(
    req?: Omit<GetPluginViewInput, 'pluginId'>,
  ): Promise<GetPluginViewResult>;
  /** 为声明式窗口与 `popoverWin` 执行本插件 SDUI 交互动作（主进程强锁当前窗口所属 `nodeId`/`pluginId`）。 */
  invokePluginAction(
    req: Omit<InvokePluginActionInput, 'pluginId'>,
  ): Promise<InvokePluginActionResult>;
  /** 为声明式窗口按需拉取本插件切片数据（主进程强锁当前窗口所属 `nodeId`/`pluginId`）。 */
  queryPluginData(
    req: Omit<QueryPluginDataInput, 'pluginId' | 'nodeId'>,
  ): Promise<QueryPluginDataResult>;
  /** 向主工作台请求安全跳转至原生文件或变更视图（受 `ui:navigate` 权限约束）。 */
  requestUiNavigate(target: PluginUiNavigateTargetDto): Promise<void>;
  /** 向主工作台输入框请求插入引用文本。 */
  requestComposeQuote(text: string): Promise<void>;
  /** 原生任务管理器专用受限只读通道（仅 `windowKind === 'native'` 窗口获主进程放行，`design/0101`）。 */
  readonly taskManager?: TaskManagerPreloadApi;
}

// ==============================
// 导出独立窗口偏好白名单清洗纯函数
// ==============================

const MAX_PLUGIN_WINDOW_PLACEMENTS = 200;
const MAX_SUPPRESSED_AUTO_POPUP_PLUGINS = 200;
const MIN_PERSISTED_WINDOW_EDGE_PX = 48;
const MAX_PERSISTED_WINDOW_EDGE_PX = 3840;

/**
 * 严格按非密白名单清洗并钳位 {@link PluginWindowDesktopPreferences}（供主进程 `store-sanitize.ts` 与 Web `storage.ts` 共用）。
 *
 * @remarks
 * - 剔除任何未声明字段与控制字符键；
 * - 几何位置上限 `200` 条，`normX`/`normY` 钳位至 `[0, 1]`，`width`/`height` 钳位至 `[48, 3840]`；
 * - 抑制名单去重且上限 `200` 条，单条长度截断至 `160` 字符。
 */
export function sanitizePluginWindowPreferences(
  input: Partial<PluginWindowDesktopPreferences> | null | undefined,
  fallback?: PluginWindowDesktopPreferences,
): PluginWindowDesktopPreferences {
  const src =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};

  const placements: Record<string, PluginWindowPlacementDto> = {};
  const rawPlacements =
    'placements' in src
      ? src.placements
      : fallback?.placements;
  if (rawPlacements && typeof rawPlacements === 'object' && !Array.isArray(rawPlacements)) {
    const entries = Object.entries(rawPlacements as Record<string, unknown>);
    // 优先保留 `native::*` 原生内置窗口几何记忆，避免插件窗口达到 200 条上限时挤出原生任务管理器坐标（design/0101）。
    const orderedEntries = [
      ...entries.filter(([k]) => k.trim().startsWith('native::')),
      ...entries.filter(([k]) => !k.trim().startsWith('native::')),
    ];
    let count = 0;
    for (const [rawKey, rawVal] of orderedEntries) {
      if (count >= MAX_PLUGIN_WINDOW_PLACEMENTS) break;
      const key = rawKey.replace(/[\r\n\0]/g, '').trim();
      if (!key || key.length > 256 || !rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) {
        continue;
      }
      const item = rawVal as Record<string, unknown>;
      const rawWidth = typeof item.width === 'number' && Number.isFinite(item.width) ? item.width : 0;
      const rawHeight = typeof item.height === 'number' && Number.isFinite(item.height) ? item.height : 0;
      if (rawWidth <= 0 || rawHeight <= 0) {
        continue;
      }
      const normX = clampUnit(item.normX);
      const normY = clampUnit(item.normY);
      const width = clampInt(rawWidth, MIN_PERSISTED_WINDOW_EDGE_PX, MAX_PERSISTED_WINDOW_EDGE_PX);
      const height = clampInt(rawHeight, MIN_PERSISTED_WINDOW_EDGE_PX, MAX_PERSISTED_WINDOW_EDGE_PX);
      const displayId =
        typeof item.displayId === 'string' || typeof item.displayId === 'number'
          ? String(item.displayId).replace(/[\r\n\0]/g, '').trim().slice(0, 64)
          : '';
      const dockedEdge =
        item.dockedEdge === 'left' || item.dockedEdge === 'right'
          ? item.dockedEdge
          : item.dockedEdge === null
            ? null
            : undefined;
      const updatedUnixMs =
        typeof item.updatedUnixMs === 'number' &&
        Number.isFinite(item.updatedUnixMs) &&
        item.updatedUnixMs >= 0
          ? Math.floor(item.updatedUnixMs)
          : undefined;

      placements[key] = {
        ...(displayId ? { displayId } : {}),
        normX,
        normY,
        width,
        height,
        ...(typeof item.alwaysOnTop === 'boolean' ? { alwaysOnTop: item.alwaysOnTop } : {}),
        ...(dockedEdge !== undefined ? { dockedEdge } : {}),
        ...(updatedUnixMs !== undefined ? { updatedUnixMs } : {}),
      };
      count += 1;
    }
  }

  const rawSuppressed =
    'suppressedAutoPopupPlugins' in src
      ? src.suppressedAutoPopupPlugins
      : fallback?.suppressedAutoPopupPlugins;
  const suppressedAutoPopupPlugins: string[] = [];
  if (Array.isArray(rawSuppressed)) {
    const seen = new Set<string>();
    for (const item of rawSuppressed) {
      if (suppressedAutoPopupPlugins.length >= MAX_SUPPRESSED_AUTO_POPUP_PLUGINS) break;
      if (typeof item !== 'string') continue;
      const cleaned = item.replace(/[\r\n\0]/g, '').trim().slice(0, 160);
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      suppressedAutoPopupPlugins.push(cleaned);
    }
  }

  const overlaysHidden =
    typeof src.overlaysHidden === 'boolean'
      ? src.overlaysHidden
      : Boolean(fallback?.overlaysHidden);

  return {
    placements,
    suppressedAutoPopupPlugins,
    overlaysHidden,
  };
}

// ==============================
// 私有数值钳位辅助
// ==============================

function clampUnit(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return Math.round(value * 10000) / 10000;
}

function clampInt(value: number, min: number, max: number): number {
  const rounded = Math.round(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}
