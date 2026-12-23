import * as React from 'react';
import type { ArchiveGitMountSnapshot__Output as Mount, GetSessionArchiveSnapshotResponse__Output as Response, SessionSummary__Output as Session } from '@shared/types/index';
import { DiffViewer } from '@/components/common/DiffViewer';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAppTranslation } from '@/i18n/useAppTranslation';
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
  const { t } = useAppTranslation('chat');
  const { result, error } = useSnapshot(sessionId, mount.mountKey);
  const layers = [
    [t('archive.committedLayer'), result?.committedPatches[mount.mountKey], mount.hasCommittedPatch],
    [t('archive.uncommittedLayer'), result?.uncommittedPatches[mount.mountKey], mount.hasUncommittedPatch],
  ] as const;
  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogContent className="ml-auto flex h-full max-w-3xl flex-col">
      <DialogHeader>
        <DialogTitle>{t('archive.archivedDiffTitle', { mount: mount.mountAlias || mount.mountKey })}</DialogTitle>
        <DialogDescription>{t('archive.archivedDiffDesc')}</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto text-xs">
        {!result ? error || t('archive.loadingPatches') : layers.map(([title, diff, expected]) => (
          <section key={title}>
            <h4 className="mb-2 font-medium">{title}</h4>
            {diff ? <DiffViewer diff={diff} /> : expected ? t('archive.patchUnavailable') : t('archive.noArchivedChanges')}
          </section>
        ))}
      </div>
    </DialogContent>
  </Dialog>;
}

export function ArchiveSnapshotBanner({ session }: { session: Session }) {
  const { t, locale } = useAppTranslation('chat');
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
  return <section aria-label={t('archive.snapshotBannerAria')} className="mx-4 mt-3 max-h-[35%] shrink-0 space-y-2 overflow-auto rounded-xl border border-border bg-card p-3 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <strong className="mr-auto truncate">{t('archive.bannerHeading', { title: snapshot?.frozenTitle || session.title })}</strong>
      {canRelease && <Button size="sm" variant="outline" onClick={() => void reclaim(session)}>{t('archive.reclaimAction')}</Button>}
      <Button size="sm" onClick={() => void restore(missing ? { ...session, archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED' } : session)}>{t('archive.restoreTitle')}</Button>
    </div>
    <p className="text-muted-foreground">{t('archive.bannerMeta', { time: new Date(Number(snapshot?.archivedUnixMs || session.archivedUnixMs)).toLocaleString(locale) })}</p>
    {!snapshot ? error || (result ? t('archive.noSnapshot') : t('archive.loadingSnapshot')) : <>
      <p>{t('archive.snapshotStats', { turns: snapshot.turnCount, messages: snapshot.messageCount, subsessions: snapshot.archivedSubsessionCount })} {snapshot.frozenTags.map((tag) => `#${tag.name}`).join(' ')}</p>
      <p className="line-clamp-2 select-text">{snapshot.lastAssistantExcerpt}</p>
      {mounts.map((mount) => <div key={mount.mountKey}>
        <button type="button" disabled={!mount.mountKey} onClick={() => setSelected(mount)}
          className="cursor-pointer rounded-lg bg-muted px-2 py-1.5 text-left hover:bg-accent">
          {t('archive.mountSummary', {
            mount: mount.mountAlias || mount.mountKey,
            branch: mount.worktreeBranch || mount.headCommit.slice(0, 7),
            main: mount.mainBranch,
            base: mount.mergeBaseCommit.slice(0, 7),
            ahead: mount.aheadCount,
            files: mount.changedFiles.length,
          })}
        </button>
        {mount.skippedLargeFiles.length > 0 && <p>{t('archive.skippedLargeFiles', { files: mount.skippedLargeFiles.join(t('archive.listSeparator')) })}</p>}
      </div>)}
    </>}
    {selected && <ArchivedDiff sessionId={session.sessionId} mount={selected} close={() => setSelected(undefined)} />}
  </section>;
}
