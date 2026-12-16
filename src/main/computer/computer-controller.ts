/**
 * `[Main]` 本地电脑控制（Computer Use）核心编排器、完全展开门控、本地单次确认与生命周期仲裁器（`design/0062`）。
 *
 * @remarks
 * 本模块仅运行于 Electron `main` 主进程，作为 {@link ComputerBridgeService}、
 * {@link ExternalWindowDofOverlayManager}、{@link ComputerControlWindowManager} 与
 * {@link ComputerHelperTransport} 的单一安全收口：
 * - 非本地直接连接或未挂载控制流时全部能力 fail-closed 拒绝；
 * - 发起任何动效（扫屏海浪/光学景深边框）与发送消息（`PrepareTurn -> StartTurn`）前，
 *   严格核验目标窗口已完全展开、非最小化/遮挡且透明光幕已就绪；
 * - 全部有副作用动作（`press` / `set_value`）与带图观察（`include_image`）均在本机独立控制浮窗中
 *   强制一次一确认，严禁持久放行；
 * - 人工接管、失焦、锁屏、窗口缩小或点击停止后立即释放锁与凭据，保留最多 120 秒无授权交还提醒。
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
import type {
  ComputerActionResult,
  ComputerArmWindowInput,
  ComputerArmedWindowSelection,
  ComputerCapabilitiesSnapshot,
  ComputerConfirmDecision,
  ComputerConfirmRequest,
  ComputerControlIntent,
  ComputerControlState,
  ComputerControlStatusSnapshot,
  ComputerControlWindowState,
  ComputerEligibleWindow,
  ComputerHandbackHint,
  ComputerLeaseStatus,
  ComputerPermissionKind,
  ComputerStartTurnInput,
  ComputerStartTurnResult,
  ComputerWindowBoundsDip,
} from '../../shared/types/computer';
import {
  compressScreenshotProportionally,
  type ExternalWindowDofOverlayManager,
  isExternalWindowFullyExpanded,
} from '../browser';
import {
  sanitizeComputerPreviewDataUrl,
  type ComputerControlWindowManager,
} from './control-window';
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
const DEFAULT_CONFIRM_TIMEOUT_MS = 30_000;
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

export interface ComputerControllerDeps {
  readonly overlayManager: ExternalWindowDofOverlayManager;
  readonly controlWindow: ComputerControlWindowManager;
  readonly helperClient: ComputerHelperTransport;
  readonly bridge: ComputerBridgeClient;
  readonly lockDir?: string;
  readonly desktopVersion?: string;
  readonly pollIntervalMs?: number;
  readonly confirmTimeoutMs?: number;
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
  readonly appName: string;
  readonly windowTitle: string;
  readonly overlaySlotKey: string;
  readonly startedAt: number;
  overlayEnabled: boolean;
  overlayOccluded: boolean;
  lastHumanClickHintSeq: number;
  state: ComputerControlState;
  targetAlive: boolean;
  bounds: ComputerWindowBoundsDip | null;
  reason?: string;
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
  private readonly lockDir: string;
  private readonly desktopVersion: string;
  private readonly pollIntervalMs: number;
  private readonly confirmTimeoutMs: number;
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
    this.lockDir =
      deps.lockDir ?? path.join(os.homedir(), '.verdor', 'desktop', 'computer-locks');
    this.desktopVersion = deps.desktopVersion ?? '';
    this.pollIntervalMs = Math.max(80, deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
    this.confirmTimeoutMs = Math.max(1000, deps.confirmTimeoutMs ?? DEFAULT_CONFIRM_TIMEOUT_MS);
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
        errorMessage: '无效的确认请求或裁决结果',
      };
    }
    if (!this.pendingConfirm || this.pendingConfirm.confirmId !== trimmed) {
      return {
        ok: false,
        errorCode: 'confirm_not_found',
        errorMessage: '该操作确认已过期或已处理',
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

    if (!this.isLocalTransport) {
      this.armedWindows.clear();
      this.cachedWindows.clear();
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
      if (!this.computerUseEnabled && this.activeLease) {
        await this.teardownActiveLease('computer_use_disabled', 'stopped', false);
      }
    } catch {
      // 仅本地控制状态未就绪时维持保守本地态
    }

    if (this.computerUseEnabled) {
      try {
        const hs = await this.helperClient.handshake();
        this.capabilities = hs.capabilities;
      } catch {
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
    const lease = this.activeLease;
    if (!lease || lease.leaseId !== cmd.leaseId) return;

    if (this.pendingConfirm && this.pendingConfirm.requestId === requestId) {
      const pending = this.pendingConfirm;
      this.pendingConfirm = null;
      clearTimeout(pending.timer);
      pending.resolve('canceled');
    }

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
        errorMessage: '控制租约已失效，请重新发起本轮读取',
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
        errorMessage: '上一步动作结果待核对，已锁定当前控制窗口',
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
        errorMessage: '当前窗口控制已暂停或停止',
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
      errorMessage: '不支持的桌面控制操作',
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
      const entry: ComputerEligibleWindow = {
        targetId,
        alias: item.alias || `${item.appName || '应用窗口'} #${item.windowId || '1'}`,
        fingerprint: item.fingerprint,
        appName: item.appName || '应用窗口',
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
      throw new Error('请先在本地开启“允许智能体操作此电脑”后再选择窗口');
    }
    const cached = this.cachedWindows.get(input.targetId)?.window;
    const fingerprint = input.fingerprint?.trim() || cached?.fingerprint || input.targetId;
    if (!fingerprint) {
      throw new Error('所选窗口标识无效，请刷新窗口列表后重试');
    }
    if (
      cached &&
      (cached.isMinimized ||
        (cached.bounds && !isExternalWindowFullyExpanded(cached.bounds)))
    ) {
      throw new Error('目标窗口尚未完全展开，请先将其展开显示后再选择');
    }

    const selection: ComputerArmedWindowSelection = {
      sessionId: input.sessionId,
      targetId: input.targetId,
      alias: input.alias?.trim() || cached?.alias || cached?.appName || '目标窗口',
      fingerprint,
      appName: cached?.appName || input.alias?.trim() || '应用窗口',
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
      return { ok: false, errorCode: 'disposed', errorMessage: '电脑控制服务已关闭' };
    }
    if (!this.isLocalTransport || !this.bridge.isAttached()) {
      return {
        ok: false,
        errorCode: 'unavailable',
        errorMessage: '仅可在本地连接就绪时使用电脑控制',
      };
    }
    if (this.screenLocked) {
      return {
        ok: false,
        errorCode: 'screen_locked',
        errorMessage: '当前屏幕已锁定，已中止启动电脑控制',
      };
    }
    if (this.activeLease || this.startingTurn) {
      return {
        ok: false,
        errorCode: 'busy',
        errorMessage: '当前已有窗口处于电脑控制中，请先停止后再发起新任务',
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
          errorMessage: '请先在设置中开启“允许智能体操作此电脑”',
        };
      }

      const hs = await this.helperClient.handshake();
      this.capabilities = hs.capabilities;
      if (hs.capabilities.independentStopReady === false) {
        return {
          ok: false,
          errorCode: 'independent_stop_entry_missing',
          errorMessage: '控制停止入口尚未就绪，已取消发送',
        };
      }

      // 2. 绑定目标窗口实例并强校验其已处于完全展开、可见且未遮挡状态。
      const fingerprint = input.targetFingerprint.trim() || input.targetId.trim();
      if (!fingerprint) {
        return {
          ok: false,
          errorCode: 'invalid_target',
          errorMessage: '缺少有效目标窗口身份，请重新选择窗口',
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
          errorMessage: '无法锁定目标窗口，请确认窗口已打开并可见',
        };
      }

      const poll = await this.helperClient.pollWindowState({ leaseId: helperLeaseId });
      const liveBounds = poll.boundsDip ?? bindRes.boundsDip;
      const positioningSupported =
        Boolean(hs.capabilities.overlayPositioning) &&
        this.overlayManager.isOverlayPositioningSupported();

      const minimizedOrOccluded = Boolean(poll.isMinimized || poll.occluded);
      const expandedOk =
        poll.alive &&
        !poll.screenLocked &&
        !minimizedOrOccluded &&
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
          errorMessage: '目标窗口尚未完全展开，请先将其展开显示后再发送',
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
          errorMessage: '检测到窗口状态异常，请确认目标窗口后重试',
        };
      }

      // 3. 按主窗口前后台状态决定是否展示外部顶层控制浮窗，并展开透明光学景深光幕至完全就绪。
      const armedInfo = this.armedWindows.get(input.sessionId);
      const displayAppName = bindRes.appName || armedInfo?.appName || input.targetAlias || '目标窗口';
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
            statusText: `正在展开控制画面 · ${displayAppName}`,
            canTakeover: true,
            canHandback: false,
            canStop: true,
            pendingConfirm: null,
          },
          { focusOnConfirm: false },
        );
        controlWindowShown = true;
      }

      if (positioningSupported && liveBounds) {
        this.overlayManager.setExternalMode(tentativeSlotKey, 'agent_controlled', liveBounds, false);
        overlayMounted = true;
        const overlayReady = await this.overlayManager.waitForExpandedReady(tentativeSlotKey, 1500);
        if (!overlayReady) {
          await cleanupFailure();
          return {
            ok: false,
            errorCode: 'overlay_not_ready',
            errorMessage: '窗口视觉边界尚未完全展开就绪，请保持窗口可见后重试',
          };
        }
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
          errorMessage: prep.errorMessage || '本轮电脑控制预登记失败，请重试',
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
          errorMessage: start.errorMessage || '启动电脑控制回合失败，请重试',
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

      this.activeLease = {
        leaseId: start.leaseId,
        helperLeaseId,
        sessionId: input.sessionId,
        turnId: start.turnId,
        controlEpoch,
        targetId: input.targetId,
        targetAlias,
        targetFingerprint: fingerprint,
        appName: displayAppName,
        windowTitle: displayTitle,
        overlaySlotKey: finalSlotKey,
        overlayEnabled: positioningSupported,
        overlayOccluded: false,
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
          : '启动电脑控制失败，请稍后重试';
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
        errorMessage: '交还提示已过期，请直接重新选择窗口发送',
      };
    }
    if (rec.hint.settling) {
      return {
        ok: false,
        errorCode: 'handback_settling',
        errorMessage: '上一轮操作仍在收敛中，请稍候再交还控制权',
      };
    }
    if (Date.now() >= rec.hint.expiresAtMs) {
      this.clearHandbackRecord(true);
      return {
        ok: false,
        errorCode: 'handback_expired',
        errorMessage: '交还提示已超过 120 秒有效期，请重新授权窗口',
      };
    }

    const startRes = await this.startTurnWithWindow({
      sessionId: rec.hint.sessionId,
      clientCmdId: `handback_${randomUUID()}`,
      targetId: rec.targetId,
      targetAlias: rec.targetAlias,
      targetFingerprint: rec.targetFingerprint,
      submitTurn: {
        prompt: '我已手动操作完该窗口，请先重新读取窗口当前状态，再继续协助处理。',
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
    return { ok: true };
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
  // 私有指令执行与单次确认流程
  // ==============================

  private async executeObserveCommand(
    lease: ActiveLeaseRecord,
    req: ComputerCommandRequest__Output,
  ): Promise<ComputerCommandResponse> {
    const requestId = req.requestId || '';
    try {
      const poll = await this.helperClient.pollWindowState({ leaseId: lease.helperLeaseId });
      const bounds = poll.boundsDip ?? lease.bounds;
      if (poll.screenLocked) {
        await this.pauseLeaseForHuman(lease, 'screen_locked', true, true);
        return this.failNotDispatched(lease, requestId, 'screen_locked', '屏幕已锁定，已暂停操作');
      }
      if (!poll.alive) {
        await this.teardownActiveLease('target_lost', 'stopped', true);
        return this.failNotDispatched(lease, requestId, 'target_lost', '授权窗口已关闭');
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
        return this.failNotDispatched(lease, requestId, 'target_lost', '目标窗口已关闭');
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
          const previewUrl = sanitizeComputerPreviewDataUrl(
            `data:${compressed.mimeType};base64,${compressed.bytes.toString('base64')}`,
          );
          const decision = await this.requestLocalConfirmation(lease, requestId, {
            actionKind: 'send_image',
            controlLabel: lease.windowTitle || lease.appName,
            actionLabel: '在确认后将当前窗口单帧画面发送给模型',
            previewImageDataUrl: previewUrl,
          });
          if (decision === 'allow_once') {
            imageBytes = Buffer.from(compressed.bytes);
            imageMimeType = compressed.mimeType;
          } else {
            omittedReason = decision === 'canceled' ? 'cancelled' : 'user_denied_image';
          }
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
      const msg = err instanceof Error ? err.message : '读取窗口内容失败';
      if (code === 'target_lost') {
        await this.teardownActiveLease('target_lost', 'stopped', true);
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
      return this.failNotDispatched(lease, requestId, 'invalid_argument', '操作参数格式无效');
    }

    const snapshotId = (parsed.snapshot || '').trim();
    const ref = (parsed.ref || '').trim();
    const action = parsed.action;
    const isSemanticAction = action === 'press' || action === 'set_value';
    const isUniversalAction =
      action === 'click' || action === 'type' || action === 'key' || action === 'scroll';

    if (!snapshotId || (!isSemanticAction && !isUniversalAction)) {
      return this.failNotDispatched(lease, requestId, 'invalid_argument', '缺少必要快照标识或动作类型');
    }
    if (snapshotId !== lease.latestSnapshotId) {
      return this.failNotDispatched(lease, requestId, 'stale_snapshot', '窗口画面已变化，请先重新读取');
    }

    let targetNode: HelperObserveNode | undefined;
    if (isSemanticAction) {
      if (!ref) {
        return this.failNotDispatched(lease, requestId, 'invalid_argument', '缺少必要控件引用');
      }
      targetNode = lease.nodesByRef.get(ref);
      if (!targetNode) {
        return this.failNotDispatched(lease, requestId, 'stale_snapshot', '未在最新读取结果中找到该控件');
      }
      if (targetNode.role === 'password_field') {
        return this.failNotDispatched(lease, requestId, 'password_field_forbidden', '密码输入框受保护，禁止自动写入');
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
        return this.failNotDispatched(
          lease,
          requestId,
          prep.errorCode || 'precheck_failed',
          mapFriendlyHelperError(prep.errorCode || '', prep.errorMessage || '窗口状态已变更'),
        );
      }

      // 2. 本机独立控制浮窗一次一确认。
      const confirmDetail = buildActConfirmDetail(action, targetNode, parsed);
      const decision = await this.requestLocalConfirmation(lease, requestId, confirmDetail);
      if (decision !== 'allow_once') {
        const code = decision === 'canceled' ? 'canceled' : 'denied';
        const message = decision === 'canceled' ? '本次操作已取消' : '你拒绝了本次窗口操作';
        return this.failNotDispatched(lease, requestId, code, message);
      }

      // 3. 重新确认租约尚未在等待期间被停止、接管或更换。
      if (
        this.activeLease !== lease ||
        lease.state === 'paused_by_human' ||
        lease.state === 'stopped' ||
        lease.state === 'unknown'
      ) {
        return this.failNotDispatched(lease, requestId, 'canceled', '窗口控制已暂停或停止');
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
          errorMessage: '操作已发出但未确认结果，已锁定当前控制以防重复提交',
        };
      }

      if (!res.ok) {
        if (res.errorCode === 'target_lost') {
          await this.teardownActiveLease('target_lost', 'stopped', true);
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
            res.errorMessage || '窗口操作未执行',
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
      const msg = err instanceof Error ? err.message : '窗口操作失败';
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

  private requestLocalConfirmation(
    lease: ActiveLeaseRecord,
    requestId: string,
    detail: {
      readonly actionKind: ComputerConfirmRequest['actionKind'];
      readonly controlLabel: string;
      readonly actionLabel: string;
      readonly proposedValue?: string;
      readonly previewImageDataUrl?: string;
    },
  ): Promise<'allow_once' | 'deny' | 'canceled'> {
    this.settlePendingConfirm('canceled');

    const confirmId = `cfm_${randomUUID()}`;
    const confirmRequest: ComputerConfirmRequest = {
      confirmId,
      leaseId: lease.leaseId,
      controlEpoch: lease.controlEpoch,
      appName: lease.appName,
      windowTitle: lease.windowTitle || undefined,
      controlLabel: detail.controlLabel,
      actionLabel: detail.actionLabel,
      actionKind: detail.actionKind,
      ...(detail.proposedValue !== undefined ? { proposedValue: detail.proposedValue } : {}),
      ...(detail.previewImageDataUrl
        ? { previewImageDataUrl: detail.previewImageDataUrl }
        : {}),
    };

    return new Promise((resolve) => {
      const settle = (outcome: 'allow_once' | 'deny' | 'canceled') => {
        if (this.pendingConfirm?.confirmId === confirmId) {
          this.pendingConfirm = null;
        }
        clearTimeout(timer);
        if (this.activeLease === lease && lease.state === 'awaiting_confirmation') {
          lease.state = 'active';
        }
        this.syncControlWindowFromRuntime();
        this.emitAllState();
        resolve(outcome);
      };

      const timer = setTimeout(() => {
        settle('deny');
      }, this.confirmTimeoutMs);

      this.pendingConfirm = {
        confirmId,
        requestId,
        request: confirmRequest,
        timer,
        resolve: settle,
      };
      lease.state = 'awaiting_confirmation';
      this.syncControlWindowFromRuntime(false);
      this.emitAllState();
    });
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
      if (!poll.alive) {
        await this.teardownActiveLease('target_lost', 'stopped', true);
        return;
      }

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
            '当前由幽篁操作中 · 再点一次接管控制',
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
      appName: lease.appName,
      windowTitle: lease.windowTitle || undefined,
      targetAlive: lease.targetAlive,
      reason: lease.reason,
      startedAt: lease.startedAt,
    };
  }

  private buildStatusSnapshot(): ComputerControlStatusSnapshot {
    return {
      computerUseEnabled: this.computerUseEnabled,
      imagesEnabled: this.imagesEnabled,
      localTransportReady: this.isLocalTransport && this.bridge.isAttached(),
      capabilities: this.capabilities,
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
      let statusText = `正在操作「${lease.appName}」`;
      if (lease.state === 'awaiting_confirmation') {
        statusText = `等待你的确认 ·「${lease.appName}」`;
      } else if (lease.state === 'unknown') {
        statusText = `状态待核对 · 请先查看「${lease.appName}」`;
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
            ? '正在收尾上一步操作，暂不可交还'
            : `已暂停 · 可交还「${hint.appName}」`,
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
            ? '等待确认'
            : this.activeLease.state === 'unknown'
              ? '状态待核对'
              : '正在操作',
        canTakeover:
          this.activeLease.state === 'active' ||
          this.activeLease.state === 'awaiting_confirmation',
      });
    } else if (this.handbackRecord) {
      this.onTrayStatusChanged?.({
        active: true,
        appName: this.handbackRecord.hint.appName,
        stateLabel: '已由你接管',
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
    case 'screen_locked':
      return '当前屏幕已锁定，请解锁后重试';
    case 'lock_busy':
      return '另一个本地会话正在控制应用窗口，请稍候再试';
    case 'window_not_frontmost':
      return '目标窗口已失去前台焦点，已暂停由你操作';
    case 'target_lost':
      return '目标窗口已关闭或已更换，请重新选择窗口';
    case 'stale_snapshot':
    case 'control_rebuilt':
    case 'value_changed_before_dispatch':
      return '窗口内容已变化，请先重新读取最新画面后再试';
    case 'elevated_target':
    case 'denied_target':
      return '目标应用窗口权限高于当前桌面端或受系统保护，无法控制';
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

function buildActConfirmDetail(
  action: 'press' | 'set_value' | 'click' | 'type' | 'key' | 'scroll',
  targetNode: HelperObserveNode | undefined,
  parsed: {
    value?: string;
    ratio_x?: number;
    ratio_y?: number;
    button?: 'left' | 'right';
    clicks?: number;
    key?: string;
    delta_x?: number;
    delta_y?: number;
  },
): {
  readonly actionKind: ComputerConfirmRequest['actionKind'];
  readonly controlLabel: string;
  readonly actionLabel: string;
  readonly proposedValue?: string;
} {
  if (action === 'press' || action === 'set_value') {
    const controlLabel = targetNode?.label || targetNode?.role || '目标控件';
    return {
      actionKind: action,
      controlLabel,
      actionLabel: action === 'press' ? '点击控件' : '写入文本内容',
      ...(action === 'set_value' ? { proposedValue: parsed.value ?? '' } : {}),
    };
  }
  if (action === 'click') {
    const pctX = Math.round((parsed.ratio_x ?? 0) * 100);
    const pctY = Math.round((parsed.ratio_y ?? 0) * 100);
    const label =
      parsed.button === 'right'
        ? '右键点击窗口位置'
        : parsed.clicks === 2
          ? '双击窗口位置'
          : '点击窗口位置';
    return {
      actionKind: 'click',
      controlLabel: `窗口坐标 (${pctX}%, ${pctY}%)`,
      actionLabel: label,
    };
  }
  if (action === 'scroll') {
    const pctX = Math.round((parsed.ratio_x ?? 0) * 100);
    const pctY = Math.round((parsed.ratio_y ?? 0) * 100);
    const dy = parsed.delta_y ?? 0;
    const dir = dy > 0 ? '向上滚动' : dy < 0 ? '向下滚动' : '横向滚动';
    return {
      actionKind: 'scroll',
      controlLabel: `窗口位置 (${pctX}%, ${pctY}%)`,
      actionLabel: `${dir}窗口内容`,
    };
  }
  if (action === 'type') {
    const hasPoint = typeof parsed.ratio_x === 'number' && typeof parsed.ratio_y === 'number';
    const pctLabel = hasPoint
      ? `窗口输入位置 (${Math.round(parsed.ratio_x! * 100)}%, ${Math.round(parsed.ratio_y! * 100)}%)`
      : '当前焦点输入框';
    return {
      actionKind: 'type',
      controlLabel: pctLabel,
      actionLabel: '输入文本内容',
      proposedValue: parsed.value ?? '',
    };
  }
  return {
    actionKind: 'key',
    controlLabel: '窗口键盘输入',
    actionLabel: '发送按键',
    proposedValue: (parsed.key || '').trim().toUpperCase(),
  };
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
