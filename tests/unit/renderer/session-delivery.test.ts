import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { normalizeHarnessCapabilities } from '@shared/types/index';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { applySessionFrame } from '@/entities/timeline/reducer';
import { hydrateSessionSnapshot } from '@/entities/timeline/snapshot';
import { createEmptySessionViewState } from '@/entities/timeline/types';
import { normalizeConnectSessionSnapshot } from '@/platform/web/service-rpc';
import { normalizeSessionServerFrame } from '@/platform/web/streams';
import { useSessionStore } from '@/stores/session.store';
import { useComposerSubmit, type UseComposerSubmitResult } from '@/features/composer/useComposerSubmit';
import { useUiStore } from '@/stores/ui.store';

vi.mock('@/stores/session.store', async (load) => {
  const actual = await load<typeof import('@/stores/session.store')>();
  const store = actual.useSessionStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState());
  return { ...actual, useSessionStore: Object.assign(selectState, store) };
});
vi.mock('@/stores/ui.store', async (load) => {
  const actual = await load<typeof import('@/stores/ui.store')>();
  const store = actual.useUiStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState());
  return { ...actual, useUiStore: Object.assign(selectState, store) };
});
const originalUi = useUiStore.getState();
const originalSession = useSessionStore.getState();

const queue = {
  follow_up: ['相同', '相同', '第三条'], follow_up_ids: ['a', 'b', 'c'],
  delivery_id: 'a', delivery_state: 'pending', paused: true,
};

it('重连以快照为准，Watch 可覆盖；合并提交仅替换来源 ID', () => {
  const snapshot = normalizeConnectSessionSnapshot({
    latestSeq: '1',
    recentEvents: [normalizeSessionServerFrame({ seq: '1', queue_updated: { steering: ['旧'] } })],
    ...{ delivery_queue: queue },
  });
  const initial = hydrateSessionSnapshot(snapshot);
  expect(initial.remoteQueue).toMatchObject({ paused: true, followUpIds: ['a', 'b', 'c'], steering: [] });
  const attached = applySessionFrame(initial, normalizeSessionServerFrame({
    seq: '2', watch_attached: {
      harness_capabilities: { daemon_follow_up: true }, delivery_queue: { ...queue, paused: false },
    },
  }));
  expect(attached.capabilities?.daemonFollowUp).toBe(true);
  expect(attached.remoteQueue.paused).toBe(false);
  expect(attached.activeTurn).toBeNull();
  const committed = applySessionFrame(attached, normalizeSessionServerFrame({
    seq: '3', turn_id: 'next', user_turn_committed: { prompt: '合并', source_delivery_ids: ['a', 'c'] },
  }));
  expect(committed.remoteQueue).toMatchObject({ followUpIds: ['b'], followUp: ['相同'] });
  expect(committed.activeTurn?.items).toHaveLength(1);
});

it.each(['unknown', 'rejected'])('%s 后空队列仍保留原文和原因', (state) => {
  const initial = createEmptySessionViewState();
  const next = applySessionFrame({ ...initial, deliveryDrafts: new Map([['id', { text: '原文' }]]) },
    normalizeSessionServerFrame({ seq: '1', queue_updated: {
      delivery_id: 'id', delivery_state: state, reason: '轮次已结束',
    } }));
  expect(next.deliveryDrafts?.get('id')).toEqual({ text: '原文', state, reason: '轮次已结束' });
  expect(next.activeTurn).toBeNull();
});

afterEach(() => {
  useUiStore.setState(originalUi);
  useSessionStore.setState(originalSession);
  vi.restoreAllMocks();
});

