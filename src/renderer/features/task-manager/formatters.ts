/**
 * `[Renderer]` 原生任务管理器纯格式化工具、实体独立 60 帧环形缓冲与脱敏只读摘要构造器（`design/0101`）。
 *
 * @remarks
 * 本模块仅包含零副作用纯函数与类型定义，严禁导入任何 `@/stores/*` 或重型编辑器依赖，
 * 确保 Electron 独立窗口（`plugin-window.html`）与纯静态 `VerdorWeb` 浮动面板共享同一轻壳实现。
 */

import type {
  CombinedRuntimeSnapshotDto,
  DesktopClientProcessMetricsDto,
  DesktopClientProcessRole,
  HarnessRuntimeInstanceDto,
  ManagedProcessMetricsDto,
} from '@shared/types/task-manager';

/** 本地化翻译函数最小契约（与 `useAppTranslation('diagnostics').t` 兼容，零额外依赖）。 */
export type TaskManagerTranslateFn = (
  key: string,
  options?: Record<string, unknown>,
) => string;

/** 桌面端进程角色键到 `diagnostics:taskManager.processes.categories.*` 词条后缀的唯一映射。 */
export const DESKTOP_ROLE_I18N_KEY: Readonly<Record<DesktopClientProcessRole, string>> = {
  main: 'desktop_main',
  gpu: 'desktop_gpu',
  'renderer-workbench': 'desktop_workbench',
  'renderer-task-manager': 'desktop_task_manager',
  'renderer-plugin': 'desktop_plugin',
  'browser-view': 'desktop_browser',
  utility: 'desktop_utility',
  'helper-notch': 'desktop_helper_notch',
  'helper-computer': 'desktop_helper_computer',
  other: 'desktop_other',
};

const GENERIC_DESKTOP_LABELS = new Set<string>([
  'workbench',
  'task manager',
  'extension window',
  'browser view',
  'utility',
  'renderer',
  'gpu',
  'process',
]);

/**
 * 将桌面端进程角色枚举本地化为符合 `spec/0007` 的人类可读分类标签（Carbon P0-4）。
 */
export function formatDesktopProcessRole(
  role: DesktopClientProcessRole,
  t: TaskManagerTranslateFn,
): string {
  return t(`taskManager.processes.categories.${DESKTOP_ROLE_I18N_KEY[role]}`);
}

/**
 * 本地化 Electron 通用占位标签（如 `'Workbench'` / `'Task Manager'` / `'Renderer'`），
 * 同时保留具体应用名与服务名（如 `'VerdorDesktop'`、`'Network Service'`、原生助手名）。
 */
export function formatLocalizedDesktopProcessLabel(
  proc: DesktopClientProcessMetricsDto,
  t: TaskManagerTranslateFn,
): string {
  const raw = proc.label.trim();
  if (!raw || GENERIC_DESKTOP_LABELS.has(raw.toLowerCase())) {
    return formatDesktopProcessRole(proc.role, t);
  }
  return raw;
}

/**
 * 本地化智能体内置账号标识（兼容新版中性键与旧版守护服务中文默认值，用户自定义账号名原样保留）。
 */
export function formatLocalizedAccountLabel(
  raw: string,
  t: TaskManagerTranslateFn,
): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const lowered = trimmed.toLowerCase();
  if (lowered === 'default' || trimmed === '本机默认' || trimmed === '本机默认账号') {
    return t('taskManager.harnesses.accountDefault');
  }
  if (lowered === 'in_process' || trimmed === '内核内置') {
    return t('taskManager.harnesses.accountInProcess');
  }
  return trimmed;
}

/**
 * 本地化进程池隔离桶作用域摘要（兼容新版中性 token 与旧版中文片段，实现中英双语零串语，Carbon P0-4）。
 */
