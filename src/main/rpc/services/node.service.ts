import { VERDOR_PROTOCOL_VERSION } from '../../../shared/proto-types';
import type {
  CheckDaemonUpdateResponse__Output,
  HandshakeResponse__Output,
  HarnessInfo__Output,
  UpdateDaemonResponse__Output,
  WarmupHarnessInput,
  WarmupHarnessResponse__Output,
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
   * @returns 节点返回的握手响应（含协议版本、守护进程 ID 与 `ephemeral` 标记）
   * @throws Error 未连接节点同步抛错；握手超时、gRPC 失败或响应为空时异步拒绝
   */
  public handshake(nodeId?: string): Promise<HandshakeResponse__Output> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.handshake(
        {
          clientKind: 'desktop',
          clientId: this.pool.getClientId(),
          clientVersion: this.pool.getClientVersion(),
          protocolVersion: VERDOR_PROTOCOL_VERSION,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(HANDSHAKE_TIMEOUT_MS),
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
          resolve(res?.harnesses ?? []);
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
        },
        conn.buildMetadata(),
        conn.buildCallOptions(22_000),
        (err, res) => {
          if (err) {
            if ((err as { code?: number }).code === 12) {
              resolve({
                harnessKind: req.harnessKind,
                ready: false,
                authRequired: false,
                errorMessage: '',
                configOptions: [],
                fromCache: false,
              });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve(
            res ?? {
              harnessKind: req.harnessKind,
              ready: false,
              authRequired: false,
              errorMessage: '',
              configOptions: [],
              fromCache: false,
            },
          );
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
}
