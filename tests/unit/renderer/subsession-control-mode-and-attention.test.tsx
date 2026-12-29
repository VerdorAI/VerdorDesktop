import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...args: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...args) : actual.useState(...args)) as typeof actual.useState,
    useMemo: ((...args: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...args) : actual.useMemo(...args)) as typeof actual.useMemo,
    useCallback: ((...args: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...args) : actual.useCallback(...args)) as typeof actual.useCallback,
    useRef: ((...args: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...args) : actual.useRef(...args)) as typeof actual.useRef,
    useEffect: ((...args: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...args) : actual.useEffect(...args)) as typeof actual.useEffect,
    useLayoutEffect: ((...args: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current
        ? hookBridge.current.useEffect(...(args as Parameters<typeof actual.useEffect>))
        : actual.useLayoutEffect(...args)) as typeof actual.useLayoutEffect,
    useContext: ((...args: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...args) : actual.useContext(...args)) as typeof actual.useContext,
    useSyncExternalStore: ((
      subscribe: Parameters<typeof actual.useSyncExternalStore>[0],
      getSnapshot: Parameters<typeof actual.useSyncExternalStore>[1],
      getServerSnapshot?: Parameters<typeof actual.useSyncExternalStore>[2],
    ) =>
      hookBridge.current
        ? getSnapshot()
        : actual.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)) as typeof actual.useSyncExternalStore,
  };
  return { ...wrapped, default: wrapped };
});

// Node 环境下无 DOM 订阅触发重渲染，代理 zustand.create 令 SSR 与 hook harness 读取最新 store.getState()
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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  resolveEffectiveSessionControlMode,
  type GetSessionSnapshotResponse__Output,
  type PendingApproval__Output,
  type SendSessionCommandResponse__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import { ToastViewport } from '@/components/common/ToastViewport';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview';
import { createEmptySessionViewState } from '@/entities/timeline/index';
import { ElicitationDock, type ElicitationDockProps } from '@/features/approval';
import { ApprovalItem } from '@/features/approval/ApprovalItem';
import { ChatTimeline } from '@/features/chat-timeline/ChatTimeline';
import { SessionChatPage } from '@/features/chat-timeline/SessionChatPage';
import {
  SubSessionManagedBar,
  type SubSessionManagedBarProps,
} from '@/features/chat-timeline/SubSessionManagedBar';
import {
  ParentRemoteReleaseBar,
  SubSessionTakeoverDock,
  type ParentRemoteReleaseBarProps,
  type SubSessionTakeoverDockProps,
} from '@/features/chat-timeline/SubSessionTakeoverDock';
import { AgentsCard } from '@/features/right-side/board/AgentsCard';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

function makeSession(
  overrides: Partial<SessionSummary__Output> & { sessionId: string },
): SessionSummary__Output {
  return {
    sessionId: overrides.sessionId,
    title: overrides.title ?? '默认对话',
    workspaceRoot: overrides.workspaceRoot ?? '/repo/main',
    effectiveCwd: overrides.effectiveCwd ?? overrides.workspaceRoot ?? '/repo/main',
    worktreePath: overrides.worktreePath ?? '',
    worktreeBranch: overrides.worktreeBranch ?? '',
    harnessKind: overrides.harnessKind ?? 'HARNESS_KIND_CLAUDE_CODE',
    harnessCapabilities: overrides.harnessCapabilities ?? null,
    externalSessionId: overrides.externalSessionId ?? '',
    instructionMeta: overrides.instructionMeta ?? null,
    latestSeq: overrides.latestSeq ?? '10',
    activeTurnId: overrides.activeTurnId ?? '',
    turnStatus: overrides.turnStatus ?? 'TURN_STATUS_COMPLETED',
    createdUnixMs: overrides.createdUnixMs ?? '1765000000000',
    updatedUnixMs: overrides.updatedUnixMs ?? '1765000010000',
    modelProvider: overrides.modelProvider ?? 'anthropic',
    modelId: overrides.modelId ?? 'claude-sonnet-4-6',
    undoCount: overrides.undoCount ?? 0,
    redoCount: overrides.redoCount ?? 0,
    projectId: overrides.projectId ?? '',
    projectHash: overrides.projectHash ?? '',
    mountedRepos: overrides.mountedRepos ?? [],
    parentSessionId: overrides.parentSessionId ?? '',
    subsessionDepth: overrides.subsessionDepth ?? (overrides.parentSessionId ? 1 : 0),
    subsessionState: overrides.subsessionState ?? '',
    spawnPurpose: overrides.spawnPurpose ?? '',
    configOptions: overrides.configOptions ?? [],
    tags: overrides.tags ?? [],
    lastReadSeq: overrides.lastReadSeq ?? '0',
    pendingContextDeltaCount: overrides.pendingContextDeltaCount ?? 0,
    pinned: overrides.pinned ?? false,
    archivedUnixMs: overrides.archivedUnixMs ?? '0',
    hasArchiveSnapshot: overrides.hasArchiveSnapshot ?? false,
    archiveWorktreeState: overrides.archiveWorktreeState ?? 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: overrides.forkedFromSessionId ?? '',
    providerId: overrides.providerId ?? 'claude-code',
    controlMode: overrides.controlMode ?? 'SESSION_CONTROL_MODE_UNSPECIFIED',
    spawnedBySessionId: overrides.spawnedBySessionId ?? '',
    controlUpdatedUnixMs: overrides.controlUpdatedUnixMs ?? '0',
    activeSegmentId: overrides.activeSegmentId ?? '0',
    segmentCount: overrides.segmentCount ?? 0,
    pendingContinuationId: overrides.pendingContinuationId ?? '',
    continuationState: overrides.continuationState ?? 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: overrides.accountId ?? 'default',
    accountLabel: overrides.accountLabel ?? '',
    workspaceId: overrides.workspaceId ?? '',
    waitingForDecision: overrides.waitingForDecision ?? false,
    foregroundPhase: overrides.foregroundPhase ?? 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
  };
}