export function formatLocalizedBucketScope(
  raw: string,
  t: TaskManagerTranslateFn,
): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed === 'ephemeral_platform' || trimmed === '平台智能辅助 · 无持久对话') {
    return t('taskManager.harnesses.platformTaskBadge');
  }
  const parts = trimmed.split(' · ').map((segment) => {
    const item = segment.trim();
    const lowered = item.toLowerCase();
    if (lowered === 'shared_pool' || item === '共享复用桶') {
      return t('taskManager.harnesses.scopeSharedPool');
    }
    if (lowered === 'isolated_mcp_bucket' || item === '独立 MCP 令牌桶') {
      return t('taskManager.harnesses.scopeIsolatedMcp');
    }
    if (lowered === 'ephemeral_platform' || item === '平台智能辅助') {
      return t('taskManager.harnesses.platformTaskBadge');
    }
    if (lowered === 'auto_approve' || item === '全自动') {
      return t('taskManager.harnesses.scopeAutoApprove');
    }
    if (lowered === 'sandbox' || item === '沙盒') {
      return t('taskManager.harnesses.scopeSandbox');
    }
    if (item.startsWith('ws:')) {
      return t('taskManager.harnesses.scopeWorkspacePrefix', { name: item.slice(3).trim() });
    }
    if (item.startsWith('工作区:')) {
      return t('taskManager.harnesses.scopeWorkspacePrefix', { name: item.slice(4).trim() });
    }
    if (item.startsWith('project:')) {
      return t('taskManager.harnesses.scopeProjectPrefix', { id: item.slice(8).trim() });
    }
    if (item.startsWith('项目:')) {
      return t('taskManager.harnesses.scopeProjectPrefix', { id: item.slice(3).trim() });
    }
    return item;
  });
  return parts.filter(Boolean).join(' · ');
}

// ==============================
// 导出常量与实体历史曲线结构
// ==============================

/** 每个观测实体最多保留的实时采样帧数（对应 2s 节拍下 2 分钟 / 1s 节拍下 1 分钟曲线）。 */
export const TASK_MANAGER_HISTORY_CAPACITY = 60;

/** 单个实体的独立实时采样曲线缓冲（防切换行时折线串台，`design/0101` P2-3）。 */
export interface EntityHistorySeries {
  readonly cpu: readonly number[];
  readonly memBytes: readonly number[];
  readonly goroutines?: readonly number[];
}

/** 当前在右侧只读检视抽屉中选中的实体描述符（含进程代际标记防 PID 复用串台）。 */
export type InspectedEntityTarget =
  | { readonly kind: 'harness'; readonly instanceId: string }
  | { readonly kind: 'daemon-process'; readonly pid: number; readonly startTimeMarker?: string }
  | { readonly kind: 'desktop-process'; readonly pid: number; readonly generationKey?: string };

/** 计算守护侧进程在 60 帧历史缓冲中的代际隔离键（防 PID 复用串台）。 */
export function getDaemonProcessHistoryKey(proc: {
  readonly pid: number;
  readonly startTimeMarker?: string;
}): string {
  const marker = proc.startTimeMarker?.trim();
  return marker ? `proc:${proc.pid}:${marker}` : `proc:${proc.pid}`;
}

/** 计算桌面端进程在 60 帧历史缓冲中的代际隔离键（防 PID 复用串台）。 */
export function getDesktopProcessHistoryKey(proc: {
  readonly pid: number;
  readonly startTimeMarker?: string;
  readonly creationTime?: number;
}): string {
  const gen =
    proc.startTimeMarker?.trim() ||
    (typeof proc.creationTime === 'number' && proc.creationTime > 0
      ? String(Math.floor(proc.creationTime))
      : '');
  return gen ? `desktop:${proc.pid}:${gen}` : `desktop:${proc.pid}`;
}

/** 计算当前检视实体在历史缓冲 Map 中的唯一稳定键。 */
export function getInspectedEntityHistoryKey(target: InspectedEntityTarget): string {
  switch (target.kind) {
    case 'harness':
      return `harness:${target.instanceId}`;
    case 'daemon-process':
      return getDaemonProcessHistoryKey(target);
    case 'desktop-process':
      return target.generationKey
        ? `desktop:${target.pid}:${target.generationKey}`
        : `desktop:${target.pid}`;
  }
}

