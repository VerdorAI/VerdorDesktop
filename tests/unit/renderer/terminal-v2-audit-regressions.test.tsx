import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const proxy = (k: keyof HookDispatcher, orig: (...a: never[]) => unknown) =>
    ((...a: never[]) => (hookBridge.current ? (hookBridge.current[k] as (...x: never[]) => unknown)(...a) : orig(...a)));
  const wrapped = {
    ...actual,
    useState: proxy('useState', actual.useState as never),
    useMemo: proxy('useMemo', actual.useMemo as never),
    useCallback: proxy('useCallback', actual.useCallback as never),
    useRef: proxy('useRef', actual.useRef as never),
    useEffect: proxy('useEffect', actual.useEffect as never),
    useLayoutEffect: proxy('useEffect', actual.useLayoutEffect as never),
    useContext: proxy('useContext', actual.useContext as never),
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    return Object.assign((s?: (st: unknown) => unknown) => (s ? s(store.getState()) : store.getState()), store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type { VerdorClient } from '@shared/contracts/desktop-api';
import { normalizeBackgroundTaskSummary, normalizeHarnessCapabilities, normalizeSessionSummary, type BackgroundTaskSummary__Output } from '@shared/types/index';
import { buildTerminalTaskLabelDragDescriptor } from '@/components/label-drag';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { createEmptySessionViewState } from '@/entities/timeline/index';
import { buildPromptWithQuotes } from '@/features/composer/composerTriggers';
import { useComposerSubmit, type UseComposerSubmitResult } from '@/features/composer/useComposerSubmit';
import { BrowserDepthFrame } from '@/features/right-side/browser/BrowserDepthFrame';
import { RightSideCardHeader } from '@/features/right-side/RightSideCardHeader';
import { RightSideTerminalTab } from '@/features/right-side/RightSideTerminalTab';
import { TerminalsCard } from '@/features/right-side/board/TerminalsCard';
import { ReadOnlyScheduleViewport } from '@/features/terminal/ReadOnlyScheduleViewport';
import { VERDOR_XTERM_THEMES } from '@/features/terminal/xtermThemes';
import { XtermViewport } from '@/features/terminal/XtermViewport';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useAutomationStore } from '@/stores/automation.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { filterComposerQuotesForSession, useWorkspaceStore } from '@/stores/workspace.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function makeTask(overrides: Partial<BackgroundTaskSummary__Output> = {}): BackgroundTaskSummary__Output {
  return normalizeBackgroundTaskSummary({
    taskId: 'task-1', sessionId: 'sess-a', workspaceRoot: '/repo', kind: 'user_pty',
    scope: 'TASK_SCOPE_WORKSPACE', status: 'TASK_STATUS_RUNNING', command: 'pnpm dev', title: 'pnpm dev',
    exitCode: 0, hasExitCode: false, createdUnixMs: '1700000000000', updatedUnixMs: '1700000001000',
    viewportOwnerClientId: 'client-1', cols: 80, rows: 24, category: 'TASK_CATEGORY_USER_PTY',
    logFormat: 'TASK_LOG_FORMAT_ANSI_STREAM', sourceEngine: '', externalTaskId: '',
    statusReason: '', logSizeBytes: '0', logTruncated: false, ...overrides,
  });
}

function setupConnectedSession(sessionId = 'sess-a', root = '/repo') {
  useConnectionStore.setState((prev) => ({
    ...prev, focusedNodeId: 'node-a', activeNodeId: 'node-a',
    connection: { ...prev.connection, status: 'connected', clientId: 'client-1' },
  }));
  useSessionStore.setState((prev) => ({
    ...prev, activeSessionId: sessionId,
    view: { ...prev.view, session: { ...(prev.view.session ?? {}), sessionId, workspaceRoot: root, status: 'SESSION_STATUS_IDLE' } as never },
  }));
  useWorkspaceStore.setState((prev) => ({ ...prev, workspaceRoot: root }));
}

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useTerminalStore.getState().reset();
  useAutomationStore.getState().reset();
  useWorkspaceStore.setState({ composerQuotes: [], workspaceRoot: '' });
  useUiStore.getState().setRightOpen(false);
  useUiStore.getState().setRightSplit(false);
  useUiStore.getState().collapsePaneSheet(0);
  useUiStore.getState().collapsePaneSheet(1);
});

