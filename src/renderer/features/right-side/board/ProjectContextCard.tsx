import { FolderOpen, ShieldAlert } from 'lucide-react';
import type { LiveOverviewSnapshot } from '@/entities/live-overview';
import { useSessionStore } from '@/stores/session.store';
import { BoardCard, boardActionClass } from './BoardCard';

function focusApproval(approvalId: string) {
  const selector = `[data-approval-id="${CSS.escape(approvalId)}"]`;
  const target = document.querySelector<HTMLElement>(`[data-slot="approval-dock-item"]${selector}`)
    ?? document.querySelector<HTMLElement>(selector);
  target?.scrollIntoView({ block: 'nearest' });
  target?.querySelector('button')?.focus({ preventScroll: true });
}

export function ProjectContextCard({ project }: { project: LiveOverviewSnapshot['project'] }) {
  const approvals = useSessionStore((state) => state.view.pendingApprovals);
  const { contextPercent } = project;
  return (
    <BoardCard icon={FolderOpen} title={project.name}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="shrink-0">上下文</span>
        {contextPercent === null ? <span>暂无占用数据</span> : (
          <>
            <div role="progressbar" aria-label="上下文占比" aria-valuenow={contextPercent}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: `${contextPercent}%` }} />
            </div>
            <span className="tabular-nums">{contextPercent}%</span>
          </>
        )}
      </div>
      <p className="mt-1.5 truncate text-xs text-muted-foreground">
        {[project.nodeLabel, project.workspaceRoleLabel, project.branch].filter(Boolean).join(' · ')}
      </p>
      {project.effectiveCwd && <p title={project.effectiveCwd} className="truncate font-mono text-xs text-muted-foreground">{project.effectiveCwd}</p>}
      {(project.harnessLabel || project.modelLabel || project.tokensLabel || project.instructionFiles.length > 0) && (
        <details className="mt-1.5 text-xs text-muted-foreground">
          <summary className="cursor-pointer py-1 hover:text-foreground">运行详情</summary>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pt-1">
            {[
              ['Harness', project.harnessLabel],
              ['模型', project.modelLabel],
              ['指令来源', project.instructionFiles.join('、')],
              ['Token', project.tokensLabel],
              ['费用', project.costLabel],
            ].filter(([, value]) => value).map(([label, value]) => (
              <div key={label} className="contents">
                <dt>{label}</dt><dd title={value} className="truncate text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {approvals.map((approval) => (
        <button key={approval.approvalId} type="button"
          className={`${boardActionClass} mt-1 flex w-full justify-start text-amber`}
          onClick={() => focusApproval(approval.approvalId)}>
          <ShieldAlert className="size-3.5 shrink-0" />
          <span className="truncate">待审批 · {approval.toolName}</span>
        </button>
      ))}
    </BoardCard>
  );
}
