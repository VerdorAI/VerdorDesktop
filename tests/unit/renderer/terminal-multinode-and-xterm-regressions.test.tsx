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
    writes: string[];
    onDataListeners: Array<(data: string) => void>;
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
      this.record = { writes: [], onDataListeners: [], disposed: false };
      xtermSpies.created.push(this.record);
    }
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler() {}
    onData(cb: (data: string) => void) {
      this.record.onDataListeners.push(cb);
      return {
        dispose: () => {
          this.record.onDataListeners = this.record.onDataListeners.filter((fn) => fn !== cb);
        },
      };
    }
    write(data: Uint8Array | string, cb?: () => void) {
      this.record.writes.push(typeof data === 'string' ? data : new TextDecoder().decode(data));
      cb?.();
    }
    reset() {}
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

import {
  acquireTerminalWatch,
  useKeepAliveXterm,
  type KeepAliveOptions,
} from '@/features/terminal/useKeepAliveXterm';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';

function makePtyTask(
  taskId: string,
  status: BackgroundTaskSummary__Output['status'] = 'TASK_STATUS_RUNNING',
  scope: BackgroundTaskSummary__Output['scope'] = 'TASK_SCOPE_SESSION',
): BackgroundTaskSummary__Output {
  return normalizeBackgroundTaskSummary({
    taskId,
    sessionId: scope === 'TASK_SCOPE_WORKSPACE' ? '' : 'sess-1',
    workspaceRoot: '/repo',
    scope,
    category: 'TASK_CATEGORY_USER_TERMINAL',
    logFormat: 'TASK_LOG_FORMAT_ANSI_STREAM',
    status,
    title: 'Interactive Shell',
    kind: 'terminal',
    command: 'zsh',
    cols: 100,
    rows: 30,
    exitCode: 0,
    viewportOwnerClientId: 'client-1',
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
      clientWidth: 640,
      clientHeight: 320,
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

describe('WIP-05 / WIP-06 / WIP-07 / DSK-02 · 终端多节点迁移、历史防串写与输入/分片去重', () => {
  it('[WIP-05] default 节点水合的任务与订阅在首次落位真实节点时无损迁移且原取消函数仍有效', () => {
    useTerminalStore.getState().upsertSessionTask(
      makePtyTask('pty-ws-default-1', 'TASK_STATUS_RUNNING', 'TASK_SCOPE_WORKSPACE'),
    );
    useTerminalStore.getState().hydrateSessionTasks('sess-1', [makePtyTask('pty-default-1')]);

    const chunks: string[] = [];
    const unsubscribe = useTerminalStore.getState().subscribeTaskOutput('pty-default-1', (chunk) => {
      chunks.push(new TextDecoder().decode(chunk));
    });

    useConnectionStore.setState({ focusedNodeId: 'node-real', activeNodeId: 'node-real' });
    useTerminalStore.getState().projectNode('node-real');

    const migrated = useTerminalStore.getState();
    expect(migrated.activeNodeId).toBe('node-real');
    expect(migrated.byNode.default).toBeUndefined();
    expect(migrated.tasks.map((t) => t.taskId)).toContain('pty-ws-default-1');
    expect(migrated.sessionTasksBySessionId['sess-1']?.map((t) => t.taskId)).toContain('pty-default-1');

    const enc = new TextEncoder();
    useTerminalStore.getState().applyBackgroundFrame({
      nodeId: 'node-real',
      taskId: 'pty-default-1',
      offset: '6',
      timestampUnixMs: '1700000001000',
      event: 'ptyOutput',
      ptyOutput: { data: enc.encode('hello\n') },
    });
    expect(chunks).toEqual(['hello\n']);

    unsubscribe();
    useTerminalStore.getState().applyBackgroundFrame({
      nodeId: 'node-real',
      taskId: 'pty-default-1',
      offset: '12',
      timestampUnixMs: '1700000002000',
      event: 'ptyOutput',
      ptyOutput: { data: enc.encode('after\n') },
    });
    expect(chunks).toEqual(['hello\n']);
  });

  it('[WIP-06] loadTaskHistory / deleteTaskHistory 在途切节点时仅写入原目标分桶，不污染新活跃节点', async () => {
    let resolveHistory!: (val: unknown) => void;
    const getBackgroundTaskHistory = vi.fn(
      () => new Promise((resolve) => { resolveHistory = resolve; }),
    );
    const deleteBackgroundTaskHistory = vi.fn(async () => ({ deleted: true }));
    const scopedMocks: Record<string, Partial<VerdorClient>> = {
      'node-a': {
        getBackgroundTaskHistory: getBackgroundTaskHistory as never,
        deleteBackgroundTaskHistory: deleteBackgroundTaskHistory as never,
      },
      'node-b': {},
    };
    setVerdorClientForTests({
      forNode: (nid: string) => scopedMocks[nid] as never,
    } as unknown as VerdorClient);

    useConnectionStore.setState({ focusedNodeId: 'node-a', activeNodeId: 'node-a' });
    useTerminalStore.getState().projectNode('node-a');
    useTerminalStore.getState().upsertSessionTask(makePtyTask('task-a'), 'node-a');

    const pendingLoad = useTerminalStore.getState().loadTaskHistory('task-a', { nodeId: 'node-a' });

    useConnectionStore.setState({ focusedNodeId: 'node-b', activeNodeId: 'node-b' });
    useTerminalStore.getState().projectNode('node-b');

    resolveHistory({
      task: makePtyTask('task-a'),
      logChunk: new TextEncoder().encode('history-a'),
      earliestAvailableOffset: '0',
      startOffset: '0',
      endOffset: '9',
      hasMoreBefore: false,
      events: [],
    });
    await pendingLoad;

    const afterLoad = useTerminalStore.getState();
    expect(afterLoad.activeNodeId).toBe('node-b');
    expect(afterLoad.historyByTaskId['task-a']).toBeUndefined();
    expect(afterLoad.tasks.some((t) => t.taskId === 'task-a')).toBe(false);
    expect(afterLoad.byNode['node-a']?.historyByTaskId['task-a']?.latestLoadedOffset).toBe('9');

    await useTerminalStore.getState().deleteTaskHistory('task-a', 'node-a');
    expect(
      useTerminalStore.getState().byNode['node-a']?.sessionTasksBySessionId['sess-1']?.some((t) => t.taskId === 'task-a'),
    ).toBe(false);
  });

  it('[WIP-07 & DSK-02] useKeepAliveXterm 裁剪半重叠分片、UNSPECIFIED->RUNNING 无死锁响应输入并协调共享 watch 引用计数', async () => {
    stubDomGlobals();
    const watchBackground = vi.fn(async () => ({ watching: true }));
    const unwatchBackground = vi.fn(async () => {});
    const claimViewport = vi.fn(async () => ({
      ok: true,
      message: '',
      task: makePtyTask('auth-pty-1', 'TASK_STATUS_UNSPECIFIED', 'TASK_SCOPE_WORKSPACE'),
    }));
    const writePtyInput = vi.fn(async () => ({ ok: true, message: '' }));
    const resizePty = vi.fn(async () => {});
    const getBackgroundTaskHistory = vi.fn(async () => ({
      task: makePtyTask('auth-pty-1', 'TASK_STATUS_RUNNING', 'TASK_SCOPE_WORKSPACE'),
      logChunk: new TextEncoder().encode('ABCD'),
      earliestAvailableOffset: '0',
      startOffset: '0',
      endOffset: '4',
      hasMoreBefore: false,
      events: [],
    }));
    const nodeClient = {
      watchBackground,
      unwatchBackground,
      claimViewport,
      writePtyInput,
      resizePty,
      getBackgroundTaskHistory,
    };
    setVerdorClientForTests({
      ...nodeClient,
      forNode: vi.fn(() => nodeClient),
    } as unknown as VerdorClient);

    useConnectionStore.setState({
      focusedNodeId: 'node-main',
      activeNodeId: 'node-main',
      connection: { ...useConnectionStore.getState().connection, clientId: 'client-1' },
    });
    const claimed = await useTerminalStore.getState().claimViewport('auth-pty-1', 100, 30, 'node-auth');
    expect(claimed.ok).toBe(true);
    expect(useTerminalStore.getState().byNode['node-auth']?.tasks.some((t) => t.taskId === 'auth-pty-1')).toBe(true);

    const releaseDialogWatch = acquireTerminalWatch('auth-pty-1', 'node-auth');
    const sampleTask = makePtyTask('auth-pty-1', 'TASK_STATUS_UNSPECIFIED', 'TASK_SCOPE_WORKSPACE');

    const initialOpts: KeepAliveOptions = {
      taskId: 'auth-pty-1',
      nodeId: 'node-auth',
      visible: true,
      canAttach: true,
      canInput: false,
      canWriteInput: false,
      canResizeViewport: false,
      isReadOnly: true,
      taskCategory: sampleTask.category,
      taskStatus: 'TASK_STATUS_UNSPECIFIED',
      taskLogFormat: 'TASK_LOG_FORMAT_ANSI_STREAM',
      ownsViewport: true,
      paused: false,
      theme: 'dark',
      cols: 100,
      rows: 30,
      onInputError: vi.fn(),
    };
    const harness = mountHookHarness(bridge, HookHost, { opts: initialOpts });
    await Promise.resolve();
    await Promise.resolve();

    await useTerminalStore.getState().loadTaskHistory('auth-pty-1', { nodeId: 'node-auth' });
    useTerminalStore.getState().upsertSessionTask(
      makePtyTask('auth-pty-1', 'TASK_STATUS_RUNNING', 'TASK_SCOPE_WORKSPACE'),
      'node-auth',
    );
    harness.rerender({
      opts: {
        ...initialOpts,
        canInput: true,
        canWriteInput: true,
        isReadOnly: false,
        taskStatus: 'TASK_STATUS_RUNNING',
      },
    });

    // 半重叠实时帧：历史已写 [0..4) "ABCD"，推入 [2..7) "CDEFG" 应仅追加写入 "EFG"
    useTerminalStore.getState().applyBackgroundFrame({
      nodeId: 'node-auth',
      taskId: 'auth-pty-1',
      offset: '7',
      timestampUnixMs: '1700000002000',
      event: 'ptyOutput',
      ptyOutput: { data: new TextEncoder().encode('CDEFG') },
    });
    expect(xtermSpies.created[0]?.writes).toEqual(['ABCD', 'EFG']);

    writePtyInput.mockClear();
    xtermSpies.created[0]?.onDataListeners[0]?.('code-123\r');
    await Promise.resolve();
    expect(writePtyInput).toHaveBeenCalledWith('auth-pty-1', 'code-123\r');

    harness.unmount();
    expect(unwatchBackground).not.toHaveBeenCalled();

    releaseDialogWatch();
    expect(unwatchBackground).toHaveBeenCalledTimes(1);
  });
});