/** 统一判断合并快照的总 CPU 百分比是否已具备有效基线（供英雄总览、历史曲线与只读摘要共用）。 */
export function isCombinedCpuReady(snapshot: CombinedRuntimeSnapshotDto | null): boolean {
  if (!snapshot) return false;
  if (typeof snapshot.combinedCpuReady === 'boolean') {
    return snapshot.combinedCpuReady;
  }
  if (snapshot.daemon) {
    return Boolean(snapshot.daemon.host.cpuSampleReady);
  }
  if (!snapshot.isLocalNode || snapshot.desktopProcesses.length === 0) {
    return false;
  }
  if (typeof snapshot.desktopCpuReady === 'boolean') {
    return snapshot.desktopCpuReady;
  }
  return snapshot.desktopProcesses.some((p) => p.cpuSampleReady !== false);
}

/** 向定长数组尾插新采样值并按容量截断（返回新数组，零原地突变）。 */
export function pushRingValue(
  prev: readonly number[] | undefined,
  value: number,
  capacity = TASK_MANAGER_HISTORY_CAPACITY,
): readonly number[] {
  const safe = Number.isFinite(value) && value >= 0 ? value : 0;
  if (!prev || prev.length === 0) return [safe];
  if (prev.length < capacity) return [...prev, safe];
  return [...prev.slice(prev.length - capacity + 1), safe];
}

// ==============================
// 导出数值与时长格式化纯函数
// ==============================

