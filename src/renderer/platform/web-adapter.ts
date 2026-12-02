import type { Interceptor, Transport } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import type { ZephyrClient } from '@shared/contracts/desktop-api';
import {
  LINK_CARD_LIMITS,
  normalizePluginInfo,
  normalizePluginTone,
  normalizePluginViewDocument,
  normalizePluginViewPatch,
  normalizePreviewLinkResponse,
  type BackgroundTaskSummary__Output,
  type ConnectHttpsRemoteConfig,
  type ConnectionConfig,
  type ConnectionState,
  type ControlBackgroundResponse__Output,
  type CreateSessionInput,
  type DeleteSessionResponse__Output,
  type DesktopPreferences,
  type GetConfigSummaryResponse__Output,
  type GetDiagnosticsResponse__Output,
  type GetGitStatusResponse__Output,
  type GetIdentityResponse__Output,
  type GetPluginViewInput,
  type GetPluginViewResult,
  type GetSessionSnapshotResponse__Output,
  type HandshakeResponse__Output,
  type HarnessInfo__Output,
  type HubZkRelayRemoteConfig,
  type InvokePluginActionInput,
  type InvokePluginActionResult,
  type ListPluginsInput,
  type ListPluginsResult,
  type LocalDaemonProbeResult,
  type MentionCandidate__Output,
  type NoticeFrame__Output,
  type PluginBoardStatusItemDto,
  type PluginInfoDto,
  type PreviewLinkInput,
  type PreviewLinkResponse__Output,
  type PreviewLinkResult,
  type ReadPluginAssetInput,
  type ReadPluginAssetResult,
  type RemoteNodeProfile,
  type SendSessionCommandInput,
  type SendSessionCommandResponse__Output,
  type SerializedBackgroundFrame,
  type SessionServerFrame__Output,
  type SessionSnapshotRefreshEvent,
  type SessionSummary__Output,
  type SetPluginTrustInput,
  type SkillInfo__Output,
  type SlashCommandInfo__Output,
  type TaskScope,
  type WorktreeInfo__Output,
} from '@shared/types/index';
import { createRendererStreamBatcher, type RendererStreamBatcher } from '@/entities/timeline/batcher';
import { UnsupportedInWebRuntimeError } from './capabilities';

const STORAGE_PROFILES_KEY = 'zephyr.web.profiles.v1';
const STORAGE_PREFERENCES_KEY = 'zephyr.web.preferences.v1';

export interface WebAdapterOptions {
  /** Optional custom fetch implementation (useful for tests or custom credentials). */
  fetchImpl?: typeof globalThis.fetch;
  /** Coalescing window in ms for incoming session frames (16-32ms, default 20ms). */
  streamBatchWindowMs?: number;
  /** Optional Hub ZK Relay connector hook reserved for design/0004 browser E2EE tunnel. */
  hubZkRelayConnector?: (config: HubZkRelayRemoteConfig) => Promise<HandshakeResponse__Output>;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getSafeLocalStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined') return null;
    const storage = window.localStorage;
    if (!storage || typeof storage.getItem !== 'function') return null;
    return storage;
  } catch {
    return null;
  }
}

function generateClientId(): string {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function') {
      return `web-${c.randomUUID().slice(0, 12)}`;
    }
  } catch {
    // ignore
  }
  return `web-${Math.random().toString(36).slice(2, 10)}`;
}

function createDefaultPreferences(): DesktopPreferences {
  return {
    lastMode: 'remote',
    lastWorkspaceRoot: '',
    sidebarWidth: 264,
    terminalHeight: 240,
    terminalOpen: false,
    clientId: generateClientId(),
    theme: 'dark',
    motionMode: 'system',
    inspectorWidth: 340,
    inspectorOpen: false,
    rightOpen: false,
    rightBaseWidth: 340,
    rightSplit: false,
    splitRatio: 0.52,
    pinnedSessionIds: [],
    localSessionAliases: {},
    sidebarOpen: true,
    petPlacement: 'docked',
  };
}

/**
 * Sanitizes a RemoteNodeProfile before saving to localStorage so secrets/tokens
 * can never leak into browser persistent storage (design/0002 & design/0005).
 */
function sanitizeProfileForStorage(
  profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>,
  updatedUnixMs: number,
): RemoteNodeProfile {
  return {
    id: profile.id,
    name: profile.name,
    transport: profile.transport,
    ...(profile.address ? { address: profile.address } : {}),
    ...(profile.certSha256 ? { certSha256: profile.certSha256 } : {}),
    ...(profile.serverName ? { serverName: profile.serverName } : {}),
    ...(profile.sshTarget ? { sshTarget: profile.sshTarget } : {}),
    ...(profile.remoteSocketPath ? { remoteSocketPath: profile.remoteSocketPath } : {}),
    ...(profile.sshPort !== undefined ? { sshPort: profile.sshPort } : {}),
    ...(profile.identityFile ? { identityFile: profile.identityFile } : {}),
    updatedUnixMs,
  };
}

