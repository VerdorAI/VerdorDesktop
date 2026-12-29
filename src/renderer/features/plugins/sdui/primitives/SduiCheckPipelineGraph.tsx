/**
 * `[Renderer]` GitHub Actions 执行路径交互式 DAG 流程图与离线 Mermaid 切换面板。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0007` / `spec/0008`：
 * - 上栏直观展示各 Workflow Run 泳道内任务节点的 `needs:` 依赖执行路径与实时状态；
 * - 默认提供可点击节点、平滑贝塞尔连线与无感缩放的交互式拓扑图（点击节点即时联动下方实时日志与右侧轨）；
 * - 支持一键切换离线 {@link MermaidDiagram} 流程图视图与复制标准 `flowchart LR` 源码，并提供受控重跑入口。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  GitBranch,
  Loader2,
  MinusCircle,
  Play,
  RotateCcw,
  Workflow,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { MermaidDiagram } from '@/components/common/MermaidDiagram';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import type { SduiActionHandler } from './context';
import {
  buildWorkflowMermaidSource,
  computePipelineDagLayout,
  type CheckBucket,
  type NormalizedWorkflowPipeline,
} from './sduiCheckTypes';

// ==============================
// 导出流程图组件属性契约
// ==============================

/** {@link SduiCheckPipelineGraph} 组件属性。 */
export interface SduiCheckPipelineGraphProps {
  /** 归一化后的工作流泳道集合。 */
  readonly workflows: readonly NormalizedWorkflowPipeline[];
  /** 当前是否存在运行中检查任务。 */
  readonly hasActiveChecks: boolean;
  /** 当前选中的任务节点 ID（与右侧轨 `active_check` 双向联动）。 */
  readonly selectedCheckId: string;
  /** 选中任务节点回调。 */
  readonly onSelectCheck: (checkId: string) => void;
  /** 所属仓库 `owner/repo`（供重跑动作透传）。 */
  readonly repo?: string;
  /** 可选后端重跑动作 ID（如 `rerun_workflow_run`）。 */
  readonly rerunActionId?: string;
  /** SDUI 动作派发回调。 */
  readonly onAction?: SduiActionHandler;
}

// ==============================
// 私有缩放与语义状态样式辅助
// ==============================

const GRAPH_ZOOM_MIN = 0.7;
const GRAPH_ZOOM_MAX = 1.4;
const GRAPH_ZOOM_STEP = 0.15;

function clampGraphZoom(val: number): number {
  return Math.min(GRAPH_ZOOM_MAX, Math.max(GRAPH_ZOOM_MIN, Math.round(val * 100) / 100));
}

function resolveEdgeStrokeColor(bucket: CheckBucket): string {
  switch (bucket) {
    case 'fail':
      return 'var(--destructive)';
    case 'pending':
      return 'var(--verdor-amber)';
    case 'pass':
      return 'var(--diff-add-fg)';
    case 'skipped':
    default:
      return 'var(--border)';
  }
}

function renderPipelineBucketIcon(
  bucket: CheckBucket,
  animateSpinner: boolean,
  sizeClass = 'size-3.5',
): React.ReactNode {
  switch (bucket) {
    case 'fail':
      return <XCircle className={cn(sizeClass, 'shrink-0 text-destructive')} strokeWidth={1.85} />;
    case 'pending':
      return (
        <Loader2
          className={cn(
            sizeClass,
            'shrink-0 text-[var(--verdor-amber)]',
            animateSpinner && 'spin-slow',
          )}
          strokeWidth={1.85}
        />
      );
    case 'skipped':
      return (
        <MinusCircle
          className={cn(sizeClass, 'shrink-0 text-muted-foreground')}
          strokeWidth={1.85}
        />
      );
    case 'pass':
    default:
      return (
        <CheckCircle2
          className={cn(sizeClass, 'shrink-0 text-[var(--diff-add-fg)]')}
          strokeWidth={1.85}
        />
      );
  }
}

// ==============================
// 导出执行路径流程图组件
// ==============================

/**
 * `[Renderer]` 渲染检查工作台顶部的交互式执行路径流程图与 Mermaid 切换区。
 */
