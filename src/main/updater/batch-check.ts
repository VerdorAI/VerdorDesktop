/**
 * `[Main]` 对接 VerdorIndex `/update/api/v1/check-batch` 的跨平台联合更新探测纯函数模块。
 *
 * @remarks
 * - 支持按项独立声明平台与频道参数：`apps=desktop:<ver>@<os>/<arch>#<channel>,daemon:<ver>@<os>/<arch>#<channel>`；
 * - 所有网络请求强制配置超时（默认 `5s`）且失败静默降级，绝不阻塞桌面端启动与核心对话链路。
 */

import {
  compareSemver,
  DEFAULT_VERDOR_UPDATE_ORIGIN,
  normalizeUpdateChannel,
  resolveSafeUpdateOrigin,
  stripLeadingV,
  type DaemonInstallKind,
  type DesktopSelfUpdateInfo,
  type LinkedServiceUpdateInfo,
  type LinkedServiceUpdateStrategy,
  type UpdateChannel,
} from '../../shared/contracts/apis/updater';
import { validateSafeExternalReleaseUrl } from '../daemon/bootstrap';
import type { DesktopUpdateAssetMeta } from './self-replace';

// ==============================
// 导出常量、类型与联合检查函数
// ==============================

export { compareSemver, DEFAULT_VERDOR_UPDATE_ORIGIN, resolveSafeUpdateOrigin };

/** 已连服务的宿主自省附加元数据（供联合检查结果合并保留）。 */
export interface LinkedServiceCheckMeta {
  readonly os?: string;
  readonly arch?: string;
  readonly channel?: UpdateChannel;
  readonly installKind?: DaemonInstallKind;
  readonly updatable?: boolean;
  readonly remoteUpdateAllowed?: boolean;
  readonly updateStrategy?: LinkedServiceUpdateStrategy;
  readonly blockedReason?: string;
  readonly activeTurnCount?: number;
  readonly runningTaskCount?: number;
}

/** 联合检查输入参数。 */
export interface BatchCheckRequestOptions {
  readonly desktopVersion: string;
  readonly serviceVersion?: string;
  readonly isExternalService: boolean;
  readonly coreProtocolVersion?: number;
  /** 桌面端更新频道（同时作为 `/check-batch` 默认 `channel` 查询参数）。 */
  readonly channel?: UpdateChannel;
  /** 桌面端操作系统标识（默认自动映射当前 `process.platform`）。 */
  readonly os?: string;
  /** 桌面端 CPU 架构标识（默认自动映射当前 `process.arch`）。 */
  readonly arch?: string;
  /** 已连 Daemon 的真实操作系统标识（跨架构异构节点场景必传）。 */
  readonly serviceOs?: string;
  /** 已连 Daemon 的真实 CPU 架构标识（跨架构异构节点场景必传）。 */
  readonly serviceArch?: string;
  /** 已连 Daemon 追踪的更新频道（缺省回退桌面端 `channel`）。 */
  readonly serviceChannel?: UpdateChannel;
  /** 已连 Daemon 的宿主自省附加信息（写入返回的 {@link LinkedServiceUpdateInfo}）。 */
  readonly serviceMeta?: LinkedServiceCheckMeta;
  readonly updateOrigin?: string;
  readonly fetcher?: typeof fetch;
  readonly timeoutMs?: number;
}

/** 联合检查结果载体。 */
export interface BatchCheckOutcome {
  readonly ok: boolean;
  readonly checkedAt: string;
  readonly desktop: DesktopSelfUpdateInfo;
  /** 专供轨道 B 应用内下载验签的桌面更新包元数据（`null` 表示服务端未提供或已降级为手动下载）。 */
  readonly desktopUpdateAsset: DesktopUpdateAssetMeta | null;
  readonly service: LinkedServiceUpdateInfo | null;
}

interface RemoteUpdateAssetSource {
  readonly kind?: string;
  readonly label?: string;
  readonly priority?: number;
  readonly url?: string;
}

interface RemoteUpdateAsset {
  readonly filename?: string;
  readonly os?: string;
  readonly arch?: string;
  readonly kind?: string;
  readonly url?: string;
  readonly sources?: readonly RemoteUpdateAssetSource[];
  readonly size?: number;
  readonly sha256?: string;
  readonly signature_alg?: string;
  readonly signature?: string;
}

interface RemoteCheckItem {
  readonly app?: string;
  readonly channel?: string;
  readonly os?: string;
  readonly arch?: string;
  readonly has_update?: boolean;
  readonly latest_version?: string;
  readonly mandatory?: boolean;
  readonly release_notes?: string;
  readonly html_url?: string;
  readonly asset?: { readonly url?: string } | null;
  readonly update_asset?: RemoteUpdateAsset | null;
}

interface RemoteBatchPayload {
  readonly results?: readonly RemoteCheckItem[];
}

