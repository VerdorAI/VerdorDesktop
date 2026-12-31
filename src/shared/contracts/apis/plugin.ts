/**
 * `[Shared]` 插件链接预览、插件治理、沙盒资源读取与 SDUI 视图桥接契约。
 *
 * @remarks
 * 本模块仅包含 TypeScript 接口定义，运行于 `[Shared]` 共享层。
 */

import type { IPC_INVOKE } from '../channels';
import type {
  BuildPluginAssetUrlInput,
  BuildPluginAssetUrlResult,
  CheckMarketUpdatesInput,
  CheckMarketUpdatesResult,
  ClosePluginWindowInput,
  ClosePluginWindowResult,
  CompletePluginMentionInput,
  CompletePluginMentionResult,
  DaemonBrowserCookieEntry,
  DaemonBrowserImportCookiesResult,
  DockPluginWindowInput,
  DockPluginWindowResult,
  EvaluatePluginActivationsInput,
  EvaluatePluginActivationsResult,
  ExternalPluginInspectionDto,
  GetMarketItemInput,
  GetPluginSecretStatusInput,
  GetPluginSecretStatusResult,
  GetPluginViewInput,
  GetPluginViewResult,
  InspectExternalPluginInput,
  InspectMarketItemInput,
  InstallExternalPluginInput,
  InstallExternalPluginResult,
  InstallMarketItemInput,
  InstallMarketItemResult,
  InvokePluginActionInput,
  InvokePluginActionResult,
  InvokePluginSlashCommandInput,
  InvokePluginSlashCommandResult,
  ListMarketSourcesInput,
  ListMarketSourcesResult,
  ListPendingPluginApprovalsInput,
  ListPendingPluginApprovalsResult,
  ListPluginBoardStatusInput,
  ListPluginSlashCommandsInput,
  ListPluginSlashCommandsResult,
  ListPluginWindowsInput,
  ListPluginWindowsResult,
  ListPluginsInput,
  ListPluginsResult,
  MarketInspectionDto,
  MarketListingDetailDto,
  MarketSourceInfoDto,
  OpenPluginWindowInput,
  OpenPluginWindowResult,
  PluginBoardStatusItemDto,
  PluginInfoDto,
  PluginWindowCommandEvent,
  PluginWindowDockedEvent,
  PluginWindowListChangedEvent,
  PopOutPluginTabInput,
  PopOutPluginTabResult,
  PreviewLinkInput,
  PreviewLinkResult,
  QueryPluginDataInput,
  QueryPluginDataResult,
  ReadPluginAssetChunkInput,
  ReadPluginAssetChunkResult,
  ReadPluginAssetInput,
  ReadPluginAssetResult,
  ReadPluginBundleFileInput,
  ReadPluginBundleFileResult,
  RemoveMarketSourceInput,
  RemoveMarketSourceResult,
  ReportPluginWindowStateInput,
  ReportPluginWindowStateResult,
  RescanMarketplaceCapabilitiesInput,
  RescanMarketplaceCapabilitiesResult,
  ResolvePluginApprovalInput,
  ResolvePluginApprovalResult,
  ResolvePluginMentionInput,
  ResolvePluginMentionResult,
  ScanLocalExternalPluginsInput,
  ScanLocalExternalPluginsResult,
  SearchMarketInput,
  SearchMarketResult,
  SetExternalCapabilityDecisionInput,
  SetExternalCapabilityDecisionResult,
  SetPluginAutoPopupSuppressedInput,
  SetPluginAutoPopupSuppressedResult,
  SetPluginSecretsInput,
  SetPluginSecretsResult,
  SetPluginTrustInput,
  SuggestPluginCommitMessageInput,
  SuggestPluginCommitMessageResult,
  ToggleAllPluginOverlaysInput,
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
  UpsertMarketSourceInput,
  WithNodeId,
} from '../../types/index';

// ==============================
// 插件桥接能力接口定义
// ==============================

/**
 * 插件链接预览、插件治理与 SDUI 视图能力桥接接口。
 *
 * @remarks
 * 在 `VerdorDesktopApi` 中以 `Partial<PluginPreviewBridge>` 混入，以便对尚未升级
 * `PluginService` 的旧版 Preload 桥接或旧版远端守护进程保持向后兼容：
 * - 当桥接方法缺失或远端返回 gRPC `UNIMPLEMENTED` 时，渲染适配器对只读探查方法
 *   （{@link PluginPreviewBridge.previewLink}、{@link PluginPreviewBridge.listPlugins}、
 *   {@link PluginPreviewBridge.listPluginBoardStatus}）优雅降级，
 *   对写入或交互动作方法直接拒绝并返回明确错误。
 */
