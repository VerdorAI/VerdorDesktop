import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeBackgroundTaskSummary,
  type BackgroundTaskSummary__Output,
} from '@shared/types/index';
import { mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const xtermSpies = vi.hoisted(() => ({
  created: [] as Array<{
    options: Record<string, unknown>;
    writes: string[];
    resets: number;
    disposed: boolean;
  }>,
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      if (name === 'useDeferredValue') {
        return [
          name,
          (...args: unknown[]) =>
            bridge.current ? args[0] : Reflect.apply(original as (...a: unknown[]) => unknown, null, args),
        ];
      }
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context)$/.test(key)) {
        return [name, original];
      }
      return [
        name,
        (...args: unknown[]) => Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, args),
      ];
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
    cols = 100;
    rows = 30;
    unicode = { activeVersion: '6' };
    buffer = { active: { type: 'normal', baseY: 0, viewportY: 0, cursorY: 0, length: 0, getLine: () => null } };
    private record: (typeof xtermSpies.created)[number];
    constructor(opts: Record<string, unknown>) {
      this.options = { ...opts };
      this.record = { options: this.options, writes: [], resets: 0, disposed: false };
      xtermSpies.created.push(this.record);
    }
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler() {}
    onData() { return { dispose: () => {} }; }
    write(data: Uint8Array | string, cb?: () => void) {
      this.record.writes.push(typeof data === 'string' ? data : new TextDecoder().decode(data));
      cb?.();
    }
    reset() { this.record.resets += 1; }
    scrollToLine() {}
    scrollToBottom() {}
    clearSelection() {}
    clear() {}
    focus() {}
    dispose() { this.record.disposed = true; }
  }
  return { Terminal: FakeTerminal };
});

vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} proposeDimensions() { return { cols: 100, rows: 30 }; } } }));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: class { clearDecorations() {} findNext() { return false; } findPrevious() { return false; } } }));
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: class {} }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class { onContextLoss() { return { dispose: () => {} }; } dispose() {} } }));

import { useKeepAliveXterm, type KeepAliveOptions } from '@/features/terminal/useKeepAliveXterm';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';

function makeRunningExternalTask(taskId: string): BackgroundTaskSummary__Output {
  return normalizeBackgroundTaskSummary({
    taskId,
    sessionId: 'sess-live',
    workspaceRoot: '/repo',
    scope: 'TASK_SCOPE_SESSION',
    category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
    logFormat: 'TASK_LOG_FORMAT_ANSI_STREAM',
    status: 'TASK_STATUS_RUNNING',
    title: 'Live Build',
    kind: 'command',
    command: 'pnpm build',
    cols: 0,
    rows: 0,
    exitCode: 0,
    viewportOwnerClientId: '',
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000000000',
  });
}

function stubDomGlobals() {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('document', { fonts: { ready: Promise.resolve() } });
}

const HookHost: React.FC<{ opts: KeepAliveOptions }> = ({ opts }) => {
  const api = useKeepAliveXterm(opts);
  if (!api.host.current) {
    (api.host as { current: unknown }).current = {
      clientWidth: 640, clientHeight: 320,
      getBoundingClientRect: () => ({ width: 640, height: 320 }),
    };
  }
  return null;
};

