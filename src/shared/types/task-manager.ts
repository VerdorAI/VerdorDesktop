/**
 * `[Shared]` Verdor 内部原生任务管理器（只读实时观测、同源独立窗口与协程/智能体映射）共享契约与协议归一化器。
 *
 * @remarks
 * 本模块严守 `shared` 层零 Node / Electron / DOM / React 依赖红线，由 `main`、`preload` 与 `renderer`
 * （含同源纯静态 `VerdorWeb`）共同复用。对应设计见 `design/0101` 与 `plan/0105`。
 *
 * 物理只读硬红线：本模块全部接口均严禁声明任何终止进程、关闭协程、强停智能体或禁停任务管理器的方法。
 *
 * @packageDocumentation
 */

import type { DeviceColorId, RemoteTransportKind } from './connection';

// ==============================
// 导出常量与枚举键类型
// ==============================

/** 原生任务管理器复用 `design/0091` `placement-store` 的稳定持久化几何键。 */
export const NATIVE_TASK_MANAGER_PLACEMENT_KEY = 'native::task-manager';

/** 原生独立 `panel` 视图标识（当前固定唯一支持 `'task-manager'`）。 */
export type NativePanelViewId = 'task-manager';

/** 同源 `PluginWindowManager` 窗口归属分类：开放插件窗口（`'plugin'`）与核心原生窗口（`'native'`）。 */
export type AuxiliaryPanelWindowKind = 'plugin' | 'native';

/** 原生任务管理器默认推荐采样周期（毫秒）。 */
export const DEFAULT_TASK_MANAGER_INTERVAL_MS = 2000;

/** 允许用户切换的只读采样节拍档位（毫秒）。 */
export const TASK_MANAGER_INTERVAL_OPTIONS = [1000, 2000, 5000] as const;

/** Go 内核协程六大运行域分类键（对应 `GoroutineCategory` 枚举）。 */
export type GoroutineCategoryKey =
  | 'session_actors'
  | 'harness_io'
  | 'background_tasks'
  | 'plugin_and_mcp'
  | 'watchers_schedulers'
  | 'transport_runtime';

/** 固定展示顺序的六大协程运行域键列表。 */
export const GOROUTINE_CATEGORY_ORDER: readonly GoroutineCategoryKey[] = [
  'session_actors',
  'harness_io',
  'background_tasks',
  'plugin_and_mcp',
  'watchers_schedulers',
  'transport_runtime',
];

/** 智能体运行时拓扑类型（复用池 `1→N` / 独占 `1↔1` / 内生协程 `0` 进程）。 */
export type HarnessTopologyKindKey = 'pooled' | 'dedicated' | 'in_process';

/** 池化或独占智能体连接生命周期阶段。 */
export type HarnessRuntimeLifecycleKey = 'active' | 'idle' | 'draining';

/** 守护服务受管进程分类。 */
export type ManagedProcessCategoryKey =
  | 'daemon'
  | 'harness'
  | 'background_pty'
  | 'plugin'
  | 'external_mcp'
  | 'other';

/** 本机桌面端 Electron 进程与原生辅助程序细分角色。 */
export type DesktopClientProcessRole =
  | 'main'
  | 'gpu'
  | 'renderer-workbench'
  | 'renderer-task-manager'
  | 'renderer-plugin'
  | 'browser-view'
  | 'utility'
  | 'helper-notch'
  | 'helper-computer'
  | 'other';

/** 进程内存统计口径标识（与宿主机任务管理器 / 活动监视器对齐）。 */
export type MemoryMetricKind =
  | 'private_working_set'
  | 'phys_footprint'
  | 'rss'
  | 'estimated'
  | '';

// ==============================
// 导出守护服务只读运行时观测 DTO
// ==============================

/** 宿主机与幽篁守护服务总体资源摘要。 */
export interface HostResourceSummaryDto {
  readonly os: string;
  readonly arch: string;
  readonly logicalCpuCores: number;
  readonly totalMemoryBytes: number;
  readonly verdorTotalCpuPercent: number;
  readonly verdorTotalRssBytes: number;
  /** 首帧尚未形成相邻两次 CPU 差值基线时为 `false`，UI 应显示 `—` 而非伪造 `0%`。 */
  readonly cpuSampleReady: boolean;
  /** 容器或 cgroup 内存硬上限字节数（无限制或非容器环境时为 `0`）。 */
  readonly memoryLimitBytes: number;
  /** 宿主当前采用的内存口径（Windows 专用工作集 / macOS 物理内存占用 / Linux RSS）。 */
  readonly memoryMetricKind: MemoryMetricKind;
  /** 为 `true` 时表示本帧部分进程树遍历、权限读取或探针预算触发了降级截断。 */
  readonly samplePartial: boolean;
}

/** 单个运行域的协程计数条目。 */
export interface GoroutineCategoryCountDto {
  readonly category: GoroutineCategoryKey;
  readonly count: number;
}

