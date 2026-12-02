import { EventEmitter } from 'node:events';
import type {
  BackgroundTaskSummary__Output,
  ControlBackgroundResponse__Output,
  CreateSessionInput,
  DeleteSessionResponse__Output,
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetGitStatusResponse__Output,
  GetIdentityResponse__Output,
  GetPluginViewInput,
  GetPluginViewResult,
  GetSessionSnapshotResponse__Output,
  HandshakeResponse__Output,
  HarnessInfo__Output,
  InvokePluginActionInput,
  InvokePluginActionResult,
  ListPluginsInput,
  ListPluginsResult,
  MentionCandidate__Output,
  NoticeFrame__Output,
  PluginBoardStatusItemDto,
  PluginInfoDto,
  PreviewLinkInput,
  PreviewLinkResult,
  ReadPluginAssetInput,
  ReadPluginAssetResult,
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
} from '../../shared/types';
import type { TransportTarget } from '../transport/types';
import {
  DEFAULT_NODE_ID,
  GrpcClientPool,
  type GrpcClientPoolOptions,
} from './client-pool';
import { BackgroundRpcService } from './services/background.service';
import { ConfigRpcService } from './services/config.service';
import { HubRpcService } from './services/hub.service';
import { NodeRpcService } from './services/node.service';
import { PluginRpcService } from './services/plugin.service';
import { SessionRpcService } from './services/session.service';
import { WorkspaceRpcService } from './services/workspace.service';
import { RpcStreamHub } from './stream-hub';

export interface ZephyrRpcFacadeOptions extends GrpcClientPoolOptions {
  coalesceWindowMs?: number;
  coalesceMaxBytes?: number;
}

export interface ZephyrRpcEvents {
  notice: (frame: NoticeFrame__Output) => void;
  sessionFrame: (frame: SessionServerFrame__Output) => void;
  sessionSnapshotRefresh: (payload: SessionSnapshotRefreshEvent) => void;
  backgroundFrame: (frame: SerializedBackgroundFrame) => void;
  streamError: (info: { stream: string; key?: string; error: string }) => void;
}

/**
 * Thin RPC facade composing `GrpcClientPool`, `RpcStreamHub` (with micro-batch delta coalescing),
 * and the 6 domain services (`node`, `session`, `background`, `workspace`, `config`, `hub`).
 *
 * Preserves the full public method & EventEmitter surface of the legacy monolithic GrpcBridge.
 */
export class ZephyrRpcFacade extends EventEmitter {
  public readonly pool: GrpcClientPool;
  public readonly streams: RpcStreamHub;
  public readonly nodeService: NodeRpcService;
  public readonly sessionService: SessionRpcService;
  public readonly backgroundService: BackgroundRpcService;
  public readonly workspaceService: WorkspaceRpcService;
  public readonly configService: ConfigRpcService;
  public readonly hubService: HubRpcService;
  public readonly pluginService: PluginRpcService;

  private connected = false;
  private endpointAddress = '';
  private transportLabel = '';

  constructor(options: ZephyrRpcFacadeOptions) {
    super();
    this.pool = new GrpcClientPool(options);
    this.nodeService = new NodeRpcService(this.pool);
    this.workspaceService = new WorkspaceRpcService(this.pool);
    this.configService = new ConfigRpcService(this.pool);
    this.hubService = new HubRpcService();
    this.pluginService = new PluginRpcService(this.pool);

    // Wire StreamHub with snapshot fetcher for automatic StreamGapEvent recovery
    this.streams = new RpcStreamHub({
      pool: this.pool,
      fetchSessionSnapshot: (sessionId, recentEventLimit, nodeId) =>
        this.sessionService.getSessionSnapshot(sessionId, recentEventLimit, nodeId),
      coalesceWindowMs: options.coalesceWindowMs,
      coalesceMaxBytes: options.coalesceMaxBytes,
    });
    this.sessionService = new SessionRpcService(this.pool, this.streams);
    this.backgroundService = new BackgroundRpcService(this.pool, this.streams);

    this.streams.on('notice', (frame: NoticeFrame__Output) => this.emit('notice', frame));
    this.streams.on('sessionFrame', (frame: SessionServerFrame__Output) =>
      this.emit('sessionFrame', frame),
    );
    this.streams.on('sessionSnapshotRefresh', (payload: SessionSnapshotRefreshEvent) =>
      this.emit('sessionSnapshotRefresh', payload),
    );
    this.streams.on('backgroundFrame', (frame: SerializedBackgroundFrame) =>
      this.emit('backgroundFrame', frame),
    );
    this.streams.on('streamError', (info: { stream: string; key?: string; error: string }) =>
      this.emit('streamError', info),
    );
  }

