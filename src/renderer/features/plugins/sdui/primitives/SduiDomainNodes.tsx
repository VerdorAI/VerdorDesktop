/**
 * `[Renderer]` 开放幽篁无框领域交互 SDUI 原语（`check_list` / `comment_thread`）及授权卡聚合导出。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0007` / `spec/0008`：
 * - `check_list`：在紧凑槽位（`slot === 'compact'`）按 `fail → pending → pass → skipped` 分组展示检查列表与步骤进度；
 *   在展开详情槽位（`slot === 'sheet'` 或 `props.variant === 'workbench'`）自动升级为「上栏执行路径流程图 + 下栏实时任务日志」工作台；
 * - `comment_thread`：无气泡 `<VerdorMarkdown profile="plugin-sdui">` 讨论流 + 轻量无框回复输入栏。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  MinusCircle,
  XCircle,
} from 'lucide-react';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import type { SduiNodeProps } from '../sduiStyles';
import { useSduiDataSlice, useSduiHostContext, type SduiActionHandler } from './context';
import { parseSduiPollingConfig } from './pollingScheduler';
import { SduiCheckLogViewer } from './SduiCheckLogViewer';
import { SduiCheckPipelineGraph } from './SduiCheckPipelineGraph';
import {
  isSafeCheckHttpUrl,
  normalizeCheckWorkbenchData,
  pickDefaultCheckId,
  type CheckBucket,
  type NormalizedCheckItem,
} from './sduiCheckTypes';

export { SduiCommentThreadNode, type SduiCommentThreadProps } from './SduiCommentThreadNode';
export { SduiDeviceAuthCardNode, type SduiDeviceAuthCardProps } from './SduiDeviceAuthCardNode';
export { SduiEntitySidebarNode, type SduiEntitySidebarProps } from './SduiEntitySidebarNode';
export { SduiCheckPipelineGraph, type SduiCheckPipelineGraphProps } from './SduiCheckPipelineGraph';
export { SduiCheckLogViewer, type SduiCheckLogViewerProps } from './SduiCheckLogViewer';

// ==============================
// 导出领域原语组件属性契约
// ==============================

/**
 * {@link SduiCheckListNode} 与 {@link SduiCommentThreadNode} 通用输入属性。
 */
export interface SduiDomainPrimitiveProps extends Omit<SduiNodeProps, 'onAction'> {
  /** 动作派发回调（兼容同步与异步布尔返回）。 */
  readonly onAction: SduiActionHandler;
  /** 已解析的节点 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

// ==============================
// 私有紧凑态检查行状态图标辅助
// ==============================

function renderCheckBucketIcon(bucket: CheckBucket, animateSpinner: boolean): React.ReactNode {
  switch (bucket) {
    case 'fail':
      return <XCircle className="size-3.5 shrink-0 text-destructive" strokeWidth={1.85} />;
    case 'pending':
      return (
        <Loader2
          className={cn(
            'size-3.5 shrink-0 text-[var(--verdor-amber)]',
            animateSpinner && 'spin-slow',
          )}
          strokeWidth={1.85}
        />
      );
    case 'skipped':
      return <MinusCircle className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.85} />;
    case 'pass':
    default:
      return (
        <CheckCircle2 className="size-3.5 shrink-0 text-[var(--diff-add-fg)]" strokeWidth={1.85} />
      );
  }
}

// ==============================
// 导出领域原语组件
// ==============================

/**
 * `[Renderer]` 渲染流水线/检查状态原语（`kind: "check_list"`）：
 * - 紧凑栏（`:rail`）呈现高密度状态列表并同步 `active_check`；
 * - 详情画布（`sheet` / `variant: "workbench"`）呈现「执行路径流程图 + 选中任务实时日志」工作台。
 */
export const SduiCheckListNode: React.FC<SduiDomainPrimitiveProps> = ({
  node,
  props,
  state,
  onStateChange,
  onAction,
}) => {
  const { t } = useAppTranslation('rightSide');
  const { slot } = useSduiHostContext();
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const allowAnimation = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible) !== 'reduced';

  const hoverPlate = useHoverPlate();
  const pollingConfig = React.useMemo(() => parseSduiPollingConfig(props.polling), [props.polling]);
  const dataParams = props.dataParams as Record<string, unknown> | undefined;
  const { data: sliceData, loading } = useSduiDataSlice<unknown>(node.dataKey, dataParams, {
    polling: pollingConfig,
  });