export interface PluginPreviewBridge {
  /**
   * 通过已启用插件、内置实体提供器或 SSRF 防护后的网页抓取解析 URL 预览卡片。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.pluginPreviewLink}。空 URL 或超出长度限制时返回
   * `ok: false` 的结构化结果而不抛出异常。
   *
   * @param req - 链接预览请求参数（目标 URL、可选工作区与语言区域）
   * @returns 归一化后的预览结果与卡片载荷
   */
  previewLink(req: PreviewLinkInput): Promise<PreviewLinkResult>;

  /**
   * 列出当前节点或指定工作区发现的插件及运行态、权限与信任信息。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.pluginListPlugins}；未连接或服务端未实现时可返回空列表与降级标记。
   *
   * @param req - 可选过滤参数（`workspaceRoot` 与是否包含禁用插件 `includeDisabled`）
   * @returns 插件列表与全局插件开关状态
   */
  listPlugins?(req?: ListPluginsInput): Promise<ListPluginsResult>;

  /**
   * 批量评估需守护进程参与的插件激活态规则（文件/配置/凭据及可选动态检查，design/0102）。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.pluginEvaluateActivations}；远端旧版守护进程返回 `UNIMPLEMENTED`
   * 时，适配器优雅降级返回 `{ results: [], unimplemented: true }`。
   */
  evaluatePluginActivations?(
    req: EvaluatePluginActivationsInput,
  ): Promise<EvaluatePluginActivationsResult>;

  /**
   * 更新插件的用户信任状态、启用开关及已授予权限集合。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.pluginSetTrust}；工作区插件会校验 `manifestHash` 钉扎一致性。
   *
   * @param req - 信任授权变更参数
   * @returns 更新后的插件详情 DTO
   */
  setPluginTrust?(req: SetPluginTrustInput): Promise<PluginInfoDto>;

  /**
   * 从受信任插件的 `ui/` 沙盒目录安全读取静态资源。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.pluginReadAsset}；支持基于 `ifNoneMatch` 的 ETag 协商与
   * 主进程目录穿越拦截（单文件上限 5 MiB）。
   *
   * @param req - 静态资源读取参数
   * @returns 资源字节内容、MIME 类型及缓存协商标识
   */
  readPluginAsset?(req: ReadPluginAssetInput): Promise<ReadPluginAssetResult>;

  /** 安全只读预览已安装完整插件包内的文档（README.md / SKILL.md / commands/*.md / agents/*.md 等）。 */
  readPluginBundleFile?(req: ReadPluginBundleFileInput): Promise<ReadPluginBundleFileResult>;

  /**
   * 为插件静态界面注册按 `(daemonId, pluginId)` 隔离的 `verdor-plugin://<originHash>/` 访问路径并返回可信 Origin（`design/0085`）。
   */
  buildPluginAssetUrl?(req: BuildPluginAssetUrlInput): Promise<BuildPluginAssetUrlResult>;

  /**
   * 获取插件声明式 SDUI 视图文档或基于 `(knownLayoutHash, knownDataRev)` 的增量补丁。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.pluginGetView}；未传 `viewId` 时主进程默认取 `'main'`，
   * 未传 `slot` 默认 `'compact'`，未传 `pageSize` 默认 `30`。
   *
   * @param req - 视图拉取与缓存协商请求
   * @returns 视图未变更标记、完整文档或增量补丁集合
   */
  getPluginView?(req: GetPluginViewInput): Promise<GetPluginViewResult>;

  /**
   * 按需拉取插件大载荷切片数据并执行基于 `knownEtag` 的 304 零重传缓存协商（`design/0078`）。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.pluginQueryData}；当远端旧版守护进程返回 `UNIMPLEMENTED` 时，
   * 优雅降级返回 `{ notModified: false, etag: '', payloadJson: '', staleAfterMs: 0, errorReason: 'UNSUPPORTED' }`。
   *
   * @param req - 切片数据查询与缓存协商请求
   * @returns 切片响应载荷或未变更标记
   */
  queryPluginData?(req: QueryPluginDataInput): Promise<QueryPluginDataResult>;

  /**
   * 执行插件 SDUI 视图中的显式交互动作或触发游标分页加载。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.pluginInvokeAction}；可携带本地视图状态并接收面板开关、
   * 引用回复文本、原生面板跳转（`navigateTarget`）等 UI 副作用指令。
   *
   * @param req - 插件动作调用参数
   * @returns 动作执行结果、增量补丁及 UI 控制指令
   */
  invokePluginAction?(req: InvokePluginActionInput): Promise<InvokePluginActionResult>;

  /**
   * 聚合当前工作区或指定会话中所有已启用 `board.status@v1` 插件上报的状态条目。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.pluginListBoardStatus}；同时兼容历史字符串 `workspaceRoot`
   * 与新对象 `{ workspaceRoot, sessionId, nodeId }` 入参，未连接或异常时返回空数组以保证看板可用性。
   *
   * @param reqOrWorkspaceRoot - 可选工作区路径字符串或含 `sessionId` 的对象参数
   * @returns 扁平化的插件看板状态条目列表
   */
  listPluginBoardStatus?(
    reqOrWorkspaceRoot?: ListPluginBoardStatusInput,
  ): Promise<PluginBoardStatusItemDto[]>;

