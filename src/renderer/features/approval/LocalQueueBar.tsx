/**
 * `[Renderer]` 会话级本机持久化待发暂存队列状态机 Hook 与叠层队列条 UI 组件模块。
 *
 * @remarks
 * 落实 `design/0019 §5.6`（刷新恢复强制安全暂停、终态区分、在途跨会话对账）与 `design/0054`（运行中排队/插队投递协同）。
 */

import * as React from 'react';
import {
  ArrowUp,
  ChevronDown,
  ChevronsDown,
  ChevronUp,
  Pencil,
  Play,
  SendHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildLocalQueueStorageKey,
  deserializeLocalQueueItems,
  savePersistedLocalQueue,
  type LocalQueuePausedReason,
  type LocalQueueStorageAdapter,
} from '@shared/types/index';
import type { LocalQueueEnqueuePayload } from '../composer/useComposerSubmit';
import {
  sessionQueue,
  type LocalQueueDispatchOutcome,
  type LocalQueueItem,
} from './sessionQueue';
import { DockedRim, QueueStackLayers } from '@/components/ui/docked-rim';
import {
  bindPlainSkillRefsToMarkup,
  collectKnownSkillNames,
  parseMarkupSegments,
  resolveInlineChipPresentation,
} from '@/features/composer/composerTriggers';
import { InlineLabel } from '@/features/link-preview';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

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
  /** 当前会话是否处于流式运行态（运行中明确标注「停止当前任务并发送」，BUG 0098）。 */
  readonly isTurnRunning?: boolean;
  /** 点击「恢复发送」清除暂停态并尝试立即续发的回调。 */
  readonly onResume?: () => void;
  /** 点击某条「编辑」将内容回填到下方真实输入框并原地锁定该条时的回调。 */
  readonly onEditItem: (item: LocalQueueItem) => void;
  /** 点击编辑中条目的「取消编辑」图标，解除锁定并恢复输入框草稿的回调。 */
  readonly onCancelEditItem?: (itemId: string) => void;
  /** 保留可选签名兼容既有调用方；当前编辑统一走下方真实输入框提交回写。 */
  readonly onFinishEdit?: (itemId: string, update?: string | LocalQueueEnqueuePayload) => void;
  /** 点击某条「立刻发送」时的回调（运行中会先中断当前回合再立即发出，空闲/暂停时直接置顶发送）。 */
  readonly onSendNowItem?: (itemId: string) => void;
  /** 是否因阻塞审批或中断中暂时禁用「立刻发送」。 */
  readonly sendNowDisabled?: boolean;
  /** 点击某条「上移」调整发送优先级时的回调。 */
  readonly onMoveUpItem: (itemId: string) => void;
  /** 点击某条「撤回」从队列移除并退回下方真实输入框时的回调。 */
  readonly onRemoveItem: (itemId: string) => void;
  /** 可选一键清空整条本机待发队列的回调。 */
  readonly onClearAll?: () => void;
  /** 可选向下暂收整个待发队列浮层的回调（收起为单行摘要条，不遮挡主对话时间线）。 */
  readonly onCollapse?: () => void;
  /** 多条待发时是否默认展开为完整列表；默认 `false` 呈向上叠层堆叠，点击可展开。 */
  readonly defaultExpanded?: boolean;
  /**
   * 呈现形态：
   * - `'card'`（默认）：独立圆角卡片；
   * - `'rim'`：复用 {@link DockedRim} 贴合于 `ComposerBar` 顶沿的融合式托盘（`workRimSlot`）。
   */
  readonly variant?: 'card' | 'rim';
  /**
   * 是否以纯内容模式渲染（仅在 `variant="rim"` 时生效）：
   * 为 `true` 时不自行包裹 {@link DockedRim} 外壳，交由 `ComposerBar` 一体化共享顶沿托盘壳体统一承载（`BUG 0129`）。
   *
   * @defaultValue false
   */
  readonly bare?: boolean;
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
  /** 当前会话快照是否已与 `sessionId` 对齐（未就绪时冻结自动暂停边沿与空闲抢跑续发，BUG 0133）。 */
  readonly viewReady?: boolean;
  /** 本轮正常结束后自动或手动恢复触发续发队首条目的回调。 */
  readonly onDispatchItem: (item: LocalQueueItem) => Promise<LocalQueueDispatchOutcome> | LocalQueueDispatchOutcome;
  /** 当前轮次运行中，用户点击某条「立刻发送」时触发中断当前回合的回调。 */
  readonly onInterruptTurn?: () => Promise<boolean> | boolean;
  /** 可选存储适配器覆写（主要用于单测注入内存存储）。 */
  readonly storage?: LocalQueueStorageAdapter | null;
}

