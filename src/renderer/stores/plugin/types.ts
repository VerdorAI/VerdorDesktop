/**
 * `[Renderer]` 插件治理、SDUI 视图缓存与跨层动作状态契约定义。
 */

import type {
  ClosePluginWindowInput,
  ClosePluginWindowResult,
  CompletePluginMentionInput,
  CompletePluginMentionResult,
  DockPluginWindowInput,
  DockPluginWindowResult,
  ExternalPluginInspectionDto,
  GetPluginSecretStatusInput,
  GetPluginSecretStatusResult,
  InspectExternalPluginInput,
  InstallExternalPluginInput,
  InstallExternalPluginResult,
  InvokePluginActionResult,
  InvokePluginSlashCommandInput,
  InvokePluginSlashCommandResult,
  ListPendingPluginApprovalsInput,
  ListPluginBoardStatusInput,
  ListPluginSlashCommandsInput,
  ListPluginWindowsInput,
  ListPluginWindowsResult,
  NoticeFrame__Output,
  OpenPluginWindowInput,
  OpenPluginWindowResult,
  PluginActionApprovalDto,
  PluginBoardStatusItemDto,
  PluginInfoDto,
  PluginOpenWindowInstanceDto,
  PluginSlashCommandDescriptorDto,
  PluginWindowChromeModeDto,
  PluginWindowCommandEvent,
  PluginWindowPresetDto,
  PopOutPluginTabInput,
  PopOutPluginTabResult,
  QueryPluginDataInput,
  QueryPluginDataResult,
  ResolvePluginApprovalInput,
  ResolvePluginApprovalResult,
  ResolvePluginMentionInput,
  ResolvePluginMentionResult,
  ScanLocalExternalPluginsInput,
  ScanLocalExternalPluginsResult,
  SetPluginAutoPopupSuppressedInput,
  SetPluginAutoPopupSuppressedResult,
  SetPluginSecretsInput,
  SetPluginSecretsResult,
  SetPluginTrustInput,
  SuggestPluginCommitMessageInput,
  SuggestPluginCommitMessageResult,
  ToggleAllPluginOverlaysResult,
  TrackPluginBoardStatusInput,
  TrackPluginBoardStatusResult,
  UninstallPluginInput,
  UninstallPluginResult,
  UntrackPluginBoardStatusInput,
  UntrackPluginBoardStatusResult,
  UpdateImportedPluginInput,
  UpdateImportedPluginResult,
  UpdatePluginWindowInput,
  UpdatePluginWindowResult,
} from '@shared/types/index';
import type { CachedPluginViewEntry } from '@/features/plugins/sdui/viewCache';

// ==============================
// 导出 Store 状态与动作契约
// ==============================

/** 插件动作或斜杠命令注入到输入舱的待消费引用载荷（绑定发起时的会话作用域，防异步串话，BUG 0174）。 */
export interface PendingPluginComposeQuote {
  /** 待插入输入框的文本内容。 */
  readonly text: string;
  /** 发起插件操作时的活跃会话 ID（空串表示欢迎态）。 */
  readonly sessionId: string;
}

/** 点击插件列表项或链接胶囊 0ms 乐观展开右侧 Sheet 的头信息与骨架屏快照（`design/0078`）。 */
export interface OptimisticPluginSheetSnapshot {
  /** 目标展开的视图 ID。 */
  readonly viewId: string;
  /** 乐观展示主标题。 */
  readonly title: string;
  /** 可选乐观展示副标题。 */
  readonly subtitle?: string;
  /** 可选匹配的骨架屏类型标识（如 `'diff'`、`'commits'`、`'thread'`）。 */
  readonly skeletonKind?: string;
}

/** {@link PluginStoreState.queryPluginData} 的扩展查询选项（分离业务缓存键与传输重验策略）。 */
export interface QueryPluginDataStoreInput extends QueryPluginDataInput {
  /** 为 `true` 时忽略本地新鲜度与 ETag，强制全量重拉（等价于 `revalidateMode: 'force'`）。 */
  readonly force?: boolean;
  /**
   * 显式重验模式：
   * - `'default'`：软新鲜窗口内直接返回缓存，超期携带 `knownEtag` 请求；
   * - `'conditional'`：绕过本地 `isFresh` 短路但完整保留 `knownEtag`，且不污染业务缓存键；
   * - `'force'`：清空 `knownEtag` 强制全量重拉。
   */
  readonly revalidateMode?: 'default' | 'conditional' | 'force';
  /**
   * 仅在 `revalidateMode === 'conditional'` 且显式 opt-in 轮询时附带至发往 RPC 的临时参数副本的内部提示键名
   *（绝不参与本地缓存键，亦不覆写插件同名业务字段）。
   */
  readonly conditionalHintKey?: string;
  /** 为 `true` 且存在已过期旧缓存时，立即返回旧快照并在后台并发去重重验。 */
  readonly staleWhileRevalidate?: boolean;
}