/** `VerdorDaemon` Go 内核协程、堆内存、GC、FD 与活跃对话统计。 */
export interface DaemonRuntimeMetricsDto {
  readonly pid: number;
  readonly daemonVersion: string;
  readonly daemonEpoch: string;
  readonly startedUnixMs: number;
  readonly uptimeSec: number;
  readonly goroutinesTotal: number;
  readonly goroutineBreakdown: readonly GoroutineCategoryCountDto[];
  readonly goMaxProcs: number;
  readonly heapAllocBytes: number;
  readonly heapInuseBytes: number;
  readonly heapSysBytes: number;
  readonly stackInuseBytes: number;
  readonly numGc: number;
  readonly lastGcPauseNs: number;
  readonly rssBytes: number;
  readonly cpuPercent: number;
  /** `-1` 表示受限环境无法读取。 */
  readonly openFds: number;
  /** 内存活跃 `SessionActor` 总数（含派生子会话）。 */
  readonly activeSessionActors: number;
  /** 未归档顶层休眠对话数（已钳位 `>= 0` 防无符号下溢）。 */
  readonly dormantSessionCount: number;
  readonly activeTurnCount: number;
  readonly runningBackgroundTasks: number;
  readonly watchStreamCount: number;
}

/** 绑定至某个智能体运行时实例的单条对话摘要。 */
export interface HarnessSessionBindingDto {
  /** 平台无存储槽临时辅助任务时为空字符串。 */
  readonly sessionId: string;
  readonly title: string;
  readonly projectLabel: string;
  readonly modelId: string;
  readonly turnState: 'running' | 'waiting_approval' | 'idle' | 'error';
  readonly isSubSession: boolean;
  readonly parentSessionId: string;
  readonly lastActiveUnixMs: number;
  /** 为 `true` 时标识 `design/0092` 平台无持久对话辅助任务，前端隐藏主窗口跳转按钮。 */
  readonly isEphemeralPlatformTask: boolean;
}

/** 单个存活智能体运行时实例（复用池连接、独占进程或内核内置引擎）。 */
export interface HarnessRuntimeInstanceDto {
  readonly instanceId: string;
  readonly harnessKind: string;
  readonly providerId: string;
  readonly displayName: string;
  readonly accountLabel: string;
  readonly topology: HarnessTopologyKindKey;
  readonly lifecycle: HarnessRuntimeLifecycleKey;
  /** 内核内置引擎（如 Bamboo）无独立子进程，恒为 `0`。 */
  readonly pid: number;
  readonly pgid: number;
  readonly descendantProcessCount: number;
  readonly cpuPercent: number;
  readonly rssBytes: number;
  readonly openFds: number;
  readonly softMaxFds: number;
  readonly bucketScopeLabel: string;
  readonly startedUnixMs: number;
  readonly idleSinceUnixMs: number;
  readonly cumulativeSessions: number;
  readonly sessions: readonly HarnessSessionBindingDto[];
  /** 为 `true` 时标识 `design/0092` `Purpose="ephemeral"` 平台高阶能力专桶。 */
  readonly isEphemeralPlatformPool: boolean;
  /** 本实例是否已完成相邻两次 CPU 采样差值基线（新拉起或刚复用 PID 首帧为 `false`）。 */
  readonly cpuSampleReady: boolean;
  /** 操作系统内存或进程指标不可读时为 `true`，UI 应显示 `—` 而非假 `0 B`。 */
  readonly metricsUnavailable: boolean;
}

/** 守护内核及其受管/非 Supervisor 子进程树中的单行进程指标。 */
export interface ManagedProcessMetricsDto {
  readonly pid: number;
  readonly pgid: number;
  readonly ppid: number;
  readonly category: ManagedProcessCategoryKey;
  readonly label: string;
  readonly providerId: string;
  readonly relatedInstanceId: string;
  readonly sessionIds: readonly string[];
  readonly cpuPercent: number;
  readonly rssBytes: number;
  readonly openFds: number;
  readonly threadCount: number;
  readonly descendantProcessCount: number;
  readonly startedUnixMs: number;
  readonly stateLabel: string;
  /** 本进程是否已完成相邻两次 CPU 采样差值基线。 */
  readonly cpuSampleReady: boolean;
  /** 平台级进程启动代际标识，用于前端历史折线与抽屉防 PID 复用串台。 */
  readonly startTimeMarker: string;
  /** 操作系统内存或进程指标不可读时为 `true`，UI 应显示 `—` 而非假 `0 B`。 */
  readonly metricsUnavailable: boolean;
}

