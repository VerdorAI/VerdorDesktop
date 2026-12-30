/**
 * `[Main]` 本机桌面端 Electron 进程树与原生辅助子进程只读资源采集器（`design/0101`）。
 *
 * @remarks
 * 本模块仅运行于 Electron `main` 主进程，用于在本机观测视角下将 `VerdorDesktop` 进程树
 * 与 `VerdorDaemon` 守护内核指标合并呈现：
 * - 单点节流共享缓存（最小采样间隔 `>= 800ms`），杜绝并发/高频调用 `app.getAppMetrics()` 反复重置
 *   Chromium 全局 CPU 测量窗口；
 * - 强制执行 Electron `workingSetSize`（单位 KiB）× `1024` 字节换算（`Carbon P0-5`）；
 * - 通过 `BrowserWindow.getAllWindows()` 的 `webContents.getOSProcessId()`、辅助窗口分类与
 *   `BrowserSurfaceManager` 原生视图 PID 精确区分 `renderer-workbench` / `renderer-task-manager` /
 *   `renderer-plugin` / `browser-view`；
 * - 轻量只读补采存活的原生辅助进程（`verdor-notch-helper` / `verdor-computer-helper`），并对
 *   `--ephemeral` 边车 `VerdorDaemon` PID 严格去重，防止与守护内核侧双计。
 *
 * @packageDocumentation
 */

import { execFile } from 'node:child_process';
import { app, BrowserWindow } from 'electron';
import type {
  DesktopClientProcessMetricsDto,
  DesktopClientProcessRole,
} from '../../shared/types/task-manager';
import {
  getAuxiliaryWindowKind,
  type AuxiliaryWindowKind,
} from '../app/auxiliary-window';

// ==============================
// 导出常量、采集输入/输出契约与纯解析函数
// ==============================

/** Chromium `app.getAppMetrics()` 最小单点节流间隔（毫秒，防重置全局 CPU 计时窗）。 */
export const MIN_CLIENT_METRICS_INTERVAL_MS = 800;

/** 原生辅助子进程轻量 `ps` 采样超时上限（毫秒）。 */
export const HELPER_PS_TIMEOUT_MS = 1_500;

/** 兼容 Electron `ProcessMetric` 的最小可测试快照结构。 */
export interface AppMetricLike {
  readonly pid: number;
  readonly type: string;
  readonly name?: string;
  readonly serviceName?: string;
  readonly sandboxed?: boolean;
  readonly cpu?: {
    readonly percentCPUUsage?: number;
  };
  readonly memory?: {
    /** Electron `ProcessMetric.memory.workingSetSize`，单位为 **KiB**（必须 `× 1024` 转 Bytes）。 */
    readonly workingSetSize?: number;
  };
}

/** 窗口操作系统进程 PID 与辅助窗口分类的只读映射条目。 */
export interface WindowProcessMapping {
  readonly pid: number;
  readonly auxiliaryKind: AuxiliaryWindowKind | null;
}

/** 外部原生辅助子进程只读描述符（`verdor-notch-helper` / `verdor-computer-helper`）。 */
export interface ExternalHelperDescriptor {
  readonly pid: number;
  readonly role: 'helper-notch' | 'helper-computer';
  readonly label: string;
}

/** `ps -o pid=,pcpu=,rss=` 单行解析结果（`rssBytes` 已由 KiB `× 1024` 换算为字节）。 */
export interface PsSampleEntry {
  readonly pid: number;
  readonly cpuPercent: number;
  readonly rssBytes: number;
}

/** {@link LocalClientMetricsCollector.collect} 返回的本机桌面端进程汇总快照。 */
export interface LocalClientMetricsResult {
  readonly sampledUnixMs: number;
  readonly processes: readonly DesktopClientProcessMetricsDto[];
  readonly totalCpuPercent: number;
  readonly totalRssBytes: number;
}

