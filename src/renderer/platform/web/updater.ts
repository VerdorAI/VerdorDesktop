/**
 * `[Renderer]` 纯静态 Web SPA 对等更新检查、更新频道持久化与已授权远端节点升级桥接。
 *
 * @remarks
 * - **专注已连设备服务**：纯 Web 端不包含桌面安装包下载项，仅检测与更新已连接远端设备服务；
 * - **直查优先 + RPC 兜底**：优先向 `VerdorIndex` `/update/api/v1/check-batch` 查询
 *   `daemon:${ver}@${os}/${arch}#${channel}`；遇 CORS 或内网隔离失败时自动回落调用
 *   `verdor.core.v1.NodeService/CheckDaemonUpdate`；
 * - **绝不自动更新**：连接建立后仅做 30 分钟同节点节流冷却的静默检查与温和告知；
 * - **远端安全边界**：仅当宿主机明确声明 `remoteUpdateAllowed && updatable` 时，允许用户手动触发
 *   `verdor.core.v1.NodeService/UpdateDaemon` 流式升级并在重启后等待最多 20s 自动重连刷新。
 */

import { encodeEnvelope, transformSplitEnvelope } from '@connectrpc/connect/protocol';
import { endStreamFlag } from '@connectrpc/connect/protocol-connect';
import {
  compareSemver,
  createIdleDaemonBootstrapState,
  mapProtoInstallKind,
  mapProtoUpdateStage,
  normalizeUpdateChannel,
  resolveMonotonicUpdateProgress,
  resolveSafeUpdateOrigin,
  resolveServiceUpdateStrategy,
  stripLeadingV,
  type DaemonBootstrapState,
  type DesktopUpdaterBridge,
  type DesktopUpdaterSnapshot,
  type LinkedServiceUpdateInfo,
  type SelectLocalDaemonBinaryResult,
  type UpdateChannel,
} from '@shared/contracts/apis/updater';
import type {
  CheckDaemonUpdateResponse__Output,
  ConnectionState,
  NoticeFrame__Output,
  UpdateDaemonResponse__Output,
} from '@shared/types/index';
import {
  buildConnectBaseHeaders,
  invokeConnectUnary,
  resolveEndpointFetcher,
  type ConnectEndpointConfig,
} from './rpc';

// ==============================
// 导出常量、依赖契约与纯 Web 更新桥接类
// ==============================

const WEB_SILENT_CHECK_COOLDOWN_MS = 30 * 60 * 1000;
const WEB_RECONNECT_TIMEOUT_MS = 20_000;

/** {@link WebUpdaterBridge} 运行所需的适配器回调依赖。 */
export interface WebUpdaterBridgeDeps {
  /** 读取当前纯 Web 连接状态快照。 */
  readonly getConnectionState: () => ConnectionState;
  /** 读取当前活跃 Connect-Web / Hub 中继端点配置。 */
  readonly getEndpointConfig: () => ConnectEndpointConfig;
  /** 从 `localStorage` 读取已持久化的更新频道。 */
  readonly readChannel: () => UpdateChannel;
  /** 将更新频道持久化写入 `localStorage`。 */
  readonly writeChannel: (channel: UpdateChannel) => void;
  /** 尝试通过 `ConfigService/UpdateSettings` 同步远端节点更新频道，可返回服务端生效频道。 */
  readonly syncRemoteChannel: (channel: UpdateChannel) => Promise<UpdateChannel | void>;
  /** 升级重启后复用最近一次连接参数重连远端节点。 */
  readonly reconnectLastNode: () => Promise<ConnectionState>;
  /** 用于直查公网 `VerdorIndex` 的 `fetch`（区别于加密隧道内部 fetch）。 */
  readonly publicFetchImpl?: typeof globalThis.fetch;
  /** 可选更新服务基地址覆写（测试用）。 */
  readonly updateOrigin?: string;
  /** 可选时钟注入（测试用）。 */
  readonly now?: () => number;
  /** 可选重启后重连等待上限（毫秒，默认 `20000`）。 */
  readonly reconnectTimeoutMs?: number;
  /** 可选重连轮询间隔（毫秒，默认 `600`）。 */
  readonly reconnectPollIntervalMs?: number;
}

interface RemoteBatchCheckItem {
  readonly app?: string;
  readonly channel?: string;
  readonly os?: string;
  readonly arch?: string;
  readonly has_update?: boolean;
  readonly latest_version?: string;
  readonly mandatory?: boolean;
  readonly release_notes?: string;
  readonly html_url?: string;
}

