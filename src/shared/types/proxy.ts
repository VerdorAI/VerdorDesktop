/**
 * `[Shared]` 全链路网络代理配置、系统探测、连通性测试与本地偏好契约（`design/0089`）。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型与纯数据归一化/解析函数，零 Node/Electron/DOM 依赖。
 * 严格遵循 `design/0089 §5.1` 安全防线：
 * - 非密摘要与本地偏好永不包含明文密码或含 `user:pass@` 的代理地址；
 * - 代理密码通过规范化 `(protocol, host, port)` 端点键强绑定，变更端点时要求重新输入密码。
 *
 * @packageDocumentation
 */

// ==============================
// 基础枚举与端点结构
// ==============================

/** 网络代理三档工作模式。 */
export type NetworkProxyMode = 'system' | 'manual' | 'direct';

/** 受支持的代理服务器协议。 */
export type NetworkProxyProtocol = 'http' | 'https' | 'socks5';

/** 单个非密代理服务器端点描述。 */
export interface ProxyEndpointDto {
  readonly protocol: NetworkProxyProtocol;
  readonly host: string;
  readonly port: number;
}

/** 宿主机或本机操作系统代理自动探测结果快照。 */
export interface DetectedSystemProxySnapshotDto {
  /** 探测来源：`"none" | "env" | "macos_scutil" | "windows_registry" | "linux_gsettings" | "linux_kde" | "electron_session"`。 */
  readonly source: string;
  readonly active: boolean;
  readonly http: ProxyEndpointDto | null;
  readonly https: ProxyEndpointDto | null;
  readonly socks5: ProxyEndpointDto | null;
  readonly bypassEntries: readonly string[];
  readonly pacDetected: boolean;
  readonly pacUrlRedacted: string;
  readonly detectedAtUnixMs: string;
}

/** 服务端与客户端通用的脱敏网络代理配置摘要（永不回传明文密码）。 */
export interface NetworkProxySettingsSummaryDto {
  readonly mode: NetworkProxyMode;
  readonly usePerProtocol: boolean;
  readonly unified: ProxyEndpointDto | null;
  readonly http: ProxyEndpointDto | null;
  readonly https: ProxyEndpointDto | null;
  readonly socks5: ProxyEndpointDto | null;
  readonly authConfigured: boolean;
  readonly username: string;
  readonly bypassPrivateRanges: boolean;
  readonly bypassList: readonly string[];
  readonly applyToHarnesses: boolean;
  readonly applyToTerminal: boolean;
  readonly localBridgeActive: boolean;
  readonly generation: string;
  readonly detectedSystem: DetectedSystemProxySnapshotDto | null;
  readonly updatedAtUnixMs: string;
}

/** 局部更新网络代理配置的输入载荷（全字段显式可选，杜绝零值覆写）。 */
export interface NetworkProxySettingsPatchInput {
  readonly mode?: NetworkProxyMode;
  readonly usePerProtocol?: boolean;
  readonly unified?: ProxyEndpointDto | null;
  readonly http?: ProxyEndpointDto | null;
  readonly https?: ProxyEndpointDto | null;
  readonly socks5?: ProxyEndpointDto | null;
  readonly username?: string;
  /** Write-Only 密码；仅在端点未变时省略才保留原密码，端点变更需显式重传或 `clearAuth: true`。 */
  readonly password?: string;
  readonly clearAuth?: boolean;
  readonly bypassPrivateRanges?: boolean;
  /** 省略不改；传空数组显式清空全部自定义直连规则。 */
  readonly bypassList?: readonly string[];
  readonly applyToHarnesses?: boolean;
  readonly applyToTerminal?: boolean;
}

/** `ConfigService.DetectSystemProxy` 请求参数。 */
export interface DetectSystemProxyInput {
  readonly forceRefresh?: boolean;
}

/** `ConfigService.DetectSystemProxy` 响应载荷。 */
export interface DetectSystemProxyResponseDto {
  readonly detected: DetectedSystemProxySnapshotDto;
}

