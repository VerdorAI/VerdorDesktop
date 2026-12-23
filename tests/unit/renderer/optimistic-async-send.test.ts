import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeHarnessCapabilities,
  normalizeSessionSummary,
  type SessionSummary__Output,
} from '@shared/types/index';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { createEmptySessionViewState, isOptimisticTurnId } from '@/entities/timeline/index';
import {
  consumeDraft,
  readDraft,
  releaseDraftFilesPreviewUrls,
  resetComposerDraftStoreForTests,
  restoreDraftIfEmpty,
  sessionDraftKey,
  updateDraft,
} from '@/features/composer/composerDraft';
import {
  useComposerSubmit,
  type UseComposerSubmitOptions,
  type UseComposerSubmitResult,
} from '@/features/composer/useComposerSubmit';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

vi.mock('@/stores/session.store', async (load) => {
  const actual = await load<typeof import('@/stores/session.store')>();
  const store = actual.useSessionStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) =>
    select(store.getState());
  return { ...actual, useSessionStore: Object.assign(selectState, store) };
});

vi.mock('@/stores/ui.store', async (load) => {
  const actual = await load<typeof import('@/stores/ui.store')>();
  const store = actual.useUiStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) =>
    select(store.getState());
  return { ...actual, useUiStore: Object.assign(selectState, store) };
});

const originalSession = useSessionStore.getState();
const originalUi = useUiStore.getState();

function makeSessionSummary(sessionId: string): SessionSummary__Output {
  return normalizeSessionSummary({
    sessionId,
    title: `Session ${sessionId}`,
    workspaceRoot: '/repo',
    effectiveCwd: '/repo',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    providerId: 'bamboo',
    harnessCapabilities: normalizeHarnessCapabilities({
      daemonFollowUp: true,
      supportsSteer: true,
      supportsFollowUp: true,
    }),
  });
}

function mountSubmit(
  options: Omit<UseComposerSubmitOptions, 'effectiveWorkspaceRoot' | 'effectiveHarnessKind' | 'closePopovers'>,
): UseComposerSubmitResult {
  let hook!: UseComposerSubmitResult;
  function Harness() {
    hook = useComposerSubmit({
      ...options,
      effectiveWorkspaceRoot: '/repo',
      effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
      closePopovers: vi.fn(),
    });
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  return hook;
}

afterEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.setState(originalSession);
  useUiStore.setState(originalUi);
  resetComposerDraftStoreForTests();
  vi.restoreAllMocks();
});