/** 将字节数格式化为紧凑人类可读单位（`B` / `KiB` / `MiB` / `GiB`）。 */
export function formatBytes(bytes: number | null | undefined, unavailable = '—'): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return unavailable;
  }
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${kib.toFixed(kib >= 100 ? 0 : 1)} KiB`;
  const mib = kib / 1024;
  if (mib < 1024) return `${mib.toFixed(mib >= 100 ? 0 : 1)} MiB`;
  const gib = mib / 1024;
  return `${gib.toFixed(gib >= 10 ? 1 : 2)} GiB`;
}

/** 将 CPU 百分比格式化为固定一位小数（`ready === false` 时诚实返回占位符）。 */
export function formatCpuPercent(
  percent: number | null | undefined,
  ready = true,
  unavailable = '—',
): string {
  if (!ready || typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0) {
    return unavailable;
  }
  if (percent >= 100) return `${percent.toFixed(0)}%`;
  return `${percent.toFixed(1)}%`;
}

/** 将运行时长（秒）格式化为紧凑可读片段（如 `2h 14m` / `18m 42s` / `45s`）。 */
export function formatDurationSec(seconds: number | null | undefined, unavailable = '—'): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return unavailable;
  }
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

/** 将启动 Unix 毫秒时间戳折算为自启动至今的运行时长字符串。 */
export function formatUptimeFromStart(
  startedUnixMs: number | null | undefined,
  nowUnixMs: number,
  unavailable = '—',
): string {
  if (!startedUnixMs || startedUnixMs <= 0 || nowUnixMs <= startedUnixMs) {
    return unavailable;
  }
  return formatDurationSec(Math.floor((nowUnixMs - startedUnixMs) / 1000), unavailable);
}

/** 将 Go GC 最近一次停顿纳秒数格式化为 `µs` / `ms`。 */
export function formatGcPauseNs(ns: number | null | undefined, unavailable = '—'): string {
  if (typeof ns !== 'number' || !Number.isFinite(ns) || ns < 0) {
    return unavailable;
  }
  if (ns === 0) return '0 µs';
  if (ns < 1000) return `${Math.round(ns)} ns`;
  const us = ns / 1000;
  if (us < 1000) return `${us.toFixed(us >= 100 ? 0 : 1)} µs`;
  return `${(us / 1000).toFixed(2)} ms`;
}

/** 将实体运行数据构造为干净、无凭据的纯文本只读摘要，供「复制只读运行摘要」使用。 */
export function buildReadOnlySummaryText(params: {
  readonly header: string;
  readonly deviceLabel: string;
  readonly snapshot: CombinedRuntimeSnapshotDto | null;
  readonly harness?: HarnessRuntimeInstanceDto | null;
  readonly daemonProcess?: ManagedProcessMetricsDto | null;
  readonly desktopProcess?: DesktopClientProcessMetricsDto | null;
}): string {
  const { header, deviceLabel, snapshot, harness, daemonProcess, desktopProcess } = params;
  const lines: string[] = [
    header,
    `Device: ${deviceLabel}`,
    `SampledAt: ${snapshot?.sampledUnixMs ? new Date(snapshot.sampledUnixMs).toISOString() : '—'}`,
  ];

  const isWindowsHost = snapshot?.daemon?.host.os === 'windows';
  const fdFieldName = isWindowsHost ? 'OpenHandles' : 'OpenFDs';

  if (snapshot?.daemon) {
    lines.push(
      `CombinedCPU: ${formatCpuPercent(snapshot.combinedCpuPercent, isCombinedCpuReady(snapshot))}`,
      `CombinedRAM: ${formatBytes(snapshot.combinedRssBytes)}`,
      `Goroutines: ${snapshot.daemon.daemon.goroutinesTotal}`,
      `ActiveSessionActors: ${snapshot.daemon.daemon.activeSessionActors} (DormantTopLevel: ${snapshot.daemon.daemon.dormantSessionCount})`,
    );
  } else if (snapshot && snapshot.desktopProcesses.length > 0) {
    lines.push(
      `CombinedCPU: ${formatCpuPercent(snapshot.combinedCpuPercent, isCombinedCpuReady(snapshot))}`,
      `CombinedRAM: ${formatBytes(snapshot.combinedRssBytes)}`,
    );
  }

  if (harness) {
    lines.push(
      '---',
      `Target: Harness ${harness.displayName || harness.providerId}`,
      `InstanceID: ${harness.instanceId}`,
      `Topology: ${harness.topology} (${harness.lifecycle})`,
    );
    if (harness.topology !== 'in_process') {
      lines.push(
        isWindowsHost ? `PID: ${harness.pid || 0}` : `PID/PGID: ${harness.pid || 0} / ${harness.pgid || 0}`,
        `CPU: ${formatCpuPercent(harness.cpuPercent, harness.cpuSampleReady)}`,
        `RAM: ${formatBytes(harness.metricsUnavailable ? -1 : harness.rssBytes)}`,
        `${fdFieldName}: ${harness.openFds >= 0 ? harness.openFds : '—'}${!isWindowsHost && harness.softMaxFds > 0 ? ` / ${harness.softMaxFds}` : ''}`,
      );
    }
    lines.push(`AttachedSessions: ${harness.sessions.length}`);
    if (harness.bucketScopeLabel) {
      lines.push(`Scope: ${harness.bucketScopeLabel}`);
    }
  } else if (daemonProcess) {
    lines.push(
      '---',
      `Target: Process ${daemonProcess.label}`,
      `Category: ${daemonProcess.category}`,
      isWindowsHost
        ? `PID/PPID: ${daemonProcess.pid} / ${daemonProcess.ppid}`
        : `PID/PGID/PPID: ${daemonProcess.pid} / ${daemonProcess.pgid} / ${daemonProcess.ppid}`,
      `CPU: ${formatCpuPercent(daemonProcess.cpuPercent, daemonProcess.cpuSampleReady)}`,
      `RAM: ${formatBytes(daemonProcess.metricsUnavailable ? -1 : daemonProcess.rssBytes)}`,
      `${fdFieldName}: ${daemonProcess.openFds >= 0 ? daemonProcess.openFds : '—'} · Threads: ${daemonProcess.threadCount > 0 ? daemonProcess.threadCount : '—'}`,
    );
  } else if (desktopProcess) {
    lines.push(
      '---',
      `Target: Desktop Process ${desktopProcess.label}`,
      `Role: ${desktopProcess.role}`,
      `PID: ${desktopProcess.pid}`,
      `CPU: ${formatCpuPercent(desktopProcess.cpuPercent, desktopProcess.cpuSampleReady !== false)}`,
      `RAM: ${formatBytes(desktopProcess.memoryAvailable === false ? -1 : desktopProcess.rssBytes)}`,
    );
  }

  return lines.join('\n');
}