/** {@link LocalClientMetricsCollector} 构造选项（支持单元测试注入替身，零真实 Electron 依赖）。 */
export interface LocalClientMetricsCollectorOptions {
  /** 最小节流间隔（毫秒），内部强制钳位 `>= 800`。 */
  readonly minIntervalMs?: number;
  /** 读取 Electron 进程指标（默认 `() => app.getAppMetrics()`）。 */
  readonly getAppMetrics?: () => readonly AppMetricLike[];
  /** 枚举存活 `BrowserWindow` 对应的 OS PID 与辅助窗口分类。 */
  readonly getWindowMappings?: () => readonly WindowProcessMapping[];
  /** 可选：读取 `BrowserSurfaceManager` 存活 `WebContentsView` 对应的 OS PID 列表。 */
  readonly getBrowserViewPids?: () => readonly number[];
  /** 可选：枚举存活的外部原生辅助子进程（`notch-helper` / `computer-helper`）。 */
  readonly getExternalHelpers?: () => readonly ExternalHelperDescriptor[];
  /** 可选：读取当前随应用运行的 `--ephemeral` 边车守护进程 PID（用于去重防双计）。 */
  readonly getSidecarDaemonPid?: () => number | null;
  /** 宿主平台标识（默认 `process.platform`）。 */
  readonly platform?: NodeJS.Platform;
  /** 可选自定义 `ps` 执行器（默认 macOS/Linux 调用 `execFile('ps', ...)`）。 */
  readonly execPs?: (pids: readonly number[]) => Promise<string>;
  /** 可选确定性时钟源（默认 `Date.now`）。 */
  readonly now?: () => number;
}

/**
 * 解析 macOS / Linux `ps -o pid=,pcpu=,rss= -p <pids>` 标准输出，并将 `rss`（KiB）换算为字节（`× 1024`）。
 */
export function parsePsOutput(stdout: string): Map<number, PsSampleEntry> {
  const result = new Map<number, PsSampleEntry>();
  if (typeof stdout !== 'string' || !stdout.trim()) {
    return result;
  }
  const lines = stdout.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 3) continue;
    const pid = Number.parseInt(parts[0]!, 10);
    const rawCpu = Number.parseFloat(parts[1]!.replace(',', '.'));
    const rawRssKiB = Number.parseInt(parts[2]!, 10);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const cpuPercent =
      Number.isFinite(rawCpu) && rawCpu > 0 ? roundTenths(rawCpu) : 0;
    const rssBytes =
      Number.isFinite(rawRssKiB) && rawRssKiB > 0 ? Math.round(rawRssKiB * 1024) : 0;
    result.set(pid, { pid, cpuPercent, rssBytes });
  }
  return result;
}

/**
 * 将 `app.getAppMetrics()` 原始切片转换为标准 {@link DesktopClientProcessMetricsDto} 列表。
 *
 * @remarks
 * - 强制将 `metric.memory.workingSetSize`（KiB）乘以 `1024` 换算为字节；
 * - 对 `sidecarDaemonPid` 执行精确跳过防双计；
 * - 按 `windowMappings` 与 `browserViewPids` 精细映射 `Tab` 进程角色。
 */