  public get isConnected(): boolean {
    return this.connected;
  }

  public get currentEndpoint(): string {
    return this.endpointAddress;
  }

  public get currentTransportLabel(): string {
    return this.transportLabel;
  }

  public getClientId(): string {
    return this.pool.getClientId();
  }

  public async connect(
    target: TransportTarget,
    nodeId = DEFAULT_NODE_ID,
  ): Promise<HandshakeResponse__Output> {
    await this.disconnect();

    try {
      const conn = await this.pool.connect(target, nodeId);
      this.endpointAddress = conn.dialed.endpointAddress;
      this.transportLabel = conn.dialed.transportLabel;

      const handshake = await this.nodeService.handshake(nodeId);
      this.connected = true;
      return handshake;
    } catch (err) {
      await this.disconnect();
      throw err;
    }
  }

  public async disconnect(): Promise<void> {
    this.connected = false;
    this.streams.stopAll();
    await this.pool.disconnectAll();
    this.endpointAddress = '';
    this.transportLabel = '';
  }

  // NodeService
  public handshake(nodeId?: string): Promise<HandshakeResponse__Output> {
    return this.nodeService.handshake(nodeId);
  }

  public listHarnesses(forceProbe = false, nodeId?: string): Promise<HarnessInfo__Output[]> {
    return this.nodeService.listHarnesses(forceProbe, nodeId);
  }

  // NoticeService
  public startWatchNotices(afterNoticeId: string | number = 0, nodeId?: string): void {
    this.streams.startWatchNotices(afterNoticeId, nodeId);
  }

  // SessionService
  public createSession(req: CreateSessionInput, nodeId?: string): Promise<SessionSummary__Output> {
    return this.sessionService.createSession(req, nodeId);
  }

  public listSessions(workspaceRoot = '', nodeId?: string): Promise<SessionSummary__Output[]> {
    return this.sessionService.listSessions(workspaceRoot, nodeId);
  }

  public getSessionSnapshot(
    sessionId: string,
    recentEventLimit = 200,
    nodeId?: string,
  ): Promise<GetSessionSnapshotResponse__Output> {
    return this.sessionService.getSessionSnapshot(sessionId, recentEventLimit, nodeId);
  }

  public deleteSession(
    req: {
      sessionId: string;
      cleanupWorktree?: boolean;
      forceDirtyWorktree?: boolean;
    },
    nodeId?: string,
  ): Promise<DeleteSessionResponse__Output> {
    return this.sessionService.deleteSession(req, nodeId);
  }

  public watchSession(sessionId: string, afterSeq: string | number = 0, nodeId?: string): void {
    this.streams.watchSession(sessionId, afterSeq, nodeId);
  }

  public unwatchSession(sessionId: string): void {
    this.streams.unwatchSession(sessionId);
  }

  public sendSessionCommand(
    req: SendSessionCommandInput,
    nodeId?: string,
  ): Promise<SendSessionCommandResponse__Output> {
    return this.sessionService.sendSessionCommand(req, nodeId);
  }

  // BackgroundService
  public createUserTerminal(
    req: {
      workspaceRoot: string;
      shell?: string;
      cols: number;
      rows: number;
      title?: string;
    },
    nodeId?: string,
  ): Promise<BackgroundTaskSummary__Output> {
    return this.backgroundService.createUserTerminal(req, nodeId);
  }

  public listBackgroundTasks(
    req?: {
      sessionId?: string;
      workspaceRoot?: string;
      scope?: TaskScope;
    },
    nodeId?: string,
  ): Promise<BackgroundTaskSummary__Output[]> {
    return this.backgroundService.listBackgroundTasks(req, nodeId);
  }

