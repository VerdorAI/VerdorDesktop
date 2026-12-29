import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { normalizeBackgroundTaskSummary, type BackgroundTaskSummary__Output, type SendSessionCommandInput, type SerializedBackgroundTaskHistory } from '@shared/types/index';
import { findElement, mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const xtermSpies = vi.hoisted(() => ({
  created: [] as Array<{
    options: Record<string, unknown>;
    writes: string[]; resets: number; scrolls: number[]; onDataCalls: number;
    onDataHandlers: Array<(data: string) => void>;
    buffer: { active: { type: string; baseY: number; viewportY: number; cursorY: number; length: number } };
  }>,
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      if (name === 'useDeferredValue') {
        return [name, (...args: unknown[]) => (bridge.current ? args[0] : Reflect.apply(original as (...a: unknown[]) => unknown, null, args))];
      }
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context)$/.test(key)) {
        return [name, original];
      }
      return [name, (...args: unknown[]) => Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, args)];
    }),
  );
  return { ...hooks, default: hooks };
});

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  function create(init?: unknown): unknown {
    if (!init) return create;
    const store = actual.create(init as never);
    return Object.assign((select = (state: unknown) => state) => select(store.getState()), store);
  }
  return { ...actual, create };
});

vi.mock('@xterm/xterm', () => {
  class FakeTerminal {
    options: Record<string, unknown>;
    cols = 100; rows = 30; unicode = { activeVersion: '6' };
    buffer = { active: { type: 'normal', baseY: 120, viewportY: 20, cursorY: 0, length: 150, getLine: () => null } };
    private record: (typeof xtermSpies.created)[number];
    constructor(opts: Record<string, unknown>) {
      this.options = { ...opts };
      this.record = { options: this.options, writes: [], resets: 0, scrolls: [], onDataCalls: 0, onDataHandlers: [], buffer: this.buffer };
      xtermSpies.created.push(this.record);
    }
    loadAddon() {} open() {} attachCustomKeyEventHandler() {}
    onData(cb: (data: string) => void) { this.record.onDataCalls += 1; this.record.onDataHandlers.push(cb); return { dispose: () => {} }; }
    write(data: Uint8Array | string, cb?: () => void) {
      this.record.writes.push(typeof data === 'string' ? data : new TextDecoder().decode(data));
      this.buffer.active.baseY += 50;
      cb?.();
    }
    reset() { this.record.resets += 1; this.buffer.active.baseY = 0; this.buffer.active.viewportY = 0; }
    scrollToLine(line: number) { this.record.scrolls.push(line); this.buffer.active.viewportY = line; }
    scrollToBottom() {} clearSelection() {} clear() {} focus() {} dispose() {}
  }
  return { Terminal: FakeTerminal };
});

vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} proposeDimensions() { return { cols: 100, rows: 30 }; } } }));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: class { clearDecorations() {} findNext() { return false; } findPrevious() { return false; } } }));
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: class {} }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class { onContextLoss() { return { dispose: () => {} }; } dispose() {} } }));

import { RightSideTerminalTab } from '@/features/right-side/RightSideTerminalTab';
import { ReadOnlyScheduleViewport } from '@/features/terminal/ReadOnlyScheduleViewport';
import { useKeepAliveXterm, type KeepAliveOptions } from '@/features/terminal/useKeepAliveXterm';
import { XtermViewport } from '@/features/terminal/XtermViewport';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeTask(overrides: Partial<BackgroundTaskSummary__Output> & { taskId: string }): BackgroundTaskSummary__Output {
  return normalizeBackgroundTaskSummary({
    sessionId: 'sess-1', workspaceRoot: '/repo', scope: 'TASK_SCOPE_SESSION', status: 'TASK_STATUS_RUNNING',
    title: overrides.taskId, kind: 'agent_pty', command: 'pnpm test', cols: 100, rows: 30, exitCode: 0,
    viewportOwnerClientId: 'desktop-1', createdUnixMs: '1700000000000', updatedUnixMs: '1700000000000',
    ...overrides,
  });
}

function collectElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const child of node) collectElements(child, predicate, out); return out; }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  collectElements(el.props?.children as React.ReactNode, predicate, out);
  return out;
}

