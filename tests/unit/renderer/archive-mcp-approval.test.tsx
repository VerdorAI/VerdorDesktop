import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PendingApproval__Output, SessionRuntimeState__Output } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';

const { hookBridge, mockArchiveAction } = vi.hoisted(() => ({
  hookBridge: { current: null as HookDispatcher | null },
  mockArchiveAction: vi.fn(async () => {}),
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useDebugValue: ((...a: Parameters<typeof actual.useDebugValue>) =>
      hookBridge.current ? undefined : actual.useDebugValue(...a)) as typeof actual.useDebugValue,
    useSyncExternalStore: ((sub, snap, sSnap) =>
      hookBridge.current
        ? (sSnap ? sSnap() : snap())
        : actual.useSyncExternalStore(sub, snap, sSnap)) as typeof actual.useSyncExternalStore,
  };
  for (const key of ['useState', 'useMemo', 'useCallback', 'useRef', 'useEffect', 'useContext'] as const) {
    Object.assign(wrapped, {
      [key]: (...args: unknown[]) => {
        const d = (hookBridge.current ?? actual) as unknown as Record<string, (...a: unknown[]) => unknown>;
        return Reflect.apply(d[key]!, d, args);
      },
    });
  }
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign(
      (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()),
      store,
    );
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('@/features/archive/ArchiveProvider', () => ({
  useArchiveActions: () => ({ archive: mockArchiveAction, restore: vi.fn(async () => false), reclaim: vi.fn(async () => {}) }),
}));

import { createEmptySessionViewState, type ApprovalResolvedBannerItem } from '@/entities/timeline/index';
import { ApprovalItem } from '@/features/approval/ApprovalItem';
import { ApprovalResolvedBanner, formatReadableApprovalToolName } from '@/features/approval/ApprovalResolvedBanner';
import { isSessionArchiveApprovalTool, parseSessionArchiveApproval } from '@/features/approval/approvalPreview';
import { ComposerDockedRim, type ComposerDockedRimConfig } from '@/features/composer/ComposerDockedRim';
import { useArchiveStore } from '@/stores/archive.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { createDeferred, findElement, mountHookHarness } from './helpers/settings-test-harness';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const INITIAL_SESSION = useSessionStore.getState();
const INITIAL_ARCHIVE = useArchiveStore.getState();
const INITIAL_UI = useUiStore.getState();

const FULL_PREVIEW_JSON = JSON.stringify({
  reason: '当前开发与验收任务已全部闭环，建议在本轮结束后归档对话',
  worktree_action: 'snapshot_and_remove',
  preview: {
    available: true, snapshot_retention_days: 30, highest_risk: 'notice', is_running: true,
    active_subsession_count: 0, pending_approval_count: 0, pending_delivery_count: 0,
    session_background_task_count: 1, total_subsession_count: 0, has_browser_session: false,
    main_repos: [{
      mount_key: 'm1', mount_alias: 'VerdorDocument', current_branch: 'main',
      is_dirty: true, changed_file_count: 2, untracked_file_count: 0, status_unavailable: false,
    }],
    worktrees: [{
      mount_key: 'm2', mount_alias: 'VerdorDesktop', worktree_branch: 'feat/archive-modal',
      main_branch: 'main', ahead_count: 1, behind_count: 0, is_dirty: false,
      changed_file_count: 0, untracked_file_count: 0, is_shared: false, dir_missing: false,
      can_snapshot: true, risk_level: 'safe', risk_reason_code: '', risk_detail: '',
      recommended_action: 'snapshot_and_remove',
    }],
  },
});

function makeArchiveApproval(overrides: Partial<PendingApproval__Output> = {}): PendingApproval__Output {
  return {
    approvalId: 'apr-archive-1', sessionId: 'sess-arch-1', turnId: 'turn-1', toolCallId: 'tc-archive-1',
    toolName: 'request_session_archive', inputJson: FULL_PREVIEW_JSON, reason: '',
    supportsRewrite: false, createdUnixMs: '1700000000000', originSessionId: '',
    expandsParentScope: false, syncProjectIds: [], interactionKind: '', options: [],
    placeholder: '', prefill: '', subagentId: '', subagentTitle: '', elicitationId: '',
    elicitationUrl: '', originHarnessKind: 'HARNESS_KIND_UNSPECIFIED', originModelId: '',
    originTitle: '', decisionContext: '', toolMeta: null,
    ...overrides,
  };
}

function makeRuntimeState(overrides: Partial<SessionRuntimeState__Output> = {}): SessionRuntimeState__Output {
  return {
    revision: '1', activeTurnId: 'turn-1', turnStatus: 'TURN_STATUS_RUNNING',
    waitingForDecision: false, waitingDecisionTurnId: '', harnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
    modeSwitchPending: false, workspaceSyncPending: false, interruptPending: false,
    queue: null, approvalExecutions: [], turnEndArchivePending: false,
    turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
    promptSuggestion: '', promptSuggestionTurnId: '',
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    asyncWait: null,
    lastMainActivityUnixMs: '0',
    ...overrides,
  };
}

function firstRimItem(tree: React.ReactNode): ComposerDockedRimConfig | null {
  const floatingEl = findElement(
    tree,
    (el) => typeof el.type === 'function' && (el.type as { name?: string }).name === 'FloatingRimLayer',
  );
  return ((floatingEl?.props.floatingItems as ComposerDockedRimConfig[] | undefined) ?? [])[0] ?? null;
}

afterEach(() => {
  hookBridge.current = null;
  mockArchiveAction.mockReset();
  useSessionStore.setState(INITIAL_SESSION, true);
  useArchiveStore.setState(INITIAL_ARCHIVE, true);
  useUiStore.setState(INITIAL_UI, true);
  vi.restoreAllMocks();
});

describe('parseSessionArchiveApproval 与工具名规范化', () => {
  it('识别裸工具名及 MCP 前缀并解析四阶段预检载荷', () => {
    expect(isSessionArchiveApprovalTool('request_session_archive')).toBe(true);
    expect(isSessionArchiveApprovalTool('verdor-core__request_session_archive')).toBe(true);
    expect(isSessionArchiveApprovalTool('mcp__verdor-core__request_session_archive')).toBe(true);
    expect(isSessionArchiveApprovalTool('request_project_mount')).toBe(false);

    const parsed = parseSessionArchiveApproval(
      makeArchiveApproval({ toolName: 'mcp__verdor-core__request_session_archive' }),
    );
    expect(parsed).toMatchObject({
      worktreeAction: 'snapshot_and_remove', previewAvailable: true,
      snapshotRetentionDays: 30, highestRisk: 'notice', sessionBackgroundTaskCount: 1,
    });
    expect(parsed?.reason).toContain('当前开发与验收任务已全部闭环');
    expect(parsed?.mainRepos[0]).toMatchObject({ mountAlias: 'VerdorDocument', changedFileCount: 2 });
    expect(parsed?.worktrees[0]).toMatchObject({
      mountAlias: 'VerdorDesktop', worktreeBranch: 'feat/archive-modal', canSnapshot: true,
    });
  });

  it('空/畸形载荷安全降级，并对残留 p/<hash> 投影路径执行脱敏防御', () => {
    const degraded = parseSessionArchiveApproval(makeArchiveApproval({ inputJson: '{bad', reason: '' }));
    expect(degraded).toMatchObject({
      previewAvailable: false, worktreeAction: 'snapshot_and_remove',
      snapshotRetentionDays: 30, highestRisk: 'safe', mainRepos: [], worktrees: [],
    });

    const leaky = parseSessionArchiveApproval(
      makeArchiveApproval({
        inputJson: JSON.stringify({
          reason: '已核对 /Users/demo/.verdor/daemon/p/639900e20bd69715/VerdorDesktop 变更',
          worktree_action: 'keep_worktree',
          preview: {
            available: true,
            main_repos: [{ mount_key: 'm1', mount_alias: '.verdor-dev/daemon/p/abcdef123456' }],
            worktrees: [{
              mount_key: 'm2', mount_alias: 'VerdorDesktop',
              risk_detail: '目录 ~/.verdor/daemon/p/0123456789ab/tmp 异常',
            }],
          },
        }),
      }),
    );
    expect(leaky?.worktreeAction).toBe('keep_worktree');
    expect(leaky?.reason).not.toMatch(/daemon\/p\/[a-f0-9]+/i);
    expect(leaky?.reason).toContain('[虚拟项目空间]');
    expect(leaky?.mainRepos[0]?.mountAlias).toBe('[虚拟项目空间]');
    expect(leaky?.worktrees[0]?.riskDetail).not.toMatch(/daemon\/p\/[a-f0-9]+/i);
  });
});

describe('ApprovalItem 与 ApprovalResolvedBanner · request_session_archive', () => {
  it('渲染四阶段语义审批卡片，屏蔽始终允许按钮，并正确派发同意/拒绝决策', async () => {
    const approval = makeArchiveApproval();
    const html = renderToStaticMarkup(
      <ApprovalItem
        approval={approval} variant="rim" showConnector={false}
        isPrimaryShortcutTarget onDecide={async () => null}
      />,
    );
    expect(html).toContain('data-slot="session-archive-approval-card"');
    expect(html).toContain('智能体申请在本轮结束后归档对话');
    expect(html).toContain('需人工同意 · 不受自动批准影响');
    expect(html).toContain('当前开发与验收任务已全部闭环');
    expect(html).toContain('终止 1 个会话级后台任务');
    expect(html).toContain('VerdorDocument');
    expect(html).toContain('VerdorDesktop (feat/archive-modal)');
    expect(html).toContain('30 天快照');
    expect(html).toContain('异常自动中止守卫');
    expect(html).toContain('同意（本轮结束后归档）');
    expect(html).toContain('拒绝');
    expect(html).not.toContain('本会话始终允许');
    expect(html).not.toContain('本协作任务始终允许');

    const fallbackHtml = renderToStaticMarkup(
      <ApprovalItem
        approval={makeArchiveApproval({ inputJson: '{}', reason: '' })}
        variant="dock" showConnector={false} isPrimaryShortcutTarget={false} onDecide={async () => null}
      />,
    );
    expect(fallbackHtml).toContain('智能体认为当前任务已完成');

    const onDecide = vi.fn(async () => ({ status: 'COMMAND_ACK_STATUS_ALREADY_RESOLVED' as const }));
    const harness = mountHookHarness(hookBridge, ApprovalItem, {
      approval, variant: 'dock', showConnector: false, isPrimaryShortcutTarget: false,
      onDecide: onDecide as never,
    });
    const card = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'session-archive-approval-card');
    await (findElement(card, (el) => el.props['data-decision'] === 'allow')!.props.onClick as () => Promise<void>)();
    expect(onDecide).toHaveBeenCalledWith(approval, 'APPROVAL_DECISION_KIND_ALLOW', undefined);

    harness.rerender();
    await (findElement(harness.getTree(), (el) => el.props['data-decision'] === 'deny')!.props.onClick as () => Promise<void>)();
    expect(onDecide).toHaveBeenCalledWith(approval, 'APPROVAL_DECISION_KIND_DENY', undefined);
    harness.unmount();
  });

  it('ApprovalResolvedBanner 规范化 request_session_archive 为中文工具名并展示裁决态', () => {
    expect(formatReadableApprovalToolName('request_session_archive')).toBe('请求本轮结束后归档对话');
    expect(formatReadableApprovalToolName('mcp__verdor-core__request_session_archive')).toBe('请求本轮结束后归档对话');

    const makeBanner = (decision: ApprovalResolvedBannerItem['decision']): ApprovalResolvedBannerItem => ({
      id: `res-${decision}`, kind: 'approval_resolved', turnId: 'turn-1',
      approvalId: 'apr-archive-1', toolCallId: 'tc-archive-1',
      toolName: 'verdor-core__request_session_archive', decision,
      resolvedByClientId: '', timestampUnixMs: 1700000000000,
    });

    const allowHtml = renderToStaticMarkup(
      <ApprovalResolvedBanner item={makeBanner('APPROVAL_DECISION_KIND_ALLOW')} variant="banner" />,
    );
    expect(allowHtml).toContain('已允许');
    expect(allowHtml).toContain('请求本轮结束后归档对话');

    const denyHtml = renderToStaticMarkup(
      <ApprovalResolvedBanner item={makeBanner('APPROVAL_DECISION_KIND_DENY')} variant="banner" />,
    );
    expect(denyHtml).toContain('已拒绝');
    expect(denyHtml).toContain('请求本轮结束后归档对话');
  });
});

describe('ComposerDockedRim · 预约归档条与工作树异常回链（E6）', () => {
  it('turnEndArchivePending=true 时渲染预约条，点击取消预约调用 cancelPendingArchive 且防重入/失败弹 Toast', async () => {
    const cancelDeferred = createDeferred<null>();
    const cancelPendingArchive = vi
      .fn()
      .mockImplementationOnce(() => cancelDeferred.promise)
      .mockRejectedValueOnce(new Error('rpc error: code = Unavailable desc = offline'));
    const pushToast = vi.fn(() => 'toast-1');
    const session = makeSessionSummary({ sessionId: 'sess-pend' });

    useArchiveStore.setState({ snapshotRetentionDays: 30 });
    useUiStore.setState({ pushToast });
    useSessionStore.setState({
      activeSessionId: 'sess-pend',
      sessions: [session],
      view: {
        ...createEmptySessionViewState(),
        session,
        runtimeState: makeRuntimeState({
          turnEndArchivePending: true,
          turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
        }),
      },
      cancelPendingArchive: cancelPendingArchive as never,
    });

    const html = renderToStaticMarkup(<ComposerDockedRim config={null} motionMode="off" />);
    expect(html).toContain('data-slot="turn-end-archive-rim"');
    expect(html).toContain('已预约本轮结束后自动归档');
    expect(html).toContain('拍 30 天快照并移除工作树');
    expect(html).toContain('取消预约');

    useSessionStore.setState((prev) => ({
      view: {
        ...prev.view,
        runtimeState: makeRuntimeState({
          turnEndArchivePending: true,
          turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE',
        }),
      },
    }));
    expect(renderToStaticMarkup(<ComposerDockedRim config={null} motionMode="off" />)).toContain(
      '保留工作树，仅归档对话',
    );

    const outer = mountHookHarness(hookBridge, ComposerDockedRim, { config: null, motionMode: 'off' });
    const pendingItem = firstRimItem(outer.getTree())!;
    expect(pendingItem.dataSlot).toBe('turn-end-archive-rim');

    const contentEl = pendingItem.content as React.ReactElement<Record<string, unknown>>;
    const inner = mountHookHarness(
      hookBridge, contentEl.type as React.ComponentType<Record<string, unknown>>, contentEl.props,
    );
    const cancelBtn = findElement(inner.getTree(), (el) => el.props['data-slot'] === 'turn-end-archive-cancel-btn');
    (cancelBtn!.props.onClick as () => void)();
    (cancelBtn!.props.onClick as () => void)();
    expect(cancelPendingArchive).toHaveBeenCalledTimes(1);
    expect(cancelPendingArchive).toHaveBeenCalledWith('sess-pend');
    cancelDeferred.resolve(null);
    await new Promise((r) => setTimeout(r, 0));
    expect(pushToast).toHaveBeenCalledWith('已取消本轮结束后的自动归档预约');

    inner.rerender();
    const retryBtn = findElement(inner.getTree(), (el) => el.props['data-slot'] === 'turn-end-archive-cancel-btn');
    (retryBtn!.props.onClick as () => void)();
    await new Promise((r) => setTimeout(r, 0));
    expect(pushToast).toHaveBeenCalledWith(expect.stringContaining('取消预约归档失败'), 'error');
    inner.unmount();
    outer.unmount();
  });

  it('收到 turn_end_archive_aborted_worktree 时展示琥珀提醒条，支持打开归档弹窗、关闭及新轮次自动消隐', () => {
    const session = makeSessionSummary({ sessionId: 'sess-e6', title: '异常回链测试' });
    const abortedItem = {
      id: 'notice-42', kind: 'system' as const, turnId: 'notice-turn-42',
      text: '[warning] worktree changed', noticeCode: 'turn_end_archive_aborted_worktree',
      noticeLevel: 'warning', noticeFallbackMessage: '工作树状态变化导致未能自动归档',
      timestampUnixMs: 1700000001000,
    };
    useSessionStore.setState({
      activeSessionId: 'sess-e6',
      sessions: [session],
      view: {
        ...createEmptySessionViewState(),
        session,
        runtimeState: makeRuntimeState({ turnEndArchivePending: false }),
        items: [abortedItem],
      },
    });

    const html = renderToStaticMarkup(<ComposerDockedRim config={null} motionMode="off" />);
    expect(html).toContain('data-slot="turn-end-archive-aborted-rim"');
    expect(html).toContain('工作树状态变化导致未能自动归档');
    expect(html).toContain('打开归档弹窗');

    const outer = mountHookHarness(hookBridge, ComposerDockedRim, { config: null, motionMode: 'off' });
    const abortedRim = firstRimItem(outer.getTree())!;
    expect(abortedRim.dataSlot).toBe('turn-end-archive-aborted-rim');

    const contentEl = abortedRim.content as React.ReactElement<Record<string, unknown>>;
    const inner = mountHookHarness(
      hookBridge, contentEl.type as React.ComponentType<Record<string, unknown>>, contentEl.props,
    );
    (findElement(inner.getTree(), (el) => el.props['data-slot'] === 'turn-end-archive-open-modal-btn')!.props.onClick as () => void)();
    expect(mockArchiveAction).toHaveBeenCalledTimes(1);
    expect(mockArchiveAction).toHaveBeenCalledWith([session]);

    (findElement(inner.getTree(), (el) => el.props['data-slot'] === 'turn-end-archive-aborted-dismiss-btn')!.props.onClick as () => void)();
    outer.rerender();
    expect(firstRimItem(outer.getTree())).toBeNull();
    inner.unmount();
    outer.unmount();

    useSessionStore.setState((prev) => ({
      view: {
        ...prev.view,
        items: [abortedItem, { id: 'u-next', kind: 'user', turnId: 'turn-next', text: '继续', timestampUnixMs: 1700000002000 }],
      },
    }));
    expect(renderToStaticMarkup(<ComposerDockedRim config={null} motionMode="off" />)).not.toContain(
      'turn-end-archive-aborted-rim',
    );
  });
});
