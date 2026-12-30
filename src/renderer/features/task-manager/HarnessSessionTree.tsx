/**
 * `[Renderer]` 任务管理器「智能体与对话」映射树视图（`design/0101`）。
 *
 * @remarks
 * 清晰区分三类底层拓扑：
 * 1. **复用进程池（`pooled`）**：单进程承接 `0..N` 对话（含空闲保温与平稳退场中），可折叠展开查看全部绑定对话；
 * 2. **独占进程（`dedicated`）**：单个对话独立子进程运行；
 * 3. **内核内置引擎（`in_process`）**：随幽篁守护服务内生协程运行，无独立子进程。
 * 平台高阶能力无持久对话任务（`isEphemeralPlatformTask === true`）严禁展示无效的主窗口跳转按钮；
 * 全视图物理强只读，绝不渲染任何终止/强停操作按钮。
 */

import * as React from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  Layers,
  Sparkles,
} from 'lucide-react';
import type {
  HarnessRuntimeInstanceDto,
  HarnessSessionBindingDto,
  RuntimeMonitorSnapshotDto,
} from '@shared/types/task-manager';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  formatBytes,
  formatCpuPercent,
  formatLocalizedAccountLabel,
  formatLocalizedBucketScope,
  type InspectedEntityTarget,
} from './formatters';

// ==============================
// 导出属性契约与智能体映射树组件
// ==============================

/** {@link HarnessSessionTree} 组件属性。 */
export interface HarnessSessionTreeProps {
  readonly daemonSnapshot: RuntimeMonitorSnapshotDto;
  readonly selectedEntity: InspectedEntityTarget | null;
  readonly onSelectHarness: (instanceId: string) => void;
  readonly onFocusSession: (sessionId: string) => void;
}

function getTurnStatusColor(turnState: HarnessSessionBindingDto['turnState']): string {
  switch (turnState) {
    case 'running':
      return 'var(--monitor-series-4)';
    case 'waiting_approval':
      return 'var(--verdor-amber)';
    case 'error':
      return 'var(--destructive)';
    default:
      return 'var(--muted-foreground)';
  }
}

function getLifecycleClass(lifecycle: HarnessRuntimeInstanceDto['lifecycle']): string {
  switch (lifecycle) {
    case 'active':
      return 'bg-[color-mix(in_srgb,var(--verdor-done)_13%,transparent)] text-done';
    case 'idle':
      return 'bg-muted text-muted-foreground';
    case 'draining':
      return 'bg-[color-mix(in_srgb,var(--verdor-amber)_14%,transparent)] text-amber';
  }
}

/**
 * `[Renderer]` 智能体进程与对话关系映射树（只读视图）。
 */