/** 纯 Web SPA 运行时顶层自由浮动插件窗口状态（`design/0091 §工作方式.5.1`）。 */
export interface WebFloatingPluginWindowState {
  readonly runtimeKey: string;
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
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly initialState?: Readonly<Record<string, unknown>>;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly zOrder: number;
  readonly visible: boolean;
  readonly alwaysOnTop: boolean;
  readonly resizable: boolean;
  readonly dockedEdge: 'left' | 'right' | null;
  readonly allowDockToRightSide: boolean;
}

/** 单节点插件清单、SDUI 视图缓存与审批状态隔离分桶。 */
export interface PluginNodeBucket {
  readonly plugins: PluginInfoDto[];
  readonly pluginsEnabled: boolean;
  /** 该节点是否已至少完成一次插件清单加载（用于区分尚未水合与真实零插件）。 */
  readonly pluginsLoaded?: boolean;
  readonly loading: boolean;
  readonly lastError?: string | null;
  readonly unimplemented?: boolean;
  readonly boardStatusItems: PluginBoardStatusItemDto[];
  /** {@link boardStatusItems} 的同义镜像字段。 */
  readonly boardStatus: PluginBoardStatusItemDto[];
  /** 按会话键（`${nodeKey}::${sessionId || '__workspace__'}` 与 `${sessionId || '__workspace__'}`）隔离的看板状态列表。 */
  readonly boardStatusBySession: Record<string, PluginBoardStatusItemDto[]>;
  readonly views: Record<string, CachedPluginViewEntry>;
  readonly refreshNonceByPlugin: Record<string, number>;
  /** 按 `pluginId` 存储的 0ms 乐观展开 Sheet 元信息快照。 */
  readonly optimisticSheetByPlugin: Record<string, OptimisticPluginSheetSnapshot | null>;
  /** 按视图或切片缓存键标记当前是否处于后台 SWR 静默重验中（用于顶栏脉搏指示，零回退骨架屏）。 */
  readonly revalidatingByViewKey: Record<string, boolean>;
  readonly pendingComposeQuote: PendingPluginComposeQuote | null;
  readonly pendingApprovals: PluginActionApprovalDto[];
  readonly slashCommands: PluginSlashCommandDescriptorDto[];
}

/**
 * 插件状态库（`usePluginStore`）的状态字段与操作契约。
 */
export interface PluginStoreState {
  /** 当前投影到顶层的活跃节点标识。 */
  activeNodeId: string;
  /** 按节点 ID 严格隔离的插件状态分桶映射表。 */
  byNode: Record<string, PluginNodeBucket>;
  /** 当前节点与工作区发现的全部插件元信息（含未启用及待信任插件）。 */
  plugins: PluginInfoDto[];
  /** 全局插件系统总开关是否开启。 */
  pluginsEnabled: boolean;
  /** 当前活跃节点是否已至少完成一次插件清单加载。 */
  pluginsLoaded?: boolean;
  /** 是否正在刷新插件清单列表。 */
  loading: boolean;
  /** 最近一次刷新插件清单失败的错误摘要；正常或未加载时为 `null`。 */
  lastError?: string | null;
  /** 当前节点是否明确返回 `UNIMPLEMENTED`（旧版守护进程未支持插件服务）。 */
  unimplemented?: boolean;
  /** 右侧实况看板汇总的插件状态指示条目。 */
  boardStatusItems: PluginBoardStatusItemDto[];
  /** {@link boardStatusItems} 的同义镜像引用，保持现有读取方零破坏。 */
  boardStatus: PluginBoardStatusItemDto[];
  /** 按会话隔离的看板插件状态映射表（键支持 `${nodeKey}::${sessionId || '__workspace__'}` 及当前节点下的 `${sessionId || '__workspace__'}`）。 */
  boardStatusBySession: Record<string, PluginBoardStatusItemDto[]>;
  /**
   * 声明式 SDUI 视图缓存字典，主隔离键格式为 `${nodeKey}::${workspaceScope}::${pluginId}::${viewId}::${slot}`。
   */
  views: Record<string, CachedPluginViewEntry>;
  /**
   * 收到宿主 `refresh_view` 效果指令时按 `pluginId` 递增的刷新序号，用于驱动视图重载。
   */
  refreshNonceByPlugin: Record<string, number>;
  /** 按 `pluginId` 记录的 0ms 乐观展开 Sheet 头信息快照（`design/0078`）。 */
  optimisticSheetByPlugin: Record<string, OptimisticPluginSheetSnapshot | null>;
  /** 按视图或切片缓存键记录的后台 SWR 静默重验进行态标记（`design/0078`）。 */
  revalidatingByViewKey: Record<string, boolean>;
  /**
   * 由插件动作或内嵌 Iframe 注入至左侧对话输入框的待消费引用载荷（按发起会话严格隔离）；无待消费内容时为 `null`。
   */
  pendingComposeQuote: PendingPluginComposeQuote | null;
  /** 待用户显式批准或拒绝的插件高风险写操作审批请求列表。 */
  pendingApprovals: PluginActionApprovalDto[];
  /** 当前工作区已启用插件注册的协议级斜杠命令列表。 */
  slashCommands: PluginSlashCommandDescriptorDto[];
  /** 当前本机已打开的插件独立窗口脱敏快照列表（跨设备实时汇总）。 */
  openPluginWindows: PluginOpenWindowInstanceDto[];
  /** 全局「隐藏全部悬浮扩展」开关态。 */
  pluginOverlaysHidden: boolean;
  /** 已设置「禁止后台自动弹出窗口」的插件抑制键集合。 */
  suppressedAutoPopupPlugins: string[];
  /** 纯 Web SPA 运行时工作台顶层自由浮动多窗口状态列表。 */
  webFloatingWindows: WebFloatingPluginWindowState[];