/**
 * `[Renderer]` 纯 Web 运行时实现的 {@link DesktopUpdaterBridge}。
 */
export class WebUpdaterBridge implements DesktopUpdaterBridge {
  private readonly deps: WebUpdaterBridgeDeps;
  private readonly listeners = new Set<(snapshot: DesktopUpdaterSnapshot) => void>();
  private readonly lastSilentCheckByNodeKey = new Map<string, number>();
  private readonly now: () => number;
  private readonly reconnectTimeoutMs: number;
  private readonly reconnectPollIntervalMs: number;

  private snapshot: DesktopUpdaterSnapshot;
  private serviceUpdateInFlight = false;
  private suppressDisconnectClear = false;
  private checkToken = 0;
  private activeCheckContext: {
    readonly token: number;
    readonly nodeIdentity: string;
    readonly channel: UpdateChannel;
  } | null = null;
  private syncedServiceChannelOverride: {
    readonly nodeIdentity: string;
    readonly channel: UpdateChannel;
  } | null = null;

  constructor(deps: WebUpdaterBridgeDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
    this.reconnectTimeoutMs = deps.reconnectTimeoutMs ?? WEB_RECONNECT_TIMEOUT_MS;
    this.reconnectPollIntervalMs = deps.reconnectPollIntervalMs ?? 600;

    const initialChannel = deps.readChannel();
    this.snapshot = {
      desktopVersion: '',
      channel: initialChannel,
      checking: false,
      checkedAt: '',
      desktop: {
        status: 'idle',
        latestVersion: '',
        mandatory: false,
        progressPercent: 0,
        releaseNotes: '',
        releaseUrl: 'https://verdor.dev/update',
        updateTrack: 'manual_download',
        inAppSupported: false,
        blockedReason: 'web_runtime',
        bundledDaemon: null,
        error: '',
      },
      service: null,
      bootstrap: createIdleDaemonBootstrapState(),
    };
  }

  /** 返回当前缓存的更新状态快照。 */
  async getUpdateState(): Promise<DesktopUpdaterSnapshot> {
    return this.snapshot;
  }

  /**
   * 检查当前已连远端设备服务版本更新（默认绕过 30 分钟冷却；直查受阻时自动回落 RPC）。
   */
  async checkForUpdates(options?: { readonly force?: boolean }): Promise<DesktopUpdaterSnapshot> {
    const force = options?.force ?? true;
    const conn = this.deps.getConnectionState();
    const channel = this.deps.readChannel();
    const nodeIdentity = this.getNodeIdentity(conn);

    if (
      !force &&
      this.snapshot.checking &&
      this.activeCheckContext &&
      this.activeCheckContext.nodeIdentity === nodeIdentity &&
      this.activeCheckContext.channel === channel
    ) {
      return this.snapshot;
    }

    const hs = conn.status === 'connected' ? conn.handshake : null;
    if (!hs || !hs.daemonVersion) {
      this.emitSnapshot({
        ...this.snapshot,
        channel,
        checking: false,
        checkedAt: new Date(this.now()).toISOString(),
        service: null,
      });
      return this.snapshot;
    }

    const cooldownKey = `${hs.daemonId || 'node'}:${hs.daemonEpoch || '0'}:${channel}`;
    if (!force) {
      const last = this.lastSilentCheckByNodeKey.get(cooldownKey);
      if (last !== undefined && this.now() - last < WEB_SILENT_CHECK_COOLDOWN_MS) {
        return this.snapshot;
      }
    }
    this.lastSilentCheckByNodeKey.set(cooldownKey, this.now());

    const token = ++this.checkToken;
    this.activeCheckContext = { token, nodeIdentity, channel };
    const isStale = () =>
      token !== this.checkToken ||
      this.getNodeIdentity(this.deps.getConnectionState()) !== nodeIdentity ||
      this.deps.readChannel() !== channel;

    const baseline = this.buildBaselineServiceInfo(conn, channel);
    this.emitSnapshot({
      ...this.snapshot,
      channel,
      checking: true,
      service: baseline ? { ...baseline, status: 'checking', error: '' } : null,
    });

    const checkedAt = new Date(this.now()).toISOString();
    const serviceChannel = this.resolveServiceChannel(conn, channel);
    const directResult = await this.tryDirectVerdorIndexCheck(conn, baseline!, serviceChannel);

    if (isStale()) {
      return this.snapshot;
    }

    let nextService: LinkedServiceUpdateInfo;
    if (directResult) {
      nextService = directResult;
    } else {
      try {
        const rpcRes = await invokeConnectUnary<
          { channel: string },
          Partial<CheckDaemonUpdateResponse__Output>
        >(this.deps.getEndpointConfig(), 'verdor.core.v1.NodeService', 'CheckDaemonUpdate', {
          channel: serviceChannel,
        });
        if (isStale()) {
          return this.snapshot;
        }
        nextService = this.mapRpcCheckToServiceInfo(rpcRes, conn, serviceChannel);
      } catch (err) {
        if (isStale()) {
          return this.snapshot;
        }
        nextService = {
          ...baseline!,
          status: 'error',
          error: err instanceof Error ? err.message : '检查设备服务更新失败',
        };
      }
    }

    if (isStale()) {
      return this.snapshot;
    }

    if (this.activeCheckContext?.token === token) {
      this.activeCheckContext = null;
    }

    this.emitSnapshot({
      ...this.snapshot,
      channel,
      checking: false,
      checkedAt,
      service: nextService,
    });
    return this.snapshot;
  }

