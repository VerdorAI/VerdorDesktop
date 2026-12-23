import { useState } from 'react';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import type * as React from 'react';
import { ChevronDown, Copy, Folder, Layers, ShieldAlert } from 'lucide-react';
import { ResizeHandle } from '@/components/ui/resize-handle';
import type { LiveOverviewSnapshot } from '@/entities/live-overview';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { GitStatusCard } from './GitStatusCard';
import { ProjectLandscape } from './ProjectLandscape';
import { useBoardRepositories } from './useBoardRepositories';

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
  git?: LiveOverviewSnapshot['git'];
  paneIdx?: 0 | 1;
  embedded?: boolean;
  overlay?: boolean;
  floatingWidthPx?: number;
  draggingWidth?: boolean;
  onResetFloatingWidth?: () => void;
  onFloatingWidthPointerDown?: (edge: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerMove?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerUp?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onFloatingWidthPointerCancel?: () => void;
}

export function ProjectContextCard({
  project,
  git,
  paneIdx = 0,
  embedded = false,
  overlay = false,
  floatingWidthPx,
  draggingWidth = false,
  onResetFloatingWidth,
  onFloatingWidthPointerDown,
  onFloatingWidthPointerMove,
  onFloatingWidthPointerUp,
  onFloatingWidthPointerCancel,
}: ProjectContextCardProps) {
  const { t, locale } = useAppTranslation('rightSide');
  const approvals = useSessionStore((state) => state.view.pendingApprovals);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const scope = useBoardRepositories();
  const role =
    scope.repos.length > 1
      ? t('board.project.projectsCount', { count: scope.repos.length })
      : project.workspaceRoleLabel;
  const host = [project.nodeLabel, role].filter(Boolean).join(' · ');
  const { contextPercent, effectiveCwd } = project;
  const filled = Math.round((contextPercent ?? 0) * 32 / 100);
  const tone = (contextPercent ?? 0) >= 90 ? 'text-destructive' : (contextPercent ?? 0) >= 75 ? 'text-amber' : 'text-primary';
  const rulesSep = locale === 'zh-CN' ? '、' : ', ';
  const details = [
    [t('board.project.detailRules'), project.instructionFiles.join(rulesSep)],
    [t('board.project.detailEngine'), project.harnessLabel],
    [t('board.project.detailModel'), project.modelLabel],
    [t('board.project.detailContextUsage'), project.tokensLabel],
    [t('board.project.detailEstimatedCost'), project.costLabel],
  ].filter(([, value]) => value);

  async function copyPath() {
    if (!effectiveCwd) return;
    try {
      await navigator.clipboard.writeText(effectiveCwd);
      useUiStore.getState().pushToast(t('board.project.copiedWorkdir'));
    } catch {
      useUiStore.getState().pushToast(t('board.project.copyWorkdirFailed'));
    }
  }

  const surface = embedded
    ? 'bg-transparent'
    : overlay
      ? 'rounded-lg border border-border bg-card/98 shadow-[var(--shadow-float-panel)]'
      : 'rounded-lg border border-border bg-card shadow-sm';

  return (
    <section
      data-slot="board-project-card"
      data-board-surface={embedded ? 'embedded' : overlay ? 'overlay' : 'column'}
      className={`@container relative min-w-0 text-card-foreground select-none ${surface}`}
    >
      {!embedded ? (
        <>
          <ResizeHandle
            orientation="vertical"
            active={draggingWidth}
            data-slot="floating-board-width-handle-left"
            aria-label={t('board.project.resizeWidthAria')}
            title={t('board.project.resizeWidthTitle')}
            onPointerDown={(event) => onFloatingWidthPointerDown?.('left', event)}
            onPointerMove={onFloatingWidthPointerMove}
            onPointerUp={onFloatingWidthPointerUp}
            onPointerCancel={onFloatingWidthPointerCancel}
            onLostPointerCapture={onFloatingWidthPointerCancel}
            onDoubleClick={onResetFloatingWidth}
            pillClassName="h-10"
            className="absolute top-2 bottom-2 -left-1.5 z-[var(--z-local-float)] w-2.5"
          />
          {floatingWidthPx ? (
            <span
              data-slot="floating-board-width-chip"
              className={`pointer-events-none absolute -top-2.5 left-2.5 z-[var(--z-local-float)] rounded-full border border-primary/30 bg-popover px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-primary shadow-sm transition-opacity duration-150 ${draggingWidth ? 'opacity-100' : 'opacity-0'}`}
            >
              {floatingWidthPx}px
            </span>
          ) : null}
        </>
      ) : null}
      <div className="relative overflow-hidden rounded-[inherit] px-[13px] pt-[17px] pb-3 @[327px]:px-4">
        <ProjectLandscape />
        <div className="relative flex items-center gap-[9px] @[327px]:gap-[11px]">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-primary/15 bg-primary/10 text-primary">
            <Layers className="size-[21px]" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-[15px] leading-[1.35] font-semibold tracking-[-0.25px]">{scope.projectName || project.name}</h3>
            {host ? <p title={host} className="mt-[3px] truncate text-[11px] leading-4 text-muted-foreground">{host}</p> : null}
          </div>
        </div>
        <div className="relative mt-3 -mb-0.5">
          <button type="button" aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)} className="-mx-1.5 flex h-[29px] w-[calc(100%+0.75rem)] cursor-pointer items-center gap-2.5 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-primary">
            {t('board.project.contextLabel')}
            <span role="meter" aria-label={t('board.project.contextMeterAria')} aria-valuenow={contextPercent ?? undefined} aria-valuemin={0} aria-valuemax={100} className={`flex h-2.5 flex-1 items-center gap-[3px] ${tone}`}>
              {Array.from({ length: 32 }, (_, i) => (
                <span key={i} className={`flex-1 rounded-[1px] ${i < filled ? 'h-2.5 bg-current' : 'h-2 bg-muted-foreground/25'}`} />
              ))}
            </span>
            {contextPercent === null ? t('board.project.pendingSync') : <code className={tone}>{contextPercent}%</code>}
            <ChevronDown aria-hidden="true" className={`size-3.5 transition-transform duration-150 ease-out ${detailsOpen ? 'rotate-180' : ''}`} />
          </button>
          <VelvetCollapse open={detailsOpen} lazyMount>
          <div inert={!detailsOpen}>
          <dl data-slot="board-project-details" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-[7px] pt-2.5 text-xs">
            {details.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd title={value} className="truncate text-right select-text">{value}</dd>
              </div>
            ))}
          </dl>
          {effectiveCwd ? (
            <button
              type="button"
              title={t('board.project.copyWorkdirTitle', { path: effectiveCwd })}
              aria-label={t('board.project.copyWorkdirAria')}
              onClick={copyPath}
              className="mt-[11px] flex w-full items-center gap-2 rounded-md bg-muted/50 px-1.5 py-[5px] font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Folder aria-hidden="true" className="size-3.5 shrink-0" />
              <span dir="rtl" className="flex-1 truncate text-left select-text"><bdi>{effectiveCwd}</bdi></span>
              <Copy aria-hidden="true" className="size-[13px] shrink-0" />
            </button>
          ) : null}
          </div>
          </VelvetCollapse>
        </div>
        {git ? <GitStatusCard git={git} scope={scope} paneIdx={paneIdx} /> : null}
      </div>
      {approvals.length > 0 ? (
        <div className={embedded ? 'mx-3 mb-2.5 flex flex-col gap-1.5' : 'flex flex-col overflow-hidden rounded-b-[inherit]'}>
          {approvals.map((approval) => (
            <button
              key={approval.approvalId}
              type="button"
              data-slot="board-approval-strip"
              onClick={() => focusApproval(approval.approvalId)}
              className={`flex w-full min-w-0 items-center justify-between gap-2 border-amber/30 bg-amber/10 text-left text-xs text-amber transition-colors duration-150 hover:bg-amber/15 focus-visible:outline-2 focus-visible:outline-primary ${embedded ? 'rounded-lg border px-2.5 py-1.5' : 'border-t px-3.5 py-2'}`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate font-medium">
                  {t('board.project.pendingApproval', { tool: approval.toolName })}
                </span>
              </span>
              <span className="shrink-0 rounded-md bg-primary px-2 py-0.5 text-[10.5px] font-medium text-primary-foreground">
                {t('board.project.handleApproval')}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
