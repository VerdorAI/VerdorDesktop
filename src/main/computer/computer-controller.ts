/**
 * `[Main]` 本地电脑控制（Computer Use）核心编排器、完全展开门控、本地单次确认与生命周期仲裁器（`design/0062`）。
 *
 * @remarks
 * 本模块仅运行于 Electron `main` 主进程，作为 {@link ComputerBridgeService}、
 * {@link ExternalWindowDofOverlayManager}、{@link ComputerControlWindowManager} 与
 * {@link ComputerHelperTransport} 的单一安全收口：
 * - 非本地直接连接或未挂载控制流时全部能力 fail-closed 拒绝；
 * - 智能体可自主发现并选择已打开窗口或启动本机已安装应用（`list_windows` / `select_window` / `open_app`）；
 * - 每个桌面软件仅在首次被访问或启动时弹窗请求一次人工确认，通过后持久化至宿主机 `computer_use.allowed_apps`
 *   白名单，后续同软件的读取、单窗截图与常规操作免二次确认（可随时在设置中撤销并立即断开活跃租约）；
 * - 人工接管、锁屏、窗口关闭或点击停止后立即释放锁与凭据，保留最多 120 秒无授权交还提醒。
 */

import { desktopCapturer, nativeTheme, powerMonitor, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ComputerCancelCommand__Output } from '../../shared/gen/verdor/core/v1/ComputerCancelCommand';
import type { ComputerCommandRequest__Output } from '../../shared/gen/verdor/core/v1/ComputerCommandRequest';
import type { ComputerCommandResponse } from '../../shared/gen/verdor/core/v1/ComputerCommandResponse';
import type { ComputerControlStateNotice__Output } from '../../shared/gen/verdor/core/v1/ComputerControlStateNotice';
import type { ComputerDeliveryOutcome as ProtoDeliveryOutcome } from '../../shared/gen/verdor/core/v1/ComputerDeliveryOutcome';
import type { ComputerRevokeLease__Output } from '../../shared/gen/verdor/core/v1/ComputerRevokeLease';
import {
  normalizeComputerAppId,
  type ComputerActionResult,
  type ComputerArmWindowInput,
  type ComputerArmedWindowSelection,
  type ComputerCapabilitiesSnapshot,
  type ComputerConfirmDecision,
  type ComputerConfirmRequest,
  type ComputerControlIntent,
  type ComputerControlState,
  type ComputerControlStatusSnapshot,
  type ComputerControlWindowState,
  type ComputerEligibleWindow,
  type ComputerHandbackHint,
  type ComputerLeaseStatus,
  type ComputerPermissionKind,
  type ComputerStartTurnInput,
  type ComputerStartTurnResult,
  type ComputerWindowBoundsDip,
} from '../../shared/types/computer';
import { logMainWarn } from '../app/logger';
import { tMain } from '../i18n';
import {
  compressScreenshotProportionally,
  type ExternalWindowDofOverlayManager,
  isExternalWindowFullyExpanded,
} from '../browser';
import {
  DesktopAppLauncher,
  deriveWindowAppId,
  isDeniedComputerApp,
  type ComputerAppLauncher,
} from './app-launcher';
import type { ComputerControlWindowManager } from './control-window';
import {
  ComputerHelperRpcError,
  type ComputerHelperTransport,
  computeSubmitTurnDigestSha256,
  type HelperHandshakeResult,
  type HelperObserveNode,
} from './helper-client';
import {
  fromProtoControlState,
  toProtoControlState,
  type ComputerBridgeClient,
  type ComputerBridgeDaemonHandler,
  type ComputerBridgeHelloMetadata,
  type ComputerBridgeHeartbeatState,
} from '../rpc/services/computer-bridge.service';

// ==============================
// 导出协调器配置、常量与主类
// ==============================

const DEFAULT_POLL_INTERVAL_MS = 250;
const DEFAULT_CONFIRM_TIMEOUT_MS = 60_000;
const DEFAULT_OPEN_APP_POLL_TIMEOUT_MS = 6_000;
const DEFAULT_OPEN_APP_POLL_INTERVAL_MS = 350;
const DEFAULT_HANDBACK_TTL_MS = 120_000;
const DEFAULT_MAX_IMAGE_BYTES = 1_048_576;
const DEFAULT_MAX_LONG_EDGE_PX = 1280;
const DEFAULT_IMAGE_JPEG_QUALITY = 80;

const EMPTY_CAPABILITIES: ComputerCapabilitiesSnapshot = {
  semanticRead: false,
  semanticWrite: false,
  singleWindowImage: false,
  overlayPositioning: false,
  independentStopReady: true,
  humanInputDetection: false,
  accessibilityPermission: 'unknown',
  screenRecordingPermission: 'unknown',
  missingRequirements: [],
};

/**
 * `[Main]` {@link ComputerController} 构造依赖集合（`design/0062`）。
 *
 * @remarks
 * 聚合外部窗口景深光幕、独立非激活控制浮窗、原生辅助进程传输客户端、Daemon 双向桥接器
 * 以及可选的超时/轮询参数与状态/托盘联动回调。
 */
export interface ComputerControllerDeps {
  readonly overlayManager: ExternalWindowDofOverlayManager;
  readonly controlWindow: ComputerControlWindowManager;
  readonly helperClient: ComputerHelperTransport;
  readonly bridge: ComputerBridgeClient;
  readonly appLauncher?: ComputerAppLauncher;
  readonly lockDir?: string;
  readonly desktopVersion?: string;
  readonly pollIntervalMs?: number;
  readonly confirmTimeoutMs?: number;
  readonly openAppPollTimeoutMs?: number;
  readonly openAppPollIntervalMs?: number;
  readonly handbackTtlMs?: number;
  /** 可选主窗口前台可见性探测器：返回 `true` 时说明用户正在查看 Verdor 主窗，顶部外部悬浮胶囊自动隐藏，改由输入舱 DockedRim 承接。 */
  readonly isMainWindowForeground?: () => boolean;
  readonly onStateChanged?: (snapshot: ComputerControlStatusSnapshot) => void;
  readonly onHandbackHintChanged?: (hint: ComputerHandbackHint | null) => void;
  readonly onTrayStatusChanged?: (
    status: {
      active: boolean;
      appName: string;
      stateLabel: string;
      canTakeover: boolean;
    } | null,
  ) => void;
}

interface ActiveLeaseRecord {
  readonly leaseId: string;
  readonly helperLeaseId: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly controlEpoch: number;
  readonly targetId: string;
  readonly targetAlias: string;
  readonly targetFingerprint: string;
  readonly appId: string;
  readonly appName: string;
  readonly windowTitle: string;
  readonly overlaySlotKey: string;
  readonly startedAt: number;
  readonly requiresAllowlist: boolean;
  overlayEnabled: boolean;
  overlayOccluded: boolean;
  lastHumanClickHintSeq: number;
  state: ComputerControlState;
  targetAlive: boolean;
  bounds: ComputerWindowBoundsDip | null;
  reason?: string;
  awaitingElevation?: boolean;
  latestSnapshotId: string;
  nodesByRef: Map<string, HelperObserveNode>;
}

interface PendingConfirmSession {
  readonly confirmId: string;
  readonly requestId: string;
  readonly request: ComputerConfirmRequest;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly resolve: (outcome: 'allow_once' | 'deny' | 'canceled') => void;
}

interface InternalHandbackRecord {
  hint: ComputerHandbackHint;
  readonly targetId: string;
  readonly targetAlias: string;
  readonly targetFingerprint: string;
  readonly appId: string;
  expiryTimer: ReturnType<typeof setTimeout> | null;
  countdownTimer: ReturnType<typeof setInterval> | null;
}

/**
 * `[Main]` 本地电脑控制核心编排器，实现主进程控制状态机与 renderer 桥接契约。
 */
export class ComputerController implements ComputerBridgeDaemonHandler {
  private readonly overlayManager: ExternalWindowDofOverlayManager;
  private readonly controlWindow: ComputerControlWindowManager;
  private readonly helperClient: ComputerHelperTransport;
  private readonly bridge: ComputerBridgeClient;
  private readonly appLauncher: ComputerAppLauncher;
  private readonly lockDir: string;
  private readonly desktopVersion: string;
  private readonly pollIntervalMs: number;
  private readonly confirmTimeoutMs: number;
  private readonly openAppPollTimeoutMs: number;
  private readonly openAppPollIntervalMs: number;
  private readonly handbackTtlMs: number;
  private readonly isMainWindowForeground?: () => boolean;
  private readonly onStateChanged?: (snapshot: ComputerControlStatusSnapshot) => void;
  private readonly onHandbackHintChanged?: (hint: ComputerHandbackHint | null) => void;
  private readonly onTrayStatusChanged?: ComputerControllerDeps['onTrayStatusChanged'];

  private disposed = false;
  private mainWindowForegroundOverride: boolean | null = null;
  private isLocalTransport = false;
  private screenLocked = false;
  private computerUseEnabled = false;
  private imagesEnabled = false;
  private allowedApps = new Set<string>();
  private capabilities: ComputerCapabilitiesSnapshot = EMPTY_CAPABILITIES;
  private cachedWindows = new Map<string, HelperObserveWindowCache>();
  private armedWindows = new Map<string, ComputerArmedWindowSelection>();
  private activeLease: ActiveLeaseRecord | null = null;
  private pendingConfirm: PendingConfirmSession | null = null;
  private handbackRecord: InternalHandbackRecord | null = null;
  private startingTurn = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollingInFlight = false;
  private lastControlStateForDisconnect: ComputerControlState = 'idle';

  private unsubHelperExit: (() => void) | null = null;
  private lockScreenListener: (() => void) | null = null;
  private unlockScreenListener: (() => void) | null = null;
  private suspendListener: (() => void) | null = null;

