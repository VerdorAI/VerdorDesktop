import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import { describe, expect, it, vi } from 'vitest';

// Node SSR 渲染环境下直读最新 Zustand 状态快照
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
import { createVerdorRouter } from '@/app/routes';
import { extractPreviewPortFromCommand, selectLiveOverviewSnapshot } from '@/entities/live-overview';
import { classifyActivityStep } from '@/entities/timeline/classifier';
import { createEmptySessionViewState, type ToolCallTimelineItem } from '@/entities/timeline/types';
import { WorkbenchCorridorContext } from '@/app/layout/corridorContext';
import {
  FLOATING_BOARD_RIGHT_GUTTER_PX,
  resolveBoardLayout,
  resolveFloatingBoardMetrics,
} from '@/features/right-side/board/boardPlacement';
import { ChatTimeline } from '@/features/chat-timeline/ChatTimeline';
import { SessionChatPage } from '@/features/chat-timeline/SessionChatPage';
import { FloatingBoardOverlay } from '@/features/right-side/FloatingBoardOverlay';
import { GitStatusCard } from '@/features/right-side/board/GitStatusCard';
import { PluginStatusCard } from '@/features/right-side/board/PluginStatusCard';
import { ProjectContextCard } from '@/features/right-side/board/ProjectContextCard';
import { TerminalsCard } from '@/features/right-side/board/TerminalsCard';
import { RightSideBoardTab } from '@/features/right-side/RightSideBoardTab';
import { AppearanceSection } from '@/features/settings/sections/AppearanceSection';
import { SETTINGS_SEARCH_INDEX } from '@/features/settings/searchIndex';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import type { PluginBoardStatusItemDto } from '@shared/types/plugin';

function completedTool(toolName: string, args: object, isError = false): ToolCallTimelineItem {
  const inputJson = JSON.stringify(args);
  return {
    id: `${toolName}-${inputJson}`, kind: 'tool_call', turnId: 'turn-17', toolCallId: inputJson,
    toolName, inputJson, output: '', isError, status: 'completed',
    timestampUnixMs: 1_765_000_000_000,
    activity: classifyActivityStep(toolName, inputJson, ''),
  };
}

