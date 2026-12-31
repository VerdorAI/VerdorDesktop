/**
 * `[Shared]` Electron 主进程与渲染进程共享的 IPC 通道名常量定义。
 *
 * @remarks
 * 本模块仅包含纯字符串常量字面量，不引入 Node、Electron 或 DOM 运行时依赖，
 * 可安全被 `main`、`preload`、`renderer` 及单测同时引用。
 * 对应设计与规范见 `spec/0004`、`design/0001`、`design/0013`、`design/0016`、`design/0030` 与 `design/0036`。
 * 新增或变更通道名时，必须同步核对 `src/main/ipc/` 注册器与
 * `src/preload/namespaces/` 白名单映射。
 */

// ==============================
// 请求-响应型 IPC 通道（ipcMain.handle / ipcRenderer.invoke）
// ==============================

/**
 * 渲染进程向主进程发起异步请求并等待结果的 IPC 通道映射表。
 *
 * @remarks
 * 通道命名统一遵循 `verdor:<domain>:<action>` 约定；其中 `profiles*` 与
 * `preferences*` 仅承载非敏感 UI 偏好与远程节点地址档案，严禁经由这些通道
 * 存储或传输模型配置、API Key 或 OAuth Token。
 */
export const IPC_INVOKE = {
  /** 连接与发现：获取当前守护进程连接状态快照。 */
  connectionGetState: 'verdor:connection:get-state',
  /** 连接与发现：探测本机常驻守护进程端点文件与存活状态。 */
  connectionProbeLocal: 'verdor:connection:probe-local',
  /** 连接与发现：按指定运行模式与传输配置连接守护进程。 */
  connectionConnect: 'verdor:connection:connect',
  /** 连接与发现：断开当前守护进程连接并清理本地流/边车资源。 */
  connectionDisconnect: 'verdor:connection:disconnect',

  /** 多设备并行池与智能选路（`design/0085`）。 */
  devicesList: 'verdor:devices:list',
  devicesGetState: 'verdor:devices:get-state',
  devicesConnect: 'verdor:devices:connect',
  devicesDisconnect: 'verdor:devices:disconnect',
  devicesUpdateMeta: 'verdor:devices:update-meta',
  devicesSetRoutingPolicy: 'verdor:devices:set-routing-policy',
  devicesProbeRoutes: 'verdor:devices:probe-routes',
  devicesListDirectCredentials: 'verdor:devices:list-direct-credentials',
  devicesRevokeDirectCredential: 'verdor:devices:revoke-direct-credential',
  devicesGenerateDirectPairLink: 'verdor:devices:generate-direct-pair-link',
  devicesConsumeDirectPairLink: 'verdor:devices:consume-direct-pair-link',

  /** 桌面配置与档案：读取已保存的远程节点地址档案列表（不含密钥）。 */
  profilesList: 'verdor:profiles:list',
  /** 桌面配置与档案：新增或更新远程节点地址档案（不含密钥）。 */
  profilesSave: 'verdor:profiles:save',
  /** 桌面配置与档案：按档案 ID 删除远程节点地址档案。 */
  profilesDelete: 'verdor:profiles:delete',
  /** 桌面配置与档案：读取桌面本地 UI 偏好配置。 */
  preferencesGet: 'verdor:preferences:get',
  /** 桌面配置与档案：增量更新并持久化桌面本地 UI 偏好配置。 */
  preferencesUpdate: 'verdor:preferences:update',
  /** 应用国际化：切换主进程语言、重建原生菜单/托盘并更新出站 `x-verdor-locale` 请求头。 */
  appSetLocale: 'verdor:app:set-locale',
  /** 应用国际化：读取操作系统当前语言（Electron `app.getLocale()`）。 */
  appGetSystemLocale: 'verdor:app:get-system-locale',
  /** 桌面配置与档案：打开原生系统目录选择对话框并返回所选路径。 */
  dialogSelectDirectory: 'verdor:dialog:select-directory',
  /** 桌面配置与档案：打开原生系统单文件选择对话框并返回所选文件路径（用于临时查看外部文件）。 */
  dialogSelectFile: 'verdor:dialog:select-file',
  /** 本地系统外壳：使用操作系统默认关联应用打开指定本机物理文件（BUG 0172）。 */
  shellOpenPath: 'verdor:shell:open-path',
  /** 本地系统外壳：在系统文件管理器中定位并高亮指定本机物理文件或文件夹（BUG 0172）。 */
  shellShowItemInFolder: 'verdor:shell:show-item-in-folder',
  /** 窗口状态：查询当前主窗口是否处于系统原生全屏态（用于 macOS 全屏隐藏红绿灯后的顶栏重排）。 */
  windowGetFullscreen: 'verdor:window:get-fullscreen',
  /** 窗口状态：查询当前主窗口是否处于最大化态（用于 Windows/Linux 自绘最大化/还原图标同步）。 */
  windowGetMaximized: 'verdor:window:get-maximized',
  /** 窗口控制：最小化当前主窗口至任务栏。 */
  windowMinimize: 'verdor:window:minimize',
  /** 窗口控制：切换当前主窗口最大化/还原态。 */
  windowToggleMaximize: 'verdor:window:toggle-maximize',
  /** 窗口控制：请求关闭当前主窗口（Windows/Linux 下依托盘可用性隐藏至系统托盘或降级最小化）。 */
  windowClose: 'verdor:window:close',

  /** NodeService：列出或强制重新探测当前节点可用的 Agent Harness 列表。 */
  nodeListHarnesses: 'verdor:node:list-harnesses',
  /** NodeService：对指定外部 Harness 执行建会前无副作用预热，获取实时模型列表与可选 Effort。 */
  nodeWarmupHarness: 'verdor:node:warmup-harness',
  /** NodeService：发起托管安装/升级指定外部助手的流式任务。 */
  nodeInstallHarnessStart: 'verdor:node:install-harness-start',
  /** NodeService：中止指定请求对应的托管安装流式任务。 */
  nodeInstallHarnessCancel: 'verdor:node:install-harness-cancel',
  /** NodeService：卸载指定外部助手的托管版本。 */
  nodeUninstallHarness: 'verdor:node:uninstall-harness',
  /** NodeService：查询精选目录中各外部助手的最新版本与可升级状态。 */
  nodeCheckHarnessCatalogUpdates: 'verdor:node:check-harness-catalog-updates',
  /** NodeService：发起指定外部助手的流式认证任务（URL / 终端 PTY）。 */
  nodeStartHarnessAuthStart: 'verdor:node:start-harness-auth-start',
  /** NodeService：中止指定请求对应的外部助手认证流。 */
  nodeStartHarnessAuthCancel: 'verdor:node:start-harness-auth-cancel',
  /** NodeService：退出指定外部助手的登录态并排空旧连接。 */
  nodeLogoutHarness: 'verdor:node:logout-harness',
  /** NodeService：获取当前节点的一次只读运行时观测快照（design/0101）。 */
  nodeGetRuntimeMonitorSnapshot: 'verdor:node:get-runtime-monitor-snapshot',
  /** 原生任务管理器：单实例唤出或聚焦原生任务管理器独立面板窗口（design/0101）。 */
  taskManagerOpen: 'verdor:task-manager:open',

  /** SessionService：在指定工作区创建新的 Agent 会话。 */
  sessionCreate: 'verdor:session:create',
  /** SessionService：发起流式建会（推送冷启动阶段事件与最终就绪会话摘要）。 */
  sessionCreateStreamStart: 'verdor:session:create-stream-start',
  /** SessionService：主动中止指定请求对应的流式建会过程并触发服务端回滚清理。 */
  sessionCreateStreamCancel: 'verdor:session:create-stream-cancel',
  /** SessionService：查询当前节点或指定工作区下的会话摘要列表。 */
  sessionList: 'verdor:session:list',
  sessionListPage: 'verdor:session:list-page',
  sessionPreviewArchive: 'verdor:session:preview-archive',
  sessionArchive: 'verdor:session:archive',
  sessionUnarchive: 'verdor:session:unarchive',
  sessionArchiveSnapshot: 'verdor:session:archive-snapshot',
  sessionReclaimWorktree: 'verdor:session:reclaim-worktree',
  /** SessionService：拉取指定会话的近期消息窗口、待审批项与近期事件快照。 */
  sessionGetSnapshot: 'verdor:session:get-snapshot',
  sessionClearRecap: 'verdor:session:clear-recap',
  /** SessionService：按需立即生成或刷新会话回顾（design/0067）。 */
  sessionRefreshRecap: 'verdor:session:refresh-recap',
  /** SessionService：基于最近可见问答按需重新生成候选会话标题（design/0067）。 */
  sessionRegenerateTitle: 'verdor:session:regenerate-title',
  /** SessionService：基于会话主题按需生成标签建议候选（design/0067）。 */
  sessionSuggestTags: 'verdor:session:suggest-tags',
  /** SessionService：读取、写入与删除持久化输入框草稿（BUG 0133）。 */
  sessionGetComposerDraft: 'verdor:session:get-composer-draft',
  sessionUpsertComposerDraft: 'verdor:session:upsert-composer-draft',
  sessionDeleteComposerDraft: 'verdor:session:delete-composer-draft',
  /** SessionService：读取、写入与删除会话级 Right Side 协作布局状态（design/0063）。 */
  sessionGetRightSideState: 'verdor:session:get-right-side-state',
  sessionUpsertRightSideState: 'verdor:session:upsert-right-side-state',
  sessionDeleteRightSideState: 'verdor:session:delete-right-side-state',
  /** SessionService：按游标向前分页懒加载指定会话更早期的历史消息。 */
  sessionListMessages: 'verdor:session:list-messages',
  /** SessionService：删除指定会话并按需清理关联 Git Worktree 与后台任务。 */
  sessionDelete: 'verdor:session:delete',
  /** SessionService：订阅指定会话的增量服务端事件流。 */
  sessionWatch: 'verdor:session:watch',
  /** SessionService：取消订阅指定会话的增量服务端事件流。 */
  sessionUnwatch: 'verdor:session:unwatch',
  /** SessionService：向运行中或空闲会话发送指令（提问、插话、中断、审批等）。 */
  sessionSendCommand: 'verdor:session:send-command',
  /** SessionService：按 clientCmdId 查询权威命令受理与执行状态（BUG 0106）。 */
  sessionGetCommandResult: 'verdor:session:get-command-result',
  /** SessionService：更新会话元数据（标题、多选关联项目、标签、置顶与已读位点）。 */
  sessionUpdateMetadata: 'verdor:session:update-metadata',
  /** SessionService：列举全局可复用的会话标签定义。 */
  sessionListTagDefinitions: 'verdor:session:list-tag-definitions',
  /** SessionService：新建或更新全局会话标签定义。 */
  sessionUpsertTagDefinition: 'verdor:session:upsert-tag-definition',
  /** SessionService：删除全局会话标签定义并级联解绑。 */
  sessionDeleteTagDefinition: 'verdor:session:delete-tag-definition',
  /** SessionService：单事务批量删除全局标签定义并级联解绑对话与项目（design/0082）。 */
  sessionBatchDeleteTagDefinitions: 'verdor:session:batch-delete-tag-definitions',
  /** SessionService：将多个源全局标签合并至目标保留标签（design/0082）。 */
  sessionMergeTagDefinitions: 'verdor:session:merge-tag-definitions',
  /** SessionService：批量为多个会话追加或移除全局标签绑定（design/0082）。 */
  sessionBatchUpdateSessionTags: 'verdor:session:batch-update-session-tags',
  /** SessionService：查询指定会话在底层引擎中的可分叉历史消息锚点列表。 */
  sessionListForkPoints: 'verdor:session:list-fork-points',
  /** SessionService：从指定历史锚点或分支末梢分叉出平行顶层新会话。 */
  sessionFork: 'verdor:session:fork',
  /** SessionService：原位三模态回退指定轮次（对话 / 文件 / 对话与文件）并返回重编辑预填载荷。 */
  sessionRollback: 'verdor:session:rollback',
  /** SessionService：原位对称恢复最近回退的对话轮次与/或工作区文件。 */
  sessionRedo: 'verdor:session:redo',
  /** SessionService：查询会话各轮次检查点摘要、累计文件变更统计与外部手改状态。 */
  sessionListTurnCheckpoints: 'verdor:session:list-turn-checkpoints',
  /** SessionService：按需查询单个轮次检查点的累计变更统计、文件明细清单与外部手改状态。 */
  sessionGetTurnCheckpointDetail: 'verdor:session:get-turn-checkpoint-detail',
  /** SessionService：查询指定轮次检查点相对当前实时工作区文件的 Unified Diff 对比。 */
  sessionGetTurnCheckpointDiff: 'verdor:session:get-turn-checkpoint-diff',
  /** SessionService：准备跨渠道对话接续预览、接收方披露与双侧窗口预算评估（design/0050）。 */
  sessionPrepareContinuation: 'verdor:session:prepare-continuation',
  /** SessionService：分页读取跨渠道对话接续净化后历史预览正文。 */
  sessionReadContinuationPreview: 'verdor:session:read-continuation-preview',
  /** SessionService：启动平台摘要服务流式生成跨渠道接续摘要草案。 */
  sessionGenerateContinuationSummaryStart: 'verdor:session:generate-continuation-summary-start',
  /** SessionService：中止指定请求对应的接续摘要生成流。 */
  sessionGenerateContinuationSummaryCancel: 'verdor:session:generate-continuation-summary-cancel',
  /** SessionService：最终显式确认并提交跨渠道对话接续。 */
  sessionCommitContinuation: 'verdor:session:commit-continuation',
  /** SessionService：查询指定跨渠道接续操作实时状态。 */
  sessionGetContinuation: 'verdor:session:get-continuation',
  /** SessionService：取消未提交接续预览或释放核对隔离态。 */
  sessionCancelContinuation: 'verdor:session:cancel-continuation',

  /** BackgroundService：在工作区创建用户交互式 PTY 终端任务。 */
  backgroundCreateTerminal: 'verdor:background:create-terminal',
  /** BackgroundService：按会话、工作区或作用域列出受管后台任务与终端。 */
  backgroundList: 'verdor:background:list',
  /** BackgroundService：订阅指定后台任务或 PTY 终端的输出与状态流。 */
  backgroundWatch: 'verdor:background:watch',
  /** BackgroundService：取消订阅指定后台任务或 PTY 终端的输出流。 */
  backgroundUnwatch: 'verdor:background:unwatch',
  /** BackgroundService：向目标 PTY 终端写入标准输入字节或文本。 */
  backgroundWriteInput: 'verdor:background:write-input',
  /** BackgroundService：调整目标 PTY 终端的行列尺寸。 */
  backgroundResize: 'verdor:background:resize',
  /** BackgroundService：声明当前客户端接管目标 PTY 终端视口并同步尺寸。 */
  backgroundClaimViewport: 'verdor:background:claim-viewport',
  /** BackgroundService：终止指定后台任务或交互式 PTY 终端进程。 */
  backgroundKill: 'verdor:background:kill',
  /** BackgroundService：读取指定后台任务的历史日志分片与结构化时间线事件。 */
  backgroundGetHistory: 'verdor:background:getHistory',
  /** BackgroundService：删除指定已结束后台任务的历史持久化记录与本地日志。 */
  backgroundDeleteHistory: 'verdor:background:deleteHistory',
  /** BackgroundService：在指定会话或工作区目录启动单命令 PTY 快捷终端（design/0104）。 */
  backgroundRunQuickShell: 'verdor:background:run-quick-shell',
  /** BackgroundService：分页或按关键字检索快捷终端洁净命令输出文本（design/0104）。 */
  backgroundGetQuickShellTranscript: 'verdor:background:get-quick-shell-transcript',

  /** WorkspaceService：在指定工作区内检索并补全 `@` 文件/目录引用候选。 */
  workspaceCompleteMention: 'verdor:workspace:complete-mention',
  /** WorkspaceService：获取指定工作区目录的 Git 分支、提交与变更状态。 */
  workspaceGetGitStatus: 'verdor:workspace:get-git-status',
  /** WorkspaceService：列出指定工作区所属仓库下的全部 Git Worktree。 */
  workspaceListWorktrees: 'verdor:workspace:list-worktrees',
  /** WorkspaceService：查询指定工作区下可用的技能（Skill）定义列表。 */
  workspaceListSkills: 'verdor:workspace:list-skills',
  /** WorkspaceService：更新指定会话的动态技能启用/禁用名单。 */
  workspaceUpdateSessionSkills: 'verdor:workspace:update-session-skills',
  /** WorkspaceService：只读预览指定已发现技能的 `SKILL.md` 正文与参考资料清单。 */
  workspaceReadSkillContent: 'verdor:workspace:read-skill-content',
  /** WorkspaceService：只读扫描本机与工作区未托管的 `SKILL.md` 技能候选列表。 */
  workspaceScanLocalSkills: 'verdor:workspace:scan-local-skills',
  /** WorkspaceService：从 Git 仓库或本地目录安全导入技能至全局或工作区托管目录。 */
  workspaceImportSkill: 'verdor:workspace:import-skill',
  /** WorkspaceService：查询指定会话上下文中可用的斜杠命令（Slash Command）列表。 */
  workspaceListCommands: 'verdor:workspace:list-commands',
  /** WorkspaceService：创建隔离 Git Worktree。 */
  workspaceCreateWorktree: 'verdor:workspace:create-worktree',
  /** WorkspaceService：移除非主 Git Worktree。 */
  workspaceRemoveWorktree: 'verdor:workspace:remove-worktree',
  /** WorkspaceService：直读指定文件的 Unified Diff。 */
  workspaceGetFileDiff: 'verdor:workspace:get-file-diff',
  /** WorkspaceService：直读指定文件双侧（或未合并冲突三阶段）完整 UTF-8 原文（design/0103）。 */
  workspaceGetFileDiffContents: 'verdor:workspace:get-file-diff-contents',
  /** WorkspaceService：分页查询指定工作区 Git 只读提交历史与可选引用候选（design/0070）。 */
  workspaceListGitCommits: 'verdor:workspace:list-git-commits',
  /** WorkspaceService：查询指定提交的完整元信息与变更文件清单（design/0070）。 */
  workspaceGetGitCommitDetail: 'verdor:workspace:get-git-commit-detail',
  /** WorkspaceService：直读指定提交中单个文件的 Unified Diff（design/0070）。 */
  workspaceGetGitCommitFileDiff: 'verdor:workspace:get-git-commit-file-diff',
  /** WorkspaceService：暂存或取消暂存工作区文件。 */
  workspaceStageFiles: 'verdor:workspace:stage-files',
  /** WorkspaceService：丢弃/回滚指定工作区文件修改。 */
  workspaceDiscardFiles: 'verdor:workspace:discard-files',
  /** WorkspaceService：提交已暂存工作区变更。 */
  workspaceCommitChanges: 'verdor:workspace:commit-changes',
  /** WorkspaceService：基于已暂存非敏感 Diff 生成提交说明草稿（内置高阶能力优先、插件协同，design/0067）。 */
  workspaceSuggestCommitMessage: 'verdor:workspace:suggest-commit-message',
  /** WorkspaceService：按层列出工作区目录内容。 */
  workspaceListDirectory: 'verdor:workspace:list-directory',
  /** WorkspaceService：安全直读工作区文件正文或白名单图片。 */
  workspaceReadFile: 'verdor:workspace:read-file',
  /** WorkspaceService：在工作区边界内安全写回文本文件。 */
  workspaceWriteFile: 'verdor:workspace:write-file',
  /** WorkspaceService：在受控只读预览语义下读取工作区之外的常规外部文件。 */
  workspaceReadExternalFile: 'verdor:workspace:read-external-file',
  /** WorkspaceService：注册当前活跃展开目录的 `fsnotify` 变更监听。 */
  workspaceWatchDirs: 'verdor:workspace:watch-dirs',

  /** BrowserSurfaceManager：导航至受白名单保护的预览 URL 并同步边界。 */
  browserNavigate: 'verdor:browser:navigate',
  /** BrowserSurfaceManager：浏览器历史后退。 */
  browserGoBack: 'verdor:browser:go-back',
  /** BrowserSurfaceManager：浏览器历史前进。 */
  browserGoForward: 'verdor:browser:go-forward',
  /** BrowserSurfaceManager：重新加载当前预览页面。 */
  browserReload: 'verdor:browser:reload',
  /** BrowserSurfaceManager：打开独立 Chromium DevTools 窗口。 */
  browserOpenDevTools: 'verdor:browser:open-devtools',
  /** BrowserSurfaceManager：同步原生 WebContentsView 边界矩形。 */
  browserSyncBounds: 'verdor:browser:sync-bounds',
  /** BrowserSurfaceManager：切换遮挡冻结态并返回末帧截图（支持两阶段双缓冲与单跳边界恢复）。 */
  browserSetOccluded: 'verdor:browser:set-occluded',
  /** BrowserSurfaceManager：两阶段双缓冲冻结落屏确认，按令牌正式隐藏原生 WebContentsView。 */
  browserCommitOccludedHidden: 'verdor:browser:commit-occluded-hidden',
  /** BrowserSurfaceManager：单跳原子同步最新视口边界并恢复原生 WebContentsView 可见。 */
  browserRevealSurface: 'verdor:browser:reveal-surface',
  /** OverlayPortalManager：同步同进程透明子窗口 Portal 客户区几何矩形并以非激活态展示。 */
  browserOverlayPortalSync: 'verdor:browser:overlay-portal-sync',
  /** OverlayPortalManager：隐藏同进程透明子窗口 Portal。 */
  browserOverlayPortalHide: 'verdor:browser:overlay-portal-hide',
  /** OverlayPortalManager：同步内置浏览器悬浮控制条专用透明子窗口边界并以非激活态展示。 */
  browserPillPortalSync: 'verdor:browser:pill-portal-sync',
  /** OverlayPortalManager：隐藏内置浏览器悬浮控制条专用透明子窗口。 */
  browserPillPortalHide: 'verdor:browser:pill-portal-hide',
  /** BrowserUse：将渲染层某会话的全部已打开浏览器标签页摘要同步至主进程（供 AI 自动列举与免交接控制）。 */
  browserSyncSessionTabs: 'verdor:browser:sync-session-tabs',
  /** BrowserSurfaceManager：销毁指定槽位原生浏览器视图。 */
  browserDisposeView: 'verdor:browser:dispose-view',
  /** BrowserSurfaceManager：导出旧版 persist:verdor-preview 分区 Cookie 供一次性迁移。 */
  browserExportLegacyCookies: 'verdor:browser:export-legacy-cookies',
  /** BrowserSurfaceManager：迁移确认后清空旧版 persist:verdor-preview 分区 Cookie。 */
  browserClearLegacyCookies: 'verdor:browser:clear-legacy-cookies',
  /** BrowserUse：执行标签页移交、暂停、恢复或收回控制权。 */
  browserSetTabControlState: 'verdor:browser:set-tab-control-state',
  /** BrowserUse：开启或关闭独立元素圈选标注模式。 */
  browserSetAnnotationMode: 'verdor:browser:set-annotation-mode',
  /** BrowserUse：渲染层回执受控标签页物化后的有效视口边界。 */
  browserAckTabMaterialized: 'verdor:browser:ack-tab-materialized',
  /** BrowserUse：向主进程上报当前活跃会话标识。 */
  browserReportActiveSession: 'verdor:browser:report-active-session',
  /** BrowserSurfaceManager：同步主窗口当前活跃会话 ID（允许 `null` 表示欢迎页）。 */
  browserSetActiveSession: 'verdor:browser:set-active-session',
  /** BrowserSurfaceManager：切离会话时批量隐藏该会话全部原生浏览器视图并撤除景深覆层（绝不销毁）。 */
  browserSuspendSessionSurfaces: 'verdor:browser:suspend-session-surfaces',
  /** BrowserSurfaceManager：删除/归档会话时批量销毁该会话全部原生浏览器视图与受控租约。 */
  browserDisposeSessionSurfaces: 'verdor:browser:dispose-session-surfaces',
  /** BrowserSurfaceManager：欢迎态无刷新接力至新会话时原地重绑活跃原生浏览器表面键（design/0102）。 */
  browserRebindSessionSurfaces: 'verdor:browser:rebind-session-surfaces',

  /** ConfigService：读取脱敏后的全局配置摘要（不含任何明文凭证）。 */
  configGetSummary: 'verdor:config:get-summary',
  /** ConfigService：更新全局默认模型、思考深度与 Bamboo 平台高阶能力配置。 */
  configUpdateSettings: 'verdor:config:update-settings',
  /** ConfigService：新增或更新模型服务商端点与模型列表配置。 */
  configUpsertModelProvider: 'verdor:config:upsert-model-provider',
  /** ConfigService：删除指定模型服务商及其关联凭据。 */
  configDeleteModelProvider: 'verdor:config:delete-model-provider',
  /** ConfigService：Write-Only 单向写入模型服务商 API 密钥或环境变量引用（绝不回传明文）。 */
  configSetProviderAuth: 'verdor:config:set-provider-auth',
  /** ConfigService：清除指定模型服务商已保存的凭据。 */
  configDeleteProviderAuth: 'verdor:config:delete-provider-auth',
  /** ConfigService：按协议方言执行服务商鉴权连通测速（支持草稿内存试测）。 */
  configTestProviderConnection: 'verdor:config:test-provider-connection',
  /** ConfigService：对所选高阶能力模型发起最小真实 Complete 试测（design/0067）。 */
  configTestCapabilityModel: 'verdor:config:test-capability-model',
  /** ConfigService：读取平台高阶能力实时就绪态及最近 20 条脱敏后台调用记录（design/0067）。 */
  configGetPlatformAICapabilityStatus: 'verdor:config:get-platform-ai-capability-status',
  /** ConfigService：按协议方言在线拉取服务商可用模型列表并富化元信息。 */
  configFetchProviderModels: 'verdor:config:fetch-provider-models',
  /** ConfigService：获取守护进程权威内置的预置模型服务商模板清单。 */
  configListProviderPresets: 'verdor:config:list-provider-presets',
  /** ConfigService：批量解析模型上下文窗口、模态与能力元信息（本地配置 + models.dev 缓存）。 */
  configResolveModelMetadata: 'verdor:config:resolve-model-metadata',
  /** ConfigService：更新指定执行引擎（Harness）的非敏感配置项（含隔离模式切换）。 */
  configUpdateHarness: 'verdor:config:update-harness',
  /** ConfigService：列举指定外部引擎的全部多账号列表与实时认证状态（design/0068）。 */
  configListHarnessAccounts: 'verdor:config:list-harness-accounts',
  /** ConfigService：为指定外部引擎新建独立受管账号（design/0068）。 */
  configCreateHarnessAccount: 'verdor:config:create-harness-account',
  /** ConfigService：增量更新指定外部引擎账号配置（design/0068）。 */
  configUpdateHarnessAccount: 'verdor:config:update-harness-account',
  /** ConfigService：删除指定外部引擎受管账号并清理隔离目录（design/0068）。 */
  configDeleteHarnessAccount: 'verdor:config:delete-harness-account',
  /** ConfigService：切换指定外部引擎的默认建会账号（design/0068）。 */
  configSetDefaultHarnessAccount: 'verdor:config:set-default-harness-account',
  /** ConfigService：读取指定外部引擎与账号的原生第三方模型配置（BUG 0160）。 */
  configGetHarnessThirdPartyModels: 'verdor:config:get-harness-third-party-models',
  /** ConfigService：双向同步写回外部引擎原生第三方模型配置（BUG 0160）。 */
  configSaveHarnessThirdPartyModels: 'verdor:config:save-harness-third-party-models',
  /** ConfigService：在本地标准模型目录缓存中检索与计算推荐映射候选（design/0069）。 */
  configSearchModelCatalog: 'verdor:config:search-model-catalog',
  /** ConfigService：聚合返回全源未识别上下文模型与已登记映射台账（design/0069）。 */
  configListModelRegistryOverview: 'verdor:config:list-model-registry-overview',
  /** ConfigService：新增或更新一条模型上下文/标准目录映射绑定（design/0069）。 */
  configUpsertModelCatalogBinding: 'verdor:config:upsert-model-catalog-binding',
  /** ConfigService：移除指定模型上下文/标准目录映射绑定（design/0069）。 */
  configDeleteModelCatalogBinding: 'verdor:config:delete-model-catalog-binding',
  /** ConfigService：新增或更新自定义外部编码助手（脱敏仅回传 envKeys）。 */
  configUpsertCustomAcpProvider: 'verdor:config:upsert-custom-acp-provider',
  /** ConfigService：删除指定自定义外部编码助手配置。 */
  configDeleteCustomAcpProvider: 'verdor:config:delete-custom-acp-provider',
  /** ConfigService：读取当前守护进程节点身份标识与指纹摘要。 */
  configGetIdentity: 'verdor:config:get-identity',
  /** ConfigService：读取守护进程存储、Socket 与全局指令加载诊断信息。 */
  configGetDiagnostics: 'verdor:config:get-diagnostics',
  /** ConfigService：列举当前节点全部 MCP 服务器实时连通态与可用工具摘要。 */
  configListMcpServers: 'verdor:config:list-mcp-servers',
  /** ConfigService：新增或局部更新自定义 MCP 服务器配置。 */
  configUpsertMcpServer: 'verdor:config:upsert-mcp-server',
  /** ConfigService：删除自定义 MCP 服务器配置。 */
  configDeleteMcpServer: 'verdor:config:delete-mcp-server',
  /** ConfigService：启停指定自定义 MCP 服务器。 */
  configSetMcpServerEnabled: 'verdor:config:set-mcp-server-enabled',
  /** ConfigService：触发指定 MCP 服务器强制重连与工具重载。 */
  configReconnectMcpServer: 'verdor:config:reconnect-mcp-server',
  /** ConfigService：探测当前节点宿主机操作系统/环境变量代理快照（design/0089）。 */
  configDetectSystemProxy: 'verdor:config:detect-system-proxy',
  /** ConfigService：通过当前节点网络栈验证代理或草稿配置连通性（design/0089）。 */
  configTestNetworkProxy: 'verdor:config:test-network-proxy',

  /** Proxy：读取本机桌面端网络代理运行态与系统探测快照（design/0089）。 */
  proxyGetLocalConfig: 'verdor:proxy:get-local-config',
  /** Proxy：更新本机桌面端网络代理配置与安全凭据（design/0089）。 */
  proxyUpdateLocalConfig: 'verdor:proxy:update-local-config',
  /** Proxy：重新探测本机桌面端操作系统代理状态（design/0089）。 */
  proxyDetectLocalSystem: 'verdor:proxy:detect-local-system',
  /** Proxy：使用本机桌面端网络栈执行代理连通性测试（design/0089）。 */
  proxyTestLocal: 'verdor:proxy:test-local',

  /** PluginService：解析目标 URL 为统一五模板链接预览卡片数据。 */
  pluginPreviewLink: 'verdor:plugin:preview-link',
  /** PluginService：列出已发现的全局、工作区及内置插件信息与信任状态。 */
  pluginListPlugins: 'verdor:plugin:list-plugins',
  /** PluginService：批量评估需守护进程参与的插件激活态规则与可选动态检查（design/0102）。 */
  pluginEvaluateActivations: 'verdor:plugin:evaluate-activations',
  /** PluginService：更新插件信任状态、启用开关与已授予权限列表。 */
  pluginSetTrust: 'verdor:plugin:set-trust',
  /** PluginService：按插件声明目录安全读取静态 UI 资源并支持 ETag 协商。 */
  pluginReadAsset: 'verdor:plugin:read-asset',
  pluginReadBundleFile: 'verdor:plugin:read-bundle-file',
  /** PluginService：为插件界面注册按 `(daemonId, pluginId)` 隔离的 `verdor-plugin://<originHash>/` 访问路径（`design/0085`）。 */
  pluginBuildAssetUrl: 'verdor:plugin:build-asset-url',
  /** PluginService：拉取插件声明式 SDUI 视图文档或增量补丁。 */
  pluginGetView: 'verdor:plugin:get-view',
  /** PluginService：按需拉取插件大载荷数据切片并支持 ETag 304 协商缓存（design/0078）。 */
  pluginQueryData: 'verdor:plugin:query-data',
  /** PluginService：触发插件 SDUI 视图动作或分页数据加载。 */
  pluginInvokeAction: 'verdor:plugin:invoke-action',
  /** PluginService：聚合所有提供 `board.status@v1` 能力的插件看板状态项。 */
  pluginListBoardStatus: 'verdor:plugin:list-board-status',
  /** PluginService：将会话级插件实体登记或置顶至实况看板「状态」分组（design/0078）。 */
  pluginTrackBoardStatus: 'verdor:plugin:track-board-status',
  /** PluginService：从当前会话实况看板「状态」分组取消登记插件条目（design/0078）。 */
  pluginUntrackBoardStatus: 'verdor:plugin:untrack-board-status',
  /** PluginService：只读扫描本机 Claude Code 与 Codex 插件缓存。 */
  pluginScanLocalExternal: 'verdor:plugin:scan-local-external',
  /** PluginService：探测外部插件/市场来源并生成兼容性与环境变量预览报告。 */
  pluginInspectExternal: 'verdor:plugin:inspect-external',
  /** PluginService：转换并原子安装外部插件至守护进程全局插件目录。 */
  pluginInstallExternal: 'verdor:plugin:install-external',
  /** PluginService：检查或执行已导入外部插件的版本更新。 */
  pluginUpdateImported: 'verdor:plugin:update-imported',
  /** PluginService：停止并卸载已安装的全局插件。 */
  pluginUninstall: 'verdor:plugin:uninstall',
  /** PluginService：同步桌面原生内置浏览器 Cookie 快照至 Daemon 共享 Cookie Store。 */
  pluginBrowserImportCookies: 'verdor:plugin:browser-import-cookies',
  /** PluginService：列出全部已订阅市场源（官方内置源 + 自定义私有源）。 */
  pluginListMarketSources: 'verdor:plugin:list-market-sources',
  /** PluginService：新增或更新自定义市场源订阅配置。 */
  pluginUpsertMarketSource: 'verdor:plugin:upsert-market-source',
  /** PluginService：移除非内置的自定义市场源。 */
  pluginRemoveMarketSource: 'verdor:plugin:remove-market-source',
  /** PluginService：跨已启用市场源检索双区目录条目。 */
  pluginSearchMarket: 'verdor:plugin:search-market',
  /** PluginService：拉取指定市场条目的完整详情与 `OVERVIEW.md`。 */
  pluginGetMarketItem: 'verdor:plugin:get-market-item',
  /** PluginService：安装前预审目标平台资产、风险等级与所需凭据。 */
  pluginInspectMarketItem: 'verdor:plugin:inspect-market-item',
  /** PluginService：下载、校验并原子安装市场扩展包。 */
  pluginInstallMarketItem: 'verdor:plugin:install-market-item',
  /** PluginService：批量检查已安装市场扩展包的更新与 `yanked` 通告。 */
  pluginCheckMarketUpdates: 'verdor:plugin:check-market-updates',
  /** PluginService：列出待审批的插件高风险写操作请求。 */
  pluginListPendingApprovals: 'verdor:plugin:list-pending-approvals',
  /** PluginService：批准或拒绝指定插件操作审批请求。 */
  pluginResolveApproval: 'verdor:plugin:resolve-approval',
  /** PluginService：列举已启用插件注册的协议级斜杠命令。 */
  pluginListSlashCommands: 'verdor:plugin:list-slash-commands',
  /** PluginService：执行插件协议级斜杠命令。 */
  pluginInvokeSlashCommand: 'verdor:plugin:invoke-slash-command',
  /** PluginService：补全插件提供的协议级 `@` 上下文候选。 */
  pluginCompleteMention: 'verdor:plugin:complete-mention',
  /** PluginService：解析插件 `@` 候选项生成可见上下文预览。 */
  pluginResolveMention: 'verdor:plugin:resolve-mention',
  /** PluginService：请求插件基于受限暂存区 Diff 生成提交说明草稿。 */
  pluginSuggestCommitMessage: 'verdor:plugin:suggest-commit-message',
  /** PluginService：查询指定插件声明的 `secret:<key>` 凭据配置状态（绝不返回明文）。 */
  pluginGetSecretStatus: 'verdor:plugin:get-secret-status',
  /** PluginService：原子写入或清除指定插件声明的 `secret:<key>` 隔离凭据。 */
  pluginSetSecrets: 'verdor:plugin:set-secrets',
  /** PluginService：触发市场源与标准文件夹立即重扫并返回实时汇总指标（design/0087）。 */
  pluginRescanMarketplaceCapabilities: 'verdor:plugin:rescan-marketplace-capabilities',
  /** PluginService：记录只读外部发现能力的确认启用或幽篁侧停用决策（design/0087）。 */
  pluginSetExternalCapabilityDecision: 'verdor:plugin:set-external-capability-decision',
  /** PluginService：流式分片读取插件沙盒内大体积静态资产（上限 64 MiB，design/0091）。 */
  pluginReadAssetChunk: 'verdor:plugin:read-asset-chunk',
  /** PluginService：向守护进程上报本机当前已打开的插件独立窗口脱敏快照（design/0091）。 */
  pluginReportWindowState: 'verdor:plugin:report-window-state',
  /** PluginWindowManager：打开或激活插件独立窗口/悬浮挂件（design/0091）。 */
  pluginWindowOpen: 'verdor:plugin:window-open',
  /** PluginWindowManager：更新已打开插件独立窗口属性（design/0091）。 */
  pluginWindowUpdate: 'verdor:plugin:window-update',
  /** PluginWindowManager：关闭指定或全部插件独立窗口（design/0091）。 */
  pluginWindowClose: 'verdor:plugin:window-close',
  /** PluginWindowManager：列举本机当前存活的插件独立窗口列表（design/0091）。 */
  pluginWindowList: 'verdor:plugin:window-list',
  /** PluginWindowManager：设置或取消某插件后台自动弹出独立窗口的本机抑制开关（design/0091）。 */
  pluginWindowSetAutoPopupSuppressed: 'verdor:plugin:window-set-auto-popup-suppressed',
  /** PluginWindowManager：一键隐藏或恢复全部插件悬浮挂件（design/0091）。 */
  pluginWindowToggleAllOverlays: 'verdor:plugin:window-toggle-all-overlays',
  /** PluginWindowManager：将工作台右侧栏插件页签拆出为独立 panel 窗口（design/0091）。 */
  pluginWindowPopOutTab: 'verdor:plugin:window-pop-out-tab',
  /** PluginWindowManager：将独立 panel 窗口一键收拢回工作台右侧栏（design/0091）。 */
  pluginWindowDock: 'verdor:plugin:window-dock',

  /** ProjectService：向「设置 → 项目库」登记合法本地仓库目录。 */
  projectRegisterRepo: 'verdor:project:register-repo',
  /** ProjectService：列举已登记项目库条目。 */
  projectListRegisteredRepos: 'verdor:project:list-registered-repos',
  /** ProjectService：请求名称建议。 */
  projectSuggestRepoName: 'verdor:project:suggest-repo-name',
  /** ProjectService：按需生成已有项目的用途简介建议，不直接写库（design/0067）。 */
  projectSuggestRepoDescription: 'verdor:project:suggest-repo-description',
  projectInspectRegisteredRepo: 'verdor:project:inspect-registered-repo',
  /** ProjectService：确认并应用项目名。 */
  projectApplyRepoName: 'verdor:project:apply-repo-name',
  /** 设备工作区：读取、保存、删除和追加到已有会话。 */
  projectListWorkspacePresets: 'verdor:project:list-workspace-presets',
  projectSaveWorkspacePreset: 'verdor:project:save-workspace-preset',
  projectDeleteWorkspacePreset: 'verdor:project:delete-workspace-preset',
  projectAddWorkspaceToSession: 'verdor:project:add-workspace-to-session',
  /** ProjectService：更新项目库元信息或重定位物理目录。 */
  projectUpdateRegisteredRepo: 'verdor:project:update-registered-repo',
  /** ProjectService：批量为多个已登记项目追加或移除全局标签（design/0082）。 */
  projectBatchUpdateRepoTags: 'verdor:project:batch-update-repo-tags',
  /** ProjectService：从项目库移除登记条目。 */
  projectUnregisterRepo: 'verdor:project:unregister-repo',
  /** ProjectService：创建虚拟项目空间（支持 0 挂载）。 */
  projectCreate: 'verdor:project:create',
  /** ProjectService：分页列举虚拟项目摘要。 */
  projectList: 'verdor:project:list',
  /** ProjectService：获取虚拟项目详情与挂载列表。 */
  projectGet: 'verdor:project:get',
  /** ProjectService：归档或删除虚拟项目。 */
  projectUnarchive: 'verdor:project:unarchive',
  projectDelete: 'verdor:project:delete',
  /** ProjectService：向虚拟项目动态挂载项目库仓库。 */
  projectAttachMount: 'verdor:project:attach-mount',
  /** ProjectService：从虚拟项目卸载指定挂载点。 */
  projectDetachMount: 'verdor:project:detach-mount',
  /** ProjectService：原子热切挂载仓库的 Git Worktree。 */
  projectSwitchWorktree: 'verdor:project:switch-worktree',
  /** ProjectService：批量执行虚拟/真实路径双向转义。 */
  projectTranslatePaths: 'verdor:project:translate-paths',
  /** ProjectService：向虚拟项目附加远端临时克隆挂载点（`design/0105`）。 */
  projectAttachTempCloneMount: 'verdor:project:attach-temp-clone-mount',
  /** ProjectService：中止在途远端临时克隆挂载调用（`design/0105`）。 */
  projectCancelTempCloneOperation: 'verdor:project:cancel-temp-clone-operation',
  /** ProjectService：只读检查临时克隆挂载点未保存改动与磁盘占用（`design/0105`）。 */
  projectInspectTempCloneMount: 'verdor:project:inspect-temp-clone-mount',
  /** ProjectService：将临时克隆挂载点一键转正并登记至本地项目库（`design/0105`）。 */
  projectPromoteTempCloneMount: 'verdor:project:promote-temp-clone-mount',
  /** ProjectService：更新挂载点运行时选项（如自动挂入新建工作目录，`design/0105`）。 */
  projectUpdateMountOptions: 'verdor:project:update-mount-options',
  /** ProjectService：主动扫描已挂载主项目的新建独立工作目录候选（`design/0105`）。 */
  projectDiscoverWorktrees: 'verdor:project:discover-worktrees',

  /** UpdaterService：获取当前桌面与已连服务联合更新状态快照。 */
  updaterGetState: 'verdor:updater:get-state',
  /** UpdaterService：向 VerdorIndex `/update/api/v1/check-batch` 发起联合更新检查。 */
  updaterCheckAll: 'verdor:updater:check-all',
  /** UpdaterService：切换并持久化更新频道，随后重新执行联合更新检查。 */
  updaterSetChannel: 'verdor:updater:set-channel',
  /** UpdaterService：触发桌面端安装包下载或跳转官方发版页。 */
  updaterDownloadDesktop: 'verdor:updater:download-desktop',
  /** UpdaterService：安装包就绪后退出并执行升级替换。 */
  updaterQuitAndInstall: 'verdor:updater:quit-and-install',
  /** UpdaterService：使用桌面安装包内嵌基线服务离线解压并覆盖更新本机托管服务。 */
  updaterApplyBundledDaemon: 'verdor:updater:apply-bundled-daemon',
  /** UpdaterService：按当前连接拓扑触发已连设备服务的安全更新与重启。 */
  updaterUpdateService: 'verdor:updater:update-service',
  /** UpdaterService：首次启动缺少本地内核时按平台下载、验签并落盘至 `~/.verdor/bin/`。 */
  updaterBootstrapDaemon: 'verdor:updater:bootstrap-daemon',
  /** UpdaterService：打开系统文件选择器以手动指定本地已有服务可执行文件。 */
  updaterSelectDaemonBinary: 'verdor:updater:select-daemon-binary',

  /** HubService：读取当前脱敏 VerdorHub 会话摘要。 */
  hubGetSession: 'verdor:hub:get-session',
  /** HubService：列出全部已接入或本机后台已配置的 VerdorHub 会话明细。 */
  hubListSessions: 'verdor:hub:list-sessions',
  /** HubService：宿主机模式解析节点一次性配对链接兑换长期 `vhub_` 令牌并下发本机后台服务。 */
  hubPairWithLink: 'verdor:hub:pair-with-link',
  /** HubService：纯控制端模式发起 OAuth2 + PKCE 浏览器授权登录。 */
  hubLoginWithOAuth: 'verdor:hub:login-with-oauth',
  /** HubService：解除当前 Hub 配对授权、清理安全凭证并断开中继隧道。 */
  hubUnpair: 'verdor:hub:unpair',
  /** HubService：列出当前授权名下全部已登记设备节点及在线与 TOFU 状态。 */
  hubListMyNodes: 'verdor:hub:list-my-nodes',
  /** HubService：执行 TOFU 校验、建立 E2EE 中继隧道并切换工作台至目标远端节点。 */
  hubConnectNode: 'verdor:hub:connect-node',
  /** HubService：查询本地 `known_daemons.json` 指定设备的公钥钉扎记录。 */
  hubGetKnownDaemonTrust: 'verdor:hub:get-known-daemon-trust',
  /** HubService：在用户二次确认后写入或更新指定设备的本地 TOFU 信任记录。 */
  hubTrustDaemonPubKey: 'verdor:hub:trust-daemon-pubkey',
  /** HubService：从本地 TOFU 信任库移除指定设备记录。 */
  hubForgetDaemonTrust: 'verdor:hub:forget-daemon-trust',

  /** DeepLinkController：原子取出窗口就绪前缓存的 `verdor://` 待处理事件队列。 */
  deepLinkTakePending: 'verdor:deeplink:take-pending',
  /** DeepLinkController：用户弹窗确认后由主进程凭 `requestId` 直接完成 `verdor://hub/pair` 兑牌。 */
  deepLinkConfirmHubPair: 'verdor:deeplink:confirm-hub-pair',
  /** DeepLinkController：用户弹窗确认后由主进程凭 `requestId` 消费 `verdor://direct/pair` 换发长期直连凭据（`design/0085`）。 */
  deepLinkConfirmDirectPair: 'verdor:deeplink:confirm-direct-pair',
  /** DeepLinkController：用户取消或关闭确认弹窗后立即释放并清零对应暂存槽。 */
  deepLinkDismiss: 'verdor:deeplink:dismiss',

  /** UsageService：获取已登录助手的实时订阅配额与本地 SQLite 聚合用量总览。 */
  usageGetOverview: 'verdor:usage:get-overview',
  /** UsageService：按防抖冷却策略刷新单个或全部已登录助手的订阅配额。 */
  usageRefreshQuota: 'verdor:usage:refresh-quota',
  /** UsageService：获取指定助手的完整配额窗口、模型消耗分布与高消耗会话明细。 */
  usageGetProviderDetail: 'verdor:usage:get-provider-detail',

  /** AutomationService：列出当前节点全部自动化计划与节点总控状态。 */
  automationList: 'verdor:automation:list',
  /** AutomationService：读取单条自动化计划详情。 */
  automationGet: 'verdor:automation:get',
  /** AutomationService：创建自动化计划（Webhook 计划仅此次返回明文密钥）。 */
  automationCreate: 'verdor:automation:create',
  /** AutomationService：更新自动化计划配置。 */
  automationUpdate: 'verdor:automation:update',
  /** AutomationService：删除指定自动化计划。 */
  automationDelete: 'verdor:automation:delete',
  /** AutomationService：权威预览定时规则的未来触发时间与时区偏移。 */
  automationPreviewSchedule: 'verdor:automation:preview-schedule',
  /** AutomationService：手动立即触发一次自动化计划。 */
  automationRun: 'verdor:automation:run',
  /** AutomationService：分页列举指定自动化计划的运行历史。 */
  automationListRuns: 'verdor:automation:list-runs',
  /** AutomationService：读取单次运行的完整尝试明细。 */
  automationGetRun: 'verdor:automation:get-run',
  /** AutomationService：轮换外部回调计划的一次性密钥。 */
  automationRotateWebhookSecret: 'verdor:automation:rotate-webhook-secret',

  /** ComputerService：读取当前桌面端本地电脑控制能力、开启状态与活跃租约状态。 */
  computerGetStatus: 'verdor:computer:get-status',
  /** ComputerService：列举当前可在本轮授权读取/操作的本机应用窗口列表。 */
  computerListWindows: 'verdor:computer:list-windows',
  /** ComputerService：在当前会话中为下一轮预先指定并校验目标应用窗口。 */
  computerArmWindow: 'verdor:computer:arm-window',
  /** ComputerService：取消当前会话的窗口授权预选。 */
  computerClearArmedWindow: 'verdor:computer:clear-armed-window',
  /** ComputerService：携带已授权窗口绑定与 `clientCmdId` 发起受控执行轮次。 */
  computerStartTurn: 'verdor:computer:start-turn',
  /** ComputerService：人工接管后确认交还控制权并触发重新读取窗口画面。 */
  computerConfirmHandback: 'verdor:computer:confirm-handback',
  /** ComputerService：结束当前交还提醒或放弃继续由智能体接续操作。 */
  computerDismissHandback: 'verdor:computer:dismiss-handback',
  /** ComputerService：人工立即暂停电脑控制并夺回焦点操作权。 */
  computerTakeover: 'verdor:computer:takeover',
  /** ComputerService：立即终止当前电脑控制租约与覆盖层。 */
  computerStop: 'verdor:computer:stop',
  /** ComputerService：打开系统权限设置页引导授予辅助功能或录屏权限。 */
  computerOpenPermissions: 'verdor:computer:open-permissions',
  /** ComputerService：主窗口输入舱 DockedRim 提交本地一次一确认动作或单帧画面裁决。 */
  computerRespondConfirmation: 'verdor:computer:respond-confirmation',

  /** Notifications：查询跨平台系统通知与 macOS 灵动岛运行态状态。 */
  notificationsGetStatus: 'verdor:notifications:get-status',
  /** Notifications：发送一条本地无副作用测试通知或灵动岛预览提醒。 */
  notificationsSendTest: 'verdor:notifications:send-test',
  /** Notifications：打开本机操作系统通知设置页（macOS / Windows）。 */
  notificationsOpenOsSettings: 'verdor:notifications:open-os-settings',
  /** Notifications：设置或清除临时暂停提醒截止时间。 */
  notificationsSetMuteUntil: 'verdor:notifications:set-mute-until',
  /** Notifications：上报渲染层当前聚焦会话与后台实况摘要。 */
  notificationsReportContext: 'verdor:notifications:report-context',

  /** Diagnostics：收集、脱敏并打包导出诊断日志 `.zip`（design/0077）。 */
  diagnosticsExportLogs: 'verdor:diagnostics:export-logs',
  /** Diagnostics：在系统文件管理器中打开本机桌面日志目录（仅 Electron）。 */
  diagnosticsOpenLogsDir: 'verdor:diagnostics:open-logs-dir',
  /** Diagnostics：在系统文件管理器中定位并高亮最近一次导出的诊断日志压缩包（仅 Electron）。 */
  diagnosticsRevealLastExport: 'verdor:diagnostics:reveal-last-export',

  /** ArtifactService：列出、查询、版本历史与真实内容差异（design/0071）。 */
  artifactList: 'verdor:artifact:list',
  artifactGet: 'verdor:artifact:get',
  artifactListVersions: 'verdor:artifact:list-versions',
  artifactGetVersion: 'verdor:artifact:get-version',
  artifactGetDiff: 'verdor:artifact:get-diff',
  /** ArtifactService：幂等分片上传、完整上传、取消上传与缓存分块拉取。 */
  artifactUploadBlobChunk: 'verdor:artifact:upload-blob-chunk',
  artifactUploadBlob: 'verdor:artifact:upload-blob',
  artifactAbortBlobUpload: 'verdor:artifact:abort-blob-upload',
  artifactPullBlob: 'verdor:artifact:pull-blob',
  /** ArtifactService：产物创建、乐观锁更新、版本恢复、重命名、回收站与 GC。 */
  artifactCreate: 'verdor:artifact:create',
  artifactUpdate: 'verdor:artifact:update',
  artifactRestoreVersion: 'verdor:artifact:restore-version',
  artifactRename: 'verdor:artifact:rename',
  artifactDelete: 'verdor:artifact:delete',
  artifactRestoreDeleted: 'verdor:artifact:restore-deleted',
  artifactErase: 'verdor:artifact:erase',
  artifactPurgeExpired: 'verdor:artifact:purge-expired',
  /** ArtifactService：已读水位推进与实时事件流订阅。 */
  artifactMarkSeen: 'verdor:artifact:mark-seen',
  artifactWatch: 'verdor:artifact:watch',
  artifactUnwatch: 'verdor:artifact:unwatch',
  /** ArtifactService：统一评论线程与草稿两段式发送。 */
  artifactListCommentThreads: 'verdor:artifact:list-comment-threads',
  artifactCreateCommentThread: 'verdor:artifact:create-comment-thread',
  artifactReplyCommentThread: 'verdor:artifact:reply-comment-thread',
  artifactSetCommentThreadResolved: 'verdor:artifact:set-comment-thread-resolved',
  artifactDeleteCommentThread: 'verdor:artifact:delete-comment-thread',
  artifactDeleteUnsentComment: 'verdor:artifact:delete-unsent-comment',
  artifactMarkCommentsSent: 'verdor:artifact:mark-comments-sent',
  /** ArtifactService：内置与开放插件产物类型目录及按需写作规范。 */
  artifactListTypes: 'verdor:artifact:list-types',
  artifactGetTypeGuidance: 'verdor:artifact:get-type-guidance',
  /** Artifact 主进程沙箱与本地磁盘缓存辅助。 */
  artifactBuildPreviewUrl: 'verdor:artifact:build-preview-url',
  artifactGetSecurityStats: 'verdor:artifact:get-security-stats',
  artifactClearCache: 'verdor:artifact:clear-cache',
} as const;

