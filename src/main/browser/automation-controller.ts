/**
 * `[Main]` 内置浏览器 Browser Use 自动化控制器与人机共驾仲裁器（`design/0061`）。
 *
 * @remarks
 * 负责在主进程中维护受控标签页的 `webContents.debugger` 精准附着生命周期、
 * 单表面串行指令队列、受控外域导航守卫、实时人类接管（`before-mouse-event` + `before-input-event` + `controlEpoch`）、
 * DevTools 互斥降级、CDP AXTree 快照、独立实时截图、脱敏诊断缓冲与可视化圈选标注。
 */

import { nativeImage, type WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { tMain } from '../i18n';
import {
  BROWSER_TEMP_RELEASE_COMPLETED_PREFIX,
  BROWSER_TEMP_RELEASE_PAUSE_PREFIX,
  extractBrowserTempReleaseReason,
  formatSessionBrowserSurfaceKey,
  parseBrowserSurfaceKey,
  toSafeBrowserSessionKey,
  type BrowserControlState,
  type BrowserControlStateEvent,
  type BrowserElementAnnotation,
  type BrowserPaneKey,
  type BrowserSessionTabSummary,
  type BrowserSurfaceKey,
  type BrowserTabControlAction,
  type BrowserTabMaterializeEvent,
  type BrowserViewportBounds,
  type BrowserViewportPreset,
} from '../../shared/types/browser';
import {
  cancelElementAnnotationPicker,
  runElementAnnotationPicker,
} from './annotation-injector';
import { captureWithoutEmbeddedDof, type InwardDofOverlayMode } from './dof-overlay-injector';
import {
  compileAXTreeNodes,
  parseRefEpoch,
  type AXRefTarget,
  type AXScrollableNodeMeta,
  type CdpAXNode,
} from './ax-snapshot';
import {
  validateAllowedBrowserUrl,
  type BrowserSurfaceManager,
} from './browser-surface-manager';

// ==============================
// 导出常量、命令契约与自动化控制器
// ==============================

/** L3 开发者模式「高级浏览器调试能力」桌面端二次复核正向方法白名单（与 Daemon 对齐）。 */
export const ALLOWED_ADVANCED_CDP_METHODS = new Set<string>([
  'DOM.getDocument',
  'DOM.querySelector',
  'DOM.querySelectorAll',
  'DOM.getOuterHTML',
  'CSS.getComputedStyleForNode',
  'CSS.getMatchedStylesForNode',
  'Accessibility.getFullAXTree',
  'Runtime.getProperties',
  'Page.getLayoutMetrics',
  'Performance.getMetrics',
  'Emulation.setDeviceMetricsOverride',
]);

/** 单次来自 Daemon 的浏览器原子指令载荷。 */
export interface IncomingBrowserCommand {
  readonly requestId: string;
  readonly sessionId: string;
  readonly tabId: string;
  readonly action: string;
  readonly payloadJson: string;
  readonly timeoutMs: number;
  readonly expectedControlEpoch: number;
}

/** 回传给 Daemon 的单次浏览器原子指令结果。 */
export interface OutgoingBrowserCommandResult {
  readonly requestId: string;
  readonly ok: boolean;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly resultJson?: string;
  readonly imagePng?: Uint8Array;
}

/** `BrowserAutomationController` 与外层 IPC / gRPC 桥接的回调集合。 */
export interface BrowserAutomationControllerDeps {
  readonly surfaces: BrowserSurfaceManager;
  readonly onControlStateChanged: (event: BrowserControlStateEvent) => void;
  readonly onTabMaterializeRequest: (event: BrowserTabMaterializeEvent) => void;
  readonly onElementAnnotated: (annotation: BrowserElementAnnotation) => void;
  /** 可选回调：会话已打开标签页列表变更时触发，用于防抖推送心跳给 Daemon。 */
  readonly onTabListChanged?: () => void;
  /** 可选主窗口可见性探测回调；省略时回落至 `surfaces.isMainWindowVisible?.() ?? true`。 */
  readonly isMainWindowVisible?: () => boolean;
}

interface SyntheticMouseExpectation {
  readonly type: string;
  readonly button: string;
  readonly expiresAt: number;
}

interface SyntheticKeyExpectation {
  readonly key: string;
  readonly expiresAt: number;
}

interface SanitizedConsoleEntry {
  readonly level: string;
  readonly text: string;
  readonly timestamp: number;
}

interface SanitizedNetworkEntry {
  readonly requestId: string;
  readonly method: string;
  readonly origin: string;
  readonly path: string;
  readonly resourceType: string;
  status?: number;
  failed?: boolean;
  errorText?: string;
  readonly startedAt: number;
  durationMs?: number;
}

interface ScreenshotScaleMeta {
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly originX: number;
  readonly originY: number;
  readonly coordScaleX: number;
  readonly coordScaleY: number;
}

interface PendingJsDialogInfo {
  readonly type: string;
  readonly message: string;
  readonly defaultPrompt?: string;
  readonly url?: string;
  readonly openedAt: number;
}

interface PendingTemporaryRelease {
  readonly requestId: string;
  readonly reason: string;
  readonly resolve: (outcome: { resultJson: string }) => void;
  readonly reject: (err: BrowserActionError) => void;
}

interface ControlledSurfaceState {
  readonly surfaceKey: BrowserSurfaceKey;
  readonly tabId: string;
  ownerSessionId: string;
  handedOffFromUser: boolean;
  controlState: BrowserControlState;
  controlEpoch: number;
  displayHost: string;
  title: string;
  pauseReason: string;
  devtoolsOpened: boolean;
  debuggerAttached: boolean;
  expectedLocalDetach: boolean;
  documentEpoch: number;
  snapshotEpoch: number;
  refs: ReadonlyMap<string, AXRefTarget>;
  approvedHosts: Set<string>;
  /** 当前表面所属会话是否处于 YOLO 完全权限模式（网页跨域导航与重定向免授权直通）。 */
  yoloBypass: boolean;
  /** 显式 loadURL / 导航执行嵌套深度（非零期间自动接纳服务端 301/302 重定向目标主机）。 */
  navigatingLoadDepth: number;
  /** 当前挂起未处理的页面原生 JavaScript 弹窗（alert / confirm / prompt）。 */
  pendingDialog: PendingJsDialogInfo | null;
  /** 等待同步弹窗打开信号的唤醒回调集合（防止触发弹窗的动作卡死 30s）。 */
  dialogWaiters: Set<() => void>;
  /** 挂起等待用户点击「完成并继续」的临时释放请求句柄。 */
  pendingTempRelease: PendingTemporaryRelease | null;
  /** 单次交互动作期间捕获的受控页 `target="_blank"` / `window.open` 内置新标签摘要。 */
  lastChildTabOpened: { readonly tabId: string; readonly url: string } | null;
  syntheticMouseQueue: SyntheticMouseExpectation[];
  syntheticKeyQueue: SyntheticKeyExpectation[];
  /** 当前表面正在执行的 CDP 合成输入派发嵌套深度（回显免拦截保护）。 */
  syntheticDispatchDepth: number;
  /** 受控/待命锁定态下最近一次弹出点击屏蔽提醒的时间戳（毫秒，防高频刷屏）。 */
  lastBlockedHintAt: number;
  lastScreenshotMeta?: ScreenshotScaleMeta;
  consoleRing: SanitizedConsoleEntry[];
  networkRing: SanitizedNetworkEntry[];
  networkById: Map<string, SanitizedNetworkEntry>;
  inflightNetworkIds: Set<string>;
  cleanupListeners?: () => void;
}

interface PendingMaterialization {
  readonly sessionId: string;
  readonly tabId: string;
  readonly resolve: (ack: { surfaceKey: BrowserSurfaceKey; bounds: BrowserViewportBounds }) => void;
  readonly reject: (err: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface SessionOpenTabDescriptor {
  readonly tabId: string;
  readonly surfaceKey: BrowserSurfaceKey;
  readonly paneKey: BrowserPaneKey;
  readonly url: string;
  readonly title: string;
  readonly preset: BrowserViewportPreset;
  readonly active: boolean;
  readonly hydratedLazy: boolean;
  readonly controlState: BrowserControlState;
  readonly controlEpoch: number;
  readonly handedOffFromUser: boolean;
}

const MAX_DIAGNOSTIC_RING = 50;
const MAX_CONTROLLED_TABS_PER_SESSION = 4;
const SCREENSHOT_TIMEOUT_MS = 2_500;
const MAX_SCREENSHOT_PNG_BYTES = 2 * 1024 * 1024;
const SCREENSHOT_DEFAULT_MAX_LONG_EDGE = 1280;
const SCREENSHOT_TARGET_COMPRESSED_BYTES = 450 * 1024;
const MATERIALIZE_TIMEOUT_MS = 8_000;
const BLOCKED_INPUT_HINT_COOLDOWN_MS = 320;
const MODIFIER_ONLY_KEYS = new Set(['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Super']);
const DEFAULT_ALLOWED_DOMAINS = ['localhost', '127.0.0.1', '::1'];

function isAgentLockedControlState(state: BrowserControlState | undefined): boolean {
  return state === 'agent_controlled' || state === 'agent_standby';
}

/**
 * `[Main]` 管理全部受控内嵌浏览器表面的 CDP 执行、单表面串行队列、外域导航守卫、实时接管、DevTools 互斥与可视化标注。
 */
export class BrowserAutomationController {
  private readonly entriesBySurface = new Map<BrowserSurfaceKey, ControlledSurfaceState>();
  private readonly surfaceByTabId = new Map<string, BrowserSurfaceKey>();
  private readonly surfaceBySessionTab = new Map<string, BrowserSurfaceKey>();
  private readonly sessionTabsBySession = new Map<string, readonly BrowserSessionTabSummary[]>();
  private readonly sessionTabFingerprints = new Map<string, string>();
  private readonly pendingMaterializations = new Map<string, PendingMaterialization>();
  private readonly surfaceQueues = new Map<BrowserSurfaceKey, Promise<void>>();
  private readonly inflightCommands = new Map<
    string,
    { surfaceKey?: BrowserSurfaceKey; abort: (code: string, message: string) => void }
  >();
  private readonly annotatingSurfaces = new Set<BrowserSurfaceKey>();
  private allowedDomains = new Set<string>(DEFAULT_ALLOWED_DOMAINS);
  private activeSessionId: string | null = null;
  private activeSessionSet = false;
  private stateRevision = 0;

  constructor(private readonly deps: BrowserAutomationControllerDeps) {
    this.deps.surfaces.setHooks({
      isSurfaceBusy: (paneKey) => this.isSurfaceBusy(paneKey),
      isSurfaceControlled: (paneKey) => this.isSurfaceControlled(paneKey),
      isControlledNavigationAllowed: (paneKey, targetUrl, ctx) =>
        this.isControlledNavigationAllowed(paneKey, targetUrl, ctx),
      onControlledWindowOpen: (paneKey, targetUrl, disposition) =>
        this.handleControlledWindowOpen(paneKey, targetUrl, disposition),
      onSurfaceDisposed: (paneKey, reason) => this.handleSurfaceDisposed(paneKey, reason),
    });
  }

  /** 同步当前主窗口正在查看的会话 ID（`null` 表示欢迎页），并立即对账全部受控表面的景深覆层。 */
  public setActiveSession(sessionId: string | null): void {
    const trimmed = typeof sessionId === 'string' ? sessionId.trim() : '';
    this.activeSessionSet = true;
    this.activeSessionId = trimmed || null;

    const allKeys = new Set<BrowserSurfaceKey>([
      ...this.entriesBySurface.keys(),
      ...this.annotatingSurfaces,
    ]);
    for (const surfaceKey of allKeys) {
      this.syncOverlayForSurface(surfaceKey);
    }
  }

  /** 返回当前已知的前台活跃会话 ID（欢迎页或未设置时为 `null`）。 */
  public getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  /**
   * 判断指定表面当前是否应启用人类观赏型可视化节律（虚拟鼠标滑行、逐字打字延迟与海浪覆层）。
   *
   * @remarks
   * 当表面归属后台会话、被遮挡隐藏或主窗口不可见时返回 `false`，直接跳过慢动作以加速后台 CDP 执行。
   */
  public isSurfaceVisualPacingEnabled(surfaceKey: BrowserSurfaceKey): boolean {
    if (this.deps.surfaces.isSurfaceOccluded?.(surfaceKey)) {
      return false;
    }
    const entry = this.entriesBySurface.get(surfaceKey);
    if (entry?.ownerSessionId && !this.isForegroundSession(entry.ownerSessionId)) {
      return false;
    }
    if (!entry) {
      const parsed = parseBrowserSurfaceKey(surfaceKey);
      if (parsed?.sessionKey && this.activeSessionSet) {
        const activeSafe = this.activeSessionId ? toSafeBrowserSessionKey(this.activeSessionId) : null;
        if (!activeSafe || parsed.sessionKey !== activeSafe) {
          return false;
        }
      }
    }
    return Boolean(this.deps.surfaces.isSurfaceVisualPacingEnabled?.(surfaceKey));
  }

  /** 判断指定表面是否处于受控态或存在在途指令（供 LRU 驱逐保护）。 */
  public isSurfaceBusy(surfaceKey: BrowserSurfaceKey): boolean {
    const entry = this.entriesBySurface.get(surfaceKey);
    if (entry && entry.controlState !== 'idle') return true;
    for (const req of this.inflightCommands.values()) {
      if (req.surfaceKey === surfaceKey) return true;
    }
    return this.annotatingSurfaces.has(surfaceKey);
  }

  /** 判断指定表面当前是否处于智能体受控锁定态（含绿色活跃受控态与灰色对话结束待命态）。 */
  public isSurfaceControlled(surfaceKey: BrowserSurfaceKey): boolean {
    return isAgentLockedControlState(this.entriesBySurface.get(surfaceKey)?.controlState);
  }

  /** 校验受控表面顶层导航或 302 重定向的目标主机是否已获授权（YOLO 全放行、301/302 重定向链与同主域子域自动接纳，`design/0090`）。 */
  public isControlledNavigationAllowed(
    surfaceKey: BrowserSurfaceKey,
    targetUrl: string,
    context?: { readonly isRedirect?: boolean },
  ): boolean {
    const entry = this.entriesBySurface.get(surfaceKey);
    if (!entry || !isAgentLockedControlState(entry.controlState)) return true;
    const host = normalizeHostname(targetUrl);
    if (!host) return false;
    if (entry.yoloBypass) {
      entry.approvedHosts.add(host);
      return true;
    }
    if (this.allowedDomains.has(host) || entry.approvedHosts.has(host)) {
      return true;
    }
    if (entry.navigatingLoadDepth > 0 || Boolean(context?.isRedirect)) {
      entry.approvedHosts.add(host);
      return true;
    }
    if (isSameRegistrableSiteHost(host, this.allowedDomains, entry.approvedHosts)) {
      entry.approvedHosts.add(host);
      return true;
    }
    return false;
  }

  /** 返回当前所有受控/暂停态的标签页状态快照（用于受控租约状态检查）。 */
  public listBoundStates(): BrowserControlStateEvent[] {
    const out: BrowserControlStateEvent[] = [];
    for (const entry of this.entriesBySurface.values()) {
      if (entry.controlState === 'idle') continue;
      out.push(this.buildStateEvent(entry));
    }
    return out;
  }

  /**
   * 同步渲染层指定会话当前已打开的全部浏览器标签页摘要（含懒加载与普通手动标签），
   * 供智能体通过 `list_tabs` 直接查看并在需要时免交接自动接管控制。
   */
  public syncSessionTabs(sessionId: string, tabs: readonly BrowserSessionTabSummary[]): void {
    const sid = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!sid) return;

    const normalized: BrowserSessionTabSummary[] = [];
    const seen = new Set<string>();
    for (const raw of tabs) {
      if (!raw || typeof raw !== 'object') continue;
      const tabId = typeof raw.tabId === 'string' ? raw.tabId.trim() : '';
      const surfaceKey = typeof raw.surfaceKey === 'string' ? raw.surfaceKey.trim() : '';
      if (!tabId || !surfaceKey || seen.has(tabId)) continue;
      seen.add(tabId);
      const paneKey: BrowserPaneKey = raw.paneKey === 'pane-1' ? 'pane-1' : 'pane-0';
      const preset: BrowserViewportPreset = raw.preset === 'mobile_390' ? 'mobile_390' : 'fill';
      normalized.push({
        tabId,
        surfaceKey: surfaceKey as BrowserSurfaceKey,
        paneKey,
        url: typeof raw.url === 'string' ? raw.url.trim() : '',
        title: typeof raw.title === 'string' ? raw.title.slice(0, 256) : '',
        preset,
        active: Boolean(raw.active),
        hydratedLazy: Boolean(raw.hydratedLazy),
      });
    }

    const fingerprint = normalized
      .map(
        (t) =>
          `${t.tabId}\0${t.surfaceKey}\0${t.paneKey}\0${t.url}\0${t.title}\0${t.active ? '1' : '0'}\0${t.hydratedLazy ? '1' : '0'}`,
      )
      .join('\n');
    if (this.sessionTabFingerprints.get(sid) === fingerprint) {
      return;
    }

    if (normalized.length === 0) {
      this.sessionTabsBySession.delete(sid);
      this.sessionTabFingerprints.delete(sid);
    } else {
      this.sessionTabsBySession.set(sid, normalized);
      this.sessionTabFingerprints.set(sid, fingerprint);
    }
    this.deps.onTabListChanged?.();
  }

  /**
   * 返回上报给 Daemon 心跳的全部标签页快照：包含所有受控/暂停态标签，以及各会话当前已打开的空闲标签
   * （`controlState: 'idle'`），以便 Daemon 在 AI 选定任意用户标签时将其准确路由至本桌面端并走审批校验。
   */
  public listReportedStates(): BrowserControlStateEvent[] {
    const out = this.listBoundStates();
    const seen = new Set<string>(out.map((item) => sessionTabKey(item.ownerSessionId, item.tabId)));

    for (const [sid, tabs] of this.sessionTabsBySession.entries()) {
      for (const tab of tabs) {
        const key = sessionTabKey(sid, tab.tabId);
        if (seen.has(key)) continue;
        seen.add(key);
        const contents = this.deps.surfaces.getWebContents(tab.surfaceKey);
        const liveUrl = contents?.getURL() || tab.url;
        const liveTitle = contents?.getTitle() || tab.title;
        out.push({
          surfaceKey: tab.surfaceKey,
          tabId: tab.tabId,
          ownerSessionId: sid,
          handedOffFromUser: true,
          controlState: 'idle',
          controlEpoch: 0,
          stateRevision: 0,
          displayHost: extractDisplayHost(liveUrl),
          title: liveTitle || undefined,
        });
      }
    }

    const liveSurfaces = this.deps.surfaces.listSurfaces?.() ?? [];
    for (const info of liveSurfaces) {
      const sid = info.ownerSessionId?.trim();
      if (!sid) continue;
      const tabId = extractTabIdFromSurfaceKey(info.paneKey);
      const key = sessionTabKey(sid, tabId);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        surfaceKey: info.paneKey,
        tabId,
        ownerSessionId: sid,
        handedOffFromUser: !info.isolatedSessionId,
        controlState: 'idle',
        controlEpoch: 0,
        stateRevision: 0,
        displayHost: extractDisplayHost(info.url),
        title: info.title || undefined,
      });
    }

    return out;
  }

  /** 渲染层完成受控标签页物化与边界测量后的回执入口（支持 pane-0 或 pane-1 动态归属）。 */
  public ackTabMaterialized(
    requestId: string,
    surfaceKey: BrowserSurfaceKey,
    bounds: BrowserViewportBounds,
  ): void {
    const pending = this.pendingMaterializations.get(requestId);
    if (!pending) return;
    if (extractTabIdFromSurfaceKey(surfaceKey) !== pending.tabId) return;
    this.pendingMaterializations.delete(requestId);
    clearTimeout(pending.timer);
    pending.resolve({ surfaceKey, bounds });
  }

  /** 处理本机用户在桌面端点击「交给智能体 / 暂停接管 / 继续 / 收回标签」触发的控制权变更。 */
  public async setTabControlState(
    surfaceKey: BrowserSurfaceKey,
    action: BrowserTabControlAction,
    sessionId?: string,
  ): Promise<BrowserControlStateEvent> {
    const tabId = extractTabIdFromSurfaceKey(surfaceKey);
    let entry = this.entriesBySurface.get(surfaceKey);

    if (action === 'handoff') {
      const sid = (sessionId ?? '').trim();
      if (!sid) throw new Error('移交标签页给智能体需要提供当前会话 ID');
      const contents = this.deps.surfaces.getWebContents(surfaceKey);
      if (!contents) throw new Error('当前标签页尚未加载可控制的网页内容');

      if (!entry) {
        this.assertSessionTabCapacity(sid);
        entry = this.createEntry(surfaceKey, tabId, sid, true);
      } else {
        if (entry.ownerSessionId !== sid) {
          this.surfaceBySessionTab.delete(sessionTabKey(entry.ownerSessionId, entry.tabId));
          entry.ownerSessionId = sid;
          this.surfaceBySessionTab.set(sessionTabKey(sid, entry.tabId), surfaceKey);
        }
        entry.handedOffFromUser = true;
      }
      const currentUrl = contents.getURL();
      const host = normalizeHostname(currentUrl);
      if (host) entry.approvedHosts.add(host);
      entry.controlEpoch += 1;
      entry.pauseReason = '';
      entry.displayHost = extractDisplayHost(currentUrl);
      entry.title = contents.getTitle();
      this.bindWebContentsListeners(entry, contents);

      if (contents.isDevToolsOpened()) {
        entry.devtoolsOpened = true;
        entry.controlState = 'paused_by_devtools';
        entry.pauseReason = 'devtools_attached';
      } else {
        await this.ensureDebuggerAttached(entry, contents);
        entry.controlState = 'agent_controlled';
      }
      return this.emitState(entry);
    }

    if (!entry) {
      return {
        surfaceKey,
        tabId,
        ownerSessionId: sessionId ?? '',
        handedOffFromUser: false,
        controlState: 'idle',
        controlEpoch: 0,
        stateRevision: ++this.stateRevision,
        displayHost: '',
      };
    }

    if (action === 'pause') {
      this.pauseEntry(entry, 'paused_by_human', 'paused_by_user');
      return this.buildStateEvent(entry);
    }

    if (action === 'resume') {
      const contents = this.deps.surfaces.getWebContents(surfaceKey);
      if (!contents) {
        this.reclaimEntry(entry, 'surface_destroyed', true);
        throw new Error('目标标签页已关闭，无法恢复控制');
      }
      if (contents.isDevToolsOpened()) {
        entry.devtoolsOpened = true;
        entry.controlState = 'paused_by_devtools';
        entry.pauseReason = 'devtools_attached';
        this.emitState(entry);
        throw new Error('请先关闭开发者工具窗口，再恢复智能体控制');
      }
      const prevTempReleaseReason = extractBrowserTempReleaseReason(entry.pauseReason);
      const pendingRelease = entry.pendingTempRelease;
      entry.pendingTempRelease = null;

      await this.ensureDebuggerAttached(entry, contents);
      const currentUrl = contents.getURL();
      const host = normalizeHostname(currentUrl);
      if (host) entry.approvedHosts.add(host);
      entry.controlEpoch += 1;
      entry.controlState = 'agent_controlled';
      entry.devtoolsOpened = false;
      entry.displayHost = extractDisplayHost(currentUrl);
      entry.title = contents.getTitle();

      if (pendingRelease) {
        // 情况 A：当前对话回合仍在等待 temporary_release 返回 -> 直接唤醒挂起指令，同一回合零中断继续！
        entry.pauseReason = '';
        const ev = this.emitState(entry);
        pendingRelease.resolve({
          resultJson: JSON.stringify({
            status: 'resumed',
            tab_id: entry.tabId,
            url: currentUrl,
            title: entry.title,
            control_epoch: entry.controlEpoch,
          }),
        });
        return ev;
      }

      if (prevTempReleaseReason !== null) {
        // 情况 B：对话回合已结束 -> 携带一次性 temp_release_completed 信号通知 Daemon 自动拉起新对话，随后归零本地 pauseReason。
        entry.pauseReason = `${BROWSER_TEMP_RELEASE_COMPLETED_PREFIX}${prevTempReleaseReason}`;
        const completedEv = this.emitState(entry);
        entry.pauseReason = '';
        return { ...completedEv, pauseReason: undefined };
      }

      entry.pauseReason = '';
      return this.emitState(entry);
    }

    // reclaim
    this.reclaimEntry(entry, 'reclaimed_by_user', false);
    return this.buildStateEvent(entry);
  }

  /** 处理来自 Daemon 双向控制流的远端控制指令（pause / resume / reclaim，绝不接受远端 handoff）。 */
  public async handleDaemonDirective(
    sessionId: string,
    tabId: string,
    action: string,
  ): Promise<void> {
    const normalized = action.trim().toLowerCase();
    if (normalized === 'handoff') return;
    const surfaceKey = this.lookupSurfaceByTab(sessionId, tabId);
    if (!surfaceKey) return;
    const entry = this.entriesBySurface.get(surfaceKey);
    if (!entry) return;
    if (sessionId && entry.ownerSessionId !== sessionId) return;

    if (normalized === 'pause') {
      this.pauseEntry(entry, 'paused_by_human', 'paused_by_daemon');
    } else if (normalized === 'standby') {
      this.standbyEntry(entry, 'turn_settled');
    } else if (normalized === 'resume') {
      await this.setTabControlState(surfaceKey, 'resume', entry.ownerSessionId).catch(() => {});
    } else if (normalized === 'reclaim') {
      this.reclaimEntry(entry, 'reclaimed_by_daemon', false);
    }
  }

  /** 将指定会话名下所有处于绿色活跃控制态的标签页切换为灰色待命锁定态（对话回合结束时调用）。 */
  public standbySession(sessionId: string, reason = 'turn_settled'): void {
    const trimmed = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!trimmed) return;
    for (const entry of this.entriesBySurface.values()) {
      if (entry.ownerSessionId === trimmed && entry.controlState === 'agent_controlled') {
        this.standbyEntry(entry, reason);
      }
    }
  }

  /** 取消在途的指定指令（供 Daemon `CancelBrowserCommand` 调用）。 */
  public cancelCommand(requestId: string, reason: string): void {
    const inflight = this.inflightCommands.get(requestId);
    if (!inflight) return;
    this.inflightCommands.delete(requestId);
    inflight.abort('COMMAND_CANCELLED', `指令已中止：${reason || 'cancelled'}`);
  }

  /** 开启或关闭指定页面的独立可视化元素圈选标注（`AnnotationOnly`）。 */
  public async setAnnotationMode(surfaceKey: BrowserSurfaceKey, enabled: boolean): Promise<void> {
    const contents = this.deps.surfaces.getWebContents(surfaceKey);
    const tabId = extractTabIdFromSurfaceKey(surfaceKey);
    if (!contents) {
      this.annotatingSurfaces.delete(surfaceKey);
      if (enabled) throw new Error('请先在内置浏览器中打开网页，再开启元素圈选');
      this.emitAnnotationCancelled(surfaceKey, tabId);
      return;
    }

    if (!enabled) {
      this.annotatingSurfaces.delete(surfaceKey);
      await cancelElementAnnotationPicker(contents);
      this.syncOverlayForSurface(surfaceKey);
      this.emitAnnotationCancelled(surfaceKey, tabId);
      return;
    }

    // 若当前页面处于智能体受控或待命锁定态，先暂停智能体锁定，避免标注过程与页面屏蔽冲突。
    const entry = this.entriesBySurface.get(surfaceKey);
    if (entry && isAgentLockedControlState(entry.controlState)) {
      this.pauseEntry(entry, 'paused_by_human', 'annotation_picker');
    }

    this.annotatingSurfaces.add(surfaceKey);
    this.syncOverlayForSurface(surfaceKey);

    void runElementAnnotationPicker(contents, surfaceKey, tabId)
      .then((annotation) => {
        this.annotatingSurfaces.delete(surfaceKey);
        this.syncOverlayForSurface(surfaceKey);
        if (annotation) {
          this.deps.onElementAnnotated(annotation);
        } else {
          this.emitAnnotationCancelled(surfaceKey, tabId);
        }
      })
      .catch(() => {
        this.annotatingSurfaces.delete(surfaceKey);
        this.syncOverlayForSurface(surfaceKey);
        this.emitAnnotationCancelled(surfaceKey, tabId);
      });
  }

  /** 执行来自 Daemon 双向控制流的单次原子浏览器指令（同表面严格串行排队）。 */
  public async executeCommand(
    cmd: IncomingBrowserCommand,
  ): Promise<OutgoingBrowserCommandResult> {
    let args: Record<string, unknown> = {};
    if (cmd.payloadJson && cmd.payloadJson.trim() !== '') {
      try {
        const parsed = JSON.parse(cmd.payloadJson);
        if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>;
      } catch {
        return failResult(cmd.requestId, 'INVALID_ARGUMENT', '指令载荷不是合法的 JSON 对象');
      }
    }

    // 同步来自 Daemon 侧的最新信任主机配置（用于受控页内部导航守卫）。
    this.syncAllowedDomainsFromPayload(args);

    const action = cmd.action.trim();
    const surfaceKeyHint =
      action === 'list_tabs' || action === 'open' || action === 'open_tab'
        ? undefined
        : this.resolveSurfaceKeyHint(cmd.sessionId, cmd.tabId);
    const run = () => this.executeCommandCore(cmd, args, surfaceKeyHint);

    if (!surfaceKeyHint) {
      return run();
    }

    // 单表面串行队列：避免并发指令交错篡改合成鼠标队列与快照代次。
    const previous = this.surfaceQueues.get(surfaceKeyHint) ?? Promise.resolve();
    let releaseQueue!: () => void;
    const currentTail = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    const nextChain = previous.then(() => currentTail);
    this.surfaceQueues.set(surfaceKeyHint, nextChain);

    await previous;
    try {
      return await run();
    } finally {
      releaseQueue();
      if (this.surfaceQueues.get(surfaceKeyHint) === nextChain) {
        this.surfaceQueues.delete(surfaceKeyHint);
      }
    }
  }

  /** 精准撤销指定会话的全部受控租约、在途物化与隔离视图，绝不影响其他活跃会话。 */
  public revokeSession(sessionId: string, reason = 'session_disposed'): void {
    const trimmed = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!trimmed) return;
    const targetSafeKey = toSafeBrowserSessionKey(trimmed);

    this.sessionTabsBySession.delete(trimmed);
    this.sessionTabFingerprints.delete(trimmed);
    this.deps.onTabListChanged?.();

    for (const [reqId, pending] of this.pendingMaterializations.entries()) {
      if (pending.sessionId !== trimmed) continue;
      clearTimeout(pending.timer);
      pending.reject(new BrowserActionError('CLIENT_DISCONNECTED', `会话已清理，物化中止：${reason}`));
      this.pendingMaterializations.delete(reqId);
    }

    for (const entry of [...this.entriesBySurface.values()]) {
      if (entry.ownerSessionId !== trimmed) continue;
      if (entry.handedOffFromUser) {
        this.reclaimEntry(entry, reason, false);
      } else {
        this.reclaimEntry(entry, reason, true);
        this.deps.surfaces.disposeView(entry.surfaceKey);
      }
    }

    for (const surfaceKey of [...this.annotatingSurfaces]) {
      const parsed = parseBrowserSurfaceKey(surfaceKey);
      if (parsed?.sessionKey !== targetSafeKey) continue;
      this.annotatingSurfaces.delete(surfaceKey);
      this.deps.surfaces.setSurfaceDofMode?.(surfaceKey, 'idle');
      this.emitAnnotationCancelled(surfaceKey, extractTabIdFromSurfaceKey(surfaceKey));
    }
  }

  /** 在节点断开、切换节点或应用退出时，彻底解绑全部调试会话并清理状态。 */
  public revokeAll(reason = 'disconnected'): void {
    for (const [reqId, pending] of this.pendingMaterializations.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new BrowserActionError('CLIENT_DISCONNECTED', `物化中止：${reason}`));
      this.pendingMaterializations.delete(reqId);
    }
    for (const entry of [...this.entriesBySurface.values()]) {
      this.reclaimEntry(entry, reason, false);
    }
    for (const surfaceKey of [...this.annotatingSurfaces]) {
      this.deps.surfaces.setSurfaceDofMode?.(surfaceKey, 'idle');
      this.emitAnnotationCancelled(surfaceKey, extractTabIdFromSurfaceKey(surfaceKey));
    }
    this.annotatingSurfaces.clear();
  }

  // ==============================
  // 私有动作分发与 CDP 执行管线（与 Daemon 15 项工具 Schema 精确对齐）
  // ==============================

  private async executeCommandCore(
    cmd: IncomingBrowserCommand,
    args: Record<string, unknown>,
    surfaceKeyHint?: BrowserSurfaceKey,
  ): Promise<OutgoingBrowserCommandResult> {
    let aborted: { code: string; message: string } | null = null as {
      code: string;
      message: string;
    } | null;
    let rejectAbort: ((err: BrowserActionError) => void) | null = null;
    const abortPromise = new Promise<never>((_, reject) => {
      rejectAbort = reject;
    });

    this.inflightCommands.set(cmd.requestId, {
      surfaceKey: surfaceKeyHint,
      abort: (code, message) => {
        aborted = { code, message };
        rejectAbort?.(new BrowserActionError(code, message));
      },
    });

    const isUnboundedWait = cmd.action.trim() === 'temporary_release';
    const timeoutMs = cmd.timeoutMs > 0 ? Math.min(cmd.timeoutMs, 60_000) : 30_000;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = isUnboundedWait
      ? null
      : new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new BrowserActionError('TIMEOUT', `浏览器指令 ${cmd.action} 执行超时`));
          }, timeoutMs);
        });

    const work = this.dispatchAction(cmd, args);
    // 挂接静默错误吸收：若 abort/timeout 率先赢下竞态，防止底层迟到 reject 触发 unhandledRejection。
    work.catch(() => {});

    try {
      const racers: Array<Promise<{ resultJson: string; imagePng?: Uint8Array }>> = [
        work,
        abortPromise,
      ];
      if (timeoutPromise) racers.push(timeoutPromise);
      const outcome = await Promise.race(racers);
      if (aborted) {
        return failResult(cmd.requestId, aborted.code, aborted.message);
      }
      return {
        requestId: cmd.requestId,
        ok: true,
        resultJson: outcome.resultJson,
        imagePng: outcome.imagePng,
      };
    } catch (err) {
      if (err instanceof BrowserActionError) {
        return failResult(cmd.requestId, err.code, err.message);
      }
      const message = err instanceof Error ? err.message : String(err);
      if (message.startsWith('SURFACE_CAPACITY_EXCEEDED')) {
        return failResult(cmd.requestId, 'SURFACE_CAPACITY_EXCEEDED', message);
      }
      return failResult(cmd.requestId, 'EXECUTION_FAILED', message);
    } finally {
      if (timer !== null) clearTimeout(timer);
      this.inflightCommands.delete(cmd.requestId);
    }
  }

  private async dispatchAction(
    cmd: IncomingBrowserCommand,
    args: Record<string, unknown>,
  ): Promise<{ resultJson: string; imagePng?: Uint8Array }> {
    const action = cmd.action.trim();
    if (action === 'list_tabs') {
      return this.actionListTabs(cmd.sessionId);
    }
    if (action === 'open' || action === 'open_tab') {
      return this.actionOpenTab(cmd, args);
    }

    // 对尚未受控的普通用户标签执行 close_tab 时仅返回已释放，绝不关闭或销毁用户页面。
    if (action === 'close_tab') {
      const existingControlled = this.findExistingControlledEntry(cmd.sessionId, cmd.tabId);
      if (!existingControlled) {
        const openTabs = this.collectOpenTabsForSession(cmd.sessionId);
        const trimmedTabId = cmd.tabId.trim();
        const candidate = trimmedTabId
          ? openTabs.find((t) => t.tabId === trimmedTabId)
          : openTabs.length === 1
            ? openTabs[0]
            : undefined;
        if (!candidate) {
          throw new BrowserActionError('TAB_NOT_FOUND', `未找到标签页 ${cmd.tabId}`);
        }
        return {
          resultJson: JSON.stringify({ closed: false, released: true, tab_id: candidate.tabId }),
        };
      }
    }

    const entry = await this.ensureControlledEntryForAction(cmd, args);
    try {
      return await this.dispatchControlledTabAction(cmd, args, entry);
    } finally {
      entry.syntheticMouseQueue.length = 0;
      entry.syntheticKeyQueue.length = 0;
    }
  }

  private actionListTabs(sessionId: string): { resultJson: string } {
    const tabs = this.collectOpenTabsForSession(sessionId).map((tab) => ({
      tab_id: tab.tabId,
      surface_key: tab.surfaceKey,
      pane_key: tab.paneKey,
      url: tab.url,
      title: tab.title,
      display_host: extractDisplayHost(tab.url),
      control_state: tab.controlState,
      control_epoch: tab.controlEpoch,
      active: tab.active,
      hydrated_lazy: tab.hydratedLazy,
      handed_off_from_user: tab.handedOffFromUser,
    }));
    return {
      resultJson: JSON.stringify({ tabs }),
    };
  }

  private async dispatchControlledTabAction(
    cmd: IncomingBrowserCommand,
    args: Record<string, unknown>,
    entry: ControlledSurfaceState,
  ): Promise<{ resultJson: string; imagePng?: Uint8Array }> {
    const action = cmd.action.trim();
    const contents = this.deps.surfaces.getWebContents(entry.surfaceKey);
    if (!contents) {
      this.reclaimEntry(entry, 'surface_destroyed', true);
      throw new BrowserActionError('TAB_NOT_FOUND', '目标受控标签页已关闭');
    }

    // 登记来自 Daemon 已审批的本次外域主机租约与 YOLO 免网页授权状态。
    this.recordApprovedHostFromPayload(entry, args);
    this.syncYoloModeFromPayload(entry, args);

    if (action === 'close_tab') {
      const tabId = entry.tabId;
      const keepOpen = Boolean(args.keep_open) || Boolean(args.release_only);
      // P0-2 红线：用户手工移交的标签页或显式传入 keep_open=true 时仅解除受控绑定，绝不关闭页面会话；同时排除当前 close_tab 请求自身以免自中断。
      if (entry.handedOffFromUser || keepOpen) {
        this.reclaimEntry(
          entry,
          keepOpen ? 'released_by_agent' : 'closed_by_agent',
          false,
          cmd.requestId,
        );
        return { resultJson: JSON.stringify({ closed: false, released: true, tab_id: tabId }) };
      }
      this.reclaimEntry(entry, 'closed_by_agent', true, cmd.requestId);
      this.deps.surfaces.disposeView(entry.surfaceKey);
      return { resultJson: JSON.stringify({ closed: true, tab_id: tabId }) };
    }

    if (action === 'temporary_release') {
      return this.actionTemporaryRelease(cmd, args, entry, contents);
    }

    // 处于灰色待命锁定态（agent_standby）的标签页在收到新回合任意浏览器操作指令时自动重新点亮为绿色活跃受控态。
    if (entry.controlState === 'agent_standby') {
      entry.controlState = 'agent_controlled';
      entry.pauseReason = '';
      this.emitState(entry);
    }

    if (action === 'navigate') {
      this.assertNoBlockingDialog(entry);
      const navAction = typeof args.action === 'string' ? args.action.trim().toLowerCase() : '';
      if (navAction === 'back') {
        if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
        return { resultJson: JSON.stringify({ ok: true, action: 'back', url: contents.getURL() }) };
      }
      if (navAction === 'forward') {
        if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
        return { resultJson: JSON.stringify({ ok: true, action: 'forward', url: contents.getURL() }) };
      }
      if (navAction === 'reload') {
        contents.reload();
        return { resultJson: JSON.stringify({ ok: true, action: 'reload', url: contents.getURL() }) };
      }
      const rawUrl = String(args.url ?? '').trim();
      const safeUrl = validateAllowedBrowserUrl(rawUrl);
      const targetHost = normalizeHostname(safeUrl);
      if (targetHost) entry.approvedHosts.add(targetHost);
      await this.withNavigatingLoad(entry, () => contents.loadURL(safeUrl));
      const landedHost = normalizeHostname(contents.getURL());
      if (landedHost) entry.approvedHosts.add(landedHost);
      entry.documentEpoch += 1;
      entry.displayHost = extractDisplayHost(contents.getURL());
      entry.title = contents.getTitle();
      this.emitState(entry);
      return {
        resultJson: JSON.stringify({
          tab_id: entry.tabId,
          url: contents.getURL(),
          title: contents.getTitle(),
          control_epoch: entry.controlEpoch,
        }),
      };
    }

    if (action === 'console') {
      const limit = clampInt(args.limit, 20, 1, MAX_DIAGNOSTIC_RING);
      const rawLevel = typeof args.level === 'string' ? args.level.trim().toLowerCase() : 'all';
      const levelFilter = rawLevel === 'all' ? '' : rawLevel;
      const filtered = entry.consoleRing
        .filter((item) => !levelFilter || item.level === levelFilter)
        .slice(-limit);
      return { resultJson: JSON.stringify({ entries: filtered }) };
    }

    if (action === 'network') {
      const limit = clampInt(args.limit, 20, 1, MAX_DIAGNOSTIC_RING);
      const failedOnly = Boolean(args.failed_only);
      const filtered = entry.networkRing
        .filter((item) => !failedOnly || item.failed || (item.status !== undefined && item.status >= 400))
        .slice(-limit);
      return { resultJson: JSON.stringify({ entries: filtered }) };
    }

    // 下列动作均要求有效 CDP 调试会话。
    await this.ensureDebuggerAttached(entry, contents);
    this.assertStillActive(entry, cmd.expectedControlEpoch);

    if (action === 'handle_dialog') {
      const accept = Boolean(args.accept);
      const promptText =
        typeof args.prompt_text === 'string' ? args.prompt_text : undefined;
      const dialogSnap = entry.pendingDialog;
      entry.pendingDialog = null;
      await contents.debugger.sendCommand('Page.handleJavaScriptDialog', {
        accept,
        ...(promptText !== undefined ? { promptText } : {}),
      });
      return {
        resultJson: JSON.stringify({
          handled: true,
          accepted: accept,
          ...(dialogSnap
            ? { type: dialogSnap.type, message: dialogSnap.message }
            : {}),
        }),
      };
    }

    if (action === 'snapshot') {
      if (entry.pendingDialog) {
        return {
          resultJson: JSON.stringify({
            tab_id: entry.tabId,
            url: contents.getURL(),
            title: contents.getTitle(),
            snapshot_epoch: entry.snapshotEpoch,
            control_epoch: entry.controlEpoch,
            node_count: 0,
            truncated: false,
            pending_dialog: entry.pendingDialog,
            tree: `[JavaScript ${entry.pendingDialog.type} dialog open: "${entry.pendingDialog.message}" — call verdor_browser_handle_dialog to accept or dismiss]`,
          }),
        };
      }
      const interactiveOnly = args.interactive_only !== false;
      const viewportOnly = Boolean(args.viewport_only);
      const scopeSelector =
        typeof args.scope_selector === 'string' ? args.scope_selector.trim() : '';
      const maxChars = clampInt(args.max_chars, 12_000, 1000, 24_000);
      // 智能体读取页面结构快照时仅在前台可视化节律开启时触发海浪扫屏，后台离屏静默跳过。
      if (this.isSurfaceVisualPacingEnabled(entry.surfaceKey)) {
        this.deps.surfaces.triggerScreenshotWave?.(entry.surfaceKey);
      }
      const [axRes, filterAndScroll] = await Promise.all([
        contents.debugger.sendCommand('Accessibility.getFullAXTree') as Promise<{
          nodes?: CdpAXNode[];
        }>,
        this.collectSnapshotDomHints(contents, scopeSelector, viewportOnly),
      ]);
      entry.snapshotEpoch += 1;
      const compiled = compileAXTreeNodes(axRes.nodes ?? [], {
        snapshotEpoch: entry.snapshotEpoch,
        interactiveOnly,
        maxChars,
        allowedBackendNodeIds: filterAndScroll.allowedBackendNodeIds,
        scrollableNodes: filterAndScroll.scrollableNodes,
      });
      entry.refs = compiled.refs;
      return {
        resultJson: JSON.stringify({
          tab_id: entry.tabId,
          url: contents.getURL(),
          title: contents.getTitle(),
          snapshot_epoch: compiled.snapshotEpoch,
          control_epoch: entry.controlEpoch,
          node_count: compiled.nodeCount,
          truncated: compiled.truncated,
          tree: compiled.text,
        }),
      };
    }

    this.assertNoBlockingDialog(entry);

    if (action === 'screenshot') {
      const fullPage = Boolean(args.full_page);
      const ref = typeof args.ref === 'string' ? args.ref.trim() : '';
      const maxDimension = clampInt(args.max_dimension, SCREENSHOT_DEFAULT_MAX_LONG_EDGE, 320, 2048);
      const quality = clampInt(args.quality, 78, 40, 95);
      let clip: { x: number; y: number; width: number; height: number; scale: number } | undefined;
      if (ref) {
        const target = this.resolveRef(entry, ref);
        clip = await this.resolveElementClip(contents, target.backendDOMNodeId);
      }
      // 原生窗不进入网页截图；页内光幕则先隐藏，取帧后再播放扫光。
      const visualPacing = this.isSurfaceVisualPacingEnabled(entry.surfaceKey);
      if (visualPacing && process.platform !== 'linux') {
        this.deps.surfaces.triggerScreenshotWave?.(entry.surfaceKey);
      }
      const capture = () => withLocalTimeout(
        contents.debugger.sendCommand('Page.captureScreenshot', {
          format: 'png',
          fromSurface: true,
          ...(clip ? { clip } : fullPage ? { captureBeyondViewport: true } : {}),
        }) as Promise<{ data?: string }>,
        SCREENSHOT_TIMEOUT_MS,
        new BrowserActionError(
          'SURFACE_NOT_RENDERABLE',
          '当前标签页视口暂不可渲染截图（请确认浏览器面板已展开或稍后重试）',
        ),
      );
      const shot = await captureWithoutEmbeddedDof(contents, capture);
      if (visualPacing && process.platform === 'linux' && this.isSurfaceVisualPacingEnabled(entry.surfaceKey)) {
        this.deps.surfaces.triggerScreenshotWave?.(entry.surfaceKey);
      }
      const rawBase64 = shot?.data ?? '';
      if (!rawBase64) {
        throw new BrowserActionError('SURFACE_NOT_RENDERABLE', '页面未返回有效 PNG 帧');
      }
      const rawPngBytes = Buffer.from(rawBase64, 'base64');
      const logicalRegion = await this.resolveScreenshotLogicalRegion(
        entry.surfaceKey,
        contents,
        clip,
        fullPage,
      );
      const compressed = compressScreenshotProportionally(
        rawPngBytes,
        logicalRegion,
        maxDimension,
        quality,
      );
      if (compressed.bytes.byteLength > MAX_SCREENSHOT_PNG_BYTES) {
        throw new BrowserActionError('SCREENSHOT_TOO_LARGE', '截图体积超过 2 MiB 安全上限');
      }
      if (compressed.meta) {
        entry.lastScreenshotMeta = compressed.meta;
      }
      return {
        resultJson: JSON.stringify({
          tab_id: entry.tabId,
          url: contents.getURL(),
          title: contents.getTitle(),
          mime_type: compressed.mimeType,
          bytes: compressed.bytes.byteLength,
          original_bytes: rawPngBytes.byteLength,
          compression_ratio: Number(
            (compressed.bytes.byteLength / Math.max(1, rawPngBytes.byteLength)).toFixed(3),
          ),
          ...(compressed.meta
            ? {
                image_width: compressed.meta.imageWidth,
                image_height: compressed.meta.imageHeight,
                viewport_width: compressed.meta.viewportWidth,
                viewport_height: compressed.meta.viewportHeight,
                origin_x: compressed.meta.originX,
                origin_y: compressed.meta.originY,
                coord_scale_x: compressed.meta.coordScaleX,
                coord_scale_y: compressed.meta.coordScaleY,
                coordinate_mapping:
                  'css_x = origin_x + image_x * coord_scale_x, css_y = origin_y + image_y * coord_scale_y (or pass ratio_x/ratio_y in [0,1] directly to click)',
              }
            : {}),
        }),
        imagePng: new Uint8Array(compressed.bytes),
      };
    }

    if (action === 'click') {
      const resolvedTarget = await this.resolvePointTarget(entry, contents, args, 'click');
      const button = normalizeMouseButton(args.button);
      const clickCount = args.double_click ? 2 : 1;
      const modifiers = Array.isArray(args.modifiers) ? args.modifiers.map(String) : [];
      const modifierMask = computeModifierMask(modifiers);
      entry.lastChildTabOpened = null;
      await this.raceWithDialogOpening(entry, () =>
        this.dispatchSyntheticClick(
          entry,
          contents,
          resolvedTarget.x,
          resolvedTarget.y,
          button,
          clickCount,
          cmd.expectedControlEpoch,
          modifierMask,
        ),
      );
      const openedChild = entry.lastChildTabOpened as
        | { readonly tabId: string; readonly url: string }
        | null;
      entry.lastChildTabOpened = null;
      return {
        resultJson: JSON.stringify({
          clicked: resolvedTarget.label,
          x: Math.round(resolvedTarget.x),
          y: Math.round(resolvedTarget.y),
          ...(openedChild
            ? { opened_tab: { tab_id: openedChild.tabId, url: openedChild.url } }
            : {}),
          ...(entry.pendingDialog ? { pending_dialog: entry.pendingDialog } : {}),
        }),
      };
    }

    if (action === 'hover') {
      const resolvedTarget = await this.resolvePointTarget(entry, contents, args, 'hover');
      const holdMs = clampInt(args.hold_ms, 180, 0, 5_000);
      await this.glideCursorTo(
        entry,
        contents,
        resolvedTarget.x,
        resolvedTarget.y,
        cmd.expectedControlEpoch,
      );
      if (holdMs > 0) {
        await this.waitCancellable(entry, cmd.expectedControlEpoch, holdMs);
      }
      return {
        resultJson: JSON.stringify({
          hovered: resolvedTarget.label,
          x: Math.round(resolvedTarget.x),
          y: Math.round(resolvedTarget.y),
          hold_ms: holdMs,
        }),
      };
    }

    if (action === 'drag') {
      const fromTarget = await this.resolvePointTarget(
        entry,
        contents,
        extractPrefixedTargetArgs(args, 'from_'),
        'drag(from)',
      );
      const toTarget = await this.resolvePointTarget(
        entry,
        contents,
        extractPrefixedTargetArgs(args, 'to_'),
        'drag(to)',
      );
      const steps = clampInt(args.steps, 12, 4, 30);
      await this.dispatchSyntheticDrag(
        entry,
        contents,
        fromTarget.x,
        fromTarget.y,
        toTarget.x,
        toTarget.y,
        steps,
        cmd.expectedControlEpoch,
      );
      return {
        resultJson: JSON.stringify({
          dragged: true,
          from: { x: Math.round(fromTarget.x), y: Math.round(fromTarget.y) },
          to: { x: Math.round(toTarget.x), y: Math.round(toTarget.y) },
          steps,
        }),
      };
    }

    if (action === 'select') {
      return this.actionSelectOption(entry, contents, args);
    }

    if (action === 'upload_file') {
      return this.actionUploadFiles(entry, contents, args);
    }

    if (action === 'fill') {
      const ref = String(args.ref ?? '').trim();
      const value = args.value !== undefined ? String(args.value) : String(args.text ?? '');
      const clearFirst =
        args.clear_first !== undefined ? Boolean(args.clear_first) : args.clear !== false;
      const submit = Boolean(args.submit);
      const target = this.resolveRef(entry, ref);
      const visualPacing = this.isSurfaceVisualPacingEnabled(entry.surfaceKey);

      // 先让虚拟鼠标滑行到位并轻点聚焦输入框，再以 DOM.focus 兜底，模拟真实点选输入流程。
      if (visualPacing) {
        try {
          const center = await this.resolveElementCenter(contents, target.backendDOMNodeId);
          await this.dispatchSyntheticClick(
            entry,
            contents,
            center.x,
            center.y,
            'left',
            1,
            cmd.expectedControlEpoch,
          );
        } catch {
          // 某些虚拟/不可测量盒模型元素回退到直接 DOM.focus。
        }
      }
      this.assertStillActive(entry, cmd.expectedControlEpoch);
      await contents.debugger.sendCommand('DOM.focus', { backendNodeId: target.backendDOMNodeId });

      if (clearFirst) {
        const resolved = (await contents.debugger.sendCommand('DOM.resolveNode', {
          backendNodeId: target.backendDOMNodeId,
        })) as { object?: { objectId?: string } };
        if (resolved.object?.objectId) {
          await contents.debugger.sendCommand('Runtime.callFunctionOn', {
            objectId: resolved.object.objectId,
            functionDeclaration:
              'function(){ if ("value" in this) { const proto = this.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set; if (setter) setter.call(this, ""); else this.value = ""; this.dispatchEvent(new Event("input", {bubbles:true})); } else if (this.isContentEditable) { this.textContent = ""; this.dispatchEvent(new Event("input", {bubbles:true})); } }',
          });
        }
      }

      if (value.length > 0) {
        await this.streamTypeText(entry, contents, value, cmd.expectedControlEpoch, visualPacing);
      }

      if (submit) {
        if (visualPacing) {
          await this.waitCancellable(entry, cmd.expectedControlEpoch, 140);
        }
        this.assertStillActive(entry, cmd.expectedControlEpoch);
        await this.raceWithDialogOpening(entry, () =>
          this.withSyntheticDispatch(entry, async () => {
            this.expectSyntheticKey(entry, 'Enter');
            this.expectSyntheticKey(entry, 'Enter');
            await contents.debugger.sendCommand('Input.dispatchKeyEvent', {
              type: 'keyDown',
              key: 'Enter',
              code: 'Enter',
              windowsVirtualKeyCode: 13,
            });
            await contents.debugger.sendCommand('Input.dispatchKeyEvent', {
              type: 'keyUp',
              key: 'Enter',
              code: 'Enter',
              windowsVirtualKeyCode: 13,
            });
          }),
        );
      }
      return {
        resultJson: JSON.stringify({
          filled: ref,
          length: value.length,
          submitted: submit,
          ...(entry.pendingDialog ? { pending_dialog: entry.pendingDialog } : {}),
        }),
      };
    }

    if (action === 'press' || action === 'press_key') {
      const key = String(args.key ?? '').trim();
      if (!key) throw new BrowserActionError('INVALID_ARGUMENT', 'key 参数不能为空');
      const ref = typeof args.ref === 'string' ? args.ref.trim() : '';
      if (ref) {
        const target = this.resolveRef(entry, ref);
        await contents.debugger.sendCommand('DOM.focus', { backendNodeId: target.backendDOMNodeId });
      }
      const modifiers = Array.isArray(args.modifiers) ? args.modifiers.map(String) : [];
      const mask = computeModifierMask(modifiers);
      await this.raceWithDialogOpening(entry, () =>
        this.withSyntheticDispatch(entry, async () => {
          this.expectSyntheticKey(entry, key);
          this.expectSyntheticKey(entry, key);
          await contents.debugger.sendCommand('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key,
            modifiers: mask,
          });
          await contents.debugger.sendCommand('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key,
            modifiers: mask,
          });
        }),
      );
      return {
        resultJson: JSON.stringify({
          pressed: key,
          ...(entry.pendingDialog ? { pending_dialog: entry.pendingDialog } : {}),
        }),
      };
    }

    if (action === 'scroll') {
      return this.actionScroll(entry, contents, args, cmd.expectedControlEpoch);
    }

    if (action === 'wait') {
      const ms = clampInt(args.ms ?? args.timeout_ms, 1000, 50, 15_000);
      const selector = typeof args.selector === 'string' ? args.selector.trim() : '';
      const text = typeof args.text === 'string' ? args.text.trim() : '';
      const networkIdle = Boolean(args.network_idle);
      if (!selector && !text && !networkIdle) {
        await delay(ms);
        return { resultJson: JSON.stringify({ waited_ms: ms }) };
      }
      const deadline = Date.now() + ms;
      let idleSince: number | null = null;
      while (Date.now() < deadline) {
        this.assertStillActive(entry, cmd.expectedControlEpoch);
        let ready = true;
        if (selector) {
          const selRes = (await contents.debugger.sendCommand('Runtime.evaluate', {
            expression: `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some(el => !el.closest('[data-verdor-internal-overlay="dof"], [data-verdor-annotation-host]'))`,
            returnByValue: true,
          })) as { result?: { value?: boolean } };
          ready = ready && selRes.result?.value === true;
        }
        if (ready && text) {
          const txtRes = (await contents.debugger.sendCommand('Runtime.evaluate', {
            // 光幕是 body 的兄弟节点，提示文本仅存在于 Closed Shadow DOM 内。
            expression: `Boolean(document.body && !document.body.closest('[data-verdor-internal-overlay="dof"], [data-verdor-annotation-host]') && typeof document.body.innerText === 'string' && document.body.innerText.includes(${JSON.stringify(text)}))`,
            returnByValue: true,
          })) as { result?: { value?: boolean } };
          ready = ready && txtRes.result?.value === true;
        }
        if (ready && networkIdle) {
          if (entry.inflightNetworkIds.size === 0) {
            if (idleSince === null) idleSince = Date.now();
            ready = Date.now() - idleSince >= 300;
          } else {
            idleSince = null;
            ready = false;
          }
        }
        if (ready) {
          return { resultJson: JSON.stringify({ matched: true, selector, text, network_idle: networkIdle }) };
        }
        await delay(150);
      }
      throw new BrowserActionError('TIMEOUT', '等待页面条件就绪超时');
    }

    if (action === 'evaluate') {
      const expression = String(args.expression ?? '').trim();
      if (!expression) throw new BrowserActionError('INVALID_ARGUMENT', 'expression 不能为空');
      const res = await this.raceWithDialogOpening(entry, () =>
        contents.debugger.sendCommand('Runtime.evaluate', {
          expression,
          returnByValue: true,
          awaitPromise: true,
          timeout: 5_000,
        }) as Promise<{
          result?: { type?: string; value?: unknown; description?: string };
          exceptionDetails?: { text?: string };
        }>,
      );
      if (res && res.exceptionDetails) {
        throw new BrowserActionError(
          'EVALUATE_ERROR',
          res.exceptionDetails.text ?? '页面脚本执行抛出异常',
        );
      }
      return {
        resultJson: JSON.stringify({
          type: res?.result?.type ?? 'undefined',
          value: res?.result?.value ?? res?.result?.description ?? null,
          ...(entry.pendingDialog ? { pending_dialog: entry.pendingDialog } : {}),
        }),
      };
    }

    if (action === 'cdp_command') {
      const method = String(args.method ?? '').trim();
      if (!ALLOWED_ADVANCED_CDP_METHODS.has(method)) {
        throw new BrowserActionError(
          'PERMISSION_DENIED',
          `桌面端白名单拒绝执行非受控 CDP 方法：${method}`,
        );
      }
      let params: Record<string, unknown> | undefined;
      if (typeof args.params_json === 'string' && args.params_json.trim() !== '') {
        try {
          const parsed = JSON.parse(args.params_json);
          if (parsed && typeof parsed === 'object') params = parsed as Record<string, unknown>;
        } catch {
          throw new BrowserActionError('INVALID_ARGUMENT', 'params_json 不是合法的 JSON 对象');
        }
      } else if (args.params && typeof args.params === 'object') {
        params = args.params as Record<string, unknown>;
      }
      const res = await contents.debugger.sendCommand(method, params);
      return { resultJson: JSON.stringify(res ?? {}) };
    }

    throw new BrowserActionError('UNSUPPORTED_ACTION', `不支持的浏览器指令：${action}`);
  }

  private async actionOpenTab(
    cmd: IncomingBrowserCommand,
    args: Record<string, unknown>,
  ): Promise<{ resultJson: string }> {
    const shouldControl = args.control !== false;
    const rawUrl = typeof args.url === 'string' && args.url.trim() ? args.url.trim() : 'http://localhost:3000';
    const safeUrl = validateAllowedBrowserUrl(rawUrl);
    const viewport: BrowserViewportPreset = args.viewport === 'mobile_390' ? 'mobile_390' : 'fill';
    const isForeground = this.isForegroundSession(cmd.sessionId);

    if (!shouldControl) {
      const tabId = `preview-${randomUUID().slice(0, 8)}`;
      const defaultSurfaceKey: BrowserSurfaceKey = cmd.sessionId.trim()
        ? formatSessionBrowserSurfaceKey(cmd.sessionId, 'pane-0', tabId)
        : `pane-0::${tabId}`;
      const materializeRequestId = `mat_${randomUUID().slice(0, 10)}`;

      if (!isForeground) {
        this.deps.onTabMaterializeRequest({
          requestId: materializeRequestId,
          sessionId: cmd.sessionId,
          tabId,
          surfaceKey: defaultSurfaceKey,
          url: safeUrl,
          viewport,
          controlled: false,
          background: true,
        });
        return {
          resultJson: JSON.stringify({
            tab_id: tabId,
            surface_key: defaultSurfaceKey,
            url: safeUrl,
            title: '',
            controlled: false,
            control_epoch: 0,
          }),
        };
      }

      const ack = await new Promise<{ surfaceKey: BrowserSurfaceKey; bounds: BrowserViewportBounds }>(
        (resolve, reject) => {
          const timer = setTimeout(() => {
            this.pendingMaterializations.delete(materializeRequestId);
            reject(new BrowserActionError('MATERIALIZE_TIMEOUT', '等待桌面端创建预览浏览器标签超时'));
          }, MATERIALIZE_TIMEOUT_MS);
          this.pendingMaterializations.set(materializeRequestId, {
            sessionId: cmd.sessionId,
            tabId,
            resolve,
            reject,
            timer,
          });
          this.deps.onTabMaterializeRequest({
            requestId: materializeRequestId,
            sessionId: cmd.sessionId,
            tabId,
            surfaceKey: defaultSurfaceKey,
            url: safeUrl,
            viewport,
            controlled: false,
            background: false,
          });
        },
      );
      if (typeof this.deps.surfaces.navigate === 'function') {
        await this.deps.surfaces.navigate(ack.surfaceKey, safeUrl, ack.bounds);
      }
      const previewContents = this.deps.surfaces.getWebContents(ack.surfaceKey);
      return {
        resultJson: JSON.stringify({
          tab_id: tabId,
          surface_key: ack.surfaceKey,
          url: previewContents?.getURL() || safeUrl,
          title: previewContents?.getTitle() || '',
          controlled: false,
          control_epoch: 0,
        }),
      };
    }

    this.assertSessionTabCapacity(cmd.sessionId);
    const tabId = `ai-${randomUUID().slice(0, 8)}`;
    const defaultSurfaceKey: BrowserSurfaceKey = cmd.sessionId.trim()
      ? formatSessionBrowserSurfaceKey(cmd.sessionId, 'pane-0', tabId)
      : `pane-0::${tabId}`;
    const materializeRequestId = `mat_${randomUUID().slice(0, 10)}`;

    let surfaceKey: BrowserSurfaceKey;
    let contents: WebContents;

    if (isForeground) {
      // 前台轨道：请求渲染层物化标签页壳体并回传实际分栏 surfaceKey 与有效视口矩形。
      const ack = await new Promise<{ surfaceKey: BrowserSurfaceKey; bounds: BrowserViewportBounds }>(
        (resolve, reject) => {
          const timer = setTimeout(() => {
            this.pendingMaterializations.delete(materializeRequestId);
            reject(new BrowserActionError('MATERIALIZE_TIMEOUT', '等待桌面端创建受控浏览器标签超时'));
          }, MATERIALIZE_TIMEOUT_MS);
          this.pendingMaterializations.set(materializeRequestId, {
            sessionId: cmd.sessionId,
            tabId,
            resolve,
            reject,
            timer,
          });
          this.deps.onTabMaterializeRequest({
            requestId: materializeRequestId,
            sessionId: cmd.sessionId,
            tabId,
            surfaceKey: defaultSurfaceKey,
            url: safeUrl,
            viewport,
            background: false,
          });
        },
      );
      surfaceKey = ack.surfaceKey;
      contents = this.deps.surfaces.ensureIsolatedSurface(surfaceKey, cmd.sessionId, ack.bounds, {
        hiddenOffscreen: false,
      });
    } else {
      // 后台静默离屏轨道：不等待 8s 渲染层回执，直接以标准离屏视口挂载至离屏宿主，零抢屏零穿透。
      surfaceKey = defaultSurfaceKey;
      const offscreenBounds: BrowserViewportBounds =
        viewport === 'mobile_390'
          ? { x: 0, y: 0, width: 390, height: 844, insetPx: 0 }
          : { x: 0, y: 0, width: 1280, height: 800, insetPx: 0 };
      contents = this.deps.surfaces.ensureIsolatedSurface(
        surfaceKey,
        cmd.sessionId,
        offscreenBounds,
        { hiddenOffscreen: true },
      );
      // 异步通知渲染层将受控标签写入对应后台会话桶（background: true），绝不改动前台 UI。
      this.deps.onTabMaterializeRequest({
        requestId: materializeRequestId,
        sessionId: cmd.sessionId,
        tabId,
        surfaceKey,
        url: safeUrl,
        viewport,
        background: true,
      });
    }

    const entry = this.createEntry(surfaceKey, tabId, cmd.sessionId, false);
    const initialHost = normalizeHostname(safeUrl);
    if (initialHost) entry.approvedHosts.add(initialHost);
    this.recordApprovedHostFromPayload(entry, args);
    this.syncYoloModeFromPayload(entry, args);

    entry.controlEpoch = 1;
    entry.controlState = 'agent_controlled';
    entry.displayHost = extractDisplayHost(safeUrl);
    this.bindWebContentsListeners(entry, contents);
    this.emitState(entry);

    // Electron 45 实测：空白 WebContents 在首次 loadURL 提交文档前调用 Accessibility.enable 会永久挂起；
    // 因此先完成首次导航，再附着并启用 CDP 调试域（带超时保护，绝不死锁）。
    await this.withNavigatingLoad(entry, () => contents.loadURL(safeUrl));
    const landedHost = normalizeHostname(contents.getURL());
    if (landedHost) entry.approvedHosts.add(landedHost);
    entry.documentEpoch += 1;
    entry.displayHost = extractDisplayHost(contents.getURL());
    entry.title = contents.getTitle();
    await this.ensureDebuggerAttached(entry, contents);
    this.emitState(entry);

    return {
      resultJson: JSON.stringify({
        tab_id: tabId,
        surface_key: surfaceKey,
        url: contents.getURL(),
        title: contents.getTitle(),
        control_epoch: entry.controlEpoch,
      }),
    };
  }

  // ==============================
  // 私有状态机、调试器生命周期与实时接管
  // ==============================

  private isMainWindowVisible(): boolean {
    if (this.deps.isMainWindowVisible) {
      return this.deps.isMainWindowVisible();
    }
    return this.deps.surfaces.isMainWindowVisible?.() ?? true;
  }

  private isForegroundSession(sessionId: string): boolean {
    if (!this.isMainWindowVisible()) return false;
    const trimmed = sessionId.trim();
    if (!trimmed) return false;
    if (!this.activeSessionSet) {
      // 未显式同步过 activeSessionId（例如既有单测环境）时保持默认前台轨道兼容。
      return true;
    }
    return this.activeSessionId !== null && trimmed === this.activeSessionId;
  }

  private lookupSurfaceByTab(sessionId: string, tabId: string): BrowserSurfaceKey | undefined {
    const trimmedTab = tabId.trim();
    if (!trimmedTab) return undefined;
    const trimmedSession = sessionId.trim();
    if (trimmedSession) {
      const scoped = this.surfaceBySessionTab.get(sessionTabKey(trimmedSession, trimmedTab));
      if (scoped) return scoped;
    }
    const fallback = this.surfaceByTabId.get(trimmedTab);
    if (!fallback) return undefined;
    if (!trimmedSession) return fallback;
    const entry = this.entriesBySurface.get(fallback);
    return entry && entry.ownerSessionId === trimmedSession ? fallback : undefined;
  }

  private assertSessionTabCapacity(sessionId: string): void {
    let count = 0;
    for (const entry of this.entriesBySurface.values()) {
      if (entry.ownerSessionId === sessionId && entry.controlState !== 'idle') {
        count += 1;
      }
    }
    if (count >= MAX_CONTROLLED_TABS_PER_SESSION) {
      throw new BrowserActionError(
        'SESSION_TAB_LIMIT_EXCEEDED',
        `单个会话最多同时绑定 ${MAX_CONTROLLED_TABS_PER_SESSION} 个受控标签页，请先关闭或收回旧标签`,
      );
    }
  }

  private ensureSessionTabCapacityWithStandbyEviction(sessionId: string): void {
    const controlled: ControlledSurfaceState[] = [];
    for (const entry of this.entriesBySurface.values()) {
      if (entry.ownerSessionId === sessionId && entry.controlState !== 'idle') {
        controlled.push(entry);
      }
    }
    if (controlled.length >= MAX_CONTROLLED_TABS_PER_SESSION) {
      const oldestStandby = controlled.find((item) => item.controlState === 'agent_standby');
      if (oldestStandby) {
        this.reclaimEntry(oldestStandby, 'auto_released_for_capacity', false);
      }
    }
    this.assertSessionTabCapacity(sessionId);
  }

  private collectOpenTabsForSession(sessionId: string): SessionOpenTabDescriptor[] {
    const sid = sessionId.trim();
    const safeSessionKey = sid ? toSafeBrowserSessionKey(sid) : null;
    const byTabId = new Map<string, SessionOpenTabDescriptor>();
    const order: string[] = [];

    const upsert = (item: SessionOpenTabDescriptor) => {
      if (!byTabId.has(item.tabId)) {
        order.push(item.tabId);
      }
      byTabId.set(item.tabId, item);
    };

    // 1. 渲染层同步的会话全量标签（保持用户标签顺序与懒加载/激活标记）
    const syncedTabs = sid ? (this.sessionTabsBySession.get(sid) ?? []) : [];
    for (const tab of syncedTabs) {
      const contents = this.deps.surfaces.getWebContents(tab.surfaceKey);
      const liveUrl = contents?.getURL() || tab.url;
      const liveTitle = contents?.getTitle() || tab.title;
      upsert({
        tabId: tab.tabId,
        surfaceKey: tab.surfaceKey,
        paneKey: tab.paneKey,
        url: liveUrl,
        title: liveTitle,
        preset: tab.preset,
        active: tab.active,
        hydratedLazy: contents ? false : Boolean(tab.hydratedLazy),
        controlState: 'idle',
        controlEpoch: 0,
        handedOffFromUser: true,
      });
    }

    // 2. 主进程存活表面实时补齐与刷新（防御渲染层同步延迟与旧格式表面）
    const liveSurfaces = this.deps.surfaces.listSurfaces?.() ?? [];
    for (const info of liveSurfaces) {
      const parsed = parseBrowserSurfaceKey(info.paneKey);
      const belongs =
        !sid ||
        info.ownerSessionId === sid ||
        (safeSessionKey !== null &&
          (info.ownerSessionSafeKey === safeSessionKey || parsed?.sessionKey === safeSessionKey)) ||
        (!info.ownerSessionId &&
          !info.ownerSessionSafeKey &&
          parsed?.sessionKey === null &&
          (!this.activeSessionSet || this.activeSessionId === sid));
      if (!belongs) continue;

      const tabId = extractTabIdFromSurfaceKey(info.paneKey);
      const existing = byTabId.get(tabId);
      upsert({
        tabId,
        surfaceKey: info.paneKey,
        paneKey: parsed?.paneKey ?? existing?.paneKey ?? 'pane-0',
        url: info.url || existing?.url || '',
        title: info.title || existing?.title || '',
        preset: existing?.preset ?? 'fill',
        active: existing?.active ?? false,
        hydratedLazy: false,
        controlState: existing?.controlState ?? 'idle',
        controlEpoch: existing?.controlEpoch ?? 0,
        handedOffFromUser: existing?.handedOffFromUser ?? !info.isolatedSessionId,
      });
    }

    // 3. 叠加受控/暂停态权威控制字段
    for (const entry of this.entriesBySurface.values()) {
      if (entry.controlState === 'idle') continue;
      if (sid && entry.ownerSessionId !== sid) continue;
      const existing = byTabId.get(entry.tabId);
      const contents = this.deps.surfaces.getWebContents(entry.surfaceKey);
      const parsed = parseBrowserSurfaceKey(entry.surfaceKey);
      upsert({
        tabId: entry.tabId,
        surfaceKey: entry.surfaceKey,
        paneKey: parsed?.paneKey ?? existing?.paneKey ?? 'pane-0',
        url: contents?.getURL() || existing?.url || '',
        title: contents?.getTitle() || entry.title || existing?.title || '',
        preset: existing?.preset ?? 'fill',
        active: existing?.active ?? false,
        hydratedLazy: contents ? false : (existing?.hydratedLazy ?? false),
        controlState: entry.controlState,
        controlEpoch: entry.controlEpoch,
        handedOffFromUser: entry.handedOffFromUser,
      });
    }

    return order.map((id) => byTabId.get(id)!).filter(Boolean);
  }

  private findExistingControlledEntry(
    sessionId: string,
    tabId: string,
  ): ControlledSurfaceState | undefined {
    const trimmed = tabId.trim();
    if (trimmed) {
      const surfaceKey = this.lookupSurfaceByTab(sessionId, trimmed);
      const entry = surfaceKey ? this.entriesBySurface.get(surfaceKey) : undefined;
      if (entry && entry.ownerSessionId === sessionId && entry.controlState !== 'idle') {
        return entry;
      }
      return undefined;
    }
    const owned: ControlledSurfaceState[] = [];
    for (const candidate of this.entriesBySurface.values()) {
      if (candidate.ownerSessionId === sessionId && candidate.controlState !== 'idle') {
        owned.push(candidate);
      }
    }
    return owned.length === 1 ? owned[0] : undefined;
  }

  private resolveSurfaceKeyHint(sessionId: string, tabId: string): BrowserSurfaceKey | undefined {
    const trimmed = tabId.trim();
    if (trimmed) {
      const controlled = this.lookupSurfaceByTab(sessionId, trimmed);
      if (controlled) return controlled;
      const openHit = this.collectOpenTabsForSession(sessionId).find((t) => t.tabId === trimmed);
      return openHit?.surfaceKey;
    }
    const matches: BrowserSurfaceKey[] = [];
    for (const entry of this.entriesBySurface.values()) {
      if (entry.ownerSessionId === sessionId && entry.controlState !== 'idle') {
        matches.push(entry.surfaceKey);
      }
    }
    if (matches.length === 1) return matches[0];
    if (matches.length === 0) {
      const openTabs = this.collectOpenTabsForSession(sessionId);
      if (openTabs.length === 1) return openTabs[0].surfaceKey;
    }
    return undefined;
  }

  private createEntry(
    surfaceKey: BrowserSurfaceKey,
    tabId: string,
    ownerSessionId: string,
    handedOffFromUser: boolean,
  ): ControlledSurfaceState {
    const entry: ControlledSurfaceState = {
      surfaceKey,
      tabId,
      ownerSessionId,
      handedOffFromUser,
      controlState: 'idle',
      controlEpoch: 0,
      displayHost: '',
      title: '',
      pauseReason: '',
      devtoolsOpened: false,
      debuggerAttached: false,
      expectedLocalDetach: false,
      documentEpoch: 1,
      snapshotEpoch: 0,
      refs: new Map(),
      approvedHosts: new Set(),
      yoloBypass: false,
      navigatingLoadDepth: 0,
      pendingDialog: null,
      dialogWaiters: new Set(),
      pendingTempRelease: null,
      lastChildTabOpened: null,
      syntheticMouseQueue: [],
      syntheticKeyQueue: [],
      syntheticDispatchDepth: 0,
      lastBlockedHintAt: 0,
      consoleRing: [],
      networkRing: [],
      networkById: new Map(),
      inflightNetworkIds: new Set(),
    };
    this.entriesBySurface.set(surfaceKey, entry);
    this.surfaceByTabId.set(tabId, surfaceKey);
    if (ownerSessionId) {
      this.surfaceBySessionTab.set(sessionTabKey(ownerSessionId, tabId), surfaceKey);
    }
    return entry;
  }

  private async ensureControlledEntryForAction(
    cmd: IncomingBrowserCommand,
    args: Record<string, unknown>,
  ): Promise<ControlledSurfaceState> {
    const sessionId = cmd.sessionId;
    const trimmed = cmd.tabId.trim();

    // 1. 优先命中已处于受控/暂停态的标签页（严格执行人工接管、DevTools 互斥与 controlEpoch 守卫；智能体主动临时释放态在新回合自动无缝重附着接管）
    if (trimmed) {
      const surfaceKey = this.lookupSurfaceByTab(sessionId, trimmed);
      if (surfaceKey) {
        const existing = this.entriesBySurface.get(surfaceKey);
        if (existing && existing.ownerSessionId === sessionId) {
          if (this.isTemporarilyReleasedEntry(existing) && cmd.action.trim() !== 'temporary_release') {
            await this.autoReclaimFromTemporaryRelease(existing, args);
            return existing;
          }
          this.assertStillActive(existing, cmd.expectedControlEpoch);
          return existing;
        }
      }
    } else {
      const owned: ControlledSurfaceState[] = [];
      for (const candidate of this.entriesBySurface.values()) {
        if (candidate.ownerSessionId === sessionId && candidate.controlState !== 'idle') {
          owned.push(candidate);
        }
      }
      if (owned.length === 1) {
        const sole = owned[0]!;
        if (this.isTemporarilyReleasedEntry(sole) && cmd.action.trim() !== 'temporary_release') {
          await this.autoReclaimFromTemporaryRelease(sole, args);
          return sole;
        }
        this.assertStillActive(sole, cmd.expectedControlEpoch);
        return sole;
      }
      if (owned.length > 1) {
        throw new BrowserActionError(
          'INVALID_ARGUMENT',
          '当前会话存在多个受控标签页，请显式指定 tab_id',
        );
      }
    }

    // 2. 免手动交接自动接管：从当前会话已打开的空闲标签页中匹配目标并自动附着控制
    const openTabs = this.collectOpenTabsForSession(sessionId);
    let candidate: SessionOpenTabDescriptor | undefined;
    if (trimmed) {
      candidate = openTabs.find((t) => t.tabId === trimmed);
    } else if (openTabs.length === 1) {
      candidate = openTabs[0];
    } else if (openTabs.length > 1) {
      throw new BrowserActionError(
        'INVALID_ARGUMENT',
        '当前会话存在多个已打开标签页，请先调用 verdor_browser_list_tabs 并显式指定 tab_id',
      );
    }

    if (!candidate) {
      throw new BrowserActionError('TAB_NOT_FOUND', `未找到受控或已打开的标签页 ${cmd.tabId}`);
    }

    return this.autoAttachOpenTab(cmd, args, candidate);
  }

  private async autoAttachOpenTab(
    cmd: IncomingBrowserCommand,
    args: Record<string, unknown>,
    candidate: SessionOpenTabDescriptor,
  ): Promise<ControlledSurfaceState> {
    const action = cmd.action.trim();
    const sid = cmd.sessionId.trim();
    if (!sid) {
      throw new BrowserActionError('INVALID_ARGUMENT', '接管浏览器标签页需要有效的 sessionId');
    }

    this.ensureSessionTabCapacityWithStandbyEviction(sid);

    let surfaceKey = candidate.surfaceKey;
    let contents = this.deps.surfaces.getWebContents(surfaceKey);
    const isForeground = this.isForegroundSession(sid);

    if (!contents) {
      const targetUrl = candidate.url.trim();
      if (!targetUrl && action !== 'navigate') {
        throw new BrowserActionError(
          'TAB_EMPTY_URL',
          '目标标签页尚未加载网页地址，请先调用 verdor_browser_navigate 打开网址',
        );
      }
      const materializeRequestId = `attach_${randomUUID().slice(0, 10)}`;
      const offscreenBounds: BrowserViewportBounds =
        candidate.preset === 'mobile_390'
          ? { x: 0, y: 0, width: 390, height: 844, insetPx: 0 }
          : { x: 0, y: 0, width: 1280, height: 800, insetPx: 0 };

      let targetBounds: BrowserViewportBounds = offscreenBounds;
      if (isForeground) {
        const ack = await new Promise<{ surfaceKey: BrowserSurfaceKey; bounds: BrowserViewportBounds }>(
          (resolve, reject) => {
            const timer = setTimeout(() => {
              this.pendingMaterializations.delete(materializeRequestId);
              reject(new BrowserActionError('MATERIALIZE_TIMEOUT', '等待桌面端激活目标浏览器标签超时'));
            }, MATERIALIZE_TIMEOUT_MS);
            this.pendingMaterializations.set(materializeRequestId, {
              sessionId: sid,
              tabId: candidate.tabId,
              resolve,
              reject,
              timer,
            });
            this.deps.onTabMaterializeRequest({
              requestId: materializeRequestId,
              sessionId: sid,
              tabId: candidate.tabId,
              surfaceKey,
              url: targetUrl,
              viewport: candidate.preset,
              controlled: true,
              background: false,
              preserveExistingUrl: true,
            });
          },
        );
        surfaceKey = ack.surfaceKey;
        targetBounds = ack.bounds;
      } else {
        this.deps.onTabMaterializeRequest({
          requestId: materializeRequestId,
          sessionId: sid,
          tabId: candidate.tabId,
          surfaceKey,
          url: targetUrl,
          viewport: candidate.preset,
          controlled: true,
          background: true,
          preserveExistingUrl: true,
        });
      }

      if (typeof this.deps.surfaces.ensureUserSurface === 'function') {
        contents = this.deps.surfaces.ensureUserSurface(surfaceKey, sid, targetBounds, {
          hiddenOffscreen: !isForeground,
        });
      } else {
        contents = this.deps.surfaces.ensureIsolatedSurface(surfaceKey, sid, targetBounds, {
          hiddenOffscreen: !isForeground,
        });
      }

      if (targetUrl) {
        const currentLoadedUrl = contents.getURL();
        if (!currentLoadedUrl || currentLoadedUrl === 'about:blank') {
          const safeUrl = validateAllowedBrowserUrl(targetUrl);
          await contents.loadURL(safeUrl);
        }
      }
    } else if (isForeground) {
      // 表面已存活且处于当前活跃会话：异步聚焦到该标签页，保留原有页面与滚动位置，不阻断指令执行。
      this.deps.onTabMaterializeRequest({
        requestId: `focus_${randomUUID().slice(0, 10)}`,
        sessionId: sid,
        tabId: candidate.tabId,
        surfaceKey,
        url: contents.getURL() || candidate.url,
        viewport: candidate.preset,
        controlled: true,
        background: false,
        preserveExistingUrl: true,
      });
    } else {
      this.deps.surfaces.ensureSurfaceRenderableOffscreen?.(surfaceKey);
    }

    const entry = this.createEntry(surfaceKey, candidate.tabId, sid, true);
    const currentUrl = contents.getURL() || candidate.url;
    const host = normalizeHostname(currentUrl);
    if (host) entry.approvedHosts.add(host);
    this.recordApprovedHostFromPayload(entry, args);
    this.syncYoloModeFromPayload(entry, args);

    entry.controlEpoch = 1;
    entry.pauseReason = '';
    entry.displayHost = extractDisplayHost(currentUrl);
    entry.title = contents.getTitle() || candidate.title;
    this.bindWebContentsListeners(entry, contents);

    if (contents.isDevToolsOpened()) {
      entry.devtoolsOpened = true;
      entry.controlState = 'paused_by_devtools';
      entry.pauseReason = 'devtools_attached';
      this.emitState(entry);
      throw new BrowserActionError('DEVTOOLS_ATTACHED', '开发者工具已打开，智能体操作已暂停');
    }

    entry.controlState = 'agent_controlled';
    this.emitState(entry);
    if (currentUrl && currentUrl !== 'about:blank') {
      await this.ensureDebuggerAttached(entry, contents);
    }
    return entry;
  }

  private assertStillActive(entry: ControlledSurfaceState, expectedEpoch: number): void {
    if (entry.controlState === 'paused_by_human') {
      throw new BrowserActionError('PAUSED_BY_HUMAN', '用户已接管该浏览器标签页，请等待用户恢复控制');
    }
    if (entry.controlState === 'paused_by_devtools') {
      throw new BrowserActionError('DEVTOOLS_ATTACHED', '开发者工具已打开，智能体操作已暂停');
    }
    if (!isAgentLockedControlState(entry.controlState)) {
      throw new BrowserActionError('TAB_NOT_FOUND', '该浏览器标签页当前未处于受控状态');
    }
    if (expectedEpoch > 0 && entry.controlEpoch !== expectedEpoch) {
      throw new BrowserActionError('PAUSED_BY_HUMAN', '标签页控制代次已变更，当前操作已取消');
    }
  }

  private bindWebContentsListeners(entry: ControlledSurfaceState, contents: WebContents): void {
    if (entry.cleanupListeners) return;

    const onBeforeMouse = (event: Electron.Event, mouse: Electron.MouseInputEvent) => {
      if (!isAgentLockedControlState(entry.controlState)) return;
      const type = String(mouse.type ?? '');
      const button = String((mouse as { button?: string }).button ?? 'none');
      if (
        this.consumeExpectedSyntheticMouse(entry, type, button) ||
        entry.syntheticDispatchDepth > 0
      ) {
        return;
      }

      // 绿色活跃受控态与灰色待命锁定态下，一律硬屏蔽所有人类鼠标点击、释放、滚轮、移动与右键操作，杜绝任何点击穿透。
      if (typeof event?.preventDefault === 'function') {
        event.preventDefault();
      }

      if (type === 'mouseDown' || type === 'contextMenu' || type === 'mouseWheel') {
        const now = Date.now();
        if (now - entry.lastBlockedHintAt >= BLOCKED_INPUT_HINT_COOLDOWN_MS) {
          entry.lastBlockedHintAt = now;
          const mx = Number((mouse as { x?: number }).x);
          const my = Number((mouse as { y?: number }).y);
          const hintText =
            entry.controlState === 'agent_standby'
              ? tMain('notifications:shell.browserErrors.lockedStandbyHint')
              : tMain('notifications:shell.browserErrors.lockedActiveHint');
          this.deps.surfaces.showTakeoverHint?.(
            entry.surfaceKey,
            hintText,
            Number.isFinite(mx) ? mx : undefined,
            Number.isFinite(my) ? my : undefined,
          );
        }
      }
    };

    const onBeforeInput = (event: Electron.Event, input: Electron.Input) => {
      if (!isAgentLockedControlState(entry.controlState)) return;
      const key = String(input.key ?? '');
      if (this.consumeExpectedSyntheticKey(entry, key) || entry.syntheticDispatchDepth > 0) {
        return;
      }
      // 仅放行纯修饰键与系统切换窗口快捷键（Cmd+Tab），其余一切键盘输入及页面快捷键（如 Cmd+V/Cmd+A/Cmd+R）全部硬屏蔽。
      if (MODIFIER_ONLY_KEYS.has(key) || (input.meta && key === 'Tab')) {
        return;
      }
      if (typeof event?.preventDefault === 'function') {
        event.preventDefault();
      }
    };

    const onDevToolsOpened = () => {
      entry.devtoolsOpened = true;
      if (
        isAgentLockedControlState(entry.controlState) ||
        entry.controlState === 'paused_by_human'
      ) {
        this.pauseEntry(entry, 'paused_by_devtools', 'devtools_attached');
      }
    };

    const onDevToolsClosed = () => {
      entry.devtoolsOpened = false;
      if (entry.controlState === 'paused_by_devtools') {
        this.emitState(entry);
      }
    };

    const onDidNavigate = () => {
      entry.documentEpoch += 1;
      entry.refs = new Map();
      entry.displayHost = extractDisplayHost(contents.getURL());
      entry.title = contents.getTitle();
      if (entry.controlState !== 'idle') this.emitState(entry);
    };

    const onTitleUpdated = () => {
      entry.title = contents.getTitle();
      if (entry.controlState !== 'idle') this.emitState(entry);
    };

    const onDebuggerDetach = (_event: Electron.Event, reason: string) => {
      entry.debuggerAttached = false;
      if (entry.expectedLocalDetach) {
        entry.expectedLocalDetach = false;
        return;
      }
      if (reason === 'replaced_with_devtools' || contents.isDevToolsOpened()) {
        entry.devtoolsOpened = true;
        this.pauseEntry(entry, 'paused_by_devtools', 'devtools_attached');
      } else if (isAgentLockedControlState(entry.controlState)) {
        this.pauseEntry(entry, 'paused_by_human', `debugger_detached:${reason}`);
      }
    };

    const onDebuggerMessage = (
      _event: Electron.Event,
      method: string,
      params: Record<string, unknown>,
    ) => {
      if (method === 'Runtime.consoleAPICalled') {
        const level = String(params.type ?? 'log').toLowerCase();
        const rawArgs = Array.isArray(params.args) ? params.args : [];
        const text = rawArgs
          .map((a) => {
            const obj = a as { value?: unknown; description?: string };
            return obj.value !== undefined ? String(obj.value) : String(obj.description ?? '');
          })
          .join(' ')
          .slice(0, 400);
        entry.consoleRing.push({ level, text, timestamp: Date.now() });
        if (entry.consoleRing.length > MAX_DIAGNOSTIC_RING) entry.consoleRing.shift();
      } else if (method === 'Runtime.exceptionThrown') {
        const details = (params.exceptionDetails ?? {}) as {
          text?: string;
          exception?: { description?: string };
        };
        const text = String(details.exception?.description ?? details.text ?? 'Uncaught exception').slice(0, 400);
        entry.consoleRing.push({ level: 'error', text, timestamp: Date.now() });
        if (entry.consoleRing.length > MAX_DIAGNOSTIC_RING) entry.consoleRing.shift();
      } else if (method === 'Network.requestWillBeSent') {
        const reqId = String(params.requestId ?? '');
        const req = (params.request ?? {}) as { url?: string; method?: string };
        const parsed = sanitizeUrlOriginPath(String(req.url ?? ''));
        if (!reqId || !parsed) return;
        entry.inflightNetworkIds.add(reqId);
        const item: SanitizedNetworkEntry = {
          requestId: reqId,
          method: String(req.method ?? 'GET'),
          origin: parsed.origin,
          path: parsed.path,
          resourceType: String(params.type ?? 'Other'),
          startedAt: Date.now(),
        };
        entry.networkRing.push(item);
        entry.networkById.set(reqId, item);
        if (entry.networkRing.length > MAX_DIAGNOSTIC_RING) {
          const evicted = entry.networkRing.shift();
          if (evicted) entry.networkById.delete(evicted.requestId);
        }
      } else if (method === 'Network.responseReceived') {
        const reqId = String(params.requestId ?? '');
        const item = entry.networkById.get(reqId);
        const resp = (params.response ?? {}) as { status?: number };
        if (item && typeof resp.status === 'number') {
          item.status = resp.status;
          item.durationMs = Date.now() - item.startedAt;
        }
      } else if (method === 'Network.loadingFinished') {
        entry.inflightNetworkIds.delete(String(params.requestId ?? ''));
      } else if (method === 'Network.loadingFailed') {
        const reqId = String(params.requestId ?? '');
        entry.inflightNetworkIds.delete(reqId);
        const item = entry.networkById.get(reqId);
        if (item) {
          item.failed = true;
          item.errorText = String(params.errorText ?? 'failed').slice(0, 120);
          item.durationMs = Date.now() - item.startedAt;
        }
      } else if (method === 'Page.javascriptDialogOpening') {
        const dialogType = String(params.type ?? 'alert').toLowerCase();
        if (dialogType === 'beforeunload') {
          void contents.debugger
            .sendCommand('Page.handleJavaScriptDialog', { accept: true })
            .catch(() => {});
          return;
        }
        entry.pendingDialog = {
          type: dialogType,
          message: String(params.message ?? '').slice(0, 500),
          ...(typeof params.defaultPrompt === 'string' && params.defaultPrompt
            ? { defaultPrompt: params.defaultPrompt.slice(0, 200) }
            : {}),
          ...(typeof params.url === 'string' && params.url
            ? { url: params.url.slice(0, 240) }
            : {}),
          openedAt: Date.now(),
        };
        for (const wake of [...entry.dialogWaiters]) {
          wake();
        }
        entry.dialogWaiters.clear();
      } else if (method === 'Page.javascriptDialogClosed') {
        entry.pendingDialog = null;
      }
    };

    const contentsAny = contents as unknown as {
      on(ev: string, fn: (...args: unknown[]) => void): void;
      removeListener(ev: string, fn: (...args: unknown[]) => void): void;
    };
    contentsAny.on('before-mouse-event', onBeforeMouse as (...args: unknown[]) => void);
    contents.on('before-input-event', onBeforeInput);
    contents.on('devtools-opened', onDevToolsOpened);
    contents.on('devtools-closed', onDevToolsClosed);
    contents.on('did-navigate', onDidNavigate);
    contents.on('page-title-updated', onTitleUpdated);
    contents.debugger.on('detach', onDebuggerDetach);
    contents.debugger.on('message', onDebuggerMessage);

    entry.cleanupListeners = () => {
      if (!contents.isDestroyed()) {
        contentsAny.removeListener(
          'before-mouse-event',
          onBeforeMouse as (...args: unknown[]) => void,
        );
        contents.removeListener('before-input-event', onBeforeInput);
        contents.removeListener('devtools-opened', onDevToolsOpened);
        contents.removeListener('devtools-closed', onDevToolsClosed);
        contents.removeListener('did-navigate', onDidNavigate);
        contents.removeListener('page-title-updated', onTitleUpdated);
        contents.debugger.removeListener('detach', onDebuggerDetach);
        contents.debugger.removeListener('message', onDebuggerMessage);
      }
    };
  }

  private async ensureDebuggerAttached(
    entry: ControlledSurfaceState,
    contents: WebContents,
  ): Promise<void> {
    if (contents.isDestroyed()) {
      throw new BrowserActionError('TAB_NOT_FOUND', '页面实例已销毁');
    }
    if (contents.isDevToolsOpened()) {
      entry.devtoolsOpened = true;
      this.pauseEntry(entry, 'paused_by_devtools', 'devtools_attached');
      throw new BrowserActionError('DEVTOOLS_ATTACHED', '开发者工具已打开，智能体操作已暂停');
    }
    if (entry.debuggerAttached && contents.debugger.isAttached()) return;

    try {
      if (!contents.debugger.isAttached()) {
        contents.debugger.attach('1.3');
      }
      entry.debuggerAttached = true;
      const enableDomain = (method: string) =>
        withLocalTimeout(
          contents.debugger.sendCommand(method),
          2_500,
          new Error(`${method} timeout`),
        ).catch(() => {});
      await Promise.all([
        enableDomain('Page.enable'),
        enableDomain('Accessibility.enable'),
        enableDomain('DOM.enable'),
        enableDomain('Runtime.enable'),
        enableDomain('Network.enable'),
      ]);
    } catch (err) {
      entry.debuggerAttached = false;
      throw new BrowserActionError(
        'DEVTOOLS_ATTACHED',
        `无法附着调试通道：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private detachDebuggerIfNeeded(entry: ControlledSurfaceState): void {
    const contents = this.deps.surfaces.getWebContents(entry.surfaceKey);
    if (!contents || !contents.debugger.isAttached()) {
      entry.debuggerAttached = false;
      return;
    }
    entry.expectedLocalDetach = true;
    try {
      contents.debugger.detach();
    } catch {
      // ignore
    }
    entry.debuggerAttached = false;
  }

  private standbyEntry(entry: ControlledSurfaceState, reason: string): void {
    if (entry.controlState !== 'agent_controlled') return;
    entry.controlState = 'agent_standby';
    entry.pauseReason = reason;
    this.deps.surfaces.hideVirtualCursor?.(entry.surfaceKey);
    this.emitState(entry);
  }

  private pauseEntry(
    entry: ControlledSurfaceState,
    nextState: 'paused_by_human' | 'paused_by_devtools',
    reason: string,
  ): void {
    entry.controlState = nextState;
    entry.controlEpoch += 1;
    entry.pauseReason = reason;
    const code = nextState === 'paused_by_devtools' ? 'DEVTOOLS_ATTACHED' : 'PAUSED_BY_HUMAN';
    const msg =
      nextState === 'paused_by_devtools'
        ? '开发者工具已打开，智能体操作已暂停'
        : '用户已接管该浏览器标签页，智能体操作已暂停';
    this.abortInflightForSurface(entry.surfaceKey, code, msg);
    this.emitState(entry);
  }

  private reclaimEntry(
    entry: ControlledSurfaceState,
    reason: string,
    surfaceDestroyed: boolean,
    excludeRequestId?: string,
  ): void {
    this.abortInflightForSurface(
      entry.surfaceKey,
      'TAB_RECLAIMED',
      `受控租约已收回：${reason}`,
      excludeRequestId,
    );
    this.detachDebuggerIfNeeded(entry);
    entry.cleanupListeners?.();
    entry.cleanupListeners = undefined;
    entry.controlState = 'idle';
    entry.controlEpoch += 1;
    entry.pauseReason = reason;
    entry.refs = new Map();
    const ev = this.buildStateEvent(entry, surfaceDestroyed);
    this.entriesBySurface.delete(entry.surfaceKey);
    if (this.surfaceByTabId.get(entry.tabId) === entry.surfaceKey) {
      this.surfaceByTabId.delete(entry.tabId);
    }
    if (entry.ownerSessionId) {
      const compositeKey = sessionTabKey(entry.ownerSessionId, entry.tabId);
      if (this.surfaceBySessionTab.get(compositeKey) === entry.surfaceKey) {
        this.surfaceBySessionTab.delete(compositeKey);
      }
    }
    if (!surfaceDestroyed) {
      this.deps.surfaces.setSurfaceDofMode?.(entry.surfaceKey, 'idle');
    }
    this.deps.onControlStateChanged(ev);
  }

  private handleSurfaceDisposed(
    surfaceKey: BrowserSurfaceKey,
    reason?: 'lru' | 'manual' | 'session_disposed',
  ): void {
    if (this.annotatingSurfaces.delete(surfaceKey)) {
      this.emitAnnotationCancelled(surfaceKey, extractTabIdFromSurfaceKey(surfaceKey));
    }
    const entry = this.entriesBySurface.get(surfaceKey);
    if (!entry) {
      if (reason === 'lru') {
        this.deps.onControlStateChanged({
          surfaceKey,
          tabId: extractTabIdFromSurfaceKey(surfaceKey),
          ownerSessionId: '',
          handedOffFromUser: false,
          controlState: 'idle',
          controlEpoch: 0,
          stateRevision: 0,
          displayHost: '',
          pauseReason: 'lru_evicted',
          surfaceDestroyed: true,
        });
      }
      return;
    }
    this.reclaimEntry(entry, 'surface_destroyed', true);
  }

  private emitAnnotationCancelled(surfaceKey: BrowserSurfaceKey, tabId: string): void {
    this.deps.onElementAnnotated({
      annotationId: '',
      surfaceKey,
      tabId,
      url: '',
      title: '',
      selector: '',
      boundingBox: { x: 0, y: 0, width: 0, height: 0 },
      note: '',
      cancelled: true,
    });
  }

  private syncAllowedDomainsFromPayload(args: Record<string, unknown>): void {
    if (!Array.isArray(args._allowed_domains)) return;
    const next = new Set<string>();
    for (const raw of args._allowed_domains) {
      const normalized = normalizeHostEntry(String(raw ?? ''));
      if (normalized) next.add(normalized);
    }
    this.allowedDomains = next;
  }

  private recordApprovedHostFromPayload(
    entry: ControlledSurfaceState,
    args: Record<string, unknown>,
  ): void {
    if (typeof args._approved_host !== 'string') return;
    const host = normalizeHostEntry(args._approved_host);
    if (host) entry.approvedHosts.add(host);
  }

  private syncYoloModeFromPayload(
    entry: ControlledSurfaceState,
    args: Record<string, unknown>,
  ): void {
    if (typeof args._yolo_mode === 'boolean') {
      entry.yoloBypass = args._yolo_mode;
    }
  }

  private async withNavigatingLoad<T>(
    entry: ControlledSurfaceState,
    fn: () => Promise<T>,
  ): Promise<T> {
    entry.navigatingLoadDepth += 1;
    try {
      return await fn();
    } finally {
      entry.navigatingLoadDepth = Math.max(0, entry.navigatingLoadDepth - 1);
    }
  }

  private isTemporarilyReleasedEntry(entry: ControlledSurfaceState): boolean {
    return (
      entry.controlState === 'paused_by_human' &&
      extractBrowserTempReleaseReason(entry.pauseReason) !== null
    );
  }

  private async autoReclaimFromTemporaryRelease(
    entry: ControlledSurfaceState,
    args: Record<string, unknown>,
  ): Promise<void> {
    const contents = this.deps.surfaces.getWebContents(entry.surfaceKey);
    if (!contents) {
      this.reclaimEntry(entry, 'surface_destroyed', true);
      throw new BrowserActionError('TAB_NOT_FOUND', '目标标签页已关闭，无法重新接管');
    }
    if (contents.isDevToolsOpened()) {
      entry.devtoolsOpened = true;
      entry.controlState = 'paused_by_devtools';
      entry.pauseReason = 'devtools_attached';
      this.emitState(entry);
      throw new BrowserActionError('DEVTOOLS_ATTACHED', '开发者工具已打开，智能体操作已暂停');
    }
    entry.pendingTempRelease = null;
    this.syncYoloModeFromPayload(entry, args);
    this.recordApprovedHostFromPayload(entry, args);
    const currentUrl = contents.getURL();
    const host = normalizeHostname(currentUrl);
    if (host) entry.approvedHosts.add(host);
    entry.controlEpoch += 1;
    entry.controlState = 'agent_controlled';
    entry.pauseReason = '';
    entry.devtoolsOpened = false;
    entry.displayHost = extractDisplayHost(currentUrl);
    entry.title = contents.getTitle();
    await this.ensureDebuggerAttached(entry, contents);
    this.emitState(entry);
  }

  private async actionTemporaryRelease(
    cmd: IncomingBrowserCommand,
    args: Record<string, unknown>,
    entry: ControlledSurfaceState,
    contents: WebContents,
  ): Promise<{ resultJson: string }> {
    const rawReason = typeof args.reason === 'string' ? args.reason : '';
    const cleanReason = rawReason.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 220);
    if (!cleanReason) {
      throw new BrowserActionError('INVALID_ARGUMENT', 'temporary_release 必须提供非空的 reason 说明');
    }

    if (entry.pendingTempRelease) {
      const stale = entry.pendingTempRelease;
      entry.pendingTempRelease = null;
      stale.reject(new BrowserActionError('COMMAND_CANCELLED', '已被新的临时释放请求替换'));
    }

    if (this.isForegroundSession(entry.ownerSessionId)) {
      this.deps.onTabMaterializeRequest({
        requestId: `focus_${randomUUID().slice(0, 10)}`,
        sessionId: entry.ownerSessionId,
        tabId: entry.tabId,
        surfaceKey: entry.surfaceKey,
        url: contents.getURL(),
        controlled: true,
        background: false,
        preserveExistingUrl: true,
      });
    }

    entry.controlState = 'paused_by_human';
    entry.controlEpoch += 1;
    entry.pauseReason = `${BROWSER_TEMP_RELEASE_PAUSE_PREFIX}${cleanReason}`;
    entry.displayHost = extractDisplayHost(contents.getURL());
    entry.title = contents.getTitle();
    this.deps.surfaces.hideVirtualCursor?.(entry.surfaceKey);
    this.emitState(entry);

    return new Promise<{ resultJson: string }>((resolve, reject) => {
      const handle: PendingTemporaryRelease = {
        requestId: cmd.requestId,
        reason: cleanReason,
        resolve: (outcome) => {
          if (entry.pendingTempRelease === handle) {
            entry.pendingTempRelease = null;
          }
          resolve(outcome);
        },
        reject: (err) => {
          if (entry.pendingTempRelease === handle) {
            entry.pendingTempRelease = null;
          }
          reject(err);
        },
      };
      entry.pendingTempRelease = handle;
      const inflight = this.inflightCommands.get(cmd.requestId);
      if (inflight) {
        const origAbort = inflight.abort;
        this.inflightCommands.set(cmd.requestId, {
          surfaceKey: inflight.surfaceKey,
          abort: (code, message) => {
            // 对话回合中止或指令取消时仅结束挂起等待器，保持页面处于解锁释放态供用户继续填表并在完成后重新拉起对话！
            if (entry.pendingTempRelease === handle) {
              entry.pendingTempRelease = null;
            }
            origAbort(code, message);
          },
        });
      }
    });
  }

  private assertNoBlockingDialog(entry: ControlledSurfaceState): void {
    if (!entry.pendingDialog) return;
    throw new BrowserActionError(
      'DIALOG_OPEN',
      `当前受控页面存在未处理的原生 ${entry.pendingDialog.type} 弹窗（"${entry.pendingDialog.message}"），请先调用 verdor_browser_handle_dialog 处理`,
    );
  }

  private async raceWithDialogOpening<T>(
    entry: ControlledSurfaceState,
    fn: () => Promise<T>,
  ): Promise<T | undefined> {
    if (entry.pendingDialog) return undefined;
    let wakeFn: (() => void) | null = null;
    const dialogOpenedPromise = new Promise<undefined>((resolve) => {
      wakeFn = () => resolve(undefined);
      entry.dialogWaiters.add(wakeFn);
    });
    try {
      const work = fn();
      work.catch(() => {});
      return await Promise.race([work, dialogOpenedPromise]);
    } finally {
      if (wakeFn) entry.dialogWaiters.delete(wakeFn);
    }
  }

  private handleControlledWindowOpen(
    sourcePaneKey: BrowserSurfaceKey,
    targetUrl: string,
    disposition: string,
  ): void {
    const sourceEntry = this.entriesBySurface.get(sourcePaneKey);
    if (!sourceEntry || !sourceEntry.ownerSessionId) return;
    const safeUrl = validateAllowedBrowserUrl(targetUrl);
    const sid = sourceEntry.ownerSessionId;

    // 预生成新 tabId 并立即记入源 entry，使触发 target="_blank" 的 click 指令能在返回体中同步携带 opened_tab。
    let canControlChild = true;
    try {
      this.ensureSessionTabCapacityWithStandbyEviction(sid);
    } catch {
      canControlChild = false;
    }
    const childTabId = `${canControlChild ? 'ai' : 'preview'}-${randomUUID().slice(0, 8)}`;
    sourceEntry.lastChildTabOpened = { tabId: childTabId, url: safeUrl };

    void this.materializeChildWindowTab(
      sid,
      childTabId,
      safeUrl,
      canControlChild,
      sourceEntry.yoloBypass,
      disposition !== 'background-tab',
    ).catch(() => {});
  }

  private async materializeChildWindowTab(
    sessionId: string,
    tabId: string,
    safeUrl: string,
    controlled: boolean,
    yoloBypass: boolean,
    activate: boolean,
  ): Promise<void> {
    const isForeground = this.isForegroundSession(sessionId);
    const defaultSurfaceKey: BrowserSurfaceKey = sessionId.trim()
      ? formatSessionBrowserSurfaceKey(sessionId, 'pane-0', tabId)
      : `pane-0::${tabId}`;
    const materializeRequestId = `mat_${randomUUID().slice(0, 10)}`;

    if (!controlled) {
      this.deps.onTabMaterializeRequest({
        requestId: materializeRequestId,
        sessionId,
        tabId,
        surfaceKey: defaultSurfaceKey,
        url: safeUrl,
        viewport: 'fill',
        controlled: false,
        background: !isForeground || !activate,
      });
      return;
    }

    let surfaceKey = defaultSurfaceKey;
    let contents: WebContents;
    if (isForeground && activate) {
      const ack = await new Promise<{ surfaceKey: BrowserSurfaceKey; bounds: BrowserViewportBounds }>(
        (resolve, reject) => {
          const timer = setTimeout(() => {
            this.pendingMaterializations.delete(materializeRequestId);
            reject(new BrowserActionError('MATERIALIZE_TIMEOUT', '等待桌面端创建新标签页超时'));
          }, MATERIALIZE_TIMEOUT_MS);
          this.pendingMaterializations.set(materializeRequestId, {
            sessionId,
            tabId,
            resolve,
            reject,
            timer,
          });
          this.deps.onTabMaterializeRequest({
            requestId: materializeRequestId,
            sessionId,
            tabId,
            surfaceKey: defaultSurfaceKey,
            url: safeUrl,
            viewport: 'fill',
            background: false,
          });
        },
      );
      surfaceKey = ack.surfaceKey;
      contents = this.deps.surfaces.ensureIsolatedSurface(surfaceKey, sessionId, ack.bounds, {
        hiddenOffscreen: false,
      });
    } else {
      const offscreenBounds: BrowserViewportBounds = {
        x: 0,
        y: 0,
        width: 1280,
        height: 800,
        insetPx: 0,
      };
      contents = this.deps.surfaces.ensureIsolatedSurface(
        surfaceKey,
        sessionId,
        offscreenBounds,
        { hiddenOffscreen: true },
      );
      this.deps.onTabMaterializeRequest({
        requestId: materializeRequestId,
        sessionId,
        tabId,
        surfaceKey,
        url: safeUrl,
        viewport: 'fill',
        background: true,
      });
    }

    const childEntry = this.createEntry(surfaceKey, tabId, sessionId, false);
    childEntry.yoloBypass = yoloBypass;
    const host = normalizeHostname(safeUrl);
    if (host) childEntry.approvedHosts.add(host);
    childEntry.controlEpoch = 1;
    childEntry.controlState = 'agent_controlled';
    childEntry.displayHost = extractDisplayHost(safeUrl);
    this.bindWebContentsListeners(childEntry, contents);
    this.emitState(childEntry);

    await this.withNavigatingLoad(childEntry, () => contents.loadURL(safeUrl));
    const landedHost = normalizeHostname(contents.getURL());
    if (landedHost) childEntry.approvedHosts.add(landedHost);
    childEntry.documentEpoch += 1;
    childEntry.displayHost = extractDisplayHost(contents.getURL());
    childEntry.title = contents.getTitle();
    await this.ensureDebuggerAttached(childEntry, contents);
    this.emitState(childEntry);
  }

  private abortInflightForSurface(
    surfaceKey: BrowserSurfaceKey,
    code: string,
    message: string,
    excludeRequestId?: string,
  ): void {
    for (const [reqId, req] of this.inflightCommands.entries()) {
      if (reqId === excludeRequestId) continue;
      if (req.surfaceKey === surfaceKey) {
        this.inflightCommands.delete(reqId);
        req.abort(code, message);
      }
    }
  }

  private expectSyntheticMouse(entry: ControlledSurfaceState, type: string, button: string): void {
    const now = Date.now();
    entry.syntheticMouseQueue = entry.syntheticMouseQueue.filter((item) => item.expiresAt > now);
    entry.syntheticMouseQueue.push({ type, button, expiresAt: now + 1_500 });
  }

  private consumeExpectedSyntheticMouse(
    entry: ControlledSurfaceState,
    type: string,
    button: string,
  ): boolean {
    const now = Date.now();
    entry.syntheticMouseQueue = entry.syntheticMouseQueue.filter((item) => item.expiresAt > now);
    const idx = entry.syntheticMouseQueue.findIndex(
      (item) => item.type === type && (item.button === button || item.button === 'none'),
    );
    if (idx < 0) return false;
    entry.syntheticMouseQueue.splice(idx, 1);
    return true;
  }

  private expectSyntheticKey(entry: ControlledSurfaceState, key: string): void {
    const now = Date.now();
    entry.syntheticKeyQueue = entry.syntheticKeyQueue.filter((item) => item.expiresAt > now);
    entry.syntheticKeyQueue.push({ key: key.toLowerCase(), expiresAt: now + 1_500 });
  }

  private consumeExpectedSyntheticKey(entry: ControlledSurfaceState, key: string): boolean {
    const now = Date.now();
    entry.syntheticKeyQueue = entry.syntheticKeyQueue.filter((item) => item.expiresAt > now);
    const normalized = key.toLowerCase();
    const idx = entry.syntheticKeyQueue.findIndex(
      (item) => item.key === normalized || item.key === '' || normalized === '',
    );
    if (idx < 0) return false;
    entry.syntheticKeyQueue.splice(idx, 1);
    return true;
  }

  private async withSyntheticDispatch<T>(
    entry: ControlledSurfaceState,
    fn: () => Promise<T>,
  ): Promise<T> {
    entry.syntheticDispatchDepth += 1;
    try {
      return await fn();
    } finally {
      entry.syntheticDispatchDepth = Math.max(0, entry.syntheticDispatchDepth - 1);
    }
  }

  private async waitCancellable(
    entry: ControlledSurfaceState,
    expectedEpoch: number,
    totalMs: number,
  ): Promise<void> {
    if (totalMs <= 0) return;
    const deadline = Date.now() + totalMs;
    while (true) {
      this.assertStillActive(entry, expectedEpoch);
      const remaining = deadline - Date.now();
      if (remaining <= 0) return;
      await delay(Math.min(36, remaining));
    }
  }

  private async glideCursorTo(
    entry: ControlledSurfaceState,
    contents: WebContents,
    x: number,
    y: number,
    expectedEpoch: number,
  ): Promise<void> {
    this.assertStillActive(entry, expectedEpoch);
    const flight = this.isSurfaceVisualPacingEnabled(entry.surfaceKey)
      ? this.deps.surfaces.moveVirtualCursor?.(entry.surfaceKey, x, y)
      : undefined;
    if (!flight || flight.durationMs <= 0) {
      await this.withSyntheticDispatch(entry, async () => {
        this.expectSyntheticMouse(entry, 'mouseMove', 'none');
        await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x,
          y,
          button: 'none',
        });
      });
      return;
    }

    const steps = Math.max(4, Math.min(14, Math.round(flight.durationMs / 40)));
    const stepMs = Math.max(18, Math.round(flight.durationMs / steps));
    for (let i = 1; i <= steps; i++) {
      await delay(stepMs);
      this.assertStillActive(entry, expectedEpoch);
      const raw = i / steps;
      const t = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
      const curX = flight.fromX + (x - flight.fromX) * t;
      const curY = flight.fromY + (y - flight.fromY) * t;
      await this.withSyntheticDispatch(entry, async () => {
        this.expectSyntheticMouse(entry, 'mouseMove', 'none');
        await contents.debugger
          .sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: curX,
            y: curY,
            button: 'none',
          })
          .catch(() => {});
      });
    }
    this.assertStillActive(entry, expectedEpoch);
  }

  private async streamTypeText(
    entry: ControlledSurfaceState,
    contents: WebContents,
    value: string,
    expectedEpoch: number,
    visualPacing: boolean,
  ): Promise<void> {
    if (!visualPacing) {
      await this.withSyntheticDispatch(entry, async () => {
        await contents.debugger.sendCommand('Input.insertText', { text: value });
      });
      return;
    }
    const chars = Array.from(value);
    // 短中文本逐字敲入；超长文本自适应 2~4 字分块，确保流畅打字感同时绝不触碰超时预算。
    const chunkSize = chars.length <= 120 ? 1 : chars.length <= 360 ? 2 : 4;
    const baseDelayMs = chars.length <= 48 ? 38 : chars.length <= 120 ? 26 : 18;

    for (let i = 0; i < chars.length; i += chunkSize) {
      this.assertStillActive(entry, expectedEpoch);
      const slice = chars.slice(i, i + chunkSize).join('');
      await this.withSyntheticDispatch(entry, async () => {
        await contents.debugger.sendCommand('Input.insertText', { text: slice });
      });
      if (i + chunkSize < chars.length) {
        const lastChar = slice[slice.length - 1] ?? '';
        const cadenceJitter = ((i * 17) % 15) - 5;
        const punctuationPause = /[\s,.;:!?，。！？；：、\n]/.test(lastChar) ? 20 : 0;
        const pauseMs = Math.max(14, baseDelayMs + cadenceJitter + punctuationPause);
        await this.waitCancellable(entry, expectedEpoch, pauseMs);
      }
    }
  }

  private async dispatchSyntheticClick(
    entry: ControlledSurfaceState,
    contents: WebContents,
    x: number,
    y: number,
    button: 'left' | 'right' | 'middle',
    clickCount: number,
    expectedEpoch: number,
    modifiers = 0,
  ): Promise<void> {
    // 严格遵守“鼠标滑行到位后才触发点击”的物理时序。
    await this.glideCursorTo(entry, contents, x, y, expectedEpoch);
    const visualPacing = this.isSurfaceVisualPacingEnabled(entry.surfaceKey);

    for (let i = 1; i <= clickCount; i++) {
      this.assertStillActive(entry, expectedEpoch);
      if (visualPacing) {
        this.deps.surfaces.pulseVirtualCursorClick?.(entry.surfaceKey, x, y);
      }
      await this.withSyntheticDispatch(entry, async () => {
        this.expectSyntheticMouse(entry, 'mouseDown', button);
        await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x,
          y,
          button,
          clickCount: i,
          ...(modifiers ? { modifiers } : {}),
        });
      });
      if (visualPacing) {
        await this.waitCancellable(entry, expectedEpoch, 45);
      }
      this.assertStillActive(entry, expectedEpoch);
      await this.withSyntheticDispatch(entry, async () => {
        this.expectSyntheticMouse(entry, 'mouseUp', button);
        await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x,
          y,
          button,
          clickCount: i,
          ...(modifiers ? { modifiers } : {}),
        });
      });
    }
  }

  private async dispatchSyntheticDrag(
    entry: ControlledSurfaceState,
    contents: WebContents,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    steps: number,
    expectedEpoch: number,
  ): Promise<void> {
    await this.glideCursorTo(entry, contents, fromX, fromY, expectedEpoch);
    const visualPacing = this.isSurfaceVisualPacingEnabled(entry.surfaceKey);
    if (visualPacing) {
      this.deps.surfaces.pulseVirtualCursorClick?.(entry.surfaceKey, fromX, fromY);
    }
    await this.withSyntheticDispatch(entry, async () => {
      this.expectSyntheticMouse(entry, 'mouseDown', 'left');
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: fromX,
        y: fromY,
        button: 'left',
        buttons: 1,
        clickCount: 1,
      });
    });

    if (visualPacing) {
      this.deps.surfaces.moveVirtualCursor?.(entry.surfaceKey, toX, toY);
    }

    for (let i = 1; i <= steps; i += 1) {
      if (visualPacing) {
        await this.waitCancellable(entry, expectedEpoch, 22);
      }
      this.assertStillActive(entry, expectedEpoch);
      const raw = i / steps;
      const t = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
      const curX = fromX + (toX - fromX) * t;
      const curY = fromY + (toY - fromY) * t;
      await this.withSyntheticDispatch(entry, async () => {
        this.expectSyntheticMouse(entry, 'mouseMove', 'left');
        await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: curX,
          y: curY,
          button: 'left',
          buttons: 1,
        });
      });
    }

    this.assertStillActive(entry, expectedEpoch);
    await this.withSyntheticDispatch(entry, async () => {
      this.expectSyntheticMouse(entry, 'mouseUp', 'left');
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: toX,
        y: toY,
        button: 'left',
        buttons: 0,
        clickCount: 1,
      });
    });
  }

  private async resolvePointTarget(
    entry: ControlledSurfaceState,
    contents: WebContents,
    args: Record<string, unknown>,
    actionName: string,
  ): Promise<{ x: number; y: number; label: string }> {
    const ref = typeof args.ref === 'string' ? args.ref.trim() : '';
    if (ref) {
      const target = this.resolveRef(entry, ref);
      const center = await this.resolveElementCenter(contents, target.backendDOMNodeId);
      return { x: center.x, y: center.y, label: ref };
    }
    const selector = typeof args.selector === 'string' ? args.selector.trim() : '';
    if (selector) {
      const center = await this.resolveSelectorCenter(contents, selector);
      return { x: center.x, y: center.y, label: selector };
    }
    const pt = this.resolveProportionalClickTarget(entry, args, actionName);
    return { x: pt.x, y: pt.y, label: 'proportional_point' };
  }

  private async resolveSelectorCenter(
    contents: WebContents,
    selector: string,
  ): Promise<{ x: number; y: number }> {
    const evalRes = (await contents.debugger.sendCommand('Runtime.evaluate', {
      expression: `(() => {
        const els = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
        const el = els.find((item) => !item.closest('[data-verdor-internal-overlay="dof"], [data-verdor-annotation-host]'));
        if (!el) return null;
        if (typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
        const rect = el.getBoundingClientRect();
        if (!rect || (rect.width <= 0 && rect.height <= 0)) return null;
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })()`,
      returnByValue: true,
    })) as { result?: { value?: { x?: number; y?: number } | null } };
    const val = evalRes?.result?.value;
    if (!val || typeof val.x !== 'number' || typeof val.y !== 'number') {
      throw new BrowserActionError('ELEMENT_NOT_FOUND', `未找到可见选择器元素：${selector}`);
    }
    return { x: val.x, y: val.y };
  }

  private async resolveTargetRemoteObjectId(
    entry: ControlledSurfaceState,
    contents: WebContents,
    args: Record<string, unknown>,
    defaultSelector?: string,
  ): Promise<string> {
    const ref = typeof args.ref === 'string' ? args.ref.trim() : '';
    if (ref) {
      const target = this.resolveRef(entry, ref);
      const resolved = (await contents.debugger.sendCommand('DOM.resolveNode', {
        backendNodeId: target.backendDOMNodeId,
      })) as { object?: { objectId?: string } };
      if (resolved?.object?.objectId) {
        return resolved.object.objectId;
      }
      throw new BrowserActionError('STALE_REF', `无法解析元素句柄 ${ref} 对应的 DOM 节点`);
    }
    const selector =
      typeof args.selector === 'string' && args.selector.trim()
        ? args.selector.trim()
        : (defaultSelector ?? '');
    if (!selector) {
      throw new BrowserActionError('INVALID_ARGUMENT', '必须提供 ref 或 selector 以定位目标元素');
    }
    const evalRes = (await contents.debugger.sendCommand('Runtime.evaluate', {
      expression: `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find((el) => !el.closest('[data-verdor-internal-overlay="dof"], [data-verdor-annotation-host]')) || null`,
      returnByValue: false,
    })) as { result?: { objectId?: string; subtype?: string } };
    if (!evalRes?.result?.objectId || evalRes.result.subtype === 'null') {
      throw new BrowserActionError('ELEMENT_NOT_FOUND', `未找到匹配选择器的元素：${selector}`);
    }
    return evalRes.result.objectId;
  }

  private async actionSelectOption(
    entry: ControlledSurfaceState,
    contents: WebContents,
    args: Record<string, unknown>,
  ): Promise<{ resultJson: string }> {
    const objectId = await this.resolveTargetRemoteObjectId(entry, contents, args, 'select');
    const values: string[] = Array.isArray(args.values)
      ? args.values.map(String)
      : typeof args.value === 'string'
        ? [args.value]
        : [];
    const labels: string[] = Array.isArray(args.labels)
      ? args.labels.map(String)
      : typeof args.label === 'string'
        ? [args.label]
        : [];
    const index =
      typeof args.index === 'number' && Number.isInteger(args.index) && args.index >= 0
        ? args.index
        : null;
    if (values.length === 0 && labels.length === 0 && index === null) {
      throw new BrowserActionError(
        'INVALID_ARGUMENT',
        'select 必须至少提供 value/values、label/labels 或 index 之一',
      );
    }

    const callRes = (await contents.debugger.sendCommand('Runtime.callFunctionOn', {
      objectId,
      arguments: [{ values, labels, index }],
      returnByValue: true,
      functionDeclaration: `function(criteria) {
        const selectEl = this.tagName === 'SELECT' ? this : (typeof this.querySelector === 'function' ? this.querySelector('select') : null);
        if (!selectEl || selectEl.tagName !== 'SELECT') {
          return { ok: false, error: '目标元素不是原生 <select> 下拉框' };
        }
        const opts = Array.from(selectEl.options || []);
        if (opts.length === 0) {
          return { ok: false, error: '下拉框中没有可选择的 <option>' };
        }
        const matched = [];
        if (criteria.index !== null && criteria.index >= 0 && criteria.index < opts.length) {
          matched.push(opts[criteria.index]);
        } else {
          const valSet = new Set(criteria.values || []);
          const lblSet = new Set((criteria.labels || []).map((s) => String(s).trim()));
          for (const opt of opts) {
            const text = String(opt.textContent || opt.label || '').trim();
            if (valSet.has(opt.value) || lblSet.has(text) || lblSet.has(opt.label)) {
              matched.push(opt);
              if (!selectEl.multiple) break;
            }
          }
        }
        if (matched.length === 0) {
          return { ok: false, error: '未找到匹配的下拉选项' };
        }
        if (selectEl.multiple) {
          const targetSet = new Set(matched);
          for (const opt of opts) opt.selected = targetSet.has(opt);
        } else {
          const chosen = matched[0];
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
          if (setter) setter.call(selectEl, chosen.value);
          else selectEl.value = chosen.value;
          chosen.selected = true;
        }
        selectEl.dispatchEvent(new Event('input', { bubbles: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        const selectedOpts = Array.from(selectEl.selectedOptions || []);
        return {
          ok: true,
          selected_values: selectedOpts.map((o) => o.value),
          selected_labels: selectedOpts.map((o) => String(o.textContent || o.label || '').trim()),
        };
      }`,
    })) as {
      result?: {
        value?: {
          ok?: boolean;
          error?: string;
          selected_values?: string[];
          selected_labels?: string[];
        };
      };
    };

    const payload = callRes?.result?.value;
    if (!payload?.ok) {
      throw new BrowserActionError('INVALID_ARGUMENT', payload?.error ?? '下拉框选项设置失败');
    }
    return {
      resultJson: JSON.stringify({
        selected_values: payload.selected_values ?? [],
        selected_labels: payload.selected_labels ?? [],
      }),
    };
  }

  private async actionUploadFiles(
    entry: ControlledSurfaceState,
    contents: WebContents,
    args: Record<string, unknown>,
  ): Promise<{ resultJson: string }> {
    const rawPaths = Array.isArray(args.paths) ? args.paths : [];
    if (rawPaths.length === 0 || rawPaths.length > 20) {
      throw new BrowserActionError(
        'INVALID_ARGUMENT',
        'upload_file 的 paths 参数必须包含 1 到 20 个本地文件路径',
      );
    }

    const validFiles: string[] = [];
    for (const item of rawPaths) {
      const trimmed = typeof item === 'string' ? item.trim() : '';
      if (!trimmed) {
        throw new BrowserActionError('INVALID_ARGUMENT', '文件路径不能为空字符串');
      }
      const resolved = path.resolve(trimmed);
      let stat: Awaited<ReturnType<typeof fs.lstat>>;
      try {
        stat = await fs.lstat(resolved);
      } catch {
        throw new BrowserActionError('FILE_NOT_FOUND', `待上传的本地文件不存在：${resolved}`);
      }
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new BrowserActionError(
          'INVALID_ARGUMENT',
          `upload_file 仅允许真实普通文件（拒绝目录与符号链接）：${resolved}`,
        );
      }
      validFiles.push(resolved);
    }

    const objectId = await this.resolveTargetRemoteObjectId(
      entry,
      contents,
      args,
      'input[type="file"]',
    );
    const inputObjRes = (await contents.debugger.sendCommand('Runtime.callFunctionOn', {
      objectId,
      returnByValue: false,
      functionDeclaration: `function() {
        if (this.tagName === 'INPUT' && String(this.type).toLowerCase() === 'file') return this;
        if (typeof this.querySelector === 'function') {
          const inner = this.querySelector('input[type="file"]');
          if (inner) return inner;
        }
        if (this.tagName === 'LABEL' && this.htmlFor) {
          const linked = document.getElementById(this.htmlFor);
          if (linked && linked.tagName === 'INPUT' && String(linked.type).toLowerCase() === 'file') {
            return linked;
          }
        }
        return null;
      }`,
    })) as { result?: { objectId?: string; subtype?: string } };

    const fileInputObjectId =
      inputObjRes?.result?.objectId && inputObjRes.result.subtype !== 'null'
        ? inputObjRes.result.objectId
        : objectId;

    await contents.debugger.sendCommand('DOM.setFileInputFiles', {
      files: validFiles,
      objectId: fileInputObjectId,
    });
    await contents.debugger
      .sendCommand('Runtime.callFunctionOn', {
        objectId: fileInputObjectId,
        functionDeclaration: `function() {
          this.dispatchEvent(new Event('input', { bubbles: true }));
          this.dispatchEvent(new Event('change', { bubbles: true }));
        }`,
      })
      .catch(() => {});

    return {
      resultJson: JSON.stringify({
        uploaded_count: validFiles.length,
        file_names: validFiles.map((p) => path.basename(p)),
      }),
    };
  }

  private async actionScroll(
    entry: ControlledSurfaceState,
    contents: WebContents,
    args: Record<string, unknown>,
    expectedEpoch: number,
  ): Promise<{ resultJson: string }> {
    const intoView = Boolean(args.into_view);
    const jumpTo =
      typeof args.to === 'string' ? args.to.trim().toLowerCase() : '';
    const ref = typeof args.ref === 'string' ? args.ref.trim() : '';
    const selector = typeof args.selector === 'string' ? args.selector.trim() : '';

    if (intoView) {
      if (!ref && !selector) {
        throw new BrowserActionError('INVALID_ARGUMENT', 'into_view=true 时必须提供 ref 或 selector');
      }
      const objectId = await this.resolveTargetRemoteObjectId(entry, contents, args);
      await contents.debugger.sendCommand('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: `function() {
          if (typeof this.scrollIntoView === 'function') {
            this.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
          }
        }`,
      });
      const metrics = await this.readScrollMetricsAtPoint(contents, null, null);
      return {
        resultJson: JSON.stringify({
          scrolled: true,
          into_view: true,
          actually_moved: true,
          delta_x: 0,
          delta_y: 0,
          ...metrics,
        }),
      };
    }

    let x: number;
    let y: number;
    let targetBackendNodeId: number | null = null;
    if (ref) {
      const target = this.resolveRef(entry, ref);
      targetBackendNodeId = target.backendDOMNodeId;
      const center = await this.resolveElementCenter(contents, target.backendDOMNodeId);
      x = center.x;
      y = center.y;
    } else if (selector) {
      const center = await this.resolveSelectorCenter(contents, selector);
      x = center.x;
      y = center.y;
    } else if (
      typeof args.ratio_x === 'number' ||
      typeof args.ratio_y === 'number' ||
      typeof args.image_x === 'number' ||
      typeof args.image_y === 'number'
    ) {
      const pt = this.resolveProportionalClickTarget(entry, args, 'scroll');
      x = pt.x;
      y = pt.y;
    } else {
      const bounds = this.deps.surfaces.getSurfaceBounds(entry.surfaceKey);
      const vw = bounds?.width ?? entry.lastScreenshotMeta?.viewportWidth ?? 600;
      const vh = bounds?.height ?? entry.lastScreenshotMeta?.viewportHeight ?? 600;
      x = Math.max(10, Math.round(vw / 2));
      y = Math.max(10, Math.round(vh / 2));
    }

    await this.glideCursorTo(entry, contents, x, y, expectedEpoch);
    const visualPacing = this.isSurfaceVisualPacingEnabled(entry.surfaceKey);

    if (jumpTo === 'top' || jumpTo === 'bottom') {
      const jumpDeltaY = jumpTo === 'top' ? -480 : 480;
      if (visualPacing) {
        this.deps.surfaces.pulseVirtualCursorScroll?.(entry.surfaceKey, x, y, 0, jumpDeltaY);
      }
      const jumpRes = await this.scrollDomContainerAtTarget(
        contents,
        targetBackendNodeId,
        x,
        y,
        0,
        0,
        jumpTo,
      );
      return {
        resultJson: JSON.stringify({
          scrolled: true,
          to: jumpTo,
          delta_x: 0,
          delta_y: jumpRes.movedY,
          actually_moved: jumpRes.actuallyMoved,
          scroll_x: jumpRes.scrollX,
          scroll_y: jumpRes.scrollY,
          max_scroll_x: jumpRes.maxScrollX,
          max_scroll_y: jumpRes.maxScrollY,
          at_top: jumpRes.atTop,
          at_bottom: jumpRes.atBottom,
        }),
      };
    }

    const { deltaX, deltaY } = resolveScrollDeltas(args);
    const before = await this.readScrollMetricsAtPoint(contents, targetBackendNodeId, { x, y });

    if (visualPacing) {
      this.deps.surfaces.pulseVirtualCursorScroll?.(entry.surfaceKey, x, y, deltaX, deltaY);
      const totalMag = Math.max(Math.abs(deltaX), Math.abs(deltaY));
      const wheelSteps = totalMag >= 240 ? 4 : 2;
      let sentX = 0;
      let sentY = 0;
      for (let step = 1; step <= wheelSteps; step += 1) {
        this.assertStillActive(entry, expectedEpoch);
        const targetCumX = Math.round((deltaX * step) / wheelSteps);
        const targetCumY = Math.round((deltaY * step) / wheelSteps);
        const stepDX = targetCumX - sentX;
        const stepDY = targetCumY - sentY;
        sentX = targetCumX;
        sentY = targetCumY;
        await this.withSyntheticDispatch(entry, async () => {
          this.expectSyntheticMouse(entry, 'mouseWheel', 'none');
          await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            x,
            y,
            deltaX: stepDX,
            deltaY: stepDY,
          });
        });
        if (step < wheelSteps) {
          await this.waitCancellable(entry, expectedEpoch, 24);
        }
      }
    } else {
      await this.withSyntheticDispatch(entry, async () => {
        this.expectSyntheticMouse(entry, 'mouseWheel', 'none');
        await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x,
          y,
          deltaX,
          deltaY,
        });
      });
    }

    let after = await this.readScrollMetricsAtPoint(contents, targetBackendNodeId, { x, y });
    let moved =
      before.measured && after.measured
        ? Math.abs(after.scroll_x - before.scroll_x) >= 1 ||
          Math.abs(after.scroll_y - before.scroll_y) >= 1
        : true;

    // 若合成滚轮因页面虚拟容器/离屏合成未产生实际位移，且目标容器确实有剩余滚动空间，则执行精准 DOM 容器兜底滚动。
    if (
      before.measured &&
      after.measured &&
      !moved &&
      ((deltaY > 0 && !after.at_bottom) ||
        (deltaY < 0 && !after.at_top) ||
        (deltaX !== 0 && after.max_scroll_x > 0))
    ) {
      const domFallback = await this.scrollDomContainerAtTarget(
        contents,
        targetBackendNodeId,
        x,
        y,
        deltaX,
        deltaY,
      );
      if (domFallback.measured) {
        after = {
          measured: true,
          scroll_x: domFallback.scrollX,
          scroll_y: domFallback.scrollY,
          max_scroll_x: domFallback.maxScrollX,
          max_scroll_y: domFallback.maxScrollY,
          at_top: domFallback.atTop,
          at_bottom: domFallback.atBottom,
        };
        moved =
          domFallback.actuallyMoved ||
          Math.abs(after.scroll_x - before.scroll_x) >= 1 ||
          Math.abs(after.scroll_y - before.scroll_y) >= 1;
      }
    }

    const { measured, ...publicMetrics } = after;
    return {
      resultJson: JSON.stringify({
        scrolled: true,
        delta_x: deltaX,
        delta_y: deltaY,
        ...(measured ? { actually_moved: moved, ...publicMetrics } : {}),
      }),
    };
  }

  private async readScrollMetricsAtPoint(
    contents: WebContents,
    backendNodeId: number | null,
    point: { x: number; y: number } | null,
  ): Promise<{
    measured: boolean;
    scroll_x: number;
    scroll_y: number;
    max_scroll_x: number;
    max_scroll_y: number;
    at_top: boolean;
    at_bottom: boolean;
  }> {
    const fallback = {
      measured: false,
      scroll_x: 0,
      scroll_y: 0,
      max_scroll_x: 0,
      max_scroll_y: 0,
      at_top: true,
      at_bottom: false,
    };
    try {
      let objectId: string | undefined;
      if (backendNodeId !== null && backendNodeId > 0) {
        const resolved = (await contents.debugger
          .sendCommand('DOM.resolveNode', { backendNodeId })
          .catch(() => undefined)) as { object?: { objectId?: string } } | undefined;
        objectId = resolved?.object?.objectId;
      }
      const script = `function(pt) {
        const isScrollable = (el) => {
          if (!el || el.nodeType !== 1) return false;
          if (el === document.scrollingElement || el === document.documentElement) {
            return el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
          }
          const st = window.getComputedStyle(el);
          const oy = st.overflowY;
          const ox = st.overflowX;
          const canY = (oy === 'auto' || oy === 'scroll' || oy === 'overlay') && el.scrollHeight > el.clientHeight + 1;
          const canX = (ox === 'auto' || ox === 'scroll' || ox === 'overlay') && el.scrollWidth > el.clientWidth + 1;
          return canY || canX;
        };
        let cur = (this && this.nodeType === 1) ? this : (pt && typeof document.elementFromPoint === 'function' ? document.elementFromPoint(pt.x, pt.y) : null);
        while (cur && cur !== document.body && cur !== document.documentElement) {
          if (isScrollable(cur)) break;
          cur = cur.parentElement;
        }
        const target = (cur && isScrollable(cur)) ? cur : (document.scrollingElement || document.documentElement);
        if (!target) return null;
        const sx = Math.round(target.scrollLeft || 0);
        const sy = Math.round(target.scrollTop || 0);
        const maxX = Math.max(0, Math.round((target.scrollWidth || 0) - (target.clientWidth || 0)));
        const maxY = Math.max(0, Math.round((target.scrollHeight || 0) - (target.clientHeight || 0)));
        return { sx, sy, maxX, maxY };
      }`;
      const res = objectId
        ? ((await contents.debugger
            .sendCommand('Runtime.callFunctionOn', {
              objectId,
              arguments: [point],
              returnByValue: true,
              functionDeclaration: script,
            })
            .catch(() => undefined)) as
            | { result?: { value?: { sx?: number; sy?: number; maxX?: number; maxY?: number } | null } }
            | undefined)
        : ((await contents.debugger
            .sendCommand('Runtime.evaluate', {
              expression: `(${script}).call(null, ${JSON.stringify(point)})`,
              returnByValue: true,
            })
            .catch(() => undefined)) as
            | { result?: { value?: { sx?: number; sy?: number; maxX?: number; maxY?: number } | null } }
            | undefined);
      const val = res?.result?.value;
      if (!val || typeof val.sy !== 'number') return fallback;
      const sx = val.sx ?? 0;
      const sy = val.sy ?? 0;
      const maxX = val.maxX ?? 0;
      const maxY = val.maxY ?? 0;
      return {
        measured: true,
        scroll_x: sx,
        scroll_y: sy,
        max_scroll_x: maxX,
        max_scroll_y: maxY,
        at_top: sy <= 1,
        at_bottom: maxY <= 0 || sy >= maxY - 2,
      };
    } catch {
      return fallback;
    }
  }

  private async scrollDomContainerAtTarget(
    contents: WebContents,
    backendNodeId: number | null,
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
    jumpTo?: 'top' | 'bottom',
  ): Promise<{
    measured: boolean;
    actuallyMoved: boolean;
    movedY: number;
    scrollX: number;
    scrollY: number;
    maxScrollX: number;
    maxScrollY: number;
    atTop: boolean;
    atBottom: boolean;
  }> {
    try {
      let objectId: string | undefined;
      if (backendNodeId !== null && backendNodeId > 0) {
        const resolved = (await contents.debugger
          .sendCommand('DOM.resolveNode', { backendNodeId })
          .catch(() => undefined)) as { object?: { objectId?: string } } | undefined;
        objectId = resolved?.object?.objectId;
      }
      const fnBody = `function(params) {
        const isScrollable = (el) => {
          if (!el || el.nodeType !== 1) return false;
          if (el === document.scrollingElement || el === document.documentElement) {
            return el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
          }
          const st = window.getComputedStyle(el);
          const oy = st.overflowY;
          const ox = st.overflowX;
          const canY = (oy === 'auto' || oy === 'scroll' || oy === 'overlay') && el.scrollHeight > el.clientHeight + 1;
          const canX = (ox === 'auto' || ox === 'scroll' || ox === 'overlay') && el.scrollWidth > el.clientWidth + 1;
          return canY || canX;
        };
        let cur = (this && this.nodeType === 1) ? this : (typeof document.elementFromPoint === 'function' ? document.elementFromPoint(params.x, params.y) : null);
        while (cur && cur !== document.body && cur !== document.documentElement) {
          if (isScrollable(cur)) break;
          cur = cur.parentElement;
        }
        const target = (cur && isScrollable(cur)) ? cur : (document.scrollingElement || document.documentElement);
        if (!target) return null;
        const prevX = target.scrollLeft || 0;
        const prevY = target.scrollTop || 0;
        if (params.jumpTo === 'top') {
          target.scrollTop = 0;
        } else if (params.jumpTo === 'bottom') {
          target.scrollTop = target.scrollHeight;
        } else {
          target.scrollLeft = prevX + params.dx;
          target.scrollTop = prevY + params.dy;
        }
        target.dispatchEvent(new Event('scroll', { bubbles: target === document.scrollingElement }));
        const sx = Math.round(target.scrollLeft || 0);
        const sy = Math.round(target.scrollTop || 0);
        const maxX = Math.max(0, Math.round((target.scrollWidth || 0) - (target.clientWidth || 0)));
        const maxY = Math.max(0, Math.round((target.scrollHeight || 0) - (target.clientHeight || 0)));
        return {
          moved: Math.abs(sx - prevX) >= 1 || Math.abs(sy - prevY) >= 1,
          movedY: Math.round(sy - prevY),
          sx,
          sy,
          maxX,
          maxY,
        };
      }`;
      const arg = { x, y, dx: deltaX, dy: deltaY, jumpTo: jumpTo ?? '' };
      const res = objectId
        ? ((await contents.debugger
            .sendCommand('Runtime.callFunctionOn', {
              objectId,
              arguments: [arg],
              returnByValue: true,
              functionDeclaration: fnBody,
            })
            .catch(() => undefined)) as
            | {
                result?: {
                  value?: {
                    moved?: boolean;
                    movedY?: number;
                    sx?: number;
                    sy?: number;
                    maxX?: number;
                    maxY?: number;
                  } | null;
                };
              }
            | undefined)
        : ((await contents.debugger
            .sendCommand('Runtime.evaluate', {
              expression: `(${fnBody}).call(null, ${JSON.stringify(arg)})`,
              returnByValue: true,
            })
            .catch(() => undefined)) as
            | {
                result?: {
                  value?: {
                    moved?: boolean;
                    movedY?: number;
                    sx?: number;
                    sy?: number;
                    maxX?: number;
                    maxY?: number;
                  } | null;
                };
              }
            | undefined);
      const val = res?.result?.value;
      if (!val || typeof val.sy !== 'number') {
        return {
          measured: false,
          actuallyMoved: false,
          movedY: 0,
          scrollX: 0,
          scrollY: 0,
          maxScrollX: 0,
          maxScrollY: 0,
          atTop: true,
          atBottom: false,
        };
      }
      const sy = val.sy ?? 0;
      const maxY = val.maxY ?? 0;
      return {
        measured: true,
        actuallyMoved: Boolean(val.moved),
        movedY: val.movedY ?? 0,
        scrollX: val.sx ?? 0,
        scrollY: sy,
        maxScrollX: val.maxX ?? 0,
        maxScrollY: maxY,
        atTop: sy <= 1,
        atBottom: maxY <= 0 || sy >= maxY - 2,
      };
    } catch {
      return {
        measured: false,
        actuallyMoved: false,
        movedY: 0,
        scrollX: 0,
        scrollY: 0,
        maxScrollX: 0,
        maxScrollY: 0,
        atTop: true,
        atBottom: false,
      };
    }
  }

  private async collectSnapshotDomHints(
    contents: WebContents,
    scopeSelector: string,
    viewportOnly: boolean,
  ): Promise<{
    allowedBackendNodeIds?: ReadonlySet<number>;
    scrollableNodes?: ReadonlyMap<number, AXScrollableNodeMeta>;
  }> {
    try {
      const groupName = 'verdor_ax_hints';
      const evalRes = (await contents.debugger
        .sendCommand('Runtime.evaluate', {
          objectGroup: groupName,
          returnByValue: false,
          expression: `(() => {
            if (!document || !document.body) return null;
            const vw = window.innerWidth || 1280;
            const vh = window.innerHeight || 800;
            const scopeSel = ${JSON.stringify(scopeSelector)};
            const vpOnly = ${JSON.stringify(viewportOnly)};
            let root = document.documentElement;
            if (scopeSel) {
              const found = Array.from(document.querySelectorAll(scopeSel)).find(
                (el) => !el.closest('[data-verdor-internal-overlay="dof"], [data-verdor-annotation-host]'),
              );
              if (!found) return { emptyScope: true };
              root = found;
            }
            const scrollables = [];
            const allowed = (scopeSel || vpOnly) ? [] : null;
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
            let node = root;
            let count = 0;
            while (node && count < 1500) {
              count += 1;
              if (!node.closest || !node.closest('[data-verdor-internal-overlay="dof"], [data-verdor-annotation-host]')) {
                let inVp = true;
                if (vpOnly) {
                  const r = node.getBoundingClientRect();
                  inVp = r.bottom >= 0 && r.right >= 0 && r.top <= vh && r.left <= vw && (r.width > 0 || r.height > 0);
                }
                if (allowed && inVp) {
                  allowed.push(node);
                }
                if (inVp && node !== document.documentElement && node !== document.body && scrollables.length < 24) {
                  const st = window.getComputedStyle(node);
                  const oy = st.overflowY;
                  const ox = st.overflowX;
                  const maxY = Math.round((node.scrollHeight || 0) - (node.clientHeight || 0));
                  const maxX = Math.round((node.scrollWidth || 0) - (node.clientWidth || 0));
                  const canY = (oy === 'auto' || oy === 'scroll' || oy === 'overlay') && maxY > 4;
                  const canX = (ox === 'auto' || ox === 'scroll' || ox === 'overlay') && maxX > 4;
                  if (canY || canX) {
                    scrollables.push({
                      el: node,
                      st: Math.round(node.scrollTop || 0),
                      my: Math.max(0, maxY),
                      sl: Math.round(node.scrollLeft || 0),
                      mx: Math.max(0, maxX),
                    });
                  }
                }
              }
              node = walker.nextNode();
            }
            return { emptyScope: false, scrollables, allowed };
          })()`,
        })
        .catch(() => undefined)) as
        | { result?: { objectId?: string; subtype?: string } }
        | undefined;

      const rootObjId = evalRes?.result?.objectId;
      if (!rootObjId || evalRes?.result?.subtype === 'null') {
        return {};
      }

      try {
        const metaRes = (await contents.debugger
          .sendCommand('Runtime.callFunctionOn', {
            objectId: rootObjId,
            returnByValue: true,
            functionDeclaration: `function() {
              if (this.emptyScope) return { emptyScope: true, scrollCount: 0, allowedCount: 0, metas: [] };
              return {
                emptyScope: false,
                scrollCount: Array.isArray(this.scrollables) ? this.scrollables.length : 0,
                allowedCount: Array.isArray(this.allowed) ? this.allowed.length : -1,
                metas: Array.isArray(this.scrollables)
                  ? this.scrollables.map((s) => ({ st: s.st, my: s.my, sl: s.sl, mx: s.mx }))
                  : [],
              };
            }`,
          })
          .catch(() => undefined)) as
          | {
              result?: {
                value?: {
                  emptyScope?: boolean;
                  scrollCount?: number;
                  allowedCount?: number;
                  metas?: Array<{ st: number; my: number; sl: number; mx: number }>;
                };
              };
            }
          | undefined;

        const info = metaRes?.result?.value;
        if (!info) return {};
        if (info.emptyScope) {
          return { allowedBackendNodeIds: new Set<number>() };
        }

        const scrollableNodes = new Map<number, AXScrollableNodeMeta>();
        const scrollCount = info.scrollCount ?? 0;
        for (let i = 0; i < scrollCount; i += 1) {
          const elRes = (await contents.debugger
            .sendCommand('Runtime.callFunctionOn', {
              objectId: rootObjId,
              arguments: [{ idx: i }],
              returnByValue: false,
              functionDeclaration: 'function(a) { return this.scrollables?.[a.idx]?.el || null; }',
            })
            .catch(() => undefined)) as { result?: { objectId?: string } } | undefined;
          const elObjId = elRes?.result?.objectId;
          if (!elObjId) continue;
          const desc = (await contents.debugger
            .sendCommand('DOM.describeNode', { objectId: elObjId })
            .catch(() => undefined)) as { node?: { backendNodeId?: number } } | undefined;
          const backendId = desc?.node?.backendNodeId;
          const m = info.metas?.[i];
          if (typeof backendId === 'number' && backendId > 0 && m) {
            scrollableNodes.set(backendId, {
              scrollTop: m.st,
              maxScrollTop: m.my,
              scrollLeft: m.sl,
              maxScrollLeft: m.mx,
            });
          }
        }

        let allowedBackendNodeIds: Set<number> | undefined;
        if (typeof info.allowedCount === 'number' && info.allowedCount >= 0) {
          allowedBackendNodeIds = new Set<number>();
          const cap = Math.min(info.allowedCount, 600);
          for (let i = 0; i < cap; i += 1) {
            const elRes = (await contents.debugger
              .sendCommand('Runtime.callFunctionOn', {
                objectId: rootObjId,
                arguments: [{ idx: i }],
                returnByValue: false,
                functionDeclaration: 'function(a) { return this.allowed?.[a.idx] || null; }',
              })
              .catch(() => undefined)) as { result?: { objectId?: string } } | undefined;
            const elObjId = elRes?.result?.objectId;
            if (!elObjId) continue;
            const desc = (await contents.debugger
              .sendCommand('DOM.describeNode', { objectId: elObjId })
              .catch(() => undefined)) as { node?: { backendNodeId?: number } } | undefined;
            const backendId = desc?.node?.backendNodeId;
            if (typeof backendId === 'number' && backendId > 0) {
              allowedBackendNodeIds.add(backendId);
            }
          }
        }

        return {
          ...(allowedBackendNodeIds ? { allowedBackendNodeIds } : {}),
          ...(scrollableNodes.size > 0 ? { scrollableNodes } : {}),
        };
      } finally {
        await contents.debugger
          .sendCommand('Runtime.releaseObjectGroup', { objectGroup: groupName })
          .catch(() => {});
      }
    } catch {
      return {};
    }
  }

  private async resolveScreenshotLogicalRegion(
    surfaceKey: BrowserSurfaceKey,
    contents: WebContents,
    clip: { x: number; y: number; width: number; height: number } | undefined,
    fullPage: boolean,
  ): Promise<{ originX: number; originY: number; width: number; height: number }> {
    if (clip) {
      return {
        originX: clip.x,
        originY: clip.y,
        width: Math.max(1, clip.width),
        height: Math.max(1, clip.height),
      };
    }
    const bounds = this.deps.surfaces.getSurfaceBounds(surfaceKey);
    if (fullPage) {
      try {
        const metrics = (await contents.debugger.sendCommand('Page.getLayoutMetrics')) as {
          cssContentSize?: { width?: number; height?: number };
          contentSize?: { width?: number; height?: number };
        };
        const size = metrics.cssContentSize ?? metrics.contentSize;
        if (size && typeof size.width === 'number' && typeof size.height === 'number' && size.width > 0 && size.height > 0) {
          return { originX: 0, originY: 0, width: size.width, height: size.height };
        }
      } catch {
        // 回退至视口边界
      }
    }
    return {
      originX: 0,
      originY: 0,
      width: Math.max(1, bounds?.width ?? 800),
      height: Math.max(1, bounds?.height ?? 600),
    };
  }

  private resolveProportionalClickTarget(
    entry: ControlledSurfaceState,
    args: Record<string, unknown>,
    actionName = 'click',
  ): { x: number; y: number } {
    const bounds = this.deps.surfaces.getSurfaceBounds(entry.surfaceKey);
    const maxW = Math.max(2, bounds?.width ?? entry.lastScreenshotMeta?.viewportWidth ?? 800);
    const maxH = Math.max(2, bounds?.height ?? entry.lastScreenshotMeta?.viewportHeight ?? 600);

    const ratioX = typeof args.ratio_x === 'number' && Number.isFinite(args.ratio_x) ? args.ratio_x : null;
    const ratioY = typeof args.ratio_y === 'number' && Number.isFinite(args.ratio_y) ? args.ratio_y : null;
    if (ratioX !== null && ratioY !== null) {
      if (ratioX < 0 || ratioX > 1 || ratioY < 0 || ratioY > 1) {
        throw new BrowserActionError('INVALID_ARGUMENT', 'ratio_x 与 ratio_y 必须在 0 到 1 之间');
      }
      const meta = entry.lastScreenshotMeta;
      const originX = meta?.originX ?? 0;
      const originY = meta?.originY ?? 0;
      const spanW = meta?.viewportWidth ?? maxW;
      const spanH = meta?.viewportHeight ?? maxH;
      return {
        x: Math.max(1, Math.min(maxW - 1, originX + ratioX * spanW)),
        y: Math.max(1, Math.min(maxH - 1, originY + ratioY * spanH)),
      };
    }

    const imageX = typeof args.image_x === 'number' && Number.isFinite(args.image_x) ? args.image_x : null;
    const imageY = typeof args.image_y === 'number' && Number.isFinite(args.image_y) ? args.image_y : null;
    if (imageX !== null && imageY !== null) {
      const meta = entry.lastScreenshotMeta;
      if (!meta) {
        throw new BrowserActionError(
          'INVALID_ARGUMENT',
          '使用 image_x/image_y 比例坐标前请先调用 verdor_browser_screenshot，或改用 ratio_x/ratio_y',
        );
      }
      return {
        x: Math.max(1, Math.min(maxW - 1, meta.originX + imageX * meta.coordScaleX)),
        y: Math.max(1, Math.min(maxH - 1, meta.originY + imageY * meta.coordScaleY)),
      };
    }

    throw new BrowserActionError(
      'INVALID_ARGUMENT',
      `${actionName} 必须提供 ref、selector，或提供比例坐标 ratio_x/ratio_y（0~1）或 image_x/image_y`,
    );
  }

  private resolveRef(entry: ControlledSurfaceState, ref: string): AXRefTarget {
    const parsedEpoch = parseRefEpoch(ref);
    if (parsedEpoch === null) {
      throw new BrowserActionError('INVALID_ARGUMENT', `无效的元素句柄格式：${ref}`);
    }
    if (parsedEpoch !== entry.snapshotEpoch) {
      throw new BrowserActionError(
        'STALE_REF',
        `元素句柄 ${ref} 所属快照已过期，请先重新调用 verdor_browser_snapshot`,
      );
    }
    const target = entry.refs.get(ref);
    if (!target) {
      throw new BrowserActionError('STALE_REF', `当前快照中不存在元素句柄 ${ref}`);
    }
    return target;
  }

  private async resolveElementCenter(
    contents: WebContents,
    backendDOMNodeId: number,
  ): Promise<{ x: number; y: number }> {
    await contents.debugger
      .sendCommand('DOM.scrollIntoViewIfNeeded', { backendNodeId: backendDOMNodeId })
      .catch(() => {});
    const boxRes = (await contents.debugger.sendCommand('DOM.getBoxModel', {
      backendNodeId: backendDOMNodeId,
    })) as { model?: { content?: number[] } };
    const quad = boxRes.model?.content;
    if (!quad || quad.length < 8) {
      throw new BrowserActionError('STALE_REF', '目标元素当前不可见或已从 DOM 移除');
    }
    const x = (quad[0] + quad[2] + quad[4] + quad[6]) / 4;
    const y = (quad[1] + quad[3] + quad[5] + quad[7]) / 4;
    return { x, y };
  }

  private async resolveElementClip(
    contents: WebContents,
    backendDOMNodeId: number,
  ): Promise<{ x: number; y: number; width: number; height: number; scale: number }> {
    await contents.debugger
      .sendCommand('DOM.scrollIntoViewIfNeeded', { backendNodeId: backendDOMNodeId })
      .catch(() => {});
    const boxRes = (await contents.debugger.sendCommand('DOM.getBoxModel', {
      backendNodeId: backendDOMNodeId,
    })) as { model?: { border?: number[]; content?: number[] } };
    const quad = boxRes.model?.border ?? boxRes.model?.content;
    if (!quad || quad.length < 8) {
      throw new BrowserActionError('STALE_REF', '目标元素当前不可见或已从 DOM 移除');
    }
    const xs = [quad[0], quad[2], quad[4], quad[6]];
    const ys = [quad[1], quad[3], quad[5], quad[7]];
    const minX = Math.max(0, Math.min(...xs));
    const minY = Math.max(0, Math.min(...ys));
    const maxX = Math.max(...xs);
    const maxY = Math.max(...ys);
    return {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
      scale: 1,
    };
  }

  private buildStateEvent(
    entry: ControlledSurfaceState,
    surfaceDestroyed = false,
  ): BrowserControlStateEvent {
    return {
      surfaceKey: entry.surfaceKey,
      tabId: entry.tabId,
      ownerSessionId: entry.ownerSessionId,
      handedOffFromUser: entry.handedOffFromUser,
      controlState: entry.controlState,
      controlEpoch: entry.controlEpoch,
      stateRevision: ++this.stateRevision,
      displayHost: entry.displayHost,
      title: entry.title || undefined,
      pauseReason: entry.pauseReason || undefined,
      devtoolsOpened: entry.devtoolsOpened,
      surfaceDestroyed: surfaceDestroyed || undefined,
    };
  }

  private syncOverlayForSurface(surfaceKey: BrowserSurfaceKey): void {
    const entry = this.entriesBySurface.get(surfaceKey);
    let mode: InwardDofOverlayMode = 'idle';
    if (this.annotatingSurfaces.has(surfaceKey)) {
      mode = 'annotating';
    } else {
      const state = entry?.controlState;
      if (
        state === 'agent_controlled' ||
        state === 'agent_standby' ||
        state === 'paused_by_human' ||
        state === 'paused_by_devtools'
      ) {
        mode = state;
      }
    }
    if (mode !== 'idle') {
      if (entry?.ownerSessionId && !this.isForegroundSession(entry.ownerSessionId)) {
        mode = 'idle';
      } else if (!entry) {
        const parsed = parseBrowserSurfaceKey(surfaceKey);
        if (parsed?.sessionKey && this.activeSessionSet) {
          const activeSafe = this.activeSessionId
            ? toSafeBrowserSessionKey(this.activeSessionId)
            : null;
          if (!activeSafe || parsed.sessionKey !== activeSafe) {
            mode = 'idle';
          }
        }
      }
    }
    this.deps.surfaces.setSurfaceDofMode?.(surfaceKey, mode);
  }

  private emitState(entry: ControlledSurfaceState): BrowserControlStateEvent {
    const ev = this.buildStateEvent(entry);
    this.syncOverlayForSurface(entry.surfaceKey);
    this.deps.onControlStateChanged(ev);
    return ev;
  }
}

// ==============================
// 私有工具函数与错误类型
// ==============================

class BrowserActionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'BrowserActionError';
  }
}

function failResult(
  requestId: string,
  errorCode: string,
  errorMessage: string,
): OutgoingBrowserCommandResult {
  return { requestId, ok: false, errorCode, errorMessage };
}

function sessionTabKey(sessionId: string, tabId: string): string {
  return `${sessionId}\0${tabId}`;
}

function extractTabIdFromSurfaceKey(surfaceKey: BrowserSurfaceKey): string {
  const parsed = parseBrowserSurfaceKey(surfaceKey);
  if (parsed) {
    return parsed.tabId ?? parsed.paneKey;
  }
  const sep = surfaceKey.lastIndexOf('::');
  return sep >= 0 ? surfaceKey.slice(sep + 2) : surfaceKey;
}

function extractDisplayHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host;
  } catch {
    return '';
  }
}

function normalizeHostEntry(rawHost: string): string {
  return rawHost.trim().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '').toLowerCase();
}

function normalizeHostname(rawUrl: string): string {
  try {
    return normalizeHostEntry(new URL(rawUrl).hostname);
  } catch {
    return '';
  }
}

function sanitizeUrlOriginPath(rawUrl: string): { origin: string; path: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    // 严格剔除查询参数与凭据，避免泄露 OAuth / Token。
    return { origin: parsed.origin, path: parsed.pathname };
  } catch {
    return null;
  }
}

function resolveScrollDeltas(args: Record<string, unknown>): { deltaX: number; deltaY: number } {
  const direction = typeof args.direction === 'string' ? args.direction.trim().toLowerCase() : '';
  const amount = clampInt(args.amount_px, 420, 10, 5000);
  if (direction === 'up') return { deltaX: 0, deltaY: -amount };
  if (direction === 'down') return { deltaX: 0, deltaY: amount };
  if (direction === 'left') return { deltaX: -amount, deltaY: 0 };
  if (direction === 'right') return { deltaX: amount, deltaY: 0 };
  return {
    deltaX: clampInt(args.delta_x, 0, -5000, 5000),
    deltaY: clampInt(args.delta_y, 420, -5000, 5000),
  };
}

function extractPrefixedTargetArgs(
  args: Record<string, unknown>,
  prefix: 'from_' | 'to_',
): Record<string, unknown> {
  return {
    ref: args[`${prefix}ref`],
    selector: args[`${prefix}selector`],
    ratio_x: args[`${prefix}ratio_x`],
    ratio_y: args[`${prefix}ratio_y`],
    image_x: args[`${prefix}image_x`],
    image_y: args[`${prefix}image_y`],
  };
}

const MULTI_PART_PUBLIC_SUFFIXES = new Set<string>([
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'co.uk',
  'org.uk',
  'co.jp',
  'ne.jp',
  'com.hk',
  'com.tw',
  'com.au',
  'co.kr',
  'com.sg',
]);

function extractRegistrableDomain(host: string): string {
  const normalized = normalizeHostEntry(host);
  if (!normalized || normalized === 'localhost' || /^[\d.:]+$/.test(normalized)) {
    return normalized;
  }
  const parts = normalized.split('.').filter(Boolean);
  if (parts.length <= 2) return normalized;
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

function isSameRegistrableSiteHost(
  targetHost: string,
  ...approvedSets: ReadonlyArray<ReadonlySet<string>>
): boolean {
  const targetBase = extractRegistrableDomain(targetHost);
  if (!targetBase || !targetBase.includes('.')) return false;
  for (const set of approvedSets) {
    for (const approved of set) {
      if (!approved || approved === 'localhost' || /^[\d.:]+$/.test(approved)) continue;
      if (extractRegistrableDomain(approved) === targetBase) {
        return true;
      }
    }
  }
  return false;
}

/**
 * `[Main]` 按长边上限等比缩放并将浏览器截图优先压缩为体积受控的 JPEG/PNG 载荷（`design/0061`、`design/0090`）。
 *
 * @param rawPng - 原始 PNG 截图字节缓冲
 * @param logicalRegion - 截图对应的页面逻辑坐标区域，用于输出回算元数据
 * @param maxLongEdge - 输出图像长边最大像素上限
 * @param initialQuality - 初始 JPEG 压缩质量（0–100）
 * @returns 压缩后的字节缓冲、MIME 类型与可选缩放坐标映射元数据
 */
export function compressScreenshotProportionally(
  rawPng: Buffer,
  logicalRegion: { originX: number; originY: number; width: number; height: number },
  maxLongEdge: number,
  initialQuality: number,
): { bytes: Buffer; mimeType: 'image/jpeg' | 'image/png'; meta?: ScreenshotScaleMeta } {
  if (typeof nativeImage?.createFromBuffer !== 'function') {
    return { bytes: rawPng, mimeType: 'image/png' };
  }
  try {
    let img = nativeImage.createFromBuffer(rawPng);
    if (img.isEmpty()) {
      return { bytes: rawPng, mimeType: 'image/png' };
    }
    const origSize = img.getSize();
    const origW = Math.max(1, origSize.width);
    const origH = Math.max(1, origSize.height);
    const scale = Math.min(1, maxLongEdge / Math.max(origW, origH));
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));
    if (targetW < origW || targetH < origH) {
      img = img.resize({ width: targetW, height: targetH, quality: 'good' });
    }
    const finalSize = img.getSize();
    const outW = Math.max(1, finalSize.width || targetW);
    const outH = Math.max(1, finalSize.height || targetH);

    // 优先采用高质量 JPEG 显著压缩体积；若仍大于软目标则阶梯降质，并兜底与缩比 PNG 择小。
    let bestBytes: Buffer = img.toJPEG(initialQuality);
    let bestMime: 'image/jpeg' | 'image/png' = 'image/jpeg';
    if (bestBytes.byteLength > SCREENSHOT_TARGET_COMPRESSED_BYTES && initialQuality > 66) {
      bestBytes = img.toJPEG(66);
    }
    if (bestBytes.byteLength > SCREENSHOT_TARGET_COMPRESSED_BYTES && initialQuality > 54) {
      bestBytes = img.toJPEG(54);
    }
    const resizedPng = targetW < origW || targetH < origH ? img.toPNG() : rawPng;
    if (bestBytes.byteLength === 0 || resizedPng.byteLength < bestBytes.byteLength) {
      bestBytes = resizedPng;
      bestMime = 'image/png';
    }

    const viewportWidth = Math.max(1, Math.round(logicalRegion.width));
    const viewportHeight = Math.max(1, Math.round(logicalRegion.height));
    return {
      bytes: bestBytes,
      mimeType: bestMime,
      meta: {
        imageWidth: outW,
        imageHeight: outH,
        viewportWidth,
        viewportHeight,
        originX: Math.round(logicalRegion.originX),
        originY: Math.round(logicalRegion.originY),
        coordScaleX: Number((viewportWidth / outW).toFixed(4)),
        coordScaleY: Number((viewportHeight / outH).toFixed(4)),
      },
    };
  } catch {
    return { bytes: rawPng, mimeType: 'image/png' };
  }
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeMouseButton(raw: unknown): 'left' | 'right' | 'middle' {
  if (raw === 'right' || raw === 'middle') return raw;
  return 'left';
}

function computeModifierMask(modifiers: readonly string[]): number {
  let mask = 0;
  for (const mod of modifiers) {
    const lower = mod.toLowerCase();
    if (lower === 'alt' || lower === 'option') mask |= 1;
    else if (lower === 'control' || lower === 'ctrl') mask |= 2;
    else if (lower === 'meta' || lower === 'cmd' || lower === 'command') mask |= 4;
    else if (lower === 'shift') mask |= 8;
  }
  return mask;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withLocalTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutErr: Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(timeoutErr), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}
