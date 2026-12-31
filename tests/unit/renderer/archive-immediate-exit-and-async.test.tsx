import * as React from 'react';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const navigateMock = vi.hoisted(() => vi.fn());

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrap = <K extends keyof HookDispatcher>(k: K) =>
    ((...a: unknown[]) =>
      hookBridge.current
        ? (hookBridge.current[k] as (...x: unknown[]) => unknown)(...a)
        : (actual[k] as (...x: unknown[]) => unknown)(...a)) as (typeof actual)[K];
  const wrapped: typeof actual = {
    ...actual,
    useState: wrap('useState'),
    useMemo: wrap('useMemo'),
    useCallback: wrap('useCallback'),
    useRef: wrap('useRef'),
    useEffect: wrap('useEffect'),
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current
        ? hookBridge.current.useEffect(...a)
        : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: wrap('useContext'),
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign(
      (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()),
      store,
    );
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>('@tanstack/react-router');
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock('@/components/ui/dialog', () => {
  const box = (tag: string) => ({ children, ...rest }: Record<string, unknown>) =>
    React.createElement(tag, rest, children as React.ReactNode);
  return {
    Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
      open ? React.createElement('div', { 'data-mock-dialog': 'open' }, children) : null,
    DialogContent: box('div'), DialogHeader: box('div'), DialogFooter: box('div'),
    DialogTitle: box('h2'), DialogDescription: box('p'),
  };
});

import type { ArchiveSessionPreviewItem__Output } from '@shared/types/index';
import { createVerdorRouter } from '@/app/routes';
import { sessionQueue } from '@/features/approval/sessionQueue';
import { ArchiveConfirmModal, type ArchiveConfirmDecision } from '@/features/archive/ArchiveConfirmModal';
import { ArchiveProvider, useArchiveActions } from '@/features/archive/ArchiveProvider';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const orig = [
  useArchiveStore.getState(),
  useSessionStore.getState(),
  useUiStore.getState(),
  useConnectionStore.getState(),
] as const;

afterEach(() => {
  hookBridge.current = null;
  navigateMock.mockReset();
  useArchiveStore.setState(orig[0]);
  useSessionStore.setState(orig[1]);
  useUiStore.setState(orig[2]);
  useConnectionStore.setState(orig[3]);
  vi.restoreAllMocks();
});

const flush = async () => {
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
};

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const makePreview = (o: Partial<ArchiveSessionPreviewItem__Output> = {}): ArchiveSessionPreviewItem__Output => ({
  sessionId: 'sess-1', title: '异步归档测试', pinned: false, alreadyArchived: false,
  highestRisk: 'ARCHIVE_RISK_LEVEL_SAFE', isRunning: false, activeSubsessionCount: 0,
  pendingApprovalCount: 0, pendingDeliveryCount: 0, sessionBackgroundTaskCount: 0,
  totalSubsessionCount: 0, hasBrowserSession: false, mainRepos: [], worktrees: [], tempCloneMounts: [], ...o,
});

function mountProvider() {
  const harness = mountHookHarness(hookBridge, ArchiveProvider, { children: null });
  const actions = (
    harness.getTree() as React.ReactElement<{ value: ReturnType<typeof useArchiveActions> }>
  ).props.value;
  const getModal = () => findElement(harness.getTree(), (el) => el.type === ArchiveConfirmModal);
  return { harness, actions, getModal };
}

function setupSingleNode(opts: {
  sessions: ReturnType<typeof makeSessionSummary>[];
  activeSessionId: string | null;
  archive: (...args: unknown[]) => unknown;
}) {
  const openNewSessionDraft = vi.fn();
  const pushToast = vi.fn(() => 'toast-id');
  const preview = vi.fn(async (ids: readonly string[]) => ({
    items: ids.map((id) => makePreview({ sessionId: id })),
    snapshotRetentionDays: 30,
  }));
  useConnectionStore.setState({
    activeNodeId: 'node-1', devices: [],
    connection: { ...orig[3].connection, status: 'connected' },
  });
  useSessionStore.setState({
    sessions: opts.sessions, activeSessionId: opts.activeSessionId, openNewSessionDraft,
  });
  useUiStore.setState({ pushToast });
  useArchiveStore.setState({
    ...orig[0], supported: true, previewSupported: true,
    load: vi.fn(async () => {}), preview, archive: opts.archive as never,
  });
  return { openNewSessionDraft, pushToast, preview };
}

describe('归档确认即时退回欢迎页与后台异步收口', () => {
  it('单条归档点击确认瞬间立即关窗并回到欢迎页，后台完成后再清理队列、弹 Toast 与撤销条', async () => {
    const sessA = makeSessionSummary({ sessionId: 's-a', title: '当前对话 A' });
    const sessB = makeSessionSummary({ sessionId: 's-b', title: '其他对话 B' });
    const deferredA = createDeferred<{ worktreeReclaimed: boolean }>();
    const archive = vi.fn(() => deferredA.promise);
    const { openNewSessionDraft, pushToast } = setupSingleNode({
      sessions: [sessA, sessB], activeSessionId: 's-a', archive,
    });
    sessionQueue('s-a').update(() => [
      {
        id: 'q1',
        sessionId: 's-a',
        markup: '待发消息',
        plainText: '待发消息',
        createdUnixMs: Date.now(),
      },
    ]);

    const { harness, actions, getModal } = mountProvider();
    void actions.archive([sessA]);
    await flush();
    harness.rerender();
    expect(getModal()?.props.open).toBe(true);

    // 确认瞬间：RPC 尚未完成，模态框立刻关闭且立刻切回欢迎页
    (getModal()!.props.onConfirm as (d: ArchiveConfirmDecision) => void)({
      request: { sessionId: 's-a', worktreeAction: 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE' },
      clearLocalQueues: [sessA], snapshotRetentionDays: 30, legacyMode: false, hasWorktrees: true,
      selectedActions: { wt1: 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE' },
    });
    harness.rerender();

    expect(getModal()?.props.open).toBe(false);
    expect(openNewSessionDraft).toHaveBeenCalledTimes(1);
    expect(navigateMock).toHaveBeenCalledWith({
      to: '/nodes/$nodeId', params: { nodeId: 'node-1' }, replace: true,
    });
    expect(archive).toHaveBeenCalledTimes(1);
    expect(sessionQueue('s-a').snapshot()).toHaveLength(1);
    expect(pushToast).not.toHaveBeenCalled();
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'archive-undo-toast')).toBeNull();

    // 期间打开另一条对话 B 的弹窗，不应吞掉前序后台归档 A 的收口回调
    void actions.archive([sessB]);
    await flush();
    harness.rerender();
    expect(getModal()?.props.open).toBe(true);

    deferredA.resolve({ worktreeReclaimed: true });
    await flush();
    harness.rerender();

    expect(sessionQueue('s-a').snapshot()).toHaveLength(0);
    // 统一收编为单条 8 秒全局 Toast（带工作树副文与「撤销」按钮，严禁双弹或残留野生底栏）
    expect(pushToast).toHaveBeenCalledTimes(1);
    expect(pushToast).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'info',
        message: expect.stringContaining('当前对话 A'),
        description: expect.any(String),
        durationMs: 8000,
        action: expect.objectContaining({
          label: '撤销',
          onClick: expect.any(Function),
        }),
      }),
    );
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'archive-undo-toast')).toBeNull();

    // P0-2：归档拍下 30 天快照并移除工作树后点击「撤销」，必须读取权威归档态（hasArchiveSnapshot: true）进入三模快照恢复向导，而非误走无快照二模向导
    const unarchiveSpy = vi.fn(async () => {});
    useArchiveStore.setState({
      items: [{ ...sessA, archivedUnixMs: '9999', archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED', hasArchiveSnapshot: true }],
      unarchive: unarchiveSpy,
    });
    const undoOpts = (pushToast.mock.calls[0] as unknown as [{ action: { onClick: () => void } }])[0];
    undoOpts.action.onClick();
    await flush();
    harness.rerender();
    expect(unarchiveSpy).not.toHaveBeenCalled();
    expect(
      findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'archive-restore-choice-ARCHIVE_RECOVERY_MODE_RESTORE_EXACT_SNAPSHOT_WORKTREE',
      ),
    ).not.toBeNull();

    harness.unmount();
  });

  it('归档非当前会话或后台普通失败：非当前会话不跳转，失败弹错误 Toast 不重开弹窗', async () => {
    const sessBg = makeSessionSummary({ sessionId: 's-bg', title: '后台对话' });
    const deferred = createDeferred<void>();
    const { openNewSessionDraft, pushToast } = setupSingleNode({
      sessions: [sessBg], activeSessionId: 's-current', archive: vi.fn(() => deferred.promise),
    });

    const { harness, actions, getModal } = mountProvider();
    void actions.archive([sessBg]);
    await flush();
    harness.rerender();

    (getModal()!.props.onConfirm as (d: ArchiveConfirmDecision) => void)({
      request: { sessionId: 's-bg' }, clearLocalQueues: [],
      snapshotRetentionDays: 30, legacyMode: false, hasWorktrees: false,
    });
    harness.rerender();

    expect(getModal()?.props.open).toBe(false);
    expect(openNewSessionDraft).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();

    deferred.reject(new Error('disk full'));
    await flush();
    harness.rerender();

    expect(getModal()?.props.open).toBe(false);
    expect(pushToast).toHaveBeenCalledWith(expect.any(String), 'error');
    harness.unmount();
  });

  it('批量归档点击确认瞬间立即关窗并退出批内当前活跃会话，后台全部完成后弹汇总 Toast', async () => {
    const s1 = makeSessionSummary({ sessionId: 'b-1', title: '批内活跃' });
    const s2 = makeSessionSummary({ sessionId: 'b-2', title: '批内其余' });
    const d1 = createDeferred<void>();
    const d2 = createDeferred<void>();
    const archive = vi.fn().mockImplementationOnce(() => d1.promise).mockImplementationOnce(() => d2.promise);
    const { openNewSessionDraft, pushToast } = setupSingleNode({
      sessions: [s1, s2], activeSessionId: 'b-1', archive,
    });

    const { harness, actions, getModal } = mountProvider();
    void actions.archive([s1, s2], true);
    await flush();
    harness.rerender();

    (getModal()!.props.onConfirm as (d: ArchiveConfirmDecision) => void)({
      batchPlan: [
        { session: s1, request: { sessionId: 'b-1' }, clearLocalQueue: false },
        { session: s2, request: { sessionId: 'b-2' }, clearLocalQueue: false },
      ],
      batchPinnedCount: 1, batchSkippedRiskyCount: 0, clearLocalQueues: [],
      snapshotRetentionDays: 30, legacyMode: false,
    });
    harness.rerender();

    expect(getModal()?.props.open).toBe(false);
    expect(openNewSessionDraft).toHaveBeenCalledTimes(1);
    expect(navigateMock).toHaveBeenCalledWith({
      to: '/nodes/$nodeId', params: { nodeId: 'node-1' }, replace: true,
    });
    expect(pushToast).not.toHaveBeenCalled();

    d1.resolve();
    d2.reject(new Error('fail b2'));
    await flush();

    expect(pushToast).toHaveBeenCalledWith(expect.stringContaining('成功 1 条'));
    expect(pushToast).toHaveBeenCalledWith(expect.stringContaining('失败 1 条'));
    harness.unmount();
  });

  it('多设备全部视角下按节点分桶拦截归档中会话重入路由，且退出当前会话保留 /nodes/all 视角', async () => {
    const devA = { deviceId: 'dev-a', displayName: 'A', status: 'connected' as const, kind: 'local' as const };
    const devB = { deviceId: 'dev-b', displayName: 'B', status: 'connected' as const, kind: 'remote' as const };
    const sessRemote = makeSessionSummary({ sessionId: 's-remote-2', title: '远端对话' });
    const openNewSessionDraft = vi.fn();
    const deferred = createDeferred<void>();

    useConnectionStore.setState({
      activeNodeId: 'dev-b', focusedNodeId: 'dev-b', viewScope: 'all',
      devices: [devA as never, devB as never],
      devicesById: { 'dev-a': devA as never, 'dev-b': devB as never },
      connection: { ...orig[3].connection, status: 'connected' },
    });
    useSessionStore.setState({
      sessions: [sessRemote], activeSessionId: 's-remote-2',
      nodeIdBySessionId: { 's-remote-2': 'dev-b' }, openNewSessionDraft,
    });
    useArchiveStore.setState({
      ...orig[0], activeNodeId: 'dev-a', supported: true, previewSupported: true,
      archivingSessionIds: {},
      byNode: {
        'dev-b': {
          supported: true, previewSupported: true, snapshotRetentionDays: 30, viewing: false,
          items: [], loading: false, archivingSessionIds: { 's-remote': true },
        },
      },
      load: vi.fn(async () => {}),
      preview: vi.fn(async () => ({ items: [makePreview({ sessionId: 's-remote-2' })], snapshotRetentionDays: 30 })),
      archive: vi.fn(() => deferred.promise) as never,
    });

    const router = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/dev-b/sessions/s-remote'] }),
    });
    await router.load();
    expect(router.state.location.pathname).toBe('/nodes/dev-b');

    const { harness, actions, getModal } = mountProvider();
    void actions.archive([sessRemote]);
    await flush();
    harness.rerender();

    (getModal()!.props.onConfirm as (d: ArchiveConfirmDecision) => void)({
      request: { sessionId: 's-remote-2' }, clearLocalQueues: [],
      snapshotRetentionDays: 30, legacyMode: false, hasWorktrees: false,
    });
    harness.rerender();

    expect(getModal()?.props.open).toBe(false);
    expect(openNewSessionDraft).toHaveBeenCalledTimes(1);
    expect(navigateMock).toHaveBeenCalledWith({
      to: '/nodes/$nodeId', params: { nodeId: 'all' }, replace: true,
    });
    deferred.resolve();
    await flush();
    harness.unmount();
  });
});
