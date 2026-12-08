import type * as React from 'react';
import { useState } from 'react';
import { ChevronDown, Copy, GitBranch, Layers, PanelRight, ShieldAlert } from 'lucide-react';
import type { LiveOverviewSnapshot } from '@/entities/live-overview';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

function focusApproval(approvalId: string) {
  const selector = `[data-approval-id="${CSS.escape(approvalId)}"]`;
  const target =
    document.querySelector<HTMLElement>(`[data-slot="approval-dock-item"]${selector}`) ??
    document.querySelector<HTMLElement>(selector);
  target?.scrollIntoView({ block: 'nearest' });
  target?.querySelector('button')?.focus({ preventScroll: true });
}

export interface ProjectContextCardProps {
  project: LiveOverviewSnapshot['project'];
  embedded?: boolean;
  overlay?: boolean;
  floatingWidthPx?: number;
  draggingWidth?: boolean;
  onDockToRight?: () => void;
  onResetFloatingWidth?: () => void;
  onFloatingWidthPointerDown?: (edge: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerMove?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerUp?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerCancel?: () => void;
}

export function ProjectContextCard({
  project,
  embedded = false,
  overlay = false,
  floatingWidthPx,
  draggingWidth = false,
  onDockToRight,
  onResetFloatingWidth,
  onFloatingWidthPointerDown,
  onFloatingWidthPointerMove,
  onFloatingWidthPointerUp,
  onFloatingWidthPointerCancel,
}: ProjectContextCardProps) {
  const approvals = useSessionStore((state) => state.view.pendingApprovals);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const { contextPercent } = project;
  const isFloating = !embedded;

  const hasDetails = Boolean(
    project.harnessLabel ||
      project.modelLabel ||
      project.tokensLabel ||
      project.costLabel ||
      project.instructionFiles.length > 0 ||
      (overlay && project.effectiveCwd),
  );

  const ctxBarTone =
    contextPercent !== null && contextPercent >= 90
      ? 'bg-destructive'
      : contextPercent !== null && contextPercent >= 75
        ? 'bg-amber'
        : 'bg-primary';

  const handleCopyPath = () => {
    if (!project.effectiveCwd) return;
    void navigator.clipboard?.writeText(project.effectiveCwd).catch(() => {});
    useUiStore.getState().pushToast(`已复制路径 ${project.effectiveCwd}`);
  };

  const detailRows: Array<[string, string | undefined]> = [
    ['运行引擎', project.harnessLabel],
    ['当前模型', project.modelLabel],
    ['项目规则', project.instructionFiles.length > 0 ? project.instructionFiles.join('、') : undefined],
    ['上下文用量', project.tokensLabel],
    ['估算费用', project.costLabel],
    ...(overlay && project.effectiveCwd ? ([['工作目录', project.effectiveCwd]] as Array<[string, string]>) : []),
  ];
  const visibleDetails = detailRows.filter((pair): pair is [string, string] => Boolean(pair[1]));

  const surfaceClass = embedded
    ? 'relative min-w-0 bg-transparent text-card-foreground after:mx-4 after:my-1 after:block after:h-px after:bg-border/55 after:content-[""]'
    : [
        'group/project relative min-w-0 overflow-visible rounded-xl border border-border text-card-foreground',
        overlay
          ? 'bg-card/95 shadow-[var(--shadow-float-panel)] backdrop-blur-md'
          : 'bg-card shadow-sm',
      ].join(' ');

  return (
    <section
      data-slot="board-project-card"
      data-board-surface={embedded ? 'embedded' : overlay ? 'overlay' : 'column'}
      className={`@container ${surfaceClass}`}
    >
      {/* 外部悬浮态首张「项目」卡片专属：左右隐形调宽热区（无右侧 y 轴拖拽条）与顶部微浮停靠入口 */}
      {isFloating ? (
        <>
          <div
            data-slot="floating-board-width-handle-left"
            role="separator"
            aria-orientation="vertical"
            aria-label="左右拖拽调节悬浮看板宽度"
            title="左右拖拽调节悬浮看板宽度（双击复位 356px）"
            onPointerDown={(event) => onFloatingWidthPointerDown?.('left', event)}
            onPointerMove={onFloatingWidthPointerMove}
            onPointerUp={onFloatingWidthPointerUp}
            onPointerCancel={onFloatingWidthPointerCancel}
            onLostPointerCapture={onFloatingWidthPointerCancel}
            onDoubleClick={onResetFloatingWidth}
            className="group/handle absolute top-2 bottom-2 -left-1.5 z-20 flex w-2.5 cursor-ew-resize touch-none items-center justify-center"
          >
            <span
              aria-hidden="true"
              className={`w-[2.5px] rounded-full bg-primary transition-[opacity,height] duration-150 ${
                draggingWidth
                  ? 'h-10 opacity-100'
                  : 'h-6 opacity-0 group-hover/project:opacity-45 group-hover/handle:h-10 group-hover/handle:opacity-100'
              }`}
            />
          </div>

          <div
            data-slot="floating-board-width-handle-right"
            aria-hidden="true"
            title="左右拖拽调节悬浮看板宽度（双击复位 356px）"
            onPointerDown={(event) => onFloatingWidthPointerDown?.('right', event)}
            onPointerMove={onFloatingWidthPointerMove}
            onPointerUp={onFloatingWidthPointerUp}
            onPointerCancel={onFloatingWidthPointerCancel}
            onLostPointerCapture={onFloatingWidthPointerCancel}
            onDoubleClick={onResetFloatingWidth}
            className="absolute top-2 right-[-5px] bottom-2 z-20 w-2.5 cursor-ew-resize touch-none"
          />

          {floatingWidthPx ? (
            <span
              data-slot="floating-board-width-chip"
              className={`pointer-events-none absolute -top-2.5 left-2.5 z-30 rounded-full border border-primary/30 bg-popover px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-primary shadow-sm transition-opacity duration-150 ${
                draggingWidth ? 'opacity-100' : 'opacity-0'
              }`}
            >
              {floatingWidthPx}px
            </span>
          ) : null}

          {onDockToRight ? (
            <button
              type="button"
              data-slot="floating-board-dock-btn"
              title="停靠回右侧面板"
              aria-label="停靠右侧"
              onClick={onDockToRight}
              className="absolute -top-2.5 right-2.5 z-30 inline-flex h-[21px] items-center gap-1 rounded-full border border-border bg-popover px-2 text-[10.5px] text-muted-foreground opacity-0 shadow-sm transition-[opacity,border-color,color] duration-150 hover:border-primary/40 hover:text-primary focus-visible:opacity-100 group-hover/project:opacity-100"
            >
              <PanelRight className="size-2.5" aria-hidden="true" />
              <span>停靠右侧</span>
            </button>
          ) : null}
        </>
      ) : null}

      <div className={isFloating ? 'overflow-hidden rounded-[inherit]' : undefined}>
        <div
          className={
            embedded
              ? 'flex flex-col gap-2 px-4 pt-3 pb-2.5'
              : overlay
                ? 'flex flex-col gap-1.5 px-3 py-2.5'
                : 'flex flex-col gap-2 px-3.5 py-3'
          }
        >
          {/* 顶行：图标 + 项目名 + 上下文微型进度胶囊 */}
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
                <Layers className="size-3.5" aria-hidden="true" />
              </span>
              <h3 className="min-w-0 truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground">
                {project.name}
              </h3>
            </div>

            <button
              type="button"
              disabled={!hasDetails}
              aria-expanded={hasDetails ? detailsOpen : undefined}
              title={hasDetails ? (detailsOpen ? '收起上下文明细' : '展开上下文明细') : '当前上下文占用'}
              onClick={() => hasDetails && setDetailsOpen((prev) => !prev)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-muted-foreground transition-colors duration-150 hover:bg-accent/60 hover:text-foreground disabled:pointer-events-none"
            >
              {contextPercent === null ? (
                <span className="text-[11px]">待同步</span>
              ) : (
                <>
                  <span className="font-mono text-[11px] tabular-nums">{contextPercent}%</span>
                  <span
                    role="progressbar"
                    aria-label="上下文占比"
                    aria-valuenow={contextPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="inline-flex h-2 w-7 items-center rounded-full bg-muted p-[1.5px]"
                  >
                    <span
                      className={`h-full rounded-full transition-[width,background-color] duration-200 ${ctxBarTone}`}
                      style={{ width: `${Math.min(100, Math.max(0, contextPercent))}%` }}
                    />
                  </span>
                </>
              )}
              {hasDetails ? (
                <ChevronDown
                  className={`size-3.5 transition-transform duration-150 ${detailsOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              ) : null}
            </button>
          </div>

          {/* 次行：紧凑元信息芯片 */}
          {(project.nodeLabel || project.workspaceRoleLabel || project.branch) ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {(project.nodeLabel || project.workspaceRoleLabel) ? (
                <span className="inline-flex h-[21px] items-center rounded-md border border-border/75 bg-secondary/75 px-2 text-[11px] text-muted-foreground">
                  {[project.nodeLabel, project.workspaceRoleLabel].filter(Boolean).join(' · ')}
                </span>
              ) : null}
              {project.branch ? (
                <span className="inline-flex h-[21px] max-w-full items-center gap-1 rounded-md border border-border/75 bg-secondary/75 px-2 font-mono text-[11px] text-foreground/90">
                  <GitBranch className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">{project.branch}</span>
                </span>
              ) : null}
            </div>
          ) : null}

          {/* 目录路径（覆盖悬浮态收进详情以节省首屏高度） */}
          {!overlay && project.effectiveCwd ? (
            <button
              type="button"
              title={`点击复制：${project.effectiveCwd}`}
              onClick={handleCopyPath}
              className="group/path -mx-1 flex min-w-0 items-center justify-between gap-2 rounded-md px-1 py-0.5 text-left font-mono text-[11px] text-muted-foreground/85 transition-colors duration-150 hover:bg-accent/55 hover:text-foreground"
            >
              <span className="min-w-0 truncate select-text">{project.effectiveCwd}</span>
              <Copy
                className="size-3 shrink-0 opacity-60 transition-opacity duration-150 group-hover/path:opacity-100"
                aria-hidden="true"
              />
            </button>
          ) : null}
        </div>

        {/* 渐进披露：上下文明细 */}
        {detailsOpen && visibleDetails.length > 0 ? (
          <dl
            data-slot="board-project-details"
            className={
              embedded
                ? 'mx-3 mb-2.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-lg bg-secondary/55 px-3 py-2.5 text-[11.5px]'
                : 'grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-t border-border/70 bg-muted/30 px-3.5 py-2.5 text-[11.5px]'
            }
          >
            {visibleDetails.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd title={value} className="truncate text-right font-mono text-[11px] text-foreground select-text">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}

        {/* 待审批内联提示带：内嵌态采用内联圆角带，悬浮态自然贴合卡底 */}
        {approvals.length > 0 ? (
          <div className={embedded ? 'mx-3 mb-2.5 flex flex-col gap-1.5' : 'flex flex-col'}>
            {approvals.map((approval) => (
              <button
                key={approval.approvalId}
                type="button"
                data-slot="board-approval-strip"
                onClick={() => focusApproval(approval.approvalId)}
                className={
                  embedded
                    ? 'flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-amber/30 bg-amber/10 px-2.5 py-1.5 text-left text-xs text-amber transition-colors duration-150 hover:bg-amber/15 focus-visible:outline-2 focus-visible:outline-primary'
                    : 'flex w-full min-w-0 items-center justify-between gap-2 border-t border-amber/30 bg-amber/10 px-3.5 py-2 text-left text-xs text-amber transition-colors duration-150 hover:bg-amber/15 focus-visible:outline-2 focus-visible:outline-primary'
                }
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate font-medium">待审批 · {approval.toolName}</span>
                </span>
                <span className="shrink-0 rounded-md bg-primary px-2 py-0.5 text-[10.5px] font-medium text-primary-foreground">
                  去处理
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
