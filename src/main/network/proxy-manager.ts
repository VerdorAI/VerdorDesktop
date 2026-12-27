/**
 * `[Main]` `VerdorDesktop` 主进程统一网络代理中枢、`createMainFetch()`（基于 `electron.net.request`）与
 * 三路 Electron Session 同步管理器（`design/0089`）。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，负责：
 * 1. 管理本机非密偏好（{@link DesktopStore}）与端点强绑定加密凭据（{@link ProxyCredentialsStore}）；
 * 2. 同步配置三路 Electron Session：`session.defaultSession`、`session.fromPartition('electron-updater', { cache: false })`
 *    与 `session.fromPartition('persist:verdor-preview')`（后者受 `applyToBrowser` 独立控制），
 *    并支持 `BrowserSurfaceManager` 动态注册扩展预览分区；
 * 3. 统一在 `app.on('login')`、`autoUpdater.on('login')` 与 `net.request` `'login'` 事件上实施
 *    `(host, port, authHash)` **2 次 `407` 熔断器**，防止 Chromium 认证死循环；
 * 4. 封装基于 **`electron.net.request`（`ClientRequest`）** 的标准 `fetch` 兼容函数 {@link createMainFetch}，
 *    根治 Electron 45.5.0 `net.fetch` 在 `redirect: 'manual'` 遇到 `302` 崩溃与 `407` 静默取消缺陷；
 * 5. 提供系统代理实时探测、Direct TLS 目标代理路由解析与离线可用的本机连通性测试（严守 `endpointKey` 防窃密）。
 */

import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { sanitizeDiagnosticText } from '../../shared/diagnostics/redact';
import { ERROR_REASONS } from '../../shared/types/error-reasons';
import {
  serializeStructuredIpcError,
  type ErrorWithStructuredInfo,
} from '../../shared/types/error-info';
import {
  buildProxyEndpointKey,
  DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES,
  normalizeNetworkProxyMode,
  normalizeNetworkProxyProtocol,
  normalizeProxyEndpoint,
  type DesktopNetworkProxyPreferences,
  type DetectedSystemProxySnapshotDto,
  type LocalNetworkProxyStateDto,
  type NetworkProxySettingsPatchInput,
  type NetworkProxySettingsSummaryDto,
  type ProxyEndpointDto,
  type TestNetworkProxyInput,
  type TestNetworkProxyResponseDto,
  type UpdateLocalNetworkProxyInput,
} from '../../shared/types/proxy';
import type { DesktopStore } from '../storage/desktop-store';
import type { ProxyCredentialsStore } from '../storage/proxy-credentials';
import { sanitizeNetworkProxyPreferences } from '../storage/store-sanitize';
import {
  openSocketViaProxy,
  ProxyTunnelError,
  type ResolvedProxyHop,
} from './proxy-tunnel';

// ==============================
// 导出常量、可注入 Electron 适配契约与主进程代理管理器
// ==============================

/** `electron-updater@6.8.11` 独立持有的下载 Session 分区名（`design/0089` P1 修复）。 */
export const ELECTRON_UPDATER_PARTITION = 'electron-updater';

/** 内置浏览器预览默认持有的持久化 Session 分区名。 */
export const PREVIEW_BROWSER_PARTITION = 'persist:verdor-preview';

/** 连通性测试默认公网探测目标 URL。 */
export const DEFAULT_PROXY_TEST_TARGET_URL = 'https://verdor.dev/update/api/v1/health';

/** 407 认证失败熔断阈值：同一请求或作用域连续提交凭据达到 2 次后第 3 次触发熔断取消。 */
export const MAX_PROXY_AUTH_STRIKES = 2;

/** `app.on('login')` 与 `autoUpdater.on('login')` 全局 407 熔断短去重窗口（5 秒）。 */
export const PROXY_LOGIN_BREAKER_WINDOW_MS = 5_000;

const AUTH_BREAKER_WINDOW_MS = PROXY_LOGIN_BREAKER_WINDOW_MS;
const SYSTEM_PROXY_CACHE_TTL_MS = 15_000;
const MAX_REDIRECT_HOPS = 20;

/** {@link ProxyManager.handleProxyLogin} 可选熔断作用域与窗口控制参数。 */
export interface ProxyLoginOptions {
  /** 请求/会话级熔断作用域键（如 `wc:<id>|<url>` 或 `updater:<seq>`），避免多并发首次正常 407 互相累加误熔断。 */
  readonly scopeKey?: string;
  /** 为 `true` 时跳过全局熔断表，由调用方（如 {@link createMainFetch}）按单请求实例级计数器熔断。 */
  readonly skipGlobalBreaker?: boolean;
  /** 可选覆盖全局熔断时间窗口（毫秒）。 */
  readonly windowMs?: number;
}

/** 与 Electron `ProxyConfig` 兼容的最小结构。 */
export interface ElectronProxyConfigLike {
  mode: 'direct' | 'system' | 'fixed_servers';
  proxyRules?: string;
  proxyBypassRules?: string;
}

/** 与 Electron `Session` 兼容的最小接口（便于纯 Node 单元测试注入）。 */
export interface ElectronSessionLike {
  setProxy(config: ElectronProxyConfigLike): Promise<void>;
  resolveProxy?(url: string): Promise<string>;
  closeAllConnections?(): Promise<void>;
}

/** 与 Electron `session` 模块兼容的最小接口。 */
export interface ElectronSessionModuleLike {
  readonly defaultSession: ElectronSessionLike;
  fromPartition(partition: string, options?: { cache?: boolean }): ElectronSessionLike;
}

/** 与 Electron `AuthInfo` 兼容的最小结构。 */
export interface ElectronAuthInfoLike {
  readonly isProxy?: boolean;
  readonly scheme?: string;
  readonly host?: string;
  readonly port?: number;
  readonly realm?: string;
}

/** 与 Electron `IncomingMessage` 兼容的最小接口。 */
export interface ElectronIncomingMessageLike extends EventEmitter {
  readonly statusCode: number;
  readonly statusMessage?: string;
  readonly headers: Record<string, string | string[]>;
  pause?(): void;
  resume?(): void;
}

/** 与 Electron `ClientRequest` 兼容的最小接口。 */
export interface ElectronClientRequestLike extends EventEmitter {
  setHeader(name: string, value: string): void;
  write(chunk: string | Buffer | Uint8Array): void;
  end(chunk?: string | Buffer | Uint8Array): void;
  abort(): void;
  followRedirect(): void;
}

/** 与 Electron `net` 模块兼容的最小接口。 */
export interface ElectronNetModuleLike {
  request(options: {
    method?: string;
    url: string;
    session?: ElectronSessionLike;
    redirect?: 'follow' | 'error' | 'manual';
  }): ElectronClientRequestLike;
}

/** 与 Electron `app` 模块兼容的最小接口。 */
export interface ElectronAppLike {
  isReady(): boolean;
  on(
    event: 'login',
    listener: (
      event: { preventDefault(): void },
      webContents: unknown,
      details: unknown,
      authInfo: ElectronAuthInfoLike,
      callback: (username?: string, password?: string) => void,
    ) => void,
  ): unknown;
  off?(
    event: 'login',
    listener: (...args: unknown[]) => void,
  ): unknown;
  removeListener?(
    event: 'login',
    listener: (...args: unknown[]) => void,
  ): unknown;
}

/** 注册到 {@link ProxyManager} 的 Electron Session 业务分类。 */
export type ManagedSessionKind = 'app' | 'browser';

/** {@link ProxyManager} 构造配置选项。 */
export interface ProxyManagerOptions {
  readonly store: DesktopStore;
  readonly credentials: ProxyCredentialsStore;
  readonly electronSession?: ElectronSessionModuleLike;
  readonly electronApp?: ElectronAppLike;
  readonly electronNet?: ElectronNetModuleLike;
  readonly fallbackFetch?: typeof globalThis.fetch;
  readonly env?: NodeJS.ProcessEnv;
  readonly hasActiveDownloads?: () => boolean;
  readonly now?: () => number;
}

/** {@link createMainFetch} 可选覆盖参数。 */
export interface CreateMainFetchOptions {
  readonly session?: ElectronSessionLike;
  readonly overrideCredential?: { readonly username: string; readonly password: string } | null;
}

/**
 * `[Main]` 管理本机桌面端网络代理配置、三路 Electron Session 同步、407 双次熔断、
 * `createMainFetch()`、系统探测与本地连通性测试的核心服务。
 */
export class ProxyManager extends EventEmitter {
  private readonly store: DesktopStore;
  private readonly credentials: ProxyCredentialsStore;
  private readonly injectedSession?: ElectronSessionModuleLike;
  private readonly injectedApp?: ElectronAppLike;
  private readonly injectedNet?: ElectronNetModuleLike;
  private readonly fallbackFetch: typeof globalThis.fetch;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;
  private hasActiveDownloadsFn: () => boolean;

  private readonly extraSessions = new Map<ElectronSessionLike, ManagedSessionKind>();
  private readonly authAttempts = new Map<string, { count: number; lastAtMs: number }>();
  private generation = 0;
  private coreRevision = 0;
  private lastDetectedSystem: DetectedSystemProxySnapshotDto = createEmptySystemSnapshot(0);
  private lastDetectedAtMs = 0;
  private uninstallAppLoginFn: (() => void) | null = null;
  private initialized = false;

  constructor(options: ProxyManagerOptions) {
    super();
    this.store = options.store;
    this.credentials = options.credentials;
    this.injectedSession = options.electronSession;
    this.injectedApp = options.electronApp;
    this.injectedNet = options.electronNet;
    this.fallbackFetch = options.fallbackFetch ?? globalThis.fetch.bind(globalThis);
    this.env = options.env ?? process.env;
    this.hasActiveDownloadsFn = options.hasActiveDownloads ?? (() => false);
    this.now = options.now ?? (() => Date.now());
  }

  /** 注册活跃下载判定回调（存在进行中的更新或引导下载时跳过 `closeAllConnections`）。 */
  public setActiveDownloadChecker(checker: () => boolean): void {
    this.hasActiveDownloadsFn = checker;
  }

