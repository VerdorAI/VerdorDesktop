/**
 * `[Shared]` 守护进程连接模式、传输通道配置、运行态状态机与本机探活模型。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型定义与 Proto 线缆类型重导出，可安全运行于
 * `main`、`preload` 与 `renderer`。其中任何连接配置均不得写入本地持久化明文密钥，
 * 远程 Bearer 令牌仅保留在内存会话中。
 */

import type { ApprovalPendingNotice__Output } from '../gen/verdor/core/v1/ApprovalPendingNotice';
import type { CheckDaemonUpdateResponse__Output } from '../gen/verdor/core/v1/CheckDaemonUpdateResponse';
import type { DaemonInstallKind__Output } from '../gen/verdor/core/v1/DaemonInstallKind';
import type { DaemonUpdateNotice__Output } from '../gen/verdor/core/v1/DaemonUpdateNotice';
import type { DaemonUpdateStage__Output } from '../gen/verdor/core/v1/DaemonUpdateStage';
import type { HandshakeResponse__Output } from '../gen/verdor/core/v1/HandshakeResponse';
import type { HarnessCapabilities__Output } from '../gen/verdor/core/v1/HarnessCapabilities';
import type { HarnessInfo__Output } from '../gen/verdor/core/v1/HarnessInfo';
import type { HarnessKind, HarnessKind__Output } from '../gen/verdor/core/v1/HarnessKind';
import type { NoticeFrame__Output } from '../gen/verdor/core/v1/NoticeFrame';
import type { SubSessionChangedNotice__Output } from '../gen/verdor/core/v1/SubSessionChangedNotice';
import type { UpdateDaemonResponse__Output } from '../gen/verdor/core/v1/UpdateDaemonResponse';
import type { WarmupHarnessRequest } from '../gen/verdor/core/v1/WarmupHarnessRequest';
import type { WarmupHarnessResponse__Output } from '../gen/verdor/core/v1/WarmupHarnessResponse';

// ==============================
// Proto 线缆类型重导出
// ==============================

export type {
  ApprovalPendingNotice__Output,
  CheckDaemonUpdateResponse__Output,
  DaemonInstallKind__Output,
  DaemonUpdateNotice__Output,
  DaemonUpdateStage__Output,
  HandshakeResponse__Output,
  HarnessCapabilities__Output,
  HarnessInfo__Output,
  HarnessKind,
  HarnessKind__Output,
  NoticeFrame__Output,
  SubSessionChangedNotice__Output,
  UpdateDaemonResponse__Output,
  WarmupHarnessRequest,
  WarmupHarnessResponse__Output,
};

/** 建会前预热探测请求输入参数。 */
export interface WarmupHarnessInput {
  readonly harnessKind: HarnessKind__Output;
  readonly forceRefresh?: boolean;
  readonly harnessOptions?: Readonly<Record<string, string>>;
}

/**
 * 桌面端轻量通知联合事件模型（供 Wave 2 消费 `subSessionChanged` 与联动审批通知）。
 */
export type NoticeEvent =
  | { kind: 'approvalPending'; payload: ApprovalPendingNotice__Output }
  | { kind: 'subSessionChanged'; payload: SubSessionChangedNotice__Output }
  | { kind: 'noticeFrame'; payload: NoticeFrame__Output };

/**
 * 主进程或流订阅中心转发的后台流异常事件。
 */
export interface StreamErrorEvent {
  /** 发生异常的流类别（如 `'session'`、`'notices'`、`'background'`）。 */
  readonly stream: string;
  /** 可选关联实体键（如 `sessionId` 或 `taskId`）。 */
  readonly key?: string;
  /** 可读错误描述文本。 */
  readonly error: string;
}

// ==============================
// 连接模式与远程传输配置模型
// ==============================

/**
 * VerdorDesktop 官方支持的三种守护进程运行连接模式（对应 `spec/0002` 与 `design/0003`）。
 *
 * @remarks
 * - `'persistent'`：连接本机常驻守护进程（按需分离式自启）；
 * - `'ephemeral'`：随桌面生命周期启停的隔离 `--ephemeral` 边车进程；
 * - `'remote'`：经安全传输隧道连接远程宿主节点。
 */
export type ConnectionMode = 'persistent' | 'ephemeral' | 'remote';

