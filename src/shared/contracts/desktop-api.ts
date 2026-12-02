import type {
  BackgroundTaskSummary__Output,
  ConnectionConfig,
  ConnectionState,
  ControlBackgroundResponse__Output,
  CreateSessionInput,
  DeleteSessionResponse__Output,
  DesktopPreferences,
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetGitStatusResponse__Output,
  GetIdentityResponse__Output,
  GetPluginViewInput,
  GetPluginViewResult,
  GetSessionSnapshotResponse__Output,
  HarnessInfo__Output,
  InvokePluginActionInput,
  InvokePluginActionResult,
  ListPluginsInput,
  ListPluginsResult,
  LocalDaemonProbeResult,
  MentionCandidate__Output,
  NoticeFrame__Output,
  PluginBoardStatusItemDto,
  PluginInfoDto,
  PreviewLinkInput,
  PreviewLinkResult,
  ReadPluginAssetInput,
  ReadPluginAssetResult,
  RemoteNodeProfile,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SerializedBackgroundFrame,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  SessionSummary__Output,
  SetPluginTrustInput,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  TaskScope,
  WorktreeInfo__Output,
} from '../types/index';

export interface PluginPreviewBridge {
  previewLink(req: PreviewLinkInput): Promise<PreviewLinkResult>;
  listPlugins?(req?: ListPluginsInput): Promise<ListPluginsResult>;
  setPluginTrust?(req: SetPluginTrustInput): Promise<PluginInfoDto>;
  readPluginAsset?(req: ReadPluginAssetInput): Promise<ReadPluginAssetResult>;
  getPluginView?(req: GetPluginViewInput): Promise<GetPluginViewResult>;
  invokePluginAction?(req: InvokePluginActionInput): Promise<InvokePluginActionResult>;
  listPluginBoardStatus?(workspaceRoot?: string): Promise<PluginBoardStatusItemDto[]>;
}

export interface ZephyrDesktopApi extends Partial<PluginPreviewBridge> {
  // Connection & Discovery
  getConnectionState(): Promise<ConnectionState>;
  probeLocalDaemon(): Promise<LocalDaemonProbeResult>;
  connect(config: ConnectionConfig): Promise<ConnectionState>;
  disconnect(): Promise<ConnectionState>;

  // Desktop UI preferences & connection profiles
  listProfiles(): Promise<RemoteNodeProfile[]>;
  saveProfile(profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>): Promise<RemoteNodeProfile[]>;
  deleteProfile(id: string): Promise<RemoteNodeProfile[]>;
  getPreferences(): Promise<DesktopPreferences>;
  updatePreferences(patch: Partial<DesktopPreferences>): Promise<DesktopPreferences>;
  selectDirectory(): Promise<string | null>;

  // NodeService
  listHarnesses(forceProbe?: boolean): Promise<HarnessInfo__Output[]>;

  // SessionService
  createSession(req: CreateSessionInput): Promise<SessionSummary__Output>;
  listSessions(workspaceRoot?: string): Promise<SessionSummary__Output[]>;
  getSessionSnapshot(
    sessionId: string,
    recentEventLimit?: number,
  ): Promise<GetSessionSnapshotResponse__Output>;
  deleteSession(req: {
    sessionId: string;
    cleanupWorktree?: boolean;
    forceDirtyWorktree?: boolean;
  }): Promise<DeleteSessionResponse__Output>;
  watchSession(sessionId: string, afterSeq?: string | number): Promise<{ watching: boolean }>;
  unwatchSession(sessionId: string): Promise<void>;
  sendSessionCommand(req: SendSessionCommandInput): Promise<SendSessionCommandResponse__Output>;

  // BackgroundService
  createUserTerminal(req: {
    workspaceRoot: string;
    shell?: string;
    cols: number;
    rows: number;
    title?: string;
  }): Promise<BackgroundTaskSummary__Output>;
  listBackgroundTasks(req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
  }): Promise<BackgroundTaskSummary__Output[]>;
  watchBackground(taskId: string, afterOffset?: string | number): Promise<{ watching: boolean }>;
  unwatchBackground(taskId: string): Promise<void>;
  writePtyInput(taskId: string, data: string | Uint8Array): Promise<ControlBackgroundResponse__Output>;
  resizePty(taskId: string, cols: number, rows: number): Promise<ControlBackgroundResponse__Output>;
  claimViewport(
    taskId: string,
    cols: number,
    rows: number,
  ): Promise<ControlBackgroundResponse__Output>;
  killBackgroundTask(taskId: string, force?: boolean): Promise<ControlBackgroundResponse__Output>;

  // WorkspaceService
  completeMention(
    workspaceRoot: string,
    query: string,
    limit?: number,
  ): Promise<MentionCandidate__Output[]>;
  getGitStatus(workspaceRoot: string): Promise<GetGitStatusResponse__Output>;
  listWorktrees(workspaceRoot: string): Promise<WorktreeInfo__Output[]>;
  listSkills(workspaceRoot: string): Promise<SkillInfo__Output[]>;
  listCommands(sessionId: string): Promise<SlashCommandInfo__Output[]>;

  // ConfigService
  getConfigSummary(): Promise<GetConfigSummaryResponse__Output>;
  getIdentity(): Promise<GetIdentityResponse__Output>;
  getDiagnostics(): Promise<GetDiagnosticsResponse__Output>;

  // Push event listeners (return unsubscribe callback)
  onConnectionState(cb: (state: ConnectionState) => void): () => void;
  onNotice(cb: (frame: NoticeFrame__Output) => void): () => void;
  onSessionFrame(cb: (frame: SessionServerFrame__Output) => void): () => void;
  onSessionSnapshotRefresh(cb: (payload: SessionSnapshotRefreshEvent) => void): () => void;
  onBackgroundFrame(cb: (frame: SerializedBackgroundFrame) => void): () => void;
}

export type ZephyrClient = ZephyrDesktopApi;