  /**
   * 在 `app.whenReady()` 之后初始化：挂载 `app.on('login')`、同步三路 Electron Session 并探测系统代理。
   */
  public async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    this.installAppLoginListener();
    await this.syncAllSessions({ closeConnections: false });
    try {
      await this.detectLocalSystem(true);
    } catch {
      // 忽略启动期系统代理探测瞬时失败
    }
  }

  /** 释放事件监听与进程级 `app.on('login')` 钩子。 */
  public dispose(): void {
    this.uninstallAppLoginFn?.();
    this.uninstallAppLoginFn = null;
    this.extraSessions.clear();
    this.authAttempts.clear();
    this.initialized = false;
  }

  /** 读取当前保存在 `DesktopStore` 中的非密本机网络代理偏好。 */
  public getConfig(): DesktopNetworkProxyPreferences {
    const prefs = this.store.loadPreferences();
    return sanitizeNetworkProxyPreferences(
      prefs.networkProxy,
      DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES,
    );
  }

  /** 返回当前本机桌面端网络代理完整运行态快照（含脱敏认证状态与最新系统探测快照）。 */
  public getLocalState(): LocalNetworkProxyStateDto {
    const config = this.getConfig();
    const endpointKey = buildProxyEndpointKey(config);
    const cred = endpointKey ? this.credentials.getForEndpoint(endpointKey) : null;
    return {
      config,
      authConfigured: Boolean(cred && cred.password),
      credentialEndpointKey: cred ? cred.endpointKey : '',
      detectedSystem: this.lastDetectedSystem,
      generation: this.generation,
    };
  }

  /**
   * 注册一个额外的 Electron `Session`（如动态预览分区），并立即应用当前代理配置。
   * 返回幂等注销回调。
   */
  public registerSession(
    sess: ElectronSessionLike,
    kind: ManagedSessionKind = 'browser',
  ): () => void {
    if (!sess || typeof sess.setProxy !== 'function') {
      return () => undefined;
    }
    this.extraSessions.set(sess, kind);
    const proxyCfg = buildElectronProxyConfig(this.getConfig(), kind);
    void sess.setProxy(proxyCfg).catch(() => undefined);
    return () => {
      this.extraSessions.delete(sess);
    };
  }

  /**
   * 将当前代理配置同步应用至全部受管 Electron Session：
   * 1. `session.defaultSession` (`'app'`)；
   * 2. `session.fromPartition('electron-updater', { cache: false })` (`'app'`)；
   * 3. `session.fromPartition('persist:verdor-preview')` (`'browser'`，受 `applyToBrowser` 控制)；
   * 4. 所有通过 {@link registerSession} 登记的动态分区。
   */
  public async syncAllSessions(opts?: { readonly closeConnections?: boolean }): Promise<void> {
    const config = this.getConfig();
    const targets = new Map<ElectronSessionLike, ManagedSessionKind>();
    const electronSession = this.resolveElectronSession();

    if (electronSession) {
      if (electronSession.defaultSession) {
        targets.set(electronSession.defaultSession, 'app');
      }
      if (typeof electronSession.fromPartition === 'function') {
        try {
          const updaterSession = electronSession.fromPartition(ELECTRON_UPDATER_PARTITION, {
            cache: false,
          });
          if (updaterSession) {
            targets.set(updaterSession, 'app');
          }
        } catch {
          // 忽略测试桩或受限环境下分区构造异常
        }
        try {
          const previewSession = electronSession.fromPartition(PREVIEW_BROWSER_PARTITION);
          if (previewSession) {
            targets.set(previewSession, 'browser');
          }
        } catch {
          // 忽略测试桩或受限环境下分区构造异常
        }
      }
    }

    for (const [sess, kind] of this.extraSessions.entries()) {
      targets.set(sess, kind);
    }

    const shouldClose = Boolean(opts?.closeConnections) && !this.hasActiveDownloadsFn();

    await Promise.all(
      Array.from(targets.entries()).map(async ([sess, kind]) => {
        const proxyCfg = buildElectronProxyConfig(config, kind);
        await sess.setProxy(proxyCfg);
        if (shouldClose && typeof sess.closeAllConnections === 'function') {
          await sess.closeAllConnections();
        }
      }),
    );
  }

  /**
   * 更新本机桌面端网络代理配置与加密凭据，立即刷新三路 Session 并广播状态变更。
   *
   * @remarks
   * 严格执行 `design/0089 §5.1` 凭据安全防线：
   * 当既有手动代理保存了密码、本次修改了 `(protocol, host, port)` 且未传新 `password` 也未显式 `clearAuth: true`
   * 时，拒绝保存并抛出携带 `PROXY_AUTH_REENTER_REQUIRED` 的结构化错误，绝不跨主机复用旧密码。
   */
  public async updateLocalConfig(
    req: UpdateLocalNetworkProxyInput,
  ): Promise<LocalNetworkProxyStateDto> {
    const prev = this.getConfig();
    const prevEndpointKey = buildProxyEndpointKey(prev);
    const prevCred = prevEndpointKey ? this.credentials.getForEndpoint(prevEndpointKey) : null;

    const mergedRaw: DesktopNetworkProxyPreferences = {
      mode: req.mode !== undefined ? normalizeNetworkProxyMode(req.mode) : prev.mode,
      usePerProtocol:
        req.usePerProtocol !== undefined ? Boolean(req.usePerProtocol) : prev.usePerProtocol,
      unified: 'unified' in req ? (req.unified ?? null) : prev.unified,
      http: 'http' in req ? (req.http ?? null) : prev.http,
      https: 'https' in req ? (req.https ?? null) : prev.https,
      socks5: 'socks5' in req ? (req.socks5 ?? null) : prev.socks5,
      username:
        req.clearAuth === true
          ? ''
          : req.username !== undefined
            ? req.username
            : prev.username,
      bypassPrivateRanges:
        req.bypassPrivateRanges !== undefined
          ? Boolean(req.bypassPrivateRanges)
          : prev.bypassPrivateRanges,
      bypassList: req.bypassList !== undefined ? [...req.bypassList] : [...prev.bypassList],
      applyToHarnesses:
        req.applyToHarnesses !== undefined ? Boolean(req.applyToHarnesses) : prev.applyToHarnesses,
      applyToTerminal:
        req.applyToTerminal !== undefined ? Boolean(req.applyToTerminal) : prev.applyToTerminal,
      applyToBrowser:
        req.applyToBrowser !== undefined ? Boolean(req.applyToBrowser) : prev.applyToBrowser,
      updatedAtUnixMs: this.now(),
      pendingSyncToLocalDaemon:
        req.markPendingSync !== undefined
          ? Boolean(req.markPendingSync)
          : prev.pendingSyncToLocalDaemon,
    };

    const nextConfig = sanitizeNetworkProxyPreferences(mergedRaw, prev);
    const nextEndpointKey = buildProxyEndpointKey(nextConfig);

    const clearAuth = req.clearAuth === true;
    const hasNewPassword = typeof req.password === 'string' && req.password.length > 0;
    const endpointChanged =
      Boolean(prevEndpointKey) && Boolean(nextEndpointKey) && prevEndpointKey !== nextEndpointKey;

    if (
      !clearAuth &&
      !hasNewPassword &&
      Boolean(prevCred) &&
      endpointChanged &&
      nextConfig.mode === 'manual'
    ) {
      throw buildStructuredProxyError(
        ERROR_REASONS.PROXY_AUTH_REENTER_REQUIRED,
        '代理地址、协议或端口已变更，为保护凭据安全请重新输入密码或清除认证',
      );
    }

    if (clearAuth) {
      this.credentials.clear();
    } else if (hasNewPassword) {
      if (nextEndpointKey) {
        this.credentials.set({
          endpointKey: nextEndpointKey,
          username: nextConfig.username,
          password: req.password!,
          updatedAtUnixMs: nextConfig.updatedAtUnixMs,
        });
      }
    } else if (prevCred && nextEndpointKey && nextEndpointKey === prevEndpointKey) {
      if (req.username !== undefined && nextConfig.username !== prevCred.username) {
        this.credentials.set({
          endpointKey: nextEndpointKey,
          username: nextConfig.username,
          password: prevCred.password,
          updatedAtUnixMs: nextConfig.updatedAtUnixMs,
        });
      }
    } else if (!nextEndpointKey && nextConfig.mode === 'manual') {
      this.credentials.clear();
    }

    const coreChanged =
      !areCoreDesktopProxyPreferencesEqual(prev, nextConfig) || clearAuth || hasNewPassword;

    this.store.updatePreferences({ networkProxy: nextConfig });
    this.generation += 1;
    if (coreChanged) {
      this.coreRevision += 1;
    }
    this.resetAuthBreaker();
    await this.syncAllSessions({ closeConnections: true });

    const nextState = this.getLocalState();
    this.emit('stateChanged', nextState);
    return nextState;
  }

  /**
   * 返回仅在影响主网络栈的实质代理配置（`mode`/端点/认证/`bypass*`）变化时单调递增的版本号
   * （仅切换 `applyToBrowser` 不会递增，供 {@link ConnectionManager} 判定是否唤醒远端中继重连）。
   */
  public getCoreRevision(): number {
    return this.coreRevision;
  }

  /**
   * 标记本机待推标记已收敛（在成功推送至本机 Daemon 后调用，不递增 Session 抖动）。
   */
  public markSyncedToLocalDaemon(daemonUpdatedAtUnixMs?: number): LocalNetworkProxyStateDto {
    const current = this.getConfig();
    const nextUpdatedAt =
      typeof daemonUpdatedAtUnixMs === 'number' &&
      Number.isFinite(daemonUpdatedAtUnixMs) &&
      daemonUpdatedAtUnixMs > 0
        ? Math.max(current.updatedAtUnixMs, Math.floor(daemonUpdatedAtUnixMs))
        : current.updatedAtUnixMs;
    if (!current.pendingSyncToLocalDaemon && nextUpdatedAt === current.updatedAtUnixMs) {
      return this.getLocalState();
    }
    this.store.updatePreferences({
      networkProxy: {
        ...current,
        updatedAtUnixMs: nextUpdatedAt,
        pendingSyncToLocalDaemon: false,
      },
    });
    const state = this.getLocalState();
    this.emit('stateChanged', state);
    return state;
  }

  /**
   * 将来自本机 Daemon（`local_uds`）的权威代理配置收敛回写至本机桌面端，
   * 严格保留桌面专属 `applyToBrowser`，并同步本地安全读取的同机 `auth.json` 凭据。
   */
  public async applyConvergedFromLocalDaemon(
    summary: NetworkProxySettingsSummaryDto,
    daemonCred?: {
      readonly endpointKey: string;
      readonly username: string;
      readonly password: string;
    } | null,
  ): Promise<LocalNetworkProxyStateDto> {
    const prev = this.getConfig();
    const daemonUpdatedAt = Number(summary.updatedAtUnixMs || '0') || this.now();
    const nextConfig = sanitizeNetworkProxyPreferences(
      {
        mode: summary.mode,
        usePerProtocol: summary.usePerProtocol,
        unified: summary.unified,
        http: summary.http,
        https: summary.https,
        socks5: summary.socks5,
        username: summary.username,
        bypassPrivateRanges: summary.bypassPrivateRanges,
        bypassList: [...summary.bypassList],
        applyToHarnesses: summary.applyToHarnesses,
        applyToTerminal: summary.applyToTerminal,
        applyToBrowser: prev.applyToBrowser,
        updatedAtUnixMs: daemonUpdatedAt,
        pendingSyncToLocalDaemon: false,
      },
      prev,
    );

    const nextEndpointKey = buildProxyEndpointKey(nextConfig);
    const prevCred = buildProxyEndpointKey(prev)
      ? this.credentials.getForEndpoint(buildProxyEndpointKey(prev))
      : null;

    let credChanged = false;
    if (!summary.authConfigured) {
      if (this.credentials.getMetadata().configured) {
        this.credentials.clear();
        credChanged = true;
      }
    } else if (daemonCred && nextEndpointKey && daemonCred.endpointKey === nextEndpointKey && daemonCred.password) {
      const existing = this.credentials.getForEndpoint(nextEndpointKey);
      if (
        !existing ||
        existing.username !== daemonCred.username ||
        existing.password !== daemonCred.password
      ) {
        this.credentials.set({
          endpointKey: nextEndpointKey,
          username: daemonCred.username,
          password: daemonCred.password,
          updatedAtUnixMs: daemonUpdatedAt,
        });
        credChanged = true;
      }
    } else if (nextEndpointKey && !this.credentials.getForEndpoint(nextEndpointKey)) {
      if (this.credentials.getMetadata().configured) {
        this.credentials.clear();
        credChanged = true;
      }
    }

    const configChanged = !areDesktopProxyPreferencesEqual(prev, nextConfig);
    if (!configChanged && !credChanged) {
      if (prev.pendingSyncToLocalDaemon) {
        this.store.updatePreferences({
          networkProxy: { ...nextConfig, pendingSyncToLocalDaemon: false },
        });
      }
      return this.getLocalState();
    }

    const coreChanged =
      !areCoreDesktopProxyPreferencesEqual(prev, nextConfig) || credChanged;

    this.store.updatePreferences({ networkProxy: nextConfig });
    this.generation += 1;
    if (coreChanged) {
      this.coreRevision += 1;
    }
    this.resetAuthBreaker();
    await this.syncAllSessions({ closeConnections: Boolean(configChanged || prevCred !== null || credChanged) });

    const nextState = this.getLocalState();
    this.emit('stateChanged', nextState);
    return nextState;
  }

  /**
   * 构造推送至本机 Daemon `ConfigService.UpdateSettings` 所需的局部补丁（若当前端点存在匹配凭据则安全携带密码）。
   */
  public buildDaemonSyncPatch(
    daemonAuthConfigured = false,
  ): NetworkProxySettingsPatchInput {
    const config = this.getConfig();
    const endpointKey = buildProxyEndpointKey(config);
    const cred = endpointKey ? this.credentials.getForEndpoint(endpointKey) : null;
    return {
      mode: config.mode,
      usePerProtocol: config.usePerProtocol,
      unified: config.unified,
      http: config.http,
      https: config.https,
      socks5: config.socks5,
      username: cred ? cred.username : config.username,
      ...(cred?.password
        ? { password: cred.password }
        : daemonAuthConfigured
          ? { clearAuth: true }
          : {}),
      bypassPrivateRanges: config.bypassPrivateRanges,
      bypassList: [...config.bypassList],
      applyToHarnesses: config.applyToHarnesses,
      applyToTerminal: config.applyToTerminal,
    };
  }

  /**
   * 处理 `app.on('login')`、`autoUpdater.on('login')` 与 `net.request` `'login'` 代理认证挑战，
   * 按 `(host, port, authHash, scopeKey)` 实施 **2 次 `407` 熔断器**防止无限重试循环。
   *
   * @remarks
   * - 当调用方（如 {@link createMainFetch}）传入 `{ skipGlobalBreaker: true }` 时，跳过全局计数表，
   *   改由调用方维护单次 `ClientRequest` 实例级局部计数器，彻底杜绝并发正常请求首次 `407` 互相累加误熔断；
   * - 已触发熔断拒单分支严禁更新 `lastAtMs`，保证保留首次触发时间戳并在窗口到期后自动自愈。
   *
   * @returns 若已提交凭据返回 `true`；若非代理认证、无匹配凭据或已触发熔断取消返回 `false`
   */
  public handleProxyLogin(
    authInfo: ElectronAuthInfoLike | null | undefined,
    callback: (username?: string, password?: string) => void,
    overrideCredential?: { readonly username: string; readonly password: string } | null,
    loginOptions?: ProxyLoginOptions,
  ): boolean {
    if (!authInfo?.isProxy) {
      return false;
    }

    let cred: { readonly username: string; readonly password: string } | null = null;
    if (overrideCredential !== undefined) {
      cred = overrideCredential;
    } else {
      const config = this.getConfig();
      if (config.mode === 'manual') {
        const endpointKey = buildProxyEndpointKey(config);
        const stored = endpointKey ? this.credentials.getForEndpoint(endpointKey) : null;
        if (stored && matchesConfiguredManualHostPort(config, authInfo.host, authInfo.port)) {
          cred = { username: stored.username, password: stored.password };
        }
      }
    }

    if (!cred || !cred.password) {
      callback();
      return false;
    }

    if (loginOptions?.skipGlobalBreaker) {
      callback(cred.username, cred.password);
      return true;
    }

    const hostNorm = (authInfo.host ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    const portNorm = Number.isInteger(authInfo.port) ? authInfo.port! : 0;
    const authHash = crypto
      .createHash('sha256')
      .update(`${cred.username}\0${cred.password}`, 'utf8')
      .digest('hex')
      .slice(0, 16);
    const scopeNorm = (loginOptions?.scopeKey ?? '').trim();
    const breakerKey = scopeNorm
      ? `${hostNorm}:${portNorm}:${authHash}:${scopeNorm}`
      : `${hostNorm}:${portNorm}:${authHash}`;

    const nowMs = this.now();
    const windowMs =
      typeof loginOptions?.windowMs === 'number' &&
      Number.isFinite(loginOptions.windowMs) &&
      loginOptions.windowMs > 0
        ? loginOptions.windowMs
        : AUTH_BREAKER_WINDOW_MS;
    const prev = this.authAttempts.get(breakerKey);
    const withinWindow = Boolean(prev && nowMs - prev.lastAtMs <= windowMs);
    const effectiveCount = withinWindow ? prev!.count : 0;

    if (effectiveCount >= MAX_PROXY_AUTH_STRIKES) {
      // 已触发熔断拒单分支严禁更新 lastAtMs，保留既有时间戳以确保窗口到期自动自愈
      callback();
      return false;
    }

    if (this.authAttempts.size >= 128) {
      const pruneTtl = Math.max(windowMs, AUTH_BREAKER_WINDOW_MS);
      for (const [k, entry] of this.authAttempts.entries()) {
        if (nowMs - entry.lastAtMs > pruneTtl) {
          this.authAttempts.delete(k);
        }
      }
    }

    this.authAttempts.set(breakerKey, { count: effectiveCount + 1, lastAtMs: nowMs });
    callback(cred.username, cred.password);
    return true;
  }

  /**
   * 清空指定代理端点 `(host, port)` 的全局 407 认证失败计数（在请求获得非 `407` 响应后调用）；
   * 未传 `host` 时清空全部失败记录。
   */
  public clearAuthStrikes(host?: string, port?: number): void {
    const hostNorm = (host ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (!hostNorm) {
      this.authAttempts.clear();
      return;
    }
    const hasPort = typeof port === 'number' && Number.isInteger(port) && port > 0;
    const prefix = hasPort ? `${hostNorm}:${port}:` : `${hostNorm}:`;
    for (const key of this.authAttempts.keys()) {
      if (key.startsWith(prefix)) {
        this.authAttempts.delete(key);
      }
    }
  }

  /** 清空 407 认证熔断计数（在用户更新代理配置或凭据后自动调用）。 */
  public resetAuthBreaker(): void {
    this.authAttempts.clear();
  }

  /**
   * 挂载 Electron `app.on('login')` 全局代理认证拦截器（仅接管 `authInfo.isProxy === true`）。
   */
  public installAppLoginListener(): () => void {
    if (this.uninstallAppLoginFn) {
      return this.uninstallAppLoginFn;
    }
    const electronApp = this.resolveElectronApp();
    if (!electronApp || typeof electronApp.on !== 'function') {
      return () => undefined;
    }

    const listener = (
      event: { preventDefault(): void },
      webContents: unknown,
      details: unknown,
      authInfo: ElectronAuthInfoLike,
      callback: (username?: string, password?: string) => void,
    ) => {
      if (!authInfo?.isProxy) {
        return;
      }
      event.preventDefault();
      this.handleProxyLogin(authInfo, callback, undefined, {
        scopeKey: buildAppLoginScopeKey(webContents, details),
        windowMs: PROXY_LOGIN_BREAKER_WINDOW_MS,
      });
    };

    electronApp.on('login', listener);
    const uninstall = () => {
      if (typeof electronApp.off === 'function') {
        electronApp.off('login', listener as (...args: unknown[]) => void);
      } else if (typeof electronApp.removeListener === 'function') {
        electronApp.removeListener('login', listener as (...args: unknown[]) => void);
      }
      if (this.uninstallAppLoginFn === uninstall) {
        this.uninstallAppLoginFn = null;
      }
    };
    this.uninstallAppLoginFn = uninstall;
    return uninstall;
  }

  /**
   * 返回基于 `electron.net.request`（`ClientRequest`）的标准 `fetch` 兼容实现：
   * - `app.isReady()` 且 `net.request` 可用时经 Chromium 网络栈出网，支持 `redirect: 'manual'` 302 合成与 `407` 熔断；
   * - `app.isReady()` 为假或纯 Node 单测环境下自动回退 `fallbackFetch`（`globalThis.fetch`）。
   */
  public createMainFetch(options?: CreateMainFetchOptions): typeof globalThis.fetch {
    return createMainFetch(this, options);
  }

  /**
   * 探测本机操作系统/环境变量代理配置（结合环境快照与 `session.defaultSession.resolveProxy`）。
   */
  public async detectLocalSystem(forceRefresh = false): Promise<DetectedSystemProxySnapshotDto> {
    const nowMs = this.now();
    if (
      !forceRefresh &&
      this.lastDetectedAtMs > 0 &&
      nowMs - this.lastDetectedAtMs < SYSTEM_PROXY_CACHE_TTL_MS
    ) {
      return this.lastDetectedSystem;
    }

    const envSnapshot = detectSystemProxyFromEnv(this.env, nowMs);
    const electronSession = this.resolveElectronSession();
    const electronApp = this.resolveElectronApp();

    if (
      electronSession?.defaultSession &&
      typeof electronSession.defaultSession.resolveProxy === 'function' &&
      (!electronApp || electronApp.isReady())
    ) {
      try {
        const [httpsRaw, httpRaw] = await Promise.all([
          electronSession.defaultSession.resolveProxy('https://verdor.dev'),
          electronSession.defaultSession.resolveProxy('http://verdor.dev'),
        ]);
        const httpsHop = parseChromiumProxyString(httpsRaw);
        const httpHop = parseChromiumProxyString(httpRaw);

        const httpEp: ProxyEndpointDto | null =
          httpHop && httpHop.protocol !== 'socks5'
            ? { protocol: httpHop.protocol, host: httpHop.host, port: httpHop.port }
            : null;
        const httpsEp: ProxyEndpointDto | null =
          httpsHop && httpsHop.protocol !== 'socks5'
            ? { protocol: httpsHop.protocol, host: httpsHop.host, port: httpsHop.port }
            : null;
        const socksEp: ProxyEndpointDto | null =
          httpsHop?.protocol === 'socks5'
            ? { protocol: 'socks5', host: httpsHop.host, port: httpsHop.port }
            : httpHop?.protocol === 'socks5'
              ? { protocol: 'socks5', host: httpHop.host, port: httpHop.port }
              : null;

        if (httpEp || httpsEp || socksEp) {
          this.lastDetectedSystem = {
            source: 'electron_session',
            active: true,
            http: httpEp,
            https: httpsEp,
            socks5: socksEp,
            bypassEntries: envSnapshot.bypassEntries,
            pacDetected: false,
            pacUrlRedacted: '',
            detectedAtUnixMs: String(nowMs),
          };
          this.lastDetectedAtMs = nowMs;
          return this.lastDetectedSystem;
        }
      } catch {
        // Electron resolveProxy 失败时优雅回落环境变量探测
      }
    }

    this.lastDetectedSystem = envSnapshot;
    this.lastDetectedAtMs = nowMs;
    return this.lastDetectedSystem;
  }

  /**
   * 为 Direct TLS 远端目标 `(host, port)` 解析当前应使用的上游代理跳点；
   * 回环地址、`direct` 模式或命中绕过名单时返回 `null`（直连）。
   */
  public async resolveDirectTlsProxy(
    host: string,
    port: number,
  ): Promise<ResolvedProxyHop | null> {
    const cleanHost = host.trim().replace(/^\[|\]$/g, '');
    if (!cleanHost || isLoopbackHost(cleanHost)) {
      return null;
    }

    const config = this.getConfig();
    if (config.mode === 'direct') {
      return null;
    }

    if (config.mode === 'manual') {
      if (matchesProxyBypass(cleanHost, port, config.bypassPrivateRanges, config.bypassList)) {
        return null;
      }
      const ep = selectManualEndpointForScheme(config, 'https');
      if (!ep) {
        return null;
      }
      const endpointKey = buildProxyEndpointKey(config);
      const cred = endpointKey ? this.credentials.getForEndpoint(endpointKey) : null;
      return {
        protocol: ep.protocol,
        host: ep.host,
        port: ep.port,
        ...(cred?.password ? { username: cred.username, password: cred.password } : {}),
      };
    }

    // system 模式：优先调用 Electron Chromium 原生 resolveProxy（完整兼容 OS 系统代理与 PAC）
    const electronSession = this.resolveElectronSession();
    const electronApp = this.resolveElectronApp();
    if (
      electronSession?.defaultSession &&
      typeof electronSession.defaultSession.resolveProxy === 'function' &&
      (!electronApp || electronApp.isReady())
    ) {
      try {
        const probeUrl = `https://${formatUrlHost(cleanHost)}:${port}`;
        const raw = await electronSession.defaultSession.resolveProxy(probeUrl);
        return parseChromiumProxyString(raw);
      } catch {
        // 回落至环境变量解析
      }
    }

    if (matchesProxyBypass(cleanHost, port, config.bypassPrivateRanges, config.bypassList)) {
      return null;
    }
    const envSnap = detectSystemProxyFromEnv(this.env, this.now());
    if (matchesBypassListOnly(cleanHost, port, envSnap.bypassEntries)) {
      return null;
    }
    const envEp = envSnap.https ?? envSnap.http ?? envSnap.socks5;
    if (!envEp) {
      return null;
    }
    return { protocol: envEp.protocol, host: envEp.host, port: envEp.port };
  }

  /**
   * 使用本机桌面端网络栈执行代理连通性测试（支持离线冷启动与草稿覆盖，绝不篡改线上 Session 且严禁跨端点复用密码）。
   */
  public async testLocal(req?: TestNetworkProxyInput): Promise<TestNetworkProxyResponseDto> {
    const startedAt = this.now();
    const rawTarget = req?.targetUrl?.trim() || DEFAULT_PROXY_TEST_TARGET_URL;
    const timeoutMs = clampTestTimeoutMs(req?.timeoutMs);

    const validatedTarget = validatePublicProbeUrl(rawTarget);
    if (!validatedTarget.ok) {
      return {
        ok: false,
        latencyMs: 0,
        httpStatus: 0,
        effectiveMode: this.getConfig().mode,
        resolvedRoute: '',
        errorReason: ERROR_REASONS.PROXY_TARGET_REJECTED,
        message: '测试目标地址不受支持，仅允许探测公网 HTTP 或 HTTPS 地址',
        detail: validatedTarget.reason,
      };
    }

    const current = this.getConfig();
    const draft = req?.draftOverride ?? null;
    const candidate = draft ? mergeDraftPreferences(current, draft) : current;
    const savedEndpointKey = buildProxyEndpointKey(current);
    const candidateEndpointKey = buildProxyEndpointKey(candidate);

    // P0-4：草稿端点变化且未显式传入新密码时，严禁复用已保存密码
    let candidateCred: { readonly username: string; readonly password: string } | null = null;
    if (draft?.clearAuth === true) {
      candidateCred = null;
    } else if (typeof draft?.password === 'string' && draft.password.length > 0) {
      candidateCred = { username: candidate.username, password: draft.password };
    } else if (candidateEndpointKey && candidateEndpointKey === savedEndpointKey) {
      const stored = this.credentials.getForEndpoint(savedEndpointKey);
      if (stored?.password) {
        candidateCred = { username: stored.username, password: stored.password };
      }
    }

    const targetUrl = validatedTarget.url;
    const targetPort =
      targetUrl.port
        ? Number.parseInt(targetUrl.port, 10)
        : targetUrl.protocol === 'https:'
          ? 443
          : 80;
    const targetScheme = targetUrl.protocol === 'https:' ? 'https' : 'http';

    let proxyHop: ResolvedProxyHop | null = null;
    let resolvedRoute = 'direct';

    if (candidate.mode === 'direct') {
      proxyHop = null;
      resolvedRoute = 'direct';
    } else if (candidate.mode === 'manual') {
      if (
        matchesProxyBypass(
          targetUrl.hostname,
          targetPort,
          candidate.bypassPrivateRanges,
          candidate.bypassList,
        )
      ) {
        proxyHop = null;
        resolvedRoute = 'direct (bypass)';
      } else {
        const ep = selectManualEndpointForScheme(candidate, targetScheme);
        if (!ep) {
          return {
            ok: false,
            latencyMs: Math.max(0, this.now() - startedAt),
            httpStatus: 0,
            effectiveMode: candidate.mode,
            resolvedRoute: '',
            errorReason: ERROR_REASONS.PROXY_INVALID_HOST,
            message: '请先填写有效的代理服务器主机名与端口',
            detail: 'No valid manual proxy endpoint configured',
          };
        }
        proxyHop = {
          protocol: ep.protocol,
          host: ep.host,
          port: ep.port,
          ...(candidateCred ? { username: candidateCred.username, password: candidateCred.password } : {}),
        };
        resolvedRoute = `${ep.protocol}://${ep.host}:${ep.port}`;
      }
    } else {
      // system 模式：无草稿覆盖且 Electron 就绪时直接复用 createMainFetch 覆盖 PAC/系统代理
      if (!draft && this.canUseElectronNetRequest()) {
        const detected = await this.detectLocalSystem(false);
        const routeHint = formatDetectedSystemRoute(detected, targetScheme);
        try {
          const fetcher = this.createMainFetch();
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
          try {
            const resp = await fetcher(targetUrl.toString(), {
              method: 'GET',
              redirect: 'manual',
              signal: controller.signal,
            });
            await resp.body?.cancel().catch(() => undefined);
            const latencyMs = Math.max(0, this.now() - startedAt);
            if (resp.status === 407) {
              return {
                ok: false,
                latencyMs,
                httpStatus: 407,
                effectiveMode: candidate.mode,
                resolvedRoute: routeHint,
                errorReason: ERROR_REASONS.PROXY_AUTH_REQUIRED,
                message: '代理服务器拒绝认证，请检查用户名与密码后重试',
                detail: 'HTTP 407 Proxy Authentication Required',
              };
            }
            const ok = resp.status >= 200 && resp.status < 400;
            return {
              ok,
              latencyMs,
              httpStatus: resp.status,
              effectiveMode: candidate.mode,
              resolvedRoute: routeHint,
              errorReason: ok ? '' : ERROR_REASONS.PROXY_UNREACHABLE,
              message: ok ? '' : `HTTP ${resp.status}`,
              detail: '',
            };
          } finally {
            clearTimeout(timer);
          }
        } catch (err) {
          return classifyTestError(err, candidate.mode, routeHint, Math.max(0, this.now() - startedAt));
        }
      }

      proxyHop = await this.resolveDirectTlsProxy(targetUrl.hostname, targetPort);
      resolvedRoute = proxyHop
        ? `${proxyHop.protocol}://${proxyHop.host}:${proxyHop.port}`
        : 'direct';
    }

    try {
      const httpStatus = await probeHttpTargetDirectOrViaProxy(targetUrl, proxyHop, timeoutMs);
      const latencyMs = Math.max(0, this.now() - startedAt);
      if (httpStatus === 407) {
        return {
          ok: false,
          latencyMs,
          httpStatus: 407,
          effectiveMode: candidate.mode,
          resolvedRoute,
          errorReason: ERROR_REASONS.PROXY_AUTH_REQUIRED,
          message: '代理服务器拒绝认证，请检查用户名与密码后重试',
          detail: 'HTTP 407 Proxy Authentication Required',
        };
      }
      const ok = httpStatus >= 200 && httpStatus < 400;
      return {
        ok,
        latencyMs,
        httpStatus,
        effectiveMode: candidate.mode,
        resolvedRoute,
        errorReason: ok ? '' : ERROR_REASONS.PROXY_UNREACHABLE,
        message: ok ? '' : `HTTP ${httpStatus}`,
        detail: '',
      };
    } catch (err) {
      return classifyTestError(err, candidate.mode, resolvedRoute, Math.max(0, this.now() - startedAt));
    }
  }

  // ==============================
  // 内部 Electron 依赖解析辅助（供 createMainFetch 共享）
  // ==============================

  /** @internal */
  public canUseElectronNetRequest(): boolean {
    const netMod = this.resolveElectronNet();
    if (!netMod || typeof netMod.request !== 'function') {
      return false;
    }
    const appMod = this.resolveElectronApp();
    if (!appMod || typeof appMod.isReady !== 'function') {
      return false;
    }
    try {
      return Boolean(appMod.isReady());
    } catch {
      return false;
    }
  }

  /** @internal */
  public resolveElectronNet(): ElectronNetModuleLike | undefined {
    if (this.injectedNet) {
      return this.injectedNet;
    }
    return resolveAmbientElectronModule()?.net;
  }

  /** @internal */
  public resolveElectronSession(): ElectronSessionModuleLike | undefined {
    if (this.injectedSession) {
      return this.injectedSession;
    }
    return resolveAmbientElectronModule()?.session;
  }

  /** @internal */
  public resolveElectronApp(): ElectronAppLike | undefined {
    if (this.injectedApp) {
      return this.injectedApp;
    }
    return resolveAmbientElectronModule()?.app;
  }

  /** @internal */
  public getFallbackFetch(): typeof globalThis.fetch {
    return this.fallbackFetch;
  }
}

// ==============================
// 导出基于 electron.net.request 的 createMainFetch()
// ==============================

/**
 * `[Main]` 基于 `electron.net.request`（`ClientRequest`）构造标准 WHATWG `fetch` 兼容出网函数（P0-1 核心防线）。
 *
 * @remarks
 * - **严禁裸用 `electron.net.fetch`**：在 Electron 45.5.0 中 `net.fetch` 遇 `redirect: 'manual'` 返回 `302`
 *   必抛 `Redirect was cancelled`，且未绑定 `'login'` 时会静默取消 `407`；
 * - 本函数显式挂接 `req.on('login')`（接入 {@link ProxyManager.handleProxyLogin} 双次熔断器）与
 *   `req.on('redirect')`（`redirect: 'manual'` 合成含 `Location` 的标准 `3xx Response` 并立即 `req.abort()`）；
 * - 在 `app.isReady()` 为假或纯 Node 单测环境下优雅回退至 `fallbackFetch`（`globalThis.fetch`）。
 */
export function createMainFetch(
  proxyManager: ProxyManager,
  options?: CreateMainFetchOptions,
): typeof globalThis.fetch {
  return async function mainFetch(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    if (!proxyManager.canUseElectronNetRequest()) {
      return proxyManager.getFallbackFetch()(input, init);
    }

    const netMod = proxyManager.resolveElectronNet()!;
    const defaultSession = proxyManager.resolveElectronSession()?.defaultSession;
    const targetSession = options?.session ?? defaultSession;

    const reqObj = input instanceof Request ? input : null;
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (init?.method ?? reqObj?.method ?? 'GET').toUpperCase();
    const requestedRedirect: RequestRedirect = init?.redirect ?? reqObj?.redirect ?? 'follow';
    const signal = init?.signal ?? reqObj?.signal ?? undefined;

    if (signal?.aborted) {
      throw toAbortError(signal.reason);
    }

    const headers = collectRequestHeaders(reqObj?.headers, init?.headers);
    const bodyPayload = await normalizeRequestBody(init?.body ?? (reqObj && method !== 'GET' && method !== 'HEAD' ? reqObj.body : undefined));

    if (signal?.aborted) {
      throw toAbortError(signal.reason);
    }

    return new Promise<Response>((resolve, reject) => {
      const req = netMod.request({
        method,
        url,
        ...(targetSession ? { session: targetSession } : {}),
        redirect: 'manual',
      });

      for (const [k, v] of headers) {
        req.setHeader(k, v);
      }

      let settled = false;
      let redirectCount = 0;
      let requestAuthStrikes = 0;
      const challengedProxies = new Map<string, { readonly host: string; readonly port?: number }>();

      const clearChallengedProxies = () => {
        for (const entry of challengedProxies.values()) {
          proxyManager.clearAuthStrikes(entry.host, entry.port);
        }
        challengedProxies.clear();
      };

      const detachAbort = () => {
        if (signal) {
          signal.removeEventListener('abort', onPreResponseAbort);
        }
      };

      const resolveOnce = (resp: Response) => {
        if (settled) return;
        settled = true;
        detachAbort();
        resolve(resp);
      };

      const rejectOnce = (err: unknown) => {
        if (settled) return;
        settled = true;
        detachAbort();
        reject(err);
      };

      const onPreResponseAbort = () => {
        const abortErr = toAbortError(signal?.reason);
        rejectOnce(abortErr);
        try {
          req.abort();
        } catch {
          // 忽略中止异常
        }
      };

      if (signal) {
        signal.addEventListener('abort', onPreResponseAbort, { once: true });
      }

      req.on('login', (authInfo: ElectronAuthInfoLike, callback: (u?: string, p?: string) => void) => {
        if (!authInfo?.isProxy) {
          callback();
          return;
        }
        if (requestAuthStrikes >= MAX_PROXY_AUTH_STRIKES) {
          callback();
          return;
        }
        const submitted = proxyManager.handleProxyLogin(
          authInfo,
          callback,
          options?.overrideCredential,
          { skipGlobalBreaker: true },
        );
        if (submitted) {
          requestAuthStrikes += 1;
          const host = (authInfo.host ?? '').trim();
          if (host) {
            challengedProxies.set(`${host.toLowerCase()}:${authInfo.port ?? 0}`, {
              host,
              port: authInfo.port,
            });
          }
        }
      });

      req.on(
        'redirect',
        (
          statusCode: number,
          _method: string,
          redirectUrl: string,
          responseHeaders: Record<string, string | string[]>,
        ) => {
          if (settled) {
            return;
          }
          clearChallengedProxies();
          requestAuthStrikes = 0;
          if (requestedRedirect === 'manual') {
            const respHeaders = buildHeadersFromRecord(responseHeaders);
            if (redirectUrl) {
              respHeaders.set('location', redirectUrl);
            }
            const manualResp = new Response(null, {
              status: statusCode >= 300 && statusCode < 400 ? statusCode : 302,
              headers: respHeaders,
            });
            resolveOnce(manualResp);
            try {
              req.abort();
            } catch {
              // 忽略中止异常
            }
            return;
          }
          if (requestedRedirect === 'error') {
            rejectOnce(new TypeError(`Unexpected redirect (${statusCode}) when redirect mode is error`));
            try {
              req.abort();
            } catch {
              // 忽略中止异常
            }
            return;
          }
          redirectCount += 1;
          if (redirectCount > MAX_REDIRECT_HOPS) {
            rejectOnce(new TypeError(`Too many redirects (>${MAX_REDIRECT_HOPS})`));
            try {
              req.abort();
            } catch {
              // 忽略中止异常
            }
            return;
          }
          req.followRedirect();
        },
      );

      req.on('response', (incoming: ElectronIncomingMessageLike) => {
        if (settled) {
          incoming.resume?.();
          return;
        }

        const status = Number(incoming.statusCode) || 200;
        if (status !== 407) {
          clearChallengedProxies();
        }
        const statusText = typeof incoming.statusMessage === 'string' ? incoming.statusMessage : '';
        const respHeaders = buildHeadersFromRecord(incoming.headers);

        if (status === 204 || status === 205 || status === 304 || method === 'HEAD') {
          incoming.resume?.();
          resolveOnce(new Response(null, { status, statusText, headers: respHeaders }));
          return;
        }

        let streamClosed = false;
        let onStreamAbortRef: (() => void) | null = null;
        const bodyStream = new ReadableStream<Uint8Array>({
          start(controller) {
            let ended = false;
            const closeStream = () => {
              if (streamClosed) return;
              streamClosed = true;
              if (signal && onStreamAbortRef) {
                signal.removeEventListener('abort', onStreamAbortRef);
              }
              try {
                controller.close();
              } catch {
                // 忽略重复关闭
              }
            };
            const errorStream = (err: unknown) => {
              if (streamClosed) return;
              streamClosed = true;
              if (signal && onStreamAbortRef) {
                signal.removeEventListener('abort', onStreamAbortRef);
              }
              try {
                controller.error(err);
              } catch {
                // 忽略已关闭控制器异常
              }
            };
            const onStreamAbort = () => {
              errorStream(toAbortError(signal?.reason));
              try {
                req.abort();
              } catch {
                // 忽略中止异常
              }
            };
            onStreamAbortRef = onStreamAbort;

            if (signal) {
              if (signal.aborted) {
                onStreamAbort();
                return;
              }
              signal.addEventListener('abort', onStreamAbort, { once: true });
            }

            incoming.on('data', (chunk: Buffer | Uint8Array | string) => {
              if (streamClosed) return;
              const bytes =
                typeof chunk === 'string'
                  ? Buffer.from(chunk, 'utf8')
                  : chunk instanceof Uint8Array
                    ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
                    : new Uint8Array(Buffer.from(chunk));
              try {
                controller.enqueue(bytes);
                if ((controller.desiredSize ?? 1) <= 0) {
                  incoming.pause?.();
                }
              } catch {
                streamClosed = true;
              }
            });
            incoming.once('end', () => {
              ended = true;
              closeStream();
            });
            incoming.once('close', () => {
              if (!ended) {
                errorStream(new Error('Response stream closed prematurely before end'));
              } else {
                closeStream();
              }
            });
            incoming.once('error', errorStream);
            incoming.once('aborted', () => errorStream(toAbortError(signal?.reason)));
          },
          pull() {
            if (!streamClosed) {
              incoming.resume?.();
            }
          },
          cancel() {
            streamClosed = true;
            if (signal && onStreamAbortRef) {
              signal.removeEventListener('abort', onStreamAbortRef);
            }
            try {
              req.abort();
            } catch {
              // 忽略取消时中止异常
            }
          },
        });

        resolveOnce(new Response(bodyStream, { status, statusText, headers: respHeaders }));
      });

      req.on('error', (err: Error) => {
        rejectOnce(err);
      });

      req.on('abort', () => {
        rejectOnce(toAbortError(signal?.reason));
      });

      try {
        if (bodyPayload !== undefined) {
          req.end(bodyPayload);
        } else {
          req.end();
        }
      } catch (err) {
        rejectOnce(err);
      }
    });
  };
}

// ==============================
// 导出本机 Daemon auth.json 安全只读与规则纯函数辅助
// ==============================

/**
 * `[Main]` 同机安全只读 `~/.verdor/daemon/auth.json` 中的 `proxy` 凭据（用于本机双向收敛，零 gRPC 传密）。
 *
 * @remarks
 * 读取前严格校验目录与文件均非符号链接、POSIX 权限严格不大于 `0600`（无组/他读位）且属主匹配，
 * 且 `endpoint_key` 与 `expectedEndpointKey` 必须精确匹配。
 */
export function readLocalDaemonProxyAuthSafely(
  daemonDir: string,
  expectedEndpointKey: string,
  env: NodeJS.ProcessEnv = process.env,
): { readonly endpointKey: string; readonly username: string; readonly password: string } | null {
  const expectedKey = expectedEndpointKey.trim();
  if (!daemonDir.trim() || !expectedKey) {
    return null;
  }
  const resolvedDaemonDir = path.resolve(daemonDir);
  const parentDir = path.dirname(resolvedDaemonDir);
  const authFile = path.join(resolvedDaemonDir, 'auth.json');
  try {
    if (parentDir && parentDir !== resolvedDaemonDir) {
      const isDarwinSystemSymlink =
        process.platform === 'darwin' &&
        (parentDir === '/tmp' || parentDir === '/var' || parentDir === '/etc');
      const parentStat = fs.lstatSync(parentDir);
      if (parentStat.isSymbolicLink() && !isDarwinSystemSymlink) {
        return null;
      }
      if (!parentStat.isSymbolicLink() && !parentStat.isDirectory()) {
        return null;
      }
    }
    const dirStat = fs.lstatSync(resolvedDaemonDir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      return null;
    }
    const fileStat = fs.lstatSync(authFile);
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      return null;
    }
    if (process.platform !== 'win32') {
      if ((dirStat.mode & 0o077) !== 0) {
        return null;
      }
      if ((fileStat.mode & 0o077) !== 0) {
        return null;
      }
      if (typeof process.geteuid === 'function') {
        const euid = process.geteuid();
        if (euid !== 0 && (dirStat.uid !== euid || fileStat.uid !== euid)) {
          return null;
        }
      }
    }
    const raw = fs.readFileSync(authFile, 'utf8');
    const parsed = JSON.parse(raw) as {
      proxy?: { endpoint_key?: unknown; username?: unknown; password?: unknown };
    };
    const proxyAuth = parsed?.proxy;
    if (!proxyAuth || typeof proxyAuth !== 'object') {
      return null;
    }
    const fileKey = typeof proxyAuth.endpoint_key === 'string' ? proxyAuth.endpoint_key.trim() : '';
    if (fileKey !== expectedKey) {
      return null;
    }
    const username = typeof proxyAuth.username === 'string' ? proxyAuth.username.trim() : '';
    const rawPassword = typeof proxyAuth.password === 'string' ? proxyAuth.password : '';
    const password = resolveEnvPlaceholder(rawPassword, env);
    if (!password) {
      return null;
    }
    return { endpointKey: expectedKey, username, password };
  } catch {
    return null;
  }
}