/** `ConfigService.TestNetworkProxy` 请求参数。 */
export interface TestNetworkProxyInput {
  readonly targetUrl?: string;
  readonly draftOverride?: NetworkProxySettingsPatchInput | null;
  readonly timeoutMs?: number;
}

/** `ConfigService.TestNetworkProxy` 响应载荷。 */
export interface TestNetworkProxyResponseDto {
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly httpStatus: number;
  readonly effectiveMode: string;
  readonly resolvedRoute: string;
  readonly errorReason: string;
  readonly message: string;
  readonly detail: string;
}

// ==============================
// 桌面端本地非密代理偏好（preferences.json）
// ==============================

/** 保存在 `~/.verdor/desktop/preferences.json` 中的本机客户端非密网络代理偏好（绝不含密码）。 */
export interface DesktopNetworkProxyPreferences {
  readonly mode: NetworkProxyMode;
  readonly usePerProtocol: boolean;
  readonly unified: ProxyEndpointDto | null;
  readonly http: ProxyEndpointDto | null;
  readonly https: ProxyEndpointDto | null;
  readonly socks5: ProxyEndpointDto | null;
  readonly username: string;
  readonly bypassPrivateRanges: boolean;
  readonly bypassList: readonly string[];
  readonly applyToHarnesses: boolean;
  readonly applyToTerminal: boolean;
  /** 桌面本机专属：是否作用于右侧内置浏览器预览分区（默认 `true`）。 */
  readonly applyToBrowser: boolean;
  /** 最近一次更新时间戳（Unix 毫秒），用于本机 Desktop 与本机 Daemon 双向收敛。 */
  readonly updatedAtUnixMs: number;
  /** 本机离线期间存在尚未推送到本机 Daemon 的更新时为 `true`。 */
  readonly pendingSyncToLocalDaemon: boolean;
}

/** 桌面主进程返回的本机代理运行态快照（含脱敏 `authConfigured` 与实时系统代理检测）。 */
export interface LocalNetworkProxyStateDto {
  readonly config: DesktopNetworkProxyPreferences;
  readonly authConfigured: boolean;
  readonly credentialEndpointKey: string;
  readonly detectedSystem: DetectedSystemProxySnapshotDto;
  readonly generation: number;
}

/** 渲染层向主进程提交的本机代理更新载荷（支持 Write-Only `password` 写入 `safeStorage`）。 */
export interface UpdateLocalNetworkProxyInput extends NetworkProxySettingsPatchInput {
  readonly applyToBrowser?: boolean;
  /** 内部收敛回写时标记是否待推本机服务，常规 UI 更新无需填写。 */
  readonly markPendingSync?: boolean;
}

/** 默认本机非密网络代理偏好。 */
export const DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES: DesktopNetworkProxyPreferences = Object.freeze({
  mode: 'system',
  usePerProtocol: false,
  unified: null,
  http: null,
  https: null,
  socks5: null,
  username: '',
  bypassPrivateRanges: true,
  bypassList: [],
  applyToHarnesses: true,
  applyToTerminal: true,
  applyToBrowser: true,
  updatedAtUnixMs: 0,
  pendingSyncToLocalDaemon: false,
});

/** 离线本机常驻作用域哨兵设备 ID（供设置中心冷启动与断连时配置本机代理，`design/0089 §1`）。 */
export const OFFLINE_LOCAL_NODE_SENTINEL = '__local__';

/** 永久锁定的本机回环直连展示标签。 */
export const LOCKED_LOOPBACK_BYPASS_ENTRIES: readonly string[] = Object.freeze([
  'localhost',
  '127.0.0.1',
  '::1',
]);

// ==============================
// 纯函数归一化与安全解析工具
// ==============================

