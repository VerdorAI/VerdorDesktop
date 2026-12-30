/**
 * `[Renderer]` 任务管理器右侧按需只读检视抽屉（`design/0101` · `spec/0020` 丝绒弹簧）。
 *
 * @remarks
 * - 按选中实体 ID 读取独立 60 帧折线缓冲，切行绝不串线；
 * - 单层 `Escape` 仅收起抽屉；
 * - 物理强只读：仅允许「在主窗口查看对话」（非临时平台任务）与「复制只读运行摘要」，底部明示只读定位。
 */

import * as React from 'react';
import { m } from 'motion/react';
import { Check, Copy, ExternalLink, Shield, X } from 'lucide-react';
import type {
  CombinedRuntimeSnapshotDto,
  DesktopClientProcessMetricsDto,
  HarnessRuntimeInstanceDto,
  ManagedProcessMetricsDto,
} from '@shared/types/task-manager';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { SPRING_VELVET_DISMISS, SPRING_VELVET_PANEL } from '@/lib/motion';
import {
  buildReadOnlySummaryText,
  formatBytes,
  formatCpuPercent,
  formatDesktopProcessRole,
  formatLocalizedAccountLabel,
  formatLocalizedBucketScope,
  formatLocalizedDesktopProcessLabel,
  formatUptimeFromStart,
  type EntityHistorySeries,
  type InspectedEntityTarget,
} from './formatters';
import { SparklineSvg } from './SparklineSvg';

// ==============================
// 导出属性契约与只读检视抽屉组件
// ==============================

/** {@link ReadOnlyInspectorDrawer} 组件属性。 */
export interface ReadOnlyInspectorDrawerProps {
  readonly target: InspectedEntityTarget;
  readonly snapshot: CombinedRuntimeSnapshotDto;
  readonly deviceLabel: string;
  readonly history: EntityHistorySeries | undefined;
  /** 当顶栏设备切换浮层等更上层弹出层打开时暂缓截获 Escape（Carbon P1-2）。 */
  readonly suspendEscape?: boolean;
  readonly onClose: () => void;
  readonly onFocusSession: (sessionId: string) => void;
}

/**
 * `[Renderer]` 右侧按需只读检视抽屉（零终止进程按钮）。
 */
