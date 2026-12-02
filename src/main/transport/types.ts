import type * as grpc from '@grpc/grpc-js';
import type {
  DirectTcpRemoteConfig,
  HubZkRelayRemoteConfig,
  SshTunnelRemoteConfig,
} from '../../shared/types';

export type TransportTarget =
  | { kind: 'uds'; socketPath: string }
  | { kind: 'direct_tcp'; config: DirectTcpRemoteConfig }
  | { kind: 'ssh_tunnel'; config: SshTunnelRemoteConfig }
  | { kind: 'hub_zk_relay'; config: HubZkRelayRemoteConfig };

export interface TlsPinningParams {
  address: string;
  certSha256: string;
  serverName?: string;
  timeoutMs?: number;
}

export interface TlsPinningResult {
  pinnedRootCerts: Buffer;
  expectedHex: string;
  sslTargetName: string;
}

export interface DialedTransport {
  dialTarget: string;
  credentials: grpc.ChannelCredentials;
  channelOptions: grpc.ChannelOptions;
  endpointAddress: string;
  transportLabel: string;
  cleanup?: () => Promise<void> | void;
}

/**
 * Default HTTP/2 keepalive policy aligned with design/0001 (25s application heartbeat +
 * 20s transport keepalive so frps / home NAT gateways don't drop idle streams).
 */
export const DEFAULT_GRPC_CHANNEL_OPTIONS: grpc.ChannelOptions = {
  'grpc.keepalive_time_ms': 20_000,
  'grpc.keepalive_timeout_ms': 10_000,
  'grpc.keepalive_permit_without_calls': 1,
};

export function createBaseChannelOptions(
  overrides: grpc.ChannelOptions = {},
): grpc.ChannelOptions {
  return {
    ...DEFAULT_GRPC_CHANNEL_OPTIONS,
    ...overrides,
  };
}
