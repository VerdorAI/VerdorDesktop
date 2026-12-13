import * as React from 'react';
import { ArrowUp, Pencil, Play, Trash2 } from 'lucide-react';
import {
  buildLocalQueueStorageKey,
  deserializeLocalQueueItems,
  savePersistedLocalQueue,
  type LocalQueuePausedReason,
  type LocalQueueStorageAdapter,
} from '@shared/types/index';
import type { LocalQueueEnqueuePayload } from '../composer/useComposerSubmit';
import { sessionQueue, type LocalQueueItem } from './sessionQueue';
import { DockedRim } from '@/components/ui/docked-rim';
import { cn } from '@/lib/utils';

// ==============================
// 导出本机待发队列展示组件属性与 Hook 契约
// ==============================

/** 最近一次会话轮次结束的终态枚举（用于 H02 区分正常完成 vs 中止/失败）。 */
export type LocalQueueTurnTerminalStatus = 'completed' | 'aborted' | 'failed' | null;

/**
 * {@link LocalQueueBar} 本机待发暂存队列组件属性。
 */
export interface LocalQueueBarProps {
  /** 当前会话按序排列的本机待发队列条目（空数组时不渲染）。 */
  readonly items: readonly LocalQueueItem[];
  /** 点击「恢复发送」清除暂停态并尝试立即续发的回调。 */
  readonly onResume?: () => void;
  /** 按稳定 ID 锁定单项，避免编辑期间原文出队。 */
  readonly onEditItem: (item: LocalQueueItem) => void;
  readonly onFinishEdit?: (itemId: string, markup?: string) => void;
  /** 点击某条「上移」调整发送优先级时的回调。 */
  readonly onMoveUpItem: (itemId: string) => void;
  /** 点击某条「移除」时的回调。 */
  readonly onRemoveItem: (itemId: string) => void;
  /** 可选一键清空整条本机待发队列的回调。 */
  readonly onClearAll?: () => void;
  /**
   * 呈现形态：
   * - `'card'`（默认）：独立圆角卡片；
   * - `'rim'`：复用 {@link DockedRim} 贴合于 `ComposerBar` 顶沿的融合式托盘（`workRimSlot`）。
   */
  readonly variant?: 'card' | 'rim';
  /** 附加到队列卡片容器的样式类名。 */
  readonly className?: string;
}

/**
 * {@link useSessionLocalQueue} 会话级本机持久化队列 Hook 的配置选项。
 */
export interface UseSessionLocalQueueOptions {
  /** 当前会话 ID；为空时返回空队列且不读写存储。 */
  readonly sessionId: string | null | undefined;
  /** 当前会话轮次是否正在流式运行中。 */
  readonly isTurnRunning: boolean;
  /** 当前会话最近一轮的终态（H02：仅 `'completed'` 允许自动续发，`'aborted'` / `'failed'` 强制暂停）。 */
  readonly lastTurnTerminalStatus?: LocalQueueTurnTerminalStatus;
  /** 当前是否存在未决审批、问询或授权阻塞（阻塞时自动暂停队列）。 */
  readonly hasBlockingGate: boolean;
  /** 服务端接管后，本机旧草稿只允许取回编辑。 */
  readonly daemonFollowUp?: boolean;
  /** 当前会话是否处于错误态（出错时自动暂停队列防止连续误发）。 */
  readonly hasError: boolean;
  /** 本轮正常结束后自动或手动恢复触发续发队首条目的回调。 */
  readonly onDispatchItem: (item: LocalQueueItem) => Promise<boolean> | boolean;
  /** 可选存储适配器覆写（主要用于单测注入内存存储）。 */
  readonly storage?: LocalQueueStorageAdapter | null;
}

/**
 * {@link useSessionLocalQueue} 返回的队列状态与操作句柄。
 */
export interface UseSessionLocalQueueResult {
  readonly items: readonly LocalQueueItem[];
  readonly enqueue: (payload: LocalQueueEnqueuePayload) => boolean;
  readonly moveUp: (itemId: string) => void;
  readonly remove: (itemId: string) => void;
  readonly beginEdit: (itemId: string) => void;
  readonly finishEdit: (itemId: string, markup?: string) => void;
  readonly pauseAll: (reason: LocalQueuePausedReason) => void;
  readonly resume: () => void;
  readonly clear: () => void;
}

// ==============================
// 导出暂停文案格式化与跨会话落盘对账辅助
// ==============================