/**
 * 远程守护进程节点支持的传输通道类型。
 *
 * @remarks
 * - `'direct_tcp'`：直连 mTLS/钉扎叶证书指纹的 gRPC TCP 通道（仅 Electron 原生）；
 * - `'ssh_tunnel'`：通过本地 SSH 端口/UDS 转发连接远端 Socket（仅 Electron 原生）；
 * - `'connect_https'`：基于 Connect-Web HTTPS 的跨平台直连（Electron 与纯 Web 均支持）；
 * - `'hub_zk_relay'`：经 VerdorHub WSS + Noise NK + yamux 零知识端到端中继通道。
 */
export type RemoteTransportKind =
  | 'direct_tcp'
  | 'ssh_tunnel'
  | 'connect_https'
  | 'hub_zk_relay';

/**
 * 本机常驻持久化守护进程连接配置。
 */
export interface PersistentConnectionConfig {
  /** 固定判别字面量，标识常驻连接模式。 */
  mode: 'persistent';
  /** 未发现活跃常驻守护进程时，是否自动以分离后台进程方式拉起 `verdor daemon`。 */
  autoStart?: boolean;
  /** 可选显式 Unix Domain Socket 覆盖路径（主要用于测试或自定义 `socket_path`）。 */
  socketPathOverride?: string;
}

/**
 * 本机隔离临时边车（Ephemeral Sidecar）连接配置。
 */
export interface EphemeralConnectionConfig {
  /** 固定判别字面量，标识临时边车连接模式。 */
  mode: 'ephemeral';
  /** 可选短路径 Socket 覆盖地址（用于规避 Unix Socket 路径长度限制或隔离测试）。 */
  socketPathOverride?: string;
}

/**
 * 基于固定叶证书指纹钉扎（Certificate Pinning）的直连 TCP 远程配置。
 */
export interface DirectTcpRemoteConfig {
  /** 固定判别字面量，标识直连 TLS TCP 传输协议。 */
  transport: 'direct_tcp';
  /** 远程监听地址，格式为 `host:port`（如 `100.64.0.2:7443` 或 `127.0.0.1:7443`）。 */
  address: string;
  /** 必填的服务端叶证书 SHA-256 十六进制钉扎指纹（用于跳过 CA 强校验防中间人）。 */
  certSha256: string;
  /** 远端守护进程 `auth.json` 中配置的 Bearer 鉴权令牌（仅内存持有，不持久化）。 */
  bearerToken: string;
  /** 经由 IP 或端口转发连接时可选覆盖的 TLS SNI 主机名。 */
  serverName?: string;
}

/**
 * 基于本地 SSH 隧道转发远程 Unix Domain Socket 的连接配置。
 */
export interface SshTunnelRemoteConfig {
  /** 固定判别字面量，标识 SSH 隧道传输协议。 */
  transport: 'ssh_tunnel';
  /** SSH 目标主机标识，例如 `dev@my-server` 或 `~/.ssh/config` 主机别名。 */
  sshTarget: string;
  /** 目标主机上的远端 Unix Socket 路径，例如 `/home/dev/.verdor/daemon/d-<hash>.sock`。 */
  remoteSocketPath: string;
  /** 可选 SSH 服务端口（默认遵循 SSH 客户端配置 `22`）。 */
  sshPort?: number;
  /** 可选私钥认证文件路径（对应 `ssh -i` 参数）。 */
  identityFile?: string;
}

/**
 * 基于 Connect-Web HTTPS 协议的远程直连配置。
 */
export interface ConnectHttpsRemoteConfig {
  /** 固定判别字面量，标识 Connect HTTPS 传输协议。 */
  transport: 'connect_https';
  /** Connect HTTPS 服务端点基础 URL，例如 `https://daemon.example.com:7443`。 */
  baseUrl: string;
  /** 远端守护进程 `auth.json` 中配置的 Bearer 鉴权令牌。 */
  bearerToken: string;
}

/**
 * 基于 VerdorHub 零知识端到端中继的连接配置。
 */
export interface HubZkRelayRemoteConfig {
  /** 固定判别字面量，标识 Hub 零知识中继传输协议。 */
  transport: 'hub_zk_relay';
  /** VerdorHub WebSocket 服务端点 URL，例如 `wss://hub.example.com`。 */
  hubUrl: string;
  /** Hub 节点目录中注册的目标守护进程节点 ID。 */
  nodeId: string;
  /** 可选的中继票据或会话访问令牌。 */
  relayToken?: string;
  /** 预期匹配的远端守护进程 Noise NK 静态公钥（十六进制或 Base64 编码）。 */
  daemonStaticPubKey?: string;
  /** 可选的中继数据面 WebSocket 路径（如 `/bridge/v1/relay/client`，由 `OpenRelaySession` 下发）。 */
  relayWsPath?: string;
}

