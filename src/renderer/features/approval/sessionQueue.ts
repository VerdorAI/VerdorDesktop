/**
 * `[Renderer]` 按 `sessionId` 隔离的本机待发队列内存/持久化存储状态容器与附件还原辅助模块（对应 `design/0019 §5.6`）。
 *
 * @remarks
 * 区分进程内切换会话与冷刷新恢复语义（冷刷新强制暂停防误发，进程内切换保留队列快照），
 * 二进制附件仅驻留内存并在 `localStorage` 持久化时跳过，避免破坏纯文本序列化与截断图文草稿。
 */

import {
  loadPersistedLocalQueue,
  savePersistedLocalQueue,
  type LocalQueueStorageAdapter,
  type PersistedLocalQueueItem,
  type SendSessionCommandInput,
  type TurnAttachmentInput,
} from '@shared/types/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { formatAttachmentBytes, type ExternalAttachmentItem } from '../composer/ComposerAttachments';
import { extractMentionsFromMarkup, markupToPlainPrompt } from '../composer/composerTriggers';
import type { LocalQueueEnqueuePayload } from '../composer/useComposerSubmit';

// ==============================
// 导出队列条目契约与载荷转换辅助
// ==============================

/**
 * 本机待发队列中的单条消息条目（合并持久化元数据与运行时发送/编辑瞬态标志）。
 */
export type LocalQueueItem = PersistedLocalQueueItem & Partial<LocalQueueEnqueuePayload> & {
  /** 是否正在向后端提交本条消息。 */
  readonly sending?: boolean;
  /** 是否已回填到下方输入框并原地锁定编辑。 */
  readonly editing?: boolean;
};

/** 队首投递回调结果：`'deferred'` 表示会话已切离或视图/门控瞬态未就绪，仅解除发送态而绝不误标错误暂停（BUG 0133）。 */
export type LocalQueueDispatchOutcome = boolean | 'deferred';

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

// ==============================
// 私有二进制转换与队列内存注册表
// ==============================

function toAttachmentBytes(raw: unknown): Uint8Array | null {
  if (raw instanceof Uint8Array) {
    return raw.byteLength > 0 ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice() : null;
  }
  if (raw instanceof ArrayBuffer) {
    return raw.byteLength > 0 ? new Uint8Array(raw).slice() : null;
  }
  if (ArrayBuffer.isView(raw)) {
    return raw.byteLength > 0 ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice() : null;
  }
  if (typeof raw === 'string') {
    const clean = raw.replace(/-/g, '+').replace(/_/g, '/').trim();
    if (!clean) return null;
    const padded = clean.padEnd(clean.length + ((4 - (clean.length % 4)) % 4), '=');
    try {
      if (typeof atob === 'function') {
        const bin = atob(padded);
        if (!bin.length) return null;
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
        return out;
      }
    } catch {
      return null;
    }
  }
  return null;
}

