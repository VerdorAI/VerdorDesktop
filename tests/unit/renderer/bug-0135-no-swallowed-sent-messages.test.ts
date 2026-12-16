import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeHarnessCapabilities } from '@shared/types/index';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { applySessionFrame, createEmptySessionViewState } from '@/entities/timeline/index';
import {
  consumeDraft,
  readDraft,
  resetComposerDraftStoreForTests,
  sessionDraftKey,
  updateDraft,
} from '@/features/composer/composerDraft';
import { useComposerSubmit, type UseComposerSubmitResult } from '@/features/composer/useComposerSubmit';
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
  return { ...actual, useUiStore: Object.assign(selectState, store) };
});

const originalUi = useUiStore.getState();
const originalSession = useSessionStore.getState();

afterEach(() => {
  useUiStore.setState(originalUi);
  useSessionStore.setState(originalSession);
  resetComposerDraftStoreForTests();
  vi.restoreAllMocks();
});

describe('BUG 0135: sent user messages are never silently swallowed across session switches or races', () => {
  it('preserves original session draft untouched when user switches session mid-flight and RPC fails', async () => {
    const keyA = sessionDraftKey('node-1', 'sess-A');
    updateDraft(keyA, { markup: '千万不能丢的休眠会话消息' });
    const submittedSnapshot = readDraft(keyA);

    let rejectSend!: (err: Error) => void;
    const sendCommand = vi.fn(
      () =>
        new Promise<never>((_resolve, reject) => {
          rejectSend = reject;
        }),
    );
    const getCommandResult = vi.fn().mockResolvedValue({ found: false });
    useSessionStore.setState({
      activeSessionId: 'sess-A',
      sendCommand: sendCommand as never,
      getCommandResult: getCommandResult as never,
      view: createEmptySessionViewState(),
    });

    const setDraftWithSync = vi.fn((next: string, sid?: string | null) => {
      if (sid === 'sess-A') updateDraft(keyA, { markup: next });
    });

    let hook!: UseComposerSubmitResult;
    function Harness({ sessionId, draftMarkup }: { sessionId: string; draftMarkup: string }) {
      hook = useComposerSubmit({
        draftMarkup,
        setDraftWithSync,
        onConsumeSubmittedDraft: () => consumeDraft(keyA, submittedSnapshot),
        effectiveSessionId: sessionId,
        effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        isTurnRunning: false,
        capabilitySummary: evaluateHarnessCapabilities(null),
        closePopovers: vi.fn(),
      });
      return null;
    }

    renderToStaticMarkup(createElement(Harness, { sessionId: 'sess-A', draftMarkup: submittedSnapshot.markup }));
    const submitPromise = hook.handleSubmit();

    // 发包尚在等待后端唤醒时：原会话草稿绝对不能被提前清空。
    expect(setDraftWithSync).not.toHaveBeenCalled();
    expect(readDraft(keyA).markup).toBe('千万不能丢的休眠会话消息');

    // 用户中途切去会话 B，随后会话 A 后端唤醒失败。
    useSessionStore.setState({ activeSessionId: 'sess-B' });
    rejectSend(new Error('harness wake timeout'));
    expect(await submitPromise).toBe('failed');

    // 会话 A 草稿仍 100% 完好保存，切回即可重试！
    expect(readDraft(keyA).markup).toBe('千万不能丢的休眠会话消息');
    expect(setDraftWithSync).not.toHaveBeenCalled();
  });

  it('consumes only the original session draft when user switches session mid-flight and RPC succeeds', async () => {
    const keyA = sessionDraftKey('node-1', 'sess-A');
    const keyB = sessionDraftKey('node-1', 'sess-B');
    updateDraft(keyA, { markup: '发往会话 A 的消息' });
    updateDraft(keyB, { markup: '会话 B 正在写的草稿' });
    const submittedA = readDraft(keyA);

    let resolveSend!: (ack: unknown) => void;
    const sendCommand = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve;
        }),
    );
    useSessionStore.setState({
      activeSessionId: 'sess-A',
      sendCommand: sendCommand as never,
      view: createEmptySessionViewState(),
    });

    const setDraftWithSync = vi.fn();
    let currentSessionId = 'sess-A';
    let hook!: UseComposerSubmitResult;
    function Harness() {
      hook = useComposerSubmit({
        draftMarkup: submittedA.markup,
        setDraftWithSync,
        isDraftCurrent: () => currentSessionId === 'sess-A',
        onConsumeSubmittedDraft: () => consumeDraft(keyA, submittedA),
        effectiveSessionId: 'sess-A',
        effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        isTurnRunning: false,
        capabilitySummary: evaluateHarnessCapabilities(null),
        closePopovers: vi.fn(),
      });
      return null;
    }

    renderToStaticMarkup(createElement(Harness));
    const submitPromise = hook.handleSubmit();

    // 用户切到会话 B，随后会话 A 的发送成功返回。
    currentSessionId = 'sess-B';
    resolveSend({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      disposition: 'DELIVERY_DISPOSITION_STARTED',
      turnId: 'turn-A-1',
    });
    expect(await submitPromise).toBe('sent');

    // 通过 onConsumeSubmittedDraft 精准清空会话 A 的草稿，且完全不触碰会话 B！
    expect(readDraft(keyA).markup).toBe('');
    expect(readDraft(keyB).markup).toBe('会话 B 正在写的草稿');
    expect(setDraftWithSync).not.toHaveBeenCalled();
  });

  it('omits expectedTurnId for DELIVERY_INTENT_ENQUEUE so tail-millisecond settlement never rejects', async () => {
    useUiStore.setState({ realtimeDeliveryEnabled: true, runningSendMode: 'follow_up' });
    const capabilities = normalizeHarnessCapabilities({
      daemonFollowUp: true,
      supportsSteer: true,
      supportsFollowUp: true,
    });
    const sendCommand = vi.fn().mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      disposition: 'DELIVERY_DISPOSITION_QUEUED',
    });
    useSessionStore.setState({
      activeSessionId: 'sess-enqueue',
      sendCommand: sendCommand as never,
      view: {
        ...createEmptySessionViewState(),
        capabilities,
        activeTurnId: 'turn-ending-now',
      },
    });

    let hook!: UseComposerSubmitResult;
    function Harness() {
      hook = useComposerSubmit({
        draftMarkup: '尾毫秒排队消息',
        setDraftWithSync: vi.fn(),
        effectiveSessionId: 'sess-enqueue',
        effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        isTurnRunning: true,
        capabilitySummary: evaluateHarnessCapabilities(null, capabilities),
        closePopovers: vi.fn(),
      });
      return null;
    }

    renderToStaticMarkup(createElement(Harness));
    expect(await hook.handleSubmit()).toBe('queued');
    expect(sendCommand).toHaveBeenCalledExactlyOnceWith({
      sessionId: 'sess-enqueue',
      clientCmdId: expect.any(String),
      deliverTurn: {
        content: { prompt: '尾毫秒排队消息', mentions: [] },
        intent: 'DELIVERY_INTENT_ENQUEUE',
      },
    });
  });

  it('renders optimistic user turn on ACK and seamlessly replaces it when userTurnCommitted arrives', async () => {
    const sendCommand = vi.fn().mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      disposition: 'DELIVERY_DISPOSITION_STARTED',
      turnId: 'turn-opt-1',
    });
    useSessionStore.setState({
      activeSessionId: 'sess-opt',
      sendCommand: sendCommand as never,
      view: createEmptySessionViewState(),
    });

    const setDraftWithSync = vi.fn();
    let hook!: UseComposerSubmitResult;
    function Harness() {
      hook = useComposerSubmit({
        draftMarkup: '乐观立即呈现的消息',
        setDraftWithSync,
        effectiveSessionId: 'sess-opt',
        effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        isTurnRunning: false,
        capabilitySummary: evaluateHarnessCapabilities(null),
        closePopovers: vi.fn(),
      });
      return null;
    }

    renderToStaticMarkup(createElement(Harness));
    expect(await hook.handleSubmit()).toBe('sent');

    const cmdId = sendCommand.mock.calls[0]![0].clientCmdId as string;
    const optimisticView = useSessionStore.getState().view;
    expect(optimisticView.activeTurn?.turnId).toBe('turn-opt-1');
    expect(optimisticView.activeTurn?.items).toHaveLength(1);
    expect(optimisticView.activeTurn?.items[0]).toMatchObject({
      kind: 'user',
      text: '乐观立即呈现的消息',
      clientCmdId: cmdId,
      optimistic: true,
    });

    // 真实 userTurnCommitted 到达：原位替换，绝不产生双气泡。
    const converged = applySessionFrame(optimisticView, {
      sessionId: 'sess-opt',
      seq: '5',
      timestampUnixMs: '1700000005000',
      turnId: 'turn-opt-1',
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'msg-real-5',
        clientCmdId: cmdId,
        clientId: 'desktop-1',
        prompt: '乐观立即呈现的消息',
        mentions: [],
        attachments: [],
        sourceDeliveryIds: [],
      },
    } as never);

    expect(converged.activeTurn?.items).toHaveLength(1);
    expect(converged.activeTurn?.items[0]).toMatchObject({
      id: 'msg-real-5',
      kind: 'user',
      text: '乐观立即呈现的消息',
      clientCmdId: cmdId,
    });
    expect((converged.activeTurn?.items[0] as { optimistic?: boolean }).optimistic).toBeUndefined();
  });

  it('clears draft without duplicate resend when reconciliation confirms persisted FAILED turn', async () => {
    const sendCommand = vi.fn().mockRejectedValue(new Error('provider upstream unavailable'));
    const getCommandResult = vi.fn().mockResolvedValue({
      found: true,
      turnId: 'turn-persisted-fail',
      seq: '9',
      operationState: 'COMMAND_OPERATION_STATE_FAILED',
      message: 'provider upstream unavailable',
    });
    useSessionStore.setState({
      activeSessionId: 'sess-reconcile-fail',
      sendCommand: sendCommand as never,
      getCommandResult: getCommandResult as never,
      view: createEmptySessionViewState(),
    });

    const setDraftWithSync = vi.fn();
    let hook!: UseComposerSubmitResult;
    function Harness() {
      hook = useComposerSubmit({
        draftMarkup: '已落库但引擎启动失败的消息',
        setDraftWithSync,
        effectiveSessionId: 'sess-reconcile-fail',
        effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        isTurnRunning: false,
        capabilitySummary: evaluateHarnessCapabilities(null),
        closePopovers: vi.fn(),
      });
      return null;
    }

    renderToStaticMarkup(createElement(Harness));
    expect(await hook.handleSubmit()).toBe('failed');
    expect(setDraftWithSync).toHaveBeenCalledWith('', 'sess-reconcile-fail');
  });
});