  public watchBackground(taskId: string, afterOffset: string | number = 0, nodeId?: string): void {
    this.streams.watchBackground(taskId, afterOffset, nodeId);
  }

  public unwatchBackground(taskId: string): void {
    this.streams.unwatchBackground(taskId);
  }

  public writePtyInput(
    taskId: string,
    data: string | Uint8Array,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.backgroundService.writePtyInput(taskId, data, nodeId);
  }

  public resizePty(
    taskId: string,
    cols: number,
    rows: number,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.backgroundService.resizePty(taskId, cols, rows, nodeId);
  }

  public claimViewport(
    taskId: string,
    cols: number,
    rows: number,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.backgroundService.claimViewport(taskId, cols, rows, nodeId);
  }

  public killBackgroundTask(
    taskId: string,
    force = false,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.backgroundService.killBackgroundTask(taskId, force, nodeId);
  }

  // WorkspaceService
  public completeMention(
    workspaceRoot: string,
    query: string,
    limit = 20,
    nodeId?: string,
  ): Promise<MentionCandidate__Output[]> {
    return this.workspaceService.completeMention(workspaceRoot, query, limit, nodeId);
  }

  public getGitStatus(workspaceRoot: string, nodeId?: string): Promise<GetGitStatusResponse__Output> {
    return this.workspaceService.getGitStatus(workspaceRoot, nodeId);
  }

  public listWorktrees(workspaceRoot: string, nodeId?: string): Promise<WorktreeInfo__Output[]> {
    return this.workspaceService.listWorktrees(workspaceRoot, nodeId);
  }

  public listSkills(workspaceRoot: string, nodeId?: string): Promise<SkillInfo__Output[]> {
    return this.workspaceService.listSkills(workspaceRoot, nodeId);
  }

  public listCommands(sessionId: string, nodeId?: string): Promise<SlashCommandInfo__Output[]> {
    return this.workspaceService.listCommands(sessionId, nodeId);
  }

  // ConfigService
  public getConfigSummary(nodeId?: string): Promise<GetConfigSummaryResponse__Output> {
    return this.configService.getConfigSummary(nodeId);
  }

  public getIdentity(nodeId?: string): Promise<GetIdentityResponse__Output> {
    return this.configService.getIdentity(nodeId);
  }

  public getDiagnostics(nodeId?: string): Promise<GetDiagnosticsResponse__Output> {
    return this.configService.getDiagnostics(nodeId);
  }

  // PluginService
  public previewLink(req: PreviewLinkInput, nodeId?: string): Promise<PreviewLinkResult> {
    return this.pluginService.previewLink(req, nodeId);
  }

  public listPlugins(req?: ListPluginsInput, nodeId?: string): Promise<ListPluginsResult> {
    return this.pluginService.listPlugins(req, nodeId);
  }

  public setPluginTrust(req: SetPluginTrustInput, nodeId?: string): Promise<PluginInfoDto> {
    return this.pluginService.setPluginTrust(req, nodeId);
  }

  public readPluginAsset(req: ReadPluginAssetInput, nodeId?: string): Promise<ReadPluginAssetResult> {
    return this.pluginService.readPluginAsset(req, nodeId);
  }

  public getPluginView(req: GetPluginViewInput, nodeId?: string): Promise<GetPluginViewResult> {
    return this.pluginService.getPluginView(req, nodeId);
  }

  public invokePluginAction(
    req: InvokePluginActionInput,
    nodeId?: string,
  ): Promise<InvokePluginActionResult> {
    return this.pluginService.invokePluginAction(req, nodeId);
  }

  public listPluginBoardStatus(
    workspaceRoot?: string,
    nodeId?: string,
  ): Promise<PluginBoardStatusItemDto[]> {
    return this.pluginService.listPluginBoardStatus(workspaceRoot, nodeId);
  }
}

export * from './client-pool';
export * from './stream-hub';
export * from './services/node.service';
export * from './services/session.service';
export * from './services/background.service';
export * from './services/workspace.service';
export * from './services/config.service';
export * from './services/hub.service';
export * from './services/plugin.service';