/** 归一化后的守护服务只读运行时观测快照（跨 `grpc-js` 与 Connect `protojson` 同构）。 */
export interface RuntimeMonitorSnapshotDto {
  readonly sampledUnixMs: number;
  readonly intervalMs: number;
  readonly host: HostResourceSummaryDto;
  readonly daemon: DaemonRuntimeMetricsDto;
  readonly harnesses: readonly HarnessRuntimeInstanceDto[];
  readonly processes: readonly ManagedProcessMetricsDto[];
  readonly pooledSavedProcessCount: number;
  readonly truncated: boolean;
  /** 智能体实例列表是否发生超上限截断。 */
  readonly harnessesTruncated: boolean;
  /** 受管进程列表是否发生超上限截断。 */
  readonly processesTruncated: boolean;
  /** 截断前真实存活的外部智能体进程总数（不含 `in_process` 内置引擎）。 */
  readonly totalExternalHarnessCount: number;
}

/** 本机 Daemon 侧 `SampleLocalClientProcesses` 返回的单进程原生指标样本。 */
export interface LocalClientProcessSampleDto {
  readonly pid: number;
  readonly cpuPercent: number;
  readonly cpuSampleReady: boolean;
  readonly memoryBytes: number;
  readonly memoryAvailable: boolean;
  readonly memoryMetricKind: MemoryMetricKind;
  readonly startTimeMarker: string;
}

/** 本机 Daemon 侧 `SampleLocalClientProcesses` 归一化响应。 */
export interface SampleLocalClientProcessesResultDto {
  readonly sampledUnixMs: number;
  readonly logicalCpuCores: number;
  readonly samples: readonly LocalClientProcessSampleDto[];
}

// ==============================
// 导出桌面端进程合并与双运行时数据源契约
// ==============================

/** 本机桌面端 Electron 与原生辅助进程单行指标。 */
export interface DesktopClientProcessMetricsDto {
  readonly pid: number;
  readonly role: DesktopClientProcessRole;
  readonly label: string;
  readonly cpuPercent: number;
  /** 字节数（优先使用本机 Daemon 原生精准口径：Windows PrivateWS / macOS phys_footprint / Linux RSS；回退 Electron 换算）。 */
  readonly rssBytes: number;
  readonly sandboxed: boolean;
  /** 本进程 CPU 差值是否已就绪（缺省视为 `true`，显式 `false` 时 UI 显示 `—`）。 */
  readonly cpuSampleReady?: boolean;
  /** 本进程内存指标是否成功读取（缺省视为 `true`，显式 `false` 时 UI 显示 `—`）。 */
  readonly memoryAvailable?: boolean;
  /** 本进程实际命中的内存统计口径。 */
  readonly memoryMetricKind?: MemoryMetricKind;
  /** Electron `ProcessMetric.creationTime`（毫秒时间戳），用于防 PID 复用与展示启动时长。 */
  readonly creationTime?: number;
  /** 本机 Daemon 原生采样返回的进程启动代际标记。 */
  readonly startTimeMarker?: string;
}

/** 合并后的完整观测帧：观测本机时含 Electron 进程组，切远端或纯 Web 时桌面端列表为空。 */
export interface CombinedRuntimeSnapshotDto {
  readonly nodeId: string;
  readonly isLocalNode: boolean;
  readonly sampledUnixMs: number;
  readonly daemon: RuntimeMonitorSnapshotDto | null;
  readonly desktopProcesses: readonly DesktopClientProcessMetricsDto[];
  readonly desktopTotalCpuPercent: number;
  readonly desktopTotalRssBytes: number;
  readonly combinedCpuPercent: number;
  readonly combinedRssBytes: number;
  /** 合并后总 CPU 百分比是否已具备完整有效基线（避免首帧暖机伪造 0%）。 */
  readonly combinedCpuReady?: boolean;
  /** 本机桌面端进程组 CPU 采样是否已就绪。 */
  readonly desktopCpuReady?: boolean;
  /** 本机桌面端实际命中的内存统计口径。 */
  readonly desktopMemoryMetricKind?: MemoryMetricKind;
  /** 为 `true` 时表示守护服务或本机采集存在部分不可读/截断降级。 */
  readonly samplePartial?: boolean;
  /** 为 `true` 时表示目标守护服务为旧版，尚未实现 `WatchRuntimeMonitor`。 */
  readonly daemonUnimplemented?: boolean;
  /** 守护服务侧采集降级时的脱敏摘要消息。 */
  readonly daemonErrorMessage?: string;
}

/** 任务管理器顶栏设备切换器可观测设备摘要。 */
export interface ObservableDeviceSummaryDto {
  readonly nodeId: string;
  readonly daemonId: string;
  readonly alias: string;
  readonly colorToken?: DeviceColorId;
  readonly isLocal: boolean;
  readonly status: 'connected' | 'connecting' | 'reconnecting' | 'disconnected' | 'error';
  readonly transportKind?: RemoteTransportKind | 'local';
  readonly hostname?: string;
}

/** 任务管理器实时观测流状态通知。 */
export interface TaskManagerStreamStatusDto {
  readonly state:
    | 'connecting'
    | 'streaming'
    | 'paused'
    | 'disconnected'
    | 'unimplemented'
    | 'error';
  readonly nodeId: string;
  readonly message?: string;
}

