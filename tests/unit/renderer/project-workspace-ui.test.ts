import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node 环境下无 DOM 订阅触发重渲染，代理 zustand.create 令 SSR 期间直接读取最新 store.getState()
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
  return {
    ...actual,
    create: createLive,
  };
});

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
    open ? React.createElement('div', { 'data-slot': 'mock-dialog' }, children) : null,
  DialogContent: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
  DialogHeader: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
  DialogTitle: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('h2', null, children),
  DialogDescription: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('p', null, children),
  DialogFooter: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
}));

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  GetConfigSummaryResponse__Output,
  PendingApproval__Output,
  ProjectMount__Output,
  RegisteredRepo__Output,
} from '@shared/types/index';
import { TitleBar } from '@/app/layout/TitleBar';
import { WelcomeStage } from '@/app/layout/WelcomeStage';
import { createVerdorRouter, validateSettingsSearch } from '@/app/routes';
import { ApprovalItem } from '@/features/approval/ApprovalItem';
import { parseProjectMountApproval } from '@/features/approval/approvalPreview';
import {
  ProjectBranchPopoverCard,
  ProjectCommandPopoverBody,
  ProjectMountCapsule,
  formatShortDisplayPath,
  isActiveTurnWriteLockError,
} from '@/features/project-library';
import { AddProjectDialog } from '@/features/projects/ProjectLibraryModals';
import { ProjectsLibraryView } from '@/features/projects/ProjectsLibraryView';
import {
  MountRepoSwitcher,
  UnmountedWorkspaceEmptyState,
} from '@/features/right-side/MountRepoSwitcher';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  isVirtualProjectProjectionRoot,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

const sampleRepos: RegisteredRepo__Output[] = [
  {
    revision: '1',
    repoId: 'repo-daemon',
    displayName: 'VerdorDaemon',
    originRootPath: '/Users/demo/Projects/VerdorDaemon',
    description: 'Go 守护内核与虚拟项目引擎',
    tags: ['go', 'kernel'],
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
  },
  {
    revision: '1',
    repoId: 'repo-desktop',
    displayName: 'VerdorDesktop',
    originRootPath: '/Users/demo/Projects/VerdorDesktop',
    description: 'Electron + Web 桌面客户端',
    tags: ['react', 'electron'],
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
  },
];

const sampleMounts: ProjectMount__Output[] = [
  {
    mountId: 'm-1',
    repoId: 'repo-daemon',
    mountAlias: 'VerdorDaemon',
    originRootPath: '/Users/demo/Projects/VerdorDaemon',
    activeTargetPath: '/Users/demo/Projects/VerdorDaemon-wt-feat',
    activeWorktreeBranch: 'feat/virtual-ws',
    status: 'active',
    isWorktree: true,
    sortOrder: 0,
    mountKind: 'repo_link',
    remoteUrl: '',
    cloneRef: '',
    cloneDepth: 0,
    parentMountId: '',
    autoAttachNewWorktrees: false,
  },
  {
    mountId: 'm-2',
    repoId: 'repo-desktop',
    mountAlias: 'VerdorDesktop',
    originRootPath: '/Users/demo/Projects/VerdorDesktop',
    activeTargetPath: '/Users/demo/Projects/VerdorDesktop',
    activeWorktreeBranch: 'main',
    status: 'active',
    isWorktree: false,
    sortOrder: 1,
    mountKind: 'repo_link',
    remoteUrl: '',
    cloneRef: '',
    cloneDepth: 0,
    parentMountId: '',
    autoAttachNewWorktrees: false,
  },
];

afterEach(() => {
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.getState().setConfigSummary(null);
  useConnectionStore.setState({ activeNodeId: 'local-default' });
});