export const ReadOnlyInspectorDrawer: React.FC<ReadOnlyInspectorDrawerProps> = ({
  target,
  snapshot,
  deviceLabel,
  history,
  suspendEscape = false,
  onClose,
  onFocusSession,
}) => {
  const { t } = useAppTranslation('diagnostics');
  const unavailable = t('taskManager.states.unavailable');
  const [copied, setCopied] = React.useState(false);

  // 单层 Escape 收起右侧检视抽屉（冒泡阶段 + 礼让更上层 Popover / Dialog，Carbon P1-2）
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (suspendEscape || event.defaultPrevented || event.key !== 'Escape') {
        return;
      }
      if (
        typeof document !== 'undefined' &&
        document.querySelector('[role="dialog"], [data-slot="task-manager-device-popover"]')
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown, false);
    return () => window.removeEventListener('keydown', handleKeyDown, false);
  }, [onClose, suspendEscape]);

  const isWindowsTarget = snapshot.daemon?.host.os === 'windows';

  const harness: HarnessRuntimeInstanceDto | null =
    target.kind === 'harness'
      ? (snapshot.daemon?.harnesses.find((h) => h.instanceId === target.instanceId) ?? null)
      : null;

  const daemonProcess: ManagedProcessMetricsDto | null =
    target.kind === 'daemon-process'
      ? (snapshot.daemon?.processes.find(
          (p) =>
            p.pid === target.pid &&
            (!target.startTimeMarker ||
              !p.startTimeMarker ||
              p.startTimeMarker === target.startTimeMarker),
        ) ?? null)
      : null;

  const desktopProcess: DesktopClientProcessMetricsDto | null =
    target.kind === 'desktop-process'
      ? (snapshot.desktopProcesses.find((p) => {
          if (p.pid !== target.pid) return false;
          if (!target.generationKey) return true;
          const curGen =
            p.startTimeMarker ||
            (typeof p.creationTime === 'number' && p.creationTime > 0
              ? String(Math.floor(p.creationTime))
              : '');
          return !curGen || curGen === target.generationKey;
        }) ?? null)
      : null;

  const entityExists = Boolean(harness || daemonProcess || desktopProcess);

  const title =
    harness?.displayName ||
    harness?.providerId ||
    daemonProcess?.label ||
    (desktopProcess ? formatLocalizedDesktopProcessLabel(desktopProcess, t) : '') ||
    (target.kind === 'harness' ? target.instanceId : `PID ${target.pid}`);

  const cpuReady = !entityExists
    ? false
    : harness
      ? harness.cpuSampleReady
      : daemonProcess
        ? daemonProcess.cpuSampleReady
        : desktopProcess!.cpuSampleReady !== false;

  const currentCpu =
    harness?.cpuPercent ?? daemonProcess?.cpuPercent ?? desktopProcess?.cpuPercent ?? 0;
  const currentRss = !entityExists
    ? -1
    : harness
      ? harness.metricsUnavailable
        ? -1
        : harness.rssBytes
      : daemonProcess
        ? daemonProcess.metricsUnavailable
          ? -1
          : daemonProcess.rssBytes
        : desktopProcess!.memoryAvailable === false
          ? -1
          : desktopProcess!.rssBytes;

  const handleCopy = React.useCallback(async () => {
    const text = buildReadOnlySummaryText({
      header: t('taskManager.inspector.summaryHeader'),
      deviceLabel,
      snapshot,
      harness,
      daemonProcess,
      desktopProcess,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // 受限剪贴板上下文静默忽略
    }
  }, [daemonProcess, desktopProcess, deviceLabel, harness, snapshot, t]);

  const fdRatio =
    !isWindowsTarget && harness && harness.softMaxFds > 0 && harness.openFds >= 0
      ? Math.min(100, (harness.openFds / harness.softMaxFds) * 100)
      : null;

  return (
    <m.aside
      data-slot="task-manager-inspector-drawer"
      initial={{ x: 24, opacity: 0 }}
      animate={{ x: 0, opacity: 1, transition: SPRING_VELVET_PANEL }}
      exit={{ x: 20, opacity: 0, transition: SPRING_VELVET_DISMISS }}
      className="flex w-[320px] shrink-0 flex-col border-l border-border/80 bg-card/70"
    >
      {/* 抽屉抬头 */}
      <div className="flex items-center justify-between gap-2 border-b border-border/75 px-4 py-2.5">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold text-foreground">{title}</div>
          <div className="truncate font-mono text-[10.5px] text-muted-foreground tabular-nums">
            {harness
              ? harness.topology === 'in_process'
                ? t('taskManager.harnesses.topologyInProcess')
                : isWindowsTarget
                  ? `PID ${harness.pid}`
                  : `PID ${harness.pid} · PGID ${harness.pgid}`
              : daemonProcess
                ? isWindowsTarget
                  ? `PID ${daemonProcess.pid}`
                  : `PID ${daemonProcess.pid} · PGID ${daemonProcess.pgid}`
                : desktopProcess
                  ? `PID ${desktopProcess.pid}`
                  : unavailable}
          </div>
        </div>
        <button
          type="button"
          data-slot="task-manager-inspector-close"
          aria-label={t('taskManager.inspector.closeAria')}
          onClick={onClose}
          className="flex size-6.5 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      {/* 主体滚动区 */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3.5 text-[12px]">
        {!entityExists ? (
          <div
            data-slot="task-manager-inspector-exited"
            className="rounded-md border border-border/75 bg-muted/40 px-3 py-2 text-[11.5px] text-muted-foreground"
          >
            {t('taskManager.inspector.entityExited')}
          </div>
        ) : null}

        {/* 1. 实体专属 60 帧资源曲线 */}
        {harness?.topology !== 'in_process' ? (
          <div className="space-y-2.5">
            <div className="text-[11px] font-medium text-muted-foreground">
              {t('taskManager.inspector.recentTrend')}
            </div>
            <div className="space-y-2 rounded-lg border border-border/70 bg-background/60 p-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-muted-foreground">{t('taskManager.hero.cpuTitle')}</span>
                <span className="font-mono font-medium text-foreground tabular-nums">
                  {formatCpuPercent(currentCpu, cpuReady, unavailable)}
                </span>
              </div>
              <SparklineSvg
                values={history?.cpu ?? []}
                colorVar="var(--monitor-series-0)"
                minCeiling={10}
                height={24}
              />
              <div className="flex items-center justify-between pt-1 text-[11px]">
                <span className="text-muted-foreground">{t('taskManager.hero.memTitle')}</span>
                <span className="font-mono font-medium text-foreground tabular-nums">
                  {formatBytes(currentRss, unavailable)}
                </span>
              </div>
              <SparklineSvg
                values={history?.memBytes ?? []}
                colorVar="var(--monitor-series-1)"
                minCeiling={64 * 1024 * 1024}
                height={24}
              />
            </div>
          </div>
        ) : null}

        {/* 2. 运行属性明细 */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-muted-foreground">
            {t('taskManager.inspector.basicInfo')}
          </div>
          <div className="divide-y divide-border/50 border-t border-b border-border/70">
            {harness ? (
              <>
                <InfoRow
                  label={t('taskManager.inspector.topology')}
                  value={
                    harness.topology === 'pooled'
                      ? t('taskManager.harnesses.topologyPooled', { count: harness.sessions.length })
                      : harness.topology === 'in_process'
                        ? t('taskManager.harnesses.topologyInProcess')
                        : t('taskManager.harnesses.topologyDedicated')
                  }
                />
                {harness.accountLabel ? (
                  <InfoRow
                    label={t('taskManager.inspector.account')}
                    value={formatLocalizedAccountLabel(harness.accountLabel, t)}
                  />
                ) : null}
                <InfoRow
                  label={t('taskManager.inspector.uptime')}
                  value={formatUptimeFromStart(
                    harness.startedUnixMs,
                    snapshot.sampledUnixMs,
                    unavailable,
                  )}
                />
                {harness.bucketScopeLabel ? (
                  <InfoRow
                    label={t('taskManager.inspector.bucketScope')}
                    value={formatLocalizedBucketScope(harness.bucketScopeLabel, t)}
                    selectable
                  />
                ) : null}
              </>
            ) : daemonProcess ? (
              <>
                <InfoRow label={t('taskManager.inspector.pid')} value={String(daemonProcess.pid)} mono />
                {!isWindowsTarget ? (
                  <InfoRow
                    label={t('taskManager.inspector.pgid')}
                    value={String(daemonProcess.pgid)}
                    mono
                  />
                ) : null}
                <InfoRow
                  label={t('taskManager.inspector.uptime')}
                  value={formatUptimeFromStart(
                    daemonProcess.startedUnixMs,
                    snapshot.sampledUnixMs,
                    unavailable,
                  )}
                />
              </>
            ) : desktopProcess ? (
              <>
                <InfoRow label={t('taskManager.inspector.pid')} value={String(desktopProcess.pid)} mono />
                <InfoRow
                  label={t('taskManager.processes.colCategory')}
                  value={formatDesktopProcessRole(desktopProcess.role, t)}
                />
                {desktopProcess.creationTime ? (
                  <InfoRow
                    label={t('taskManager.inspector.uptime')}
                    value={formatUptimeFromStart(
                      desktopProcess.creationTime,
                      snapshot.sampledUnixMs,
                      unavailable,
                    )}
                  />
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        {/* 3. FD 水位条（仅当存在 softMaxFds 时呈现） */}
        {harness && fdRatio !== null ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-muted-foreground">{t('taskManager.inspector.fdUsage')}</span>
              <span className="font-mono text-foreground tabular-nums">
                {harness.openFds} / {harness.softMaxFds}
              </span>
            </div>
            <div
              className="h-1.5 w-full overflow-hidden rounded-[1px]"
              style={{ backgroundColor: 'var(--monitor-track-bg)' }}
            >
              <div
                className="h-full"
                style={{
                  width: `${fdRatio}%`,
                  backgroundColor:
                    fdRatio >= 85 ? 'var(--destructive)' : 'var(--monitor-series-2)',
                }}
              />
            </div>
          </div>
        ) : null}

        {/* 4. 关联对话清单（仅持久对话显示只读主窗口跳转） */}
        {harness ? (
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-muted-foreground">
              {t('taskManager.inspector.relatedSessions', { count: harness.sessions.length })}
            </div>
            {harness.sessions.length === 0 ? (
              <div className="text-[11.5px] text-muted-foreground">
                {t('taskManager.inspector.noRelatedSessions')}
              </div>
            ) : (
              <div className="space-y-1.5">
                {harness.sessions.map((s, idx) => {
                  const canFocus = !s.isEphemeralPlatformTask && Boolean(s.sessionId);
                  return (
                    <div
                      key={s.sessionId || `ephemeral-${idx}`}
                      className="rounded-md border border-border/70 bg-background/60 p-2"
                    >
                      <div className="truncate text-[12px] font-medium text-foreground">
                        {s.isEphemeralPlatformTask
                          ? s.title || t('taskManager.harnesses.platformTaskBadge')
                          : s.title || s.sessionId}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {s.projectLabel || s.modelId || t('taskManager.harnesses.platformTaskBadge')}
                      </div>
                      {canFocus ? (
                        <button
                          type="button"
                          data-slot="inspector-focus-session-btn"
                          onClick={() => onFocusSession(s.sessionId)}
                          className="mt-1.5 inline-flex items-center gap-1 rounded-sm bg-emphasis/10 px-2 py-0.5 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/18"
                        >
                          <span>{t('taskManager.harnesses.focusSessionInDrawer')}</span>
                          <ExternalLink className="size-3" strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {/* 5. 只读复制摘要 */}
        <button
          type="button"
          data-slot="task-manager-copy-summary-btn"
          onClick={() => void handleCopy()}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
        >
          {copied ? (
            <Check className="size-3.5 text-done" strokeWidth={1.85} aria-hidden="true" />
          ) : (
            <Copy className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
          )}
          <span>
            {copied
              ? t('taskManager.inspector.copiedSummary')
              : t('taskManager.inspector.copySummary')}
          </span>
        </button>
      </div>

      {/* 底部强只读声明（明确不提供结束进程/关闭协程操作） */}
      <div
        data-slot="task-manager-readonly-footer"
        className="flex items-start gap-1.5 border-t border-border/75 px-4 py-2.5 text-[11px] leading-snug text-muted-foreground"
      >
        <Shield className="mt-0.5 size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>{t('taskManager.readOnlyFooterNotice')}</span>
      </div>
    </m.aside>
  );
};
ReadOnlyInspectorDrawer.displayName = 'ReadOnlyInspectorDrawer';

// ==============================
// 私有属性行子组件
// ==============================

const InfoRow: React.FC<{
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
  readonly selectable?: boolean;
}> = ({ label, value, mono = false, selectable = false }) => (
  <div className="flex items-center justify-between gap-3 py-1.5 text-[11.5px]">
    <span className="shrink-0 text-muted-foreground">{label}</span>
    <span
      className={
        mono
          ? 'truncate font-mono text-foreground tabular-nums'
          : selectable
            ? 'truncate text-foreground select-text'
            : 'truncate text-foreground'
      }
    >
      {value}
    </span>
  </div>
);
