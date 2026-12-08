import * as React from 'react';
import { MessageSquareQuote, Send, X } from 'lucide-react';
import { StatusMicroBadge } from '@/components/ui/status-badge';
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
    <aside data-slot="pending-review-dock" data-outside-collapse-exempt="true" aria-label="待发审阅批注"
      className="popover-glass mx-auto w-full max-w-xl rounded-xl border border-border bg-popover p-2.5 text-xs shadow-[var(--shadow-popover)] select-none">
      {open && <ul className="mb-2 max-h-48 space-y-1 overflow-auto border-b border-border/70 pb-2">
        {comments.map((item) => (
          <li key={item.id} className="flex items-start gap-1.5 rounded-md px-1.5 py-1 hover:bg-accent/65">
            <button type="button" className="min-w-0 flex-1 text-left cursor-pointer" onClick={() => onJump(item)}>
              <span className="block truncate font-mono text-[length:var(--code-font-size)] text-[var(--verdor-lapis)]">{item.filePath}:L{item.startLine}–L{item.endLine}</span>
              <span className="block truncate text-foreground/85" title={item.comment}>{item.comment}</span>
            </button>
            <button type="button" className="rounded p-1 text-muted-foreground hover:text-destructive cursor-pointer" aria-label="删除批注"
              onClick={() => useWorkspaceStore.getState().removePendingReviewComment(item.id)}><X className="size-3.5" /></button>
          </li>
        ))}
      </ul>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-expanded={open} className="mr-auto inline-flex items-center gap-2 text-foreground cursor-pointer"
          onClick={() => setOpen(!open)}>
          <span aria-hidden="true" className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-[var(--verdor-lapis)]/12 text-[var(--verdor-lapis)]">
            <MessageSquareQuote className="size-3.5" strokeWidth={1.75} />
          </span>
          <span className="font-medium">待发送审阅批注</span>
          <StatusMicroBadge tone="lapis" className="tabular">{comments.length} 条</StatusMicroBadge>
        </button>
        <button type="button" disabled={sending} className="h-7 rounded-md border border-border bg-secondary px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:opacity-50"
          onClick={() => void submit(false)}>发给对话框</button>
        <button type="button" disabled={!sessionId || sending}
          className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:opacity-50"
          onClick={() => void submit(true)}><Send className="size-3" /><span>直接发送</span></button>
      </div>
    </aside>
  );
}
