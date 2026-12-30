/**
 * `[Renderer]` 任务管理器「协程与内核」只读分布与 Go 内存账本视图（`design/0101`）。
 */

import * as React from 'react';
import {
  GOROUTINE_CATEGORY_ORDER,
  type GoroutineCategoryKey,
  type RuntimeMonitorSnapshotDto,
} from '@shared/types/task-manager';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  formatBytes,
  formatDurationSec,
  formatGcPauseNs,
} from './formatters';

// ==============================
// 导出属性契约与协程内核面板组件
// ==============================

/** {@link GoroutineRuntimePanel} 组件属性。 */
export interface GoroutineRuntimePanelProps {
  readonly daemonSnapshot: RuntimeMonitorSnapshotDto;
}

const CATEGORY_COLOR_VAR: Readonly<Record<GoroutineCategoryKey, string>> = {
  session_actors: 'var(--monitor-series-0)',
  harness_io: 'var(--monitor-series-1)',
  background_tasks: 'var(--monitor-series-2)',
  plugin_and_mcp: 'var(--monitor-series-3)',
  watchers_schedulers: 'var(--monitor-series-4)',
  transport_runtime: 'var(--monitor-series-5)',
};

/**
 * `[Renderer]` 六大运行域无冻结协程分布 + Go 内存 / GC / FD 账本。
 */
export const GoroutineRuntimePanel: React.FC<GoroutineRuntimePanelProps> = React.memo(
  ({ daemonSnapshot }) => {
    const { t } = useAppTranslation('diagnostics');
    const unavailable = t('taskManager.states.unavailable');
    const d = daemonSnapshot.daemon;
    const total = Math.max(0, d.goroutinesTotal);
    const isWindowsHost = daemonSnapshot.host.os === 'windows';

    const countByCat = React.useMemo(() => {
      const map = new Map<GoroutineCategoryKey, number>();
      for (const entry of d.goroutineBreakdown) {
        map.set(entry.category, entry.count);
      }
      return map;
    }, [d.goroutineBreakdown]);

    const runtimeLedgerRows = React.useMemo(
      () => [
        {
          key: 'heapAlloc',
          label: t('taskManager.goroutines.metrics.heapAlloc'),
          value: formatBytes(d.heapAllocBytes, unavailable),
        },
        {
          key: 'heapInuse',
          label: t('taskManager.goroutines.metrics.heapInuse'),
          value: formatBytes(d.heapInuseBytes, unavailable),
        },
        {
          key: 'heapSys',
          label: t('taskManager.goroutines.metrics.heapSys'),
          value: formatBytes(d.heapSysBytes, unavailable),
        },
        {
          key: 'stackInuse',
          label: t('taskManager.goroutines.metrics.stackInuse'),
          value: formatBytes(d.stackInuseBytes, unavailable),
        },
        {
          key: 'numGc',
          label: t('taskManager.goroutines.metrics.numGc'),
          value: d.numGc.toLocaleString(),
        },
        {
          key: 'lastGcPause',
          label: t('taskManager.goroutines.metrics.lastGcPause'),
          value: formatGcPauseNs(d.lastGcPauseNs, unavailable),
        },
        {
          key: 'goMaxProcs',
          label: t('taskManager.goroutines.metrics.goMaxProcs'),
          value: d.goMaxProcs > 0 ? String(d.goMaxProcs) : unavailable,
        },
        {
          key: 'openFds',
          label: isWindowsHost
            ? t('taskManager.goroutines.metrics.openHandles')
            : t('taskManager.goroutines.metrics.openFds'),
          value: d.openFds >= 0 ? String(d.openFds) : unavailable,
        },
        {
          key: 'uptime',
          label: t('taskManager.goroutines.metrics.uptime'),
          value: formatDurationSec(d.uptimeSec, unavailable),
        },
        {
          key: 'watchStreams',
          label: t('taskManager.goroutines.metrics.watchStreams'),
          value: String(d.watchStreamCount),
        },
        {
          key: 'activeTurns',
          label: t('taskManager.goroutines.metrics.activeTurns'),
          value: String(d.activeTurnCount),
        },
        {
          key: 'backgroundTasks',
          label: t('taskManager.goroutines.metrics.backgroundTasks'),
          value: String(d.runningBackgroundTasks),
        },
      ],
      [d, isWindowsHost, t, unavailable],
    );

    return (
      <div data-slot="task-manager-goroutines-panel" className="space-y-6 px-5 py-4">
        {/* 1. 六域协程比例尺与明细行 */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[12.5px] font-medium text-foreground">
              {t('taskManager.goroutines.distributionHeading')}
            </h3>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {t('taskManager.goroutines.distributionSub', { total })}
            </span>
          </div>

          <div
            aria-hidden="true"
            className="flex h-2 w-full overflow-hidden rounded-xs"
            style={{ backgroundColor: 'var(--monitor-track-bg)' }}
          >
            {total > 0
              ? GOROUTINE_CATEGORY_ORDER.map((cat) => {
                  const count = countByCat.get(cat) ?? 0;
                  if (count <= 0) return null;
                  return (
                    <div
                      key={cat}
                      style={{
                        width: `${(count / total) * 100}%`,
                        backgroundColor: CATEGORY_COLOR_VAR[cat],
                      }}
                    />
                  );
                })
              : null}
          </div>

          <div className="divide-y divide-border/60 border-t border-b border-border/75">
            {GOROUTINE_CATEGORY_ORDER.map((cat) => {
              const count = countByCat.get(cat) ?? 0;
              const pct = total > 0 ? (count / total) * 100 : 0;
              return (
                <div
                  key={cat}
                  data-slot={`goroutine-cat-${cat}`}
                  className="flex items-center gap-3 px-2 py-2 text-[12px]"
                >
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-xs"
                    style={{ backgroundColor: CATEGORY_COLOR_VAR[cat] }}
                  />
                  <span className="min-w-0 flex-1 truncate text-foreground">
                    {t(`taskManager.goroutines.categories.${cat}`)}
                  </span>
                  <div
                    aria-hidden="true"
                    className="hidden h-1.5 w-28 overflow-hidden rounded-[1px] sm:block"
                    style={{ backgroundColor: 'var(--monitor-track-bg)' }}
                  >
                    <div
                      className="h-full"
                      style={{
                        width: `${Math.min(100, pct)}%`,
                        backgroundColor: CATEGORY_COLOR_VAR[cat],
                      }}
                    />
                  </div>
                  <span className="w-12 text-right font-mono text-[11px] text-muted-foreground tabular-nums">
                    {pct.toFixed(1)}%
                  </span>
                  <span className="w-14 text-right font-mono font-medium text-foreground tabular-nums">
                    {count.toLocaleString()}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* 2. Go 运行时与内存账本（无框两列排印） */}
        <section className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-[12.5px] font-medium text-foreground">
              {t('taskManager.goroutines.runtimeHeading')}
            </h3>
            {d.daemonVersion ? (
              <span className="font-mono text-[11px] text-muted-foreground">
                {d.daemonVersion} · PID {d.pid}
              </span>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-x-8 border-t border-b border-border/75 sm:grid-cols-2">
            {runtimeLedgerRows.map((row) => (
              <div
                key={row.key}
                className="flex items-center justify-between gap-3 border-b border-border/50 px-1 py-2 text-[12px] last:border-b-0"
              >
                <span className="truncate text-muted-foreground">{row.label}</span>
                <span className="shrink-0 font-mono font-medium text-foreground tabular-nums">
                  {row.value}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  },
);
GoroutineRuntimePanel.displayName = 'GoroutineRuntimePanel';
