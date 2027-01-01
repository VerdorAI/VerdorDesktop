/**
 * `[Test]` 侧栏会话卡片时间槽四格 R 角方格后台指示器（子智能体 / `WAITING_ASYNC` / 会话级后台终端与定时任务）全链路单测。
 *
 * @remarks
 * 严守 `spec/0003`（`<= 400` 行）、`spec/0008` 与 `spec/0015`：覆盖 `isSessionBackgroundTaskRunning` 分类门控、
 * `selectSidebarRunningBgTaskSig` 多节点隔离与低频稳定性、`applyBackgroundTaskNotice` /
 * `refreshActiveSessionTasks` 单调序号跨机时钟免疫与防提前闪烁、`hydrateSessionTasks`/`refreshSessionTasks`
 * 节点分桶隔离及 `SidebarSessionRow` 时间槽四格指示器替换时间/复用 Hover 淡出/置顶共存/暂隐与顺时针四步相位矩阵。
 */

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LazyMotion, domMax } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import {
  normalizeBackgroundTaskSummary,
  type BackgroundTaskSummary__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import { SidebarSessionRow, type SidebarSessionRowProps } from '@/features/sidebar';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import {
  isSessionBackgroundTaskRunning,
  parseSidebarRunningBgTaskSig,
  selectSidebarRunningBgTaskSig,
  useTerminalStore,
} from '@/stores/terminal.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const makeTask = (
  overrides: Partial<BackgroundTaskSummary__Output> = {},
): BackgroundTaskSummary__Output =>
  normalizeBackgroundTaskSummary({
    taskId: 'task-1',
    sessionId: 'sess-1',
    workspaceRoot: '/repo/demo',
    scope: 'TASK_SCOPE_SESSION',
    status: 'TASK_STATUS_RUNNING',
    category: 'TASK_CATEGORY_AGENT_PTY',
    title: 'pnpm dev',
    updatedUnixMs: '1700000000000',
    ...overrides,
  });

const makeScheduleMeta = (overrides: { durable?: boolean; automationId?: string; kind?: string }) => ({
  kind: overrides.kind ?? 'cron',
  expression: '0 9 * * *',
  timezone: '',
  promptSummary: '',
  recurring: (overrides.kind ?? 'cron') === 'cron',
  durable: overrides.durable ?? false,
  nextFireUnixMs: '0',
  fireCount: 0,
  maxIterations: 0,
  automationId: overrides.automationId ?? '',
});

const makeSession = (
  id: string,
  overrides: Partial<SessionSummary__Output> = {},
): SessionSummary__Output =>
  makeSessionSummary({
    sessionId: id,
    title: `会话 ${id}`,
    latestSeq: '10',
    lastReadSeq: '10',
    undoCount: 0,
    redoCount: 0,
    providerId: 'bamboo',
    ...overrides,
  });

const noop = () => {};
const makeRowProps = (
  session: SessionSummary__Output,
  overrides: Partial<SidebarSessionRowProps> = {},
): SidebarSessionRowProps => ({
  session, sectionId: 'today', displayTitle: session.title, tagTransition: null,
  indicator: 'idle', isPinned: false, mountBadgeLabel: 'VerdorDesktop',
  activeSubSessionCount: 0, relativeTimeLabel: '1m', isActive: false, isArchiving: false,
  isEditing: false, editingInitialTitle: '', isSavingRename: false, bgBrowserControlState: null,
  hoverCardDisabled: false, hoverActionsMounted: false, onHoverTarget: noop,
  onSelectSession: noop, onStartInlineRename: noop, onCommitInlineRename: async () => {},
  onCancelInlineRename: noop, onRowContextMenu: noop, onQuickMarkRead: noop,
  onQuickPinToggle: noop, onOpenContextMenuFromButton: noop, ...overrides,
});