/** 将队列条目中的 `TurnAttachmentInput` 还原为输入舱可直接预览与再次发送的 `ExternalAttachmentItem`。 */
export function turnAttachmentsToExternalFiles(
  attachments?: readonly TurnAttachmentInput[],
): ExternalAttachmentItem[] {
  if (!attachments?.length) return [];
  return attachments.map((att, idx) => {
    const kind: 'image' | 'file' = att.kind === 'ATTACHMENT_KIND_IMAGE' ? 'image' : 'file';
    const dataBytes = toAttachmentBytes(att.data);
    const thumbBytes = toAttachmentBytes(att.thumbnailData);
    const rawBytes = dataBytes ?? thumbBytes;
    const byteLength = dataBytes?.byteLength ?? att.sizeBytes ?? rawBytes?.byteLength ?? 0;
    const name =
      att.name ||
      String(
        rendererI18n.t('approval.localQueue.attachmentFallback', {
          ns: 'chat',
          lng: getActiveRendererLocale(),
          num: idx + 1,
        }),
      );
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toUpperCase() : undefined;
    let file: File | undefined;
    if (rawBytes && typeof File === 'function') {
      try {
        file = new File([rawBytes as unknown as BlobPart], att.name || `attachment-${idx + 1}`, {
          type: att.mimeType || (kind === 'image' ? 'image/png' : 'application/octet-stream'),
        });
      } catch {
        file = undefined;
      }
    }
    let previewUrl: string | undefined;
    if (kind === 'image' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const previewSource =
        file ??
        (rawBytes && typeof Blob === 'function'
          ? new Blob([rawBytes as unknown as BlobPart], { type: att.mimeType || 'image/png' })
          : undefined);
      if (previewSource) {
        try {
          previewUrl = URL.createObjectURL(previewSource);
        } catch {
          previewUrl = undefined;
        }
      }
    }
    return {
      id: `qatt-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      kind,
      name,
      sizeLabel: formatAttachmentBytes(byteLength),
      metaLabel: kind === 'image' ? ext || 'IMG' : ext || 'FILE',
      ...(previewUrl ? { previewUrl } : {}),
      ...(att.localPath ? { localPath: att.localPath } : {}),
      ...(file ? { file } : {}),
    };
  });
}

// 二进制不可交给仅保存文本的序列化器。切换会话保留原快照，刷新后绝不恢复残缺正文。
const pending = new Map<string, ReturnType<typeof createQueue>>();
const hydratedStorageBySession = new Map<string, LocalQueueStorageAdapter | null | undefined>();

// ==============================
// 导出会话队列工厂与测试复位入口
// ==============================

/**
 * 获取或创建指定 `sessionId` 对应的本机待发队列订阅句柄（供 `useSyncExternalStore` 消费）。
 *
 * @param sessionId - 目标会话 ID；空串返回空操作实例
 * @param storage - 可选存储适配器覆写（省略时走默认浏览器 `localStorage`）
 * @returns 包含 `snapshot` / `subscribe` / `update` / `beginEdit` / `finishEdit` / `dispatch` 的队列句柄
 */
export function sessionQueue(sessionId: string, storage?: LocalQueueStorageAdapter | null) {
  const existing = pending.get(sessionId);
  return existing && existing.storage === storage ? existing : createQueue(sessionId, storage);
}

function createQueue(sessionId: string, storage?: LocalQueueStorageAdapter | null) {
  // BUG 0133：区分「本进程首次冷恢复（页面刷新/重开）」与「同进程切换会话」。
  // 同一进程内已经交互过的会话重建队列时不重复套用 restored_after_reload 强制暂停。
  const alreadyHydratedInProcess =
    Boolean(sessionId) &&
    hydratedStorageBySession.has(sessionId) &&
    hydratedStorageBySession.get(sessionId) === storage;
  let items: LocalQueueItem[] = loadPersistedLocalQueue(sessionId, storage, {
    markRestoredAsPaused: !alreadyHydratedInProcess,
  });
  if (sessionId) {
    hydratedStorageBySession.set(sessionId, storage);
  }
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
    async dispatch(send: (item: LocalQueueItem) => Promise<LocalQueueDispatchOutcome> | LocalQueueDispatchOutcome) {
      const head = items[0];
      if (!head || head.sending || head.editing || head.pausedReason) return;
      queue.update((prev) => [{ ...head, sending: true }, ...prev.slice(1)]);
      let outcome: LocalQueueDispatchOutcome = false;
      try {
        outcome = await send(head);
      } catch {
        // 保留整个快照，等待用户显式重试。
        outcome = false;
      }
      if (outcome === true) {
        queue.update((prev) => prev.filter((item) => item.id !== head.id));
      } else if (outcome === 'deferred') {
        // BUG 0133：瞬态切离会话或视图/门控未就绪导致的放弃投递，仅还原 sending，绝不误标 error 暂停。
        queue.update((prev) =>
          prev.map((item) => (item.id === head.id ? { ...item, sending: false } : item)),
        );
      } else {
        queue.update((prev) =>
          prev.map((item) => ({ ...item, sending: false, pausedReason: 'error' })),
        );
      }
    },
  };
  if (sessionId && items.length > 0) {
    pending.set(sessionId, queue);
  }
  return queue;
}

/** 仅限单元测试复位内存队列缓存，避免跨用例互相干扰。 */
export function resetSessionQueueCacheForTests(): void {
  pending.clear();
  hydratedStorageBySession.clear();
}