  /**
   * 将插件实体登记或置顶至当前会话实况看板「状态」分组（`design/0078`）。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.pluginTrackBoardStatus}。
   *
   * @param req - 看板状态登记请求参数
   * @returns 登记结果及更新后的会话看板状态列表
   */
  trackPluginBoardStatus?(req: TrackPluginBoardStatusInput): Promise<TrackPluginBoardStatusResult>;

  /**
   * 从当前会话实况看板「状态」分组取消登记指定条目（`design/0078`）。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.pluginUntrackBoardStatus}。
   *
   * @param req - 看板状态取消登记请求参数
   * @returns 移除结果及剩余会话看板状态列表
   */
  untrackPluginBoardStatus?(
    req: UntrackPluginBoardStatusInput,
  ): Promise<UntrackPluginBoardStatusResult>;

  /** 只读扫描本机 Claude Code 与 Codex 插件缓存。 */
  scanLocalExternalPlugins?(
    req?: ScanLocalExternalPluginsInput,
  ): Promise<ScanLocalExternalPluginsResult>;

  /** 探测外部插件或市场目录，返回兼容性、命令与环境变量预审报告。 */
  inspectExternalPlugin?(
    req: InspectExternalPluginInput,
  ): Promise<ExternalPluginInspectionDto>;

  /** 转换并原子安装外部插件至守护进程全局插件目录。 */
  installExternalPlugin?(
    req: InstallExternalPluginInput,
  ): Promise<InstallExternalPluginResult>;

  /** 检查或执行已导入外部插件的版本更新。 */
  updateImportedPlugin?(
    req: UpdateImportedPluginInput,
  ): Promise<UpdateImportedPluginResult>;

  /** 停止并卸载已安装的全局插件。 */
  uninstallPlugin?(req: UninstallPluginInput): Promise<UninstallPluginResult>;

  /** 同步桌面原生内置浏览器 Cookie 快照至 Daemon 共享 Cookie Store（仅在开关开启时落盘）。 */
  browserImportCookies?(
    cookies: readonly DaemonBrowserCookieEntry[],
    source?: string,
  ): Promise<DaemonBrowserImportCookiesResult>;

  /** 列出全部已订阅市场源（官方内置源 + 自定义私有源）。 */
  listMarketSources?(req?: ListMarketSourcesInput): Promise<ListMarketSourcesResult>;
  /** 新增或更新自定义市场源订阅配置。 */
  upsertMarketSource?(req: UpsertMarketSourceInput): Promise<MarketSourceInfoDto>;
  /** 移除非内置自定义市场源。 */
  removeMarketSource?(req: RemoveMarketSourceInput): Promise<RemoveMarketSourceResult>;
  /** 跨已启用市场源检索双区目录条目。 */
  searchMarket?(req?: SearchMarketInput): Promise<SearchMarketResult>;
  /** 获取单个市场条目的完整详情、`OVERVIEW.md` 与版本资产表。 */
  getMarketItem?(req: GetMarketItemInput): Promise<MarketListingDetailDto>;
  /** 安装前预审目标平台资产、T0–T3 风险等级、权限与环境变量要求。 */
  inspectMarketItem?(req: InspectMarketItemInput): Promise<MarketInspectionDto>;
  /** 下载、校验 SHA-256/签名并原子安装市场条目。 */
  installMarketItem?(req: InstallMarketItemInput): Promise<InstallMarketItemResult>;
  /** 批量检查已安装市场扩展包的更新与 `yanked` 安全通告。 */
  checkMarketUpdates?(req?: CheckMarketUpdatesInput): Promise<CheckMarketUpdatesResult>;