const renderRow = (props: SidebarSessionRowProps): string =>
  renderToStaticMarkup(
    React.createElement(
      LazyMotion,
      { features: domMax, strict: true },
      React.createElement(SidebarSessionRow, props),
    ),
  );

describe('isSessionBackgroundTaskRunning 与多节点低频签名选择器', () => {
  beforeEach(() => {
    useTerminalStore.getState().reset();
  });

  afterEach(() => {
    resetVerdorClientForTests();
    useTerminalStore.getState().reset();
  });

  it('精准区分会话级活跃后台任务与工作区终端/持久化自动化/终态任务', () => {
    expect(isSessionBackgroundTaskRunning(makeTask())).toBe(true);
    expect(isSessionBackgroundTaskRunning(makeTask({ kind: 'daemon', category: 'TASK_CATEGORY_AGENT_PTY' }))).toBe(true);
    expect(isSessionBackgroundTaskRunning(makeTask({ category: 'TASK_CATEGORY_ACP_HOSTED_TERMINAL' }))).toBe(true);
    expect(isSessionBackgroundTaskRunning(makeTask({ category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND' }))).toBe(true);
    expect(
      isSessionBackgroundTaskRunning(
        makeTask({
          category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
          status: 'TASK_STATUS_SCHEDULED',
          scheduleMeta: makeScheduleMeta({ kind: 'timer', durable: false }),
        }),
      ),
    ).toBe(true);

    // 排除工作区用户交互终端、持久化 Cron、关联自动化投影与终态任务
    expect(
      isSessionBackgroundTaskRunning(makeTask({ scope: 'TASK_SCOPE_WORKSPACE', category: 'TASK_CATEGORY_USER_PTY' })),
    ).toBe(false);
    expect(isSessionBackgroundTaskRunning(makeTask({ sessionId: '' }))).toBe(false);
    expect(
      isSessionBackgroundTaskRunning(
        makeTask({
          category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
          status: 'TASK_STATUS_SCHEDULED',
          scheduleMeta: makeScheduleMeta({ durable: true }),
        }),
      ),
    ).toBe(false);
    expect(
      isSessionBackgroundTaskRunning(
        makeTask({
          category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
          status: 'TASK_STATUS_SCHEDULED',
          scheduleMeta: makeScheduleMeta({ automationId: 'auto-1' }),
        }),
      ),
    ).toBe(false);
    expect(isSessionBackgroundTaskRunning(makeTask({ status: 'TASK_STATUS_EXITED' }))).toBe(false);
  });

  it('applyBackgroundTaskNotice 0ms 同步非活跃/远端节点且对未知 SCHEDULED 不提前闪烁', () => {
    const store = useTerminalStore.getState();
    store.projectNode('node-local');

    // 先写入完整富字段任务，验证 Notice 更新状态时不洗白 command
    store.upsertSessionTask(
      makeTask({
        taskId: 't-local',
        sessionId: 'sess-bg',
        command: 'vite --port 5173',
        category: 'TASK_CATEGORY_AGENT_PTY',
      }),
      'node-local',
    );
    // 远端节点非活跃会话通过 Notice 启动 RUNNING 任务
    store.applyBackgroundTaskNotice(
      { taskId: 't-remote', sessionId: 'sess-remote', scope: 'TASK_SCOPE_SESSION', status: 'TASK_STATUS_RUNNING', title: 'cargo test' },
      'node-remote',
    );
    // 未知 TASK_STATUS_SCHEDULED（缺少 durable/automationId 元数据）不得提前落壳闪亮绕边
    store.applyBackgroundTaskNotice(
      { taskId: 't-cron-unknown', sessionId: 'sess-cron', scope: 'TASK_SCOPE_SESSION', status: 'TASK_STATUS_SCHEDULED', title: 'daily cron' },
      'node-remote',
    );

    const sigBefore = selectSidebarRunningBgTaskSig(useTerminalStore.getState());
    const idx = parseSidebarRunningBgTaskSig(sigBefore);
    expect(idx.scopedKeys.has('node-local::sess-bg')).toBe(true);
    expect(idx.scopedKeys.has('node-remote::sess-remote')).toBe(true);
    expect(idx.scopedKeys.has('node-remote::sess-cron')).toBe(false);
    expect(idx.scopedKeys.has('node-local::sess-remote')).toBe(false);

    // 抽屉开关与工作区用户终端不改变侧栏后台运行签名
    useTerminalStore.setState({
      drawerOpen: true,
      tasks: [makeTask({ taskId: 'user-shell', sessionId: '', scope: 'TASK_SCOPE_WORKSPACE', category: 'TASK_CATEGORY_USER_PTY' })],
    });
    expect(selectSidebarRunningBgTaskSig(useTerminalStore.getState())).toBe(sigBefore);

    // Notice 报告终态后立即清零并保留原任务 command 详情
    store.applyBackgroundTaskNotice(
      { taskId: 't-local', sessionId: 'sess-bg', status: 'TASK_STATUS_EXITED' },
      'node-local',
    );
    const updatedLocal = useTerminalStore.getState().sessionTasksBySessionId['sess-bg']?.find((t) => t.taskId === 't-local');
    expect(updatedLocal?.command).toBe('vite --port 5173');
    expect(updatedLocal?.status).toBe('TASK_STATUS_EXITED');
    expect(parseSidebarRunningBgTaskSig(selectSidebarRunningBgTaskSig(useTerminalStore.getState())).scopedKeys.has('node-local::sess-bg')).toBe(false);
  });

  it('refreshActiveSessionTasks 基于客户端单调序号免疫远端时钟超前/落后，且不复活在途终态任务', async () => {
    let resolveRpc!: (tasks: BackgroundTaskSummary__Output[]) => void;
    const listBackgroundTasks = vi.fn(
      () => new Promise<BackgroundTaskSummary__Output[]>((resolve) => { resolveRpc = resolve; }),
    );
    setVerdorClientForTests({ listBackgroundTasks } as never);

    // 1) 远端时钟超前 +5min 的陈旧活跃任务（RPC 返回中已消失）必须正常收敛，杜绝僵尸绕边
    useTerminalStore.getState().upsertSessionTask(
      makeTask({ taskId: 't-skew-ahead-stale', sessionId: 'sess-stale', status: 'TASK_STATUS_RUNNING', updatedUnixMs: String(Date.now() + 300_000) }),
    );
    // 2) 在途将收到 EXITED Notice 的任务，即使旧 RPC 快照仍带 RUNNING 也不得被复活
    useTerminalStore.getState().upsertSessionTask(
      makeTask({ taskId: 't-finished-midflight', sessionId: 'sess-done-mid', status: 'TASK_STATUS_RUNNING' }),
    );

    const refreshPromise = useTerminalStore.getState().refreshActiveSessionTasks();

    // RPC 在途期间：新启动任务（即使远端时钟落后 -5min）写入，且 t-finished-midflight 收到终态 Notice
    useTerminalStore.getState().upsertSessionTask(
      makeTask({ taskId: 't-skew-behind-new', sessionId: 'sess-new-mid', status: 'TASK_STATUS_RUNNING', updatedUnixMs: String(Date.now() - 300_000) }),
    );
    useTerminalStore.getState().applyBackgroundTaskNotice({
      taskId: 't-finished-midflight',
      sessionId: 'sess-done-mid',
      status: 'TASK_STATUS_EXITED',
    });

    resolveRpc([
      makeTask({ taskId: 't-fresh', sessionId: 'sess-live', status: 'TASK_STATUS_RUNNING' }),
      makeTask({ taskId: 't-finished-midflight', sessionId: 'sess-done-mid', status: 'TASK_STATUS_RUNNING' }),
    ]);
    await refreshPromise;

    const idx = parseSidebarRunningBgTaskSig(selectSidebarRunningBgTaskSig(useTerminalStore.getState()));
    expect(idx.defaultSessionIds.has('sess-live')).toBe(true);
    expect(idx.defaultSessionIds.has('sess-new-mid')).toBe(true);
    expect(idx.defaultSessionIds.has('sess-stale')).toBe(false);
    expect(idx.defaultSessionIds.has('sess-done-mid')).toBe(false);
  });

  it('hydrateSessionTasks 与 refreshSessionTasks 严格按显式 nodeId 写入对应节点分桶，不污染活跃节点', async () => {
    const listRemote = vi.fn().mockResolvedValue([
      makeTask({ taskId: 't-r1', sessionId: 'sess-shared', status: 'TASK_STATUS_RUNNING' }),
    ]);
    setVerdorClientForTests({
      forNode: (nodeId: string) => ({ listBackgroundTasks: nodeId === 'node-b' ? listRemote : vi.fn() }),
    } as never);

    const store = useTerminalStore.getState();
    store.projectNode('node-a');
    store.hydrateSessionTasks(
      'sess-shared',
      [makeTask({ taskId: 't-b0', sessionId: 'sess-shared', status: 'TASK_STATUS_RUNNING' })],
      'node-b',
    );
    expect(useTerminalStore.getState().sessionTasksBySessionId['sess-shared']).toBeUndefined();
    expect(useTerminalStore.getState().byNode['node-b']?.sessionTasksBySessionId['sess-shared']?.[0]?.taskId).toBe('t-b0');

    await useTerminalStore.getState().refreshSessionTasks('sess-shared', 'node-b');
    expect(useTerminalStore.getState().sessionTasksBySessionId['sess-shared']).toBeUndefined();
    const idx = parseSidebarRunningBgTaskSig(selectSidebarRunningBgTaskSig(useTerminalStore.getState()));
    expect(idx.scopedKeys.has('node-b::sess-shared')).toBe(true);
    expect(idx.scopedKeys.has('node-a::sess-shared')).toBe(false);
  });
});

describe('SidebarSessionRow 时间槽四格小 R 角后台指示器矩阵', () => {
  it('普通空闲行与仅主对话常规回复行显示相对时间且不挂载四格，后台任务行在时间槽位替换时间并复用 session-row-time Hover 淡出', () => {
    const idleHtml = renderRow(makeRowProps(makeSession('s-idle')));
    expect(idleHtml).not.toContain('data-slot="session-bg-running-indicator"');
    expect(idleHtml).not.toContain('data-slot="session-bg-orbit"');
    expect(idleHtml).not.toContain('data-bg-running="true"');
    expect(idleHtml).toContain('>1m<');

    const mainRunningHtml = renderRow(makeRowProps(makeSession('s-main'), { indicator: 'running', hasBackgroundTaskRunning: false }));
    expect(mainRunningHtml).not.toContain('data-slot="session-bg-running-indicator"');
    expect(mainRunningHtml).toContain('data-slot="session-status-spine"');
    expect(mainRunningHtml).toContain('>1m<');

    const bgIdleHtml = renderRow(makeRowProps(makeSession('s-bg-idle'), { hasBackgroundTaskRunning: true }));
    expect(bgIdleHtml).toContain('data-slot="session-bg-running-indicator"');
    expect(bgIdleHtml).toContain('data-bg-running="true"');
    expect(bgIdleHtml).not.toContain('data-slot="session-bg-orbit"');
    // 挂在 session-meta-time 内部替换相对时间文本，携带 session-row-time 随 Hover 淡出，且 2×2 顺时针顺序为 0 -> 1 -> 3 -> 2
    expect(bgIdleHtml).not.toContain('>1m<');
    expect(bgIdleHtml).toMatch(
      /data-slot="session-meta-time"[^>]*><span[^>]*data-slot="session-bg-running-indicator"[^>]*class="session-row-time verdor-sidebar-bg-quad"[\s\S]*data-quad-step="0"[\s\S]*data-quad-step="1"[\s\S]*data-quad-step="3"[\s\S]*data-quad-step="2"/,
    );

    const bgActiveHtml = renderRow(makeRowProps(makeSession('s-bg-active'), { isActive: true, hasBackgroundTaskRunning: true }));
    expect(bgActiveHtml).toContain('data-slot="session-bg-running-indicator"');
    expect(bgActiveHtml).toContain('data-active="true"');
    expect(bgActiveHtml).not.toContain('>1m<');

    // 已置顶 + +N -M + 标签胶囊共存时，四格位于置顶图标左侧替换时间，不破坏第 2 行联合槽结构
    const bgPinnedWithRightSlotHtml = renderRow(
      makeRowProps(
        makeSession('s-bg-pinned', {
          tags: [{
            tagId: 't1',
            name: '我的任务',
            icon: 'flame',
            colorToken: 'vermilion',
            origin: 'TAG_ORIGIN_USER',
            taggedByModel: '',
            reason: '',
            createdUnixMs: '1',
          }],
          editDiff: { additions: 448, deletions: 59, filesChanged: 3, updatedUnixMs: '1' },
        }),
        { isPinned: true, hasBackgroundTaskRunning: true },
      ),
    );
    expect(bgPinnedWithRightSlotHtml).toContain('data-slot="session-pin-indicator"');
    expect(bgPinnedWithRightSlotHtml).toContain('data-slot="session-sidebar-right-slot"');
    expect(bgPinnedWithRightSlotHtml).toContain('data-slot="session-bg-running-indicator"');
    expect(bgPinnedWithRightSlotHtml).not.toContain('>1m<');
    expect(bgPinnedWithRightSlotHtml.indexOf('data-slot="session-bg-running-indicator"')).toBeLessThan(
      bgPinnedWithRightSlotHtml.indexOf('data-slot="session-pin-indicator"'),
    );

    expect(
      renderRow(makeRowProps(makeSession('s-wait', { foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' }))),
    ).toContain('data-slot="session-bg-running-indicator"');
    expect(renderRow(makeRowProps(makeSession('s-sub'), { activeSubSessionCount: 2 }))).toContain(
      'data-slot="session-bg-running-indicator"',
    );
  });

  it('待审批、失败、归档、编辑、拖拽占位与离线态暂隐指示器，且 globals.css 严守七档小圆角与降级契约', () => {
    const cases: Array<Partial<SidebarSessionRowProps>> = [
      { indicator: 'approval_needed', hasBackgroundTaskRunning: true },
      { indicator: 'failed', hasBackgroundTaskRunning: true },
      { isArchiving: true, hasBackgroundTaskRunning: true },
      { isEditing: true, editingInitialTitle: '新标题', hasBackgroundTaskRunning: true },
      { isDragSource: true, hasBackgroundTaskRunning: true },
      { deviceOffline: true, hasBackgroundTaskRunning: true },
    ];
    for (const override of cases) {
      const html = renderRow(makeRowProps(makeSession('s-suppressed'), override));
      expect(html).not.toContain('data-slot="session-bg-running-indicator"');
      expect(html).not.toContain('data-bg-running="true"');
    }

    const globalsCss = fs.readFileSync(path.resolve(process.cwd(), 'src/renderer/styles/globals.css'), 'utf8');
    expect(globalsCss).not.toContain('verdor-sidebar-bg-orbit');
    expect(globalsCss).toContain('.verdor-sidebar-bg-quad');
    expect(globalsCss).toContain('var(--verdor-radius-xs)');
    expect(globalsCss).toContain('animation-delay: -1.2s;');
    expect(globalsCss).toContain('animation-delay: -0.8s;');
    expect(globalsCss).toContain('animation-delay: -0.4s;');
  });
});
