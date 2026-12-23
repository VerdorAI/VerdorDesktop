import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  extractStructuredErrorReason,
  isSubSessionActive,
  type SessionSummary__Output as Session,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { sessionQueue } from '@/features/approval/sessionQueue';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { registerKeybindings } from '@/lib/keybindings';
import { presentError } from '@/lib/presentError';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

function tArchive(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(`archive.${key}`, {
      ns: 'chat',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

function getRecoveryChoices(): readonly (readonly [string, string])[] {
  return [
    ['ARCHIVE_RECOVERY_MODE_RECREATE_ON_MAIN_WITH_SNAPSHOT', tArchive('recoveryRecreateOnMain')],
    ['ARCHIVE_RECOVERY_MODE_ATTACH_MAIN_BRANCH_DIRECTLY', tArchive('recoveryAttachMain')],
    ['ARCHIVE_RECOVERY_MODE_RESTORE_EXACT_SNAPSHOT_WORKTREE', tArchive('recoveryRestoreExact')],
  ];
}

type Question = {
  title: string;
  detail: string;
  choices: readonly (readonly [string, string])[];
};

type Actions = {
  archive: (sessions: Session[], batch?: boolean) => Promise<void>;
  restore: (session: Session, beforeSend?: boolean) => Promise<boolean>;
  reclaim: (session: Session) => Promise<void>;
};

const Context = React.createContext<Actions>({
  archive: async () => {}, restore: async () => false, reclaim: async () => {},
});

export const useArchiveActions = () => React.useContext(Context);

function archiveGuard(session: Session) {
  const state = useSessionStore.getState();
  const family = [session, ...(state.subSessionsByParentId[session.sessionId] ?? [])];
  const queue = state.view.remoteQueue;
  if (family.some(({ sessionId }) => sessionQueue(sessionId).snapshot().length ||
    (state.activeSessionId === sessionId && (queue?.steering.length || queue?.followUp.length)))) return 'queued';
  if (family.some((item) => item.turnStatus === 'TURN_STATUS_RUNNING' || isSubSessionActive(item) ||
    state.pendingApprovalBySession[item.sessionId] > 0 || (item.sessionId === state.activeSessionId &&
      (state.activeTurn?.status === 'running' || state.view.pendingApprovals.length)))) return 'confirm';
  return 'idle';
}

const toast = (text: string) => useUiStore.getState().pushToast(text);
const fail = (error: unknown) => useUiStore.getState().pushToast(presentError(error).message, 'error');

/** 工作台持有确认与撤销；切换设备时取消未决选择，禁止向新设备续发旧操作。 */
export function ArchiveProvider({ children }: React.PropsWithChildren) {
  const { t } = useAppTranslation('chat');
  const navigate = useNavigate();
  const node = useConnectionStore((s) => s.activeNodeId);
  const endpoint = useConnectionStore((s) => s.activeNodeId ? null : s.connection.endpointAddress);
  const status = useConnectionStore((s) => s.connection.status);
  const supported = useArchiveStore((s) => s.supported);
  const shortcut = useUiStore((s) => s.customKeybindings['archive-session']);
  const [question, setQuestion] = React.useState<Question | null>(null);
  const [undo, setUndo] = React.useState<Session | null>(null);
  const resolve = React.useRef<((answer?: string) => void) | null>(null);
  const answer = React.useCallback((value?: string) => {
    resolve.current?.(value);
    resolve.current = null;
    setQuestion(null);
  }, []);
  const ask = React.useCallback((prompt: Question) => new Promise<string | undefined>((done) => {
    setQuestion(prompt);
    resolve.current = done;
  }), []);
  const exitActiveSession = React.useCallback((sessionId: string) => {
    const sessionState = useSessionStore.getState();
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
    const routeMatch = /\/nodes\/([^/]+)\/sessions\/([^/]+)/.exec(pathname);
    const routeNodeId = routeMatch ? decodeURIComponent(routeMatch[1]) : null;
    const routeSessionId = routeMatch ? decodeURIComponent(routeMatch[2]) : null;
    if (sessionState.activeSessionId !== sessionId && routeSessionId !== sessionId) return;
    if (sessionState.activeSessionId === sessionId) {
      sessionState.openNewSessionDraft();
    }
    const targetNodeId = node ?? routeNodeId;
    if (targetNodeId) {
      void navigate({
        to: '/nodes/$nodeId',
        params: { nodeId: targetNodeId },
        replace: true,
      });
    }
  }, [navigate, node]);

  React.useEffect(() => {
    void useArchiveStore.getState().load().catch(fail);
    return () => { answer(); setUndo(null); };
  }, [node, endpoint, status, answer]);
  React.useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 8000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  const actions = React.useMemo(
    () => createArchiveActions(node, ask, setUndo, exitActiveSession),
    [ask, exitActiveSession, node, endpoint, status],
  );

  React.useEffect(() => {
    if (!supported) return;
    return registerKeybindings([{
      id: 'workbench.archiveSession', combo: shortcut || 'mod+shift+a', description: t('archive.shortcutDesc'), allowInInput: true,
      handler: () => {
        const state = useSessionStore.getState();
        const session = state.sessions.find((s) => s.sessionId === state.activeSessionId);
        if (session && !session.parentSessionId && !Number(session.archivedUnixMs) && !document.querySelector('[role="dialog"], [role="menu"]')) {
          void actions.archive([session]);
        }
      },
    }]);
  }, [actions, shortcut, supported, t]);

  return <Context.Provider value={actions}>
    {children}
    {undo && <div role="status" className="fixed bottom-6 left-1/2 z-[var(--z-modal)] flex max-w-[80vw] -translate-x-1/2 items-center gap-3 rounded-xl border border-border bg-popover px-4 py-2 text-sm shadow-lg">
      <span className="truncate">{t('archive.archivedToastTitle', { title: undo.title || t('archive.untitled') })}</span>
      <Button variant="ghost" size="sm" onClick={() => void actions.restore(undo)}>{t('archive.undo')}</Button>
    </div>}
    <Dialog open={!!question} onOpenChange={(open) => { if (!open) answer(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{question?.title}</DialogTitle><DialogDescription>{question?.detail}</DialogDescription></DialogHeader>
        {question?.choices.map(([value, text]) => <Button key={value} variant="outline" onClick={() => answer(value)}>{text}</Button>)}
        <DialogFooter><Button variant="ghost" onClick={() => answer()}>{t('archive.cancel')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </Context.Provider>;
}

/**
 * 每个设备按会话粒度防重入，并串行化确认弹窗；不同会话归档可并发推进，
 * 且仅在归档 RPC 成功确认后才退出当前活跃会话（BUG 0115 / BUG 0162）。
 */
export function createArchiveActions(
  node: string | null,
  ask: (prompt: Question) => Promise<string | undefined>,
  setUndo: React.Dispatch<React.SetStateAction<Session | null>>,
  onExitActiveSession?: (sessionId: string) => void,
): Actions {
    const inFlightSessions = new Set<string>();
    let promptChain: Promise<unknown> = Promise.resolve();
    const current = () => useConnectionStore.getState().activeNodeId === node && useArchiveStore.getState().supported;

    // 确认对话框全局串行，防止同时弹多个对话框覆盖 resolve 回调；无弹窗的归档 RPC 不受阻塞。
    const askSerial = (prompt: Question): Promise<string | undefined> => {
      const next = promptChain.then(() => (current() ? ask(prompt) : undefined));
      promptChain = next.catch(() => undefined);
      return next;
    };

    const runSessionTask = async (sessionId: string, task: () => Promise<boolean>): Promise<boolean> => {
      if (!current() || inFlightSessions.has(sessionId)) return false;
      inFlightSessions.add(sessionId);
      try {
        return (await task()) && current();
      } catch (error) {
        if (current()) fail(error);
        return false;
      } finally {
        inFlightSessions.delete(sessionId);
      }
    };

    const archiveOne = async (original: Session, batch: boolean): Promise<'ok' | 'skipped' | 'failed' | 'aborted'> => {
      if (!current()) return 'aborted';
      const id = original.sessionId;
      if (inFlightSessions.has(id) || useArchiveStore.getState().archivingSessionIds?.[id]) {
        return batch ? 'skipped' : 'aborted';
      }
      const session = useSessionStore.getState().sessions.find((s) => s.sessionId === id) ?? original;
      const guard = archiveGuard(session);
      if (batch && guard !== 'idle') return 'skipped';
      if (guard === 'queued') {
        toast(tArchive('handleQueueFirst'));
        return 'aborted';
      }

      inFlightSessions.add(id);
      try {
        const confirm = () => askSerial({
          title: tArchive('confirmAbortTitle'),
          detail: tArchive('confirmAbortDetail', { title: session.title || tArchive('untitled') }),
          choices: [['force', tArchive('confirmAbortChoice')]],
        });
        const force = guard === 'confirm';
        if (force && (!(await confirm()) || !current())) return 'aborted';

        // BUG 0115：严禁在归档 RPC 成功前乐观踢出当前活跃会话；等待 Daemon 确认后再退出，避免失败或取消确认后丢失原视图。
        try {
          await useArchiveStore.getState().archive(id, force);
        } catch (error) {
          const reason = extractStructuredErrorReason(error);
          const needsBusyConfirm =
            reason === 'SESSION_BUSY_CONFIRM_REQUIRED' ||
            (!reason && /running|pending approval|正在运行|待审批/i.test(String(error)));
          if (!needsBusyConfirm || force) {
            if (!batch) {
              if (current()) fail(error);
              return 'failed';
            }
            return 'failed';
          }
          if (batch) return 'skipped';
          if (!current() || !(await confirm()) || !current()) return 'aborted';
          try {
            await useArchiveStore.getState().archive(id, true);
          } catch (retryError) {
            if (current()) fail(retryError);
            return 'failed';
          }
        }
        onExitActiveSession?.(id);
        if (!batch && current()) setUndo(session);
        return 'ok';
      } finally {
        inFlightSessions.delete(id);
      }
    };

    return {
      async archive(sessions, batch = false) {
        if (!current()) return;
        if (!batch) {
          for (const original of sessions) {
            if (!current()) return;
            await archiveOne(original, false);
          }
          return;
        }
        let success = 0, pinned = 0, skipped = 0, failed = 0;
        const candidates: Session[] = [];
        for (const original of sessions) {
          const id = original.sessionId;
          const session = useSessionStore.getState().sessions.find((s) => s.sessionId === id) ?? original;
          if (session.pinned || useUiStore.getState().pinnedSessionIds.includes(id)) {
            pinned++;
            continue;
          }
          candidates.push(session);
        }
        const results = await Promise.all(candidates.map((session) => archiveOne(session, true)));
        for (const res of results) {
          if (res === 'ok') success++;
          else if (res === 'skipped') skipped++;
          else if (res === 'failed') failed++;
        }
        if (current()) toast(tArchive('batchSummary', { success, pinned, skipped, failed }));
      },
      restore: (session, beforeSend) => runSessionTask(session.sessionId, async () => {
        const id = session.sessionId;
        if (!current() || (beforeSend && useSessionStore.getState().activeSessionId !== id)) return false;
        const store = useArchiveStore.getState();
        let missing = session.archiveWorktreeState === 'ARCHIVE_WORKTREE_STATE_RECLAIMED';
        if (!missing) {
          try { await store.unarchive(id, 'ARCHIVE_RECOVERY_MODE_KEEP_EXISTING'); }
          catch (error) {
            const reason = extractStructuredErrorReason(error);
            const isMissingWorktree =
              reason === 'WORKTREE_MISSING' ||
              (!reason && /worktree|工作树|工作目录/i.test(String(error)));
            if (!isMissingWorktree) throw error;
            missing = true;
          }
        }
        if (missing && current()) {
          const mode = await askSerial({
            title: beforeSend ? tArchive('restoreBeforeSendTitle') : tArchive('restoreTitle'),
            detail: tArchive('restoreMissingDetail'), choices: getRecoveryChoices(),
          });
          if (!mode || !current() || (beforeSend && useSessionStore.getState().activeSessionId !== id)) return false;
          await store.unarchive(id, mode);
        }
        if (!current()) return false;
        setUndo((prev) => prev?.sessionId === id ? null : prev);
        store.setViewing(false);
        const sessions = useSessionStore.getState();
        if (sessions.activeSessionId === id) await sessions.selectSession(id);
        toast(tArchive('restoredToast'));
        return true;
      }),
      async reclaim(session) {
        await runSessionTask(session.sessionId, async () => {
          const ok = await askSerial({ title: tArchive('reclaimTitle'), detail: tArchive('reclaimDetail'), choices: [['release', tArchive('reclaimAction')]] });
          if (!ok || !current()) return false;
          await useArchiveStore.getState().reclaim(session.sessionId);
          return true;
        });
      },
    };
}