describe('实况看板聚合与布局', () => {
  it('普通文件写入与补丁变更绝不登记为产物，仅收录正式 Artifact 创建/更新/导入与权威会话产物并过滤已删除项', () => {
    const view = createEmptySessionViewState();
    const createDoc = {
      ...completedTool('mcp__verdor-core__verdor_artifact_create', {
        title: '发布方案草稿',
        type_name: 'document',
      }),
      timestampUnixMs: 1_765_000_001_000,
      output: JSON.stringify({
        artifact_id: 'art_doc_1',
        title: '发布方案草稿',
        type_name: 'document',
        version: 1,
      }),
    };
    const updateDoc = {
      ...completedTool('mcp__verdor-core__verdor_artifact_update', {
        artifact_id: 'art_doc_1',
        base_version: 1,
      }),
      timestampUnixMs: 1_765_000_005_000,
      output: JSON.stringify({
        artifact: {
          artifact_id: 'art_doc_1',
          title: '发布方案终稿',
          type_name: 'document',
          head_version: 2,
        },
      }),
    };
    const importWeb = {
      ...completedTool('verdor_artifact_import', {
        title: '交互原型',
        type_name: 'web',
        source_path: 'design/proto.html',
      }),
      timestampUnixMs: 1_765_000_008_000,
      output: JSON.stringify({
        content: [{
          type: 'text',
          text: JSON.stringify({
            artifact_id: 'art_web_1',
            title: '交互原型',
            type_name: 'web',
            version: 1,
          }),
        }],
      }),
    };
    const deletedCreate = {
      ...completedTool('verdor_artifact_create', {
        title: '已删除产物',
        type_name: 'document',
      }),
      timestampUnixMs: 1_765_000_009_000,
      output: JSON.stringify({ artifact_id: 'art_deleted_1', title: '已删除产物', type_name: 'document', version: 1 }),
    };

    const snapshot = selectLiveOverviewSnapshot({
      view: {
        ...view,
        items: [
          completedTool('edit_file', { path: 'src/renderer.ts' }),
          completedTool('write_file', { path: 'review/design.html' }),
          completedTool('edit_file', { path: 'review/notes.md' }),
          completedTool('create_file', { path: 'review/diagram.png' }),
          completedTool('write_file', { path: 'release.tar.gz' }),
          completedTool('apply_patch', {
            patch: '*** Begin Patch\n*** Add File: review/patch.md\n+Notes\n*** End Patch',
          }),
          completedTool('verdor_artifact_create', { title: '失败产物' }, true),
          createDoc,
          updateDoc,
          importWeb,
          deletedCreate,
        ],
      },
      sessionArtifacts: [
        {
          artifactId: 'art_doc_1',
          daemonId: 'd1',
          projectId: 'p1',
          creatorSessionId: 'sess-1',
          latestSessionId: 'sess-1',
          title: '发布方案（已重命名）',
          typeName: 'document',
          providerPluginId: '',
          headVersion: 3,
          seenVersion: 2,
          linkedMountId: '',
          linkedRelativePath: '',
          createdUnixMs: 1_765_000_001_000,
          updatedUnixMs: 1_765_000_010_000,
          deletedUnixMs: 0,
          openCommentCount: 0,
          unsentCommentCount: 0,
          activeHold: null,
        },
        {
          artifactId: 'art_deleted_1',
          daemonId: 'd1',
          projectId: 'p1',
          creatorSessionId: 'sess-1',
          latestSessionId: 'sess-1',
          title: '已删除产物',
          typeName: 'document',
          providerPluginId: '',
          headVersion: 1,
          seenVersion: 1,
          linkedMountId: '',
          linkedRelativePath: '',
          createdUnixMs: 1_765_000_009_000,
          updatedUnixMs: 1_765_000_009_000,
          deletedUnixMs: 1_765_000_011_000,
          openCommentCount: 0,
          unsentCommentCount: 0,
          activeHold: null,
        },
      ],
      now: 1_765_000_025_000,
    });

    expect(snapshot.deliverables.map((d) => ({
      artifactId: d.artifactId,
      title: d.title,
      typeName: d.typeName,
      version: d.version,
      kind: d.kind,
      relativePath: d.relativePath,
    }))).toEqual([
      {
        artifactId: 'art_doc_1',
        title: '发布方案（已重命名）',
        typeName: 'document',
        version: 3,
        kind: 'markdown_doc',
        relativePath: '',
      },
      {
        artifactId: 'art_web_1',
        title: '交互原型',
        typeName: 'web',
        version: 1,
        kind: 'html_prototype',
        relativePath: 'design/proto.html',
      },
    ]);
  });

  it.each([
    ['pnpm exec vite --host 127.0.0.1 --port 5173', '5173'],
    ['PORT=8080 pnpm dev', '8080'],
    ['vite preview', '4173'],
    ['next dev', '3000'],
    ['Serving at http://[::1]:4280/path', '4280'],
    ['vite --port 99999', undefined],
    ['vitest run tests/unit', undefined],
  ])('从 %s 提取预览端口 %s', (command, port) => {
    expect(extractPreviewPortFromCommand(command)).toBe(port);
  });

  it.each([
    ['embedded', 1200, true, 'embedded'],
    ['floating', 960, true, 'column'],
    ['floating', 959, true, 'overlay'],
    ['floating', 640, false, 'embedded'],
  ] as const)('根据 %s、%s 像素及窗口条件选择布局', (placement, width, desktop, expected) => {
    expect(resolveBoardLayout(placement, width, desktop)).toBe(expected);
  });

  it('保留插件来源、GitHub 状态和语义色调，未贡献状态时返回空集合', () => {
    const state = usePluginStore.getState();
    const githubCheck: PluginBoardStatusItemDto = {
      id: 'ci-23', pluginId: 'github', label: 'CI 检查', value: '等待审核',
      tone: 'amber', detail: 'PR #23', actionId: 'check-detail',
    };
    const input = { view: createEmptySessionViewState(), now: 1_765_000_025_000 };
    try {
      usePluginStore.setState({ boardStatusItems: [githubCheck] });
      expect(selectLiveOverviewSnapshot({
        ...input, boardStatusItems: usePluginStore.getState().boardStatusItems,
      }).pluginStatuses).toEqual([githubCheck]);
      expect(selectLiveOverviewSnapshot(input).pluginStatuses).toEqual([]);
    } finally {
      usePluginStore.setState({ boardStatusItems: state.boardStatusItems });
    }
  });

  it('异步子代理在派发工具返回后仍处于运行态，收到等待结果才结束', () => {
    const agent = {
      ...completedTool('collaboration.spawn_agent', { role: '审阅' }),
      output: '{"agent_id":"review-worker"}',
    };
    const wait = {
      ...completedTool('collaboration.wait_agent', { target: 'review-worker' }),
      output: '{"status":{"review-worker":{"completed":"已检查"}}}',
    };
    const view = createEmptySessionViewState();
    const snapshot = (items: ToolCallTimelineItem[]) => selectLiveOverviewSnapshot({
      view: { ...view, items }, now: 1_765_000_025_000,
    }).agentsAndWatchers;
    expect(snapshot([agent])).toMatchObject({
      totalCount: 1, hasLiveOrApproval: true, subAgents: [{ role: '审阅', status: 'running' }],
    });
    expect(snapshot([agent, wait])).toMatchObject({
      totalCount: 1, hasLiveOrApproval: false, subAgents: [{ role: '审阅', status: 'done' }],
    });
  });

  it('工具审批和守望运行态共同决定智能体自动展开与条目计数', () => {
    const agent = completedTool('spawn_agent', { role: 'reviewer' });
    const watch = completedTool('watch_files', { path: 'dist' });
    const view = {
      ...createEmptySessionViewState(),
      items: [agent, { ...watch, status: 'running' as const }],
      pendingApprovals: [{
        approvalId: 'approval-29', sessionId: 'session-19', turnId: agent.turnId,
        toolCallId: agent.toolCallId, toolName: agent.toolName, inputJson: agent.inputJson,
        reason: '运行子代理', supportsRewrite: false, createdUnixMs: '1765000000000',
        originSessionId: '', syncProjectIds: [], expandsParentScope: false,
        interactionKind: '', options: [], placeholder: '', prefill: '',
        subagentId: '', subagentTitle: '', elicitationId: '', elicitationUrl: '',
        originHarnessKind: 'HARNESS_KIND_UNSPECIFIED' as const, originModelId: '', originTitle: '', decisionContext: '', toolMeta: null,
      }],
    };
    const snapshot = selectLiveOverviewSnapshot({ view, now: 1_765_000_025_000 });
    expect(snapshot.agentsAndWatchers).toMatchObject({
      totalCount: 2, hasLiveOrApproval: true,
      subAgents: [{ status: 'approval' }], watchers: [{ active: true }],
    });
  });

  it('会话启动完成后按 boardPlacement 弹出内部看板或收起右侧文件系统保持悬浮看板', () => {
    const ui = useUiStore.getState();
    ui.reset();

    // 1. 若历史残留了文件系统面板且设置为内部看板，启动完成后切换并展开实况看板而非文件系统
    ui.openModuleInPane(0, 'files');
    ui.openFileTabInPane(0, '/repo', 'README.md');
    expect(useUiStore.getState().rightOpen).toBe(true);
    expect(useUiStore.getState().panes[0].activeTab).toBe('files');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

    ui.setBoardPlacement('embedded');
    ui.applySessionStartBoard();
    let state = useUiStore.getState();
    expect(state.rightOpen).toBe(true);
    expect(state.panes[0].activeTab).toBe('board');
    expect(state.panes[0].sheetOpen).toBe(false);

    // 2. 若设置为悬浮看板，启动完成后收起残留右侧文件系统面板，仅由 FloatingBoardOverlay 呈现悬浮看板
    ui.openModuleInPane(0, 'files');
    ui.setBoardPlacement('floating');
    ui.applySessionStartBoard();
    state = useUiStore.getState();
    expect(state.rightOpen).toBe(false);

    // 3. 若分栏模式下看板已停靠在下分栏且设为内部看板，则保持在分栏中展开看板
    ui.reset();
    ui.setRightSplit(true);
    ui.openModuleInPane(1, 'board');
    ui.setRightOpen(false);
    ui.setBoardPlacement('embedded');
    ui.applySessionStartBoard();
    state = useUiStore.getState();
    expect(state.rightOpen).toBe(true);
    expect(state.panes[1].activeTab).toBe('board');

    ui.reset();
  });

  it('AppearanceSection 与设置索引暴露内部看板 / 悬浮看板配置项', () => {
    useUiStore.getState().reset();
    const router = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/local'] }),
    });
    const html = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(AppearanceSection),
      }),
    );
    expect(html).toContain('data-slot="settings-board-placement"');
    expect(html).toContain('data-slot="settings-board-status-limit"');
    expect(html).toContain('data-slot="settings-board-embedded-option"');
    expect(html).toContain('data-slot="settings-board-floating-option"');
    expect(html).toContain('内部看板');
    expect(html).toContain('悬浮看板');

    const indexItem = SETTINGS_SEARCH_INDEX.find((item) => item.id === 'appearance-board-placement');
    expect(indexItem).toBeDefined();
    expect(indexItem?.rowId).toBe('settings-row-board-placement');
  });

  it('floatingBoardWidthPx 限幅 [300, 520]，且设置页在悬浮形态下暴露高度滑块与列宽控制', () => {
    const ui = useUiStore.getState();
    ui.reset();
    expect(useUiStore.getState().floatingBoardWidthPx).toBe(356);

    ui.setFloatingBoardWidthPx(220);
    expect(useUiStore.getState().floatingBoardWidthPx).toBe(300);
    ui.setFloatingBoardWidthPx(680);
    expect(useUiStore.getState().floatingBoardWidthPx).toBe(520);
    ui.setFloatingBoardWidthPx(412);
    expect(useUiStore.getState().floatingBoardWidthPx).toBe(412);

    ui.setBoardPlacement('floating');
    const router = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/local'] }),
    });
    const html = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(AppearanceSection),
      }),
    );
    expect(html).toContain('data-slot="settings-board-floating-sizing"');
    expect(html).toContain('data-slot="settings-board-height-range"');
    expect(html).toContain('data-slot="settings-board-width-value"');
    expect(html).toContain('412px');

    ui.reset();
    expect(useUiStore.getState().floatingBoardWidthPx).toBe(356);
  });

  it('实况看板：内嵌平铺、首卡调宽、分支直接打开变更而不重复文件列表', () => {
    useUiStore.getState().reset();
    const router = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/local'] }),
    });

    const embeddedTabHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(RightSideBoardTab),
      }),
    );
    expect(embeddedTabHtml).toContain('no-scrollbar');
    expect(embeddedTabHtml).toContain('data-board-surface="embedded"');

    const floatingProjectHtml = renderToStaticMarkup(
      React.createElement(ProjectContextCard, {
        git: { isGitRepo: true, branch: 'feat/live-board-v2', dirtyCount: 0, ahead: 0, behind: 0, summary: '工作树干净', workspaceRoleLabel: '独立工作区' },
        project: {
          name: 'VerdorDesktop',
          nodeLabel: '本机',
          workspaceRoleLabel: '独立工作区',
          branch: 'feat/live-board-v2',
          effectiveCwd: '/repo/VerdorDesktop',
          contextPercent: 42,
          harnessLabel: 'Claude',
          modelLabel: 'Sonnet 4.5',
          instructionFiles: ['AGENTS.md'],
          tokensLabel: '84k / 200k',
          costLabel: '$0.38',
          pendingApprovalCount: 0,
        },
        embedded: false,
        floatingWidthPx: 380,
      }),
    );
    expect(floatingProjectHtml).toContain('data-slot="floating-board-width-handle-left"');
    expect(floatingProjectHtml).not.toContain('data-slot="floating-board-width-handle-right"');
    expect(floatingProjectHtml).not.toContain('data-slot="floating-board-width-chip"');
    expect(floatingProjectHtml).not.toContain('Harness');

    const gitHtml = renderToStaticMarkup(
      React.createElement(GitStatusCard, {
        git: {
          isGitRepo: true,
          branch: 'feat/live-board-v2',
          summary: '4 个文件待提交',
          ahead: 2,
          behind: 1,
          dirtyCount: 4,
          workspaceRoleLabel: '特性分支',
        },
        paneIdx: 0,
        scope: { repos: [], focusRoot: '/repo/VerdorDesktop', projectName: 'VerdorDesktop', unmounted: false },
      }),
    );
    expect(gitHtml).toContain('data-slot="board-git-row"');
    expect(gitHtml).toContain('打开右侧变更清单');
    expect(gitHtml).not.toContain('4 个文件待提交');
    expect(gitHtml).not.toContain('data-slot="board-git-actions"');
    expect(gitHtml).not.toContain('> Diff<');

    const terminalsHtml = renderToStaticMarkup(
      React.createElement(TerminalsCard, {
        terminals: [
          {
            taskId: 't1',
            title: 'pnpm dev',
            command: 'pnpm dev',
            scope: 'agent',
            previewUrl: 'http://127.0.0.1:5173',
            previewPort: '5173',
            uptimeLabel: '5m',
            running: true,
          },
        ],
        paneIdx: 0,
        embedded: true,
      }),
    );
    expect(terminalsHtml).toContain(':5173');
    expect(terminalsHtml).not.toContain('Agent PTY');
    expect(terminalsHtml).not.toContain('User PTY');

    const statusHtml = renderToStaticMarkup(
      React.createElement(PluginStatusCard, {
        items: [],
        workspaceRoot: '/repo',
        embedded: true,
      }),
    );
    expect(statusHtml).not.toContain('board.status@v1');
  });

  it('悬浮看板独立占列与覆盖态均位于滚动条内侧，且时间轴滚动条保留防贴边右间隙', () => {
    expect(
      resolveFloatingBoardMetrics({
        placement: 'floating',
        chatAvailWidth: 1120,
        desktop: true,
        widthPx: 356,
        draftWidthPx: 400,
        rightSideRouteVisible: true,
      }),
    ).toEqual({
      layout: 'column',
      activeWidthPx: 400,
      columnReservePx: 400 + FLOATING_BOARD_RIGHT_GUTTER_PX,
    });

    expect(
      resolveFloatingBoardMetrics({
        placement: 'floating',
        chatAvailWidth: 820,
        desktop: true,
        widthPx: 500,
        rightSideRouteVisible: true,
      }),
    ).toEqual({
      layout: 'overlay',
      activeWidthPx: 460,
      columnReservePx: 0,
    });

    const ui = useUiStore.getState();
    ui.reset();
    ui.setBoardPlacement('floating');

    const router = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/local'] }),
    });

    const columnOverlayHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(FloatingBoardOverlay, {
          chatAvailWidth: 1100,
          desktop: true,
          placement: 'floating',
        }),
      }),
    );
    expect(columnOverlayHtml).toContain('data-board-layout="column"');
    expect(columnOverlayHtml).toContain('right-6');

    useUiStore.setState({ floatingBoardVisible: true, floatingOverlayHeightPct: 55 });
    const narrowOverlayHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(FloatingBoardOverlay, {
          chatAvailWidth: 820,
          desktop: true,
          placement: 'floating',
        }),
      }),
    );
    expect(narrowOverlayHtml).toContain('data-board-layout="overlay"');
    expect(narrowOverlayHtml).toContain('right-6');
    expect(narrowOverlayHtml).toContain('height:55%');
    expect(narrowOverlayHtml).not.toContain('floating-board-dock-btn');
    expect(narrowOverlayHtml).not.toContain('aria-label="悬浮看板高度"');
    expect(narrowOverlayHtml).not.toContain('上下拖拽调节覆盖高度');

    const timelineHtml = renderToStaticMarkup(
      React.createElement(ChatTimeline, {
        columnBoardReservePx: 380,
      }),
    );
    expect(timelineHtml).toContain('pr-2');
    expect(timelineHtml).toContain('verdor-floating-scrollbar');
    expect(timelineHtml).toContain('padding-right:396px');

    const chatPageHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(
          WorkbenchCorridorContext.Provider,
          {
            value: {
              chatAvailWidth: 1100,
              rightSideRouteVisible: true,
              floatingBoardColumnReservePx: 380,
            },
          },
          React.createElement(SessionChatPage, { sessionId: 'sess-1' }),
        ),
      }),
    );
    expect(chatPageHtml).toContain('data-slot="composer-bar"');
    expect(chatPageHtml).toContain('padding-right:404px');

    ui.reset();
  });
});
