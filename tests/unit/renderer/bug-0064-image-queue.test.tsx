import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { LocalQueueBar, useSessionLocalQueue } from '@/features/approval/LocalQueueBar';
import { queuedTurn, sessionQueue, type LocalQueueItem } from '@/features/approval/sessionQueue';
import { useComposerSubmit, type UseComposerSubmitOptions } from '@/features/composer/useComposerSubmit';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

// SSR 默认读初始状态；这里让选择器读取每个用例注入的消息通道和发送偏好。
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

const originalSession = useSessionStore.getState();
const originalUi = useUiStore.getState();
afterEach(() => {
  vi.restoreAllMocks();
  useSessionStore.setState(originalSession);
  useUiStore.setState(originalUi);
});

function image(byte: number) {
  const name = `${byte}.png`;
  return {
    id: name, name, kind: 'image' as const, sizeLabel: '1 B',
    file: new File([Uint8Array.of(byte)], name, { type: 'image/png' }),
  };
}

function renderHook<T>(hook: () => T): T {
  let captured!: T;
  function Harness() {
    captured = hook();
    return null;
  }
  renderToStaticMarkup(<Harness />);
  return captured;
}

function setup(sessionId: string) {
  const sendCommand = vi.fn(async () => ({ status: 'COMMAND_ACK_STATUS_ACCEPTED' }));
  useSessionStore.setState({ sendCommand: sendCommand as never, sendingCommand: false });
  useUiStore.setState({ runningSendMode: 'follow_up' });
  const storage = { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() };
  const queue = renderHook(() => useSessionLocalQueue({
    sessionId, storage, isTurnRunning: true, hasBlockingGate: false, hasError: false,
    onDispatchItem: () => true,
  }));
  const capabilitySummary = evaluateHarnessCapabilities(null);
  const clear = vi.fn();
  const setDraft = vi.fn();
  function submit(options: Partial<UseComposerSubmitOptions>, intent?: 'alternate') {
    return renderHook(() => useComposerSubmit({
      draftMarkup: '', effectiveSessionId: sessionId, effectiveWorkspaceRoot: '/repo',
      effectiveHarnessKind: 'HARNESS_KIND_BAMBOO', isTurnRunning: true,
      capabilitySummary: {
        ...capabilitySummary,
        features: {
          ...capabilitySummary.features,
          steer: { ...capabilitySummary.features.steer, supported: true },
          followUp: { ...capabilitySummary.features.followUp, supported: true },
        },
      },
      closePopovers: vi.fn(), setDraftWithSync: setDraft, onClearExternalFiles: clear,
      onLocalQueueEnqueue: queue.enqueue, ...options,
    })).handleSubmit(intent);
  }
  return { submit, sendCommand, clear, setDraft, queue, storage, current: () => sessionQueue(sessionId, storage) };
}

describe('运行中仅本次反转发送方式', () => {
  it.each(['steer', 'follow_up'] as const)('默认 %s，反向发送后下一条仍按偏好发送', async (mode) => {
    const { submit, sendCommand, current } = setup(`alternate-${mode}`);
    useUiStore.setState({ runningSendMode: mode });
    await submit({ draftMarkup: '反向' }, 'alternate');
    await submit({ draftMarkup: '常规' });
    expect(sendCommand).not.toHaveBeenCalled();
    expect(current().snapshot().map((item) => item.plainText)).toEqual(
      mode === 'steer' ? ['常规', '反向'] : ['反向', '常规'],
    );
    expect(useUiStore.getState().runningSendMode).toBe(mode);
  });

  it('BUG 0075 · 插入不干预当前轮，图文按优先级稳定排序且可独立撤回与编辑', async () => {
    const { submit, sendCommand, current, queue } = setup('insert-isolated');
    await submit({ draftMarkup: '普通' });
    await submit({ draftMarkup: '插入', externalFiles: [image(8)] }, 'alternate');
    await submit({ draftMarkup: '插入' }, 'alternate');
    expect(sendCommand).not.toHaveBeenCalled();
    const [picture, text, normal] = current().snapshot();
    expect(picture.attachments).toHaveLength(1);
    expect(normal.plainText).toBe('普通');
    queue.beginEdit(picture.id);
    queue.remove(text.id);
    queue.finishEdit(picture.id, '最终');
    const send = vi.fn(() => true);
    await current().dispatch(send);
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      id: picture.id, plainText: '最终', attachments: picture.attachments,
    }));
    expect(current().snapshot()).toEqual([normal]);
  });

  it('快捷键不把附件降级为纯文字，空闲会话仍正常发送', async () => {
    const { submit, sendCommand, current } = setup('alternate-image');
    await submit({ draftMarkup: '正常', isTurnRunning: false }, 'alternate');
    expect(sendCommand).toHaveBeenCalledWith(expect.objectContaining({
      clientCmdId: expect.any(String),
      deliverTurn: expect.objectContaining({
        intent: 'DELIVERY_INTENT_AUTO',
        content: expect.objectContaining({ prompt: '正常' }),
      }),
    }));
    expect(await submit({ externalFiles: [image(1)] }, 'alternate')).toBe('queued');
    expect(current().snapshot()[0].attachments).toHaveLength(1);
    expect(sendCommand).toHaveBeenCalledTimes(1);
  });

  it('引擎不支持即时插入时仍按本机优先级排队，不中断当前轮次', async () => {
    const { submit, current, sendCommand } = setup('alternate-local');
    const caps = evaluateHarnessCapabilities(null);
    const features = {
      ...caps.features,
      steer: { ...caps.features.steer, supported: false },
      followUp: { ...caps.features.followUp, supported: true },
    };
    await submit({ draftMarkup: '普通', capabilitySummary: { ...caps, features } });
    await submit({ draftMarkup: '优先', capabilitySummary: { ...caps, features } }, 'alternate');
    expect(current().snapshot()[0]).toMatchObject({ plainText: '优先', insertNext: true });
    useUiStore.setState({ runningSendMode: 'steer' });
    await submit({ externalFiles: [image(1)] });
    await submit({ draftMarkup: '排在图片后面', hasLocalQueue: true }, 'alternate');
    expect(current().snapshot().map((item) => item.plainText)).toEqual(['优先', '', '普通', '排在图片后面']);
    expect(sendCommand).not.toHaveBeenCalled();
  });
});

