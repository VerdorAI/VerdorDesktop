/**
 * `[Main]` `verdor://` 操作系统级自定义协议（魔术地址 / Deep Link）注册、安全解析与零明文分发控制器。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，依据 `design/0047`、`design/0033` 与 `incidents/0007` 守住以下边界：
 * 1. **双协议严格隔离**：仅向操作系统注册公开协议 `verdor`；`verdor-plugin://` 绝不向 OS 注册；
 * 2. **严格输入白名单**：单条 URI 硬上限 `2048` 字节，拒绝控制字符、反斜杠 `\`、userinfo、路径穿越 `..`、
 *    公网明文 `http://` Hub 地址、长期 `vhub_` 令牌与 JWT 载荷；
 * 3. **零明文透传与日志脱敏**：`verdor://hub/pair` 的 `vhubn_` 临时配对码仅驻留主进程带 TTL 的内存槽，
 *    向渲染层仅推送脱敏 `codePrefix` 与一次性 `requestId`；主进程日志仅记录动作类型与脱敏元数据；
 * 4. **OAuth2 回调闭环不经渲染层**：`verdor://oauth/callback` 在主进程直接送交 `HubRpcService`
 *    执行 `state` 常量时间比对与 PKCE 换票，绝不透传至渲染进程。
 */

import crypto from 'node:crypto';
import path from 'node:path';
import type { App } from 'electron';
import type { VerdorDeepLinkEvent } from '../../shared/contracts/apis/deep-link';
import type { HubSessionSummary } from '../../shared/contracts/apis/hub';
import type { DeviceRecord } from '../../shared/types/connection';
import { assertSafeHubControlUrl, HUB_PAIRING_CODE_PREFIX } from '../../shared/relay';
import { logMainInfo, logMainWarn } from '../app/logger';
import {
  classifyDirectEndpointKind,
  filterSafeDirectEndpoints,
} from '../routing/endpoint-verify';

// ==============================
// 导出常量、解析结果类型与控制器选项
// ==============================

/** `[Main]` 向操作系统注册的公开自定义协议 Scheme 名称（严格隔离于 `verdor-plugin`）。 */
export const VERDOR_DEEP_LINK_SCHEME = 'verdor';

/** `[Main]` 单条 `verdor://` 魔术地址允许的最大 UTF-8 字节长度（依据 `design/0047 §二.1`）。 */
export const VERDOR_DEEP_LINK_MAX_BYTES = 2048;

/** `[Main]` Desktop / Mobile 专用的标准自定义协议 OAuth2 回调地址。 */
export const VERDOR_OAUTH_CALLBACK_URI = 'verdor://oauth/callback';

/** `[Main]` 主进程内存暂存待消费深链事件队列上限（防恶意外部洪泛）。 */
export const MAX_PENDING_DEEP_LINK_EVENTS = 16;

/** `[Main]` `verdor://hub/pair` 一次性临时配对码在主进程内存槽中的默认存活时间（10 分钟）。 */
export const DEFAULT_PAIR_SECRET_TTL_MS = 10 * 60 * 1000;

/**
 * `[Main]` `verdor://oauth/callback` 送交 `HubRpcService` 的原始参数结构（仅限主进程内部流转）。
 */
export interface OAuthDeepLinkCallbackPayload {
  /** 一次性 OAuth2 授权码（成功授权时存在）。 */
  readonly code?: string;
  /** 客户端防 CSRF 高熵状态参数。 */
  readonly state?: string;
  /** 授权失败或取消时的 OAuth2 错误码。 */
  readonly error?: string;
  /** 可选错误描述。 */
  readonly errorDescription?: string;
}

/**
 * `[Main]` {@link parseVerdorDeepLink} 返回的严格白名单解析结果。
 */
export type ParsedVerdorDeepLink =
  | ({ readonly kind: 'oauth_callback' } & OAuthDeepLinkCallbackPayload)
  | {
      readonly kind: 'hub_pair';
      readonly hubUrl: string;
      readonly pairingCode: string;
      readonly codePrefix: string;
      readonly label?: string;
    }
  | {
      readonly kind: 'direct_pair';
      readonly daemonId: string;
      readonly certSha256: string;
      readonly addrs: readonly string[];
      readonly pairCode: string;
      readonly codePrefix: string;
      readonly label?: string;
    }
  | {
      readonly kind: 'hub_login';
      readonly hubUrl: string;
    }
  | {
      readonly kind: 'connect';
      readonly mode: 'direct' | 'hub';
      readonly endpoint?: string;
      readonly fingerprint?: string;
      readonly label?: string;
    }
  | {
      readonly kind: 'session';
      readonly sessionId: string;
      readonly nodeId?: string;
      readonly approvalId?: string;
    }
  | {
      readonly kind: 'artifact';
      readonly artifactId: string;
      readonly sessionId?: string;
      readonly nodeId?: string;
    }
  | {
      readonly kind: 'invalid';
      readonly code: string;
      readonly reason: string;
    };

/**
 * `[Main]` {@link DeepLinkController} 日志写入接口（便于单测注入断言零明文泄漏）。
 */
export interface DeepLinkLogger {
  info(scope: string, message: string, details?: Record<string, unknown>): void;
  warn(scope: string, message: string, details?: Record<string, unknown>): void;
}

/**
 * `[Main]` {@link DeepLinkController} 构造依赖选项。
 */
