/**
 * `[Main]` 权威 `daemon_id` 主键多设备注册表与两阶段身份晋升管理器（`design/0082`）。
 *
 * @remarks
 * 融合以下五类数据源并按 `daemon_id` 唯一归并：
 * 1. 本机设备身份（`localDaemonId`）——与任意 Hub 节点或手动档案命中同 `daemon_id` 时自动去重并恒定锁死 `local_uds`；
 * 2. 多 VerdorHub 节点目录（`HubNodeInfo[]`）——同一远端 `daemon_id` 跨多个 Hub 归并至单条记录并保留全部 `hubUrls[]`；
 * 3. 手动远端档案（`RemoteNodeProfile[]`）——未曾握手的档案暂以 `profile:<profileId>` 占位，首次握手后原子晋升至真实 `daemon_id`；
 * 4. 本地非密个性化配置（`devices.json`：`alias`、`colorToken`、`routePolicy`、`autoConnect`、`allowBrowserCookieSync`）；
 * 5. 本地 `safeStorage` 直连凭据库（`DirectCredentialsStore`）与主进程活跃连接槽位运行态。
 */

import type { HubNodeInfo } from '../../shared/contracts/apis/hub';
import {
  DEVICE_COLOR_IDS,
  type ConnectionMode,
  type ConnectionStatus,
  type DeviceActiveLinkKind,
  type DeviceColorId,
  type DeviceRecord,
  type DeviceRoutePolicy,
  type DeviceUserMetadata,
  type DirectEndpointHintDto,
  type HandshakeResponse__Output,
  type HarnessInfo__Output,
} from '../../shared/types/connection';
import type { RemoteNodeProfile } from '../../shared/types/preferences';
import type { DesktopStore } from '../storage/desktop-store';
import type { DirectCredentialsStore } from '../storage/direct-credentials';
import { filterSafeDirectEndpoints } from './endpoint-verify';

// ==============================
// 导出常量、类型与自然语言通道标签映射
// ==============================

/** 未握手手动档案临时占位主键前缀。 */
export const PROFILE_TEMP_DEVICE_PREFIX = 'profile:';

/** 本机默认语义色。 */
export const LOCAL_DEFAULT_DEVICE_COLOR: DeviceColorId = 'bamboo';

/** 远端设备按 FNV-1a 确定性轮换的其余 7 档语义色。 */
export const REMOTE_DEVICE_COLOR_IDS: readonly DeviceColorId[] = DEVICE_COLOR_IDS.filter(
  (c) => c !== LOCAL_DEFAULT_DEVICE_COLOR,
);

/** 主进程连接管理器同步注入注册表的单槽位运行态快照。 */
export interface DeviceSlotRuntimeState {
  readonly deviceId: string;
  readonly daemonId: string | null;
  readonly isLocal: boolean;
  readonly status: ConnectionStatus;
  readonly mode: ConnectionMode | null;
  readonly isLocalTransport: boolean;
  readonly activeLinkKind: DeviceActiveLinkKind;
  readonly endpointAddress: string;
  readonly latencyMs: number | null;
  readonly reconnecting: boolean;
  readonly reconnectAttempt: number;
  readonly lastHeartbeatUnixMs?: number | null;
  readonly reconnectSinceUnixMs?: number | null;
  readonly passiveDisconnect?: boolean;
  readonly error: string | null;
  readonly connectedAtUnixMs: number | null;
  readonly handshake: HandshakeResponse__Output | null;
  readonly harnesses: readonly HarnessInfo__Output[];
  readonly lastRouteSwitchAtUnixMs?: number | null;
  readonly lastRouteSwitchReason?: string | null;
  readonly localNetworkPermissionDenied?: boolean;
  readonly directEndpointsOverride?: readonly DirectEndpointHintDto[];
  readonly directCertSha256Override?: string;
}

/** 本机守护进程探测或握手获取到的身份摘要。 */
export interface LocalDeviceIdentity {
  readonly daemonId: string;
  readonly hostname?: string;
  readonly osArch?: string;
}

/**
 * `[Main]` 基于 32 位 FNV-1a 哈希为设备分配确定性默认幽篁语义色：
 * 本机固定 `'bamboo'`，远端设备在其余 7 档语义色中确定性分布。
 */