/**
 * 远程节点连接配置的统一外层包装。
 */
export interface RemoteConnectionConfig {
  /** 固定判别字面量，标识远程节点连接模式。 */
  mode: 'remote';
  /** 关联的本地已保存档案 ID（用于界面回显选中项）。 */
  profileId?: string;
  /** 关联的远程节点展示名称。 */
  profileName?: string;
  /** 具体远程传输通道配置（通过 `transport` 判别分支）。 */
  remote:
    | DirectTcpRemoteConfig
    | SshTunnelRemoteConfig
    | ConnectHttpsRemoteConfig
    | HubZkRelayRemoteConfig;
}

/**
 * 守护进程连接配置辨析联合类型。
 *
 * @remarks
 * 通过 `mode` 字段进行穷尽分支判断，覆盖常驻、临时边车与远程节点三种连接入口。
 */
export type ConnectionConfig =
  | PersistentConnectionConfig
  | EphemeralConnectionConfig
  | RemoteConnectionConfig;

// ==============================
// 连接运行态与本机端点探活结果
// ==============================

/**
 * 守护进程连接状态机枚举。
 *
 * @remarks
 * 合法状态迁移为：`disconnected -> connecting -> connected | error`；
 * 任一活跃状态调用断开连接后会归位至 `disconnected`。
 */
export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

/**
 * 桌面客户端与当前守护进程节点的完整连接状态快照。
 */
export interface ConnectionState {
  /** 当前连接阶段状态。 */
  status: ConnectionStatus;
  /** 当前活动连接模式；未连接时为 `null`。 */
  mode: ConnectionMode | null;
  /** 面向 UI 展示的传输通道可读标签（如 `'Local UDS'`、`'Connect HTTPS'`）。 */
  transportLabel: string;
  /** 当前已连接或正在拨号的目标端点地址描述。 */
  endpointAddress: string;
  /** 桌面客户端持久化生成的稳定客户端唯一标识。 */
  clientId: string;
  /** 协议握手成功后的服务端响应载荷；未握手完成时为 `null`。 */
  handshake: HandshakeResponse__Output | null;
  /** 当前节点探测到的可用 Agent Harness 驱动与能力清单。 */
  harnesses: HarnessInfo__Output[];
  /** 最近一次连接或握手失败的错误消息；无异常时为 `null`。 */
  error: string | null;
  /** 成功建立连接时的 Unix 毫秒时间戳；未连接时为 `null`。 */
  connectedAtUnixMs: number | null;
}

/**
 * 本机守护进程写入 `~/.verdor/daemon/hosts/<hosthash>/endpoint.json` 的端点元数据记录。
 *
 * @remarks
 * 主进程探活器在读取该文件时使用 `lstatSync` 校验并拒绝跟随符号链接，防止局部提权劫持。
 */
export interface EndpointRecord {
  /** 端点文件结构版本号。 */
  schema_version: number;
  /** 守护进程节点持久标识。 */
  daemon_id: string;
  /** 守护进程单次启动纪元标识（用于检测进程重启与流游标失效）。 */
  daemon_epoch: string;
  /** 守护进程操作系统进程号。 */
  pid: number;
  /** 监听传输类型（如 `'unix'`、`'named_pipe'`）。 */
  transport: 'unix' | 'named_pipe' | string;
  /** 监听端点路径或地址。 */
  address: string;
  /** 守护进程启动时的 Unix 毫秒时间戳。 */
  started_unix_ms: number;
}

/**
 * 本机常驻守护进程发现与握手探活的完整诊断结果。
 */
export interface LocalDaemonProbeResult {
  /** 当前宿主计算得到的 `hostHash` 目录片段。 */
  hostHash: string;
  /** 待检查的 `endpoint.json` 完整绝对路径。 */
  endpointFile: string;
  /** 端点元数据文件是否存在且校验通过。 */
  endpointFound: boolean;
  /** 成功解析出的端点元数据对象；缺失或校验失败时为 `null`。 */
  endpoint: EndpointRecord | null;
  /** 查找到的可执行 `verdor` 二进制路径；未找到时为 `null`。 */
  daemonBinaryPath: string | null;
  /** 对端点完成快速 gRPC 握手测试是否存活可用。 */
  alive: boolean;
  /** 探活成功时取得的握手响应；不可达时为 `null`。 */
  handshake: HandshakeResponse__Output | null;
  /** 探活或解析文件过程中捕获的错误信息；成功或无文件时为 `null`。 */
  error: string | null;
}
