/**
 * `[Shared]` VerdorDesktop 桌面与已连服务联合更新检查、频道持久化及本地内核首次引导契约（零 Node/Electron/DOM 依赖）。
 */

// ==============================
// 导出更新频道、安装形态与状态类型
// ==============================

/** 支持持久化的更新频道枚举（`stable` 稳定版 / `beta` 预览版含 RC / `nightly` 每日构建）。 */
export type UpdateChannel = 'stable' | 'beta' | 'nightly';

/** 守护服务宿主安装与托管形态（映射自 `verdor.core.v1.DaemonInstallKind`）。 */
export type DaemonInstallKind =
  | 'unspecified'
  | 'standalone'
  | 'managed_local'
  | 'system_service'
  | 'container'
  | 'package_managed';

/** 已连设备服务的升级执行策略分流。 */
export type LinkedServiceUpdateStrategy =
  | 'daemon_rpc'
  | 'desktop_managed_ephemeral'
  | 'external_guide';

/** 桌面端应用内更新轨道（`native_signed` 原生商业签名 / `self_verified` 官方公钥验签自替换 / `manual_download` 手动下载）。 */
export type DesktopUpdateTrack = 'native_signed' | 'self_verified' | 'manual_download';

/** 桌面端安装包下载、验签与安装就绪状态。 */
export type DesktopPackageUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'downloaded'
  | 'blocked_busy'
  | 'installing'
  | 'error';

/** 随包内嵌基线守护服务的两阶段协同与启动门控状态。 */
export type BundledDaemonSyncStatus =
  | 'not_bundled'
  | 'installed_initial'
  | 'skipped_same_version'
  | 'kept_newer_installed'
  | 'syncing'
  | 'blocked_busy'
  | 'forced_synced'
  | 'optional_available'
  | 'error';

/** 随包内嵌基线守护服务同步进行中的细粒度阶段。 */
export type BundledDaemonSyncStage =
  | 'checking'
  | 'extracting'
  | 'restarting'
  | 'reconnecting';

/** 随包内嵌基线守护服务元数据与同步裁决摘要（协议版本唯一真相源为运行态 `Handshake`）。 */
export interface BundledDaemonInfo {
  readonly version: string;
  readonly minRequiredDaemonVersion: string;
  readonly minCoreProtocol: number;
  readonly mandatorySync: boolean;
  readonly syncStatus: BundledDaemonSyncStatus;
  readonly syncStage?: BundledDaemonSyncStage;
  readonly installedVersion?: string;
  readonly activeTurnCount?: number;
  readonly runningTaskCount?: number;
  readonly error?: string;
}

/** 已连设备服务（Daemon）检查与更新全生命周期状态。 */
export type LinkedServiceUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'staging'
  | 'blocked_busy'
  | 'restarting'
  | 'error';

/** 首次启动缺少本机服务时的按需下载引导状态。 */
export type DaemonBootstrapStatus =
  | 'idle'
  | 'missing'
  | 'checking'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'error';

/** 首次启动本地服务下载引导实时状态快照。 */
export interface DaemonBootstrapState {
  readonly status: DaemonBootstrapStatus;
  readonly progressPercent: number;
  readonly targetVersion: string;
  readonly binaryPath: string;
  readonly error: string;
}

/** 触发本地托管内核下载或强制覆盖重装的可选参数。 */
export interface BootstrapLocalDaemonRequest {
  /** 为 `true` 时忽略本地已存在的可执行文件，强制重新下载验签并原子覆盖 `~/.verdor/bin/verdor(.exe)`。 */
  readonly force?: boolean;
}

/** 用户手动选择本地已有服务可执行文件的结果。 */
export interface SelectLocalDaemonBinaryResult {
  readonly selected: boolean;
  readonly path?: string;
  readonly error?: string;
}

/** 桌面端自身安装包的最新更新摘要。 */
export interface DesktopSelfUpdateInfo {
  readonly status: DesktopPackageUpdateStatus;
  readonly latestVersion: string;
  readonly mandatory: boolean;
  readonly progressPercent: number;
  readonly downloadedBytes?: number;
  readonly totalBytes?: number;
  readonly bytesPerSecond?: number;
  readonly releaseNotes: string;
  readonly releaseUrl: string;
  readonly updateTrack?: DesktopUpdateTrack;
  readonly inAppSupported?: boolean;
  readonly blockedReason?: string;
  readonly activeTurnCount?: number;
  readonly runningTaskCount?: number;
  readonly bundledDaemon?: BundledDaemonInfo | null;
  readonly error: string;
}

