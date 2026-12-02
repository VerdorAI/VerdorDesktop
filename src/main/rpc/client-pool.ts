import * as grpc from '@grpc/grpc-js';
import type { PluginServiceClient } from '../../shared/gen/zephyr/core/v1/PluginService';
import {
  ZEPHYR_METADATA_KEYS,
  type BackgroundServiceClient,
  type ConfigServiceClient,
  type NodeServiceClient,
  type NoticeServiceClient,
  type SessionServiceClient,
  type WorkspaceServiceClient,
} from '../../shared/proto-types';
import { resolveProtoRootDir } from '../daemon/locator';
import { dialDirectTlsTransport } from '../transport/direct-tls';
import { dialHubE2eeTransport } from '../transport/hub-e2ee';
import { dialSshTunnelTransport } from '../transport/ssh-tunnel';
import type { DialedTransport, TransportTarget } from '../transport/types';
import { dialUdsTransport } from '../transport/uds';
import { loadZephyrCorePackage, type ZephyrCoreGrpcPackage } from './proto-loader';

export const DEFAULT_NODE_ID = 'default';
export const DEFAULT_RPC_TIMEOUT_MS = 15_000;
export const HANDSHAKE_TIMEOUT_MS = 5_000;

export function formatGrpcError(err: grpc.ServiceError | Error): Error {
  if ('code' in err && typeof err.code === 'number') {
    const details = err.details || err.message;
    const wrapped = new Error(`[gRPC ${grpc.status[err.code] ?? err.code}] ${details}`);
    (wrapped as Error & { grpcCode?: number }).grpcCode = err.code;
    return wrapped;
  }
  return err;
}

export interface NodeRpcConnection {
  readonly nodeId: string;
  readonly dialed: DialedTransport;
  readonly node: NodeServiceClient;
  readonly notice: NoticeServiceClient;
  readonly session: SessionServiceClient;
  readonly background: BackgroundServiceClient;
  readonly workspace: WorkspaceServiceClient;
  readonly config: ConfigServiceClient;
  readonly plugin: PluginServiceClient;
  buildMetadata(): grpc.Metadata;
  buildCallOptions(timeoutMs?: number): grpc.CallOptions;
  close(): Promise<void>;
}

export interface GrpcClientPoolOptions {
  clientId: string;
  clientVersion?: string;
  protoRootDir?: string;
}

async function dialTransport(target: TransportTarget): Promise<DialedTransport> {
  switch (target.kind) {
    case 'uds':
      return dialUdsTransport(target.socketPath);
    case 'direct_tcp':
      return dialDirectTlsTransport(target.config);
    case 'ssh_tunnel':
      return dialSshTunnelTransport(target.config);
    case 'hub_zk_relay':
      return dialHubE2eeTransport(target.config);
  }
}

/**
 * Multi-node gRPC channel & client stub pool indexed by `nodeId` (default `'default'`).
 * Handles serialized connection replacement per node and clean teardown of gRPC channels
 * plus transport-level resources (e.g. managed SSH tunnels).
 */
export class GrpcClientPool {
  private readonly clientId: string;
  private readonly clientVersion: string;
  private readonly pkg: ZephyrCoreGrpcPackage;
  private readonly connections = new Map<string, NodeRpcConnection>();
  private readonly pendingOps = new Map<string, Promise<unknown>>();
  private activeNodeId: string = DEFAULT_NODE_ID;

  constructor(options: GrpcClientPoolOptions) {
    this.clientId = options.clientId;
    this.clientVersion = options.clientVersion ?? '0.1.0';
    const protoRoot = resolveProtoRootDir(options.protoRootDir);
    this.pkg = loadZephyrCorePackage(protoRoot);
  }

  public getClientId(): string {
    return this.clientId;
  }

  public getClientVersion(): string {
    return this.clientVersion;
  }

  public getActiveNodeId(): string {
    return this.activeNodeId;
  }

  public setActiveNodeId(nodeId: string): void {
    this.activeNodeId = nodeId || DEFAULT_NODE_ID;
  }

  public listNodeIds(): string[] {
    return Array.from(this.connections.keys());
  }