/**
 * 同源 Preload 仅向 `'native-panel'` 窗口放行的只读任务管理器 API。
 *
 * @remarks
 * 主进程 `task-manager.ipc.ts` 逐调用核验发送方 `getAuxiliaryWindowKind(win) === 'native-panel'`，
 * 第三方插件窗口调用一律拒绝 `PERMISSION_DENIED`；且接口物理层面零写操作。
 */
export interface TaskManagerPreloadApi {
  readonly listObservableDevices: () => Promise<readonly ObservableDeviceSummaryDto[]>;
  readonly switchTargetNode: (nodeId: string) => Promise<void>;
  readonly getSnapshot: (
    nodeId: string,
    opts?: { readonly includeChildProcesses?: boolean },
  ) => Promise<CombinedRuntimeSnapshotDto>;
  readonly subscribe: (
    params: { readonly nodeId: string; readonly intervalMs: number },
    onSnapshot: (snapshot: CombinedRuntimeSnapshotDto) => void,
    onStatus: (status: TaskManagerStreamStatusDto) => void,
  ) => () => void;
  readonly focusSessionInMainWindow: (nodeId: string, sessionId: string) => Promise<boolean>;
}

/**
 * `<TaskManagerView />` 依赖注入数据源契约。
 *
 * @remarks
 * Electron 独立窗口绑定 `window.verdorPluginWindow.taskManager`，纯静态 `VerdorWeb` 同源浮动面板绑定
 * `getVerdorClient().forNode(nodeId)`；借此确保 `<TaskManagerView />` 绝不静态导入 `@/stores/*`，
 * 保护 `plugin-window.html` 轻壳 chunk 不被拖入主工作台重依赖。
 */
export interface TaskManagerDataSource {
  readonly runtime: 'electron-window' | 'web-floating';
  readonly listObservableDevices: () => Promise<readonly ObservableDeviceSummaryDto[]>;
  readonly getSnapshot: (nodeId: string) => Promise<CombinedRuntimeSnapshotDto>;
  readonly subscribe: (
    nodeId: string,
    intervalMs: number,
    onSnapshot: (snapshot: CombinedRuntimeSnapshotDto) => void,
    onStatus: (status: TaskManagerStreamStatusDto) => void,
  ) => () => void;
  readonly focusSession: (nodeId: string, sessionId: string) => Promise<boolean>;
}

// ==============================
// 导出跨传输（grpc-js / Connect protojson）快照归一化纯函数
// ==============================

/**
 * 将 `@grpc/proto-loader` 或 Connect-Web `protojson`（`EmitUnpopulated: false`）返回的原始快照对象
 * 归一化为完整、零缺省字段的 {@link RuntimeMonitorSnapshotDto}。
 *
 * @remarks
 * - 同时兼容 `camelCase` 与 `snake_case` 字段名；
 * - 将 `uint64`/`int64` 字符串安全还原为有限非负 `number`；
 * - 自动补齐 `EmitUnpopulated: false` 省略的 `0`、`false`、`[]` 与完整六大协程分类槽位。
 */
