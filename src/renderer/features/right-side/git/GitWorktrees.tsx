import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useProgressiveCount, useSafeDeferredValue } from '@/lib/asyncRender';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

const button = 'rounded px-2 py-1 hover:bg-accent disabled:opacity-40';

export function GitWorktrees({ root, onInspect }: { root: string; onInspect: (path: string | null) => void }) {
  const worktrees = useWorkspaceStore((state) => state.worktrees);
  const deferredWorktrees = useSafeDeferredValue(worktrees);
  const visibleWorktreeCount = useProgressiveCount(deferredWorktrees.length, {
    initialBatch: 30,
    stepBatch: 50,
    resetKey: root,
  });
  const renderedWorktrees = React.useMemo(
    () =>
      visibleWorktreeCount >= deferredWorktrees.length
        ? deferredWorktrees
        : deferredWorktrees.slice(0, visibleWorktreeCount),
    [deferredWorktrees, visibleWorktreeCount],
  );
  const [branch, setBranch] = React.useState('');
  const [baseRef, setBaseRef] = React.useState('');
  const [path, setPath] = React.useState('');
  const [pending, setPending] = React.useState(false);
  const [confirm, setConfirm] = React.useState<string | null>(null);
  const navigate = useNavigate();
  const primaryRoot = worktrees.find((item) => item.isMain)?.path || root;

  const run = async (action: () => Promise<unknown>) => {
    setPending(true);
    try { await action(); }
    catch (err) { useUiStore.getState().pushToast(String(err), 'error'); }
    finally { setPending(false); }
  };

  return (
    <div className="min-h-0 flex-1 overflow-auto p-2 text-xs">
      <form className="space-y-1.5 border-b border-border pb-2" onSubmit={(event) => {
        event.preventDefault();
        if (!branch.trim() || pending) return;
        void run(async () => {
          await useWorkspaceStore.getState().createWorktree({
            workspaceRoot: primaryRoot, branch: branch.trim(), baseRef: baseRef.trim() || undefined, path: path.trim() || undefined,
          });
          setBranch(''); setBaseRef(''); setPath('');
          useUiStore.getState().pushToast('已创建独立工作目录');
        });
      }}>
        <label className="block">新分支<input value={branch} onChange={(event) => setBranch(event.target.value)} required
          className="mt-1 w-full rounded border border-border bg-background px-2 py-1" /></label>
        <label className="block">基准引用<input value={baseRef} onChange={(event) => setBaseRef(event.target.value)} placeholder="HEAD"
          className="mt-1 w-full rounded border border-border bg-background px-2 py-1" /></label>
        <label className="block">目标目录（可选）<input value={path} onChange={(event) => setPath(event.target.value)}
          className="mt-1 w-full rounded border border-border bg-background px-2 py-1" /></label>
        <button type="submit" className={button + ' bg-primary/10 text-primary'} disabled={pending || !branch.trim()}>创建独立工作目录</button>
      </form>
      {renderedWorktrees.map((item) => (
        <section key={item.path} className="space-y-1 border-b border-border py-2">
          <div className="flex items-center gap-1">
            <strong className="min-w-0 flex-1 truncate font-mono text-[length:var(--code-font-size)]">{item.branch || item.headCommit.slice(0, 7)}</strong>
            <span className="shrink-0 text-muted-foreground">{item.isMain ? '主仓' : item.dirty ? '有改动' : '干净'}</span>
          </div>
          <p className="truncate font-mono text-[length:var(--code-font-size)] text-muted-foreground" title={item.path}>{item.path}</p>
          <div className="flex flex-wrap gap-1">
            <button type="button" className={button} onClick={() => onInspect(item.path)}>查看变更</button>
            <button type="button" className={button} disabled={pending} onClick={() => void run(async () => {
              const sessions = useSessionStore.getState();
              const connection = useConnectionStore.getState();
              const harness = sessions.view.session?.harnessKind ?? connection.connection.harnesses.find((h) => h.available)?.kind ?? 'HARNESS_KIND_BAMBOO';
              const created = await sessions.createSession({
                workspaceRoot: primaryRoot, harnessKind: harness,
                ...(item.isMain ? {} : { worktreeMode: 'WORKTREE_MODE_EXISTING', worktreeBranch: item.path }),
              });
              if (connection.activeNodeId) {
                React.startTransition(() => {
                  void navigate({
                    to: '/nodes/$nodeId/sessions/$sessionId',
                    params: { nodeId: connection.activeNodeId!, sessionId: created.sessionId },
                  });
                });
              }
              useWorkspaceStore.getState().setGitTargetRoot(null);
            })}>在此开启对话</button>
            {!item.isMain && <button type="button" className={button + ' text-destructive'} disabled={pending}
              onClick={() => {
                if (item.dirty && confirm !== item.path) { setConfirm(item.path); return; }
                void run(async () => {
                  const removed = await useWorkspaceStore.getState().removeWorktree({
                    workspaceRoot: primaryRoot, worktreePath: item.path, force: item.dirty,
                  });
                  if (!removed) throw new Error('移除独立工作目录失败');
                  setConfirm(null);
                  useUiStore.getState().pushToast('已移除独立工作目录');
                });
              }}>{confirm === item.path ? '强制删除并丢弃改动' : '移除'}</button>}
            {confirm === item.path && <button type="button" className={button} onClick={() => setConfirm(null)}>取消</button>}
          </div>
        </section>
      ))}
    </div>
  );
}
