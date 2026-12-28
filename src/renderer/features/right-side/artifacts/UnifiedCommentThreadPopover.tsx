/**
 * `[Renderer]` 统一锚定评论线程浮层（`design/0071` / `design/0055`）。
 *
 * @remarks
 * 同时服务工作区 Markdown 文件（`WORKSPACE_FILE`）与内置产物（`ARTIFACT`，覆盖 `document` 与 `web`），
 * 挂载于 `z-[var(--z-popover)]` 层级：
 * - 四态自然语义徽标：「待发送」「已发给对话」「已解决」「原位置已变更」；
 * - 展示多轮用户与智能体回复历史（`entries`）；
 * - 支持新建评论线程、回复、标记已解决/重新打开以及删除未发草稿或整条线程；
 * - 严守 `spec/0007`（零工程黑话）与 `spec/0008`（默认 `select-none`，仅正文与输入域 `select-text`）。
 */

import * as React from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  MessageSquarePlus,
  MessageSquareQuote,
  RotateCcw,
  Send,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { hasUnsentUserEntries, type CommentThreadDto } from '@shared/types/artifact';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useArtifactStore } from '@/stores/artifact.store';
import { useUiStore } from '@/stores/ui.store';
import { resolveArtifactTargetNodeId } from './artifactDeviceHelpers';
import type { UnifiedCommentThreadPopoverProps } from './viewer-types';

// ==============================
// 导出状态归类纯函数与辅助
// ==============================

export { hasUnsentUserEntries };

/** 统一评论线程的自然状态分类标识。 */
export type CommentThreadVisualState = 'pending' | 'sent' | 'resolved';

/**
 * 判断一条统一评论线程是否仍处于未发给对话的草稿态（`sentUnixMs === 0 && status === 'OPEN'`）。
 */
export function isCommentThreadUnsentDraft(thread: CommentThreadDto): boolean {
  return thread.status === 'OPEN' && thread.sentUnixMs <= 0 && !thread.sentSessionId.trim();
}

/**
 * 推导一条统一评论线程在 L0–L2 界面应展示的自然状态、是否原位置变更以及是否存在未发追问。
 */
export function resolveCommentThreadVisualState(thread: CommentThreadDto): {
  readonly state: CommentThreadVisualState;
  readonly isMissingAnchor: boolean;
  readonly hasUnsentFollowUp: boolean;
} {
  const isMissingAnchor = Boolean(thread.anchor?.missing);
  if (thread.status === 'RESOLVED') {
    return { state: 'resolved', isMissingAnchor, hasUnsentFollowUp: false };
  }
  if (thread.sentUnixMs > 0 || thread.sentSessionId.trim().length > 0) {
    const hasUnsentFollowUp = hasUnsentUserEntries(thread);
    return { state: 'sent', isMissingAnchor, hasUnsentFollowUp };
  }
  return { state: 'pending', isMissingAnchor, hasUnsentFollowUp: false };
}

function formatThreadAnchorBadge(thread: CommentThreadDto): string {
  const anchor = thread.anchor;
  if (!anchor) return '';
  const startBlock = anchor.startBlock || anchor.blockIndex || 0;
  const endBlock = anchor.endBlock || startBlock;
  if (startBlock > 0) {
    return endBlock > startBlock ? `§${startBlock}–§${endBlock}` : `§${startBlock}`;
  }
  if (anchor.elementTag?.trim()) {
    return `<${anchor.elementTag.trim()}>`;
  }
  if (anchor.startLine > 0) {
    const endLine = anchor.endLine >= anchor.startLine ? anchor.endLine : anchor.startLine;
    return endLine > anchor.startLine
      ? `L${anchor.startLine}–L${endLine}`
      : `L${anchor.startLine}`;
  }
  if (anchor.version > 0) {
    return `v${anchor.version}`;
  }
  return '';
}