function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

/**
 * Pure static-Web runtime adapter implementing `ZephyrClient` without `window.zephyr`.
 * - Rejects desktop-only capabilities explicitly with `UNSUPPORTED_IN_WEB_RUNTIME`.
 * - Connects to remote HTTPS Connect daemons via `@connectrpc/connect-web`.
 * - Reserves an explicit extension point for `hub_zk_relay` (Noise NK + yamux over WSS).
 * - Coalesces incoming `textDelta`/`thinkingDelta` frames in 16-32ms windows while forwarding
 *   approvals & terminal frames immediately.
 */
export class WebConnectAdapter implements ZephyrClient {
  private readonly fetchImpl?: typeof globalThis.fetch;
  private readonly hubZkRelayConnector?: WebAdapterOptions['hubZkRelayConnector'];

  private connectionState: ConnectionState;
  private connectTransport: Transport | null = null;
  private connectBaseUrl: string | null = null;
  private bearerToken: string | null = null;

  private memoryProfiles: RemoteNodeProfile[] = [];
  private memoryPreferences: DesktopPreferences;

  private readonly connectionListeners = new Set<(state: ConnectionState) => void>();
  private readonly noticeListeners = new Set<(frame: NoticeFrame__Output) => void>();
  private readonly sessionFrameListeners = new Set<(frame: SessionServerFrame__Output) => void>();
  private readonly snapshotRefreshListeners = new Set<
    (payload: SessionSnapshotRefreshEvent) => void
  >();
  private readonly backgroundFrameListeners = new Set<
    (frame: SerializedBackgroundFrame) => void
  >();

  private readonly sessionStreams = new Map<string, AbortController>();
  private readonly backgroundStreams = new Map<string, AbortController>();
  private readonly unimplementedPreviewHosts = new Set<string>();
  private readonly frameBatcher: RendererStreamBatcher;

  constructor(options: WebAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl;
    this.hubZkRelayConnector = options.hubZkRelayConnector;
    this.memoryPreferences = this.readPreferencesFromStorage();
    this.memoryProfiles = this.readProfilesFromStorage();
    this.connectionState = {
      status: 'disconnected',
      mode: null,
      transportLabel: '',
      endpointAddress: '',
      clientId: this.memoryPreferences.clientId,
      handshake: null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: null,
    };

    this.frameBatcher = createRendererStreamBatcher({
      windowMs: options.streamBatchWindowMs ?? 20,
      onFlush: (frames) => {
        for (const frame of frames) {
          for (const listener of this.sessionFrameListeners) {
            listener(frame);
          }
        }
      },
    });
  }

  /** Exposed for diagnostics and tests to inspect the active Connect-Web transport. */
  getConnectTransport(): Transport | null {
    return this.connectTransport;
  }

  /**
   * Feeds a raw session frame through the built-in 16-32ms micro-batcher before notifying
   * subscribers. Used by both Connect streaming loops and unit tests.
   */
  ingestSessionFrame(frame: SessionServerFrame__Output): void {
    this.frameBatcher.push(frame);
  }

  flushPendingSessionFrames(): void {
    this.frameBatcher.flush();
  }

  private emitConnectionState(next: ConnectionState): void {
    this.connectionState = next;
    for (const listener of this.connectionListeners) {
      listener(next);
    }
  }

  private readProfilesFromStorage(): RemoteNodeProfile[] {
    const storage = getSafeLocalStorage();
    if (!storage) return [...this.memoryProfiles];
    try {
      const raw = storage.getItem(STORAGE_PROFILES_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is RemoteNodeProfile =>
          Boolean(item) && typeof item === 'object' && typeof (item as RemoteNodeProfile).id === 'string',
      );
    } catch {
      return [];
    }
  }

