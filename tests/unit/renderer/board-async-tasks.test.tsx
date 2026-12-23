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

import { BOARD_CARD_ORDER } from '@shared/board-preferences';
import {
  normalizeBackgroundTaskSummary,
  normalizeSessionSummary,
  type BackgroundTaskSummary__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import { createVerdorRouter } from '@/app/routes';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview';
import { createEmptySessionViewState } from '@/entities/timeline/types';
import { BoardCardsStack } from '@/features/right-side/board/BoardCardsStack';
import { BoardTerminalRow, TerminalsCard } from '@/features/right-side/board/TerminalsCard';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeTask(
  overrides: Partial<BackgroundTaskSummary__Output> & { taskId: string },
): BackgroundTaskSummary__Output {
  return normalizeBackgroundTaskSummary({
    sessionId: 'sess-1',
    workspaceRoot: '/repo',
    scope: 'TASK_SCOPE_SESSION',
    status: 'TASK_STATUS_RUNNING',
    title: overrides.taskId,
    kind: '',
    command: 'echo ok',
    cols: 100,
    rows: 30,
    exitCode: 0,
    viewportOwnerClientId: '',
    createdUnixMs: '1000',
    updatedUnixMs: '4000',
    ...overrides,
  });
}

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return normalizeSessionSummary({
    sessionId: 'sess-1',
    title: '协作会话',
    workspaceRoot: '/repo',
    effectiveCwd: '/repo',
    harnessKind: 'HARNESS_KIND_ACP',
    providerId: 'gemini',
    controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    ...overrides,
  });
}

afterEach(() => {
  useTerminalStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.getState().reset();
  usePluginStore.setState({ boardStatusItems: [] });
  useWorkspaceStore.setState({ workspaceRoot: '', canonicalRoots: {}, gitStatus: null, gitStatusByRoot: {} });
});