  /**
   * 切换并持久化更新频道；若当前连着已授权远端节点则尽力联动同步频道并刷新内存生效频道后立即重检。
   */
  async setUpdateChannel(rawChannel: UpdateChannel): Promise<DesktopUpdaterSnapshot> {
    const channel = normalizeUpdateChannel(rawChannel);
    if (!channel) {
      throw new Error(`Invalid update channel: ${String(rawChannel)}`);
    }
    this.deps.writeChannel(channel);
    this.emitSnapshot({
      ...this.snapshot,
      channel,
    });

    const conn = this.deps.getConnectionState();
    if (conn.status === 'connected' && conn.handshake?.remoteUpdateAllowed) {
      try {
        const synced = await this.deps.syncRemoteChannel(channel);
        const effective =
          normalizeUpdateChannel(typeof synced === 'string' ? synced : undefined) ?? channel;
        const latestConn = this.deps.getConnectionState();
        if (latestConn.status === 'connected' && latestConn.handshake) {
          this.syncedServiceChannelOverride = {
            nodeIdentity: this.getNodeIdentity(latestConn),
            channel: effective,
          };
        }
      } catch {
        // 远端同步失败不阻断浏览器侧频道持久化与重新检查
      }
    }

    return this.checkForUpdates({ force: true });
  }

  /** 纯 Web 端不存在桌面安装包下载，直接返回当前快照。 */
  async downloadDesktopUpdate(): Promise<DesktopUpdaterSnapshot> {
    return this.snapshot;
  }

  /** 纯 Web 端不存在桌面安装包重启安装，恒返回 `false`。 */
  async quitAndInstallUpdate(_options?: { readonly forceWhenBusy?: boolean }): Promise<boolean> {
    return false;
  }

  /** 纯 Web 端不存在桌面随包内嵌服务，直接返回不支持语义快照（不返回假成功）。 */
  async applyBundledDaemonUpdate(_options?: {
    readonly forceWhenBusy?: boolean;
  }): Promise<DesktopUpdaterSnapshot> {
    return {
      ...this.snapshot,
      desktop: {
        ...this.snapshot.desktop,
        bundledDaemon: null,
      },
    };
  }

