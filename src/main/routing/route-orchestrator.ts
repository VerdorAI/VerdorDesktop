/**
 * `[Main]` 零配置多路径智能选路编排器、延迟票据 Staggered Happy-Eyeballs、后台无感升迁探活
 * 与离线 `verdor://direct/pair` 直连配对换牌助手（`design/0082`）。
 *
 * @remarks
 * 核心安全与性能不变量：
 * 1. **优先桶合成**：结合全局 `RoutingPolicy` 与单设备 `DeviceRoutePolicy` 计算精确有序桶序列；
 *    本机恒定锁定 `['local_uds']`；
 * 2. **延迟申请 Hub 票据**：当排在 `hub_zk_relay` 之前的直连桶（`lan` / `tailscale`）满足条件且
 *    `directAuthReady === true` 时，绝不在 `T=0ms` 预申请 `Hub.OpenRelaySession` 票据，仅在直连桶超出
 *    交错宽限（`lan` 300ms / `tailscale` 900ms）或全部失败时按需申请；
 * 3. **证书轮换绝不静默覆写指纹**：直连 TLS 遇叶证书 SHA-256 指纹失配时，绝不在直连 TCP 上覆写本地钉扎，
 *    立即标记本地直连凭据陈旧并强制回退至已过 TOFU 校验的 Hub E2EE 重签与重钉扎；
 * 4. **macOS 本地网络权限退让**：`lan` 拨号遇 `EHOSTUNREACH` / `EPERM` 时记录本运行期权限受限标记，
 *    后续自动跳过 `lan` 重试；
 * 5. **后台无感升迁**：响应 `onPowerResume()`、`onNetworkChanged()`、`onDirectEndpointsChangedNotice()`
 *    及 `30s → 60s → 120s` 退避定时器，发现更优链路后通过 {@link CutoverFenceController} 单路代次切流。
 */

import type {
  DeviceActiveLinkKind,
  DeviceRouteCandidateProbeDto,
  DeviceRoutePolicy,
  DeviceRouteProbeResultDto,
  DirectEndpointHintDto,
  DirectEndpointsChangedNotice__Output,
  DirectLinkKind,
  HandshakeResponse__Output,
  IssueDirectCredentialResponse__Output,
  RoutingPolicy,
} from '../../shared/types/connection';
import type { DirectCredentialsStore, StoredDirectCredential } from '../storage/direct-credentials';
import type { CutoverFenceController, CutoverResult } from './cutover-fence';
import {
  DirectMetadataReplayGuard,
  filterSafeDirectEndpoints,
  parseDirectPairUri,
  verifyDirectMetadataSignature,
} from './endpoint-verify';
import type { NodeRpcConnection } from '../rpc/client-pool';

// ==============================
// 导出选路常量与类型契约
// ==============================

/** 物理选路优先桶标识。 */
export type RouteBucketKind =
  | 'local_uds'
  | 'lan'
  | 'tailscale'
  | 'custom_direct'
  | 'ssh_tunnel'
  | 'hub_zk_relay';

/** `lan` 优先桶总拨号预算（毫秒）。 */
export const LAN_BUCKET_BUDGET_MS = 600;

/** `lan` 优先桶交错宽限期（毫秒）：未超过此宽限且未全失败前绝不启动下一桶或申请 Hub 票据。 */
export const LAN_STAGGER_GRACE_MS = 300;

/** `tailscale` 优先桶总拨号预算（毫秒）。 */
export const TAILSCALE_BUCKET_BUDGET_MS = 2_000;

/** `tailscale` 优先桶交错宽限期（毫秒）。 */
export const TAILSCALE_STAGGER_GRACE_MS = 900;

/** 自定义直连 / SSH 桶单次预算（毫秒）。 */
export const CUSTOM_DIRECT_BUCKET_BUDGET_MS = 3_000;

/** 后台自动升迁探活退避阶梯（30s → 60s → 120s）。 */
export const PROMOTE_BACKOFF_SCHEDULE_MS = [30_000, 60_000, 120_000] as const;

/** 计算优先桶序列时的设备能力与运行期约束。 */
export interface ResolveRouteBucketOptions {
  readonly isLocal?: boolean;
  readonly directAuthReady?: boolean;
  readonly hasManualDirectProfile?: boolean;
  readonly hasSshProfile?: boolean;
  readonly hasHubRelay?: boolean;
  readonly localNetworkPermissionDenied?: boolean;
}

/** 单次候选拨号尝试的成功返回结构。 */
export interface DialedCandidateOutcome<TConn = NodeRpcConnection> {
  readonly connection: TConn;
  readonly handshake: HandshakeResponse__Output;
  readonly linkKind: DeviceActiveLinkKind;
  readonly endpointAddress: string;
  readonly latencyMs: number;
}

