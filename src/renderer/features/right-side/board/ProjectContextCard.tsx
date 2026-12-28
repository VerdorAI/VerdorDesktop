/**
 * `[Renderer]` 实况看板固定首卡「工作区上下文卡片」（幽篁案头印）。
 *
 * @remarks
 * 对应设计与规范见 `design/0011`、`design/0009`、`spec/0007` 与 `spec/0008`；
 * 聚合项目名、节点/挂载角色、上下文占用微刻轨、运行元数据折叠详情、Git 分支清单及待审批直达警示条。
 */

import { useState } from 'react';
import type * as React from 'react';
import { ChevronDown, Copy, Folder, Layers, Minimize2, ShieldAlert } from 'lucide-react';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import type { LiveOverviewSnapshot } from '@/entities/live-overview';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveContextUsageSeverity } from '@/lib/contextUsageSeverity';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { GitStatusCard } from './GitStatusCard';
import { ProjectLandscape } from './ProjectLandscape';
import { useBoardRepositories } from './useBoardRepositories';

// ==============================
// 私有审批定位辅助
// ==============================

function focusApproval(approvalId: string) {
  const selector = `[data-approval-id="${CSS.escape(approvalId)}"]`;
  const target =
    document.querySelector<HTMLElement>(`[data-slot="approval-dock-item"]${selector}`) ??
    document.querySelector<HTMLElement>(selector);
  target?.scrollIntoView({ block: 'nearest' });
  target?.querySelector('button')?.focus({ preventScroll: true });
}

// ==============================
// 导出 Props 接口与工作区首卡组件
// ==============================

/**
 * {@link ProjectContextCard} 组件属性。
 */
export interface ProjectContextCardProps {
  /** 实况总览快照中的项目与上下文用量摘要。 */
  project: LiveOverviewSnapshot['project'];
  /** 实况总览快照中的 Git 状态摘要（可选）。 */
  git?: LiveOverviewSnapshot['git'];
  /** 所属右侧面板索引（用于分支点击跳转右侧 Git 面板）。 */
  paneIdx?: 0 | 1;
  /** 是否处于右侧栏内嵌分卡态。 */
  embedded?: boolean;
  /** 是否处于窄屏悬浮覆盖态。 */
  overlay?: boolean;
  /** 悬浮态当前宽度（像素）。 */
  floatingWidthPx?: number;
  /** 当前是否处于拖拽调宽激活态。 */
  draggingWidth?: boolean;
  /** 双击宽度拖拽手柄复位默认宽度回调。 */
  onResetFloatingWidth?: () => void;
  /** 覆盖态一键收束为微缩实况胶囊回调。 */
  onCollapseToPill?: () => void;
  /** 悬浮宽度拖拽按下事件回调。 */
  onFloatingWidthPointerDown?: (edge: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) => void;
  /** 悬浮宽度拖拽移动事件回调。 */
  onFloatingWidthPointerMove?: (event: React.PointerEvent<HTMLDivElement>) => void;
  /** 悬浮宽度拖拽释放事件回调。 */
  onFloatingWidthPointerUp?: (event: React.PointerEvent<HTMLDivElement>) => void;
  /** 悬浮宽度拖拽取消事件回调。 */
  onFloatingWidthPointerCancel?: () => void;
}

/**
 * `[Renderer]` 实况看板首张独立「工作区 Card」（幽篁案头印，`design/0011 v2`）。
 *
 * @remarks
 * 固定在看板首位不参与拖拽排序，提供双层柔雾水墨远山、`3px` 精密微刻上下文轨、
 * `VelvetCollapse` 上下文详情与可复制路径、无框项目分支清单以及底部待审批直达警示条；
 * 在覆盖态下右上角额外提供一键收束为 `36px` 微缩实况胶囊的轻盈入口。
 */
