/**
 * `[Test]` 远端临时克隆表单/转正/脏卸载弹窗、新工作目录发现条、能力位门控与 Tooltip 脱敏单测（`design/0105`）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
    open ? React.createElement('div', { 'data-slot': 'mock-dialog' }, children) : null,
  DialogContent: ({ children, ...rest }: { children?: React.ReactNode; [k: string]: unknown }) =>
    React.createElement('div', rest, children),
  DialogHeader: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  DialogTitle: ({ children }: { children?: React.ReactNode }) => React.createElement('h2', null, children),
  DialogDescription: ({ children }: { children?: React.ReactNode }) => React.createElement('p', null, children),
  DialogFooter: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
}));

vi.mock('@base-ui/react/preview-card', () => ({
  PreviewCard: {
    Root: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
      React.createElement('div', { 'data-open': String(Boolean(open)) }, children),
    Trigger: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Portal: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Positioner: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Popup: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  },
}));

import {
  CAPABILITY_TEMP_CLONE_WORKTREE_V1,
  type DiscoveredWorktreeItem__Output,
  type InspectTempCloneMountResult,
  type ProjectMount__Output,
  type RegisteredRepo__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import { createVerdorRouter } from '@/app/routes';
import {
  ProjectBranchPopoverCard,
  ProjectCommandPopoverBody,
} from '@/features/project-library/ProjectCommandPopoverBody';
import { ProjectMountCapsule } from '@/features/project-library/ProjectMountCapsule';
import { TempCloneDetachConfirmModal } from '@/features/project-library/TempCloneDetachConfirmModal';
import { TempCloneInlineForm } from '@/features/project-library/TempCloneInlineForm';
import { TempClonePromoteModal } from '@/features/project-library/TempClonePromoteModal';
import { WelcomeProjectCard } from '@/features/project-library/WelcomeProjectCard';
import { WorktreeDiscoveredBanner } from '@/features/project-library/WorktreeDiscoveredBanner';
import { SessionDetailHoverCard } from '@/features/sidebar/SessionDetailHoverCard';
import { formatSessionMountBadge } from '@/features/sidebar/projectTreeHelpers';
import { setSimulatedRuntimeOverride } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';

const LEAKY_HASH = 'deadbeefcafebabe';
const TEMP_CLONE_MOUNT: ProjectMount__Output = {
  mountId: 'mnt-tc-1', repoId: '', mountAlias: 'open-repo', originRootPath: '',
  activeTargetPath: `/Users/demo/.verdor/daemon/p/${LEAKY_HASH}/open-repo`,
  activeWorktreeBranch: 'main', status: 'active', isWorktree: false, sortOrder: 0,
  mountKind: 'temp_clone', remoteUrl: 'https://github.com/verdor/open-repo.git',
  cloneRef: 'main', cloneDepth: 1, parentMountId: '', autoAttachNewWorktrees: false,
};

const MAIN_REPO: RegisteredRepo__Output = {
  repoId: 'repo-core',
  displayName: 'CoreRepo',
  originRootPath: '/Users/demo/Projects/CoreRepo',
  description: '',
  tags: [],
  createdUnixMs: '1000',
  updatedUnixMs: '1000',
  revision: '1',
  gitMeta: {
    isGitRepo: true,
    hostKind: 'github',
    remoteOwner: 'verdor',
    remoteRepo: 'core',
    remoteWebUrl: 'https://github.com/verdor/core',
    currentBranch: 'main',
  },
};

const MAIN_MOUNT: ProjectMount__Output = {
  mountId: 'mnt-main-1',
  repoId: 'repo-core',
  mountAlias: 'CoreRepo',
  originRootPath: '/Users/demo/Projects/CoreRepo',
  activeTargetPath: '/Users/demo/Projects/CoreRepo',
  activeWorktreeBranch: 'main',
  status: 'active',
  isWorktree: false,
  sortOrder: 0,
  mountKind: 'repo_link',
  remoteUrl: '',
  cloneRef: '',
  cloneDepth: 0,
  parentMountId: '',
  autoAttachNewWorktrees: true,
};

const DISCOVERED_ITEMS: DiscoveredWorktreeItem__Output[] = [
  {
    repoId: 'repo-core',
    parentMountId: 'mnt-main-1',
    repoDisplayName: 'CoreRepo',
    worktreePath: '/Users/demo/.verdor/worktrees/CoreRepo-feat-x',
    branch: 'feat/x',
    headCommit: 'abc1234',
    alreadyMounted: false,
  },
  {
    repoId: 'repo-core',
    parentMountId: 'mnt-main-1',
    repoDisplayName: 'CoreRepo',
    worktreePath: '/Users/demo/.verdor/worktrees/CoreRepo-fix-y',
    branch: 'fix/y',
    headCommit: 'def5678',
    alreadyMounted: false,
  },
];

function makeSession(mounts: ProjectMount__Output[]): SessionSummary__Output {
  return {
    sessionId: 'sess-tc-1', title: '临时克隆联调', workspaceRoot: '',
    effectiveCwd: `/Users/demo/.verdor/daemon/p/${LEAKY_HASH}`, worktreePath: '', worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_BAMBOO', harnessCapabilities: null, externalSessionId: '',
    instructionMeta: null, latestSeq: '1', activeTurnId: '', turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: '1000', updatedUnixMs: '1000', modelProvider: '', modelId: 'gpt-5',
    undoCount: 0, redoCount: 0, projectId: 'proj-tc-1', projectHash: LEAKY_HASH,
    mountedRepos: mounts, parentSessionId: '', subsessionDepth: 0, subsessionState: '',
    spawnPurpose: '', configOptions: [], tags: [], lastReadSeq: '0', pendingContextDeltaCount: 0,
    pinned: false, archivedUnixMs: '0', hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED', forkedFromSessionId: '',
    providerId: 'bamboo', controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    spawnedBySessionId: '', controlUpdatedUnixMs: '0', activeSegmentId: '0', segmentCount: 0,
    pendingContinuationId: '', continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: 'default', accountLabel: '', workspaceId: '', waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED', editDiff: null,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  setSimulatedRuntimeOverride(null);
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useConnectionStore.setState({
    activeNodeId: 'local-default',
    focusedNodeId: 'local-default',
    devicesById: {},
    devices: [],
    connection: { ...useConnectionStore.getState().connection, status: 'connected', isLocalTransport: true, handshake: null },
  });
});

describe('Wave 4A: 临时克隆表单、脏卸载确认弹窗与转正弹窗', () => {
  it('TempCloneInlineForm 对 http:// 与 git:// 即时渲染琥珀色明文警示，对 https:// 不渲染警示', () => {
    const httpHtml = renderToStaticMarkup(
      <TempCloneInlineForm mode="session" projectId="proj-1" initialUrl="http://git.internal/team/repo.git" />,
    );
    expect(httpHtml).toContain('data-slot="temp-clone-plain-http-warning"');
    expect(httpHtml).toContain('border-amber/40');
    expect(httpHtml).toContain('正在使用明文非加密连接（HTTP / git://）');
    expect(httpHtml).toContain('开始临时克隆');

    const gitProtoHtml = renderToStaticMarkup(
      <TempCloneInlineForm mode="session" projectId="proj-1" initialUrl="git://git.internal/team/repo.git" />,
    );
    expect(gitProtoHtml).toContain('data-slot="temp-clone-plain-http-warning"');

    const httpsHtml = renderToStaticMarkup(
      <TempCloneInlineForm mode="session" projectId="proj-1" initialUrl="https://github.com/org/repo.git" />,
    );
    expect(httpsHtml).not.toContain('data-slot="temp-clone-plain-http-warning"');
    expect(httpsHtml).toContain('开始临时克隆');
  });

  it('TempCloneDetachConfirmModal 脏/探测失败时默认禁用强制丢弃，勾选后解锁且展示转正入口与脱敏来源', () => {
    const dirtyInspection: InspectTempCloneMountResult = {
      mountId: TEMP_CLONE_MOUNT.mountId,
      remoteUrl: TEMP_CLONE_MOUNT.remoteUrl,
      activeBranch: 'main',
      headCommitSha: 'abcdef1234',
      dirtyFileCount: 3,
      unpushedCommitCount: 2,
      stashCount: 1,
      inspectFailed: true,
      hasUnsavedChanges: true,
      diskUsageBytes: '1024',
    };

    const lockedHtml = renderToStaticMarkup(
      <TempCloneDetachConfirmModal mount={TEMP_CLONE_MOUNT} inspection={dirtyInspection} onOpenChange={vi.fn()} onRequestPromote={vi.fn()} onConfirmForceDiscard={vi.fn()} />,
    );
    expect(lockedHtml).toContain('data-slot="detach-temp-clone-inspect-failed"');
    expect(lockedHtml).toContain('3 个未提交文件');
    expect(lockedHtml).toContain('2 笔未推送提交');
    expect(lockedHtml).toContain('1 条暂存储藏');
    expect(lockedHtml).toContain('data-slot="detach-temp-clone-promote-btn"');
    expect(lockedHtml).toContain('先转正保存到项目库（推荐）');
    expect(lockedHtml).toContain('https://github.com/verdor/open-repo.git');
    expect(lockedHtml).not.toContain(LEAKY_HASH);
    const lockedBtn = lockedHtml.match(/<button[^>]*data-slot="detach-temp-clone-force-btn"[^>]*>/)?.[0] ?? '';
    expect(lockedBtn).toContain(' disabled=""');

    const unlockedHtml = renderToStaticMarkup(
      <TempCloneDetachConfirmModal mount={TEMP_CLONE_MOUNT} inspection={dirtyInspection} defaultConfirmed onOpenChange={vi.fn()} onRequestPromote={vi.fn()} onConfirmForceDiscard={vi.fn()} />,
    );
    const unlockedBtn = unlockedHtml.match(/<button[^>]*data-slot="detach-temp-clone-force-btn"[^>]*>/)?.[0] ?? '';
    expect(unlockedBtn).not.toContain(' disabled=""');
  });

  it('TempClonePromoteModal 区分桌面选目录与网页路径提示，且绝不泄露 p/<hash>', () => {
    useConnectionStore.setState({
      activeNodeId: 'local-default',
      connection: { ...useConnectionStore.getState().connection, status: 'connected', isLocalTransport: true },
    });
    setSimulatedRuntimeOverride('electron');
    const desktopHtml = renderToStaticMarkup(
      <TempClonePromoteModal mount={TEMP_CLONE_MOUNT} projectId="proj-tc-1" onOpenChange={vi.fn()} />,
    );
    expect(desktopHtml).toContain('data-slot="promote-choose-dir-btn"');
    expect(desktopHtml).toContain('https://github.com/verdor/open-repo.git');
    expect(desktopHtml).not.toContain(LEAKY_HASH);

    setSimulatedRuntimeOverride('web');
    const webHtml = renderToStaticMarkup(
      <TempClonePromoteModal mount={TEMP_CLONE_MOUNT} projectId="proj-tc-1" onOpenChange={vi.fn()} />,
    );
    expect(webHtml).toContain('data-slot="promote-web-path-hint"');
    expect(webHtml).not.toContain('data-slot="promote-choose-dir-btn"');
  });
});

describe('Wave 4A: 新工作目录发现条、Tooltip 脱敏与能力位平滑降级', () => {
  it('WorktreeDiscoveredBanner 渲染单条/多条候选的一键挂入与忽略按钮，空列表时不渲染', () => {
    expect(
      renderToStaticMarkup(<WorktreeDiscoveredBanner projectId="proj-1" candidates={[]} onAttach={vi.fn()} onDismiss={vi.fn()} />),
    ).toBe('');

    const singleHtml = renderToStaticMarkup(
      <WorktreeDiscoveredBanner projectId="proj-1" candidates={[DISCOVERED_ITEMS[0]!]} onAttach={vi.fn()} onDismiss={vi.fn()} />,
    );
    expect(singleHtml).toContain('feat/x');
    expect(singleHtml).toContain('data-slot="worktree-discovered-attach-btn"');
    expect(singleHtml).toContain('data-slot="worktree-discovered-dismiss-btn"');

    const multiHtml = renderToStaticMarkup(
      <WorktreeDiscoveredBanner projectId="proj-1" candidates={DISCOVERED_ITEMS} onAttach={vi.fn()} onDismiss={vi.fn()} />,
    );
    expect(multiHtml).toContain('发现 2 个新建的独立工作目录');

    const mountPopoverWithDiscovered = renderToStaticMarkup(
      <ProjectCommandPopoverBody
        isSessionMode supportsTempCloneWorktree projectId="proj-tc-1"
        registeredRepos={[MAIN_REPO]} mounts={[MAIN_MOUNT]} discoveredWorktrees={DISCOVERED_ITEMS}
        onAttachDiscoveredWorktree={vi.fn()} onDismissDiscoveredWorktree={vi.fn()}
        busyKey={null} expandedMountId={null} loadingWtMountId={null} worktreesByMountId={{}}
        onToggleRepo={vi.fn()} onToggleWorktree={vi.fn()} onSwitchWorktree={vi.fn()}
      />,
    );
    expect(mountPopoverWithDiscovered).toContain('data-slot="project-split-popover"');
    expect(mountPopoverWithDiscovered).toContain('data-slot="repo-discovered-count-badge"');
    expect(mountPopoverWithDiscovered).toContain('data-slot="inspector-discovered-section"');
    expect(mountPopoverWithDiscovered).toContain('data-slot="branch-switch-btn"');
    expect(mountPopoverWithDiscovered).toContain('data-slot="branch-parallel-attach-btn"');
    expect(mountPopoverWithDiscovered).toContain('data-slot="worktree-discovered-dismiss-btn"');
    expect(mountPopoverWithDiscovered).not.toContain('data-slot="worktree-discovered-banner"');
  });

  it('Capsule / PopoverBody / HoverCard / projectTreeHelpers 全链路零 p/<hash> 泄露且顶栏不渲染发现条', async () => {
    const session = makeSession([TEMP_CLONE_MOUNT]);
    const badge = formatSessionMountBadge(session, {});
    expect(badge?.title).toBe('https://github.com/verdor/open-repo.git');
    expect(badge?.title).not.toContain(LEAKY_HASH);

    const popoverHtml = renderToStaticMarkup(
      <ProjectCommandPopoverBody
        isSessionMode supportsTempCloneWorktree projectId="proj-tc-1"
        registeredRepos={[MAIN_REPO]} mounts={[TEMP_CLONE_MOUNT]}
        busyKey={null} expandedMountId={null} loadingWtMountId={null} worktreesByMountId={{}}
        onToggleRepo={vi.fn()} onToggleWorktree={vi.fn()} onSwitchWorktree={vi.fn()}
        onPromoteTempClone={vi.fn()} onRemoveTempClone={vi.fn()}
      />,
    );
    expect(popoverHtml).toContain('data-slot="temp-clone-badge"');
    expect(popoverHtml).toContain('data-slot="temp-clone-promote-btn"');
    expect(popoverHtml).toContain('data-slot="temp-clone-entry-btn"');
    expect(popoverHtml).not.toContain('data-slot="project-branch-pill"');
    expect(popoverHtml).not.toContain(LEAKY_HASH);

    const branchHtml = renderToStaticMarkup(
      <ProjectBranchPopoverCard
        mount={MAIN_MOUNT} worktrees={[{ path: MAIN_MOUNT.originRootPath, branch: 'main' }]}
        loading={false} busy={false} showAutoAttachSwitch autoAttachNewWorktrees
        onSwitchWorktree={vi.fn()} onToggleAutoAttachNewWorktrees={vi.fn()}
      />,
    );
    expect(branchHtml).toContain('data-slot="worktree-auto-attach-switch"');
    expect(branchHtml).toContain('aria-checked="true"');

    const router = createVerdorRouter(undefined, { history: createMemoryHistory({ initialEntries: ['/connect'] }) });
    await router.load();
    useProjectStore.setState({ discoveredWorktreesByProjectId: { [session.projectId]: DISCOVERED_ITEMS } });
    useSessionStore.setState({ activeSessionId: session.sessionId, view: { ...useSessionStore.getState().view, session } });
    const capsuleHtml = renderToStaticMarkup(
      <RouterContextProvider router={router}><ProjectMountCapsule mode="session" /></RouterContextProvider>,
    );
    expect(capsuleHtml).toContain('data-slot="capsule-temp-clone-badge"');
    expect(capsuleHtml).toContain('https://github.com/verdor/open-repo.git');
    expect(capsuleHtml).not.toContain('data-slot="worktree-discovered-banner"');
    expect(capsuleHtml).not.toContain(LEAKY_HASH);

    const hoverHtml = renderToStaticMarkup(
      <SessionDetailHoverCard
        session={session} displayTitle={session.title} indicator="idle"
        hover={{ anchor: {} as HTMLElement, hold: vi.fn(), leave: vi.fn(), reset: vi.fn() }}
      />,
    );
    expect(hoverHtml).toContain('data-slot="session-detail-temp-clone-badge"');
    expect(hoverHtml).toContain('https://github.com/verdor/open-repo.git');
    expect(hoverHtml).not.toContain(LEAKY_HASH);
  });

  it('首页欢迎卡不展示临时克隆入口且仅在已开对话顶栏添加项目面板提供，能力位缺失时隐藏草稿直挂', () => {
    useProjectStore.setState({
      registeredRepos: [MAIN_REPO],
      draftRepoIds: ['repo-core'],
      draftMountSpecs: [{ draftId: 'draft:repo-core:branch:feat/new', repoId: 'repo-core', createBranch: 'feat/new' }],
    });
    const legacyPopoverHtml = renderToStaticMarkup(
      <ProjectCommandPopoverBody
        isSessionMode={false} supportsTempCloneWorktree={false}
        registeredRepos={[MAIN_REPO]} mounts={[]} draftRepoIds={['repo-core']}
        busyKey={null} expandedMountId={null} loadingWtMountId={null} worktreesByMountId={{}}
        onToggleRepo={vi.fn()} onToggleWorktree={vi.fn()} onSwitchWorktree={vi.fn()}
      />,
    );
    expect(legacyPopoverHtml).not.toContain('data-slot="temp-clone-entry-btn"');
    expect(legacyPopoverHtml).not.toContain('data-slot="project-branch-pill"');
    const legacyWelcomeHtml = renderToStaticMarkup(<WelcomeProjectCard />);
    expect(legacyWelcomeHtml).not.toContain('data-slot="welcome-temp-clone-trigger"');
    expect(legacyWelcomeHtml).not.toContain('data-slot="welcome-repo-branch-trigger"');

    const capableDraftPopoverHtml = renderToStaticMarkup(
      <ProjectCommandPopoverBody
        isSessionMode={false} supportsTempCloneWorktree registeredRepos={[MAIN_REPO]} mounts={[]} draftRepoIds={['repo-core']}
        busyKey={null} expandedMountId={null} loadingWtMountId={null} worktreesByMountId={{}}
        onToggleRepo={vi.fn()} onToggleWorktree={vi.fn()} onSwitchWorktree={vi.fn()}
      />,
    );
    expect(capableDraftPopoverHtml).not.toContain('data-slot="temp-clone-entry-btn"');
    expect(capableDraftPopoverHtml).toContain('data-slot="project-branch-pill"');

    const capableSessionPopoverHtml = renderToStaticMarkup(
      <ProjectCommandPopoverBody
        isSessionMode supportsTempCloneWorktree projectId="proj-live-1" registeredRepos={[MAIN_REPO]} mounts={[]}
        busyKey={null} expandedMountId={null} loadingWtMountId={null} worktreesByMountId={{}}
        onToggleRepo={vi.fn()} onToggleWorktree={vi.fn()} onSwitchWorktree={vi.fn()}
      />,
    );
    expect(capableSessionPopoverHtml).toContain('data-slot="temp-clone-entry-btn"');

    useConnectionStore.setState({
      activeNodeId: 'local-default', focusedNodeId: 'local-default',
      connection: { ...useConnectionStore.getState().connection, status: 'connected', handshake: { daemonId: 'local-default', daemonVersion: '1.0.0', capabilities: [CAPABILITY_TEMP_CLONE_WORKTREE_V1] } as never },
    });
    const capableWelcomeHtml = renderToStaticMarkup(<WelcomeProjectCard />);
    expect(capableWelcomeHtml).not.toContain('data-slot="welcome-temp-clone-trigger"');
    expect(capableWelcomeHtml).toContain('data-slot="welcome-repo-branch-trigger"');
    expect(capableWelcomeHtml).toContain('data-slot="welcome-repo-branch-badge"');
    expect(capableWelcomeHtml).toContain('feat/new');
  });
});