export const SduiCheckPipelineGraph: React.FC<SduiCheckPipelineGraphProps> = ({
  workflows,
  hasActiveChecks,
  selectedCheckId,
  onSelectCheck,
  repo,
  rerunActionId,
  onAction,
}) => {
  const { t } = useAppTranslation('rightSide');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const allowAnimation = effectiveMotionMode !== 'reduced';

  const [collapsed, setCollapsed] = React.useState(false);
  const [viewMode, setViewMode] = React.useState<'interactive' | 'mermaid'>('interactive');
  const [zoom, setZoom] = React.useState(1);
  const [copiedMermaid, setCopiedMermaid] = React.useState(false);
  const [rerunningMode, setRerunningMode] = React.useState<'all' | 'failed' | null>(null);
  const [manualWorkflowId, setManualWorkflowId] = React.useState<string>('');
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  // 当右侧轨或外部切换了选中任务时，自动切至所属工作流泳道以便节点保持可见。
  const ownerWorkflowId = React.useMemo(() => {
    if (!selectedCheckId) return '';
    return workflows.find((wf) => wf.jobs.some((j) => j.id === selectedCheckId))?.id ?? '';
  }, [selectedCheckId, workflows]);

  const activeWorkflow = React.useMemo(() => {
    if (workflows.length === 0) return null;
    if (ownerWorkflowId) {
      const matched = workflows.find((wf) => wf.id === ownerWorkflowId);
      if (matched) return matched;
    }
    if (manualWorkflowId) {
      const manual = workflows.find((wf) => wf.id === manualWorkflowId);
      if (manual) return manual;
    }
    return workflows[0];
  }, [manualWorkflowId, ownerWorkflowId, workflows]);

  const dagLayout = React.useMemo(() => {
    if (!activeWorkflow) return null;
    return computePipelineDagLayout(activeWorkflow, t('sdui.checks.triggerLabel'));
  }, [activeWorkflow, t]);

  const mermaidSource = React.useMemo(() => {
    if (!activeWorkflow) return '';
    return buildWorkflowMermaidSource(activeWorkflow, selectedCheckId);
  }, [activeWorkflow, selectedCheckId]);

  const handleCopyMermaid = React.useCallback(async () => {
    if (!mermaidSource) return;
    try {
      await navigator.clipboard.writeText(mermaidSource);
      setCopiedMermaid(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopiedMermaid(false), 1800);
    } catch {
      // 剪贴板不可用时静默忽略
    }
  }, [mermaidSource]);

  const handleSelectWorkflow = React.useCallback(
    (wf: NormalizedWorkflowPipeline) => {
      setManualWorkflowId(wf.id);
      const alreadyInside = wf.jobs.some((j) => j.id === selectedCheckId);
      if (!alreadyInside && wf.jobs.length > 0) {
        const preferred =
          wf.jobs.find((j) => j.bucket === 'fail') ??
          wf.jobs.find((j) => j.bucket === 'pending') ??
          wf.jobs[0];
        onSelectCheck(preferred.id);
      }
    },
    [onSelectCheck, selectedCheckId],
  );

  const handleRerun = React.useCallback(
    async (failedOnly: boolean) => {
      if (!activeWorkflow?.runId || !rerunActionId || !onAction || rerunningMode) return;
      setRerunningMode(failedOnly ? 'failed' : 'all');
      try {
        await onAction({
          actionId: rerunActionId,
          actionKind: 'call_plugin_action',
          payloadJson: JSON.stringify({
            repo,
            runId: activeWorkflow.runId,
            failedOnly,
          }),
        });
      } finally {
        setRerunningMode(null);
      }
    },
    [activeWorkflow, onAction, repo, rerunActionId, rerunningMode],
  );

  if (!activeWorkflow || !dagLayout) return null;

  const canRerun = Boolean(!activeWorkflow.isExternal && activeWorkflow.runId && rerunActionId && onAction);
  const hasFailedInWorkflow = activeWorkflow.jobs.some((j) => j.bucket === 'fail');

  return (
    <section
      data-slot="sdui-check-pipeline-graph"
      aria-label={t('sdui.checks.pipelineTitle')}
      className="flex shrink-0 flex-col bg-background select-none"
    >
      {/* 顶栏：折叠开关 + 执行路径标题 + 实时态 + 模式切换 / 缩放 / 重跑 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? t('sdui.checks.expandGraph') : t('sdui.checks.collapseGraph')}
            className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            {collapsed ? (
              <ChevronRight className="size-3.5 text-muted-foreground" strokeWidth={1.85} />
            ) : (
              <ChevronDown className="size-3.5 text-muted-foreground" strokeWidth={1.85} />
            )}
            <Workflow className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
            <span>{t('sdui.checks.pipelineTitle')}</span>
          </button>

          {workflows.length === 1 ? (
            <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <span className="truncate font-medium text-foreground/90">{activeWorkflow.name}</span>
              {activeWorkflow.runNumber ? (
                <span className="shrink-0 font-mono text-[10.5px] tabular-nums">
                  {t('sdui.checks.runBadge', { number: activeWorkflow.runNumber })}
                </span>
              ) : null}
              {activeWorkflow.runAttempt && activeWorkflow.runAttempt > 1 ? (
                <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                  {t('sdui.checks.attemptBadge', { attempt: activeWorkflow.runAttempt })}
                </span>
              ) : null}
            </div>
          ) : null}

          {hasActiveChecks ? (
            <span
              data-slot="sdui-check-live-badge"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-[var(--verdor-amber)]"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 rounded-full bg-[var(--verdor-amber)]',
                  allowAnimation && 'dot-running',
                )}
              />
              <span>{t('sdui.checks.liveBadge')}</span>
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!collapsed ? (
            <>
              <div
                role="group"
                aria-label={t('sdui.checks.pipelineTitle')}
                className="inline-flex items-center gap-0.5 rounded-md bg-muted/60 p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  data-slot="sdui-check-view-interactive"
                  aria-pressed={viewMode === 'interactive'}
                  onClick={() => setViewMode('interactive')}
                  className={cn(
                    'rounded px-1.5 py-0.5 tx-fast cursor-pointer',
                    viewMode === 'interactive'
                      ? 'bg-card font-medium text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t('sdui.checks.viewInteractive')}
                </button>
                <button
                  type="button"
                  data-slot="sdui-check-view-mermaid"
                  aria-pressed={viewMode === 'mermaid'}
                  onClick={() => setViewMode('mermaid')}
                  className={cn(
                    'rounded px-1.5 py-0.5 tx-fast cursor-pointer',
                    viewMode === 'mermaid'
                      ? 'bg-card font-medium text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t('sdui.checks.viewMermaid')}
                </button>
              </div>

              {viewMode === 'interactive' ? (
                <div className="inline-flex items-center gap-0.5 text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => clampGraphZoom(z - GRAPH_ZOOM_STEP))}
                    disabled={zoom <= GRAPH_ZOOM_MIN}
                    aria-label={t('sdui.checks.zoomOutAria')}
                    className="inline-flex size-6 items-center justify-center rounded-md tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ZoomOut className="size-3.5" strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    aria-label={t('sdui.checks.zoomResetAria')}
                    className="min-w-[3.5ch] rounded px-1 py-0.5 text-center font-mono text-[10.5px] tabular-nums tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => clampGraphZoom(z + GRAPH_ZOOM_STEP))}
                    disabled={zoom >= GRAPH_ZOOM_MAX}
                    aria-label={t('sdui.checks.zoomInAria')}
                    className="inline-flex size-6 items-center justify-center rounded-md tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ZoomIn className="size-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              ) : null}

              <button
                type="button"
                onClick={() => void handleCopyMermaid()}
                title={copiedMermaid ? t('sdui.checks.copiedMermaid') : t('sdui.checks.copyMermaid')}
                aria-label={t('sdui.checks.copyMermaid')}
                className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                {copiedMermaid ? (
                  <Check className="size-3 text-emphasis" strokeWidth={1.85} />
                ) : (
                  <Copy className="size-3" strokeWidth={1.75} />
                )}
                <span className="hidden sm:inline">
                  {copiedMermaid ? t('sdui.checks.copiedMermaid') : t('sdui.checks.copyMermaid')}
                </span>
              </button>
            </>
          ) : null}

          {canRerun && hasFailedInWorkflow ? (
            <button
              type="button"
              disabled={rerunningMode !== null}
              onClick={() => void handleRerun(true)}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-border/70 px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RotateCcw className="size-3" strokeWidth={1.75} />
              <span>
                {rerunningMode === 'failed'
                  ? t('sdui.checks.rerunning')
                  : t('sdui.checks.rerunFailed')}
              </span>
            </button>
          ) : null}

          {canRerun ? (
            <button
              type="button"
              disabled={rerunningMode !== null}
              onClick={() => void handleRerun(false)}
              className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Play className="size-3" strokeWidth={1.75} />
              <span>
                {rerunningMode === 'all' ? t('sdui.checks.rerunning') : t('sdui.checks.rerunAll')}
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {/* 多 Workflow 泳道切换条 */}
      {workflows.length > 1 ? (
        <div
          role="tablist"
          aria-label={t('sdui.checks.workflowSelectorAria')}
          className="flex items-center gap-1 overflow-x-auto border-b border-border/40 px-3 py-1"
        >
          {workflows.map((wf) => {
            const isActive = wf.id === activeWorkflow.id;
            return (
              <button
                key={wf.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-sdui-workflow-tab={wf.id}
                onClick={() => handleSelectWorkflow(wf)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] tx-fast cursor-pointer',
                  isActive
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                )}
              >
                {renderPipelineBucketIcon(wf.bucket, allowAnimation, 'size-3')}
                <span className="max-w-[180px] truncate">{wf.name}</span>
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                  {wf.jobs.length}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* 画布主体：交互式 SVG + 可点击节点层 或 离线 Mermaid 图 */}
      {!collapsed ? (
        viewMode === 'mermaid' ? (
          <div
            data-slot="sdui-check-mermaid-stage"
            className="max-h-[260px] overflow-auto bg-muted/20 p-2.5"
          >
            <MermaidDiagram code={mermaidSource} />
          </div>
        ) : (
          <div
            data-slot="sdui-check-dag-stage"
            className="max-h-[250px] overflow-auto bg-muted/20"
          >
            <div
              className="relative shrink-0"
              style={{
                width: Math.ceil(dagLayout.width * zoom),
                height: Math.ceil(dagLayout.height * zoom),
              }}
            >
              <div
                className="relative origin-top-left"
                style={{
                  width: dagLayout.width,
                  height: dagLayout.height,
                  transform: `scale(${zoom})`,
                }}
              >
                {/* 底层有向贝塞尔连线 */}
                <svg
                  aria-hidden="true"
                  width={dagLayout.width}
                  height={dagLayout.height}
                  viewBox={`0 0 ${dagLayout.width} ${dagLayout.height}`}
                  className="pointer-events-none absolute inset-0 overflow-visible"
                >
                  {dagLayout.edges.map((edge) => {
                    const isIncidentToSelected =
                      edge.fromId === selectedCheckId || edge.toId === selectedCheckId;
                    const strokeColor = resolveEdgeStrokeColor(edge.bucket);
                    return (
                      <path
                        key={edge.id}
                        data-sdui-dag-edge={edge.id}
                        d={edge.path}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={isIncidentToSelected ? 2 : 1.5}
                        strokeOpacity={isIncidentToSelected ? 0.95 : 0.65}
                        strokeDasharray={edge.bucket === 'pending' ? '4 3' : undefined}
                        strokeLinecap="round"
                      />
                    );
                  })}
                </svg>

                {/* 顶层可交互任务节点 */}
                {dagLayout.nodes.map((node) => {
                  if (node.kind === 'trigger') {
                    return (
                      <div
                        key={node.id}
                        data-sdui-dag-trigger={node.id}
                        style={{
                          left: node.x,
                          top: node.y,
                          width: node.width,
                          height: node.height,
                        }}
                        className="absolute flex flex-col justify-center rounded-lg border border-dashed border-border bg-card/70 px-2.5 py-1.5"
                      >
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                          <GitBranch className="size-3 shrink-0" strokeWidth={1.75} />
                          <span className="truncate">{node.label}</span>
                        </div>
                        {node.subLabel ? (
                          <span className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground/80 tabular-nums">
                            {node.subLabel}
                          </span>
                        ) : null}
                      </div>
                    );
                  }

                  const job = node.job!;
                  const isSelected = job.id === selectedCheckId;
                  const metaText =
                    job.stepsTotal > 0
                      ? t('sdui.checks.stepsProgress', {
                          done: job.stepsCompleted,
                          total: job.stepsTotal,
                        })
                      : job.appName || '';

                  return (
                    <button
                      key={node.id}
                      type="button"
                      data-sdui-dag-node={job.id}
                      data-check-status={job.bucket}
                      data-selected={isSelected ? 'true' : undefined}
                      onClick={() => onSelectCheck(job.id)}
                      style={{
                        left: node.x,
                        top: node.y,
                        width: node.width,
                        height: node.height,
                      }}
                      className={cn(
                        'absolute flex flex-col justify-center rounded-lg border px-2.5 py-1.5 text-left tx-fast cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        isSelected
                          ? 'border-primary bg-accent text-foreground shadow-xs'
                          : job.bucket === 'fail'
                            ? 'border-destructive/50 bg-card text-foreground hover:border-destructive/80 hover:bg-accent/50'
                            : 'border-border/80 bg-card text-foreground hover:border-border hover:bg-accent/50',
                      )}
                    >
                      {isSelected ? (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-2 left-0 w-[2.5px] rounded-full bg-primary"
                        />
                      ) : null}
                      <div className="flex min-w-0 items-center gap-1.5">
                        {renderPipelineBucketIcon(job.bucket, allowAnimation, 'size-3.5')}
                        <span className="truncate text-[12px] font-medium leading-tight">
                          {job.name}
                        </span>
                      </div>
                      <div className="mt-1 flex min-w-0 items-center justify-between gap-2 text-[10.5px] text-muted-foreground">
                        <span className="truncate">
                          {job.bucket === 'pending' && job.currentStepName
                            ? job.currentStepName
                            : metaText || t(`sdui.checks.status${capitalizeBucket(job.bucket)}`)}
                        </span>
                        {job.duration ? (
                          <span className="shrink-0 font-mono text-[10px] tabular-nums">
                            {job.duration}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )
      ) : null}
    </section>
  );
};

function capitalizeBucket(bucket: CheckBucket): 'Fail' | 'Pending' | 'Pass' | 'Skipped' {
  switch (bucket) {
    case 'fail':
      return 'Fail';
    case 'pending':
      return 'Pending';
    case 'skipped':
      return 'Skipped';
    case 'pass':
    default:
      return 'Pass';
  }
}