describe('0072 · 逐条编辑与撤回', () => {
  it('重复文本按 ID 编辑；队首编辑期间不能出队，取消不丢原文', async () => {
    const { submit, current, queue, sendCommand } = setup('edit-same');
    await submit({ draftMarkup: '重复' });
    await submit({ draftMarkup: '重复' });
    const store = current();
    const [first, second] = store.snapshot();
    queue.beginEdit(first.id);
    const send = vi.fn(() => true);
    await store.dispatch(send);
    expect(send).not.toHaveBeenCalled();
    queue.finishEdit(first.id);
    expect(store.snapshot()[0].plainText).toBe('重复');
    queue.beginEdit(second.id);
    queue.finishEdit(second.id, '改第二条');
    expect(store.snapshot().map((x) => x.plainText)).toEqual(['重复', '改第二条']);
    queue.remove(first.id);
    expect(store.snapshot().map((x) => x.id)).toEqual([second.id]);
    expect(sendCommand).not.toHaveBeenCalled();
    await store.dispatch(send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('带图条目原位修改，保留引用与模型，已投递的条目不能被迟到操作修改', async () => {
    const { submit, current, queue } = setup('edit-image');
    await submit({ draftMarkup: '原文', externalFiles: [image(9)], selectedModelId: 'vision', includeModelOverrideInTurn: true });
    const store = current();
    const [before] = store.snapshot();
    queue.beginEdit(before.id);
    queue.finishEdit(before.id, '修改 {{ref:file:docs/test.md}}');
    const [after] = store.snapshot();
    expect(after.attachments).toBe(before.attachments);
    expect(after.modelId).toBe('vision');
    expect(after.mentions).toContain('docs/test.md');
    const dispatched = store.dispatch(() => true);
    queue.beginEdit(after.id);
    queue.remove(after.id);
    expect(store.snapshot()[0]).toMatchObject({ sending: true, editing: false });
    await dispatched;
    queue.finishEdit(after.id, '迟到');
    expect(store.snapshot()).toEqual([]);
  });
});

describe('BUG 0064 · 图片排队', () => {
  it('纯图、多图与后续文字按快照投递，不走文字指令、不落盘残缺正文', async () => {
    const { submit, current, sendCommand, clear, storage } = setup('ordered');
    expect(await submit({ externalFiles: [image(1)] })).toBe('queued');
    expect(await submit({ draftMarkup: '对比', externalFiles: [image(2), image(3)],
      selectedModelId: 'vision', includeModelOverrideInTurn: true })).toBe('queued');
    expect(await submit({ draftMarkup: '最后', hasLocalQueue: true })).toBe('queued');
    expect(sendCommand).not.toHaveBeenCalled();
    expect(clear).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(storage.setItem.mock.calls)).not.toContain('对比');
    const queue = current();
    const html = renderToStaticMarkup(<LocalQueueBar items={queue.snapshot()} defaultExpanded onMoveUpItem={vi.fn()}
      onEditItem={vi.fn()} onRemoveItem={vi.fn()} />);
    expect(html).toContain('2 张图片');
    expect(html).toContain('2.png、3.png');
    const send = vi.fn((_item: LocalQueueItem) => true);
    await Promise.all([queue.dispatch(send), queue.dispatch(send)]);
    expect(send).toHaveBeenCalledTimes(1);
    await queue.dispatch(send);
    await queue.dispatch(send);
    const turns = send.mock.calls.map(([item]) => queuedTurn(item, () => []).submitTurn!);
    expect(turns.map((turn) => turn.prompt)).toEqual(['', '对比', '最后']);
    expect(turns.map((turn) => turn.attachments?.map((file) => file.data?.[0]))).toEqual([[1], [2, 3], undefined]);
    expect(turns[1].modelId).toBe('vision');
    expect(queue.snapshot()).toEqual([]);
  });

  it('失败暂停，取消不发送，恢复后只重试原快照', async () => {
    const { submit, current, queue } = setup('retry');
    await submit({ draftMarkup: '重试', externalFiles: [image(4)] });
    await submit({ draftMarkup: '取消', externalFiles: [image(5)] });
    const store = current();
    queue.remove(store.snapshot()[1].id);
    const send = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    await store.dispatch(send);
    expect(store.snapshot()[0].pausedReason).toBe('error');
    await store.dispatch(send);
    expect(send).toHaveBeenCalledTimes(1);
    queue.resume();
    await store.dispatch(send);
    expect(queuedTurn(send.mock.calls[1][0], () => [])).toEqual(queuedTurn(send.mock.calls[0][0], () => []));
    expect(store.snapshot()).toEqual([]);
  });

  it('不支持图片或拒绝入队时保留原稿和附件', async () => {
    const { submit, clear, setDraft, sendCommand } = setup('unsupported');
    const draft = { draftMarkup: '保留', externalFiles: [image(6)] };
    expect(await submit({ ...draft, supportsMultimodalImage: false })).toBe('failed');
    expect(await submit({ ...draft, onLocalQueueEnqueue: () => false })).toBe('skipped');
    expect(clear).not.toHaveBeenCalled();
    expect(setDraft).not.toHaveBeenCalled();
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it('服务端投递绑定当前轮次，拒绝或附件不清稿，也不重复进入本机队列', async () => {
    const { submit, sendCommand, current, setDraft, clear } = setup('daemon');
    useUiStore.setState({ realtimeDeliveryEnabled: true });
    const { view } = useSessionStore.getState();
    useSessionStore.setState({ view: {
      ...view, activeTurnId: 'turn-1',
      capabilities: { ...view.capabilities, daemonFollowUp: true, supportsSteer: true } as NonNullable<typeof view.capabilities>,
    } });
    try {
      expect(await submit({ draftMarkup: '追问' })).toBe('queued');
      expect(sendCommand).toHaveBeenCalledWith({
        sessionId: 'daemon', clientCmdId: expect.any(String),
        deliverTurn: {
          content: { prompt: '追问', mentions: [] },
          intent: 'DELIVERY_INTENT_ENQUEUE',
          expectedTurnId: 'turn-1',
        },
      });
      expect(setDraft).toHaveBeenCalledWith('', 'daemon');
      setDraft.mockClear();
      sendCommand.mockResolvedValueOnce({ status: 'COMMAND_ACK_STATUS_REJECTED' });
      expect(await submit({ draftMarkup: '纠偏' }, 'alternate')).toBe('failed');
      expect(sendCommand).toHaveBeenLastCalledWith(expect.objectContaining({
        deliverTurn: {
          content: { prompt: '纠偏', mentions: [] },
          intent: 'DELIVERY_INTENT_INSERT',
          expectedTurnId: 'turn-1',
        },
      }));
      expect(await submit({ draftMarkup: '图文', externalFiles: [image(1)] })).toBe('queued');
      expect(sendCommand).toHaveBeenCalledTimes(3);
      expect(sendCommand).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sessionId: 'daemon',
          deliverTurn: expect.objectContaining({
            intent: 'DELIVERY_INTENT_ENQUEUE',
            expectedTurnId: 'turn-1',
            content: expect.objectContaining({
              prompt: '图文',
              attachments: [expect.objectContaining({ data: Uint8Array.of(1) })],
            }),
          }),
        }),
      );
      expect(current().snapshot()).toHaveLength(0);
      expect(setDraft).toHaveBeenCalledWith('', 'daemon');
      expect(clear).toHaveBeenCalled();
    } finally {
      useUiStore.setState({ realtimeDeliveryEnabled: false });
      useSessionStore.setState({ view });
    }
  });

  it('无本机队列入口保留服务端文本排队，空闲图片直接提交', async () => {
    const { submit, sendCommand } = setup('normal');
    expect(await submit({ draftMarkup: '继续', onLocalQueueEnqueue: undefined }, 'alternate')).toBe('queued');
    expect(sendCommand).toHaveBeenCalledWith({
      sessionId: 'normal',
      clientCmdId: expect.any(String),
      deliverTurn: {
        content: { prompt: '继续', mentions: [] },
        intent: 'DELIVERY_INTENT_ENQUEUE',
      },
    });
    expect(await submit({ isTurnRunning: false, externalFiles: [image(7)] })).toBe('sent');
    expect(sendCommand).toHaveBeenLastCalledWith(expect.objectContaining({
      deliverTurn: expect.objectContaining({
        intent: 'DELIVERY_INTENT_AUTO',
        content: expect.objectContaining({ attachments: [expect.objectContaining({ data: Uint8Array.of(7) })] }),
      }),
    }));
  });
});