/**
 * {@link useSessionLocalQueue} 返回的队列状态与操作句柄。
 */
export interface UseSessionLocalQueueResult {
  readonly items: readonly LocalQueueItem[];
  readonly enqueue: (payload: LocalQueueEnqueuePayload) => boolean;
  readonly sendNow: (itemId: string) => Promise<void>;
  readonly moveUp: (itemId: string) => void;
  readonly remove: (itemId: string) => void;
  readonly beginEdit: (itemId: string) => void;
  readonly finishEdit: (itemId: string, update?: string | LocalQueueEnqueuePayload) => void;
  readonly pauseAll: (reason: LocalQueuePausedReason) => void;
  readonly resume: () => void;
  readonly clear: () => void;
}

// ==============================
// 导出暂停文案格式化与跨会话落盘对账辅助
// ==============================

function tLocalQueue(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(`approval.localQueue.${key}`, {
      ns: 'chat',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

/**
 * 将 {@link LocalQueuePausedReason} 映射为面向用户的安全提示文案。
 */
export function formatLocalQueuePausedLabel(reason: LocalQueuePausedReason): string {
  switch (reason) {
    case 'restored_after_reload':
      return tLocalQueue('pausedRestored');
    case 'approval':
      return tLocalQueue('pausedApproval');
    case 'error':
      return tLocalQueue('pausedError');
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
  viewReady = true,
  onDispatchItem,
  onInterruptTurn,
  storage,
}: UseSessionLocalQueueOptions): UseSessionLocalQueueResult {
  const hasBlockingGate = blocked;
  const normalizedSessionId = (sessionId || '').trim();
  const queue = React.useMemo(() => sessionQueue(normalizedSessionId, storage), [normalizedSessionId, storage]);
  const items = React.useSyncExternalStore(queue.subscribe, queue.snapshot, queue.snapshot);
  const commitItems = queue.update;
  const syncedQueueRef = React.useRef<typeof queue | null>(viewReady ? queue : null);
  const prevRunningRef = React.useRef(viewReady ? isTurnRunning : false);
  const prevHasErrorRef = React.useRef(viewReady ? hasError : false);
  const prevBlockingGateRef = React.useRef(viewReady ? hasBlockingGate : false);
  const errorAcknowledgedRef = React.useRef(false);
  const manualResumeHandledRef = React.useRef(0);
  const sendNowTargetIdRef = React.useRef<string | null>(null);

  const [manualResumeSeq, setManualResumeSeq] = React.useState(0);
  React.useEffect(() => {
    syncedQueueRef.current = null;
    errorAcknowledgedRef.current = false;
    manualResumeHandledRef.current = manualResumeSeq;
    sendNowTargetIdRef.current = null;
    // BUG 0096 & 0133: 仅退出编辑态；不在切换瞬间把旧会话 view 写入边沿基准，等目标会话快照对齐后再校准。
    commitItems((prev) =>
      prev.some((item) => item.editing)
        ? prev.map((item) => (item.editing ? { ...item, editing: false } : item))
        : prev,
    );
  }, [queue]);

  // BUG 0133：当目标会话快照对齐（viewReady === true）时，以本会话真实快照初始化边沿基准，
  // 彻底阻断切会话异步窗口期内旧会话的 running/error/approval 状态污染新会话队列。
  React.useEffect(() => {
    if (!viewReady) {
      syncedQueueRef.current = null;
      return;
    }
    if (syncedQueueRef.current !== queue) {
      syncedQueueRef.current = queue;
      prevRunningRef.current = isTurnRunning;
      prevHasErrorRef.current = hasError;
      prevBlockingGateRef.current = hasBlockingGate;
    }
  }, [viewReady, queue, isTurnRunning, hasError, hasBlockingGate]);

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
        // BUG 0096: 同级插入保持提交顺序，不挤掉正在投递或编辑的队首，但不再因首条是普通暂停项而反转插到队尾。
        const index = prev.findIndex((item) =>
          !item.sending && !item.editing && !item.insertNext,
        );
        return index < 0 ? [...prev, entry] : [...prev.slice(0, index), entry, ...prev.slice(index)];
      });
      return true;
    },
    [commitItems, normalizedSessionId, hasBlockingGate, hasError],
  );

  const moveUp = React.useCallback(
    (itemId: string) => {
      // BUG 0096: 上移重排时立即清除残留 sendNowTargetIdRef，防止暂停/报错态下误发。
      sendNowTargetIdRef.current = null;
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
      if (sendNowTargetIdRef.current === itemId) {
        sendNowTargetIdRef.current = null;
      }
      commitItems((prev) => prev.filter((item) => item.sending || item.id !== itemId));
    },
    [commitItems],
  );

  const pauseAll = React.useCallback(
    (reason: LocalQueuePausedReason) => {
      // BUG 0096: 进入暂停态立即清除残留 sendNowTargetIdRef，杜绝绕过暂停检查误发。
      sendNowTargetIdRef.current = null;
      commitItems((prev) => {
        if (prev.length === 0) return prev;
        const alreadyPaused = prev.every((item) => item.pausedReason === reason);
        if (alreadyPaused) return prev;
        return prev.map((item) => (item.sending ? item : { ...item, pausedReason: reason }));
      });
    },
    [commitItems],
  );

  const clear = React.useCallback(() => {
    sendNowTargetIdRef.current = null;
    commitItems((prev) => prev.filter((item) => item.sending));
  }, [commitItems]);

  const beginEdit = React.useCallback(
    (itemId: string) => {
      if (sendNowTargetIdRef.current === itemId) {
        sendNowTargetIdRef.current = null;
      }
      queue.beginEdit(itemId);
    },
    [queue],
  );

  // BUG 0096 & 0097 & 0133: 仅在目标会话视图就绪后响应阻塞门控或错误边沿自动暂停，
  // 杜绝切换会话窗口期旧会话错误/审批态跨会话传染暂停。
  React.useEffect(() => {
    if (!viewReady) return;
    const errorBecameTrue = !prevHasErrorRef.current && hasError;
    const blockingGateCleared = prevBlockingGateRef.current && !hasBlockingGate;
    prevHasErrorRef.current = hasError;
    prevBlockingGateRef.current = hasBlockingGate;

    if (!hasError) {
      errorAcknowledgedRef.current = false;
    } else if (errorBecameTrue) {
      errorAcknowledgedRef.current = false;
      sendNowTargetIdRef.current = null;
    }
    if (hasBlockingGate) {
      sendNowTargetIdRef.current = null;
    }

    if (items.length === 0) return;
    if (hasBlockingGate) {
      pauseAll('approval');
    } else if (errorBecameTrue) {
      // BUG 0133：仅在当前会话新产生错误边沿时自动暂停；静态残留的历史错误在切换会话回来后绝不误暂停已有队列。
      pauseAll('error');
    } else if (blockingGateCleared) {
      commitItems((prev) =>
        prev.some((item) => item.pausedReason === 'approval')
          ? prev.map((item) =>
              item.pausedReason === 'approval' ? { ...item, pausedReason: null } : item,
            )
          : prev,
      );
    }
  }, [viewReady, daemonFollowUp, hasBlockingGate, hasError, items.length, pauseAll, commitItems]);

  const dispatchHeadIfReady = React.useCallback(
    (
      candidateList: readonly LocalQueueItem[],
      options: { readonly ignoreHistoricalError?: boolean } = {},
    ) => {
      if (!viewReady || isTurnRunning || hasBlockingGate || !candidateList.length) return;
      if (hasError && !options.ignoreHistoricalError && !errorAcknowledgedRef.current) return;
      void queue.dispatch(onDispatchItem);
    },
    [viewReady, isTurnRunning, hasBlockingGate, hasError, onDispatchItem, queue],
  );

  // H02：监听同会话轮次从 running 收敛为 idle：仅 completed 自动续发，aborted/failed 一律强制暂停；
  // 若用户显式点击了某条消息的「立刻发送」主动打断当前回合，则在收敛后放行该条立即投递。
  React.useEffect(() => {
    if (!viewReady) return;
    if (isTurnRunning) prevRunningRef.current = true;

    // 图片读取可能晚于本轮结束；首次从空队列入队时也要消费刚到达的终态。
    if (isTurnRunning || !items.length) return;

    const pendingSendNowId = sendNowTargetIdRef.current;
    if (
      pendingSendNowId &&
      items[0].id === pendingSendNowId &&
      !items[0].sending &&
      !items[0].editing &&
      !items[0].pausedReason
    ) {
      sendNowTargetIdRef.current = null;
      prevRunningRef.current = false;
      errorAcknowledgedRef.current = true;
      if (!hasBlockingGate) {
        dispatchHeadIfReady(items, { ignoreHistoricalError: true });
      }
      return;
    }

    if (!prevRunningRef.current || !lastTurnTerminalStatus || items[0].sending) return;
    if (lastTurnTerminalStatus === 'completed' && items[0].editing) return;
    prevRunningRef.current = false;

    if (lastTurnTerminalStatus === 'aborted' || lastTurnTerminalStatus === 'failed') {
      errorAcknowledgedRef.current = false;
      pauseAll('error');
      return;
    }

    if (lastTurnTerminalStatus === 'completed' && !hasBlockingGate && !hasError) {
      if (!items[0].pausedReason) {
        dispatchHeadIfReady(items);
      }
    }
  }, [
    viewReady,
    isTurnRunning,
    lastTurnTerminalStatus,
    items,
    hasBlockingGate,
    hasError,
    pauseAll,
    dispatchHeadIfReady,
  ]);

  // BUG 0096 & 0097 & 0133: 空闲态若队首已完全就绪且当前会话快照已对齐，自动安全续发。
  React.useEffect(() => {
    if (
      !viewReady ||
      isTurnRunning ||
      hasBlockingGate ||
      hasError ||
      daemonFollowUp ||
      items.length === 0
    ) {
      return;
    }
    const head = items[0];
    if (head.sending || head.editing || head.pausedReason) return;
    if (lastTurnTerminalStatus === 'aborted' || lastTurnTerminalStatus === 'failed') return;
    dispatchHeadIfReady(items);
  }, [
    viewReady,
    isTurnRunning,
    hasBlockingGate,
    hasError,
    daemonFollowUp,
    items,
    lastTurnTerminalStatus,
    dispatchHeadIfReady,
  ]);

  // M01：在状态提交后可靠响应用户手动「恢复发送」，避免在 setState updater 内同步读取队列并允许覆盖历史错误重试
  React.useEffect(() => {
    if (!viewReady) return;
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
  }, [viewReady, manualResumeSeq, items, isTurnRunning, hasBlockingGate, dispatchHeadIfReady]);

  const resume = React.useCallback(() => {
    if (hasBlockingGate) return;
    errorAcknowledgedRef.current = true;
    commitItems((prev) => prev.map((item) => ({ ...item, pausedReason: null })));
    setManualResumeSeq((seq) => seq + 1);
  }, [hasBlockingGate, commitItems]);

  const sendNow = React.useCallback(
    async (itemId: string) => {
      if (hasBlockingGate) return;
      const current = queue.snapshot();
      const idx = current.findIndex((item) => item.id === itemId);
      if (idx < 0) return;
      const target = current[idx];
      if (target.sending || target.editing) return;
      if (idx > 0 && current[0]?.sending) return;

      errorAcknowledgedRef.current = true;
      commitItems((prev) => {
        const currentIdx = prev.findIndex((item) => item.id === itemId);
        if (currentIdx < 0) return prev;
        const picked = prev[currentIdx];
        if (picked.sending || picked.editing) return prev;
        if (currentIdx > 0 && prev[0]?.sending) return prev;
        const promoted: LocalQueueItem = { ...picked, pausedReason: null };
        return [promoted, ...prev.slice(0, currentIdx), ...prev.slice(currentIdx + 1)];
      });

      if (!isTurnRunning) {
        sendNowTargetIdRef.current = null;
        await queue.dispatch(onDispatchItem);
        return;
      }

      if (!onInterruptTurn) return;
      sendNowTargetIdRef.current = itemId;
      try {
        const interrupted = await onInterruptTurn();
        if (interrupted === false && sendNowTargetIdRef.current === itemId) {
          sendNowTargetIdRef.current = null;
        }
      } catch {
        if (sendNowTargetIdRef.current === itemId) {
          sendNowTargetIdRef.current = null;
        }
      }
    },
    [commitItems, hasBlockingGate, isTurnRunning, onDispatchItem, onInterruptTurn, queue],
  );

  return {
    items,
    enqueue,
    sendNow,
    moveUp,
    remove,
    beginEdit,
    finishEdit: queue.finishEdit,
    pauseAll,
    resume,
    clear,
  };
}