export function normalizeRuntimeMonitorSnapshot(raw: unknown): RuntimeMonitorSnapshotDto {
  const root = asRecord(raw);
  const sampledUnixMs = toNonNegInt(pick(root, 'sampledUnixMs', 'sampled_unix_ms'));
  const intervalMs = toNonNegInt(pick(root, 'intervalMs', 'interval_ms')) || DEFAULT_TASK_MANAGER_INTERVAL_MS;

  const hostRec = asRecord(pick(root, 'host'));
  const hostMemoryMetricKind = normalizeMemoryMetricKind(
    pick(hostRec, 'memoryMetricKind', 'memory_metric_kind'),
  );
  const host: HostResourceSummaryDto = {
    os: toStr(pick(hostRec, 'os')),
    arch: toStr(pick(hostRec, 'arch')),
    logicalCpuCores: toNonNegInt(pick(hostRec, 'logicalCpuCores', 'logical_cpu_cores')),
    totalMemoryBytes: toNonNegInt(pick(hostRec, 'totalMemoryBytes', 'total_memory_bytes')),
    verdorTotalCpuPercent: toNonNegFloat(
      pick(hostRec, 'verdorTotalCpuPercent', 'verdor_total_cpu_percent'),
    ),
    verdorTotalRssBytes: toNonNegInt(pick(hostRec, 'verdorTotalRssBytes', 'verdor_total_rss_bytes')),
    cpuSampleReady: Boolean(pick(hostRec, 'cpuSampleReady', 'cpu_sample_ready')),
    memoryLimitBytes: toNonNegInt(pick(hostRec, 'memoryLimitBytes', 'memory_limit_bytes')),
    memoryMetricKind: hostMemoryMetricKind,
    samplePartial: Boolean(pick(hostRec, 'samplePartial', 'sample_partial')),
  };

  const daemonRec = asRecord(pick(root, 'daemon'));
  const rawBreakdown = pick(daemonRec, 'goroutineBreakdown', 'goroutine_breakdown');
  const breakdownMap = new Map<GoroutineCategoryKey, number>();
  if (Array.isArray(rawBreakdown)) {
    for (const entry of rawBreakdown) {
      const rec = asRecord(entry);
      const cat = normalizeGoroutineCategory(pick(rec, 'category'));
      if (!cat) continue;
      breakdownMap.set(cat, (breakdownMap.get(cat) ?? 0) + toNonNegInt(pick(rec, 'count')));
    }
  }
  const goroutineBreakdown: GoroutineCategoryCountDto[] = GOROUTINE_CATEGORY_ORDER.map((cat) => ({
    category: cat,
    count: breakdownMap.get(cat) ?? 0,
  }));

  const rawOpenFds = pick(daemonRec, 'openFds', 'open_fds');
  const daemon: DaemonRuntimeMetricsDto = {
    pid: toSignedInt(pick(daemonRec, 'pid'), 0),
    daemonVersion: toStr(pick(daemonRec, 'daemonVersion', 'daemon_version')),
    daemonEpoch: toStr(pick(daemonRec, 'daemonEpoch', 'daemon_epoch')),
    startedUnixMs: toNonNegInt(pick(daemonRec, 'startedUnixMs', 'started_unix_ms')),
    uptimeSec: toNonNegInt(pick(daemonRec, 'uptimeSec', 'uptime_sec')),
    goroutinesTotal: toNonNegInt(pick(daemonRec, 'goroutinesTotal', 'goroutines_total')),
    goroutineBreakdown,
    goMaxProcs: toNonNegInt(pick(daemonRec, 'goMaxProcs', 'go_max_procs')),
    heapAllocBytes: toNonNegInt(pick(daemonRec, 'heapAllocBytes', 'heap_alloc_bytes')),
    heapInuseBytes: toNonNegInt(pick(daemonRec, 'heapInuseBytes', 'heap_inuse_bytes')),
    heapSysBytes: toNonNegInt(pick(daemonRec, 'heapSysBytes', 'heap_sys_bytes')),
    stackInuseBytes: toNonNegInt(pick(daemonRec, 'stackInuseBytes', 'stack_inuse_bytes')),
    numGc: toNonNegInt(pick(daemonRec, 'numGc', 'num_gc')),
    lastGcPauseNs: toNonNegInt(pick(daemonRec, 'lastGcPauseNs', 'last_gc_pause_ns')),
    rssBytes: toNonNegInt(pick(daemonRec, 'rssBytes', 'rss_bytes')),
    cpuPercent: toNonNegFloat(pick(daemonRec, 'cpuPercent', 'cpu_percent')),
    openFds: rawOpenFds === undefined || rawOpenFds === null ? -1 : toSignedInt(rawOpenFds, -1),
    activeSessionActors: toNonNegInt(
      pick(daemonRec, 'activeSessionActors', 'active_session_actors'),
    ),
    dormantSessionCount: toNonNegInt(
      pick(daemonRec, 'dormantSessionCount', 'dormant_session_count'),
    ),
    activeTurnCount: toNonNegInt(pick(daemonRec, 'activeTurnCount', 'active_turn_count')),
    runningBackgroundTasks: toNonNegInt(
      pick(daemonRec, 'runningBackgroundTasks', 'running_background_tasks'),
    ),
    watchStreamCount: toNonNegInt(pick(daemonRec, 'watchStreamCount', 'watch_stream_count')),
  };

  const rawHarnesses = pick(root, 'harnesses');
  const rawProcesses = pick(root, 'processes');

  // 区分新版守护服务（支持逐实体 cpuSampleReady，即使 protojson EmitUnpopulated:false 省略了 false）
  // 与旧版守护服务（字段整体缺席，需回退 host.cpuSampleReady）。
  const hasPerEntityCpuReadySupport =
    hostMemoryMetricKind !== '' ||
    (Array.isArray(rawHarnesses) &&
      rawHarnesses.some((item) => {
        const rec = asRecord(item);
        return (
          pick(rec, 'cpuSampleReady', 'cpu_sample_ready') !== undefined ||
          pick(rec, 'metricsUnavailable', 'metrics_unavailable') !== undefined
        );
      })) ||
    (Array.isArray(rawProcesses) &&
      rawProcesses.some((item) => {
        const rec = asRecord(item);
        return (
          pick(rec, 'cpuSampleReady', 'cpu_sample_ready') !== undefined ||
          toStr(pick(rec, 'startTimeMarker', 'start_time_marker')) !== ''
        );
      }));

  const harnesses: HarnessRuntimeInstanceDto[] = Array.isArray(rawHarnesses)
    ? rawHarnesses.map((item) =>
        normalizeHarnessRuntimeInstance(item, host.cpuSampleReady, hasPerEntityCpuReadySupport),
      )
    : [];

  const processes: ManagedProcessMetricsDto[] = Array.isArray(rawProcesses)
    ? rawProcesses.map((item) =>
        normalizeManagedProcessMetrics(item, host.cpuSampleReady, hasPerEntityCpuReadySupport),
      )
    : [];

  const rawTruncated = Boolean(pick(root, 'truncated'));
  const rawHarnessesTruncated = pick(root, 'harnessesTruncated', 'harnesses_truncated');
  const rawProcessesTruncated = pick(root, 'processesTruncated', 'processes_truncated');
  const harnessesTruncated =
    rawHarnessesTruncated !== undefined
      ? Boolean(rawHarnessesTruncated)
      : rawTruncated && !Boolean(rawProcessesTruncated);
  const processesTruncated =
    rawProcessesTruncated !== undefined ? Boolean(rawProcessesTruncated) : false;

  const computedExternalCount = harnesses.filter(
    (h) => h.topology !== 'in_process' && h.pid > 0,
  ).length;
  const rawTotalExternalCount = toNonNegInt(
    pick(root, 'totalExternalHarnessCount', 'total_external_harness_count'),
  );

  return {
    sampledUnixMs,
    intervalMs,
    host,
    daemon,
    harnesses,
    processes,
    pooledSavedProcessCount: toNonNegInt(
      pick(root, 'pooledSavedProcessCount', 'pooled_saved_process_count'),
    ),
    truncated: rawTruncated || harnessesTruncated || processesTruncated,
    harnessesTruncated,
    processesTruncated,
    totalExternalHarnessCount:
      rawTotalExternalCount > 0 ? rawTotalExternalCount : computedExternalCount,
  };
}

