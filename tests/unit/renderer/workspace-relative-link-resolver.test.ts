import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ProjectMount__Output,
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { buildMarkdownComponents, getMarkdownProfileConfig } from '@/components/markdown';
import { defaultSessionFileSnippetSource } from '@/features/link-preview/fileSnippetCache';
import * as runtimeModule from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  formatOutsideWorkspaceMessage,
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
    repoId: 'repo-sdk',
    displayName: 'base-core-sdk',
    originRootPath: '/Users/xiaolfeng/project-worktree',
    description: 'Core SDK',
    tags: ['sdk'],
    createdUnixMs: '0',
    updatedUnixMs: '0',
  };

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
});
