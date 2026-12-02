import type { HandshakeResponse__Output } from '../gen/zephyr/core/v1/HandshakeResponse';
import type { HarnessCapabilities__Output } from '../gen/zephyr/core/v1/HarnessCapabilities';
import type { HarnessInfo__Output } from '../gen/zephyr/core/v1/HarnessInfo';
import type { HarnessKind } from '../gen/zephyr/core/v1/HarnessKind';
import type { NoticeFrame__Output } from '../gen/zephyr/core/v1/NoticeFrame';

export type {
  HandshakeResponse__Output,
  HarnessCapabilities__Output,
  HarnessInfo__Output,
  HarnessKind,
  NoticeFrame__Output,
};

/**
 * Three official ZephyrDesktop operating modes (spec/0002 & design/0003).
 */
export type ConnectionMode = 'persistent' | 'ephemeral' | 'remote';

export type RemoteTransportKind =
  | 'direct_tcp'
  | 'ssh_tunnel'
  | 'connect_https'
  | 'hub_zk_relay';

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

export interface ConnectHttpsRemoteConfig {
  transport: 'connect_https';
  /** HTTPS Connect endpoint URL, e.g. `https://daemon.example.com:7443`. */
  baseUrl: string;
  /** Bearer token configured in remote daemon's auth.json (direct.bearer_token). */
  bearerToken: string;
}

export interface HubZkRelayRemoteConfig {
  transport: 'hub_zk_relay';
  /** ZephyrHub WSS endpoint URL, e.g. `wss://hub.example.com`. */
  hubUrl: string;
  /** Target node identifier from Hub node directory. */
  nodeId: string;
  /** Optional relay ticket / session token. */
  relayToken?: string;
  /** Expected daemon static Noise NK public key (hex / base64). */
  daemonStaticPubKey?: string;
}

export interface RemoteConnectionConfig {
  mode: 'remote';
  profileId?: string;
  profileName?: string;
  remote:
    | DirectTcpRemoteConfig
    | SshTunnelRemoteConfig
    | ConnectHttpsRemoteConfig
    | HubZkRelayRemoteConfig;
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
