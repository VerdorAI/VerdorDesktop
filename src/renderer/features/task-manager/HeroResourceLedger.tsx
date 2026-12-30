/**
 * `[Renderer]` 任务管理器上部无框四维英雄总览（`design/0101` · 对齐 `design/0056` 无框书斋总账工艺）。
 *
 * @remarks
 * - 四列纯排印英雄数字：CPU 占用、内存占用（RAM）、运行中协程、智能体与对话关系；
 * - 全量强制 `tabular-nums` 等宽数字防实时跳动；
 * - 首帧 `cpuSampleReady === false` 时诚实显示 `—`，严禁展示误导性 `0.0%`。
 */

import * as React from 'react';
import {
  GOROUTINE_CATEGORY_ORDER,
  type CombinedRuntimeSnapshotDto,
  type GoroutineCategoryKey,
} from '@shared/types/task-manager';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  formatBytes,
  formatCpuPercent,
  isCombinedCpuReady,
  type EntityHistorySeries,
} from './formatters';
import { SparklineSvg } from './SparklineSvg';

// ==============================
// 导出属性契约与英雄总览组件
// ==============================

/** {@link HeroResourceLedger} 组件属性。 */
export interface HeroResourceLedgerProps {
  readonly snapshot: CombinedRuntimeSnapshotDto | null;
  readonly heroHistory: EntityHistorySeries;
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
 * `[Renderer]` 无框四维英雄资源总览（上部观象台账本）。
 */
export const HeroResourceLedger: React.FC<HeroResourceLedgerProps> = React.memo(
  ({ snapshot, heroHistory }) => {
    const { t } = useAppTranslation('diagnostics');
    const unavailable = t('taskManager.states.unavailable');

    const daemonSnap = snapshot?.daemon ?? null;
    const isLocalWithDesktop = Boolean(
      snapshot?.isLocalNode && (snapshot.desktopProcesses.length ?? 0) > 0,
    );
    const cpuReady = isCombinedCpuReady(snapshot);
    const desktopCpuReady =
      typeof snapshot?.desktopCpuReady === 'boolean'
        ? snapshot.desktopCpuReady
        : isLocalWithDesktop;

    const totalCores = daemonSnap?.host.logicalCpuCores ?? 0;
    const totalMemBytes = daemonSnap?.host.totalMemoryBytes ?? 0;
    const memLimitBytes = daemonSnap?.host.memoryLimitBytes ?? 0;
    const daemonCpu = daemonSnap?.host.verdorTotalCpuPercent ?? 0;
    const desktopCpu = snapshot?.desktopTotalCpuPercent ?? 0;
    const daemonRss = daemonSnap?.host.verdorTotalRssBytes ?? 0;
    const desktopRss = snapshot?.desktopTotalRssBytes ?? 0;
    const combinedRss = snapshot?.combinedRssBytes ?? 0;

    const goroutinesTotal = daemonSnap?.daemon.goroutinesTotal ?? null;
    const breakdownMap = React.useMemo(() => {
      const m = new Map<GoroutineCategoryKey, number>();
      for (const item of daemonSnap?.daemon.goroutineBreakdown ?? []) {
        m.set(item.category, item.count);
      }
      return m;
    }, [daemonSnap]);

    // 存活外部智能体进程数（优先取截断前真实总数，不含 pid === 0 的内核内置 Bamboo）
    const externalHarnessProcs = React.useMemo(() => {
      if (!daemonSnap) return 0;
      if (daemonSnap.totalExternalHarnessCount > 0) {
        return daemonSnap.totalExternalHarnessCount;
      }
      return daemonSnap.harnesses.filter((h) => h.topology !== 'in_process' && h.pid > 0).length;
    }, [daemonSnap]);

    const activeActors = daemonSnap?.daemon.activeSessionActors ?? 0;
    const savedProcs = daemonSnap?.pooledSavedProcessCount ?? 0;

    const memDaemonPct = combinedRss > 0 ? Math.round((daemonRss / combinedRss) * 100) : 0;
    const memDesktopPct = combinedRss > 0 ? Math.max(0, 100 - memDaemonPct) : 0;

    return (
      <section
        data-slot="task-manager-hero-ledger"
        className="grid grid-cols-2 gap-x-6 gap-y-4 border-b border-border/75 px-5 py-4 lg:grid-cols-4"
      >
        {/* 1. CPU 占用 */}
        <div data-slot="hero-metric-cpu" className="flex min-w-0 flex-col gap-1.5">
          <div
            className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground"
            title={t('taskManager.hero.cpuNormalizedHint')}
          >
            <span className="truncate font-medium">{t('taskManager.hero.cpuTitle')}</span>
            {totalCores > 0 ? (
              <span className="shrink-0 font-mono tabular-nums">
                {t('taskManager.hero.cpuCores', { cores: totalCores })}
              </span>
            ) : null}
          </div>
          <div className="font-mono text-[22px] leading-tight font-semibold tracking-tight text-foreground tabular-nums">
            {formatCpuPercent(snapshot?.combinedCpuPercent, cpuReady, unavailable)}
          </div>
          <div className="truncate text-[11px] text-muted-foreground tabular-nums">
            {!cpuReady
              ? t('taskManager.hero.cpuWarming')
              : isLocalWithDesktop && daemonSnap
                ? t('taskManager.hero.cpuBreakdown', {
                    daemon: formatCpuPercent(daemonCpu, daemonSnap.host.cpuSampleReady, unavailable),
                    desktop: formatCpuPercent(desktopCpu, desktopCpuReady, unavailable),
                  })
                : !daemonSnap && isLocalWithDesktop
                  ? t('taskManager.hero.cpuDesktopOnly')
                  : t('taskManager.hero.cpuDaemonOnly')}
          </div>
          <SparklineSvg
            values={heroHistory.cpu}
            colorVar="var(--monitor-series-0)"
            minCeiling={10}
            className="mt-0.5"
          />
        </div>

        {/* 2. 内存占用（RAM） */}
        <div data-slot="hero-metric-ram" className="flex min-w-0 flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="truncate font-medium">{t('taskManager.hero.memTitle')}</span>
            {memLimitBytes > 0 ? (
              <span className="shrink-0 truncate font-mono tabular-nums">
                {t('taskManager.hero.memOfLimit', { limit: formatBytes(memLimitBytes, unavailable) })}
              </span>
            ) : totalMemBytes > 0 ? (
              <span className="shrink-0 truncate font-mono tabular-nums">
                {t('taskManager.hero.memOfTotal', { total: formatBytes(totalMemBytes, unavailable) })}
              </span>
            ) : null}
          </div>
          <div className="font-mono text-[22px] leading-tight font-semibold tracking-tight text-foreground tabular-nums">
            {snapshot ? formatBytes(combinedRss, unavailable) : unavailable}
          </div>
          <div className="truncate text-[11px] text-muted-foreground tabular-nums">
            {isLocalWithDesktop && daemonSnap
              ? t('taskManager.hero.memBreakdown', {
                  daemon: formatBytes(daemonRss, unavailable),
                  desktop: formatBytes(desktopRss, unavailable),
                })
              : !daemonSnap && isLocalWithDesktop
                ? t('taskManager.hero.memDesktopOnly')
                : t('taskManager.hero.memDaemonOnly')}
          </div>
          {/* 3px 双段构成微轨（守护内核 vs 本机桌面端） */}
          <div
            aria-hidden="true"
            className="flex h-[3px] w-full overflow-hidden rounded-[1px]"
            style={{ backgroundColor: 'var(--monitor-track-bg)' }}
          >
            {daemonRss > 0 ? (
              <div
                style={{
                  width: `${isLocalWithDesktop ? memDaemonPct : 100}%`,
                  backgroundColor: 'var(--monitor-series-1)',
                }}
              />
            ) : null}
            {isLocalWithDesktop && desktopRss > 0 ? (
              <div
                style={{
                  width: `${memDesktopPct}%`,
                  backgroundColor: 'var(--monitor-series-0)',
                }}
              />
            ) : null}
          </div>
          <SparklineSvg
            values={heroHistory.memBytes}
            colorVar="var(--monitor-series-1)"
            minCeiling={256 * 1024 * 1024}
          />
        </div>

        {/* 3. 运行中协程 */}
        <div data-slot="hero-metric-goroutines" className="flex min-w-0 flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="truncate font-medium">{t('taskManager.hero.goroutinesTitle')}</span>
            <span className="shrink-0 truncate text-[10.5px]">
              {t('taskManager.hero.goroutinesTop')}
            </span>
          </div>
          <div className="font-mono text-[22px] leading-tight font-semibold tracking-tight text-foreground tabular-nums">
            {goroutinesTotal !== null ? goroutinesTotal.toLocaleString() : unavailable}
          </div>
          <div className="truncate text-[11px] text-muted-foreground tabular-nums">
            {daemonSnap
              ? t('taskManager.hero.goroutinesSub', {
                  actors: breakdownMap.get('session_actors') ?? 0,
                  harness: breakdownMap.get('harness_io') ?? 0,
                })
              : unavailable}
          </div>
          {/* 3px 六域协程比例微轨 */}
          <div
            aria-hidden="true"
            className="flex h-[3px] w-full overflow-hidden rounded-[1px]"
            style={{ backgroundColor: 'var(--monitor-track-bg)' }}
          >
            {goroutinesTotal && goroutinesTotal > 0
              ? GOROUTINE_CATEGORY_ORDER.map((cat) => {
                  const count = breakdownMap.get(cat) ?? 0;
                  if (count <= 0) return null;
                  return (
                    <div
                      key={cat}
                      style={{
                        width: `${(count / goroutinesTotal) * 100}%`,
                        backgroundColor: CATEGORY_COLOR_VAR[cat],
                      }}
                    />
                  );
                })
              : null}
          </div>
          <SparklineSvg
            values={heroHistory.goroutines ?? []}
            colorVar="var(--monitor-series-2)"
            minCeiling={32}
          />
        </div>

        {/* 4. 智能体与对话映射 */}
        <div data-slot="hero-metric-harnesses" className="flex min-w-0 flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="truncate font-medium">{t('taskManager.hero.harnessesTitle')}</span>
          </div>
          <div className="truncate font-mono text-[18px] leading-[27px] font-semibold tracking-tight text-foreground tabular-nums">
            {daemonSnap
              ? t('taskManager.hero.harnessesValue', {
                  processes: externalHarnessProcs,
                  sessions: activeActors,
                })
              : unavailable}
          </div>
          <div className="truncate text-[11px] text-muted-foreground">
            {daemonSnap
              ? savedProcs > 0
                ? t('taskManager.hero.harnessesSaved', { saved: savedProcs })
                : t('taskManager.hero.harnessesNoSaved')
              : unavailable}
          </div>
          {/* 复用比例静态概览微轨 */}
          <div className="mt-auto flex items-center gap-2 pt-2 text-[10.5px] text-muted-foreground tabular-nums">
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-[1px]"
                style={{ backgroundColor: 'var(--monitor-series-4)' }}
              />
              <span>
                {daemonSnap
                  ? daemonSnap.harnesses.filter((h) => h.topology === 'pooled').length
                  : 0}{' '}
                {t('taskManager.harnesses.groupPooled')}
              </span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-[1px]"
                style={{ backgroundColor: 'var(--monitor-series-0)' }}
              />
              <span>
                {daemonSnap
                  ? daemonSnap.harnesses.filter((h) => h.topology === 'dedicated').length
                  : 0}{' '}
                {t('taskManager.harnesses.groupDedicated')}
              </span>
            </span>
          </div>
        </div>
      </section>
    );
  },
);
HeroResourceLedger.displayName = 'HeroResourceLedger';