/** 根据本机代理偏好与会话类型构造 Electron `Session.setProxy` 配置。 */
export function buildElectronProxyConfig(
  config: DesktopNetworkProxyPreferences,
  kind: ManagedSessionKind,
): ElectronProxyConfigLike {
  if (kind === 'browser' && !config.applyToBrowser) {
    return { mode: 'direct' };
  }
  if (config.mode === 'direct') {
    return { mode: 'direct' };
  }
  if (config.mode === 'system') {
    return { mode: 'system' };
  }

  let proxyRules = '';
  if (!config.usePerProtocol) {
    if (config.unified) {
      proxyRules = formatChromiumProxyUri(config.unified);
    }
  } else {
    const parts: string[] = [];
    if (config.http) {
      parts.push(`http=${formatChromiumProxyUri(config.http)}`);
    }
    const effectiveHttps = config.https ?? config.http;
    if (effectiveHttps) {
      parts.push(`https=${formatChromiumProxyUri(effectiveHttps)}`);
    }
    if (config.socks5) {
      parts.push(`socks=${formatChromiumProxyUri(config.socks5)}`);
    }
    proxyRules = parts.join(';');
  }

  if (!proxyRules) {
    return { mode: 'direct' };
  }

  const bypassSet = new Set<string>([
    'localhost',
    '*.localhost',
    '127.0.0.1',
    '127.0.0.0/8',
    '[::1]',
  ]);
  if (config.bypassPrivateRanges) {
    for (const rule of PRIVATE_BYPASS_RULES) {
      bypassSet.add(rule);
    }
  }
  for (const raw of config.bypassList) {
    const cleaned = raw.replace(/[\r\n\0,\s]/g, '').trim();
    if (!cleaned || cleaned.toLowerCase() === '<-loopback>') {
      continue;
    }
    if (cleaned.startsWith('.')) {
      const bare = cleaned.replace(/^\.+/, '');
      if (bare) {
        bypassSet.add(bare);
        bypassSet.add(`*.${bare}`);
      }
      continue;
    }
    bypassSet.add(cleaned);
  }

  return {
    mode: 'fixed_servers',
    proxyRules,
    proxyBypassRules: Array.from(bypassSet).join(','),
  };
}