describe('实况看板终端组异步任务、定时调度与只读硬锁（Stage 4A）', () => {
  it('保持四组冻结骨架，空分组不挂载，BoardCardsStack 合并 sessionTasks 并透传助手显示名', () => {
    expect(BOARD_CARD_ORDER).toEqual(['agents', 'terminals', 'status', 'deliverables']);
    expect(useUiStore.getState().boardCardOrder).toEqual(['agents', 'terminals', 'status', 'deliverables']);

    const session = makeSession({ providerId: 'gemini', harnessKind: 'HARNESS_KIND_ACP' });
    useSessionStore.setState({
      activeSessionId: session.sessionId,
      view: { ...createEmptySessionViewState(), session },
    });
    useConnectionStore.setState({
      connection: {
        ...useConnectionStore.getState().connection,
        status: 'connected',
        harnesses: [{ id: 'gemini', kind: 'HARNESS_KIND_ACP', displayName: 'Gemini', available: true } as never],
      },
    });
    useTerminalStore.getState().hydrateSessionTasks('sess-1', [
      makeTask({
        taskId: 'ext-acp-1',
        title: '持续构建监视',
        command: 'pnpm build --watch',
        category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
        sourceEngine: 'acp',
      }),
    ]);

    const router = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/local'] }),
    });
    const html = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <BoardCardsStack embedded />
      </RouterContextProvider>,
    );

    expect(html).toContain('data-slot="board-project-card"');
    expect(html).toContain('data-slot="board-terminals-card"');
    expect(html).not.toContain('data-slot="board-agents-card"');
    expect(html).not.toContain('data-slot="board-status-card"');
    expect(html).not.toContain('data-slot="board-deliverables-card"');
    expect(html.match(/data-board-key="/g)).toHaveLength(1);
    expect(html).toContain('Gemini · 后台任务');
    expect(html).toContain('data-slot="board-terminal-readonly-lock"');
    expect(html).not.toContain('data-slot="board-terminal-stop-btn"');
    expect(html).not.toMatch(/\bACP\b/);
    expect(html).not.toContain('ACP_HOSTED_TERMINAL');
  });

  it('合并工作区任务与 sessionTasks 去重，涵盖 USER_PTY、托管终端、Monitor、Automation 与 UNKNOWN', () => {
    const view = { ...createEmptySessionViewState(), session: makeSession() };
    const wsUserPty = makeTask({
      taskId: 'ws-pty-1',
      scope: 'TASK_SCOPE_WORKSPACE',
      sessionId: '',
      category: 'TASK_CATEGORY_USER_PTY',
      kind: 'user_pty',
      title: '本地开发服',
      command: 'vite --port 5173',
      detectedLocalUrl: 'http://127.0.0.1:5173',
      updatedUnixMs: '3000',
    });
    const otherWsTask = makeTask({
      taskId: 'ws-other',
      scope: 'TASK_SCOPE_WORKSPACE',
      workspaceRoot: '/other-repo',
      sessionId: '',
    });
    const staleDup = makeTask({
      taskId: 'ext-mon-1',
      title: '旧版本监听',
      category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
      kind: 'monitor',
      sourceEngine: 'claude-code',
      updatedUnixMs: '2000',
    });
    const freshMonitor = makeTask({
      taskId: 'ext-mon-1',
      title: '测试日志监听',
      command: 'tail -f app.log',
      category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
      kind: 'monitor',
      sourceEngine: 'claude-code',
      updatedUnixMs: '5000',
    });
    const hostedTerminal = makeTask({
      taskId: 'hosted-1',
      title: '集成测试服务',
      command: 'pnpm test:watch',
      category: 'TASK_CATEGORY_ACP_HOSTED_TERMINAL',
      sourceEngine: 'acp',
      updatedUnixMs: '6000',
    });
    const automationProj = makeTask({
      taskId: 'auto_sched_1',
      title: '每日构建巡检',
      category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
      logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE',
      sourceEngine: 'automation',
      kind: 'automation',
      status: 'TASK_STATUS_SCHEDULED',
      scheduleMeta: {
        kind: 'cron', expression: '0 9 * * 1-5', timezone: 'Asia/Shanghai',
        promptSummary: '巡检主干', recurring: true, durable: true,
        nextFireUnixMs: '0', fireCount: 3, maxIterations: 0, automationId: 'sched_1',
      },
    });
    const unknownHistory = makeTask({
      taskId: 'unk-1',
      title: '旧后台编译',
      command: 'cargo build',
      category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
      sourceEngine: 'antigravity',
      status: 'TASK_STATUS_UNKNOWN',
      statusReason: 'daemon_restarted',
      exitCode: 0,
      hasExitCode: false,
      updatedUnixMs: '4500',
    });

    const { terminals } = selectLiveOverviewSnapshot({
      view,
      workspaceRoot: '/repo',
      tasks: [wsUserPty, otherWsTask, staleDup],
      sessionTasks: [freshMonitor, hostedTerminal, automationProj, unknownHistory],
      sessionId: 'sess-1',
      sessionWritable: false,
      sessionProviderLabel: 'Gemini',
      now: 10000,
    });

    expect(terminals.map((t) => t.taskId)).toEqual(['ws-pty-1', 'ext-mon-1', 'hosted-1', 'auto_sched_1', 'unk-1']);
    const byId = Object.fromEntries(terminals.map((t) => [t.taskId, t]));
    expect(byId['ws-pty-1']).toMatchObject({
      category: 'TASK_CATEGORY_USER_PTY', active: true, running: true, outcome: 'running',
      readOnly: false, canStopDirectly: true, sourceLabel: '', previewPort: '5173', previewUrl: 'http://127.0.0.1:5173',
    });
    expect(byId['ext-mon-1']).toMatchObject({
      title: '测试日志监听', category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', isMonitor: true,
      readOnly: true, canStopDirectly: false, sourceLabel: 'Claude Code',
      capabilities: { canWriteInput: false, canResizeViewport: false, canStopDirectly: false, canRequestAgentStop: false },
    });
    expect(byId['hosted-1']).toMatchObject({
      category: 'TASK_CATEGORY_ACP_HOSTED_TERMINAL', readOnly: true, canStopDirectly: true, sourceLabel: 'Gemini',
    });
    expect(byId['auto_sched_1']).toMatchObject({
      category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER', logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE',
      active: true, running: true, outcome: 'scheduled', readOnly: true, canStopDirectly: false,
      sourceLabel: '自动化', scheduleSummary: '0 9 * * 1-5', hasExitCode: false, exitCode: undefined,
    });
    expect(byId['unk-1']).toMatchObject({
      active: false, running: false, outcome: 'unknown', readOnly: true, canStopDirectly: false,
      hasExitCode: false, exitCode: undefined, statusReason: 'daemon_restarted', sourceLabel: 'Antigravity',
    });
  });

  it('能力门控：外部异步与定时计划绝不渲染停止按钮并展示只读锁，USER_PTY 与托管终端保留停止按钮', () => {
    const view = { ...createEmptySessionViewState(), session: makeSession() };
    const { terminals } = selectLiveOverviewSnapshot({
      view,
      workspaceRoot: '/repo',
      tasks: [
        makeTask({
          taskId: 'user-1', scope: 'TASK_SCOPE_WORKSPACE', sessionId: '',
          category: 'TASK_CATEGORY_USER_PTY', title: '本地 Shell', command: 'vite --port 5173',
        }),
      ],
      sessionTasks: [
        makeTask({ taskId: 'hosted-run', category: 'TASK_CATEGORY_ACP_HOSTED_TERMINAL', sourceEngine: 'acp', title: '托管构建' }),
        makeTask({ taskId: 'ext-run', category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', kind: 'monitor', sourceEngine: 'claude-code', title: '后台监听' }),
        makeTask({
          taskId: 'sched-run', category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER', sourceEngine: 'codex',
          title: '周期巡检', status: 'TASK_STATUS_SCHEDULED',
          scheduleMeta: {
            kind: 'cron', expression: '*/5 * * * *', timezone: 'UTC', promptSummary: '',
            recurring: true, durable: false, nextFireUnixMs: '0', fireCount: 0, maxIterations: 0, automationId: '',
          },
        }),
      ],
      sessionProviderLabel: 'Gemini',
      now: 12000,
    });

    const html = renderToStaticMarkup(<TerminalsCard terminals={terminals} paneIdx={0} />);
    expect(html).toContain('aria-label="停止 本地 Shell"');
    expect(html).toContain('aria-label="停止 托管构建"');
    expect(html).toContain(':5173');
    expect(html).not.toContain('aria-label="停止 后台监听"');
    expect(html).not.toContain('aria-label="停止 周期巡检"');
    expect(html.match(/data-slot="board-terminal-stop-btn"/g)).toHaveLength(2);
    expect(html.match(/data-slot="board-terminal-readonly-lock"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="只读记录"');
    expect(html).toContain('本地终端');
    expect(html).toContain('Gemini · 后台任务');
    expect(html).toContain('Claude Code · 后台任务');
    expect(html).toContain('Codex · */5 * * * *');
  });

  it('零工程黑话校验：sourceEngine 为 acp 渲染 HTML 中绝不出现 ACP / ACP_HOSTED_TERMINAL / SIGKILL', () => {
    const view = { ...createEmptySessionViewState(), session: makeSession({ providerId: 'acp' }) };
    const acpTasks = [
      makeTask({ taskId: 't-hosted', title: '后台服务', command: 'node server.js', category: 'TASK_CATEGORY_ACP_HOSTED_TERMINAL', sourceEngine: 'acp' }),
      makeTask({ taskId: 't-ext', title: '异步扫描', command: 'pnpm lint', category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', sourceEngine: 'acp' }),
    ];

    const withLabel = selectLiveOverviewSnapshot({ view, sessionTasks: acpTasks, sessionId: 'sess-1', sessionProviderLabel: 'Gemini', now: 9000 });
    const fallbackOnly = selectLiveOverviewSnapshot({ view, sessionTasks: acpTasks, sessionId: 'sess-1', sessionProviderLabel: 'ACP', now: 9000 });

    const htmlWithLabel = renderToStaticMarkup(<TerminalsCard terminals={withLabel.terminals} paneIdx={0} />);
    const htmlFallback = renderToStaticMarkup(<TerminalsCard terminals={fallbackOnly.terminals} paneIdx={0} />);

    expect(htmlWithLabel).toContain('Gemini · 后台任务');
    expect(htmlFallback).toContain('智能体 · 后台任务');
    for (const html of [htmlWithLabel, htmlFallback]) {
      expect(html).not.toMatch(/\bACP\b/);
      expect(html).not.toContain('ACP_HOSTED_TERMINAL');
      expect(html).not.toContain('SIGKILL');
      expect(html).not.toContain('disableStdin');
      expect(html).not.toContain('TaskCapabilities');
    }
  });

  it('SCHEDULED 显示在活动区，UNKNOWN 归入默认收起的已完成区且不误显退出码 0', () => {
    const view = { ...createEmptySessionViewState(), session: makeSession() };
    const { terminals } = selectLiveOverviewSnapshot({
      view,
      sessionTasks: [
        makeTask({
          taskId: 'sched-active', title: '每 5 分钟同步', category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
          sourceEngine: 'claude-code', status: 'TASK_STATUS_SCHEDULED',
          scheduleMeta: {
            kind: 'cron', expression: '*/5 * * * *', timezone: 'UTC', promptSummary: '',
            recurring: true, durable: false, nextFireUnixMs: '0', fireCount: 1, maxIterations: 0, automationId: '',
          },
        }),
        makeTask({
          taskId: 'unk-restart', title: '重启前编译任务', command: 'pnpm build',
          category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', sourceEngine: 'antigravity',
          status: 'TASK_STATUS_UNKNOWN', statusReason: 'daemon_restarted', exitCode: 0, hasExitCode: false,
        }),
        makeTask({
          taskId: 'unk-closed', title: '断连前监听任务', command: 'pnpm watch',
          category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', sourceEngine: 'codex',
          status: 'TASK_STATUS_UNKNOWN', statusReason: 'harness_closed', exitCode: 0, hasExitCode: false,
        }),
      ],
      sessionId: 'sess-1',
      now: 10000,
    });

    const cardHtml = renderToStaticMarkup(<TerminalsCard terminals={terminals} paneIdx={0} />);
    expect(cardHtml).toContain('每 5 分钟同步');
    expect(cardHtml).toContain('等待中');
    expect(cardHtml).toContain('bg-lapis/10 text-lapis');
    expect(cardHtml).toContain('data-slot="board-completed"');
    expect(cardHtml).toContain('aria-expanded="false"');
    expect(cardHtml).not.toContain('重启前编译任务');
    expect(cardHtml).not.toContain('断连前监听任务');

    // 验证 UNKNOWN 条目在真实 BoardTerminalRow 展开渲染时呈现自然原因与只读锁，绝不误显退出码 0
    const unkRestart = terminals.find((item) => item.taskId === 'unk-restart')!;
    const unkClosed = terminals.find((item) => item.taskId === 'unk-closed')!;
    const restartHtml = renderToStaticMarkup(<BoardTerminalRow item={unkRestart} paneIdx={0} now={10000} onStop={vi.fn()} />);
    const closedHtml = renderToStaticMarkup(<BoardTerminalRow item={unkClosed} paneIdx={0} now={10000} onStop={vi.fn()} />);

    expect(restartHtml).toContain('状态未知');
    expect(restartHtml).toContain('bg-muted text-muted-foreground');
    expect(restartHtml).toContain('Antigravity · 后台任务 · 服务曾重启');
    expect(restartHtml).toContain('data-slot="board-terminal-readonly-lock"');
    expect(restartHtml).not.toContain('data-slot="board-terminal-stop-btn"');
    expect(restartHtml).not.toContain('退出码 0');
    expect(closedHtml).toContain('Codex · 后台任务 · 连接已关闭');
    expect(closedHtml).not.toContain('退出码 0');
  });
});
