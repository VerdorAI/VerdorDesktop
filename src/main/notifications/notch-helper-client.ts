/**
 * `[Main]` macOS 原生刘海灵动岛辅助程序定位、SHA-256 完整性校验与 NDJSON-RPC 2.0 通信客户端（`design/0073`）。
 *
 * @remarks
 * 复刻 `src/main/computer/helper-client.ts` 已验证的隔离安全模式：
 * - 打包态仅从 `Contents/Helpers/verdor-notch-helper` 启动并核验 `notch-helper-manifest.json` SHA-256，
 *   严格拒绝符号链接；
 * - 零辅助功能权限、零屏幕录制权限，与 `verdor-computer-helper` 完全分进程隔离；
 * - 主进程退出或管道关闭（`stdin` EOF）时辅助程序立即自我回收。
 */

import { app } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  NotchDisplayMode,
  NotificationLiveActivityItem,
} from '../../shared/types/notifications';
import { isRegularExecutableFile } from '../daemon/locator';
import { tMain } from '../i18n';
import type {
  NotchHelperActionEvent,
  NotchHelperHandshakeResult,
  NotchHelperPreferencesPayload,
  NotchHelperPresentToastParams,
  NotchHelperTransport,
  NotchHoverStateEvent,
  NotchScreenGeometryEvent,
} from './types';

// ==============================
// 导出常量与二进制定位函数
// ==============================

const DEFAULT_RPC_TIMEOUT_MS = 6_000;
const MAX_STDERR_TAIL_BYTES = 2048;

/** `[Main]` 已完成打包定位与 SHA-256 核验的 macOS 刘海辅助程序启动规格。 */
export interface ResolvedNotchHelperExecutable {
  readonly command: string;
  readonly args: string[];
  readonly env?: Record<string, string>;
  readonly binaryPath: string;
  readonly targetKey: string;
  readonly verifiedSha256?: string;
}

/** `[Main]` 解析 macOS `verdor-notch-helper` 可执行文件路径的可选覆盖参数（主要用于测试注入）。 */
export interface ResolveNotchHelperOptions {
  readonly isPackaged?: boolean;
  readonly resourcesPath?: string;
  readonly appPath?: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly env?: NodeJS.ProcessEnv;
}

function normalizeMacArch(arch: string): 'arm64' | 'x64' {
  if (arch === 'arm64' || arch === 'aarch64') return 'arm64';
  if (arch === 'x64' || arch === 'amd64' || arch === 'x86_64') return 'x64';
  throw new Error(tMain('notifications:notch.unsupportedArch', { arch }));
}

function computeFileSha256(filePath: string): string {
  const bytes = fs.readFileSync(filePath);
  return createHash('sha256').update(bytes).digest('hex');
}

function verifyNotchManifest(
  binaryPath: string,
  manifestPath: string,
  targetKey: string,
): string {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(manifestPath);
  } catch {
    throw new Error(tMain('notifications:notch.manifestMissing'));
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(tMain('notifications:notch.manifestInvalid'));
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    targets?: Record<string, { sha256?: string }>;
  };
  const expected = manifest.targets?.[targetKey]?.sha256?.trim().toLowerCase();
  if (!expected) {
    throw new Error(tMain('notifications:notch.manifestTargetMissing', { target: targetKey }));
  }
  const actual = computeFileSha256(binaryPath).toLowerCase();
  if (actual !== expected) {
    throw new Error(tMain('notifications:notch.integrityFailed'));
  }
  return actual;
}

function safeIsPackaged(explicit?: boolean): boolean {
  if (typeof explicit === 'boolean') return explicit;
  try {
    return Boolean(app?.isPackaged);
  } catch {
    return false;
  }
}