export function convertAppMetricsToDesktopProcesses(params: {
  readonly metrics: readonly AppMetricLike[];
  readonly windowMappings?: readonly WindowProcessMapping[];
  readonly browserViewPids?: readonly number[];
  readonly sidecarDaemonPid?: number | null;
}): DesktopClientProcessMetricsDto[] {
  const pidRoleMap = new Map<number, DesktopClientProcessRole>();

  // 1. 先写入 BrowserView PID，若同 PID 同时承载主/原生/插件窗口则由更具体窗口角色覆盖
  if (Array.isArray(params.browserViewPids)) {
    for (const pid of params.browserViewPids) {
      if (typeof pid === 'number' && Number.isInteger(pid) && pid > 0) {
        pidRoleMap.set(pid, 'browser-view');
      }
    }
  }

  // 2. 按辅助窗口分类映射 BrowserWindow OS PID（原生任务管理器 > 插件窗口 > 主工作台）
  if (Array.isArray(params.windowMappings)) {
    for (const entry of params.windowMappings) {
      if (!entry || !Number.isInteger(entry.pid) || entry.pid <= 0) continue;
      if (entry.auxiliaryKind === 'native-panel') {
        pidRoleMap.set(entry.pid, 'renderer-task-manager');
      } else if (
        entry.auxiliaryKind === 'plugin-panel' ||
        entry.auxiliaryKind === 'plugin-overlay' ||
        entry.auxiliaryKind === 'plugin-popover'
      ) {
        if (pidRoleMap.get(entry.pid) !== 'renderer-task-manager') {
          pidRoleMap.set(entry.pid, 'renderer-plugin');
        }
      } else if (entry.auxiliaryKind === null) {
        const existing = pidRoleMap.get(entry.pid);
        if (existing !== 'renderer-task-manager' && existing !== 'renderer-plugin') {
          pidRoleMap.set(entry.pid, 'renderer-workbench');
        }
      }
    }
  }

  const sidecarPid =
    typeof params.sidecarDaemonPid === 'number' &&
    Number.isInteger(params.sidecarDaemonPid) &&
    params.sidecarDaemonPid > 0
      ? params.sidecarDaemonPid
      : null;

  const seenPids = new Set<number>();
  const processes: DesktopClientProcessMetricsDto[] = [];

  for (const metric of params.metrics) {
    if (!metric || !Number.isInteger(metric.pid) || metric.pid <= 0) continue;
    if (sidecarPid !== null && metric.pid === sidecarPid) continue;
    if (seenPids.has(metric.pid)) continue;
    seenPids.add(metric.pid);

    const rawWorkingSetKiB = metric.memory?.workingSetSize ?? 0;
    const rssBytes =
      typeof rawWorkingSetKiB === 'number' &&
      Number.isFinite(rawWorkingSetKiB) &&
      rawWorkingSetKiB > 0
        ? Math.round(rawWorkingSetKiB * 1024)
        : 0;

    const rawCpu = metric.cpu?.percentCPUUsage ?? 0;
    const cpuPercent =
      typeof rawCpu === 'number' && Number.isFinite(rawCpu) && rawCpu > 0
        ? roundTenths(rawCpu)
        : 0;

    const { role, label } = resolveMetricRoleAndLabel(metric, pidRoleMap);

    processes.push({
      pid: metric.pid,
      role,
      label,
      cpuPercent,
      rssBytes,
      sandboxed: Boolean(metric.sandboxed),
    });
  }

  return processes;
}

// ==============================
// 导出单点节流本机桌面端进程指标采集器
// ==============================

/**
 * `[Main]` 本机桌面端 Electron 与原生辅助进程单点节流只读采集器（`design/0101`）。
 */
export class LocalClientMetricsCollector {
  private readonly minIntervalMs: number;
  private readonly getAppMetrics: () => readonly AppMetricLike[];
  private readonly getWindowMappings: () => readonly WindowProcessMapping[];
  private readonly getBrowserViewPids?: () => readonly number[];
  private readonly getExternalHelpers?: () => readonly ExternalHelperDescriptor[];
  private readonly getSidecarDaemonPid?: () => number | null;
  private readonly platform: NodeJS.Platform;
  private readonly execPs: (pids: readonly number[]) => Promise<string>;
  private readonly now: () => number;

  private lastRawSample: {
    readonly sampledUnixMs: number;
    readonly sidecarDaemonPid: number | null;
    readonly rawMetrics: readonly AppMetricLike[];
    readonly helperEntries: readonly DesktopClientProcessMetricsDto[];
  } | null = null;
  private lastSampledAtMs = -Infinity;
  private inFlight: Promise<LocalClientMetricsResult> | null = null;