  /**
   * 远端节点开启 `remoteUpdateAllowed && updatable` 时，经 Connect-Web 流式调用
   * `NodeService.UpdateDaemon` 升级并在收到 `RESTARTING` 后自动等待重连刷新。
   */
  async updateLinkedService(options?: {
    readonly forceWhenBusy?: boolean;
  }): Promise<DesktopUpdaterSnapshot> {
    if (this.serviceUpdateInFlight) {
      return this.snapshot;
    }
    const conn = this.deps.getConnectionState();
    const channel = this.deps.readChannel();
    const service = this.snapshot.service ?? this.buildBaselineServiceInfo(conn, channel);
    if (conn.status !== 'connected' || !service) {
      return this.snapshot;
    }
    if (!this.snapshot.service) {
      this.emitSnapshot({
        ...this.snapshot,
        service,
      });
    }

    if (service.updateStrategy !== 'daemon_rpc' || !service.remoteUpdateAllowed || !service.updatable) {
      this.patchService({
        status: 'error',
        error: !service.remoteUpdateAllowed
          ? '目标远端设备未开启远程更新授权，请在宿主机执行升级命令。'
          : '当前设备服务由外部环境托管或路径只读，请在宿主机更新。',
      });
      return this.snapshot;
    }

    const oldDaemonId = conn.handshake?.daemonId || '';
    const oldDaemonEpoch = conn.handshake?.daemonEpoch || '';
    const requestChannel = this.resolveServiceChannel(conn, service.channel || channel);
    let targetVersion =
      service.hasUpdate &&
      service.latestVersion &&
      stripLeadingV(service.latestVersion) !== stripLeadingV(service.currentVersion)
        ? stripLeadingV(service.latestVersion)
        : '';

    this.serviceUpdateInFlight = true;
    this.patchService({
      status: 'checking',
      progressPercent: 0,
      error: '',
    });

    let restartScheduled = false;
    let blockedBusy = false;
    let failedError = '';

    try {
      await this.consumeUpdateDaemonStream(
        {
          channel: requestChannel,
          forceWhenBusy: Boolean(options?.forceWhenBusy),
          restart: true,
        },
        (frame) => {
          const nextStatus = mapProtoUpdateStage(frame.stage);
          if (frame.targetVersion) {
            targetVersion = stripLeadingV(frame.targetVersion);
          }
          if (nextStatus === 'restarting' || frame.restartScheduled) {
            restartScheduled = true;
          }
          if (nextStatus === 'blocked_busy') {
            blockedBusy = true;
          }
          if (nextStatus === 'error') {
            failedError = frame.message || frame.errorCode || '远端服务更新失败';
          }
          const resolvedStatus =
            nextStatus === 'idle' ? this.snapshot.service?.status ?? 'checking' : nextStatus;
          const resolvedProgress =
            resolvedStatus === 'error' ||
            resolvedStatus === 'blocked_busy' ||
            resolvedStatus === 'available' ||
            resolvedStatus === 'idle'
              ? 0
              : resolveMonotonicUpdateProgress({
                  previousPercent: this.snapshot.service?.progressPercent,
                  incomingPercent: frame.progressPercent,
                  stage: resolvedStatus,
                });
          this.patchService({
            status: resolvedStatus,
            progressPercent: resolvedProgress,
            latestVersion: targetVersion || this.snapshot.service?.latestVersion || service.latestVersion,
            activeTurnCount: frame.activeTurnCount ?? 0,
            runningTaskCount: frame.runningTaskCount ?? 0,
            error: nextStatus === 'error' ? failedError : '',
          });
        },
      );

      if (blockedBusy || failedError) {
        return this.snapshot;
      }

      if (restartScheduled) {
        await this.waitAndReconnectAfterRestart(requestChannel, {
          oldDaemonId,
          oldDaemonEpoch,
          targetVersion,
        });
      }

      return this.snapshot;
    } catch (err) {
      if (restartScheduled) {
        await this.waitAndReconnectAfterRestart(requestChannel, {
          oldDaemonId,
          oldDaemonEpoch,
          targetVersion,
        });
        return this.snapshot;
      }
      this.patchService({
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
      return this.snapshot;
    } finally {
      this.serviceUpdateInFlight = false;
    }
  }

  /** 纯 Web 端不支持下载本机内核。 */
  async bootstrapLocalDaemon(_options?: { readonly force?: boolean }): Promise<DaemonBootstrapState> {
    return {
      status: 'error',
      progressPercent: 0,
      targetVersion: '',
      binaryPath: '',
      error: '网页端暂不支持准备本机运行服务，请连接远端设备或使用桌面端应用。',
    };
  }

  /** 纯 Web 端不支持选择本机可执行文件。 */
  async selectLocalDaemonBinary(): Promise<SelectLocalDaemonBinaryResult> {
    return {
      selected: false,
      error: '网页端暂不支持选择本地服务程序。',
    };
  }

  /** 订阅更新快照变更广播，返回幂等注销函数。 */
  onUpdateStateChanged(cb: (snapshot: DesktopUpdaterSnapshot) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  /** 由 `WebConnectAdapter` 在连接状态变化时调用。 */
  handleConnectionStateChanged(state: ConnectionState): void {
    const nextIdentity = this.getNodeIdentity(state);
    if (
      this.syncedServiceChannelOverride &&
      this.syncedServiceChannelOverride.nodeIdentity !== nextIdentity
    ) {
      this.syncedServiceChannelOverride = null;
    }

    if (state.status === 'connected' && state.handshake) {
      this.checkToken += 1;
      this.activeCheckContext = null;
      const channel = this.deps.readChannel();
      const baseline = this.buildBaselineServiceInfo(state, channel);
      if (baseline) {
        this.emitSnapshot({
          ...this.snapshot,
          channel,
          checking: false,
          service: baseline,
        });
      }
      // 仅执行非阻塞静默版本检测告知（30 分钟同节点节流冷却；绝不自动升级）
      void this.checkForUpdates({ force: false }).catch(() => {
        // 静默忽略后台检测异常
      });
      return;
    }

    if (state.status === 'disconnected' && !this.suppressDisconnectClear) {
      this.checkToken += 1;
      this.activeCheckContext = null;
      this.emitSnapshot({
        ...this.snapshot,
        checking: false,
        service: null,
      });
    }
  }

  /** 由 `WebConnectAdapter` 在收到全局通知帧时调用，消费 `daemonUpdate` 广播并正确收敛终态。 */
  handleNoticeFrame(frame: NoticeFrame__Output): void {
    const notice = frame.daemonUpdate;
    if (!notice || !this.snapshot.service) {
      return;
    }
    const currentEpoch = this.deps.getConnectionState().handshake?.daemonEpoch || '';
    if (notice.daemonEpoch && currentEpoch && notice.daemonEpoch !== currentEpoch) {
      return;
    }
    const nextStatus = mapProtoUpdateStage(notice.stage);
    if (nextStatus === 'idle') {
      return;
    }
    const nextLatest = notice.targetVersion
      ? stripLeadingV(notice.targetVersion)
      : this.snapshot.service.latestVersion;

    if (nextStatus === 'up-to-date') {
      this.patchService({
        status: 'up-to-date',
        hasUpdate: false,
        latestVersion: nextLatest,
        progressPercent: 100,
        error: '',
      });
      return;
    }
    if (nextStatus === 'error') {
      this.patchService({
        status: 'error',
        latestVersion: nextLatest,
        progressPercent: 0,
        error: notice.message || this.snapshot.service.error || '远端服务更新失败',
      });
      return;
    }
    if (nextStatus === 'blocked_busy') {
      this.patchService({
        status: 'blocked_busy',
        latestVersion: nextLatest,
        progressPercent: 0,
        error: '',
      });
      return;
    }
    if (nextStatus === 'staging') {
      this.patchService({
        status: 'staging',
        latestVersion: nextLatest,
        progressPercent: Math.max(this.snapshot.service.progressPercent, 90),
        error: '',
      });
      return;
    }
    if (nextStatus === 'restarting') {
      this.patchService({
        status: 'restarting',
        latestVersion: nextLatest,
        progressPercent: 100,
        error: '',
      });
      return;
    }
    this.patchService({
      status: nextStatus,
      latestVersion: nextLatest,
      error: '',
    });
  }

  /** 清理监听器。 */
  dispose(): void {
    this.listeners.clear();
  }

  // ==============================
  // 私有直查、Connect 流消费与自动重连辅助
  // ==============================

  private async tryDirectVerdorIndexCheck(
    conn: ConnectionState,
    baseline: LinkedServiceUpdateInfo,
    serviceChannel: UpdateChannel,
  ): Promise<LinkedServiceUpdateInfo | null> {
    const fetcher = this.deps.publicFetchImpl ?? globalThis.fetch;
    if (typeof fetcher !== 'function') {
      return null;
    }
    const hs = conn.handshake;
    if (!hs?.daemonVersion) {
      return null;
    }

    const origin = resolveSafeUpdateOrigin(this.deps.updateOrigin);
    const ver = stripLeadingV(hs.daemonVersion);
    const osName = (hs.daemonOs || 'linux').trim().toLowerCase();
    const archName = (hs.daemonArch || 'amd64').trim().toLowerCase();
    const url = new URL(`${origin}/update/api/v1/check-batch`);
    url.searchParams.set('apps', `daemon:${ver}@${osName}/${archName}#${serviceChannel}`);
    url.searchParams.set('channel', serviceChannel);
    url.searchParams.set('os', osName);
    url.searchParams.set('arch', archName);
    if (hs.protocolVersion > 0) {
      url.searchParams.set('core_protocol', String(hs.protocolVersion));
    }

    try {
      const resp = await fetcher(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(5_000),
      });
      if (!resp.ok) {
        return null;
      }
      const payload = (await resp.json()) as { readonly results?: readonly RemoteBatchCheckItem[] };
      const daemonItem = payload.results?.find((item) => item.app === 'daemon');
      if (!daemonItem) {
        return null;
      }
      return {
        ...baseline,
        hasUpdate: Boolean(daemonItem.has_update),
        latestVersion: stripLeadingV(daemonItem.latest_version || ver),
        mandatory: Boolean(daemonItem.mandatory),
        releaseUrl: daemonItem.html_url || `${origin}/update`,
        os: daemonItem.os || osName,
        arch: daemonItem.arch || archName,
        channel: normalizeUpdateChannel(daemonItem.channel) ?? serviceChannel,
        status: daemonItem.has_update ? 'available' : 'up-to-date',
        progressPercent: 0,
        releaseNotes: daemonItem.release_notes ?? '',
        error: '',
      };
    } catch {
      return null;
    }
  }

  private async consumeUpdateDaemonStream(
    req: { readonly channel: string; readonly forceWhenBusy: boolean; readonly restart: boolean },
    onFrame: (frame: Partial<UpdateDaemonResponse__Output>) => void,
  ): Promise<void> {
    const endpoint = this.deps.getEndpointConfig();
    if (!endpoint.baseUrl) {
      throw new Error('当前未连接到远端设备');
    }

    const url = `${endpoint.baseUrl}/verdor.core.v1.NodeService/UpdateDaemon`;
    const fetcher = resolveEndpointFetcher(endpoint, url);
    const bodyJson = JSON.stringify({
      channel: req.channel,
      forceWhenBusy: req.forceWhenBusy,
      restart: req.restart,
    });

    const baseHeaders = buildConnectBaseHeaders(endpoint);

    const reqEnvelope = encodeEnvelope(0, new TextEncoder().encode(bodyJson));
    let response = await fetcher(url, {
      method: 'POST',
      headers: { ...baseHeaders, 'Content-Type': 'application/connect+json' },
      body: new Uint8Array(reqEnvelope),
    });

    if (response.status === 415 || response.status === 400) {
      await response.body?.cancel().catch(() => undefined);
      response = await fetcher(url, {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/json' },
        body: bodyJson,
      });
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`UpdateDaemon 请求失败 (HTTP ${response.status})${detail ? `: ${detail}` : ''}`);
    }

    if (!response.body) {
      const rawText = (await response.text()).trim();
      if (rawText) {
        onFrame(normalizeUpdateDaemonFrame(JSON.parse(rawText) as Record<string, unknown>));
      }
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const contentType = response.headers.get('Content-Type') ?? '';
    let first = await reader.read();
    while (!first.done && first.value.length === 0) {
      first = await reader.read();
    }
    if (first.done) {
      return;
    }

    const firstChunk = first.value;
    const isFramed =
      contentType.toLowerCase().includes('application/connect+json') || firstChunk[0]! <= 3;

    if (isFramed) {
      async function* chunks(): AsyncGenerator<Uint8Array> {
        yield firstChunk;
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          yield next.value;
        }
      }
      const envelopes = transformSplitEnvelope(16 * 1024 * 1024)(chunks());
      for await (const env of envelopes) {
        if ((env.flags & endStreamFlag) !== 0) {
          const text = decoder.decode(env.data).trim();
          if (text) {
            try {
              const parsed = JSON.parse(text) as { error?: { message?: string; code?: string } };
              if (parsed.error) {
                throw new Error(parsed.error.message || parsed.error.code || 'UpdateDaemon 流异常结束');
              }
            } catch (err) {
              if (err instanceof Error && !err.message.includes('JSON')) {
                throw err;
              }
            }
          }
          break;
        }
        if (env.flags !== 0) continue;
        const jsonLine = decoder.decode(env.data).trim();
        if (!jsonLine) continue;
        onFrame(normalizeUpdateDaemonFrame(JSON.parse(jsonLine) as Record<string, unknown>));
      }
      return;
    }

    // 兼容 NDJSON 纯文本流
    let buffer = decoder.decode(firstChunk, { stream: true });
    while (true) {
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed) {
          onFrame(normalizeUpdateDaemonFrame(JSON.parse(trimmed) as Record<string, unknown>));
        }
      }
      const next = await reader.read();
      if (next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
    }
    const tail = buffer.trim();
    if (tail) {
      onFrame(normalizeUpdateDaemonFrame(JSON.parse(tail) as Record<string, unknown>));
    }
  }