/** 归一化代理模式，未知值回退 `'system'`。 */
export function normalizeNetworkProxyMode(value: unknown): NetworkProxyMode {
  const s = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (s === 'manual' || s === 'direct' || s === 'system') {
    return s;
  }
  return 'system';
}

/** 归一化代理协议，未知值回退 `'http'`。 */
export function normalizeNetworkProxyProtocol(value: unknown): NetworkProxyProtocol {
  const s = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (s === 'https' || s === 'socks5' || s === 'http') {
    return s;
  }
  if (s === 'socks5h' || s === 'socks') {
    return 'socks5';
  }
  return 'http';
}

/** 归一化单个代理端点；主机为空或端口非法时返回 `null`。 */
export function normalizeProxyEndpoint(raw: unknown): ProxyEndpointDto | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const host = typeof r.host === 'string' ? r.host.trim().replace(/^\[|\]$/g, '') : '';
  const portNum = Number(r.port ?? 0);
  if (!host || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return null;
  }
  return {
    protocol: normalizeNetworkProxyProtocol(r.protocol),
    host,
    port: portNum,
  };
}

/**
 * 计算规范化代理端点签名键，用于强绑定代理认证凭据防止跨主机窃密（`design/0089 §5.1`）。
 */
export function buildProxyEndpointKey(input: {
  usePerProtocol?: boolean;
  unified?: ProxyEndpointDto | null;
  http?: ProxyEndpointDto | null;
  https?: ProxyEndpointDto | null;
  socks5?: ProxyEndpointDto | null;
}): string {
  const fmt = (ep?: ProxyEndpointDto | null): string => {
    const cleanHost = ep?.host ? ep.host.trim().replace(/^\[|\]$/g, '').toLowerCase() : '';
    if (!ep || !cleanHost || !ep.port) {
      return '';
    }
    return `${normalizeNetworkProxyProtocol(ep.protocol)}://${cleanHost}:${ep.port}`;
  };
  if (input.usePerProtocol) {
    const h = fmt(input.http);
    const hs = fmt(input.https);
    const s = fmt(input.socks5);
    if (!h && !hs && !s) {
      return '';
    }
    return `per|http=${h}|https=${hs}|socks5=${s}`;
  }
  const u = fmt(input.unified);
  return u ? `unified|${u}` : '';
}

/** 归一化系统代理探测快照（兼容 gRPC camelCase 与 Proto3 JSON snake_case）。 */
export function normalizeDetectedSystemProxySnapshot(raw: unknown): DetectedSystemProxySnapshotDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawBypass = r.bypassEntries ?? r.bypass_entries;
  return {
    source: typeof r.source === 'string' && r.source ? r.source : 'none',
    active: Boolean(r.active),
    http: normalizeProxyEndpoint(r.http),
    https: normalizeProxyEndpoint(r.https),
    socks5: normalizeProxyEndpoint(r.socks5),
    bypassEntries: Array.isArray(rawBypass)
      ? rawBypass.map((v) => String(v).trim()).filter(Boolean)
      : [],
    pacDetected: Boolean(r.pacDetected ?? r.pac_detected),
    pacUrlRedacted: String(r.pacUrlRedacted ?? r.pac_url_redacted ?? ''),
    detectedAtUnixMs: String(r.detectedAtUnixMs ?? r.detected_at_unix_ms ?? '0'),
  };
}

