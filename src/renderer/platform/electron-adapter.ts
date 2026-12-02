import type { ZephyrClient, ZephyrDesktopApi } from '@shared/contracts/desktop-api';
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
} from '@shared/types/index';

/**
 * Electron IPC adapter wrapping the preload-injected `window.zephyr` bridge.
 * Keeps renderer stores and features decoupled from Electron globals.
 */
export class ElectronIpcAdapter implements ZephyrClient {
  private readonly bridge: ZephyrDesktopApi;

  constructor(bridge: ZephyrDesktopApi) {
    this.bridge = bridge;
  }

  getConnectionState(): Promise<ConnectionState> {
    return this.bridge.getConnectionState();
  }

  probeLocalDaemon(): Promise<LocalDaemonProbeResult> {
    return this.bridge.probeLocalDaemon();
  }

  connect(config: ConnectionConfig): Promise<ConnectionState> {
    return this.bridge.connect(config);
  }

  disconnect(): Promise<ConnectionState> {
    return this.bridge.disconnect();
  }

  listProfiles(): Promise<RemoteNodeProfile[]> {
    return this.bridge.listProfiles();
  }

  saveProfile(profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>): Promise<RemoteNodeProfile[]> {
    return this.bridge.saveProfile(profile);
  }

  deleteProfile(id: string): Promise<RemoteNodeProfile[]> {
    return this.bridge.deleteProfile(id);
  }

  getPreferences(): Promise<DesktopPreferences> {
    return this.bridge.getPreferences();
  }

  updatePreferences(patch: Partial<DesktopPreferences>): Promise<DesktopPreferences> {
    return this.bridge.updatePreferences(patch);
  }

  selectDirectory(): Promise<string | null> {
    return this.bridge.selectDirectory();
  }

  listHarnesses(forceProbe?: boolean): Promise<HarnessInfo__Output[]> {
    return this.bridge.listHarnesses(forceProbe);
  }

  createSession(req: CreateSessionInput): Promise<SessionSummary__Output> {
    return this.bridge.createSession(req);
  }

  listSessions(workspaceRoot?: string): Promise<SessionSummary__Output[]> {
    return this.bridge.listSessions(workspaceRoot);
  }

  getSessionSnapshot(
    sessionId: string,
    recentEventLimit?: number,
  ): Promise<GetSessionSnapshotResponse__Output> {
    return this.bridge.getSessionSnapshot(sessionId, recentEventLimit);
  }

  deleteSession(req: {
    sessionId: string;
    cleanupWorktree?: boolean;
    forceDirtyWorktree?: boolean;
  }): Promise<DeleteSessionResponse__Output> {
    return this.bridge.deleteSession(req);
  }

  watchSession(sessionId: string, afterSeq?: string | number): Promise<{ watching: boolean }> {
    return this.bridge.watchSession(sessionId, afterSeq);
  }

  unwatchSession(sessionId: string): Promise<void> {
    return this.bridge.unwatchSession(sessionId);
  }

  sendSessionCommand(req: SendSessionCommandInput): Promise<SendSessionCommandResponse__Output> {
    return this.bridge.sendSessionCommand(req);
  }

  createUserTerminal(req: {
    workspaceRoot: string;
    shell?: string;
    cols: number;
    rows: number;
    title?: string;
  }): Promise<BackgroundTaskSummary__Output> {
    return this.bridge.createUserTerminal(req);
  }