/**
 * `[Main]` 发起 `/update/api/v1/check-batch` 一次 RTT 联合检测桌面端与已连守护服务更新。
 *
 * @remarks
 * 严格按每项真实平台与频道拼接 `apps=desktop:${desktopVer}@${desktopOs}/${desktopArch}#${desktopChannel}`
 * 与 `,daemon:${daemonVer}@${daemonOs}/${daemonArch}#${daemonChannel}`，彻底修复异构平台误判；
 * 任何网络超时（默认 `5000ms`）或非 `200` 响应均安全捕获并返回 `ok: false`，不向上抛异常。
 */
export async function fetchBatchUpdateCheck(
  opts: BatchCheckRequestOptions,
): Promise<BatchCheckOutcome> {
  const origin = resolveSafeUpdateOrigin(opts.updateOrigin || process.env.VERDOR_UPDATE_BASE_URL);
  const desktopVer = stripLeadingV(opts.desktopVersion);
  const serviceVer = opts.serviceVersion ? stripLeadingV(opts.serviceVersion) : '';
  const desktopChannel: UpdateChannel = normalizeUpdateChannel(opts.channel) ?? 'stable';
  const desktopOs = normalizeOsParam(opts.os ?? mapNodeOs(process.platform));
  const desktopArch = normalizeArchParam(opts.arch ?? mapNodeArch(process.arch));
  const serviceOs = normalizeOsParam(opts.serviceOs || opts.serviceMeta?.os || desktopOs);
  const serviceArch = normalizeArchParam(opts.serviceArch || opts.serviceMeta?.arch || desktopArch);
  const serviceChannel: UpdateChannel =
    normalizeUpdateChannel(opts.serviceChannel ?? opts.serviceMeta?.channel) ?? desktopChannel;
  const doFetch = opts.fetcher ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 5000;

  const appsList = [`desktop:${desktopVer}@${desktopOs}/${desktopArch}#${desktopChannel}`];
  if (serviceVer) {
    appsList.push(`daemon:${serviceVer}@${serviceOs}/${serviceArch}#${serviceChannel}`);
  }

  const url = new URL(`${origin}/update/api/v1/check-batch`);
  url.searchParams.set('apps', appsList.join(','));
  url.searchParams.set('channel', desktopChannel);
  url.searchParams.set('os', desktopOs);
  url.searchParams.set('arch', desktopArch);
  if (typeof opts.coreProtocolVersion === 'number' && opts.coreProtocolVersion > 0) {
    url.searchParams.set('core_protocol', String(opts.coreProtocolVersion));
  }

  const nowIso = new Date().toISOString();

  try {
    const resp = await doFetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!resp.ok) {
      return buildFallbackOutcome(
        nowIso,
        desktopVer,
        opts,
        serviceOs,
        serviceArch,
        serviceChannel,
        `HTTP ${resp.status}`,
      );
    }

    const payload = (await resp.json()) as RemoteBatchPayload;
    const results = payload.results ?? [];
    const deskItem = results.find((r) => r.app === 'desktop');
    const daemonItem = results.find((r) => r.app === 'daemon');

    const allowLoopback = isLoopbackOriginUrl(origin);
    const desktopReleaseUrl = validateSafeExternalReleaseUrl(
      deskItem?.html_url || `${origin}/update`,
      { allowLoopback },
    );
    const desktopUpdateAsset = normalizeRemoteUpdateAsset(deskItem?.update_asset);

    const desktopInfo: DesktopSelfUpdateInfo = deskItem?.has_update
      ? {
          status: 'available',
          latestVersion: deskItem.latest_version ?? desktopVer,
          mandatory: Boolean(deskItem.mandatory),
          progressPercent: 0,
          releaseNotes: deskItem.release_notes ?? '',
          releaseUrl: desktopReleaseUrl,
          error: '',
        }
      : {
          status: 'up-to-date',
          latestVersion: deskItem?.latest_version || desktopVer,
          mandatory: false,
          progressPercent: 0,
          releaseNotes: deskItem?.release_notes ?? '',
          releaseUrl: desktopReleaseUrl,
          error: '',
        };

    const meta = opts.serviceMeta;
    const serviceInfo: LinkedServiceUpdateInfo | null =
      serviceVer && daemonItem
        ? {
            hasUpdate: Boolean(daemonItem.has_update),
            currentVersion: serviceVer,
            latestVersion: daemonItem.latest_version || serviceVer,
            mandatory: Boolean(daemonItem.mandatory),
            isExternalNode: opts.isExternalService,
            releaseUrl: daemonItem.html_url || `${origin}/update`,
            os: normalizeOsParam(daemonItem.os || serviceOs),
            arch: normalizeArchParam(daemonItem.arch || serviceArch),
            channel: normalizeUpdateChannel(daemonItem.channel) ?? serviceChannel,
            installKind: meta?.installKind ?? 'unspecified',
            updatable: Boolean(meta?.updatable),
            remoteUpdateAllowed: Boolean(meta?.remoteUpdateAllowed),
            updateStrategy: meta?.updateStrategy ?? 'external_guide',
            blockedReason: meta?.blockedReason ?? '',
            status: daemonItem.has_update ? 'available' : 'up-to-date',
            progressPercent: 0,
            releaseNotes: daemonItem.release_notes ?? '',
            activeTurnCount: meta?.activeTurnCount ?? 0,
            runningTaskCount: meta?.runningTaskCount ?? 0,
            error: '',
          }
        : null;

    return {
      ok: true,
      checkedAt: nowIso,
      desktop: desktopInfo,
      desktopUpdateAsset,
      service: serviceInfo,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    return buildFallbackOutcome(
      nowIso,
      desktopVer,
      opts,
      serviceOs,
      serviceArch,
      serviceChannel,
      msg,
    );
  }
}

