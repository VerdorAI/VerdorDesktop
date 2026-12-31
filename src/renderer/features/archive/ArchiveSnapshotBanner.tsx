/**
 * `[Renderer]` 归档会话顶部现场快照摘要卡与只读封存 Diff 审阅弹窗（`design/0042`）。
 *
 * @remarks
 * 完整呈现 4 种归档生命周期形态：
 * 1. `RECLAIMED` 且未过期：展示剩余天数倒计时（含自动释放日期，若 `snapshotExpiresUnixMs === 0` 则示长期保留）+「查看快照差异」；
 * 2. `SNAPSHOT_EXPIRED`：展示「快照已满 N 天自动释放」与「对话记录永久保留」徽标，隐藏 Diff 与释放按钮，恢复走二模向导；
 * 3. `REMOVED_WITHOUT_SNAPSHOT`：展示「工作树已强制移除（无快照）」标识，隐藏 Diff 与释放按钮，恢复走二模向导；
 * 4. 无受管工作树 / 直挂主仓（`UNSPECIFIED`）：展示「主项目直挂」标识、零弹窗原位恢复与主项目提醒留痕。
 */

import * as React from 'react';
import { Checkbox } from '@base-ui/react/checkbox';
import { AlertTriangle, Check, Clock, FileDiff, FolderGit2, GitBranch, Globe, RotateCcw } from 'lucide-react';
import type {
  ArchiveGitMountSnapshot__Output as Mount,
  GetSessionArchiveSnapshotResponse__Output as Response,
  SessionSummary__Output as Session,
} from '@shared/types/index';
import { DiffViewer } from '@/components/common/DiffViewer';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useArchiveStore } from '@/stores/archive.store';
import { useSessionStore } from '@/stores/session.store';
import { useArchiveActions } from './ArchiveProvider';
import {
  computeSnapshotDaysRemaining,
  formatArchiveDate,
  getCleanedTempCloneSnapshots,
  KNOWN_WORKTREE_RISK_REASON_CODES,
  resolveArchiveDisplayLifecycle,
  resolveSnapshotRetentionDaysLabel,
} from './archiveHelpers';

// ==============================
// 导出只读归档会话查询 Hook
// ==============================

/** 只读归档历史也可由深链接直接进入，不依赖归档箱是否展开。 */
export function useArchivedSession(sessionId?: string | null, summary?: Session | null) {
  const archived = useArchiveStore((s) => {
    const direct = s.items.find((item) => item.sessionId === sessionId);
    if (direct) return direct;
    for (const bucket of Object.values(s.byNode)) {
      const found = bucket.items.find((item) => item.sessionId === sessionId);
      if (found) return found;
    }
    return undefined;
  });
  return archived ?? (summary?.sessionId === sessionId && Number(summary?.archivedUnixMs) ? summary : null);
}

// ==============================
// 私有快照读取 Hook 与封存 Diff 审阅弹窗
// ==============================

function useSnapshot(sessionId: string, mountKey?: string) {
  const [result, setResult] = React.useState<Response>();
  const [error, setError] = React.useState('');
  const getSnapshot = useArchiveStore((s) => s.getSnapshot);
  const sessionNodeId = useSessionStore((s) => s.nodeIdBySessionId[sessionId]);
  React.useEffect(() => {
    let active = true;
    void getSnapshot(sessionId, mountKey !== undefined, mountKey, sessionNodeId).then(
      (value) => {
        if (active) setResult(value);
      },
      (reason) => {
        if (active) setError(presentError(reason).message);
      },
    );
    return () => {
      active = false;
    };
  }, [getSnapshot, sessionId, mountKey, sessionNodeId]);
  return { result, error };
}