  private async waitAndReconnectAfterRestart(
    channel: UpdateChannel,
    expected: {
      readonly oldDaemonId: string;
      readonly oldDaemonEpoch: string;
      readonly targetVersion: string;
    },
  ): Promise<void> {
    this.suppressDisconnectClear = true;
    this.patchService({
      status: 'restarting',
      progressPercent: 100,
      error: '',
    });

    const deadline = this.now() + this.reconnectTimeoutMs;
    let lastConnectedState: ConnectionState | null = null;
    try {
      while (this.now() <= deadline) {
        await sleep(this.reconnectPollIntervalMs);
        try {
          const reconnected = await this.deps.reconnectLastNode();
          if (reconnected.status === 'connected' && reconnected.handshake) {
            lastConnectedState = reconnected;
            const hs = reconnected.handshake;
            const actualVersion = stripLeadingV(hs.daemonVersion);
            const idMatches = !expected.oldDaemonId || hs.daemonId === expected.oldDaemonId;
            const epochChanged = expected.oldDaemonEpoch
              ? Boolean(hs.daemonEpoch && hs.daemonEpoch !== expected.oldDaemonEpoch)
              : Boolean(hs.daemonEpoch);
            const versionReached =
              !expected.targetVersion ||
              compareSemver(actualVersion, expected.targetVersion) >= 0;

            if (idMatches && epochChanged && versionReached) {
              const refreshed = this.buildBaselineServiceInfo(reconnected, channel);
              if (refreshed) {
                this.emitSnapshot({
                  ...this.snapshot,
                  service: {
                    ...refreshed,
                    hasUpdate: false,
                    latestVersion: refreshed.currentVersion,
                    status: 'up-to-date',
                    progressPercent: 100,
                    error: '',
                  },
                });
              }
              return;
            }
          }
        } catch {
          // 远端重启中，继续退避重试
        }
      }

      if (lastConnectedState?.handshake) {
        const hs = lastConnectedState.handshake;
        const actualVersion = stripLeadingV(hs.daemonVersion);
        const refreshed = this.buildBaselineServiceInfo(lastConnectedState, channel);
        let detail: string;
        if (expected.oldDaemonId && hs.daemonId !== expected.oldDaemonId) {
          detail = `重连后的远端设备标识与升级前不一致（当前版本 v${actualVersion}），请核对连接的设备。`;
        } else if (expected.oldDaemonEpoch && hs.daemonEpoch === expected.oldDaemonEpoch) {
          detail = `远端服务重启未生效：当前仍运行在升级前的旧进程实例（实际版本 v${actualVersion}${expected.targetVersion ? `，目标版本 v${expected.targetVersion}` : ''}）。`;
        } else {
          detail = `远端服务已重连，但实际运行版本仍为 v${actualVersion}，未达到目标版本 v${expected.targetVersion}，请检查宿主机升级日志。`;
        }

        if (refreshed) {
          const stillHasUpdate = Boolean(
            expected.targetVersion &&
              compareSemver(actualVersion, expected.targetVersion) < 0,
          );
          this.emitSnapshot({
            ...this.snapshot,
            service: {
              ...refreshed,
              hasUpdate: stillHasUpdate,
              latestVersion: expected.targetVersion || refreshed.currentVersion,
              status: 'error',
              progressPercent: 0,
              error: detail,
            },
          });
        } else {
          this.patchService({
            currentVersion: actualVersion,
            status: 'error',
            progressPercent: 0,
            error: detail,
          });
        }
        return;
      }

      this.patchService({
        status: 'error',
        error: '远端服务已重启，但等待重新连接超时，请稍后手动重连。',
      });
    } finally {
      this.suppressDisconnectClear = false;
    }
  }

