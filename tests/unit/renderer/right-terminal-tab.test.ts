import React from 'react';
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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import { normalizeBackgroundTaskSummary, type BackgroundTaskSummary__Output, type SerializedBackgroundFrame } from '@shared/types';
import { RightSideTerminalTab } from '@/features/right-side/RightSideTerminalTab';
import { acquireTerminalWebgl, openTerminalLink, safeFit } from '@/features/terminal/xtermViewportActions';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useBrowserStore } from '@/stores/browser.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

const taskId = 'pty-dev-42';
const task: BackgroundTaskSummary__Output = normalizeBackgroundTaskSummary({
  taskId, sessionId: 'session-dev', workspaceRoot: '/repo', scope: 'TASK_SCOPE_SESSION',
  status: 'TASK_STATUS_RUNNING', title: 'Vite', kind: 'agent_pty', command: 'vite',
  cols: 110, rows: 38, exitCode: 0, viewportOwnerClientId: 'desktop-14',
  createdUnixMs: '1796252400000', updatedUnixMs: '1796252400000',
});

function output(offset: string, bytes: number[]): SerializedBackgroundFrame {
  return { taskId, offset, timestampUnixMs: '1796252400001', event: 'ptyOutput', ptyOutput: { data: Uint8Array.from(bytes) } };
}

