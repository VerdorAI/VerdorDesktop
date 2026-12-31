import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrap = <K extends keyof HookDispatcher>(k: K) =>
    ((...a: unknown[]) => (hookBridge.current ? (hookBridge.current[k] as (...x: unknown[]) => unknown)(...a) : (actual[k] as (...x: unknown[]) => unknown)(...a))) as (typeof actual)[K];
  const wrapped: typeof actual = {
    ...actual,
    useState: wrap('useState'),
    useMemo: wrap('useMemo'),
    useCallback: wrap('useCallback'),
    useRef: wrap('useRef'),
    useEffect: wrap('useEffect'),
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: wrap('useContext'),
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign((sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()), store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/components/ui/dialog', () => {
  const box = (tag: string) => ({ children, ...rest }: Record<string, unknown>) => React.createElement(tag, rest, children as React.ReactNode);
  return {
    Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) => (open ? React.createElement('div', { 'data-mock-dialog': 'open' }, children) : null),
    DialogContent: box('div'), DialogHeader: box('div'), DialogFooter: box('div'), DialogTitle: box('h2'), DialogDescription: box('p'),
  };
});

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { ArchiveSessionPreviewItem__Output, ArchiveWorktreePreview__Output, GetConfigSummaryResponse__Output, GetSessionArchiveSnapshotResponse__Output } from '@shared/types/index';
import { ArchiveConfirmModal, type ArchiveConfirmDecision } from '@/features/archive/ArchiveConfirmModal';
import { ArchiveList } from '@/features/archive/ArchiveList';
import { ArchiveProvider, createArchiveActions, useArchiveActions } from '@/features/archive/ArchiveProvider';
import { ArchiveSnapshotBanner } from '@/features/archive/ArchiveSnapshotBanner';
import { searchSettingsItems } from '@/features/settings/searchIndex';
import { ConversationsPrivacySection } from '@/features/settings/sections/ConversationsPrivacySection';
import { getPlatformCapabilities, resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const orig = [useArchiveStore.getState(), useSessionStore.getState(), useUiStore.getState(), useConnectionStore.getState()] as const;

afterEach(() => {
  hookBridge.current = null;
  resetVerdorClientForTests();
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
const bySlot = (tree: React.ReactNode, slot: string) =>
  findElement(tree, (el) => el.props['data-slot'] === slot || el.props.dataSlot === slot);
const makeWt = (o: Partial<ArchiveWorktreePreview__Output> = {}): ArchiveWorktreePreview__Output => ({
  mountKey: 'wt-1', repoId: 'repo-1', mountAlias: 'VerdorDesktop', originRootPath: '/repos/VerdorDesktop',
  worktreePath: '/repos/.verdor-worktrees/wt-1', worktreeBranch: 'feat/archive-v2', mainBranch: 'master',
  aheadCount: 2, behindCount: 0, isDirty: true, changedFileCount: 3, untrackedFileCount: 1,
  isShared: false, dirMissing: false, canSnapshot: true, canForceRemove: true,
  riskLevel: 'ARCHIVE_RISK_LEVEL_NOTICE', riskReasonCode: '', riskDetail: '', skippedEntries: [],
  recommendedAction: 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE', ...o,
});
const makePreview = (o: Partial<ArchiveSessionPreviewItem__Output> = {}): ArchiveSessionPreviewItem__Output => ({
  sessionId: 'sess-1', title: '归档重构验证', pinned: false, alreadyArchived: false,
  highestRisk: 'ARCHIVE_RISK_LEVEL_SAFE', isRunning: false, activeSubsessionCount: 0, pendingApprovalCount: 0,
  pendingDeliveryCount: 0, sessionBackgroundTaskCount: 0, totalSubsessionCount: 0, hasBrowserSession: false,
  mainRepos: [], worktrees: [], tempCloneMounts: [], ...o,
});

describe('Stage 3A · 四阶段归档确认 Modal、归档箱 30 天生命周期与设置页', () => {
  it('单条四阶段：常规工作树默认 SNAPSHOT_AND_REMOVE、支持切 KEEP、队列未勾锁提交且主仓脏改动不阻断', () => {
    const sess = makeSessionSummary({ sessionId: 's1', title: '主功能开发' });
    const onConfirm = vi.fn<(d: ArchiveConfirmDecision) => void>();
    const item = makePreview({
      sessionId: 's1', pendingDeliveryCount: 2, sessionBackgroundTaskCount: 1, hasBrowserSession: true,
      mainRepos: [{ mountKey: 'm-1', repoId: 'r-main', mountAlias: 'VerdorDaemon', originRootPath: '/r/d', currentBranch: 'master', isDirty: true, changedFileCount: 3, untrackedFileCount: 1, statusUnavailable: false }],
      worktrees: [makeWt({ mountKey: 'wt-ok' }), makeWt({ mountKey: 'wt-shared', isShared: true }), makeWt({ mountKey: 'wt-miss', dirMissing: true })],
    });
    const baseProps = {
      open: true, batch: false, sessions: [sess], loading: false, submitting: false, legacyMode: false,
      previewItems: [item], snapshotRetentionDays: 30, driftError: null, submitError: null,
      onRefreshPreview: vi.fn(), onCancel: vi.fn(), onConfirm,
    };
    const harness = mountHookHarness(hookBridge, ArchiveConfirmModal, baseProps);
    harness.rerender();

    expect(bySlot(harness.getTree(), 'archive-stage-3')).not.toBeNull();
    expect(bySlot(harness.getTree(), 'archive-wt-opt-remove-wt-shared')).toBeNull();
    expect(bySlot(harness.getTree(), 'archive-wt-opt-remove-wt-miss')).toBeNull();
    expect(bySlot(harness.getTree(), 'archive-modal-confirm-btn')?.props.disabled).toBe(true);

    (bySlot(harness.getTree(), 'archive-discard-queue-checkbox')!.props.onCheckedChange as (v: boolean) => void)(true);
    harness.rerender();
    const confirmBtn = bySlot(harness.getTree(), 'archive-modal-confirm-btn');
    expect(confirmBtn?.props.disabled).toBe(false);
    (confirmBtn!.props.onClick as () => void)();
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      request: expect.objectContaining({
        sessionId: 's1', clearPendingDeliveries: true,
        mountWorktreeActions: {
          'wt-ok': 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
          'wt-shared': 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE',
          'wt-miss': 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE',
        },
      }),
    }));

    const rg = findElement(harness.getTree(), (el) => typeof el.props.onValueChange === 'function' && el.props.value === 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE');
    (rg!.props.onValueChange as (v: string) => void)('ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE');
    harness.rerender({ ...baseProps, snapshotRetentionDays: 0 });
    expect(renderToStaticMarkup(harness.getTree() as React.ReactElement)).toContain('暂不自动释放');
    (bySlot(harness.getTree(), 'archive-modal-confirm-btn')!.props.onClick as () => void)();
    expect(onConfirm.mock.calls[1][0].request?.mountWorktreeActions?.['wt-ok']).toBe('ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE');
    harness.unmount();
  });

  it('不可拍快照工作树默认安全保留，强删须二次确认解锁且呈 destructive；canForceRemove=false 隐藏强删', () => {
    const sess = makeSessionSummary({ sessionId: 's-danger' });
    const onConfirm = vi.fn<(d: ArchiveConfirmDecision) => void>();
    const badWt = makeWt({
      mountKey: 'wt-bad', canSnapshot: false, canForceRemove: true,
      riskLevel: 'ARCHIVE_RISK_LEVEL_DANGER', riskReasonCode: 'MERGE_CONFLICT',
      riskDetail: 'internal/workspace/archive.go 存在冲突', skippedEntries: ['assets/huge.bin'],
      recommendedAction: 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE',
    });
    const baseProps = {
      open: true, batch: false, sessions: [sess], loading: false, submitting: false, legacyMode: false,
      previewItems: [makePreview({ sessionId: 's-danger', highestRisk: 'ARCHIVE_RISK_LEVEL_DANGER', worktrees: [badWt] })],
      snapshotRetentionDays: 30, driftError: null, submitError: null,
      onRefreshPreview: vi.fn(), onCancel: vi.fn(), onConfirm,
    };
    const harness = mountHookHarness(hookBridge, ArchiveConfirmModal, baseProps);
    harness.rerender();

    expect(bySlot(harness.getTree(), 'archive-force-danger-box')).toBeNull();
    const rg = findElement(harness.getTree(), (el) => typeof el.props.onValueChange === 'function' && el.props.value === 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE');
    (rg!.props.onValueChange as (v: string) => void)('ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT');
    harness.rerender();

    expect(bySlot(harness.getTree(), 'archive-force-danger-box')).not.toBeNull();
    expect(bySlot(harness.getTree(), 'archive-modal-confirm-btn')?.props.variant).toBe('destructive');
    expect(bySlot(harness.getTree(), 'archive-modal-confirm-btn')?.props.disabled).toBe(true);

    (bySlot(harness.getTree(), 'archive-force-confirm-checkbox')!.props.onCheckedChange as (v: boolean) => void)(true);
    harness.rerender();
    const btnReady = bySlot(harness.getTree(), 'archive-modal-confirm-btn');
    expect(btnReady?.props.disabled).toBe(false);
    (btnReady!.props.onClick as () => void)();
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      request: expect.objectContaining({
        worktreeAction: 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT',
        confirmDiscardUntrackedOrUnsnapshotable: true,
      }),
    }));

    harness.rerender({ ...baseProps, previewItems: [makePreview({ sessionId: 's-danger', highestRisk: 'ARCHIVE_RISK_LEVEL_DANGER', worktrees: [{ ...badWt, canForceRemove: false }] })] });
    expect(bySlot(harness.getTree(), 'archive-wt-opt-force-wt-bad')).toBeNull();
    harness.unmount();
  });

  it('批量归档分桶统计、默认跳过高风险并可展开明细，取消跳过时异常工作树绝不静默强删', () => {
    const [sSafe, sNotice, sDanger, sPin] = [
      makeSessionSummary({ sessionId: 'b-safe', title: '安全项' }),
      makeSessionSummary({ sessionId: 'b-notice', title: '主仓提醒项' }),
      makeSessionSummary({ sessionId: 'b-danger', title: '无法拍快照项' }),
      makeSessionSummary({ sessionId: 'b-pin', title: '已置顶项', pinned: true }),
    ];
    const onConfirm = vi.fn<(d: ArchiveConfirmDecision) => void>();
    const items = [
      makePreview({ sessionId: 'b-safe', worktrees: [makeWt({ mountKey: 'wt-s' })] }),
      makePreview({ sessionId: 'b-notice', mainRepos: [{ mountKey: 'm', repoId: 'r', mountAlias: 'Doc', originRootPath: '/doc', currentBranch: 'main', isDirty: true, changedFileCount: 2, untrackedFileCount: 0, statusUnavailable: false }] }),
      makePreview({ sessionId: 'b-danger', highestRisk: 'ARCHIVE_RISK_LEVEL_DANGER', worktrees: [makeWt({ mountKey: 'wt-d', canSnapshot: false, riskReasonCode: 'PATCH_TOO_LARGE' })] }),
      makePreview({ sessionId: 'b-pin', pinned: true }),
    ];
    const harness = mountHookHarness(hookBridge, ArchiveConfirmModal, {
      open: true, batch: true, sessions: [sSafe, sNotice, sDanger, sPin], loading: false, submitting: false, legacyMode: false,
      previewItems: items, snapshotRetentionDays: 30, driftError: null, submitError: null,
      onRefreshPreview: vi.fn(), onCancel: vi.fn(), onConfirm,
    });
    harness.rerender();

    (bySlot(harness.getTree(), 'archive-batch-toggle-details')!.props.onClick as () => void)();
    harness.rerender();
    expect(bySlot(harness.getTree(), 'archive-batch-details-list')).not.toBeNull();

    (bySlot(harness.getTree(), 'archive-modal-confirm-btn')!.props.onClick as () => void)();
    expect(onConfirm.mock.calls[0][0].batchPlan?.map((e) => e.session.sessionId)).toEqual(['b-safe', 'b-notice']);

    (bySlot(harness.getTree(), 'archive-batch-skip-risky-checkbox')!.props.onCheckedChange as (v: boolean) => void)(false);
    harness.rerender();
    (bySlot(harness.getTree(), 'archive-modal-confirm-btn')!.props.onClick as () => void)();
    const dangerEntry = onConfirm.mock.calls[1][0].batchPlan?.find((e) => e.session.sessionId === 'b-danger');
    expect(dangerEntry?.request.worktreeAction).toBe('ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE');
    expect(dangerEntry?.request.confirmDiscardUntrackedOrUnsnapshotable).toBe(false);
    harness.unmount();
  });

  it('ArchiveProvider：确认后立即关窗退回欢迎页，后台 TOCTOU 漂移重开弹窗刷新预检；旧版 Daemon 自动降级', async () => {
    const sess = makeSessionSummary({ sessionId: 's-drift', title: '漂移测试' });
    const openNewSessionDraft = vi.fn();
    const preview = vi.fn()
      .mockResolvedValueOnce({ items: [makePreview({ sessionId: 's-drift', worktrees: [makeWt({ canSnapshot: true })] })], snapshotRetentionDays: 30 })
      .mockResolvedValueOnce({ items: [makePreview({ sessionId: 's-drift', highestRisk: 'ARCHIVE_RISK_LEVEL_DANGER', worktrees: [makeWt({ canSnapshot: false, riskReasonCode: 'MERGE_CONFLICT' })] })], snapshotRetentionDays: 30 });
    const archive = vi.fn().mockRejectedValueOnce(Object.assign(new Error('conflict'), { grpcCode: 9, errorReason: 'ARCHIVE_WORKTREE_CONFLICT' }));
    useConnectionStore.setState({ activeNodeId: 'n1', connection: { ...orig[3].connection, status: 'connected' } });
    useSessionStore.setState({ sessions: [sess], activeSessionId: 's-drift', openNewSessionDraft });
    useArchiveStore.setState({ ...orig[0], supported: true, previewSupported: true, load: vi.fn(async () => {}), preview, archive });

    const harness = mountHookHarness(hookBridge, ArchiveProvider, { children: null });
    const actions = (harness.getTree() as React.ReactElement<{ value: ReturnType<typeof useArchiveActions> }>).props.value;

    void actions.archive([sess]);
    await flush();
    harness.rerender();
    const modalEl = findElement(harness.getTree(), (el) => el.type === ArchiveConfirmModal);
    (modalEl!.props.onConfirm as (d: ArchiveConfirmDecision) => void)({
      request: { sessionId: 's-drift', worktreeAction: 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE' },
      clearLocalQueues: [], snapshotRetentionDays: 30, legacyMode: false, hasWorktrees: true,
    });
    harness.rerender();
    expect(findElement(harness.getTree(), (el) => el.type === ArchiveConfirmModal)?.props.open).toBe(false);
    expect(openNewSessionDraft).toHaveBeenCalledTimes(1);

    await flush();
    harness.rerender();

    const afterDrift = findElement(harness.getTree(), (el) => el.type === ArchiveConfirmModal);
    expect(afterDrift?.props.open).toBe(true);
    expect(afterDrift?.props.driftError).toBeTruthy();
    expect(preview).toHaveBeenCalledTimes(2);

    (afterDrift!.props.onCancel as () => void)();
    harness.rerender();
    useArchiveStore.setState({ previewSupported: false });
    void actions.archive([sess]);
    await flush();
    harness.rerender();
    const legacyModal = findElement(harness.getTree(), (el) => el.type === ArchiveConfirmModal);
    expect(legacyModal?.props.open).toBe(true);
    expect(legacyModal?.props.legacyMode).toBe(true);
    expect(preview).toHaveBeenCalledTimes(2);
    harness.unmount();
  });

  it.each([
    'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED',
    'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT',
  ] as const)('恢复向导：%s 严格收敛为二模恢复（禁止 1:1 还原快照）', async (state) => {
    const ask = vi.fn<Parameters<typeof createArchiveActions>[1]>(async ({ choices }) => choices[0][0]);
    const unarchive = vi.fn(async () => {});
    useArchiveStore.setState({ supported: true, unarchive, setViewing: vi.fn() });
    const actions = createArchiveActions(null, ask, vi.fn());
    const target = makeSessionSummary({ sessionId: 's-two', archivedUnixMs: '1700000000000', archiveWorktreeState: state });

    expect(await actions.restore(target)).toBe(true);
    const offeredModes = ask.mock.calls[0][0].choices.map((c) => c[0]);
    expect(offeredModes).toEqual([
      'ARCHIVE_RECOVERY_MODE_RECREATE_ON_MAIN_WITH_SNAPSHOT',
      'ARCHIVE_RECOVERY_MODE_ATTACH_MAIN_BRANCH_DIRECTLY',
    ]);
    expect(unarchive).toHaveBeenCalledWith('s-two', 'ARCHIVE_RECOVERY_MODE_RECREATE_ON_MAIN_WITH_SNAPSHOT');
  });

  it('ArchiveList 与 ArchiveSnapshotBanner 精确区分 4 态（含永久快照）并按态显隐 Diff/释放按钮', async () => {
    const now = Date.now();
    const expFuture = String(now + 12 * 86_400_000);
    const sReclaimed = makeSessionSummary({ sessionId: 'a1', archivedUnixMs: String(now - 5 * 86_400_000), archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED', hasArchiveSnapshot: true });
    const sForever = makeSessionSummary({ sessionId: 'a5', archivedUnixMs: String(now - 5 * 86_400_000), archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED', hasArchiveSnapshot: true });
    const sExpired = makeSessionSummary({ sessionId: 'a2', archivedUnixMs: String(now - 35 * 86_400_000), archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED' });
    const sForced = makeSessionSummary({ sessionId: 'a3', archivedUnixMs: String(now - 2 * 86_400_000), archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT' });
    const sMain = makeSessionSummary({ sessionId: 'a4', archivedUnixMs: String(now - 1 * 86_400_000), archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED' });

    useArchiveStore.setState({ items: [sReclaimed, sExpired, sForced, sMain], snapshotRetentionDays: 30 });
    const listHtml = renderToStaticMarkup(<ArchiveList />);
    expect(listHtml).toContain('快照剩 25 天');
    expect(listHtml).toContain('快照已自动释放');
    expect(listHtml).toContain('已强删 · 无快照');
    expect(listHtml).toContain('主项目直挂 · 只读');

    const baseMount = {
      mountKey: 'wt-1', repoId: 'r1', mountAlias: 'Desktop', originRootPath: '/r', capturedTargetPath: '/wt',
      isWorktree: true, mainBranch: 'master', mainHeadCommit: 'aaa', mergeBaseCommit: 'bbb1234', worktreeBranch: 'feat/x',
      headCommit: 'ccc1234', headCommitSubject: 's', aheadCount: 1, behindCount: 0, wasDirty: false,
      pinnedHeadRef: 'refs/verdor/archives/a1/wt-1/1/head', pinnedWorktreeRef: '', hasCommittedPatch: true,
      hasUncommittedPatch: false, patchBundleBytes: '1024', changedFiles: [], skippedLargeFiles: [],
      currentWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED' as const, snapshotExpiresUnixMs: expFuture,
      snapshotPurgedUnixMs: '0', snapshotSkipReason: '',
    };
    const mkSnap = (o: Partial<NonNullable<GetSessionArchiveSnapshotResponse__Output['snapshot']>>): GetSessionArchiveSnapshotResponse__Output => ({
      reclaimSupported: true, committedPatches: {}, uncommittedPatches: {},
      snapshot: {
        sessionId: 'a1', archivedUnixMs: String(now - 5 * 86_400_000), archiveReason: 'manual', frozenTitle: '有效快照',
        turnCount: 3, messageCount: 6, frozenLatestSeq: '6', lastAssistantExcerpt: '摘要', frozenTags: [],
        archivedSubsessionCount: 0, snapshotExpiresUnixMs: expFuture, snapshotPurgedUnixMs: '0', mainRepoNotices: [],
        gitMounts: [baseMount], tempCloneMounts: [], ...o,
      },
    });
    const getSnapshot = vi.fn(async (sid: string) => {
      if (sid === 'a1') return mkSnap({});
      if (sid === 'a5') return mkSnap({ sessionId: 'a5', snapshotExpiresUnixMs: '0', gitMounts: [{ ...baseMount, snapshotExpiresUnixMs: '0' }] });
      if (sid === 'a2') return mkSnap({ sessionId: 'a2', snapshotPurgedUnixMs: String(now - 1000), gitMounts: [{ ...baseMount, currentWorktreeState: 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED', snapshotPurgedUnixMs: String(now - 1000) }] });
      if (sid === 'a3') return mkSnap({ sessionId: 'a3', snapshotExpiresUnixMs: '0', gitMounts: [{ ...baseMount, currentWorktreeState: 'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT', snapshotSkipReason: 'PATCH_TOO_LARGE' }] });
      return mkSnap({ sessionId: 'a4', snapshotExpiresUnixMs: '0', gitMounts: [], mainRepoNotices: [{ mountKey: 'm1', repoId: 'r', mountAlias: 'VerdorDocument', originRootPath: '/doc', currentBranch: 'master', isDirty: true, changedFileCount: 2, untrackedFileCount: 0, statusUnavailable: false }] });
    });
    useArchiveStore.setState({ getSnapshot });

    const renderBanner = async (session: typeof sReclaimed) => {
      const h = mountHookHarness(hookBridge, ArchiveSnapshotBanner, { session });
      await flush();
      const html = renderToStaticMarkup(h.rerender() as React.ReactElement);
      h.unmount();
      return html;
    };

    const html1 = await renderBanner(sReclaimed);
    expect(html1).toContain('快照剩余 12 天');
    expect(html1).toContain('archive-view-diff-btn');
    const html5 = await renderBanner(sForever);
    expect(html5).toContain('代码快照长期保留');
    expect(html5).toContain('archive-view-diff-btn');
    const html2 = await renderBanner(sExpired);
    expect(html2).toContain('对话记录永久保留');
    expect(html2).not.toContain('archive-view-diff-btn');
    expect(html2).not.toContain('archive-reclaim-btn');
    const html3 = await renderBanner(sForced);
    expect(html3).toContain('工作树已强制移除（无快照）');
    expect(html3).not.toContain('archive-view-diff-btn');
    expect(html3).not.toContain('archive-reclaim-btn');
    const html4 = await renderBanner(sMain);
    expect(html4).toContain('主项目直挂');
    expect(html4).toContain('archive-main-notice-trace');
    expect(html4).toContain('VerdorDocument');
  });

  it('设置页「已归档代码快照保留期」无裸 select、透传 0、同步 archiveStore 并注册搜索索引', async () => {
    expect(
      searchSettingsItems('快照保留期', getPlatformCapabilities()).some(
        (item) => item.id === 'conversations-snapshot-retention' && item.rowId === 'settings-row-snapshot-retention',
      ),
    ).toBe(true);

    const baseSummary = {
      archiveSupported: true, archivePreviewSupported: true, archiveSnapshotRetentionDays: 30,
      autoArchiveIdleDays: 0, archivedWorktreeMaxCount: 0, archivedWorktreeTtlDays: 0,
      maxRollbackCheckpoints: 20, providers: [], harnesses: [], customAcpProviders: [],
    } as unknown as GetConfigSummaryResponse__Output;
    const updateSettings = vi.fn(async (req: { archiveSnapshotRetentionDays?: number }) => ({
      ...baseSummary, archiveSnapshotRetentionDays: req.archiveSnapshotRetentionDays ?? 30,
    }));
    const pushToast = vi.fn(() => 't1');
    setVerdorClientForTests({ getConfigSummary: vi.fn(async () => baseSummary), updateSettings } as unknown as VerdorClient);
    useConnectionStore.setState({ activeNodeId: 'local', connection: { ...orig[3].connection, status: 'connected' } });
    useArchiveStore.setState({ ...orig[0], supported: true, previewSupported: true, snapshotRetentionDays: 30 });
    useUiStore.setState({ pushToast });

    const harness = mountHookHarness(hookBridge, ConversationsPrivacySection, {});
    await flush();
    const tree = harness.rerender();
    expect(renderToStaticMarkup(tree as React.ReactElement)).not.toContain('<select');

    const selectEl = findElement(tree, (el) => el.props.dataSlot === 'settings-snapshot-retention-select');
    expect((selectEl!.props.options as Array<{ value: string }>).map((o) => o.value)).toEqual(['7', '14', '30', '90', '0']);
    await (selectEl!.props.onValueChange as (v: string) => Promise<void>)('0');
    await flush();
    expect(updateSettings).toHaveBeenCalledWith({ archiveSnapshotRetentionDays: 0 });
    expect(useArchiveStore.getState().snapshotRetentionDays).toBe(0);
    expect(pushToast).toHaveBeenCalledWith('已将代码快照保留期更新为 暂不自动释放');
    harness.unmount();
  });
});