/**
 * 归一化 `NodeService.SampleLocalClientProcesses` 响应（本机 UDS/Named Pipe 专属）。
 */
export function normalizeSampleLocalClientProcessesResponse(
  raw: unknown,
): SampleLocalClientProcessesResultDto {
  const root = asRecord(raw);
  const rawSamples = pick(root, 'samples');
  const samples: LocalClientProcessSampleDto[] = Array.isArray(rawSamples)
    ? rawSamples
        .map((item): LocalClientProcessSampleDto | null => {
          const rec = asRecord(item);
          const pid = toSignedInt(pick(rec, 'pid'), 0);
          if (pid <= 0) return null;
          return {
            pid,
            cpuPercent: toNonNegFloat(pick(rec, 'cpuPercent', 'cpu_percent')),
            cpuSampleReady: Boolean(pick(rec, 'cpuSampleReady', 'cpu_sample_ready')),
            memoryBytes: toNonNegInt(pick(rec, 'memoryBytes', 'memory_bytes')),
            memoryAvailable: Boolean(pick(rec, 'memoryAvailable', 'memory_available')),
            memoryMetricKind: normalizeMemoryMetricKind(
              pick(rec, 'memoryMetricKind', 'memory_metric_kind'),
            ),
            startTimeMarker: toStr(pick(rec, 'startTimeMarker', 'start_time_marker')),
          };
        })
        .filter((s): s is LocalClientProcessSampleDto => s !== null)
    : [];

  return {
    sampledUnixMs: toNonNegInt(pick(root, 'sampledUnixMs', 'sampled_unix_ms')),
    logicalCpuCores: toNonNegInt(pick(root, 'logicalCpuCores', 'logical_cpu_cores')),
    samples,
  };
}

// ==============================
// 私有字段归一化辅助函数
// ==============================

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function pick(rec: Record<string, unknown>, primary: string, fallback?: string): unknown {
  if (rec[primary] !== undefined) return rec[primary];
  if (fallback && rec[fallback] !== undefined) return rec[fallback];
  return undefined;
}

function toStr(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  return String(value);
}

function toNonNegInt(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  }
  return 0;
}

function toSignedInt(value: unknown, fallback: number): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.trunc(value) : fallback;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
  }
  return fallback;
}

