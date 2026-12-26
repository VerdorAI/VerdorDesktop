import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveOverviewSnapshot, LiveTerminalItem } from '@/entities/live-overview';
import { durationLabel, selectLiveOverviewSnapshot } from '@/entities/live-overview';
import { createEmptySessionViewState } from '@/entities/timeline';
import { mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const stateWriteCounter = vi.hoisted(() => ({ writes: 0 }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context)$/.test(key)) {
        return [name, original];
      }
      if (key === 'useState') {
        return [
          name,
          (...args: unknown[]) => {
            const pair = Reflect.apply(
              bridge.current?.useState ?? original,
              null,
              args,
            ) as [unknown, (v: unknown) => void];
            if (!bridge.current) return pair;
            const [val, setter] = pair;
            return [
              val,
              (next: unknown) => {
                stateWriteCounter.writes += 1;
                setter(next);
              },
            ];
          },
        ];
      }
      return [
        name,
        (...args: unknown[]) =>
          Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, args),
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

vi.mock('@/i18n/useAppTranslation', () => ({
  useAppTranslation: () => ({ t: (key: string) => key, locale: 'zh-CN' }),
}));

import { AgentsCard } from '@/features/right-side/board/AgentsCard';
import { TerminalsCard } from '@/features/right-side/board/TerminalsCard';
import { useLiveBoardClock } from '@/features/right-side/board/useLiveBoardClock';
import { useUiStore } from '@/stores/ui.store';

function collectPropsByKey(node: unknown, propName: string, out: unknown[] = []): unknown[] {
  if (node == null || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') {
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectPropsByKey(child, propName, out);
    return out;
  }
  if (typeof node === 'object') {
    const el = node as { props?: Record<string, unknown> };
    if (el.props && propName in el.props) {
      out.push(el.props[propName]);
    }
    if (el.props?.children !== undefined) {
      collectPropsByKey(el.props.children, propName, out);
    }
  }
  return out;
}

function collectText(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  if (typeof node === 'object') {
    const el = node as { props?: { children?: unknown } };
    return el.props?.children !== undefined ? collectText(el.props.children) : '';
  }
  return '';
}

function ClockHost({
  active,
  origins,
  boardVisible = true,
}: {
  active: boolean;
  origins: readonly number[];
  boardVisible?: boolean;
}) {
  const now = useLiveBoardClock(active, origins, boardVisible);
  return React.createElement(
    'span',
    null,
    origins.map((o) => durationLabel(Math.max(0, now - o))).join(','),
  );
}

describe('右侧实况看板秒级实时计时回归', () => {
  beforeEach(() => {
    stateWriteCounter.writes = 0;
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T15:00:00.000Z'));
    useUiStore.setState({ isWindowVisible: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    useUiStore.setState({ isWindowVisible: true });
  });

  it('useLiveBoardClock 严格按整秒递增、同秒零冗余写入，且隐藏看板时自动暂停、恢复瞬间对齐', () => {
    const startMs = Date.now();
    const harness = mountHookHarness(bridge, ClockHost, {
      active: true,
      origins: [startMs],
      boardVisible: true,
    });

    expect(collectText(harness.getTree())).toBe('0s');
    const writesAfterMount = stateWriteCounter.writes;

    // 同秒内推进 750ms（3 次 250ms 内部检测）：整秒未变，零 state 写入
    vi.advanceTimersByTime(750);
    expect(stateWriteCounter.writes).toBe(writesAfterMount);

    // 跨过 1s / 2s / 3s 整秒边界，每秒精准触发一次 state 更新
    vi.advanceTimersByTime(250);
    expect(stateWriteCounter.writes).toBe(writesAfterMount + 1);
    harness.rerender();
    expect(collectText(harness.getTree())).toBe('1s');

    vi.advanceTimersByTime(1000);
    expect(stateWriteCounter.writes).toBe(writesAfterMount + 2);
    harness.rerender();
    expect(collectText(harness.getTree())).toBe('2s');

    vi.advanceTimersByTime(1000);
    expect(stateWriteCounter.writes).toBe(writesAfterMount + 3);
    harness.rerender();
    expect(collectText(harness.getTree())).toBe('3s');

    // 看板隐藏后暂停计时，经过 10 秒零写入；重新显示时立刻对齐到 13s
    harness.rerender({ active: true, origins: [startMs], boardVisible: false });
    const writesWhileHidden = stateWriteCounter.writes;
    vi.advanceTimersByTime(10_000);
    expect(stateWriteCounter.writes).toBe(writesWhileHidden);

    harness.rerender({ active: true, origins: [startMs], boardVisible: true });
    harness.rerender();
    expect(collectText(harness.getTree())).toBe('13s');
    harness.unmount();
  });

  it('selectLiveOverviewSnapshot 为运行中 SubAgent 注入 createdUnixMs，且 AgentsCard / TerminalsCard 均无需父快照重算即可按秒跳动', () => {
    const startMs = Date.now();
    const view = {
      ...createEmptySessionViewState(),
      turnStatus: 'TURN_STATUS_RUNNING' as const,
      activeTurnId: 'turn-1',
      externalSubagents: [
        {
          subagentId: 'agy-subagent:call_1',
          parentSubagentId: '',
          parentToolCallId: 'call_1',
          recognitionTier: 'heuristic',
          title: 'Carbon Reviewer',
          description: '审查改动',
          state: 'running',
          canCancel: false,
          cwd: '',
          createdUnixMs: startMs,
          updatedUnixMs: startMs,
          activities: [],
          items: [],
          latestText: '',
        },
      ],
    };

    const snap = selectLiveOverviewSnapshot({ view, now: startMs });
    expect(snap.agentsAndWatchers.subAgents[0]?.createdUnixMs).toBe(startMs);
    expect(snap.agentsAndWatchers.subAgents[0]?.elapsedLabel).toBe('0s');

    const readRowElapsed = (tree: unknown, created: number) => {
      const nows = collectPropsByKey(tree, 'now').filter((v): v is number => typeof v === 'number');
      expect(nows.length).toBeGreaterThan(0);
      return durationLabel(Math.max(0, nows[0]! - created));
    };

    // AgentsCard：传入固定不变的 agents 快照，运行中条目每秒跳动，已完成条目保持静态 42s
    const agentsProp: LiveOverviewSnapshot['agentsAndWatchers'] = {
      totalCount: 2,
      hasLiveOrApproval: true,
      subAgents: [
        {
          id: 'agy-subagent:call_1',
          subagentId: 'agy-subagent:call_1',
          kind: 'external_subagent',
          role: 'Carbon Reviewer',
          status: 'running',
          hint: '审查改动',
          createdUnixMs: startMs,
          elapsedLabel: '0s',
        },
        {
          id: 'agy-subagent:call_done',
          subagentId: 'agy-subagent:call_done',
          kind: 'external_subagent',
          role: 'Done Worker',
          status: 'done',
          hint: '已完成',
          createdUnixMs: startMs - 42_000,
          elapsedLabel: '42s',
        },
      ],
      watchers: [],
    };
    const agentsHarness = mountHookHarness(bridge, AgentsCard, {
      agents: agentsProp,
      boardVisible: true,
    });
    expect(readRowElapsed(agentsHarness.getTree(), startMs)).toBe('0s');
    vi.advanceTimersByTime(1000);
    agentsHarness.rerender();
    expect(readRowElapsed(agentsHarness.getTree(), startMs)).toBe('1s');
    vi.advanceTimersByTime(1000);
    agentsHarness.rerender();
    expect(readRowElapsed(agentsHarness.getTree(), startMs)).toBe('2s');
    const passedAgents = collectPropsByKey(agentsHarness.getTree(), 'agent') as Array<{
      id?: string;
      elapsedLabel?: string;
    }>;
    expect(passedAgents.find((a) => a.id === 'agy-subagent:call_done')?.elapsedLabel).toBe('42s');
    agentsHarness.unmount();

    // TerminalsCard：空闲静置 20 秒后新启动任务，立刻对齐当前时刻并逐秒递增
    const termHarness = mountHookHarness(bridge, TerminalsCard, {
      terminals: [] as readonly LiveTerminalItem[],
      paneIdx: 0 as const,
      boardVisible: true,
    });
    vi.advanceTimersByTime(20_000);
    const taskStartMs = Date.now();
    const runningTerminal: LiveTerminalItem = {
      taskId: 'ext-1',
      scope: 'agent',
      title: 'pnpm build',
      command: 'pnpm build',
      uptimeLabel: '0s',
      createdUnixMs: taskStartMs,
      running: true,
      active: true,
      outcome: 'running',
    };
    termHarness.rerender({
      terminals: [runningTerminal],
      paneIdx: 0 as const,
      boardVisible: true,
    });
    termHarness.rerender();
    expect(readRowElapsed(termHarness.getTree(), taskStartMs)).toBe('0s');
    vi.advanceTimersByTime(1000);
    termHarness.rerender();
    expect(readRowElapsed(termHarness.getTree(), taskStartMs)).toBe('1s');
    vi.advanceTimersByTime(1000);
    termHarness.rerender();
    expect(readRowElapsed(termHarness.getTree(), taskStartMs)).toBe('2s');
    termHarness.unmount();
  });
});