  private getNodeIdentity(conn: ConnectionState): string {
    if (conn.status !== 'connected' || !conn.handshake) {
      return 'disconnected';
    }
    return `${conn.mode ?? 'none'}:${conn.handshake.daemonId || ''}:${conn.handshake.daemonEpoch || ''}:${conn.endpointAddress || ''}`;
  }

  private resolveServiceChannel(
    conn: ConnectionState,
    fallbackChannel: UpdateChannel,
  ): UpdateChannel {
    const nodeIdentity = this.getNodeIdentity(conn);
    if (
      this.syncedServiceChannelOverride &&
      this.syncedServiceChannelOverride.nodeIdentity === nodeIdentity
    ) {
      return this.syncedServiceChannelOverride.channel;
    }
    return normalizeUpdateChannel(conn.handshake?.releaseChannel) ?? fallbackChannel;
  }

  private buildBaselineServiceInfo(
    conn: ConnectionState,
    fallbackChannel: UpdateChannel,
  ): LinkedServiceUpdateInfo | null {
    const hs = conn.handshake;
    if (conn.status !== 'connected' || !hs || !hs.daemonVersion) {
      return null;
    }
    const installKind = mapProtoInstallKind(hs.installKind);
    const strategy = resolveServiceUpdateStrategy({
      mode: 'remote',
      installKind,
      updatable: Boolean(hs.updatable),
      remoteUpdateAllowed: Boolean(hs.remoteUpdateAllowed),
    });
    const cur = stripLeadingV(hs.daemonVersion);

    return {
      hasUpdate: false,
      currentVersion: cur,
      latestVersion: cur,
      mandatory: false,
      isExternalNode: true,
      releaseUrl: 'https://verdor.dev/update',
      os: hs.daemonOs || '',
      arch: hs.daemonArch || '',
      channel: this.resolveServiceChannel(conn, fallbackChannel),
      installKind,
      updatable: Boolean(hs.updatable),
      remoteUpdateAllowed: Boolean(hs.remoteUpdateAllowed),
      updateStrategy: strategy,
      blockedReason: hs.updateBlockedReason || '',
      status: 'idle',
      progressPercent: 0,
      releaseNotes: '',
      activeTurnCount: hs.activeTurnCount || 0,
      runningTaskCount: hs.runningTaskCount || 0,
      error: '',
    };
  }