  public constructor(deps: ComputerControllerDeps) {
    this.overlayManager = deps.overlayManager;
    this.controlWindow = deps.controlWindow;
    this.helperClient = deps.helperClient;
    this.bridge = deps.bridge;
    this.appLauncher = deps.appLauncher ?? new DesktopAppLauncher();
    this.lockDir =
      deps.lockDir ?? path.join(os.homedir(), '.verdor', 'desktop', 'computer-locks');
    this.desktopVersion = deps.desktopVersion ?? '';
    this.pollIntervalMs = Math.max(80, deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
    this.confirmTimeoutMs = Math.max(200, deps.confirmTimeoutMs ?? DEFAULT_CONFIRM_TIMEOUT_MS);
    this.openAppPollTimeoutMs = Math.max(
      200,
      deps.openAppPollTimeoutMs ?? DEFAULT_OPEN_APP_POLL_TIMEOUT_MS,
    );
    this.openAppPollIntervalMs = Math.max(
      50,
      deps.openAppPollIntervalMs ?? DEFAULT_OPEN_APP_POLL_INTERVAL_MS,
    );
    this.handbackTtlMs = Math.max(5000, deps.handbackTtlMs ?? DEFAULT_HANDBACK_TTL_MS);
    this.isMainWindowForeground = deps.isMainWindowForeground;
    this.onStateChanged = deps.onStateChanged;
    this.onHandbackHintChanged = deps.onHandbackHintChanged;
    this.onTrayStatusChanged = deps.onTrayStatusChanged;

    this.unsubHelperExit =
      this.helperClient.onUnexpectedExit?.(() => {
        if (this.disposed) return;
        this.capabilities = EMPTY_CAPABILITIES;
        if (this.activeLease) {
          void this.teardownActiveLease('helper_crashed', 'paused_by_human', false);
        } else {
          this.emitAllState();
        }
      }) ?? null;

    this.installPowerMonitorHooks();
  }

  // ==============================
  // 控制浮窗与托盘回调处理
  // ==============================

  /** 返回当前存活的 `verdor-computer-helper` 子进程 PID；未运行时返回 `null`（只读，`design/0101`）。 */
  public getHelperPid(): number | null {
    return this.helperClient.getHelperPid?.() ?? null;
  }

  public handleControlWindowIntent(intent: ComputerControlIntent): void {
    if (this.disposed) return;
    if (intent === 'takeover') {
      void this.takeover();
      return;
    }
    if (intent === 'stop') {
      void this.stop();
      return;
    }
    if (intent === 'handback' && this.handbackRecord) {
      void this.confirmHandback(this.handbackRecord.hint.leaseId);
    }
  }

  public handleControlWindowConfirmDecision(
    confirmId: string,
    decision: ComputerConfirmDecision,
  ): void {
    const pending = this.pendingConfirm;
    if (!pending || pending.confirmId !== confirmId) return;
    this.pendingConfirm = null;
    clearTimeout(pending.timer);
    pending.resolve(decision);
  }

  /**
   * 同步主工作台窗口的前后台状态，立即切换顶层悬浮胶囊的显隐：
   * - 主窗口在前台可见时隐藏外部顶部胶囊，所有状态与确认统一收口至输入舱 `DockedRim`；
   * - 主窗口在后台或最小化时展示独立非激活顶层控制浮窗。
   */
  public setMainWindowForeground(foreground: boolean): void {
    if (this.disposed) return;
    this.mainWindowForegroundOverride = Boolean(foreground);
    this.syncControlWindowFromRuntime();
  }

  /** 语言切换后按最新主进程语言刷新独立辅助浮窗与系统托盘文案。 */
  public refreshLocale(): void {
    if (this.disposed) return;
    this.controlWindow.refreshLocale();
    this.syncControlWindowFromRuntime();
    this.emitAllState();
  }

  /**
   * 由主窗口输入舱 `DockedRim` 提交本地一次一确认动作或单帧画面预览的裁决结果。
   */
  public respondConfirmation(
    confirmId: string,
    decision: ComputerConfirmDecision,
  ): ComputerActionResult {
    const trimmed = typeof confirmId === 'string' ? confirmId.trim() : '';
    if (!trimmed || (decision !== 'allow_once' && decision !== 'deny')) {
      return {
        ok: false,
        errorCode: 'invalid_argument',
        errorMessage: tMain('notifications:computer.errors.invalidConfirm'),
      };
    }
    if (!this.pendingConfirm || this.pendingConfirm.confirmId !== trimmed) {
      return {
        ok: false,
        errorCode: 'confirm_not_found',
        errorMessage: tMain('notifications:computer.errors.confirmNotFound'),
      };
    }
    this.handleControlWindowConfirmDecision(trimmed, decision);
    return { ok: true };
  }

  // ==============================
  // 连接态与通知总线联动入口
  // ==============================

  public setConnectionContext(ctx: {
    connected: boolean;
    isLocalTransport: boolean;
    computerUseEnabled?: boolean;
    imagesEnabled?: boolean;
    allowedApps?: readonly string[];
  }): void {
    if (this.disposed) return;
    const prevLocal = this.isLocalTransport;
    this.isLocalTransport = Boolean(ctx.connected && ctx.isLocalTransport);

    if (typeof ctx.computerUseEnabled === 'boolean') {
      this.computerUseEnabled = ctx.computerUseEnabled;
    }
    if (typeof ctx.imagesEnabled === 'boolean') {
      this.imagesEnabled = ctx.computerUseEnabled === false ? false : ctx.imagesEnabled;
    }
    if (Array.isArray(ctx.allowedApps)) {
      this.replaceAllowedApps(ctx.allowedApps);
    }

    if (!this.isLocalTransport) {
      this.armedWindows.clear();
      this.cachedWindows.clear();
      this.allowedApps.clear();
      this.clearHandbackRecord(true);
      if (this.activeLease) {
        void this.teardownActiveLease('non_local_or_disconnected', 'stopped', false);
      } else {
        this.emitAllState();
      }
      return;
    }

    if (!prevLocal && this.isLocalTransport) {
      void this.refreshStatus().catch(() => {});
    } else {
      this.emitAllState();
    }
  }

  public async refreshStatus(sessionId = ''): Promise<ComputerControlStatusSnapshot> {
    if (this.disposed || !this.isLocalTransport) {
      return this.buildStatusSnapshot();
    }
    try {
      const remote = await this.bridge.getControlStatus(sessionId);
      this.computerUseEnabled = Boolean(remote.computerUseEnabled);
      this.imagesEnabled = Boolean(remote.computerUseEnabled && remote.imagesEnabled);
      if (Array.isArray(remote.allowedApps)) {
        this.replaceAllowedApps(remote.allowedApps);
      }
      if (!this.computerUseEnabled && this.activeLease) {
        await this.teardownActiveLease('computer_use_disabled', 'stopped', false);
      } else if (
        this.activeLease &&
        this.activeLease.requiresAllowlist &&
        this.activeLease.appId &&
        Array.isArray(remote.allowedApps) &&
        !this.allowedApps.has(this.activeLease.appId)
      ) {
        await this.teardownActiveLease('app_authorization_revoked', 'stopped', false);
      }
    } catch (err) {
      logMainWarn('computer', 'Failed to refresh computer control status from daemon', {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    if (this.computerUseEnabled) {
      try {
        const hs = await this.helperClient.handshake();
        this.capabilities = hs.capabilities;
      } catch (err) {
        logMainWarn('computer', 'Computer helper handshake failed', {
          error: err instanceof Error ? err.message : String(err),
        });
        this.capabilities = EMPTY_CAPABILITIES;
      }
    }
    this.emitAllState();
    return this.buildStatusSnapshot();
  }

  public handleDaemonNotice(notice: ComputerControlStateNotice__Output): void {
    if (this.disposed || !notice) return;
    const nextState = fromProtoControlState(notice.state);
    const lease = this.activeLease;
    if (lease && lease.leaseId === notice.leaseId) {
      if (nextState === 'paused_by_human') {
        void this.pauseLeaseForHuman(
          lease,
          notice.reason || 'paused_by_daemon',
          false,
          false,
        );
        return;
      }
      if (nextState === 'stopped' || nextState === 'idle') {
        void this.teardownActiveLease(
          notice.reason || 'daemon_lease_ended',
          nextState,
          false,
        );
        return;
      }
      if (nextState === 'unknown') {
        lease.state = 'unknown';
        this.syncControlWindowFromRuntime();
        this.emitAllState();
      }
      return;
    }

    // 人工接管后的原回合彻底结算时，立即解锁 120 秒横幅上的“交还并重新读取”按钮。
    // 注意：仅在回合终态原因（turn_settled / actor_closed）时解锁，避免因 paused_by_human 同步回执过早解锁导致点击交还报 busy。
    if (
      this.handbackRecord &&
      this.handbackRecord.hint.leaseId === notice.leaseId &&
      this.handbackRecord.hint.settling &&
      (nextState === 'stopped' || nextState === 'idle') &&
      isTurnSettledRevokeReason(notice.reason)
    ) {
      this.settleHandbackHint();
    }
  }

  public notifySessionTurnSettled(sessionId: string, turnId: string): void {
    if (this.disposed) return;
    if (
      this.handbackRecord &&
      this.handbackRecord.hint.sessionId === sessionId &&
      this.handbackRecord.hint.settling
    ) {
      this.settleHandbackHint();
    }
    if (
      this.activeLease &&
      this.activeLease.sessionId === sessionId &&
      this.activeLease.turnId === turnId
    ) {
      void this.teardownActiveLease('turn_settled', 'stopped', false);
    }
  }

  // ==============================
  // BridgeDaemonHandler 实现（与 ComputerBridgeService 交互）
  // ==============================

  public async getHelloMetadata(): Promise<ComputerBridgeHelloMetadata> {
    let hs: HelperHandshakeResult | null = null;
    try {
      hs = await this.helperClient.handshake();
      this.capabilities = hs.capabilities;
    } catch {
      this.capabilities = EMPTY_CAPABILITIES;
    }
    return {
      capabilities: {
        platform: hs?.platform || process.platform,
        arch: hs?.arch || process.arch,
        sessionType: hs?.sessionType || '',
        helperVersion: hs?.helperVersion || '0.1.0',
        semanticRead: Boolean(this.capabilities.semanticRead),
        semanticWrite: Boolean(this.capabilities.semanticWrite),
        singleWindowImage: Boolean(this.capabilities.singleWindowImage),
        overlayPositioning: Boolean(this.capabilities.overlayPositioning),
        independentStopReady: this.capabilities.independentStopReady !== false,
        humanInputDetection: Boolean(this.capabilities.humanInputDetection),
        missingRequirements: [...this.capabilities.missingRequirements],
        signingSubject: hs?.signingSubject || '',
      },
      desktopExecutablePath: process.execPath,
      desktopVersion: this.desktopVersion,
    };
  }

  public getHeartbeatState(): ComputerBridgeHeartbeatState {
    return {
      activeLeaseId: this.activeLease?.leaseId ?? '',
      controlEpoch: this.activeLease?.controlEpoch ?? 0,
      state: this.activeLease?.state ?? this.lastControlStateForDisconnect,
      independentStopReady: this.capabilities.independentStopReady !== false,
      screenLocked: this.screenLocked,
    };
  }

  public handleBridgeAttached(): void {
    if (this.disposed) return;
    void this.refreshStatus().catch(() => {});
  }

  public handleBridgeDisconnected(reason: string): void {
    if (this.disposed) return;
    if (this.activeLease) {
      void this.teardownActiveLease(reason || 'bridge_disconnected', 'stopped', false);
    } else {
      this.emitAllState();
    }
  }

  public handleDaemonCancel(cmd: ComputerCancelCommand__Output): void {
    const requestId = cmd.requestId || '';
    if (this.pendingConfirm && this.pendingConfirm.requestId === requestId) {
      const pending = this.pendingConfirm;
      this.pendingConfirm = null;
      clearTimeout(pending.timer);
      pending.resolve('canceled');
    }

    const lease = this.activeLease;
    if (!lease || lease.leaseId !== cmd.leaseId) return;

    if (requestId) {
      void this.helperClient
        .cancel({
          requestId,
          leaseId: lease.helperLeaseId,
          reason: cmd.reason || 'daemon_canceled',
        })
        .catch(() => {});
    }
  }

  public handleDaemonRevoke(revoke: ComputerRevokeLease__Output): void {
    if (
      this.handbackRecord &&
      this.handbackRecord.hint.leaseId === revoke.leaseId &&
      isTurnSettledRevokeReason(revoke.reason)
    ) {
      this.settleHandbackHint();
    }
    const lease = this.activeLease;
    if (!lease) return;
    if (revoke.leaseId && lease.leaseId !== revoke.leaseId) return;
    void this.teardownActiveLease(revoke.reason || 'revoked_by_daemon', 'stopped', false);
  }

  public async handleDaemonCommand(
    req: ComputerCommandRequest__Output,
  ): Promise<ComputerCommandResponse> {
    const requestId = req.requestId || '';

    // 自主发现、选窗与启应用指令允许在尚未建立活跃窗口租约时调用。
    if (req.operation === 'list_windows') {
      return this.executeListWindowsCommand(req);
    }
    if (req.operation === 'select_window') {
      return this.executeSelectWindowCommand(req);
    }
    if (req.operation === 'open_app') {
      return this.executeOpenAppCommand(req);
    }

    const lease = this.activeLease;
    if (
      !lease ||
      lease.leaseId !== req.leaseId ||
      lease.controlEpoch !== Number(req.controlEpoch || 0)
    ) {
      return {
        requestId,
        leaseId: req.leaseId || '',
        controlEpoch: String(req.controlEpoch || 0),
        ok: false,
        delivery: 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED',
        errorCode: 'stale_lease',
        errorMessage: tMain('notifications:computer.errors.staleLease'),
      };
    }

    if (lease.state === 'unknown') {
      return {
        requestId,
        leaseId: lease.leaseId,
        controlEpoch: String(lease.controlEpoch),
        ok: false,
        delivery: 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED',
        errorCode: 'delivery_unknown',
        errorMessage: tMain('notifications:computer.errors.deliveryUnknown'),
      };
    }

    if (lease.state === 'paused_by_human' || lease.state === 'stopped') {
      return {
        requestId,
        leaseId: lease.leaseId,
        controlEpoch: String(lease.controlEpoch),
        ok: false,
        delivery: 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED',
        errorCode: lease.state === 'paused_by_human' ? 'paused_by_human' : 'stopped',
        errorMessage: tMain('notifications:computer.errors.pausedOrStopped'),
      };
    }

    if (req.operation === 'release') {
      await this.teardownActiveLease('released_by_model', 'stopped', false);
      return {
        requestId,
        leaseId: lease.leaseId,
        controlEpoch: String(lease.controlEpoch),
        ok: true,
        delivery: 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED',
        resultJson: JSON.stringify({ released: true }),
      };
    }

    if (req.operation === 'observe') {
      return this.executeObserveCommand(lease, req);
    }

    if (req.operation === 'act') {
      return this.executeActCommand(lease, req);
    }

    return {
      requestId,
      leaseId: lease.leaseId,
      controlEpoch: String(lease.controlEpoch),
      ok: false,
      delivery: 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED',
      errorCode: 'unsupported_operation',
      errorMessage: tMain('notifications:computer.errors.unsupportedOperation'),
    };
  }

  // ==============================
  // DesktopComputerBridge 暴露接口实现
  // ==============================

  public async getStatus(sessionId?: string): Promise<ComputerControlStatusSnapshot> {
    if (this.isLocalTransport && this.bridge.isAttached()) {
      await this.refreshStatus(sessionId ?? '');
    }
    return this.buildStatusSnapshot();
  }

  public async listWindows(): Promise<ComputerEligibleWindow[]> {
    if (this.disposed || !this.isLocalTransport || !this.computerUseEnabled) {
      return [];
    }
    const rawList = await this.helperClient.listWindows();
    const out: ComputerEligibleWindow[] = [];
    const nextCache = new Map<string, HelperObserveWindowCache>();

    for (const item of rawList) {
      const targetId = item.fingerprint;
      const appId = deriveWindowAppId({ appId: item.appId, appName: item.appName });
      if (isDeniedComputerApp(appId, item.appName)) {
        continue;
      }
      const defaultAppWindow = tMain('notifications:computer.defaultAppWindow');
      const entry: ComputerEligibleWindow = {
        targetId,
        alias: item.alias || `${item.appName || defaultAppWindow} #${item.windowId || '1'}`,
        fingerprint: item.fingerprint,
        ...(appId ? { appId } : {}),
        appName: item.appName || defaultAppWindow,
        windowTitle: item.windowTitle || '',
        disambiguatorLabel: item.disambiguator || item.alias || '',
        ...(typeof item.isMinimized === 'boolean' ? { isMinimized: item.isMinimized } : {}),
        ...(item.boundsDip ? { bounds: item.boundsDip } : {}),
      };
      nextCache.set(targetId, {
        window: entry,
        boundsDip: item.boundsDip,
        occluded: item.occluded,
      });
      out.push(entry);
    }
    this.cachedWindows = nextCache;
    return out;
  }

  public async armWindowForTurn(
    input: ComputerArmWindowInput,
  ): Promise<ComputerArmedWindowSelection> {
    if (!this.isLocalTransport || !this.computerUseEnabled) {
      throw new Error(tMain('notifications:computer.errors.enableFirst'));
    }
    const cached = this.cachedWindows.get(input.targetId)?.window;
    const fingerprint = input.fingerprint?.trim() || cached?.fingerprint || input.targetId;
    if (!fingerprint) {
      throw new Error(tMain('notifications:computer.errors.invalidTarget'));
    }
    if (
      cached &&
      (cached.isMinimized ||
        (cached.bounds && !isExternalWindowFullyExpanded(cached.bounds)))
    ) {
      throw new Error(tMain('notifications:computer.errors.notExpanded'));
    }

    const selection: ComputerArmedWindowSelection = {
      sessionId: input.sessionId,
      targetId: input.targetId,
      alias:
        input.alias?.trim() ||
        cached?.alias ||
        cached?.appName ||
        tMain('notifications:computer.defaultTargetWindow'),
      fingerprint,
      appName:
        cached?.appName ||
        input.alias?.trim() ||
        tMain('notifications:computer.defaultAppWindow'),
      windowTitle: cached?.windowTitle || '',
      disambiguatorLabel: cached?.disambiguatorLabel || '',
      armedAt: Date.now(),
    };
    this.armedWindows.set(input.sessionId, selection);
    return selection;
  }

  public async clearArmedWindow(sessionId: string): Promise<void> {
    this.armedWindows.delete(sessionId);
  }

  /**
   * 发起受控 Computer Use 回合：
   * 严格贯彻「目标窗口与控制景深光幕完全展开就绪后，才播放动效并发送消息」。
   */
  public async startTurnWithWindow(
    input: ComputerStartTurnInput,
  ): Promise<ComputerStartTurnResult> {
    if (this.disposed) {
      return {
        ok: false,
        errorCode: 'disposed',
        errorMessage: tMain('notifications:computer.errors.serviceDisposed'),
      };
    }
    if (!this.isLocalTransport || !this.bridge.isAttached()) {
      return {
        ok: false,
        errorCode: 'unavailable',
        errorMessage: tMain('notifications:computer.errors.localRequired'),
      };
    }
    if (this.screenLocked) {
      return {
        ok: false,
        errorCode: 'screen_locked',
        errorMessage: tMain('notifications:computer.errors.screenLockedAborted'),
      };
    }
    if (this.activeLease || this.startingTurn) {
      return {
        ok: false,
        errorCode: 'busy',
        errorMessage: tMain('notifications:computer.errors.busy'),
      };
    }

    this.startingTurn = true;
    const helperLeaseId = `hl_${randomUUID()}`;
    const tentativeSlotKey = `pending:${helperLeaseId}`;
    let helperBound = false;
    let overlayMounted = false;
    let controlWindowShown = false;

    const cleanupFailure = async () => {
      if (overlayMounted) {
        this.overlayManager.dispose(tentativeSlotKey);
        overlayMounted = false;
      }
      if (controlWindowShown) {
        this.hideControlWindow();
        controlWindowShown = false;
      }
      if (helperBound) {
        await this.helperClient
          .release({ leaseId: helperLeaseId, reason: 'start_aborted' })
          .catch(() => {});
        helperBound = false;
      }
    };

    try {
      // 1. 核对远端总开关与本机辅助能力。
      const remoteStatus = await this.bridge.getControlStatus(input.sessionId).catch(() => null);
      if (remoteStatus) {
        this.computerUseEnabled = Boolean(remoteStatus.computerUseEnabled);
        this.imagesEnabled = Boolean(
          remoteStatus.computerUseEnabled && remoteStatus.imagesEnabled,
        );
      }
      if (!this.computerUseEnabled) {
        return {
          ok: false,
          errorCode: 'disabled',
          errorMessage: tMain('notifications:computer.errors.enableInSettings'),
        };
      }

      const hs = await this.helperClient.handshake();
      this.capabilities = hs.capabilities;
      if (hs.capabilities.independentStopReady === false) {
        return {
          ok: false,
          errorCode: 'independent_stop_entry_missing',
          errorMessage: tMain('notifications:computer.errors.stopEntryNotReadySend'),
        };
      }

      // 2. 绑定目标窗口实例并强校验其已处于完全展开、可见且未遮挡状态。
      const fingerprint = input.targetFingerprint.trim() || input.targetId.trim();
      if (!fingerprint) {
        return {
          ok: false,
          errorCode: 'invalid_target',
          errorMessage: tMain('notifications:computer.errors.missingTargetIdentity'),
        };
      }

      const localLockPath = this.prepareLockFilePath(input.sessionId);
      const bindRes = await this.helperClient.bindWindow({
        fingerprint,
        leaseId: helperLeaseId,
        localLockPath,
      });
      helperBound = Boolean(bindRes.bound);
      if (!bindRes.bound) {
        return {
          ok: false,
          errorCode: 'bind_failed',
          errorMessage: tMain('notifications:computer.errors.bindFailedVisible'),
        };
      }

      const poll = await this.helperClient.pollWindowState({ leaseId: helperLeaseId });
      if (poll.uacActive) throw new ComputerHelperRpcError('awaiting_elevation', 'awaiting_elevation');
      const liveBounds = poll.boundsDip ?? bindRes.boundsDip;
      const positioningSupported =
        Boolean(hs.capabilities.overlayPositioning) &&
        this.overlayManager.isOverlayPositioningSupported();

      const expandedOk =
        poll.alive &&
        !poll.screenLocked &&
        !poll.isMinimized &&
        (positioningSupported || liveBounds !== null
          ? isExternalWindowFullyExpanded(liveBounds, {
              visible: poll.alive,
              minimized: false,
              occluded: false,
            })
          : true);

      if (!expandedOk) {
        await cleanupFailure();
        return {
          ok: false,
          errorCode: 'target_not_expanded',
          errorMessage: tMain('notifications:computer.errors.targetMinimizedOrUnavailable'),
        };
      }

      if (
        poll.userIntervened &&
        poll.interventionReason !== 'focus_changed' &&
        poll.interventionReason !== 'verdor_frontmost'
      ) {
        await cleanupFailure();
        return {
          ok: false,
          errorCode: poll.interventionReason || 'user_intervened',
          errorMessage: tMain('notifications:computer.errors.windowStateAbnormal'),
        };
      }

      // 3. 按主窗口前后台状态决定是否展示外部顶层控制浮窗，并展开透明光学景深光幕至完全就绪。
      const armedInfo = this.armedWindows.get(input.sessionId);
      const displayAppName =
        bindRes.appName ||
        armedInfo?.appName ||
        input.targetAlias ||
        tMain('notifications:computer.defaultTargetWindow');
      const displayTitle = bindRes.windowTitle || armedInfo?.windowTitle || '';

      if (!this.resolveMainWindowForeground()) {
        this.controlWindow.updateState(
          {
            visible: true,
            themePolarity: this.resolveThemePolarity(),
            reducedMotion: false,
            state: 'active',
            appName: displayAppName,
            windowTitle: displayTitle,
            statusText: tMain('notifications:computer.expandingControl', {
              appName: displayAppName,
            }),
            canTakeover: true,
            canHandback: false,
            canStop: true,
            pendingConfirm: null,
          },
          { focusOnConfirm: false },
        );
        controlWindowShown = true;
      }

      if (positioningSupported && liveBounds && !poll.occluded) {
        this.overlayManager.setExternalMode(tentativeSlotKey, 'agent_controlled', liveBounds, false);
        overlayMounted = true;
        await this.overlayManager.waitForExpandedReady(tentativeSlotKey, 1500).catch(() => false);
      }

      // 4. 仅在窗口与视觉框完全展开后，再发 PrepareTurn -> StartTurn 并将光幕槽位切入正式租约。
      const digest = computeSubmitTurnDigestSha256(input.submitTurn);
      const targetAlias = bindRes.targetAlias || input.targetAlias || displayAppName;
      const prep = await this.bridge.prepareTurn({
        sessionId: input.sessionId,
        clientCmdId: input.clientCmdId,
        targetAlias,
        targetFingerprint: fingerprint,
        contentDigestSha256: digest,
      });
      if (!prep.ok || !prep.commitTicket) {
        await cleanupFailure();
        return {
          ok: false,
          errorCode: prep.errorCode || 'prepare_failed',
          errorMessage: prep.errorMessage || tMain('notifications:computer.errors.prepareFailed'),
        };
      }

      const start = await this.bridge.startTurn({
        sessionId: input.sessionId,
        clientCmdId: input.clientCmdId,
        commitTicket: prep.commitTicket,
        submitTurn: input.submitTurn,
        localLockAcquired: true,
        independentStopReady: true,
        visibleIndicatorReady: true,
      });
      if (!start.ok || !start.leaseId) {
        await cleanupFailure();
        return {
          ok: false,
          errorCode: start.errorCode || 'start_failed',
          errorMessage: start.errorMessage || tMain('notifications:computer.errors.startTurnFailed'),
        };
      }

      const controlEpoch = Number(start.controlEpoch || 1);
      const finalSlotKey = `${start.leaseId}:${controlEpoch}`;

      if (overlayMounted && liveBounds) {
        this.overlayManager.setExternalMode(finalSlotKey, 'agent_controlled', liveBounds, false);
        this.overlayManager.dispose(tentativeSlotKey);
        overlayMounted = false;
        await this.overlayManager.waitForExpandedReady(finalSlotKey, 1000).catch(() => false);
        this.overlayManager.triggerScanWave(finalSlotKey);
      }

      const cachedWin = this.cachedWindows.get(input.targetId)?.window;
      const boundAppId = deriveWindowAppId({
        appId: cachedWin?.appId,
        appName: displayAppName,
      });
      this.activeLease = {
        leaseId: start.leaseId,
        helperLeaseId,
        sessionId: input.sessionId,
        turnId: start.turnId,
        controlEpoch,
        targetId: input.targetId,
        targetAlias,
        targetFingerprint: fingerprint,
        appId: boundAppId,
        appName: displayAppName,
        windowTitle: displayTitle,
        overlaySlotKey: finalSlotKey,
        requiresAllowlist: false,
        overlayEnabled: positioningSupported,
        overlayOccluded: Boolean(poll.occluded),
        lastHumanClickHintSeq: poll.humanClickHintSeq ?? 0,
        startedAt: Date.now(),
        state: 'active',
        targetAlive: true,
        bounds: liveBounds,
        latestSnapshotId: '',
        nodesByRef: new Map(),
      };
      helperBound = false;
      controlWindowShown = false;

      this.armedWindows.delete(input.sessionId);
      this.clearHandbackRecord(false);
      this.startWindowPollLoop();
      this.syncControlWindowFromRuntime();
      this.emitAllState();

      return {
        ok: true,
        leaseId: start.leaseId,
        turnId: start.turnId,
        controlEpoch,
      };
    } catch (err) {
      await cleanupFailure();
      const message =
        err instanceof ComputerHelperRpcError || err instanceof Error
          ? err.message
          : tMain('notifications:computer.errors.startGenericFailed');
      const code = err instanceof ComputerHelperRpcError ? err.errorCode : 'start_error';
      return {
        ok: false,
        errorCode: code,
        errorMessage: mapFriendlyHelperError(code, message),
      };
    } finally {
      this.startingTurn = false;
    }
  }

  public async confirmHandback(leaseId: string): Promise<ComputerActionResult> {
    const rec = this.handbackRecord;
    if (!rec || rec.hint.leaseId !== leaseId) {
      return {
        ok: false,
        errorCode: 'handback_expired',
        errorMessage: tMain('notifications:computer.errors.handbackExpired'),
      };
    }
    if (rec.hint.settling) {
      return {
        ok: false,
        errorCode: 'handback_settling',
        errorMessage: tMain('notifications:computer.errors.handbackSettling'),
      };
    }
    if (Date.now() >= rec.hint.expiresAtMs) {
      this.clearHandbackRecord(true);
      return {
        ok: false,
        errorCode: 'handback_expired',
        errorMessage: tMain('notifications:computer.errors.handbackTimeout'),
      };
    }

    const startRes = await this.startTurnWithWindow({
      sessionId: rec.hint.sessionId,
      clientCmdId: `handback_${randomUUID()}`,
      targetId: rec.targetId,
      targetAlias: rec.targetAlias,
      targetFingerprint: rec.targetFingerprint,
      submitTurn: {
        prompt: tMain('notifications:computer.handbackPrompt'),
        mentions: [],
      },
    });
    if (!startRes.ok) {
      return {
        ok: false,
        errorCode: startRes.errorCode,
        errorMessage: startRes.errorMessage,
      };
    }
    this.clearHandbackRecord(true);
    return { ok: true };
  }

  public async dismissHandback(leaseId: string): Promise<ComputerActionResult> {
    if (this.handbackRecord && this.handbackRecord.hint.leaseId === leaseId) {
      this.clearHandbackRecord(true);
      this.syncControlWindowFromRuntime();
      this.emitAllState();
    }
    return { ok: true };
  }

  public async takeover(leaseId?: string): Promise<ComputerActionResult> {
    const lease = this.activeLease;
    if (!lease || (leaseId && lease.leaseId !== leaseId)) {
      return { ok: true };
    }
    await this.pauseLeaseForHuman(lease, 'user_takeover', true, true);
    return { ok: true };
  }

  public async stop(leaseId?: string): Promise<ComputerActionResult> {
    const lease = this.activeLease;
    if (!lease) {
      if (this.handbackRecord && (!leaseId || this.handbackRecord.hint.leaseId === leaseId)) {
        this.clearHandbackRecord(true);
      }
      this.hideControlWindow();
      this.emitAllState();
      return { ok: true };
    }
    if (leaseId && lease.leaseId !== leaseId) {
      return { ok: true };
    }
    this.clearHandbackRecord(false);
    await this.teardownActiveLease('stopped_by_user', 'stopped', true);
    return { ok: true };
  }

  public async openSystemPermissionSettings(
    kind: ComputerPermissionKind,
  ): Promise<ComputerActionResult> {
    if (process.platform === 'darwin' && typeof shell?.openExternal === 'function') {
      const targetUrl =
        kind === 'screen_recording'
          ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
          : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';
      await shell.openExternal(targetUrl);
      return { ok: true };
    }
    return {
      ok: false,
      errorCode: 'unsupported_platform',
      errorMessage: tMain('notifications:computer.errors.unsupportedPermissionEntry'),
    };
  }

  public async dispose(reason = 'app_shutdown'): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.stopWindowPollLoop();
    this.clearHandbackRecord(false);
    this.settlePendingConfirm('canceled');

    const active = this.activeLease;
    this.activeLease = null;
    if (active) {
      this.overlayManager.dispose(active.overlaySlotKey);
      await this.helperClient.release({ leaseId: active.helperLeaseId, reason }).catch(() => {});
    }
    this.overlayManager.disposeAll();
    this.controlWindow.destroy();
    this.unsubHelperExit?.();
    this.unsubHelperExit = null;
    this.uninstallPowerMonitorHooks();
    await this.helperClient.shutdown(reason).catch(() => {});
  }

  // ==============================
  // 私有自主选窗、启应用与首次软件授权流程
  // ==============================

  private replaceAllowedApps(ids: readonly string[]): void {
    const next = new Set<string>();
    for (const raw of ids) {
      const norm = normalizeComputerAppId(raw);
      if (norm) next.add(norm);
    }
    this.allowedApps = next;
  }

  private isAppAllowed(appId: string): boolean {
    const norm = normalizeComputerAppId(appId);
    return Boolean(norm && this.allowedApps.has(norm));
  }

  private async syncRemoteAllowedApps(sessionId = ''): Promise<void> {
    try {
      const remote = await this.bridge.getControlStatus(sessionId);
      this.computerUseEnabled = Boolean(remote.computerUseEnabled);
      this.imagesEnabled = Boolean(remote.computerUseEnabled && remote.imagesEnabled);
      if (Array.isArray(remote.allowedApps)) {
        this.replaceAllowedApps(remote.allowedApps);
      }
    } catch {
      // 保留本地最近一次同步状态
    }
  }

  private async executeListWindowsCommand(
    req: ComputerCommandRequest__Output,
  ): Promise<ComputerCommandResponse> {
    const requestId = req.requestId || '';
    const leaseId = req.leaseId || '';
    const epoch = String(req.controlEpoch || 0);
    if (this.disposed || !this.isLocalTransport) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'unavailable', tMain('notifications:computer.errors.localRequiredList'));
    }
    await this.syncRemoteAllowedApps(req.sessionId || '');
    if (!this.computerUseEnabled) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'computer_use_disabled', tMain('notifications:computer.errors.enableInSettings'));
    }
    if (this.screenLocked) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'screen_locked', tMain('notifications:computer.errors.screenLockedList'));
    }
    try {
      const windows = await this.listWindows();
      const payload = {
        windows: windows.map((w) => {
          const cached = this.cachedWindows.get(w.targetId);
          const appId = deriveWindowAppId({ appId: w.appId, appName: w.appName });
          return {
            target_id: w.targetId,
            fingerprint: w.fingerprint,
            alias: w.alias,
            app_id: appId,
            app_name: w.appName,
            window_title: w.windowTitle,
            disambiguator: w.disambiguatorLabel,
            is_minimized: Boolean(w.isMinimized),
            occluded: Boolean(cached?.occluded),
            authorized: this.isAppAllowed(appId),
          };
        }),
        allowed_apps: [...this.allowedApps],
      };
      return {
        requestId,
        leaseId,
        controlEpoch: epoch,
        ok: true,
        delivery: 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED',
        resultJson: JSON.stringify(payload),
      };
    } catch (err) {
      const code = err instanceof ComputerHelperRpcError ? err.errorCode : 'list_windows_failed';
      const msg = err instanceof Error ? err.message : tMain('notifications:computer.errors.listWindowsFailed');
      return this.failControlNotDispatched(
        requestId,
        leaseId,
        epoch,
        code,
        mapFriendlyHelperError(code, msg),
      );
    }
  }

  private async executeSelectWindowCommand(
    req: ComputerCommandRequest__Output,
  ): Promise<ComputerCommandResponse> {
    const requestId = req.requestId || '';
    const leaseId = req.leaseId || '';
    const epoch = String(req.controlEpoch || 0);
    if (this.disposed || !this.isLocalTransport) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'unavailable', tMain('notifications:computer.errors.localRequiredSelect'));
    }
    await this.syncRemoteAllowedApps(req.sessionId || '');
    if (!this.computerUseEnabled) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'computer_use_disabled', tMain('notifications:computer.errors.enableInSettings'));
    }
    if (this.screenLocked) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'screen_locked', tMain('notifications:computer.errors.screenLockedSelect'));
    }

    let parsed: {
      target_id?: string;
      app_id?: string;
      app_name?: string;
      window_title?: string;
    };
    try {
      parsed = JSON.parse(req.payloadJson || '{}') as typeof parsed;
    } catch {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'invalid_argument', tMain('notifications:computer.errors.invalidSelectArgs'));
    }

    let windows: ComputerEligibleWindow[];
    try {
      windows = await this.listWindows();
    } catch (err) {
      const code = err instanceof ComputerHelperRpcError ? err.errorCode : 'list_windows_failed';
      const msg = err instanceof Error ? err.message : tMain('notifications:computer.errors.listWindowsFailed');
      return this.failControlNotDispatched(
        requestId,
        leaseId,
        epoch,
        code,
        mapFriendlyHelperError(code, msg),
      );
    }

    const target = resolveMatchingOpenWindow(windows, {
      targetId: parsed.target_id,
      appId: parsed.app_id,
      appName: parsed.app_name,
      windowTitle: parsed.window_title,
    });
    if (!target) {
      let elevated = Boolean(this.helperClient.hasElevatedApp?.(parsed.app_id || parsed.app_name || ''));
      if (!elevated && (parsed.app_id || parsed.app_name)) {
        const matchedApp = await this.appLauncher
          .findInstalledApp({ appId: parsed.app_id, appName: parsed.app_name })
          .catch(() => null);
        if (
          matchedApp &&
          (this.helperClient.hasElevatedApp?.(matchedApp.appId) ||
            (matchedApp.shortcutTarget && this.helperClient.hasElevatedApp?.(matchedApp.shortcutTarget)))
        ) {
          elevated = true;
        }
      }
      if (elevated) {
        return this.failControlNotDispatched(
          requestId,
          leaseId,
          epoch,
          'elevated_target',
          mapFriendlyHelperError('elevated_target', ''),
        );
      }
    }
    if (!target) {
      return this.failControlNotDispatched(
        requestId,
        leaseId,
        epoch,
        'target_not_found',
        tMain('notifications:computer.errors.windowNotFound'),
      );
    }
    if (target.isMinimized) {
      return this.failControlNotDispatched(
        requestId,
        leaseId,
        epoch,
        'target_minimized',
        tMain('notifications:computer.errors.windowMinimized', { appName: target.appName }),
      );
    }

    const appId = deriveWindowAppId({ appId: target.appId, appName: target.appName });
    if (!appId || isDeniedComputerApp(appId, target.appName)) {
      return this.failControlNotDispatched(
        requestId,
        leaseId,
        epoch,
        'denied_target',
        tMain('notifications:computer.errors.deniedProtectedOperate'),
      );
    }

    let newlyAuthorizedAppId = '';
    if (!this.isAppAllowed(appId)) {
      const decision = await this.requestAppAuthorization(req, {
        appId,
        appName: target.appName,
        windowTitle: target.windowTitle,
        actionLabel: tMain('notifications:computer.auth.firstTimeUse'),
      });
      if (decision !== 'allow_once') {
        const code = decision === 'canceled' ? 'canceled' : 'denied';
        const message =
          decision === 'canceled'
            ? tMain('notifications:computer.auth.canceled')
            : tMain('notifications:computer.auth.deniedOperate', { appName: target.appName });
        return this.failControlNotDispatched(requestId, leaseId, epoch, code, message);
      }
      this.allowedApps.add(appId);
      newlyAuthorizedAppId = appId;
    }

    return this.bindAndActivateAutonomousLease(req, target, appId, newlyAuthorizedAppId, {
      launched: false,
    });
  }

  private async executeOpenAppCommand(
    req: ComputerCommandRequest__Output,
  ): Promise<ComputerCommandResponse> {
    const requestId = req.requestId || '';
    const leaseId = req.leaseId || '';
    const epoch = String(req.controlEpoch || 0);
    if (this.disposed || !this.isLocalTransport) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'unavailable', tMain('notifications:computer.errors.localRequiredOpen'));
    }
    await this.syncRemoteAllowedApps(req.sessionId || '');
    if (!this.computerUseEnabled) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'computer_use_disabled', tMain('notifications:computer.errors.enableInSettings'));
    }
    if (this.screenLocked) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'screen_locked', tMain('notifications:computer.errors.screenLockedOpen'));
    }

    let parsed: { app_id?: string; app_name?: string; elevation_notice_ack?: boolean };
    try {
      parsed = JSON.parse(req.payloadJson || '{}') as typeof parsed;
    } catch {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'invalid_argument', tMain('notifications:computer.errors.invalidOpenArgs'));
    }

    // 1. 若目标软件已有打开且未最小化的窗口，直接走同套首次授权 + 绑定复用链路。
    try {
      const existingWindows = await this.listWindows();
      const existing = resolveMatchingOpenWindow(existingWindows, {
        appId: parsed.app_id,
        appName: parsed.app_name,
      });
      if (!existing && this.helperClient.hasElevatedApp?.(parsed.app_id || parsed.app_name || '')) {
        return this.failControlNotDispatched(requestId, leaseId, epoch, 'elevated_target', mapFriendlyHelperError('elevated_target', ''));
      }
      if (existing && !existing.isMinimized) {
        const existingAppId = deriveWindowAppId({ appId: existing.appId, appName: existing.appName });
        if (!existingAppId || isDeniedComputerApp(existingAppId, existing.appName)) {
          return this.failControlNotDispatched(requestId, leaseId, epoch, 'denied_target', tMain('notifications:computer.errors.deniedProtectedOperate'));
        }
        let newlyAuthorizedAppId = '';
        if (!this.isAppAllowed(existingAppId)) {
          const decision = await this.requestAppAuthorization(req, {
            appId: existingAppId,
            appName: existing.appName,
            windowTitle: existing.windowTitle,
            actionLabel: tMain('notifications:computer.auth.firstTimeUse'),
          });
          if (decision !== 'allow_once') {
            const code = decision === 'canceled' ? 'canceled' : 'denied';
            const message =
              decision === 'canceled'
                ? tMain('notifications:computer.auth.canceled')
                : tMain('notifications:computer.auth.deniedOperate', { appName: existing.appName });
            return this.failControlNotDispatched(requestId, leaseId, epoch, code, message);
          }
          this.allowedApps.add(existingAppId);
          newlyAuthorizedAppId = existingAppId;
        }
        return this.bindAndActivateAutonomousLease(req, existing, existingAppId, newlyAuthorizedAppId, {
          launched: false,
          alreadyOpen: true,
        });
      }
    } catch (err) {
      if (err instanceof ComputerHelperRpcError || process.platform === 'win32') {
        const code = err instanceof ComputerHelperRpcError ? err.errorCode : 'list_windows_failed';
        return this.failControlNotDispatched(requestId, leaseId, epoch, code, mapFriendlyHelperError(code, tMain('notifications:computer.errors.desktopStateCheckFailed')));
      }
    }

    // 2. 检索本机已安装桌面应用目录并执行安全黑名单过滤。
    if (isDeniedComputerApp(parsed.app_id, parsed.app_name)) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'denied_target', tMain('notifications:computer.errors.deniedProtectedLaunch'));
    }
    const app = await this.appLauncher.findInstalledApp({
      appId: parsed.app_id,
      appName: parsed.app_name,
    });
    if (!app) {
      return this.failControlNotDispatched(
        requestId,
        leaseId,
        epoch,
        'app_not_found',
        tMain('notifications:computer.errors.appNotFound'),
      );
    }
    if (
      this.helperClient.hasElevatedApp?.(app.appId) ||
      (app.shortcutTarget && this.helperClient.hasElevatedApp?.(app.shortcutTarget))
    ) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'elevated_target', mapFriendlyHelperError('elevated_target', ''));
    }
    if (isDeniedComputerApp(app.appId, app.displayName)) {
      return this.failControlNotDispatched(requestId, leaseId, epoch, 'denied_target', tMain('notifications:computer.errors.deniedProtectedLaunch'));
    }

    if (app.requiresElevation && parsed.elevation_notice_ack !== true) {
      return {
        requestId, leaseId, controlEpoch: epoch, ok: true,
        delivery: 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED',
        resultJson: JSON.stringify({
          launched: false, bound: false, requires_elevation: true, app_id: app.appId,
          message: tMain('notifications:computer.auth.elevationAckRequired'),
        }),
      };
    }
    // 提权启动始终要求本机明确授权，不能仅凭同名应用的历史授权启动。
    let newlyAuthorizedAppId = '';
    if (app.requiresElevation || !this.isAppAllowed(app.appId)) {
      const decision = await this.requestAppAuthorization(req, {
        appId: app.appId,
        appName: app.displayName,
        actionLabel: app.requiresElevation
          ? tMain('notifications:computer.auth.elevationNotice')
          : tMain('notifications:computer.auth.firstTimeLaunch'),
      });
      if (decision !== 'allow_once') {
        const code = decision === 'canceled' ? 'canceled' : 'denied';
        const message =
          decision === 'canceled'
            ? tMain('notifications:computer.auth.canceled')
            : tMain('notifications:computer.auth.deniedLaunch', { appName: app.displayName });
        return this.failControlNotDispatched(requestId, leaseId, epoch, code, message);
      }
      if (!app.requiresElevation) {
        this.allowedApps.add(app.appId);
        newlyAuthorizedAppId = app.appId;
      }
    }

    // 4. 安全无 Shell 注入拉起应用，并轮询等待首个可用窗口出现。
    try {
      if (process.platform === 'win32') await this.listWindows();
      await this.appLauncher.launchApp(app);
    } catch (err) {
      if (err instanceof ComputerHelperRpcError) {
        return this.failControlNotDispatched(requestId, leaseId, epoch, err.errorCode, mapFriendlyHelperError(err.errorCode, err.message));
      }
      return this.failControlNotDispatched(
        requestId,
        leaseId,
        epoch,
        'launch_failed',
        err instanceof Error ? err.message : tMain('notifications:computer.errors.launchFailed'),
      );
    }

    const deadline = Date.now() + this.openAppPollTimeoutMs;
    while (Date.now() <= deadline && !this.disposed) {
      await delayMs(this.openAppPollIntervalMs);
      try {
        const windows = await this.listWindows();
        const found = resolveMatchingOpenWindow(windows, {
          appId: app.appId,
          appName: app.displayName,
        });
        if (
          this.helperClient.hasElevatedApp?.(app.appId) ||
          (app.shortcutTarget && this.helperClient.hasElevatedApp?.(app.shortcutTarget))
        ) {
          return this.failControlNotDispatched(requestId, leaseId, epoch, 'elevated_target', mapFriendlyHelperError('elevated_target', ''));
        }
        if (app.shortcutTarget && found && normalizeComputerAppId(found.appId) !== app.appId) continue;
        if (found && !found.isMinimized) {
          const matchedAppId = deriveWindowAppId({ appId: found.appId, appName: found.appName }) || app.appId;
          // 若运行后窗口实际暴露的 appId 与清单 appId 略有差异，同步记入白名单防被误撤。
          if (matchedAppId && matchedAppId !== app.appId) {
            this.allowedApps.add(matchedAppId);
          }
          return this.bindAndActivateAutonomousLease(
            req,
            found,
            matchedAppId,
            newlyAuthorizedAppId || (matchedAppId !== app.appId ? matchedAppId : ''),
            { launched: true },
          );
        }
      } catch (err) {
        if (err instanceof ComputerHelperRpcError && ['awaiting_elevation', 'screen_locked'].includes(err.errorCode)) {
          return this.failControlNotDispatched(requestId, leaseId, epoch, err.errorCode, mapFriendlyHelperError(err.errorCode, err.message));
        }
      }
    }

    return {
      requestId,
      leaseId,
      controlEpoch: epoch,
      ok: true,
      delivery: 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED',
      resultJson: JSON.stringify({
        launched: true,
        bound: false,
        app_id: app.appId,
        app_name: app.displayName,
        ...(newlyAuthorizedAppId ? { newly_authorized_app_id: newlyAuthorizedAppId } : {}),
        requires_elevation: Boolean(app.requiresElevation),
        message: app.requiresElevation
          ? tMain('notifications:computer.auth.launchedElevationWait')
          : tMain('notifications:computer.auth.launchedWindowNotReady'),
      }),
    };
  }

  private async bindAndActivateAutonomousLease(
    req: ComputerCommandRequest__Output,
    target: ComputerEligibleWindow,
    appId: string,
    newlyAuthorizedAppId: string,
    extra: { launched: boolean; alreadyOpen?: boolean },
  ): Promise<ComputerCommandResponse> {
    const requestId = req.requestId || '';
    const leaseId = req.leaseId || `cu_lease_${randomUUID()}`;
    const controlEpoch = Math.max(1, Number(req.controlEpoch || 1));
    const epochStr = String(controlEpoch);
    const sessionId = req.sessionId || '';
    const turnId = req.turnId || '';

    // 同一会话切换窗口时先清理旧本地租约句柄。
    if (this.activeLease) {
      await this.teardownActiveLease('switched_window', 'stopped', false);
    }

    const helperLeaseId = `hl_${randomUUID()}`;
    const slotKey = `${leaseId}:${controlEpoch}`;
    let helperBound = false;
    let overlayMounted = false;

    const cleanup = async () => {
      if (overlayMounted) {
        this.overlayManager.dispose(slotKey);
        overlayMounted = false;
      }
      if (helperBound) {
        await this.helperClient
          .release({ leaseId: helperLeaseId, reason: 'autonomous_bind_aborted' })
          .catch(() => {});
        helperBound = false;
      }
    };

    try {
      const hs = await this.helperClient.handshake();
      this.capabilities = hs.capabilities;
      if (hs.capabilities.independentStopReady === false) {
        return this.failControlNotDispatched(
          requestId,
          leaseId,
          epochStr,
          'independent_stop_entry_missing',
          tMain('notifications:computer.errors.stopEntryNotReadyBind'),
        );
      }

      const localLockPath = this.prepareLockFilePath(sessionId || 'autonomous');
      const bindRes = await this.helperClient.bindWindow({
        fingerprint: target.fingerprint,
        leaseId: helperLeaseId,
        localLockPath,
      });
      helperBound = Boolean(bindRes.bound);
      if (!bindRes.bound) {
        return this.failControlNotDispatched(
          requestId,
          leaseId,
          epochStr,
          'bind_failed',
          tMain('notifications:computer.errors.bindFailedOpen'),
        );
      }

      const poll = await this.helperClient.pollWindowState({ leaseId: helperLeaseId });
      if (poll.uacActive) throw new ComputerHelperRpcError('awaiting_elevation', 'awaiting_elevation');
      const liveBounds = poll.boundsDip ?? bindRes.boundsDip ?? target.bounds ?? null;
      if (poll.screenLocked) {
        await cleanup();
        return this.failControlNotDispatched(requestId, leaseId, epochStr, 'screen_locked', tMain('notifications:computer.errors.screenLockedPaused'));
      }
      if (!poll.alive || poll.isMinimized) {
        await cleanup();
        return this.failControlNotDispatched(
          requestId,
          leaseId,
          epochStr,
          'target_not_expanded',
          tMain('notifications:computer.errors.targetClosedOrMinimized'),
        );
      }

      const positioningSupported =
        Boolean(hs.capabilities.overlayPositioning) &&
        this.overlayManager.isOverlayPositioningSupported();
      const overlayOccluded =
        Boolean(poll.occluded) ||
        (liveBounds !== null &&
          !isExternalWindowFullyExpanded(liveBounds, {
            visible: poll.alive,
            minimized: false,
            occluded: false,
          }));

      if (positioningSupported && liveBounds && !overlayOccluded) {
        this.overlayManager.setExternalMode(slotKey, 'agent_controlled', liveBounds, false);
        overlayMounted = true;
        await this.overlayManager.waitForExpandedReady(slotKey, 1000).catch(() => false);
        this.overlayManager.triggerScanWave(slotKey);
      }

      const displayAppName =
        bindRes.appName || target.appName || tMain('notifications:computer.defaultTargetWindow');
      const displayTitle = bindRes.windowTitle || target.windowTitle || '';
      const targetAlias = bindRes.targetAlias || target.alias || displayAppName;

      this.activeLease = {
        leaseId,
        helperLeaseId,
        sessionId,
        turnId,
        controlEpoch,
        targetId: target.targetId,
        targetAlias,
        targetFingerprint: target.fingerprint,
        appId,
        appName: displayAppName,
        windowTitle: displayTitle,
        overlaySlotKey: slotKey,
        requiresAllowlist: true,
        overlayEnabled: positioningSupported,
        overlayOccluded,
        lastHumanClickHintSeq: poll.humanClickHintSeq ?? 0,
        startedAt: Date.now(),
        state: 'active',
        targetAlive: true,
        bounds: liveBounds,
        latestSnapshotId: '',
        nodesByRef: new Map(),
      };
      helperBound = false;
      overlayMounted = false;

      this.clearHandbackRecord(false);
      this.startWindowPollLoop();
      this.syncControlWindowFromRuntime();
      this.emitAllState();

      return {
        requestId,
        leaseId,
        controlEpoch: epochStr,
        ok: true,
        delivery: 'COMPUTER_DELIVERY_OUTCOME_DISPATCHED',
        resultJson: JSON.stringify({
          bound: true,
          launched: extra.launched,
          ...(extra.alreadyOpen ? { already_open: true } : {}),
          lease_id: leaseId,
          app_id: appId,
          app_name: displayAppName,
          window_title: displayTitle,
          target_alias: targetAlias,
          target_fingerprint: target.fingerprint,
          ...(newlyAuthorizedAppId ? { newly_authorized_app_id: newlyAuthorizedAppId } : {}),
        }),
      };
    } catch (err) {
      await cleanup();
      const code = err instanceof ComputerHelperRpcError ? err.errorCode : 'bind_error';
      const msg = err instanceof Error ? err.message : tMain('notifications:computer.errors.bindTargetFailed');
      return this.failControlNotDispatched(
        requestId,
        leaseId,
        epochStr,
        code,
        mapFriendlyHelperError(code, msg),
      );
    }
  }

  private requestAppAuthorization(
    req: ComputerCommandRequest__Output,
    info: {
      readonly appId: string;
      readonly appName: string;
      readonly windowTitle?: string;
      readonly actionLabel: string;
    },
  ): Promise<'allow_once' | 'deny' | 'canceled'> {
    this.settlePendingConfirm('canceled');

    const confirmId = `cfm_${randomUUID()}`;
    const confirmRequest: ComputerConfirmRequest = {
      confirmId,
      leaseId: req.leaseId || '',
      sessionId: req.sessionId,
      controlEpoch: Number(req.controlEpoch || 0),
      appId: info.appId,
      appName: info.appName,
      ...(info.windowTitle ? { windowTitle: info.windowTitle } : {}),
      controlLabel: info.windowTitle ? `${info.appName} · ${info.windowTitle}` : info.appName,
      actionLabel: info.actionLabel,
      actionKind: 'authorize_app',
    };

    return new Promise((resolve) => {
      const settle = (outcome: 'allow_once' | 'deny' | 'canceled') => {
        if (this.pendingConfirm?.confirmId === confirmId) {
          this.pendingConfirm = null;
        }
        clearTimeout(timer);
        this.syncControlWindowFromRuntime();
        this.emitAllState();
        resolve(outcome);
      };

      const timer = setTimeout(() => {
        settle('deny');
      }, this.confirmTimeoutMs);

      this.pendingConfirm = {
        confirmId,
        requestId: req.requestId || '',
        request: confirmRequest,
        timer,
        resolve: settle,
      };
      this.syncControlWindowFromRuntime(false);
      this.emitAllState();
    });
  }

  private failControlNotDispatched(
    requestId: string,
    leaseId: string,
    controlEpoch: string,
    errorCode: string,
    errorMessage: string,
  ): ComputerCommandResponse {
    return {
      requestId,
      leaseId,
      controlEpoch,
      ok: false,
      delivery: 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED',
      errorCode,
      errorMessage,
    };
  }

  // ==============================
  // 私有指令执行与单窗读取/动作派发
  // ==============================

  private async executeObserveCommand(
    lease: ActiveLeaseRecord,
    req: ComputerCommandRequest__Output,
  ): Promise<ComputerCommandResponse> {
    const requestId = req.requestId || '';
    try {
      const poll = await this.helperClient.pollWindowState({ leaseId: lease.helperLeaseId });
      const bounds = poll.boundsDip ?? lease.bounds;
      if (poll.uacActive && !poll.screenLocked) {
        this.setElevationWait(lease, true);
        return this.failNotDispatched(lease, requestId, 'awaiting_elevation', mapFriendlyHelperError('awaiting_elevation', ''));
      }
      if (poll.alive && !poll.screenLocked) this.setElevationWait(lease, false);
      if (poll.screenLocked) {
        await this.pauseLeaseForHuman(lease, 'screen_locked', true, true);
        return this.failNotDispatched(lease, requestId, 'screen_locked', tMain('notifications:computer.errors.screenLockedPausedShort'));
      }
      if (!poll.alive) {
        const lostReason = poll.interventionReason === 'elevated_target' ? 'elevated_target' : 'target_lost';
        await this.teardownActiveLease(lostReason, 'stopped', true);
        return this.failNotDispatched(lease, requestId, lostReason, mapFriendlyHelperError(lostReason, tMain('notifications:computer.errors.authorizedWindowClosed')));
      }
      const shouldHideOverlay =
        Boolean(poll.isMinimized) ||
        Boolean(poll.occluded) ||
        (bounds !== null &&
          !isExternalWindowFullyExpanded(bounds, {
            visible: poll.alive,
            minimized: false,
            occluded: false,
          }));

      // 焦点切走或目标窗被其他软件遮挡时不再暂停租约：仅自动隐藏贴窗光幕防遮挡，后台继续静默读取。
      if (lease.overlayEnabled) {
        lease.overlayOccluded = shouldHideOverlay;
        if (shouldHideOverlay) {
          this.overlayManager.setExternalOccluded?.(lease.overlaySlotKey, true);
        } else if (bounds) {
          lease.bounds = bounds;
          this.overlayManager.syncExternalBounds(lease.overlaySlotKey, bounds, false);
          this.overlayManager.triggerScanWave(lease.overlaySlotKey);
        }
      } else if (bounds) {
        lease.bounds = bounds;
      }

      const wantImage = Boolean(req.includeImage && this.imagesEnabled);
      const obs = await this.helperClient.observe({
        leaseId: lease.helperLeaseId,
        includeImage: wantImage,
        maxImageBytes: DEFAULT_MAX_IMAGE_BYTES,
      });

      if (!obs.targetAlive) {
        await this.teardownActiveLease('target_lost', 'stopped', true);
        return this.failNotDispatched(lease, requestId, 'target_lost', tMain('notifications:computer.errors.targetWindowClosed'));
      }

      lease.latestSnapshotId = obs.snapshotId;
      lease.nodesByRef.clear();
      for (const node of obs.nodes) {
        lease.nodesByRef.set(node.ref, node);
      }
      if (obs.boundsDip) {
        lease.bounds = obs.boundsDip;
        if (lease.overlayEnabled && !lease.overlayOccluded) {
          this.overlayManager.syncExternalBounds(lease.overlaySlotKey, obs.boundsDip, false);
        }
      }

      let imageBytes = Buffer.alloc(0);
      let imageMimeType = '';
      let omittedReason = obs.imageOmittedReason ?? '';
      const region = obs.boundsDip ?? lease.bounds ?? { x: 0, y: 0, width: 800, height: 600 };

      let rawPng: Buffer | null = null;
      if (wantImage && obs.imagePngBase64) {
        rawPng = Buffer.from(obs.imagePngBase64, 'base64');
      } else if (wantImage) {
        // 开发态重编辅助程序可能导致子进程 ad-hoc 签名变化而丢失 TCC 屏幕录制条目；
        // 按精确单窗 CGWindowID 回退至拥有屏幕录制权限的 Electron 主进程 desktopCapturer 抓取同一授权单窗。
        rawPng = await this.captureSingleWindowViaDesktopCapturer(lease, region);
        if (rawPng) {
          omittedReason = '';
        }
      }

      if (wantImage && rawPng && rawPng.byteLength > 0) {
        const compressed = compressScreenshotProportionally(
          rawPng,
          {
            originX: region.x,
            originY: region.y,
            width: region.width,
            height: region.height,
          },
          DEFAULT_MAX_LONG_EDGE_PX,
          DEFAULT_IMAGE_JPEG_QUALITY,
        );
        if (compressed.bytes.byteLength <= DEFAULT_MAX_IMAGE_BYTES) {
          // 软件首次授权通过后，在用户开启图像开关的前提下免单帧二次确认直接附带当前授权单窗画面。
          imageBytes = Buffer.from(compressed.bytes);
          imageMimeType = compressed.mimeType;
        } else {
          omittedReason = 'image_exceeds_limit';
        }
      } else if (req.includeImage && !this.imagesEnabled) {
        omittedReason = 'images_disabled';
      }

      const resultJson = JSON.stringify({
        snapshot_id: obs.snapshotId,
        target_alive: obs.targetAlive,
        frontmost: obs.frontmost,
        window_size: {
          width: Math.max(1, Math.round(region.width)),
          height: Math.max(1, Math.round(region.height)),
        },
        nodes: obs.nodes,
        truncated: obs.truncated,
        ...(omittedReason ? { image_omitted_reason: omittedReason } : {}),
      });

      return {
        requestId,
        leaseId: lease.leaseId,
        controlEpoch: String(lease.controlEpoch),
        ok: true,
        delivery: 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED',
        resultJson,
        imagePng: imageBytes,
        imageMimeType,
      };
    } catch (err) {
      const code = err instanceof ComputerHelperRpcError ? err.errorCode : 'observe_failed';
      const msg = err instanceof Error ? err.message : tMain('notifications:computer.errors.observeFailed');
      if (code === 'awaiting_elevation') {
        this.setElevationWait(lease, true);
      } else if (code === 'target_lost' || code === 'elevated_target') {
        await this.teardownActiveLease(code, 'stopped', true);
      } else if (code === 'screen_locked') {
        await this.pauseLeaseForHuman(lease, code, true, true);
      }
      return this.failNotDispatched(lease, requestId, code, mapFriendlyHelperError(code, msg));
    }
  }

  private async executeActCommand(
    lease: ActiveLeaseRecord,
    req: ComputerCommandRequest__Output,
  ): Promise<ComputerCommandResponse> {
    const requestId = req.requestId || '';
    let parsed: {
      snapshot?: string;
      ref?: string;
      action?: string;
      value?: string;
      ratio_x?: number;
      ratio_y?: number;
      button?: 'left' | 'right';
      clicks?: number;
      key?: string;
      delta_x?: number;
      delta_y?: number;
    };
    try {
      parsed = JSON.parse(req.payloadJson || '{}') as typeof parsed;
    } catch {
      return this.failNotDispatched(lease, requestId, 'invalid_argument', tMain('notifications:computer.errors.invalidActArgs'));
    }

    const snapshotId = (parsed.snapshot || '').trim();
    const ref = (parsed.ref || '').trim();
    const action = parsed.action;
    const isSemanticAction = action === 'press' || action === 'set_value';
    const isUniversalAction =
      action === 'click' || action === 'type' || action === 'key' || action === 'scroll';

    if (!snapshotId || (!isSemanticAction && !isUniversalAction)) {
      return this.failNotDispatched(lease, requestId, 'invalid_argument', tMain('notifications:computer.errors.missingSnapshotOrAction'));
    }
    if (lease.awaitingElevation) {
      try {
        const probe = await this.helperClient.pollWindowState({ leaseId: lease.helperLeaseId });
        if (probe.screenLocked) {
          await this.pauseLeaseForHuman(lease, 'screen_locked', true, true);
          return this.failNotDispatched(lease, requestId, 'screen_locked', mapFriendlyHelperError('screen_locked', ''));
        }
        if (probe.uacActive) {
          this.setElevationWait(lease, true);
          return this.failNotDispatched(lease, requestId, 'awaiting_elevation', mapFriendlyHelperError('awaiting_elevation', ''));
        }
        if (!probe.alive) {
          const lostReason = probe.interventionReason === 'elevated_target' ? 'elevated_target' : 'target_lost';
          await this.teardownActiveLease(lostReason, 'stopped', true);
          return this.failNotDispatched(lease, requestId, lostReason, mapFriendlyHelperError(lostReason, tMain('notifications:computer.errors.authorizedWindowClosed')));
        }
        // UAC 刚结束，立即解除等待态；旧快照已在进入等待态时清空，后续将返回 stale_snapshot 引导重新 observe。
        this.setElevationWait(lease, false);
      } catch (err) {
        const code = err instanceof ComputerHelperRpcError ? err.errorCode : 'awaiting_elevation';
        if (code === 'screen_locked') {
          await this.pauseLeaseForHuman(lease, 'screen_locked', true, true);
        } else if (code === 'target_lost' || code === 'elevated_target') {
          await this.teardownActiveLease(code, 'stopped', true);
        }
        return this.failNotDispatched(lease, requestId, code, mapFriendlyHelperError(code, ''));
      }
    }
    if (snapshotId !== lease.latestSnapshotId) {
      return this.failNotDispatched(lease, requestId, 'stale_snapshot', tMain('notifications:computer.errors.snapshotStaleReobserve'));
    }

    let targetNode: HelperObserveNode | undefined;
    if (isSemanticAction) {
      if (!ref) {
        return this.failNotDispatched(lease, requestId, 'invalid_argument', tMain('notifications:computer.errors.missingControlRef'));
      }
      targetNode = lease.nodesByRef.get(ref);
      if (!targetNode) {
        return this.failNotDispatched(lease, requestId, 'stale_snapshot', tMain('notifications:computer.errors.controlNotFound'));
      }
      if (targetNode.role === 'password_field') {
        return this.failNotDispatched(lease, requestId, 'password_field_forbidden', tMain('notifications:computer.errors.passwordFieldForbidden'));
      }
    }

    const helperParamsBase = {
      leaseId: lease.helperLeaseId,
      requestId,
      snapshotId,
      ref,
      action,
      ...(action === 'set_value' || action === 'type' ? { value: parsed.value ?? '' } : {}),
      ...(action === 'set_value' && targetNode && typeof targetNode.value === 'string'
        ? { expectedValue: targetNode.value }
        : {}),
      ...(typeof parsed.ratio_x === 'number' ? { ratioX: parsed.ratio_x } : {}),
      ...(typeof parsed.ratio_y === 'number' ? { ratioY: parsed.ratio_y } : {}),
      ...(parsed.button === 'left' || parsed.button === 'right' ? { button: parsed.button } : {}),
      ...(typeof parsed.clicks === 'number' ? { clicks: parsed.clicks } : {}),
      ...(typeof parsed.key === 'string' && parsed.key.trim() ? { key: parsed.key.trim() } : {}),
      ...(typeof parsed.delta_x === 'number' ? { deltaX: parsed.delta_x } : {}),
      ...(typeof parsed.delta_y === 'number' ? { deltaY: parsed.delta_y } : {}),
    } as const;

    try {
      // 1. 预检定位：确认控件/目标位置仍在场，不消耗 requestId，不触发系统副作用。
      const prep = await this.helperClient.act({
        ...helperParamsBase,
        prepareOnly: true,
      });
      if (!prep.ok) {
        const prepCode = prep.errorCode || 'precheck_failed';
        if (prepCode === 'awaiting_elevation') {
          this.setElevationWait(lease, true);
        } else if (prepCode === 'target_lost' || prepCode === 'elevated_target') {
          await this.teardownActiveLease(prepCode, 'stopped', true);
        } else if (prepCode === 'screen_locked') {
          await this.pauseLeaseForHuman(lease, prepCode, true, true);
        }
        return this.failNotDispatched(
          lease,
          requestId,
          prepCode,
          mapFriendlyHelperError(prepCode, prep.errorMessage || tMain('notifications:computer.errors.windowStateChanged')),
        );
      }

      // 2. 已通过软件首次授权的活跃租约免逐动作弹窗，直接校验租约仍然有效。
      if (
        this.activeLease !== lease ||
        lease.state === 'paused_by_human' ||
        lease.state === 'stopped' ||
        lease.state === 'unknown'
      ) {
        return this.failNotDispatched(lease, requestId, 'canceled', tMain('notifications:computer.errors.pausedOrStopped'));
      }

      // 4. 在共享透明景深光幕上播放虚拟 AI 指针飞掠与点击水波纹动效（窗口被遮挡时跳过慢动效，后台直接执行）。
      if (lease.overlayEnabled && !lease.overlayOccluded && lease.bounds && prep.actionPointDip) {
        const relX = prep.actionPointDip.x - lease.bounds.x;
        const relY = prep.actionPointDip.y - lease.bounds.y;
        const glide = this.overlayManager.moveVirtualCursor(lease.overlaySlotKey, relX, relY);
        if (glide.durationMs > 0) {
          await delayMs(Math.min(glide.durationMs, 380));
        }
        this.overlayManager.pulseVirtualCursorClick(lease.overlaySlotKey, relX, relY);
      }

      // 5. 跨过串行派发点，调用系统辅助 API，并如实回传三态投递结果。
      const res = await this.helperClient.act({
        ...helperParamsBase,
        prepareOnly: false,
      });

      if (res.delivery === 'unknown') {
        lease.state = 'unknown';
        lease.reason = 'delivery_unknown';
        this.stopWindowPollLoop();
        this.syncControlWindowFromRuntime();
        this.emitAllState();
        return {
          requestId,
          leaseId: lease.leaseId,
          controlEpoch: String(lease.controlEpoch),
          ok: false,
          delivery: 'COMPUTER_DELIVERY_OUTCOME_UNKNOWN',
          errorCode: 'delivery_unknown',
          errorMessage: tMain('notifications:computer.errors.deliveryUnknownLocked'),
        };
      }

      if (!res.ok) {
        if (res.errorCode === 'awaiting_elevation') {
          this.setElevationWait(lease, true);
        } else if (res.errorCode === 'target_lost' || res.errorCode === 'elevated_target') {
          await this.teardownActiveLease(res.errorCode, 'stopped', true);
        } else if (res.errorCode === 'screen_locked') {
          await this.pauseLeaseForHuman(lease, res.errorCode, true, true);
        }
        return {
          requestId,
          leaseId: lease.leaseId,
          controlEpoch: String(lease.controlEpoch),
          ok: false,
          delivery: toProtoDelivery(res.delivery),
          errorCode: res.errorCode || 'act_failed',
          errorMessage: mapFriendlyHelperError(
            res.errorCode || '',
            res.errorMessage || tMain('notifications:computer.errors.actNotExecuted'),
          ),
        };
      }

      // 执行成功后使旧快照失效，迫使下一步重新观察。
      lease.latestSnapshotId = '';
      lease.nodesByRef.clear();
      return {
        requestId,
        leaseId: lease.leaseId,
        controlEpoch: String(lease.controlEpoch),
        ok: true,
        delivery: toProtoDelivery(res.delivery),
        resultJson: JSON.stringify({
          ok: true,
          delivery: res.delivery,
        }),
      };
    } catch (err) {
      const code = err instanceof ComputerHelperRpcError ? err.errorCode : 'act_failed';
      const msg = err instanceof Error ? err.message : tMain('notifications:computer.errors.actFailed');
      if (code === 'awaiting_elevation') {
        this.setElevationWait(lease, true);
      } else if (code === 'target_lost' || code === 'elevated_target') {
        await this.teardownActiveLease(code, 'stopped', true);
      } else if (code === 'screen_locked') {
        await this.pauseLeaseForHuman(lease, code, true, true);
      }
      return this.failNotDispatched(lease, requestId, code, mapFriendlyHelperError(code, msg));
    }
  }

  private async captureSingleWindowViaDesktopCapturer(
    lease: ActiveLeaseRecord,
    region: ComputerWindowBoundsDip,
  ): Promise<Buffer | null> {
    if (typeof desktopCapturer?.getSources !== 'function') {
      return null;
    }
    const windowId = extractMacWindowIdFromFingerprint(lease.targetFingerprint);
    if (!windowId) {
      return null;
    }
    try {
      const targetWidth = Math.min(DEFAULT_MAX_LONG_EDGE_PX, Math.max(320, Math.round(region.width || 1080)));
      const targetHeight = Math.min(DEFAULT_MAX_LONG_EDGE_PX, Math.max(240, Math.round(region.height || 720)));
      const sources = await desktopCapturer.getSources({
        types: ['window'],
        thumbnailSize: { width: targetWidth, height: targetHeight },
        fetchWindowIcons: false,
      });
      const expectedId = `window:${windowId}:0`;
      const matched = sources.find((src) => src.id === expectedId);
      if (!matched || !matched.thumbnail || matched.thumbnail.isEmpty()) {
        return null;
      }
      const png = matched.thumbnail.toPNG();
      return png && png.byteLength > 0 ? png : null;
    } catch {
      return null;
    }
  }

  private settlePendingConfirm(outcome: 'allow_once' | 'deny' | 'canceled'): void {
    const pending = this.pendingConfirm;
    if (!pending) return;
    this.pendingConfirm = null;
    clearTimeout(pending.timer);
    pending.resolve(outcome);
  }

  // ==============================
  // 私有窗口轮询、人工接管与状态收尾
  // ==============================

  private startWindowPollLoop(): void {
    this.stopWindowPollLoop();
    this.pollTimer = setInterval(() => {
      void this.pollActiveWindowOnce();
    }, this.pollIntervalMs);
  }

  private stopWindowPollLoop(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private setElevationWait(lease: ActiveLeaseRecord, waiting: boolean): void {
    if (this.activeLease !== lease || Boolean(lease.awaitingElevation) === waiting) return;
    lease.awaitingElevation = waiting;
    lease.latestSnapshotId = '';
    lease.nodesByRef.clear();
    if (waiting && lease.overlayEnabled) {
      lease.overlayOccluded = true;
      this.overlayManager.setExternalOccluded?.(lease.overlaySlotKey, true);
    }
    this.syncControlWindowFromRuntime();
    this.emitAllState();
  }

  private async pollActiveWindowOnce(): Promise<void> {
    if (this.disposed || this.pollingInFlight || !this.activeLease) return;
    const lease = this.activeLease;
    if (lease.state !== 'active' && lease.state !== 'awaiting_confirmation') return;

    this.pollingInFlight = true;
    try {
      const poll = await this.helperClient.pollWindowState({ leaseId: lease.helperLeaseId });
      if (this.activeLease !== lease || this.disposed) return;

      if (poll.screenLocked) {
        await this.pauseLeaseForHuman(lease, 'screen_locked', true, true);
        return;
      }
      if (poll.uacActive) {
        this.setElevationWait(lease, true);
        return;
      }
      if (!poll.alive) {
        const lostReason = poll.interventionReason === 'elevated_target' ? 'elevated_target' : 'target_lost';
        await this.teardownActiveLease(lostReason, 'stopped', true);
        return;
      }
      this.setElevationWait(lease, false);

      const bounds = poll.boundsDip ?? lease.bounds;
      const shouldHideOverlay =
        Boolean(poll.isMinimized) ||
        Boolean(poll.occluded) ||
        (bounds !== null &&
          !isExternalWindowFullyExpanded(bounds, {
            visible: poll.alive,
            minimized: false,
            occluded: false,
          }));

      // 仅响应受控窗口内双击接管等显式人工接管信号；切去其他软件（focus_changed）不再自动暂停。
      if (
        poll.userIntervened &&
        poll.interventionReason !== 'focus_changed' &&
        poll.interventionReason !== 'verdor_frontmost'
      ) {
        await this.pauseLeaseForHuman(
          lease,
          poll.interventionReason || 'human_double_click_takeover',
          true,
          true,
        );
        return;
      }

      // 动态同步贴窗光幕显隐与几何：窗口被遮挡或最小化时静默隐藏光幕防穿透，可见时自动恢复跟随。
      if (bounds) {
        lease.bounds = bounds;
      }
      if (lease.overlayEnabled) {
        lease.overlayOccluded = shouldHideOverlay;
        if (shouldHideOverlay) {
          this.overlayManager.setExternalOccluded?.(lease.overlaySlotKey, true);
        } else if (bounds) {
          this.overlayManager.syncExternalBounds(lease.overlaySlotKey, bounds, false);
        }
      }

      // 受控目标窗口内首次人工单击：仅在光幕浮现轻提示“再点一次接管控制”，绝不中断任务。
      if (
        typeof poll.humanClickHintSeq === 'number' &&
        poll.humanClickHintSeq > lease.lastHumanClickHintSeq
      ) {
        lease.lastHumanClickHintSeq = poll.humanClickHintSeq;
        if (lease.overlayEnabled && !lease.overlayOccluded) {
          const clickPt = poll.humanClickPointDip;
          const relX = clickPt && lease.bounds ? clickPt.x - lease.bounds.x : undefined;
          const relY = clickPt && lease.bounds ? clickPt.y - lease.bounds.y : undefined;
          this.overlayManager.showTakeoverHint?.(
            lease.overlaySlotKey,
            tMain('notifications:computer.takeoverClickHint'),
            relX,
            relY,
          );
        }
      }
    } catch {
      // 忽略单次轮询抖动；连续失联由 exit/bridge/heartbeat 兜底
    } finally {
      this.pollingInFlight = false;
    }
  }

  private async pauseLeaseForHuman(
    lease: ActiveLeaseRecord,
    reason: string,
    notifyDaemon: boolean,
    settling: boolean,
  ): Promise<void> {
    if (this.activeLease !== lease) return;
    this.stopWindowPollLoop();
    this.settlePendingConfirm('canceled');

    console.info('[computer.pause]', {
      reason: [
        'window_collapsed',
        'focus_changed',
        'focus_lost',
        'focused_control_changed',
        'screen_locked',
        'user_takeover',
        'window_not_frontmost',
        'human_double_click_takeover',
      ].includes(reason)
        ? reason
        : 'other',
      state: lease.state,
    });
    this.activeLease = null;
    this.lastControlStateForDisconnect = 'paused_by_human';
    this.overlayManager.dispose(lease.overlaySlotKey);
    await this.helperClient
      .release({ leaseId: lease.helperLeaseId, reason: reason || 'paused_by_human' })
      .catch(() => {});

    if (notifyDaemon) {
      this.bridge.sendLeaseState({
        leaseId: lease.leaseId,
        sessionId: lease.sessionId,
        turnId: lease.turnId,
        controlEpoch: String(lease.controlEpoch),
        state: toProtoControlState('paused_by_human'),
        reason: reason || 'paused_by_human',
        targetAlive: lease.targetAlive,
      });
    }

    this.createHandbackHint(lease, reason, settling);
    this.syncControlWindowFromRuntime();
    this.emitAllState();
  }

  private async teardownActiveLease(
    reason: string,
    finalState: ComputerControlState,
    notifyDaemon: boolean,
  ): Promise<void> {
    const lease = this.activeLease;
    if (!lease) {
      this.hideControlWindow();
      return;
    }
    this.stopWindowPollLoop();
    this.settlePendingConfirm('canceled');
    this.activeLease = null;
    this.lastControlStateForDisconnect = finalState;

    this.overlayManager.dispose(lease.overlaySlotKey);
    await this.helperClient.release({ leaseId: lease.helperLeaseId, reason }).catch(() => {});

    if (notifyDaemon) {
      this.bridge.sendLeaseState({
        leaseId: lease.leaseId,
        sessionId: lease.sessionId,
        turnId: lease.turnId,
        controlEpoch: String(lease.controlEpoch),
        state: toProtoControlState(finalState),
        reason,
        targetAlive: finalState !== 'stopped' ? lease.targetAlive : false,
      });
    }

    if (this.handbackRecord && this.handbackRecord.hint.leaseId === lease.leaseId && this.handbackRecord.hint.settling) {
      this.settleHandbackHint();
    }
    this.syncControlWindowFromRuntime();
    this.emitAllState();
  }

  private createHandbackHint(lease: ActiveLeaseRecord, reason: string, settling: boolean): void {
    this.clearHandbackRecord(false);
    const expiresAtMs = Date.now() + this.handbackTtlMs;
    const totalSeconds = Math.max(1, Math.ceil(this.handbackTtlMs / 1000));
    const hint: ComputerHandbackHint = {
      leaseId: lease.leaseId,
      sessionId: lease.sessionId,
      controlEpoch: lease.controlEpoch,
      appName: lease.appName,
      windowTitle: lease.windowTitle || undefined,
      settling,
      expiresAtMs,
      remainingSeconds: totalSeconds,
      reason,
    };

    const expiryTimer = setTimeout(() => {
      if (this.handbackRecord?.hint.leaseId === lease.leaseId) {
        this.clearHandbackRecord(true);
        this.syncControlWindowFromRuntime();
        this.emitAllState();
      }
    }, this.handbackTtlMs);

    const countdownTimer = setInterval(() => {
      if (!this.handbackRecord || this.handbackRecord.hint.leaseId !== lease.leaseId) return;
      const rem = Math.max(0, Math.ceil((this.handbackRecord.hint.expiresAtMs - Date.now()) / 1000));
      if (rem !== this.handbackRecord.hint.remainingSeconds) {
        this.handbackRecord.hint = {
          ...this.handbackRecord.hint,
          remainingSeconds: rem,
        };
        this.onHandbackHintChanged?.(this.handbackRecord.hint);
      }
    }, 1000);

    this.handbackRecord = {
      hint,
      targetId: lease.targetId,
      targetAlias: lease.targetAlias,
      targetFingerprint: lease.targetFingerprint,
      appId: lease.appId,
      expiryTimer,
      countdownTimer,
    };
    this.onHandbackHintChanged?.(hint);
  }

  private settleHandbackHint(): void {
    if (!this.handbackRecord || !this.handbackRecord.hint.settling) return;
    const rem = Math.max(0, Math.ceil((this.handbackRecord.hint.expiresAtMs - Date.now()) / 1000));
    this.handbackRecord.hint = {
      ...this.handbackRecord.hint,
      settling: false,
      remainingSeconds: rem,
    };
    this.syncControlWindowFromRuntime();
    this.onHandbackHintChanged?.(this.handbackRecord.hint);
    this.onStateChanged?.(this.buildStatusSnapshot());
  }

  private clearHandbackRecord(emitHintNull: boolean): void {
    const rec = this.handbackRecord;
    if (!rec) return;
    this.handbackRecord = null;
    if (rec.expiryTimer !== null) clearTimeout(rec.expiryTimer);
    if (rec.countdownTimer !== null) clearInterval(rec.countdownTimer);
    if (emitHintNull) {
      this.onHandbackHintChanged?.(null);
    }
  }

  // ==============================
  // 私有状态构建、浮窗刷新与电源监听
  // ==============================

  private buildLeaseStatusSnapshot(): ComputerLeaseStatus | null {
    const lease = this.activeLease;
    if (!lease) return null;
    return {
      leaseId: lease.leaseId,
      sessionId: lease.sessionId,
      turnId: lease.turnId,
      controlEpoch: lease.controlEpoch,
      state: lease.state,
      targetAlias: lease.targetAlias,
      ...(lease.appId ? { appId: lease.appId } : {}),
      appName: lease.appName,
      windowTitle: lease.windowTitle || undefined,
      targetAlive: lease.targetAlive,
      reason: lease.awaitingElevation ? 'awaiting_elevation' : lease.reason,
      startedAt: lease.startedAt,
    };
  }

  private buildStatusSnapshot(): ComputerControlStatusSnapshot {
    return {
      computerUseEnabled: this.computerUseEnabled,
      imagesEnabled: this.imagesEnabled,
      localTransportReady: this.isLocalTransport && this.bridge.isAttached(),
      capabilities: this.capabilities,
      allowedApps: [...this.allowedApps],
      activeLease: this.buildLeaseStatusSnapshot(),
      handbackHint: this.handbackRecord?.hint ?? null,
      pendingConfirm: this.pendingConfirm?.request ?? null,
    };
  }

  private resolveMainWindowForeground(): boolean {
    if (this.mainWindowForegroundOverride !== null) {
      return this.mainWindowForegroundOverride;
    }
    if (typeof this.isMainWindowForeground === 'function') {
      try {
        return Boolean(this.isMainWindowForeground());
      } catch {
        return false;
      }
    }
    return false;
  }

  private syncControlWindowFromRuntime(_focusOnConfirm = false): void {
    const lease = this.activeLease;
    const hint = this.handbackRecord?.hint ?? null;
    const pendingConfirm = this.pendingConfirm?.request ?? null;

    // 主窗口在前台可见时，由主窗口输入舱顶沿 DockedRim 统一承接状态、确认与交还交互，隐藏外部顶部悬浮胶囊，避免重复展示。
    if (this.resolveMainWindowForeground()) {
      this.hideControlWindow();
      return;
    }

    if (lease) {
      let statusText = tMain('notifications:computer.operatingApp', { appName: lease.appName });
      if (lease.awaitingElevation) {
        statusText = mapFriendlyHelperError('awaiting_elevation', '');
      } else if (lease.state === 'awaiting_confirmation') {
        statusText = tMain('notifications:computer.awaitingConfirm', { appName: lease.appName });
      } else if (lease.state === 'unknown') {
        statusText = tMain('notifications:computer.stateUnknown', { appName: lease.appName });
      }
      const nextWinState: ComputerControlWindowState = {
        visible: true,
        themePolarity: this.resolveThemePolarity(),
        reducedMotion: false,
        state: lease.state,
        appName: lease.appName,
        windowTitle: lease.windowTitle || undefined,
        statusText,
        canTakeover: lease.state === 'active' || lease.state === 'awaiting_confirmation',
        canHandback: false,
        canStop: true,
        pendingConfirm,
      };
      this.controlWindow.updateState(nextWinState, { focusOnConfirm: false });
      return;
    }

    if (!lease && pendingConfirm) {
      this.controlWindow.updateState(
        {
          visible: true,
          themePolarity: this.resolveThemePolarity(),
          reducedMotion: false,
          state: 'awaiting_confirmation',
          appName: pendingConfirm.appName,
          windowTitle: pendingConfirm.windowTitle,
          statusText:
            pendingConfirm.actionKind === 'authorize_app'
              ? tMain('notifications:computer.requestFirstAuth', {
                  appName: pendingConfirm.appName,
                })
              : tMain('notifications:computer.awaitingConfirm', {
                  appName: pendingConfirm.appName,
                }),
          canTakeover: false,
          canHandback: false,
          canStop: false,
          pendingConfirm,
        },
        { focusOnConfirm: false },
      );
      return;
    }

    if (hint) {
      this.controlWindow.updateState(
        {
          visible: true,
          themePolarity: this.resolveThemePolarity(),
          reducedMotion: false,
          state: 'paused_by_human',
          appName: hint.appName,
          windowTitle: hint.windowTitle,
          settling: hint.settling,
          statusText: hint.settling
            ? tMain('notifications:computer.settling')
            : tMain('notifications:computer.pausedHandback', { appName: hint.appName }),
          canTakeover: false,
          canHandback: !hint.settling,
          canStop: true,
          pendingConfirm: null,
        },
        { focusOnConfirm: false },
      );
      return;
    }

    this.hideControlWindow();
  }

  private hideControlWindow(): void {
    this.controlWindow.updateState(
      {
        visible: false,
        themePolarity: this.resolveThemePolarity(),
        reducedMotion: false,
        state: 'idle',
        appName: '',
        statusText: '',
        canTakeover: false,
        canHandback: false,
        canStop: false,
        pendingConfirm: null,
      },
      { focusOnConfirm: false },
    );
  }

  private emitAllState(): void {
    const snap = this.buildStatusSnapshot();
    this.onStateChanged?.(snap);
    this.onHandbackHintChanged?.(snap.handbackHint);

    if (this.activeLease) {
      this.onTrayStatusChanged?.({
        active: true,
        appName: this.activeLease.appName,
        stateLabel:
          this.activeLease.state === 'awaiting_confirmation'
            ? tMain('notifications:computer.trayAwaitingConfirm')
            : this.activeLease.state === 'unknown'
              ? tMain('notifications:computer.trayStateUnknown')
              : tMain('notifications:computer.trayOperating'),
        canTakeover:
          this.activeLease.state === 'active' ||
          this.activeLease.state === 'awaiting_confirmation',
      });
    } else if (this.pendingConfirm) {
      this.onTrayStatusChanged?.({
        active: true,
        appName: this.pendingConfirm.request.appName,
        stateLabel:
          this.pendingConfirm.request.actionKind === 'authorize_app'
            ? tMain('notifications:computer.trayAwaitingFirstAuth')
            : tMain('notifications:computer.trayAwaitingConfirm'),
        canTakeover: false,
      });
    } else if (this.handbackRecord) {
      this.onTrayStatusChanged?.({
        active: true,
        appName: this.handbackRecord.hint.appName,
        stateLabel: tMain('notifications:computer.trayTakenOver'),
        canTakeover: false,
      });
    } else {
      this.onTrayStatusChanged?.(null);
    }
  }

  private failNotDispatched(
    lease: ActiveLeaseRecord,
    requestId: string,
    errorCode: string,
    errorMessage: string,
  ): ComputerCommandResponse {
    return {
      requestId,
      leaseId: lease.leaseId,
      controlEpoch: String(lease.controlEpoch),
      ok: false,
      delivery: 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED',
      errorCode,
      errorMessage,
    };
  }

  private resolveThemePolarity(): 'light' | 'dark' {
    try {
      return nativeTheme?.shouldUseDarkColors ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  }

  private prepareLockFilePath(sessionId: string): string | undefined {
    try {
      fs.mkdirSync(this.lockDir, { recursive: true, mode: 0o700 });
      const safeName = sessionId.replace(/[^A-Za-z0-9_.-]/g, '_');
      return path.join(this.lockDir, `${safeName}.lock`);
    } catch {
      return undefined;
    }
  }

  private installPowerMonitorHooks(): void {
    if (typeof powerMonitor?.on !== 'function') return;
    this.lockScreenListener = () => {
      this.screenLocked = true;
      this.bridge.reportScreenLocked(true);
      if (this.activeLease) {
        void this.pauseLeaseForHuman(this.activeLease, 'screen_locked', true, true);
      }
    };
    this.unlockScreenListener = () => {
      this.screenLocked = false;
      this.bridge.reportScreenLocked(false);
    };
    this.suspendListener = () => {
      this.screenLocked = true;
      this.bridge.reportScreenLocked(true);
      if (this.activeLease) {
        void this.pauseLeaseForHuman(this.activeLease, 'system_suspend', true, true);
      }
    };
    powerMonitor.on('lock-screen', this.lockScreenListener);
    powerMonitor.on('unlock-screen', this.unlockScreenListener);
    powerMonitor.on('suspend', this.suspendListener);
  }

  private uninstallPowerMonitorHooks(): void {
    if (typeof powerMonitor?.removeListener !== 'function') return;
    if (this.lockScreenListener) powerMonitor.removeListener('lock-screen', this.lockScreenListener);
    if (this.unlockScreenListener) {
      powerMonitor.removeListener('unlock-screen', this.unlockScreenListener);
    }
    if (this.suspendListener) powerMonitor.removeListener('suspend', this.suspendListener);
    this.lockScreenListener = null;
    this.unlockScreenListener = null;
    this.suspendListener = null;
  }
}

interface HelperObserveWindowCache {
  readonly window: ComputerEligibleWindow;
  readonly boundsDip: ComputerWindowBoundsDip | null;
  readonly occluded: boolean;
}

function toProtoDelivery(outcome: 'not_dispatched' | 'dispatched' | 'unknown'): ProtoDeliveryOutcome {
  if (outcome === 'dispatched') return 'COMPUTER_DELIVERY_OUTCOME_DISPATCHED';
  if (outcome === 'unknown') return 'COMPUTER_DELIVERY_OUTCOME_UNKNOWN';
  return 'COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED';
}

function mapFriendlyHelperError(code: string, fallback: string): string {
  switch (code) {
    case 'awaiting_elevation':
      return tMain('notifications:computer.errors.awaitingElevation');
    case 'screen_locked':
      return tMain('notifications:computer.errors.screenLocked');
    case 'lock_busy':
      return tMain('notifications:computer.errors.lockBusy');
    case 'window_not_frontmost':
      return tMain('notifications:computer.errors.windowNotFrontmost');
    case 'target_lost':
      return tMain('notifications:computer.errors.targetLost');
    case 'stale_snapshot':
    case 'control_rebuilt':
    case 'value_changed_before_dispatch':
      return tMain('notifications:computer.errors.staleSnapshot');
    case 'elevated_target':
    case 'denied_target':
      return tMain('notifications:computer.errors.elevatedTarget');
    default:
      return fallback;
  }
}

function isTurnSettledRevokeReason(reason?: string): boolean {
  const normalized = (reason || '').trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized.startsWith('turn_settled') ||
    normalized === 'actor_closed' ||
    normalized === 'session_detached'
  );
}