// ==============================
// 导出本机待发暂存队列 UI 组件
// ==============================

/**
 * 将本机/远端待发队列的原始摘要文本中的 `{{ref:...}}` 标记与已知 `/skill` 渲染为紧凑行内 Label 片段。
 */
export function renderQueuedSummaryContent(
  rawSource: string,
  knownSkillNames: ReadonlySet<string>,
): React.ReactNode {
  if (!rawSource) return <span>{rawSource}</span>;
  const bound = rawSource.includes('/')
    ? bindPlainSkillRefsToMarkup(rawSource, { knownSkillNames })
    : rawSource;
  if (!bound.includes('{{ref:')) {
    return <span>{rawSource}</span>;
  }
  const segments = parseMarkupSegments(bound);
  return (
    <span>
      {segments.map((segment, index) => {
        if (segment.type === 'newline') {
          return <React.Fragment key={`nl-${index}`}> </React.Fragment>;
        }
        if (segment.type === 'text') {
          return <React.Fragment key={`txt-${index}`}>{segment.text}</React.Fragment>;
        }
        const presentation = resolveInlineChipPresentation(
          segment.targetKey,
          segment.displayName,
        );
        return (
          <InlineLabel
            key={`chip-${index}-${segment.targetKey}`}
            presentation={presentation}
            compact
            className="mx-0.5 py-0 text-[11px]"
          />
        );
      })}
    </span>
  );
}

