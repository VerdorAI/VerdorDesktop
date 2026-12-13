import type { QueueUpdatedEvent__Output } from '@shared/types/index';
import type { SessionViewState } from './types';

/** 仅用于取回原文，不参与派发。队列和命令结果都以 Daemon 为准。 */
export interface DeliveryDraft {
  readonly text: string;
  readonly state?: 'unknown' | 'rejected';
  readonly reason?: string;
}

type DeliveryView = Pick<SessionViewState, 'remoteQueue' | 'deliveryDrafts'>;

export function applyDeliveryQueue(prev: DeliveryView, queue: QueueUpdatedEvent__Output): DeliveryView {
  const { deliveryId, deliveryState, reason, followUpIds = [] } = queue;
  const drafts = new Map(prev.deliveryDrafts);
  const followUp = queue.followUp ?? [];
  followUpIds.forEach((id, index) => {
    if (id && followUp[index] != null && !drafts.has(id)) drafts.set(id, { text: followUp[index] });
  });
  if (deliveryId) {
    const draft = drafts.get(deliveryId);
    if (deliveryState === 'cleared' || deliveryState === 'accepted') {
      drafts.delete(deliveryId);
    } else if (draft && (deliveryState === 'unknown' || deliveryState === 'rejected')) {
      drafts.set(deliveryId, { ...draft, state: deliveryState, reason });
    } else if (draft && (deliveryState === 'pending' || deliveryState === 'dispatching')) {
      drafts.set(deliveryId, { text: draft.text });
    }
  }
  return {
    remoteQueue: { ...queue, steering: queue.steering ?? [], followUp },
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
  const followUpIds = queue.followUpIds ?? [];
  return {
    deliveryDrafts: drafts,
    remoteQueue: {
      ...queue,
      followUp: queue.followUp.filter((_, i) => !committed.has(followUpIds[i])),
      followUpIds: followUpIds.filter((id) => !committed.has(id)),
      ...(queue.deliveryId && committed.has(queue.deliveryId)
        ? { deliveryState: 'accepted', reason: '' } : {}),
    },
  };
}