/** 执行交错 Happy-Eyeballs 多路径拨号的入参。 */
export interface StaggeredRaceParams<TConn = NodeRpcConnection> {
  readonly daemonId: string;
  readonly buckets: readonly RouteBucketKind[];
  readonly endpoints: readonly DirectEndpointHintDto[];
  readonly directCredential?: StoredDirectCredential | null;
  readonly manualDirect?: {
    readonly address: string;
    readonly certSha256: string;
    readonly bearerToken: string;
    readonly serverName?: string;
  } | null;
  /** 拨号单个直连端点并完成 `Handshake`（由调用方负责证书钉扎校验）。 */
  readonly dialDirect: (req: {
    readonly addr: string;
    readonly kind: DirectLinkKind;
    readonly certSha256: string;
    readonly bearerToken: string;
    readonly serverName?: string;
    readonly timeoutMs: number;
    readonly signal: AbortSignal;
  }) => Promise<DialedCandidateOutcome<TConn>>;
  /** 可选拨号 SSH 隧道并完成 `Handshake`。 */
  readonly dialSsh?: (signal: AbortSignal) => Promise<DialedCandidateOutcome<TConn>>;
  /** 延迟拨号 VerdorHub 零知识中继：仅在本回调被调用时才允许请求 `Hub.OpenRelaySession` 票据！ */
  readonly dialHubRelay?: (signal: AbortSignal) => Promise<DialedCandidateOutcome<TConn>>;
  /** 当直连遇叶证书指纹不匹配时回调通知上层标记凭据陈旧（绝不覆盖本地钉扎）。 */
  readonly onDirectCertMismatch?: (daemonId: string, error: Error) => void;
  /** 当 `lan` 拨号遇 macOS `EHOSTUNREACH` / `EPERM` 时回调通知上层跳过本轮 LAN 重试。 */
  readonly onLocalNetworkPermissionDenied?: (daemonId: string, error: Error) => void;
  /** 可选自定义预算/宽限（便于单元测试精确控制节奏）。 */
  readonly timings?: {
    readonly lanBudgetMs?: number;
    readonly lanGraceMs?: number;
    readonly tailscaleBudgetMs?: number;
    readonly tailscaleGraceMs?: number;
    readonly customBudgetMs?: number;
  };
}

/** 多路径竞速最终结果。 */
export interface StaggeredRaceResult<TConn = NodeRpcConnection> {
  readonly winner: DialedCandidateOutcome<TConn>;
  readonly directCertMismatchFallback: boolean;
  readonly localNetworkPermissionDenied: boolean;
  readonly triedBuckets: readonly RouteBucketKind[];
}

/** 离线 `verdor://direct/pair` 换牌助手入参。 */
export interface DialOfflineDirectPairParams {
  readonly rawUri: string;
  readonly clientId: string;
  readonly deviceName: string;
  readonly directCredentials: DirectCredentialsStore;
  /** 使用配对链接钉扎 `fp` 与一次性 `vpair_` 令牌拨号单条候选端点并调用 `IssueDirectCredential`。 */
  readonly exchangeOnEndpoint: (req: {
    readonly addr: string;
    readonly kind: DirectLinkKind;
    readonly certSha256: string;
    readonly pairCode: string;
    readonly clientId: string;
    readonly deviceName: string;
    readonly signal: AbortSignal;
  }) => Promise<IssueDirectCredentialResponse__Output>;
  readonly now?: () => number;
}

/** 离线配对换牌成功结果。 */
export interface DialOfflineDirectPairResult {
  readonly daemonId: string;
  readonly credential: StoredDirectCredential;
  readonly winningEndpoint: DirectEndpointHintDto;
  readonly label?: string;
}

// ==============================
// 导出优先桶策略合成函数
// ==============================

/**
 * `[Main]` 依据全局 `RoutingPolicy` 与单设备 `DeviceRoutePolicy` 合成精确有序的物理链路优先桶序列。
 */
export function resolveRouteBucketOrder(
  globalPolicy: RoutingPolicy,
  devicePolicy: DeviceRoutePolicy,
  opts: ResolveRouteBucketOptions = {},
): RouteBucketKind[] {
  if (opts.isLocal) {
    return ['local_uds'];
  }

  let baseOrder: RouteBucketKind[];
  switch (devicePolicy) {
    case 'relay_only':
      baseOrder = ['hub_zk_relay'];
      break;
    case 'direct_only':
      baseOrder = globalPolicy.lanFirst
        ? ['lan', 'tailscale', 'custom_direct', 'ssh_tunnel']
        : ['tailscale', 'lan', 'custom_direct', 'ssh_tunnel'];
      break;
    case 'lan_tailscale_relay':
      baseOrder = ['lan', 'tailscale', 'custom_direct', 'ssh_tunnel', 'hub_zk_relay'];
      break;
    case 'lan_relay_tailscale':
      baseOrder = ['lan', 'hub_zk_relay', 'tailscale', 'custom_direct', 'ssh_tunnel'];
      break;
    case 'inherit':
    default:
      if (globalPolicy.remoteOrder === 'relay_first') {
        baseOrder = globalPolicy.lanFirst
          ? ['lan', 'hub_zk_relay', 'tailscale', 'custom_direct', 'ssh_tunnel']
          : ['hub_zk_relay', 'tailscale', 'lan', 'custom_direct', 'ssh_tunnel'];
      } else {
        baseOrder = globalPolicy.lanFirst
          ? ['lan', 'tailscale', 'custom_direct', 'ssh_tunnel', 'hub_zk_relay']
          : ['tailscale', 'lan', 'custom_direct', 'ssh_tunnel', 'hub_zk_relay'];
      }
      break;
  }

  return baseOrder.filter((bucket) => {
    if (bucket === 'lan') {
      if (opts.localNetworkPermissionDenied) return false;
      if (opts.directAuthReady === false) return false;
      return true;
    }
    if (bucket === 'tailscale') {
      if (opts.directAuthReady === false) return false;
      return true;
    }
    if (bucket === 'custom_direct') {
      if (opts.directAuthReady === false && !opts.hasManualDirectProfile) return false;
      return true;
    }
    if (bucket === 'ssh_tunnel') {
      return opts.hasSshProfile !== false;
    }
    if (bucket === 'hub_zk_relay') {
      return opts.hasHubRelay !== false;
    }
    return true;
  });
}

