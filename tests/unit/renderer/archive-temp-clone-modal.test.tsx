import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { domAnimation, LazyMotion } from 'motion/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null, ctxOverride: null as unknown }));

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
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useDeferredValue: ((v: unknown) => (hookBridge.current ? v : actual.useDeferredValue(v))) as typeof actual.useDeferredValue,
    useSyncExternalStore: ((subscribe: () => () => void, getSnap: () => unknown, getSrv?: () => unknown) =>
      hookBridge.current ? getSnap() : actual.useSyncExternalStore(subscribe, getSnap, getSrv)) as typeof actual.useSyncExternalStore,
    useReducer: ((...a: Parameters<typeof actual.useReducer>) =>
      hookBridge.current?.useReducer ? hookBridge.current.useReducer(...a) : actual.useReducer(...a)) as typeof actual.useReducer,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.ctxOverride !== null
        ? hookBridge.ctxOverride
        : hookBridge.current
          ? hookBridge.current.useContext(...a)
          : actual.useContext(...a)) as typeof actual.useContext,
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
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => ({ getVirtualItems: () => [], getTotalSize: () => 0, measure: vi.fn(), scrollToIndex: vi.fn() }),
}));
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

import type {
  ArchiveSessionPreviewItem__Output,
  ArchiveTempClonePreview__Output,
  GetSessionArchiveSnapshotResponse__Output,
  PendingApproval__Output,
  ProjectMount__Output,
} from '@shared/types/index';
import { parseProjectMountApproval } from '@/features/approval/approvalPreview';
import { ApprovalItem } from '@/features/approval/ApprovalItem';
import { ArchiveConfirmModal, type ArchiveConfirmDecision } from '@/features/archive/ArchiveConfirmModal';
import { ArchiveProvider, useArchiveActions } from '@/features/archive/ArchiveProvider';
import { ArchiveSnapshotBanner } from '@/features/archive/ArchiveSnapshotBanner';
import { defaultTempCloneAction, hasTempCloneForceDiscardMissingConfirm } from '@/features/archive/archiveHelpers';
import { MountRepoSwitcher } from '@/features/right-side/MountRepoSwitcher';
import { RightGitPane } from '@/features/right-side/RightGitPane';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const orig = [
  useArchiveStore.getState(), useSessionStore.getState(), useProjectStore.getState(),
  useUiStore.getState(), useConnectionStore.getState(),
] as const;

afterEach(() => {
  hookBridge.current = null;
  hookBridge.ctxOverride = null;
  useArchiveStore.setState(orig[0]);
  useSessionStore.setState(orig[1]);
  useProjectStore.setState(orig[2]);
  useUiStore.setState(orig[3]);
  useConnectionStore.setState(orig[4]);
  vi.restoreAllMocks();
});

const flush = async () => {
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
};
const bySlot = (tree: React.ReactNode, slot: string) =>
  findElement(tree, (el) => el.props['data-slot'] === slot || el.props.dataSlot === slot);

const makeTc = (o: Partial<ArchiveTempClonePreview__Output> = {}): ArchiveTempClonePreview__Output => ({
  mountId: 'tc-1', mountAlias: 'upstream-lib', remoteUrl: 'https://github.com/org/upstream-lib.git',
  cloneRef: 'main', cloneDepth: 1, activeBranch: 'main', headCommitSha: 'abcdef123456',
  dirtyFileCount: 0, unpushedCommitCount: 0, stashCount: 0, inspectFailed: false,
  hasUnsavedChanges: false, diskUsageBytes: '4096', riskLevel: 'ARCHIVE_RISK_LEVEL_SAFE',
  recommendedAction: 'ARCHIVE_TEMP_CLONE_ACTION_CLEANUP_IF_CLEAN', ...o,
});
const makePreview = (o: Partial<ArchiveSessionPreviewItem__Output> = {}): ArchiveSessionPreviewItem__Output => ({
  sessionId: 'sess-tc', title: '临时克隆归档测试', pinned: false, alreadyArchived: false,
  highestRisk: 'ARCHIVE_RISK_LEVEL_SAFE', isRunning: false, activeSubsessionCount: 0,
  pendingApprovalCount: 0, pendingDeliveryCount: 0, sessionBackgroundTaskCount: 0,
  totalSubsessionCount: 0, hasBrowserSession: false, mainRepos: [], worktrees: [],
  tempCloneMounts: [], ...o,
});
const makeMount = (o: Partial<ProjectMount__Output> = {}): ProjectMount__Output => ({
  mountId: 'mnt-1', repoId: 'repo-1', mountAlias: 'VerdorDaemon', originRootPath: '/Users/dev/VerdorDaemon',
  activeTargetPath: '/Users/dev/VerdorDaemon', activeWorktreeBranch: 'master', isWorktree: false,
  status: 'active', sortOrder: 0, mountKind: 'repo_link', remoteUrl: '', cloneRef: '',
  cloneDepth: 0, parentMountId: '', autoAttachNewWorktrees: false, ...o,
});
const renderApproval = (approval: PendingApproval__Output) =>
  renderToStaticMarkup(
    <LazyMotion features={domAnimation}>
      <ApprovalItem approval={approval} variant="dock" showConnector={false} isPrimaryShortcutTarget={false} onDecide={vi.fn()} />
    </LazyMotion>,
  );