/** 已连设备服务（本机随应用、本机常驻或远端节点）的更新检测与升级状态摘要。 */
export interface LinkedServiceUpdateInfo {
  readonly hasUpdate: boolean;
  readonly currentVersion: string;
  readonly latestVersion: string;
  readonly mandatory: boolean;
  readonly isExternalNode: boolean;
  readonly releaseUrl: string;
  readonly os: string;
  readonly arch: string;
  readonly channel: UpdateChannel;
  readonly installKind: DaemonInstallKind;
  readonly updatable: boolean;
  readonly remoteUpdateAllowed: boolean;
  readonly updateStrategy: LinkedServiceUpdateStrategy;
  readonly blockedReason: string;
  readonly status: LinkedServiceUpdateStatus;
  readonly progressPercent: number;
  readonly releaseNotes: string;
  readonly activeTurnCount: number;
  readonly runningTaskCount: number;
  readonly error: string;
}

/** 渲染层通过 `@/platform` 订阅与消费的联合更新完整状态快照。 */
export interface DesktopUpdaterSnapshot {
  readonly desktopVersion: string;
  readonly channel: UpdateChannel;
  readonly checking: boolean;
  readonly checkedAt: string;
  readonly desktop: DesktopSelfUpdateInfo;
  readonly service: LinkedServiceUpdateInfo | null;
  /** 多设备并行池下按 `nodeId` 索引的各已连设备服务更新摘要（`design/0082`）。 */
  readonly servicesByNodeId?: Readonly<Record<string, LinkedServiceUpdateInfo>>;
  readonly bootstrap: DaemonBootstrapState;
}

/** Electron Preload `window.verdor.updater` 与纯 Web 适配器共同实现的更新能力桥接。 */
export interface DesktopUpdaterBridge {
  /** 获取当前内存缓存的联合更新快照。 */
  getUpdateState(): Promise<DesktopUpdaterSnapshot>;
  /** 发起联合更新检查（手动触发绕过 30 分钟同节点节流冷却；绝不自动下载或重启）。 */
  checkForUpdates(options?: {
    readonly force?: boolean;
    readonly targetNodeId?: string;
  }): Promise<DesktopUpdaterSnapshot>;
  /** 切换并持久化更新频道，连有本机或已授权服务时尽力联动同步频道后立即重检。 */
  setUpdateChannel(
    channel: UpdateChannel,
    options?: { readonly targetNodeId?: string },
  ): Promise<DesktopUpdaterSnapshot>;
  /** 触发桌面端新安装包下载（`electron-updater` 或打开官方发版页）。 */
  downloadDesktopUpdate(): Promise<DesktopUpdaterSnapshot>;
  /** 当新安装包已就绪时立即退出并安装更新（支持在活跃对话确认后传入 `forceWhenBusy`）。 */
  quitAndInstallUpdate(options?: { readonly forceWhenBusy?: boolean }): Promise<boolean>;
  /** 使用应用内嵌基线服务离线解压并原子更新本机托管服务（S5 非硬性升级或 S4 忙碌确认）。 */
  applyBundledDaemonUpdate(options?: {
    readonly forceWhenBusy?: boolean;
  }): Promise<DesktopUpdaterSnapshot>;
  /** 用户显式触发已连设备服务更新（本机随应用替换 / 本机常驻或已授权远端流式升级）。 */
  updateLinkedService(options?: {
    readonly forceWhenBusy?: boolean;
    readonly targetNodeId?: string;
  }): Promise<DesktopUpdaterSnapshot>;
  /** 首次启动缺少本机服务（或 `force: true` 强制修复覆盖）时，按宿主平台自动下载、验签并落盘至 `~/.verdor/bin/`。 */
  bootstrapLocalDaemon(options?: BootstrapLocalDaemonRequest): Promise<DaemonBootstrapState>;
  /** 打开系统文件选择器，校验并记录用户手动指定的本地服务程序。 */
  selectLocalDaemonBinary(): Promise<SelectLocalDaemonBinaryResult>;
  /** 订阅更新与首次引导状态变更广播，返回幂等注销函数。 */
  onUpdateStateChanged(cb: (snapshot: DesktopUpdaterSnapshot) => void): () => void;
}

// ==============================
// 导出纯辅助函数（零宿主依赖）
// ==============================

