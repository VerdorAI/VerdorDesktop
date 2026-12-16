/**
 * `[Renderer]` 宿主托管的扩展高风险写操作审批横幅（`spec/0005 §4.2` & `plan/0063` Wave 4）。
 *
 * @remarks
 * 本审批通道完全独立于对话 AI 工具审批与自动通过模式，确保任何扩展发起的文件修改、
 * 代码暂存/提交、工作副本创建或受控投递请求，必须经过用户显式批准方可执行。
 */

import * as React from 'react';
import { Check, ShieldAlert, X } from 'lucide-react';
import type { PluginActionApprovalDto } from '@shared/types/index';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出组件属性与实现
// ==============================

export interface PluginActionApprovalBannerProps {
  /** 待处理的扩展操作审批请求列表。 */
  readonly approvals: readonly PluginActionApprovalDto[];
  readonly className?: string;
}

/**
 * 渲染当前聚焦的扩展写操作审批请求（固定聚焦项防队首抢占，复用现有输入舱顶部 Dock 槽位）。
 */
export const PluginActionApprovalBanner: React.FC<PluginActionApprovalBannerProps> = ({
  approvals,
  className,
}) => {
  const resolvePluginApproval = usePluginStore((s) => s.resolvePluginApproval);
  const refreshPendingApprovals = usePluginStore((s) => s.refreshPendingApprovals);
  const pushToast = useUiStore((s) => s.pushToast);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [pinnedApprovalId, setPinnedApprovalId] = React.useState<string | null>(null);

  // 固定用户正在阅读的审批项：新到达的审批仅追加到队列尾部，不会抢占正在审阅的条目。
  const active = React.useMemo(() => {
    if (approvals.length === 0) return null;
    if (pinnedApprovalId) {
      const pinned = approvals.find((item) => item.approvalId === pinnedApprovalId);
      if (pinned) return pinned;
    }
    return approvals[0] ?? null;
  }, [approvals, pinnedApprovalId]);

  React.useEffect(() => {
    if (active && active.approvalId !== pinnedApprovalId) {
      setPinnedApprovalId(active.approvalId);
    } else if (!active && pinnedApprovalId !== null) {
      setPinnedApprovalId(null);
    }
  }, [active, pinnedApprovalId]);

  if (!active) return null;

  const isBusy = busyId === active.approvalId;

  const handleResolve = async (approve: boolean) => {
    if (isBusy) return;
    setBusyId(active.approvalId);
    try {
      const res = await resolvePluginApproval({
        approvalId: active.approvalId,
        approve,
        reason: approve ? '' : '用户拒绝了该扩展操作请求',
      });
      if (!res || !res.approval.approvalId) {
        pushToast('当前设备暂不支持处理该扩展操作确认', 'warning');
        void refreshPendingApprovals();
        return;
      }
      pushToast(
        approve
          ? `已批准扩展「${active.pluginDisplayName}」的操作请求`
          : `已拒绝扩展「${active.pluginDisplayName}」的操作请求`,
        approve ? 'info' : 'warning',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '提交扩展操作确认失败', 'error');
      void refreshPendingApprovals();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      data-slot="plugin-action-approval-banner"
      data-approval-id={active.approvalId}
      className={cn('space-y-2 px-3 py-2.5 text-[12px] select-none', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <ShieldAlert
            className="mt-0.5 size-4 shrink-0 text-[var(--verdor-amber)]"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
              <span>扩展操作确认</span>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                {active.pluginDisplayName || active.pluginId}
              </span>
              <span className="rounded bg-[var(--verdor-amber)]/15 px-1.5 py-0.5 text-[11px] font-medium text-[var(--verdor-amber)]">
                {formatPluginActionKind(active.actionKind)}
              </span>
              {approvals.length > 1 ? (
                <span className="text-[11px] text-muted-foreground">
                  另有 {approvals.length - 1} 项待确认
                </span>
              ) : null}
            </div>
            <div className="break-words text-[12px] leading-snug text-muted-foreground select-text">
              {active.targetSummary || '请求执行受保护的写入操作'}
              {active.reason ? ` · ${active.reason}` : ''}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={isBusy}
            data-slot="plugin-approval-deny-btn"
            onClick={() => void handleResolve(false)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[12px] text-muted-foreground cursor-pointer hover:text-foreground disabled:opacity-50"
          >
            <X className="size-3.5" aria-hidden="true" />
            <span>拒绝</span>
          </button>
          <button
            type="button"
            disabled={isBusy}
            data-slot="plugin-approval-approve-btn"
            onClick={() => void handleResolve(true)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-primary bg-primary px-2.5 text-[12px] font-medium text-primary-foreground cursor-pointer hover:opacity-90 disabled:opacity-50"
          >
            <Check className="size-3.5" aria-hidden="true" />
            <span>批准执行</span>
          </button>
        </div>
      </div>

      {active.previewDiff ? (
        <details className="rounded-md border border-border bg-background/80 px-2.5 py-1.5 text-[11.5px]">
          <summary className="cursor-pointer select-none text-muted-foreground hover:text-foreground">
            查看变更预览
          </summary>
          <pre className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-foreground select-text">
            {active.previewDiff}
          </pre>
        </details>
      ) : null}
    </div>
  );
};

// ==============================
// 私有操作类型中文映射辅助
// ==============================

function formatPluginActionKind(kind: string): string {
  switch (kind) {
    case 'workspace_edit':
      return '修改项目文件';
    case 'git_stage':
      return '暂存代码变更';
    case 'git_commit':
      return '创建代码提交';
    case 'git_worktree_create':
      return '创建独立工作目录';
    case 'session_deliver':
      return '向对话发送内容';
    default:
      return '受保护操作';
  }
}
