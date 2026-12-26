import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  inferTaskCategory,
  isNonPtyTaskCategory,
  normalizeBackgroundTaskSummary,
  type BackgroundTaskSummary__Output,
  type SerializedBackgroundTaskHistory,
} from '@shared/types/index';
import { findElement, mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const xtermSpies = vi.hoisted(() => ({
  created: [] as Array<{
    options: Record<string, unknown>;
    writes: string[];
    resets: number;
    convertEolAtWrite: Array<unknown>;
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
      this.record = { options: this.options, writes: [], resets: 0, convertEolAtWrite: [] };
      xtermSpies.created.push(this.record);
    }
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler() {}
    onData() { return { dispose: () => {} }; }
    write(data: Uint8Array | string, cb?: () => void) {
      this.record.writes.push(typeof data === 'string' ? data : new TextDecoder().decode(data));
      this.record.convertEolAtWrite.push(this.options.convertEol);
      cb?.();
    }
    reset() { this.record.resets += 1; }
    scrollToLine() {}
    scrollToBottom() {}
    clearSelection() {}
    clear() {}
    focus() {}
    dispose() {}
  }
  return { Terminal: FakeTerminal };
});

vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} proposeDimensions() { return { cols: 100, rows: 30 }; } } }));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: class { clearDecorations() {} findNext() { return false; } findPrevious() { return false; } } }));
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: class {} }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class { onContextLoss() { return { dispose: () => {} }; } dispose() {} } }));

import {
  shouldConvertTerminalEol,
  useKeepAliveXterm,
  type KeepAliveOptions,
} from '@/features/terminal/useKeepAliveXterm';
import { XtermViewport } from '@/features/terminal/XtermViewport';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';