  constructor(options: LocalClientMetricsCollectorOptions = {}) {
    this.minIntervalMs = Math.max(
      MIN_CLIENT_METRICS_INTERVAL_MS,
      Math.floor(options.minIntervalMs ?? MIN_CLIENT_METRICS_INTERVAL_MS),
    );
    this.getAppMetrics = options.getAppMetrics ?? defaultGetAppMetrics;
    this.getWindowMappings = options.getWindowMappings ?? defaultGetWindowMappings;
    this.getBrowserViewPids = options.getBrowserViewPids;
    this.getExternalHelpers = options.getExternalHelpers;
    this.getSidecarDaemonPid = options.getSidecarDaemonPid;
    this.platform = options.platform ?? process.platform;
    this.execPs = options.execPs ?? defaultExecPs;
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * 采集本机桌面端全部进程指标（内置 `>= 800ms` 节流与并发请求合并，绝不高频重置 Chromium CPU 窗口）。
   */
  public async collect(): Promise<LocalClientMetricsResult> {
    const currentMs = this.now();
    if (this.lastRawSample && currentMs - this.lastSampledAtMs < this.minIntervalMs) {
      // 命中节流窗口时复用已采样的 rawMetrics 与 helperEntries（不重置 Chromium CPU 窗口），
      // 同时仅重算零开销的窗口角色映射，确保刚打开的任务管理器窗口首帧即准确标定角色（Carbon P2-3）。
      return this.materializeResult(this.lastRawSample);
    }
    if (this.inFlight) {
      return this.inFlight;
    }

    this.inFlight = this.sampleOnce()
      .then((raw) => {
        this.lastRawSample = raw;
        this.lastSampledAtMs = raw.sampledUnixMs;
        return this.materializeResult(raw);
      })
      .finally(() => {
        this.inFlight = null;
      });

    return this.inFlight;
  }

  private async sampleOnce(): Promise<{
    readonly sampledUnixMs: number;
    readonly sidecarDaemonPid: number | null;
    readonly rawMetrics: readonly AppMetricLike[];
    readonly helperEntries: readonly DesktopClientProcessMetricsDto[];
  }> {
    const sampledUnixMs = this.now();
    const sidecarDaemonPid = this.readSidecarPidSafely();
    const rawMetrics = this.readAppMetricsSafely();

    const seenPids = new Set<number>(
      rawMetrics
        .map((m) => m.pid)
        .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== sidecarDaemonPid),
    );
    const helpers = this.readExternalHelpersSafely(sidecarDaemonPid, seenPids);
    const helperEntries =
      helpers.length > 0 ? await this.collectExternalHelperEntries(helpers) : [];

    return {
      sampledUnixMs,
      sidecarDaemonPid,
      rawMetrics,
      helperEntries,
    };
  }

  private materializeResult(raw: {
    readonly sampledUnixMs: number;
    readonly sidecarDaemonPid: number | null;
    readonly rawMetrics: readonly AppMetricLike[];
    readonly helperEntries: readonly DesktopClientProcessMetricsDto[];
  }): LocalClientMetricsResult {
    const windowMappings = this.readWindowMappingsSafely();
    const browserViewPids = this.readBrowserViewPidsSafely();

    const processes = convertAppMetricsToDesktopProcesses({
      metrics: raw.rawMetrics,
      windowMappings,
      browserViewPids,
      sidecarDaemonPid: raw.sidecarDaemonPid,
    });
    const seenPids = new Set<number>(processes.map((p) => p.pid));
    for (const helper of raw.helperEntries) {
      if (!seenPids.has(helper.pid)) {
        seenPids.add(helper.pid);
        processes.push(helper);
      }
    }

    let totalCpu = 0;
    let totalRss = 0;
    for (const proc of processes) {
      totalCpu += proc.cpuPercent;
      totalRss += proc.rssBytes;
    }

    return {
      sampledUnixMs: raw.sampledUnixMs,
      processes,
      totalCpuPercent: roundTenths(totalCpu),
      totalRssBytes: totalRss,
    };
  }

  private async collectExternalHelperEntries(
    helpers: readonly ExternalHelperDescriptor[],
  ): Promise<DesktopClientProcessMetricsDto[]> {
    const isUnix = this.platform === 'darwin' || this.platform === 'linux';
    if (!isUnix) {
      return helpers.map((helper) => ({
        pid: helper.pid,
        role: helper.role,
        label: helper.label,
        cpuPercent: 0,
        rssBytes: 0,
        sandboxed: false,
      }));
    }

    try {
      const pids = helpers.map((h) => h.pid);
      const stdout = await this.execPs(pids);
      const parsed = parsePsOutput(stdout);
      const out: DesktopClientProcessMetricsDto[] = [];
      for (const helper of helpers) {
        const sample = parsed.get(helper.pid);
        if (!sample) {
          // 若 ps 正常执行完成但未返回该 PID，说明辅助子进程刚退出，跳过避免幽灵行
          continue;
        }
        out.push({
          pid: helper.pid,
          role: helper.role,
          label: helper.label,
          cpuPercent: sample.cpuPercent,
          rssBytes: sample.rssBytes,
          sandboxed: false,
        });
      }
      return out;
    } catch (err) {
      // Unix ps 在所有查询 PID 均已退出时以退出码 1 返回空输出：不构造幽灵 0% 行（Carbon P1-4）；
      // 仅在超时、权限受限或环境异常时做降级展示。
      const execErr = err as { readonly code?: unknown; readonly killed?: unknown } | null;
      if (execErr && execErr.code === 1 && !execErr.killed) {
        return [];
      }
      return helpers.map((helper) => ({
        pid: helper.pid,
        role: helper.role,
        label: helper.label,
        cpuPercent: 0,
        rssBytes: 0,
        sandboxed: false,
      }));
    }
  }