// ==============================
// 单向推送型 IPC 事件通道（webContents.send / ipcRenderer.on）
// ==============================

/**
 * 主进程主动向存活渲染窗口广播的状态与流式帧事件通道映射表。
 *
 * @remarks
 * 由 `src/main/ipc/index.ts` 通过 `webContents.send` 推送，并由 Preload 层
 * 包装为带幂等注销回调的订阅方法，不向渲染层透传裸 `IpcRendererEvent`。
 */
export const IPC_EVENTS = {
  /** 守护进程连接状态变更推送事件。 */
  connectionState: 'verdor:event:connection-state',
  /** 多设备并行池与路由策略状态变更推送事件（`design/0085`）。 */
  devicesStateChanged: 'verdor:event:devices-state-changed',
  /** 守护进程级轻量通知帧（心跳、会话/审批/插件状态与 UI 副作用通知）。 */
  noticeFrame: 'verdor:event:notice-frame',
  /** 守护进程纯内存瞬时回调补充事件帧（如长耗时编辑流式进度与片段预览，不落盘）。 */
  callbackFrame: 'verdor:event:callback-frame',
  /** 会话增量服务端事件帧（经主进程微批聚合后的输出、工具调用、审批与结算事件）。 */
  sessionFrame: 'verdor:event:session-frame',
  /** 流式建会冷启动事件帧（阶段进度、授权中断、就绪摘要与流结束/异常信封）。 */
  sessionBootstrapFrame: 'verdor:event:session-bootstrap-frame',
  /** 跨渠道对话接续流式摘要进度与最终草案事件帧（design/0050）。 */
  sessionContinuationSummaryFrame: 'verdor:event:session-continuation-summary-frame',
  /** 因断流缺口（`streamGap`）或重连触发的会话全量快照刷新事件。 */
  sessionSnapshotRefresh: 'verdor:event:session-snapshot-refresh',
  /** 后台任务或交互式 PTY 终端的状态变更与输出帧事件。 */
  backgroundFrame: 'verdor:event:background-frame',
  /** 主进程流订阅中心或快照断流补偿阶段捕获的非取消类异常推送事件。 */
  streamError: 'verdor:event:stream-error',
  /** 内嵌原生浏览器导航状态与控制台报错推送事件。 */
  browserNavigationState: 'verdor:event:browser-navigation-state',
  /** 内嵌原生浏览器 `persist:verdor-preview` 分区 Cookie 变更通知（主进程防抖推送）。 */
  browserCookiesChanged: 'verdor:event:browser-cookies-changed',
  /** 内嵌原生浏览器受控态变更（浏览中/人工接管/DevTools 占用/销毁）推送事件。 */
  browserControlStateChanged: 'verdor:event:browser-control-state',
  /** 主进程请求渲染层物化会话专属受控标签页的事件。 */
  browserTabMaterialize: 'verdor:event:browser-tab-materialize',
  /** 用户完成页面元素圈选标注后由主进程推送的结构化标注事件。 */
  browserElementAnnotated: 'verdor:event:browser-element-annotated',
  /** 内嵌原生浏览器内鼠标中键或新标签打开链接时由主进程推送至渲染层的建页事件。 */
  browserOpenLinkInTab: 'verdor:event:browser-open-link-in-tab',
  /** 内嵌原生浏览器表面因空闲超时、容量 LRU 驱逐或显式销毁被回收时由主进程广播的失效通知。 */
  browserSurfaceDisposed: 'verdor:event:browser-surface-disposed',
  /** 桌面与外部服务联合更新状态变化推送事件。 */
  updaterStateChanged: 'verdor:event:updater-state-changed',
  /** 快捷键退出防误触（双击或长按确认）状态变化推送事件。 */
  quitGuardState: 'verdor:event:quit-guard-state',
  /** 外部编码助手托管安装进度流事件帧。 */
  harnessInstallFrame: 'verdor:event:harness-install-frame',
  /** 外部编码助手流式认证事件帧（URL / PTY / 校验 / 完成）。 */
  harnessAuthFrame: 'verdor:event:harness-auth-frame',
  /** 操作系统通过 `verdor://` 魔术地址热唤醒后主进程派发的脱敏结构化事件。 */
  deepLinkReceived: 'verdor:event:deep-link',
  /** 主窗口可靠可见性生命周期变更事件（仅响应最小化/隐藏/恢复/展示，绝不将失焦视作不可见，BUG 0087）。 */
  windowVisibility: 'verdor:event:window-visibility',
  /** 主窗口原生全屏态进入/退出变更事件（用于 macOS 全屏隐藏红绿灯后的顶栏控件归位）。 */
  windowFullscreen: 'verdor:event:window-fullscreen',
  /** 主窗口最大化/还原态变更事件（用于 Windows/Linux 自绘窗口控制按钮图标实时同步）。 */
  windowMaximized: 'verdor:event:window-maximized',
  /** 本机电脑控制租约状态与能力变更推送事件。 */
  computerStateChanged: 'verdor:event:computer-state',
  /** 本机电脑控制人工接管与 120 秒交还提醒横幅状态推送事件。 */
  computerHandbackHintChanged: 'verdor:event:computer-handback-hint',
  /** 跨平台系统通知与 macOS 刘海灵动岛运行态状态变更推送事件。 */
  notificationsStatusChanged: 'verdor:event:notifications-status',
  /** 用户点击系统通知或灵动岛条目后主进程派发的会话/审批定位导航事件。 */
  notificationsNavigate: 'verdor:event:notifications-navigate',
  /** 产物实时状态流事件帧（版本变更、流式落笔、回合占用锁与统一评论变更，design/0071）。 */
  artifactEvent: 'verdor:event:artifact-event',
  /** 主进程网络守卫拦截源自 `verdor-artifact:` 外联请求后的柔和提示与计数事件。 */
  artifactNetworkBlocked: 'verdor:event:artifact-network-blocked',
  /** 主进程本机网络代理运行态变更推送事件（含与本机服务双向收敛，design/0089）。 */
  proxyLocalStateChanged: 'verdor:event:proxy-local-state-changed',
  /** 守护进程下发的 `host.window@v1` 插件独立窗口调度命令事件（透传 `nodeId`，design/0091）。 */
  pluginWindowCommand: 'verdor:event:plugin-window-command',
  /** 主进程独立插件窗口列表或全局悬浮显隐态变更推送事件（design/0091）。 */
  pluginWindowListChanged: 'verdor:event:plugin-window-list-changed',
  /** 独立插件 panel 窗口请求收拢回主工作台右侧栏的恢复事件（design/0091）。 */
  pluginWindowDocked: 'verdor:event:plugin-window-docked',
} as const;