// ==============================
// 导出延迟票据 Staggered Happy-Eyeballs 竞速器
// ==============================

/**
 * `[Main]` 判断异常是否为直连 TLS 叶证书 SHA-256 指纹失配（触发安全回退 Hub E2EE）。
 */
export function isTlsCertFingerprintMismatchError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'object' && 'code' in err) {
    const code = String((err as { code?: unknown }).code ?? '');
    if (code === 'TLS_CERT_FINGERPRINT_MISMATCH') {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /fingerprint mismatch/i.test(msg);
}

/**
 * `[Main]` 判断异常是否为 macOS 本地网络权限拒绝或局域网路由不可达（`EHOSTUNREACH` / `EPERM`）。
 */
export function isLocalNetworkPermissionError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'object' && 'code' in err) {
    const code = String((err as { code?: unknown }).code ?? '').toUpperCase();
    if (code === 'EHOSTUNREACH' || code === 'EPERM' || code === 'ENETUNREACH') {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(?:EHOSTUNREACH|EPERM)\b/.test(msg);
}

/**
 * `[Main]` 执行延迟申请 Hub 票据的分层交错 Happy-Eyeballs 多路径竞速拨号。
 */
export async function raceStaggeredRoutes<TConn extends { close(): Promise<void> | void }>(
  params: StaggeredRaceParams<TConn>,
): Promise<StaggeredRaceResult<TConn>> {
  const safeEndpoints = filterSafeDirectEndpoints(params.endpoints);
  const lanBudgetMs = params.timings?.lanBudgetMs ?? LAN_BUCKET_BUDGET_MS;
  const lanGraceMs = params.timings?.lanGraceMs ?? LAN_STAGGER_GRACE_MS;
  const tailscaleBudgetMs = params.timings?.tailscaleBudgetMs ?? TAILSCALE_BUCKET_BUDGET_MS;
  const tailscaleGraceMs = params.timings?.tailscaleGraceMs ?? TAILSCALE_STAGGER_GRACE_MS;
  const customBudgetMs = params.timings?.customBudgetMs ?? CUSTOM_DIRECT_BUCKET_BUDGET_MS;

  const triedBuckets: RouteBucketKind[] = [];
  const errors: string[] = [];
  let directCertMismatchFallback = false;
  let localNetworkPermissionDenied = false;

  const activeControllers = new Set<AbortController>();
  let winnerOutcome: DialedCandidateOutcome<TConn> | null = null;
  let winnerResolve!: (outcome: DialedCandidateOutcome<TConn>) => void;
  const winnerPromise = new Promise<DialedCandidateOutcome<TConn>>((resolve) => {
    winnerResolve = resolve;
  });

  const acceptWinner = (outcome: DialedCandidateOutcome<TConn>): void => {
    if (winnerOutcome) {
      // 其余滞后胜出者立即关闭释放，严禁连接泄漏
      void Promise.resolve(outcome.connection.close()).catch(() => {});
      return;
    }
    winnerOutcome = outcome;
    for (const ctrl of activeControllers) {
      try {
        ctrl.abort();
      } catch {
        // 忽略重复中止异常
      }
    }
    activeControllers.clear();
    winnerResolve(outcome);
  };

  const pendingBuckets: Promise<void>[] = [];

  const launchBucket = (bucket: RouteBucketKind): {
    readonly started: boolean;
    readonly done: Promise<void>;
    readonly graceMs: number;
  } => {
    if (winnerOutcome) {
      return { started: false, done: Promise.resolve(), graceMs: 0 };
    }

    if (bucket === 'lan' || bucket === 'tailscale' || bucket === 'custom_direct') {
      if (directCertMismatchFallback) {
        return { started: false, done: Promise.resolve(), graceMs: 0 };
      }
      if (bucket === 'lan' && localNetworkPermissionDenied) {
        return { started: false, done: Promise.resolve(), graceMs: 0 };
      }

      const kindFilter: DirectLinkKind =
        bucket === 'lan' ? 'lan' : bucket === 'tailscale' ? 'tailscale' : 'custom';
      const bucketCandidates: Array<{
        addr: string;
        kind: DirectLinkKind;
        certSha256: string;
        bearerToken: string;
        serverName?: string;
      }> = [];

      if (params.directCredential?.bearerToken && params.directCredential.certSha256) {
        for (const ep of safeEndpoints) {
          if (ep.kind === kindFilter) {
            bucketCandidates.push({
              addr: ep.addr,
              kind: ep.kind,
              certSha256: params.directCredential.certSha256,
              bearerToken: params.directCredential.bearerToken,
            });
          }
        }
      }
      if (bucket === 'custom_direct' && params.manualDirect) {
        const manualSafe = filterSafeDirectEndpoints([
          { kind: 'custom', addr: params.manualDirect.address },
        ]);
        if (manualSafe.length > 0) {
          bucketCandidates.push({
            addr: manualSafe[0]!.addr,
            kind: 'custom',
            certSha256: params.manualDirect.certSha256,
            bearerToken: params.manualDirect.bearerToken,
            serverName: params.manualDirect.serverName,
          });
        }
      }

      if (bucketCandidates.length === 0) {
        return { started: false, done: Promise.resolve(), graceMs: 0 };
      }

      triedBuckets.push(bucket);
      const budgetMs =
        bucket === 'lan'
          ? lanBudgetMs
          : bucket === 'tailscale'
            ? tailscaleBudgetMs
            : customBudgetMs;
      const graceMs =
        bucket === 'lan' ? lanGraceMs : bucket === 'tailscale' ? tailscaleGraceMs : 0;

      const bucketAbort = new AbortController();
      activeControllers.add(bucketAbort);

      const tasks = bucketCandidates.map(async (cand) => {
        try {
          const outcome = await params.dialDirect({
            addr: cand.addr,
            kind: cand.kind,
            certSha256: cand.certSha256,
            bearerToken: cand.bearerToken,
            serverName: cand.serverName,
            timeoutMs: budgetMs,
            signal: bucketAbort.signal,
          });
          acceptWinner(outcome);
        } catch (err) {
          const errorObj = err instanceof Error ? err : new Error(String(err));
          errors.push(`${bucket}(${cand.addr}): ${errorObj.message}`);

          if (isTlsCertFingerprintMismatchError(err)) {
            directCertMismatchFallback = true;
            params.onDirectCertMismatch?.(params.daemonId, errorObj);
            // 立即中止当前桶内所有基于陈旧指纹的并发直连尝试
            bucketAbort.abort();
          } else if (bucket === 'lan' && isLocalNetworkPermissionError(err)) {
            localNetworkPermissionDenied = true;
            params.onLocalNetworkPermissionDenied?.(params.daemonId, errorObj);
          }
        }
      });

      const done = Promise.allSettled(tasks).then(() => {
        activeControllers.delete(bucketAbort);
      });
      pendingBuckets.push(done);
      return { started: true, done, graceMs };
    }

    if (bucket === 'ssh_tunnel' && params.dialSsh) {
      triedBuckets.push(bucket);
      const ctrl = new AbortController();
      activeControllers.add(ctrl);
      const done = params
        .dialSsh(ctrl.signal)
        .then((outcome) => acceptWinner(outcome))
        .catch((err) => {
          errors.push(`ssh_tunnel: ${err instanceof Error ? err.message : String(err)}`);
        })
        .finally(() => {
          activeControllers.delete(ctrl);
        });
      pendingBuckets.push(done);
      return { started: true, done, graceMs: 0 };
    }

    if (bucket === 'hub_zk_relay' && params.dialHubRelay) {
      triedBuckets.push(bucket);
      const ctrl = new AbortController();
      activeControllers.add(ctrl);
      const done = params
        .dialHubRelay(ctrl.signal)
        .then((outcome) => acceptWinner(outcome))
        .catch((err) => {
          errors.push(`hub_zk_relay: ${err instanceof Error ? err.message : String(err)}`);
        })
        .finally(() => {
          activeControllers.delete(ctrl);
        });
      pendingBuckets.push(done);
      return { started: true, done, graceMs: 0 };
    }

    return { started: false, done: Promise.resolve(), graceMs: 0 };
  };

  for (const bucket of params.buckets) {
    if (winnerOutcome) {
      break;
    }
    const launched = launchBucket(bucket);
    if (!launched.started) {
      continue;
    }
    if (launched.graceMs > 0) {
      // 在交错宽限期内等待当前优先桶胜出或全部快速失败，绝不提前触发低优桶/申请 Hub 票据
      await raceWithGrace(winnerPromise, launched.done, launched.graceMs);
    } else {
      await Promise.race([winnerPromise, launched.done]);
    }
  }

  if (!winnerOutcome && pendingBuckets.length > 0) {
    await Promise.race([winnerPromise, Promise.allSettled(pendingBuckets)]);
  }

  if (!winnerOutcome) {
    throw new Error(
      errors.length > 0
        ? `所有候选连接路径均失败：${errors.join('；')}`
        : '当前设备没有可用的候选连接路径',
    );
  }

  return {
    winner: winnerOutcome,
    directCertMismatchFallback,
    localNetworkPermissionDenied,
    triedBuckets,
  };
}

// ==============================
// 导出离线 `verdor://direct/pair` 换牌助手
// ==============================

/**
 * `[Main]` 消费离线 `verdor://direct/pair` 链接：执行 SSRF 过滤 + 多网卡 Happy-Eyeballs 竞速，
 * 使用钉扎 `fp` 与 `Authorization: Bearer vpair_...` 调用 `IssueDirectCredential` 换发长期 `vdir_` 并加密落盘。
 */
export async function dialOfflineDirectPair(
  params: DialOfflineDirectPairParams,
): Promise<DialOfflineDirectPairResult> {
  const parsed = parseDirectPairUri(params.rawUri);
  const nowFn = params.now ?? (() => Date.now());
  const abortController = new AbortController();

  const errors: string[] = [];

  const resolvedWinner = await new Promise<{
    endpoint: DirectEndpointHintDto;
    response: IssueDirectCredentialResponse__Output;
  }>((resolve, reject) => {
    let settled = false;
    let remaining = parsed.endpoints.length;

    for (const endpoint of parsed.endpoints) {
      void params
        .exchangeOnEndpoint({
          addr: endpoint.addr,
          kind: endpoint.kind,
          certSha256: parsed.certSha256,
          pairCode: parsed.pairCode,
          clientId: params.clientId,
          deviceName: params.deviceName,
          signal: abortController.signal,
        })
        .then((response) => {
          if (settled) return;
          settled = true;
          abortController.abort();
          resolve({ endpoint, response });
        })
        .catch((err) => {
          errors.push(`${endpoint.addr}: ${err instanceof Error ? err.message : String(err)}`);
          remaining -= 1;
          if (remaining === 0 && !settled) {
            settled = true;
            reject(new Error(`离线直连配对失败：${errors.join('；')}`));
          }
        });
    }
  });

  const { endpoint: winningEndpoint, response } = resolvedWinner;
  const returnedEndpoints = filterSafeDirectEndpoints([
    ...(response.directEndpoints ?? []).map((ep) => ({
      kind: (ep.kind === 'lan' || ep.kind === 'tailscale' || ep.kind === 'custom'
        ? ep.kind
        : winningEndpoint.kind) as DirectLinkKind,
      addr: ep.addr,
    })),
    winningEndpoint,
    ...parsed.endpoints,
  ]);

  const spkiBuf = response.certSpkiDer
    ? Buffer.isBuffer(response.certSpkiDer)
      ? response.certSpkiDer
      : Buffer.from(response.certSpkiDer)
    : Buffer.alloc(0);

  const credential: StoredDirectCredential = {
    daemonId: parsed.daemonId,
    credentialId: response.credentialId,
    bearerToken: response.bearerToken,
    tokenPrefix: response.tokenPrefix || response.bearerToken.slice(0, 12),
    certSha256: (response.certSha256 || parsed.certSha256).toLowerCase(),
    certSpkiDerB64: spkiBuf.length > 0 ? spkiBuf.toString('base64') : '',
    cachedEndpoints: returnedEndpoints,
    expiresUnixMs: Number(response.expiresUnixMs || 0) || 0,
    updatedUnixMs: nowFn(),
  };

  params.directCredentials.set(parsed.daemonId, credential);

  return {
    daemonId: parsed.daemonId,
    credential,
    winningEndpoint,
    ...(parsed.label ? { label: parsed.label } : {}),
  };
}

// ==============================
// 导出后台无感升迁编排器类
// ==============================

/** 单个活跃设备的选路与升迁探活上下文描述。 */
export interface ManagedRouteContext {
  readonly deviceId: string;
  readonly daemonId: string;
  readonly isLocal: boolean;
  readonly activeLinkKind: DeviceActiveLinkKind;
  readonly endpointAddress: string;
  readonly deviceRoutePolicy: DeviceRoutePolicy;
  readonly directEndpoints: readonly DirectEndpointHintDto[];
  readonly directCertSha256?: string;
  readonly directMetaTsMs?: number;
  readonly directMetaSigB64?: string;
  readonly hasHubRelay: boolean;
  readonly hasSshProfile: boolean;
}

/** {@link RouteOrchestrator} 外部协作依赖。 */
export interface RouteOrchestratorDeps {
  readonly getGlobalRoutingPolicy: () => RoutingPolicy;
  readonly directCredentials: DirectCredentialsStore;
  readonly cutoverFence: CutoverFenceController;
  readonly listActiveRouteContexts: () => ManagedRouteContext[];
  readonly getRouteContext: (deviceId: string) => ManagedRouteContext | null;
  /** 创建指向指定直连端点的未注册候选连接（供切流预热或手动探活使用）。 */
  readonly dialDirectConnection: (req: {
    readonly nodeId: string;
    readonly addr: string;
    readonly kind: DirectLinkKind;
    readonly certSha256: string;
    readonly bearerToken: string;
    readonly timeoutMs?: number;
  }) => Promise<NodeRpcConnection>;
  readonly onRoutePromoted?: (info: {
    readonly deviceId: string;
    readonly targetLinkKind: DeviceActiveLinkKind;
    readonly endpointAddress: string;
    readonly latencyMs: number;
    readonly reason: string;
    readonly handshake: HandshakeResponse__Output;
  }) => void;
  readonly onDirectCredentialStale?: (daemonId: string, reason: string) => void;
  readonly onLocalNetworkPermissionDenied?: (daemonId: string) => void;
  readonly now?: () => number;
  readonly backoffScheduleMs?: readonly number[];
}

/**
 * `[Main]` 管理全局/单机多路径选路、Hub 元数据 P-256 验签缓存、后台退避探活与无损升迁编排器。
 */
export class RouteOrchestrator {
  private readonly deps: RouteOrchestratorDeps;
  private readonly replayGuard = new DirectMetadataReplayGuard();
  private readonly backoffScheduleMs: readonly number[];
  private readonly now: () => number;
  private readonly promotionTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly promotionAttempts = new Map<string, number>();
  private readonly probingDevices = new Set<string>();
  private localNetworkPermissionDenied = false;

  constructor(deps: RouteOrchestratorDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
    this.backoffScheduleMs = deps.backoffScheduleMs ?? PROMOTE_BACKOFF_SCHEDULE_MS;
  }

  /** 返回本次桌面运行期是否检测到 macOS 本地网络权限受限。 */
  public isLocalNetworkPermissionDenied(): boolean {
    return this.localNetworkPermissionDenied;
  }

  /** 标记本运行期 macOS 本地网络权限受限（跳过后续 `lan` 重试）。 */
  public markLocalNetworkPermissionDenied(daemonId?: string): void {
    this.localNetworkPermissionDenied = true;
    if (daemonId) {
      this.deps.onLocalNetworkPermissionDenied?.(daemonId);
    }
  }

  /**
   * 校验来自 Hub 目录的候选直连端点签名：
   * 若本地已钉扎 ECDSA P-256 SPKI 公钥且 Hub 下发了 `directMetaSigB64`，验签通过后返回 SSRF 过滤后的安全端点；
   * 验签失败或时间戳超窗/重放时安全拒绝 Hub 端点并回退本地加密缓存。
   */
  public resolveVerifiedDirectEndpoints(params: {
    readonly daemonId: string;
    readonly hubEndpoints?: readonly DirectEndpointHintDto[];
    readonly hubCertSha256?: string;
    readonly hubMetaTsMs?: number;
    readonly hubMetaSigB64?: string;
    readonly extraEndpoints?: readonly DirectEndpointHintDto[];
  }): {
    readonly endpoints: DirectEndpointHintDto[];
    readonly hubMetaVerified: boolean;
    readonly certRotationDetected: boolean;
  } {
    const cred = this.deps.directCredentials.get(params.daemonId);
    const cached = cred?.cachedEndpoints ?? [];
    let hubVerifiedEndpoints: DirectEndpointHintDto[] = [];
    let hubMetaVerified = false;
    let certRotationDetected = false;

    const rawHubEndpoints = params.hubEndpoints ?? [];
    if (
      cred &&
      cred.certSpkiDerB64 &&
      rawHubEndpoints.length > 0 &&
      params.hubCertSha256 &&
      params.hubMetaTsMs &&
      params.hubMetaSigB64
    ) {
      const check = verifyDirectMetadataSignature({
        daemonId: params.daemonId,
        tsMs: params.hubMetaTsMs,
        certSha256: params.hubCertSha256,
        endpoints: rawHubEndpoints,
        signature: params.hubMetaSigB64,
        spkiDer: cred.certSpkiDerB64,
        nowMs: this.now(),
        lastAcceptedTsMs: this.replayGuard.getLastAcceptedTsMs(params.daemonId),
      });
      if (check.ok) {
        hubMetaVerified = true;
        this.replayGuard.recordAcceptedTsMs(params.daemonId, params.hubMetaTsMs);
        hubVerifiedEndpoints = filterSafeDirectEndpoints(rawHubEndpoints);
        if (
          params.hubCertSha256.trim().toLowerCase() !== cred.certSha256.trim().toLowerCase()
        ) {
          certRotationDetected = true;
        } else if (hubVerifiedEndpoints.length > 0) {
          this.deps.directCredentials.updateCachedEndpoints(
            params.daemonId,
            hubVerifiedEndpoints,
            this.now(),
          );
        }
      }
    }

    const merged = filterSafeDirectEndpoints([
      ...hubVerifiedEndpoints,
      ...(params.extraEndpoints ?? []),
      ...cached,
    ]);

    return {
      endpoints: merged,
      hubMetaVerified,
      certRotationDetected,
    };
  }

  /**
   * 计算给定设备在当前全局策略下的有效优先桶列表。
   */
  public getEffectiveBucketOrder(ctx: ManagedRouteContext): RouteBucketKind[] {
    const policy = this.deps.getGlobalRoutingPolicy();
    const cred = this.deps.directCredentials.get(ctx.daemonId);
    const directAuthReady = Boolean(
      cred &&
        cred.bearerToken &&
        (cred.expiresUnixMs === 0 || cred.expiresUnixMs > this.now()),
    );
    return resolveRouteBucketOrder(policy, ctx.deviceRoutePolicy, {
      isLocal: ctx.isLocal,
      directAuthReady,
      hasSshProfile: ctx.hasSshProfile,
      hasHubRelay: ctx.hasHubRelay,
      localNetworkPermissionDenied: this.localNetworkPermissionDenied,
    });
  }

  /** 为指定已连接设备安排（或重置）后台自动升迁退避探活定时器。 */
  public scheduleBackgroundPromotion(deviceId: string, immediate = false): void {
    this.cancelBackgroundPromotion(deviceId);
    const policy = this.deps.getGlobalRoutingPolicy();
    if (!policy.autoPromote) {
      return;
    }
    const ctx = this.deps.getRouteContext(deviceId);
    if (!ctx || ctx.isLocal) {
      return;
    }
    if (this.getHigherPriorityDirectBuckets(ctx).length === 0) {
      this.promotionAttempts.delete(deviceId);
      return;
    }

    const attempt = immediate ? 0 : this.promotionAttempts.get(deviceId) ?? 0;
    const delay = immediate
      ? 50
      : this.backoffScheduleMs[Math.min(attempt, this.backoffScheduleMs.length - 1)] ?? 120_000;

    const timer = setTimeout(() => {
      this.promotionTimers.delete(deviceId);
      void this.probeDeviceRoutes(deviceId, { force: false, reason: 'auto_promote' })
        .then((res) => {
          if (res.promoted) {
            this.promotionAttempts.delete(deviceId);
          } else {
            this.promotionAttempts.set(deviceId, attempt + 1);
            this.scheduleBackgroundPromotion(deviceId, false);
          }
        })
        .catch(() => {
          this.promotionAttempts.set(deviceId, attempt + 1);
          this.scheduleBackgroundPromotion(deviceId, false);
        });
    }, delay);
    timer.unref?.();
    this.promotionTimers.set(deviceId, timer);
  }

  /** 取消指定设备的后台自动升迁探活定时器。 */
  public cancelBackgroundPromotion(deviceId: string): void {
    const timer = this.promotionTimers.get(deviceId);
    if (timer) {
      clearTimeout(timer);
      this.promotionTimers.delete(deviceId);
    }
  }

  /** 系统从休眠唤醒事件触发：重置退避并立即为所有非最优链路设备执行升迁探活。 */
  public onPowerResume(): void {
    this.triggerImmediatePromotionForAll('power_resume');
  }

  /** 宿主机网络接口变更事件触发：重置退避并立即探活。 */
  public onNetworkChanged(): void {
    this.triggerImmediatePromotionForAll('network_changed');
  }

  /**
   * 收到经已认证通道（如 Hub E2EE）下发的 `NoticeFrame.directEndpointsChanged` 实时通知：
   * 更新安全过滤后的端点缓存；若发现证书指纹变更则标记需重新授信；若开启自动升迁则立即探活切链。
   */
  public onDirectEndpointsChangedNotice(
    nodeId: string,
    notice: DirectEndpointsChangedNotice__Output,
  ): void {
    const rawEndpoints: DirectEndpointHintDto[] = (notice.directEndpoints ?? []).map((ep) => ({
      kind: (ep.kind === 'lan' || ep.kind === 'tailscale' || ep.kind === 'custom'
        ? ep.kind
        : 'custom') as DirectLinkKind,
      addr: ep.addr,
    }));
    const safeEndpoints = filterSafeDirectEndpoints(rawEndpoints);
    const cred = this.deps.directCredentials.get(nodeId);
    const noticeCert = (notice.certSha256 ?? '').trim().toLowerCase();

    if (cred) {
      if (noticeCert && noticeCert !== cred.certSha256.trim().toLowerCase()) {
        this.deps.onDirectCredentialStale?.(nodeId, 'direct_cert_rotated_notice');
      } else if (safeEndpoints.length > 0) {
        this.deps.directCredentials.updateCachedEndpoints(nodeId, safeEndpoints, this.now());
      }
    }

    if (this.deps.getGlobalRoutingPolicy().autoPromote) {
      this.promotionAttempts.delete(nodeId);
      this.scheduleBackgroundPromotion(nodeId, true);
    }
  }

  /**
   * 对指定设备执行一次多路径探活，并在存在更优可用链路时调用 {@link CutoverFenceController} 执行无损切流。
   */
  public async probeDeviceRoutes(
    deviceId: string,
    opts?: { readonly force?: boolean; readonly reason?: string },
  ): Promise<DeviceRouteProbeResultDto> {
    const ctx = this.deps.getRouteContext(deviceId);
    if (!ctx) {
      return {
        deviceId,
        promoted: false,
        activeLinkKind: 'disconnected',
        endpointAddress: '',
        latencyMs: null,
        candidates: [],
      };
    }

    if (ctx.isLocal) {
      return {
        deviceId,
        promoted: false,
        activeLinkKind: ctx.activeLinkKind,
        endpointAddress: ctx.endpointAddress,
        latencyMs: null,
        candidates: [],
      };
    }

    if (this.probingDevices.has(deviceId)) {
      return {
        deviceId,
        promoted: false,
        activeLinkKind: ctx.activeLinkKind,
        endpointAddress: ctx.endpointAddress,
        latencyMs: null,
        candidates: [],
      };
    }

    this.probingDevices.add(deviceId);
    try {
      const cred = this.deps.directCredentials.get(ctx.daemonId);
      if (!cred || !cred.bearerToken || (cred.expiresUnixMs > 0 && cred.expiresUnixMs <= this.now())) {
        return {
          deviceId,
          promoted: false,
          activeLinkKind: ctx.activeLinkKind,
          endpointAddress: ctx.endpointAddress,
          latencyMs: null,
          candidates: [],
        };
      }

      const higherBuckets = this.getHigherPriorityDirectBuckets(ctx);
      if (higherBuckets.length === 0) {
        return {
          deviceId,
          promoted: false,
          activeLinkKind: ctx.activeLinkKind,
          endpointAddress: ctx.endpointAddress,
          latencyMs: null,
          candidates: [],
        };
      }

      const verified = this.resolveVerifiedDirectEndpoints({
        daemonId: ctx.daemonId,
        hubEndpoints: ctx.directEndpoints,
        hubCertSha256: ctx.directCertSha256,
        hubMetaTsMs: ctx.directMetaTsMs,
        hubMetaSigB64: ctx.directMetaSigB64,
        extraEndpoints: ctx.directEndpoints,
      });
      if (verified.certRotationDetected) {
        this.deps.onDirectCredentialStale?.(ctx.daemonId, 'hub_metadata_cert_rotated');
        return {
          deviceId,
          promoted: false,
          activeLinkKind: ctx.activeLinkKind,
          endpointAddress: ctx.endpointAddress,
          latencyMs: null,
          candidates: [],
        };
      }

      const candidates: DeviceRouteCandidateProbeDto[] = [];
      let promoted = false;
      let finalLinkKind = ctx.activeLinkKind;
      let finalEndpoint = ctx.endpointAddress;
      let finalLatencyMs: number | null = null;

      for (const bucket of higherBuckets) {
        const targetKind: DirectLinkKind =
          bucket === 'lan' ? 'lan' : bucket === 'tailscale' ? 'tailscale' : 'custom';
        const bucketEps = verified.endpoints.filter((ep) => ep.kind === targetKind);
        if (bucketEps.length === 0) continue;

        for (const ep of bucketEps) {
          const timeoutMs =
            bucket === 'lan'
              ? LAN_BUCKET_BUDGET_MS
              : bucket === 'tailscale'
                ? TAILSCALE_BUCKET_BUDGET_MS
                : CUSTOM_DIRECT_BUCKET_BUDGET_MS;

          const activeLinkKind: DeviceActiveLinkKind =
            bucket === 'lan'
              ? 'lan'
              : bucket === 'tailscale'
                ? 'tailscale'
                : 'custom_direct';
          const cutoverRes: CutoverResult = await this.deps.cutoverFence.executeCutover({
            nodeId: deviceId,
            expectedDaemonId: ctx.daemonId,
            targetLinkKind: activeLinkKind,
            force: Boolean(opts?.force),
            reason: opts?.reason ?? 'route_probe',
            dialCandidate: () =>
              this.deps.dialDirectConnection({
                nodeId: deviceId,
                addr: ep.addr,
                kind: targetKind,
                certSha256: cred.certSha256,
                bearerToken: cred.bearerToken,
                timeoutMs,
              }),
          });

          if (cutoverRes.ok) {
            candidates.push({
              kind: targetKind,
              addr: ep.addr,
              reachable: true,
              latencyMs: cutoverRes.latencyMs,
            });
            promoted = true;
            finalLinkKind = cutoverRes.targetLinkKind;
            finalEndpoint = cutoverRes.endpointAddress;
            finalLatencyMs = cutoverRes.latencyMs;
            this.deps.onRoutePromoted?.({
              deviceId,
              targetLinkKind: cutoverRes.targetLinkKind,
              endpointAddress: cutoverRes.endpointAddress,
              latencyMs: cutoverRes.latencyMs,
              reason: opts?.reason ?? 'route_probe',
              handshake: cutoverRes.handshake,
            });
            break;
          }

          if (cutoverRes.reason === 'prewarm_failed' && cutoverRes.error) {
            if (isTlsCertFingerprintMismatchError(cutoverRes.error)) {
              this.deps.onDirectCredentialStale?.(ctx.daemonId, 'direct_tls_cert_mismatch');
            } else if (bucket === 'lan' && isLocalNetworkPermissionError(cutoverRes.error)) {
              this.markLocalNetworkPermissionDenied(ctx.daemonId);
            }
          }

          candidates.push({
            kind: targetKind,
            addr: ep.addr,
            reachable: false,
            latencyMs: null,
            error: cutoverRes.error ?? cutoverRes.reason,
          });

          if (cutoverRes.reason === 'cooldown_active' || cutoverRes.reason === 'browser_command_in_flight') {
            break;
          }
        }

        if (promoted) {
          break;
        }
      }

      return {
        deviceId,
        promoted,
        activeLinkKind: finalLinkKind,
        endpointAddress: finalEndpoint,
        latencyMs: finalLatencyMs,
        candidates,
      };
    } finally {
      this.probingDevices.delete(deviceId);
    }
  }

  /** 停止全部后台升迁探活定时器并清空内部状态。 */
  public dispose(): void {
    for (const timer of this.promotionTimers.values()) {
      clearTimeout(timer);
    }
    this.promotionTimers.clear();
    this.promotionAttempts.clear();
    this.probingDevices.clear();
  }

  // ==============================
  // 私有桶优先级比较与批量触发辅助
  // ==============================

  private getHigherPriorityDirectBuckets(ctx: ManagedRouteContext): RouteBucketKind[] {
    const order = this.getEffectiveBucketOrder(ctx);
    const currentBucket = mapActiveLinkToBucket(ctx.activeLinkKind);
    const currentIdx = currentBucket ? order.indexOf(currentBucket) : order.length;
    const upper = currentIdx >= 0 ? order.slice(0, currentIdx) : order;
    return upper.filter(
      (b): b is 'lan' | 'tailscale' | 'custom_direct' =>
        b === 'lan' || b === 'tailscale' || b === 'custom_direct',
    );
  }

  private triggerImmediatePromotionForAll(reason: string): void {
    if (!this.deps.getGlobalRoutingPolicy().autoPromote) {
      return;
    }
    for (const ctx of this.deps.listActiveRouteContexts()) {
      if (ctx.isLocal) continue;
      if (this.getHigherPriorityDirectBuckets(ctx).length === 0) continue;
      this.promotionAttempts.delete(ctx.deviceId);
      void this.probeDeviceRoutes(ctx.deviceId, { force: false, reason }).catch(() => {});
    }
  }
}

function mapActiveLinkToBucket(linkKind: DeviceActiveLinkKind): RouteBucketKind | null {
  switch (linkKind) {
    case 'local_uds':
      return 'local_uds';
    case 'lan':
      return 'lan';
    case 'tailscale':
      return 'tailscale';
    case 'custom_direct':
      return 'custom_direct';
    case 'ssh_tunnel':
      return 'ssh_tunnel';
    case 'hub_zk_relay':
      return 'hub_zk_relay';
    default:
      return null;
  }
}

async function raceWithGrace(
  winnerPromise: Promise<unknown>,
  bucketDone: Promise<void>,
  graceMs: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const gracePromise = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, graceMs);
    timer.unref?.();
  });
  try {
    await Promise.race([winnerPromise, bucketDone, gracePromise]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}