  private mapRpcCheckToServiceInfo(
    raw: Partial<CheckDaemonUpdateResponse__Output> & Record<string, unknown>,
    conn: ConnectionState,
    fallbackChannel: UpdateChannel,
  ): LinkedServiceUpdateInfo {
    const installKind = mapProtoInstallKind(
      (raw.installKind ?? raw.install_kind) as string | number | undefined,
    );
    const updatable = Boolean(raw.updatable);
    const remoteUpdateAllowed = Boolean(raw.remoteUpdateAllowed ?? raw.remote_update_allowed);
    const strategy = resolveServiceUpdateStrategy({
      mode: 'remote',
      installKind,
      updatable,
      remoteUpdateAllowed,
    });
    const cur = stripLeadingV(
      String(raw.currentVersion ?? raw.current_version ?? conn.handshake?.daemonVersion ?? ''),
    );
    const latest = stripLeadingV(String(raw.latestVersion ?? raw.latest_version ?? cur));
    const hasUpdate = Boolean(raw.hasUpdate ?? raw.has_update);

    return {
      hasUpdate,
      currentVersion: cur,
      latestVersion: latest,
      mandatory: Boolean(raw.mandatory),
      isExternalNode: true,
      releaseUrl: String(raw.htmlUrl ?? raw.html_url ?? 'https://verdor.dev/update'),
      os: String(raw.daemonOs ?? raw.daemon_os ?? conn.handshake?.daemonOs ?? ''),
      arch: String(raw.daemonArch ?? raw.daemon_arch ?? conn.handshake?.daemonArch ?? ''),
      channel: normalizeUpdateChannel(String(raw.channel ?? '')) ?? fallbackChannel,
      installKind,
      updatable,
      remoteUpdateAllowed,
      updateStrategy: strategy,
      blockedReason: String(raw.updateBlockedReason ?? raw.update_blocked_reason ?? ''),
      status: hasUpdate ? 'available' : 'up-to-date',
      progressPercent: 0,
      releaseNotes: String(raw.releaseNotes ?? raw.release_notes ?? ''),
      activeTurnCount: Number(raw.activeTurnCount ?? raw.active_turn_count ?? 0) || 0,
      runningTaskCount: Number(raw.runningTaskCount ?? raw.running_task_count ?? 0) || 0,
      error: '',
    };
  }