/** 解析 Chromium `session.resolveProxy(url)` 返回的首个代理指令（`DIRECT` 返回 `null`）。 */
export function parseChromiumProxyString(raw: string): ResolvedProxyHop | null {
  const text = (raw ?? '').trim();
  if (!text) {
    return null;
  }
  for (const segment of text.split(';')) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    const kind = (parts[0] ?? '').toUpperCase();
    if (kind === 'DIRECT') {
      return null;
    }
    const hostPort = parts[1]?.trim() ?? '';
    if (!hostPort) continue;
    const parsed = parseHostPortLoose(hostPort);
    if (!parsed) continue;
    if (kind === 'PROXY' || kind === 'HTTP') {
      return { protocol: 'http', host: parsed.host, port: parsed.port };
    }
    if (kind === 'HTTPS') {
      return { protocol: 'https', host: parsed.host, port: parsed.port };
    }
    if (kind === 'SOCKS' || kind === 'SOCKS5' || kind === 'SOCKS4') {
      return { protocol: 'socks5', host: parsed.host, port: parsed.port };
    }
  }
  return null;
}

// ==============================
// 私有绕过规则、环境变量探测与连通性测试辅助
// ==============================

const PRIVATE_BYPASS_RULES = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  '100.64.0.0/10',
  'fc00::/7',
  'fe80::/10',
  '<local>',
] as const;

