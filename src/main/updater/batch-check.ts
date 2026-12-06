/**
 * `[Main]` 对接 VerdorIndex `/update/api/v1/check-batch` 的联合更新探测纯函数模块。
 *
 * @remarks
 * 所有网络请求强制配置 `5s` 超时且失败静默降级，绝不阻塞桌面端启动与核心对话链路。
 */

import type {
  DesktopSelfUpdateInfo,
  LinkedServiceUpdateInfo,
} from '../../shared/contracts/apis/updater';

// ==============================
// 导出常量、类型与联合检查函数
// ==============================

/** 默认官方更新服务基地址（可通过 `VERDOR_UPDATE_BASE_URL` 覆盖，用于本地测试）。 */
export const DEFAULT_VERDOR_UPDATE_ORIGIN = 'https://verdor.dev';

/** 联合检查输入参数。 */
export interface BatchCheckRequestOptions {
  readonly desktopVersion: string;
  readonly serviceVersion?: string;
  readonly isExternalService: boolean;
  readonly coreProtocolVersion?: number;
  readonly channel?: 'stable' | 'beta' | 'nightly';
  readonly os?: string;
  readonly arch?: string;
  readonly updateOrigin?: string;
  readonly fetcher?: typeof fetch;
  readonly timeoutMs?: number;
}

/** 联合检查结果载体。 */
export interface BatchCheckOutcome {
  readonly ok: boolean;
  readonly checkedAt: string;
  readonly desktop: DesktopSelfUpdateInfo;
  readonly service: LinkedServiceUpdateInfo | null;
}

interface RemoteCheckItem {
  readonly app?: string;
  readonly has_update?: boolean;
  readonly latest_version?: string;
  readonly mandatory?: boolean;
  readonly release_notes?: string;
  readonly html_url?: string;
  readonly asset?: { readonly url?: string } | null;
}

interface RemoteBatchPayload {
  readonly results?: readonly RemoteCheckItem[];
}

/**
 * `[Main]` 发起 `/update/api/v1/check-batch` 一次 RTT 联合检测桌面端与已连守护服务更新。
 *
 * @remarks
 * 任何网络超时（默认 `5000ms`）或非 `200` 响应均安全捕获并返回 `ok: false`，不向上抛异常。
 */
export async function fetchBatchUpdateCheck(
  opts: BatchCheckRequestOptions,
): Promise<BatchCheckOutcome> {
  const origin = resolveSafeUpdateOrigin(opts.updateOrigin || process.env.VERDOR_UPDATE_BASE_URL);
  const desktopVer = stripLeadingV(opts.desktopVersion);
  const serviceVer = opts.serviceVersion ? stripLeadingV(opts.serviceVersion) : '';
  const channel = opts.channel ?? 'stable';
  const osName = opts.os ?? mapNodeOs(process.platform);
  const archName = opts.arch ?? mapNodeArch(process.arch);
  const doFetch = opts.fetcher ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 5000;

  const appsList = [`desktop:${desktopVer}`];
  if (serviceVer) {
    appsList.push(`daemon:${serviceVer}`);
  }

  const url = new URL(`${origin}/update/api/v1/check-batch`);
  url.searchParams.set('apps', appsList.join(','));
  url.searchParams.set('channel', channel);
  url.searchParams.set('os', osName);
  url.searchParams.set('arch', archName);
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
      return buildFallbackOutcome(nowIso, desktopVer, opts, `HTTP ${resp.status}`);
    }

    const payload = (await resp.json()) as RemoteBatchPayload;
    const results = payload.results ?? [];
    const deskItem = results.find((r) => r.app === 'desktop');
    const daemonItem = results.find((r) => r.app === 'daemon');

    const desktopInfo: DesktopSelfUpdateInfo = deskItem?.has_update
      ? {
          status: 'available',
          latestVersion: deskItem.latest_version ?? desktopVer,
          mandatory: Boolean(deskItem.mandatory),
          progressPercent: 0,
          releaseNotes: deskItem.release_notes ?? '',
          releaseUrl: deskItem.asset?.url || deskItem.html_url || `${origin}/update`,
          error: '',
        }
      : {
          status: 'up-to-date',
          latestVersion: deskItem?.latest_version || desktopVer,
          mandatory: false,
          progressPercent: 0,
          releaseNotes: deskItem?.release_notes ?? '',
          releaseUrl: deskItem?.html_url || `${origin}/update`,
          error: '',
        };

    const serviceInfo: LinkedServiceUpdateInfo | null =
      serviceVer && daemonItem
        ? {
            hasUpdate: Boolean(daemonItem.has_update),
            currentVersion: serviceVer,
            latestVersion: daemonItem.latest_version || serviceVer,
            mandatory: Boolean(daemonItem.mandatory),
            isExternalNode: opts.isExternalService,
            releaseUrl: daemonItem.html_url || `${origin}/update`,
          }
        : null;

    return {
      ok: true,
      checkedAt: nowIso,
      desktop: desktopInfo,
      service: serviceInfo,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    return buildFallbackOutcome(nowIso, desktopVer, opts, msg);
  }
}

// ==============================
// 导出与私有版本号、安全基址与平台映射辅助函数
// ==============================

/**
 * 解析并校验更新服务基地址：仅允许 `https://`（本地测试允许 loopback `http://`）。
 */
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
  return aPre > bPre ? 1 : -1;
}

function stripLeadingV(ver: string): string {
  return ver.trim().replace(/^v/i, '');
}

function mapNodeOs(p: string): string {
  if (p === 'win32') return 'windows';
  if (p === 'darwin') return 'darwin';
  return 'linux';
}

function mapNodeArch(a: string): string {
  if (a === 'arm64') return 'arm64';
  if (a === 'x64') return 'amd64';
  return 'universal';
}

function buildFallbackOutcome(
  checkedAt: string,
  desktopVer: string,
  opts: BatchCheckRequestOptions,
  errMsg: string,
): BatchCheckOutcome {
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
    service: opts.serviceVersion
      ? {
          hasUpdate: false,
          currentVersion: stripLeadingV(opts.serviceVersion),
          latestVersion: stripLeadingV(opts.serviceVersion),
          mandatory: false,
          isExternalNode: opts.isExternalService,
          releaseUrl: 'https://verdor.dev/update',
        }
      : null,
  };
}
