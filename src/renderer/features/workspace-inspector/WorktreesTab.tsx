/**
 * `[Renderer]` 工作区独立检查器「Worktree」标签页（列表浏览、快捷建聊与隔离目录清理，对应 `design/0016`）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { useNavigate } from '@tanstack/react-router';
import { AlertCircle, GitBranch, MessageSquarePlus, RefreshCw, Trash2 } from 'lucide-react';
import { AsyncActionButton, EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { evaluateHarnessFeature } from '@/entities/harness/capabilities';
import { extractProjectName, truncatePath } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link WorktreesTab} 组件属性。
 */
export interface WorktreesTabProps {
  /** 可选附加根容器类名。 */
  className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 工作区独立检查器中的 Git Worktree 管理标签页。
 *
 * @remarks
 * 依赖 TanStack Router（`useNavigate`）及 `workspaceStore` / `sessionStore` / `connectionStore`：
 * - **能力降级横幅**：基于 `evaluateHarnessFeature(..., 'worktreeIsolation')` 检查当前 Harness 是否原生支持隔离 Worktree，
 *   不支持时以状态条诚实提示退化行为；
 * - **快捷切换与清理**：支持在任意 Worktree 路径下快速打开新对话草稿，并对已绑定会话的非主工作区隔离 Worktree 提供清理操作
 *   （当工作树存在未提交改动时传递 `forceDirtyWorktree: true` 并在清理完成后自动刷新工作区 Git 状态）。
 *
 * @param props - 组件属性 {@link WorktreesTabProps}
 * @returns Git Worktree 列表与管理视图元素
 */
export const WorktreesTab: React.FC<WorktreesTabProps> = ({ className }) => {
  const navigate = useNavigate();
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const loadingGit = useWorkspaceStore((s) => s.loadingGit);
  const loadWorkspaceGit = useWorkspaceStore((s) => s.loadWorkspaceGit);
  const setWorkspaceRoot = useWorkspaceStore((s) => s.setWorkspaceRoot);

  const session = useSessionStore((s) => s.view.session);
  const sessions = useSessionStore((s) => s.sessions);
  const sessionCaps = useSessionStore((s) => s.view.capabilities);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const deleteSession = useSessionStore((s) => s.deleteSession);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const harnesses = useConnectionStore((s) => s.connection.harnesses);

  const targetRoot = session?.workspaceRoot || workspaceRoot;

  const activeHarness = React.useMemo(
    () => harnesses.find((h) => h.kind === session?.harnessKind) ?? null,
    [harnesses, session?.harnessKind],
  );

  const worktreeEval = React.useMemo(
    () => evaluateHarnessFeature(activeHarness ?? sessionCaps, 'worktreeIsolation'),
    [activeHarness, sessionCaps],
  );

  const [actionError, setActionError] = React.useState<string | null>(null);

  const handleOpenInWorktree = (wtPath: string) => {
    openNewSessionDraft(wtPath);
    setWorkspaceRoot(wtPath);
    if (activeNodeId) {
      void navigate({
        to: '/nodes/$nodeId',
        params: { nodeId: activeNodeId },
      });
    }
  };

  const handleCleanupWorktreeSession = async (sessionId: string, dirty: boolean) => {
    setActionError(null);
    const ownedSession =
      sessions.find((s) => s.sessionId === sessionId) ??
      (session?.sessionId === sessionId ? session : undefined);
    const removedWtPath = ownedSession?.worktreePath || '';
    const fallbackRoot =
      ownedSession?.workspaceRoot && ownedSession.workspaceRoot !== removedWtPath
        ? ownedSession.workspaceRoot
        : '';
    try {
      await deleteSession({
        sessionId,
        cleanupWorktree: true,
        forceDirtyWorktree: dirty,
      });
      const refreshRoot =
        removedWtPath && targetRoot === removedWtPath ? fallbackRoot : targetRoot;
      if (refreshRoot && refreshRoot !== removedWtPath) {
        await loadWorkspaceGit(refreshRoot);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={cn('space-y-3.5', className)}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-[12.5px] text-muted-foreground">
          共 <span className="font-mono text-foreground tabular">{worktrees.length}</span> 个独立工作目录
        </div>
        <AsyncActionButton
          variant="ghost"
          size="icon-sm"
          loading={loadingGit}
          disabled={!targetRoot}
          aria-label="刷新独立工作目录列表"
          title="刷新独立工作目录"
          onClick={async () => {
            if (targetRoot) await loadWorkspaceGit(targetRoot);
          }}
        >
          <RefreshCw className="size-3.5" strokeWidth={1.75} />
        </AsyncActionButton>
      </div>

      {/* Harness 隔离 Worktree 能力诚实降级提示条 */}
      {!worktreeEval.supported && worktreeEval.reason ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-border bg-muted/55 px-3 py-2.5 text-[12px] leading-relaxed text-muted-foreground"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
          <span>{worktreeEval.reason}</span>
        </div>
      ) : null}

      {actionError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive">
          {presentError(actionError).message}
        </div>
      ) : null}

      {worktrees.length === 0 ? (
        <EmptyState
          compact
          bordered
          title="暂无独立工作目录"
          description={
            targetRoot
              ? '当前仓库尚未创建额外的独立工作目录，或正在读取状态。'
              : '选择一个项目工作区后即可查看并管理独立工作目录。'
          }
        />
      ) : (
        <div className="space-y-2.5">
          {worktrees.map((wt) => {
            const isCurrentSessionWt =
              Boolean(session?.worktreePath && session.worktreePath === wt.path) ||
              Boolean(session?.effectiveCwd && session.effectiveCwd === wt.path);

            const boundSession = sessions.find((s) => s.worktreePath === wt.path);

            return (
              <div
                key={wt.path}
                className={cn(
                  'rounded-lg border p-3.5 tx-fast',
                  isCurrentSessionWt
                    ? 'border-emphasis/40 bg-background/70'
                    : 'border-border bg-card',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <GitBranch
                      className={cn(
                        'size-3.5 shrink-0',
                        isCurrentSessionWt ? 'text-emphasis' : 'text-muted-foreground',
                      )}
                      strokeWidth={1.75}
                    />
                    <span className="truncate font-mono text-[13px] font-medium text-foreground">
                      {wt.branch || extractProjectName(wt.path)}
                    </span>
                  </div>

                  <span
                    className={cn(
                      'shrink-0 text-[12px]',
                      isCurrentSessionWt
                        ? 'font-medium text-emphasis'
                        : wt.dirty
                          ? 'text-amber'
                          : 'text-muted-foreground',
                    )}
                  >
                    {isCurrentSessionWt ? '当前对话' : wt.dirty ? '有未提交改动' : '洁净'}
                  </span>
                </div>

                <div
                  className="mt-1 truncate font-mono text-[11.5px] text-muted-foreground"
                  title={wt.path}
                >
                  {wt.isMain ? '主工作区 · ' : ''}
                  {truncatePath(wt.path, 46)}
                  {wt.headCommit ? ` · ${wt.headCommit.slice(0, 7)}` : ''}
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2.5 text-[12px]"
                    onClick={() => handleOpenInWorktree(wt.path)}
                  >
                    <MessageSquarePlus className="size-3.5" strokeWidth={1.75} />
                    在此开启对话
                  </Button>

                  {!wt.isMain && boundSession ? (
                    <AsyncActionButton
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2.5 text-[12px] text-muted-foreground hover:text-destructive"
                      loadingText="清理中…"
                      onClick={() => handleCleanupWorktreeSession(boundSession.sessionId, wt.dirty)}
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.75} />
                      清理独立工作目录
                    </AsyncActionButton>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
WorktreesTab.displayName = 'WorktreesTab';