  const externalGroupLabel = t('sdui.checks.externalGroup');
  const workbenchData = React.useMemo(() => {
    const fromSlice = normalizeCheckWorkbenchData(sliceData, externalGroupLabel);
    if (fromSlice.checks.length > 0) return fromSlice;
    return normalizeCheckWorkbenchData(props.checks ?? props.items, externalGroupLabel);
  }, [externalGroupLabel, props.checks, props.items, sliceData]);

  const checks = workbenchData.checks;
  const isWorkbench = slot === 'sheet' || props.variant === 'workbench';
  const stateKey = node.stateKey || 'active_check';
  const rawActiveId = String(state[stateKey] ?? '');

  const matchedCheck = React.useMemo<NormalizedCheckItem | null>(() => {
    if (!rawActiveId) return null;
    return (
      checks.find(
        (chk) =>
          chk.id === rawActiveId ||
          (chk.jobId !== undefined && String(chk.jobId) === rawActiveId) ||
          (chk.checkRunId !== undefined && String(chk.checkRunId) === rawActiveId),
      ) ?? null
    );
  }, [checks, rawActiveId]);

  const defaultCheckId = React.useMemo(
    () => (isWorkbench ? pickDefaultCheckId(workbenchData) : ''),
    [isWorkbench, workbenchData],
  );
  const effectiveSelectedId = matchedCheck?.id ?? defaultCheckId;
  const selectedCheck = React.useMemo<NormalizedCheckItem | null>(() => {
    if (matchedCheck) return matchedCheck;
    if (!effectiveSelectedId) return null;
    return checks.find((chk) => chk.id === effectiveSelectedId) ?? null;
  }, [checks, effectiveSelectedId, matchedCheck]);

  // 工作台模式下自动将默认优先任务同步至共享 `active_check`，确保右侧轨与顶部流程图初始即联动高亮。
  React.useEffect(() => {
    if (!isWorkbench || matchedCheck || !defaultCheckId) return;
    if (rawActiveId === defaultCheckId) return;
    onStateChange(stateKey, defaultCheckId);
  }, [defaultCheckId, isWorkbench, matchedCheck, onStateChange, rawActiveId, stateKey]);

  const handleSelectCheck = React.useCallback(
    (checkId: string) => {
      const target = checks.find((c) => c.id === checkId);
      onStateChange(stateKey, checkId);
      if (!node.clientOnly && node.actionId && target) {
        void onAction({
          actionId: node.actionId,
          actionKind: node.actionKind || 'call_plugin_action',
          payloadJson: JSON.stringify({
            id: target.id,
            name: target.name,
            [stateKey]: target.id,
          }),
        });
      }
    },
    [checks, node.actionId, node.actionKind, node.clientOnly, onAction, onStateChange, stateKey],
  );

  React.useEffect(() => {
    hoverPlate.hide();
  }, [hoverPlate.hide, checks.length]);

  if (checks.length === 0) {
    return (
      <div
        data-sdui-node={node.id}
        data-sdui-kind="check_list"
        className="px-3 py-5 text-center text-[12px] text-muted-foreground select-none"
      >
        {loading ? t('sdui.checks.loading') : t('sdui.checks.empty')}
      </div>
    );
  }

  if (isWorkbench) {
    const logDataKeyPrefix =
      typeof props.logDataKeyPrefix === 'string' && props.logDataKeyPrefix.trim()
        ? props.logDataKeyPrefix.trim()
        : undefined;
    const rerunActionId =
      typeof props.rerunActionId === 'string' && props.rerunActionId.trim()
        ? props.rerunActionId.trim()
        : undefined;
    const repo =
      (typeof props.repo === 'string' && props.repo.trim()) || workbenchData.repo || undefined;

    return (
      <div
        data-sdui-node={node.id}
        data-sdui-kind="check_list"
        data-sdui-variant="workbench"
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        <SduiCheckPipelineGraph
          workflows={workbenchData.workflows}
          hasActiveChecks={workbenchData.hasActiveChecks}
          selectedCheckId={effectiveSelectedId}
          onSelectCheck={handleSelectCheck}
          repo={repo}
          rerunActionId={rerunActionId}
          onAction={onAction}
        />
        <hr className="w-full shrink-0 border-border/60" />
        <SduiCheckLogViewer
          selectedCheck={selectedCheck}
          logDataKeyPrefix={logDataKeyPrefix}
          dataParams={dataParams}
          onAction={onAction}
        />
      </div>
    );
  }