/** 严格白名单归一化更新频道字符串，非法值返回 `undefined`。 */
export function normalizeUpdateChannel(raw?: string | null): UpdateChannel | undefined {
  const clean = (raw ?? '').trim().toLowerCase();
  if (clean === 'stable' || clean === 'beta' || clean === 'nightly') {
    return clean;
  }
  return undefined;
}

/**
 * 在用户尚未显式保存更新频道时，按应用版本号是否含预发布段推导初始默认频道：
 * - 含 `-nightly` → `'nightly'`；
 * - 含 `-rc` / `-beta` / `-alpha` / 任意 `-` 预发布段 → `'beta'`；
 * - 否则 → `'stable'`。
 */
export function deriveDefaultUpdateChannel(version?: string | null): UpdateChannel {
  const clean = (version ?? '').trim().toLowerCase().split('+')[0] ?? '';
  const dashIdx = clean.indexOf('-');
  if (dashIdx < 0) {
    return 'stable';
  }
  const pre = clean.slice(dashIdx + 1);
  if (!pre) {
    return 'stable';
  }
  if (pre.includes('nightly')) {
    return 'nightly';
  }
  return 'beta';
}

/** 创建空闲态的首次引导状态对象。 */
export function createIdleDaemonBootstrapState(binaryPath = ''): DaemonBootstrapState {
  return {
    status: binaryPath ? 'ready' : 'idle',
    progressPercent: binaryPath ? 100 : 0,
    targetVersion: '',
    binaryPath,
    error: '',
  };
}

/** 默认官方更新服务基地址（可通过 `VERDOR_UPDATE_BASE_URL` 覆盖，用于本地测试）。 */
export const DEFAULT_VERDOR_UPDATE_ORIGIN = 'https://verdor.dev';

/** 去除版本号前导 `v` 与首尾空白。 */
export function stripLeadingV(ver: string): string {
  return (ver ?? '').trim().replace(/^v/i, '');
}

/** 解析并校验更新服务基地址：仅允许 `https://`（本地测试允许 loopback `http://`）。 */
export function resolveSafeUpdateOrigin(raw?: string): string {
  const candidate = (raw || '').trim().replace(/\/+$/, '');
  if (!candidate) {
    return DEFAULT_VERDOR_UPDATE_ORIGIN;
  }
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLoopback)) {
      return candidate;
    }
  } catch {
    // 非法 URL 一律回退至默认官方基地址
  }
  return DEFAULT_VERDOR_UPDATE_ORIGIN;
}

/**
 * 比较两个 SemVer 版本号大小：返回 `1` 表示 `a > b`，`-1` 表示 `a < b`，`0` 表示相等。
 */