export const HarnessSessionTree: React.FC<HarnessSessionTreeProps> = ({
  daemonSnapshot,
  selectedEntity,
  onSelectHarness,
  onFocusSession,
}) => {
  const { t } = useAppTranslation('diagnostics');
  const unavailable = t('taskManager.states.unavailable');

  // 默认展开全部复用进程池与内置引擎，允许用户按行折叠
  const [collapsedIds, setCollapsedIds] = React.useState<ReadonlySet<string>>(() => new Set());

  const toggleExpand = React.useCallback((instanceId: string, event: React.MouseEvent) => {
    event.stopPropagation();
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(instanceId)) {
        next.delete(instanceId);
      } else {
        next.add(instanceId);
      }
      return next;
    });
  }, []);

  const groups = React.useMemo(() => {
    const pooled: HarnessRuntimeInstanceDto[] = [];
    const dedicated: HarnessRuntimeInstanceDto[] = [];
    const inProcess: HarnessRuntimeInstanceDto[] = [];
    for (const h of daemonSnapshot.harnesses) {
      if (h.topology === 'pooled') pooled.push(h);
      else if (h.topology === 'in_process') inProcess.push(h);
      else dedicated.push(h);
    }
    return [
      {
        key: 'pooled' as const,
        title: t('taskManager.harnesses.groupPooled'),
        hint: t('taskManager.harnesses.groupPooledHint'),
        icon: Layers,
        items: pooled,
      },
      {
        key: 'dedicated' as const,
        title: t('taskManager.harnesses.groupDedicated'),
        hint: t('taskManager.harnesses.groupDedicatedHint'),
        icon: Cpu,
        items: dedicated,
      },
      {
        key: 'in_process' as const,
        title: t('taskManager.harnesses.groupInProcess'),
        hint: t('taskManager.harnesses.groupInProcessHint'),
        icon: Sparkles,
        items: inProcess,
      },
    ].filter((g) => g.items.length > 0);
  }, [daemonSnapshot.harnesses, t]);

  const dormantCount = daemonSnapshot.daemon.dormantSessionCount;

  const renderTurnStateLabel = (state: HarnessSessionBindingDto['turnState']) => {
    switch (state) {
      case 'running':
        return t('taskManager.harnesses.turnRunning');
      case 'waiting_approval':
        return t('taskManager.harnesses.turnWaitingApproval');
      case 'error':
        return t('taskManager.harnesses.turnError');
      default:
        return t('taskManager.harnesses.turnIdle');
    }
  };

  const renderLifecycleLabel = (lifecycle: HarnessRuntimeInstanceDto['lifecycle']) => {
    switch (lifecycle) {
      case 'active':
        return t('taskManager.harnesses.lifecycleActive');
      case 'idle':
        return t('taskManager.harnesses.lifecycleIdle');
      case 'draining':
        return t('taskManager.harnesses.lifecycleDraining');
    }
  };

  if (groups.length === 0) {
    return (
      <div
        data-slot="task-manager-harnesses-empty"
        className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center"
      >
        <div className="text-[13px] font-medium text-foreground">
          {t('taskManager.harnesses.emptyTitle')}
        </div>
        <p className="max-w-[380px] text-[12px] leading-relaxed text-muted-foreground">
          {t('taskManager.harnesses.emptyDesc')}
        </p>
        {dormantCount > 0 ? (
          <div className="mt-3 rounded-md border border-border/75 bg-muted/40 px-3 py-1.5 text-[11.5px] text-muted-foreground tabular-nums">
            {t('taskManager.harnesses.dormantSummary', { count: dormantCount })}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div data-slot="task-manager-harness-tree" className="space-y-5 px-5 py-4">
      {groups.map((group) => {
        const GroupIcon = group.icon;
        return (
          <section key={group.key} data-slot={`harness-group-${group.key}`} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 pb-1">
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-foreground">
                <GroupIcon className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                <span>{group.title}</span>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  ({group.items.length})
                </span>
              </div>
              <span className="truncate text-[11px] text-muted-foreground">{group.hint}</span>
            </div>

            <div className="divide-y divide-border/60 border-t border-b border-border/75">
              {group.items.map((instance) => {
                const isSelected =
                  selectedEntity?.kind === 'harness' &&
                  selectedEntity.instanceId === instance.instanceId;
                const isExpanded = !collapsedIds.has(instance.instanceId);
                const hasChildSessions = instance.sessions.length > 0;
                const showExpandToggle =
                  instance.topology === 'pooled' ||
                  instance.topology === 'in_process' ||
                  instance.sessions.length > 1;

                return (
                  <div
                    key={instance.instanceId}
                    data-slot="harness-instance-block"
                    data-instance-id={instance.instanceId}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      data-slot="harness-instance-row"
                      aria-selected={isSelected}
                      onClick={() => onSelectHarness(instance.instanceId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectHarness(instance.instanceId);
                        }
                      }}
                      className={cn(
                        'flex w-full items-center gap-2.5 px-2.5 py-2 text-left text-[12px] tx-fast cursor-pointer',
                        isSelected
                          ? 'bg-emphasis/10'
                          : 'hover:bg-[var(--monitor-row-hover)]',
                      )}
                    >
                      {showExpandToggle ? (
                        <button
                          type="button"
                          aria-label={
                            isExpanded
                              ? t('taskManager.harnesses.collapseAria')
                              : t('taskManager.harnesses.expandAria')
                          }
                          aria-expanded={isExpanded}
                          onClick={(e) => toggleExpand(instance.instanceId, e)}
                          className="flex size-4 shrink-0 items-center justify-center rounded-xs text-muted-foreground hover:text-foreground"
                        >
                          {isExpanded ? (
                            <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                          ) : (
                            <ChevronRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                          )}
                        </button>
                      ) : (
                        <span className="size-4 shrink-0" aria-hidden="true" />
                      )}

                      {/* 主名称 + 账号 + 生命周期 + 拓扑微标 */}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-medium text-foreground">
                            {instance.displayName || instance.providerId}
                          </span>
                          {instance.accountLabel ? (
                            <span className="max-w-[120px] truncate rounded-xs bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                              {formatLocalizedAccountLabel(instance.accountLabel, t)}
                            </span>
                          ) : null}
                          <span
                            className={cn(
                              'rounded-xs px-1.5 py-0.5 text-[10px] font-medium',
                              getLifecycleClass(instance.lifecycle),
                            )}
                          >
                            {renderLifecycleLabel(instance.lifecycle)}
                          </span>
                          {instance.isEphemeralPlatformPool ? (
                            <span className="rounded-xs bg-muted/80 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              {t('taskManager.harnesses.platformTaskBadge')}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 truncate text-[11px] text-muted-foreground">
                          {instance.topology === 'in_process' ? (
                            <span>{t('taskManager.harnesses.topologyInProcess')}</span>
                          ) : (
                            <span className="font-mono tabular-nums">
                              PID {instance.pid}
                              {instance.descendantProcessCount > 0
                                ? ` · ${t('taskManager.processes.descendantsBadge', { count: instance.descendantProcessCount })}`
                                : ''}
                            </span>
                          )}
                          {instance.bucketScopeLabel ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">
                                {formatLocalizedBucketScope(instance.bucketScopeLabel, t)}
                              </span>
                            </>
                          ) : null}
                          {!hasChildSessions && instance.topology === 'pooled' ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">
                                {t('taskManager.harnesses.idlePoolNotice', {
                                  count: instance.cumulativeSessions,
                                })}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      {/* 右侧资源数值列 */}
                      <div className="flex shrink-0 items-center gap-4 font-mono text-[11.5px] tabular-nums">
                        <span className="w-14 text-right text-foreground">
                          {instance.topology === 'in_process'
                            ? unavailable
                            : formatCpuPercent(
                                instance.cpuPercent,
                                instance.cpuSampleReady,
                                unavailable,
                              )}
                        </span>
                        <span className="w-18 text-right text-foreground">
                          {instance.topology === 'in_process'
                            ? unavailable
                            : formatBytes(
                                instance.metricsUnavailable ? -1 : instance.rssBytes,
                                unavailable,
                              )}
                        </span>
                      </div>
                    </div>

                    {/* 关联对话子行（只读映射） */}
                    {hasChildSessions && (!showExpandToggle || isExpanded) ? (
                      <div className="border-t border-border/40 bg-muted/20 py-1 pr-2.5 pl-9">
                        {instance.sessions.map((session, idx) => {
                          const canFocus =
                            !session.isEphemeralPlatformTask && Boolean(session.sessionId);
                          const rowKey = session.sessionId || `ephemeral-${idx}`;
                          return (
                            <div
                              key={rowKey}
                              data-slot="harness-session-row"
                              data-ephemeral={session.isEphemeralPlatformTask ? 'true' : 'false'}
                              className="flex items-center justify-between gap-2 rounded-sm px-2 py-1 text-[11.5px] hover:bg-[var(--monitor-row-hover)]"
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                <span
                                  aria-hidden="true"
                                  className="size-1.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: getTurnStatusColor(session.turnState) }}
                                />
                                <span className="truncate font-medium text-foreground">
                                  {session.isEphemeralPlatformTask
                                    ? session.title || t('taskManager.harnesses.platformTaskBadge')
                                    : session.title || session.sessionId}
                                </span>
                                {session.isSubSession ? (
                                  <span className="shrink-0 rounded-xs bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                                    {t('taskManager.harnesses.subSessionBadge')}
                                  </span>
                                ) : null}
                                {session.isEphemeralPlatformTask ? (
                                  <span className="shrink-0 rounded-xs bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                                    {t('taskManager.harnesses.platformTaskBadge')}
                                  </span>
                                ) : null}
                                {session.projectLabel ? (
                                  <span className="hidden truncate text-[11px] text-muted-foreground sm:inline">
                                    · {session.projectLabel}
                                  </span>
                                ) : null}
                                {session.modelId ? (
                                  <span className="hidden truncate font-mono text-[10.5px] text-muted-foreground md:inline">
                                    {session.modelId}
                                  </span>
                                ) : null}
                              </div>

                              <div className="flex shrink-0 items-center gap-2.5">
                                <span className="text-[10.5px] text-muted-foreground">
                                  {renderTurnStateLabel(session.turnState)}
                                </span>
                                {canFocus ? (
                                  <button
                                    type="button"
                                    data-slot="harness-session-focus-btn"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onFocusSession(session.sessionId);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] text-emphasis tx-fast cursor-pointer hover:bg-emphasis/12"
                                  >
                                    <span>{t('taskManager.harnesses.focusSession')}</span>
                                    <ExternalLink className="size-3" strokeWidth={1.75} aria-hidden="true" />
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      {/* 底部休眠对话收敛汇总与截断提示 */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11.5px] text-muted-foreground tabular-nums">
        {dormantCount > 0 ? (
          <span data-slot="task-manager-dormant-summary">
            {t('taskManager.harnesses.dormantSummary', { count: dormantCount })}
          </span>
        ) : (
          <span />
        )}
        {daemonSnapshot.harnessesTruncated ? (
          <span data-slot="task-manager-truncated-notice">
            {t('taskManager.harnesses.truncatedNotice', { count: daemonSnapshot.harnesses.length })}
          </span>
        ) : null}
      </div>
    </div>
  );
};
HarnessSessionTree.displayName = 'HarnessSessionTree';
