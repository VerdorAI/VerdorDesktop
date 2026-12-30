/**
 * `[Main]` `NodeService` 协议握手、智能体目录安装/授权流、直连配对签发与守护进程更新 gRPC 包装服务（`design/0001`、`design/0036`、`design/0046`、`design/0085`、`design/0094`）。
 */

import * as grpc from '@grpc/grpc-js';
import { VERDOR_PROTOCOL_VERSION } from '../../../shared/proto-types';
import {
  DEFAULT_TASK_MANAGER_INTERVAL_MS,
  normalizeCheckHarnessCatalogUpdatesResponse,
  normalizeHarnessInfo,
  normalizeInstallHarnessResponse,
  normalizeLogoutHarnessResponse,
  normalizeRuntimeMonitorSnapshot,
  normalizeSampleLocalClientProcessesResponse,
  normalizeStartHarnessAuthResponse,
  normalizeUninstallHarnessResponse,
  normalizeWarmupHarnessResponse,
  type CheckDaemonUpdateResponse__Output,
  type CheckHarnessCatalogUpdatesInput,
  type CheckHarnessCatalogUpdatesResponse__Output,
  type CreateDirectPairLinkResultDto,
  type DirectCredentialSummaryDto,
  type DirectEndpointHintDto,
  type DirectLinkKind,
  type HandshakeResponse__Output,
  type HarnessInfo__Output,
  type InstallHarnessInput,
  type InstallHarnessStreamEnvelope,
  type IssueDirectCredentialResponse__Output,
  type LogoutHarnessInput,
  type LogoutHarnessResponse__Output,
  type RuntimeMonitorSnapshotDto,
  type SampleLocalClientProcessesResultDto,
  type StartHarnessAuthInput,
  type StartHarnessAuthStreamEnvelope,
  type UninstallHarnessInput,
  type UninstallHarnessResponse__Output,
  type UpdateDaemonResponse__Output,
  type WarmupHarnessInput,
  type WarmupHarnessResponse__Output,
} from '../../../shared/types';
import {
  formatGrpcError,
  HANDSHAKE_TIMEOUT_MS,
  type GrpcClientPool,
} from '../client-pool';

/**
 * `[Main]` `verdor.core.v1.NodeService` 主进程 RPC 包装器。
 *
 * @remarks
 * 负责连接建立后的协议版本握手与目标节点可用 AI Harness 探测，所有方法均通过
 * {@link GrpcClientPool.require} 校验目标节点连接可用性，并将底层 gRPC 异常经
 * {@link formatGrpcError} 包装后作为 Promise 拒绝原因抛出。
 */
export class NodeRpcService {
  /**
   * 构造节点服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   */
  constructor(private readonly pool: GrpcClientPool) {}