export interface DeepLinkControllerOptions {
  /** 收到可交互深链时聚焦或唤起主窗口的回调。 */
  onFocusWindow?: () => void;
  /** 向存活且已握手的渲染窗口广播脱敏 {@link VerdorDeepLinkEvent} 的回调。 */
  onBroadcast?: (event: VerdorDeepLinkEvent) => void;
  /** 检测当前是否存在可即时接收广播的活跃主窗口。 */
  isRendererReady?: () => boolean;
  /** 主进程内直接消费 `verdor://oauth/callback` 的处理回调。 */
  onOAuthCallback?: (payload: OAuthDeepLinkCallbackPayload) => { handled: boolean } | boolean;
  /** 用户弹窗确认后，由主进程直接调用 `HubRpcService` 兑换 `vhubn_` 临时配对码的回调。 */
  onConfirmHubPair?: (
    hubUrl: string,
    pairingCode: string,
    clientName?: string,
  ) => Promise<HubSessionSummary>;
  /** 用户弹窗确认后，由主进程消费暂存的 `verdor://direct/pair` 链接并换发直连凭据的回调。 */
  onConfirmDirectPair?: (pairUri: string, alias?: string) => Promise<DeviceRecord>;
  /** 可选时钟函数（供单元测试控制 TTL 过期判定，默认 `Date.now`）。 */
  now?: () => number;
  /** 临时配对码内存暂存槽 TTL（毫秒，默认 10 分钟）。 */
  pairSecretTtlMs?: number;
  /** 可选日志器（默认写入主进程持久化 `desktop.log`）。 */
  logger?: DeepLinkLogger;
}

interface PendingPairSecretEntry {
  hubUrl: string;
  pairingCode: string;
  label?: string;
  expiresAtMs: number;
}

interface PendingDirectPairSecretEntry {
  daemonId: string;
  certSha256: string;
  addrs: string[];
  pairCode: string;
  label?: string;
  expiresAtMs: number;
}

// ==============================
// 导出协议注册、参数提取与白名单纯解析函数
// ==============================

/**
 * `[Main]` 向宿主操作系统注册 `verdor://` 默认协议客户端（兼容打包态与开发态 `process.defaultApp`）。
 *
 * @remarks
 * 必须在 `app.whenReady()` 之前或启动初始化早期调用；严格仅注册 `verdor`，严禁注册 `verdor-plugin`。
 */