/** 单挂载按需读取两层补丁，绝不回退到当前工作区 Git 数据。 */
function ArchivedDiff({
  sessionId,
  mount,
  expirySubtitle,
  close,
}: {
  readonly sessionId: string;
  readonly mount: Mount;
  readonly expirySubtitle?: string;
  readonly close: () => void;
}) {
  const { t } = useAppTranslation('chat');
  const { result, error } = useSnapshot(sessionId, mount.mountKey);
  const layers = [
    [t('archive.committedLayer'), result?.committedPatches[mount.mountKey], mount.hasCommittedPatch],
    [t('archive.uncommittedLayer'), result?.uncommittedPatches[mount.mountKey], mount.hasUncommittedPatch],
  ] as const;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="ml-auto flex h-full max-w-3xl flex-col bg-popover select-none">
        <DialogHeader className="pr-7">
          <DialogTitle>
            {t('archive.archivedDiffTitle', { mount: mount.mountAlias || mount.mountKey })}
          </DialogTitle>
          <DialogDescription>
            {expirySubtitle ? `${expirySubtitle} · ${t('archive.archivedDiffDesc')}` : t('archive.archivedDiffDesc')}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-auto text-xs">
          {!result
            ? error || t('archive.loadingPatches')
            : layers.map(([title, diff, expected]) => (
                <section key={title}>
                  <h4 className="mb-2 font-medium text-foreground">{title}</h4>
                  {diff ? (
                    <DiffViewer diff={diff} />
                  ) : expected ? (
                    <p className="text-muted-foreground">{t('archive.patchUnavailable')}</p>
                  ) : (
                    <p className="text-muted-foreground">{t('archive.noArchivedChanges')}</p>
                  )}
                </section>
              ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ==============================
// 导出归档快照摘要横幅组件
// ==============================

/**
 * `[Renderer]` 已归档对话顶部现场快照摘要卡，按 4 种生命周期状态呈现恢复、释放与封存 Diff 审阅入口。
 *
 * @param props - 包含目标已归档会话摘要 `session` 的属性对象
 */
export function ArchiveSnapshotBanner({ session }: { readonly session: Session }) {
  const { t, locale } = useAppTranslation(['chat', 'diagnostics']);
  const { result, error } = useSnapshot(session.sessionId);
  const snapshot = result?.snapshot;
  const storeRetentionDays = useArchiveStore((s) => s.snapshotRetentionDays);
  const [selected, setSelected] = React.useState<Mount>();
  const [recloneTempClones, setRecloneTempClones] = React.useState(false);
  const [restoring, setRestoring] = React.useState(false);
  const { restore, reclaim } = useArchiveActions();

  React.useEffect(() => {
    setRecloneTempClones(false);
    setRestoring(false);
  }, [session.sessionId]);

  const lifecycle = resolveArchiveDisplayLifecycle(session, snapshot);
  const worktreeMounts = (snapshot?.gitMounts ?? []).filter((m) => m.isWorktree);
  const cleanedTempClones = React.useMemo(
    () => getCleanedTempCloneSnapshots(snapshot),
    [snapshot],
  );
  const mainRepoNotices = snapshot?.mainRepoNotices ?? [];
  const dirtyMainNotices = mainRepoNotices.filter((m) => m.isDirty);

  const expiresUnixMs = Number(
    snapshot?.snapshotExpiresUnixMs ||
      worktreeMounts.find((m) => Number(m.snapshotExpiresUnixMs || 0) > 0)?.snapshotExpiresUnixMs ||
      0,
  );
  const purgedUnixMs = Number(
    snapshot?.snapshotPurgedUnixMs ||
      worktreeMounts.find((m) => Number(m.snapshotPurgedUnixMs || 0) > 0)?.snapshotPurgedUnixMs ||
      0,
  );
  const daysLeft = computeSnapshotDaysRemaining(expiresUnixMs);
  const expiryDateText = formatArchiveDate(expiresUnixMs, locale);
  const retentionDays = resolveSnapshotRetentionDaysLabel(
    snapshot?.archivedUnixMs || session.archivedUnixMs,
    expiresUnixMs,
    storeRetentionDays,
  );

  // 释放能力由当前设备单独声明；已过期、已强删无快照、或无受管工作树时绝不暴露释放按钮。
  const reclaimSupported = result?.reclaimSupported === true;
  const canRelease =
    reclaimSupported &&
    lifecycle === 'present' &&
    worktreeMounts.length > 0 &&
    !worktreeMounts.some((m) => m.skippedLargeFiles.length > 0);

  const canViewDiff = lifecycle === 'reclaimed_valid' || lifecycle === 'present';

  const restoreTargetSession: Session =
    lifecycle === 'snapshot_expired'
      ? { ...session, archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED' }
      : lifecycle === 'removed_without_snapshot'
        ? { ...session, archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT' }
        : lifecycle === 'reclaimed_valid'
          ? { ...session, archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED' }
          : session;

  const renderStatusBadge = () => {
    if (lifecycle === 'reclaimed_valid') {
      const label =
        expiresUnixMs === 0
          ? t('archive.box.badgeKeptIndefinitely')
          : t('archive.box.badgeDaysLeftWithDate', {
              days: Math.max(0, daysLeft ?? 0),
              date: expiryDateText,
            });
      return (
        <span
          data-slot="archive-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-done/30 bg-done/12 px-2 py-0.5 text-[11px] font-medium text-done tabular-nums"
        >
          <Clock className="size-3" strokeWidth={1.75} aria-hidden="true" />
          <span>{label}</span>
        </span>
      );
    }

    if (lifecycle === 'snapshot_expired') {
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            data-slot="archive-status-badge"
            className="inline-flex items-center gap-1 rounded-full border border-amber/35 bg-amber/12 px-2 py-0.5 text-[11px] font-medium text-amber tabular-nums"
          >
            <Clock className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('archive.box.badgeExpired', { days: retentionDays })}</span>
          </span>
          <span
            data-slot="archive-permanent-history-badge"
            className="inline-flex items-center rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
          >
            {t('archive.box.permanentHistoryBadge')}
          </span>
        </div>
      );
    }

    if (lifecycle === 'removed_without_snapshot') {
      return (
        <span
          data-slot="archive-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-destructive/35 bg-destructive/12 px-2 py-0.5 text-[11px] font-medium text-destructive"
        >
          <AlertTriangle className="size-3" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('archive.box.badgeForcedRemoved')}</span>
        </span>
      );
    }

    if (lifecycle === 'present' && (session.hasArchiveSnapshot || worktreeMounts.length > 0)) {
      const label =
        expiresUnixMs === 0
          ? t('archive.box.badgeKeptIndefinitely')
          : t('archive.box.badgeDaysLeftWithDate', {
              days: Math.max(0, daysLeft ?? 0),
              date: expiryDateText,
            });
      return (
        <span
          data-slot="archive-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums"
        >
          <Clock className="size-3" strokeWidth={1.75} aria-hidden="true" />
          <span>{label}</span>
        </span>
      );
    }

    return (
      <span
        data-slot="archive-status-badge"
        className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
      >
        <FolderGit2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
        <span>{t('archive.box.badgeMainOnlyLong')}</span>
      </span>
    );
  };

  const formatSkipReason = (rawCode: string): string => {
    const trimmed = rawCode.trim().toUpperCase();
    if (KNOWN_WORKTREE_RISK_REASON_CODES.has(trimmed)) {
      return t(`archive.modal.stage4.reasons.${trimmed}`);
    }
    return t('archive.box.badgeForcedRemoved');
  };

  const diffExpirySubtitle =
    expiresUnixMs === 0
      ? t('archive.box.badgeKeptIndefinitely')
      : t('archive.box.badgeDaysLeftWithDate', {
          days: Math.max(0, daysLeft ?? 0),
          date: expiryDateText,
        });

  const handleRestoreClick = React.useCallback(async () => {
    if (restoring) return;
    setRestoring(true);
    try {
      await restore(
        restoreTargetSession,
        undefined,
        cleanedTempClones.length > 0 ? { recloneTempClones } : undefined,
      );
    } finally {
      setRestoring(false);
    }
  }, [cleanedTempClones.length, recloneTempClones, restore, restoreTargetSession, restoring]);

  return (
    <section
      aria-label={t('archive.snapshotBannerAria')}
      data-slot="archive-snapshot-banner"
      data-lifecycle={lifecycle}
      className="mx-4 mt-3 max-h-[38%] shrink-0 space-y-2.5 overflow-auto rounded-xl border border-border bg-card p-3.5 text-xs select-none"
    >
      <div className="flex flex-wrap items-center gap-2">
        <strong className="mr-auto truncate text-[13px] font-medium text-foreground">
          {t('archive.bannerHeading', { title: snapshot?.frozenTitle || session.title })}
        </strong>
        {renderStatusBadge()}
        {canRelease ? (
          <Button
            size="sm"
            variant="outline"
            data-slot="archive-reclaim-btn"
            disabled={restoring}
            onClick={() => void reclaim(session)}
          >
            {t('archive.reclaimAction')}
          </Button>
        ) : null}
        <Button
          size="sm"
          data-slot="archive-restore-btn"
          disabled={restoring}
          onClick={() => void handleRestoreClick()}
        >
          <RotateCcw className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          <span>
            {restoring && cleanedTempClones.length > 0 && recloneTempClones
              ? t('diagnostics:archiveTempClone.restoreRecloning')
              : t('archive.restoreTitle')}
          </span>
        </Button>
      </div>

      <p className="text-muted-foreground tabular-nums">
        {t('archive.bannerMeta', {
          time: new Date(Number(snapshot?.archivedUnixMs || session.archivedUnixMs)).toLocaleString(
            locale,
          ),
        })}
      </p>

      {!snapshot ? (
        <p className="text-muted-foreground">
          {error || (result ? t('archive.noSnapshot') : t('archive.loadingSnapshot'))}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground tabular-nums">
            <span>
              {t('archive.snapshotStats', {
                turns: snapshot.turnCount,
                messages: snapshot.messageCount,
                subsessions: snapshot.archivedSubsessionCount,
              })}
            </span>
            {snapshot.frozenTags.map((tag) => (
              <span
                key={tag.tagId || tag.name}
                className="rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px]"
              >
                #{tag.name}
              </span>
            ))}
          </div>

          {snapshot.lastAssistantExcerpt ? (
            <p className="line-clamp-2 leading-relaxed text-muted-foreground select-text">
              {snapshot.lastAssistantExcerpt}
            </p>
          ) : null}

          {worktreeMounts.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {worktreeMounts.map((mount) => {
                const mountName = mount.mountAlias || mount.mountKey;
                const branchName = mount.worktreeBranch || mount.headCommit.slice(0, 7);
                const mountHasDiff =
                  canViewDiff &&
                  mount.currentWorktreeState !== 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED' &&
                  mount.currentWorktreeState !== 'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT' &&
                  Boolean(mount.mountKey);

                return (
                  <div
                    key={mount.mountKey || mountName}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground">{mountName}</span>
                      {branchName ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground">
                          <GitBranch className="size-3" strokeWidth={1.75} aria-hidden="true" />
                          <span>{branchName}</span>
                        </span>
                      ) : null}
                      {lifecycle === 'snapshot_expired' && purgedUnixMs > 0 ? (
                        <span className="text-[11.5px] text-muted-foreground tabular-nums">
                          {t('archive.box.expiredMeta', {
                            time: new Date(purgedUnixMs).toLocaleString(locale),
                          })}
                        </span>
                      ) : lifecycle === 'removed_without_snapshot' ? (
                        <span className="text-[11.5px] text-muted-foreground">
                          {formatSkipReason(mount.snapshotSkipReason)}
                        </span>
                      ) : (
                        <span className="text-[11.5px] text-muted-foreground tabular-nums">
                          {t('archive.mountSummary', {
                            mount: mountName,
                            branch: branchName,
                            main: mount.mainBranch || 'main',
                            base: mount.mergeBaseCommit.slice(0, 7) || mount.headCommit.slice(0, 7),
                            ahead: mount.aheadCount,
                            files: mount.changedFiles.length,
                          })}
                        </span>
                      )}
                    </div>

                    {mountHasDiff ? (
                      <Button
                        size="sm"
                        variant="outline"
                        data-slot="archive-view-diff-btn"
                        onClick={() => setSelected(mount)}
                      >
                        <FileDiff className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                        <span>{t('archive.box.viewSnapshotDiff')}</span>
                      </Button>
                    ) : null}

                    {mount.skippedLargeFiles.length > 0 ? (
                      <p className="w-full text-[11px] text-muted-foreground select-text">
                        {t('archive.skippedLargeFiles', {
                          files: mount.skippedLargeFiles.join(t('archive.listSeparator')),
                        })}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {cleanedTempClones.length > 0 ? (
            <div
              data-slot="archive-temp-clone-restore-box"
              className="flex flex-col gap-2 rounded-lg border border-border bg-muted/45 px-3 py-2.5"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <Globe className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
                <span className="font-medium text-foreground">
                  {t('diagnostics:archiveTempClone.restoreBannerTitle')}
                </span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {t('diagnostics:archiveTempClone.restoreBannerDesc', {
                    count: cleanedTempClones.length,
                  })}
                </span>
              </div>
              <ul className="space-y-1">
                {cleanedTempClones.map((tc) => {
                  const branchLabel = tc.activeBranch || tc.cloneRef;
                  return (
                    <li
                      key={tc.mountId || tc.remoteUrl || tc.mountAlias}
                      className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground"
                    >
                      <span className="font-medium text-foreground">
                        {tc.mountAlias || tc.remoteUrl}
                      </span>
                      {branchLabel ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-1.5 py-0.2 font-mono text-[10.5px]">
                          <GitBranch className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                          <span>{branchLabel}</span>
                        </span>
                      ) : null}
                      {tc.remoteUrl ? (
                        <span
                          className="min-w-0 truncate font-mono text-[10.5px] select-text"
                          title={tc.remoteUrl}
                        >
                          {tc.remoteUrl}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <label
                className={cn(
                  'flex items-start gap-2 text-[11.5px] leading-relaxed text-foreground select-none',
                  restoring ? 'cursor-not-allowed opacity-55' : 'cursor-pointer',
                )}
              >
                <Checkbox.Root
                  checked={recloneTempClones}
                  onCheckedChange={(next) => setRecloneTempClones(Boolean(next))}
                  disabled={restoring}
                  data-slot="archive-reclone-temp-clones-checkbox"
                  className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm border border-input bg-background tx-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-[checked]:border-primary data-[checked]:bg-primary data-[checked]:text-primary-foreground"
                >
                  <Checkbox.Indicator className="flex items-center justify-center">
                    <Check className="size-3" strokeWidth={2.5} aria-hidden="true" />
                  </Checkbox.Indicator>
                </Checkbox.Root>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-foreground">
                    {t('diagnostics:archiveTempClone.restoreRecloneToggle')}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    {t('diagnostics:archiveTempClone.restoreRecloneHint')}
                  </span>
                </span>
              </label>
            </div>
          ) : null}

          {dirtyMainNotices.length > 0 ? (
            <p
              data-slot="archive-main-notice-trace"
              className="text-[11.5px] leading-relaxed text-muted-foreground"
            >
              {t('archive.box.mainNoticeTrace', {
                summary: dirtyMainNotices
                  .map((notice) =>
                    t('archive.box.mainNoticeItem', {
                      project: notice.mountAlias || notice.repoId || notice.mountKey,
                      branch: notice.currentBranch || 'main',
                      count: Math.max(1, notice.changedFileCount + notice.untrackedFileCount),
                    }),
                  )
                  .join(' · '),
              })}
            </p>
          ) : null}
        </>
      )}

      {lifecycle === 'snapshot_expired' ? (
        <div
          data-slot="archive-expired-note"
          className="flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground"
        >
          <Clock className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('archive.box.expiredNote', { days: retentionDays })}</span>
        </div>
      ) : null}

      {lifecycle === 'removed_without_snapshot' ? (
        <div
          data-slot="archive-forced-removed-note"
          className={cn(
            'flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/12 px-3 py-2 text-[11.5px] leading-relaxed text-foreground',
          )}
        >
          <AlertTriangle
            className="mt-0.5 size-3.5 shrink-0 text-amber"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span>{t('archive.box.forcedRemovedNote')}</span>
        </div>
      ) : null}

      {lifecycle === 'main_only' && mainRepoNotices.length > 0 ? (
        <div
          data-slot="archive-main-only-note"
          className="flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground"
        >
          <FolderGit2 className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>
            {t('archive.box.mainOnlyNote', {
              projects: mainRepoNotices
                .map((m) => m.mountAlias || m.repoId || m.mountKey)
                .join(t('archive.listSeparator')),
            })}
          </span>
        </div>
      ) : null}

      {selected ? (
        <ArchivedDiff
          sessionId={session.sessionId}
          mount={selected}
          expirySubtitle={diffExpirySubtitle}
          close={() => setSelected(undefined)}
        />
      ) : null}
    </section>
  );
}