describe('异步绝对乐观发送：0ms 上屏与后台异步收敛', () => {
  it('直发 0ms 立即上屏图文气泡、清空草稿且不锁死输入栏（sendingCommand 保持 false）', async () => {
    const sid = 'sess-opt-fast';
    const key = sessionDraftKey('node-1', sid);
    const pngBytes = Uint8Array.of(137, 80, 78, 71);
    const fileItem = {
      id: 'img-1',
      kind: 'image' as const,
      name: 'shot.png',
      sizeLabel: '4 B',
      previewUrl: 'blob:shot-1',
      file: new File([pngBytes], 'shot.png', { type: 'image/png' }),
    };
    updateDraft(key, { markup: '看下这张截图', files: [fileItem] });
    const submittedSnapshot = readDraft(key);

    let resolveRpc!: (res: unknown) => void;
    const sendSessionCommand = vi.fn(
      (_req: { clientCmdId?: string }) =>
        new Promise((resolve) => {
          resolveRpc = resolve;
        }),
    );
    setVerdorClientForTests({ sendSessionCommand } as never);
    const session = makeSessionSummary(sid);
    useSessionStore.setState({
      activeSessionId: sid,
      sessions: [session],
      view: { ...createEmptySessionViewState(), session },
    });

    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const hook = mountSubmit({
      draftMarkup: submittedSnapshot.markup,
      externalFiles: submittedSnapshot.files,
      setDraftWithSync: (next) => updateDraft(key, { markup: next }),
      onOptimisticConsumeDraft: () => consumeDraft(key, submittedSnapshot, { keepPreviewUrls: true }),
      onFinalizeSubmittedDraft: (files) => releaseDraftFilesPreviewUrls(key, files),
      onRestoreSubmittedDraft: (backup) => restoreDraftIfEmpty(key, backup),
      effectiveSessionId: sid,
      isTurnRunning: false,
      capabilitySummary: evaluateHarnessCapabilities(null),
    });

    expect(await hook.handleSubmit()).toBe('sent');

    // 0ms 尚未收到 Daemon ACK：气泡（含图片缩略图）已立即渲染，草稿已清空，输入栏未锁定
    const live = useSessionStore.getState();
    expect(live.sendingCommand).toBe(false);
    expect(live.inFlightCommandsBySession[sid] ?? 0).toBe(0);
    expect(readDraft(key)).toEqual({ markup: '', files: [] });
    expect(revoke).not.toHaveBeenCalled();
    expect(isOptimisticTurnId(live.activeTurn?.turnId)).toBe(true);
    expect(live.activeTurn?.items).toHaveLength(1);
    expect(live.activeTurn?.items[0]).toMatchObject({
      kind: 'user',
      text: '看下这张截图',
      optimistic: true,
      attachments: [
        expect.objectContaining({
          name: 'shot.png',
          mimeType: 'image/png',
          thumbnailDataUrl: expect.stringMatching(/^data:image\/png;base64,/),
        }),
      ],
    });
    expect(live.sessions[0]?.turnStatus).toBe('TURN_STATUS_RUNNING');

    // 后台 ACK 返回真实 turnId：原位升级并释放延迟保留的 previewUrl
    resolveRpc({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      disposition: 'DELIVERY_DISPOSITION_STARTED',
      turnId: 'turn-real-100',
    });
    await vi.waitFor(() => {
      expect(useSessionStore.getState().activeTurn?.turnId).toBe('turn-real-100');
    });
    expect(useSessionStore.getState().activeTurn?.items).toHaveLength(1);
    expect(revoke).toHaveBeenCalledWith('blob:shot-1');
  });

  it('下行 userTurnCommitted 早于异步 ACK 到达时原位收敛，绝不冻结临时轮或产生双气泡', async () => {
    const sid = 'sess-stream-before-ack';
    let resolveRpc!: (res: unknown) => void;
    const sendSessionCommand = vi.fn(
      (_req: { clientCmdId?: string }) =>
        new Promise((resolve) => {
          resolveRpc = resolve;
        }),
    );
    setVerdorClientForTests({ sendSessionCommand } as never);
    const session = makeSessionSummary(sid);
    useSessionStore.setState({
      activeSessionId: sid,
      sessions: [session],
      view: { ...createEmptySessionViewState(), session },
    });

    const hook = mountSubmit({
      draftMarkup: '流帧抢跑测试',
      setDraftWithSync: vi.fn(),
      effectiveSessionId: sid,
      isTurnRunning: false,
      capabilitySummary: evaluateHarnessCapabilities(null),
    });

    expect(await hook.handleSubmit()).toBe('sent');
    const cmdId = sendSessionCommand.mock.calls[0]![0].clientCmdId as string;
    expect(isOptimisticTurnId(useSessionStore.getState().activeTurn?.turnId)).toBe(true);

    // 流帧先于 ACK 到达，携带服务端真实 turnId
    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: sid,
        seq: '1',
        timestampUnixMs: '1700000001000',
        turnId: 'turn-stream-first',
        event: 'userTurnCommitted',
        userTurnCommitted: {
          messageId: 'msg-real-1',
          clientCmdId: cmdId,
          clientId: 'desktop',
          prompt: '流帧抢跑测试',
          mentions: [],
          attachments: [],
          sourceDeliveryIds: [],
        },
      } as never,
    ]);

    const afterStream = useSessionStore.getState();
    expect(afterStream.committedTurns).toHaveLength(0);
    expect(afterStream.activeTurn?.turnId).toBe('turn-stream-first');
    expect(afterStream.activeTurn?.items).toHaveLength(1);
    expect(afterStream.activeTurn?.items[0]).toMatchObject({
      id: 'msg-real-1',
      kind: 'user',
      text: '流帧抢跑测试',
    });

    // 迟到的 ACK 到达：幂等 no-op，绝不重复插入
    resolveRpc({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      disposition: 'DELIVERY_DISPOSITION_STARTED',
      turnId: 'turn-stream-first',
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(useSessionStore.getState().committedTurns).toHaveLength(0);
    expect(useSessionStore.getState().activeTurn?.items).toHaveLength(1);
  });

  it('后台异步 ACK 裁定进入远端队列时自动撤回主时间线临时乐观气泡，避免双显', async () => {
    const sid = 'sess-queued-disposition';
    let resolveRpc!: (res: unknown) => void;
    const sendSessionCommand = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveRpc = resolve;
        }),
    );
    setVerdorClientForTests({ sendSessionCommand } as never);
    const session = makeSessionSummary(sid);
    useSessionStore.setState({
      activeSessionId: sid,
      sessions: [session],
      view: { ...createEmptySessionViewState(), session },
    });

    const hook = mountSubmit({
      draftMarkup: '竞态转排队消息',
      setDraftWithSync: vi.fn(),
      effectiveSessionId: sid,
      isTurnRunning: false,
      capabilitySummary: evaluateHarnessCapabilities(null),
    });

    expect(await hook.handleSubmit()).toBe('sent');
    expect(useSessionStore.getState().activeTurn?.items).toHaveLength(1);

    resolveRpc({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      disposition: 'DELIVERY_DISPOSITION_QUEUED',
    });
    await vi.waitFor(() => {
      expect(useSessionStore.getState().activeTurn).toBeNull();
    });
  });

  it('异步失败不覆写用户新输入，且切会话往返期间保全未落盘乐观气泡', async () => {
    const sidA = 'sess-keep-new-input';
    const keyA = sessionDraftKey('node-1', sidA);
    updateDraft(keyA, { markup: '第一条消息' });
    const firstSnap = readDraft(keyA);

    let rejectRpc!: (err: Error) => void;
    setVerdorClientForTests({
      sendSessionCommand: vi.fn(
        () =>
          new Promise<never>((_resolve, reject) => {
            rejectRpc = reject;
          }),
      ),
      getSessionCommandResult: vi.fn().mockResolvedValue({ found: false }),
      getSessionSnapshot: vi.fn().mockResolvedValue({
        session: makeSessionSummary(sidA),
        messages: [],
        pendingApprovals: [],
        latestSeq: '0',
        hasMoreMessages: false,
      }),
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
    } as never);

    const sessionA = makeSessionSummary(sidA);
    useSessionStore.setState({
      activeSessionId: sidA,
      sessions: [sessionA],
      view: { ...createEmptySessionViewState(), session: sessionA },
    });

    const hook = mountSubmit({
      draftMarkup: firstSnap.markup,
      setDraftWithSync: (next) => updateDraft(keyA, { markup: next }),
      onOptimisticConsumeDraft: () => consumeDraft(keyA, firstSnap, { keepPreviewUrls: true }),
      onFinalizeSubmittedDraft: (files) => releaseDraftFilesPreviewUrls(keyA, files),
      onRestoreSubmittedDraft: (backup) => restoreDraftIfEmpty(keyA, backup),
      effectiveSessionId: sidA,
      isTurnRunning: false,
      capabilitySummary: evaluateHarnessCapabilities(null),
    });

    expect(await hook.handleSubmit()).toBe('sent');

    // 发送后立刻重水合快照（模拟切会话往返或新建会话初始空快照）：乐观气泡必须保持不闪烁消失
    await useSessionStore.getState().selectSession(sidA);
    expect(useSessionStore.getState().activeTurn?.items[0]).toMatchObject({
      kind: 'user',
      text: '第一条消息',
    });

    // 用户在后台 RPC 失败前已经开始输入下一条内容
    updateDraft(keyA, { markup: '用户正在写的新消息' });
    rejectRpc(new Error('daemon unavailable'));

    await vi.waitFor(() => {
      expect(useSessionStore.getState().activeTurn).toBeNull();
    });
    // 绝不覆盖用户新输入的草稿
    expect(readDraft(keyA).markup).toBe('用户正在写的新消息');
  });

  it('排队与插队场景（DELIVERY_INTENT_INSERT）保持同步确认，不提前乐观上屏也不提前清稿', async () => {
    const sid = 'sess-sync-insert';
    useUiStore.setState({ runningSendMode: 'steer' });
    const caps = normalizeHarnessCapabilities({
      daemonFollowUp: true,
      supportsSteer: true,
      supportsFollowUp: true,
    });
    let resolveRpc!: (res: unknown) => void;
    setVerdorClientForTests({
      sendSessionCommand: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveRpc = resolve;
          }),
      ),
    } as never);
    const session = makeSessionSummary(sid);
    useSessionStore.setState({
      activeSessionId: sid,
      sessions: [session],
      view: {
        ...createEmptySessionViewState(),
        session,
        capabilities: caps,
        activeTurnId: 'turn-running-1',
        turnStatus: 'TURN_STATUS_RUNNING',
      },
    });

    const setDraftWithSync = vi.fn();
    const hook = mountSubmit({
      draftMarkup: '插队补充要求',
      setDraftWithSync,
      effectiveSessionId: sid,
      isTurnRunning: true,
      capabilitySummary: evaluateHarnessCapabilities(null, caps),
    });

    const pendingSubmit = hook.handleSubmit();
    expect(setDraftWithSync).not.toHaveBeenCalled();
    expect(useSessionStore.getState().activeTurn).toBeNull();
    expect(useSessionStore.getState().sendingCommand).toBe(true);

    resolveRpc({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      disposition: 'DELIVERY_DISPOSITION_STEERING',
    });
    expect(await pendingSubmit).toBe('queued');
    expect(setDraftWithSync).toHaveBeenCalledWith('', sid);
    expect(useSessionStore.getState().sendingCommand).toBe(false);
  });
});
