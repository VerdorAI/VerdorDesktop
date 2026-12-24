/**
 * BUG 0044 / 0045 / 0047 / 0048 / 0049 / 0050 专项回归测试。
 */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import type { DesktopPreferences } from '../../../src/shared/types/index';
import { classifyActivityStep, type ToolCallTimelineItem } from '@/entities/timeline';
import { LocalQueueBar } from '@/features/approval/LocalQueueBar';
import { SessionChatPage } from '@/features/chat-timeline/SessionChatPage';
import { TimelineStep } from '@/features/chat-timeline/TimelineStep';
import { RightFilesPane } from '@/features/right-side/RightFilesPane';
import { RightGitPane } from '@/features/right-side/RightGitPane';
import { ConversationsPrivacySection } from '@/features/settings/sections/ConversationsPrivacySection';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeEditTool(overrides: Partial<ToolCallTimelineItem> = {}): ToolCallTimelineItem {
  return {
    id: 'tool-edit-1',
    kind: 'tool_call',
    turnId: 'turn-1',
    timestampUnixMs: 1_700_000_000_000,
    toolCallId: 'tc-edit-1',
    toolName: 'edit_file',
    status: 'completed',
    inputJson: JSON.stringify({ path: 'docs/very/long/nested/path/rebootstrap.md' }),
    output: 'ok',
    isError: false,
    durationMs: 4,
    diffStats: { added: 1, removed: 0 },
    activity: {
      verb: 'edit',
      verbLabel: { active: '正在编辑', done: '已编辑' },
      target: 'docs/very/long/nested/path/rebootstrap.md',
      filePath: 'docs/very/long/nested/path/rebootstrap.md',
      diffStats: { added: 1, removed: 0 },
    },
    ...overrides,
  };
}