  private writeProfilesToStorage(profiles: RemoteNodeProfile[]): void {
    this.memoryProfiles = profiles;
    const storage = getSafeLocalStorage();
    if (!storage) return;
    try {
      storage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(profiles));
    } catch {
      // Quota exceeded or private browsing — keep in-memory fallback without throwing.
    }
  }

  private readPreferencesFromStorage(): DesktopPreferences {
    const fallback = createDefaultPreferences();
    const storage = getSafeLocalStorage();
    if (!storage) return fallback;
    try {
      const raw = storage.getItem(STORAGE_PREFERENCES_KEY);
      if (!raw) return fallback;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return fallback;
      const candidate = parsed as Partial<DesktopPreferences>;
      return {
        ...fallback,
        ...candidate,
        clientId:
          typeof candidate.clientId === 'string' && candidate.clientId.length > 0
            ? candidate.clientId
            : fallback.clientId,
      };
    } catch {
      return fallback;
    }
  }

  private writePreferencesToStorage(prefs: DesktopPreferences): void {
    this.memoryPreferences = prefs;
    const storage = getSafeLocalStorage();
    if (!storage) return;
    try {
      storage.setItem(STORAGE_PREFERENCES_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota errors in restricted web contexts.
    }
  }

  private async invokeConnectUnary<TReq extends object, TRes>(
    service: string,
    method: string,
    payload: TReq,
  ): Promise<TRes> {
    if (!this.connectBaseUrl) {
      throw new Error('当前 Web 客户端尚未连接至远端 Connect HTTPS Daemon 节点');
    }

    const fetcher = this.fetchImpl ?? globalThis.fetch;
    if (typeof fetcher !== 'function') {
      throw new Error('当前运行环境缺少 fetch API，无法发起 Connect-Web RPC 请求');
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
    };
    if (this.bearerToken) {
      headers.Authorization = `Bearer ${this.bearerToken}`;
    }

    const response = await fetcher(`${this.connectBaseUrl}/${service}/${method}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(
        `Connect RPC ${service}/${method} 失败 (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
      );
    }

    return (await response.json()) as TRes;
  }

  private createAuthTransport(config: ConnectHttpsRemoteConfig): Transport {
    const baseUrl = normalizeBaseUrl(config.baseUrl);
    const token = config.bearerToken;

    const authInterceptor: Interceptor = (next) => async (req) => {
      if (token) {
        req.header.set('Authorization', `Bearer ${token}`);
      }
      return next(req);
    };

    return createConnectTransport({
      baseUrl,
      useBinaryFormat: false,
      interceptors: [authInterceptor],
      ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
    });
  }

  // ---------------------------------------------------------------------------
  // Connection & Discovery
  // ---------------------------------------------------------------------------

  async getConnectionState(): Promise<ConnectionState> {
    return this.connectionState;
  }

  async probeLocalDaemon(): Promise<LocalDaemonProbeResult> {
    throw new UnsupportedInWebRuntimeError(
      'probeLocalDaemon',
      '纯浏览器环境无法探测本机 Unix Domain Socket 或读取 ~/.zephyr/endpoint.json',
    );
  }

  async connect(config: ConnectionConfig): Promise<ConnectionState> {
    if (config.mode === 'persistent') {
      throw new UnsupportedInWebRuntimeError(
        'connect(persistent)',
        '纯浏览器环境不支持连接本机常驻 UDS Daemon',
      );
    }

    if (config.mode === 'ephemeral') {
      throw new UnsupportedInWebRuntimeError(
        'connect(ephemeral)',
        '纯浏览器环境无法启动 --ephemeral 本地边车进程',
      );
    }

    const remote = config.remote;
    if (remote.transport === 'ssh_tunnel') {
      throw new UnsupportedInWebRuntimeError(
        'connect(ssh_tunnel)',
        '纯浏览器环境无法创建本地 SSH 端口/UDS 转发子进程',
      );
    }

    if (remote.transport === 'direct_tcp') {
      throw new UnsupportedInWebRuntimeError(
        'connect(direct_tcp)',
        '浏览器沙箱无法执行原始 gRPC TLS 指纹钉扎，请改用 connect_https 或 hub_zk_relay',
      );
    }

    if (remote.transport === 'hub_zk_relay') {
      this.emitConnectionState({
        ...this.connectionState,
        status: 'connecting',
        mode: 'remote',
        transportLabel: 'ZephyrHub ZK Relay',
        endpointAddress: `${remote.hubUrl}#${remote.nodeId}`,
        error: null,
      });

      if (!this.hubZkRelayConnector) {
        const message =
          'ZephyrHub 零知识中继（WSS + Noise NK + yamux）尚未启用，请待 Hub 中继服务就绪或改用 Connect HTTPS 直连';
        this.emitConnectionState({
          ...this.connectionState,
          status: 'error',
          error: message,
        });
        throw new Error(message);
      }

      try {
        const handshake = await this.hubZkRelayConnector(remote);
        const connected: ConnectionState = {
          status: 'connected',
          mode: 'remote',
          transportLabel: 'ZephyrHub ZK Relay',
          endpointAddress: `${remote.hubUrl}#${remote.nodeId}`,
          clientId: this.memoryPreferences.clientId,
          handshake,
          harnesses: [],
          error: null,
          connectedAtUnixMs: Date.now(),
        };
        this.emitConnectionState(connected);
        return connected;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.emitConnectionState({
          ...this.connectionState,
          status: 'error',
          error: message,
        });
        throw err;
      }
    }

    // connect_https
    const baseUrl = normalizeBaseUrl(remote.baseUrl);
    if (!baseUrl) {
      throw new Error('Connect HTTPS 节点地址不能为空');
    }

    this.connectBaseUrl = baseUrl;
    this.bearerToken = remote.bearerToken;
    this.connectTransport = this.createAuthTransport(remote);

    this.emitConnectionState({
      ...this.connectionState,
      status: 'connecting',
      mode: 'remote',
      transportLabel: 'Connect HTTPS',
      endpointAddress: baseUrl,
      error: null,
    });

    try {
      const handshake = await this.invokeConnectUnary<
        { clientId: string; clientName: string; protocolVersion: number },
        HandshakeResponse__Output
      >('zephyr.core.v1.NodeService', 'Handshake', {
        clientId: this.memoryPreferences.clientId,
        clientName: 'ZephyrWeb',
        protocolVersion: 1,
      });

      let harnesses: HarnessInfo__Output[] = [];
      try {
        harnesses = await this.listHarnesses(false);
      } catch {
        harnesses = [];
      }

      const nextState: ConnectionState = {
        status: 'connected',
        mode: 'remote',
        transportLabel: 'Connect HTTPS',
        endpointAddress: baseUrl,
        clientId: this.memoryPreferences.clientId,
        handshake,
        harnesses,
        error: null,
        connectedAtUnixMs: Date.now(),
      };
      this.emitConnectionState(nextState);
      return nextState;
    } catch (err) {
      this.connectTransport = null;
      this.connectBaseUrl = null;
      this.bearerToken = null;
      const message = err instanceof Error ? err.message : String(err);
      this.emitConnectionState({
        ...this.connectionState,
        status: 'error',
        error: message,
      });
      throw err;
    }
  }

  async disconnect(): Promise<ConnectionState> {
    for (const ctrl of this.sessionStreams.values()) {
      ctrl.abort();
    }
    this.sessionStreams.clear();
    for (const ctrl of this.backgroundStreams.values()) {
      ctrl.abort();
    }
    this.backgroundStreams.clear();
    this.frameBatcher.flush();

    this.connectTransport = null;
    this.connectBaseUrl = null;
    this.bearerToken = null;

    const nextState: ConnectionState = {
      status: 'disconnected',
      mode: null,
      transportLabel: '',
      endpointAddress: '',
      clientId: this.memoryPreferences.clientId,
      handshake: null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: null,
    };
    this.emitConnectionState(nextState);
    return nextState;
  }

  // ---------------------------------------------------------------------------
  // Preferences & Profiles (localStorage fallback, strictly secret-free)
  // ---------------------------------------------------------------------------

  async listProfiles(): Promise<RemoteNodeProfile[]> {
    return this.readProfilesFromStorage();
  }

  async saveProfile(
    profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>,
  ): Promise<RemoteNodeProfile[]> {
    const existing = this.readProfilesFromStorage();
    const sanitized = sanitizeProfileForStorage(profile, Date.now());
    const idx = existing.findIndex((p) => p.id === sanitized.id);
    const next =
      idx >= 0
        ? existing.map((item, i) => (i === idx ? sanitized : item))
        : [...existing, sanitized];
    this.writeProfilesToStorage(next);
    return next;
  }

  async deleteProfile(id: string): Promise<RemoteNodeProfile[]> {
    const next = this.readProfilesFromStorage().filter((p) => p.id !== id);
    this.writeProfilesToStorage(next);
    return next;
  }

  async getPreferences(): Promise<DesktopPreferences> {
    return this.readPreferencesFromStorage();
  }

  async updatePreferences(patch: Partial<DesktopPreferences>): Promise<DesktopPreferences> {
    const current = this.readPreferencesFromStorage();
    const next: DesktopPreferences = {
      ...current,
      ...patch,
      clientId: current.clientId,
    };
    this.writePreferencesToStorage(next);
    return next;
  }

  async selectDirectory(): Promise<string | null> {
    throw new UnsupportedInWebRuntimeError(
      'selectDirectory',
      '纯浏览器环境无法打开原生目录选择器，请手动输入远端工作区路径',
    );
  }

  // ---------------------------------------------------------------------------
  // NodeService
  // ---------------------------------------------------------------------------

  async listHarnesses(forceProbe = false): Promise<HarnessInfo__Output[]> {
    const res = await this.invokeConnectUnary<
      { forceProbe: boolean },
      { harnesses?: HarnessInfo__Output[] }
    >('zephyr.core.v1.NodeService', 'ListHarnesses', { forceProbe });
    return res.harnesses ?? [];
  }

  // ---------------------------------------------------------------------------
  // SessionService
  // ---------------------------------------------------------------------------

  async createSession(req: CreateSessionInput): Promise<SessionSummary__Output> {
    const res = await this.invokeConnectUnary<
      CreateSessionInput,
      { session: SessionSummary__Output }
    >('zephyr.core.v1.SessionService', 'CreateSession', req);
    return res.session;
  }

  async listSessions(workspaceRoot = ''): Promise<SessionSummary__Output[]> {
    const res = await this.invokeConnectUnary<
      { workspaceRoot: string },
      { sessions?: SessionSummary__Output[] }
    >('zephyr.core.v1.SessionService', 'ListSessions', { workspaceRoot });
    return res.sessions ?? [];
  }

  async getSessionSnapshot(
    sessionId: string,
    recentEventLimit = 200,
  ): Promise<GetSessionSnapshotResponse__Output> {
    return this.invokeConnectUnary<
      { sessionId: string; recentEventLimit: number },
      GetSessionSnapshotResponse__Output
    >('zephyr.core.v1.SessionService', 'GetSessionSnapshot', {
      sessionId,
      recentEventLimit,
    });
  }

  async deleteSession(req: {
    sessionId: string;
    cleanupWorktree?: boolean;
    forceDirtyWorktree?: boolean;
  }): Promise<DeleteSessionResponse__Output> {
    return this.invokeConnectUnary('zephyr.core.v1.SessionService', 'DeleteSession', req);
  }

  async watchSession(sessionId: string, afterSeq: string | number = 0): Promise<{ watching: boolean }> {
    const existing = this.sessionStreams.get(sessionId);
    if (existing) existing.abort();

    const controller = new AbortController();
    this.sessionStreams.set(sessionId, controller);

    // Connect-Web server streaming entry point (falls back cleanly when server closes stream).
    if (this.connectBaseUrl) {
      void this.consumeSessionStream(sessionId, String(afterSeq), controller.signal);
    }

    return { watching: true };
  }

  private async consumeSessionStream(
    sessionId: string,
    afterSeq: string,
    signal: AbortSignal,
  ): Promise<void> {
    const fetcher = this.fetchImpl ?? globalThis.fetch;
    if (!this.connectBaseUrl || typeof fetcher !== 'function') return;

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
      };
      if (this.bearerToken) {
        headers.Authorization = `Bearer ${this.bearerToken}`;
      }

      const response = await fetcher(
        `${this.connectBaseUrl}/zephyr.core.v1.SessionService/WatchSession`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ sessionId, afterSeq }),
          signal,
        },
      );

      if (!response.ok || !response.body) return;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (!trimmed) continue;
          try {
            const frame = JSON.parse(trimmed) as SessionServerFrame__Output;
            this.ingestSessionFrame(frame);
          } catch {
            // Skip partial or keepalive envelopes.
          }
        }
      }
      this.frameBatcher.flush();
    } catch {
      // Abort or transient stream disconnect is handled via connection/snapshot lifecycle.
    }
  }

  async unwatchSession(sessionId: string): Promise<void> {
    const ctrl = this.sessionStreams.get(sessionId);
    if (ctrl) {
      ctrl.abort();
      this.sessionStreams.delete(sessionId);
    }
  }

  async sendSessionCommand(
    req: SendSessionCommandInput,
  ): Promise<SendSessionCommandResponse__Output> {
    return this.invokeConnectUnary('zephyr.core.v1.SessionService', 'SendSessionCommand', req);
  }

  // ---------------------------------------------------------------------------
  // BackgroundService
  // ---------------------------------------------------------------------------

  async createUserTerminal(req: {
    workspaceRoot: string;
    shell?: string;
    cols: number;
    rows: number;
    title?: string;
  }): Promise<BackgroundTaskSummary__Output> {
    const res = await this.invokeConnectUnary<
      typeof req,
      { task: BackgroundTaskSummary__Output }
    >('zephyr.core.v1.BackgroundService', 'CreateUserTerminal', req);
    return res.task;
  }

  async listBackgroundTasks(req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
  }): Promise<BackgroundTaskSummary__Output[]> {
    const res = await this.invokeConnectUnary<
      Record<string, unknown>,
      { tasks?: BackgroundTaskSummary__Output[] }
    >('zephyr.core.v1.BackgroundService', 'ListBackgroundTasks', req ?? {});
    return res.tasks ?? [];
  }

  async watchBackground(taskId: string, _afterOffset: string | number = 0): Promise<{ watching: boolean }> {
    const existing = this.backgroundStreams.get(taskId);
    if (existing) existing.abort();
    this.backgroundStreams.set(taskId, new AbortController());
    return { watching: true };
  }

  async unwatchBackground(taskId: string): Promise<void> {
    const ctrl = this.backgroundStreams.get(taskId);
    if (ctrl) {
      ctrl.abort();
      this.backgroundStreams.delete(taskId);
    }
  }

  async writePtyInput(
    taskId: string,
    data: string | Uint8Array,
  ): Promise<ControlBackgroundResponse__Output> {
    const encoded =
      typeof data === 'string'
        ? data
        : new TextDecoder().decode(data);
    return this.invokeConnectUnary('zephyr.core.v1.BackgroundService', 'ControlBackground', {
      taskId,
      writeInput: { data: encoded },
    });
  }

  async resizePty(
    taskId: string,
    cols: number,
    rows: number,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.invokeConnectUnary('zephyr.core.v1.BackgroundService', 'ControlBackground', {
      taskId,
      resize: { cols, rows },
    });
  }

  async claimViewport(
    taskId: string,
    cols: number,
    rows: number,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.invokeConnectUnary('zephyr.core.v1.BackgroundService', 'ControlBackground', {
      taskId,
      claimViewport: { cols, rows },
    });
  }

  async killBackgroundTask(
    taskId: string,
    force = false,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.invokeConnectUnary('zephyr.core.v1.BackgroundService', 'ControlBackground', {
      taskId,
      kill: { force },
    });
  }

  // ---------------------------------------------------------------------------
  // WorkspaceService
  // ---------------------------------------------------------------------------

  async completeMention(
    workspaceRoot: string,
    query: string,
    limit = 20,
  ): Promise<MentionCandidate__Output[]> {
    const res = await this.invokeConnectUnary<
      { workspaceRoot: string; query: string; limit: number },
      { candidates?: MentionCandidate__Output[] }
    >('zephyr.core.v1.WorkspaceService', 'CompleteMention', {
      workspaceRoot,
      query,
      limit,
    });
    return res.candidates ?? [];
  }

  async getGitStatus(workspaceRoot: string): Promise<GetGitStatusResponse__Output> {
    return this.invokeConnectUnary('zephyr.core.v1.WorkspaceService', 'GetGitStatus', {
      workspaceRoot,
    });
  }

  async listWorktrees(workspaceRoot: string): Promise<WorktreeInfo__Output[]> {
    const res = await this.invokeConnectUnary<
      { workspaceRoot: string },
      { worktrees?: WorktreeInfo__Output[] }
    >('zephyr.core.v1.WorkspaceService', 'ListWorktrees', { workspaceRoot });
    return res.worktrees ?? [];
  }

  async listSkills(workspaceRoot: string): Promise<SkillInfo__Output[]> {
    const res = await this.invokeConnectUnary<
      { workspaceRoot: string },
      { skills?: SkillInfo__Output[] }
    >('zephyr.core.v1.WorkspaceService', 'ListSkills', { workspaceRoot });
    return res.skills ?? [];
  }

  async listCommands(sessionId: string): Promise<SlashCommandInfo__Output[]> {
    const res = await this.invokeConnectUnary<
      { sessionId: string },
      { commands?: SlashCommandInfo__Output[] }
    >('zephyr.core.v1.WorkspaceService', 'ListCommands', { sessionId });
    return res.commands ?? [];
  }

  // ---------------------------------------------------------------------------
  // ConfigService
  // ---------------------------------------------------------------------------

  async getConfigSummary(): Promise<GetConfigSummaryResponse__Output> {
    return this.invokeConnectUnary('zephyr.core.v1.ConfigService', 'GetConfigSummary', {});
  }

  async getIdentity(): Promise<GetIdentityResponse__Output> {
    return this.invokeConnectUnary('zephyr.core.v1.ConfigService', 'GetIdentity', {});
  }

  async getDiagnostics(): Promise<GetDiagnosticsResponse__Output> {
    return this.invokeConnectUnary('zephyr.core.v1.ConfigService', 'GetDiagnostics', {});
  }

  // ---------------------------------------------------------------------------
  // PluginService
  // ---------------------------------------------------------------------------

  async previewLink(req: PreviewLinkInput): Promise<PreviewLinkResult> {
    const trimmedUrl = (req.url ?? '').trim();
    if (!trimmedUrl) {
      return {
        ok: false,
        source: 'unspecified',
        card: null,
        failureReason: 'Empty preview URL',
      };
    }

    if (trimmedUrl.length > LINK_CARD_LIMITS.urlMaxLen) {
      return {
        ok: false,
        source: 'unspecified',
        card: null,
        failureReason: `URL exceeds max length (${LINK_CARD_LIMITS.urlMaxLen})`,
      };
    }

    const hostKey = this.connectBaseUrl;
    if (!hostKey) {
      return {
        ok: false,
        source: 'unspecified',
        card: null,
        failureReason: 'Not connected to remote Connect daemon',
      };
    }

    if (this.unimplementedPreviewHosts.has(hostKey)) {
      return {
        ok: false,
        source: 'unspecified',
        card: null,
        unimplemented: true,
        failureReason: 'UNIMPLEMENTED',
      };
    }

    try {
      const raw = await this.invokeConnectUnary<
        { url: string; workspaceId: string; locale: string },
        Partial<PreviewLinkResponse__Output>
      >('zephyr.core.v1.PluginService', 'PreviewLink', {
        url: trimmedUrl,
        workspaceId: req.workspaceId?.trim() ?? '',
        locale: req.locale?.trim() ?? '',
      });
      return normalizePreviewLinkResponse(raw);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/\bHTTP\s*(404|501)\b/i.test(message) || /unimplemented/i.test(message)) {
        this.unimplementedPreviewHosts.add(hostKey);
        return {
          ok: false,
          source: 'unspecified',
          card: null,
          unimplemented: true,
          failureReason: 'UNIMPLEMENTED',
        };
      }
      return {
        ok: false,
        source: 'unspecified',
        card: null,
        failureReason: message,
      };
    }
  }

  async listPlugins(req: ListPluginsInput = {}): Promise<ListPluginsResult> {
    if (!this.connectBaseUrl) {
      return { plugins: [], pluginsEnabled: false };
    }
    try {
      const raw = await this.invokeConnectUnary<
        { workspaceRoot: string; includeDisabled: boolean },
        { plugins?: unknown[]; pluginsEnabled?: boolean }
      >('zephyr.core.v1.PluginService', 'ListPlugins', {
        workspaceRoot: req.workspaceRoot?.trim() ?? '',
        includeDisabled: req.includeDisabled ?? true,
      });
      return {
        plugins: (raw.plugins ?? []).map((p) => normalizePluginInfo(p)),
        pluginsEnabled: Boolean(raw.pluginsEnabled),
      };
    } catch {
      return { plugins: [], pluginsEnabled: false, unimplemented: true };
    }
  }

  async setPluginTrust(req: SetPluginTrustInput): Promise<PluginInfoDto> {
    const raw = await this.invokeConnectUnary<
      Record<string, unknown>,
      { plugin?: unknown }
    >('zephyr.core.v1.PluginService', 'SetPluginTrust', {
      pluginId: req.pluginId,
      workspaceRoot: req.workspaceRoot?.trim() ?? '',
      manifestHash: req.manifestHash ?? '',
      trusted: req.trusted,
      enabled: req.enabled,
      grantedPermissions: req.grantedPermissions ? [...req.grantedPermissions] : [],
    });
    return normalizePluginInfo(raw.plugin);
  }

  async readPluginAsset(req: ReadPluginAssetInput): Promise<ReadPluginAssetResult> {
    const raw = await this.invokeConnectUnary<
      Record<string, unknown>,
      { notModified?: boolean; contentType?: string; etag?: string; content?: string }
    >('zephyr.core.v1.PluginService', 'ReadPluginAsset', {
      pluginId: req.pluginId,
      workspaceRoot: req.workspaceRoot?.trim() ?? '',
      assetPath: req.assetPath,
      ifNoneMatch: req.ifNoneMatch ?? '',
    });
    const decoded =
      typeof raw.content === 'string' && raw.content.length > 0 && typeof atob === 'function'
        ? Uint8Array.from(atob(raw.content), (c) => c.charCodeAt(0))
        : new Uint8Array(0);
    return {
      notModified: Boolean(raw.notModified),
      contentType: raw.contentType ?? 'application/octet-stream',
      etag: raw.etag ?? '',
      content: decoded,
    };
  }

  async getPluginView(req: GetPluginViewInput): Promise<GetPluginViewResult> {
    const raw = await this.invokeConnectUnary<
      Record<string, unknown>,
      { notModified?: boolean; layoutUnchanged?: boolean; document?: unknown; patches?: unknown[] }
    >('zephyr.core.v1.PluginService', 'GetPluginView', {
      pluginId: req.pluginId,
      workspaceRoot: req.workspaceRoot?.trim() ?? '',
      sessionId: req.sessionId?.trim() ?? '',
      viewId: req.viewId ?? 'main',
      knownLayoutHash: req.knownLayoutHash ?? '',
      knownDataRev: String(req.knownDataRev ?? 0),
      slot: req.slot ?? 'compact',
      cursor: req.cursor ?? '',
      pageSize: req.pageSize ?? 30,
    });
    return {
      notModified: Boolean(raw.notModified),
      layoutUnchanged: Boolean(raw.layoutUnchanged),
      document: normalizePluginViewDocument(raw.document),
      patches: (raw.patches ?? []).map((p) => normalizePluginViewPatch(p)),
    };
  }

  async invokePluginAction(req: InvokePluginActionInput): Promise<InvokePluginActionResult> {
    const raw = await this.invokeConnectUnary<
      Record<string, unknown>,
      {
        ok?: boolean;
        resultJson?: string;
        errorMessage?: string;
        patches?: unknown[];
        updatedDocument?: unknown;
        composeQuote?: string;
        openSheet?: boolean;
        closeSheet?: boolean;
        focusItemId?: string;
      }
    >('zephyr.core.v1.PluginService', 'InvokePluginAction', {
      pluginId: req.pluginId,
      workspaceRoot: req.workspaceRoot?.trim() ?? '',
      sessionId: req.sessionId?.trim() ?? '',
      viewId: req.viewId ?? 'main',
      actionId: req.actionId,
      payloadJson: req.payloadJson ?? '{}',
      stateJson: req.stateJson ?? '{}',
      cursor: req.cursor ?? '',
      pageSize: req.pageSize ?? 30,
    });
    return {
      ok: Boolean(raw.ok),
      resultJson: raw.resultJson ?? '',
      errorMessage: raw.errorMessage ?? '',
      patches: (raw.patches ?? []).map((p) => normalizePluginViewPatch(p)),
      updatedDocument: normalizePluginViewDocument(raw.updatedDocument),
      composeQuote: raw.composeQuote ?? '',
      openSheet: Boolean(raw.openSheet),
      closeSheet: Boolean(raw.closeSheet),
      focusItemId: raw.focusItemId ?? '',
    };
  }

  async listPluginBoardStatus(workspaceRoot = ''): Promise<PluginBoardStatusItemDto[]> {
    if (!this.connectBaseUrl) return [];
    try {
      const raw = await this.invokeConnectUnary<
        { workspaceRoot: string },
        { items?: Array<Record<string, unknown>> }
      >('zephyr.core.v1.PluginService', 'ListPluginBoardStatus', {
        workspaceRoot: workspaceRoot.trim(),
      });
      return (raw.items ?? []).map((item) => ({
        pluginId: typeof item.pluginId === 'string' ? item.pluginId : '',
        id: typeof item.id === 'string' ? item.id : '',
        label: typeof item.label === 'string' ? item.label : '',
        value: typeof item.value === 'string' ? item.value : '',
        tone: normalizePluginTone(item.tone),
        detail: typeof item.detail === 'string' ? item.detail : '',
        actionId: typeof item.actionId === 'string' ? item.actionId : '',
      }));
    } catch {
      return [];
    }
  }

  // ---------------------------------------------------------------------------
  // Push Event Listeners
  // ---------------------------------------------------------------------------

  onConnectionState(cb: (state: ConnectionState) => void): () => void {
    this.connectionListeners.add(cb);
    return () => {
      this.connectionListeners.delete(cb);
    };
  }

  onNotice(cb: (frame: NoticeFrame__Output) => void): () => void {
    this.noticeListeners.add(cb);
    return () => {
      this.noticeListeners.delete(cb);
    };
  }

  onSessionFrame(cb: (frame: SessionServerFrame__Output) => void): () => void {
    this.sessionFrameListeners.add(cb);
    return () => {
      this.sessionFrameListeners.delete(cb);
    };
  }

  onSessionSnapshotRefresh(cb: (payload: SessionSnapshotRefreshEvent) => void): () => void {
    this.snapshotRefreshListeners.add(cb);
    return () => {
      this.snapshotRefreshListeners.delete(cb);
    };
  }

  onBackgroundFrame(cb: (frame: SerializedBackgroundFrame) => void): () => void {
    this.backgroundFrameListeners.add(cb);
    return () => {
      this.backgroundFrameListeners.delete(cb);
    };
  }

  dispose(): void {
    this.frameBatcher.dispose();
    for (const ctrl of this.sessionStreams.values()) {
      ctrl.abort();
    }
    for (const ctrl of this.backgroundStreams.values()) {
      ctrl.abort();
    }
    this.sessionStreams.clear();
    this.backgroundStreams.clear();
  }
}

export function createWebAdapter(options?: WebAdapterOptions): WebConnectAdapter {
  return new WebConnectAdapter(options);
}
