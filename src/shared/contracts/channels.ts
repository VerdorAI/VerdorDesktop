export const IPC_INVOKE = {
  // Connection & Discovery
  connectionGetState: 'zephyr:connection:get-state',
  connectionProbeLocal: 'zephyr:connection:probe-local',
  connectionConnect: 'zephyr:connection:connect',
  connectionDisconnect: 'zephyr:connection:disconnect',

  // Desktop-local UI preferences & connection profiles (never models/keys!)
  profilesList: 'zephyr:profiles:list',
  profilesSave: 'zephyr:profiles:save',
  profilesDelete: 'zephyr:profiles:delete',
  preferencesGet: 'zephyr:preferences:get',
  preferencesUpdate: 'zephyr:preferences:update',
  dialogSelectDirectory: 'zephyr:dialog:select-directory',

  // NodeService
  nodeListHarnesses: 'zephyr:node:list-harnesses',

  // SessionService
  sessionCreate: 'zephyr:session:create',
  sessionList: 'zephyr:session:list',
  sessionGetSnapshot: 'zephyr:session:get-snapshot',
  sessionDelete: 'zephyr:session:delete',
  sessionWatch: 'zephyr:session:watch',
  sessionUnwatch: 'zephyr:session:unwatch',
  sessionSendCommand: 'zephyr:session:send-command',

  // BackgroundService
  backgroundCreateTerminal: 'zephyr:background:create-terminal',
  backgroundList: 'zephyr:background:list',
  backgroundWatch: 'zephyr:background:watch',
  backgroundUnwatch: 'zephyr:background:unwatch',
  backgroundWriteInput: 'zephyr:background:write-input',
  backgroundResize: 'zephyr:background:resize',
  backgroundClaimViewport: 'zephyr:background:claim-viewport',
  backgroundKill: 'zephyr:background:kill',

  // WorkspaceService
  workspaceCompleteMention: 'zephyr:workspace:complete-mention',
  workspaceGetGitStatus: 'zephyr:workspace:get-git-status',
  workspaceListWorktrees: 'zephyr:workspace:list-worktrees',
  workspaceListSkills: 'zephyr:workspace:list-skills',
  workspaceListCommands: 'zephyr:workspace:list-commands',

  // ConfigService (redacted summary / identity / diagnostics)
  configGetSummary: 'zephyr:config:get-summary',
  configGetIdentity: 'zephyr:config:get-identity',
  configGetDiagnostics: 'zephyr:config:get-diagnostics',

  // PluginService (link preview & open plugin abilities)
  pluginPreviewLink: 'zephyr:plugin:preview-link',
  pluginListPlugins: 'zephyr:plugin:list-plugins',
  pluginSetTrust: 'zephyr:plugin:set-trust',
  pluginReadAsset: 'zephyr:plugin:read-asset',
  pluginGetView: 'zephyr:plugin:get-view',
  pluginInvokeAction: 'zephyr:plugin:invoke-action',
  pluginListBoardStatus: 'zephyr:plugin:list-board-status',
} as const;

export const IPC_EVENTS = {
  connectionState: 'zephyr:event:connection-state',
  noticeFrame: 'zephyr:event:notice-frame',
  sessionFrame: 'zephyr:event:session-frame',
  sessionSnapshotRefresh: 'zephyr:event:session-snapshot-refresh',
  backgroundFrame: 'zephyr:event:background-frame',
} as const;