const ENV_PLACEHOLDER_RE = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;

function resolveEnvPlaceholder(raw: string, env: NodeJS.ProcessEnv): string {
  const m = ENV_PLACEHOLDER_RE.exec(raw.trim());
  if (!m) {
    return raw;
  }
  return env[m[1]!] ?? '';
}

function createEmptySystemSnapshot(nowMs: number): DetectedSystemProxySnapshotDto {
  return {
    source: 'none',
    active: false,
    http: null,
    https: null,
    socks5: null,
    bypassEntries: [],
    pacDetected: false,
    pacUrlRedacted: '',
    detectedAtUnixMs: String(nowMs),
  };
}

function formatChromiumProxyUri(ep: ProxyEndpointDto): string {
  const host = formatUrlHost(ep.host);
  return `${ep.protocol}://${host}:${ep.port}`;
}

function formatUrlHost(host: string): string {
  const clean = host.trim().replace(/^\[|\]$/g, '');
  return clean.includes(':') ? `[${clean}]` : clean;
}

function selectManualEndpointForScheme(
  config: DesktopNetworkProxyPreferences,
  scheme: 'http' | 'https',
): ProxyEndpointDto | null {
  if (!config.usePerProtocol) {
    return config.unified;
  }
  if (scheme === 'https') {
    return config.https ?? config.http ?? config.socks5;
  }
  return config.http ?? config.https ?? config.socks5;
}

