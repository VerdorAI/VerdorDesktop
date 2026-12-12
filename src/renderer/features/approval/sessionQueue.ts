import {
  loadPersistedLocalQueue,
  savePersistedLocalQueue,
  type LocalQueueStorageAdapter,
  type PersistedLocalQueueItem,
  type SendSessionCommandInput,
} from '@shared/types/index';
import { extractMentionsFromMarkup, markupToPlainPrompt } from '../composer/composerTriggers';
import type { LocalQueueEnqueuePayload } from '../composer/useComposerSubmit';

export type LocalQueueItem = PersistedLocalQueueItem & Partial<LocalQueueEnqueuePayload> & {
  readonly sending?: boolean;
  readonly editing?: boolean;
};

/** 旧版纯文字记录没有 mentions，只有这类记录需要从标记重建引用。 */
export function queuedTurn(item: LocalQueueItem, extract: (markup: string) => string[]): SendSessionCommandInput {
  return {
    sessionId: item.sessionId,
    submitTurn: {
      prompt: item.plainText,
      mentions: item.mentions ?? extract(item.markup),
      ...(item.attachments?.length ? { attachments: item.attachments } : {}),
      ...(item.modelProvider ? { modelProvider: item.modelProvider } : {}),
      ...(item.modelId ? { modelId: item.modelId } : {}),
    },
  };
}

// 二进制不可交给仅保存文本的序列化器。切换会话保留原快照，刷新后绝不恢复残缺正文。
const pending = new Map<string, ReturnType<typeof createQueue>>();

export function sessionQueue(sessionId: string, storage?: LocalQueueStorageAdapter | null) {
  const existing = pending.get(sessionId);
  return existing && existing.storage === storage ? existing : createQueue(sessionId, storage);
}

function createQueue(sessionId: string, storage?: LocalQueueStorageAdapter | null) {
  let items: LocalQueueItem[] = loadPersistedLocalQueue(sessionId, storage);
  const listeners = new Set<() => void>();
  const queue = {
    storage,
    snapshot: () => items,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(change: (prev: LocalQueueItem[]) => LocalQueueItem[]) {
      const next = change(items);
      if (next === items || !sessionId) return;
      items = next;
      if (items.length) pending.set(sessionId, queue);
      else pending.delete(sessionId);
      savePersistedLocalQueue(sessionId, items.filter((item) => !item.attachments?.length), storage);
      listeners.forEach((notify) => notify());
    },
    beginEdit(id: string) {
      const target = items.find((item) => item.id === id);
      if (!target || target.sending || items.some((item) => item.editing)) return;
      queue.update((prev) => prev.map((item) => item === target ? { ...item, editing: true } : item));
    },
    // 仅更新当前项的正文，保留队列位置、附件、模型参数和输入时附加的代码摘录。
    finishEdit(id: string, markup?: string) {
      const target = items.find((item) => item.id === id && item.editing && !item.sending);
      if (!target) return;
      let next = { ...target, editing: false };
      if (markup !== undefined) {
        const original = markupToPlainPrompt(target.markup).trim();
        const prefix = target.plainText.endsWith(original)
          ? target.plainText.slice(0, target.plainText.length - original.length)
          : '';
        const plainText = prefix + markupToPlainPrompt(markup).trim();
        if (!plainText.trim() && !target.attachments?.length) return;
        const oldRefs = new Set(extractMentionsFromMarkup(target.markup));
        const extra = target.mentions?.filter((path) => !oldRefs.has(path)) ?? [];
        const mentions = [...new Set([...extractMentionsFromMarkup(markup), ...extra])];
        next = { ...next, markup, plainText, mentions };
      }
      queue.update((prev) => prev.map((item) => item === target ? next : item));
    },
    async dispatch(send: (item: LocalQueueItem) => Promise<boolean> | boolean) {
      const head = items[0];
      if (!head || head.sending || head.editing || head.pausedReason) return;
      queue.update((prev) => [{ ...head, sending: true }, ...prev.slice(1)]);
      let sent = false;
      try {
        sent = await send(head);
      } catch {
        // 保留整个快照，等待用户显式重试。
      }
      queue.update((prev) => sent
        ? prev.filter((item) => item.id !== head.id)
        : prev.map((item) => ({ ...item, sending: false, pausedReason: 'error' })));
    },
  };
  return queue;
}