/**
 * `[Renderer]` 紧贴输入舱正上方的诚实本机待发暂存队列条（`design/0019 §5.6`）。
 *
 * @remarks
 * - 多条待发时默认以**向上叠层堆叠卡片**呈现，点击卡片主体或叠层角标可展开完整列表，展开后可随时收起；
 * - 刷新恢复后强显琥珀态「已暂停 · 点击恢复发送」按钮，绝不自动乱发；
 * - 行内操作全部采用纯图标按钮（立刻发送 / 上移 / 编辑 / 撤回），编辑与撤回均回填至下方真实对话输入框。
 */
export const LocalQueueBar = React.memo(function LocalQueueBar({
  items,
  isTurnRunning = false,
  onResume,
  onSendNowItem,
  sendNowDisabled = false,
  onEditItem,
  onCancelEditItem,
  onMoveUpItem,
  onRemoveItem,
  onClearAll,
  onCollapse,
  defaultExpanded = false,
  variant = 'card',
  bare = false,
  className,
}: LocalQueueBarProps) {
  const { t } = useAppTranslation('chat');
  const workspaceSkills = useWorkspaceStore((s) => s.skills);
  const workspaceSlashCommands = useWorkspaceStore((s) => s.slashCommands);
  const sessionAvailableCommands = useSessionStore((s) => s.view.availableCommands);
  const knownSkillNames = React.useMemo(
    () =>
      collectKnownSkillNames(workspaceSkills, [
        ...workspaceSlashCommands,
        ...(sessionAvailableCommands ?? []),
      ]),
    [sessionAvailableCommands, workspaceSkills, workspaceSlashCommands],
  );
  const [expanded, setExpanded] = React.useState(defaultExpanded);

  React.useEffect(() => {
    if (items.length <= 1) {
      setExpanded(false);
    }
  }, [items.length]);

  if (items.length === 0) {
    return null;
  }

  const pausedReason = items.find((item) => item.pausedReason)?.pausedReason ?? null;
  const isPaused = Boolean(pausedReason);
  const editing = items.some((item) => item.editing);
  const isStacked = items.length > 1 && !expanded;

  const renderItemSummary = (item: LocalQueueItem, idx: number) => (
    <span className="min-w-0 flex-1 truncate text-foreground/90 select-text" title={item.plainText}>
      <span className="mr-1.5 font-mono text-[10.5px] text-muted-foreground tabular">
        #{idx + 1}
      </span>
      {item.editing ? (
        <span
          data-slot="local-queue-editing-badge"
          className="mr-1.5 rounded bg-emphasis/14 px-1 py-0.5 text-[10.5px] font-medium text-emphasis"
        >
          {t('approval.localQueue.editingBadge')}
        </span>
      ) : item.sending ? (
        <span>{t('approval.localQueue.sendingPrefix')}</span>
      ) : item.insertNext ? (
        <span className="mr-1.5 rounded bg-emphasis/10 px-1 py-0.5 text-[10.5px] text-emphasis">
          {t('approval.localQueue.priorityBadge')}
        </span>
      ) : null}
      {item.attachments?.length ? (
        <span title={item.attachments.map((file) => file.name).join(t('archive.listSeparator'))}>
          {item.attachments.every((file) => file.kind === 'ATTACHMENT_KIND_IMAGE')
            ? t('approval.localQueue.imagesCount', { count: item.attachments.length })
            : t('approval.localQueue.filesCount', { count: item.attachments.length })} · {item.attachments[0].name} · {t('approval.localQueue.windowOnlyNote')} · {' '}
        </span>
      ) : null}
      {renderQueuedSummaryContent(item.markup || item.plainText, knownSkillNames)}
    </span>
  );

  const renderItemActions = (item: LocalQueueItem, idx: number, allowMoveUp: boolean) => (
    <div
      className="flex shrink-0 items-center gap-0.5 text-muted-foreground"
      onClick={(event) => event.stopPropagation()}
    >
      {item.editing ? (
        <button
          type="button"
          data-slot="local-queue-cancel-edit"
          aria-label={t('approval.localQueue.cancelEditAria', { num: idx + 1 })}
          title={t('approval.localQueue.cancelEditTitle')}
          onClick={() => onCancelEditItem?.(item.id)}
          className="flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      ) : (
        <>
          {onSendNowItem && !item.sending && !editing ? (
            <button
              type="button"
              disabled={sendNowDisabled}
              data-slot="local-queue-send-now"
              aria-label={
                isTurnRunning
                  ? t('approval.localQueue.stopAndSendAria', { num: idx + 1 })
                  : t('approval.localQueue.sendNowAria', { num: idx + 1 })
              }
              title={
                isTurnRunning
                  ? t('approval.localQueue.stopAndSendTitle')
                  : t('approval.localQueue.sendNowTitle')
              }
              onClick={() => onSendNowItem(item.id)}
              className="flex size-6 items-center justify-center rounded-md tx-fast cursor-pointer hover:bg-emphasis/14 hover:text-emphasis disabled:pointer-events-none disabled:opacity-40"
            >
              <SendHorizontal className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}

          {allowMoveUp && idx > 0 && !items[idx - 1].sending ? (
            <button
              type="button"
              data-slot="local-queue-move-up"
              aria-label={t('approval.localQueue.moveUpAria', { num: idx + 1 })}
              title={t('approval.localQueue.moveUpTitle')}
              onClick={() => onMoveUpItem(item.id)}
              className="flex size-6 items-center justify-center rounded-md tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <ArrowUp className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}

          {!item.sending && !editing ? (
            <button
              type="button"
              data-slot="local-queue-edit"
              aria-label={t('approval.localQueue.editAria', { num: idx + 1 })}
              title={t('approval.localQueue.editTitle')}
              onClick={() => onEditItem(item)}
              className="flex size-6 items-center justify-center rounded-md tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <Pencil className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}
        </>
      )}

      <button
        type="button"
        disabled={item.sending}
        data-slot="local-queue-remove"
        aria-label={t('approval.localQueue.removeAria', { num: idx + 1 })}
        title={t('approval.localQueue.removeTitle')}
        onClick={() => onRemoveItem(item.id)}
        className="flex size-6 items-center justify-center rounded-md tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive disabled:pointer-events-none disabled:opacity-40"
      >
        <Trash2 className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );

  const headItem = items.find((item) => item.editing) ?? items[0];
  const headIdx = items.indexOf(headItem);

  const innerContent = (
    <>
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-2 text-[11.5px]',
          variant === 'rim' && 'px-1',
        )}
      >
        <span
          data-slot="local-queue-status"
          onClick={items.length > 1 ? () => setExpanded((prev) => !prev) : undefined}
          className={cn(
            'flex min-w-0 items-center gap-2 font-medium',
            items.length > 1 && 'cursor-pointer',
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
              : t('approval.localQueue.statusCount', { count: items.length })}
          </span>
        </span>

        <div className="flex shrink-0 items-center gap-1">
          {onCollapse ? (
            <button
              type="button"
              data-slot="local-queue-collapse-sheet"
              aria-label={t('approval.localQueue.collapseSheetAria')}
              title={t('approval.localQueue.collapseSheetTitle')}
              onClick={onCollapse}
              className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              {items.length > 1 && !isStacked ? (
                <ChevronsDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          ) : null}

          {isPaused && onResume ? (
            <button
              type="button"
              data-slot="local-queue-resume"
              aria-label={t('approval.localQueue.resumeTitle')}
              title={t('approval.localQueue.resumeTitle')}
              onClick={onResume}
              className="flex size-6 cursor-pointer items-center justify-center rounded-md text-emphasis tx-fast hover:bg-emphasis/14"
            >
              <Play className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          {onClearAll && items.length > 1 ? (
            <button
              type="button"
              data-slot="local-queue-clear"
              aria-label={t('approval.localQueue.clearAllTitle')}
              title={t('approval.localQueue.clearAllTitle')}
              onClick={onClearAll}
              className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          {items.length > 1 ? (
            <button
              type="button"
              data-slot={isStacked ? 'local-queue-expand' : 'local-queue-collapse'}
              aria-expanded={!isStacked}
              aria-label={
                isStacked
                  ? t('approval.localQueue.expandAllAria', { count: items.length })
                  : t('approval.localQueue.collapseStackAria')
              }
              title={
                isStacked
                  ? t('approval.localQueue.expandAllTitle')
                  : t('approval.localQueue.collapseStackTitle')
              }
              onClick={() => setExpanded((prev) => !prev)}
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {isStacked ? (
                <ChevronUp className="size-3.5" strokeWidth={1.75} />
              ) : (
                <ChevronDown className="size-3.5" strokeWidth={1.75} />
              )}
            </button>
          ) : null}
        </div>
      </div>

      {isStacked ? (
        <div data-slot="local-queue-stack-inner">
          <QueueStackLayers count={items.length} variant={variant} slot="local-queue-stack-layer" />

          <div
            role="button"
            tabIndex={0}
            data-slot="local-queue-stack-toggle"
            aria-expanded={false}
            aria-label={t('approval.localQueue.stackToggleAria', { count: items.length })}
            title={t('approval.localQueue.stackToggleTitle', { count: items.length })}
            onClick={() => setExpanded(true)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setExpanded(true);
              }
            }}
            className={cn(
              'relative z-[1] flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 tx-fast cursor-pointer',
              headItem.editing
                ? 'border-primary/40 bg-primary/[0.08]'
                : variant === 'rim'
                  ? 'border-border/60 bg-background/80 hover:bg-background/95'
                  : 'border-border/60 bg-muted/75 hover:bg-muted/95',
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {renderItemSummary(headItem, headIdx)}
              <span
                data-slot="local-queue-stack-count"
                className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-accent/80 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground tabular"
              >
                <span>+{items.length - 1}</span>
                <ChevronUp className="size-3" strokeWidth={1.75} aria-hidden="true" />
              </span>
            </div>

            {renderItemActions(headItem, headIdx, false)}
          </div>
        </div>
      ) : (
        <div role="list" className="max-h-[min(34vh,280px)] space-y-1 overflow-y-auto">
          {items.map((item, idx) => (
            <div
              key={item.id}
              role="listitem"
              data-slot="local-queue-item"
              data-queue-item-id={item.id}
              data-editing={item.editing ? 'true' : undefined}
              className={cn(
                'flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 tx-fast',
                item.editing
                  ? 'bg-primary/[0.08] ring-1 ring-primary/35'
                  : variant === 'rim'
                    ? 'bg-background/55'
                    : 'bg-muted/50',
              )}
            >
              {renderItemSummary(item, idx)}
              {renderItemActions(item, idx, true)}
            </div>
          ))}
        </div>
      )}
    </>
  );

  const queueRegionAria = t('approval.localQueue.regionAria');

  if (variant === 'rim') {
    if (bare) {
      return (
        <div
          role="region"
          aria-label={queueRegionAria}
          data-slot="local-queue-bar"
          data-stacked={isStacked ? 'true' : 'false'}
          data-paused={isPaused ? 'true' : 'false'}
          data-paused-reason={pausedReason ?? undefined}
          className={cn('space-y-1.5 p-2', className)}
        >
          {innerContent}
        </div>
      );
    }
    return (
      <DockedRim
        role="region"
        aria-label={queueRegionAria}
        data-slot="local-queue-bar"
        data-stacked={isStacked ? 'true' : 'false'}
        data-paused={isPaused ? 'true' : 'false'}
        data-paused-reason={pausedReason ?? undefined}
        tone={isPaused ? 'amber' : 'default'}
        className={cn('space-y-1.5 p-2', className)}
      >
        {innerContent}
      </DockedRim>
    );
  }

  return (
    <div
      role="region"
      aria-label={queueRegionAria}
      data-slot="local-queue-bar"
      data-stacked={isStacked ? 'true' : 'false'}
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