export function compareSemver(a: string, b: string): number {
  const clean = (v: string) => stripLeadingV(v).split('+')[0] ?? '';
  const [aMain = '0.0.0', aPre = ''] = clean(a).split('-', 2);
  const [bMain = '0.0.0', bPre = ''] = clean(b).split('-', 2);
  const aNums = aMain.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const bNums = bMain.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    const da = aNums[i] ?? 0;
    const db = bNums[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  if (!aPre && bPre) return 1;
  if (aPre && !bPre) return -1;
  if (aPre === bPre) return 0;
  return comparePrereleaseIdentifiers(aPre, bPre);
}

function comparePrereleaseIdentifiers(aPre: string, bPre: string): number {
  const aParts = aPre.split('.');
  const bParts = bPre.split('.');
  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i += 1) {
    const ap = aParts[i];
    const bp = bParts[i];
    if (ap === undefined) return -1;
    if (bp === undefined) return 1;
    if (ap === bp) continue;
    const aNum = /^\d+$/.test(ap);
    const bNum = /^\d+$/.test(bp);
    if (aNum && bNum) {
      const diff = Number(ap) - Number(bp);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (aNum && !bNum) {
      return -1;
    } else if (!aNum && bNum) {
      return 1;
    } else {
      return ap > bp ? 1 : -1;
    }
  }
  return 0;
}

/** 将 Proto `DaemonInstallKind` 枚举字符串或数字归一化为 {@link DaemonInstallKind}。 */
export function mapProtoInstallKind(raw?: string | number | null): DaemonInstallKind {
  if (raw === 1) return 'standalone';
  if (raw === 2) return 'managed_local';
  if (raw === 3) return 'system_service';
  if (raw === 4) return 'container';
  if (raw === 5) return 'package_managed';
  const clean = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (clean === 'standalone' || clean === 'daemon_install_kind_standalone') return 'standalone';
  if (clean === 'managed_local' || clean === 'daemon_install_kind_managed_local') {
    return 'managed_local';
  }
  if (clean === 'system_service' || clean === 'daemon_install_kind_system_service') {
    return 'system_service';
  }
  if (clean === 'container' || clean === 'daemon_install_kind_container') return 'container';
  if (clean === 'package_managed' || clean === 'daemon_install_kind_package_managed') {
    return 'package_managed';
  }
  return 'unspecified';
}

/** 将 Proto `DaemonUpdateStage` 枚举字符串或数字归一化为 {@link LinkedServiceUpdateStatus}。 */
export function mapProtoUpdateStage(raw?: string | number | null): LinkedServiceUpdateStatus {
  if (raw === 1) return 'checking';
  if (raw === 2) return 'downloading';
  if (raw === 3) return 'verifying';
  if (raw === 4) return 'staging';
  if (raw === 5) return 'blocked_busy';
  if (raw === 6) return 'restarting';
  if (raw === 7) return 'up-to-date';
  if (raw === 8) return 'error';
  const clean = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (clean === 'checking' || clean === 'daemon_update_stage_checking') return 'checking';
  if (clean === 'downloading' || clean === 'daemon_update_stage_downloading') return 'downloading';
  if (clean === 'verifying' || clean === 'daemon_update_stage_verifying') return 'verifying';
  if (clean === 'staging' || clean === 'daemon_update_stage_staging') return 'staging';
  if (clean === 'blocked_busy' || clean === 'daemon_update_stage_blocked_busy') {
    return 'blocked_busy';
  }
  if (clean === 'restarting' || clean === 'daemon_update_stage_restarting') return 'restarting';
  if (clean === 'up-to-date' || clean === 'up_to_date' || clean === 'daemon_update_stage_up_to_date') {
    return 'up-to-date';
  }
  if (clean === 'failed' || clean === 'error' || clean === 'daemon_update_stage_failed') {
    return 'error';
  }
  return 'idle';
}

/** 根据连接拓扑与宿主自省元数据裁决已连设备服务的更新策略。 */
export function resolveServiceUpdateStrategy(input: {
  readonly mode: 'ephemeral' | 'persistent' | 'remote' | null;
  readonly installKind: DaemonInstallKind;
  readonly updatable: boolean;
  readonly remoteUpdateAllowed: boolean;
  readonly isManagedLocalBinary?: boolean;
}): LinkedServiceUpdateStrategy {
  if (input.mode === 'ephemeral') {
    // 仅当实际启动的临时边车二进制规范路径与 ~/.verdor/bin/verdor(.exe) 一致时才允许原地替换；
    // 通过 VERDOR_DAEMON_BIN 或自定义路径启动的临时边车必须降级为 external_guide，严禁误写托管目录。
    if (input.isManagedLocalBinary === true) {
      return 'desktop_managed_ephemeral';
    }
    return 'external_guide';
  }
  if (input.mode === 'persistent') {
    return input.updatable ? 'daemon_rpc' : 'external_guide';
  }
  if (input.mode === 'remote') {
    return input.updatable && input.remoteUpdateAllowed ? 'daemon_rpc' : 'external_guide';
  }
  return 'external_guide';
}

/** 将任意原始百分比规整为 `[0, 100]` 闭区间整数（非法或 `NaN` 视为 `0`）。 */
export function clampPercentInt(value?: number | null): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * 将同一次更新周期内的下载 / 校验 / 替换进度钳位为单调非减百分比（`[0, 100]`），
 * 防止 Protobuf 零值控制帧、多源回退或跨阶段切帧导致进度条倒退。
 */
export function resolveMonotonicUpdateProgress(input: {
  readonly previousPercent?: number | null;
  readonly incomingPercent?: number | null;
  readonly stage:
    | 'checking'
    | 'downloading'
    | 'verifying'
    | 'staging'
    | 'restarting'
    | 'downloaded'
    | 'ready'
    | 'up-to-date'
    | 'installing';
}): number {
  const prev = clampPercentInt(input.previousPercent);
  const next = clampPercentInt(input.incomingPercent);

  if (
    input.stage === 'downloaded' ||
    input.stage === 'ready' ||
    input.stage === 'up-to-date' ||
    input.stage === 'restarting' ||
    input.stage === 'installing'
  ) {
    return 100;
  }
  if (input.stage === 'checking') {
    return prev;
  }
  return Math.max(prev, next);
}
