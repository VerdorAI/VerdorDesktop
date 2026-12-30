/**
 * `[Main]` 本机桌面端 Electron 进程树与原生辅助子进程只读资源采集器（`design/0101`）。
 *
 * @remarks
 * 本模块仅运行于 Electron `main` 主进程，用于在本机观测视角下将 `VerdorDesktop` 进程树
 * 与 `VerdorDaemon` 守护内核指标合并呈现：
 * - 单点节流共享缓存（最小采样间隔 `>= 800ms`），杜绝并发/高频调用 `app.getAppMetrics()` 反复重置
 *   Chromium 全局 CPU 测量窗口；
 * - 强制执行 Electron 内存（单位 KiB）× `1024` 字节换算（`Carbon P0-5`）；Windows 平台优先采用
 *   `min(workingSetSize, privateBytes)` 逼近私有物理工作集，消除多 Electron 进程重复累加共享 DLL 导致的内存虚高；
 * - 统一采用整机总算力归一化 CPU 口径（`0%–100%`）：Electron `percentCPUUsage` 已除以逻辑核数，
 *   Unix `ps -o pcpu=` 原生辅助进程同步除以逻辑核数，确保与 `VerdorDaemon` 汇总口径完全一致；
 * - 通过 `BrowserWindow.getAllWindows()` 的 `webContents.getOSProcessId()`、辅助窗口分类与
 *   `BrowserSurfaceManager` 原生视图 PID 精确区分 `renderer-workbench` / `renderer-task-manager` /
 *   `renderer-plugin` / `browser-view`；
 * - 轻量只读补采存活的原生辅助进程（`verdor-notch-helper` / `verdor-computer-helper`），并对
 *   `--ephemeral` 边车 `VerdorDaemon` PID 严格去重，防止与守护内核侧双计。
 *
 * @packageDocumentation
 */