function setupConnectedContext(sessionId = 'sess-1', workspaceRoot = '/repo') {
  useConnectionStore.setState({ connection: { ...useConnectionStore.getState().connection, status: 'connected', clientId: 'desktop-1' } });
  useSessionStore.setState({ activeSessionId: sessionId });
  useWorkspaceStore.setState({ workspaceRoot });
  useUiStore.getState().openModuleInPane(0, 'terminal');
}

afterEach(() => {
  xtermSpies.created.length = 0;
  useTerminalStore.getState().reset();
  useSessionStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useUiStore.getState().reset();
  resetVerdorClientForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Stage 4B：强只读硬门禁、无头三组选择器、结构化调度视口与引导停止', () => {
  it('1. EXTERNAL_ASYNC_COMMAND 与 ACP_HOSTED_TERMINAL 严格隐藏输入与接管按钮，且双停止按钮精确受能力门控', () => {
    setupConnectedContext();
    const codexExtTask = makeTask({
      taskId: 'ext-codex-1', title: '构建服务', command: 'pnpm build --watch',
      category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', sourceEngine: 'codex', externalTaskId: 'proc-codex-99',
    });
    const claudeExtTask = makeTask({
      taskId: 'ext-claude-1', title: '开发服务器', command: 'pnpm dev',
      category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', sourceEngine: 'claude_code', externalTaskId: 'bg-claude-99',
    });
    const acpTask = makeTask({
      taskId: 'acp-1', title: '托管测试', command: 'cargo test',
      category: 'TASK_CATEGORY_ACP_HOSTED_TERMINAL', sourceEngine: 'acp',
    });

    useTerminalStore.getState().hydrateSessionTasks('sess-1', [codexExtTask, claudeExtTask, acpTask]);
    useTerminalStore.getState().setActiveTask('ext-codex-1');
    useUiStore.getState().selectItemForSheet(0, 'ext-codex-1');

    // Codex 外部任务无协议原生单任务直停：隐藏直停按钮，展示「让智能体停止」（顶栏轻锁标替代旧灰横幅）
    const codexHtml = renderToStaticMarkup(React.createElement(RightSideTerminalTab, { paneIdx: 0, visible: true }));
    expect(codexHtml).toContain('data-slot="terminal-toolbar-readonly"');
    expect(codexHtml).not.toContain('data-slot="terminal-readonly-banner"');
    expect(codexHtml).toContain('Codex');
    for (const forbidden of ['介入输入', '接管控制权', '恢复只读', 'Agent 输入已解锁', 'ACP']) {
      expect(codexHtml).not.toContain(forbidden);
    }
    expect(codexHtml).not.toContain('data-slot="terminal-toolbar-stop"');
    expect(codexHtml).toContain('data-slot="terminal-ask-agent-stop"');
    expect(codexHtml).toContain('让智能体停止');
    expect(codexHtml).not.toContain('aria-label="停止 构建服务"');
    expect(codexHtml).toContain('aria-label="停止 开发服务器"');
    expect(codexHtml).toContain('aria-label="停止 托管测试"');

    // Claude Code 带 externalTaskId 的外部任务支持协议原生 stop_task 直停，但仍严格保持只读不可输入
    useTerminalStore.getState().setActiveTask('ext-claude-1');
    const claudeHtml = renderToStaticMarkup(React.createElement(RightSideTerminalTab, { paneIdx: 0, visible: true }));
    expect(claudeHtml).toContain('Claude Code');
    expect(claudeHtml).toContain('data-slot="terminal-toolbar-readonly"');
    expect(claudeHtml).toContain('data-slot="terminal-toolbar-stop"');
    expect(claudeHtml).not.toContain('data-slot="terminal-ask-agent-stop"');
    expect(claudeHtml).not.toContain('介入输入');
    expect(claudeHtml).not.toContain('接管控制权');

    useTerminalStore.getState().setActiveTask('acp-1');
    const acpHtml = renderToStaticMarkup(React.createElement(RightSideTerminalTab, { paneIdx: 0, visible: true }));
    expect(acpHtml).toContain('data-slot="terminal-toolbar-stop"');
    expect(acpHtml).toContain('data-slot="terminal-toolbar-readonly"');
    expect(acpHtml).not.toContain('data-slot="terminal-ask-agent-stop"');
    expect(acpHtml).not.toContain('介入输入');
    expect(acpHtml).not.toContain('接管控制权');
    expect(acpHtml).not.toContain('ACP');
  });

  it('2. 合上态呈现无框三组单行垂直列表（零原生 <select>），展示三组分组、Lock 只读标志与 Diff 滑入动作', () => {
    setupConnectedContext();
    const userTask = makeTask({
      taskId: 'u-1', sessionId: '', scope: 'TASK_SCOPE_WORKSPACE',
      category: 'TASK_CATEGORY_USER_PTY', kind: 'user_pty', title: '本地 Shell',
    });
    const extTask = makeTask({
      taskId: 'e-1', category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', title: '异步构建',
    });
    const schedTask = makeTask({
      taskId: 's-1', category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
      logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE', status: 'TASK_STATUS_SCHEDULED', title: '每日巡检',
    });
    useTerminalStore.setState({ tasks: [userTask], activeTaskId: 'e-1' });
    useTerminalStore.getState().hydrateSessionTasks('sess-1', [extTask, schedTask]);

    const compactHtml = renderToStaticMarkup(React.createElement(RightSideTerminalTab, { paneIdx: 0, visible: true }));
    expect(compactHtml).not.toContain('<select');
    expect(compactHtml).toContain('data-slot="right-terminal-list"');
    expect(compactHtml).toContain('data-slot="terminal-row-actions-reveal"');
    expect(compactHtml).toContain('aria-label="只读"');

    const harness = mountHookHarness(bridge, RightSideTerminalTab, { paneIdx: 0, visible: true });
    const groupEls = collectElements(harness.getTree(), (el) => el.props?.['data-slot'] === 'right-terminal-list-group');
    expect(groupEls.map((el) => el.props['data-group'])).toEqual(['user', 'agent', 'schedule']);
    const itemEls = collectElements(harness.getTree(), (el) => el.props?.['data-slot'] === 'right-terminal-session-item');
    expect(itemEls.map((el) => el.props['data-task-id'])).toEqual(['u-1', 'e-1', 's-1']);
    harness.unmount();
  });

  it('3. SCHEDULE_OR_TIMER 挂载 ReadOnlyScheduleViewport（不挂载 XtermViewport），展示规则、时间线与会话直跳/引用', () => {
    setupConnectedContext();
    const schedTask = makeTask({
      taskId: 'sched-auto-1', title: '每小时健康巡检', command: '', status: 'TASK_STATUS_SCHEDULED',
      category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER', logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE',
      scheduleMeta: {
        kind: 'cron', expression: '0 * * * *', timezone: 'Asia/Shanghai',
        promptSummary: '检查核心接口延迟并汇报异常', recurring: true, durable: true,
        nextFireUnixMs: String(Date.now() + 600_000), fireCount: 2, maxIterations: 5, automationId: 'auto-health-1',
      },
    });
    useTerminalStore.getState().hydrateSessionTasks('sess-1', [schedTask]);
    useTerminalStore.setState({
      activeTaskId: 'sched-auto-1',
      timelineEventsByTaskId: {
        'sched-auto-1': [{
          eventId: 'ev-1', kind: 'completed', summary: '第 2 次巡检已完成', detail: '所有指标正常',
          linkedSessionId: 'sess-run-2', timestampUnixMs: '1700000050000',
        }],
      },
    });

    const html = renderToStaticMarkup(React.createElement(RightSideTerminalTab, { paneIdx: 0, visible: true }));
    expect(html).toContain('data-slot="readonly-schedule-viewport"');
    expect(html).not.toContain('data-terminal-task=');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<textarea');
    for (const expected of ['0 * * * *', '2 / 5 次', '检查核心接口延迟并汇报异常', '第 2 次巡检已完成', '打开关联对话', '引用到对话', '暂停计划', '立即试跑']) {
      expect(html).toContain(expected);
    }

    const selectSessionSpy = vi.spyOn(useSessionStore.getState(), 'selectSession').mockResolvedValue(useSessionStore.getState().view);
    const quoteSpy = vi.spyOn(useWorkspaceStore.getState(), 'enqueueComposerQuote');
    const schedHarness = mountHookHarness(bridge, ReadOnlyScheduleViewport, { task: schedTask, connected: true, sessionId: 'sess-1' });
    (findElement(schedHarness.getTree(), (el) => el.props?.['data-slot'] === 'schedule-open-linked-session')?.props.onClick as () => void)?.();
    (findElement(schedHarness.getTree(), (el) => el.props?.['data-slot'] === 'schedule-quote-event')?.props.onClick as () => void)?.();
    expect(selectSessionSpy).toHaveBeenCalledWith('sess-run-2');
    expect(quoteSpy).toHaveBeenCalledTimes(1);
    expect((quoteSpy.mock.calls[0]?.[0] as { snippet?: string }).snippet).toContain('第 2 次巡检已完成');
    schedHarness.unmount();
  });

  it('4. 彻底消除假「退出 0」：SCHEDULED / CANCELLED / UNKNOWN(daemon_restarted) 均精准展示真实状态', () => {
    setupConnectedContext();
    const scheduled = makeTask({
      taskId: 'st-sched', title: '计划任务', status: 'TASK_STATUS_SCHEDULED',
      category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER', logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE', exitCode: 0, hasExitCode: false,
    });
    const cancelled = makeTask({
      taskId: 'st-cancel', title: '已取消命令', status: 'TASK_STATUS_CANCELLED',
      category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', exitCode: 0, hasExitCode: false,
    });
    const unknown = makeTask({
      taskId: 'st-unknown', title: '重启遗留命令', status: 'TASK_STATUS_UNKNOWN', statusReason: 'daemon_restarted',
      category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', exitCode: 0, hasExitCode: false,
    });

    useTerminalStore.getState().hydrateSessionTasks('sess-1', [scheduled, cancelled, unknown]);
    useTerminalStore.getState().setActiveTask('st-unknown');
    useUiStore.getState().selectItemForSheet(0, 'st-unknown');

    const tabHtml = renderToStaticMarkup(React.createElement(RightSideTerminalTab, { paneIdx: 0, visible: true }));
    expect(tabHtml).toContain('等待中');
    expect(tabHtml).toContain('已取消');
    expect(tabHtml).toContain('状态未知 · 服务曾重启');
    expect(tabHtml).not.toContain('退出 0');
    expect(tabHtml).not.toContain('退出码 0');

    const cancelledViewportHtml = renderToStaticMarkup(React.createElement(XtermViewport, { task: cancelled, visible: true, canAttach: true }));
    expect(cancelledViewportHtml).toContain('已取消');
    expect(cancelledViewportHtml).not.toContain('退出 0');
    expect(cancelledViewportHtml).not.toContain('退出码 0');
  });

  it('5. 超过 6 个历史 ANSI 任务严守 6 槽 LRU 上限，终态仅拉历史不调 watchBackground，向上补拉正序重放并恢复锚点', async () => {
    setupConnectedContext();
    const historicalTasks = Array.from({ length: 8 }, (_, idx) =>
      makeTask({
        taskId: `hist-${idx + 1}`, title: `历史命令 ${idx + 1}`, status: 'TASK_STATUS_EXITED',
        hasExitCode: true, exitCode: 0, category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
      }),
    );
    useTerminalStore.getState().hydrateSessionTasks('sess-1', historicalTasks);
    useTerminalStore.getState().setActiveTask('hist-8');

    const tabHarness = mountHookHarness(bridge, RightSideTerminalTab, { paneIdx: 0, visible: true });
    const viewports = collectElements(tabHarness.getTree(), (el) => el.type === XtermViewport);
    expect(viewports).toHaveLength(6);
    expect(viewports.some((el) => (el.props.task as BackgroundTaskSummary__Output).taskId === 'hist-8')).toBe(true);
    tabHarness.unmount();

    const watchBackground = vi.fn(async () => ({ watching: true }));
    const resizePty = vi.fn(async () => ({ ok: true, message: '', task: null }));
    const getBackgroundTaskHistory = vi
      .fn<(req: unknown) => Promise<SerializedBackgroundTaskHistory>>()
      .mockResolvedValueOnce({
        task: historicalTasks[7], logChunk: new TextEncoder().encode('TAIL_LINE\n'),
        startOffset: '10', endOffset: '20', earliestAvailableOffset: '0', hasMoreBefore: true, events: [],
      })
      .mockResolvedValueOnce({
        task: null, logChunk: new TextEncoder().encode('HEAD_LINE\n'),
        startOffset: '0', endOffset: '10', earliestAvailableOffset: '0', hasMoreBefore: false, events: [],
      });
    const writePtyInput = vi.fn();
    setVerdorClientForTests({ watchBackground, resizePty, writePtyInput, getBackgroundTaskHistory } as unknown as VerdorClient);

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('document', { fonts: { ready: Promise.resolve() } });

    const HookHost: React.FC<{ opts: KeepAliveOptions }> = ({ opts }) => {
      const api = useKeepAliveXterm(opts);
      if (!api.host.current) {
        (api.host as { current: unknown }).current = {
          clientWidth: 600, clientHeight: 300, getBoundingClientRect: () => ({ width: 600, height: 300 }),
        };
      }
      return null;
    };

    const opts: KeepAliveOptions = {
      taskId: 'hist-8', visible: true, canAttach: true, canInput: false, canWriteInput: false,
      canResizeViewport: false, isReadOnly: true, taskStatus: 'TASK_STATUS_EXITED',
      taskLogFormat: 'TASK_LOG_FORMAT_ANSI_STREAM', ownsViewport: false, paused: false,
      theme: 'dark', cols: 100, rows: 30, onInputError: vi.fn(),
    };

    const xtermHarness = mountHookHarness(bridge, HookHost, { opts });
    await Promise.resolve();
    await Promise.resolve();
    xtermHarness.rerender({ opts });

    expect(watchBackground).not.toHaveBeenCalled();
    expect(resizePty).not.toHaveBeenCalled();
    expect(getBackgroundTaskHistory).toHaveBeenCalledTimes(1);

    const inst = xtermSpies.created[0];
    expect(inst?.options.disableStdin).toBe(true);
    expect(inst?.options.cursorBlink).toBe(false);
    expect(inst?.options.scrollback).toBe(20000);
    expect((inst?.options.theme as { cursor?: string; cursorAccent?: string })?.cursor).toBe('transparent');
    expect((inst?.options.theme as { cursorAccent?: string })?.cursorAccent).toBe('transparent');
    expect(inst?.onDataCalls).toBe(1);
    inst?.onDataHandlers[0]?.('echo should-be-blocked\r');
    expect(writePtyInput).not.toHaveBeenCalled();

    // 模拟用户滚至中间位置（baseY=80, viewportY=30 -> linesFromBottom=50）后加载更早日志
    inst.buffer.active.baseY = 80;
    inst.buffer.active.viewportY = 30;
    await useTerminalStore.getState().loadEarlierHistory('hist-8');
    xtermHarness.rerender({ opts });

    expect(inst.resets).toBe(2);
    expect(inst.writes.slice(-2)).toEqual(['HEAD_LINE\n', 'TAIL_LINE\n']);
    expect(inst.scrolls[inst.scrolls.length - 1]).toBe(50);
    xtermHarness.unmount();
  });

  it('6. 「让智能体停止」确认后经 deliverTurn 投递定向指令，且绝不伪造任务为已停止状态', async () => {
    setupConnectedContext();
    const sendSessionCommand = vi.fn<(req: SendSessionCommandInput) => Promise<{
      status: 'COMMAND_ACK_STATUS_ACCEPTED'; message: string; turnId: string;
    }>>(async () => ({ status: 'COMMAND_ACK_STATUS_ACCEPTED', message: '', turnId: 'turn-9' }));
    setVerdorClientForTests({ sendSessionCommand } as unknown as VerdorClient);

    const extTask = makeTask({
      taskId: 'ext-stop-1', title: '长时数据同步', externalTaskId: 'ext-ref-77',
      category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', sourceEngine: 'codex', status: 'TASK_STATUS_RUNNING',
    });
    useTerminalStore.getState().hydrateSessionTasks('sess-1', [extTask]);
    useTerminalStore.getState().setActiveTask('ext-stop-1');

    const harness = mountHookHarness(bridge, RightSideTerminalTab, { paneIdx: 0, visible: true });
    const submitBtn = findElement(harness.getTree(), (el) => el.props?.['data-slot'] === 'terminal-ask-agent-stop-submit');
    expect(submitBtn).not.toBeNull();
    await (submitBtn?.props.onClick as () => Promise<void>)();

    expect(sendSessionCommand).toHaveBeenCalledTimes(1);
    const req = sendSessionCommand.mock.calls[0]?.[0];
    expect(req?.sessionId).toBe('sess-1');
    expect(req?.deliverTurn?.intent).toBe('DELIVERY_INTENT_AUTO');
    expect(req?.deliverTurn?.content?.prompt).toContain('长时数据同步');
    expect(req?.deliverTurn?.content?.prompt).toContain('ext-ref-77');
    expect(useTerminalStore.getState().sessionTasksBySessionId['sess-1']?.[0]?.status).toBe('TASK_STATUS_RUNNING');
    harness.unmount();
  });
});