  /** 同步主进程广播的独立窗口快照列表与全局悬浮隐藏态。 */
  syncPluginWindowsSnapshot: (snapshot: {
    readonly windows: readonly PluginOpenWindowInstanceDto[];
    readonly overlaysHidden: boolean;
  }) => void;
  /** 同步已禁止后台自动弹窗的插件名单（来自桌面偏好水合或切换回执）。 */
  setSuppressedAutoPopupPlugins: (keys: readonly string[]) => void;
  /** 主动拉取当前已打开插件独立窗口快照。 */
  refreshPluginWindows: (filter?: ListPluginWindowsInput) => Promise<ListPluginWindowsResult>;
  /** 打开或聚焦指定插件独立窗口（Electron 走主进程原生窗口，Web SPA 走顶层浮动窗口层）。 */
  openPluginWindow: (input: OpenPluginWindowInput) => Promise<OpenPluginWindowResult>;
  /** 更新已打开插件独立窗口属性或尺寸。 */
  updatePluginWindow: (input: UpdatePluginWindowInput) => Promise<UpdatePluginWindowResult>;
  /** 关闭指定插件独立窗口（可按节点/插件/窗口键批量关闭）。 */
  closePluginWindow: (input?: ClosePluginWindowInput) => Promise<ClosePluginWindowResult>;
  /** 将右侧栏插件页签一键拆出为独立面板窗口。 */
  popOutPluginTab: (input: PopOutPluginTabInput) => Promise<PopOutPluginTabResult>;
  /** 将独立面板窗口一键收拢回工作台右侧栏。 */
  dockPluginWindow: (input: DockPluginWindowInput) => Promise<DockPluginWindowResult>;
  /** 一键隐藏或恢复全部悬浮扩展。 */
  toggleAllPluginOverlays: (hidden?: boolean) => Promise<ToggleAllPluginOverlaysResult>;
  /** 设置或取消指定插件「禁止自动弹出窗口」抑制开关。 */
  setPluginAutoPopupSuppressed: (
    input: SetPluginAutoPopupSuppressedInput,
  ) => Promise<SetPluginAutoPopupSuppressedResult>;
  /** 处理来自守护进程流式的 `PluginWindowCommandEvent`（纯 Web SPA 消费并落地至浮动层）。 */
  handlePluginWindowCommand: (event: PluginWindowCommandEvent) => Promise<void>;
  /** 将指定 Web 浮动窗口置顶至浮动层最前。 */
  bringWebFloatingWindowToFront: (runtimeKey: string) => void;
  /** 更新指定 Web 浮动窗口的坐标、尺寸或吸附边缘。 */
  updateWebFloatingWindowRect: (
    runtimeKey: string,
    patch: {
      readonly x?: number;
      readonly y?: number;
      readonly width?: number;
      readonly height?: number;
      readonly dockedEdge?: 'left' | 'right' | null;
    },
  ) => void;