describe('Carbon 终端与浏览器审计回归验证（Q-01 ~ Q-17）', () => {
  it('Q-02 / Q-03 / Q-13: 终端与调度引用按会话隔离、原地去重刷新，且 mergeMentions 严格过滤虚拟协议 URI', () => {
    const id1 = useWorkspaceStore.getState().enqueueComposerQuote({
      filePath: 'terminal://t-1', startLine: 1, endLine: 3, snippet: 'old error line',
      label: 'pnpm dev', kind: 'code', sourceSessionId: 'sess-a',
    });
    const id2 = useWorkspaceStore.getState().enqueueComposerQuote({
      filePath: 'terminal://t-1', startLine: 5, endLine: 8, snippet: 'new output line',
      label: 'pnpm dev', kind: 'code', sourceSessionId: 'sess-a',
    });
    expect(id2).toBe(id1);

    const quotesA = filterComposerQuotesForSession(useWorkspaceStore.getState().composerQuotes, 'sess-a');
    expect(quotesA).toHaveLength(1);
    expect(quotesA[0]).toMatchObject({ snippet: 'new output line', endLine: 8 });
    expect(filterComposerQuotesForSession(useWorkspaceStore.getState().composerQuotes, 'sess-b')).toHaveLength(0);

    const schedQuote = {
      id: 'q-sched', filePath: 'schedule://sched-1', startLine: 1, endLine: 2,
      snippet: 'Rule: */5 * * * *', label: '每 5 分钟巡检', kind: 'code' as const, sourceSessionId: 'sess-a',
    };
    const fileQuote = {
      id: 'q-file', filePath: 'src/index.ts', startLine: 10, endLine: 12,
      snippet: 'export const ok = true;', label: 'index.ts', kind: 'code' as const, sourceSessionId: 'sess-a',
    };
    const { finalPrompt, mergeMentions } = buildPromptWithQuotes('', [quotesA[0], schedQuote, fileQuote]);
    expect(mergeMentions(['README.md'])).toEqual(['README.md', 'src/index.ts']);
    expect(finalPrompt).toContain('new output line');
    expect(finalPrompt).toContain('Rule: */5 * * * *');

    const schedDrag = buildTerminalTaskLabelDragDescriptor({
      sourceId: 'src-sched', paneKey: 'pane-0', taskId: 'sched-1', groupKey: 'schedule',
      title: '巡检', leadingIcon: 'repeat', isSchedule: true, quotedToast: '已引用',
    });
    expect(schedDrag.chipPayload.targetKey).toBe('schedule://sched-1');
    expect(schedDrag.chipPayload.terminalTask).toMatchObject({ isSchedule: true, quotedToast: '已引用' });
  });

  it('Q-01: 空输入框仅拖入 kind=code 终端引用时，useComposerSubmit 允许直接发送且不泄露 terminal:// 到 mentions', async () => {
    const sid = 'sess-code-quote';
    const sendSessionCommand = vi.fn<(req: unknown) => Promise<unknown>>(async () => ({
      status: 'COMMAND_ACK_STATUS_ACCEPTED', message: '', turnId: 'turn-q1',
    }));
    setVerdorClientForTests({ sendSessionCommand } as unknown as VerdorClient);
    const session = normalizeSessionSummary({
      sessionId: sid, title: 'Code Quote', workspaceRoot: '/repo', effectiveCwd: '/repo',
      harnessKind: 'HARNESS_KIND_BAMBOO', providerId: 'bamboo',
      harnessCapabilities: normalizeHarnessCapabilities({ daemonFollowUp: true, supportsSteer: true, supportsFollowUp: true }),
    });
    useSessionStore.setState({ activeSessionId: sid, sessions: [session], view: { ...createEmptySessionViewState(), session } });
    useWorkspaceStore.getState().enqueueComposerQuote({
      filePath: 'terminal://pty-err', startLine: 10, endLine: 12,
      snippet: 'Error: EADDRINUSE :5173', label: 'pnpm dev', kind: 'code', sourceSessionId: sid,
    });

    let hook!: UseComposerSubmitResult;
    function SubmitHost() {
      hook = useComposerSubmit({
        draftMarkup: '', externalFiles: [], setDraftWithSync: vi.fn(),
        effectiveSessionId: sid, effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO', isTurnRunning: false,
        capabilitySummary: evaluateHarnessCapabilities(null), closePopovers: vi.fn(),
      });
      return null;
    }
    renderToStaticMarkup(React.createElement(SubmitHost));
    expect(await hook.handleSubmit()).toBe('sent');
    expect(sendSessionCommand).toHaveBeenCalledTimes(1);
    const req = sendSessionCommand.mock.calls[0]?.[0] as
      | { submitTurn?: { prompt?: string; mentions?: string[] }; deliverTurn?: { content?: { prompt?: string; mentions?: string[] } } }
      | undefined;
    const content = req?.deliverTurn?.content ?? req?.submitTurn;
    expect(content?.prompt).toContain('Error: EADDRINUSE :5173');
    expect(content?.mentions).toEqual([]);
  });

  it('Q-06 / Q-11 / Q-16: 删任务防复活、关最后一条自动收起 Sheet，跨节点状态写回不污染活跃节点', async () => {
    let resolveList!: (tasks: BackgroundTaskSummary__Output[]) => void;
    const staleListPromise = new Promise<BackgroundTaskSummary__Output[]>((resolve) => { resolveList = resolve; });
    const tUser = makeTask({ taskId: 'u-del', scope: 'TASK_SCOPE_WORKSPACE', workspaceRoot: '/repo' });
    const tKeep = makeTask({ taskId: 'u-keep', scope: 'TASK_SCOPE_WORKSPACE', workspaceRoot: '/repo' });

    setVerdorClientForTests({
      listBackgroundTasks: vi.fn(() => staleListPromise),
      deleteBackgroundTaskHistory: vi.fn(async () => ({ deleted: true })),
    } as unknown as VerdorClient);

    useTerminalStore.setState({ tasks: [tUser, tKeep], activeTaskId: 'u-del' });
    const inFlightRefresh = useTerminalStore.getState().refreshWorkspaceTasks('/repo');
    await useTerminalStore.getState().deleteTaskHistory('u-del');
    resolveList([tUser, tKeep]);
    await inFlightRefresh;

    useTerminalStore.getState().upsertSessionTask(tUser);
    useTerminalStore.getState().applyBackgroundTaskNotice({
      taskId: 'u-del', sessionId: 'sess-a', status: 'TASK_STATUS_EXITED',
    });
    expect(useTerminalStore.getState().tasks.map((item) => item.taskId)).toEqual(['u-keep']);

    // Q-11: 删除最后一条历史任务后自动收起覆盖式 Sheet
    setupConnectedSession('sess-a', '/repo');
    const lastHist = makeTask({
      taskId: 'hist-last', status: 'TASK_STATUS_EXITED', category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
    });
    useTerminalStore.setState({ tasks: [lastHist], activeTaskId: 'hist-last' });
    useUiStore.getState().setRightOpen(true);
    useUiStore.getState().openModuleInPane(0, 'terminal');
    useUiStore.getState().selectItemForSheet(0, 'hist-last');
    const tab = mountHookHarness(hookBridge, RightSideTerminalTab, { paneIdx: 0, visible: true });
    const removeBtn = findElement(tab.getTree(), (el) => el.props?.['data-slot'] === 'terminal-toolbar-remove');
    expect(removeBtn).not.toBeNull();
    (removeBtn!.props.onClick as () => void)();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useTerminalStore.getState().tasks).toHaveLength(0);
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    tab.unmount();

    // Q-16: 跨节点 setSearchOpen / toggleScrollPaused / setAgentInputUnlocked 定向写入 node-b 分桶
    useTerminalStore.getState().projectNode('node-a');
    useTerminalStore.getState().setSearchOpen('auth-task', true, 'node-b');
    useTerminalStore.getState().toggleScrollPaused('auth-task', 'node-b');
    useTerminalStore.getState().setAgentInputUnlocked('auth-task', true, 'node-b');
    const st = useTerminalStore.getState();
    expect(st.searchOpenByTaskId['auth-task']).toBeUndefined();
    expect(st.byNode['node-b']?.searchOpenByTaskId['auth-task']).toBe(true);
    expect(st.byNode['node-b']?.scrollPausedTaskIds['auth-task']).toBe(true);
    expect(st.byNode['node-b']?.unlockedAgentTaskIds['auth-task']).toBe(true);
  });

  it('Q-08: BrowserDepthFrame 原生受控活跃时抑制重复 DOM 辉光，并保持无内边框 p-1 + rounded-lg 同心呼吸边', () => {
    const suppressedHtml = renderToStaticMarkup(
      <BrowserDepthFrame mode="agent_controlled" suppressDomGlow><div>native</div></BrowserDepthFrame>,
    );
    expect(suppressedHtml).toContain('data-dof-mode="agent_controlled"');
    expect(suppressedHtml).toContain('data-dom-glow-suppressed="true"');
    expect(suppressedHtml).toContain('p-1');
    expect(suppressedHtml).toContain('border-0 rounded-lg');
    expect(suppressedHtml).not.toContain('verdor-browser-dof-viewport');

    const webHtml = renderToStaticMarkup(
      <BrowserDepthFrame mode="agent_controlled" suppressDomGlow={false}><div>web</div></BrowserDepthFrame>,
    );
    expect(webHtml).toContain('verdor-browser-dof-viewport');
  });

  it('Q-10 / Q-15: RightSideCardHeader 桌面端终端 Sheet 去重外层 >>，移动端正确命中会话 AI 任务标题', () => {
    setupConnectedSession('sess-a', '/repo');
    const aiTask = makeTask({
      taskId: 'ai-session-1', sessionId: 'sess-a', scope: 'TASK_SCOPE_SESSION',
      title: '智能体编译任务', command: 'cargo build', category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
    });
    useTerminalStore.getState().hydrateSessionTasks('sess-a', [aiTask]);
    useUiStore.getState().openModuleInPane(0, 'terminal');
    useUiStore.getState().selectItemForSheet(0, 'ai-session-1');
    const pane = useUiStore.getState().panes[0];
    const commonProps = {
      paneIdx: 0 as const, pane, effectiveActiveTab: 'terminal' as const, registeredPluginSlots: [],
      activePluginSlot: null, inlineDetail: false, canSplit: false, rightSplit: false,
      headerTitleRef: React.createRef<HTMLDivElement>(),
      setRightSplit: () => {}, setRightOpen: () => {}, collapsePaneSheet: () => {},
    };

    const desktopHeader = renderToStaticMarkup(
      React.createElement(RightSideCardHeader, { ...commonProps, isMobileViewport: false, isMobileFullscreenSheet: false }),
    );
    // 终端与浏览器桌面端豁免外层副标题栏，同时统一承载右上角标准四项（含全屏 ⤢ 与收起详情 >>）
    expect(desktopHeader).toContain('data-slot="file-preview-maximize-btn"');
    expect(desktopHeader).toContain('aria-label="收起详情"');
    expect(desktopHeader).not.toContain('data-sheet-header-bar="0"');

    const browserDesktopHeader = renderToStaticMarkup(
      React.createElement(RightSideCardHeader, {
        ...commonProps,
        pane: { ...pane, activeTab: 'browser' },
        effectiveActiveTab: 'browser',
        isMobileViewport: false,
        isMobileFullscreenSheet: false,
      }),
    );
    expect(browserDesktopHeader).not.toContain('data-sheet-header-bar="0"');
    expect(browserDesktopHeader).toContain('data-slot="file-preview-maximize-btn"');
    expect(browserDesktopHeader).toContain('aria-label="收起详情"');

    const mobileHeader = renderToStaticMarkup(
      React.createElement(RightSideCardHeader, { ...commonProps, isMobileViewport: true, isMobileFullscreenSheet: true }),
    );
    expect(mobileHeader).toContain('智能体编译任务');
  });

  it('Q-09 / Q-14 / Q-16 / Q-17: 双分栏独立选终端、同任务副分栏禁 ResizePty、Xterm 避让搜索框与调度暂停态同步', () => {
    setupConnectedSession('sess-a', '/repo');
    const t1 = makeTask({ taskId: 'u-1', title: '前端服务', command: 'pnpm dev' });
    const t2 = makeTask({ taskId: 'u-2', title: '后端服务', command: 'go run .' });
    useTerminalStore.setState({ tasks: [t1, t2], activeTaskId: 'u-1' });
    useUiStore.getState().setRightOpen(true);
    useUiStore.getState().setRightSplit(true);
    useUiStore.getState().openModuleInPane(0, 'terminal');
    useUiStore.getState().selectItemForSheet(0, 'u-1');
    useUiStore.getState().openModuleInPane(1, 'terminal');
    useUiStore.getState().selectItemForSheet(1, 'u-2');

    const pane0Html = renderToStaticMarkup(React.createElement(RightSideTerminalTab, { paneIdx: 0, visible: true }));
    const pane1Html = renderToStaticMarkup(React.createElement(RightSideTerminalTab, { paneIdx: 1, visible: true }));
    expect(pane0Html).toContain('title="前端服务"');
    expect(pane1Html).toContain('title="后端服务"');
    expect(pane0Html).toContain('transition-[transform,height,width,opacity]');

    useUiStore.getState().selectItemForSheet(1, 'u-1');
    const dupPane1 = mountHookHarness(hookBridge, RightSideTerminalTab, { paneIdx: 1, visible: true });
    const dupViewport = findElement(
      dupPane1.getTree(),
      (el) => el.type === XtermViewport && (el.props.task as BackgroundTaskSummary__Output)?.taskId === 'u-1',
    );
    expect(dupViewport?.props.allowRemoteResize).toBe(false);
    dupPane1.unmount();

    useTerminalStore.getState().setSearchOpen('u-1', true);
    const xtermHtml = renderToStaticMarkup(
      React.createElement(XtermViewport, { task: { ...t1, logTruncated: true }, visible: true, canAttach: true, logTruncated: true }),
    );
    expect(xtermHtml).toContain('pt-10');
    expect(xtermHtml).toContain('data-slot="terminal-log-truncated"');
    expect(xtermHtml).toContain('top-12');

    useAutomationStore.getState().upsertSchedule({
      scheduleId: 'auto-1', name: '定时巡检', prompt: '检查构建', triggerKind: 'cron',
      cronExpr: '*/5 * * * *', enabled: false, projectId: '', workspaceRoot: '/repo',
      sessionId: 'sess-a', createdUnixMs: '1', updatedUnixMs: '2',
    } as never, 'node-a');
    const schedHtml = renderToStaticMarkup(
      React.createElement(ReadOnlyScheduleViewport, {
        connected: true, sessionId: 'sess-a',
        task: makeTask({
          taskId: 'sched-paused', category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
          logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE', status: 'TASK_STATUS_SCHEDULED',
          scheduleMeta: {
            automationId: 'auto-1', kind: 'cron', expression: '*/5 * * * *', recurring: true,
            nextFireUnixMs: '0', fireCount: 3, maxIterations: 0, promptSummary: '检查构建',
          } as never,
        }),
      }),
    );
    expect(schedHtml).toContain('已暂停');
  });

  it('Q-05: 看板 TerminalsCard 点击打开终端同步展开右侧终端 Sheet 并定位对应任务', () => {
    setupConnectedSession('sess-a', '/repo');
    useTerminalStore.setState({ tasks: [makeTask({ taskId: 'u-board', title: '看板终端' })], activeTaskId: null });
    useUiStore.getState().setRightOpen(true);
    useUiStore.getState().openModuleInPane(0, 'board');

    const card = mountHookHarness(hookBridge, TerminalsCard, {
      paneIdx: 0,
      terminals: [{
        taskId: 'u-board', title: '看板终端', command: 'pnpm dev', status: 'running', uptimeLabel: '1m',
        category: 'TASK_CATEGORY_USER_PTY', sourceEngine: '', readOnly: false,
        canStopDirectly: true, canRequestAgentStop: false,
      } as never],
    });
    const rowEl = findElement(
      card.getTree(),
      (el) => typeof el.type === 'function' && (el.props?.item as { taskId?: string } | undefined)?.taskId === 'u-board',
    );
    const rowTree = (rowEl!.type as (p: unknown) => React.ReactNode)(rowEl!.props);
    const activityEl = findElement(rowTree, (el) => typeof el.props?.onOpen === 'function');
    (activityEl!.props.onOpen as () => void)();

    expect(useTerminalStore.getState().activeTaskId).toBe('u-board');
    expect(useUiStore.getState().panes[0]).toMatchObject({ activeTab: 'terminal', sheetOpen: true, selectedItemPath: 'u-board' });
    card.unmount();
  });

  it('终端四套主题均透明化 overviewRulerBorder（消除滚动条左侧 1px 竖线），且 terminal-xterm-host 零内边距防止 FitAddon 侵入滚动条槽', () => {
    for (const palette of ['moon', 'qinqi'] as const) {
      for (const tone of ['dark', 'light'] as const) {
        expect(VERDOR_XTERM_THEMES[palette][tone].overviewRulerBorder).toBe('#00000000');
      }
    }
    const html = renderToStaticMarkup(
      React.createElement(XtermViewport, { task: makeTask({ taskId: 'fit-pad-1' }), visible: true, canAttach: true }),
    );
    const hostMatch = html.match(/<div[^>]*data-slot="terminal-xterm-host"[^>]*>/);
    expect(hostMatch?.[0]).toBeTruthy();
    expect(hostMatch?.[0]).not.toMatch(/\b(?:p|pl|pr|pt|pb|px|py)-/);
  });
});