// ==============================
// 独立非激活控制浮窗专用微通道（与主渲染窗口隔离）
// ==============================

/**
 * 独立电脑控制浮窗（`computer-control`）专用受限 IPC 通道映射表。
 *
 * @remarks
 * 仅供 `src/preload/computer-control.ts` 与 `src/main/computer/control-window.ts` 之间通信使用，
 * 绝不挂入主窗口 `window.verdor` 命名空间。
 */
export const IPC_COMPUTER_CONTROL = {
  /** 主进程向控制浮窗单向推送状态与待确认动作快照。 */
  state: 'verdor:computer-control:state',
  /** 控制浮窗向主进程发送用户控制意图（暂停接管 / 交还并重读 / 停止）。 */
  intent: 'verdor:computer-control:intent',
  /** 控制浮窗向主进程回传本地显式动作确认结果（仅本次允许 / 拒绝）。 */
  confirmDecision: 'verdor:computer-control:confirm-decision',
} as const;

// ==============================
// 独立插件多窗口与无头气泡专用微通道（与主渲染窗口隔离，design/0091）
// ==============================

/**
 * 插件独立窗口（`panel` / `overlay` / `popoverWin`）专用受限 IPC 通道映射表。
 *
 * @remarks
 * 仅供 `src/preload/plugin-window.ts` 与 `src/main/plugin-window/` 之间通信使用，
 * 绝不挂入主工作台 `window.verdor` 命名空间。
 */