  /**
   * 刷新指定工作区的插件列表并同步右侧栏 `ui.right_side@v1` 槽位注册态。
   *
   * @remarks
   * 当适配器未实现 `listPlugins` 时安全跳过；请求失败时仅复位 `loading` 标志。
   */
  refreshPlugins: (workspaceRoot?: string, nodeId?: string) => Promise<void>;
  /**
   * 按工作区与可选会话拉取实况看板插件状态条目，并同步更新 `boardStatusBySession` 与顶层 `boardStatusItems`。
   */
  loadBoardStatus: (
    input?: ListPluginBoardStatusInput,
    nodeId?: string,
    options?: { readonly force?: boolean; readonly staleAfterMs?: number },
  ) => Promise<PluginBoardStatusItemDto[]>;
  /**
   * 拉取插件向实况看板推送的状态条目（兼容传入 `workspaceRoot` 字符串或含 `sessionId` 的对象）。
   *
   * @remarks
   * 若守护进程尚未实现看板状态接口则静默忽略错误。
   */
  refreshBoardStatus: (
    workspaceRootOrInput?: ListPluginBoardStatusInput,
    nodeId?: string,
  ) => Promise<void>;
  /**
   * 将插件实体乐观登记或置顶至指定会话的实况看板「状态」分组，失败时自动回滚（`design/0078`）。
   */
  trackPluginBoardStatus: (
    input: TrackPluginBoardStatusInput,
  ) => Promise<TrackPluginBoardStatusResult>;
  /**
   * 从指定会话实况看板「状态」分组乐观移除条目，RPC 失败或拒绝时自动回滚原列表（`design/0078`）。
   */
  untrackPluginBoardStatus: (
    input: UntrackPluginBoardStatusInput,
  ) => Promise<UntrackPluginBoardStatusResult>;
  /**
   * 按需拉取插件大载荷切片数据（结合 `PluginDataSliceCache` 实现 SWR 命中、`knownEtag` 304 零重传续期与并发 `inFlight` 去重）。
   */
  queryPluginData: (input: QueryPluginDataStoreInput) => Promise<QueryPluginDataResult>;
  /**
   * 写入或清除指定插件的 0ms 乐观展开 Sheet 头信息快照。
   */
  setOptimisticPluginSheet: (
    pluginId: string,
    snapshot: OptimisticPluginSheetSnapshot | null,
    nodeId?: string,
  ) => void;
  /**
   * 更新工作区随仓、内置或第三方插件的信任、权限及启停授权策略，并在成功后自动刷新插件列表。
   */
  setPluginTrust: (params: SetPluginTrustInput) => Promise<PluginInfoDto | null>;
  /**
   * 按增量协商协议（`knownLayoutHash` + `knownDataRev`）加载或刷新插件 SDUI 视图。
   *
   * @remarks
   * - 命中 `notModified` 时直接复用内存或 IndexedDB 中的同一对象引用，避免组件产生无谓重渲染；
   * - 命中 `layoutUnchanged` 时仅合并 `stateJson` 并按顺序应用 `patches`；
   * - 返回全量 `document` 时重构缓存条目并同步写入持久缓存 `sharedPluginViewCache`。
   */
  loadPluginView: (params: {
    pluginId: string;
    workspaceRoot?: string;
    sessionId?: string;
    viewId?: string;
    slot?: 'compact' | 'sheet';
    nodeId?: string;
    cursor?: string;
    pageSize?: number;
    force?: boolean;
    /** 欢迎态草稿多仓仓库 ID 列表（`design/0102`）。 */
    repoIds?: readonly string[];
  }) => Promise<CachedPluginViewEntry | null>;
  /**
   * 预埋目标视图的初始局部状态（供时间线动作卡 `OPEN_VIEW` 传入 `initialState`，如 `{ detail_tab: 'checks' }`）；
   * 若视图尚未水合则在 `loadPluginView` 合并至 `serverInitialState`，若已缓存则立即就地合并（`design/0097`）。
   */
  seedPendingViewState: (
    pluginId: string,
    viewId: string,
    slot: 'compact' | 'sheet',
    initialState: Readonly<Record<string, unknown>>,
    workspaceRoot?: string,
    nodeId?: string,
  ) => void;
  /**
   * 仅更新本地缓存的视图交互态键值（不经后端），同步持久化至共享视图缓存。
   */
  updateLocalViewState: (
    pluginId: string,
    viewId: string,
    slot: 'compact' | 'sheet',
    key: string,
    value: unknown,
    workspaceRoot?: string,
  ) => void;
  /**
   * 触发插件声明式视图动作，并自动处理返回的视图增量更新、输入框引用及 Sheet 展开/折叠指令。
   */
  invokePluginAction: (params: {
    pluginId: string;
    workspaceRoot?: string;
    sessionId?: string;
    viewId?: string;
    slot?: 'compact' | 'sheet';
    nodeId?: string;
    source?: 'view' | 'timeline';
    actionId: string;
    payloadJson?: string;
    cursor?: string;
    pageSize?: number;
    /** 欢迎态草稿多仓仓库 ID 列表（`design/0102`）。 */
    repoIds?: readonly string[];
  }) => Promise<InvokePluginActionResult | null>;
  /**
   * 消费守护进程推送的插件相关通知帧（`pluginStateChanged`、`pluginUiEffect`、`pluginViewPatched`）。
   */
  handleNotice: (frame: NoticeFrame__Output & { readonly nodeId?: string }) => void;
  /** 设置或清除注入左侧输入框的待消费引用载荷（兼容传入纯字符串自动绑定当前活跃会话）。 */
  setPendingComposeQuote: (quote: PendingPluginComposeQuote | string | null) => void;
  /** 将顶层字段与右侧栏插件槽位原子切换投影至目标节点分桶。 */
  projectNode: (nodeId: string) => void;
  /** 单节点断连时仅清理该节点的插件清单与视图缓存（保留其他在线节点）。 */
  resetNode: (nodeId: string) => void;
  /** 注销全部插件在右侧栏的注册槽位，并重置插件列表、视图缓存与通知状态。 */
  reset: () => void;
  /** 扫描本机已安装的 Claude Code 与 Codex 插件缓存。 */
  scanLocalExternalPlugins: (
    req?: ScanLocalExternalPluginsInput,
  ) => Promise<ScanLocalExternalPluginsResult>;
  /** 探测外部插件或市场来源并生成兼容性与环境变量预览。 */
  inspectExternalPlugin: (req: InspectExternalPluginInput) => Promise<ExternalPluginInspectionDto>;
  /** 导入并安装外部插件后自动刷新插件清单。 */
  installExternalPlugin: (req: InstallExternalPluginInput) => Promise<InstallExternalPluginResult>;
  /** 检查或执行已导入插件版本更新，并在成功更新后刷新插件清单。 */
  updateImportedPlugin: (req: UpdateImportedPluginInput) => Promise<UpdateImportedPluginResult>;
  /** 卸载全局已安装插件并刷新插件清单。 */
  uninstallPlugin: (req: UninstallPluginInput) => Promise<UninstallPluginResult>;
  /** 拉取待处理的插件写操作审批请求列表。 */
  refreshPendingApprovals: (req?: ListPendingPluginApprovalsInput) => Promise<void>;
  /** 批准或拒绝宿主托管的插件写操作审批请求。 */
  resolvePluginApproval: (
    req: ResolvePluginApprovalInput,
  ) => Promise<ResolvePluginApprovalResult | null>;
  /** 刷新已启用插件提供的协议级斜杠命令目录。 */
  refreshPluginSlashCommands: (req?: ListPluginSlashCommandsInput) => Promise<void>;
  /** 调用指定插件的协议级斜杠命令，并将返回的引用或反馈交由界面呈现。 */
  invokePluginSlashCommand: (
    req: InvokePluginSlashCommandInput,
  ) => Promise<InvokePluginSlashCommandResult | null>;
  /** 补全插件提供的协议级 `@` 上下文候选项。 */
  completePluginMention: (req: CompletePluginMentionInput) => Promise<CompletePluginMentionResult>;
  /** 解析插件 `@` 候选项以获取可见预览与可注入上下文。 */
  resolvePluginMention: (
    req: ResolvePluginMentionInput,
  ) => Promise<ResolvePluginMentionResult | null>;
  /** 请求插件基于受限暂存区变更生成提交说明草稿。 */
  suggestPluginCommitMessage: (
    req: SuggestPluginCommitMessageInput,
  ) => Promise<SuggestPluginCommitMessageResult | null>;
  /** 查询插件声明的 `secret:<key>` 隔离凭据配置状态（绝不返回明文）。 */
  getPluginSecretStatus: (
    req: GetPluginSecretStatusInput,
  ) => Promise<GetPluginSecretStatusResult>;
  /** 原子写入或清除插件声明的 `secret:<key>` 隔离凭据（Write-Only）。 */
  setPluginSecrets: (req: SetPluginSecretsInput) => Promise<SetPluginSecretsResult>;
  /** 界面语言热切换后清空 SDUI 视图缓存并递增插件刷新序号。 */
  invalidateViewsForLocaleChange?: () => void;
}