function matchesConfiguredManualHostPort(
  config: DesktopNetworkProxyPreferences,
  rawHost?: string,
  rawPort?: number,
): boolean {
  const host = (rawHost ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const port = Number(rawPort ?? 0);
  if (!host || !port) {
    return false;
  }
  const endpoints = config.usePerProtocol
    ? [config.http, config.https, config.socks5]
    : [config.unified];
  return endpoints.some(
    (ep) =>
      Boolean(ep) &&
      ep!.host.trim().toLowerCase().replace(/^\[|\]$/g, '') === host &&
      ep!.port === port,
  );
}

function detectSystemProxyFromEnv(
  env: NodeJS.ProcessEnv,
  nowMs: number,
): DetectedSystemProxySnapshotDto {
  const httpRaw = env.HTTP_PROXY || env.http_proxy || '';
  const httpsRaw = env.HTTPS_PROXY || env.https_proxy || '';
  const allRaw = env.ALL_PROXY || env.all_proxy || '';
  const noProxyRaw = env.NO_PROXY || env.no_proxy || '';

  const parseEnvEp = (raw: string): ProxyEndpointDto | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
      ? trimmed
      : `http://${trimmed}`;
    try {
      const parsed = new URL(withScheme);
      const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
      if (
        scheme !== 'http' &&
        scheme !== 'https' &&
        scheme !== 'socks5' &&
        scheme !== 'socks5h' &&
        scheme !== 'socks'
      ) {
        return null;
      }
      const protocol = normalizeNetworkProxyProtocol(scheme);
      const host = parsed.hostname.replace(/^\[|\]$/g, '');
      const port = parsed.port
        ? Number.parseInt(parsed.port, 10)
        : protocol === 'https'
          ? 443
          : protocol === 'socks5'
            ? 1080
            : 80;
      return normalizeProxyEndpoint({ protocol, host, port });
    } catch {
      return null;
    }
  };

  let httpEp = parseEnvEp(httpRaw);
  let httpsEp = parseEnvEp(httpsRaw);
  let socks5Ep: ProxyEndpointDto | null = null;

  const allEp = parseEnvEp(allRaw);
  if (allEp) {
    if (allEp.protocol === 'socks5') {
      socks5Ep = allEp;
    } else {
      if (!httpEp) httpEp = allEp;
      if (!httpsEp) httpsEp = allEp;
    }
  }
  if (httpEp?.protocol === 'socks5') {
    socks5Ep = socks5Ep ?? httpEp;
    httpEp = null;
  }
  if (httpsEp?.protocol === 'socks5') {
    socks5Ep = socks5Ep ?? httpsEp;
    httpsEp = null;
  }

  const bypassEntries = noProxyRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const active = Boolean(httpEp || httpsEp || socks5Ep);

  return {
    source: active ? 'env' : 'none',
    active,
    http: httpEp,
    https: httpsEp,
    socks5: socks5Ep,
    bypassEntries,
    pacDetected: false,
    pacUrlRedacted: '',
    detectedAtUnixMs: String(nowMs),
  };
}