function makeTask(
  overrides: Partial<BackgroundTaskSummary__Output> & { taskId: string },
): BackgroundTaskSummary__Output {
  return normalizeBackgroundTaskSummary({
    sessionId: 'sess-eol', workspaceRoot: '/repo', scope: 'TASK_SCOPE_SESSION',
    status: 'TASK_STATUS_EXITED', title: overrides.taskId, kind: 'command',
    command: 'git status --short', cols: 0, rows: 0, exitCode: 0, hasExitCode: true,
    viewportOwnerClientId: '', createdUnixMs: '1700000000000', updatedUnixMs: '1700000000000',
    ...overrides,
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

describe('VerdorDesktop#24 · 非 PTY 后台日志 convertEol 与真实 PTY 语义隔离', () => {
  it('准确区分非 PTY 管道/观测任务与真实交互式 PTY 的 convertEol 策略', () => {
    expect(isNonPtyTaskCategory('TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND')).toBe(true);
    expect(isNonPtyTaskCategory('TASK_CATEGORY_ACP_HOSTED_TERMINAL')).toBe(true);
    expect(isNonPtyTaskCategory('TASK_CATEGORY_SCHEDULE_OR_TIMER')).toBe(true);
    expect(isNonPtyTaskCategory('TASK_CATEGORY_USER_PTY')).toBe(false);
    expect(isNonPtyTaskCategory('TASK_CATEGORY_AGENT_PTY')).toBe(false);
    expect(isNonPtyTaskCategory('TASK_CATEGORY_UNSPECIFIED')).toBe(false);
    expect(isNonPtyTaskCategory(undefined)).toBe(false);

    const legacyAcpPipe = makeTask({
      taskId: 'legacy-acp', category: 'TASK_CATEGORY_UNSPECIFIED', kind: 'acp_terminal',
    });
    expect(inferTaskCategory(legacyAcpPipe)).toBe('TASK_CATEGORY_ACP_HOSTED_TERMINAL');

    for (const status of [
      'TASK_STATUS_RUNNING', 'TASK_STATUS_EXITED', 'TASK_STATUS_FAILED',
      'TASK_STATUS_KILLED', 'TASK_STATUS_CANCELLED', 'TASK_STATUS_UNKNOWN',
    ] as const) {
      expect(shouldConvertTerminalEol({ taskCategory: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', taskStatus: status })).toBe(true);
      expect(shouldConvertTerminalEol({ taskCategory: 'TASK_CATEGORY_ACP_HOSTED_TERMINAL', taskStatus: status })).toBe(true);
      expect(shouldConvertTerminalEol({ taskCategory: 'TASK_CATEGORY_USER_PTY', taskStatus: status })).toBe(false);
      expect(shouldConvertTerminalEol({ taskCategory: 'TASK_CATEGORY_AGENT_PTY', taskStatus: status })).toBe(false);
    }

    expect(shouldConvertTerminalEol({ convertEol: false, taskCategory: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND' })).toBe(false);
    expect(shouldConvertTerminalEol({ convertEol: true, taskCategory: 'TASK_CATEGORY_USER_PTY' })).toBe(true);
    expect(shouldConvertTerminalEol({ taskCategory: 'TASK_CATEGORY_UNSPECIFIED', isReadOnly: true, taskStatus: 'TASK_STATUS_RUNNING' })).toBe(true);
    expect(shouldConvertTerminalEol({ taskCategory: 'TASK_CATEGORY_UNSPECIFIED', isReadOnly: false, taskStatus: 'TASK_STATUS_RUNNING' })).toBe(false);
  });

  it('历史与运行中的非 PTY 任务开启 convertEol，且向上补拉重放后恢复被 CSI 20 l 改写的状态', async () => {
    stubDomGlobals();
    const watchBackground = vi.fn(async () => ({ watching: true }));
    const unwatchBackground = vi.fn(async () => {});
    const getBackgroundTaskHistory = vi
      .fn<(req: unknown) => Promise<SerializedBackgroundTaskHistory>>()
      .mockResolvedValueOnce({
        task: null,
        logChunk: new TextEncoder().encode(
          'Duration: 15s\nCommand exited with code 0.\nCommand output:\n?? path/to/file_b.py\n',
        ),
        startOffset: '24', endOffset: '104', earliestAvailableOffset: '0', hasMoreBefore: true, events: [],
      })
      .mockResolvedValueOnce({
        task: null,
        logChunk: new TextEncoder().encode('?? path/to/file_a.py\n'),
        startOffset: '0', endOffset: '24', earliestAvailableOffset: '0', hasMoreBefore: false, events: [],
      });
    setVerdorClientForTests({ watchBackground, unwatchBackground, getBackgroundTaskHistory } as unknown as VerdorClient);

    const histOpts: KeepAliveOptions = {
      taskId: 'ext-hist-1', visible: true, canAttach: true, canInput: false,
      canWriteInput: false, canResizeViewport: false, isReadOnly: true,
      taskCategory: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', taskStatus: 'TASK_STATUS_EXITED',
      taskLogFormat: 'TASK_LOG_FORMAT_ANSI_STREAM', ownsViewport: false, paused: false,
      theme: 'dark', cols: 100, rows: 30, onInputError: vi.fn(),
    };
    const histHarness = mountHookHarness(bridge, HookHost, { opts: histOpts });
    await Promise.resolve();
    await Promise.resolve();
    histHarness.rerender({ opts: histOpts });

    const histInst = xtermSpies.created[0];
    expect(histInst?.options.convertEol).toBe(true);
    expect(histInst?.writes).toHaveLength(1);

    // 模拟早先输出流中出现 CSI 20 l 覆盖 convertEol 后，向上补拉重放须强制恢复为 true
    histInst.options.convertEol = false;
    await useTerminalStore.getState().loadEarlierHistory('ext-hist-1');
    histHarness.rerender({ opts: histOpts });

    expect(histInst.resets).toBe(2);
    expect(histInst.options.convertEol).toBe(true);
    expect(histInst.convertEolAtWrite.slice(-2)).toEqual([true, true]);
    histHarness.unmount();

    const liveHarness = mountHookHarness(bridge, HookHost, {
      opts: {
        ...histOpts,
        taskId: 'acp-live-1',
        taskCategory: 'TASK_CATEGORY_ACP_HOSTED_TERMINAL',
        taskStatus: 'TASK_STATUS_RUNNING',
      },
    });
    expect(xtermSpies.created[1]?.options.convertEol).toBe(true);
    liveHarness.unmount();
  });

  it('真实交互式 PTY（USER_PTY / AGENT_PTY）保持 convertEol=false，且分类动态切换可实时同步', () => {
    stubDomGlobals();
    const watchBackground = vi.fn(async () => ({ watching: true }));
    const unwatchBackground = vi.fn(async () => {});
    setVerdorClientForTests({ watchBackground, unwatchBackground } as unknown as VerdorClient);

    const userPtyOpts: KeepAliveOptions = {
      taskId: 'user-pty-1', visible: true, canAttach: true, canInput: true,
      canWriteInput: true, canResizeViewport: true, isReadOnly: false,
      taskCategory: 'TASK_CATEGORY_USER_PTY', taskStatus: 'TASK_STATUS_RUNNING',
      taskLogFormat: 'TASK_LOG_FORMAT_ANSI_STREAM', ownsViewport: true, paused: false,
      theme: 'dark', cols: 100, rows: 30, onInputError: vi.fn(),
    };
    const userHarness = mountHookHarness(bridge, HookHost, { opts: userPtyOpts });
    expect(xtermSpies.created[0]?.options.convertEol).toBe(false);
    userHarness.unmount();

    const agentPtyOpts: KeepAliveOptions = {
      ...userPtyOpts,
      taskId: 'agent-pty-1', canInput: false, taskCategory: 'TASK_CATEGORY_AGENT_PTY',
      taskStatus: 'TASK_STATUS_EXITED', isReadOnly: true, canWriteInput: false, canResizeViewport: false,
    };
    const agentHarness = mountHookHarness(bridge, HookHost, { opts: agentPtyOpts });
    expect(xtermSpies.created[1]?.options.convertEol).toBe(false);

    agentHarness.rerender({
      opts: { ...agentPtyOpts, taskCategory: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND' },
    });
    expect(xtermSpies.created[1]?.options.convertEol).toBe(true);
    agentHarness.unmount();
  });

  it('XtermViewport 将推断出的任务分类透传给 useKeepAliveXterm', () => {
    stubDomGlobals();
    const getBackgroundTaskHistory = vi.fn(async () => ({
      task: null, logChunk: new Uint8Array(0), startOffset: '0', endOffset: '0',
      earliestAvailableOffset: '0', hasMoreBefore: false, events: [],
    }));
    const watchBackground = vi.fn(async () => ({ watching: true }));
    const unwatchBackground = vi.fn(async () => {});
    setVerdorClientForTests({ getBackgroundTaskHistory, watchBackground, unwatchBackground } as unknown as VerdorClient);

    const MountedXtermViewport: React.FC<React.ComponentProps<typeof XtermViewport>> = (props) => {
      const tree = XtermViewport(props);
      const hostEl = findElement(tree, (el) => el.type === 'div' && Boolean(el.props.ref));
      const hostRef = hostEl?.props.ref as { current: unknown } | undefined;
      if (hostRef && !hostRef.current) {
        hostRef.current = {
          clientWidth: 640, clientHeight: 320,
          getBoundingClientRect: () => ({ width: 640, height: 320 }),
        };
      }
      return tree;
    };

    const extHarness = mountHookHarness(bridge, MountedXtermViewport, {
      task: makeTask({ taskId: 'vp-ext-1', category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', status: 'TASK_STATUS_EXITED' }),
      visible: true, canAttach: true,
    });
    expect(xtermSpies.created[0]?.options.convertEol).toBe(true);
    extHarness.unmount();

    const acpHarness = mountHookHarness(bridge, MountedXtermViewport, {
      task: makeTask({ taskId: 'vp-acp-legacy', category: 'TASK_CATEGORY_UNSPECIFIED', kind: 'acp_terminal', status: 'TASK_STATUS_RUNNING' }),
      visible: true, canAttach: true,
    });
    expect(xtermSpies.created[1]?.options.convertEol).toBe(true);
    acpHarness.unmount();

    const userHarness = mountHookHarness(bridge, MountedXtermViewport, {
      task: makeTask({
        taskId: 'vp-user-1', sessionId: '', scope: 'TASK_SCOPE_WORKSPACE',
        kind: 'user_pty', category: 'TASK_CATEGORY_USER_PTY', status: 'TASK_STATUS_EXITED',
      }),
      visible: true, canAttach: true,
    });
    expect(xtermSpies.created[2]?.options.convertEol).toBe(false);
    userHarness.unmount();
  });
});
