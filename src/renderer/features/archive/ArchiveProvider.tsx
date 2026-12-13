import * as React from 'react';
import { isSubSessionActive, type SessionSummary__Output as Session } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { sessionQueue } from '@/features/approval/sessionQueue';
import { registerKeybindings } from '@/lib/keybindings';
import { presentError } from '@/lib/presentError';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

const recoveryChoices = [
  ['ARCHIVE_RECOVERY_MODE_RECREATE_ON_MAIN_WITH_SNAPSHOT', '从最新主分支新建工作树，迁移封存变更'],
  ['ARCHIVE_RECOVERY_MODE_ATTACH_MAIN_BRANCH_DIRECTLY', '直接挂回主仓，保留补丁但不应用'],
  ['ARCHIVE_RECOVERY_MODE_RESTORE_EXACT_SNAPSHOT_WORKTREE', '按归档时的提交与变更重建原现场'],
] as const;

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

  React.useEffect(() => {
    void useArchiveStore.getState().load().catch(fail);
    return () => { answer(); setUndo(null); };
  }, [node, endpoint, status, answer]);
  React.useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 8000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  const actions = React.useMemo(() => createArchiveActions(node, ask, setUndo), [ask, node, endpoint, status]);

  React.useEffect(() => {
    if (!supported) return;
    return registerKeybindings([{
      id: 'workbench.archiveSession', combo: shortcut || 'mod+shift+a', description: '归档当前对话', allowInInput: true,
      handler: () => {
        const state = useSessionStore.getState();
        const session = state.sessions.find((s) => s.sessionId === state.activeSessionId);
        if (session && !session.parentSessionId && !Number(session.archivedUnixMs) && !document.querySelector('[role="dialog"], [role="menu"]')) {
          void actions.archive([session]);
        }
      },
    }]);
  }, [actions, shortcut, supported]);

  return <Context.Provider value={actions}>
    {children}
    {undo && <div role="status" className="fixed bottom-6 left-1/2 z-[var(--z-modal)] flex max-w-[80vw] -translate-x-1/2 items-center gap-3 rounded-xl border border-border bg-popover px-4 py-2 text-sm shadow-lg">
      <span className="truncate">已归档「{undo.title || '未命名对话'}」</span>
      <Button variant="ghost" size="sm" onClick={() => void actions.restore(undo)}>撤销</Button>
    </div>}
    <Dialog open={!!question} onOpenChange={(open) => { if (!open) answer(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{question?.title}</DialogTitle><DialogDescription>{question?.detail}</DialogDescription></DialogHeader>
        {question?.choices.map(([value, text]) => <Button key={value} variant="outline" onClick={() => answer(value)}>{text}</Button>)}
        <DialogFooter><Button variant="ghost" onClick={() => answer()}>取消</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </Context.Provider>;
}

/** 每个设备独立串行化交互，不在确认之前发起强制操作。 */
export function createArchiveActions(
  node: string | null,
  ask: (prompt: Question) => Promise<string | undefined>,
  setUndo: React.Dispatch<React.SetStateAction<Session | null>>,
): Actions {
    let busy = false;
    const current = () => useConnectionStore.getState().activeNodeId === node && useArchiveStore.getState().supported;
    const run = async (task: () => Promise<boolean>) => {
      if (!current() || busy) return false;
      busy = true;
      try { return await task() && current(); }
      catch (error) { if (current()) fail(error); return false; }
      finally { busy = false; }
    };
    return {
      async archive(sessions, batch = false) {
        await run(async () => {
          let success = 0, pinned = 0, skipped = 0, failed = 0;
          for (const original of sessions) {
            if (!current()) return false;
            const id = original.sessionId;
            const session = useSessionStore.getState().sessions.find((s) => s.sessionId === id) ?? original;
            if (batch && (session.pinned || useUiStore.getState().pinnedSessionIds.includes(id))) { pinned++; continue; }
            const guard = archiveGuard(session);
            if (batch && guard !== 'idle') { skipped++; continue; }
            if (guard === 'queued') { toast('请先处理对话或子对话的待发队列'); return false; }
            const confirm = () => ask({
              title: '中止并归档对话？',
              detail: `「${session.title || '未命名对话'}」或子对话正在运行或等待审批。将中止运行并取消审批，不会自动重发。`,
              choices: [['force', '中止并归档']],
            });
            const force = guard === 'confirm';
            if (force && (!await confirm() || !current())) return false;
            try {
              await useArchiveStore.getState().archive(id, force);
            } catch (error) {
              // 远端可能在本机检查后启动新轮次，不能对任意前置条件错误强制重试。
              if (!/running|pending approval|正在运行|待审批/i.test(String(error)) || force) {
                if (!batch) throw error;
                failed++; continue;
              }
              if (batch) { skipped++; continue; }
              if (!current() || !await confirm() || !current()) return false;
              await useArchiveStore.getState().archive(id, true);
            }
            success++;
            if (!batch && current()) setUndo(session);
          }
          if (batch && current()) toast(`已归档 ${success} · 跳过置顶 ${pinned} · 需处理 ${skipped} · 失败 ${failed}`);
          return true;
        });
      },
      restore: (session, beforeSend) => run(async () => {
        const id = session.sessionId;
        if (!current() || (beforeSend && useSessionStore.getState().activeSessionId !== id)) return false;
        const store = useArchiveStore.getState();
        let missing = session.archiveWorktreeState === 'ARCHIVE_WORKTREE_STATE_RECLAIMED';
        if (!missing) {
          try { await store.unarchive(id, 'ARCHIVE_RECOVERY_MODE_KEEP_EXISTING'); }
          catch (error) {
            if (!/worktree|工作树|工作目录/i.test(String(error))) throw error;
            missing = true;
          }
        }
        if (missing && current()) {
          const mode = await ask({
            title: beforeSend ? '恢复工作树后发送' : '恢复对话',
            detail: '原工作树已不存在。请选择接续方式，取消将保留草稿。', choices: recoveryChoices,
          });
          if (!mode || !current() || (beforeSend && useSessionStore.getState().activeSessionId !== id)) return false;
          await store.unarchive(id, mode);
        }
        if (!current()) return false;
        setUndo((prev) => prev?.sessionId === id ? null : prev);
        store.setViewing(false);
        const sessions = useSessionStore.getState();
        if (sessions.activeSessionId === id) await sessions.selectSession(id);
        toast('已恢复对话');
        return true;
      }),
      async reclaim(session) {
        await run(async () => {
          const ok = await ask({ title: '释放工作树空间？', detail: '将移除独立工作树目录，保留对话与归档快照。恢复时需重新选择接续方式。', choices: [['release', '释放工作树空间']] });
          if (!ok || !current()) return false;
          await useArchiveStore.getState().reclaim(session.sessionId);
          return true;
        });
      },
    };
}