/** 归一化服务端 `NetworkProxySettingsSummary`（兼容 gRPC 与 Connect-Web）。 */
export function normalizeNetworkProxySettingsSummary(
  raw: unknown,
): NetworkProxySettingsSummaryDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawBypass = r.bypassList ?? r.bypass_list;
  const rawDetected = r.detectedSystem ?? r.detected_system;
  return {
    mode: normalizeNetworkProxyMode(r.mode),
    usePerProtocol: Boolean(r.usePerProtocol ?? r.use_per_protocol),
    unified: normalizeProxyEndpoint(r.unified),
    http: normalizeProxyEndpoint(r.http),
    https: normalizeProxyEndpoint(r.https),
    socks5: normalizeProxyEndpoint(r.socks5),
    authConfigured: Boolean(r.authConfigured ?? r.auth_configured),
    username: typeof r.username === 'string' ? r.username : '',
    bypassPrivateRanges:
      r.bypassPrivateRanges === undefined && r.bypass_private_ranges === undefined
        ? true
        : Boolean(r.bypassPrivateRanges ?? r.bypass_private_ranges),
    bypassList: Array.isArray(rawBypass)
      ? rawBypass.map((v) => String(v).trim()).filter(Boolean)
      : [],
    applyToHarnesses:
      r.applyToHarnesses === undefined && r.apply_to_harnesses === undefined
        ? true
        : Boolean(r.applyToHarnesses ?? r.apply_to_harnesses),
    applyToTerminal:
      r.applyToTerminal === undefined && r.apply_to_terminal === undefined
        ? true
        : Boolean(r.applyToTerminal ?? r.apply_to_terminal),
    localBridgeActive: Boolean(r.localBridgeActive ?? r.local_bridge_active),
    generation: String(r.generation ?? '0'),
    detectedSystem: rawDetected ? normalizeDetectedSystemProxySnapshot(rawDetected) : null,
    updatedAtUnixMs: String(r.updatedAtUnixMs ?? r.updated_at_unix_ms ?? '0'),
  };
}

/** 归一化 `TestNetworkProxyResponse`。 */
export function normalizeTestNetworkProxyResponse(raw: unknown): TestNetworkProxyResponseDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    ok: Boolean(r.ok),
    latencyMs: Number(r.latencyMs ?? r.latency_ms ?? 0) || 0,
    httpStatus: Number(r.httpStatus ?? r.http_status ?? 0) || 0,
    effectiveMode: String(r.effectiveMode ?? r.effective_mode ?? ''),
    resolvedRoute: String(r.resolvedRoute ?? r.resolved_route ?? ''),
    errorReason: String(r.errorReason ?? r.error_reason ?? ''),
    message: String(r.message ?? ''),
    detail: String(r.detail ?? ''),
  };
}

/** 粘贴完整代理 URL 时的安全拆解结果。 */
export interface ParsedProxyUrlDraft {
  readonly protocol: NetworkProxyProtocol;
  readonly host: string;
  readonly port: number;
  readonly username?: string;
  readonly password?: string;
}

/**
 * 将用户粘贴的完整代理链接（如 `http://user:pass@127.0.0.1:7890` 或 `socks5://127.0.0.1:1080`）
 * 安全拆解为协议、主机、端口与分离的认证字段；无法识别为带协议或端口的链接时返回 `null`。
 */
export function parseProxyUrlDraft(rawInput: string): ParsedProxyUrlDraft | null {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return null;
  }
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  const candidate = hasScheme ? trimmed : trimmed.includes(':') ? `http://${trimmed}` : '';
  if (!candidate) {
    return null;
  }
  try {
    const parsed = new URL(candidate);
    const rawScheme = parsed.protocol.replace(/:$/, '').toLowerCase();
    if (
      rawScheme !== 'http' &&
      rawScheme !== 'https' &&
      rawScheme !== 'socks5' &&
      rawScheme !== 'socks5h' &&
      rawScheme !== 'socks'
    ) {
      return null;
    }
    const protocol: NetworkProxyProtocol =
      rawScheme === 'https' ? 'https' : rawScheme === 'http' ? 'http' : 'socks5';
    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    if (!host) {
      return null;
    }
    const defaultPort = protocol === 'https' ? 443 : protocol === 'socks5' ? 1080 : 80;
    const port = parsed.port ? Number(parsed.port) : defaultPort;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return null;
    }
    const username = parsed.username ? decodeURIComponent(parsed.username) : undefined;
    const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
    return { protocol, host, port, username, password };
  } catch {
    return null;
  }
}