function composer(daemonFollowUp: boolean, supportsSteer: boolean, draftMarkup = '原文', enabled = true) {
  useUiStore.setState({ realtimeDeliveryEnabled: enabled, runningSendMode: 'steer' });
  const capabilities = normalizeHarnessCapabilities({ daemonFollowUp, supportsSteer, supportsFollowUp: daemonFollowUp });
  const send = vi.fn().mockResolvedValue({ status: 'COMMAND_ACK_STATUS_ACCEPTED' });
  const setDraft = vi.fn();
  const enqueue = vi.fn();
  const view = { ...createEmptySessionViewState(), capabilities, activeTurnId: 'target' };
  useSessionStore.setState({ sendCommand: send, view });
  let hook!: UseComposerSubmitResult;
  function Harness() {
    hook = useComposerSubmit({
      draftMarkup, setDraftWithSync: setDraft, effectiveSessionId: 's', effectiveWorkspaceRoot: '/',
      effectiveHarnessKind: 'HARNESS_KIND_BAMBOO', isTurnRunning: true, closePopovers: vi.fn(),
      capabilitySummary: evaluateHarnessCapabilities(null, capabilities), onLocalQueueEnqueue: enqueue,
    });
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  return { hook, send, setDraft, enqueue };
}

it('目标轮受理仅为 queued，并发提交和本机队列不双发', async () => {
  const { hook, send, enqueue } = composer(true, true);
  expect(await Promise.all([hook.handleSubmit(), hook.handleSubmit()])).toEqual(['queued', 'skipped']);
  expect(send).toHaveBeenCalledExactlyOnceWith({
    clientCmdId: expect.any(String),
    sessionId: 's',
    deliverTurn: {
      content: { prompt: '原文', mentions: [] },
      intent: 'DELIVERY_INTENT_INSERT',
      expectedTurnId: 'target',
    },
  });
  expect(enqueue).not.toHaveBeenCalled();
});

it('无同轮能力时前端仍如实透传插入意图由后端权威拒绝，不自动转追问且保留草稿', async () => {
  const { hook, send, enqueue, setDraft } = composer(true, false);
  send.mockResolvedValueOnce({
    status: 'COMMAND_ACK_STATUS_REJECTED',
    message: '当前引擎暂不支持运行中插入当前轮，草稿已保留，可改选排队发送',
  });
  expect(await hook.handleSubmit()).toBe('failed');
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      deliverTurn: expect.objectContaining({ intent: 'DELIVERY_INTENT_INSERT' }),
    }),
  );
  expect(enqueue).not.toHaveBeenCalled();
  expect(setDraft).not.toHaveBeenCalled();
});

it('旧端无远端能力保留本机待发路径', async () => {
  const { hook, send, enqueue } = composer(false, false);
  expect(await hook.handleSubmit()).toBe('queued');
  expect(enqueue).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
});

it('引用随同轮纠偏完整透传 mentions，不再静默降级或拦截', async () => {
  const { hook, send, setDraft, enqueue } = composer(true, true, '检查 {{ref:file:src/main.ts}}');
  expect(await hook.handleSubmit()).toBe('queued');
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      sessionId: 's',
      clientCmdId: expect.any(String),
      deliverTurn: expect.objectContaining({
        intent: 'DELIVERY_INTENT_INSERT',
        expectedTurnId: 'target',
        content: expect.objectContaining({
          mentions: ['src/main.ts'],
        }),
      }),
    }),
  );
  expect(enqueue).not.toHaveBeenCalled();
  expect(setDraft).toHaveBeenCalledWith('', 's');
});

it('服务端支持时默认常开权威投递，不再因旧开关降级为本机下一轮优先（BUG 0138）', async () => {
  const { hook, send, enqueue } = composer(true, true, '补充要求', false);
  expect(await hook.handleSubmit()).toBe('queued');
  expect(send).toHaveBeenCalledExactlyOnceWith({
    clientCmdId: expect.any(String),
    sessionId: 's',
    deliverTurn: {
      content: { prompt: '补充要求', mentions: [] },
      intent: 'DELIVERY_INTENT_INSERT',
      expectedTurnId: 'target',
    },
  });
  expect(enqueue).not.toHaveBeenCalled();
});

it('旧端即使声明 Steer 也不把插入发送变成同轮纠偏', async () => {
  const { hook, send, enqueue } = composer(false, true);
  expect(await hook.handleSubmit()).toBe('queued');
  expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ insertNext: true }));
  expect(send).not.toHaveBeenCalled();
});

it('连接中断不重试、不改投本机队列、不清稿', async () => {
  const { hook, send, setDraft, enqueue } = composer(true, true);
  send.mockRejectedValue(new Error('断线'));
  expect(await hook.handleSubmit()).toBe('failed');
  expect(send).toHaveBeenCalledOnce();
  expect(enqueue).not.toHaveBeenCalled();
  expect(setDraft).not.toHaveBeenCalled();
});

it('拒绝不清稿', async () => {
  const { hook, send, setDraft } = composer(true, true);
  send.mockResolvedValue({ status: 'COMMAND_ACK_STATUS_REJECTED' });
  expect(await hook.handleSubmit()).toBe('failed');
  expect(setDraft).not.toHaveBeenCalled();
});
