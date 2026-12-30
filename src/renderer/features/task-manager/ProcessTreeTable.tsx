/**
 * `[Renderer]` 任务管理器「全部进程」双分组只读排序表（`design/0101`）。
 *
 * @remarks
 * - 第一组：目标节点守护内核及受管/非 Supervisor 子进程树；
 * - 第二组：仅在 Electron 观测本机时合并呈现桌面端 Electron 进程树与原生辅助进程，切远端或纯 Web 时自动隐去；
 * - 严格物理只读，表行仅支持选中检视，绝不提供结束进程按钮。
 */

import * as React from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type {
  CombinedRuntimeSnapshotDto,
  DesktopClientProcessMetricsDto,
  ManagedProcessCategoryKey,
  ManagedProcessMetricsDto,
} from '@shared/types/task-manager';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  formatBytes,
  formatCpuPercent,
  formatDesktopProcessRole,
  formatLocalizedDesktopProcessLabel,
  type InspectedEntityTarget,
} from './formatters';

// ==============================
// 导出属性契约与进程表组件
// ==============================

type SortColumn = 'cpu' | 'ram' | 'pid' | 'fds';

/** {@link ProcessTreeTable} 组件属性。 */
export interface ProcessTreeTableProps {
  readonly snapshot: CombinedRuntimeSnapshotDto;
  readonly runtime: 'electron-window' | 'web-floating';
  readonly selectedEntity: InspectedEntityTarget | null;
  readonly onSelectDaemonProcess: (pid: number) => void;
  readonly onSelectDesktopProcess: (pid: number) => void;
}

const DAEMON_CAT_I18N_KEY: Readonly<Record<ManagedProcessCategoryKey, string>> = {
  daemon: 'daemon',
  harness: 'harness',
  background_pty: 'background_pty',
  plugin: 'plugin',
  external_mcp: 'external_mcp',
  other: 'other',
};

/**
 * `[Renderer]` 守护内核进程树 + 本机桌面端进程树双分组只读排序表。
 */