describe('Virtual Project Workspace UI components & route guards', () => {
  it('validateSettingsSearch 放行 projects / harnesses / models / diagnostics 并过滤非法值', () => {
    expect(validateSettingsSearch({ section: 'projects' })).toEqual({ section: 'projects' });
    expect(validateSettingsSearch({ section: 'harnesses' })).toEqual({ section: 'harnesses' });
    expect(validateSettingsSearch({ section: 'models' })).toEqual({ section: 'models' });
    expect(validateSettingsSearch({ section: 'diagnostics' })).toEqual({ section: 'diagnostics' });
    expect(validateSettingsSearch({ section: 'unknown' })).toEqual({});
  });

  it('自动描述仅在当前节点明确授权且模型可用时默认勾选，并告知发送材料和费用', () => {
    setSimulatedRuntimeOverride('web');
    useConnectionStore.setState({ activeNodeId: 'web-node' });
    const render = () =>
      renderToStaticMarkup(
        React.createElement(AddProjectDialog, {
          open: true,
          onOpenChange: () => {},
          existingTags: [],
          workspaces: [],
        }),
      );
    const configure = (enabled: boolean, features: Record<string, boolean>, modelId = 'pro') => {
      useConnectionStore.getState().setConfigSummary({
        providers: [{ providerId: 'p', displayName: '测试服务', authConfigured: true, models: [{ id: 'pro' }] }],
        bambooCapabilities: { enabled, providerId: 'p', modelId, features },
      } as GetConfigSummaryResponse__Output);
    };
    configure(true, {});
    expect(render()).not.toContain('自动生成描述');
    configure(false, { project_description: true });
    expect(render()).not.toContain('自动生成描述');
    configure(true, { project_description: true }, 'removed');
    expect(render()).not.toContain('自动生成描述');
    configure(true, { project_description: true });
    const html = render();
    expect(html).toContain('自动生成描述');
    expect(html).toMatch(/type="checkbox"[^>]*checked/);
    expect(html).toContain('项目名称、标签和 README 开头发送给 测试服务 · pro，可能产生费用');
    useConnectionStore.setState({ activeNodeId: 'another-node' });
    expect(render()).not.toContain('自动生成描述');
  });

  it('AddProjectDialog 与 ProjectsLibraryView 在纯静态 Web 诚实隐藏原生选目录并渲染已登记清单与旧 Daemon 降级态', () => {
    useConnectionStore.setState({ activeNodeId: 'web-node' });
    useProjectStore.setState({ registeredRepos: sampleRepos });
    setSimulatedRuntimeOverride('web');

    const webDialogHtml = renderToStaticMarkup(
      React.createElement(AddProjectDialog, {
        open: true,
        onOpenChange: () => {},
        existingTags: ['go'],
        workspaces: [],
      }),
    );
    expect(webDialogHtml).toContain('网页端请直接输入目标设备上的文件夹绝对路径');
    expect(webDialogHtml).not.toContain('选择目录');

    // Electron 运行态显示原生「选择目录」按钮
    setSimulatedRuntimeOverride('electron');
    const electronDialogHtml = renderToStaticMarkup(
      React.createElement(AddProjectDialog, {
        open: true,
        onOpenChange: () => {},
        existingTags: ['go'],
        workspaces: [],
      }),
    );
    expect(electronDialogHtml).toContain('选择目录');

    const libraryProps = {
      repos: sampleRepos,
      loading: false,
      unsupported: false,
      sidebarOpen: true,
      isElectron: true,
      hasMacTrafficLights: false,
      isNarrowViewport: false,
      onExpandSidebar: () => {},
      onRefresh: () => {},
      onOpenAddProject: () => {},
      onOpenDetail: () => {},
      onRequestRemove: () => {},
    };
    const listHtml = renderToStaticMarkup(React.createElement(ProjectsLibraryView, libraryProps));
    expect(listHtml).toContain('VerdorDaemon');
    expect(listHtml).toContain('/Users/demo/Projects/VerdorDaemon');

    // 旧版 Daemon 降级提示
    const legacyHtml = renderToStaticMarkup(
      React.createElement(ProjectsLibraryView, { ...libraryProps, unsupported: true }),
    );
    expect(legacyHtml).toContain('project-library-unsupported');
    expect(legacyHtml).toContain('当前连接的服务版本暂不支持项目库管理');
  });

  it('ApprovalItem 语义化渲染 request_project_mount 审批卡，展示原始路径且绝不泄露 p/<hash> 与禁止始终允许', () => {
    useProjectStore.setState({ registeredRepos: sampleRepos });

    const attachApproval: PendingApproval__Output = {
      approvalId: 'appr-1',
      sessionId: 'sess-1',
      turnId: 'turn-1',
      toolCallId: 'tc-1',
      toolName: 'request_project_mount',
      reason: '需要查看桌面端 proto 定义',
      inputJson: JSON.stringify({
        action: 'attach',
        repo_id: 'repo-desktop',
        projection_hint: '/Users/demo/.verdor/daemon/p/a1b2c3d4e5f60708/VerdorDesktop',
        reason: '联动检查 VerdorDesktop 契约文件',
      }),
      supportsRewrite: false,
      createdUnixMs: '1000',
      originSessionId: '',
      syncProjectIds: [],
      expandsParentScope: false,
      interactionKind: '',
      options: [],
      placeholder: '',
      prefill: '',
      subagentId: '',
      subagentTitle: '',
      elicitationId: '',
      elicitationUrl: '',
      originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      originModelId: '',
      originTitle: '',
      decisionContext: '',
      toolMeta: null,
    };

    const meta = parseProjectMountApproval(attachApproval, sampleRepos, sampleMounts);
    expect(meta?.actionTitle).toBe('AI 申请挂载项目');
    expect(meta?.repoDisplayName).toBe('VerdorDesktop');
    expect(meta?.originRootPath).toBe('/Users/demo/Projects/VerdorDesktop');
    expect(meta?.sanitizedPrettyInput).not.toContain('/p/a1b2c3d4e5f60708');

    const html = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval: attachApproval,
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: true,
        onDecide: vi.fn(async () => {}),
      }),
    );
    expect(html).toContain('AI 申请挂载项目');
    expect(html).toContain('VerdorDesktop');
    expect(html).toContain('/Users/demo/Projects/VerdorDesktop');
    expect(html).toContain('联动检查 VerdorDesktop 契约文件');
    expect(html).not.toContain('a1b2c3d4e5f60708');
    // 强制 requiresApproval = true，禁止出现「本会话始终允许」
    expect(html).not.toContain('本会话始终允许');

    // 0065：顶沿审批由外层统一着色，正文和挂载路径不再单独铺底或描边。
    const rimHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval: attachApproval,
        variant: 'rim',
        showConnector: false,
        isPrimaryShortcutTarget: true,
        onDecide: vi.fn(async () => {}),
      }),
    );
    for (const slot of ['approval-panel', 'approval-origin-path']) {
      const classes = rimHtml.match(new RegExp(`data-slot="${slot}" class="([^"]+)"`))?.[1];
      expect(classes).toBeTruthy();
      expect(classes).not.toMatch(/\b(bg-|border\b)/);
    }
    expect(rimHtml).toContain('允许挂载变更');
    expect(rimHtml).toContain('拒绝');

    // 验证 switch_worktree 与 detach 语义标题
    const switchMeta = parseProjectMountApproval(
      {
        ...attachApproval,
        approvalId: 'appr-2',
        inputJson: JSON.stringify({
          action: 'switch_worktree',
          mount_id: 'm-1',
          create_branch: 'feat/new-branch',
          reason: '切入隔离分支修改',
        }),
      },
      sampleRepos,
      sampleMounts,
    );
    expect(switchMeta?.actionTitle).toBe('AI 申请切换独立工作目录');
    expect(switchMeta?.worktreeDetail).toContain('feat/new-branch');

    const detachMeta = parseProjectMountApproval(
      {
        ...attachApproval,
        approvalId: 'appr-3',
        inputJson: JSON.stringify({
          action: 'detach',
          mount_id: 'm-2',
          reason: '任务已完成，移出挂载',
        }),
      },
      sampleRepos,
      sampleMounts,
    );
    expect(detachMeta?.actionTitle).toBe('AI 申请移出挂载');
    expect(detachMeta?.originRootPath).toBe('/Users/demo/Projects/VerdorDesktop');
  });

  it('MountRepoSwitcher 在 >=2 挂载时渲染切换器，<2 挂载时自动隐藏，0 挂载态展示空态引导', () => {
    // 单仓隐藏切换器
    const singleHtml = renderToStaticMarkup(
      React.createElement(MountRepoSwitcher, {
        mounts: [sampleMounts[0]],
        activeMountId: 'm-1',
        onSelectMount: vi.fn(),
      }),
    );
    expect(singleHtml).toBe('');

    // 多仓渲染切换器与分支徽标
    const multiHtml = renderToStaticMarkup(
      React.createElement(MountRepoSwitcher, {
        mounts: sampleMounts,
        activeMountId: 'm-1',
        onSelectMount: vi.fn(),
      }),
    );
    expect(multiHtml).toContain('mount-repo-switcher');
    expect(multiHtml).toContain('VerdorDaemon');
    expect(multiHtml).toContain('feat/virtual-ws');
    expect(multiHtml).toContain('VerdorDesktop');

    // 0 挂载空态引导
    const emptyHtml = renderToStaticMarkup(
      React.createElement(UnmountedWorkspaceEmptyState, {
        moduleLabel: 'Git 变更与 Worktree',
      }),
    );
    expect(emptyHtml).toContain('当前对话尚未关联项目');
    expect(emptyHtml).toContain('关联项目');
    expect(emptyHtml).toContain('前往项目库');

    // 活跃 Turn 写锁冲突判定
    expect(isActiveTurnWriteLockError(new Error('[gRPC FAILED_PRECONDITION] active turn writing'))).toBe(true);
    expect(isActiveTurnWriteLockError(new Error('network error'))).toBe(false);
  });

  it('ProjectMountCapsule 正确渲染 0 挂载、多挂载分支计数与 missing 悬空告警态', async () => {
    const router = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/connect'] }),
    });
    await router.load();
    const renderCapsule = (mode: 'session' | 'draft') =>
      renderToStaticMarkup(
        React.createElement(RouterContextProvider, {
          router,
          children: React.createElement(ProjectMountCapsule, { mode }),
        }),
      );

    // 1. 草稿未关联态显示「添加项目」
    useProjectStore.setState({ registeredRepos: sampleRepos, draftRepoIds: [] });
    const emptyDraftHtml = renderCapsule('draft');
    expect(emptyDraftHtml).toContain('data-slot="project-mount-trigger"');
    expect(emptyDraftHtml).toContain('添加项目');
    expect(emptyDraftHtml).toContain('project-mount-capsule');

    // 2. 会话多挂载态展示主仓、Worktree 分支与 +1 后缀
    const baseView = useSessionStore.getState().view;
    useSessionStore.setState({
      activeSessionId: 's-multi',
      view: {
        ...baseView,
        session: {
          sessionId: 's-multi',
          title: '跨仓协作',
          workspaceRoot: '/Users/demo/Projects/VerdorDaemon',
          effectiveCwd: '/Users/demo/.verdor/daemon/p/a1b2c3d4e5f60708',
          worktreePath: '',
          worktreeBranch: '',
          harnessKind: 'HARNESS_KIND_BAMBOO',
          harnessCapabilities: null,
          externalSessionId: '',
          instructionMeta: null,
          latestSeq: '1',
          activeTurnId: '',
          turnStatus: 'TURN_STATUS_COMPLETED',
          createdUnixMs: '1000',
          updatedUnixMs: '1000',
          modelProvider: '',
          modelId: '',
          undoCount: 0,
          redoCount: 0,
          projectId: 'proj-multi',
          projectHash: 'a1b2c3d4e5f60708',
          mountedRepos: sampleMounts,
          parentSessionId: '',
          subsessionDepth: 0,
          subsessionState: '',
          spawnPurpose: '',
          configOptions: [],
          tags: [],
          lastReadSeq: '0',
          pendingContextDeltaCount: 0,
          pinned: false,
          archivedUnixMs: '0',
          hasArchiveSnapshot: false,
          archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
          forkedFromSessionId: '',
          providerId: 'bamboo',
          controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
          spawnedBySessionId: '',
          controlUpdatedUnixMs: '0',
          activeSegmentId: '0',
          segmentCount: 0,
          pendingContinuationId: '',
          continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
          accountId: 'default',
          accountLabel: '',
          workspaceId: '',
          waitingForDecision: false,
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
          editDiff: null,
        },
      },
    });
    const multiHtml = renderCapsule('session');
    expect(multiHtml).toContain('VerdorDaemon');
    expect(multiHtml).toContain('feat/virtual-ws');
    expect(multiHtml).toContain('+1');

    // 3. 悬空挂载态呈现琥珀告警样式
    useProjectStore.setState({
      projectsById: {
        'proj-multi': {
          projectId: 'proj-multi',
          projectHash: 'a1b2c3d4e5f60708',
          displayName: '多仓',
          layoutMode: 'multi',
          projectionDir: '/Users/demo/.verdor/daemon/p/a1b2c3d4e5f60708',
          archivedUnixMs: '0',
          mounts: [{ ...sampleMounts[0], status: 'missing' }],
          createdUnixMs: '1000',
          updatedUnixMs: '1000',
        },
      },
    });
    const missingHtml = renderCapsule('session');
    expect(missingHtml).toContain('text-amber');
  });

  it('拦截虚拟项目根路径 p/<hash>，0 挂载纯对话绝不向 Daemon 发送无效 Workspace RPC', async () => {
    const virtualRoot = '/Users/demo/.verdor/daemon/p/310178367b5f5653';
    expect(isVirtualProjectProjectionRoot(virtualRoot)).toBe(true);
    expect(isVirtualProjectProjectionRoot(`${virtualRoot}/`)).toBe(true);
    expect(isVirtualProjectProjectionRoot(`${virtualRoot}/VerdorDesktop`)).toBe(false);
    expect(sanitizeWorkspaceRpcRoot(virtualRoot)).toBe('');
    expect(sanitizeWorkspaceRpcRoot('/Users/demo/Projects/VerdorDesktop')).toBe(
      '/Users/demo/Projects/VerdorDesktop',
    );

    const listDirectory = vi.fn();
    const completeMention = vi.fn();
    const getGitStatus = vi.fn();
    const listWorktrees = vi.fn();
    const watchWorkspaceDirs = vi.fn();
    setVerdorClientForTests({
      listDirectory,
      completeMention,
      getGitStatus,
      listWorktrees,
      watchWorkspaceDirs,
    } as unknown as VerdorClient);

    const ws = useWorkspaceStore.getState();
    ws.setWorkspaceRoot(virtualRoot);
    expect(useWorkspaceStore.getState().workspaceRoot).toBe('');

    await expect(ws.loadDirectory(virtualRoot, '')).resolves.toEqual([]);
    await expect(ws.completeMention(virtualRoot, '', 8)).resolves.toEqual([]);
    await ws.loadWorkspaceGit(virtualRoot);
    ws.setExpandedDirs(virtualRoot, []);

    expect(listDirectory).not.toHaveBeenCalled();
    expect(completeMention).not.toHaveBeenCalled();
    expect(getGitStatus).not.toHaveBeenCalled();
    expect(listWorktrees).not.toHaveBeenCalled();
    expect(watchWorkspaceDirs).not.toHaveBeenCalled();
  });

  it('欢迎态允许展开 TitleBar 右侧栏/文件系统入口并隐藏 WelcomeStage 置灰 Git 死胡同，进入对话后展示会话看板（design/0102）', async () => {
    const prevConn = useConnectionStore.getState().connection;
    useConnectionStore.setState({
      activeNodeId: 'local-default',
      connection: { ...prevConn, status: 'connected' },
    });
    const welcomeRouter = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/local-default'] }),
    });
    await welcomeRouter.load();

    const welcomeTitleHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router: welcomeRouter,
        children: React.createElement(TitleBar),
      }),
    );
    expect(welcomeTitleHtml).not.toContain('title="开启对话后可用"');
    expect(welcomeTitleHtml).not.toContain('aria-disabled="true"');

    const welcomeStageHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router: welcomeRouter,
        children: React.createElement(WelcomeStage),
      }),
    );
    expect(welcomeStageHtml).toContain('data-slot="welcome-suggestions"');
    expect(welcomeStageHtml).toContain('data-slot="welcome-suggestion-connect-remote"');
    expect(welcomeStageHtml).not.toContain('data-open-diff="true"');
    expect(welcomeStageHtml).not.toContain('开启对话并挂载项目后可用');

    const sessionRouter = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/local-default/sessions/sess-1'] }),
    });
    await sessionRouter.load();

    const sessionTitleHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router: sessionRouter,
        children: React.createElement(TitleBar, {
          board: { expanded: true, controls: 'floating-board', onToggle: () => {} },
        }),
      }),
    );
    expect(sessionTitleHtml).toContain('aria-label="隐藏看板"');
    expect(sessionTitleHtml).toMatch(/data-slot="toggle-board"[^>]*><svg.*?<\/svg><\/button>/);
    expect(sessionTitleHtml).toContain('title="打开文件"');
    expect(sessionTitleHtml).not.toContain('title="开启对话后可用"');
  });

  it('ProjectCommandPopoverBody 与二级分支卡片 ProjectBranchPopoverCard 渲染双分组、短路径、分支微丸与独立分支列表', () => {
    expect(formatShortDisplayPath('/Users/demo/Projects/VerdorDaemon')).toBe(
      '~/Projects/VerdorDaemon',
    );
    expect(
      formatShortDisplayPath('/Users/demo/ProgramProjects/Cooperate/VerdorAI/VerdorDesktop'),
    ).toBe('~/…/VerdorAI/VerdorDesktop');

    const bodyHtml = renderToStaticMarkup(
      React.createElement(ProjectCommandPopoverBody, {
        isSessionMode: true,
        registeredRepos: sampleRepos,
        mounts: [sampleMounts[0]!],
        busyKey: null,
        expandedMountId: 'm-1',
        loadingWtMountId: null,
        worktreesByMountId: {
          'm-1': [
            { path: '/Users/demo/Projects/VerdorDaemon-wt-feat', branch: 'feat/virtual-ws' },
            { path: '/Users/demo/Projects/VerdorDaemon', branch: 'main' },
          ],
        },
        onToggleRepo: () => {},
        onClearAll: () => {},
        onToggleWorktree: () => {},
        onSwitchWorktree: () => {},
        allowCreateBranch: true,
        onOpenProjectSettings: () => {},
      }),
    );

    expect(bodyHtml).toContain('搜索项目名称、路径或分支…');
    expect(bodyHtml).toContain('已关联');
    expect(bodyHtml).toContain('项目库');
    expect(bodyHtml).toContain('取消全部关联');
    expect(bodyHtml).toContain('~/Projects/VerdorDaemon-wt-feat');
    expect(bodyHtml).toContain('data-slot="project-branch-pill"');
    expect(bodyHtml).not.toContain('data-slot="project-branch-drawer"');
    expect(bodyHtml).toContain('添加本地文件夹…');
    expect(bodyHtml).toContain('管理项目库');

    const branchCardHtml = renderToStaticMarkup(
      React.createElement(ProjectBranchPopoverCard, {
        mount: sampleMounts[0]!,
        worktrees: [
          { path: '/Users/demo/Projects/VerdorDaemon-wt-feat', branch: 'feat/virtual-ws' },
          { path: '/Users/demo/Projects/VerdorDaemon', branch: 'main' },
          { path: '/Users/demo/Projects/VerdorDaemon-wt-fix', branch: 'fix/auth' },
          { path: '/Users/demo/Projects/VerdorDaemon-wt-docs', branch: 'docs/ui' },
        ],
        loading: false,
        busy: false,
        allowCreateBranch: true,
        onSwitchWorktree: () => {},
        onClose: () => {},
      }),
    );

    expect(branchCardHtml).toContain('data-slot="project-branch-card"');
    expect(branchCardHtml).not.toContain('--popover-rail');
    expect(branchCardHtml).not.toContain('--popover-footer');
    expect(branchCardHtml).toContain('筛选 VerdorDaemon 分支…');
    expect(branchCardHtml).toContain('feat/virtual-ws');
    expect(branchCardHtml).toContain('data-current="true"');
    expect(branchCardHtml).toContain('主目录');
    expect(branchCardHtml).toContain('切回主目录');
    expect(branchCardHtml).toContain('新建分支名，如 feat/ui');
  });
});