function extractMacWindowIdFromFingerprint(fingerprint: string): string | null {
  const parts = String(fingerprint || '').split(':');
  if (parts.length === 5 && parts[0] === 'mac' && /^\d+$/.test(parts[3] || '')) {
    return parts[3]!;
  }
  return null;
}

function resolveMatchingOpenWindow(
  windows: readonly ComputerEligibleWindow[],
  query: {
    targetId?: string;
    appId?: string;
    appName?: string;
    windowTitle?: string;
  },
): ComputerEligibleWindow | null {
  const targetId = (query.targetId ?? '').trim();
  if (targetId) {
    const exact = windows.find((w) => w.targetId === targetId || w.fingerprint === targetId);
    if (exact) return exact;
  }

  const qAppId = normalizeComputerAppId(query.appId);
  const qAppName = normalizeComputerAppId(query.appName);
  const qTitle = (query.windowTitle ?? '').trim().toLowerCase();
  const stripSuffix = (v: string) =>
    v.replace(/\.desktop$/i, '').replace(/\.app$/i, '').replace(/\.exe$/i, '');

  let best: { win: ComputerEligibleWindow; score: number } | null = null;
  for (const win of windows) {
    let score = 0;
    const winAppId = deriveWindowAppId({ appId: win.appId, appName: win.appName });
    const winAppIdClean = stripSuffix(winAppId);
    const winNameNorm = normalizeComputerAppId(win.appName);
    const winAliasNorm = normalizeComputerAppId(win.alias);

    if (qAppId) {
      const qClean = stripSuffix(qAppId);
      if (winAppId === qAppId || winAppIdClean === qClean) {
        score = Math.max(score, 100);
      } else if (winAppIdClean.endsWith(`.${qClean}`) || qClean.endsWith(`.${winAppIdClean}`)) {
        score = Math.max(score, 85);
      } else if (winNameNorm === qAppId || winNameNorm === qClean) {
        score = Math.max(score, 80);
      }
    }

    if (qAppName) {
      const qClean = stripSuffix(qAppName);
      if (winNameNorm === qAppName || stripSuffix(winNameNorm) === qClean) {
        score = Math.max(score, 95);
      } else if (winAppIdClean === qClean || winAppIdClean.endsWith(`.${qClean}`)) {
        score = Math.max(score, 85);
      } else if (
        qClean.length >= 2 &&
        (winNameNorm.includes(qClean) || winAliasNorm.includes(qClean) || winAppIdClean.includes(qClean))
      ) {
        score = Math.max(score, 60);
      }
    }

    if (score === 0) continue;

    if (qTitle) {
      const titleLower = (win.windowTitle || '').toLowerCase();
      if (titleLower === qTitle) {
        score += 30;
      } else if (titleLower.includes(qTitle)) {
        score += 15;
      } else {
        score -= 20;
      }
    }
    if (!win.isMinimized) {
      score += 5;
    }

    if (!best || score > best.score) {
      best = { win, score };
    }
  }
  return best?.win ?? null;
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
