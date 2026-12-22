import { afterEach, expect, it, vi } from 'vitest';
import { applySessionFrame } from '@/entities/timeline/reducer';
import { hydrateSessionSnapshot } from '@/entities/timeline/snapshot';
import { turnAttachmentsToExternalFiles } from '@/features/approval/sessionQueue';
import { normalizeConnectSessionSnapshot, sendSessionCommandViaConnect } from '@/platform/web/service-rpc';
import { normalizeSessionServerFrame } from '@/platform/web/streams';
import { getVerdorClient } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';

const original = useSessionStore.getState();
afterEach(() => {
  useSessionStore.setState(original);
  vi.restoreAllMocks();
});

const projection = {
  steering: ['同文', '同文', '引擎消息'], steering_ids: ['a', 'b'],
  follow_up: ['跟进'], follow_up_ids: ['c'], issues_complete: true,
  issues: [
    { delivery_id: 'u', state: 'unknown', text: '核对' },
    { deliveryId: 'r', state: 'rejected', text: '核对' },
  ],
};
const cold = () => hydrateSessionSnapshot(normalizeConnectSessionSnapshot({
  latestSeq: '1', ...{ delivery_queue: projection },
}));

it('跨设备恢复所有异常；附着覆盖，空完整事件不复活旧异常', () => {
  const initial = cold();
  expect(initial.deliveryDrafts?.get('u')).toEqual({ text: '核对', state: 'unknown' });
  expect(initial.deliveryDrafts?.get('r')).toEqual({ text: '核对', state: 'rejected' });
  const next = applySessionFrame(initial, normalizeSessionServerFrame({
    seq: '2', watchAttached: { deliveryQueue: { ...projection, issues: projection.issues.slice(0, 1) } },
  }));
  expect(next.deliveryDrafts?.has('r')).toBe(false);
  expect(next.remoteQueue.steeringIds).toEqual(['a', 'b']);
  const committed = applySessionFrame(next, normalizeSessionServerFrame({
    seq: '3', turnId: 't', userTurnCommitted: { sourceDeliveryIds: ['a'] },
  }));
  expect(committed.remoteQueue).toMatchObject({ steering: ['同文', '引擎消息'], steeringIds: ['b'] });
  const empty = applySessionFrame(committed, normalizeSessionServerFrame({
    seq: '4', queueUpdated: { issuesComplete: true },
  }));
  expect(empty.remoteQueue.issuesComplete).toBe(true);
  expect(empty.deliveryDrafts?.size).toBe(0);
});

it.each([
  ['acknowledged', 'u'], ['withdrawn', 'b'],
])('%s 事件按 ID 移除对应记录，保留其他同文消息', (deliveryState, deliveryId) => {
  const next = applySessionFrame(cold(), normalizeSessionServerFrame({
    seq: '2', queueUpdated: { deliveryState, deliveryId },
  }));
  expect(next.deliveryDrafts?.has(deliveryId)).toBe(false);
  expect(next.deliveryDrafts?.has('r')).toBe(true);
  expect(next.deliveryDrafts?.has('a')).toBe(true);
  expect(next.remoteQueue).toMatchObject({ deliveryId, deliveryState });
});

it('单项命令直接交由 Daemon 权威校验与裁决，取回只读回执，不重发、不清空、不抢先修改队列', async () => {
  const view = cold();
  const send = vi.spyOn(getVerdorClient(), 'sendSessionCommand').mockImplementation(async (req) =>
    sendSessionCommandViaConnect({ baseUrl: 'https://test.invalid', bearerToken: null,
      fetchImpl: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        expect(body).toEqual({ sessionId: req.sessionId, clientCmdId: expect.any(String), manageDelivery: req.manageDelivery });
        const id = req.manageDelivery?.withdrawDeliveryId;
        if (id === 'u') {
          return Response.json({ status: 'COMMAND_ACK_STATUS_REJECTED', message: '该消息已非待发态' });
        }
        return Response.json({ status: 'COMMAND_ACK_STATUS_ACCEPTED',
          cleared_steering: id === 'b' ? ['回执原文'] : [],
          clearedFollowUp: id === 'c' ? ['跟进原文'] : [],
        });
      },
    }, req));
  const resolve = original.resolveDelivery;
  useSessionStore.setState({ activeSessionId: 's', view });
  await expect(resolve('s', 'u', 'acknowledge')).resolves.toBe('');
  await expect(resolve('s', 'b', 'withdraw')).resolves.toBe('回执原文');
  await expect(resolve('s', 'c', 'withdraw')).resolves.toBe('跟进原文');
  expect(send.mock.calls.map(([req]) => req.manageDelivery)).toEqual([
    { acknowledgeDeliveryId: 'u' }, { withdrawDeliveryId: 'b' }, { withdrawDeliveryId: 'c' },
  ]);
  expect(useSessionStore.getState().view).toBe(view);
  // 空 ID 仍由参数守卫拒绝，不发无效 RPC。
  await expect(resolve('s', '', 'withdraw')).rejects.toThrow();
  // 非法状态由 Daemon 权威拒绝，而不是前端凭陈旧本地快照提前拦截（BUG 0106）。
  await expect(resolve('s', 'u', 'withdraw')).rejects.toThrow('该消息已非待发态');
  useSessionStore.setState({ view: { ...view, remoteQueue: { ...view.remoteQueue, issuesComplete: false } } });
  await expect(resolve('s', 'c', 'withdraw')).resolves.toBe('跟进原文');
  await expect(resolve('s', 'u', 'acknowledge')).resolves.toBe('');
  expect(send).toHaveBeenCalledTimes(6);
});

