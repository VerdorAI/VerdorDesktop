import * as React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

import { normalizeBackgroundTaskSummary, normalizeSessionSummary } from '@shared/types/index';
import { createVerdorRouter } from '@/app/routes';
import type { LiveBoardStatusItem } from '@/entities/live-overview';
import { createEmptySessionViewState } from '@/entities/timeline/types';
import { BoardCardsStack } from '@/features/right-side/board/BoardCardsStack';
import { DeliverablesCard } from '@/features/right-side/board/DeliverablesCard';
import { PluginStatusCard } from '@/features/right-side/board/PluginStatusCard';
import { ProjectContextCard } from '@/features/right-side/board/ProjectContextCard';
import { FloatingBoardOverlay } from '@/features/right-side/FloatingBoardOverlay';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeRouter() {
  return createVerdorRouter(undefined, {
    history: createMemoryHistory({ initialEntries: ['/nodes/local'] }),
  });
}

afterEach(() => {
  useTerminalStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.getState().reset();
  usePluginStore.setState({ boardStatusItems: [], boardStatusBySession: {} });
  useWorkspaceStore.setState({ workspaceRoot: '', canonicalRoots: {}, gitStatus: null, gitStatusByRoot: {} });
});

describe('实况看板 v2（独立模块化分卡、通栏 Bento 与覆盖态微缩胶囊）', () => {
  it('内嵌态按模块独立切开为素笺 Card，仅 1 张活动卡时满宽单列，2 张及以上启用 Bento 双列且彻底废除 columns-2', () => {
    const session = normalizeSessionSummary({
      sessionId: 'sess-bento',
      title: '看板重构',
      workspaceRoot: '/repo',
      effectiveCwd: '/repo',
    });
    useSessionStore.setState({
      activeSessionId: session.sessionId,
      view: { ...createEmptySessionViewState(), session },
    });
    useTerminalStore.getState().hydrateSessionTasks('sess-bento', [
      normalizeBackgroundTaskSummary({
        taskId: 'term-1',
        sessionId: 'sess-bento',
        workspaceRoot: '/repo',
        scope: 'TASK_SCOPE_SESSION',
        status: 'TASK_STATUS_RUNNING',
        title: '开发预览',
        command: 'vite --port 5173',
        category: 'TASK_CATEGORY_USER_PTY',
        kind: 'user_pty',
        cols: 80,
        rows: 24,
        exitCode: 0,
        viewportOwnerClientId: '',
        createdUnixMs: '1000',
        updatedUnixMs: '2000',
      }),
    ]);

    const router = makeRouter();
    const singleGroupHtml = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <BoardCardsStack embedded />
      </RouterContextProvider>,
    );
    expect(singleGroupHtml).toContain('board-card-embedded');
    expect(singleGroupHtml).toContain('data-slot="board-activity-grid"');
    expect(singleGroupHtml).not.toContain('columns-2');
    expect(singleGroupHtml).not.toContain('@min-[600px]:grid-cols-2');

    usePluginStore.setState({
      boardStatusItems: [
        {
          id: 'pr-1',
          pluginId: 'verdor-github',
          label: 'PR #100',
          value: '待审',
          tone: 'amber',
          detail: 'VerdorDesktop',
          actionId: '',
        },
      ],
    });
    const multiGroupHtml = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <BoardCardsStack embedded />
      </RouterContextProvider>,
    );
    expect(multiGroupHtml).toContain('@min-[600px]:grid-cols-2');
    expect(multiGroupHtml).toContain('data-slot="board-terminals-card"');
    expect(multiGroupHtml).toContain('data-slot="board-status-card"');
  });

  it('工作区首卡采用 3px 精密微刻轨，覆盖态透出微缩胶囊收束按钮', () => {
    const html = renderToStaticMarkup(
      <ProjectContextCard
        overlay
        onCollapseToPill={() => {}}
        project={{
          name: 'Verdor 工作区',
          nodeLabel: 'macbook.local',
          workspaceRoleLabel: '主仓库',
          branch: 'master',
          effectiveCwd: '/repo',
          contextPercent: 78,
          harnessLabel: 'Claude Code',
          modelLabel: 'Sonnet 4.5',
          instructionFiles: ['AGENTS.md'],
          tokensLabel: '156k / 200k',
          costLabel: '$0.85',
          pendingApprovalCount: 0,
        }}
      />,
    );
    expect(html).toContain('board-card-overlay');
    expect(html).toContain('data-slot="floating-board-collapse-pill-btn"');
    expect(html).toContain('data-context-severity="warning"');
    expect(html).toContain('width:78%');
  });

  it('覆盖态支持一键切换 36px 微缩实况胶囊，并在形态切换或会话启动时自动重置', () => {
    const ui = useUiStore.getState();
    ui.reset();
    ui.setBoardPlacement('floating');
    ui.setFloatingOverlayCompact(true);
    expect(useUiStore.getState().floatingOverlayCompact).toBe(true);

    const session = normalizeSessionSummary({
      sessionId: 'sess-pill',
      title: '微缩胶囊验证',
      workspaceRoot: '/repo',
      effectiveCwd: '/repo',
    });
    useSessionStore.setState({
      activeSessionId: session.sessionId,
      view: {
        ...createEmptySessionViewState(),
        session,
        contextWindow: {
          usedTokens: 76_000,
          maxTokens: 200_000,
          inputTokens: 50_000,
          outputTokens: 6_000,
          thoughtTokens: 0,
          cacheReadTokens: 20_000,
          cacheWriteTokens: 0,
          compacted: false,
        },
      },
    });

    const router = makeRouter();
    const compactHtml = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <FloatingBoardOverlay chatAvailWidth={820} desktop placement="floating" />
      </RouterContextProvider>,
    );
    expect(compactHtml).toContain('data-overlay-compact="true"');
    expect(compactHtml).toContain('data-slot="floating-board-compact-pill"');
    expect(compactHtml).toContain('38%');
    expect(compactHtml).not.toContain('data-slot="board-project-card"');

    // 切回宽屏占列态时自动忽略微缩胶囊，展示完整独立分卡栈
    const columnHtml = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <FloatingBoardOverlay chatAvailWidth={1120} desktop placement="floating" />
      </RouterContextProvider>,
    );
    expect(columnHtml).not.toContain('data-slot="floating-board-compact-pill"');
    expect(columnHtml).toContain('data-slot="board-project-card"');

    // 切换形态或会话启动自动复位纯内存临时态
    ui.applySessionStartBoard();
    expect(useUiStore.getState().floatingOverlayCompact).toBe(false);
  });

  it('PluginStatusCard 超出上限展示温和引导提示，DeliverablesCard 组头展示未读新版本数', () => {
    const items: LiveBoardStatusItem[] = Array.from({ length: 5 }, (_, i) => ({
      pluginId: 'verdor-github',
      id: `pr-${i}`,
      label: `PR #${i + 1}`,
      detail: 'VerdorDesktop',
      actionId: '',
      tone: 'primary',
      value: '待审',
      lifecycle: 'active',
    }));

    const truncatedHtml = renderToStaticMarkup(
      <PluginStatusCard items={items} workspaceRoot="/repo" statusLimit={3} />,
    );
    expect(truncatedHtml).toContain('data-slot="board-status-overflow-hint"');
    expect(truncatedHtml).toContain('另有 2 条活跃状态未展开');
    expect(truncatedHtml).toContain('调整上限');

    const fullHtml = renderToStaticMarkup(
      <PluginStatusCard items={items} workspaceRoot="/repo" statusLimit={5} />,
    );
    expect(fullHtml).not.toContain('data-slot="board-status-overflow-hint"');

    const delivHtml = renderToStaticMarkup(
      <DeliverablesCard
        paneIdx={0}
        items={[
          {
            id: 'art-1',
            artifactId: 'art-1',
            typeName: 'web',
            version: 3,
            seenVersion: 2,
            kind: 'html_prototype',
            relativePath: '',
            title: '实况看板 v2 原型',
            createdAtLabel: '刚刚',
            sizeLabel: '',
          },
        ]}
      />,
    );
    expect(delivHtml).toContain('1 新版本');
    expect(delivHtml).toContain('data-slot="board-deliverable-unread-dot"');
  });

  it('悬浮看板卡片无外部下投影且滚动槽延伸至最右缘透传滚动条交互', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/styles/globals.css'), 'utf8');
    const floatingBlocks = css.match(/(?:html:not\(\.dark\)\s+)?\.board-card-(?:floating|overlay)\s*\{[^}]*\}/g) ?? [];
    expect(floatingBlocks.length).toBeGreaterThanOrEqual(4);
    for (const block of floatingBlocks) {
      expect(block).not.toContain('--shadow-popover');
      expect(block).not.toContain('--shadow-float-panel');
    }

    const ui = useUiStore.getState();
    ui.reset();
    ui.setBoardPlacement('floating');
    const router = makeRouter();

    const columnHtml = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <FloatingBoardOverlay chatAvailWidth={1120} desktop placement="floating" />
      </RouterContextProvider>,
    );
    expect(columnHtml).toContain('data-slot="floating-board-overlay"');
    expect(columnHtml).toContain('right-6');
    expect(columnHtml).toContain('-mr-6');
    expect(columnHtml).toContain('overflow-x-hidden overflow-y-auto');
    expect(columnHtml).toContain('pointer-events-none');
    expect(columnHtml).toContain('data-board-embedded="false"');
    expect(columnHtml).toContain('pointer-events-auto');

    const overlayHtml = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <FloatingBoardOverlay chatAvailWidth={820} desktop placement="floating" />
      </RouterContextProvider>,
    );
    expect(overlayHtml).toContain('data-board-layout="overlay"');
    expect(overlayHtml).toContain('-mr-6');
    expect(overlayHtml).toContain('pr-[30px]');
    expect(overlayHtml).toContain('overflow-x-hidden overflow-y-auto');

    useUiStore.setState({ floatingBoardVisible: false });
    const hiddenHtml = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <FloatingBoardOverlay chatAvailWidth={1120} desktop placement="floating" />
      </RouterContextProvider>,
    );
    expect(hiddenHtml).not.toContain('pointer-events-auto');
  });
});
