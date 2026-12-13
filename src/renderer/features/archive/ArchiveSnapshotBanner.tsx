import * as React from 'react';
import type { ArchiveGitMountSnapshot__Output as Mount, GetSessionArchiveSnapshotResponse__Output as Response, SessionSummary__Output as Session } from '@shared/types/index';
import { DiffViewer } from '@/components/common/DiffViewer';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { presentError } from '@/lib/presentError';
import { useArchiveStore } from '@/stores/archive.store';
import { useArchiveActions } from './ArchiveProvider';

/** 只读归档历史也可由深链接直接进入，不依赖归档箱是否展开。 */
export function useArchivedSession(sessionId?: string | null, summary?: Session | null) {
  const archived = useArchiveStore((s) => s.items.find((item) => item.sessionId === sessionId));
  return archived ?? (summary?.sessionId === sessionId && Number(summary?.archivedUnixMs) ? summary : null);
}

function useSnapshot(sessionId: string, mountKey?: string) {
  const [result, setResult] = React.useState<Response>();
  const [error, setError] = React.useState('');
  const getSnapshot = useArchiveStore((s) => s.getSnapshot);
  React.useEffect(() => {
    let active = true;
    void getSnapshot(sessionId, mountKey !== undefined, mountKey).then(
      (value) => { if (active) setResult(value); },
      (reason) => { if (active) setError(presentError(reason).message); },
    );
    return () => { active = false; };
  }, [getSnapshot, sessionId, mountKey]);
  return { result, error };
}

/** 单挂载按需读取两层补丁，绝不回退到当前工作区 Git 数据。 */
function ArchivedDiff({ sessionId, mount, close }: { sessionId: string; mount: Mount; close: () => void }) {
  const { result, error } = useSnapshot(sessionId, mount.mountKey);
  const layers = [
    ['已提交', result?.committedPatches[mount.mountKey], mount.hasCommittedPatch],
    ['未提交', result?.uncommittedPatches[mount.mountKey], mount.hasUncommittedPatch],
  ] as const;
  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogContent className="ml-auto flex h-full max-w-3xl flex-col">
      <DialogHeader>
        <DialogTitle>封存差异 · {mount.mountAlias || mount.mountKey}</DialogTitle>
        <DialogDescription>仅显示归档时的补丁，不含当前工作区变更。</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto text-xs">
        {!result ? error || '正在读取封存补丁…' : layers.map(([title, diff, expected]) => (
          <section key={title}>
            <h4 className="mb-2 font-medium">{title}</h4>
            {diff ? <DiffViewer diff={diff} /> : expected ? '补丁不可用，无法显示完整差异' : '无封存变更'}
          </section>
        ))}
      </div>
    </DialogContent>
  </Dialog>;
}

export function ArchiveSnapshotBanner({ session }: { session: Session }) {
  const { result, error } = useSnapshot(session.sessionId);
  const snapshot = result?.snapshot;
  const [selected, setSelected] = React.useState<Mount>();
  const { restore, reclaim } = useArchiveActions();
  // 释放能力由当前设备单独声明；旧服务只有归档箱时不暴露删除目录的操作。
  const reclaimSupported = result?.reclaimSupported === true;
  const mounts = snapshot?.gitMounts ?? [];
  const missing = mounts.some((m) => m.currentWorktreeState === 'ARCHIVE_WORKTREE_STATE_RECLAIMED');
  const canRelease = reclaimSupported && session.archiveWorktreeState === 'ARCHIVE_WORKTREE_STATE_PRESENT' &&
    mounts.some((m) => m.isWorktree) && !missing && !mounts.some((m) => m.skippedLargeFiles.length);
  return <section aria-label="归档现场快照" className="mx-4 mt-3 max-h-[35%] shrink-0 space-y-2 overflow-auto rounded-xl border border-border bg-card p-3 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <strong className="mr-auto truncate">已归档 · {snapshot?.frozenTitle || session.title}</strong>
      {canRelease && <Button size="sm" variant="outline" onClick={() => void reclaim(session)}>释放工作树空间</Button>}
      <Button size="sm" onClick={() => void restore(missing ? { ...session, archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED' } : session)}>恢复对话</Button>
    </div>
    <p className="text-muted-foreground">{new Date(Number(snapshot?.archivedUnixMs || session.archivedUnixMs)).toLocaleString()} · 历史只读，发送前将恢复对话</p>
    {!snapshot ? error || (result ? '暂无归档快照' : '正在加载快照…') : <>
      <p>{snapshot.turnCount} 轮 · {snapshot.messageCount} 条消息 · {snapshot.archivedSubsessionCount} 个子对话 {snapshot.frozenTags.map((tag) => `#${tag.name}`).join(' ')}</p>
      <p className="line-clamp-2 select-text">{snapshot.lastAssistantExcerpt}</p>
      {mounts.map((mount) => <div key={mount.mountKey}>
        <button type="button" disabled={!mount.mountKey} onClick={() => setSelected(mount)}
          className="cursor-pointer rounded-lg bg-muted px-2 py-1.5 text-left hover:bg-accent">
          {mount.mountAlias || mount.mountKey} · {mount.worktreeBranch || mount.headCommit.slice(0, 7)} · {mount.mainBranch}@{mount.mergeBaseCommit.slice(0, 7)} · +{mount.aheadCount} 提交 · {mount.changedFiles.length} 个文件 · 查看封存差异
        </button>
        {mount.skippedLargeFiles.length > 0 && <p>未封存大文件：{mount.skippedLargeFiles.join('、')}</p>}
      </div>)}
    </>}
    {selected && <ArchivedDiff sessionId={session.sessionId} mount={selected} close={() => setSelected(undefined)} />}
  </section>;
}