  /** 列出待审批的插件高风险写操作请求（独立于 AI 工具自动通过策略）。 */
  listPendingPluginApprovals?(
    req?: ListPendingPluginApprovalsInput,
  ): Promise<ListPendingPluginApprovalsResult>;
  /** 批准或拒绝宿主托管的插件写操作审批请求。 */
  resolvePluginApproval?(
    req: ResolvePluginApprovalInput,
  ): Promise<ResolvePluginApprovalResult>;
  /** 列举已启用插件注册的协议级斜杠命令。 */
  listPluginSlashCommands?(
    req?: ListPluginSlashCommandsInput,
  ): Promise<ListPluginSlashCommandsResult>;
  /** 调用指定插件的协议级斜杠命令。 */
  invokePluginSlashCommand?(
    req: InvokePluginSlashCommandInput,
  ): Promise<InvokePluginSlashCommandResult>;
  /** 补全插件提供的协议级 `@` 上下文候选项。 */
  completePluginMention?(
    req: CompletePluginMentionInput,
  ): Promise<CompletePluginMentionResult>;
  /** 解析插件 `@` 候选项以获取可见预览与可注入上下文。 */
  resolvePluginMention?(
    req: ResolvePluginMentionInput,
  ): Promise<ResolvePluginMentionResult>;
  /** 请求插件基于受限暂存区 Diff 生成提交说明草稿（仅草稿，不自动提交）。 */
  suggestPluginCommitMessage?(
    req: SuggestPluginCommitMessageInput,
  ): Promise<SuggestPluginCommitMessageResult>;
  /** 查询指定插件声明的 `secret:<key>` 隔离凭据配置状态（永不回传明文）。 */
  getPluginSecretStatus?(
    req: GetPluginSecretStatusInput,
  ): Promise<GetPluginSecretStatusResult>;
  /** 原子写入或清除指定插件声明的 `secret:<key>` 隔离凭据（Write-Only）。 */
  setPluginSecrets?(req: SetPluginSecretsInput): Promise<SetPluginSecretsResult>;
  /** 触发市场源与标准文件夹立即重扫并返回实时能力汇总指标（`design/0087`）。 */
  rescanMarketplaceCapabilities?(
    req?: RescanMarketplaceCapabilitiesInput,
  ): Promise<RescanMarketplaceCapabilitiesResult>;
  /** 记录只读外部发现能力的确认启用或幽篁侧停用决策，绝不改写原目录文件（`design/0087`）。 */
  setExternalCapabilityDecision?(
    req: SetExternalCapabilityDecisionInput,
  ): Promise<SetExternalCapabilityDecisionResult>;
  /** 流式分片读取受信任插件沙盒内的大体积静态资产（单片 `<= 1 MiB`，上限 `64 MiB`，`design/0091`）。 */
  readPluginAssetChunk?(
    req: ReadPluginAssetChunkInput,
  ): Promise<ReadPluginAssetChunkResult>;
  /** 向归属守护进程上报本机当前已打开的插件独立窗口脱敏快照（`design/0091`）。 */
  reportPluginWindowState?(
    req: ReportPluginWindowStateInput,
  ): Promise<ReportPluginWindowStateResult>;
  /** 打开或激活一个插件独立窗口或悬浮挂件（`design/0091`）。 */
  openPluginWindow?(req: OpenPluginWindowInput): Promise<OpenPluginWindowResult>;
  /** 更新已打开插件独立窗口的标题、尺寸、置顶或摘要属性（`design/0091`）。 */
  updatePluginWindow?(req: UpdatePluginWindowInput): Promise<UpdatePluginWindowResult>;
  /** 关闭指定或全部插件独立窗口（`design/0091`）。 */
  closePluginWindow?(req?: ClosePluginWindowInput): Promise<ClosePluginWindowResult>;
  /** 列举当前宿主已打开的插件独立窗口脱敏实例列表与悬浮全局显隐态（`design/0091`）。 */
  listPluginWindows?(req?: ListPluginWindowsInput): Promise<ListPluginWindowsResult>;
  /** 设置或取消指定插件后台自动弹出独立窗口的本机抑制状态（`design/0091`）。 */
  setPluginAutoPopupSuppressed?(
    req: SetPluginAutoPopupSuppressedInput,
  ): Promise<SetPluginAutoPopupSuppressedResult>;
  /** 一键隐藏或恢复全部插件悬浮挂件（`design/0091`）。 */
  toggleAllPluginOverlays?(
    req?: ToggleAllPluginOverlaysInput,
  ): Promise<ToggleAllPluginOverlaysResult>;
  /** 将工作台右侧栏插件页签一键拆出为独立 `panel` 窗口（`design/0091`）。 */
  popOutPluginTab?(req: PopOutPluginTabInput): Promise<PopOutPluginTabResult>;
  /** 将独立 `panel` 窗口一键收拢回工作台右侧栏（`design/0091`）。 */
  dockPluginWindow?(req: DockPluginWindowInput): Promise<DockPluginWindowResult>;
  /** 订阅守护进程下发的 `PluginWindowCommandNotice` 事件（严格透传归属 `nodeId`，`design/0091`）。 */
  onPluginWindowCommand?(cb: (event: WithNodeId<PluginWindowCommandEvent>) => void): () => void;
  /** 订阅宿主已打开插件独立窗口列表与全局悬浮显隐态变更事件（`design/0091`）。 */
  onPluginWindowListChanged?(cb: (event: PluginWindowListChangedEvent) => void): () => void;
  /** 订阅独立 `panel` 窗口请求收拢回主工作台右侧栏的事件（`design/0091`）。 */
  onPluginWindowDocked?(cb: (event: PluginWindowDockedEvent) => void): () => void;
}