function findDevNotchHelperDir(): string | null {
  const candidates: string[] = [];
  try {
    if (typeof app?.getAppPath === 'function') {
      candidates.push(app.getAppPath());
    }
  } catch {
    // 忽略单测无 app 实例场景
  }
  candidates.push(process.cwd());
  for (const base of candidates) {
    let dir = path.resolve(base);
    for (let i = 0; i < 6; i += 1) {
      const probe = path.join(dir, 'resources', 'notch-helper');
      if (fs.existsSync(probe)) {
        return probe;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return null;
}

/**
 * 探测并校验 macOS 灵动岛辅助程序路径（拒绝符号链接与摘要篡改）。
 */
export function resolveNotchHelperExecutable(
  options: ResolveNotchHelperOptions = {},
): ResolvedNotchHelperExecutable {
  const platform = options.platform ?? process.platform;
  if (platform !== 'darwin') {
    throw new Error(tMain('notifications:notch.macosOnly'));
  }
  const env = options.env ?? process.env;
  const arch = normalizeMacArch(options.arch ?? process.arch);
  const targetKey = `mac-${arch}`;
  const binName = 'verdor-notch-helper';
  const packaged = safeIsPackaged(options.isPackaged);

  if (packaged) {
    const resPath =
      options.resourcesPath ??
      (process as unknown as { resourcesPath?: string }).resourcesPath ??
      '';
    if (!resPath) {
      throw new Error(tMain('notifications:notch.resourcesMissing'));
    }
    const helperPath = path.join(path.dirname(resPath), 'Helpers', binName);
    if (!isRegularExecutableFile(helperPath)) {
      throw new Error(tMain('notifications:notch.bundledMissing'));
    }
    const manifestPath = path.join(resPath, 'notch-helper', 'notch-helper-manifest.json');
    const verifiedSha256 = verifyNotchManifest(helperPath, manifestPath, targetKey);
    return {
      command: helperPath,
      args: [],
      binaryPath: helperPath,
      targetKey,
      verifiedSha256,
    };
  }

  const envOverride = (env.VERDOR_NOTCH_HELPER_PATH || '').trim();
  if (envOverride) {
    const resolved = path.resolve(envOverride);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(resolved);
    } catch {
      throw new Error(tMain('notifications:notch.customPathMissing', { path: resolved }));
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(tMain('notifications:notch.customPathInvalid'));
    }
    const ext = path.extname(resolved).toLowerCase();
    if (ext === '.mjs' || ext === '.js' || ext === '.cjs') {
      return {
        command: process.execPath,
        args: [resolved],
        env: { ELECTRON_RUN_AS_NODE: '1' },
        binaryPath: resolved,
        targetKey,
      };
    }
    if (!isRegularExecutableFile(resolved)) {
      throw new Error(tMain('notifications:notch.customPathNotExecutable'));
    }
    return {
      command: resolved,
      args: [],
      binaryPath: resolved,
      targetKey,
    };
  }

  const devBaseDir = options.appPath
    ? path.join(path.resolve(options.appPath), 'resources', 'notch-helper')
    : findDevNotchHelperDir();
  if (!devBaseDir) {
    throw new Error(tMain('notifications:notch.devDirMissing'));
  }
  const devBinPath = path.join(devBaseDir, targetKey, binName);
  if (!isRegularExecutableFile(devBinPath)) {
    throw new Error(tMain('notifications:notch.devBinMissing', { target: targetKey }));
  }
  const manifestPath = path.join(devBaseDir, 'notch-helper-manifest.json');
  let verifiedSha256: string | undefined;
  if (fs.existsSync(manifestPath)) {
    verifiedSha256 = verifyNotchManifest(devBinPath, manifestPath, targetKey);
  }
  return {
    command: devBinPath,
    args: [],
    binaryPath: devBinPath,
    targetKey,
    verifiedSha256,
  };
}

/** 轻量判断当前环境是否可解析出合法的灵动岛辅助程序（不拉起子进程）。 */
export function isNotchHelperAvailable(options: ResolveNotchHelperOptions = {}): boolean {
  try {
    resolveNotchHelperExecutable(options);
    return true;
  } catch {
    return false;
  }
}

// ==============================
// 导出 NDJSON-RPC 2.0 灵动岛客户端
// ==============================

interface PendingRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * `[Main]` 管理 `verdor-notch-helper` 单个子进程及其 NDJSON-RPC 2.0 双向通信信道。
 */
export class NotchHelperClient implements NotchHelperTransport {
  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = '';
  private stderrTail = '';
  private nextId = 1;
  private closing = false;

  private readonly pending = new Map<string, PendingRpc>();
  private readonly actionListeners = new Set<(event: NotchHelperActionEvent) => void>();
  private readonly geometryListeners = new Set<(event: NotchScreenGeometryEvent) => void>();
  private readonly hoverListeners = new Set<(event: NotchHoverStateEvent) => void>();
  private readonly exitListeners = new Set<
    (info: { code: number | null; signal: string | null }) => void
  >();

  public constructor(private readonly resolveOpts: ResolveNotchHelperOptions = {}) {}

  /** 返回当前存活的 `verdor-notch-helper` 子进程 PID；未运行或已退出时返回 `null`（只读，`design/0101`）。 */
  public getHelperPid(): number | null {
    const child = this.child;
    if (!child || child.killed || child.exitCode !== null) {
      return null;
    }
    return typeof child.pid === 'number' && child.pid > 0 ? child.pid : null;
  }

  public onAction(listener: (event: NotchHelperActionEvent) => void): () => void {
    this.actionListeners.add(listener);
    return () => this.actionListeners.delete(listener);
  }

  public onScreenGeometryChanged(listener: (event: NotchScreenGeometryEvent) => void): () => void {
    this.geometryListeners.add(listener);
    return () => this.geometryListeners.delete(listener);
  }

  public onHoverStateChanged(listener: (event: NotchHoverStateEvent) => void): () => void {
    this.hoverListeners.add(listener);
    return () => this.hoverListeners.delete(listener);
  }

  public onUnexpectedExit(
    listener: (info: { code: number | null; signal: string | null }) => void,
  ): () => void {
    this.exitListeners.add(listener);
    return () => this.exitListeners.delete(listener);
  }

  public async handshake(desktopVersion: string): Promise<NotchHelperHandshakeResult> {
    const raw = (await this.callRpc('handshake', {
      protocol_version: 1,
      desktop_version: desktopVersion,
    })) as Record<string, unknown>;
    return {
      ok: Boolean(raw.ok),
      helperVersion: String(raw.helper_version ?? ''),
      macosVersion: String(raw.macos_version ?? ''),
      hasPhysicalNotch: Boolean(raw.has_physical_notch),
      notchWidthPt: toSafeNumber(raw.notch_width_pt, 0),
      notchHeightPt: toSafeNumber(raw.notch_height_pt, 0),
      menuBarHeightPt: toSafeNumber(raw.menu_bar_height_pt, 28),
      displayMode: normalizeDisplayMode(raw.display_mode),
    };
  }

  public async setPreferences(prefs: NotchHelperPreferencesPayload): Promise<void> {
    await this.callRpc('set_preferences', {
      theme_polarity: prefs.themePolarity,
      color_palette: prefs.colorPalette,
      ...(prefs.themeColors
        ? {
            theme_colors: {
              primary: prefs.themeColors.primary,
              primary_foreground: prefs.themeColors.primaryForeground,
              amber: prefs.themeColors.amber,
              destructive: prefs.themeColors.destructive,
              destructive_foreground: prefs.themeColors.destructiveForeground,
              done: prefs.themeColors.done,
              foreground: prefs.themeColors.foreground,
              muted_foreground: prefs.themeColors.mutedForeground,
              surface_tint: prefs.themeColors.surfaceTint,
            },
          }
        : {}),
      motion_mode: prefs.motionMode,
      show_live_activity: prefs.showLiveActivity,
      avoid_menu_bar_sides: prefs.avoidMenuBarSides,
      pause_in_fullscreen: prefs.pauseInFullscreen,
      hide_during_screen_share: prefs.hideDuringScreenShare,
      sound_enabled: prefs.soundEnabled,
    });
  }

  public async syncLiveActivities(payload: {
    readonly items: readonly NotificationLiveActivityItem[];
    readonly totalPendingApprovals: number;
    readonly totalRunning: number;
  }): Promise<void> {
    await this.callRpc('sync_live_activities', {
      items: payload.items.slice(0, 5).map((item) => ({
        id: item.id,
        kind: item.kind,
        title: item.title.slice(0, 48),
        subtitle: item.subtitle.slice(0, 72),
        ...(item.sessionId ? { session_id: item.sessionId } : {}),
        ...(item.approvalId ? { approval_id: item.approvalId } : {}),
        ...(typeof item.startedUnixMs === 'number'
          ? { started_unix_ms: item.startedUnixMs }
          : {}),
      })),
      total_pending_approvals: Math.max(0, Math.floor(payload.totalPendingApprovals)),
      total_running: Math.max(0, Math.floor(payload.totalRunning)),
    });
  }

  public async presentToast(params: NotchHelperPresentToastParams): Promise<void> {
    await this.callRpc('present_toast', {
      toast_id: params.toastId,
      notification_key: params.notificationKey,
      level: params.level,
      category: params.category,
      title: params.title.slice(0, 96),
      body: params.body.slice(0, 180),
      ...(params.sessionId ? { session_id: params.sessionId } : {}),
      ...(params.approvalId ? { approval_id: params.approvalId } : {}),
      auto_dismiss_ms: Math.max(0, Math.floor(params.autoDismissMs)),
      actions: params.actions.map((act) => ({
        id: act.id,
        label: act.label,
        style: act.style,
      })),
    });
  }

  public async dismissToast(params: {
    readonly notificationKey?: string;
    readonly toastId?: string;
    readonly clearAll?: boolean;
  }): Promise<void> {
    if (!this.child || this.child.killed) return;
    await this.callRpc('dismiss_toast', {
      ...(params.notificationKey ? { notification_key: params.notificationKey } : {}),
      ...(params.toastId ? { toast_id: params.toastId } : {}),
      ...(params.clearAll ? { clear_all: true } : {}),
    });
  }

  public async shutdown(reason = 'desktop_closing'): Promise<void> {
    const active = this.child;
    if (!active) return;
    this.closing = true;
    try {
      await Promise.race([
        this.callRpc('shutdown', { reason }, 1000).catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 1000)),
      ]);
    } finally {
      this.cleanupProcessHandle(active);
    }
  }

  // ==============================
  // 私有进程拉起、帧解析与收尾清理
  // ==============================

  private ensureStarted(): ChildProcessWithoutNullStreams {
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      return this.child;
    }
    this.closing = false;
    this.stdoutBuffer = '';
    this.stderrTail = '';

    const resolved = resolveNotchHelperExecutable(this.resolveOpts);
    const childEnv: NodeJS.ProcessEnv = {
      ...(this.resolveOpts.env ?? process.env),
      ...(resolved.env ?? {}),
    };
    const child = spawn(resolved.command, resolved.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: childEnv,
    });
    this.child = child;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (this.child !== child) return;
      this.handleStdoutChunk(chunk);
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-MAX_STDERR_TAIL_BYTES);
    });

    child.on('error', (err) => {
      if (this.child !== child) return;
      this.rejectAllPending(err);
      this.cleanupProcessHandle(child);
      if (!this.closing) {
        this.notifyUnexpectedExit(null, null);
      }
    });

    child.on('exit', (code, signal) => {
      if (this.child !== child) return;
      const wasClosing = this.closing;
      this.child = null;
      this.rejectAllPending(
        new Error(
          this.stderrTail.trim() || tMain('notifications:notch.exited', { code: String(code) }),
        ),
      );
      if (!wasClosing) {
        this.notifyUnexpectedExit(code, signal);
      }
    });

    return child;
  }

  private callRpc(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<unknown> {
    const child = this.ensureStarted();
    const id = `notch-${this.nextId++}`;
    const line = `${JSON.stringify({ id, method, params })}\n`;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(tMain('notifications:notch.rpcTimeout', { method })));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      try {
        child.stdin.write(line, 'utf8', (err) => {
          if (err && this.pending.has(id)) {
            const entry = this.pending.get(id)!;
            this.pending.delete(id);
            clearTimeout(entry.timer);
            entry.reject(err);
          }
        });
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private handleStdoutChunk(chunk: string): void {
    this.stdoutBuffer += chunk;
    for (;;) {
      const idx = this.stdoutBuffer.indexOf('\n');
      if (idx < 0) break;
      const rawLine = this.stdoutBuffer.slice(0, idx).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(idx + 1);
      if (!rawLine) continue;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawLine) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (typeof parsed.id === 'string' && this.pending.has(parsed.id)) {
        const entry = this.pending.get(parsed.id)!;
        this.pending.delete(parsed.id);
        clearTimeout(entry.timer);
        if (parsed.error && typeof parsed.error === 'object') {
          const errObj = parsed.error as { message?: unknown };
          entry.reject(new Error(String(errObj.message ?? tMain('notifications:notch.rpcFailed'))));
        } else {
          entry.resolve(parsed.result ?? {});
        }
        continue;
      }

      if (typeof parsed.event === 'string') {
        this.dispatchEvent(parsed.event, (parsed.params ?? {}) as Record<string, unknown>);
      }
    }
  }

  private dispatchEvent(event: string, params: Record<string, unknown>): void {
    if (event === 'notch_action') {
      const actionId = params.action_id;
      if (
        actionId !== 'open' &&
        actionId !== 'approve_once' &&
        actionId !== 'deny' &&
        actionId !== 'mute_1h' &&
        actionId !== 'open_app'
      ) {
        return;
      }
      const ev: NotchHelperActionEvent = {
        actionId,
        ...(typeof params.toast_id === 'string' ? { toastId: params.toast_id } : {}),
        ...(typeof params.notification_key === 'string'
          ? { notificationKey: params.notification_key }
          : {}),
        ...(typeof params.session_id === 'string' ? { sessionId: params.session_id } : {}),
        ...(typeof params.approval_id === 'string' ? { approvalId: params.approval_id } : {}),
      };
      for (const listener of this.actionListeners) {
        try {
          listener(ev);
        } catch {
          // 忽略单个监听异常
        }
      }
      return;
    }

    if (event === 'screen_geometry_changed') {
      const ev: NotchScreenGeometryEvent = {
        hasPhysicalNotch: Boolean(params.has_physical_notch),
        displayMode: normalizeDisplayMode(params.display_mode),
        notchWidthPt: toSafeNumber(params.notch_width_pt, 0),
        notchHeightPt: toSafeNumber(params.notch_height_pt, 0),
        menuBarHeightPt: toSafeNumber(params.menu_bar_height_pt, 28),
        reservedBottomPt: toSafeNumber(params.reserved_bottom_pt, 0),
      };
      for (const listener of this.geometryListeners) {
        try {
          listener(ev);
        } catch {
          // 忽略单个监听异常
        }
      }
      return;
    }

    if (event === 'hover_state_changed') {
      const ev: NotchHoverStateEvent = {
        expanded: Boolean(params.expanded),
        reservedBottomPt: toSafeNumber(params.reserved_bottom_pt, 0),
      };
      for (const listener of this.hoverListeners) {
        try {
          listener(ev);
        } catch {
          // 忽略单个监听异常
        }
      }
    }
  }

  private rejectAllPending(err: Error): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  private cleanupProcessHandle(child: ChildProcessWithoutNullStreams): void {
    if (this.child === child) {
      this.child = null;
    }
    try {
      child.stdin.end();
    } catch {
      // 忽略管道关闭异常
    }
    try {
      if (!child.killed && child.exitCode === null) {
        child.kill('SIGTERM');
      }
    } catch {
      // 忽略进程终止异常
    }
  }

  private notifyUnexpectedExit(code: number | null, signal: string | null): void {
    for (const listener of this.exitListeners) {
      try {
        listener({ code, signal });
      } catch {
        // 忽略单个监听异常
      }
    }
  }
}

function toSafeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeDisplayMode(raw: unknown): NotchDisplayMode {
  if (raw === 'physical_notch' || raw === 'notch') return 'physical_notch';
  if (raw === 'virtual_top_notch' || raw === 'floating_capsule') return 'virtual_top_notch';
  return 'unavailable';
}
