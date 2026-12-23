import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Archive, ArrowLeft } from 'lucide-react';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

export function ArchiveToggle({ integrated = false }: { integrated?: boolean } = {}) {
  const { t } = useAppTranslation('chat');
  const { supported, viewing, setViewing, items, load } = useArchiveStore();
  const Icon = viewing ? ArrowLeft : Archive;
  return <button type="button" aria-pressed={viewing} disabled={!supported}
    title={supported ? undefined : t('archive.unsupportedTitle')}
    className={`${integrated ? 'ml-1 mr-2' : 'mx-2'} flex shrink-0 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground hover:bg-sidebar-accent disabled:opacity-50`}
    onClick={() => {
      setViewing(!viewing);
      if (!viewing) void load().catch((error) => useUiStore.getState().pushToast(presentError(error).message, 'error'));
    }}>
    <Icon className="size-3.5" strokeWidth={1.75} />{viewing ? t('archive.backToActive') : t('archive.archived')}
    {supported && <span className="ml-auto font-mono tabular">{items.length}</span>}
  </button>;
}

export function ArchiveList({
  onNavigateDone,
  integrated = false,
}: {
  onNavigateDone?: () => void;
  integrated?: boolean;
}) {
  const { t, locale } = useAppTranslation('chat');
  const { items, loading } = useArchiveStore();
  const nodeId = useConnectionStore((s) => s.activeNodeId);
  const activeId = useSessionStore((s) => s.activeSessionId);
  const aliases = useUiStore((s) => s.localSessionAliases);
  const query = useUiStore((s) => s.sidebarQuery.trim().toLowerCase());
  const navigate = useNavigate();
  const hoverPlate = useHoverPlate();
  const rows = items.filter((s) => [aliases[s.sessionId], s.title, s.workspaceRoot, s.sessionId, ...s.tags.map((tag) => tag.name)]
    .join(' ').toLowerCase().includes(query));
  React.useEffect(() => {
    hoverPlate.hide();
  }, [hoverPlate.hide, query, rows.length]);
  return <section aria-label={t('archive.boxAria')} className={`min-h-0 flex-1 overflow-y-auto no-scrollbar ${integrated ? 'pl-1 pr-2' : 'px-2'}`}>
    <h3 className="px-3 py-2 text-xs text-muted-foreground">{t('archive.boxHeading', { count: rows.length })}</h3>
    {!rows.length && <p className="p-3 text-xs text-muted-foreground">{loading ? t('archive.loading') : query ? t('archive.noMatching') : t('archive.empty')}</p>}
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
        {rows.map((session) => <button type="button" key={session.sessionId} aria-current={activeId === session.sessionId}
          onMouseEnter={(event) => hoverPlate.moveTo(event.currentTarget)}
          onFocus={(event) => hoverPlate.moveTo(event.currentTarget)}
          className="relative z-[1] block w-full cursor-pointer rounded-lg px-3 py-2 text-left tx-fast aria-current:bg-sidebar-accent"
          onClick={() => {
            onNavigateDone?.();
            React.startTransition(() => {
              if (nodeId) void navigate({ to: '/nodes/$nodeId/sessions/$sessionId', params: { nodeId, sessionId: session.sessionId } });
              else void useSessionStore.getState().selectSession(session.sessionId);
            });
          }}>
          <span className="block truncate text-sm">{aliases[session.sessionId] || session.title || t('archive.untitled')}</span>
          <span className="text-[11px] text-muted-foreground">{new Date(Number(session.archivedUnixMs)).toLocaleDateString(locale)} · {session.archiveWorktreeState === 'ARCHIVE_WORKTREE_STATE_RECLAIMED' ? t('archive.worktreeReclaimed') : session.hasArchiveSnapshot ? t('archive.hasSnapshot') : t('archive.readOnly')}</span>
        </button>)}
      </div>
    ) : null}
  </section>;
}