function parseHostPortLoose(raw: string): { host: string; port: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    if (end === -1 || trimmed[end + 1] !== ':') return null;
    const host = trimmed.slice(1, end);
    const port = Number.parseInt(trimmed.slice(end + 2), 10);
    return host && Number.isInteger(port) && port >= 1 && port <= 65535 ? { host, port } : null;
  }
  const idx = trimmed.lastIndexOf(':');
  if (idx <= 0) return null;
  const host = trimmed.slice(0, idx);
  const port = Number.parseInt(trimmed.slice(idx + 1), 10);
  return host && Number.isInteger(port) && port >= 1 && port <= 65535 ? { host, port } : null;
}

function isLoopbackHost(rawHost: string): boolean {
  const h = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h === '0:0:0:0:0:0:0:1') {
    return true;
  }
  if (net.isIPv4(h)) {
    return h.startsWith('127.');
  }
  return false;
}

function isPrivateOrNonPublicIp(rawHost: string): boolean {
  const h = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (isLoopbackHost(h)) {
    return true;
  }
  if (net.isIPv4(h)) {
    const parts = h.split('.').map((n) => Number.parseInt(n, 10));
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b! >= 16 && b! <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b! >= 64 && b! <= 127) return true;
    return false;
  }
  if (net.isIPv6(h)) {
    const normalized = h.split('%', 1)[0]!;
    if (
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true;
    }
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) {
        return isPrivateOrNonPublicIp(mapped);
      }
    }
  }
  return false;
}

function matchesProxyBypass(
  host: string,
  port: number,
  bypassPrivateRanges: boolean,
  bypassList: readonly string[],
): boolean {
  const cleanHost = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (isLoopbackHost(cleanHost)) {
    return true;
  }
  if (bypassPrivateRanges) {
    if (isPrivateOrNonPublicIp(cleanHost)) {
      return true;
    }
    if (!cleanHost.includes('.') || cleanHost.endsWith('.local') || cleanHost.endsWith('.internal')) {
      return true;
    }
  }
  return matchesBypassListOnly(cleanHost, port, bypassList);
}

function matchesBypassListOnly(
  cleanHost: string,
  port: number,
  bypassList: readonly string[],
): boolean {
  for (const rawEntry of bypassList) {
    const entry = rawEntry.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    if (entry === '<local>' && !cleanHost.includes('.')) return true;
    if (entry.includes('/') && net.isIPv4(cleanHost)) {
      if (ipv4InCidr(cleanHost, entry)) return true;
      continue;
    }
    let patternHost = entry;
    let patternPort: number | null = null;
    const colonIdx = entry.lastIndexOf(':');
    if (colonIdx > 0 && !entry.includes(']') && /^\d+$/.test(entry.slice(colonIdx + 1))) {
      patternHost = entry.slice(0, colonIdx);
      patternPort = Number.parseInt(entry.slice(colonIdx + 1), 10);
    }
    if (patternPort !== null && patternPort !== port) {
      continue;
    }
    const stripped = patternHost.startsWith('*.')
      ? patternHost.slice(1)
      : patternHost;
    if (stripped.startsWith('.')) {
      const suffix = stripped.slice(1);
      if (cleanHost === suffix || cleanHost.endsWith(stripped)) {
        return true;
      }
    } else if (cleanHost === stripped) {
      return true;
    }
  }
  return false;
}

function ipv4InCidr(ip: string, cidr: string): boolean {
  const [netIp, prefixStr] = cidr.split('/');
  if (!netIp || !prefixStr || !net.isIPv4(netIp)) return false;
  const prefix = Number.parseInt(prefixStr, 10);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  const toUint32 = (addr: string) =>
    addr
      .split('.')
      .reduce((acc, part) => ((acc << 8) | (Number.parseInt(part, 10) & 0xff)) >>> 0, 0);
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (toUint32(ip) & mask) === (toUint32(netIp) & mask);
}

function validatePublicProbeUrl(
  rawUrl: string,
): { readonly ok: true; readonly url: URL } | { readonly ok: false; readonly reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL syntax' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: `Unsupported protocol: ${parsed.protocol}` };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || isPrivateOrNonPublicIp(host)) {
    return { ok: false, reason: `Blocked non-public host: ${host}` };
  }
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, reason: `Blocked local/internal domain: ${host}` };
  }
  return { ok: true, url: parsed };
}

function mergeDraftPreferences(
  current: DesktopNetworkProxyPreferences,
  draft: NetworkProxySettingsPatchInput,
): DesktopNetworkProxyPreferences {
  return sanitizeNetworkProxyPreferences(
    {
      mode: draft.mode !== undefined ? normalizeNetworkProxyMode(draft.mode) : current.mode,
      usePerProtocol:
        draft.usePerProtocol !== undefined
          ? Boolean(draft.usePerProtocol)
          : current.usePerProtocol,
      unified: 'unified' in draft ? (draft.unified ?? null) : current.unified,
      http: 'http' in draft ? (draft.http ?? null) : current.http,
      https: 'https' in draft ? (draft.https ?? null) : current.https,
      socks5: 'socks5' in draft ? (draft.socks5 ?? null) : current.socks5,
      username:
        draft.clearAuth === true
          ? ''
          : draft.username !== undefined
            ? draft.username
            : current.username,
      bypassPrivateRanges:
        draft.bypassPrivateRanges !== undefined
          ? Boolean(draft.bypassPrivateRanges)
          : current.bypassPrivateRanges,
      bypassList: draft.bypassList !== undefined ? [...draft.bypassList] : [...current.bypassList],
      applyToHarnesses:
        draft.applyToHarnesses !== undefined
          ? Boolean(draft.applyToHarnesses)
          : current.applyToHarnesses,
      applyToTerminal:
        draft.applyToTerminal !== undefined
          ? Boolean(draft.applyToTerminal)
          : current.applyToTerminal,
      applyToBrowser: current.applyToBrowser,
      updatedAtUnixMs: current.updatedAtUnixMs,
      pendingSyncToLocalDaemon: current.pendingSyncToLocalDaemon,
    },
    current,
  );
}

function clampTestTimeoutMs(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return 8_000;
  }
  return Math.max(1_000, Math.min(15_000, Math.round(raw)));
}