export const ProcessTreeTable: React.FC<ProcessTreeTableProps> = ({
  snapshot,
  runtime,
  selectedEntity,
  onSelectDaemonProcess,
  onSelectDesktopProcess,
}) => {
  const { t } = useAppTranslation('diagnostics');
  const unavailable = t('taskManager.states.unavailable');
  const [sortCol, setSortCol] = React.useState<SortColumn>('ram');
  const [sortDesc, setSortDesc] = React.useState<boolean>(true);

  const toggleSort = React.useCallback((col: SortColumn) => {
    setSortCol((prev) => {
      if (prev === col) {
        setSortDesc((d) => !d);
        return prev;
      }
      setSortDesc(col !== 'pid');
      return col;
    });
  }, []);

  const daemonCpuReady = Boolean(snapshot.daemon?.host.cpuSampleReady);

  const sortedDaemonProcesses = React.useMemo(() => {
    const list = [...(snapshot.daemon?.processes ?? [])];
    const dir = sortDesc ? -1 : 1;
    list.sort((a: ManagedProcessMetricsDto, b: ManagedProcessMetricsDto) => {
      switch (sortCol) {
        case 'cpu':
          return (a.cpuPercent - b.cpuPercent) * dir || (b.rssBytes - a.rssBytes);
        case 'ram':
          return (a.rssBytes - b.rssBytes) * dir || (b.cpuPercent - a.cpuPercent);
        case 'fds':
          return (a.openFds - b.openFds) * dir || (a.pid - b.pid);
        case 'pid':
          return (a.pid - b.pid) * dir;
      }
    });
    return list;
  }, [snapshot.daemon?.processes, sortCol, sortDesc]);

  const sortedDesktopProcesses = React.useMemo(() => {
    const list = [...snapshot.desktopProcesses];
    const dir = sortDesc ? -1 : 1;
    list.sort((a: DesktopClientProcessMetricsDto, b: DesktopClientProcessMetricsDto) => {
      switch (sortCol) {
        case 'cpu':
          return (a.cpuPercent - b.cpuPercent) * dir || (b.rssBytes - a.rssBytes);
        case 'ram':
          return (a.rssBytes - b.rssBytes) * dir || (b.cpuPercent - a.cpuPercent);
        case 'pid':
          return (a.pid - b.pid) * dir;
        case 'fds':
          return (a.rssBytes - b.rssBytes) * dir;
      }
    });
    return list;
  }, [snapshot.desktopProcesses, sortCol, sortDesc]);

  const renderSortIcon = (col: SortColumn) => {
    if (sortCol !== col) return null;
    return sortDesc ? (
      <ArrowDown className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
    ) : (
      <ArrowUp className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
    );
  };

  return (
    <div data-slot="task-manager-process-table" className="space-y-5 px-5 py-4">
      {/* 统一排序表头 */}
      <div className="grid grid-cols-[minmax(0,1fr)_88px_68px_68px_84px_76px] items-center gap-2 border-b border-border/80 px-2 pb-1.5 text-[11px] font-medium text-muted-foreground">
        <span>{t('taskManager.processes.colName')}</span>
        <span>{t('taskManager.processes.colCategory')}</span>
        <button
          type="button"
          onClick={() => toggleSort('pid')}
          className="inline-flex items-center justify-end gap-0.5 cursor-pointer hover:text-foreground"
        >
          <span>{t('taskManager.processes.colPid')}</span>
          {renderSortIcon('pid')}
        </button>
        <button
          type="button"
          onClick={() => toggleSort('cpu')}
          className="inline-flex items-center justify-end gap-0.5 cursor-pointer hover:text-foreground"
        >
          <span>{t('taskManager.processes.colCpu')}</span>
          {renderSortIcon('cpu')}
        </button>
        <button
          type="button"
          onClick={() => toggleSort('ram')}
          className="inline-flex items-center justify-end gap-0.5 cursor-pointer hover:text-foreground"
        >
          <span>{t('taskManager.processes.colRam')}</span>
          {renderSortIcon('ram')}
        </button>
        <button
          type="button"
          onClick={() => toggleSort('fds')}
          className="inline-flex items-center justify-end gap-0.5 cursor-pointer hover:text-foreground"
        >
          <span>{t('taskManager.processes.colFds')}</span>
          {renderSortIcon('fds')}
        </button>
      </div>

      {/* 分组 1：守护内核与受管进程 */}
      {sortedDaemonProcesses.length > 0 ? (
        <section data-slot="process-group-daemon" className="space-y-1">
          <div className="flex items-center justify-between px-2 text-[11px] font-medium text-muted-foreground">
            <span>
              {t('taskManager.processes.groupDaemon')} ({sortedDaemonProcesses.length})
            </span>
          </div>
          <div className="divide-y divide-border/50 border-t border-b border-border/75">
            {sortedDaemonProcesses.map((proc) => {
              const isSelected =
                selectedEntity?.kind === 'daemon-process' && selectedEntity.pid === proc.pid;
              return (
                <div
                  key={`daemon-${proc.pid}`}
                  role="button"
                  tabIndex={0}
                  data-slot="daemon-process-row"
                  aria-selected={isSelected}
                  onClick={() => onSelectDaemonProcess(proc.pid)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectDaemonProcess(proc.pid);
                    }
                  }}
                  className={cn(
                    'grid grid-cols-[minmax(0,1fr)_88px_68px_68px_84px_76px] items-center gap-2 px-2 py-2 text-[12px] tx-fast cursor-pointer',
                    isSelected
                      ? 'bg-emphasis/10'
                      : 'hover:bg-[var(--monitor-row-hover)]',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-medium text-foreground">
                      {proc.label || proc.providerId || `PID ${proc.pid}`}
                    </span>
                    {proc.descendantProcessCount > 0 ? (
                      <span className="shrink-0 rounded-xs bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
                        {t('taskManager.processes.descendantsBadge', {
                          count: proc.descendantProcessCount,
                        })}
                      </span>
                    ) : null}
                  </div>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {t(`taskManager.processes.categories.${DAEMON_CAT_I18N_KEY[proc.category]}`)}
                  </span>
                  <span className="text-right font-mono text-[11.5px] text-muted-foreground tabular-nums">
                    {proc.pid}
                  </span>
                  <span className="text-right font-mono text-[11.5px] text-foreground tabular-nums">
                    {formatCpuPercent(proc.cpuPercent, daemonCpuReady, unavailable)}
                  </span>
                  <span className="text-right font-mono text-[11.5px] text-foreground tabular-nums">
                    {formatBytes(proc.rssBytes, unavailable)}
                  </span>
                  <span className="text-right font-mono text-[11px] text-muted-foreground tabular-nums">
                    {proc.openFds >= 0 ? proc.openFds : unavailable}
                    {' / '}
                    {proc.threadCount > 0 ? proc.threadCount : unavailable}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* 分组 2：本机桌面端应用进程（切远端或纯 Web 时自动隐去） */}
      {snapshot.isLocalNode && sortedDesktopProcesses.length > 0 ? (
        <section data-slot="process-group-desktop" className="space-y-1">
          <div className="flex items-center justify-between px-2 text-[11px] font-medium text-muted-foreground">
            <span>
              {t('taskManager.processes.groupDesktop')} ({sortedDesktopProcesses.length})
            </span>
          </div>
          <div className="divide-y divide-border/50 border-t border-b border-border/75">
            {sortedDesktopProcesses.map((proc) => {
              const isSelected =
                selectedEntity?.kind === 'desktop-process' && selectedEntity.pid === proc.pid;
              return (
                <div
                  key={`desktop-${proc.pid}`}
                  role="button"
                  tabIndex={0}
                  data-slot="desktop-process-row"
                  aria-selected={isSelected}
                  onClick={() => onSelectDesktopProcess(proc.pid)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectDesktopProcess(proc.pid);
                    }
                  }}
                  className={cn(
                    'grid grid-cols-[minmax(0,1fr)_88px_68px_68px_84px_76px] items-center gap-2 px-2 py-2 text-[12px] tx-fast cursor-pointer',
                    isSelected
                      ? 'bg-emphasis/10'
                      : 'hover:bg-[var(--monitor-row-hover)]',
                  )}
                >
                  <span className="truncate font-medium text-foreground">
                    {formatLocalizedDesktopProcessLabel(proc, t)}
                  </span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {formatDesktopProcessRole(proc.role, t)}
                  </span>
                  <span className="text-right font-mono text-[11.5px] text-muted-foreground tabular-nums">
                    {proc.pid}
                  </span>
                  <span className="text-right font-mono text-[11.5px] text-foreground tabular-nums">
                    {formatCpuPercent(proc.cpuPercent, true, unavailable)}
                  </span>
                  <span className="text-right font-mono text-[11.5px] text-foreground tabular-nums">
                    {formatBytes(proc.rssBytes, unavailable)}
                  </span>
                  <span className="text-right font-mono text-[11px] text-muted-foreground tabular-nums">
                    {unavailable}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      ) : !snapshot.isLocalNode ? (
        <div
          data-slot="process-group-desktop-hidden-note"
          className="px-2 text-[11.5px] text-muted-foreground"
        >
          {runtime === 'web-floating'
            ? t('taskManager.processes.webDesktopHidden')
            : t('taskManager.processes.remoteDesktopHidden')}
        </div>
      ) : null}
    </div>
  );
};
ProcessTreeTable.displayName = 'ProcessTreeTable';