describe('BUG 0044–0050 专项回归测试', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
    useProjectStore.getState().reset();
    useWorkspaceStore.getState().reset();
    setVerdorClientForTests(null);
  });

  afterEach(() => {
    setVerdorClientForTests(null);
    vi.restoreAllMocks();
  });

  it('BUG 0056 · 编辑行独立展示项目名，保留原始链接与文件名，单挂载隐藏标签', () => {
    const mounts = ['Docs', 'App'].map((mountAlias) => ({
      mountAlias, mountId: mountAlias, repoId: mountAlias, status: 'active',
      activeTargetPath: `/work/${mountAlias}`, originRootPath: `/work/${mountAlias}`,
    }));
    const renderEdit = (path: string, count = 2) => {
      useSessionStore.setState(({ view }) => ({ view: { ...view, session: {
        sessionId: 'edit', projectId: 'example', mountedRepos: mounts.slice(0, count),
      } as typeof view.session } }));
      const item = makeEditTool();
      return renderToStaticMarkup(<TimelineStep step={{ kind: 'tool_call', item: {
        ...item, activity: { ...item.activity, filePath: path },
      } }} showConnector={false} enterDelayMs={null} />);
    };
    for (const alias of ['Docs', 'App']) {
      const path = `${alias}/${'long/'.repeat(20)}file.md`;
      const html = renderEdit(path);
      expect(html).toContain('data-slot="timeline-step-project"');
      expect(html).toContain(`>${alias}</span>`);
      expect(html).not.toContain(`[${alias}]`);
      expect(html).toContain(`href="${path}"`);
      // BUG 0141: 保留完整相对路径并交由 CSS dir="rtl" + bdi dir="ltr" 按真实像素宽度动态左侧省略
      expect(html).toContain('dir="rtl"');
      expect(html).toContain('long/file.md</bdi>');
    }
    expect(renderEdit('/work/Docs/file.md', 1)).not.toContain('timeline-step-project');
  });

  it('BUG 0076 · 命令行将挂载根 cd 变成独立标签，展开保留原命令和输出', () => {
    const mounts = ['VerdorDaemon', 'VerdorDesktop', '文档 仓'].map((mountAlias, index) => ({
      mountId: `m${index}`, repoId: `r${index}`, mountAlias, status: 'active',
      activeTargetPath: `/work/tree-${index}`, originRootPath: `/repos/${mountAlias}`,
    }));
    const renderCommand = (command: string, running = false, expanded = false, count = 3) => {
      useSessionStore.setState(({ view }) => ({ view: { ...view, session: {
        sessionId: 'exec', projectId: 'project', mountedRepos: mounts.slice(0, count),
      } as typeof view.session } }));
      const inputJson = JSON.stringify({ command });
      const item = makeEditTool({
        toolName: 'bash', inputJson, activity: classifyActivityStep('bash', inputJson),
        status: running ? 'running' : 'completed', output: running ? '' : '检查通过', diffStats: undefined,
      });
      return renderToStaticMarkup(<TimelineStep step={{ kind: 'tool_call', item }} showConnector={false}
        expandedDetails={expanded ? new Set([`details:${item.id}`]) : undefined} enterDelayMs={null} />);
    };
    for (const [prefix, alias] of [
      ['cd VerdorDaemon && ', 'VerdorDaemon'], ['cd VerdorDesktop; ', 'VerdorDesktop'],
      ['cd -- "./文档 仓/" && ', '文档 仓'], ["cd '/work/tree-1'\n", 'VerdorDesktop'],
    ]) {
      const html = renderCommand(`${prefix}git diff --check`, true);
      expect(html).toContain('data-slot="timeline-step-project"');
      expect(html).toContain(`>${alias}</span>`);
      expect(html).toContain('>git diff --check</span>');
    }
    const details = renderCommand('cd VerdorDesktop; pnpm test', false, true);
    expect(details).toContain('>cd VerdorDesktop; pnpm test</pre>');
    expect(details).toContain('检查通过');
    expect(details).toContain('timeline-step-duration');
    for (const cmd of ['cd VerdorDaemon', 'cd Other && ls', 'cd $ROOT; ls', 'cd VerdorDaemon || ls',
      'cd VerdorDaemon; cd VerdorDesktop; ls', 'cd VerdorDaemon/subdir && ls', 'echo cd VerdorDaemon']) {
      expect(renderCommand(cmd)).not.toContain('timeline-step-project');
    }
    expect(renderCommand('cd VerdorDaemon && ls', false, false, 1)).not.toContain('timeline-step-project');
  });

  it('BUG 0044 · TimelineStep 将编辑变更 (+N -M) 独立占位在时间前面，时间统一排在最末尾且左侧防溢出', () => {
    const html = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: { kind: 'tool_call', item: makeEditTool() },
        showConnector: false,
        enterDelayMs: null,
      }),
    );
    const diffIdx = html.indexOf('data-slot="timeline-step-diff"');
    const durationIdx = html.indexOf('data-slot="timeline-step-duration"');
    expect(diffIdx).toBeGreaterThan(-1);
    expect(durationIdx).toBeGreaterThan(-1);
    expect(diffIdx).toBeLessThan(durationIdx);
    expect(html).toContain('data-slot="timeline-step-meta"');
    expect(html).toContain('4ms');
    expect(html).toContain('overflow-hidden');
  });

  it('BUG 0045 · runningSendMode 偏好白名单校验、UI Store 持久化与设置页展示', () => {
    const defaults: DesktopPreferences = {
      lastMode: null,
      lastWorkspaceRoot: '',
      sidebarWidth: 264,
      terminalHeight: 220,
      terminalOpen: false,
      clientId: 'cli-1',
    };
    expect(sanitizePreferences({ runningSendMode: 'follow_up' }, defaults).runningSendMode).toBe('follow_up');
    expect(sanitizePreferences({ runningSendMode: 'steer' }, defaults).runningSendMode).toBe('steer');
    expect(
      sanitizePreferences({ runningSendMode: 'invalid' as unknown as 'steer' }, defaults).runningSendMode,
    ).toBeUndefined();

    expect(useUiStore.getState().runningSendMode).toBe('steer');
    useUiStore.getState().setRunningSendMode('follow_up');
    expect(useUiStore.getState().runningSendMode).toBe('follow_up');

    const settingsHtml = renderToStaticMarkup(React.createElement(ConversationsPrivacySection));
    expect(settingsHtml).toContain('data-slot="settings-running-send-mode-row"');
    expect(settingsHtml).toContain('插入发送');
    expect(settingsHtml).toContain('排队发送');
  });

  it('BUG 0047 · LocalQueueBar 支持 DockedRim 顶沿托盘形态，且 SessionChatPage 运行态不再渲染重复的 WorkRimBar', () => {
    const rimHtml = renderToStaticMarkup(
      React.createElement(LocalQueueBar, {
        variant: 'rim',
        items: [
          {
            id: 'q1',
            sessionId: 'sess-run-1',
            markup: '排队测试消息',
            plainText: '排队测试消息',
            createdUnixMs: 1_700_000_000_000,
          },
        ],
        onEditItem: () => {},
        onMoveUpItem: () => {},
        onRemoveItem: () => {},
      }),
    );
    expect(rimHtml).toContain('data-slot="local-queue-bar"');
    expect(rimHtml).toContain('rounded-t-xl');
    expect(rimHtml).toContain('border-b-0');

    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-run-1',
      activeTurn: {
        turnId: 'turn-1',
        status: 'running',
        startedUnixMs: 1_700_000_000_000,
        items: [],
      },
      view: {
        ...prev.view,
        session: {
          sessionId: 'sess-run-1',
          title: '运行中对话',
          harnessKind: 'HARNESS_KIND_BAMBOO',
          workspaceRoot: '/tmp/repo-a',
          effectiveCwd: '/tmp/repo-a',
        } as unknown as typeof prev.view.session,
        remoteQueue: {
          steering: [],
          followUp: ['后续排队任务'],
        },
      },
    }));

    const pageHtml = renderToStaticMarkup(
      React.createElement(SessionChatPage, { sessionId: 'sess-run-1' }),
    );
    // 不再重复渲染 WorkRimBar（「思考中 · 正在推理与规划下一步方案」）
    expect(pageHtml).not.toContain('data-slot="work-rim-bar"');
    // 排队等待已整合至唯一权威悬浮顶沿托盘中（不再渲染占文档流的 composer-work-rim-slot）
    expect(pageHtml).toContain('data-slot="remote-queue-bar"');
    expect(pageHtml).not.toContain('data-slot="composer-work-rim-slot"');
    expect(pageHtml).toContain('data-slot="composer-floating-rim-slot"');
    expect(pageHtml).toContain('data-rim-stack-count="1"');
    expect(pageHtml).toMatch(/data-slot="queued-messages-rim-dock"[^>]*data-rim-surface="glass"/);
    expect(pageHtml).toContain('rounded-t-xl');
  });

  it('BUG 0048 · 多挂载场景下 RightFilesPane 与 RightGitPane 移除顶部横向 MountRepoSwitcher 并纵向列示多项目', () => {
    const mounts = [
      {
        mountId: 'm1',
        repoId: 'r1',
        mountAlias: 'VerdorDesktop',
        originRootPath: '/tmp/VerdorDesktop',
        activeTargetPath: '/tmp/VerdorDesktop',
        activeWorktreeBranch: '',
        status: 'active',
        sortOrder: 0,
      },
      {
        mountId: 'm2',
        repoId: 'r2',
        mountAlias: 'VerdorDocument',
        originRootPath: '/tmp/VerdorDocument',
        activeTargetPath: '/tmp/VerdorDocument',
        activeWorktreeBranch: '',
        status: 'active',
        sortOrder: 1,
      },
    ];
    useProjectStore.setState((prev) => ({
      ...prev,
      projectsById: {
        'proj-multi': {
          projectId: 'proj-multi',
          displayName: '多项目会话',
          layoutMode: 'multi',
          projectionDir: '/tmp/proj-multi',
          mounts: mounts as unknown as (typeof prev.projectsById)[string]['mounts'],
        } as unknown as (typeof prev.projectsById)[string],
      },
    }));
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-multi',
      view: {
        ...prev.view,
        session: {
          sessionId: 'sess-multi',
          projectId: 'proj-multi',
          title: '多项目会话',
          harnessKind: 'HARNESS_KIND_BAMBOO',
          workspaceRoot: '/tmp/VerdorDesktop',
          effectiveCwd: '/tmp/VerdorDesktop',
          mountedRepos: mounts,
        } as unknown as typeof prev.view.session,
      },
    }));
    useUiStore.setState((prev) => ({ ...prev, rightOpen: true }));
    useWorkspaceStore.setState((prev) => ({
      ...prev,
      gitStatusByRoot: {
        '/tmp/VerdorDesktop': {
          isGitRepo: true,
          branch: 'master',
          headCommit: 'abc1234',
          ahead: 1,
          behind: 0,
          dirty: true,
          changes: [{ path: 'src/a.ts', status: 'M', staged: false, oldPath: '' }],
        } as unknown as (typeof prev.gitStatusByRoot)[string],
        '/tmp/VerdorDocument': {
          isGitRepo: true,
          branch: 'main',
          headCommit: 'def5678',
          ahead: 0,
          behind: 0,
          dirty: false,
          changes: [],
        } as unknown as (typeof prev.gitStatusByRoot)[string],
      },
    }));

    const pane = useUiStore.getState().panes[0];
    const filesHtml = renderToStaticMarkup(
      React.createElement(RightFilesPane, { paneIdx: 0, pane }),
    );
    expect(filesHtml).not.toContain('data-slot="mount-repo-switcher"');
    expect(filesHtml).toContain('工作区项目 · 2');
    expect(filesHtml).toContain('VerdorDesktop');
    expect(filesHtml).toContain('VerdorDocument');

    const gitHtml = renderToStaticMarkup(
      React.createElement(RightGitPane, { paneIdx: 0, pane }),
    );
    expect(gitHtml).not.toContain('data-slot="mount-repo-switcher"');
    expect(gitHtml).toContain('data-slot="git-multi-mount-list"');
    expect(gitHtml).toContain('data-slot="git-mount-section"');
    expect(gitHtml).toContain('VerdorDesktop');
    expect(gitHtml).toContain('VerdorDocument');
  });

  it('BUG 0049 · openRightSideForFile 自动展开祖先目录并触发右侧目录树 revealFileRequest 定位', () => {
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-reveal',
      view: {
        ...prev.view,
        session: {
          sessionId: 'sess-reveal',
          title: '定位测试',
          harnessKind: 'HARNESS_KIND_BAMBOO',
          workspaceRoot: '/tmp/repo-reveal',
          effectiveCwd: '/tmp/repo-reveal',
        } as unknown as typeof prev.view.session,
      },
    }));
    useWorkspaceStore.setState((prev) => ({
      ...prev,
      workspaceRoot: '/tmp/repo-reveal',
      directoryCache: {
        '/tmp/repo-reveal::src/nested': [
          {
            name: 'target.ts',
            path: 'src/nested/target.ts',
            isDir: false,
            sizeBytes: '12',
            modTimeUnixMs: '0',
            isIgnored: false,
            gitStatus: '',
          },
        ],
      },
    }));

    useWorkspaceStore.getState().openRightSideForFile('src/nested/target.ts', 0);

    const wsState = useWorkspaceStore.getState();
    expect(wsState.revealFileRequest).toMatchObject({
      root: '/tmp/repo-reveal',
      path: 'src/nested/target.ts',
    });
    expect(wsState.expandedDirs['/tmp/repo-reveal']).toContain('src');
    expect(wsState.expandedDirs['/tmp/repo-reveal']).toContain('src/nested');
  });

  it('BUG 0050 · Git 检测到新增文件时自动失效检索缓存并强制刷新父目录，同时自动监听一级非忽略子目录', async () => {
    const listDirectory = vi.fn().mockResolvedValue({ entries: [] });
    const watchWorkspaceDirs = vi.fn().mockResolvedValue({ workspaceRoot: '/tmp/repo-fs', watchedCount: 2, truncated: false });
    const getGitStatus = vi.fn().mockResolvedValue({
      isGitRepo: true,
      branch: 'master',
      headCommit: 'aaa1111',
      ahead: 0,
      behind: 0,
      dirty: true,
      changes: [{ path: 'bugs/new-bug.md', status: '?', staged: false, oldPath: '' }],
    });
    setVerdorClientForTests({
      listDirectory,
      watchWorkspaceDirs,
      getGitStatus,
    } as unknown as Parameters<typeof setVerdorClientForTests>[0]);

    useWorkspaceStore.setState((prev) => ({
      ...prev,
      workspaceRoot: '/tmp/repo-fs',
      directoryCache: {
        '/tmp/repo-fs::': [
          {
            name: 'bugs',
            path: 'bugs',
            isDir: true,
            sizeBytes: '0',
            modTimeUnixMs: '0',
            isIgnored: false,
            gitStatus: '',
          },
        ],
        '/tmp/repo-fs::bugs': [],
      },
      mentionsCache: {
        '/tmp/repo-fs::::200': [],
      },
    }));

    await useWorkspaceStore.getState().loadWorkspaceGit('/tmp/repo-fs');
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(useWorkspaceStore.getState().mentionsCache['/tmp/repo-fs::::200']).toBeUndefined();
    expect(listDirectory).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceRoot: '/tmp/repo-fs', relativeDir: 'bugs' }),
    );
    expect(watchWorkspaceDirs).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceRoot: '/tmp/repo-fs',
        relativeDirs: expect.arrayContaining(['', 'bugs']),
      }),
    );
  });
});