function makeApproval(
  overrides: Partial<PendingApproval__Output> = {},
): PendingApproval__Output {
  return {
    approvalId: 'appr-1',
    sessionId: 'main-1',
    turnId: 'turn-1',
    toolCallId: 'tc-1',
    toolName: 'bash',
    inputJson: JSON.stringify({ command: 'pnpm test' }),
    reason: '需要确认执行测试命令',
    supportsRewrite: false,
    createdUnixMs: '1765000010000',
    originSessionId: '',
    syncProjectIds: [],
    expandsParentScope: false,
    interactionKind: '',
    options: [],
    placeholder: '',
    prefill: '',
    subagentId: '',
    subagentTitle: '',
    elicitationId: '',
    elicitationUrl: '',
    originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
    originModelId: '',
    originTitle: '',
    decisionContext: '',
    toolMeta: null,
    ...overrides,
  };
}

function makeSnapshot(
  session: SessionSummary__Output,
  pendingApprovals: PendingApproval__Output[] = [],
): GetSessionSnapshotResponse__Output {
  return {
    session,
    messages: [],
    recentEvents: [],
    pendingApprovals,
    latestSeq: session.latestSeq || '1',
    hasMoreMessages: false,
    oldestMessageSeq: '0',
    recap: null,
    recapStatus: null,
    externalSubagents: [],
    deliveryQueue: null,
    availableCommands: [],
    continuationMarkers: [],
    activeContinuation: null,
    approvalExecutions: [],
    runtimeState: null,
    composerDraft: null,
    rightSideState: null,
    plans: [],
    sessionTasks: [], latestContextWindow: null,
  };
}

function findElementDeep(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElementDeep(child, predicate);
      if (hit) return hit;
    }
    return null;
  }
  if (!React.isValidElement(node)) return null;
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) return el;
  const props = el.props ?? {};
  for (const key of ['children', 'topDockSlot', 'workRimSlot']) {
    if (key in props) {
      const hit = findElementDeep(props[key] as React.ReactNode, predicate);
      if (hit) return hit;
    }
  }
  return null;
}

function collectText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (React.isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    return collectText(props.children as React.ReactNode);
  }
  return '';
}

function makeCommandAck(seq = '11', turnId = 'turn-1'): SendSessionCommandResponse__Output {
  return {
    status: 'COMMAND_ACK_STATUS_ACCEPTED',
    seq,
    turnId,
    message: '',
    resolvedByClientId: '',
    clearedSteering: [],
    clearedFollowUp: [],
    operationId: '',
    deliveryId: '',
    disposition: 'DELIVERY_DISPOSITION_UNSPECIFIED',
    operationState: 'COMMAND_OPERATION_STATE_UNSPECIFIED',
    stateRevision: '0',
    clientCmdId: '',
    approvalExecution: null,
    restoredAttachments: [],
  };
}

function installMockClient(overrides: Partial<VerdorClient> = {}) {
  const client = {
    listSessions: vi.fn(async () => []),
    getSessionSnapshot: vi.fn(async (sessionId: string) =>
      makeSnapshot(makeSession({ sessionId })),
    ),
    watchSession: vi.fn(async () => ({ watching: true })),
    unwatchSession: vi.fn(async () => {}),
    sendSessionCommand: vi.fn(async () => makeCommandAck()),
    updatePreferences: vi.fn(async () => ({}) as never),
    ...overrides,
  } as unknown as VerdorClient;
  setVerdorClientForTests(client);
  return client;
}

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setVerdorClientForTests(null);
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.setState({ activeNodeId: 'local-node' });
});

