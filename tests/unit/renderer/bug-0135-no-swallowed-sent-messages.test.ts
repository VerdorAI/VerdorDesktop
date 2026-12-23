import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeHarnessCapabilities } from '@shared/types/index';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { applySessionFrame, createEmptySessionViewState } from '@/entities/timeline/index';
import {
  consumeDraft,
  readDraft,
  releaseDraftFilesPreviewUrls,
  resetComposerDraftStoreForTests,
  restoreDraftIfEmpty,
  sessionDraftKey,
  updateDraft,
} from '@/features/composer/composerDraft';
import { isOptimisticTurnId } from '@/entities/timeline/index';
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
  it('restores original session draft losslessly when user switches session mid-flight and async RPC fails', async () => {
    const keyA = sessionDraftKey('node-1', 'sess-A');
    const keyB = sessionDraftKey('node-1', 'sess-B');
    updateDraft(keyA, { markup: '千万不能丢的休眠会话消息' });
    updateDraft(keyB, { markup: '会话 B 正在输入' });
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
        onOptimisticConsumeDraft: () => consumeDraft(keyA, submittedSnapshot, { keepPreviewUrls: true }),
        onFinalizeSubmittedDraft: (files) => releaseDraftFilesPreviewUrls(keyA, files),
        onRestoreSubmittedDraft: (backup) => restoreDraftIfEmpty(keyA, backup),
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
    // 0ms 立即乐观发送：马上返回 sent、清稿并上屏乐观占位，不阻塞等待后端唤醒
    expect(await hook.handleSubmit()).toBe('sent');
    expect(readDraft(keyA).markup).toBe('');
    expect(useSessionStore.getState().view.activeTurn?.items[0]).toMatchObject({
      kind: 'user',
      text: '千万不能丢的休眠会话消息',
    });

    // 用户中途切去会话 B，随后会话 A 后端唤醒失败
    useSessionStore.setState({ activeSessionId: 'sess-B' });
    rejectSend(new Error('harness wake timeout'));

    // 后台失败对账未落库：精准无损恢复回会话 A 草稿槽位，绝不污染会话 B！
    await vi.waitFor(() => {
      expect(readDraft(keyA).markup).toBe('千万不能丢的休眠会话消息');
    });
    expect(readDraft(keyB).markup).toBe('会话 B 正在输入');
  });

  it('keeps original session draft cleared and isolates switched session when async RPC succeeds', async () => {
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
        onOptimisticConsumeDraft: () => consumeDraft(keyA, submittedA, { keepPreviewUrls: true }),
        onFinalizeSubmittedDraft: (files) => releaseDraftFilesPreviewUrls(keyA, files),
        onRestoreSubmittedDraft: (backup) => restoreDraftIfEmpty(keyA, backup),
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
    expect(await hook.handleSubmit()).toBe('sent');
    expect(readDraft(keyA).markup).toBe('');
    expect(readDraft(keyB).markup).toBe('会话 B 正在写的草稿');

    // 用户切到会话 B，随后会话 A 的后台异步发送成功返回
    currentSessionId = 'sess-B';
    resolveSend({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      disposition: 'DELIVERY_DISPOSITION_STARTED',
      turnId: 'turn-A-1',
    });
    await Promise.resolve();
    await Promise.resolve();

    // 会话 A 草稿保持清空，会话 B 完全不受影响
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

  it('renders optimistic user turn immediately at 0ms, upgrades turnId on async ACK, and replaces in-place on userTurnCommitted', async () => {
    let resolveAck!: (ack: unknown) => void;
    const sendCommand = vi.fn(
      (_req: { clientCmdId?: string }) =>
        new Promise((resolve) => {
          resolveAck = resolve;
        }),
    );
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

    // 0ms 尚未收到 Daemon ACK 时，乐观消息与临时回合 ID 已立即上屏
    const cmdId = sendCommand.mock.calls[0]![0].clientCmdId as string;
    const immediateView = useSessionStore.getState().view;
    expect(isOptimisticTurnId(immediateView.activeTurn?.turnId)).toBe(true);
    expect(immediateView.activeTurn?.items).toHaveLength(1);
    expect(immediateView.activeTurn?.items[0]).toMatchObject({
      kind: 'user',
      text: '乐观立即呈现的消息',
      clientCmdId: cmdId,
      optimistic: true,
    });

    // 异步 ACK 到达后原位绑定权威 turnId，不产生双气泡
    resolveAck({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      disposition: 'DELIVERY_DISPOSITION_STARTED',
      turnId: 'turn-opt-1',
    });
    await vi.waitFor(() => {
      expect(useSessionStore.getState().view.activeTurn?.turnId).toBe('turn-opt-1');
    });
    const optimisticView = useSessionStore.getState().view;
    expect(optimisticView.activeTurn?.items).toHaveLength(1);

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

  it('keeps draft cleared without duplicate resend when async reconciliation confirms persisted FAILED turn', async () => {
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
    expect(await hook.handleSubmit()).toBe('sent');
    await vi.waitFor(() => {
      expect(getCommandResult).toHaveBeenCalledTimes(1);
      expect(useSessionStore.getState().view.activeTurn).toBeNull();
    });
    // 草稿仅被立即清空一次，后台确认已落库 FAILED 后绝不回填诱导重复发送
    expect(setDraftWithSync).toHaveBeenCalledTimes(1);
    expect(setDraftWithSync).toHaveBeenCalledWith('', 'sess-reconcile-fail');
  });
});