async function probeHttpTargetDirectOrViaProxy(
  targetUrl: URL,
  proxyHop: ResolvedProxyHop | null,
  timeoutMs: number,
): Promise<number> {
  const isHttps = targetUrl.protocol === 'https:';
  const targetPort = targetUrl.port ? Number.parseInt(targetUrl.port, 10) : isHttps ? 443 : 80;
  const targetPath = `${targetUrl.pathname || '/'}${targetUrl.search || ''}`;

  // 1. 无代理：直连 HTTP/HTTPS（agent: false 绕过任何环境变量）
  if (!proxyHop) {
    return new Promise<number>((resolve, reject) => {
      const mod = isHttps ? https : http;
      const req = mod.request(
        {
          hostname: targetUrl.hostname,
          port: targetPort,
          path: targetPath,
          method: 'GET',
          agent: false,
          headers: {
            Host: targetUrl.host,
            'User-Agent': 'VerdorDesktop-ProxyTest/1.0',
            Connection: 'close',
          },
          timeout: timeoutMs,
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.once('timeout', () => {
        req.destroy(new ProxyTunnelError('PROXY_TIMEOUT', `Probe timed out after ${timeoutMs}ms`));
      });
      req.once('error', reject);
      req.end();
    });
  }

  // 2. 明文 HTTP 目标经 HTTP 代理：直接发起标准绝对 URI 代理 GET 请求
  if (!isHttps && proxyHop.protocol === 'http') {
    return new Promise<number>((resolve, reject) => {
      const headers: Record<string, string> = {
        Host: targetUrl.host,
        'User-Agent': 'VerdorDesktop-ProxyTest/1.0',
        Connection: 'close',
      };
      if (proxyHop.username || proxyHop.password) {
        const token = Buffer.from(
          `${proxyHop.username ?? ''}:${proxyHop.password ?? ''}`,
          'utf8',
        ).toString('base64');
        headers['Proxy-Authorization'] = `Basic ${token}`;
      }
      const req = http.request(
        {
          hostname: proxyHop.host,
          port: proxyHop.port,
          path: targetUrl.toString(),
          method: 'GET',
          agent: false,
          headers,
          timeout: timeoutMs,
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.once('timeout', () => {
        req.destroy(new ProxyTunnelError('PROXY_TIMEOUT', `Probe timed out after ${timeoutMs}ms`));
      });
      req.once('error', (err) => {
        reject(new ProxyTunnelError('PROXY_UNREACHABLE', err.message));
      });
      req.end();
    });
  }

  // 3. HTTPS 目标或 HTTPS/SOCKS5 代理：先建 CONNECT / SOCKS5 隧道，再在隧道上执行单次 HTTP/TLS 请求
  const rawSocket = await openSocketViaProxy(proxyHop, targetUrl.hostname, targetPort, timeoutMs);
  return new Promise<number>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    const transportSocket: net.Socket = isHttps
      ? tls.connect({
          socket: rawSocket,
          servername: net.isIP(targetUrl.hostname) !== 0 ? undefined : targetUrl.hostname,
        })
      : rawSocket;

    const timer = setTimeout(() => {
      transportSocket.destroy();
      finish(() =>
        reject(new ProxyTunnelError('PROXY_TIMEOUT', `Proxy target timed out after ${timeoutMs}ms`)),
      );
    }, timeoutMs);

    const req = http.request(
      {
        createConnection: () => transportSocket,
        hostname: targetUrl.hostname,
        port: targetPort,
        path: targetPath,
        method: 'GET',
        headers: {
          Host: targetUrl.host,
          'User-Agent': 'VerdorDesktop-ProxyTest/1.0',
          Connection: 'close',
        },
      },
      (res) => {
        res.resume();
        finish(() => {
          transportSocket.destroy();
          resolve(res.statusCode ?? 0);
        });
      },
    );
    req.once('error', (err) => {
      transportSocket.destroy();
      finish(() => reject(err));
    });
    req.end();
  });
}

function classifyTestError(
  err: unknown,
  effectiveMode: string,
  resolvedRoute: string,
  latencyMs: number,
): TestNetworkProxyResponseDto {
  const rawMsg = err instanceof Error ? err.message : String(err);
  const redactedDetail = sanitizeDiagnosticText(rawMsg).text;

  if (err instanceof ProxyTunnelError) {
    const message =
      err.reason === ERROR_REASONS.PROXY_AUTH_REQUIRED
        ? '代理服务器拒绝认证，请检查用户名与密码后重试'
        : err.reason === ERROR_REASONS.PROXY_TIMEOUT
          ? '经代理连接测试目标超时，请检查代理节点或网络状况'
          : '无法连接到代理服务器，请确认代理服务已启动且地址端口正确';
    return {
      ok: false,
      latencyMs,
      httpStatus: err.httpStatus,
      effectiveMode,
      resolvedRoute,
      errorReason: err.reason,
      message,
      detail: redactedDetail,
    };
  }

  const lower = rawMsg.toLowerCase();
  if (lower.includes('407') || lower.includes('proxy_auth')) {
    return {
      ok: false,
      latencyMs,
      httpStatus: 407,
      effectiveMode,
      resolvedRoute,
      errorReason: ERROR_REASONS.PROXY_AUTH_REQUIRED,
      message: '代理服务器拒绝认证，请检查用户名与密码后重试',
      detail: redactedDetail,
    };
  }
  if (lower.includes('timeout') || lower.includes('abort') || lower.includes('timed out')) {
    return {
      ok: false,
      latencyMs,
      httpStatus: 0,
      effectiveMode,
      resolvedRoute,
      errorReason: ERROR_REASONS.PROXY_TIMEOUT,
      message: '经代理连接测试目标超时，请检查代理节点或网络状况',
      detail: redactedDetail,
    };
  }
  return {
    ok: false,
    latencyMs,
    httpStatus: 0,
    effectiveMode,
    resolvedRoute,
    errorReason: ERROR_REASONS.PROXY_UNREACHABLE,
    message: '无法连接到代理服务器，请确认代理服务已启动且地址端口正确',
    detail: redactedDetail,
  };
}

function formatDetectedSystemRoute(
  snap: DetectedSystemProxySnapshotDto,
  scheme: 'http' | 'https',
): string {
  const ep =
    scheme === 'https'
      ? snap.https ?? snap.http ?? snap.socks5
      : snap.http ?? snap.https ?? snap.socks5;
  return ep ? `${ep.protocol}://${ep.host}:${ep.port}` : 'direct';
}

function areCoreDesktopProxyPreferencesEqual(
  a: DesktopNetworkProxyPreferences,
  b: DesktopNetworkProxyPreferences,
): boolean {
  const epEq = (x: ProxyEndpointDto | null, y: ProxyEndpointDto | null) =>
    x === null && y === null
      ? true
      : Boolean(x && y && x.protocol === y.protocol && x.host === y.host && x.port === y.port);
  return (
    a.mode === b.mode &&
    a.usePerProtocol === b.usePerProtocol &&
    epEq(a.unified, b.unified) &&
    epEq(a.http, b.http) &&
    epEq(a.https, b.https) &&
    epEq(a.socks5, b.socks5) &&
    a.username === b.username &&
    a.bypassPrivateRanges === b.bypassPrivateRanges &&
    a.bypassList.length === b.bypassList.length &&
    a.bypassList.every((v, idx) => v === b.bypassList[idx])
  );
}

function areDesktopProxyPreferencesEqual(
  a: DesktopNetworkProxyPreferences,
  b: DesktopNetworkProxyPreferences,
): boolean {
  return (
    areCoreDesktopProxyPreferencesEqual(a, b) &&
    a.applyToHarnesses === b.applyToHarnesses &&
    a.applyToTerminal === b.applyToTerminal &&
    a.applyToBrowser === b.applyToBrowser
  );
}

function buildAppLoginScopeKey(webContents: unknown, details: unknown): string {
  const wcId =
    webContents && typeof webContents === 'object' && 'id' in webContents
      ? String((webContents as { id?: unknown }).id ?? '')
      : '';
  const rawUrl =
    details &&
    typeof details === 'object' &&
    'url' in details &&
    typeof (details as { url?: unknown }).url === 'string'
      ? (details as { url: string }).url.trim()
      : '';
  let normUrl = '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      normUrl = `${parsed.origin}${parsed.pathname}`;
    } catch {
      normUrl = rawUrl.slice(0, 256);
    }
  }
  if (wcId || normUrl) {
    return `wc:${wcId}|${normUrl}`;
  }
  return 'app';
}

function buildStructuredProxyError(reason: string, message: string): Error {
  const err = new Error(message) as ErrorWithStructuredInfo;
  err.errorReason = reason;
  err.errorDomain = 'verdor.proxy';
  err.localizedMessage = message;
  return serializeStructuredIpcError(err);
}

function collectRequestHeaders(
  base?: Headers,
  override?: HeadersInit,
): Array<[string, string]> {
  const map = new Map<string, string>();
  if (base) {
    base.forEach((value, key) => {
      map.set(key.toLowerCase(), value);
    });
  }
  if (override) {
    const h = new Headers(override);
    h.forEach((value, key) => {
      map.set(key.toLowerCase(), value);
    });
  }
  return Array.from(map.entries());
}

function buildHeadersFromRecord(
  record: Record<string, string | string[]> | undefined,
): Headers {
  const headers = new Headers();
  if (!record || typeof record !== 'object') {
    return headers;
  }
  for (const [key, rawVal] of Object.entries(record)) {
    if (Array.isArray(rawVal)) {
      for (const item of rawVal) {
        headers.append(key, item);
      }
    } else if (typeof rawVal === 'string') {
      headers.set(key, rawVal);
    }
  }
  return headers;
}

async function normalizeRequestBody(
  body: BodyInit | null | undefined,
): Promise<Buffer | string | undefined> {
  if (body === undefined || body === null) {
    return undefined;
  }
  if (typeof body === 'string') {
    return body;
  }
  if (body instanceof URLSearchParams) {
    return body.toString();
  }
  if (body instanceof ArrayBuffer) {
    return Buffer.from(body);
  }
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return Buffer.from(await body.arrayBuffer());
  }
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
    const reader = body.getReader();
    const chunks: Buffer[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(Buffer.from(value as Uint8Array));
      }
    }
    return Buffer.concat(chunks);
  }
  return String(body);
}

function toAbortError(reason: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  const err = new Error(typeof reason === 'string' && reason ? reason : 'The operation was aborted');
  err.name = 'AbortError';
  return err;
}

function resolveAmbientElectronModule():
  | {
      readonly app?: ElectronAppLike;
      readonly net?: ElectronNetModuleLike;
      readonly session?: ElectronSessionModuleLike;
    }
  | undefined {
  if (!process.versions?.electron) {
    return undefined;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('electron') as {
      readonly app?: ElectronAppLike;
      readonly net?: ElectronNetModuleLike;
      readonly session?: ElectronSessionModuleLike;
    };
  } catch {
    return undefined;
  }
}