// ==============================
// 私有平台名映射与错误回退构造辅助
// ==============================

function mapNodeOs(p: string): string {
  if (p === 'win32') return 'windows';
  if (p === 'darwin') return 'darwin';
  return 'linux';
}

function mapNodeArch(a: string): string {
  if (a === 'arm64') return 'arm64';
  if (a === 'x64') return 'amd64';
  return 'amd64';
}

function normalizeOsParam(raw: string): string {
  const clean = (raw ?? '').trim().toLowerCase();
  if (clean === 'win32' || clean === 'windows') return 'windows';
  if (clean === 'darwin' || clean === 'macos') return 'darwin';
  if (clean === 'linux') return 'linux';
  return clean || 'linux';
}

function normalizeArchParam(raw: string): string {
  const clean = (raw ?? '').trim().toLowerCase();
  if (clean === 'arm64' || clean === 'aarch64') return 'arm64';
  if (clean === 'x64' || clean === 'amd64' || clean === 'x86_64') return 'amd64';
  return clean || 'amd64';
}

function isLoopbackOriginUrl(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

function normalizeRemoteUpdateAsset(
  raw: RemoteUpdateAsset | null | undefined,
): DesktopUpdateAssetMeta | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const filename = typeof raw.filename === 'string' ? raw.filename.trim() : '';
  const sha256 = typeof raw.sha256 === 'string' ? raw.sha256.trim().toLowerCase() : '';
  const signature = typeof raw.signature === 'string' ? raw.signature.trim() : '';
  if (!filename || !sha256 || !signature) {
    return null;
  }
  const sources = Array.isArray(raw.sources)
    ? raw.sources
        .filter((s) => typeof s?.url === 'string' && s.url.trim().length > 0)
        .map((s) => ({
          kind: s.kind,
          label: s.label,
          priority: s.priority,
          url: s.url!.trim(),
        }))
    : undefined;
  return {
    filename,
    os: typeof raw.os === 'string' ? raw.os.trim() : '',
    arch: typeof raw.arch === 'string' ? raw.arch.trim() : '',
    kind: typeof raw.kind === 'string' ? raw.kind.trim() : undefined,
    url: typeof raw.url === 'string' ? raw.url.trim() : undefined,
    sources,
    size: typeof raw.size === 'number' ? raw.size : undefined,
    sha256,
    signature_alg: typeof raw.signature_alg === 'string' ? raw.signature_alg.trim() : undefined,
    signature,
  };
}

function buildFallbackOutcome(
  checkedAt: string,
  desktopVer: string,
  opts: BatchCheckRequestOptions,
  serviceOs: string,
  serviceArch: string,
  serviceChannel: UpdateChannel,
  errMsg: string,
): BatchCheckOutcome {
  const meta = opts.serviceMeta;
  return {
    ok: false,
    checkedAt,
    desktop: {
      status: 'error',
      latestVersion: desktopVer,
      mandatory: false,
      progressPercent: 0,
      releaseNotes: '',
      releaseUrl: 'https://verdor.dev/update',
      error: errMsg,
    },
    desktopUpdateAsset: null,
    service: opts.serviceVersion
      ? {
          hasUpdate: false,
          currentVersion: stripLeadingV(opts.serviceVersion),
          latestVersion: stripLeadingV(opts.serviceVersion),
          mandatory: false,
          isExternalNode: opts.isExternalService,
          releaseUrl: 'https://verdor.dev/update',
          os: serviceOs,
          arch: serviceArch,
          channel: serviceChannel,
          installKind: meta?.installKind ?? 'unspecified',
          updatable: Boolean(meta?.updatable),
          remoteUpdateAllowed: Boolean(meta?.remoteUpdateAllowed),
          updateStrategy: meta?.updateStrategy ?? 'external_guide',
          blockedReason: meta?.blockedReason ?? '',
          status: 'error',
          progressPercent: 0,
          releaseNotes: '',
          activeTurnCount: meta?.activeTurnCount ?? 0,
          runningTaskCount: meta?.runningTaskCount ?? 0,
          error: errMsg,
        }
      : null,
  };
}