describe('Wave 4B · 审批增强、归档阶段 4 临时克隆、重克恢复与右侧发现条', () => {
  it('ApprovalItem：attach_temp_clone 明文 HTTP 显示琥珀警示与脱敏 URL，HTTPS 无警示，主项目建树高亮归属', () => {
    const baseApr = {
      approvalId: 'apr-http', sessionId: 's1', turnId: 't1', toolCallId: 'tc-http',
      toolName: 'request_project_mount', reason: '排查内网示例仓库', createdUnixMs: '1700000000000',
    };
    const httpApr = {
      ...baseApr,
      inputJson: JSON.stringify({
        action: 'attach_temp_clone',
        remote_url: 'http://alice:secret123@git.internal:8080/team/demo.git',
        depth: 1,
        reason: '排查内网示例仓库',
      }),
    } as PendingApproval__Output;

    const httpMeta = parseProjectMountApproval(httpApr);
    expect(httpMeta?.action).toBe('attach_temp_clone');
    expect(httpMeta?.tempClone?.insecureTransport).toBe(true);
    expect(httpMeta?.tempClone?.host).toBe('git.internal:8080');
    expect(httpMeta?.tempClone?.remoteUrl).toBe('http://git.internal:8080/team/demo.git');

    const httpHtml = renderApproval(httpApr);
    expect(httpHtml).toContain('data-slot="approval-temp-clone-http-warning"');
    expect(httpHtml).toContain('非加密明文仓库地址（HTTP / git://）');
    expect(httpHtml).toContain('git.internal:8080');
    expect(httpHtml).toContain('默认分支');
    expect(httpHtml).not.toContain('secret123');

    const httpsHtml = renderApproval({
      ...baseApr,
      approvalId: 'apr-https',
      inputJson: JSON.stringify({
        action: 'attach_temp_clone', remote_url: 'https://github.com/org/upstream.git',
        clone_ref: 'v2.1.0', full_clone: true, insecure_transport: false, reason: '查阅上游源码',
      }),
    } as PendingApproval__Output);
    expect(httpsHtml).not.toContain('data-slot="approval-temp-clone-http-warning"');
    expect(httpsHtml).toContain('v2.1.0');
    expect(httpsHtml).toContain('完整历史克隆');

    const derivedHtml = renderApproval({
      ...baseApr,
      approvalId: 'apr-wt',
      inputJson: JSON.stringify({
        action: 'attach', repo_id: 'repo-1', display_name: 'VerdorDaemon',
        create_branch: 'feat/temp-clone', parent_repo_mounted: true,
        parent_mount_id: 'mnt-1', parent_mount_alias: 'VerdorDaemon', reason: '基于主项目隔离分支开发',
      }),
    } as PendingApproval__Output);
    expect(derivedHtml).toContain('data-slot="approval-derived-main-repo-badge"');
    expect(derivedHtml).toContain('基于已挂载主项目「VerdorDaemon」新建隔离工作目录');
  });

  it('ArchiveConfirmModal 阶段 4：干净/脏/探测失败默认安全动作、强制丢弃须二次确认解锁并透传给 ArchiveProvider', async () => {
    const cleanTc = makeTc({ mountId: 'tc-clean', mountAlias: 'clean-repo' });
    const dirtyTc = makeTc({
      mountId: 'tc-dirty', mountAlias: 'dirty-repo', dirtyFileCount: 2, unpushedCommitCount: 1,
      stashCount: 1, hasUnsavedChanges: true, riskLevel: 'ARCHIVE_RISK_LEVEL_WARNING',
    });
    const failedTc = makeTc({
      mountId: 'tc-fail', mountAlias: 'failed-repo', inspectFailed: true,
      hasUnsavedChanges: false, riskLevel: 'ARCHIVE_RISK_LEVEL_DANGER',
    });

    expect(defaultTempCloneAction(cleanTc)).toBe('ARCHIVE_TEMP_CLONE_ACTION_CLEANUP_IF_CLEAN');
    expect(defaultTempCloneAction(dirtyTc)).toBe('ARCHIVE_TEMP_CLONE_ACTION_KEEP_DIRECTORY');
    expect(defaultTempCloneAction(failedTc)).toBe('ARCHIVE_TEMP_CLONE_ACTION_KEEP_DIRECTORY');
    expect(
      hasTempCloneForceDiscardMissingConfirm(
        [dirtyTc], { 'tc-dirty': 'ARCHIVE_TEMP_CLONE_ACTION_FORCE_DISCARD_AND_CLEANUP' }, false,
      ),
    ).toBe(true);

    const sess = makeSessionSummary({ sessionId: 'sess-tc', title: '临时克隆会话' });
    const onConfirm = vi.fn<(d: ArchiveConfirmDecision) => void>();
    const onPromoteTempClone = vi.fn();
    const harness = mountHookHarness(hookBridge, ArchiveConfirmModal, {
      open: true, batch: false, sessions: [sess], loading: false, submitting: false, legacyMode: false,
      previewItems: [makePreview({ tempCloneMounts: [cleanTc, dirtyTc, failedTc] })],
      snapshotRetentionDays: 30, driftError: null, submitError: null,
      onRefreshPreview: vi.fn(), onCancel: vi.fn(), onConfirm, onPromoteTempClone,
    });
    harness.rerender();

    expect(bySlot(harness.getTree(), 'archive-temp-clone-tc-clean')).not.toBeNull();
    expect(bySlot(harness.getTree(), 'archive-temp-clone-tc-dirty')).not.toBeNull();
    expect(bySlot(harness.getTree(), 'archive-temp-clone-tc-fail')).not.toBeNull();
    (bySlot(harness.getTree(), 'archive-tc-promote-btn-tc-dirty')!.props.onClick as () => void)();
    expect(onPromoteTempClone).toHaveBeenCalledWith('tc-dirty');

    const dirtyRadio = findElement(
      bySlot(harness.getTree(), 'archive-temp-clone-tc-dirty'),
      (el) => typeof el.props.onValueChange === 'function' && el.props.value === 'ARCHIVE_TEMP_CLONE_ACTION_KEEP_DIRECTORY',
    );
    (dirtyRadio!.props.onValueChange as (v: string) => void)('ARCHIVE_TEMP_CLONE_ACTION_FORCE_DISCARD_AND_CLEANUP');
    harness.rerender();

    expect(bySlot(harness.getTree(), 'archive-tc-force-danger-box')).not.toBeNull();
    expect(bySlot(harness.getTree(), 'archive-modal-confirm-btn')?.props.variant).toBe('destructive');
    expect(bySlot(harness.getTree(), 'archive-modal-confirm-btn')?.props.disabled).toBe(true);

    (bySlot(harness.getTree(), 'archive-tc-force-confirm-checkbox')!.props.onCheckedChange as (v: boolean) => void)(true);
    harness.rerender();
    expect(bySlot(harness.getTree(), 'archive-modal-confirm-btn')?.props.disabled).toBe(false);
    (bySlot(harness.getTree(), 'archive-modal-confirm-btn')!.props.onClick as () => void)();

    const submitted = onConfirm.mock.calls[0]?.[0];
    expect(submitted?.confirmDiscardTempClone).toBe(true);
    expect(submitted?.mountTempCloneActions).toEqual({
      'tc-clean': 'ARCHIVE_TEMP_CLONE_ACTION_CLEANUP_IF_CLEAN',
      'tc-dirty': 'ARCHIVE_TEMP_CLONE_ACTION_FORCE_DISCARD_AND_CLEANUP',
      'tc-fail': 'ARCHIVE_TEMP_CLONE_ACTION_KEEP_DIRECTORY',
    });
    expect(submitted?.request?.confirmDiscardTempClone).toBe(true);
    expect(submitted?.request?.mountTempCloneActions).toEqual(submitted?.mountTempCloneActions);
    harness.unmount();

    const archiveSpy = vi.fn(async () => ({ worktreeReclaimed: false }));
    useConnectionStore.setState({ activeNodeId: 'n1', connection: { ...orig[4].connection, status: 'connected' } });
    useSessionStore.setState({ sessions: [sess], activeSessionId: null });
    useArchiveStore.setState({
      ...orig[0], supported: true, previewSupported: true, load: vi.fn(async () => {}),
      preview: vi.fn(async () => ({ items: [makePreview({ tempCloneMounts: [dirtyTc] })], snapshotRetentionDays: 30 })),
      archive: archiveSpy as never,
    });
    const providerHarness = mountHookHarness(hookBridge, ArchiveProvider, { children: null });
    const actions = (providerHarness.getTree() as React.ReactElement<{ value: ReturnType<typeof useArchiveActions> }>).props.value;
    void actions.archive([sess]);
    await flush();
    providerHarness.rerender();
    const modalEl = findElement(providerHarness.getTree(), (el) => el.type === ArchiveConfirmModal);
    (modalEl!.props.onConfirm as (d: ArchiveConfirmDecision) => void)(submitted!);
    await flush();
    expect(archiveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'sess-tc',
        confirmDiscardTempClone: true,
        mountTempCloneActions: submitted!.mountTempCloneActions,
      }),
      undefined, 'n1',
    );
    providerHarness.unmount();
  });

  it('ArchiveSnapshotBanner：展示已清理临时克隆重克开关并在恢复时透传 recloneTempClones', async () => {
    const sess = makeSessionSummary({ sessionId: 's-arch', archivedUnixMs: '1700000000000' });
    const unarchiveSpy = vi.fn(async () => {});
    const snapResp: GetSessionArchiveSnapshotResponse__Output = {
      reclaimSupported: false, committedPatches: {}, uncommittedPatches: {},
      snapshot: {
        sessionId: 's-arch', archivedUnixMs: '1700000000000', archiveReason: 'manual',
        frozenTitle: '已归档临时克隆会话', turnCount: 2, messageCount: 4, frozenLatestSeq: '4',
        lastAssistantExcerpt: '已完成分析', frozenTags: [], gitMounts: [], archivedSubsessionCount: 0,
        snapshotExpiresUnixMs: '0', snapshotPurgedUnixMs: '0', mainRepoNotices: [],
        tempCloneMounts: [{
          mountId: 'tc-cleaned', mountAlias: 'upstream-ref', remoteUrl: 'https://github.com/org/upstream-ref.git',
          cloneRef: 'main', cloneDepth: 1, activeBranch: 'main', headCommitSha: '1234567',
          directoryCleaned: true, cleanupError: '',
        }],
      },
    };
    useConnectionStore.setState({ activeNodeId: 'n1', connection: { ...orig[4].connection, status: 'connected' } });
    useArchiveStore.setState({
      ...orig[0], supported: true, load: vi.fn(async () => {}),
      getSnapshot: vi.fn(async () => snapResp), unarchive: unarchiveSpy, setViewing: vi.fn(),
    });

    const providerHarness = mountHookHarness(hookBridge, ArchiveProvider, { children: null });
    hookBridge.ctxOverride = (providerHarness.getTree() as React.ReactElement<{ value: ReturnType<typeof useArchiveActions> }>).props.value;
    const bannerHarness = mountHookHarness(hookBridge, ArchiveSnapshotBanner, { session: sess });
    await flush();
    const bannerTree = bannerHarness.rerender();
    const bannerHtml = renderToStaticMarkup(bannerTree as React.ReactElement);
    expect(bannerHtml).toContain('archive-temp-clone-restore-box');
    expect(bannerHtml).toContain('归档时已清理 1 个临时克隆目录');
    expect(bannerHtml).toContain('https://github.com/org/upstream-ref.git');

    const toggle = bySlot(bannerTree, 'archive-reclone-temp-clones-checkbox');
    expect(toggle?.props.checked).toBe(false);
    (toggle!.props.onCheckedChange as (v: boolean) => void)(true);
    bannerHarness.rerender();
    expect(bySlot(bannerHarness.getTree(), 'archive-reclone-temp-clones-checkbox')?.props.checked).toBe(true);

    (bySlot(bannerHarness.getTree(), 'archive-restore-btn')!.props.onClick as () => void)();
    await flush();
    expect(unarchiveSpy).toHaveBeenCalledWith('s-arch', {
      recoveryMode: 'ARCHIVE_RECOVERY_MODE_KEEP_EXISTING', recloneTempClones: true, targetNodeId: 'n1',
    });
    bannerHarness.unmount();
    providerHarness.unmount();
  });

  it('MountRepoSwitcher 脱敏 temp_clone Tooltip 零 p/<hash> 泄露；RightGitPane 渲染并操作新发现工作树轻条', async () => {
    const mainMount = makeMount({ mountId: 'm-main', mountAlias: 'VerdorDaemon' });
    const tempMount = makeMount({
      mountId: 'm-tc', repoId: '', mountAlias: 'upstream-ref', mountKind: 'temp_clone',
      remoteUrl: 'https://github.com/org/upstream-ref.git',
      originRootPath: '/Users/dev/.verdor/daemon/p/deadbeef12345678/upstream-ref',
      activeTargetPath: '/Users/dev/.verdor/daemon/p/deadbeef12345678/upstream-ref',
      activeWorktreeBranch: 'main',
    });
    const switcherHtml = renderToStaticMarkup(
      <MountRepoSwitcher mounts={[mainMount, tempMount]} activeMountId="m-main" onSelectMount={vi.fn()} />,
    );
    expect(switcherHtml).toContain('title="https://github.com/org/upstream-ref.git"');
    expect(switcherHtml).toContain('data-slot="mount-temp-clone-badge"');
    expect(switcherHtml).toContain('临时');
    expect(switcherHtml).not.toContain('p/deadbeef12345678');

    const attachMount = vi.fn(async () => ({ project: {} as never }));
    const dismissDiscoveredWorktree = vi.fn();
    const discoverProjectWorktrees = vi.fn(async () => []);
    const sess = makeSessionSummary({ sessionId: 's-git', projectId: 'proj-1', mountedRepos: [mainMount] });
    useSessionStore.setState({ activeSessionId: 's-git', view: { ...orig[1].view, session: sess } });
    useProjectStore.setState({
      ...orig[2],
      projectsById: {
        'proj-1': {
          projectId: 'proj-1', projectHash: 'abc', displayName: 'Test',
          projectionDir: '/Users/dev/.verdor/daemon/p/abc', layoutMode: 'single', mounts: [mainMount],
          createdUnixMs: '0', updatedUnixMs: '0', archivedUnixMs: '0',
        },
      },
      discoveredWorktreesByProjectId: {
        'proj-1': [{
          repoId: 'repo-1', parentMountId: 'm-main', repoDisplayName: 'VerdorDaemon',
          worktreePath: '/Users/dev/.verdor-worktrees/feat-wt', branch: 'feat/wt',
          headCommit: '1234567', alreadyMounted: false,
        }],
      },
      dismissedWorktreePathsByProjectId: {},
      attachMount: attachMount as never, dismissDiscoveredWorktree, discoverProjectWorktrees,
    });

    const pane = {
      id: 'pane-0', module: 'git', sheetOpen: false, selectedItemPath: null,
      openFileTabs: [], activeFileTabPath: null,
    } as unknown as RightPaneState;
    const gitHarness = mountHookHarness(hookBridge, RightGitPane, { paneIdx: 0, pane });
    const gitTree = gitHarness.getTree();
    expect(bySlot(gitTree, 'git-worktree-discovery-banner')).not.toBeNull();

    await (bySlot(gitTree, 'git-worktree-discovery-attach-btn')!.props.onClick as () => Promise<void>)();
    expect(attachMount).toHaveBeenCalledWith({
      projectId: 'proj-1', repoId: 'repo-1',
      worktreePath: '/Users/dev/.verdor-worktrees/feat-wt',
      worktreeBranch: 'feat/wt', parentMountId: 'm-main',
    });
    (bySlot(gitTree, 'git-worktree-discovery-dismiss-btn')!.props.onClick as () => void)();
    expect(dismissDiscoveredWorktree).toHaveBeenCalledWith('proj-1', '/Users/dev/.verdor-worktrees/feat-wt');
    await (bySlot(gitTree, 'git-worktree-discovery-refresh-btn')!.props.onClick as () => Promise<void>)();
    expect(discoverProjectWorktrees).toHaveBeenCalledWith({ projectId: 'proj-1' });
    gitHarness.unmount();
  });
});
