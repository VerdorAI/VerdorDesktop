import {
  loadPersistedLocalQueue,
  savePersistedLocalQueue,
  type LocalQueueStorageAdapter,
  type PersistedLocalQueueItem,
  type SendSessionCommandInput,
  type TurnAttachmentInput,
} from '@shared/types/index';
import { formatAttachmentBytes, type ExternalAttachmentItem } from '../composer/ComposerAttachments';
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

/** 将队列条目中的 `TurnAttachmentInput` 还原为输入舱可直接预览与再次发送的 `ExternalAttachmentItem`。 */
export function turnAttachmentsToExternalFiles(
  attachments?: readonly TurnAttachmentInput[],
): ExternalAttachmentItem[] {
  if (!attachments?.length) return [];
  return attachments.map((att, idx) => {
    const kind: 'image' | 'file' = att.kind === 'ATTACHMENT_KIND_IMAGE' ? 'image' : 'file';
    const rawBytes = att.data ? new Uint8Array(att.data) : null;
    const byteLength = rawBytes?.byteLength ?? att.sizeBytes ?? 0;
    let file: File | undefined;
    if (rawBytes && typeof File === 'function') {
      try {
        file = new File([rawBytes], att.name || `attachment-${idx + 1}`, {
          type: att.mimeType || 'application/octet-stream',
        });
      } catch {
        file = undefined;
      }
    }
    let previewUrl: string | undefined;
    if (kind === 'image' && file && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      try {
        previewUrl = URL.createObjectURL(file);
      } catch {
        previewUrl = undefined;
      }
    }
    return {
      id: `qatt-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      kind,
      name: att.name || `附件 ${idx + 1}`,
      sizeLabel: formatAttachmentBytes(byteLength),
      ...(previewUrl ? { previewUrl } : {}),
      ...(att.localPath ? { localPath: att.localPath } : {}),
      ...(file ? { file } : {}),
    };
  });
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
    // 仅更新当前项内容，保留队列原位置、优先级与未改动元数据；支持纯文本编辑或从真实输入框回写完整图文载荷。
    finishEdit(id: string, update?: string | LocalQueueEnqueuePayload) {
      const target = items.find((item) => item.id === id && item.editing && !item.sending);
      if (!target) return;
      let next: LocalQueueItem = { ...target, editing: false };
      if (typeof update === 'string') {
        const original = markupToPlainPrompt(target.markup).trim();
        const prefix = target.plainText.endsWith(original)
          ? target.plainText.slice(0, target.plainText.length - original.length)
          : '';
        const plainText = prefix + markupToPlainPrompt(update).trim();
        if (!plainText.trim() && !target.attachments?.length) return;
        const oldRefs = new Set(extractMentionsFromMarkup(target.markup));
        const extra = target.mentions?.filter((path) => !oldRefs.has(path)) ?? [];
        const mentions = [...new Set([...extractMentionsFromMarkup(update), ...extra])];
        next = { ...next, markup: update, plainText, mentions };
      } else if (update) {
        if (!update.plainText.trim() && !update.attachments?.length && !update.mentions.length) return;
        const cloned = structuredClone(update);
        next = {
          ...next,
          markup: cloned.markup,
          plainText: cloned.plainText,
          mentions: cloned.mentions,
          attachments: cloned.attachments,
          ...(cloned.modelProvider !== undefined ? { modelProvider: cloned.modelProvider } : {}),
          ...(cloned.modelId !== undefined ? { modelId: cloned.modelId } : {}),
        };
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