  listBackgroundTasks(req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
  }): Promise<BackgroundTaskSummary__Output[]> {
    return this.bridge.listBackgroundTasks(req);
  }

  watchBackground(taskId: string, afterOffset?: string | number): Promise<{ watching: boolean }> {
    return this.bridge.watchBackground(taskId, afterOffset);
  }

  unwatchBackground(taskId: string): Promise<void> {
    return this.bridge.unwatchBackground(taskId);
  }

  writePtyInput(
    taskId: string,
    data: string | Uint8Array,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.bridge.writePtyInput(taskId, data);
  }

  resizePty(
    taskId: string,
    cols: number,
    rows: number,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.bridge.resizePty(taskId, cols, rows);
  }

  claimViewport(
    taskId: string,
    cols: number,
    rows: number,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.bridge.claimViewport(taskId, cols, rows);
  }

  killBackgroundTask(
    taskId: string,
    force?: boolean,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.bridge.killBackgroundTask(taskId, force);
  }

  completeMention(
    workspaceRoot: string,
    query: string,
    limit?: number,
  ): Promise<MentionCandidate__Output[]> {
    return this.bridge.completeMention(workspaceRoot, query, limit);
  }

  getGitStatus(workspaceRoot: string): Promise<GetGitStatusResponse__Output> {
    return this.bridge.getGitStatus(workspaceRoot);
  }

  listWorktrees(workspaceRoot: string): Promise<WorktreeInfo__Output[]> {
    return this.bridge.listWorktrees(workspaceRoot);
  }

  listSkills(workspaceRoot: string): Promise<SkillInfo__Output[]> {
    return this.bridge.listSkills(workspaceRoot);
  }

  listCommands(sessionId: string): Promise<SlashCommandInfo__Output[]> {
    return this.bridge.listCommands(sessionId);
  }

  getConfigSummary(): Promise<GetConfigSummaryResponse__Output> {
    return this.bridge.getConfigSummary();
  }

  getIdentity(): Promise<GetIdentityResponse__Output> {
    return this.bridge.getIdentity();
  }

  getDiagnostics(): Promise<GetDiagnosticsResponse__Output> {
    return this.bridge.getDiagnostics();
  }

  previewLink(req: PreviewLinkInput): Promise<PreviewLinkResult> {
    if (typeof this.bridge.previewLink !== 'function') {
      return Promise.resolve({
        ok: false,
        source: 'unspecified',
        card: null,
        unimplemented: true,
        failureReason: 'UNIMPLEMENTED',
      });
    }
    return this.bridge.previewLink(req);
  }

  listPlugins(req?: ListPluginsInput): Promise<ListPluginsResult> {
    if (typeof this.bridge.listPlugins !== 'function') {
      return Promise.resolve({ plugins: [], pluginsEnabled: false, unimplemented: true });
    }
    return this.bridge.listPlugins(req);
  }

  setPluginTrust(req: SetPluginTrustInput): Promise<PluginInfoDto> {
    if (typeof this.bridge.setPluginTrust !== 'function') {
      return Promise.reject(new Error('PluginService.SetPluginTrust is unavailable'));
    }
    return this.bridge.setPluginTrust(req);
  }

  readPluginAsset(req: ReadPluginAssetInput): Promise<ReadPluginAssetResult> {
    if (typeof this.bridge.readPluginAsset !== 'function') {
      return Promise.reject(new Error('PluginService.ReadPluginAsset is unavailable'));
    }
    return this.bridge.readPluginAsset(req);
  }

  getPluginView(req: GetPluginViewInput): Promise<GetPluginViewResult> {
    if (typeof this.bridge.getPluginView !== 'function') {
      return Promise.reject(new Error('PluginService.GetPluginView is unavailable'));
    }
    return this.bridge.getPluginView(req);
  }

  invokePluginAction(req: InvokePluginActionInput): Promise<InvokePluginActionResult> {
    if (typeof this.bridge.invokePluginAction !== 'function') {
      return Promise.reject(new Error('PluginService.InvokePluginAction is unavailable'));
    }
    return this.bridge.invokePluginAction(req);
  }

  listPluginBoardStatus(workspaceRoot?: string): Promise<PluginBoardStatusItemDto[]> {
    if (typeof this.bridge.listPluginBoardStatus !== 'function') {
      return Promise.resolve([]);
    }
    return this.bridge.listPluginBoardStatus(workspaceRoot);
  }

  onConnectionState(cb: (state: ConnectionState) => void): () => void {
    return this.bridge.onConnectionState(cb);
  }

  onNotice(cb: (frame: NoticeFrame__Output) => void): () => void {
    return this.bridge.onNotice(cb);
  }

  onSessionFrame(cb: (frame: SessionServerFrame__Output) => void): () => void {
    return this.bridge.onSessionFrame(cb);
  }

  onSessionSnapshotRefresh(cb: (payload: SessionSnapshotRefreshEvent) => void): () => void {
    return this.bridge.onSessionSnapshotRefresh(cb);
  }

  onBackgroundFrame(cb: (frame: SerializedBackgroundFrame) => void): () => void {
    return this.bridge.onBackgroundFrame(cb);
  }
}

export function createElectronAdapter(bridge: ZephyrDesktopApi): ZephyrClient {
  return new ElectronIpcAdapter(bridge);
}