import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';
import { app, BrowserWindow } from 'electron';
import type {
  DesktopClientProcessMetricsDto,
  DesktopClientProcessRole,
  LocalClientProcessSampleDto,
  MemoryMetricKind,
  SampleLocalClientProcessesResultDto,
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

/** 本机 Daemon 尚未实现 `SampleLocalClientProcesses` 时的静默退避窗口（毫秒）。 */
const NATIVE_SAMPLE_UNIMPL_COOLDOWN_MS = 30_000;

/** Linux `/proc/<pid>/stat` 直接差值采样的默认 USER_HZ。 */
const LINUX_DEFAULT_CLK_TCK = 100;

/** Linux `/proc/<pid>/stat` 默认内存页大小（字节）。 */
const LINUX_DEFAULT_PAGE_SIZE = 4096;

/** 兼容 Electron `ProcessMetric` 的最小可测试快照结构。 */
export interface AppMetricLike {
  readonly pid: number;
  readonly type: string;
  readonly name?: string;
  readonly serviceName?: string;
  readonly sandboxed?: boolean;
  /** Electron `ProcessMetric.creationTime`（毫秒时间戳），用于防 PID 复用与展示运行时长。 */
  readonly creationTime?: number;
  readonly cpu?: {
    readonly percentCPUUsage?: number;
  };
  readonly memory?: {
    /** Electron `ProcessMetric.memory.workingSetSize`，单位为 **KiB**（必须 `× 1024` 转 Bytes）。 */
    readonly workingSetSize?: number;
    /** Electron Windows 专属 `ProcessMetric.memory.privateBytes`（`PrivateUsage`，单位为 **KiB**）。 */
    readonly privateBytes?: number;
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
  /** 本机桌面端进程组是否已完成至少一轮有效 CPU 采样。 */
  readonly cpuSampleReady: boolean;
  /** 本机桌面端实际命中的内存统计口径。 */
  readonly memoryMetricKind: MemoryMetricKind;
  /** 是否存在部分桌面/辅助进程内存或指标不可读。 */
  readonly samplePartial: boolean;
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
  /**
   * 可选：委托本机 `VerdorDaemon` 通过 `NodeService.SampleLocalClientProcesses` 获取精确宿主机口径指标
   * （Windows `PrivateWorkingSetSize` / macOS `ri_phys_footprint` / Linux `/proc` 差值 CPU 与真实内存）。
   */
  readonly sampleNativeProcesses?: (
    pids: readonly number[],
  ) => Promise<SampleLocalClientProcessesResultDto | null>;
  /** 宿主平台标识（默认 `process.platform`）。 */
  readonly platform?: NodeJS.Platform;
  /** 宿主逻辑 CPU 核心数（用于将 Unix `ps -o pcpu=` 单核口径归一化为 0%–100% 整机口径，默认 `os.cpus().length`）。 */
  readonly logicalCpuCores?: number;
  /** 可选自定义 `ps` 执行器（默认 macOS/Linux 调用 `execFile('ps', ...)`）。 */
  readonly execPs?: (pids: readonly number[]) => Promise<string>;
  /** 可选自定义 Linux `/proc/<pid>/stat` 读取器（便于跨平台单测无真实 procfs 验证差值 CPU）。 */
  readonly readLinuxProcStat?: (pid: number) => Promise<string | null>;
  /** 可选确定性壁钟时间源（默认 `Date.now`）。 */
  readonly now?: () => number;
  /** 可选单调时钟源（用于节流与差值间隔，默认生产使用 `performance.now()` 防系统校时回拨冻结）。 */
  readonly monotonicNow?: () => number;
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
 * 将 Electron `ProcessMetric.memory`（KiB）换算为与宿主任务管理器口径一致的常驻物理内存字节数。
 *
 * @remarks
 * - Windows 平台：`workingSetSize` 包含跨多 Electron 进程共享的 Chromium 二进制与系统 DLL 映射页，
 *   多进程直接求和会导致共享页被重复计入 N 次；而物理私有工作集恒满足
 *   `PrivateWorkingSet <= min(WorkingSetSize, PrivateUsage)`，因此当 `privateBytes` 有效时优先取
 *   `min(workingSetSize, privateBytes) * 1024` 消除共享页虚增并防换出页虚报；
 * - 若 `workingSetSize === 0`（已完全换出或明确为零），严禁回退返回正值 `privateBytes` 造成物理常驻虚高；
 * - macOS / Linux 或缺少 `privateBytes` 时直接返回 `workingSetSize * 1024`。
 */
export function resolveDesktopProcessRssBytes(
  memory: AppMetricLike['memory'],
  platform: NodeJS.Platform = process.platform,
): number {
  return resolveDesktopProcessMemory(memory, platform).rssBytes;
}

function resolveDesktopProcessMemory(
  memory: AppMetricLike['memory'],
  platform: NodeJS.Platform = process.platform,
): {
  readonly rssBytes: number;
  readonly memoryAvailable: boolean;
  readonly memoryMetricKind: MemoryMetricKind;
} {
  const rawWorkingSetKiB = memory?.workingSetSize;
  const hasWorkingSet =
    typeof rawWorkingSetKiB === 'number' &&
    Number.isFinite(rawWorkingSetKiB) &&
    rawWorkingSetKiB >= 0;

  if (platform === 'win32') {
    const rawPrivateKiB = memory?.privateBytes;
    const hasPrivate =
      typeof rawPrivateKiB === 'number' &&
      Number.isFinite(rawPrivateKiB) &&
      rawPrivateKiB >= 0;

    if (hasWorkingSet && rawWorkingSetKiB === 0) {
      return {
        rssBytes: 0,
        memoryAvailable: true,
        memoryMetricKind: hasPrivate ? 'estimated' : 'rss',
      };
    }
    if (hasWorkingSet && hasPrivate) {
      return {
        rssBytes: Math.round(Math.min(rawWorkingSetKiB, rawPrivateKiB) * 1024),
        memoryAvailable: true,
        memoryMetricKind: 'estimated',
      };
    }
    if (hasWorkingSet) {
      return {
        rssBytes: Math.round(rawWorkingSetKiB * 1024),
        memoryAvailable: true,
        memoryMetricKind: 'rss',
      };
    }
    if (hasPrivate) {
      return {
        rssBytes: Math.round(rawPrivateKiB * 1024),
        memoryAvailable: true,
        memoryMetricKind: 'estimated',
      };
    }
    return { rssBytes: 0, memoryAvailable: false, memoryMetricKind: '' };
  }

  if (hasWorkingSet) {
    return {
      rssBytes: Math.round(rawWorkingSetKiB * 1024),
      memoryAvailable: true,
      memoryMetricKind: 'rss',
    };
  }
  return { rssBytes: 0, memoryAvailable: false, memoryMetricKind: '' };
}

/**
 * 将 `app.getAppMetrics()` 原始切片转换为标准 {@link DesktopClientProcessMetricsDto} 列表。
 *
 * @remarks
 * - 经 {@link resolveDesktopProcessRssBytes} 将 KiB 换算为字节（Windows 自动消除共享工作集重复累加）；
 * - 对 `sidecarDaemonPid` 执行精确跳过防双计；
 * - 按 `windowMappings` 与 `browserViewPids` 精细映射 `Tab` 进程角色。
 */
export function convertAppMetricsToDesktopProcesses(params: {
  readonly metrics: readonly AppMetricLike[];
  readonly windowMappings?: readonly WindowProcessMapping[];
  readonly browserViewPids?: readonly number[];
  readonly sidecarDaemonPid?: number | null;
  readonly platform?: NodeJS.Platform;
  readonly nativeSamplesByPid?: ReadonlyMap<number, LocalClientProcessSampleDto>;
  readonly previouslySeenElectronPids?: ReadonlySet<number>;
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

  const targetPlatform = params.platform ?? process.platform;
  const seenPids = new Set<number>();
  const processes: DesktopClientProcessMetricsDto[] = [];

  for (const metric of params.metrics) {
    if (!metric || !Number.isInteger(metric.pid) || metric.pid <= 0) continue;
    if (sidecarPid !== null && metric.pid === sidecarPid) continue;
    if (seenPids.has(metric.pid)) continue;
    seenPids.add(metric.pid);

    const native = params.nativeSamplesByPid?.get(metric.pid);
    const electronMem = resolveDesktopProcessMemory(metric.memory, targetPlatform);
    const rssBytes = native
      ? native.memoryAvailable
        ? native.memoryBytes
        : 0
      : electronMem.rssBytes;
    const memoryAvailable = native ? native.memoryAvailable : electronMem.memoryAvailable;
    const memoryMetricKind = native ? native.memoryMetricKind : electronMem.memoryMetricKind;

    const rawElectronCpu =
      typeof metric.cpu?.percentCPUUsage === 'number' &&
      Number.isFinite(metric.cpu.percentCPUUsage) &&
      metric.cpu.percentCPUUsage > 0
        ? Math.min(100, metric.cpu.percentCPUUsage)
        : 0;
    const electronReady =
      params.previouslySeenElectronPids === undefined ||
      params.previouslySeenElectronPids.has(metric.pid) ||
      rawElectronCpu > 0;

    let cpuPercent = 0;
    let cpuSampleReady = false;
    if (native && native.cpuSampleReady) {
      cpuPercent = Math.min(100, Math.max(0, native.cpuPercent));
      cpuSampleReady = true;
    } else if (electronReady) {
      cpuPercent = rawElectronCpu;
      cpuSampleReady = true;
    }

    const { role, label } = resolveMetricRoleAndLabel(metric, pidRoleMap);
    const creationTime =
      typeof metric.creationTime === 'number' &&
      Number.isFinite(metric.creationTime) &&
      metric.creationTime > 0
        ? Math.floor(metric.creationTime)
        : undefined;

    processes.push({
      pid: metric.pid,
      role,
      label,
      cpuPercent: roundTenths(cpuPercent),
      rssBytes,
      sandboxed: Boolean(metric.sandboxed),
      cpuSampleReady,
      memoryAvailable,
      ...(memoryMetricKind ? { memoryMetricKind } : {}),
      ...(creationTime !== undefined ? { creationTime } : {}),
      ...(native?.startTimeMarker ? { startTimeMarker: native.startTimeMarker } : {}),
    });
  }

  return processes;
}

interface RawSampleCache {
  readonly sampledUnixMs: number;
  readonly sidecarDaemonPid: number | null;
  readonly rawMetrics: readonly AppMetricLike[];
  readonly nativeSamplesByPid: ReadonlyMap<number, LocalClientProcessSampleDto>;
  readonly prevElectronPids: ReadonlySet<number>;
  readonly helperEntries: readonly {
    readonly dto: DesktopClientProcessMetricsDto;
    readonly rawCpu: number;
  }[];
}

interface LinuxHelperCpuBaseline {
  readonly startTicks: string;
  readonly cpuTicks: number;
  readonly sampledAtMs: number;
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
  private readonly sampleNativeProcesses?: (
    pids: readonly number[],
  ) => Promise<SampleLocalClientProcessesResultDto | null>;
  private readonly platform: NodeJS.Platform;
  private readonly logicalCpuCores: number;
  private readonly execPs: (pids: readonly number[]) => Promise<string>;
  private readonly hasCustomExecPs: boolean;
  private readonly readLinuxProcStat: (pid: number) => Promise<string | null>;
  private readonly now: () => number;
  private readonly throttleNow: () => number;

  private lastRawSample: RawSampleCache | null = null;
  private lastThrottleAtMs = -Infinity;
  private inFlight: Promise<LocalClientMetricsResult> | null = null;
  private seenElectronPids = new Set<number>();
  private nativeUnimplUntilMs = -Infinity;
  private linuxHelperBaselines = new Map<number, LinuxHelperCpuBaseline>();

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
    this.sampleNativeProcesses = options.sampleNativeProcesses;
    this.platform = options.platform ?? process.platform;
    this.logicalCpuCores =
      typeof options.logicalCpuCores === 'number' &&
      Number.isFinite(options.logicalCpuCores) &&
      options.logicalCpuCores > 0
        ? Math.floor(options.logicalCpuCores)
        : Math.max(1, cpus().length || 1);
    this.hasCustomExecPs = typeof options.execPs === 'function';
    this.execPs = options.execPs ?? defaultExecPs;
    this.readLinuxProcStat = options.readLinuxProcStat ?? defaultReadLinuxProcStat;
    this.now = options.now ?? (() => Date.now());
    // 生产默认使用 performance.now() 单调时钟防系统壁钟回拨冻结节流器；单测注入 now 时自动跟随确定性时钟。
    this.throttleNow =
      options.monotonicNow ?? (options.now ? options.now : () => performance.now());
  }

  /**
   * 采集本机桌面端全部进程指标（内置 `>= 800ms` 单调时钟节流与并发请求合并，绝不高频重置 Chromium CPU 窗口）。
   */
  public async collect(): Promise<LocalClientMetricsResult> {
    const currentMonoMs = this.throttleNow();
    if (this.lastRawSample && currentMonoMs - this.lastThrottleAtMs < this.minIntervalMs) {
      // 命中节流窗口时复用已采样的 rawMetrics 与 helperEntries（不重置 Chromium CPU 窗口），
      // 同时仅重算零开销的窗口角色映射，确保刚打开的任务管理器窗口首帧即准确标定角色（Carbon P2-3）。
      return this.materializeResult(this.lastRawSample);
    }
    if (this.inFlight) {
      return this.inFlight;
    }

    this.inFlight = this.sampleOnce(currentMonoMs)
      .then((raw) => {
        this.lastRawSample = raw;
        this.lastThrottleAtMs = currentMonoMs;
        return this.materializeResult(raw);
      })
      .finally(() => {
        this.inFlight = null;
      });

    return this.inFlight;
  }

  private async sampleOnce(monoMs: number): Promise<RawSampleCache> {
    const sampledUnixMs = this.now();
    const sidecarDaemonPid = this.readSidecarPidSafely();
    const prevElectronPids = new Set<number>(this.seenElectronPids);
    const rawMetrics = this.readAppMetricsSafely();

    const electronPids = new Set<number>();
    for (const m of rawMetrics) {
      if (Number.isInteger(m.pid) && m.pid > 0 && m.pid !== sidecarDaemonPid) {
        electronPids.add(m.pid);
      }
    }
    this.seenElectronPids = electronPids;

    const helpers = this.readExternalHelpersSafely(sidecarDaemonPid, electronPids);
    const allCandidatePids = [...electronPids, ...helpers.map((h) => h.pid)];
    const nativeSamplesByPid = await this.queryNativeSamplesSafely(allCandidatePids, monoMs);

    const helperEntries =
      helpers.length > 0
        ? await this.collectExternalHelperEntries(helpers, nativeSamplesByPid, monoMs)
        : [];

    return {
      sampledUnixMs,
      sidecarDaemonPid,
      rawMetrics,
      nativeSamplesByPid,
      prevElectronPids,
      helperEntries,
    };
  }

  private materializeResult(raw: RawSampleCache): LocalClientMetricsResult {
    const windowMappings = this.readWindowMappingsSafely();
    const browserViewPids = this.readBrowserViewPidsSafely();

    const processes = convertAppMetricsToDesktopProcesses({
      metrics: raw.rawMetrics,
      windowMappings,
      browserViewPids,
      sidecarDaemonPid: raw.sidecarDaemonPid,
      platform: this.platform,
      nativeSamplesByPid: raw.nativeSamplesByPid,
      previouslySeenElectronPids: raw.prevElectronPids,
    });

    // 全精度累加原始未四舍五入的 CPU 百分比，仅在最终汇总边界取一位小数，消除 N×±0.05% 累计误差。
    const rawCpuByPid = new Map<number, number>();
    for (const m of raw.rawMetrics) {
      if (!m || !Number.isInteger(m.pid) || m.pid <= 0) continue;
      const native = raw.nativeSamplesByPid.get(m.pid);
      if (native && native.cpuSampleReady) {
        rawCpuByPid.set(m.pid, Math.min(100, Math.max(0, native.cpuPercent)));
      } else {
        const val = m.cpu?.percentCPUUsage ?? 0;
        rawCpuByPid.set(
          m.pid,
          typeof val === 'number' && Number.isFinite(val) && val > 0 ? Math.min(100, val) : 0,
        );
      }
    }

    const seenPids = new Set<number>(processes.map((p) => p.pid));
    for (const helper of raw.helperEntries) {
      if (!seenPids.has(helper.dto.pid)) {
        seenPids.add(helper.dto.pid);
        processes.push(helper.dto);
        rawCpuByPid.set(helper.dto.pid, helper.rawCpu);
      }
    }

    let totalRawCpu = 0;
    let totalRss = 0;
    let anyCpuReady = processes.length === 0;
    let samplePartial = false;
    let memoryMetricKind: MemoryMetricKind = '';

    for (const proc of processes) {
      if (proc.cpuSampleReady !== false) {
        anyCpuReady = true;
        totalRawCpu += rawCpuByPid.get(proc.pid) ?? proc.cpuPercent;
      }
      if (proc.memoryAvailable === false) {
        samplePartial = true;
      } else {
        totalRss += proc.rssBytes;
      }
      if (!memoryMetricKind && proc.memoryMetricKind) {
        memoryMetricKind = proc.memoryMetricKind;
      }
    }

    return {
      sampledUnixMs: raw.sampledUnixMs,
      processes,
      totalCpuPercent: anyCpuReady ? roundTenths(Math.min(100, totalRawCpu)) : 0,
      totalRssBytes: totalRss,
      cpuSampleReady: anyCpuReady,
      memoryMetricKind,
      samplePartial,
    };
  }

  private async queryNativeSamplesSafely(
    pids: readonly number[],
    monoMs: number,
  ): Promise<Map<number, LocalClientProcessSampleDto>> {
    const out = new Map<number, LocalClientProcessSampleDto>();
    if (!this.sampleNativeProcesses || pids.length === 0 || monoMs < this.nativeUnimplUntilMs) {
      return out;
    }
    try {
      const res = await this.sampleNativeProcesses(pids);
      if (res && Array.isArray(res.samples)) {
        for (const item of res.samples) {
          if (item && Number.isInteger(item.pid) && item.pid > 0) {
            out.set(item.pid, item);
          }
        }
      }
    } catch (err) {
      const code = (err as { grpcCode?: unknown; code?: unknown } | null)?.grpcCode ??
        (err as { code?: unknown } | null)?.code;
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if (
        code === 12 ||
        code === 'UNIMPLEMENTED' ||
        /\bunimplemented\b|\[gRPC\s+(?:UNIMPLEMENTED|12)\]/i.test(msg)
      ) {
        this.nativeUnimplUntilMs = monoMs + NATIVE_SAMPLE_UNIMPL_COOLDOWN_MS;
      }
    }
    return out;
  }

  private async collectExternalHelperEntries(
    helpers: readonly ExternalHelperDescriptor[],
    nativeByPid: ReadonlyMap<number, LocalClientProcessSampleDto>,
    monoMs: number,
  ): Promise<Array<{ readonly dto: DesktopClientProcessMetricsDto; readonly rawCpu: number }>> {
    const out: Array<{ readonly dto: DesktopClientProcessMetricsDto; readonly rawCpu: number }> = [];
    const fallbackHelpers: ExternalHelperDescriptor[] = [];

    for (const helper of helpers) {
      const native = nativeByPid.get(helper.pid);
      if (native) {
        const rawCpu = native.cpuSampleReady ? Math.min(100, Math.max(0, native.cpuPercent)) : 0;
        out.push({
          rawCpu,
          dto: {
            pid: helper.pid,
            role: helper.role,
            label: helper.label,
            cpuPercent: roundTenths(rawCpu),
            rssBytes: native.memoryAvailable ? native.memoryBytes : 0,
            sandboxed: false,
            cpuSampleReady: native.cpuSampleReady,
            memoryAvailable: native.memoryAvailable,
            ...(native.memoryMetricKind ? { memoryMetricKind: native.memoryMetricKind } : {}),
            ...(native.startTimeMarker ? { startTimeMarker: native.startTimeMarker } : {}),
          },
        });
      } else {
        fallbackHelpers.push(helper);
      }
    }

    if (fallbackHelpers.length === 0) {
      return out;
    }

    // Windows 无法直调本地 Daemon 时诚实标注指标不可用（UI 显示 —，绝不伪造 0.0% / 0 B）。
    if (this.platform === 'win32') {
      for (const helper of fallbackHelpers) {
        out.push({
          rawCpu: 0,
          dto: {
            pid: helper.pid,
            role: helper.role,
            label: helper.label,
            cpuPercent: 0,
            rssBytes: 0,
            sandboxed: false,
            cpuSampleReady: false,
            memoryAvailable: false,
          },
        });
      }
      return out;
    }

    // Linux 生产路径直接读 /proc/<pid>/stat 计算相邻帧差值 CPU，避免 ps -o pcpu= 生命周期累计均值失真。
    if (this.platform === 'linux' && !this.hasCustomExecPs) {
      const procResults = await this.collectLinuxHelpersViaProc(fallbackHelpers, monoMs);
      if (procResults !== null) {
        out.push(...procResults);
        return out;
      }
    }

    const isUnix = this.platform === 'darwin' || this.platform === 'linux';
    if (!isUnix) {
      for (const helper of fallbackHelpers) {
        out.push({
          rawCpu: 0,
          dto: {
            pid: helper.pid,
            role: helper.role,
            label: helper.label,
            cpuPercent: 0,
            rssBytes: 0,
            sandboxed: false,
            cpuSampleReady: false,
            memoryAvailable: false,
          },
        });
      }
      return out;
    }

    try {
      const pids = fallbackHelpers.map((h) => h.pid);
      const stdout = await this.execPs(pids);
      const parsed = parsePsOutput(stdout);
      for (const helper of fallbackHelpers) {
        const sample = parsed.get(helper.pid);
        if (!sample) {
          // 若 ps 正常执行完成但未返回该 PID，说明辅助子进程刚退出，跳过避免幽灵行
          continue;
        }
        // Unix `ps -o pcpu=` 为单核 100% 口径，按逻辑核心数归一化至 0%–100% 整机口径，与 Electron/Daemon 对齐。
        const rawCpu = Math.min(100, sample.cpuPercent / this.logicalCpuCores);
        out.push({
          rawCpu,
          dto: {
            pid: helper.pid,
            role: helper.role,
            label: helper.label,
            cpuPercent: roundTenths(rawCpu),
            rssBytes: sample.rssBytes,
            sandboxed: false,
            cpuSampleReady: true,
            memoryAvailable: true,
            memoryMetricKind: 'rss',
          },
        });
      }
      return out;
    } catch (err) {
      // Unix ps 在所有查询 PID 均已退出时以退出码 1 返回空输出：不构造幽灵 0% 行（Carbon P1-4）；
      // 仅在超时、权限受限或环境异常时做降级展示（并诚实标明指标不可用）。
      const execErr = err as { readonly code?: unknown; readonly killed?: unknown } | null;
      if (execErr && execErr.code === 1 && !execErr.killed) {
        return out;
      }
      for (const helper of fallbackHelpers) {
        out.push({
          rawCpu: 0,
          dto: {
            pid: helper.pid,
            role: helper.role,
            label: helper.label,
            cpuPercent: 0,
            rssBytes: 0,
            sandboxed: false,
            cpuSampleReady: false,
            memoryAvailable: false,
          },
        });
      }
      return out;
    }
  }

  private async collectLinuxHelpersViaProc(
    helpers: readonly ExternalHelperDescriptor[],
    monoMs: number,
  ): Promise<Array<{ readonly dto: DesktopClientProcessMetricsDto; readonly rawCpu: number }> | null> {
    const out: Array<{ readonly dto: DesktopClientProcessMetricsDto; readonly rawCpu: number }> = [];
    const livePids = new Set<number>();
    let anyRead = false;

    for (const helper of helpers) {
      const raw = await this.readLinuxProcStat(helper.pid);
      if (raw === null) continue;
      anyRead = true;
      const parsed = parseLinuxProcStatLine(raw);
      if (!parsed || parsed.dead) continue;
      livePids.add(helper.pid);

      const prev = this.linuxHelperBaselines.get(helper.pid);
      let rawCpu = 0;
      let cpuReady = false;
      if (prev && prev.startTicks === parsed.startTicks) {
        const dtSec = (monoMs - prev.sampledAtMs) / 1000;
        const deltaTicks = parsed.cpuTicks - prev.cpuTicks;
        if (dtSec >= 0.2 && deltaTicks >= 0) {
          rawCpu = Math.min(
            100,
            (deltaTicks / (LINUX_DEFAULT_CLK_TCK * dtSec * this.logicalCpuCores)) * 100,
          );
          cpuReady = true;
        }
      }
      this.linuxHelperBaselines.set(helper.pid, {
        startTicks: parsed.startTicks,
        cpuTicks: parsed.cpuTicks,
        sampledAtMs: monoMs,
      });

      out.push({
        rawCpu,
        dto: {
          pid: helper.pid,
          role: helper.role,
          label: helper.label,
          cpuPercent: roundTenths(rawCpu),
          rssBytes: parsed.rssBytes,
          sandboxed: false,
          cpuSampleReady: cpuReady,
          memoryAvailable: true,
          memoryMetricKind: 'rss',
          startTimeMarker: parsed.startTicks,
        },
      });
    }

    for (const pid of this.linuxHelperBaselines.keys()) {
      if (!livePids.has(pid)) {
        this.linuxHelperBaselines.delete(pid);
      }
    }
    return anyRead ? out : null;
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
      {
        timeout: HELPER_PS_TIMEOUT_MS,
        maxBuffer: 64 * 1024,
        env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
      },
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

async function defaultReadLinuxProcStat(pid: number): Promise<string | null> {
  try {
    return await readFile(`/proc/${pid}/stat`, 'utf8');
  } catch {
    return null;
  }
}

function parseLinuxProcStatLine(raw: string): {
  readonly dead: boolean;
  readonly cpuTicks: number;
  readonly startTicks: string;
  readonly rssBytes: number;
} | null {
  const rparen = raw.lastIndexOf(')');
  if (rparen < 0 || rparen + 1 >= raw.length) return null;
  const fields = raw.slice(rparen + 1).trim().split(/\s+/);
  if (fields.length < 22 || !fields[0]) return null;
  const state = fields[0][0];
  const utime = Number.parseInt(fields[11]!, 10);
  const stime = Number.parseInt(fields[12]!, 10);
  const numThreads = Number.parseInt(fields[17]!, 10);
  const startTicks = fields[19]!;
  const rssPages = Number.parseInt(fields[21]!, 10);
  if (!Number.isFinite(utime) || !Number.isFinite(stime) || !Number.isFinite(rssPages)) {
    return null;
  }
  const dead = state === 'X' || state === 'x' || (state === 'Z' && numThreads <= 1);
  return {
    dead,
    cpuTicks: Math.max(0, utime) + Math.max(0, stime),
    startTicks,
    rssBytes: rssPages > 0 ? rssPages * LINUX_DEFAULT_PAGE_SIZE : 0,
  };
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
