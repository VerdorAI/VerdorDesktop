/**
 * `[Shared]` Electron 主进程与渲染进程共享的 IPC 通道名常量定义。
 *
 * @remarks
 * 本模块仅包含纯字符串常量字面量，不引入 Node、Electron 或 DOM 运行时依赖，
 * 可安全被 `main`、`preload`、`renderer` 及单测同时引用。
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
 * 通道命名统一遵循 `zephyr:<domain>:<action>` 约定；其中 `profiles*` 与
 * `preferences*` 仅承载非敏感 UI 偏好与远程节点地址档案，严禁经由这些通道
 * 存储或传输模型配置、API Key 或 OAuth Token。
 */
export const IPC_INVOKE = {
  /** 连接与发现：获取当前守护进程连接状态快照。 */
  connectionGetState: 'zephyr:connection:get-state',
  /** 连接与发现：探测本机常驻守护进程端点文件与存活状态。 */
  connectionProbeLocal: 'zephyr:connection:probe-local',
  /** 连接与发现：按指定运行模式与传输配置连接守护进程。 */
  connectionConnect: 'zephyr:connection:connect',
  /** 连接与发现：断开当前守护进程连接并清理本地流/边车资源。 */
  connectionDisconnect: 'zephyr:connection:disconnect',

  /** 桌面配置与档案：读取已保存的远程节点地址档案列表（不含密钥）。 */
  profilesList: 'zephyr:profiles:list',
  /** 桌面配置与档案：新增或更新远程节点地址档案（不含密钥）。 */
  profilesSave: 'zephyr:profiles:save',
  /** 桌面配置与档案：按档案 ID 删除远程节点地址档案。 */
  profilesDelete: 'zephyr:profiles:delete',
  /** 桌面配置与档案：读取桌面本地 UI 偏好配置。 */
  preferencesGet: 'zephyr:preferences:get',
  /** 桌面配置与档案：增量更新并持久化桌面本地 UI 偏好配置。 */
  preferencesUpdate: 'zephyr:preferences:update',
  /** 桌面配置与档案：打开原生系统目录选择对话框并返回所选路径。 */
  dialogSelectDirectory: 'zephyr:dialog:select-directory',

  /** NodeService：列出或强制重新探测当前节点可用的 Agent Harness 列表。 */
  nodeListHarnesses: 'zephyr:node:list-harnesses',

  /** SessionService：在指定工作区创建新的 Agent 会话。 */
  sessionCreate: 'zephyr:session:create',
  /** SessionService：查询当前节点或指定工作区下的会话摘要列表。 */
  sessionList: 'zephyr:session:list',
  /** SessionService：拉取指定会话的完整消息历史、待审批项与近期事件快照。 */
  sessionGetSnapshot: 'zephyr:session:get-snapshot',
  /** SessionService：删除指定会话并按需清理关联 Git Worktree 与后台任务。 */
  sessionDelete: 'zephyr:session:delete',
  /** SessionService：订阅指定会话的增量服务端事件流。 */
  sessionWatch: 'zephyr:session:watch',
  /** SessionService：取消订阅指定会话的增量服务端事件流。 */
  sessionUnwatch: 'zephyr:session:unwatch',
  /** SessionService：向运行中或空闲会话发送指令（提问、插话、中断、审批等）。 */
  sessionSendCommand: 'zephyr:session:send-command',

  /** BackgroundService：在工作区创建用户交互式 PTY 终端任务。 */
  backgroundCreateTerminal: 'zephyr:background:create-terminal',
  /** BackgroundService：按会话、工作区或作用域列出受管后台任务与终端。 */
  backgroundList: 'zephyr:background:list',
  /** BackgroundService：订阅指定后台任务或 PTY 终端的输出与状态流。 */
  backgroundWatch: 'zephyr:background:watch',
  /** BackgroundService：取消订阅指定后台任务或 PTY 终端的输出流。 */
  backgroundUnwatch: 'zephyr:background:unwatch',
  /** BackgroundService：向目标 PTY 终端写入标准输入字节或文本。 */
  backgroundWriteInput: 'zephyr:background:write-input',
  /** BackgroundService：调整目标 PTY 终端的行列尺寸。 */
  backgroundResize: 'zephyr:background:resize',
  /** BackgroundService：声明当前客户端接管目标 PTY 终端视口并同步尺寸。 */
  backgroundClaimViewport: 'zephyr:background:claim-viewport',
  /** BackgroundService：终止指定后台任务或交互式 PTY 终端进程。 */
  backgroundKill: 'zephyr:background:kill',

  /** WorkspaceService：在指定工作区内检索并补全 `@` 文件/目录引用候选。 */
  workspaceCompleteMention: 'zephyr:workspace:complete-mention',
  /** WorkspaceService：获取指定工作区目录的 Git 分支、提交与变更状态。 */
  workspaceGetGitStatus: 'zephyr:workspace:get-git-status',
  /** WorkspaceService：列出指定工作区所属仓库下的全部 Git Worktree。 */
  workspaceListWorktrees: 'zephyr:workspace:list-worktrees',
  /** WorkspaceService：查询指定工作区下可用的技能（Skill）定义列表。 */
  workspaceListSkills: 'zephyr:workspace:list-skills',
  /** WorkspaceService：查询指定会话上下文中可用的斜杠命令（Slash Command）列表。 */
  workspaceListCommands: 'zephyr:workspace:list-commands',

  /** ConfigService：读取脱敏后的全局配置摘要（不含任何明文凭证）。 */
  configGetSummary: 'zephyr:config:get-summary',
  /** ConfigService：读取当前守护进程节点身份标识与指纹摘要。 */
  configGetIdentity: 'zephyr:config:get-identity',
  /** ConfigService：读取守护进程存储、Socket 与全局指令加载诊断信息。 */
  configGetDiagnostics: 'zephyr:config:get-diagnostics',

  /** PluginService：解析目标 URL 为统一五模板链接预览卡片数据。 */
  pluginPreviewLink: 'zephyr:plugin:preview-link',
  /** PluginService：列出已发现的全局、工作区及内置插件信息与信任状态。 */
  pluginListPlugins: 'zephyr:plugin:list-plugins',
  /** PluginService：更新插件信任状态、启用开关与已授予权限列表。 */
  pluginSetTrust: 'zephyr:plugin:set-trust',
  /** PluginService：按插件声明目录安全读取静态 UI 资源并支持 ETag 协商。 */
  pluginReadAsset: 'zephyr:plugin:read-asset',
  /** PluginService：拉取插件声明式 SDUI 视图文档或增量补丁。 */
  pluginGetView: 'zephyr:plugin:get-view',
  /** PluginService：触发插件 SDUI 视图动作或分页数据加载。 */
  pluginInvokeAction: 'zephyr:plugin:invoke-action',
  /** PluginService：聚合所有提供 `board.status@v1` 能力的插件看板状态项。 */
  pluginListBoardStatus: 'zephyr:plugin:list-board-status',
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
  connectionState: 'zephyr:event:connection-state',
  /** 守护进程级轻量通知帧（心跳、会话/审批/插件状态与 UI 副作用通知）。 */
  noticeFrame: 'zephyr:event:notice-frame',
  /** 会话增量服务端事件帧（经主进程微批聚合后的输出、工具调用、审批与结算事件）。 */
  sessionFrame: 'zephyr:event:session-frame',
  /** 因断流缺口（`streamGap`）或重连触发的会话全量快照刷新事件。 */
  sessionSnapshotRefresh: 'zephyr:event:session-snapshot-refresh',
  /** 后台任务或交互式 PTY 终端的状态变更与输出帧事件。 */
  backgroundFrame: 'zephyr:event:background-frame',
} as const;