function formatCompactTime(unixMs: number): string {
  if (!Number.isFinite(unixMs) || unixMs <= 0) return '';
  try {
    return new Date(unixMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

// ==============================
// 导出统一评论线程浮层组件
// ==============================

/**
 * `[Renderer]` 产物与文件详情共享的统一评论线程定位浮层组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0071`、`design/0085`、`spec/0007` 与 `spec/0008`；
 * 基于锚点（文档段落、行号范围或版本号）展示已有评论线程，并支持新建讨论、回复、已解决切换、删除及按节点路由提交。
 *
 * @param props - 组件属性 {@link UnifiedCommentThreadPopoverProps}
 * @returns 评论线程浮层元素
 */
export const UnifiedCommentThreadPopover: React.FC<UnifiedCommentThreadPopoverProps> = ({
  open,
  onOpenChange,
  targetKind,
  targetId,
  artifactNodeId,
  targetTitle,
  sessionId,
  anchor,
  threads,
  readOnly = false,
  onThreadCreated,
  onThreadUpdated,
  onThreadDeleted,
  anchorElement,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const resolvedNodeId = resolveArtifactTargetNodeId({
    explicitNodeId: artifactNodeId,
    artifactId: targetKind === 'ARTIFACT' ? targetId : undefined,
  });
  const [newBody, setNewBody] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [replyDrafts, setReplyDrafts] = React.useState<Record<string, string>>({});
  const [busyThreadIds, setBusyThreadIds] = React.useState<Record<string, boolean>>({});
  const [showResolved, setShowResolved] = React.useState(true);

  const openThreads = React.useMemo(
    () => threads.filter((thread) => thread.status !== 'RESOLVED'),
    [threads],
  );
  const resolvedThreads = React.useMemo(
    () => threads.filter((thread) => thread.status === 'RESOLVED'),
    [threads],
  );
  const visibleThreads = React.useMemo(
    () => (showResolved ? threads : openThreads),
    [openThreads, showResolved, threads],
  );

  // 支持 Esc 快捷收起浮层
  React.useEffect(() => {
    if (!open || typeof window === 'undefined') return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onOpenChange, open]);

  const setThreadBusy = React.useCallback((threadId: string, busy: boolean) => {
    setBusyThreadIds((prev) => {
      if (busy) return { ...prev, [threadId]: true };
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
  }, []);

  const handleCreateThread = React.useCallback(async () => {
    const body = newBody.trim();
    if (!body || creating || readOnly || !targetId.trim()) return;
    setCreating(true);
    try {
      const created = await useArtifactStore.getState().createCommentThread(
        {
          targetKind,
          targetId: targetId.trim(),
          creatorSessionId: (sessionId ?? '').trim(),
          anchor,
          body,
        },
        resolvedNodeId,
      );
      if (!created) {
        useUiStore.getState().pushToast(t('artifacts.comments.createFailedToast'), 'error');
        return;
      }
      setNewBody('');
      onThreadCreated?.(created);
    } catch {
      useUiStore.getState().pushToast(t('artifacts.comments.createFailedToast'), 'error');
    } finally {
      setCreating(false);
    }
  }, [
    anchor,
    creating,
    newBody,
    onThreadCreated,
    readOnly,
    resolvedNodeId,
    sessionId,
    t,
    targetId,
    targetKind,
  ]);

  const handleReplyThread = React.useCallback(
    async (threadId: string) => {
      const body = (replyDrafts[threadId] ?? '').trim();
      if (!body || readOnly || busyThreadIds[threadId]) return;
      setThreadBusy(threadId, true);
      try {
        const res = await useArtifactStore.getState().replyCommentThread(
          {
            threadId,
            authorKind: 'USER',
            authorSessionId: (sessionId ?? '').trim(),
            body,
          },
          resolvedNodeId,
        );
        if (!res?.thread) {
          useUiStore.getState().pushToast(t('artifacts.comments.replyFailedToast'), 'error');
          return;
        }
        setReplyDrafts((prev) => {
          const next = { ...prev };
          delete next[threadId];
          return next;
        });
        onThreadUpdated?.(res.thread);
      } catch {
        useUiStore.getState().pushToast(t('artifacts.comments.replyFailedToast'), 'error');
      } finally {
        setThreadBusy(threadId, false);
      }
    },
    [
      busyThreadIds,
      onThreadUpdated,
      readOnly,
      replyDrafts,
      resolvedNodeId,
      sessionId,
      setThreadBusy,
      t,
    ],
  );

  const handleToggleResolved = React.useCallback(
    async (thread: CommentThreadDto) => {
      if (readOnly || busyThreadIds[thread.threadId]) return;
      setThreadBusy(thread.threadId, true);
      try {
        const nextResolved = thread.status !== 'RESOLVED';
        const updated = await useArtifactStore.getState().setCommentThreadResolved(
          {
            threadId: thread.threadId,
            resolved: nextResolved,
          },
          resolvedNodeId,
        );
        if (updated) {
          onThreadUpdated?.(updated);
        }
      } catch (err) {
        useUiStore
          .getState()
          .pushToast(
            t('artifacts.toasts.actionFailed', {
              reason: err instanceof Error ? err.message : String(err),
            }),
            'error',
          );
      } finally {
        setThreadBusy(thread.threadId, false);
      }
    },
    [busyThreadIds, onThreadUpdated, readOnly, resolvedNodeId, setThreadBusy, t],
  );

  const handleDeleteThread = React.useCallback(
    async (thread: CommentThreadDto) => {
      if (readOnly || busyThreadIds[thread.threadId]) return;
      setThreadBusy(thread.threadId, true);
      try {
        const isUnsent = isCommentThreadUnsentDraft(thread);
        const firstEntry = thread.entries[0];
        let deleted = false;
        if (isUnsent && thread.entries.length === 1 && firstEntry?.commentId) {
          deleted = await useArtifactStore
            .getState()
            .deleteUnsentComment({ commentId: firstEntry.commentId }, resolvedNodeId);
        } else {
          deleted = await useArtifactStore
            .getState()
            .deleteCommentThread({ threadId: thread.threadId }, resolvedNodeId);
        }
        if (deleted) {
          onThreadDeleted?.(thread.threadId);
        } else {
          useUiStore.getState().pushToast(t('artifacts.comments.deleteFailedToast'), 'error');
        }
      } catch {
        useUiStore.getState().pushToast(t('artifacts.comments.deleteFailedToast'), 'error');
      } finally {
        setThreadBusy(thread.threadId, false);
      }
    },
    [busyThreadIds, onThreadDeleted, readOnly, resolvedNodeId, setThreadBusy, t],
  );

  const handleDeleteUnsentEntry = React.useCallback(
    async (thread: CommentThreadDto, commentId: string) => {
      if (readOnly || busyThreadIds[thread.threadId] || !commentId) return;
      setThreadBusy(thread.threadId, true);
      try {
        const deleted = await useArtifactStore
          .getState()
          .deleteUnsentComment({ commentId }, resolvedNodeId);
        if (deleted) {
          const remainingEntries = thread.entries.filter((e) => e.commentId !== commentId);
          if (remainingEntries.length === 0) {
            onThreadDeleted?.(thread.threadId);
          } else {
            onThreadUpdated?.({ ...thread, entries: remainingEntries });
          }
        } else {
          useUiStore.getState().pushToast(t('artifacts.comments.deleteFailedToast'), 'error');
        }
      } catch {
        useUiStore.getState().pushToast(t('artifacts.comments.deleteFailedToast'), 'error');
      } finally {
        setThreadBusy(thread.threadId, false);
      }
    },
    [busyThreadIds, onThreadDeleted, onThreadUpdated, readOnly, resolvedNodeId, setThreadBusy, t],
  );

  if (!open) return null;

  const anchorStyle: React.CSSProperties | undefined =
    anchorElement && typeof anchorElement.offsetTop === 'number' && anchorElement.offsetTop > 0
      ? { top: `${Math.max(8, anchorElement.offsetTop)}px` }
      : undefined;

  return (
    <section
      role="dialog"
      aria-label={t('artifacts.comments.title')}
      data-slot="unified-comment-thread-popover"
      data-target-kind={targetKind}
      data-target-id={targetId}
      style={anchorStyle}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      className={cn(
        'popover-glass z-[var(--z-popover)] flex w-full max-w-[392px] flex-col overflow-hidden rounded-xl border border-border bg-popover text-xs text-popover-foreground shadow-[var(--shadow-popover)] select-none',
        className,
      )}
    >
      {/* 顶栏标题、计数与已解决筛选切换 */}
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <MessageSquareQuote
            className="size-3.5 shrink-0 text-[var(--verdor-lapis)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span className="truncate font-semibold text-foreground">
            {t('artifacts.comments.title')}
          </span>
          {targetTitle ? (
            <span className="max-w-[140px] truncate text-[11px] text-muted-foreground" title={targetTitle}>
              · {targetTitle}
            </span>
          ) : null}
          <StatusMicroBadge tone="lapis" className="tabular">
            {t('artifacts.comments.threadCount', { count: visibleThreads.length })}
          </StatusMicroBadge>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {resolvedThreads.length > 0 ? (
            <button
              type="button"
              data-slot="comment-thread-toggle-resolved-btn"
              onClick={() => setShowResolved((prev) => !prev)}
              className="rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {showResolved
                ? t('artifacts.comments.hideResolved')
                : t('artifacts.comments.showResolved', { count: resolvedThreads.length })}
            </button>
          ) : null}
          <button
            type="button"
            data-slot="unified-comment-popover-close-btn"
            aria-label={t('artifacts.actions.close')}
            onClick={() => onOpenChange(false)}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* 线程历史列表 */}
      <div
        data-slot="unified-comment-thread-list"
        className="max-h-[340px] space-y-2.5 overflow-y-auto p-3"
      >
        {visibleThreads.length === 0 ? (
          <div
            data-slot="unified-comment-empty"
            className="rounded-lg bg-muted/45 px-3 py-4 text-center text-[11.5px] leading-relaxed text-muted-foreground"
          >
            {t('artifacts.comments.empty')}
          </div>
        ) : (
          visibleThreads.map((thread) => {
            const { state, isMissingAnchor, hasUnsentFollowUp } =
              resolveCommentThreadVisualState(thread);
            const isUnsent = isCommentThreadUnsentDraft(thread);
            const anchorLabel = formatThreadAnchorBadge(thread);
            const busy = Boolean(busyThreadIds[thread.threadId]);
            const replyText = replyDrafts[thread.threadId] ?? '';

            const statusBadgeTone =
              state === 'pending' ? 'lapis' : state === 'sent' ? 'primary' : 'muted';
            const statusBadgeLabel =
              state === 'pending'
                ? t('artifacts.comments.statusPending')
                : state === 'sent'
                  ? t('artifacts.comments.statusSent')
                  : t('artifacts.comments.statusResolved');

            return (
              <article
                key={thread.threadId}
                data-slot="comment-thread-card"
                data-thread-id={thread.threadId}
                data-thread-state={state}
                data-missing-anchor={isMissingAnchor ? 'true' : 'false'}
                data-has-unsent-followup={hasUnsentFollowUp ? 'true' : 'false'}
                className={cn(
                  'rounded-lg border p-2.5',
                  state === 'resolved'
                    ? 'border-border/60 bg-muted/35'
                    : 'border-border/80 bg-card/90',
                )}
              >
                {/* 线程状态徽标与操作栏 */}
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1">
                    {anchorLabel ? (
                      <StatusMicroBadge tone="lapis" className="font-mono tabular">
                        {anchorLabel}
                      </StatusMicroBadge>
                    ) : null}
                    <StatusMicroBadge
                      data-slot="comment-thread-status-badge"
                      data-status={state}
                      tone={statusBadgeTone}
                    >
                      {statusBadgeLabel}
                    </StatusMicroBadge>
                    {hasUnsentFollowUp ? (
                      <StatusMicroBadge
                        data-slot="comment-thread-followup-badge"
                        tone="lapis"
                      >
                        {t('artifacts.comments.statusUnsentFollowUp')}
                      </StatusMicroBadge>
                    ) : null}
                    {isMissingAnchor ? (
                      <StatusMicroBadge
                        data-slot="comment-thread-missing-badge"
                        tone="amber"
                        icon={<AlertTriangle className="size-2.5" strokeWidth={1.8} />}
                      >
                        {t('artifacts.comments.statusMissing')}
                      </StatusMicroBadge>
                    ) : null}
                  </div>

                  {!readOnly ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-slot="comment-thread-resolve-btn"
                        disabled={busy}
                        title={
                          thread.status === 'RESOLVED'
                            ? t('artifacts.comments.reopen')
                            : t('artifacts.comments.resolve')
                        }
                        aria-label={
                          thread.status === 'RESOLVED'
                            ? t('artifacts.comments.reopen')
                            : t('artifacts.comments.resolve')
                        }
                        onClick={() => void handleToggleResolved(thread)}
                        className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-45"
                      >
                        {thread.status === 'RESOLVED' ? (
                          <>
                            <RotateCcw className="size-3" strokeWidth={1.75} />
                            <span>{t('artifacts.comments.reopen')}</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="size-3" strokeWidth={1.75} />
                            <span>{t('artifacts.comments.resolve')}</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        data-slot="comment-thread-delete-btn"
                        disabled={busy}
                        title={
                          isUnsent
                            ? t('artifacts.comments.deleteDraft')
                            : t('artifacts.comments.deleteThread')
                        }
                        aria-label={
                          isUnsent
                            ? t('artifacts.comments.deleteDraft')
                            : t('artifacts.comments.deleteThread')
                        }
                        onClick={() => void handleDeleteThread(thread)}
                        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive disabled:opacity-45"
                      >
                        <Trash2 className="size-3" strokeWidth={1.75} />
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* 原位置变更温和说明 */}
                {isMissingAnchor ? (
                  <div
                    data-slot="comment-thread-missing-hint"
                    className="mb-1.5 rounded-md bg-[var(--verdor-amber)]/10 px-2 py-1 text-[11px] leading-snug text-foreground/85"
                  >
                    {t('artifacts.comments.missingAnchorHint')}
                  </div>
                ) : null}

                {/* 原文引文摘录 */}
                {thread.anchor.quoteText?.trim() ? (
                  <div className="mb-1.5 truncate rounded-md bg-muted/50 px-2 py-1 text-[11px] text-muted-foreground select-text">
                    「{thread.anchor.quoteText.trim().replace(/\s+/g, ' ')}」
                  </div>
                ) : null}

                {/* 多轮用户与智能体回复消息列表 */}
                <div data-slot="comment-thread-entries" className="space-y-1.5">
                  {thread.entries.map((entry) => {
                    const isAgent = entry.authorKind === 'AGENT';
                    const timeLabel = formatCompactTime(entry.createdUnixMs);
                    const canDeleteSingleUnsent =
                      !readOnly &&
                      !isAgent &&
                      entry.sentUnixMs <= 0 &&
                      thread.entries.length > 1;
                    return (
                      <div
                        key={entry.commentId || `${thread.threadId}-${entry.seq}`}
                        data-slot="comment-thread-entry"
                        data-author-kind={entry.authorKind}
                        className={cn(
                          'rounded-md px-2 py-1.5',
                          isAgent ? 'bg-emphasis/8' : 'bg-muted/40',
                        )}
                      >
                        <div className="mb-0.5 flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground">
                          <span className="inline-flex items-center gap-1 font-medium text-foreground/85">
                            {isAgent ? (
                              <Bot className="size-3 text-emphasis" strokeWidth={1.75} />
                            ) : (
                              <User className="size-3 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                            )}
                            <span>
                              {isAgent
                                ? t('artifacts.comments.authorAgent')
                                : t('artifacts.comments.authorUser')}
                            </span>
                          </span>
                          <div className="flex items-center gap-1">
                            {timeLabel ? <span className="tabular">{timeLabel}</span> : null}
                            {canDeleteSingleUnsent ? (
                              <button
                                type="button"
                                data-slot="comment-entry-delete-draft-btn"
                                disabled={busy}
                                aria-label={t('artifacts.comments.deleteDraft')}
                                title={t('artifacts.comments.deleteDraft')}
                                onClick={() => void handleDeleteUnsentEntry(thread, entry.commentId)}
                                className="rounded p-0.5 text-muted-foreground tx-fast cursor-pointer hover:text-destructive"
                              >
                                <X className="size-3" />
                              </button>
                            ) : null}
                          </div>
                        </div>
                        <p className="select-text whitespace-pre-wrap break-words text-[12px] leading-relaxed text-foreground">
                          {entry.body}
                        </p>
                      </div>
                    );
                  })}
                </div>

                {/* 线程内联回复输入区 */}
                {!readOnly && thread.status !== 'RESOLVED' ? (
                  <form
                    className="mt-2 flex items-end gap-1.5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleReplyThread(thread.threadId);
                    }}
                  >
                    <input
                      type="text"
                      data-slot="comment-thread-reply-input"
                      value={replyText}
                      disabled={busy}
                      onChange={(event) =>
                        setReplyDrafts((prev) => ({
                          ...prev,
                          [thread.threadId]: event.target.value,
                        }))
                      }
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                          event.preventDefault();
                          void handleReplyThread(thread.threadId);
                        }
                      }}
                      placeholder={t('artifacts.comments.replyPlaceholder')}
                      className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-[11.5px] text-foreground outline-none select-text focus:border-[var(--verdor-lapis)]"
                    />
                    <button
                      type="submit"
                      data-slot="comment-thread-reply-btn"
                      disabled={busy || !replyText.trim()}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-secondary px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Send className="size-3" strokeWidth={1.75} />
                      <span>{t('artifacts.comments.sendReply')}</span>
                    </button>
                  </form>
                ) : null}
              </article>
            );
          })
        )}
      </div>

      {/* 底部新建评论线程区或只读提示 */}
      {readOnly ? (
        <div
          data-slot="unified-comment-readonly-hint"
          className="border-t border-border/70 bg-muted/35 px-3 py-2 text-[11px] text-muted-foreground"
        >
          {t('artifacts.comments.readOnlyHint')}
        </div>
      ) : (
        <form
          data-slot="unified-comment-create-form"
          className="border-t border-border/70 bg-muted/25 p-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            void handleCreateThread();
          }}
        >
          {anchor.quoteText?.trim() ? (
            <div className="mb-1.5 truncate rounded bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground select-text">
              「{anchor.quoteText.trim().replace(/\s+/g, ' ')}」
            </div>
          ) : null}
          <textarea
            data-slot="comment-thread-new-input"
            rows={2}
            value={newBody}
            disabled={creating}
            onChange={(event) => setNewBody(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void handleCreateThread();
              }
            }}
            placeholder={t('artifacts.comments.addPlaceholder')}
            className="w-full resize-none rounded-md border border-border bg-background p-2 text-xs text-foreground outline-none select-text focus:border-[var(--verdor-lapis)]"
          />
          <div className="mt-1.5 flex items-center justify-end">
            <button
              type="submit"
              data-slot="comment-thread-create-btn"
              disabled={creating || !newBody.trim()}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <MessageSquarePlus className="size-3.5" strokeWidth={1.75} />
              <span>{t('artifacts.comments.addComment')}</span>
            </button>
          </div>
        </form>
      )}
    </section>
  );
};
UnifiedCommentThreadPopover.displayName = 'UnifiedCommentThreadPopover';