export function ProjectContextCard({
  project,
  git,
  paneIdx = 0,
  embedded = false,
  overlay = false,
  draggingWidth = false,
  onResetFloatingWidth,
  onCollapseToPill,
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
  const clampedPct = contextPercent === null ? 0 : Math.max(0, Math.min(100, contextPercent));
  const ctxSeverity = resolveContextUsageSeverity(contextPercent);
  const toneText =
    ctxSeverity === 'critical'
      ? 'text-destructive'
      : ctxSeverity === 'warning'
        ? 'text-amber'
        : 'text-emphasis';
  const toneFill =
    ctxSeverity === 'critical'
      ? 'bg-destructive'
      : ctxSeverity === 'warning'
        ? 'bg-amber'
        : 'bg-emphasis';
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
    ? 'rounded-lg board-card-embedded'
    : overlay
      ? 'rounded-xl board-card-overlay'
      : 'rounded-xl board-card-floating';

  return (
    <section
      data-slot="board-project-card"
      data-board-surface={embedded ? 'embedded' : overlay ? 'overlay' : 'column'}
      className={`@container relative min-w-0 text-card-foreground select-none ${surface}`}
    >
      {!embedded ? (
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
      ) : null}

      <div className="relative overflow-hidden rounded-[inherit]">
        <div className="relative px-3.5 pt-3.5 pb-3 @[327px]:px-4">
          <ProjectLandscape />

          <div
            className="relative flex items-center gap-2.5"
            onDoubleClick={overlay && onCollapseToPill ? onCollapseToPill : undefined}
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emphasis/10 text-emphasis">
              <Layers className="size-[17px]" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-[14.5px] leading-[1.32] font-semibold tracking-[-0.015em] text-foreground">
                {scope.projectName || project.name}
              </h3>
              {host ? (
                <p title={host} className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11.5px] leading-4 text-muted-foreground">
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-emphasis/75" />
                  <span className="truncate">{host}</span>
                </p>
              ) : null}
            </div>
            {overlay && onCollapseToPill ? (
              <button
                type="button"
                data-slot="floating-board-collapse-pill-btn"
                aria-label={t('board.collapseToPillAria')}
                title={t('board.collapseToPillTitle')}
                onClick={onCollapseToPill}
                className="relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
              >
                <Minimize2 className="size-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {/* 3px 精密微刻上下文轨 */}
          <div className="relative mt-3">
            <button
              type="button"
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen(!detailsOpen)}
              className="-mx-1.5 flex h-7 w-[calc(100%+0.75rem)] cursor-pointer items-center gap-2.5 rounded-md px-1.5 text-[11.5px] text-muted-foreground transition-colors duration-150 hover:bg-accent/55 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
            >
              <span className="shrink-0">{t('board.project.contextLabel')}</span>
              <span
                role="meter"
                aria-label={t('board.project.contextMeterAria')}
                aria-valuenow={contextPercent ?? undefined}
                aria-valuemin={0}
                aria-valuemax={100}
                data-context-severity={contextPercent === null ? undefined : ctxSeverity}
                className="relative h-[3px] flex-1 overflow-hidden rounded-full bg-muted-foreground/20"
              >
                <span
                  style={{ width: `${clampedPct}%` }}
                  className={`block h-full rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none ${toneFill}`}
                />
                <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex justify-evenly">
                  <span className="h-full w-px bg-card/75" />
                  <span className="h-full w-px bg-card/75" />
                  <span className="h-full w-px bg-card/75" />
                </span>
              </span>
              {contextPercent === null ? (
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                  {t('board.project.pendingSync')}
                </span>
              ) : (
                <code className={`shrink-0 font-mono text-[11.5px] font-medium tabular-nums ${toneText}`}>
                  {contextPercent}%
                </code>
              )}
              <ChevronDown
                aria-hidden="true"
                className={`size-3.5 shrink-0 opacity-65 transition-transform duration-150 ease-out motion-reduce:transition-none ${detailsOpen ? 'rotate-180' : ''}`}
              />
            </button>

            <VelvetCollapse open={detailsOpen} lazyMount>
              <div inert={!detailsOpen} className="pt-2">
                <div className="rounded-lg bg-muted/38 px-2.5 py-2">
                  <dl
                    data-slot="board-project-details"
                    className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[11.5px]"
                  >
                    {details.map(([label, value]) => (
                      <div key={label} className="contents">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd title={value} className="truncate text-right font-mono text-foreground/90 select-text tabular-nums">
                          {value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {effectiveCwd ? (
                    <button
                      type="button"
                      title={t('board.project.copyWorkdirTitle', { path: effectiveCwd })}
                      aria-label={t('board.project.copyWorkdirAria')}
                      onClick={copyPath}
                      className="mt-2 flex w-full cursor-pointer items-center gap-1.5 rounded-md bg-card/85 px-2 py-1 font-mono text-[11px] text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <Folder aria-hidden="true" className="size-3.5 shrink-0" />
                      <span dir="rtl" className="flex-1 truncate text-left select-text">
                        <bdi>{effectiveCwd}</bdi>
                      </span>
                      <Copy aria-hidden="true" className="size-3 shrink-0" />
                    </button>
                  ) : null}
                </div>
              </div>
            </VelvetCollapse>
          </div>

          {git ? <GitStatusCard git={git} scope={scope} paneIdx={paneIdx} embedded={embedded} /> : null}
        </div>

        {approvals.length > 0 ? (
          <div className="flex flex-col border-t border-amber/25">
            {approvals.map((approval) => (
              <button
                key={approval.approvalId}
                type="button"
                data-slot="board-approval-strip"
                onClick={() => focusApproval(approval.approvalId)}
                className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-2 bg-amber/10 px-3.5 py-2 text-left text-xs text-amber transition-colors duration-150 hover:bg-amber/16 focus-visible:outline-2 focus-visible:outline-primary"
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
      </div>
    </section>
  );
}