/**
 * 将 {@link LocalQueuePausedReason} 映射为面向用户的中文安全提示文案。
 */
export function formatLocalQueuePausedLabel(reason: LocalQueuePausedReason): string {
  switch (reason) {
    case 'restored_after_reload':
      return '已暂停 · 点击恢复发送（上次会话恢复）';
    case 'approval':
      return '已暂停 · 待处理阻塞审批或问询';
    case 'error':
      return '已暂停 · 上轮执行中止或异常，请确认后恢复';
  }
}

function getDefaultBrowserStorage(): LocalQueueStorageAdapter | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return null;
    }
    const candidate = (globalThis as { localStorage?: unknown }).localStorage;
    if (
      candidate &&
      typeof candidate === 'object' &&
      typeof (candidate as LocalQueueStorageAdapter).getItem === 'function' &&
      typeof (candidate as LocalQueueStorageAdapter).setItem === 'function' &&
      typeof (candidate as LocalQueueStorageAdapter).removeItem === 'function'
    ) {
      return candidate as LocalQueueStorageAdapter;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * `[Renderer]` 按 `(sessionId, itemId)` 对账删除持久化存储中的单条已发送队列项（H03 跨会话防重发）。
 *
 * @remarks
 * 当会话 A 的续发 RPC 在途期间用户已切至会话 B 且 RPC 最终成功时，使用本函数直接清理
 * 会话 A 在持久化存储中的对应队首条目，既不污染会话 B 的 React 状态，也杜绝切回 A 时重复发送。
 */
export function removePersistedLocalQueueItem(
  sessionId: string,
  itemId: string,
  storage: LocalQueueStorageAdapter | null = getDefaultBrowserStorage(),
): boolean {
  const normalizedId = sessionId.trim();
  if (!normalizedId || !itemId || !storage) return false;
  try {
    const raw = storage.getItem(buildLocalQueueStorageKey(normalizedId));
    if (!raw) return true;
    const current = deserializeLocalQueueItems(raw, {
      sessionId: normalizedId,
      markRestoredAsPaused: false,
    });
    const next = current.filter((item) => item.id !== itemId);
    return savePersistedLocalQueue(normalizedId, next, storage);
  } catch {
    return false;
  }
}

// ==============================
// 导出会话级持久化待发队列 Hook
// ==============================

/**
 * `[Renderer]` 按 `sessionId` 落盘持久化的本机待发暂存队列状态机（`design/0019 §5.6`）。
 *
 * @remarks
 * - **刷新重开强制安全暂停**：每次切入或刷新水合 `sessionId` 时，调用 `loadPersistedLocalQueue`
 *   将落盘条目强制置为 `pausedReason: 'restored_after_reload'`，绝不自动乱发也不丢草稿；
 * - **H02 终态严格区分**：仅当同会话从 running 收敛为 idle 且 `lastTurnTerminalStatus === 'completed'`
 *   时才自动续发队首；若终态为 `'aborted'` 或 `'failed'` 一律自动暂停队列（`pauseAll('error')`）；
 * - **H03 在途跨会话对账**：若会话 A 的续发 RPC 在途期间切至会话 B 且返回 `sent === true`，
 *   仍对账删除 A 在持久化存储中的对应 `head.id`，防止切回 A 重复发送；
 * - **M01 可靠手动恢复**：`resume()` 绝不在 `setState` updater 内同步读局部变量，而是通过独立
 *   `manualResumeSeq` 经 `useEffect` 在状态提交后派发队首，并在无阻塞门控时允许覆盖上轮历史错误重试。
 */
export function useSessionLocalQueue({
  sessionId,
  isTurnRunning,
  lastTurnTerminalStatus = null,
  hasBlockingGate: blocked,
  daemonFollowUp = false,
  hasError,
  onDispatchItem,
  storage,
}: UseSessionLocalQueueOptions): UseSessionLocalQueueResult {
  const hasBlockingGate = blocked || daemonFollowUp;
  const normalizedSessionId = (sessionId || '').trim();
  const queue = React.useMemo(() => sessionQueue(normalizedSessionId, storage), [normalizedSessionId, storage]);
  const items = React.useSyncExternalStore(queue.subscribe, queue.snapshot, queue.snapshot);
  const commitItems = queue.update;
  const prevRunningRef = React.useRef(isTurnRunning);
  const prevHasErrorRef = React.useRef(hasError);
  const errorAcknowledgedRef = React.useRef(false);
  const manualResumeHandledRef = React.useRef(0);

  const [manualResumeSeq, setManualResumeSeq] = React.useState(0);
  React.useEffect(() => {
    prevRunningRef.current = isTurnRunning;
    prevHasErrorRef.current = hasError;
    errorAcknowledgedRef.current = false;
    manualResumeHandledRef.current = manualResumeSeq;
    commitItems((prev) => prev.length ? prev.map((item) => ({
      ...item, editing: false, pausedReason: 'restored_after_reload',
    })) : prev);
  }, [queue]);

  const enqueue = React.useCallback(
    (payload: LocalQueueEnqueuePayload) => {
      if (!normalizedSessionId || (!payload.plainText && !payload.attachments?.length && !payload.mentions.length)) return false;

      const shouldPauseForError = hasError && !errorAcknowledgedRef.current;
      const entry: LocalQueueItem = {
        id: `lq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        sessionId: normalizedSessionId,
        ...structuredClone(payload),
        createdUnixMs: Date.now(),
        pausedReason: hasBlockingGate ? 'approval' : shouldPauseForError ? 'error' : null,
      };
      commitItems((prev) => {
        if (!entry.insertNext) return [...prev, entry];
        // 同级插入保持提交顺序；不能挤掉正在投递、编辑或等待恢复的队首。
        const index = prev.findIndex((item) =>
          !item.sending && !item.editing && !item.pausedReason && !item.insertNext,
        );
        return index < 0 ? [...prev, entry] : [...prev.slice(0, index), entry, ...prev.slice(index)];
      });
      return true;
    },
    [commitItems, normalizedSessionId, hasBlockingGate, hasError],
  );

  const moveUp = React.useCallback(
    (itemId: string) => {
      commitItems((prev) => {
        const idx = prev.findIndex((item) => item.id === itemId);
        if (idx <= 0 || prev[idx - 1].sending) return prev;
        const copy = [...prev];
        const tmp = copy[idx - 1];
        copy[idx - 1] = copy[idx];
        copy[idx] = tmp;
        return copy;
      });
    },
    [commitItems],
  );

  const remove = React.useCallback(
    (itemId: string) => {
      commitItems((prev) => prev.filter((item) => item.sending || item.id !== itemId));
    },
    [commitItems],
  );

  const pauseAll = React.useCallback(
    (reason: LocalQueuePausedReason) => {
      commitItems((prev) => {
        if (prev.length === 0) return prev;
        const alreadyPaused = prev.every((item) => item.pausedReason === reason);
        if (alreadyPaused) return prev;
        return prev.map((item) => ({ ...item, pausedReason: reason }));
      });
    },
    [commitItems],
  );

  const clear = React.useCallback(() => {
    commitItems((prev) => prev.filter((item) => item.sending));
  }, [commitItems]);

  // 遇到阻塞审批/问询或新出现的错误边沿时自动暂停本机队列；用户显式点击恢复后放行历史错误直至出现新错误
  React.useEffect(() => {
    const errorBecameTrue = !prevHasErrorRef.current && hasError;
    prevHasErrorRef.current = hasError;

    if (!hasError) {
      errorAcknowledgedRef.current = false;
    } else if (errorBecameTrue) {
      errorAcknowledgedRef.current = false;
    }

    if (items.length === 0) return;
    if (daemonFollowUp) {
      pauseAll('restored_after_reload');
    } else if (hasBlockingGate) {
      pauseAll('approval');
    } else if (hasError && !errorAcknowledgedRef.current) {
      pauseAll('error');
    }
  }, [daemonFollowUp, hasBlockingGate, hasError, items.length, pauseAll]);

  const dispatchHeadIfReady = React.useCallback(
    (
      candidateList: readonly LocalQueueItem[],
      options: { readonly ignoreHistoricalError?: boolean } = {},
    ) => {
      if (isTurnRunning || hasBlockingGate || !candidateList.length) return;
      if (hasError && !options.ignoreHistoricalError && !errorAcknowledgedRef.current) return;
      void queue.dispatch(onDispatchItem);
    },
    [isTurnRunning, hasBlockingGate, hasError, onDispatchItem, queue],
  );

  // H02：监听同会话轮次从 running 收敛为 idle：仅 completed 自动续发，aborted/failed 一律强制暂停
  React.useEffect(() => {
    if (isTurnRunning) prevRunningRef.current = true;

    // 图片读取可能晚于本轮结束；首次从空队列入队时也要消费刚到达的终态。
    if (isTurnRunning || !items.length) return;
    if (!prevRunningRef.current || !lastTurnTerminalStatus || items[0].sending) return;
    if (lastTurnTerminalStatus === 'completed' && items[0].editing) return;
    prevRunningRef.current = false;

    if (lastTurnTerminalStatus === 'aborted' || lastTurnTerminalStatus === 'failed') {
      errorAcknowledgedRef.current = false;
      pauseAll('error');
      return;
    }

    if (lastTurnTerminalStatus === 'completed' && !hasBlockingGate && !hasError) {
      dispatchHeadIfReady(items);
    }
  }, [
    isTurnRunning,
    lastTurnTerminalStatus,
    items,
    hasBlockingGate,
    hasError,
    pauseAll,
    dispatchHeadIfReady,
  ]);

  // M01：在状态提交后可靠响应用户手动「恢复发送」，避免在 setState updater 内同步读取队列并允许覆盖历史错误重试
  React.useEffect(() => {
    if (manualResumeSeq <= manualResumeHandledRef.current) return;
    if (isTurnRunning || hasBlockingGate) return;
    if (items.length === 0) {
      manualResumeHandledRef.current = manualResumeSeq;
      return;
    }
    if (items[0].pausedReason || items[0].editing) {
      return;
    }
    manualResumeHandledRef.current = manualResumeSeq;
    dispatchHeadIfReady(items, { ignoreHistoricalError: true });
  }, [manualResumeSeq, items, isTurnRunning, hasBlockingGate, dispatchHeadIfReady]);

  const resume = React.useCallback(() => {
    if (hasBlockingGate) return;
    errorAcknowledgedRef.current = true;
    commitItems((prev) => prev.map((item) => ({ ...item, pausedReason: null })));
    setManualResumeSeq((seq) => seq + 1);
  }, [hasBlockingGate, commitItems]);

  return {
    items,
    enqueue,
    moveUp,
    remove,
    beginEdit: queue.beginEdit,
    finishEdit: queue.finishEdit,
    pauseAll,
    resume,
    clear,
  };
}

function QueueItemEditor({ item, index, onFinish }: {
  item: LocalQueueItem;
  index: number;
  onFinish: (id: string, markup?: string) => void;
}) {
  const [value, setValue] = React.useState(item.markup);
  const canSave = Boolean(value.trim() || item.attachments?.length);
  return (
    <div role="listitem" data-slot="local-queue-editor" className="space-y-1 rounded-lg bg-background/55 p-2">
      <textarea
        autoFocus
        rows={2}
        aria-label={`编辑第 ${index + 1} 条待发消息`}
        className="block w-full resize-y bg-transparent text-xs text-foreground select-text"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            onFinish(item.id);
          } else if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            if (canSave) onFinish(item.id, value.trim());
          }
        }}
      />
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{item.attachments?.map((file) => file.name).join('、')}</span>
        <button type="button" className="cursor-pointer px-1" onClick={() => onFinish(item.id)}>取消</button>
        <button type="button" disabled={!canSave} className="cursor-pointer px-1 text-primary disabled:opacity-50"
          onClick={() => onFinish(item.id, value.trim())}>保存</button>
      </div>
    </div>
  );
}

// ==============================
// 导出本机待发暂存队列 UI 组件
// ==============================

/**
 * `[Renderer]` 紧贴输入舱正上方的诚实本机待发暂存队列条（`design/0019 §5.6`）。
 *
 * @remarks
 * - 刷新恢复后强显琥珀态「已暂停 · 点击恢复发送」按钮，绝不自动乱发；
 * - 每条支持「上移」「退回输入舱编辑」「移除」，清晰标注队列序号与本机暂存边界。
 */
export const LocalQueueBar = React.memo(function LocalQueueBar({
  items,
  onResume,
  onEditItem,
  onFinishEdit,
  onMoveUpItem,
  onRemoveItem,
  onClearAll,
  variant = 'card',
  className,
}: LocalQueueBarProps) {
  if (items.length === 0) {
    return null;
  }

  const pausedReason = items.find((item) => item.pausedReason)?.pausedReason ?? null;
  const isPaused = Boolean(pausedReason);
  const editing = items.some((item) => item.editing);

  const innerContent = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <span
          data-slot="local-queue-status"
          className={cn(
            'flex min-w-0 items-center gap-2 font-medium',
            isPaused ? 'text-amber' : 'text-foreground',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              isPaused ? 'bg-amber' : 'bg-primary dot-running',
            )}
          />
          <span className="truncate">
            {pausedReason
              ? formatLocalQueuePausedLabel(pausedReason)
              : `本机待发暂存队列 · ${items.length} 条`}
          </span>
        </span>

        <div className="flex shrink-0 items-center gap-1.5">
          {isPaused && onResume ? (
            <button
              type="button"
              data-slot="local-queue-resume"
              onClick={onResume}
              className="inline-flex h-6 items-center gap-1 rounded-md bg-primary/14 px-2 text-[11px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/22"
            >
              <Play className="size-2.5 fill-current" strokeWidth={1.75} />
              <span>恢复发送</span>
            </button>
          ) : null}

          {onClearAll && items.length > 1 ? (
            <button
              type="button"
              data-slot="local-queue-clear"
              onClick={onClearAll}
              className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-destructive"
            >
              清空
            </button>
          ) : null}
        </div>
      </div>

      <div role="list" className="max-h-[min(34vh,280px)] space-y-1 overflow-y-auto">
        {items.map((item, idx) => item.editing && onFinishEdit ? (
          <QueueItemEditor key={item.id} item={item} index={idx} onFinish={onFinishEdit} />
        ) : (
          <div
            key={item.id}
            role="listitem"
            data-slot="local-queue-item"
            data-queue-item-id={item.id}
            className={cn(
              'flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5',
              variant === 'rim' ? 'bg-background/55' : 'bg-muted/50',
            )}
          >
            <span className="min-w-0 flex-1 truncate text-foreground/90 select-text" title={item.plainText}>
              <span className="mr-1.5 font-mono text-[10.5px] text-muted-foreground tabular">
                #{idx + 1}
              </span>
              {item.sending ? (
                <span>发送中 · </span>
              ) : item.insertNext ? (
                <span className="mr-1.5 rounded bg-primary/10 px-1 py-0.5 text-[10.5px] text-primary">优先待发</span>
              ) : null}
              {item.attachments?.length ? (
                <span title={item.attachments.map((file) => file.name).join('、')}>
                  {item.attachments.every((file) => file.kind === 'ATTACHMENT_KIND_IMAGE')
                    ? `${item.attachments.length} 张图片`
                    : `${item.attachments.length} 个附件`} · {item.attachments[0].name} · 仅本窗口保留 · {' '}
                </span>
              ) : null}
              <span>{item.plainText || item.markup}</span>
            </span>

            <div className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
              {idx > 0 && !items[idx - 1].sending ? (
                <button
                  type="button"
                  data-slot="local-queue-move-up"
                  aria-label={`上移第 ${idx + 1} 条`}
                  title="上移优先级"
                  onClick={() => onMoveUpItem(item.id)}
                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  <ArrowUp className="size-3" strokeWidth={1.75} />
                  <span>上移</span>
                </button>
              ) : null}

              {!item.sending && !editing ? (
                <button
                  type="button"
                  data-slot="local-queue-edit"
                  aria-label={`编辑第 ${idx + 1} 条`}
                  title="编辑这条消息"
                  onClick={() => onEditItem(item)}
                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  <Pencil className="size-3" strokeWidth={1.75} />
                  <span>编辑</span>
                </button>
              ) : null}

              <button
                type="button"
                disabled={item.sending}
                data-slot="local-queue-remove"
                aria-label={`撤回第 ${idx + 1} 条`}
                title="撤回这条消息"
                onClick={() => onRemoveItem(item.id)}
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 tx-fast cursor-pointer hover:text-destructive"
              >
                <Trash2 className="size-3" strokeWidth={1.75} />
                <span>撤回</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </>
  );

  if (variant === 'rim') {
    return (
      <DockedRim
        role="region"
        aria-label="本机待发暂存队列"
        data-slot="local-queue-bar"
        data-paused={isPaused ? 'true' : 'false'}
        data-paused-reason={pausedReason ?? undefined}
        tone={isPaused ? 'amber' : 'default'}
        className={cn('space-y-1.5 px-3 py-2', className)}
      >
        {innerContent}
      </DockedRim>
    );
  }

  return (
    <div
      role="region"
      aria-label="本机待发暂存队列"
      data-slot="local-queue-bar"
      data-paused={isPaused ? 'true' : 'false'}
      data-paused-reason={pausedReason ?? undefined}
      className={cn(
        'space-y-1.5 rounded-lg border bg-card/92 px-3 py-2 text-[12px] text-foreground',
        isPaused ? 'border-amber-soft' : 'border-border',
        className,
      )}
    >
      {innerContent}
    </div>
  );
});