  // 紧凑栏模式（`:rail`）：若存在多个工作流则按工作流轻分组，单一列表则保持平铺，保留全部向后兼容选择器与排序。
  const showGroupHeaders = workbenchData.workflows.length > 1;
  const compactGroups = showGroupHeaders
    ? workbenchData.workflows.map((wf) => ({
        id: wf.id,
        title: wf.name,
        items: [...wf.jobs].sort((a, b) => {
          const order: Record<CheckBucket, number> = { fail: 0, pending: 1, pass: 2, skipped: 3 };
          return order[a.bucket] - order[b.bucket];
        }),
      }))
    : [{ id: 'all', title: '', items: checks }];

  return (
    <div
      ref={hoverPlate.containerRef}
      onMouseLeave={hoverPlate.hide}
      data-sdui-node={node.id}
      data-sdui-kind="check_list"
      className="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1.5 py-1.5 select-none"
    >
      <div
        ref={hoverPlate.plateRef}
        data-slot="sdui-check-list-hover-plate"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 rounded-md bg-accent/60 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
      />
      {compactGroups.map((group, groupIdx) => (
        <React.Fragment key={group.id}>
          {showGroupHeaders ? (
            <div
              className={cn(
                'relative z-[1] flex items-center justify-between px-2 pb-0.5 text-[10.5px] font-medium text-muted-foreground',
                groupIdx > 0 ? 'mt-2 pt-1.5 border-t border-border/40' : 'pt-0.5',
              )}
            >
              <span className="truncate">{group.title}</span>
              <span className="shrink-0 font-mono text-[10px] tabular-nums">
                {group.items.length}
              </span>
            </div>
          ) : null}
          {group.items.map((chk) => {
            const isSelected = effectiveSelectedId === chk.id;
            const secondaryText =
              chk.bucket === 'pending' && chk.currentStepName
                ? chk.currentStepName
                : chk.summary;
            return (
              <div
                key={chk.id}
                data-sdui-check-item={chk.id}
                data-check-status={chk.bucket}
                data-selected={isSelected ? 'true' : undefined}
                onMouseEnter={(e) => hoverPlate.moveTo(e.currentTarget)}
                onClick={() => handleSelectCheck(chk.id)}
                className={cn(
                  'group relative z-[1] flex min-h-[30px] items-center justify-between gap-2 rounded-md px-2.5 py-1 text-[12px] tx-fast cursor-pointer',
                  isSelected ? 'bg-accent text-foreground' : 'text-foreground/90',
                )}
              >
                {isSelected ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 my-auto h-4 w-[2.5px] rounded-full bg-primary"
                  />
                ) : null}
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {renderCheckBucketIcon(chk.bucket, allowAnimation)}
                  <span className="truncate font-medium text-foreground">{chk.name}</span>
                  {secondaryText ? (
                    <span className="truncate text-[11px] text-muted-foreground">
                      {secondaryText}
                    </span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {chk.stepsTotal > 0 ? (
                    <span className="font-mono text-[10px] text-muted-foreground/80 tabular-nums">
                      {chk.stepsCompleted}/{chk.stepsTotal}
                    </span>
                  ) : null}
                  {chk.duration ? (
                    <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      {chk.duration}
                    </span>
                  ) : null}
                  {chk.url && isSafeCheckHttpUrl(chk.url) ? (
                    <button
                      type="button"
                      aria-label={t('sdui.checks.openCheckAria', { name: chk.name })}
                      onClick={(e) => {
                        e.stopPropagation();
                        void onAction({
                          actionId: 'open_check_url',
                          actionKind: 'open_link',
                          payloadJson: JSON.stringify({ url: chk.url }),
                        });
                      }}
                      className="flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-card hover:text-emphasis"
                    >
                      <ExternalLink className="size-3" strokeWidth={1.75} />
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </React.Fragment>
      ))}
    </div>
  );
};