  public has(nodeId = this.activeNodeId): boolean {
    return this.connections.has(nodeId);
  }

  public get(nodeId = this.activeNodeId): NodeRpcConnection | null {
    return this.connections.get(nodeId) ?? null;
  }

  public require(serviceName: string, nodeId = this.activeNodeId): NodeRpcConnection {
    const conn = this.connections.get(nodeId);
    if (!conn) {
      throw new Error(`Not connected to ZephyrDaemon (${serviceName} unavailable, node=${nodeId})`);
    }
    return conn;
  }

  public getPluginClient(nodeId = this.activeNodeId): PluginServiceClient {
    return this.require('PluginService', nodeId).plugin;
  }

  private runSerialized<T>(nodeId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.pendingOps.get(nodeId) ?? Promise.resolve();
    const next = prev.then(task, task);
    this.pendingOps.set(
      nodeId,
      next.finally(() => {
        if (this.pendingOps.get(nodeId) === next) {
          this.pendingOps.delete(nodeId);
        }
      }),
    );
    return next;
  }

  /**
   * Dials the target transport and registers a complete `zephyr.core.v1` client bundle
   * under `nodeId`, cleanly closing any prior connection for that `nodeId`.
   */
  public connect(
    target: TransportTarget,
    nodeId = DEFAULT_NODE_ID,
  ): Promise<NodeRpcConnection> {
    return this.runSerialized(nodeId, async () => {
      await this.closeNodeInternal(nodeId);

      const dialed = await dialTransport(target);
      try {
        const v1 = this.pkg.zephyr.core.v1;
        const { dialTarget, credentials, channelOptions } = dialed;

        const node = new v1.NodeService(dialTarget, credentials, channelOptions);
        const notice = new v1.NoticeService(dialTarget, credentials, channelOptions);
        const session = new v1.SessionService(dialTarget, credentials, channelOptions);
        const background = new v1.BackgroundService(dialTarget, credentials, channelOptions);
        const workspace = new v1.WorkspaceService(dialTarget, credentials, channelOptions);
        const config = new v1.ConfigService(dialTarget, credentials, channelOptions);
        const plugin = new v1.PluginService(dialTarget, credentials, channelOptions);

        let closed = false;
        const connection: NodeRpcConnection = {
          nodeId,
          dialed,
          node,
          notice,
          session,
          background,
          workspace,
          config,
          plugin,
          buildMetadata: () => {
            const md = new grpc.Metadata();
            md.set(ZEPHYR_METADATA_KEYS.clientKind, 'desktop');
            md.set(ZEPHYR_METADATA_KEYS.clientId, this.clientId);
            return md;
          },
          buildCallOptions: (timeoutMs = DEFAULT_RPC_TIMEOUT_MS) => ({
            deadline: new Date(Date.now() + timeoutMs),
          }),
          close: async () => {
            if (closed) {
              return;
            }
            closed = true;
            for (const client of [node, notice, session, background, workspace, config, plugin]) {
              try {
                client.close();
              } catch {
                // ignore channel close errors
              }
            }
            if (dialed.cleanup) {
              await dialed.cleanup();
            }
          },
        };

        this.connections.set(nodeId, connection);
        this.activeNodeId = nodeId;
        return connection;
      } catch (err) {
        if (dialed.cleanup) {
          try {
            await dialed.cleanup();
          } catch {
            // ignore cleanup errors on failed connect
          }
        }
        throw err;
      }
    });
  }

  public disconnect(nodeId = this.activeNodeId): Promise<void> {
    return this.runSerialized(nodeId, () => this.closeNodeInternal(nodeId));
  }

  public async disconnectAll(): Promise<void> {
    const ids = Array.from(new Set([...this.connections.keys(), ...this.pendingOps.keys()]));
    await Promise.all(ids.map((id) => this.disconnect(id)));
  }

  private async closeNodeInternal(nodeId: string): Promise<void> {
    const existing = this.connections.get(nodeId);
    if (!existing) {
      return;
    }
    this.connections.delete(nodeId);
    await existing.close();
  }
}