export const IPC_PLUGIN_WINDOW = {
  /** 宿主壳就绪握手，拉取当前窗口完整初始化上下文载荷。 */
  ready: 'verdor:plugin-window:ready',
  /** 主进程向指定插件独立窗口单播推送上下文与环境变更。 */
  context: 'verdor:plugin-window:context',
  /** 主进程向指定独立窗口单播推送主进程指针拖拽位移与速度。 */
  dragState: 'verdor:plugin-window:drag-state',
  /** 主进程向已授权 `overlay` 窗口单播推送脱敏相对光标极角。 */
  pointerVector: 'verdor:plugin-window:pointer-vector',
  /** 主进程向独立窗口单播推送用户点击原生右键菜单中插件自定义动作。 */
  menuAction: 'verdor:plugin-window:menu-action',
  /** 主进程向当前聚焦 `plugin-panel` 同步退出防误触提示状态。 */
  quitGuardState: 'verdor:plugin-window:quit-guard-state',
  /** 主进程向独立无头次级弹出卡（`popoverWin`）单播推送渲染文档与象限。 */
  popoverDocument: 'verdor:plugin-window:popover-document',
  /** 宿主壳向主进程发起白名单受控请求（`ipcRenderer.invoke`）。 */
  action: 'verdor:plugin-window:action',
  /** 宿主壳向主进程上报实时点击穿透命中态（高频单向 `ipcRenderer.send`）。 */
  hitTest: 'verdor:plugin-window:hit-test',
  /** 宿主壳向主进程通知指针拖拽开始/结束（单向 `ipcRenderer.send`）。 */
  dragEvent: 'verdor:plugin-window:drag-event',
} as const;