  private patchService(patch: Partial<LinkedServiceUpdateInfo>): void {
    if (!this.snapshot.service) {
      return;
    }
    this.emitSnapshot({
      ...this.snapshot,
      service: {
        ...this.snapshot.service,
        ...patch,
      },
    });
  }

  private emitSnapshot(next: DesktopUpdaterSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }
}

function normalizeUpdateDaemonFrame(
  raw: Record<string, unknown>,
): Partial<UpdateDaemonResponse__Output> {
  return {
    stage: (raw.stage ?? 'DAEMON_UPDATE_STAGE_UNSPECIFIED') as UpdateDaemonResponse__Output['stage'],
    progressPercent: Number(raw.progressPercent ?? raw.progress_percent ?? 0) || 0,
    currentVersion: String(raw.currentVersion ?? raw.current_version ?? ''),
    targetVersion: String(raw.targetVersion ?? raw.target_version ?? ''),
    message: String(raw.message ?? ''),
    activeTurnCount: Number(raw.activeTurnCount ?? raw.active_turn_count ?? 0) || 0,
    runningTaskCount: Number(raw.runningTaskCount ?? raw.running_task_count ?? 0) || 0,
    restartScheduled: Boolean(raw.restartScheduled ?? raw.restart_scheduled),
    errorCode: String(raw.errorCode ?? raw.error_code ?? ''),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