  /**
   * 向指定节点发起协议握手并上报桌面端版本信息。
   *
   * @remarks
   * 固定携带 `clientKind: 'desktop'` 与 {@link VERDOR_PROTOCOL_VERSION}，并强制采用较短的
   * {@link HANDSHAKE_TIMEOUT_MS}（5000ms）截止时间，便于快速识别不可达守护进程。
   *
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @param timeoutMs - 可选单次握手超时毫秒数，默认 {@link HANDSHAKE_TIMEOUT_MS} (5000)
   * @returns 节点返回的握手响应（含协议版本、守护进程 ID 与 `ephemeral` 标记）
   * @throws Error 未连接节点同步抛错；握手超时、gRPC 失败或响应为空时异步拒绝
   */
  public handshake(
    nodeId?: string,
    timeoutMs: number = HANDSHAKE_TIMEOUT_MS,
  ): Promise<HandshakeResponse__Output> {
    const conn = this.pool.require('NodeService', nodeId);
    const effectiveTimeout =
      typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
        ? timeoutMs
        : HANDSHAKE_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      conn.node.handshake(
        {
          clientKind: 'desktop',
          clientId: this.pool.getClientId(),
          clientVersion: this.pool.getClientVersion(),
          protocolVersion: VERDOR_PROTOCOL_VERSION,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(effectiveTimeout),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty HandshakeResponse from VerdorDaemon'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  /**
   * 获取目标节点支持的 AI Harness 运行时列表及能力描述。
   *
   * @param forceProbe - 为 `true` 时指示守护进程跳过缓存并重新探测本机 CLI/环境，默认 `false`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns Harness 信息数组；服务端缺省时回退为空数组 `[]`
   * @throws Error 未连接节点同步抛错；gRPC 调用失败时异步拒绝
   */
  public listHarnesses(forceProbe = false, nodeId?: string): Promise<HarnessInfo__Output[]> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.listHarnesses(
        { forceProbe },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve((res?.harnesses ?? []).map((item) => normalizeHarnessInfo(item)));
        },
      );
    });
  }

  /**
   * 建会前对目标 Harness 执行无副作用预热探测以获取实时模型列表、Effort 与模式选项。
   *
   * @remarks 旧版守护进程返回 `UNIMPLEMENTED`（gRPC code 12）时安全降级，不中断主界面交互。
   */
  public warmupHarness(
    req: WarmupHarnessInput,
    nodeId?: string,
  ): Promise<WarmupHarnessResponse__Output> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.warmupHarness(
        {
          harnessKind: req.harnessKind,
          forceRefresh: Boolean(req.forceRefresh),
          harnessOptions: req.harnessOptions ? { ...req.harnessOptions } : {},
          ...(req.providerId ? { providerId: req.providerId } : {}),
          ...(req.accountId ? { accountId: req.accountId } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(22_000),
        (err, res) => {
          if (err) {
            if ((err as { code?: number }).code === 12) {
              resolve(normalizeWarmupHarnessResponse(undefined, req));
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeWarmupHarnessResponse(res, req));
        },
      );
    });
  }

  /**
   * 发起外部编码助手托管安装/升级流（`NodeService.InstallHarness`）。
   */
  public installHarnessStream(
    req: InstallHarnessInput,
    onEnvelope: (envelope: Omit<InstallHarnessStreamEnvelope, 'requestId'>) => void,
    nodeId?: string,
  ): { cancel: () => void } {
    const conn = this.pool.require('NodeService', nodeId);
    const releaseInFlight =
      typeof this.pool.trackInFlight === 'function' ? this.pool.trackInFlight(conn) : () => {};
    const stream = conn.node.installHarness(
      {
        providerId: req.providerId,
        forceReinstall: Boolean(req.forceReinstall),
        allowUnverified: Boolean(req.allowUnverified),
      },
      conn.buildMetadata(),
    );

    let finished = false;
    const finish = (envelope: Omit<InstallHarnessStreamEnvelope, 'requestId'>) => {
      if (finished) return;
      finished = true;
      releaseInFlight();
      onEnvelope(envelope);
    };

    stream.on('data', (rawFrame) => {
      if (finished) return;
      onEnvelope({ frame: normalizeInstallHarnessResponse(rawFrame) });
    });

    stream.on('error', (err: grpc.ServiceError | Error) => {
      const wrapped = formatGrpcError(err);
      const grpcCode = (wrapped as Error & { grpcCode?: number }).grpcCode;
      const codeName =
        typeof grpcCode === 'number' ? String(grpc.status[grpcCode] ?? grpcCode) : undefined;
      finish({
        done: true,
        error: wrapped.message,
        errorCode: codeName,
      });
    });

    stream.on('end', () => {
      finish({ done: true });
    });

    return {
      cancel: () => {
        if (finished) return;
        finish({
          done: true,
          error: 'cancelled by client',
          errorCode: 'CANCELLED',
        });
        try {
          stream.cancel();
        } catch {
          // 忽略取消竞态异常
        }
      },
    };
  }

  /**
   * 卸载指定外部编码助手的托管版本（`NodeService.UninstallHarness`）。
   */
  public uninstallHarness(
    req: UninstallHarnessInput,
    nodeId?: string,
  ): Promise<UninstallHarnessResponse__Output> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.uninstallHarness(
        {
          providerId: req.providerId,
          ...(req.migrateConfigToSystem ? { migrateConfigToSystem: true } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(30_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeUninstallHarnessResponse(res));
        },
      );
    });
  }

  /**
   * 检查精选目录最新版本及可升级状态（`NodeService.CheckHarnessCatalogUpdates`）。
   */
  public checkHarnessCatalogUpdates(
    req: CheckHarnessCatalogUpdatesInput = {},
    nodeId?: string,
  ): Promise<CheckHarnessCatalogUpdatesResponse__Output> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.checkHarnessCatalogUpdates(
        { forceRefresh: Boolean(req.forceRefresh) },
        conn.buildMetadata(),
        conn.buildCallOptions(20_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeCheckHarnessCatalogUpdatesResponse(res));
        },
      );
    });
  }

  /**
   * 发起外部编码助手流式认证（`NodeService.StartHarnessAuth`）。
   */
  public startHarnessAuthStream(
    req: StartHarnessAuthInput,
    onEnvelope: (envelope: Omit<StartHarnessAuthStreamEnvelope, 'requestId'>) => void,
    nodeId?: string,
  ): { cancel: () => void } {
    const conn = this.pool.require('NodeService', nodeId);
    const releaseInFlight =
      typeof this.pool.trackInFlight === 'function' ? this.pool.trackInFlight(conn) : () => {};
    const stream = conn.node.startHarnessAuth(
      {
        providerId: req.providerId,
        methodId: req.methodId ?? '',
        ...(req.accountId ? { accountId: req.accountId } : {}),
      },
      conn.buildMetadata(),
    );

    let finished = false;
    const finish = (envelope: Omit<StartHarnessAuthStreamEnvelope, 'requestId'>) => {
      if (finished) return;
      finished = true;
      releaseInFlight();
      onEnvelope(envelope);
    };

    stream.on('data', (rawFrame) => {
      if (finished) return;
      onEnvelope({ frame: normalizeStartHarnessAuthResponse(rawFrame) });
    });

    stream.on('error', (err: grpc.ServiceError | Error) => {
      const wrapped = formatGrpcError(err);
      const grpcCode = (wrapped as Error & { grpcCode?: number }).grpcCode;
      const codeName =
        typeof grpcCode === 'number' ? String(grpc.status[grpcCode] ?? grpcCode) : undefined;
      finish({
        done: true,
        error: wrapped.message,
        errorCode: codeName,
      });
    });

    stream.on('end', () => {
      finish({ done: true });
    });

    return {
      cancel: () => {
        if (finished) return;
        finish({
          done: true,
          error: 'cancelled by client',
          errorCode: 'CANCELLED',
        });
        try {
          stream.cancel();
        } catch {
          // 忽略取消竞态异常
        }
      },
    };
  }

  /**
   * 退出指定外部编码助手登录态（`NodeService.LogoutHarness`）。
   */
  public logoutHarness(
    req: LogoutHarnessInput,
    nodeId?: string,
  ): Promise<LogoutHarnessResponse__Output> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.logoutHarness(
        {
          providerId: req.providerId,
          ...(req.accountId ? { accountId: req.accountId } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(15_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeLogoutHarnessResponse(res));
        },
      );
    });
  }

  /**
   * 经由已连 Daemon 代查自身可用更新（供公网受限或浏览器 CORS 兜底）。
   */
  public checkDaemonUpdate(
    channel?: string,
    nodeId?: string,
  ): Promise<CheckDaemonUpdateResponse__Output> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.checkDaemonUpdate(
        { channel: channel ?? '' },
        conn.buildMetadata(),
        conn.buildCallOptions(10_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty CheckDaemonUpdateResponse from VerdorDaemon'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  /**
   * 经由 `NodeService.UpdateDaemon` Server-Streaming 触发已连 Daemon 自主验签升级与锁接力重启。
   */
  public updateDaemon(
    req: { readonly channel?: string; readonly forceWhenBusy?: boolean; readonly restart?: boolean },
    onProgress: (frame: UpdateDaemonResponse__Output) => void,
    nodeId?: string,
  ): Promise<UpdateDaemonResponse__Output | null> {
    const conn = this.pool.require('NodeService', nodeId);
    const releaseInFlight =
      typeof this.pool.trackInFlight === 'function' ? this.pool.trackInFlight(conn) : () => {};
    return new Promise((resolve, reject) => {
      const stream = conn.node.updateDaemon(
        {
          channel: req.channel ?? '',
          forceWhenBusy: Boolean(req.forceWhenBusy),
          restart: req.restart ?? true,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(5 * 60_000),
      );

      let lastFrame: UpdateDaemonResponse__Output | null = null;
      let restartObserved = false;
      let settled = false;

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        releaseInFlight();
        if (err) {
          reject(err);
        } else {
          resolve(lastFrame);
        }
      };

      stream.on('data', (frame: UpdateDaemonResponse__Output) => {
        lastFrame = frame;
        if (
          frame.stage === 'DAEMON_UPDATE_STAGE_RESTARTING' ||
          Boolean(frame.restartScheduled)
        ) {
          restartObserved = true;
        }
        onProgress(frame);
      });

      stream.on('end', () => {
        finish();
      });

      stream.on('error', (err: Error & { code?: number }) => {
        // 服务端在发出 RESTARTING 后优雅关机可能导致流提前断连，此时视为预期重启完成
        if (restartObserved) {
          finish();
          return;
        }
        finish(formatGrpcError(err));
      });
    });
  }

  /**
   * 经已授信通道（本机 UDS、TOFU 核验后的 Hub E2EE 或一次性 `vpair_` 直连）签发或续期每端专属直连 `vdir_` 凭据。
   */
  public issueDirectCredential(
    req: {
      readonly clientId?: string;
      readonly deviceName?: string;
      readonly clientKind?: string;
      readonly renewCredentialId?: string;
    } = {},
    nodeId?: string,
  ): Promise<IssueDirectCredentialResponse__Output> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.issueDirectCredential(
        {
          clientId: req.clientId?.trim() || this.pool.getClientId(),
          deviceName: req.deviceName?.trim() || '',
          clientKind: req.clientKind?.trim() || 'desktop',
          renewCredentialId: req.renewCredentialId?.trim() || '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(10_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty IssueDirectCredentialResponse from VerdorDaemon'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  /**
   * 列出目标设备上已签发的脱敏客户端直连凭据摘要清单（`NodeService.ListDirectCredentials`）。
   */
  public listDirectCredentials(nodeId?: string): Promise<DirectCredentialSummaryDto[]> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.listDirectCredentials(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(10_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          const list = Array.isArray(res?.credentials) ? res.credentials : [];
          resolve(
            list.map((item) => ({
              credentialId: item.credentialId ?? '',
              clientId: item.clientId ?? '',
              deviceName: item.deviceName ?? '',
              clientKind: item.clientKind ?? '',
              tokenPrefix: item.tokenPrefix ?? '',
              createdUnixMs: Number(item.createdUnixMs ?? 0) || 0,
              lastUsedUnixMs: Number(item.lastUsedUnixMs ?? 0) || 0,
              expiresUnixMs: Number(item.expiresUnixMs ?? 0) || 0,
            })),
          );
        },
      );
    });
  }

  /**
   * 吊销目标设备上的某条客户端直连凭据（`NodeService.RevokeDirectCredential`）。
   */
  public revokeDirectCredential(credentialId: string, nodeId?: string): Promise<boolean> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.revokeDirectCredential(
        { credentialId: credentialId.trim() },
        conn.buildMetadata(),
        conn.buildCallOptions(10_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(Boolean(res?.revoked));
        },
      );
    });
  }

  /**
   * 在目标设备上生成一次性高熵离线直连配对链接（`NodeService.CreateDirectPairLink`）。
   */
  public createDirectPairLink(
    ttlSec?: number,
    nodeId?: string,
  ): Promise<CreateDirectPairLinkResultDto> {
    const conn = this.pool.require('NodeService', nodeId);
    const effectiveTtl =
      typeof ttlSec === 'number' && Number.isFinite(ttlSec) && ttlSec > 0
        ? Math.min(1800, Math.floor(ttlSec))
        : 0;
    return new Promise((resolve, reject) => {
      conn.node.createDirectPairLink(
        { ttlSec: effectiveTtl },
        conn.buildMetadata(),
        conn.buildCallOptions(10_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty CreateDirectPairLinkResponse from VerdorDaemon'));
            return;
          }
          const directEndpoints: DirectEndpointHintDto[] = (res.directEndpoints ?? [])
            .filter((ep) => Boolean(ep?.addr?.trim()))
            .map((ep) => ({
              kind: (ep.kind === 'lan' || ep.kind === 'tailscale' || ep.kind === 'custom'
                ? ep.kind
                : 'custom') as DirectLinkKind,
              addr: ep.addr.trim(),
            }));
          resolve({
            pairUri: res.pairUri ?? '',
            expiresUnixMs: Number(res.expiresUnixMs ?? 0) || 0,
            certSha256: (res.certSha256 ?? '').trim().toLowerCase(),
            directEndpoints,
          });
        },
      );
    });
  }

  /**
   * 获取目标节点的一次只读运行时观测快照（`NodeService.GetRuntimeMonitorSnapshot`，`design/0101`）。
   */
  public getRuntimeMonitorSnapshot(
    opts: { readonly includeChildProcesses?: boolean } = {},
    nodeId?: string,
  ): Promise<RuntimeMonitorSnapshotDto> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.getRuntimeMonitorSnapshot(
        { includeChildProcesses: opts.includeChildProcesses ?? true },
        conn.buildMetadata(),
        conn.buildCallOptions(10_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeRuntimeMonitorSnapshot(res?.snapshot ?? res));
        },
      );
    });
  }

  /**
   * 订阅目标节点的只读运行时观测流（`NodeService.WatchRuntimeMonitor`，`design/0101`）。
   *
   * @returns 幂等取消函数，调用后立即终止服务端流并释放采样循环。
   */
  public watchRuntimeMonitor(
    opts: { readonly intervalMs?: number; readonly includeChildProcesses?: boolean },
    onSnapshot: (snapshot: RuntimeMonitorSnapshotDto) => void,
    onError?: (err: Error) => void,
    nodeId?: string,
  ): () => void {
    const conn = this.pool.require('NodeService', nodeId);
    const releaseInFlight =
      typeof this.pool.trackInFlight === 'function' ? this.pool.trackInFlight(conn) : () => {};
    const requestedInterval =
      typeof opts.intervalMs === 'number' && Number.isFinite(opts.intervalMs) && opts.intervalMs > 0
        ? Math.round(opts.intervalMs)
        : DEFAULT_TASK_MANAGER_INTERVAL_MS;

    const stream = conn.node.watchRuntimeMonitor(
      {
        intervalMs: requestedInterval,
        includeChildProcesses: opts.includeChildProcesses ?? true,
      },
      conn.buildMetadata(),
    );

    let stopped = false;
    const stopOnce = () => {
      if (stopped) return;
      stopped = true;
      releaseInFlight();
    };

    stream.on('data', (rawFrame) => {
      if (stopped) return;
      onSnapshot(normalizeRuntimeMonitorSnapshot(rawFrame));
    });

    stream.on('error', (err: grpc.ServiceError | Error) => {
      if (stopped) return;
      stopOnce();
      if ('code' in err && err.code === grpc.status.CANCELLED) {
        return;
      }
      onError?.(formatGrpcError(err));
    });

    stream.on('end', () => {
      if (stopped) return;
      stopOnce();
      onError?.(new Error('WatchRuntimeMonitor stream ended'));
    });

    return () => {
      if (stopped) return;
      stopOnce();
      try {
        stream.cancel();
      } catch {
        // 忽略流取消竞态异常
      }
    };
  }

  /**
   * 通过本机 UDS / Named Pipe 委托本机 `VerdorDaemon` 以原生 OS 精准口径采集桌面端及其原生辅助子进程
   * （`NodeService.SampleLocalClientProcesses`，服务端严格校验对端归属与进程树权限）。
   */
  public sampleLocalClientProcesses(
    pids: readonly number[],
    nodeId?: string,
  ): Promise<SampleLocalClientProcessesResultDto> {
    const conn = this.pool.require('NodeService', nodeId);
    const sanitized = pids
      .filter((pid) => Number.isInteger(pid) && pid > 0)
      .slice(0, 64);
    if (sanitized.length === 0) {
      return Promise.resolve({
        sampledUnixMs: Date.now(),
        logicalCpuCores: 0,
        samples: [],
      });
    }
    return new Promise((resolve, reject) => {
      conn.node.sampleLocalClientProcesses(
        { pids: sanitized },
        conn.buildMetadata(),
        conn.buildCallOptions(1_500),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeSampleLocalClientProcessesResponse(res));
        },
      );
    });
  }
}