afterEach(() => {
  useTerminalStore.getState().reset();
  useUiStore.getState().reset();
  useSessionStore.getState().reset();
  useWorkspaceStore.getState().reset();
  resetVerdorClientForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('终端 PTY 输出与附着', () => {
  it('回放早期二进制，去除重复和重叠字节，并绕过 Zustand 更新', () => {
    const store = useTerminalStore.getState();
    const reactUpdate = vi.fn();
    const unsubscribeStore = useTerminalStore.subscribe(reactUpdate);
    try {
      store.applyBackgroundFrame(output('3', [0, 255, 128]));
      const sink = vi.fn();
      const unsubscribeOutput = store.subscribeTaskOutput(taskId, sink);
      const liveOnly = vi.fn();
      const unsubscribeLive = store.subscribeTaskOutput(taskId, liveOnly, false);
      store.applyBackgroundFrame(output('3', [0, 255, 128]));
      store.applyBackgroundFrame(output('5', [128, 10, 42]));
      unsubscribeOutput();
      unsubscribeOutput();
      store.applyBackgroundFrame(output('6', [12]));
      unsubscribeLive();
      expect(sink.mock.calls).toEqual([
        [Uint8Array.of(0, 255, 128), 3], [Uint8Array.of(10, 42), 5],
      ]);
      expect(liveOnly.mock.calls).toEqual([[Uint8Array.of(10, 42), 5], [Uint8Array.of(12), 6]]);
      expect(useTerminalStore.getState()).toBe(store);
      expect(reactUpdate).not.toHaveBeenCalled();
    } finally {
      unsubscribeStore();
    }
  });

  it('并发附着去重，释放后以精确的 uint64 续传，退出帧清除订阅状态', async () => {
    const watchBackground = vi.fn(async () => ({ watching: true }));
    const unwatchBackground = vi.fn(async () => {});
    setVerdorClientForTests({ watchBackground, unwatchBackground } as unknown as VerdorClient);
    useTerminalStore.setState({ tasks: [task] });
    const store = useTerminalStore.getState();
    await Promise.all([store.ensureWatchTask(taskId), store.ensureWatchTask(taskId)]);
    store.applyBackgroundFrame(output('9007199254740997', [27, 91, 109]));
    await store.releaseWatchTask(taskId);
    expect(useTerminalStore.getState().watchedTaskIds[taskId]).toBeUndefined();
    expect(unwatchBackground).toHaveBeenCalledExactlyOnceWith(taskId);
    await store.ensureWatchTask(taskId);
    expect(watchBackground.mock.calls).toEqual([[taskId, '0'], [taskId, '9007199254740997']]);
    expect(useTerminalStore.getState().latestOffsets[taskId]).toBe('9007199254740997');

    store.applyBackgroundFrame({
      taskId, offset: '9007199254740997', timestampUnixMs: '1796252400003', event: 'taskStateChanged',
      taskStateChanged: { status: 'TASK_STATUS_EXITED', exitCode: 23, message: 'task completed' },
    });
    expect(useTerminalStore.getState().tasks[0]).toMatchObject({ status: 'TASK_STATUS_EXITED', exitCode: 23 });
    expect(useTerminalStore.getState().watchedTaskIds[taskId]).toBeUndefined();
  });

  it('在附着返回 NOT_FOUND 时将任务标记失效并释放订阅标记', async () => {
    const watchBackground = vi.fn(async () => { throw Object.assign(new Error('daemon restarted'), { code: 5 }); });
    setVerdorClientForTests({ watchBackground } as unknown as VerdorClient);
    useTerminalStore.setState({ tasks: [task] });
    await useTerminalStore.getState().ensureWatchTask(taskId);
    expect(useTerminalStore.getState().tasks[0]).toMatchObject({ status: 'TASK_STATUS_FAILED', exitCode: -1 });
    expect(useTerminalStore.getState().watchedTaskIds[taskId]).toBeUndefined();
  });
});

describe('xterm 视口与链接策略', () => {
  it.each([[0, 0, false], [39, 120, false], [120, 39, false], [40, 40, true]])(
    '仅对可测量的 %s × %s 视口执行 Fit',
    (width, height, expected) => {
      const fit = vi.fn();
      const container = { getBoundingClientRect: () => ({ width, height }) as DOMRect };
      expect(safeFit(container, { fit })).toBe(expected);
      expect(fit).toHaveBeenCalledTimes(expected ? 1 : 0);
    },
  );

  it('切换时先释放旧 WebGL，上下文丢失后允许下一终端申请', () => {
    const trace: string[] = [];
    let active = 0;
    const makeAddon = (id: string) => {
      let notifyLoss!: () => void;
      return {
        load: () => {
          expect(++active).toBe(1);
          trace.push(`load:${id}`);
        },
        onContextLoss: (listener: () => void) => {
          notifyLoss = listener;
          return { dispose: () => {} };
        },
        lose: () => notifyLoss(),
        dispose: () => {
          --active;
          trace.push(`dispose:${id}`);
        },
      };
    };
    const first = makeAddon('first');
    const second = makeAddon('second');
    const releaseFirst = acquireTerminalWebgl('one', () => first, (addon) => addon.load());
    const releaseSecond = acquireTerminalWebgl('two', () => second, (addon) => addon.load());
    try {
      releaseFirst();
      expect(active).toBe(1);
      second.lose();
      expect(active).toBe(0);
      const release = acquireTerminalWebgl('one', () => first, (addon) => addon.load());
      release();
      expect(trace).toEqual(['load:first', 'dispose:first', 'load:second', 'dispose:second', 'load:first', 'dispose:first']);
    } finally {
      releaseSecond();
      releaseFirst();
    }
  });

  it('将回环端口交给右侧浏览器，外网使用 noopener，拒绝非 HTTP(S) 协议', () => {
    const browser = vi.spyOn(useBrowserStore.getState(), 'openUrlInRightBrowser').mockImplementation(() => {});
    const external = vi.fn();
    vi.stubGlobal('window', { open: external });
    const localUrls = ['http://localhost:5173', 'http://127.0.0.1:4173/demo', 'http://[::1]:8080'];
    for (const url of localUrls) openTerminalLink(taskId, url);
    openTerminalLink(taskId, 'https://localhost.example.com/docs');
    openTerminalLink(taskId, 'javascript:alert(1)');
    expect(browser.mock.calls).toEqual(localUrls.map((url) => [url]));
    expect(useTerminalStore.getState().detectedLocalUrls[taskId]).toBe('http://[::1]:8080');
    expect(external).toHaveBeenCalledExactlyOnceWith('https://localhost.example.com/docs', '_blank', 'noopener,noreferrer');
  });

  it('支持终端可选大屏双态（sheet-optional）：默认紧凑直览提供展开入口，展开后呈现宽屏视口与 260px 终端会话列表', () => {
    const ui = useUiStore.getState();
    ui.openModuleInPane(0, 'terminal');
    useSessionStore.setState({ activeSessionId: 'session-dev' });
    useWorkspaceStore.setState({ workspaceRoot: '/repo' });
    useTerminalStore.setState({
      tasks: [
        normalizeBackgroundTaskSummary({
          taskId: 'user-term-1',
          sessionId: '',
          workspaceRoot: '/repo',
          scope: 'TASK_SCOPE_WORKSPACE',
          status: 'TASK_STATUS_RUNNING',
          title: 'dev · vite',
          kind: 'user_pty',
          command: 'pnpm dev',
          cols: 100,
          rows: 30,
          exitCode: 0,
          viewportOwnerClientId: 'desktop-1',
          createdUnixMs: '1796252400000',
          updatedUnixMs: '1796252400000',
        }),
        task,
      ],
      activeTaskId: 'user-term-1',
    });

    const compactHtml = renderToStaticMarkup(React.createElement(RightSideTerminalTab, { paneIdx: 0, visible: true }));
    expect(compactHtml).toContain('data-slot="right-terminal-compact"');
    expect(compactHtml).toContain('data-slot="right-terminal-expand-sheet"');
    expect(compactHtml).toContain('展开大屏终端');
    expect(compactHtml).not.toContain('data-slot="right-terminal-list"');

    ui.selectItemForSheet(0, 'user-term-1');
    const expandedHtml = renderToStaticMarkup(React.createElement(RightSideTerminalTab, { paneIdx: 0, visible: true }));
    expect(expandedHtml).toContain('data-slot="right-terminal-sheet-wrap"');
    expect(expandedHtml).toContain('data-slot="right-terminal-sheet"');
    expect(expandedHtml).toContain('data-slot="right-terminal-collapse-sheet"');
    expect(expandedHtml).toContain('收起回紧凑视图');
    expect(expandedHtml).toContain('data-slot="right-terminal-clear"');
    expect(expandedHtml).toContain('data-slot="right-terminal-quote"');
    expect(expandedHtml).toContain('data-slot="right-terminal-list"');
    expect(expandedHtml).toContain('终端会话');
    expect(expandedHtml).toContain('用户终端 (1)');
    expect(expandedHtml).toContain('Agent 后台 (1)');
    expect(expandedHtml).toContain('收起宽屏后仍在右侧栏保持运行状态');
  });
});
