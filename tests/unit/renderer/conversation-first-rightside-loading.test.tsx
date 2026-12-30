/**
 * 对话优先入场门禁、右侧延后投影、用户逃生舱与悬浮看板外壳稳驻冻结（满 180ms 内部轻柔待同步）回归测试（spec/0020 · plan/0107）。
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findElement, mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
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
      if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context|Reducer)$/.test(key)) {
        return [name, original];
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

vi.mock('zustand/react/shallow', () => ({
  useShallow: <T,>(selector: T) => selector,
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

import {
  beginConversationEntrance,
  cancelConversationEntrance,
  completeConversationEntrance,
  getConversationEntranceSnapshot,
  isRightSideDeferredForSession,
  isRightSideStageMounted,
  notifyConversationDataReady,
  registerDeferredRightSideAction,
  resetConversationEntranceGateForTests,
  setRightSideStageMounted,
} from '@/app/layout/conversationEntranceGate';
import { BoardCardsStack } from '@/features/right-side/board/BoardCardsStack';
import { useArtifactStore } from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useProjectStore } from '@/stores/project.store';
import {
  enterSessionOptimistic,
  hydrateSessionFromServer,
  resetCoordinatorForTest,
} from '@/stores/right-side-session.coordinator';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetConversationEntranceGateForTests();
  resetCoordinatorForTest();
  useSessionStore.getState().reset();
  useProjectStore.setState({ projectsById: {}, activeMountIdBySession: {} });
  useUiStore.setState({
    rightOpen: false,
    rightBaseWidth: 340,
    floatingBoardVisible: true,
    boardPlacement: 'floating',
    resolvedMotionMode: 'full',
    isWindowVisible: true,
  });
});

describe('对话优先门禁与右侧延后加载契约', () => {
  it('支持单调 epoch 快速连切作废旧会话投影、按优先级冲刷挂起动作与安全兜底超时自动释放', () => {
    vi.useFakeTimers();

    // 1. A -> B -> C 快速连切：B 的挂起投影自动作废，仅保留最新 C
    const order: string[] = [];
    const epochB = beginConversationEntrance('sess-b', {
      mode: 'session-switch',
      forceInNonBrowser: true,
    });
    registerDeferredRightSideAction('sess-b', 'right-side-projection', () => order.push('B-proj'));

    const epochC = beginConversationEntrance('sess-c', {
      mode: 'session-switch',
      forceInNonBrowser: true,
    });
    expect(epochC).toBeGreaterThan(epochB);
    expect(isRightSideDeferredForSession('sess-b')).toBe(false);
    expect(isRightSideDeferredForSession('sess-c')).toBe(true);

    // 乱序登记，释放时必须按固定优先级（projection -> session-start-board -> providers -> subagent）执行
    registerDeferredRightSideAction('sess-c', 'reveal-subagent-board', () => order.push('C-subagent'));
    registerDeferredRightSideAction('sess-c', 'providers-session-focus-sync', () => order.push('C-providers'));
    registerDeferredRightSideAction('sess-c', 'right-side-projection', () => order.push('C-proj-stale'));
    registerDeferredRightSideAction('sess-c', 'right-side-projection', () => order.push('C-proj-latest'));
    registerDeferredRightSideAction('sess-c', 'session-start-board', () => order.push('C-start-board'));

    // new-session 门禁不因后续普通 beginConversationEntrance 而被降级或清空队列
    beginConversationEntrance('sess-d', { mode: 'new-session', forceInNonBrowser: true });
    const startBoardD = vi.fn();
    registerDeferredRightSideAction('sess-d', 'session-start-board', startBoardD);
    beginConversationEntrance('sess-d', { mode: 'route-enter', forceInNonBrowser: true });
    expect(getConversationEntranceSnapshot().mode).toBe('new-session');

    // 数据就绪后若异常未回调完成，安全兜底上限到期自动释放
    notifyConversationDataReady('sess-d', { maxSettleMs: 300 });
    vi.advanceTimersByTime(299);
    expect(startBoardD).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(startBoardD).toHaveBeenCalledTimes(1);
    expect(isRightSideDeferredForSession('sess-d')).toBe(false);

    // 验证优先级冲刷顺序
    order.length = 0;
    beginConversationEntrance('sess-c', { mode: 'route-enter', forceInNonBrowser: true });
    registerDeferredRightSideAction('sess-c', 'reveal-subagent-board', () => order.push('subagent'));
    registerDeferredRightSideAction('sess-c', 'load-subsessions', () => order.push('subsessions'));
    registerDeferredRightSideAction('sess-c', 'providers-session-focus-sync', () => order.push('providers'));
    registerDeferredRightSideAction('sess-c', 'session-start-board', () => order.push('start-board'));
    registerDeferredRightSideAction('sess-c', 'right-side-projection', () => order.push('projection'));
    completeConversationEntrance('sess-c');
    expect(order).toEqual(['projection', 'start-board', 'providers', 'subsessions', 'subagent']);

    // cancelConversationEntrance 丢弃尚未执行的挂起动作
    const cancelledFn = vi.fn();
    beginConversationEntrance('sess-e', { mode: 'route-enter', forceInNonBrowser: true });
    registerDeferredRightSideAction('sess-e', 'right-side-projection', cancelledFn);
    cancelConversationEntrance('sess-e');
    expect(cancelledFn).not.toHaveBeenCalled();
    expect(isRightSideDeferredForSession('sess-e')).toBe(false);

    setRightSideStageMounted(true);
    expect(isRightSideStageMounted()).toBe(true);
    setRightSideStageMounted(false);
    expect(isRightSideStageMounted()).toBe(false);
  });

  it('用户主动点击触发逃生舱先冲刷挂起投影再叠加操作，而被动 revealBoardForSubagent 排队不击穿门禁', () => {
    // 会话 A 壳体展开（rightOpen=true），切向 B（B 持久态为 rightOpen=false）
    useUiStore.setState({ rightOpen: true, inspectorOpen: true, boardPlacement: 'floating', floatingBoardVisible: false });

    beginConversationEntrance('sess-b', { mode: 'session-switch', forceInNonBrowser: true });
    registerDeferredRightSideAction('sess-b', 'right-side-projection', () => {
      useUiStore.setState({ rightOpen: false, inspectorOpen: false });
    });

    // 1. 被动 revealBoardForSubagent 绝不击穿门禁
    useUiStore.getState().revealBoardForSubagent();
    expect(isRightSideDeferredForSession('sess-b')).toBe(true);
    expect(useUiStore.getState().floatingBoardVisible).toBe(false);

    // 2. 用户主动按 toggleRight：必须先冲刷 B 的 rightOpen=false，再取反为 true，绝不误判为 false 或被后覆盖
    useUiStore.getState().toggleRight();
    expect(isRightSideDeferredForSession('sess-b')).toBe(false);
    expect(useUiStore.getState().rightOpen).toBe(true);
    // 同批次冲刷的被动 subagent 弹板也在逃生舱释放后生效
    expect(useUiStore.getState().floatingBoardVisible).toBe(true);
  });

  it('session-switch 门禁期协调器保持壳体占位、清空旧瞬态 Sheet/Tab 防串台，待对话落稳后再原子投影 B 状态', () => {
    // 上一会话 A：展开右侧栏（宽 420）并打开文件 Sheet 与文件标签
    useUiStore.setState((prev) => ({
      rightOpen: true,
      inspectorOpen: true,
      rightBaseWidth: 420,
      panes: [
        {
          ...prev.panes[0],
          activeTab: 'files',
          sheetOpen: true,
          selectedItemPath: 'src/a.ts',
          openFileTabs: [{ root: '/repo-a', path: 'src/a.ts', pinned: false, mode: 'source' }],
        },
        prev.panes[1],
      ],
    }));

    beginConversationEntrance('sess-b', { mode: 'session-switch', forceInNonBrowser: true });
    enterSessionOptimistic('sess-b', undefined, 'node-1', { deferUiProjection: true });

    // 门禁期内：外壳占位维持 A（rightOpen=true, width=420），但旧覆盖 Sheet 与文件标签已立刻清空防串台
    const duringGate = useUiStore.getState();
    expect(duringGate.rightOpen).toBe(true);
    expect(duringGate.rightBaseWidth).toBe(420);
    expect(duringGate.panes[0].sheetOpen).toBe(false);
    expect(duringGate.panes[0].openFileTabs).toEqual([]);
    expect(duringGate.panes[0].selectedItemPath).toBeNull();

    // 冷会话 B 服务端快照返回（right_open: false, right_base_width: 360）：仅落缓存排队，不立即改变当前壳体
    hydrateSessionFromServer(
      'sess-b',
      {
        sessionId: 'sess-b',
        schemaVersion: 1,
        revision: 2,
        stateJson: JSON.stringify({
          right_open: false,
          right_base_width: 360,
          right_split: false,
          split_ratio: 0.5,
          panes: [
            { open_tabs: ['git'], active_tab: 'git', open_plugin_tabs: [], active_plugin_tab_id: '', open_file_tabs: [], sheet_open: false, custom_sheet_width: null, selected_item_path: '', selected_item_root: '', fs_view_mode: 'source', fs_filter: '' },
            { open_tabs: [], active_tab: '', open_plugin_tabs: [], active_plugin_tab_id: '', open_file_tabs: [], sheet_open: false, custom_sheet_width: null, selected_item_path: '', selected_item_root: '', fs_view_mode: 'source', fs_filter: '' },
          ],
          git: { sub_view: 'changes', diff_filter: 'all', diff_view_mode: 'unified' },
          terminal: { active_task_id: '' },
          workspace_context: { active_mount_id: '' },
          browser: { active_pane_tabs: [] },
        }),
        updatedByClientId: 'other',
        updatedUnixMs: 2000,
      },
      {
        validRoots: ['/repo-b'],
        hasWorkspaceOrMounts: true,
        validMountIds: [],
        registeredPluginTabIds: [],
        pluginsReady: true,
        validTerminalTaskIds: [],
        terminalTasksReady: true,
        isArchived: false,
      },
      { nodeId: 'node-1', isCurrentActive: true },
    );
    expect(useUiStore.getState().rightOpen).toBe(true);
    expect(useUiStore.getState().rightBaseWidth).toBe(420);

    // 对话动画完毕释放门禁 -> B 状态一次性原子投影生效
    completeConversationEntrance('sess-b');
    expect(useUiStore.getState().rightOpen).toBe(false);
    expect(useUiStore.getState().rightBaseWidth).toBe(360);
    expect(useUiStore.getState().panes[0].activeTab).toBe('git');
  });

  it('BoardCardsStack 在 deferred 期暂停全部看板 RPC（含多仓 Git）且外壳稳驻不淡出，满 180ms 才轻柔待同步，释放后立即加载', () => {
    vi.useFakeTimers();
    const sessB = makeSessionSummary({
      sessionId: 'sess-b',
      title: 'B 项目',
      workspaceRoot: '/repo-b',
      projectId: 'proj-b',
      mountedRepos: [
        {
          mountId: 'm-1',
          originRootPath: '/repo-b',
          activeTargetPath: '/repo-b',
          mountAlias: '主仓',
          status: 'active',
        } as never,
        {
          mountId: 'm-2',
          originRootPath: '/repo-b-sub',
          activeTargetPath: '/repo-b-sub',
          mountAlias: '子仓',
          status: 'active',
        } as never,
      ],
    });
    useSessionStore.setState({
      activeSessionId: 'sess-b',
      view: { ...useSessionStore.getState().view, session: sessB },
    });
    useConnectionStore.setState((prev) => ({
      connection: {
        ...prev.connection,
        status: 'connected',
        handshake: { ...(prev.connection.handshake ?? ({} as never)), capabilities: ['artifacts.v1'], daemonEpoch: 'e1' } as never,
      },
    }));

    const loadArtifactsSpy = vi.spyOn(useArtifactStore.getState(), 'loadSessionArtifacts').mockResolvedValue([]);
    const refreshBoardSpy = vi.spyOn(usePluginStore.getState(), 'refreshBoardStatus').mockResolvedValue([] as never);
    const loadSubSpy = vi.spyOn(useSessionStore.getState(), 'loadSubSessions').mockResolvedValue([]);
    const loadGitSpy = vi.spyOn(useWorkspaceStore.getState(), 'loadWorkspaceGit').mockResolvedValue();

    // 1. session-switch 门禁期内（visible=true, deferred=true, t=0）：零 RPC（含多仓后台 Git），外壳保持 opacity: 1, x: 0 稳驻，且 <180ms 不亮待同步态
    const stack = mountHookHarness(bridge, BoardCardsStack, {
      visible: true,
      deferred: true,
      embedded: false,
      floatingWidthPx: 356,
    });
    expect(loadArtifactsSpy).not.toHaveBeenCalled();
    expect(refreshBoardSpy).not.toHaveBeenCalled();
    expect(loadSubSpy).not.toHaveBeenCalled();
    expect(loadGitSpy).not.toHaveBeenCalled();

    const firstMotionCard = findElement(
      stack.getTree(),
      (el) => Boolean(el.props?.animate && typeof el.props.animate === 'object' && 'opacity' in (el.props.animate as Record<string, unknown>)),
    );
    expect(firstMotionCard?.props.animate).toEqual({ opacity: 1, x: 0 });
    const stackRootAtT0 = findElement(stack.getTree(), (el) => el.props?.['data-slot'] === 'board-cards-stack');
    expect(stackRootAtT0?.props['data-board-sync-pending']).toBeUndefined();

    // 2. 超过 180ms 仍处于 deferred（模拟慢网加载）：仍零 RPC，但仅内部动态层开启轻柔待同步态
    vi.advanceTimersByTime(180);
    stack.rerender();
    expect(loadArtifactsSpy).not.toHaveBeenCalled();
    expect(loadGitSpy).not.toHaveBeenCalled();
    const stackRootSlow = findElement(stack.getTree(), (el) => el.props?.['data-slot'] === 'board-cards-stack');
    expect(stackRootSlow?.props['data-board-sync-pending']).toBe('true');

    // 3. 门禁释放（deferred=false）：立刻触发全部看板数据加载（含多仓 Git），同步清除待同步态并继续保持 opacity: 1, x: 0
    stack.rerender({
      visible: true,
      deferred: false,
      embedded: false,
      floatingWidthPx: 356,
    });
    expect(loadArtifactsSpy).toHaveBeenCalledWith('sess-b');
    expect(refreshBoardSpy).toHaveBeenCalled();
    expect(loadSubSpy).toHaveBeenCalledWith('sess-b', { dedupe: true });
    expect(loadGitSpy).toHaveBeenCalledWith('/repo-b', { silent: true });
    expect(loadGitSpy).toHaveBeenCalledWith('/repo-b-sub', { silent: true, background: true });

    const visibleMotionCard = findElement(
      stack.getTree(),
      (el) => Boolean(el.props?.animate && typeof el.props.animate === 'object' && 'opacity' in (el.props.animate as Record<string, unknown>)),
    );
    expect(visibleMotionCard?.props.animate).toEqual({ opacity: 1, x: 0 });
    const stackRootLive = findElement(stack.getTree(), (el) => el.props?.['data-slot'] === 'board-cards-stack');
    expect(stackRootLive?.props['data-board-sync-pending']).toBeUndefined();
    stack.unmount();
  });
});
