/**
 * `[Renderer]` 侧栏归档箱切换按钮与已归档对话清单（`design/0042`）。
 *
 * @remarks
 * 每条归档行清晰展示 4 类工作树与快照生命周期状态：
 * - `RECLAIMED`：展示剩余天数倒计时（或长期保留）；
 * - `SNAPSHOT_EXPIRED`：展示「快照已自动释放」；
 * - `REMOVED_WITHOUT_SNAPSHOT`：展示「已强删 · 无快照」；
 * - `UNSPECIFIED`（无受管工作树 / 直挂主仓）：展示「主项目直挂 · 只读」。
 */

import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Archive, ArrowLeft } from 'lucide-react';
import type { SessionSummary__Output as Session } from '@shared/types/index';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { ARCHIVE_DAY_MS, computeSnapshotDaysRemaining } from './archiveHelpers';

// ==============================
// 导出侧栏归档切换按钮
// ==============================

export function ArchiveToggle({ integrated = false }: { integrated?: boolean } = {}) {
  const { t } = useAppTranslation('chat');
  const { supported, viewing, setViewing, items, load } = useArchiveStore();
  const Icon = viewing ? ArrowLeft : Archive;
  return (
    <button
      type="button"
      aria-pressed={viewing}
      disabled={!supported}
      title={supported ? undefined : t('archive.unsupportedTitle')}
      className={`${integrated ? 'ml-1 mr-2' : 'mx-2'} flex shrink-0 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground hover:bg-sidebar-accent disabled:opacity-50`}
      onClick={() => {
        setViewing(!viewing);
        if (!viewing) {
          void load().catch((error) =>
            useUiStore.getState().pushToast(presentError(error).message, 'error'),
          );
        }
      }}
    >
      <Icon className="size-3.5" strokeWidth={1.75} />
      {viewing ? t('archive.backToActive') : t('archive.archived')}
      {supported ? <span className="ml-auto font-mono tabular-nums">{items.length}</span> : null}
    </button>
  );
}

// ==============================
// 私有归档行状态标签推导
// ==============================

function resolveArchiveRowStatusLabel(
  session: Session,
  snapshotRetentionDays: number,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  switch (session.archiveWorktreeState) {
    case 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED':
      return t('archive.box.badgeExpiredShort');
    case 'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT':
      return t('archive.box.badgeForcedRemovedShort');
    case 'ARCHIVE_WORKTREE_STATE_RECLAIMED': {
      if (snapshotRetentionDays === 0) {
        return t('archive.box.badgeKeptIndefinitely');
      }
      const archivedMs = Number(session.archivedUnixMs || 0);
      if (archivedMs > 0 && snapshotRetentionDays > 0) {
        const estimatedExpiresMs = archivedMs + snapshotRetentionDays * ARCHIVE_DAY_MS;
        const daysLeft = computeSnapshotDaysRemaining(estimatedExpiresMs);
        if (daysLeft === 0) {
          return t('archive.box.badgeExpiredShort');
        }
        if (daysLeft !== null) {
          return t('archive.box.badgeDaysLeft', { days: daysLeft });
        }
      }
      return t('archive.worktreeReclaimed');
    }
    case 'ARCHIVE_WORKTREE_STATE_PRESENT':
      return session.hasArchiveSnapshot ? t('archive.hasSnapshot') : t('archive.readOnly');
    default:
      return t('archive.box.badgeMainOnly');
  }
}

// ==============================
// 导出侧栏归档列表组件
// ==============================

export function ArchiveList({
  onNavigateDone,
  integrated = false,
}: {
  onNavigateDone?: () => void;
  integrated?: boolean;
}) {
  const { t, locale } = useAppTranslation('chat');
  const { items, loading, snapshotRetentionDays } = useArchiveStore();
  const nodeId = useConnectionStore((s) => s.activeNodeId);
  const activeId = useSessionStore((s) => s.activeSessionId);
  const aliases = useUiStore((s) => s.localSessionAliases);
  const query = useUiStore((s) => s.sidebarQuery.trim().toLowerCase());
  const navigate = useNavigate();
  const hoverPlate = useHoverPlate();
  const rows = items.filter((s) =>
    [aliases[s.sessionId], s.title, s.workspaceRoot, s.sessionId, ...s.tags.map((tag) => tag.name)]
      .join(' ')
      .toLowerCase()
      .includes(query),
  );

  React.useEffect(() => {
    hoverPlate.hide();
  }, [hoverPlate.hide, query, rows.length]);

  return (
    <section
      aria-label={t('archive.boxAria')}
      className={`min-h-0 flex-1 overflow-y-auto no-scrollbar ${integrated ? 'pl-1 pr-2' : 'px-2'}`}
    >
      <h3 className="px-3 py-2 text-xs text-muted-foreground tabular-nums">
        {t('archive.boxHeading', { count: rows.length })}
      </h3>
      {!rows.length ? (
        <p className="p-3 text-xs text-muted-foreground">
          {loading ? t('archive.loading') : query ? t('archive.noMatching') : t('archive.empty')}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <div
          ref={hoverPlate.containerRef}
          onMouseLeave={hoverPlate.hide}
          className="relative space-y-0.5 pb-2"
        >
          <div
            ref={hoverPlate.plateRef}
            data-slot="archive-hover-plate"
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 rounded-lg bg-sidebar-accent/70 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
          />
          {rows.map((session) => (
            <button
              type="button"
              key={session.sessionId}
              data-slot="archive-list-row"
              data-worktree-state={session.archiveWorktreeState}
              aria-current={activeId === session.sessionId}
              onMouseEnter={(event) => hoverPlate.moveTo(event.currentTarget)}
              onFocus={(event) => hoverPlate.moveTo(event.currentTarget)}
              className="relative z-[1] block w-full cursor-pointer rounded-lg px-3 py-2 text-left tx-fast aria-current:bg-sidebar-accent"
              onClick={() => {
                onNavigateDone?.();
                React.startTransition(() => {
                  if (nodeId) {
                    void navigate({
                      to: '/nodes/$nodeId/sessions/$sessionId',
                      params: { nodeId, sessionId: session.sessionId },
                    });
                  } else {
                    void useSessionStore.getState().selectSession(session.sessionId);
                  }
                });
              }}
            >
              <span className="block truncate text-sm">
                {aliases[session.sessionId] || session.title || t('archive.untitled')}
              </span>
              <span className="block truncate text-[11px] text-muted-foreground tabular-nums">
                {new Date(Number(session.archivedUnixMs)).toLocaleDateString(locale)} ·{' '}
                {resolveArchiveRowStatusLabel(session, snapshotRetentionDays, t)}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