// ==============================
// 原生任务管理器同源独立窗口专用只读微通道（仅 'native-panel' 放行，design/0101）
// ==============================

/**
 * Verdor 内部原生任务管理器专用受限只读 IPC 通道映射表。
 *
 * @remarks
 * 仅供 `src/preload/plugin-window.ts` 与 `src/main/ipc/task-manager.ipc.ts` 之间通信使用；
 * 主进程对全部调用强制校验发送方 `getAuxiliaryWindowKind(win) === 'native-panel'`，
 * 第三方插件窗口调用一律返回 `PERMISSION_DENIED`，且通道物理层面严禁提供任何写/终止操作。
 */
export const IPC_TASK_MANAGER = {
  /** 列举当前已连接或可观测设备摘要。 */
  listDevices: 'verdor:task-manager:list-devices',
  /** 原地切换任务管理器窗口当前观测的目标设备节点。 */
  switchTargetNode: 'verdor:task-manager:switch-target-node',
  /** 拉取目标设备的一次完整只读合并快照（本机含桌面端进程树）。 */
  getSnapshot: 'verdor:task-manager:get-snapshot',
  /** 启动指定设备的只读实时快照订阅流。 */
  subscribe: 'verdor:task-manager:subscribe',
  /** 取消指定的只读实时快照订阅流。 */
  unsubscribe: 'verdor:task-manager:unsubscribe',
  /** 只读定位跳转：唤醒主窗口并定位到指定设备下的持久对话（零修改操作）。 */
  focusSession: 'verdor:task-manager:focus-session',
  /** 主进程向任务管理器独立窗口单播推送只读合并快照帧。 */
  frame: 'verdor:task-manager:frame',
  /** 主进程向任务管理器独立窗口单播推送连接/流状态变更通知。 */
  status: 'verdor:task-manager:status',
} as const;
