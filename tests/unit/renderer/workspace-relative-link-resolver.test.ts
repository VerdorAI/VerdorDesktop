import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
import type {
  ProjectMount__Output,
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { buildMarkdownComponents, getMarkdownProfileConfig } from '@/components/markdown';
import { SmartThreadLink } from '@/features/link-preview';
import { defaultSessionFileSnippetSource } from '@/features/link-preview/fileSnippetCache';
import * as runtimeModule from '@/platform/runtime';
import { resolveSnippetReadTarget } from '@/features/link-preview/fileSnippetCache';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { EXTERNAL_WORKSPACE_ROOT, useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';
import {
  formatOutsideWorkspaceMessage,
  resolveWorkspaceOrExternalTarget,
  resolveWorkspacePathTarget,
  tryNormalizeWorkspaceRelativePath,
} from '@/stores/workspace/pathResolver';

function makeMount(overrides: Partial<ProjectMount__Output>): ProjectMount__Output {
  return {
    mountId: 'm-1',
    repoId: 'r-1',
    mountAlias: 'VerdorDocument',
    originRootPath: '/Users/dev/VerdorAI/VerdorDocument',
    activeTargetPath: '/Users/dev/VerdorAI/VerdorDocument',
    activeWorktreeBranch: 'main',
    isWorktree: false,
    status: 'active',
    sortOrder: 0,
    mountKind: 'repo_link',
    remoteUrl: '',
    cloneRef: '',
    cloneDepth: 0,
    parentMountId: '',
    autoAttachNewWorktrees: false,
    ...overrides,
  };
}

function makeVirtualSession(
  mounts: ProjectMount__Output[],
  overrides: Partial<SessionSummary__Output> = {},
): SessionSummary__Output {
  return {
    sessionId: 'sess-vp-1',
    title: '虚拟项目测试会话',
    workspaceRoot: '/Users/dev/.verdor/daemon/p/310178367b5f5653',
    effectiveCwd: '/Users/dev/.verdor/daemon/p/310178367b5f5653',
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '1',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: '0',
    updatedUnixMs: '0',
    modelProvider: '',
    modelId: '',
    undoCount: 0,
    redoCount: 0,
    projectId: 'proj-1',
    projectHash: '310178367b5f5653',
    mountedRepos: mounts,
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
    providerId: '',
    controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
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
    ...overrides,
  };
}

afterEach(() => {
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('BUG 0008 · 工作区相对连接、跨挂载路径解析与虚拟文件夹安全边界', () => {
  const mountDoc = makeMount({
    mountId: 'mount-doc',
    repoId: 'repo-doc',
    mountAlias: 'VerdorDocument',
    originRootPath: '/Users/dev/VerdorAI/VerdorDocument',
    activeTargetPath: '/Users/dev/VerdorAI/VerdorDocument',
  });
  const mountDaemon = makeMount({
    mountId: 'mount-daemon',
    repoId: 'repo-daemon',
    mountAlias: 'VerdorDaemon',
    originRootPath: '/Users/dev/VerdorAI/VerdorDaemon',
    activeTargetPath: '/Users/dev/VerdorAI/worktrees/verdor-daemon-wt',
    activeWorktreeBranch: 'feat/fix',
  });
  const unmountedRegisteredRepo: RegisteredRepo__Output = {
    revision: '1',
    repoId: 'repo-sdk',
    displayName: 'base-core-sdk',
    originRootPath: '/Users/xiaolfeng/project-worktree',
    description: 'Core SDK',
    tags: ['sdk'],
    createdUnixMs: '0',
    updatedUnixMs: '0',
  };

  it('#0079 · 显式别名与嵌套物理根的目标不随当前聚焦仓库或挂载顺序改变', () => {
    const nested = { ...mountDaemon, activeTargetPath: `${mountDoc.activeTargetPath}/sub` };
    for (const mounts of [[mountDoc, nested], [nested, mountDoc]]) {
      for (const activeMount of mounts) {
        for (const rawPath of ['VerdorDaemon/README.md', `${nested.activeTargetPath}/README.md`]) {
          expect(resolveWorkspacePathTarget({
            rawPath, mounts, activeMount, workspaceRoot: activeMount.activeTargetPath,
          })).toMatchObject({
            kind: 'resolved', relativePath: 'README.md', mountId: nested.mountId,
            workspaceRoot: nested.activeTargetPath, switchedMount: activeMount !== nested,
          });
        }
      }
    }
  });

  it('0055 · 当前别名与跨挂载别名统一解析到实际工作树，保留文档内同名子目录', () => {
    const mounts = [mountDoc, mountDaemon];
    for (const activeMount of mounts) {
      for (const target of mounts) {
        expect(resolveWorkspacePathTarget({
          rawPath: `${target.mountAlias}/bugs/README.md`,
          workspaceRoot: activeMount.activeTargetPath,
          activeMount,
          mounts,
        })).toMatchObject({
          kind: 'resolved', workspaceRoot: target.activeTargetPath, relativePath: 'bugs/README.md',
          mountId: target.mountId, switchedMount: target !== activeMount,
        });
      }
    }
    expect(resolveWorkspacePathTarget({
      rawPath: 'VerdorDaemon/a.md', workspaceRoot: mountDoc.activeTargetPath,
      mounts: [mountDoc, { ...mountDaemon, status: 'detached' }], activeMount: mountDoc,
    })).toMatchObject({ kind: 'outside_workspace' });
    expect(resolveWorkspacePathTarget({
      rawPath: 'VerdorDocument/a.md', workspaceRoot: mountDoc.activeTargetPath,
      baseDir: 'docs', activeMount: mountDoc, mounts,
    })).toMatchObject({ relativePath: 'docs/VerdorDocument/a.md', switchedMount: false });
  });

  it('在单仓与当前挂载内基于 baseDir 精确归一化 ./ 与 ../ 相对链接', () => {
    expect(
      tryNormalizeWorkspaceRelativePath(
        '/Users/dev/VerdorAI/VerdorDocument',
        './0008-product.md',
        'bugs',
      ),
    ).toBe('bugs/0008-product.md');

    expect(
      tryNormalizeWorkspaceRelativePath(
        '/Users/dev/VerdorAI/VerdorDocument',
        '../engineering/spec/0007.md',
        'bugs',
      ),
    ).toBe('engineering/spec/0007.md');

    expect(
      tryNormalizeWorkspaceRelativePath(
        '/Users/dev/VerdorAI/VerdorDocument',
        '/Users/xiaolfeng/project-worktree',
        'bugs',
      ),
    ).toBeNull();

    expect(
      tryNormalizeWorkspaceRelativePath(
        '/Users/dev/VerdorAI/VerdorDocument',
        '../../etc/passwd',
        'bugs',
      ),
    ).toBeNull();
  });

  it('在虚拟文件夹系统下支持别名跨挂载、同级物理目录跨挂载、投影路径与 Worktree 绝对路径解析', () => {
    const projectionDirs = ['/Users/dev/.verdor/daemon/p/310178367b5f5653'];
    const mounts = [mountDoc, mountDaemon];

    // 1. 从 VerdorDocument/bugs/0008.md 通过 ../../VerdorDaemon/AGENTS.md 跨挂载到 VerdorDaemon（经虚拟别名）
    const byAlias = resolveWorkspacePathTarget({
      rawPath: '../../VerdorDaemon/AGENTS.md',
      workspaceRoot: mountDoc.activeTargetPath,
      baseDir: 'bugs',
      mounts,
      activeMount: mountDoc,
      projectionDirs,
    });
    expect(byAlias).toEqual({
      kind: 'resolved',
      workspaceRoot: mountDaemon.activeTargetPath,
      relativePath: 'AGENTS.md',
      mountId: 'mount-daemon',
      mountAlias: 'VerdorDaemon',
      switchedMount: true,
    });

    // 2. 虚拟投影绝对路径 p/<hash>/<alias>/...
    const byProjection = resolveWorkspacePathTarget({
      rawPath: '/Users/dev/.verdor/daemon/p/310178367b5f5653/VerdorDaemon/internal/workspace/fs.go',
      workspaceRoot: mountDoc.activeTargetPath,
      mounts,
      activeMount: mountDoc,
      projectionDirs,
    });
    expect(byProjection).toEqual({
      kind: 'resolved',
      workspaceRoot: mountDaemon.activeTargetPath,
      relativePath: 'internal/workspace/fs.go',
      mountId: 'mount-daemon',
      mountAlias: 'VerdorDaemon',
      switchedMount: true,
    });

    // 3. 命中另一挂载的 worktree activeTargetPath 绝对路径
    const byWorktreeAbs = resolveWorkspacePathTarget({
      rawPath: 'file:///Users/dev/VerdorAI/worktrees/verdor-daemon-wt/cmd/verdor/main.go',
      workspaceRoot: mountDoc.activeTargetPath,
      mounts,
      activeMount: mountDoc,
      projectionDirs,
    });
    expect(byWorktreeAbs).toEqual({
      kind: 'resolved',
      workspaceRoot: mountDaemon.activeTargetPath,
      relativePath: 'cmd/verdor/main.go',
      mountId: 'mount-daemon',
      mountAlias: 'VerdorDaemon',
      switchedMount: true,
    });

    // 4. 未授权外部绝对路径（复现现场路径 /Users/xiaolfeng/project-worktree）前置拦截并命中已登记项目库引导
    const outside = resolveWorkspacePathTarget({
      rawPath: '/Users/xiaolfeng/project-worktree/README.md',
      workspaceRoot: mountDoc.activeTargetPath,
      mounts,
      activeMount: mountDoc,
      projectionDirs,
      registeredRepos: [unmountedRegisteredRepo],
    });
    expect(outside.kind).toBe('outside_workspace');
    if (outside.kind === 'outside_workspace') {
      expect(outside.matchedRegisteredRepoId).toBe('repo-sdk');
      expect(formatOutsideWorkspaceMessage(outside)).toContain('base-core-sdk');
    }
  });

  it('openRightSideForFile 支持相对链接与跨挂载自动切换，越界路径友好提示且 readWorkspaceFile 绝不发无效 RPC', async () => {
    const readSpy = vi.fn();
    vi.spyOn(runtimeModule, 'getVerdorClient').mockReturnValue({
      readWorkspaceFile: readSpy,
      updatePreferences: vi.fn().mockResolvedValue(undefined),
      getGitStatus: vi.fn().mockResolvedValue({ branch: 'main', changes: [], isGitRepo: true }),
      listWorktrees: vi.fn().mockResolvedValue({ worktrees: [] }),
      listSlashCommands: vi.fn().mockResolvedValue({ commands: [] }),
      listSkills: vi.fn().mockResolvedValue({ skills: [] }),
    } as never);

    const project: ProjectSummary__Output = {
      archivedUnixMs: '0',
      projectId: 'proj-1',
      projectHash: '310178367b5f5653',
      displayName: 'VerdorAI',
      layoutMode: 'multi',
      projectionDir: '/Users/dev/.verdor/daemon/p/310178367b5f5653',
      mounts: [mountDoc, mountDaemon],
      createdUnixMs: '0',
      updatedUnixMs: '0',
    };
    useProjectStore.setState({
      projectsById: { 'proj-1': project },
      activeMountIdBySession: { 'sess-vp-1': 'mount-doc' },
      registeredRepos: [unmountedRegisteredRepo],
    });
    useSessionStore.setState({
      activeSessionId: 'sess-vp-1',
      view: {
        ...useSessionStore.getState().view,
        session: makeVirtualSession([mountDoc, mountDaemon]),
      },
    });
    useWorkspaceStore.setState({ workspaceRoot: mountDoc.activeTargetPath });

    // 0055：预览与侧栏定位必须使用同一个去掉挂载别名的相对路径。
    const qualified = 'VerdorDocument/bugs/README.md';
    expect(resolveSnippetReadTarget(mountDoc.activeTargetPath, qualified)).toEqual({
      kind: 'workspace', workspaceRoot: mountDoc.activeTargetPath, relativePath: 'bugs/README.md',
    });
    useWorkspaceStore.getState().openRightSideForFile(qualified);
    expect(useWorkspaceStore.getState().revealFileRequest).toMatchObject({
      root: mountDoc.activeTargetPath, path: 'bugs/README.md',
    });

    // 1. 相对链接同仓打开
    useWorkspaceStore.getState().openRightSideForFile('./README.md', 0, {
      baseDir: 'bugs',
      workspaceRoot: mountDoc.activeTargetPath,
    });
    expect(useWorkspaceStore.getState().selectedFilePath).toBe('bugs/README.md');
    expect(useProjectStore.getState().activeMountIdBySession['sess-vp-1']).toBe('mount-doc');

    // 2. 跨挂载相对链接打开 -> 自动切换 activeMountIdBySession 至 mount-daemon
    useWorkspaceStore.getState().openRightSideForFile('../../VerdorDaemon/AGENTS.md', 0, {
      baseDir: 'bugs',
      workspaceRoot: mountDoc.activeTargetPath,
    });
    expect(useProjectStore.getState().activeMountIdBySession['sess-vp-1']).toBe('mount-daemon');
    expect(useWorkspaceStore.getState().selectedFilePath).toBe('AGENTS.md');

    // 3. 未挂载外部绝对路径 -> 弹出友好 Toast，不覆盖已选中合法文件
    useWorkspaceStore.getState().openRightSideForFile('/Users/xiaolfeng/project-worktree');
    expect(useWorkspaceStore.getState().selectedFilePath).toBe('AGENTS.md');
    expect(useUiStore.getState().toasts.some((t) => t.message.includes('base-core-sdk'))).toBe(true);

    // 4. readWorkspaceFile 收到越界绝对路径时前置拒绝，绝不触发 RPC
    await expect(
      useWorkspaceStore
        .getState()
        .readWorkspaceFile(mountDoc.activeTargetPath, '/Users/xiaolfeng/project-worktree'),
    ).rejects.toThrow('不在当前工作区或已挂载仓库范围内');
    expect(readSpy).not.toHaveBeenCalled();

    // 5. defaultSessionFileSnippetSource 对越界路径同样零 RPC 调用，对跨挂载路径命中正确挂载根
    const outSnippet = await defaultSessionFileSnippetSource.readFileSnippet({
      workspaceRoot: mountDoc.activeTargetPath,
      filePath: '/Users/xiaolfeng/project-worktree/foo.ts',
    });
    expect(outSnippet).toBeNull();
    expect(readSpy).not.toHaveBeenCalled();

    readSpy.mockResolvedValueOnce({
      isBinary: false,
      textContent: '# VerdorDaemon AGENTS',
    });
    const crossSnippet = await defaultSessionFileSnippetSource.readFileSnippet({
      workspaceRoot: mountDoc.activeTargetPath,
      filePath: '../VerdorDaemon/AGENTS.md',
    });
    expect(crossSnippet?.content).toBe('# VerdorDaemon AGENTS');
    expect(readSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceRoot: mountDaemon.activeTargetPath,
        relativePath: 'AGENTS.md',
      }),
    );
  });

  it('file-reader Markdown 组件映射向链接组件透传 baseDir 与 workspaceRoot，正确渲染相对链接', () => {
    const components = buildMarkdownComponents({
      profile: getMarkdownProfileConfig('file-reader'),
      baseDir: 'engineering/spec',
      workspaceRoot: '/Users/dev/VerdorAI/VerdorDocument',
    });
    const Anchor = components.a as React.ComponentType<React.AnchorHTMLAttributes<HTMLAnchorElement>>;
    const html = renderToStaticMarkup(
      React.createElement(Anchor, { href: '../design/0010.md#L12-L20' }, '设计文档'),
    );
    expect(html).toContain('设计文档');
    expect(html).not.toContain('incomplete-thread-link');
  });

  it('BUG 0010 · 文件夹链接渲染为 folder 标签且点击项目内目录时展开祖先并在文件树选中（不弹 FilePreviewSheet）', () => {
    const project: ProjectSummary__Output = {
      archivedUnixMs: '0',
      projectId: 'proj-1',
      projectHash: '310178367b5f5653',
      displayName: 'VerdorAI',
      layoutMode: 'multi',
      projectionDir: '/Users/dev/.verdor/daemon/p/310178367b5f5653',
      mounts: [mountDoc, mountDaemon],
      createdUnixMs: '0',
      updatedUnixMs: '0',
    };
    useProjectStore.setState({
      projectsById: { 'proj-1': project },
      activeMountIdBySession: { 'sess-vp-1': 'mount-doc' },
      registeredRepos: [unmountedRegisteredRepo],
    });
    useSessionStore.setState({
      activeSessionId: 'sess-vp-1',
      view: {
        ...useSessionStore.getState().view,
        session: makeVirtualSession([mountDoc, mountDaemon]),
      },
    });
    useWorkspaceStore.setState({
      workspaceRoot: mountDoc.activeTargetPath,
      directoryCache: {
        [workspaceCacheKey(mountDoc.activeTargetPath, 'engineering')]: [
          {
            name: 'design',
            path: 'engineering/design',
            isDir: true,
            sizeBytes: '0',
            modTimeUnixMs: '0',
            isIgnored: false,
            gitStatus: '',
          },
        ],
      },
    });

    // 1. 无尾斜杠但目录缓存确认 isDir=true -> SmartThreadLink 渲染为 folder 芯片
    const cachedDirHtml = renderToStaticMarkup(
      React.createElement(
        SmartThreadLink,
        { href: 'engineering/design' },
        'engineering/design',
      ),
    );
    expect(cachedDirHtml).toContain('verdor-inline-label--folder');
    expect(cachedDirHtml).toContain('data-label-kind="folder"');
    expect(cachedDirHtml).not.toContain('verdor-inline-label--file');

    // 2. chat-user {{ref:folder:...}} 芯片同样渲染为 folder 芯片
    const userComponents = buildMarkdownComponents({
      profile: getMarkdownProfileConfig('chat-user'),
      workspaceRoot: mountDoc.activeTargetPath,
    });
    const RefChip = userComponents['verdor-ref'] as React.ComponentType<Record<string, unknown>>;
    const chipHtml = renderToStaticMarkup(
      React.createElement(RefChip, { 'data-key': 'folder:engineering/design' }),
    );
    expect(chipHtml).toContain('verdor-inline-label--folder');
    expect(chipHtml).toContain('data-label-kind="folder"');

    // 3. 先打开某个文件（令 sheetOpen=true），再点击同仓文件夹 -> 关闭 Sheet、选中目录并展开祖先目录
    useUiStore.getState().setPaneFsFilter(0, 'design');
    useWorkspaceStore.getState().openRightSideForFile('README.md', 0);
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

    useWorkspaceStore.getState().openRightSideForFile('engineering/design', 0);
    const paneAfterFolder = useUiStore.getState().panes[0];
    expect(paneAfterFolder.activeTab).toBe('files');
    expect(paneAfterFolder.sheetOpen).toBe(false);
    expect(paneAfterFolder.selectedItemPath).toBe('engineering/design');
    expect(paneAfterFolder.fsFilter).toBe('');
    expect(useWorkspaceStore.getState().expandedDirs[mountDoc.activeTargetPath]).toContain('engineering');
    expect(useWorkspaceStore.getState().revealFileRequest).toMatchObject({
      root: mountDoc.activeTargetPath,
      path: 'engineering/design',
    });

    // 4. 跨挂载文件夹链接（带尾斜杠或直接命中另一挂载根目录）-> 自动切换挂载并在文件树选中
    useWorkspaceStore.getState().openRightSideForFolder('../../../VerdorDaemon/internal/workspace/', 0, {
      baseDir: 'engineering/design',
      workspaceRoot: mountDoc.activeTargetPath,
    });
    expect(useProjectStore.getState().activeMountIdBySession['sess-vp-1']).toBe('mount-daemon');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('internal/workspace');
    expect(useWorkspaceStore.getState().expandedDirs[mountDaemon.activeTargetPath]).toContain('internal');

    // 5. 直接指向挂载根目录（allowRoot）-> 切换挂载并清空残留选中文件与 Sheet
    useWorkspaceStore.getState().openRightSideForFolder(mountDoc.activeTargetPath, 0);
    expect(useProjectStore.getState().activeMountIdBySession['sess-vp-1']).toBe('mount-doc');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBeNull();

    // 6. 项目外目录 -> 友好提示，不覆盖当前选中状态
    useWorkspaceStore.getState().openRightSideForFolder('/Users/xiaolfeng/project-worktree/', 0);
    expect(useUiStore.getState().toasts.some((t) => t.message.includes('base-core-sdk'))).toBe(true);
  });

  it('BUG 0026 · 外部临时只读路径解析、0 挂载打开、外部 Markdown 相对跳转与 snippet/folder 分流', async () => {
    // 1. resolveWorkspaceOrExternalTarget 覆盖外部绝对路径、~/ 路径、file:// 与外部 baseDir 相对消解
    const extAbs = resolveWorkspaceOrExternalTarget({
      rawPath: '/Users/xiaolfeng/.zshrc',
      workspaceRoot: mountDoc.activeTargetPath,
      mounts: [mountDoc],
      activeMount: mountDoc,
      registeredRepos: [unmountedRegisteredRepo],
    });
    expect(extAbs).toMatchObject({ kind: 'external', externalPath: '/Users/xiaolfeng/.zshrc' });

    const extTilde = resolveWorkspaceOrExternalTarget({
      rawPath: '~/.config/verdor.toml',
      workspaceRoot: mountDoc.activeTargetPath,
      mounts: [mountDoc],
      activeMount: mountDoc,
    });
    expect(extTilde).toMatchObject({ kind: 'external', externalPath: '~/.config/verdor.toml' });
    // 安全硬边界：tryNormalizeWorkspaceRelativePath 严拒 ~/，且 file://远端主机被严格阻断，不二次解码 %
    expect(tryNormalizeWorkspaceRelativePath(mountDoc.activeTargetPath, '~/notes/todo.md')).toBeNull();
    expect(
      resolveWorkspaceOrExternalTarget({
        rawPath: 'file://attacker.com/share/a.png',
        workspaceRoot: mountDoc.activeTargetPath,
      }).kind,
    ).toBe('outside_unreadable');
    expect(
      resolveWorkspaceOrExternalTarget({
        rawPath: 'file:///tmp/100%2520a.png',
        workspaceRoot: mountDoc.activeTargetPath,
      }),
    ).toMatchObject({ kind: 'external', externalPath: '/tmp/100%20a.png' });

    const extRel = resolveWorkspaceOrExternalTarget({
      rawPath: '../img/diagram.png',
      baseDir: '/Users/xiaolfeng/notes/daily',
      workspaceRoot: '',
    });
    expect(extRel).toMatchObject({ kind: 'external', externalPath: '/Users/xiaolfeng/notes/img/diagram.png' });

    const extTildeRel = resolveWorkspaceOrExternalTarget({
      rawPath: './init.lua',
      baseDir: '~/.config',
      workspaceRoot: '',
    });
    expect(extTildeRel).toMatchObject({ kind: 'external', externalPath: '~/.config/init.lua' });

    // 未挂载已登记仓库根保留 isRoot 标记，其子文件允许外部只读预览
    const regRoot = resolveWorkspaceOrExternalTarget({
      rawPath: '/Users/xiaolfeng/project-worktree',
      workspaceRoot: mountDoc.activeTargetPath,
      mounts: [mountDoc],
      activeMount: mountDoc,
      registeredRepos: [unmountedRegisteredRepo],
    });
    expect(regRoot).toMatchObject({ kind: 'external', matchedRegisteredRepoIsRoot: true });

    const regSubfile = resolveWorkspaceOrExternalTarget({
      rawPath: '/Users/xiaolfeng/project-worktree/foo.ts',
      workspaceRoot: mountDoc.activeTargetPath,
      mounts: [mountDoc],
      activeMount: mountDoc,
      registeredRepos: [unmountedRegisteredRepo],
    });
    expect(regSubfile).toMatchObject({
      kind: 'external',
      externalPath: '/Users/xiaolfeng/project-worktree/foo.ts',
      matchedRegisteredRepoIsRoot: false,
    });

    // 2. 0 挂载状态 + 工作区挂载混合态下 openRightSideForFile 均可打开外部临时只读标签且不触发目录监听
    const watchSpy = vi.fn();
    const readExternalSpy = vi.fn(async ({ path }: { path: string }) => ({
      textContent: `content:${path}`,
      binaryData: new Uint8Array(),
      detectedMime: 'text/markdown',
      totalBytes: 20,
      truncated: false,
      isBinary: false,
      sha256: 'sha-ext-1',
      resolvedPath: '/Users/xiaolfeng/notes/todo.md',
    }));
    const readWorkspaceSpy = vi.fn();
    vi.spyOn(runtimeModule, 'getVerdorClient').mockReturnValue({
      readExternalFile: readExternalSpy,
      readWorkspaceFile: readWorkspaceSpy,
      watchWorkspaceDirs: watchSpy,
      updatePreferences: vi.fn().mockResolvedValue(undefined),
    } as never);

    useSessionStore.setState({
      activeSessionId: 'sess-zero-mount',
      view: {
        ...useSessionStore.getState().view,
        session: makeVirtualSession([], {
          sessionId: 'sess-zero-mount',
          projectId: '',
          workspaceRoot: '',
          effectiveCwd: '',
        }),
      },
    });
    useWorkspaceStore.setState({ workspaceRoot: '' });
    useWorkspaceStore.getState().openRightSideForFile('~/notes/todo.md', 0);

    const zeroMountPane = useUiStore.getState().panes[0];
    expect(zeroMountPane.sheetOpen).toBe(true);
    expect(zeroMountPane.selectedItemPath).toBe('~/notes/todo.md');
    expect(zeroMountPane.openFileTabs).toEqual([
      {
        root: EXTERNAL_WORKSPACE_ROOT,
        path: '~/notes/todo.md',
        pinned: false,
        mode: 'render',
        isExternal: true,
      },
    ]);
    expect(watchSpy).not.toHaveBeenCalled();

    // 外部文件夹链接 -> 友好 info Toast 引导，不覆盖当前已打开外部文件标签
    useWorkspaceStore.getState().openRightSideForFolder('/tmp/outside-folder/', 0);
    expect(
      useUiStore.getState().toasts.some(
        (t) => t.level === 'info' && t.message.includes('暂不支持直接浏览仓库外文件夹'),
      ),
    ).toBe(true);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('~/notes/todo.md');

    // 3. defaultSessionFileSnippetSource 对外部文件直通 readExternalFile，零 readWorkspaceFile RPC，按 nodeId 记忆 UNIMPLEMENTED
    const extSnippet = await defaultSessionFileSnippetSource.readFileSnippet({
      workspaceRoot: '',
      filePath: '~/notes/todo.md',
    });
    expect(extSnippet).toMatchObject({
      sourceKind: 'external_rpc',
      resolvedPath: '/Users/xiaolfeng/notes/todo.md',
      content: 'content:~/notes/todo.md',
    });
    expect(readWorkspaceSpy).not.toHaveBeenCalled();

    readExternalSpy.mockRejectedValueOnce(new Error('UNIMPLEMENTED: ReadExternalFile'));
    const unsupportedFirst = await defaultSessionFileSnippetSource.readFileSnippet({
      workspaceRoot: '',
      filePath: '/Users/xiaolfeng/.zshrc',
    });
    expect(unsupportedFirst).toBeNull();
    const callCountAfterUnimpl = readExternalSpy.mock.calls.length;
    const unsupportedSecond = await defaultSessionFileSnippetSource.readFileSnippet({
      workspaceRoot: '',
      filePath: '/Users/xiaolfeng/.bashrc',
    });
    expect(unsupportedSecond).toBeNull();
    expect(readExternalSpy.mock.calls.length).toBe(callCountAfterUnimpl);

    // 4. 即使当前选中外部 ~/notes/todo.md，工作区目录变动通知 (invalidateDirectories) 绝不误读工作区文件
    useUiStore.getState().openFileTabInPane(0, EXTERNAL_WORKSPACE_ROOT, '~/notes/todo.md', {
      isExternal: true,
    });
    useWorkspaceStore.setState({ workspaceRoot: mountDoc.activeTargetPath });
    const listDirSpy = vi.fn().mockResolvedValue({ entries: [] });
    vi.spyOn(runtimeModule, 'getVerdorClient').mockReturnValue({
      listDirectory: listDirSpy,
      readWorkspaceFile: readWorkspaceSpy,
    } as never);
    useWorkspaceStore.getState().invalidateDirectories(mountDoc.activeTargetPath, ['notes', '~']);
    expect(readWorkspaceSpy).not.toHaveBeenCalled();
  });
});
