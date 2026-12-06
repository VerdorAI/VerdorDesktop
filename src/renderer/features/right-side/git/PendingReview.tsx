import * as React from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import { useSessionStore } from '@/stores/session.store';
import { formatPendingReviewForComposer, useWorkspaceStore, type PendingReviewComment } from '@/stores/workspace.store';
import { useUiStore } from '@/stores/ui.store';

export function PendingReview({ comments, onJump, open, setOpen, sending, setSending }: {
  comments: readonly PendingReviewComment[];
  onJump: (comment: PendingReviewComment) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  sending: boolean;
  setSending: (sending: boolean) => void;
}) {
  const sessionId = useSessionStore((state) => state.activeSessionId);
  if (!comments.length) return null;

  const submit = async (direct: boolean) => {
    if (sending) return;
    const ws = useWorkspaceStore.getState();
    const prompt = formatPendingReviewForComposer(comments.map((item) => ({
      ...item, filePath: item.workspaceRoot ? `${item.workspaceRoot}/${item.filePath}` : item.filePath,
    })));
    setSending(true);
    try {
      if (direct) {
        if (!sessionId) return;
        const response = await useSessionStore.getState().sendCommand({ sessionId, submitTurn: { prompt, mentions: [] } });
        if (response.status === 'COMMAND_ACK_STATUS_REJECTED') throw new Error(response.message || '会话拒绝了审阅指令');
      } else {
        ws.enqueueComposerQuote({
          filePath: comments[0].filePath, label: `审阅意见 · ${comments.length} 条`, snippet: prompt,
          kind: 'code', reviewIds: comments.map(({ id }) => id),
        });
      }
      comments.forEach(({ id }) => ws.removePendingReviewComment(id));
      setOpen(false);
      useUiStore.getState().pushToast(direct ? '审阅意见已发送' : '审阅意见已加入对话框');
    } catch (err) {
      useUiStore.getState().pushToast(String(err), 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <aside data-outside-collapse-exempt="true" aria-label="Pending Review"
      className="mx-auto w-full max-w-xl rounded-lg border border-review/40 bg-card p-2 text-xs shadow-md">
      {open && <ul className="mb-2 max-h-48 space-y-1 overflow-auto">
        {comments.map((item) => (
          <li key={item.id} className="flex items-start gap-1 rounded px-1 hover:bg-review/10">
            <button type="button" className="min-w-0 flex-1 py-1 text-left" onClick={() => onJump(item)}>
              <span className="block truncate font-mono text-[length:var(--code-font-size)] text-review">{item.filePath}:L{item.startLine}–L{item.endLine}</span>
              <span className="block truncate" title={item.comment}>{item.comment}</span>
            </button>
            <button type="button" className="p-1 hover:text-destructive" aria-label="删除批注"
              onClick={() => useWorkspaceStore.getState().removePendingReviewComment(item.id)}><X className="size-3.5" /></button>
          </li>
        ))}
      </ul>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-expanded={open} className="mr-auto inline-flex items-center gap-1 text-review"
          onClick={() => setOpen(!open)}><MessageSquare className="size-3.5" />待发批注 {comments.length}</button>
        <button type="button" disabled={sending} className="rounded px-1 py-0.5 hover:bg-review/10"
          onClick={() => void submit(false)}>发给对话框</button>
        <button type="button" disabled={!sessionId || sending}
          className="inline-flex items-center gap-1 rounded bg-review/15 px-1.5 py-0.5 text-review disabled:opacity-50"
          onClick={() => void submit(true)}><Send className="size-3" />直接发送</button>
      </div>
    </aside>
  );
}
