import type { ApprovalDecisionKind } from './gen/zephyr/core/v1/ApprovalDecisionKind';
import type { BackgroundHeartbeatEvent__Output } from './gen/zephyr/core/v1/BackgroundHeartbeatEvent';
import type { BackgroundTaskSummary__Output } from './gen/zephyr/core/v1/BackgroundTaskSummary';
import type { ControlBackgroundResponse__Output } from './gen/zephyr/core/v1/ControlBackgroundResponse';
import type { DeleteSessionResponse__Output } from './gen/zephyr/core/v1/DeleteSessionResponse';
import type { GetConfigSummaryResponse__Output } from './gen/zephyr/core/v1/GetConfigSummaryResponse';
import type { GetDiagnosticsResponse__Output } from './gen/zephyr/core/v1/GetDiagnosticsResponse';
import type { GetGitStatusResponse__Output } from './gen/zephyr/core/v1/GetGitStatusResponse';
import type { GetIdentityResponse__Output } from './gen/zephyr/core/v1/GetIdentityResponse';
import type { GetSessionSnapshotResponse__Output } from './gen/zephyr/core/v1/GetSessionSnapshotResponse';
import type { HandshakeResponse__Output } from './gen/zephyr/core/v1/HandshakeResponse';
import type { HarnessCapabilities__Output } from './gen/zephyr/core/v1/HarnessCapabilities';
import type { HarnessInfo__Output } from './gen/zephyr/core/v1/HarnessInfo';
import type { HarnessKind } from './gen/zephyr/core/v1/HarnessKind';
import type { MentionCandidate__Output } from './gen/zephyr/core/v1/MentionCandidate';
import type { NoticeFrame__Output } from './gen/zephyr/core/v1/NoticeFrame';
import type { PendingApproval__Output } from './gen/zephyr/core/v1/PendingApproval';
import type { PtyResizedEvent__Output } from './gen/zephyr/core/v1/PtyResizedEvent';
import type { SendSessionCommandRequest } from './gen/zephyr/core/v1/SendSessionCommandRequest';
import type { SendSessionCommandResponse__Output } from './gen/zephyr/core/v1/SendSessionCommandResponse';
import type { SessionServerFrame__Output } from './gen/zephyr/core/v1/SessionServerFrame';
import type { SessionSummary__Output } from './gen/zephyr/core/v1/SessionSummary';
import type { SkillInfo__Output } from './gen/zephyr/core/v1/SkillInfo';
import type { SlashCommandInfo__Output } from './gen/zephyr/core/v1/SlashCommandInfo';
import type { StoredMessage__Output } from './gen/zephyr/core/v1/StoredMessage';
import type { TaskScope } from './gen/zephyr/core/v1/TaskScope';
import type { TaskStateChangedEvent__Output } from './gen/zephyr/core/v1/TaskStateChangedEvent';
import type { ViewportOwnerChangedEvent__Output } from './gen/zephyr/core/v1/ViewportOwnerChangedEvent';
import type { WorktreeInfo__Output } from './gen/zephyr/core/v1/WorktreeInfo';
import type { WorktreeMode } from './gen/zephyr/core/v1/WorktreeMode';

export type {
  ApprovalDecisionKind,
  BackgroundTaskSummary__Output,
  ControlBackgroundResponse__Output,
  DeleteSessionResponse__Output,
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetGitStatusResponse__Output,
  GetIdentityResponse__Output,
  GetSessionSnapshotResponse__Output,
  HandshakeResponse__Output,
  HarnessCapabilities__Output,
  HarnessInfo__Output,
  HarnessKind,
  MentionCandidate__Output,
  NoticeFrame__Output,
  PendingApproval__Output,
  SendSessionCommandRequest,
  SendSessionCommandResponse__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  StoredMessage__Output,
  TaskScope,
  WorktreeInfo__Output,
  WorktreeMode,
};

/**
 * Three official ZephyrDesktop operating modes (spec/0002 & design/0003).
 */
export type ConnectionMode = 'persistent' | 'ephemeral' | 'remote';

export type RemoteTransportKind = 'direct_tcp' | 'ssh_tunnel';

export interface PersistentConnectionConfig {
  mode: 'persistent';
  /** Start `zephyr daemon` detached if no active persistent daemon is discovered. */
  autoStart?: boolean;
  /** Optional explicit UDS path override (primarily for tests / custom socket_path). */
  socketPathOverride?: string;
}

export interface EphemeralConnectionConfig {
  mode: 'ephemeral';
  /** Optional short socket path override for isolated sidecar tests. */
  socketPathOverride?: string;
}