it('排队/插入消息携带图片时：queueUpdated 不覆盖本地附件缓存，纯图片撤回编辑也能无损还原', async () => {
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const attachment = {
    name: 'screenshot.png',
    mimeType: 'image/png',
    kind: 'ATTACHMENT_KIND_IMAGE' as const,
    data: pngBytes,
    sizeBytes: pngBytes.byteLength,
  };

  useSessionStore.setState({
    activeSessionId: 's-img',
    view: cold(),
  });

  // 1. 提交流程提前登记原始 markup 与图片附件
  useSessionStore.getState().rememberDeliveryDraft('s-img', 'cmd-img-1', {
    text: '请看这张截图',
    markup: '请看这张截图 {{ref:file:src/app.ts}}',
    attachments: [attachment],
  });
  useSessionStore.getState().rememberDeliveryDraft('s-img', 'cmd-img-only', {
    text: '',
    markup: '',
    attachments: [attachment],
  });

  // 2. 服务端推送多轮完整 queueUpdated（仅含纯文本与 ID）：绝不能抹掉缓存的图片与 markup
  const afterQueue = applySessionFrame(
    useSessionStore.getState().view,
    normalizeSessionServerFrame({
      seq: '10',
      queueUpdated: {
        issuesComplete: true,
        steering: ['请看这张截图'],
        steeringIds: ['cmd-img-1'],
        followUp: ['screenshot.png'],
        followUpIds: ['cmd-img-only'],
      },
    }),
  );

  expect(afterQueue.deliveryDrafts?.get('cmd-img-1')).toMatchObject({
    text: '请看这张截图',
    markup: '请看这张截图 {{ref:file:src/app.ts}}',
    attachments: [attachment],
  });
  expect(afterQueue.deliveryDrafts?.get('cmd-img-only')).toMatchObject({
    text: 'screenshot.png',
    markup: '',
    attachments: [attachment],
  });

  // 3. 撤回纯图片消息（Daemon 返回空字符串）：因本地存在图片附件，resolveDelivery 合法通过不误报
  useSessionStore.setState({ activeSessionId: 's-img', view: afterQueue });
  vi.spyOn(getVerdorClient(), 'sendSessionCommand').mockResolvedValue({
    status: 'COMMAND_ACK_STATUS_ACCEPTED',
    seq: '11',
    turnId: '',
    message: 'withdrawn',
    clearedSteering: [],
    clearedFollowUp: [''],
    deliveryId: 'cmd-img-only',
    disposition: 'DELIVERY_DISPOSITION_UNSPECIFIED',
    operationState: 'COMMAND_OPERATION_STATE_COMPLETED',
    stateRevision: '2',
    clientCmdId: 'w-1',
    resolvedByClientId: '',
    operationId: '',
    approvalExecution: null,
    restoredAttachments: [],
  });
  await expect(useSessionStore.getState().resolveDelivery('s-img', 'cmd-img-only', 'withdraw')).resolves.toBe('');

  // 4. 还原为输入舱 ExternalAttachmentItem：保留图片类型、扩展名标签与 File 载体
  const restored = turnAttachmentsToExternalFiles(afterQueue.deliveryDrafts?.get('cmd-img-1')?.attachments);
  expect(restored).toHaveLength(1);
  expect(restored[0]).toMatchObject({
    kind: 'image',
    name: 'screenshot.png',
    metaLabel: 'PNG',
  });
  expect(restored[0]?.file?.size).toBe(pngBytes.byteLength);
});