export function computeDeterministicDeviceColor(
  deviceKey: string,
  isLocal: boolean,
): DeviceColorId {
  if (isLocal) {
    return LOCAL_DEFAULT_DEVICE_COLOR;
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < deviceKey.length; i += 1) {
    hash ^= deviceKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return REMOTE_DEVICE_COLOR_IDS[hash % REMOTE_DEVICE_COLOR_IDS.length] ?? 'lapis';
}

/**
 * `[Main]` 将物理链路分类映射为严格遵守 `spec/0007` 规则 A 的 L0–L2 自然语言展示标签。
 *
 * @remarks
 * 严禁包含 `local_uds`、`hub_zk_relay`、`Noise NK`、`Hub E2EE`、`常驻 Daemon`、`临时边车` 等底层代号。
 */
export function formatDeviceTransportLabel(
  linkKind: DeviceActiveLinkKind,
  mode?: ConnectionMode | null,
): string {
  switch (linkKind) {
    case 'local_uds':
      return mode === 'ephemeral' ? '本机随应用运行' : '本机';
    case 'lan':
      return '局域网直连';
    case 'tailscale':
      return 'Tailscale 直连';
    case 'custom_direct':
      return '加密直连';
    case 'ssh_tunnel':
      return 'SSH 隧道';
    case 'connect_https':
      return 'HTTPS 直连';
    case 'hub_zk_relay':
      return '中继连接';
    case 'disconnected':
    default:
      return '';
  }
}

// ==============================
// 导出权威多设备注册表类
// ==============================

/**
 * `[Main]` 统一融合本机、多 Hub、手动档案与本地元数据的权威设备注册表。
 */
export class DeviceRegistry {
  private readonly store: DesktopStore;
  private readonly directCredentials: DirectCredentialsStore;
  private localIdentity: LocalDeviceIdentity | null = null;
  private hubNodes: HubNodeInfo[] = [];
  private readonly runtimeByDeviceId = new Map<string, DeviceSlotRuntimeState>();
  private readonly now: () => number;

  constructor(deps: {
    readonly store: DesktopStore;
    readonly directCredentials: DirectCredentialsStore;
    readonly now?: () => number;
  }) {
    this.store = deps.store;
    this.directCredentials = deps.directCredentials;
    this.now = deps.now ?? (() => Date.now());
  }

  /** 更新本机权威守护进程身份（触发与同 `daemon_id` 的 Hub 节点/手动档案自动去重归并）。 */
  public setLocalIdentity(identity: LocalDeviceIdentity | null): void {
    const id = identity?.daemonId?.trim() ?? '';
    this.localIdentity = id
      ? {
          daemonId: id,
          hostname: identity?.hostname?.trim() || undefined,
          osArch: identity?.osArch?.trim() || undefined,
        }
      : null;
  }

  /** 获取当前已知的本机 `daemon_id`；尚未探活或握手时返回 `null`。 */
  public getLocalDaemonId(): string | null {
    return this.localIdentity?.daemonId ?? null;
  }

  /** 刷新来自全部已配对 VerdorHub 的节点目录快照。 */
  public setHubNodes(nodes: readonly HubNodeInfo[]): void {
    this.hubNodes = nodes.map((item) => ({
      ...item,
      directEndpoints: item.directEndpoints
        ? item.directEndpoints.map((ep) => ({ kind: ep.kind, addr: ep.addr }))
        : undefined,
    }));
  }

  /** 查询指定 `daemon_id` 关联的全部 Hub 节点目录条目（用于多 Hub 容灾选路）。 */
  public getHubNodesForDaemon(daemonId: string): HubNodeInfo[] {
    const key = daemonId.trim();
    if (!key) return [];
    return this.hubNodes.filter((n) => n.daemonId.trim() === key);
  }

  /** 更新或清除指定设备的连接槽位运行态。 */
  public setSlotRuntime(deviceId: string, runtime: DeviceSlotRuntimeState | null): void {
    const key = deviceId.trim();
    if (!key) return;
    if (!runtime) {
      this.runtimeByDeviceId.delete(key);
    } else {
      this.runtimeByDeviceId.set(key, runtime);
    }
  }

  /** 将已存在的运行态记录从旧键（如 `profile:<id>`）迁移至新权威 `daemon_id` 键。 */
  public rekeySlotRuntime(oldKey: string, newKey: string): void {
    const from = oldKey.trim();
    const to = newKey.trim();
    if (!from || !to || from === to) return;
    const existing = this.runtimeByDeviceId.get(from);
    if (!existing) return;
    this.runtimeByDeviceId.delete(from);
    this.runtimeByDeviceId.set(to, {
      ...existing,
      deviceId: to,
      daemonId: to,
    });
  }

  /**
   * 两阶段身份原子晋升：当未曾握手的手动远端档案首次完成 `Handshake` 取得真实 `daemon_id` 时，
   * 将用户在 `devices.json['profile:<profileId>']` 预设的别名/语义色/策略/自动接入/Cookie 授权
   * 无损迁移至 `devices.json[daemonId]`，回写 `profile.lastKnownDaemonId = daemonId`，并退役临时占位键。
   */
  public promoteProfileToDaemonId(
    profileId: string,
    daemonId: string,
    opts?: { readonly hostname?: string },
  ): DeviceUserMetadata | null {
    const cleanProfileId = profileId.trim();
    const cleanDaemonId = daemonId.trim();
    if (!cleanProfileId || !cleanDaemonId) {
      return null;
    }

    const tempKey = `${PROFILE_TEMP_DEVICE_PREFIX}${cleanProfileId}`;
    const allMeta = this.store.loadDevicesMeta();
    const tempMeta = allMeta[tempKey];
    const existingMeta = allMeta[cleanDaemonId];

    let promotedMeta: DeviceUserMetadata | null = existingMeta ?? null;
    if (tempMeta || existingMeta || opts?.hostname) {
      const merged: DeviceUserMetadata = {
        ...(tempMeta ?? {}),
        ...(existingMeta ?? {}),
        // 若真实主键尚无用户手设别名/色标/策略，优先继承未握手占位阶段的用户预设
        alias: existingMeta?.alias || tempMeta?.alias || '',
        colorToken: existingMeta?.colorToken ?? tempMeta?.colorToken,
        routePolicy: existingMeta?.routePolicy ?? tempMeta?.routePolicy,
        autoConnect: existingMeta?.autoConnect ?? tempMeta?.autoConnect,
        allowBrowserCookieSync:
          existingMeta?.allowBrowserCookieSync ?? tempMeta?.allowBrowserCookieSync ?? false,
        lastKnownHostname:
          opts?.hostname?.trim() ||
          existingMeta?.lastKnownHostname ||
          tempMeta?.lastKnownHostname,
        lastSeenUnixMs: Math.max(
          existingMeta?.lastSeenUnixMs ?? 0,
          tempMeta?.lastSeenUnixMs ?? 0,
          this.now(),
        ),
      };
      const nextMap: Record<string, DeviceUserMetadata> = { ...allMeta };
      delete nextMap[tempKey];
      nextMap[cleanDaemonId] = merged;
      const saved = this.store.saveDevicesMeta(nextMap);
      promotedMeta = saved[cleanDaemonId] ?? merged;
    }

    // 回写 profiles.json 中对应档案的 lastKnownDaemonId
    const profiles = this.store.listProfiles();
    const targetProfile = profiles.find((p) => p.id === cleanProfileId);
    if (targetProfile && targetProfile.lastKnownDaemonId !== cleanDaemonId) {
      this.store.saveProfile({
        id: targetProfile.id,
        name: targetProfile.name,
        transport: targetProfile.transport,
        address: targetProfile.address,
        certSha256: targetProfile.certSha256,
        serverName: targetProfile.serverName,
        sshTarget: targetProfile.sshTarget,
        remoteSocketPath: targetProfile.remoteSocketPath,
        sshPort: targetProfile.sshPort,
        identityFile: targetProfile.identityFile,
        lastKnownDaemonId: cleanDaemonId,
      });
    }

    this.rekeySlotRuntime(tempKey, cleanDaemonId);
    return promotedMeta;
  }

  /**
   * 将输入标识（可能是 `daemon_id` 或已晋升的 `profile:<id>`）解析为当前权威 `deviceId`。
   */
  public resolveDeviceId(idOrTempKey: string): string {
    const trimmed = idOrTempKey.trim();
    if (!trimmed) return trimmed;
    if (trimmed.startsWith(PROFILE_TEMP_DEVICE_PREFIX)) {
      const profileId = trimmed.slice(PROFILE_TEMP_DEVICE_PREFIX.length);
      const profile = this.store.listProfiles().find((p) => p.id === profileId);
      if (profile?.lastKnownDaemonId?.trim()) {
        return profile.lastKnownDaemonId.trim();
      }
    }
    return trimmed;
  }

  /** 获取单台归并后的设备实体快照；未找到返回 `null`。 */
  public getDevice(deviceId: string): DeviceRecord | null {
    const resolved = this.resolveDeviceId(deviceId);
    return this.listDevices().find((d) => d.deviceId === resolved) ?? null;
  }

  /**
   * 归并五类数据源并按「本机 → 在线已连 → Hub 在线 → 名称字典序」返回全部已知设备快照。
   */
  public listDevices(): DeviceRecord[] {
    const nowMs = this.now();
    const persistedMeta = this.store.loadDevicesMeta();
    const profiles = this.store.listProfiles();
    const directCredDaemonIds = new Set(this.directCredentials.listDaemonIds());
    const localId = this.localIdentity?.daemonId ?? null;

    interface MutableAccum {
      deviceId: string;
      daemonId: string | null;
      profileId?: string;
      isLocal: boolean;
      hostname: string;
      osArch?: string;
      hubUrls: Set<string>;
      onlineInHub: boolean;
      hubLastSeenMs: number | null;
      directEndpoints: DirectEndpointHintDto[];
      directCertSha256?: string;
      profile?: RemoteNodeProfile;
    }

    const accumMap = new Map<string, MutableAccum>();

    const ensureAccum = (deviceId: string, daemonId: string | null, isLocal: boolean): MutableAccum => {
      let acc = accumMap.get(deviceId);
      if (!acc) {
        acc = {
          deviceId,
          daemonId,
          isLocal,
          hostname: '',
          hubUrls: new Set<string>(),
          onlineInHub: false,
          hubLastSeenMs: null,
          directEndpoints: [],
        };
        accumMap.set(deviceId, acc);
      } else {
        if (isLocal) {
          acc.isLocal = true;
        }
        if (daemonId && !acc.daemonId) {
          acc.daemonId = daemonId;
        }
      }
      return acc;
    };

    // 1. 本机身份实体（恒定锁定 local_uds）
    if (localId) {
      const acc = ensureAccum(localId, localId, true);
      if (this.localIdentity?.hostname) {
        acc.hostname = this.localIdentity.hostname;
      }
      if (this.localIdentity?.osArch) {
        acc.osArch = this.localIdentity.osArch;
      }
    }

    // 2. 融合多 VerdorHub 目录节点（同 daemon_id 自动多 Hub 合并；命中本机 daemon_id 自动并入本机）
    for (const node of this.hubNodes) {
      const daemonId = node.daemonId?.trim();
      if (!daemonId) continue;
      const isLocal = Boolean(localId && daemonId === localId);
      const acc = ensureAccum(daemonId, daemonId, isLocal);
      if (node.hubUrl?.trim()) {
        acc.hubUrls.add(node.hubUrl.trim());
      }
      if (node.online) {
        acc.onlineInHub = true;
      }
      if (!acc.hostname && node.hostname?.trim()) {
        acc.hostname = node.hostname.trim();
      }
      if (!acc.osArch && node.osArch?.trim()) {
        acc.osArch = node.osArch.trim();
      }
      if (typeof node.lastSeenUnixMs === 'number' && node.lastSeenUnixMs > 0) {
        acc.hubLastSeenMs = Math.max(acc.hubLastSeenMs ?? 0, node.lastSeenUnixMs);
      }
      if (!isLocal && Array.isArray(node.directEndpoints) && node.directEndpoints.length > 0) {
        acc.directEndpoints.push(...node.directEndpoints);
      }
      if (!isLocal && node.directCertSha256?.trim()) {
        acc.directCertSha256 = node.directCertSha256.trim().toLowerCase();
      }
    }

    // 3. 融合手动远端档案（已晋升并入 daemon_id，未握手以 profile:<id> 占位）
    const activeProfileIds = new Set<string>();
    for (const profile of profiles) {
      activeProfileIds.add(profile.id);
      const knownDaemonId = profile.lastKnownDaemonId?.trim() || null;
      const deviceId = knownDaemonId ?? `${PROFILE_TEMP_DEVICE_PREFIX}${profile.id}`;
      const isLocal = Boolean(localId && knownDaemonId === localId);
      const acc = ensureAccum(deviceId, knownDaemonId, isLocal);
      if (!acc.profileId) {
        acc.profileId = profile.id;
      }
      acc.profile = profile;
      if (!acc.hostname && profile.name?.trim()) {
        acc.hostname = profile.name.trim();
      }
      if (!isLocal && profile.transport === 'direct_tcp' && profile.address?.trim()) {
        acc.directEndpoints.push({ kind: 'custom', addr: profile.address.trim() });
      }
      if (!isLocal && !acc.directCertSha256 && profile.certSha256?.trim()) {
        acc.directCertSha256 = profile.certSha256.trim().toLowerCase();
      }
    }

    // 4. 融合本地安全存储中已有直连凭据的离线设备（如纯离线 verdor://direct/pair 配对设备）
    for (const daemonId of directCredDaemonIds) {
      const isLocal = Boolean(localId && daemonId === localId);
      ensureAccum(daemonId, daemonId, isLocal);
    }

    // 5. 融合运行态槽位（确保刚连上的未知设备立即可见）
    for (const [slotDeviceId, runtime] of this.runtimeByDeviceId.entries()) {
      const effectiveIsLocal = runtime.isLocal || Boolean(localId && slotDeviceId === localId);
      const acc = ensureAccum(slotDeviceId, runtime.daemonId, effectiveIsLocal);
      if (runtime.handshake?.hostname && !acc.hostname) {
        acc.hostname = runtime.handshake.hostname;
      }
      if (runtime.handshake?.daemonOs && runtime.handshake?.daemonArch && !acc.osArch) {
        acc.osArch = `${runtime.handshake.daemonOs}/${runtime.handshake.daemonArch}`;
      }
    }

    // 6. 融合 devices.json 中残留的非退休设备元数据（跳过已删除的 profile:<id>）
    for (const key of Object.keys(persistedMeta)) {
      if (accumMap.has(key)) continue;
      if (key.startsWith(PROFILE_TEMP_DEVICE_PREFIX)) {
        const pid = key.slice(PROFILE_TEMP_DEVICE_PREFIX.length);
        if (!activeProfileIds.has(pid)) {
          continue;
        }
        ensureAccum(key, null, false);
      } else {
        const isLocal = Boolean(localId && key === localId);
        ensureAccum(key, key, isLocal);
      }
    }

    const records: DeviceRecord[] = [];
    for (const acc of accumMap.values()) {
      const meta = persistedMeta[acc.deviceId];
      const runtime = this.runtimeByDeviceId.get(acc.deviceId);
      const storedCred = acc.daemonId ? this.directCredentials.get(acc.daemonId) : null;
      const directAuthReady = Boolean(
        !acc.isLocal &&
          storedCred &&
          storedCred.bearerToken &&
          (storedCred.expiresUnixMs === 0 || storedCred.expiresUnixMs > nowMs),
      );

      // 合并端点并经 SSRF 过滤截断 <= 8（本机恒定不需要直连候选端点）
      const rawEndpoints: DirectEndpointHintDto[] = [];
      if (!acc.isLocal) {
        if (runtime?.directEndpointsOverride && runtime.directEndpointsOverride.length > 0) {
          rawEndpoints.push(...runtime.directEndpointsOverride);
        }
        rawEndpoints.push(...acc.directEndpoints);
        if (storedCred && storedCred.cachedEndpoints.length > 0) {
          rawEndpoints.push(...storedCred.cachedEndpoints);
        }
      }
      const directEndpoints = acc.isLocal
        ? []
        : filterSafeDirectEndpoints(rawEndpoints);

      const effectiveCertSha256 = acc.isLocal
        ? undefined
        : runtime?.directCertSha256Override ||
          storedCred?.certSha256 ||
          acc.directCertSha256 ||
          undefined;

      const status: ConnectionStatus = runtime?.status ?? 'disconnected';
      const mode: ConnectionMode | null = runtime?.mode ?? null;
      const activeLinkKind: DeviceActiveLinkKind = acc.isLocal
        ? status === 'connected' || status === 'connecting'
          ? 'local_uds'
          : 'disconnected'
        : runtime?.activeLinkKind ?? 'disconnected';
      const isLocalTransport = acc.isLocal && Boolean(runtime?.isLocalTransport);
      const transportLabel =
        status === 'disconnected'
          ? ''
          : formatDeviceTransportLabel(activeLinkKind, mode);

      const hostname =
        runtime?.handshake?.hostname ||
        acc.hostname ||
        meta?.lastKnownHostname ||
        acc.deviceId;
      const colorToken: DeviceColorId =
        meta?.colorToken ?? computeDeterministicDeviceColor(acc.deviceId, acc.isLocal);
      const autoConnect =
        typeof meta?.autoConnect === 'boolean' ? meta.autoConnect : acc.isLocal;
      const routePolicy: DeviceRoutePolicy = meta?.routePolicy ?? 'inherit';
      const allowBrowserCookieSync = acc.isLocal
        ? true
        : Boolean(meta?.allowBrowserCookieSync);
      const lastSeenUnixMs =
        status === 'connected'
          ? nowMs
          : Math.max(acc.hubLastSeenMs ?? 0, meta?.lastSeenUnixMs ?? 0) || null;

      records.push({
        deviceId: acc.deviceId,
        daemonId: acc.daemonId,
        ...(acc.profileId ? { profileId: acc.profileId } : {}),
        isLocal: acc.isLocal,
        hostname,
        ...(acc.osArch ? { osArch: acc.osArch } : {}),
        alias: meta?.alias ?? '',
        colorToken,
        autoConnect,
        routePolicy,
        allowBrowserCookieSync,
        status,
        mode,
        isLocalTransport,
        activeLinkKind,
        transportLabel,
        endpointAddress: runtime?.endpointAddress ?? '',
        latencyMs: runtime?.latencyMs ?? null,
        reconnecting: Boolean(runtime?.reconnecting),
        reconnectAttempt: runtime?.reconnectAttempt ?? 0,
        ...(runtime?.lastHeartbeatUnixMs !== undefined
          ? { lastHeartbeatUnixMs: runtime.lastHeartbeatUnixMs }
          : {}),
        ...(runtime?.reconnectSinceUnixMs !== undefined
          ? { reconnectSinceUnixMs: runtime.reconnectSinceUnixMs }
          : {}),
        ...(runtime?.passiveDisconnect ? { passiveDisconnect: true } : {}),
        error: runtime?.error ?? null,
        connectedAtUnixMs: runtime?.connectedAtUnixMs ?? null,
        lastSeenUnixMs,
        hubUrls: Array.from(acc.hubUrls),
        onlineInHub: acc.onlineInHub,
        directEndpoints,
        ...(effectiveCertSha256 ? { directCertSha256: effectiveCertSha256 } : {}),
        directAuthReady,
        ...(runtime?.localNetworkPermissionDenied
          ? { localNetworkPermissionDenied: true }
          : {}),
        handshake: runtime?.handshake ?? null,
        harnesses: runtime?.harnesses ? [...runtime.harnesses] : [],
        lastRouteSwitchAtUnixMs: runtime?.lastRouteSwitchAtUnixMs ?? null,
        lastRouteSwitchReason: runtime?.lastRouteSwitchReason ?? null,
      });
    }

    records.sort((a, b) => {
      if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
      const aConn = a.status === 'connected' ? 1 : 0;
      const bConn = b.status === 'connected' ? 1 : 0;
      if (aConn !== bConn) return bConn - aConn;
      if (a.onlineInHub !== b.onlineInHub) return a.onlineInHub ? -1 : 1;
      const nameA = (a.alias || a.hostname || a.deviceId).toLowerCase();
      const nameB = (b.alias || b.hostname || b.deviceId).toLowerCase();
      return nameA < nameB ? -1 : nameA > nameB ? 1 : 0;
    });

    return records;
  }
}