export interface DirectTcpRemoteConfig {
  transport: 'direct_tcp';
  /** Host:port such as `100.64.0.2:7443` or `127.0.0.1:7443`. */
  address: string;
  /** Mandatory pinned SHA-256 hex fingerprint of server leaf certificate. */
  certSha256: string;
  /** Bearer token configured in remote daemon's auth.json (direct.bearer_token). */
  bearerToken: string;
  /** Optional SNI / servername override if connecting via IP/tunnel. */
  serverName?: string;
}

export interface SshTunnelRemoteConfig {
  transport: 'ssh_tunnel';
  /** SSH destination, e.g. `dev@my-server` or SSH config host alias. */
  sshTarget: string;
  /** Remote Unix socket path on target host, e.g. `/home/dev/.zephyr/daemon/d-<hash>.sock`. */
  remoteSocketPath: string;
  /** Optional SSH port. */
  sshPort?: number;
  /** Optional identity file path (-i). */
  identityFile?: string;
}

export interface RemoteConnectionConfig {
  mode: 'remote';
  profileId?: string;
  profileName?: string;
  remote: DirectTcpRemoteConfig | SshTunnelRemoteConfig;
}

export type ConnectionConfig =
  | PersistentConnectionConfig
  | EphemeralConnectionConfig
  | RemoteConnectionConfig;

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface ConnectionState {
  status: ConnectionStatus;
  mode: ConnectionMode | null;
  transportLabel: string;
  endpointAddress: string;
  clientId: string;
  handshake: HandshakeResponse__Output | null;
  harnesses: HarnessInfo__Output[];
  error: string | null;
  connectedAtUnixMs: number | null;
}

export interface EndpointRecord {
  schema_version: number;
  daemon_id: string;
  daemon_epoch: string;
  pid: number;
  transport: 'unix' | 'named_pipe' | string;
  address: string;
  started_unix_ms: number;
}

export interface LocalDaemonProbeResult {
  hostHash: string;
  endpointFile: string;
  endpointFound: boolean;
  endpoint: EndpointRecord | null;
  daemonBinaryPath: string | null;
  alive: boolean;
  handshake: HandshakeResponse__Output | null;
  error: string | null;
}

/**
 * Saved remote node connection profile stored under ~/.zephyr/desktop/profiles.json.
 * Note: Per design/0002, `~/.zephyr/desktop/` NEVER stores model configs, model API keys,
 * or OAuth tokens — only UI preferences and desktop remote node address profiles.
 * Bearer tokens for direct_tcp are held in-memory per session unless user explicitly enters them.
 */
export interface RemoteNodeProfile {
  id: string;
  name: string;
  transport: RemoteTransportKind;
  address?: string;
  certSha256?: string;
  serverName?: string;
  sshTarget?: string;
  remoteSocketPath?: string;
  sshPort?: number;
  identityFile?: string;
  updatedUnixMs: number;
}

export interface DesktopPreferences {
  lastMode: ConnectionMode | null;
  lastWorkspaceRoot: string;
  sidebarWidth: number;
  terminalHeight: number;
  terminalOpen: boolean;
  clientId: string;
}

export interface CreateSessionInput {
  workspaceRoot: string;
  harnessKind: HarnessKind;
  title?: string;
  worktreeMode?: WorktreeMode;
  worktreeBranch?: string;
  modelProvider?: string;
  modelId?: string;
}

export interface SendSessionCommandInput {
  sessionId: string;
  clientCmdId?: string;
  submitTurn?: {
    prompt: string;
    mentions?: string[];
    modelProvider?: string;
    modelId?: string;
  };
  steer?: { text: string };
  followUp?: { text: string };
  interrupt?: { turnId?: string; reason?: string };
  resolveApproval?: {
    approvalId: string;
    decision: ApprovalDecisionKind;
    updatedInputJson?: string;
    reason?: string;
  };
  slashCommand?: {
    name: string;
    args?: string[];
    rawInput?: string;
  };
}

export interface SerializedBackgroundFrame {
  taskId: string;
  offset: string;
  timestampUnixMs: string;
  event?:
    | 'ptyOutput'
    | 'ptyResized'
    | 'taskStateChanged'
    | 'viewportOwnerChanged'
    | 'heartbeat';
  ptyOutput?: { data: Uint8Array } | null;
  ptyResized?: PtyResizedEvent__Output | null;
  taskStateChanged?: TaskStateChangedEvent__Output | null;
  viewportOwnerChanged?: ViewportOwnerChangedEvent__Output | null;
  heartbeat?: BackgroundHeartbeatEvent__Output | null;
}

export interface SessionSnapshotRefreshEvent {
  sessionId: string;
  snapshot: GetSessionSnapshotResponse__Output;
  reason: 'stream_gap' | 'reconnect';
}

export interface ZephyrDesktopApi {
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