afterEach(() => {
  xtermSpies.created.length = 0;
  useTerminalStore.getState().reset();
  useConnectionStore.getState().reset();
  resetVerdorClientForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Agent 后台运行态实时日志预览（nodeId 路由对齐与零丢帧）', () => {
  it('terminal.store 尚处 default 节点而主进程帧携带真实 nodeId（local）时，实时输出直达 xterm 无需等待完成', async () => {
    stubDomGlobals();
    const watchBackground = vi.fn(async () => ({ watching: true }));
    const unwatchBackground = vi.fn(async () => {});
    const client = {
      watchBackground,
      unwatchBackground,
      forNode: vi.fn(() => ({ watchBackground, unwatchBackground })),
    } as unknown as VerdorClient;
    setVerdorClientForTests(client);

    useConnectionStore.setState({ focusedNodeId: 'local', activeNodeId: 'local' });
    useTerminalStore.getState().hydrateSessionTasks('sess-live', [makeRunningExternalTask('bg-live-1')]);

    const opts: KeepAliveOptions = {
      taskId: 'bg-live-1', visible: true, canAttach: true, canInput: false,
      canWriteInput: false, canResizeViewport: false, isReadOnly: true,
      taskCategory: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', taskStatus: 'TASK_STATUS_RUNNING',
      taskLogFormat: 'TASK_LOG_FORMAT_ANSI_STREAM', ownsViewport: false, paused: false,
      theme: 'dark', cols: 100, rows: 30, onInputError: vi.fn(),
    };
    const harness = mountHookHarness(bridge, HookHost, { opts });
    await Promise.resolve();

    const enc = new TextEncoder();
    useTerminalStore.getState().applyBackgroundFrame({
      nodeId: 'local',
      taskId: 'bg-live-1',
      offset: '12',
      timestampUnixMs: '1700000001000',
      event: 'ptyOutput',
      ptyOutput: { data: enc.encode('live line 1\n') },
    });
    // 另一在线远端节点 node-b 的同名任务帧严禁串入已聚焦 local 的视口
    useTerminalStore.getState().applyBackgroundFrame({
      nodeId: 'node-b',
      taskId: 'bg-live-1',
      offset: '12',
      timestampUnixMs: '1700000001500',
      event: 'ptyOutput',
      ptyOutput: { data: enc.encode('LEAK FROM NODE B\n') },
    });
    useTerminalStore.getState().applyBackgroundFrame({
      nodeId: 'local',
      taskId: 'bg-live-1',
      offset: '24',
      timestampUnixMs: '1700000002000',
      event: 'ptyOutput',
      ptyOutput: { data: enc.encode('live line 2\n') },
    });

    expect(xtermSpies.created).toHaveLength(1);
    expect(xtermSpies.created[0]?.options.convertEol).toBe(true);
    expect(xtermSpies.created[0]?.writes).toEqual(['live line 1\n', 'live line 2\n']);
    harness.unmount();
  });

  it('首帧挂载时节点未解析（default -> local），切入真实节点后不销毁终端且零重复零丢帧', async () => {
    stubDomGlobals();
    const watchBackground = vi.fn(async () => ({ watching: true }));
    const unwatchBackground = vi.fn(async () => {});
    const client = {
      watchBackground,
      unwatchBackground,
      forNode: vi.fn(() => ({ watchBackground, unwatchBackground })),
    } as unknown as VerdorClient;
    setVerdorClientForTests(client);

    const opts: KeepAliveOptions = {
      taskId: 'bg-live-2', visible: true, canAttach: true, canInput: false,
      canWriteInput: false, canResizeViewport: false, isReadOnly: true,
      taskCategory: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', taskStatus: 'TASK_STATUS_RUNNING',
      taskLogFormat: 'TASK_LOG_FORMAT_ANSI_STREAM', ownsViewport: false, paused: false,
      theme: 'dark', cols: 100, rows: 30, onInputError: vi.fn(),
    };
    const harness = mountHookHarness(bridge, HookHost, { opts });
    await Promise.resolve();

    const enc = new TextEncoder();
    // 焦点尚未落位时，主进程仍带 nodeId='local' 推送首帧：必须立即写入 xterm
    useTerminalStore.getState().applyBackgroundFrame({
      nodeId: 'local',
      taskId: 'bg-live-2',
      offset: '8',
      timestampUnixMs: '1700000001000',
      event: 'ptyOutput',
      ptyOutput: { data: enc.encode('chunk 1\n') },
    });
    expect(xtermSpies.created[0]?.writes).toEqual(['chunk 1\n']);

    // 随后节点投影至 'local'：不重建 Terminal，且后续帧正常送达、已写帧不重复
    useConnectionStore.setState({ focusedNodeId: 'local', activeNodeId: 'local' });
    useTerminalStore.getState().projectNode('local');
    harness.rerender({ opts });

    useTerminalStore.getState().applyBackgroundFrame({
      nodeId: 'local',
      taskId: 'bg-live-2',
      offset: '16',
      timestampUnixMs: '1700000002000',
      event: 'ptyOutput',
      ptyOutput: { data: enc.encode('chunk 2\n') },
    });

    expect(xtermSpies.created).toHaveLength(1);
    expect(xtermSpies.created[0]?.disposed).toBe(false);
    expect(xtermSpies.created[0]?.writes).toEqual(['chunk 1\n', 'chunk 2\n']);
    harness.unmount();
  });

  it('挂载前早到首帧（local）在 default 挂载回放且卸载后零幽灵定时器泄漏', async () => {
    vi.useFakeTimers();
    try {
      stubDomGlobals();
      const watchBackground = vi.fn(async () => ({ watching: true }));
      const unwatchBackground = vi.fn(async () => {});
      const client = {
        watchBackground,
        unwatchBackground,
        forNode: vi.fn(() => ({ watchBackground, unwatchBackground })),
      } as unknown as VerdorClient;
      setVerdorClientForTests(client);

      const enc = new TextEncoder();
      // 1. 组件尚未挂载且节点未落位前，主进程先推来首帧（nodeId='local'）
      useTerminalStore.getState().applyBackgroundFrame({
        nodeId: 'local',
        taskId: 'bg-early-1',
        offset: '8',
        timestampUnixMs: '1700000001000',
        event: 'ptyOutput',
        ptyOutput: { data: enc.encode('early 1\n') },
      });

      const opts: KeepAliveOptions = {
        taskId: 'bg-early-1', visible: true, canAttach: true, canInput: false,
        canWriteInput: false, canResizeViewport: false, isReadOnly: true,
        taskCategory: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', taskStatus: 'TASK_STATUS_RUNNING',
        taskLogFormat: 'TASK_LOG_FORMAT_ANSI_STREAM', ownsViewport: false, paused: false,
        theme: 'dark', cols: 100, rows: 30, onInputError: vi.fn(),
      };
      const harness = mountHookHarness(bridge, HookHost, { opts });
      await Promise.resolve();
      expect(xtermSpies.created[0]?.writes).toEqual(['early 1\n']);

      // 2. 切入真实节点 local 后再卸载：default::bg-early-1 的 15s 定时器必须被彻底回收，75s 后绝不幽灵重连
      useConnectionStore.setState({ focusedNodeId: 'local', activeNodeId: 'local' });
      useTerminalStore.getState().projectNode('local');
      harness.rerender({ opts });
      await Promise.resolve();
      const callsBeforeUnmount = watchBackground.mock.calls.length;
      harness.unmount();
      await Promise.resolve();

      await vi.advanceTimersByTimeAsync(75_000);
      expect(watchBackground.mock.calls.length).toBe(callsBeforeUnmount);
    } finally {
      vi.useRealTimers();
    }
  });

  it('多设备并行隔离且在两个真实节点（node-a -> node-b）间切换同名任务时重置画布与偏移水位', () => {
    stubDomGlobals();
    const watchBackground = vi.fn(async () => ({ watching: true }));
    const unwatchBackground = vi.fn(async () => {});
    const client = {
      watchBackground,
      unwatchBackground,
      forNode: vi.fn(() => ({ watchBackground, unwatchBackground })),
    } as unknown as VerdorClient;
    setVerdorClientForTests(client);

    useConnectionStore.setState({ focusedNodeId: 'node-a', activeNodeId: 'node-a' });
    useTerminalStore.getState().projectNode('node-a');

    const opts: KeepAliveOptions = {
      taskId: 'shared-task', visible: true, canAttach: true, canInput: false,
      canWriteInput: false, canResizeViewport: false, isReadOnly: true,
      taskCategory: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', taskStatus: 'TASK_STATUS_RUNNING',
      taskLogFormat: 'TASK_LOG_FORMAT_ANSI_STREAM', ownsViewport: false, paused: false,
      theme: 'dark', cols: 100, rows: 30, onInputError: vi.fn(),
    };
    const harness = mountHookHarness(bridge, HookHost, { opts });

    const enc = new TextEncoder();
    useTerminalStore.getState().applyBackgroundFrame({
      nodeId: 'node-b',
      taskId: 'shared-task',
      offset: '12',
      timestampUnixMs: '1700000001000',
      event: 'ptyOutput',
      ptyOutput: { data: enc.encode('from node-b\n') },
    });
    expect(xtermSpies.created[0]?.writes).toEqual([]);

    useTerminalStore.getState().applyBackgroundFrame({
      nodeId: 'node-a',
      taskId: 'shared-task',
      offset: '100',
      timestampUnixMs: '1700000002000',
      event: 'ptyOutput',
      ptyOutput: { data: enc.encode('from node-a\n') },
    });
    expect(xtermSpies.created[0]?.writes).toEqual(['from node-a\n']);

    // 切换至 node-b（低偏移 12 < node-a 水位 100）：必须重置画布与水位并回放 node-b 缓冲帧
    useConnectionStore.setState({ focusedNodeId: 'node-b', activeNodeId: 'node-b' });
    useTerminalStore.getState().projectNode('node-b');
    harness.rerender({ opts });

    expect(xtermSpies.created[0]?.resets).toBe(1);
    expect(xtermSpies.created[0]?.writes.slice(-1)).toEqual(['from node-b\n']);
    harness.unmount();
  });
});
