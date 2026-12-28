/**
 * `[Renderer]` 运行中消息插队/排队投递队列本地草稿保真与快照归并辅助模块（`design/0054`）。
 */

import type { QueueUpdatedEvent__Output, TurnAttachmentInput } from '@shared/types/index';
import type { SessionViewState } from './types';

/** 仅用于取回原文与本窗口内已附加图片/芯片载荷，不参与派发。队列和命令结果都以 Daemon 为准。 */
export interface DeliveryDraft {
  readonly text: string;
  readonly markup?: string;
  readonly attachments?: readonly TurnAttachmentInput[];
  readonly state?: 'unknown' | 'rejected';
  readonly reason?: string;
  /** 标识该条目为刚由本窗口提交、尚未被服务端队列快照收录的在途本地缓存，防止被先行 `issuesComplete` 帧提前抹除。 */
  readonly inFlightLocal?: boolean;
}

type DeliveryView = Pick<SessionViewState, 'remoteQueue' | 'deliveryDrafts'>;

function preserveLocalPayload(
  prev: DeliveryDraft | undefined,
  next: DeliveryDraft,
): DeliveryDraft {
  if (!prev) return next;
  const markup = next.markup ?? prev.markup;
  const attachments = next.attachments ?? prev.attachments;
  return {
    ...next,
    ...(markup !== undefined ? { markup } : {}),
    ...(attachments?.length ? { attachments } : {}),
  };
}

/** 将服务端 `QueueUpdatedEvent` 应用到视图状态，并在未终结前保留本窗口已附加的芯片与图片草稿。 */
export function applyDeliveryQueue(prev: DeliveryView, queue: QueueUpdatedEvent__Output): DeliveryView {
  const { deliveryId, deliveryState, reason, followUpIds = [] } = queue;
  const prevDrafts = prev.deliveryDrafts;
  const drafts = new Map<string, DeliveryDraft>(queue.issuesComplete ? undefined : prevDrafts);
  const followUp = queue.followUp ?? [];
  const steering = queue.steering ?? [];
  queue.steeringIds?.forEach((id, index) => {
    if (id && steering[index] != null) {
      drafts.set(id, preserveLocalPayload(prevDrafts?.get(id), { text: steering[index] }));
    }
  });
  followUpIds.forEach((id, index) => {
    if (id && followUp[index] != null && !drafts.has(id)) {
      drafts.set(id, preserveLocalPayload(prevDrafts?.get(id), { text: followUp[index] }));
    }
  });
  const isTerminalForDelivery =
    deliveryState === 'cleared' ||
    deliveryState === 'accepted' ||
    deliveryState === 'acknowledged' ||
    deliveryState === 'withdrawn';
  if (!queue.issuesComplete && deliveryId) {
    const draft = drafts.get(deliveryId);
    if (isTerminalForDelivery) {
      drafts.delete(deliveryId);
    } else if (draft && (deliveryState === 'unknown' || deliveryState === 'rejected')) {
      drafts.set(deliveryId, { ...draft, state: deliveryState, reason, inFlightLocal: undefined });
    } else if (draft && (deliveryState === 'pending' || deliveryState === 'dispatching')) {
      drafts.set(deliveryId, preserveLocalPayload(draft, { text: draft.text }));
    }
  }
  for (const { deliveryId: id, text, state } of queue.issues ?? []) {
    if (!id || (state !== 'unknown' && state !== 'rejected')) continue;
    drafts.set(
      id,
      preserveLocalPayload(prevDrafts?.get(id), {
        text,
        state,
        ...(id === deliveryId && reason ? { reason } : {}),
      }),
    );
  }
  // 保护刚由本窗口提交、服务端排队事件尚未回环到达的在途附件与 markup，避免被先行完整快照帧提前抹除。
  if (queue.issuesComplete && prevDrafts && deliveryState !== 'cleared') {
    for (const [id, entry] of prevDrafts) {
      if (!entry.inFlightLocal || drafts.has(id)) continue;
      if (id === deliveryId && isTerminalForDelivery) continue;
      drafts.set(id, entry);
    }
  }
  return {
    remoteQueue: { ...queue, steering, followUp },
    deliveryDrafts: drafts,
  };
}

/** 合并消费时按来源 ID 同步移除待发项；相同文字可能来自不同命令。 */
export function commitDeliveries(prev: DeliveryView, ids: readonly string[] = []): Partial<DeliveryView> {
  if (!ids.length) return {};
  const committed = new Set(ids);
  const drafts = new Map(prev.deliveryDrafts);
  for (const id of ids) drafts.delete(id);
  const queue = prev.remoteQueue;
  const steeringIds = queue.steeringIds ?? [];
  const followUpIds = queue.followUpIds ?? [];
  return {
    deliveryDrafts: drafts,
    remoteQueue: {
      ...queue,
      issues: queue.issues?.filter((issue) => !committed.has(issue.deliveryId)),
      steering: queue.steering.filter((_, i) => !committed.has(steeringIds[i])),
      steeringIds: steeringIds.filter((id) => !committed.has(id)),
      followUp: queue.followUp.filter((_, i) => !committed.has(followUpIds[i])),
      followUpIds: followUpIds.filter((id) => !committed.has(id)),
      ...(queue.deliveryId && committed.has(queue.deliveryId)
        ? { deliveryState: 'accepted', reason: '' } : {}),
    },
  };
}