describe('Plan 0041 / Design 0044: SubSession 控制权状态机与主对话单焦点注意力闭环', () => {
  it('ApprovalItem 在主对话原地渲染协作任务自包含信息且绝不提供任何跳转子会话按钮', () => {
    const mainSession = makeSession({
      sessionId: 'main-1',
      title: '总控架构主对话',
      controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    });
    const subSession = makeSession({
      sessionId: 'sub-contract-1',
      parentSessionId: 'main-1',
      subsessionDepth: 1,
      title: '旧标题应被 originTitle 优先覆盖',
      modelId: 'fallback-model',
      controlMode: 'SESSION_CONTROL_MODE_AI_MANAGED',
    });

    useSessionStore.setState({
      activeSessionId: 'main-1',
      sessions: [mainSession],
      view: { ...createEmptySessionViewState(), session: mainSession },
      subSessionsByParentId: { 'main-1': [subSession] },
    });

    const approval = makeApproval({
      approvalId: 'appr-sub-self-contained',
      sessionId: 'main-1',
      originSessionId: 'sub-contract-1',
      originHarnessKind: 'HARNESS_KIND_CLAUDE_CODE',
      originModelId: 'claude-sonnet-4-6',
      originTitle: '接口契约校验',
      decisionContext: '已完成 3 个文件扫描，准备运行回归验证',
      toolName: 'bash',
      inputJson: JSON.stringify({ command: 'pnpm run typecheck' }),
      reason: '需要执行类型检查命令以验证契约对齐',
    });

    for (const variant of ['rim', 'dock'] as const) {
      const html = renderToStaticMarkup(
        React.createElement(ApprovalItem, {
          approval,
          variant,
          showConnector: false,
          isPrimaryShortcutTarget: true,
          onDecide: vi.fn(async () => {}),
        }),
      );

      expect(html).toContain('data-slot="approval-subsession-badge"');
      expect(html).toContain('协作任务：接口契约校验');
      expect(html).toContain('claude-sonnet-4-6');
      expect(html).toContain('data-slot="approval-decision-context"');
      expect(html).toContain('当前进展：');
      expect(html).toContain('已完成 3 个文件扫描，准备运行回归验证');
      expect(html).toContain('本协作任务始终允许');
      expect(html).not.toContain('本会话始终允许');
      // 严禁在协作任务审批卡片上放置任何跳转或查看子会话按钮
      expect(html).not.toContain('查看过程');
      expect(html).not.toContain('聚焦会话');
      expect(html).not.toContain('查看子会话');
      expect(html).not.toContain('前往子会话');
      expect(html).not.toContain('data-slot="approval-inspect-subagent-btn"');
    }
  });

  it('SessionChatPage 从 pendingApprovals 自动派生 Elicitation 表单与外链确认并经 resolveApproval 提交', async () => {
    const mainSession = makeSession({
      sessionId: 'main-1',
      title: '主对话',
      controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    });
    const sendSessionCommand = vi.fn(async () => makeCommandAck('12', 'turn-1'));
    installMockClient({ sendSessionCommand });

    // 1. Form Elicitation 派生与提交
    const formApproval = makeApproval({
      approvalId: 'appr-elicit-form-1',
      sessionId: 'main-1',
      originSessionId: 'sub-deploy-1',
      originTitle: '发布校验任务',
      decisionContext: '准备推送预发环境前需要确认目标区域',
      interactionKind: 'elicitation_form',
      elicitationId: 'elicit-form-1',
      reason: '请补充发布参数',
      inputJson: JSON.stringify({
        requestedSchema: {
          type: 'object',
          required: ['env'],
          properties: {
            env: {
              type: 'string',
              title: '目标环境',
              enum: ['staging', 'prod'],
            },
            dryRun: {
              type: 'boolean',
              title: '仅预演',
              default: true,
            },
          },
        },
      }),
    });

    useSessionStore.setState({
      activeSessionId: 'main-1',
      sessions: [mainSession],
      view: {
        ...createEmptySessionViewState(),
        session: mainSession,
        pendingApprovals: [formApproval],
      },
    });

    const formPageHtml = renderToStaticMarkup(
      React.createElement(SessionChatPage, { sessionId: 'main-1' }),
    );
    expect(formPageHtml).toContain('data-slot="elicitation-dock"');
    expect(formPageHtml).toContain('发布校验任务 需要补充信息');
    expect(formPageHtml).toContain('当前进展：准备推送预发环境前需要确认目标区域');
    expect(formPageHtml).toContain('目标环境');
    // 已被 ElicitationDock 承接的项不重复出现在普通 ApprovalDock 托盘中
    expect(formPageHtml).not.toContain('data-slot="approval-rim-dock"');

    const formHarness = mountHookHarness(hookBridge, SessionChatPage, { sessionId: 'main-1' });
    const formDockEl = findElementDeep(
      formHarness.getTree(),
      (el) => el.type === ElicitationDock,
    );
    expect(formDockEl).not.toBeNull();
    const formDockProps = formDockEl!.props as unknown as ElicitationDockProps;
    expect(formDockProps.requests).toHaveLength(1);
    expect(formDockProps.requests[0]).toMatchObject({
      kind: 'form',
      elicitationId: 'elicit-form-1',
      providerName: '协作任务：发布校验任务',
    });

    await formDockProps.onRespond({
      elicitationId: 'elicit-form-1',
      decision: 'accept',
      values: { env: 'staging', dryRun: true },
    });
    expect(sendSessionCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'main-1',
        resolveApproval: expect.objectContaining({
          approvalId: 'appr-elicit-form-1',
          decision: 'APPROVAL_DECISION_KIND_ALLOW',
          updatedInputJson: JSON.stringify({ env: 'staging', dryRun: true }),
        }),
      }),
    );

    sendSessionCommand.mockClear();
    await formDockProps.onRespond({
      elicitationId: 'elicit-form-1',
      decision: 'decline',
    });
    expect(sendSessionCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'main-1',
        resolveApproval: expect.objectContaining({
          approvalId: 'appr-elicit-form-1',
          decision: 'APPROVAL_DECISION_KIND_DENY',
          reason: '用户拒绝问询请求',
        }),
      }),
    );
    formHarness.unmount();

    // 2. URL Elicitation 派生与提交
    const urlApproval = makeApproval({
      approvalId: 'appr-elicit-url-1',
      sessionId: 'main-1',
      originSessionId: 'sub-auth-1',
      originTitle: '认证协作任务',
      decisionContext: '需要完成外部 OAuth 授权',
      interactionKind: 'elicitation_url',
      elicitationId: 'elicit-url-1',
      elicitationUrl: 'https://auth.example.com/oauth/device?code=1234',
      reason: '请在浏览器中核对授权域',
    });

    useSessionStore.setState({
      activeSessionId: 'main-1',
      sessions: [mainSession],
      view: {
        ...createEmptySessionViewState(),
        session: mainSession,
        pendingApprovals: [urlApproval],
      },
    });

    const urlPageHtml = renderToStaticMarkup(
      React.createElement(SessionChatPage, { sessionId: 'main-1' }),
    );
    expect(urlPageHtml).toContain('data-slot="elicitation-dock"');
    expect(urlPageHtml).toContain('auth.example.com');
    expect(urlPageHtml).toContain('认证协作任务 需要外部确认');
    expect(urlPageHtml).toContain('当前进展：需要完成外部 OAuth 授权');

    sendSessionCommand.mockClear();
    const urlHarness = mountHookHarness(hookBridge, SessionChatPage, { sessionId: 'main-1' });
    const urlDockEl = findElementDeep(
      urlHarness.getTree(),
      (el) => el.type === ElicitationDock,
    );
    expect(urlDockEl).not.toBeNull();
    const urlDockProps = urlDockEl!.props as unknown as ElicitationDockProps;
    expect(urlDockProps.requests[0]).toMatchObject({
      kind: 'url',
      elicitationId: 'elicit-url-1',
      url: 'https://auth.example.com/oauth/device?code=1234',
    });

    await urlDockProps.onRespond({
      elicitationId: 'elicit-url-1',
      decision: 'accept',
    });
    expect(sendSessionCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'main-1',
        resolveApproval: expect.objectContaining({
          approvalId: 'appr-elicit-url-1',
          decision: 'APPROVAL_DECISION_KIND_ALLOW',
        }),
      }),
    );

    sendSessionCommand.mockClear();
    await urlDockProps.onRespond({
      elicitationId: 'elicit-url-1',
      decision: 'cancel',
    });
    expect(sendSessionCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'main-1',
        resolveApproval: expect.objectContaining({
          approvalId: 'appr-elicit-url-1',
          decision: 'APPROVAL_DECISION_KIND_DENY',
          reason: '用户取消问询',
        }),
      }),
    );
    urlHarness.unmount();
  });

  it('SessionChatPage 在 AI_MANAGED 态（含旧 Daemon 缺失 controlMode 推导）彻底卸载 ComposerBar 并走通 SubSessionManagedBar 四重防接管漏斗', async () => {
    const parent = makeSession({ sessionId: 'main-1', title: '主对话' });
    const explicitManaged = makeSession({
      sessionId: 'sub-managed-1',
      parentSessionId: 'main-1',
      subsessionDepth: 1,
      title: '自动托管协作任务',
      turnStatus: 'TURN_STATUS_RUNNING',
      controlMode: 'SESSION_CONTROL_MODE_AI_MANAGED',
    });
    const legacyDaemonSub = makeSession({
      sessionId: 'sub-legacy-1',
      parentSessionId: 'main-1',
      subsessionDepth: 1,
      title: '旧版 Daemon 子会话',
      turnStatus: 'TURN_STATUS_COMPLETED',
      controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
    });

    expect(resolveEffectiveSessionControlMode(explicitManaged)).toBe(
      'SESSION_CONTROL_MODE_AI_MANAGED',
    );
    expect(resolveEffectiveSessionControlMode(legacyDaemonSub)).toBe(
      'SESSION_CONTROL_MODE_AI_MANAGED',
    );

    // 1. 显式 AI_MANAGED：卸载 ComposerBar，渲染 SubSessionManagedBar（无内联确认条）
    useSessionStore.setState({
      activeSessionId: explicitManaged.sessionId,
      sessions: [parent],
      view: {
        ...createEmptySessionViewState(),
        session: explicitManaged,
        turnStatus: 'TURN_STATUS_RUNNING',
      },
    });
    const managedHtml = renderToStaticMarkup(
      React.createElement(SessionChatPage, { sessionId: explicitManaged.sessionId }),
    );
    expect(managedHtml).not.toContain('data-slot="composer-bar"');
    expect(managedHtml).not.toContain('data-slot="composer-work-rim-slot"');
    expect(managedHtml).toContain('data-slot="subsession-managed-bar"');
    expect(managedHtml).toContain('由主对话自动推进中');
    expect(managedHtml).toContain('data-slot="subsession-return-main-btn"');
    expect(managedHtml).toContain('返回主对话');
    expect(managedHtml).toContain('data-slot="subsession-more-menu-btn"');
    expect(managedHtml).not.toContain('data-slot="subsession-takeover-confirm"');

    // 2. 旧 Daemon 未返回 controlMode（UNSPECIFIED）但 subsessionDepth >= 1：同样卸载 ComposerBar
    useSessionStore.setState({
      activeSessionId: legacyDaemonSub.sessionId,
      sessions: [parent],
      view: {
        ...createEmptySessionViewState(),
        session: legacyDaemonSub,
        turnStatus: 'TURN_STATUS_COMPLETED',
      },
    });
    const legacyHtml = renderToStaticMarkup(
      React.createElement(SessionChatPage, { sessionId: legacyDaemonSub.sessionId }),
    );
    expect(legacyHtml).not.toContain('data-slot="composer-bar"');
    expect(legacyHtml).toContain('data-slot="subsession-managed-bar"');
    expect(legacyHtml).toContain('本阶段已完成，等待主对话汇总');

    // 3. 交互验证：点击次级 `⋯` → 展开菜单 `临时介入…` → 展开内联确认条 → 触发 onTakeover
    vi.stubGlobal('document', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const onReturnToMain = vi.fn();
    const onTakeover = vi.fn(async () => {});
    const barProps: SubSessionManagedBarProps = {
      parentSessionId: 'main-1',
      isTurnRunning: true,
      pendingApprovalCount: 1,
      onReturnToMain,
      onTakeover,
    };

    const barHarness = mountHookHarness(hookBridge, SubSessionManagedBar, barProps);
    expect(
      findElementDeep(barHarness.getTree(), (el) => el.props['data-slot'] === 'subsession-more-menu'),
    ).toBeNull();
    expect(
      findElementDeep(
        barHarness.getTree(),
        (el) => el.props['data-slot'] === 'subsession-takeover-confirm',
      ),
    ).toBeNull();

    const moreBtn = findElementDeep(
      barHarness.getTree(),
      (el) => el.props['data-slot'] === 'subsession-more-menu-btn',
    );
    expect(moreBtn).not.toBeNull();
    (moreBtn!.props.onClick as () => void)();
    barHarness.rerender(barProps);

    const openTakeoverBtn = findElementDeep(
      barHarness.getTree(),
      (el) => el.props['data-slot'] === 'subsession-open-takeover-btn',
    );
    expect(openTakeoverBtn).not.toBeNull();
    expect(collectText(openTakeoverBtn)).toContain('临时介入…');
    (openTakeoverBtn!.props.onClick as () => void)();
    barHarness.rerender(barProps);

    const confirmRegion = findElementDeep(
      barHarness.getTree(),
      (el) => el.props['data-slot'] === 'subsession-takeover-confirm',
    );
    expect(confirmRegion).not.toBeNull();
    expect(collectText(confirmRegion)).toContain(
      '介入期间将暂停主对话自动跟进；如需调整整体方向，建议返回主对话说明。',
    );

    const pauseTakeoverBtn = findElementDeep(
      barHarness.getTree(),
      (el) => el.props['data-slot'] === 'subsession-confirm-takeover-btn',
    );
    const interruptTakeoverBtn = findElementDeep(
      barHarness.getTree(),
      (el) => el.props['data-slot'] === 'subsession-confirm-interrupt-takeover-btn',
    );
    expect(pauseTakeoverBtn).not.toBeNull();
    expect(interruptTakeoverBtn).not.toBeNull();

    await (pauseTakeoverBtn!.props.onClick as () => Promise<void>)();
    expect(onTakeover).toHaveBeenCalledWith(false);

    // 重新打开内联确认并触发中断接管
    barHarness.rerender(barProps);
    (
      findElementDeep(
        barHarness.getTree(),
        (el) => el.props['data-slot'] === 'subsession-more-menu-btn',
      )!.props.onClick as () => void
    )();
    barHarness.rerender(barProps);
    (
      findElementDeep(
        barHarness.getTree(),
        (el) => el.props['data-slot'] === 'subsession-open-takeover-btn',
      )!.props.onClick as () => void
    )();
    barHarness.rerender(barProps);
    await (
      findElementDeep(
        barHarness.getTree(),
        (el) => el.props['data-slot'] === 'subsession-confirm-interrupt-takeover-btn',
      )!.props.onClick as () => Promise<void>
    )();
    expect(onTakeover).toHaveBeenCalledWith(true);
    barHarness.unmount();
  });

  it('SessionChatPage 在 USER_TAKEN_OVER 态解锁 ComposerBar 并在顶部渲染 SubSessionTakeoverDock 归还动作', async () => {
    const parent = makeSession({ sessionId: 'main-1', title: '主对话' });
    const takenOverSub = makeSession({
      sessionId: 'sub-taken-1',
      parentSessionId: 'main-1',
      subsessionDepth: 1,
      title: '人工微调任务',
      turnStatus: 'TURN_STATUS_COMPLETED',
      controlMode: 'SESSION_CONTROL_MODE_USER_TAKEN_OVER',
    });

    const sendSessionCommand = vi.fn(async () => makeCommandAck('15', ''));
    const getSessionSnapshot = vi.fn(async (sessionId: string) =>
      makeSnapshot(sessionId === 'main-1' ? parent : takenOverSub),
    );
    const listSessions = vi.fn(async (req?: { parentSessionId?: string }) =>
      req?.parentSessionId === 'main-1'
        ? [{ ...takenOverSub, controlMode: 'SESSION_CONTROL_MODE_AI_MANAGED' as const }]
        : [parent],
    );
    installMockClient({ sendSessionCommand, getSessionSnapshot, listSessions });

    useSessionStore.setState({
      activeSessionId: 'sub-taken-1',
      sessions: [parent],
      subSessionsByParentId: { 'main-1': [takenOverSub] },
      view: {
        ...createEmptySessionViewState(),
        session: takenOverSub,
        turnStatus: 'TURN_STATUS_COMPLETED',
      },
    });

    const html = renderToStaticMarkup(
      React.createElement(SessionChatPage, { sessionId: 'sub-taken-1' }),
    );
    expect(html).not.toContain('data-slot="subsession-managed-bar"');
    expect(html).toContain('输入补充说明以微调当前子任务…');
    expect(html).toContain('data-slot="subsession-takeover-dock"');
    expect(html).toContain('正在临时介入 · 主对话已暂停自动跟进');
    expect(html).toContain('data-slot="subsession-release-btn"');
    expect(html).toContain('交还自动推进');
    expect(html).toContain('data-slot="subsession-release-return-btn"');
    expect(html).toContain('交还并返回主对话');

    // 验证通过 SessionChatPage 的 SubSessionTakeoverDock 触发「交还并返回主对话」
    const pageHarness = mountHookHarness(hookBridge, SessionChatPage, { sessionId: 'sub-taken-1' });
    const takeoverDockEl = findElementDeep(
      pageHarness.getTree(),
      (el) => el.type === SubSessionTakeoverDock,
    );
    expect(takeoverDockEl).not.toBeNull();
    const dockProps = takeoverDockEl!.props as unknown as SubSessionTakeoverDockProps;

    // 先验证仅「交还自动推进」（不切回主对话）时立即更新本地控制权为 AI_MANAGED
    await dockProps.onRelease({ interruptIfRunning: false, returnToMain: false });
    expect(sendSessionCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'sub-taken-1',
        releaseSessionControl: { interruptIfRunning: false, handbackNote: '' },
      }),
    );
    expect(useSessionStore.getState().activeSessionId).toBe('sub-taken-1');
    expect(useSessionStore.getState().view.session?.controlMode).toBe(
      'SESSION_CONTROL_MODE_AI_MANAGED',
    );
    expect(useSessionStore.getState().subSessionsByParentId['main-1'][0].controlMode).toBe(
      'SESSION_CONTROL_MODE_AI_MANAGED',
    );

    // 再验证「交还并返回主对话」触发归还并切回主对话
    sendSessionCommand.mockClear();
    await dockProps.onRelease({ interruptIfRunning: false, returnToMain: true });
    expect(sendSessionCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'sub-taken-1',
        releaseSessionControl: { interruptIfRunning: false, handbackNote: '' },
      }),
    );
    expect(useSessionStore.getState().activeSessionId).toBe('main-1');
    pageHarness.unmount();

    // 验证 SubSessionTakeoverDock 在活跃回合运行中时先展开二次停止确认条
    const onRelease = vi.fn(async () => {});
    const runningDockProps: SubSessionTakeoverDockProps = {
      parentSessionId: 'main-1',
      isTurnRunning: true,
      onRelease,
    };
    const runningHarness = mountHookHarness(hookBridge, SubSessionTakeoverDock, runningDockProps);
    await (
      findElementDeep(
        runningHarness.getTree(),
        (el) => el.props['data-slot'] === 'subsession-release-btn',
      )!.props.onClick as () => Promise<void>
    )();
    expect(onRelease).not.toHaveBeenCalled();
    runningHarness.rerender(runningDockProps);

    const forceBtn = findElementDeep(
      runningHarness.getTree(),
      (el) => el.props['data-slot'] === 'subsession-release-force-btn',
    );
    expect(forceBtn).not.toBeNull();
    await (forceBtn!.props.onClick as () => Promise<void>)();
    expect(onRelease).toHaveBeenCalledWith({ interruptIfRunning: true, returnToMain: false });
    runningHarness.unmount();
  });

  it('主对话顶部渲染 ParentRemoteReleaseBar 并支持远端一键「恢复自动推进」', async () => {
    const parent = makeSession({
      sessionId: 'main-1',
      title: '主控对话',
      controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    });
    const takenChild = makeSession({
      sessionId: 'sub-taken-remote',
      parentSessionId: 'main-1',
      subsessionDepth: 1,
      title: '协议对齐任务',
      controlMode: 'SESSION_CONTROL_MODE_USER_TAKEN_OVER',
    });
    const autoChild = makeSession({
      sessionId: 'sub-auto-remote',
      parentSessionId: 'main-1',
      subsessionDepth: 1,
      title: '自动巡检任务',
      controlMode: 'SESSION_CONTROL_MODE_AI_MANAGED',
    });

    const sendSessionCommand = vi.fn(async () => makeCommandAck('20', ''));
    installMockClient({ sendSessionCommand });

    useSessionStore.setState({
      activeSessionId: 'main-1',
      sessions: [parent],
      subSessionsByParentId: { 'main-1': [takenChild, autoChild] },
      view: { ...createEmptySessionViewState(), session: parent },
    });

    const html = renderToStaticMarkup(
      React.createElement(SessionChatPage, { sessionId: 'main-1' }),
    );
    expect(html).toContain('data-slot="parent-remote-release-bar"');
    expect(html).toContain('data-subsession-id="sub-taken-remote"');
    expect(html).toContain('协作任务「协议对齐任务」仍处于人工介入状态，主对话暂未自动跟进');
    expect(html).toContain('恢复自动推进');
    expect(html).not.toContain('自动巡检任务');

    const pageHarness = mountHookHarness(hookBridge, SessionChatPage, { sessionId: 'main-1' });
    const remoteBarEl = findElementDeep(
      pageHarness.getTree(),
      (el) => el.type === ParentRemoteReleaseBar,
    );
    expect(remoteBarEl).not.toBeNull();
    const remoteBarProps = remoteBarEl!.props as unknown as ParentRemoteReleaseBarProps;
    expect(remoteBarProps.takenOverTasks).toEqual([
      { sessionId: 'sub-taken-remote', title: '协议对齐任务' },
    ]);

    const barHarness = mountHookHarness(hookBridge, ParentRemoteReleaseBar, remoteBarProps);
    const releaseBtn = findElementDeep(
      barHarness.getTree(),
      (el) => el.props['data-slot'] === 'parent-remote-release-btn',
    );
    expect(releaseBtn).not.toBeNull();
    await (releaseBtn!.props.onClick as () => Promise<void>)();

    expect(sendSessionCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'sub-taken-remote',
        releaseSessionControl: { interruptIfRunning: false, handbackNote: '' },
      }),
    );
    expect(
      useSessionStore
        .getState()
        .subSessionsByParentId['main-1'].find((s) => s.sessionId === 'sub-taken-remote')
        ?.controlMode,
    ).toBe('SESSION_CONTROL_MODE_AI_MANAGED');
    expect(useUiStore.getState().toasts.some((t) => t.message === '已恢复主对话自动推进')).toBe(
      true,
    );
    barHarness.unmount();
    pageHarness.unmount();
  });

  it('AgentsCard 渲染「查看过程」与「人工介入中」角标', () => {
    const parent = makeSession({
      sessionId: 'main-1',
      title: '主控对话',
      controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    });
    const subTakenOver = makeSession({
      sessionId: 'sub-taken-card',
      parentSessionId: 'main-1',
      subsessionDepth: 1,
      subsessionState: 'running',
      turnStatus: 'TURN_STATUS_RUNNING',
      title: '人工介入任务',
      spawnPurpose: '调试控制权切回',
      controlMode: 'SESSION_CONTROL_MODE_USER_TAKEN_OVER',
    });
    const subAuto = makeSession({
      sessionId: 'sub-auto-card',
      parentSessionId: 'main-1',
      subsessionDepth: 1,
      subsessionState: 'running',
      turnStatus: 'TURN_STATUS_RUNNING',
      title: '自动托管任务',
      spawnPurpose: '扫描契约测试',
      controlMode: 'SESSION_CONTROL_MODE_AI_MANAGED',
    });

    const snapshot = selectLiveOverviewSnapshot({
      view: { ...createEmptySessionViewState(), session: parent },
      subSessions: [subTakenOver, subAuto],
      now: 1765000025000,
    });

    const cardHtml = renderToStaticMarkup(
      React.createElement(AgentsCard, {
        agents: snapshot.agentsAndWatchers,
      }),
    );

    expect(cardHtml).toContain('查看过程');
    expect(cardHtml).not.toContain('聚焦会话');
    expect(cardHtml).toContain('data-slot="subsession-taken-over-badge"');
    expect(cardHtml).toContain('人工介入中');
    // 仅人工介入中的任务渲染「人工介入中」角标
    expect(cardHtml.match(/data-slot="subsession-taken-over-badge"/g)).toHaveLength(1);
  });

  it('session.store 收到后台 create_new_session 通知时不切走当前主对话焦点，并推送带「前往查看」动作的 Toast', async () => {
    const mainSession = makeSession({
      sessionId: 'main-1',
      title: '当前主对话',
      controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    });
    const spawnedSession = makeSession({
      sessionId: 'new-sess-2',
      title: '独立文档梳理',
      spawnedBySessionId: 'main-1',
      controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    });

    const listSessions = vi.fn(async () => [mainSession, spawnedSession]);
    const getSessionSnapshot = vi.fn(async (sessionId: string) =>
      makeSnapshot(sessionId === 'new-sess-2' ? spawnedSession : mainSession),
    );
    installMockClient({ listSessions, getSessionSnapshot });

    useSessionStore.setState({
      activeSessionId: 'main-1',
      sessions: [mainSession],
      view: { ...createEmptySessionViewState(), session: mainSession },
    });

    useSessionStore.getState().handleNotice({
      noticeId: 'notice-create-1',
      timestampUnixMs: '1765000030000',
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 'new-sess-2',
        action: 'created',
        title: '独立文档梳理',
        turnStatus: 'TURN_STATUS_COMPLETED',
        latestSeq: '1',
        spawnedBySessionId: 'main-1',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        editDiff: null,
      },
    });

    // 1. 绝不抢夺当前主对话焦点
    expect(useSessionStore.getState().activeSessionId).toBe('main-1');
    expect(listSessions).toHaveBeenCalled();

    // 2. 推送带「前往查看」动作的温和 Toast
    const toasts = useUiStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe('已为你创建新对话「独立文档梳理」');
    expect(toasts[0].level).toBe('info');
    expect(toasts[0].action?.label).toBe('前往查看');

    // 3. ToastViewport 渲染出可点击的动作按钮
    const toastHtml = renderToStaticMarkup(React.createElement(ToastViewport));
    expect(toastHtml).toContain('已为你创建新对话「独立文档梳理」');
    expect(toastHtml).toContain('data-slot="toast-action-btn"');
    expect(toastHtml).toContain('前往查看');

    // 4. 点击「前往查看」动作后才主动切换到新对话
    toasts[0].action?.onClick();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(getSessionSnapshot).toHaveBeenCalledWith('new-sess-2', 200);
    expect(useSessionStore.getState().activeSessionId).toBe('new-sess-2');
  });

  it('SessionChatPage 在常规对话页透传 undefined 给 ChatTimeline 以保留默认 Diff Sheet 弹出与检查点跳转，仅在 embeddedInWorkspace 屏蔽', () => {
    const main = makeSession({
      sessionId: 'main-diff-1',
      title: '常规对话',
    });
    useSessionStore.setState({
      activeSessionId: 'main-diff-1',
      sessions: [main],
      view: { ...createEmptySessionViewState(), session: main },
    });

    const normalHarness = mountHookHarness(hookBridge, SessionChatPage, {
      sessionId: 'main-diff-1',
    });
    try {
      const timelineEl = findElementDeep(
        normalHarness.getTree(),
        (el) => el.type === ChatTimeline,
      );
      expect(timelineEl).not.toBeNull();
      expect(timelineEl!.props.onOpenDiff).toBeUndefined();
      expect(timelineEl!.props.onOpenCheckpoints).toBeUndefined();
    } finally {
      normalHarness.unmount();
    }

    const embeddedHarness = mountHookHarness(hookBridge, SessionChatPage, {
      sessionId: 'main-diff-1',
      embeddedInWorkspace: true,
    });
    try {
      const timelineEl = findElementDeep(
        embeddedHarness.getTree(),
        (el) => el.type === ChatTimeline,
      );
      expect(timelineEl).not.toBeNull();
      expect(typeof timelineEl!.props.onOpenDiff).toBe('function');
      expect(typeof timelineEl!.props.onOpenCheckpoints).toBe('function');
    } finally {
      embeddedHarness.unmount();
    }
  });
});