  private readSidecarPidSafely(): number | null {
    try {
      const pid = this.getSidecarDaemonPid?.() ?? null;
      return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
      return null;
    }
  }

  private readAppMetricsSafely(): readonly AppMetricLike[] {
    try {
      const list = this.getAppMetrics();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  private readWindowMappingsSafely(): readonly WindowProcessMapping[] {
    try {
      const list = this.getWindowMappings();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  private readBrowserViewPidsSafely(): readonly number[] {
    try {
      const list = this.getBrowserViewPids?.() ?? [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  private readExternalHelpersSafely(
    sidecarPid: number | null,
    seenPids: ReadonlySet<number>,
  ): ExternalHelperDescriptor[] {
    try {
      const raw = this.getExternalHelpers?.() ?? [];
      if (!Array.isArray(raw)) return [];
      const out: ExternalHelperDescriptor[] = [];
      const helperSeen = new Set<number>();
      for (const item of raw) {
        if (!item || !Number.isInteger(item.pid) || item.pid <= 0) continue;
        if (sidecarPid !== null && item.pid === sidecarPid) continue;
        if (seenPids.has(item.pid) || helperSeen.has(item.pid)) continue;
        helperSeen.add(item.pid);
        out.push(item);
      }
      return out;
    } catch {
      return [];
    }
  }
}

// ==============================
// 私有默认 Electron 采样与角色映射辅助
// ==============================

function roundTenths(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 10) / 10;
}

function defaultGetAppMetrics(): readonly AppMetricLike[] {
  if (typeof app?.getAppMetrics !== 'function') {
    return [];
  }
  return app.getAppMetrics() as readonly AppMetricLike[];
}

function defaultGetWindowMappings(): readonly WindowProcessMapping[] {
  if (typeof BrowserWindow?.getAllWindows !== 'function') {
    return [];
  }
  const mappings: WindowProcessMapping[] = [];
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win || win.isDestroyed()) continue;
    const wc = win.webContents;
    if (!wc || wc.isDestroyed() || typeof wc.getOSProcessId !== 'function') continue;
    const pid = wc.getOSProcessId();
    if (typeof pid === 'number' && Number.isInteger(pid) && pid > 0) {
      mappings.push({
        pid,
        auxiliaryKind: getAuxiliaryWindowKind(win),
      });
    }
  }
  return mappings;
}

function defaultExecPs(pids: readonly number[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'ps',
      ['-o', 'pid=,pcpu=,rss=', '-p', pids.join(',')],
      { timeout: HELPER_PS_TIMEOUT_MS, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err) {
          // 部分 PID 刚退出时 ps 仍会将存活 PID 的数据输出到 stdout 并返回 code=1（Carbon P1-4）
          if (typeof stdout === 'string' && stdout.trim().length > 0) {
            resolve(stdout);
            return;
          }
          reject(err);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

function resolveMetricRoleAndLabel(
  metric: AppMetricLike,
  pidRoleMap: ReadonlyMap<number, DesktopClientProcessRole>,
): { readonly role: DesktopClientProcessRole; readonly label: string } {
  const type = (metric.type ?? '').trim();
  const customName = (metric.serviceName || metric.name || '').trim();

  if (type === 'Browser') {
    return { role: 'main', label: 'VerdorDesktop' };
  }
  if (type === 'GPU') {
    return { role: 'gpu', label: customName || 'GPU' };
  }
  if (type === 'Tab') {
    const mapped = pidRoleMap.get(metric.pid);
    if (mapped === 'renderer-task-manager') {
      return { role: 'renderer-task-manager', label: 'Task Manager' };
    }
    if (mapped === 'renderer-plugin') {
      return { role: 'renderer-plugin', label: customName || 'Extension Window' };
    }
    if (mapped === 'browser-view') {
      return { role: 'browser-view', label: customName || 'Browser View' };
    }
    if (mapped === 'renderer-workbench') {
      return { role: 'renderer-workbench', label: 'Workbench' };
    }
    return { role: 'other', label: customName || 'Renderer' };
  }
  if (type === 'Utility') {
    return { role: 'utility', label: customName || 'Utility' };
  }
  return { role: 'other', label: customName || type || 'Process' };
}