function toNonNegFloat(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

function normalizeGoroutineCategory(value: unknown): GoroutineCategoryKey | null {
  if (typeof value === 'number') {
    switch (value) {
      case 1:
        return 'session_actors';
      case 2:
        return 'harness_io';
      case 3:
        return 'background_tasks';
      case 4:
        return 'plugin_and_mcp';
      case 5:
        return 'watchers_schedulers';
      case 6:
        return 'transport_runtime';
      default:
        return null;
    }
  }
  const s = toStr(value).trim().toLowerCase();
  if (s === '1' || s === 'session_actors' || s === 'goroutine_category_session_actors') {
    return 'session_actors';
  }
  if (s === '2' || s === 'harness_io' || s === 'goroutine_category_harness_io') {
    return 'harness_io';
  }
  if (s === '3' || s === 'background_tasks' || s === 'goroutine_category_background_tasks') {
    return 'background_tasks';
  }
  if (s === '4' || s === 'plugin_and_mcp' || s === 'goroutine_category_plugin_and_mcp') {
    return 'plugin_and_mcp';
  }
  if (s === '5' || s === 'watchers_schedulers' || s === 'goroutine_category_watchers_schedulers') {
    return 'watchers_schedulers';
  }
  if (s === '6' || s === 'transport_runtime' || s === 'goroutine_category_transport_runtime') {
    return 'transport_runtime';
  }
  return null;
}

function normalizeHarnessTopology(value: unknown): HarnessTopologyKindKey {
  if (value === 1) return 'pooled';
  if (value === 2) return 'dedicated';
  if (value === 3) return 'in_process';
  const s = toStr(value).trim().toLowerCase();
  if (s === '1' || s === 'pooled' || s === 'harness_topology_kind_pooled') return 'pooled';
  if (s === '3' || s === 'in_process' || s === 'harness_topology_kind_in_process') {
    return 'in_process';
  }
  return 'dedicated';
}

function normalizeHarnessLifecycle(value: unknown): HarnessRuntimeLifecycleKey {
  if (value === 1) return 'active';
  if (value === 2) return 'idle';
  if (value === 3) return 'draining';
  const s = toStr(value).trim().toLowerCase();
  if (s === '2' || s === 'idle' || s === 'harness_runtime_lifecycle_idle') return 'idle';
  if (s === '3' || s === 'draining' || s === 'harness_runtime_lifecycle_draining') return 'draining';
  return 'active';
}

function normalizeManagedProcessCategory(value: unknown): ManagedProcessCategoryKey {
  if (value === 1) return 'daemon';
  if (value === 2) return 'harness';
  if (value === 3) return 'background_pty';
  if (value === 4) return 'plugin';
  if (value === 5) return 'external_mcp';
  const s = toStr(value).trim().toLowerCase();
  if (s === '1' || s === 'daemon' || s === 'managed_process_category_daemon') return 'daemon';
  if (s === '2' || s === 'harness' || s === 'managed_process_category_harness') return 'harness';
  if (s === '3' || s === 'background_pty' || s === 'managed_process_category_background_pty') {
    return 'background_pty';
  }
  if (s === '4' || s === 'plugin' || s === 'managed_process_category_plugin') return 'plugin';
  if (s === '5' || s === 'external_mcp' || s === 'managed_process_category_external_mcp') {
    return 'external_mcp';
  }
  return 'other';
}

function normalizeTurnState(value: unknown): HarnessSessionBindingDto['turnState'] {
  const s = toStr(value).trim().toLowerCase();
  if (s === 'running' || s === 'waiting_approval' || s === 'error') return s;
  return 'idle';
}

function normalizeHarnessSessionBinding(raw: unknown): HarnessSessionBindingDto {
  const rec = asRecord(raw);
  return {
    sessionId: toStr(pick(rec, 'sessionId', 'session_id')),
    title: toStr(pick(rec, 'title')),
    projectLabel: toStr(pick(rec, 'projectLabel', 'project_label')),
    modelId: toStr(pick(rec, 'modelId', 'model_id')),
    turnState: normalizeTurnState(pick(rec, 'turnState', 'turn_state')),
    isSubSession: Boolean(pick(rec, 'isSubSession', 'is_sub_session')),
    parentSessionId: toStr(pick(rec, 'parentSessionId', 'parent_session_id')),
    lastActiveUnixMs: toNonNegInt(pick(rec, 'lastActiveUnixMs', 'last_active_unix_ms')),
    isEphemeralPlatformTask: Boolean(
      pick(rec, 'isEphemeralPlatformTask', 'is_ephemeral_platform_task'),
    ),
  };
}

function normalizeMemoryMetricKind(value: unknown): MemoryMetricKind {
  const s = toStr(value).trim().toLowerCase();
  if (
    s === 'private_working_set' ||
    s === 'phys_footprint' ||
    s === 'rss' ||
    s === 'estimated'
  ) {
    return s;
  }
  return '';
}

function normalizeHarnessRuntimeInstance(
  raw: unknown,
  fallbackCpuReady: boolean,
  hasPerEntityCpuReadySupport: boolean,
): HarnessRuntimeInstanceDto {
  const rec = asRecord(raw);
  const rawSessions = pick(rec, 'sessions');
  const rawOpenFds = pick(rec, 'openFds', 'open_fds');
  const topology = normalizeHarnessTopology(pick(rec, 'topology'));
  const rawCpuReady = pick(rec, 'cpuSampleReady', 'cpu_sample_ready');
  const cpuSampleReady =
    topology === 'in_process'
      ? true
      : rawCpuReady !== undefined
        ? Boolean(rawCpuReady)
        : hasPerEntityCpuReadySupport
          ? false
          : fallbackCpuReady;
  return {
    instanceId: toStr(pick(rec, 'instanceId', 'instance_id')),
    harnessKind: toStr(pick(rec, 'harnessKind', 'harness_kind')),
    providerId: toStr(pick(rec, 'providerId', 'provider_id')),
    displayName: toStr(pick(rec, 'displayName', 'display_name')),
    accountLabel: toStr(pick(rec, 'accountLabel', 'account_label')),
    topology,
    lifecycle: normalizeHarnessLifecycle(pick(rec, 'lifecycle')),
    pid: toSignedInt(pick(rec, 'pid'), 0),
    pgid: toSignedInt(pick(rec, 'pgid'), 0),
    descendantProcessCount: toNonNegInt(
      pick(rec, 'descendantProcessCount', 'descendant_process_count'),
    ),
    cpuPercent: toNonNegFloat(pick(rec, 'cpuPercent', 'cpu_percent')),
    rssBytes: toNonNegInt(pick(rec, 'rssBytes', 'rss_bytes')),
    openFds: rawOpenFds === undefined || rawOpenFds === null ? -1 : toSignedInt(rawOpenFds, -1),
    softMaxFds: toNonNegInt(pick(rec, 'softMaxFds', 'soft_max_fds')),
    bucketScopeLabel: toStr(pick(rec, 'bucketScopeLabel', 'bucket_scope_label')),
    startedUnixMs: toNonNegInt(pick(rec, 'startedUnixMs', 'started_unix_ms')),
    idleSinceUnixMs: toNonNegInt(pick(rec, 'idleSinceUnixMs', 'idle_since_unix_ms')),
    cumulativeSessions: toNonNegInt(pick(rec, 'cumulativeSessions', 'cumulative_sessions')),
    sessions: Array.isArray(rawSessions) ? rawSessions.map(normalizeHarnessSessionBinding) : [],
    isEphemeralPlatformPool: Boolean(
      pick(rec, 'isEphemeralPlatformPool', 'is_ephemeral_platform_pool'),
    ),
    cpuSampleReady,
    metricsUnavailable: Boolean(pick(rec, 'metricsUnavailable', 'metrics_unavailable')),
  };
}

function normalizeManagedProcessMetrics(
  raw: unknown,
  fallbackCpuReady: boolean,
  hasPerEntityCpuReadySupport: boolean,
): ManagedProcessMetricsDto {
  const rec = asRecord(raw);
  const rawSessionIds = pick(rec, 'sessionIds', 'session_ids');
  const rawOpenFds = pick(rec, 'openFds', 'open_fds');
  const rawThreads = pick(rec, 'threadCount', 'thread_count');
  const parsedThreads =
    rawThreads === undefined || rawThreads === null ? -1 : toSignedInt(rawThreads, -1);
  const rawCpuReady = pick(rec, 'cpuSampleReady', 'cpu_sample_ready');
  const cpuSampleReady =
    rawCpuReady !== undefined
      ? Boolean(rawCpuReady)
      : hasPerEntityCpuReadySupport
        ? false
        : fallbackCpuReady;
  return {
    pid: toSignedInt(pick(rec, 'pid'), 0),
    pgid: toSignedInt(pick(rec, 'pgid'), 0),
    ppid: toSignedInt(pick(rec, 'ppid'), 0),
    category: normalizeManagedProcessCategory(pick(rec, 'category')),
    label: toStr(pick(rec, 'label')),
    providerId: toStr(pick(rec, 'providerId', 'provider_id')),
    relatedInstanceId: toStr(pick(rec, 'relatedInstanceId', 'related_instance_id')),
    sessionIds: Array.isArray(rawSessionIds) ? rawSessionIds.map(toStr).filter(Boolean) : [],
    cpuPercent: toNonNegFloat(pick(rec, 'cpuPercent', 'cpu_percent')),
    rssBytes: toNonNegInt(pick(rec, 'rssBytes', 'rss_bytes')),
    openFds: rawOpenFds === undefined || rawOpenFds === null ? -1 : toSignedInt(rawOpenFds, -1),
    // 协议中 <= 0 均代表当前平台未能采集线程数，统一归一为 -1（未知，Carbon P1-6）
    threadCount: parsedThreads > 0 ? parsedThreads : -1,
    descendantProcessCount: toNonNegInt(
      pick(rec, 'descendantProcessCount', 'descendant_process_count'),
    ),
    startedUnixMs: toNonNegInt(pick(rec, 'startedUnixMs', 'started_unix_ms')),
    stateLabel: toStr(pick(rec, 'stateLabel', 'state_label')),
    cpuSampleReady,
    startTimeMarker: toStr(pick(rec, 'startTimeMarker', 'start_time_marker')),
    metricsUnavailable: Boolean(pick(rec, 'metricsUnavailable', 'metrics_unavailable')),
  };
}
