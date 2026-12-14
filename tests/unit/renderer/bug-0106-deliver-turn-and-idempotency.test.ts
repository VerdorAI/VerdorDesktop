import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeHarnessCapabilities } from '@shared/types/index';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { createEmptySessionViewState } from '@/entities/timeline/types';
import { useComposerSubmit, type UseComposerSubmitResult } from '@/features/composer/useComposerSubmit';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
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
  return { ...actual, useSessionStore: undefined, useUiStore: Object.assign(selectState, store) };
});

const originalUi = useUiStore.getState();
const originalSession = useSessionStore.getState();

afterEach(() => {
  useUiStore.setState(originalUi);
  useSessionStore.setState(originalSession);
  vi.restoreAllMocks();
});

function mountComposer(options: {
  draftMarkup?: string;
  isTurnRunning?: boolean;
  activeTurnId?: string;
  runningSendMode?: 'steer' | 'follow_up';
  hasPendingAskQuestion?: boolean;
  daemonFollowUp?: boolean;
  supportsSteer?: boolean;
  sendCommand?: ReturnType<typeof vi.fn>;
  getCommandResult?: ReturnType<typeof vi.fn>;
}) {
  const daemonFollowUp = options.daemonFollowUp ?? true;
  const supportsSteer = options.supportsSteer ?? true;
  useUiStore.setState({
    realtimeDeliveryEnabled: true,
    runningSendMode: options.runningSendMode ?? 'steer',
  });
  const capabilities = normalizeHarnessCapabilities({
    daemonFollowUp,
    supportsSteer,
    supportsFollowUp: daemonFollowUp,
  });
  const send = options.sendCommand ?? vi.fn().mockResolvedValue({
    status: 'COMMAND_ACK_STATUS_ACCEPTED',
    disposition: 'DELIVERY_DISPOSITION_QUEUED',
  });
  const getCommandResult = options.getCommandResult ?? vi.fn().mockResolvedValue(null);
  const setDraft = vi.fn();
  const view = {
    ...createEmptySessionViewState(),
    capabilities,
    activeTurnId: options.activeTurnId ?? '',
  };
  useSessionStore.setState({
    activeSessionId: 'sess-0106',
    sendCommand: send as never,
    getCommandResult: getCommandResult as never,
    view,
  });

  let hook!: UseComposerSubmitResult;
  function Harness() {
    hook = useComposerSubmit({
      draftMarkup: options.draftMarkup ?? '插入一条任务',
      setDraftWithSync: setDraft,
      effectiveSessionId: 'sess-0106',
      effectiveWorkspaceRoot: '/repo',
      effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
      isTurnRunning: options.isTurnRunning ?? true,
      hasPendingAskQuestion: options.hasPendingAskQuestion ?? false,
      closePopovers: vi.fn(),
      capabilitySummary: evaluateHarnessCapabilities(null, capabilities),
    });
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  return { hook, send, getCommandResult, setDraft };
}

describe('BUG 0106 · 统一投递意图、跨重试幂等与服务端队列管理', () => {
  it('未知 activeTurnId 时不再被前端拦截，直接提交 DeliverTurn 给 Daemon 裁决', async () => {
    const { hook, send, setDraft } = mountComposer({
      activeTurnId: '',
      isTurnRunning: true,
      runningSendMode: 'steer',
    });
    expect(await hook.handleSubmit()).toBe('queued');
    expect(send).toHaveBeenCalledExactlyOnceWith({
      sessionId: 'sess-0106',
      clientCmdId: expect.any(String),
      deliverTurn: {
        content: { prompt: '插入一条任务', mentions: [] },
        intent: 'DELIVERY_INTENT_INSERT',
      },
    });
    expect(setDraft).toHaveBeenCalledWith('', 'sess-0106');
  });

  it('ACK 丢失重试严格复用同一个 clientCmdId，并通过 GetSessionCommandResult 对账避免重复发送', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('transport timeout'))
      .mockRejectedValueOnce(new Error('transport timeout'));
    const getCommandResult = vi
      .fn()
      .mockResolvedValueOnce({ found: false })
      .mockResolvedValueOnce({
        found: true,
        operationState: 'COMMAND_OPERATION_STATE_QUEUED',
        disposition: 'DELIVERY_DISPOSITION_QUEUED',
      });
    const { hook, setDraft } = mountComposer({
      draftMarkup: '确保只执行一次',
      isTurnRunning: true,
      runningSendMode: 'follow_up',
      sendCommand: send,
      getCommandResult,
    });

    // 第一次发送超时且对账未命中：保留草稿与 clientCmdId
    expect(await hook.handleSubmit()).toBe('failed');
    expect(setDraft).not.toHaveBeenCalled();
    const firstCmdId = send.mock.calls[0][0].clientCmdId;
    expect(firstCmdId).toBeTruthy();

    // 第二次重试复用完全相同的 clientCmdId；即使再次超时，对账返回已入队即直接收敛成功并清稿
    expect(await hook.handleSubmit()).toBe('queued');
    expect(send.mock.calls[1][0].clientCmdId).toBe(firstCmdId);
    expect(getCommandResult).toHaveBeenLastCalledWith('sess-0106', firstCmdId);
    expect(setDraft).toHaveBeenCalledWith('', 'sess-0106');
  });

  it('旧版 Daemon 返回 UNIMPLEMENTED 时透明回退旧指令且保持同一 clientCmdId', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('UNIMPLEMENTED: command payload is required'))
      .mockResolvedValueOnce({ status: 'COMMAND_ACK_STATUS_ACCEPTED' });
    const { hook } = mountComposer({
      draftMarkup: '旧端兼容测试',
      isTurnRunning: false,
      sendCommand: send,
    });
    expect(await hook.handleSubmit()).toBe('sent');
    expect(send).toHaveBeenCalledTimes(2);
    const firstCmdId = send.mock.calls[0][0].clientCmdId;
    expect(send.mock.calls[0][0].deliverTurn?.intent).toBe('DELIVERY_INTENT_AUTO');
    expect(send.mock.calls[1][0]).toEqual({
      sessionId: 'sess-0106',
      clientCmdId: firstCmdId,
      submitTurn: { prompt: '旧端兼容测试', mentions: [] },
    });
  });

  it('空闲态问答回复发送 DELIVERY_INTENT_REPLY 意图', async () => {
    const send = vi.fn().mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      disposition: 'DELIVERY_DISPOSITION_STARTED',
    });
    const { hook } = mountComposer({
      draftMarkup: '选方案 B',
      isTurnRunning: false,
      hasPendingAskQuestion: true,
      sendCommand: send,
    });
    expect(await hook.handleSubmit()).toBe('sent');
    expect(send).toHaveBeenCalledWith({
      sessionId: 'sess-0106',
      clientCmdId: expect.any(String),
      deliverTurn: {
        content: { prompt: '选方案 B', mentions: [], isDecisionReply: true },
        intent: 'DELIVERY_INTENT_REPLY',
      },
    });
  });

  it('SessionStore 暴露 pause / promote / dispatchNow 服务端管理动作', async () => {
    const sendSessionCommand = vi.fn().mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      clearedSteering: [],
      clearedFollowUp: [],
    });
    setVerdorClientForTests({ sendSessionCommand } as never);
    useSessionStore.setState({ activeSessionId: 'sess-0106' });

    await originalSession.pauseRemoteQueue('sess-0106');
    await originalSession.promoteRemoteDelivery('sess-0106', 'del-2');
    await originalSession.dispatchRemoteDeliveryNow('sess-0106', 'del-2');

    expect(sendSessionCommand.mock.calls.map(([req]) => req.manageDelivery)).toEqual([
      { pauseQueue: true },
      { promoteDeliveryId: 'del-2' },
      { dispatchNowDeliveryId: 'del-2' },
    ]);
  });
});