export function registerDeepLinkProtocolClient(
  electronApp: Pick<App, 'setAsDefaultProtocolClient'>,
  argv: readonly string[] = process.argv,
  execPath: string = process.execPath,
  isDefaultApp: boolean = Boolean((process as NodeJS.Process & { defaultApp?: boolean }).defaultApp),
): boolean {
  try {
    if (isDefaultApp && argv.length >= 2 && argv[1]) {
      return electronApp.setAsDefaultProtocolClient(
        VERDOR_DEEP_LINK_SCHEME,
        execPath,
        [path.resolve(argv[1])],
      );
    }
    return electronApp.setAsDefaultProtocolClient(VERDOR_DEEP_LINK_SCHEME);
  } catch (err) {
    logMainWarn('deep-link', 'Failed to register verdor:// protocol client', {
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * `[Main]` 从进程启动参数或 Electron `second-instance` `argv` 数组中提取首个 `verdor://` URI 参数。
 */
export function extractVerdorDeepLinkFromArgv(argv: readonly string[]): string | null {
  for (const rawArg of argv) {
    if (typeof rawArg !== 'string') continue;
    const trimmed = rawArg.trim();
    if (!trimmed || trimmed.startsWith('-')) continue;
    if (/^verdor:\/\//i.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

/**
 * `[Main]` 将 `vhubn_` 一次性配对码格式化为仅展示安全前缀的脱敏字符串（如 `vhubn_Ab12Cd••••`）。
 */
export function formatMaskedPairingCodePrefix(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return 'vhubn_••••';
  const visibleLen = Math.min(12, Math.max(HUB_PAIRING_CODE_PREFIX.length + 2, Math.floor(trimmed.length / 3)));
  return `${trimmed.slice(0, visibleLen)}••••`;
}

const DIRECT_PAIR_CODE_PREFIX = 'vpair_';

/**
 * `[Main]` 将 `vpair_` 离线直连一次性配对码格式化为仅展示安全前缀的脱敏字符串（如 `vpair_Ab12Cd••••`）。
 */
export function formatMaskedDirectPairCodePrefix(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return `${DIRECT_PAIR_CODE_PREFIX}••••`;
  const visibleLen = Math.min(
    12,
    Math.max(DIRECT_PAIR_CODE_PREFIX.length + 2, Math.floor(trimmed.length / 3)),
  );
  return `${trimmed.slice(0, visibleLen)}••••`;
}

/**
 * `[Main]` 按 `design/0047 §二.1` 与 `§四.1` 严格白名单解析并校验一条 `verdor://` 魔术地址。
 *
 * @param rawUrl - 来自操作系统 `open-url` 或进程参数的原始 URI 字符串
 * @returns 结构化解析结果；任何畸形、超长或越界 URI 返回 `{ kind: 'invalid', code, reason }`
 */
export function parseVerdorDeepLink(rawUrl: string): ParsedVerdorDeepLink {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    return invalid('empty', '链接内容为空，已忽略');
  }
  if (!/^verdor:\/\//i.test(trimmed)) {
    return invalid('unsupported_scheme', '不支持的外部链接协议，仅支持 verdor://');
  }
  if (Buffer.byteLength(trimmed, 'utf8') > VERDOR_DEEP_LINK_MAX_BYTES) {
    return invalid('too_long', '链接长度超出安全限制，已拦截');
  }
  if (CONTROL_OR_BACKSLASH_RE.test(trimmed)) {
    return invalid('control_or_backslash', '链接包含非法字符，已拦截');
  }

  // 在 WHATWG URL 折叠路径前拦截原始路径中的 `..` 与编码后的 `%2e%2e`
  const rawBeforeQuery = trimmed.split('?')[0]?.split('#')[0] ?? '';
  if (PATH_TRAVERSAL_RE.test(rawBeforeQuery)) {
    return invalid('path_traversal', '链接路径不符合安全规范，已拦截');
  }

  // 红线 2：严禁通过公开 URL Scheme 传递长期 vhub_ 令牌或 JWT 载荷（同时覆盖解码后二次校验）
  if (containsForbiddenLongTermSecret(trimmed)) {
    return invalid('long_term_secret_forbidden', '为保护凭证安全，不允许通过外部链接直接传递长期密钥');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return invalid('malformed_url', '无法识别该外部链接格式');
  }

  if (parsed.protocol.toLowerCase() !== `${VERDOR_DEEP_LINK_SCHEME}:`) {
    return invalid('unsupported_scheme', '不支持的外部链接协议，仅支持 verdor://');
  }
  if (parsed.username || parsed.password) {
    return invalid('userinfo_forbidden', '链接不允许包含内嵌账号或密码信息');
  }
  if (parsed.port) {
    return invalid('port_forbidden', '链接主机部分格式无效');
  }

  const host = parsed.hostname.toLowerCase();
  const decodedPath = safeDecodePath(parsed.pathname);
  if (decodedPath === null || decodedPath.includes('..') || CONTROL_OR_BACKSLASH_RE.test(decodedPath)) {
    return invalid('invalid_path', '链接路径不符合安全规范，已拦截');
  }
  const normalizedPath = decodedPath.replace(/\/+$/, '');

  // 1. verdor://oauth/callback
  if (host === 'oauth') {
    if (normalizedPath !== '/callback') {
      return invalid('unknown_oauth_path', '不支持的授权回调路径');
    }
    if (parsed.hash && parsed.hash !== '#') {
      return invalid('oauth_fragment_forbidden', '授权回调链接格式无效');
    }
    const oauthError = (parsed.searchParams.get('error') ?? '').trim();
    const state = (parsed.searchParams.get('state') ?? '').trim();
    if (containsForbiddenLongTermSecret(state)) {
      return invalid('long_term_secret_forbidden', '为保护凭证安全，不允许通过外部链接直接传递长期密钥');
    }
    if (oauthError) {
      if (!SAFE_ERROR_CODE_RE.test(oauthError)) {
        return invalid('invalid_oauth_error', '授权回调参数格式无效');
      }
      if (!SAFE_STATE_RE.test(state)) {
        return invalid('invalid_oauth_state', '授权回调缺少有效的状态校验参数');
      }
      const errorDescription = sanitizeShortLabel(parsed.searchParams.get('error_description') ?? '', 160);
      if (containsForbiddenLongTermSecret(errorDescription)) {
        return invalid('long_term_secret_forbidden', '为保护凭证安全，不允许通过外部链接直接传递长期密钥');
      }
      return {
        kind: 'oauth_callback',
        error: oauthError,
        state,
        ...(errorDescription ? { errorDescription } : {}),
      };
    }

    const code = (parsed.searchParams.get('code') ?? '').trim();
    if (containsForbiddenLongTermSecret(code)) {
      return invalid('long_term_secret_forbidden', '为保护凭证安全，不允许通过外部链接直接传递长期密钥');
    }
    if (!SAFE_CREDENTIAL_CODE_RE.test(code) || !SAFE_STATE_RE.test(state)) {
      return invalid('invalid_oauth_params', '授权回调缺少有效凭证参数或格式无效');
    }
    return {
      kind: 'oauth_callback',
      code,
      state,
    };
  }

  // 2. verdor://hub/pair 与 verdor://hub/login
  if (host === 'hub') {
    const rawHub = (parsed.searchParams.get('hub') ?? '').trim();
    const safeHubUrl = validateSafeHubUrlParam(rawHub);
    if (!safeHubUrl) {
      return invalid('invalid_hub_url', '链接中的 VerdorHub 地址无效或未使用安全 HTTPS 连接');
    }

    if (normalizedPath === '/pair') {
      const rawFragment = parsed.hash.startsWith('#') ? parsed.hash.slice(1).trim() : '';
      const rawCode = rawFragment || (parsed.searchParams.get('code') ?? '').trim();
      if (containsForbiddenLongTermSecret(rawCode)) {
        return invalid('long_term_secret_forbidden', '为保护凭证安全，不允许通过外部链接直接传递长期密钥');
      }
      if (!rawCode.startsWith(HUB_PAIRING_CODE_PREFIX) || !SAFE_CREDENTIAL_CODE_RE.test(rawCode)) {
        return invalid('invalid_pairing_code', '节点配对链接缺少有效的一次性配对码');
      }
      const label = sanitizeShortLabel(parsed.searchParams.get('label') ?? '', 64);
      if (containsForbiddenLongTermSecret(label)) {
        return invalid('long_term_secret_forbidden', '为保护凭证安全，不允许通过外部链接直接传递长期密钥');
      }
      return {
        kind: 'hub_pair',
        hubUrl: safeHubUrl,
        pairingCode: rawCode,
        codePrefix: formatMaskedPairingCodePrefix(rawCode),
        ...(label ? { label } : {}),
      };
    }

    if (normalizedPath === '/login') {
      return {
        kind: 'hub_login',
        hubUrl: safeHubUrl,
      };
    }

    return invalid('unknown_hub_path', '不支持的 VerdorHub 链接动作');
  }

  // 2.5 verdor://direct/pair（离线直连高熵配对链接，design/0082）
  if (host === 'direct') {
    if (normalizedPath !== '/pair') {
      return invalid('unknown_direct_path', '不支持的直连配对链接路径');
    }

    const daemonId = (parsed.searchParams.get('id') ?? '').trim();
    if (!daemonId || daemonId.length > 128 || !SAFE_ENTITY_ID_RE.test(daemonId)) {
      return invalid('invalid_direct_daemon_id', '直连配对链接缺少有效的设备标识');
    }
    if (containsForbiddenLongTermSecret(daemonId)) {
      return invalid('long_term_secret_forbidden', '为保护凭证安全，不允许通过外部链接直接传递长期密钥');
    }

    const certSha256 = (parsed.searchParams.get('fp') ?? '').trim().toLowerCase();
    if (!STRICT_SHA256_HEX_RE.test(certSha256)) {
      return invalid('invalid_direct_fingerprint', '直连配对链接缺少有效的 64 位证书指纹');
    }

    let rawFragment = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : '';
    if (rawFragment) {
      const decodedFrag = safeDecodePath(rawFragment);
      if (decodedFrag !== null) {
        rawFragment = decodedFrag;
      }
    }
    const rawCode = rawFragment.trim() || (parsed.searchParams.get('code') ?? '').trim();
    if (containsForbiddenLongTermSecret(rawCode)) {
      return invalid('long_term_secret_forbidden', '为保护凭证安全，不允许通过外部链接直接传递长期密钥');
    }
    if (
      !rawCode.startsWith(DIRECT_PAIR_CODE_PREFIX) ||
      rawCode.length < 16 ||
      rawCode.length > 256 ||
      !SAFE_CREDENTIAL_CODE_RE.test(rawCode)
    ) {
      return invalid('invalid_direct_pair_code', '直连配对链接缺少有效的一次性配对码');
    }

    const rawAddrs = parsed.searchParams.getAll('addr');
    const safeEndpoints = filterSafeDirectEndpoints(
      rawAddrs.map((addr) => ({
        kind: classifyDirectEndpointKind(addr),
        addr: addr.trim(),
      })),
    );
    if (safeEndpoints.length === 0) {
      return invalid('no_safe_direct_addrs', '直连配对链接不包含任何安全可用的候选设备地址');
    }

    const label = sanitizeShortLabel(parsed.searchParams.get('label') ?? '', 64);
    if (containsForbiddenLongTermSecret(label)) {
      return invalid('long_term_secret_forbidden', '为保护凭证安全，不允许通过外部链接直接传递长期密钥');
    }

    return {
      kind: 'direct_pair',
      daemonId,
      certSha256,
      addrs: safeEndpoints.map((ep) => ep.addr),
      pairCode: rawCode,
      codePrefix: formatMaskedDirectPairCodePrefix(rawCode),
      ...(label ? { label } : {}),
    };
  }

  // 3. verdor://connect
  if (host === 'connect') {
    if (normalizedPath !== '') {
      return invalid('unknown_connect_path', '不支持的设备连接链接路径');
    }
    const rawMode = (parsed.searchParams.get('mode') ?? 'direct').trim().toLowerCase();
    if (rawMode !== 'direct' && rawMode !== 'hub') {
      return invalid('invalid_connect_mode', '不支持的连接模式参数');
    }
    const rawEndpoint =
      (parsed.searchParams.get('endpoint') ?? '').trim() ||
      (rawMode === 'hub' ? (parsed.searchParams.get('hub') ?? '').trim() : '');

    let safeEndpoint: string | undefined;
    if (rawMode === 'hub') {
      if (!rawEndpoint) {
        return invalid('missing_connect_hub', '连接链接缺少目标 VerdorHub 服务地址');
      }
      const validatedHub = validateSafeHubUrlParam(rawEndpoint);
      if (!validatedHub) {
        return invalid('invalid_connect_hub', '链接中的服务地址无效或未使用安全 HTTPS 连接');
      }
      safeEndpoint = validatedHub;
    } else {
      if (!rawEndpoint) {
        return invalid('missing_connect_endpoint', '连接链接缺少目标设备地址');
      }
      const validatedDirect = validateDirectEndpointParam(rawEndpoint);
      if (!validatedDirect) {
        return invalid('invalid_connect_endpoint', '连接链接中的目标设备地址无效或不安全');
      }
      safeEndpoint = validatedDirect;
    }

    const rawFingerprint = (parsed.searchParams.get('fingerprint') ?? '').trim();
    let fingerprint: string | undefined;
    if (rawFingerprint) {
      if (!SAFE_FINGERPRINT_RE.test(rawFingerprint)) {
        return invalid('invalid_fingerprint', '连接链接中的证书指纹格式无效');
      }
      fingerprint = rawFingerprint;
    }

    const label = sanitizeShortLabel(parsed.searchParams.get('label') ?? '', 64);
    if (
      containsForbiddenLongTermSecret(safeEndpoint) ||
      containsForbiddenLongTermSecret(label)
    ) {
      return invalid('long_term_secret_forbidden', '为保护凭证安全，不允许通过外部链接直接传递长期密钥');
    }
    return {
      kind: 'connect',
      mode: rawMode,
      ...(safeEndpoint ? { endpoint: safeEndpoint } : {}),
      ...(fingerprint ? { fingerprint } : {}),
      ...(label ? { label } : {}),
    };
  }

  // 4. verdor://session/<sessionId>
  if (host === 'session') {
    const sessionId = extractSingleEntitySegment(normalizedPath);
    if (!sessionId) {
      return invalid('invalid_session_id', '无法识别目标对话标识');
    }
    const nodeId = validateOptionalEntityId(parsed.searchParams.get('node_id'));
    if (nodeId === null) {
      return invalid('invalid_node_id', '链接中的设备标识格式无效');
    }
    const approvalId = validateOptionalEntityId(parsed.searchParams.get('approval_id'));
    if (approvalId === null) {
      return invalid('invalid_approval_id', '链接中的审批项标识格式无效');
    }
    return {
      kind: 'session',
      sessionId,
      ...(nodeId ? { nodeId } : {}),
      ...(approvalId ? { approvalId } : {}),
    };
  }

  // 5. verdor://artifact/<artifactId>
  if (host === 'artifact') {
    const artifactId = extractSingleEntitySegment(normalizedPath);
    if (!artifactId) {
      return invalid('invalid_artifact_id', '无法识别目标内容标识');
    }
    const sessionId = validateOptionalEntityId(parsed.searchParams.get('session_id'));
    if (sessionId === null) {
      return invalid('invalid_session_id', '链接中的对话标识格式无效');
    }
    const nodeId = validateOptionalEntityId(parsed.searchParams.get('node_id'));
    if (nodeId === null) {
      return invalid('invalid_node_id', '链接中的设备标识格式无效');
    }
    return {
      kind: 'artifact',
      artifactId,
      ...(sessionId ? { sessionId } : {}),
      ...(nodeId ? { nodeId } : {}),
    };
  }

  return invalid('unknown_action', '暂不支持打开此类外部链接');
}

// ==============================
// 导出主进程 DeepLinkController 状态控制器
// ==============================

/**
 * `[Main]` 管理 `verdor://` 冷热启动队列、主进程零明文配对暂存槽与安全分发的核心控制器。
 */
export class DeepLinkController {
  private onFocusWindow?: () => void;
  private onBroadcast?: (event: VerdorDeepLinkEvent) => void;
  private isRendererReady: () => boolean;
  private onOAuthCallback?: (payload: OAuthDeepLinkCallbackPayload) => { handled: boolean } | boolean;
  private onConfirmHubPair?: (
    hubUrl: string,
    pairingCode: string,
    clientName?: string,
  ) => Promise<HubSessionSummary>;
  private onConfirmDirectPair?: (pairUri: string, alias?: string) => Promise<DeviceRecord>;
  private readonly now: () => number;
  private readonly pairSecretTtlMs: number;
  private readonly logger: DeepLinkLogger;

  private rendererAttached = false;
  private readonly pendingQueue: VerdorDeepLinkEvent[] = [];
  private readonly pendingPairSecrets = new Map<string, PendingPairSecretEntry>();
  private readonly pendingDirectPairSecrets = new Map<string, PendingDirectPairSecretEntry>();

  constructor(options: DeepLinkControllerOptions = {}) {
    this.onFocusWindow = options.onFocusWindow;
    this.onBroadcast = options.onBroadcast;
    this.isRendererReady = options.isRendererReady ?? (() => false);
    this.onOAuthCallback = options.onOAuthCallback;
    this.onConfirmHubPair = options.onConfirmHubPair;
    this.onConfirmDirectPair = options.onConfirmDirectPair;
    this.now = options.now ?? (() => Date.now());
    this.pairSecretTtlMs =
      options.pairSecretTtlMs && options.pairSecretTtlMs > 0
        ? options.pairSecretTtlMs
        : DEFAULT_PAIR_SECRET_TTL_MS;
    this.logger = options.logger ?? { info: logMainInfo, warn: logMainWarn };
  }

  /** 绑定聚焦主窗口回调（通常在 `app.whenReady()` 创建 `WindowManager` 后设置）。 */
  public setFocusWindowHandler(fn: () => void): void {
    this.onFocusWindow = fn;
  }

  /** 绑定向渲染窗口广播事件回调。 */
  public setBroadcastHandler(fn: (event: VerdorDeepLinkEvent) => void): void {
    this.onBroadcast = fn;
  }

  /** 绑定检测渲染窗口是否就绪的回调函数。 */
  public setRendererReadyCheck(fn: () => boolean): void {
    this.isRendererReady = fn;
  }

  /** 绑定主进程 OAuth2 自定义协议回调处理函数。 */
  public setOAuthCallbackHandler(
    fn: (payload: OAuthDeepLinkCallbackPayload) => { handled: boolean } | boolean,
  ): void {
    this.onOAuthCallback = fn;
  }

  /** 绑定用户确认配对后主进程直接兑牌的处理函数。 */
  public setHubPairHandler(
    fn: (hubUrl: string, pairingCode: string, clientName?: string) => Promise<HubSessionSummary>,
  ): void {
    this.onConfirmHubPair = fn;
  }

  /** 绑定用户确认离线直连配对后主进程消费链接并接入设备的处理函数。 */
  public setDirectPairHandler(
    fn: (pairUri: string, alias?: string) => Promise<DeviceRecord>,
  ): void {
    this.onConfirmDirectPair = fn;
  }

  /** 标记渲染窗口已关闭或重载，后续入站事件自动暂存直至新渲染实例完成 `takePending()` 握手。 */
  public markRendererDetached(): void {
    this.rendererAttached = false;
  }

  /**
   * 扫描进程启动参数或 `second-instance` 的 `argv` 数组，若存在 `verdor://` 参数则交由 {@link handleRawUrl} 处理。
   */
  public handleArgv(argv: readonly string[]): boolean {
    const found = extractVerdorDeepLinkFromArgv(argv);
    if (!found) {
      return false;
    }
    this.handleRawUrl(found);
    return true;
  }

  /**
   * 统一处理来自 `open-url`、冷启动 `argv` 或 `second-instance` 的原始 `verdor://` 字符串。
   *
   * @remarks
   * 日志中严禁打印原始 URI、完整 `vhubn_` 临时配对码或 `vhuba_` 授权码。
   */
  public handleRawUrl(rawUrl: string): ParsedVerdorDeepLink {
    this.pruneExpiredPairSecrets();
    const parsed = parseVerdorDeepLink(rawUrl);

    if (parsed.kind === 'invalid') {
      this.logger.warn('deep-link', 'Rejected malformed or disallowed verdor:// URI', {
        code: parsed.code,
        rawLength: String(rawUrl ?? '').length,
      });
      this.onFocusWindow?.();
      this.dispatchToRenderer({
        kind: 'rejected',
        reason: parsed.reason,
      });
      return parsed;
    }

    if (parsed.kind === 'oauth_callback') {
      this.onFocusWindow?.();
      const rawRes = this.onOAuthCallback?.({
        code: parsed.code,
        state: parsed.state,
        error: parsed.error,
        errorDescription: parsed.errorDescription,
      });
      const handled = typeof rawRes === 'boolean' ? rawRes : Boolean(rawRes?.handled);
      this.logger.info('deep-link', 'Processed verdor://oauth/callback in main process', {
        hasError: Boolean(parsed.error),
        handled,
      });
      if (!handled && !parsed.error) {
        this.dispatchToRenderer({
          kind: 'rejected',
          reason: '未找到正在进行的账号登录请求，请返回幽篁重新发起登录。',
        });
      }
      return parsed;
    }

    const requestId = crypto.randomUUID();
    let sanitizedEvent: VerdorDeepLinkEvent;

    switch (parsed.kind) {
      case 'hub_pair': {
        this.pendingPairSecrets.set(requestId, {
          hubUrl: parsed.hubUrl,
          pairingCode: parsed.pairingCode,
          label: parsed.label,
          expiresAtMs: this.now() + this.pairSecretTtlMs,
        });
        sanitizedEvent = {
          kind: 'hub_pair',
          requestId,
          hubUrl: parsed.hubUrl,
          codePrefix: parsed.codePrefix,
          ...(parsed.label ? { label: parsed.label } : {}),
        };
        this.logger.info('deep-link', 'Queued sanitized verdor://hub/pair confirmation', {
          kind: parsed.kind,
          hubHost: extractSafeHostForLog(parsed.hubUrl),
          codePrefix: parsed.codePrefix,
        });
        break;
      }
      case 'direct_pair': {
        this.pendingDirectPairSecrets.set(requestId, {
          daemonId: parsed.daemonId,
          certSha256: parsed.certSha256,
          addrs: [...parsed.addrs],
          pairCode: parsed.pairCode,
          label: parsed.label,
          expiresAtMs: this.now() + this.pairSecretTtlMs,
        });
        sanitizedEvent = {
          kind: 'direct_pair',
          requestId,
          daemonId: parsed.daemonId,
          certSha256: parsed.certSha256,
          addrs: [...parsed.addrs],
          codePrefix: parsed.codePrefix,
          ...(parsed.label ? { label: parsed.label } : {}),
        };
        this.logger.info('deep-link', 'Queued sanitized verdor://direct/pair confirmation', {
          kind: parsed.kind,
          daemonId: parsed.daemonId,
          addrCount: parsed.addrs.length,
          codePrefix: parsed.codePrefix,
        });
        break;
      }
      case 'hub_login': {
        sanitizedEvent = {
          kind: 'hub_login',
          requestId,
          hubUrl: parsed.hubUrl,
        };
        this.logger.info('deep-link', 'Queued verdor://hub/login confirmation', {
          kind: parsed.kind,
          hubHost: extractSafeHostForLog(parsed.hubUrl),
        });
        break;
      }
      case 'connect': {
        sanitizedEvent = {
          kind: 'connect',
          requestId,
          mode: parsed.mode,
          ...(parsed.endpoint ? { endpoint: parsed.endpoint } : {}),
          ...(parsed.fingerprint ? { fingerprint: parsed.fingerprint } : {}),
          ...(parsed.label ? { label: parsed.label } : {}),
        };
        this.logger.info('deep-link', 'Queued verdor://connect confirmation', {
          kind: parsed.kind,
          mode: parsed.mode,
        });
        break;
      }
      case 'session': {
        sanitizedEvent = {
          kind: 'session',
          requestId,
          sessionId: parsed.sessionId,
          ...(parsed.nodeId ? { nodeId: parsed.nodeId } : {}),
          ...(parsed.approvalId ? { approvalId: parsed.approvalId } : {}),
        };
        this.logger.info('deep-link', 'Dispatched verdor://session navigation', {
          kind: parsed.kind,
          hasNodeId: Boolean(parsed.nodeId),
          hasApprovalId: Boolean(parsed.approvalId),
        });
        break;
      }
      case 'artifact': {
        sanitizedEvent = {
          kind: 'artifact',
          requestId,
          artifactId: parsed.artifactId,
          ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
          ...(parsed.nodeId ? { nodeId: parsed.nodeId } : {}),
        };
        this.logger.info('deep-link', 'Dispatched verdor://artifact navigation', {
          kind: parsed.kind,
          hasSessionId: Boolean(parsed.sessionId),
          hasNodeId: Boolean(parsed.nodeId),
        });
        break;
      }
    }

    this.onFocusWindow?.();
    this.dispatchToRenderer(sanitizedEvent);
    return parsed;
  }

  /**
   * 渲染层挂载完成时调用：原子取出并清空待消费事件队列，同时将渲染层标记为已就绪可接收热推送。
   */
  public takePending(): VerdorDeepLinkEvent[] {
    this.pruneExpiredPairSecrets();
    this.rendererAttached = true;
    if (this.pendingQueue.length === 0) {
      return [];
    }
    return this.pendingQueue.splice(0, this.pendingQueue.length);
  }

  /**
   * 用户在确认弹窗点击确认后，由主进程按 `requestId` 取出并立即销毁 `vhubn_` 暂存槽，直接发起节点配对兑牌。
   */
  public async confirmHubPair(requestId: string, clientName?: string): Promise<HubSessionSummary> {
    this.pruneExpiredPairSecrets();
    const id = String(requestId ?? '').trim();
    if (!id) {
      throw new Error('缺少配对请求标识，请重新点击配对链接。');
    }
    const entry = this.pendingPairSecrets.get(id);
    if (!entry) {
      throw new Error('该一次性配对请求已失效或已处理，请重新从 VerdorHub 发起配对。');
    }

    // 单次消费即销毁并覆写内存字段，无论后续兑牌成功与否都不允许重放
    const hubUrl = entry.hubUrl;
    const pairingCode = entry.pairingCode;
    const fallbackLabel = entry.label;
    const expiresAtMs = entry.expiresAtMs;
    this.wipeAndDeletePairSecret(id, entry);

    if (this.now() > expiresAtMs) {
      throw new Error('该一次性配对请求已过期，请前往 VerdorHub 重新生成配对链接。');
    }
    if (!this.onConfirmHubPair) {
      throw new Error('当前服务尚未准备就绪，请稍后重试。');
    }

    const resolvedName = (clientName ?? '').trim() || fallbackLabel || undefined;
    return this.onConfirmHubPair(hubUrl, pairingCode, resolvedName);
  }

  /**
   * 用户在离线直连配对弹窗点击确认后，由主进程按 `requestId` 原子取出并销毁 `vpair_` 暂存槽，
   * 经 `ConnectionManager.consumeDirectPairLink` 换发长期直连凭据并接入设备。
   */
  public async confirmDirectPair(requestId: string, alias?: string): Promise<DeviceRecord> {
    this.pruneExpiredPairSecrets();
    const id = String(requestId ?? '').trim();
    if (!id) {
      throw new Error('缺少直连配对请求标识，请重新打开配对链接。');
    }
    const entry = this.pendingDirectPairSecrets.get(id);
    if (!entry) {
      throw new Error('该一次性直连配对请求已失效或已处理，请重新生成直连配对链接。');
    }

    // 单次消费即销毁并覆写内存字段，无论后续换牌成功与否都不允许重放
    const daemonId = entry.daemonId;
    const certSha256 = entry.certSha256;
    const addrs = [...entry.addrs];
    const pairCode = entry.pairCode;
    const fallbackLabel = entry.label;
    const expiresAtMs = entry.expiresAtMs;
    this.wipeAndDeleteDirectPairSecret(id, entry);

    if (this.now() > expiresAtMs) {
      throw new Error('该一次性直连配对请求已过期，请重新生成直连配对链接。');
    }
    if (!this.onConfirmDirectPair) {
      throw new Error('当前服务尚未准备就绪，请稍后重试。');
    }

    const params = new URLSearchParams();
    params.set('id', daemonId);
    params.set('fp', certSha256);
    for (const addr of addrs) {
      params.append('addr', addr);
    }
    if (fallbackLabel) {
      params.set('label', fallbackLabel);
    }
    const reconstructedUri = `${VERDOR_DEEP_LINK_SCHEME}://direct/pair?${params.toString()}#${pairCode}`;
    const resolvedAlias = (alias ?? '').trim() || fallbackLabel || undefined;
    return this.onConfirmDirectPair(reconstructedUri, resolvedAlias);
  }

  /**
   * 用户取消或关闭确认弹窗时销毁指定 `requestId` 的暂存槽并覆写清零。
   */
  public dismiss(requestId: string): void {
    const id = String(requestId ?? '').trim();
    if (!id) return;
    const entry = this.pendingPairSecrets.get(id);
    if (entry) {
      this.wipeAndDeletePairSecret(id, entry);
    }
    const directEntry = this.pendingDirectPairSecrets.get(id);
    if (directEntry) {
      this.wipeAndDeleteDirectPairSecret(id, directEntry);
    }
    const queueIndex = this.pendingQueue.findIndex(
      (evt) => evt.kind !== 'rejected' && evt.requestId === id,
    );
    if (queueIndex >= 0) {
      this.pendingQueue.splice(queueIndex, 1);
    }
  }

  /**
   * 返回当前暂存槽数量（仅供单元测试校验单次消费清零与退出清理）。
   */
  public getPendingPairSecretCount(): number {
    this.pruneExpiredPairSecrets();
    return this.pendingPairSecrets.size + this.pendingDirectPairSecrets.size;
  }

  /**
   * 返回当前直连一次性配对码暂存槽数量（供单元测试精确断言）。
   */
  public getPendingDirectPairSecretCount(): number {
    this.pruneExpiredPairSecrets();
    return this.pendingDirectPairSecrets.size;
  }

  /**
   * 应用退出阶段覆写清空全部内存暂存槽与事件队列。
   */
  public dispose(): void {
    this.rendererAttached = false;
    for (const [id, entry] of this.pendingPairSecrets.entries()) {
      this.wipeAndDeletePairSecret(id, entry);
    }
    this.pendingPairSecrets.clear();
    for (const [id, entry] of this.pendingDirectPairSecrets.entries()) {
      this.wipeAndDeleteDirectPairSecret(id, entry);
    }
    this.pendingDirectPairSecrets.clear();
    this.pendingQueue.length = 0;
  }

  private dispatchToRenderer(event: VerdorDeepLinkEvent): void {
    if (this.rendererAttached && this.isRendererReady() && this.onBroadcast) {
      this.onBroadcast(event);
      return;
    }
    if (this.pendingQueue.length >= MAX_PENDING_DEEP_LINK_EVENTS) {
      const evicted = this.pendingQueue.shift();
      if (evicted && evicted.kind === 'hub_pair') {
        const entry = this.pendingPairSecrets.get(evicted.requestId);
        if (entry) {
          this.wipeAndDeletePairSecret(evicted.requestId, entry);
        }
      } else if (evicted && evicted.kind === 'direct_pair') {
        const entry = this.pendingDirectPairSecrets.get(evicted.requestId);
        if (entry) {
          this.wipeAndDeleteDirectPairSecret(evicted.requestId, entry);
        }
      }
    }
    this.pendingQueue.push(event);
  }

  private pruneExpiredPairSecrets(): void {
    const current = this.now();
    for (const [id, entry] of this.pendingPairSecrets.entries()) {
      if (current > entry.expiresAtMs) {
        this.wipeAndDeletePairSecret(id, entry);
      }
    }
    for (const [id, entry] of this.pendingDirectPairSecrets.entries()) {
      if (current > entry.expiresAtMs) {
        this.wipeAndDeleteDirectPairSecret(id, entry);
      }
    }
  }

  private wipeAndDeletePairSecret(id: string, entry: PendingPairSecretEntry): void {
    entry.pairingCode = '';
    entry.hubUrl = '';
    entry.label = undefined;
    this.pendingPairSecrets.delete(id);
  }

  private wipeAndDeleteDirectPairSecret(id: string, entry: PendingDirectPairSecretEntry): void {
    entry.pairCode = '';
    entry.daemonId = '';
    entry.certSha256 = '';
    entry.addrs.length = 0;
    entry.label = undefined;
    this.pendingDirectPairSecrets.delete(id);
  }
}

// ==============================
// 私有正则常量与输入白名单校验辅助
// ==============================

// eslint-disable-next-line no-control-regex
const CONTROL_OR_BACKSLASH_RE = /[\u0000-\u001F\u007F\\]/;
const PATH_TRAVERSAL_RE = /(?:^|\/)\.\.(?:\/|$)|%2e%2e/i;
const LONG_TERM_TOKEN_RE = /(?:vhub|vdir)_[A-Za-z0-9_.-]+/i;
const STRICT_SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const JWT_PAYLOAD_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/;
const SAFE_CREDENTIAL_CODE_RE = /^[A-Za-z0-9_.-]{8,256}$/;
const SAFE_STATE_RE = /^[A-Za-z0-9_.-]{4,256}$/;
const SAFE_ERROR_CODE_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const SAFE_ENTITY_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const SAFE_FINGERPRINT_RE = /^[0-9A-Fa-f:-]{8,96}$/;
const SAFE_HOST_PORT_RE = /^(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9.-]+)(?::(\d{1,5}))?$/;

function containsForbiddenLongTermSecret(value: string): boolean {
  if (!value) return false;
  if (LONG_TERM_TOKEN_RE.test(value) || JWT_PAYLOAD_RE.test(value)) {
    return true;
  }
  const decoded = safeDecodePath(value);
  if (decoded && decoded !== value) {
    return LONG_TERM_TOKEN_RE.test(decoded) || JWT_PAYLOAD_RE.test(decoded);
  }
  return false;
}

function invalid(code: string, reason: string): ParsedVerdorDeepLink {
  return { kind: 'invalid', code, reason };
}

function safeDecodePath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname || '');
  } catch {
    return null;
  }
}

function sanitizeShortLabel(raw: string, maxLen: number): string {
  return raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function validateSafeHubUrlParam(rawHub: string): string | null {
  if (!rawHub || CONTROL_OR_BACKSLASH_RE.test(rawHub)) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawHub);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  try {
    return assertSafeHubControlUrl(rawHub);
  } catch {
    return null;
  }
}

function validateDirectEndpointParam(rawEndpoint: string): string | null {
  if (!rawEndpoint || rawEndpoint.length > 512 || CONTROL_OR_BACKSLASH_RE.test(rawEndpoint)) {
    return null;
  }
  if (rawEndpoint.includes('://')) {
    return validateSafeHubUrlParam(rawEndpoint);
  }
  const match = SAFE_HOST_PORT_RE.exec(rawEndpoint);
  if (!match) {
    return null;
  }
  const hostPart = match[1];
  if (!hostPart || hostPart.includes('..') || hostPart === '.' || hostPart.startsWith('.') || hostPart.endsWith('.')) {
    return null;
  }
  if (match[2] !== undefined) {
    const portNum = Number.parseInt(match[2], 10);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return null;
    }
  }
  return rawEndpoint;
}

function extractSingleEntitySegment(normalizedPath: string): string | null {
  if (!normalizedPath.startsWith('/')) {
    return null;
  }
  const rest = normalizedPath.slice(1);
  if (!rest || rest.includes('/')) {
    return null;
  }
  if (!SAFE_ENTITY_ID_RE.test(rest) || containsForbiddenLongTermSecret(rest)) {
    return null;
  }
  return rest;
}

function validateOptionalEntityId(raw: string | null): string | undefined | null {
  if (raw === null) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!SAFE_ENTITY_ID_RE.test(trimmed) || containsForbiddenLongTermSecret(trimmed)) {
    return null;
  }
  return trimmed;
}

function extractSafeHostForLog(safeUrl: string): string {
  try {
    return new URL(safeUrl).host;
  } catch {
    return 'unknown';
  }
}
