/**
 * `[Test]` 侧栏行渲染、快照单调保护与旧 Daemon 心跳兜底审计回归（Q-05、Q-08、Q-15）。
 *
 * @remarks
 * 严守 `spec/0003`（`<= 400` 行）：覆盖 `SidebarSessionRow` 真实渲染 `effectiveForegroundPhase`、
 * `mergeRefreshedSessionSnapshot` 同 epoch `revision` 单调性与换 epoch 重建、
 * 以及旧 Daemon 缺少权威 `foregroundPhase` 时普通同步工具走 15s 兜底窗口。
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LazyMotion, domMax } from 'motion/react';
import { describe, expect, it } from 'vitest';
import type {
  SessionRuntimeState__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import {
  createEmptySessionViewState,
  deriveLiveActivitySnapshot,
  LIVE_ASYNC_WAIT_AFTER_ACTIVE_WORK_MS,
  LIVE_ASYNC_WAIT_AFTER_TOOL_MS,
  mergeRefreshedSessionSnapshot,
  type TimelineTurn,
} from '@/entities/timeline/index';
import { SidebarSessionRow, type SidebarSessionRowProps } from '@/features/sidebar';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const noop = () => {};

const makeRuntimeState = (
  overrides: Partial<SessionRuntimeState__Output> = {},
): SessionRuntimeState__Output => ({
  revision: '8',
  activeTurnId: 'turn-1',
  turnStatus: 'TURN_STATUS_RUNNING',
  harnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
  interruptPending: false,
  modeSwitchPending: false,
  workspaceSyncPending: false,
  waitingForDecision: false,
  waitingDecisionTurnId: '',
  queue: null,
  approvalExecutions: [],
  turnEndArchivePending: false,
  turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
  promptSuggestion: '',
  promptSuggestionTurnId: '',
  foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
  asyncWait: null,
  lastMainActivityUnixMs: '2000000',
  ...overrides,
});

const renderSidebarRow = (
  session: SessionSummary__Output,
  overrides: Partial<SidebarSessionRowProps> = {},
): string => {
  const props: SidebarSessionRowProps = {
    session,
    sectionId: 'running',
    displayTitle: session.title,
    tagTransition: null,
    indicator: 'running',
    isPinned: false,
    mountBadgeLabel: 'VerdorDesktop',
    activeSubSessionCount: 0,
    relativeTimeLabel: '1m',
    isActive: true,
    isArchiving: false,
    isEditing: false,
    editingInitialTitle: '',
    isSavingRename: false,
    bgBrowserControlState: null,
    hoverCardDisabled: false,
    hoverActionsMounted: false,
    onHoverTarget: noop,
    onSelectSession: noop,
    onStartInlineRename: noop,
    onCommitInlineRename: async () => {},
    onCancelInlineRename: noop,
    onRowContextMenu: noop,
    onQuickMarkRead: noop,
    onQuickPinToggle: noop,
    onOpenContextMenuFromButton: noop,
    ...overrides,
  };
  return renderToStaticMarkup(
    React.createElement(
      LazyMotion,
      { features: domMax, strict: true },
      React.createElement(SidebarSessionRow, props),
    ),
  );
};

describe('侧栏行渲染、快照单调与旧 Daemon 心跳兜底回归（Q-05 / Q-08 / Q-15）', () => {
  it('Q-05：SidebarSessionRow 严格采信 effectiveForegroundPhase，不因陈旧 session.foregroundPhase 吞掉运行竖线', () => {
    const staleWaitingSummary = makeSessionSummary({
      sessionId: 'sess-q05',
      title: '主对话活跃但摘要滞后',
      turnStatus: 'TURN_STATUS_RUNNING',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    });
    const activeHtml = renderSidebarRow(staleWaitingSummary, {
      indicator: 'running',
      effectiveForegroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
      hasBackgroundTaskRunning: true,
    });
    expect(activeHtml).toContain('data-slot="session-status-spine"');
    expect(activeHtml).toContain('verdor-spine-running');

    const waitingRunningHtml = renderSidebarRow(staleWaitingSummary, {
      indicator: 'running',
      effectiveForegroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    });
    expect(waitingRunningHtml).toContain('data-slot="session-status-spine"');
    expect(waitingRunningHtml).toContain('verdor-spine-running');
    expect(waitingRunningHtml).toContain('data-slot="session-bg-running-indicator"');
  });

  it('Q-08：mergeRefreshedSessionSnapshot 同 epoch 保护更高 revision 不回退，换 epoch 自动重建基线', () => {
    const baseSession = makeSessionSummary({
      sessionId: 'sess-q08',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '60',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
    });
    const prevView = {
      ...createEmptySessionViewState(),
      session: baseSession,
      daemonEpoch: 'ep-1',
      latestSeq: '60',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING' as const,
      runtimeState: makeRuntimeState({
        revision: '12',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
      }),
    };
    const staleSameEpoch = {
      ...prevView,
      session: { ...baseSession, foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' as const },
      latestSeq: '58',
      runtimeState: makeRuntimeState({
        revision: '10',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      }),
    };
    const mergedSameEpoch = mergeRefreshedSessionSnapshot(prevView, staleSameEpoch);
    expect(mergedSameEpoch.runtimeState?.revision).toBe('12');
    expect(mergedSameEpoch.runtimeState?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
    expect(mergedSameEpoch.session?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');

    const newEpochSnap = {
      ...staleSameEpoch,
      daemonEpoch: 'ep-2',
      runtimeState: makeRuntimeState({
        revision: '2',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      }),
    };
    const mergedNewEpoch = mergeRefreshedSessionSnapshot(prevView, newEpochSnap);
    expect(mergedNewEpoch.runtimeState?.revision).toBe('2');
    expect(mergedNewEpoch.runtimeState?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_WAITING_ASYNC');
  });

  it('Q-15：旧 Daemon 无权威 foregroundPhase 时，普通同步工具完成须走 15s 长兜底而非 4s 短窗口', () => {
    const baseMs = 2_000_000;
    const syncToolTurn: TimelineTurn = {
      turnId: 'turn-legacy',
      status: 'running',
      startedUnixMs: baseMs - 10_000,
      items: [
        { id: 'u-1', kind: 'user', turnId: 'turn-legacy', text: '排查代码', timestampUnixMs: baseMs - 10_000 },
        {
          id: 'tc-read',
          kind: 'tool_call',
          turnId: 'turn-legacy',
          toolCallId: 'tc-read',
          toolName: 'read_file',
          inputJson: '{}',
          output: 'ok',
          status: 'completed',
          isError: false,
          timestampUnixMs: baseMs,
          activity: {
            verb: 'read',
            verbLabel: { active: '读取', done: '已读取' },
            target: '/tmp/a.go',
          },
        },
      ],
    };
    const runningSubagent = [
      {
        subagentId: 'sub-1',
        parentSubagentId: '',
        parentToolCallId: '',
        recognitionTier: 'heuristic',
        title: 'Worker',
        description: '',
        state: 'running',
        canCancel: false,
        cwd: '',
        createdUnixMs: baseMs,
        updatedUnixMs: baseMs,
        activities: [],
        items: [],
        latestText: '',
      },
    ];

    const at6s = deriveLiveActivitySnapshot({
      activeTurn: syncToolTurn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: baseMs,
      lastMainActivityUnixMs: baseMs,
      lastMainActivityKind: 'tool_completed',
      turnDispatchedAsyncWaiter: true,
      externalSubagents: runningSubagent,
      nowMs: baseMs + LIVE_ASYNC_WAIT_AFTER_TOOL_MS + 2_000,
    });
    expect(at6s.phase).not.toBe('waiting_async');

    const at16s = deriveLiveActivitySnapshot({
      activeTurn: syncToolTurn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: baseMs,
      lastMainActivityUnixMs: baseMs,
      lastMainActivityKind: 'tool_completed',
      turnDispatchedAsyncWaiter: true,
      externalSubagents: runningSubagent,
      nowMs: baseMs + LIVE_ASYNC_WAIT_AFTER_ACTIVE_WORK_MS + 1_000,
    });
    expect(at16s.phase).toBe('waiting_async');
  });
});
