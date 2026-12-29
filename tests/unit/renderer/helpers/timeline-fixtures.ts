/**
 * 提供时间线状态机单元测试共用的数据夹具工厂。
 *
 * @remarks
 * 本文件仅用于 `tests/unit/renderer/` 下时间线与流式批处理测试，命名不以
 * `.test.ts` 结尾以避免被 Vitest 收集为独立测试套件。
 *
 * ## 核心导出
 *
 * - {@link makeSessionSummary}：生成含非空默认字段的会话摘要夹具；
 * - {@link makeFrame}：生成带默认 `sessionId`、`turnId` 与时间戳的服务端事件帧。
 *
 * @packageDocumentation
 */

import type {
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';

/**
 * 构造用于时间线单测的会话摘要夹具对象。
 *
 * @param overrides - 需要覆盖的会话摘要字段
 * @returns 完整的 {@link SessionSummary__Output} 测试对象
 */
export function makeSessionSummary(
  overrides: Partial<SessionSummary__Output> = {},
): SessionSummary__Output {
  return {
    sessionId: 'sess-1',
    title: '重构渲染底层',
    workspaceRoot: '/Users/dev/VerdorDesktop',
    effectiveCwd: '/Users/dev/VerdorDesktop',
    worktreePath: '',
    worktreeBranch: 'main',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '10',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000010000',
    modelProvider: 'anthropic',
    modelId: 'claude-sonnet-4',
    undoCount: 1,
    redoCount: 0,
    projectId: '',
    projectHash: '',
    mountedRepos: [],
    parentSessionId: '',
    subsessionDepth: 0,
    subsessionState: '',
    spawnPurpose: '',
    configOptions: overrides.configOptions ?? [],
    tags: overrides.tags ?? [],
    lastReadSeq: overrides.lastReadSeq ?? '0',
    pendingContextDeltaCount: overrides.pendingContextDeltaCount ?? 0,
    pinned: overrides.pinned ?? false,
    archivedUnixMs: overrides.archivedUnixMs ?? '0',
    hasArchiveSnapshot: overrides.hasArchiveSnapshot ?? false,
    archiveWorktreeState: overrides.archiveWorktreeState ?? 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: overrides.forkedFromSessionId ?? '',
    providerId: overrides.providerId ?? '',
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
    ...overrides,
  };
}

/**
 * 构造用于时间线单测的服务端事件帧夹具对象。
 *
 * @param partial - 必填 `seq` 与 `event` 及可选覆盖字段
 * @returns 完整的 {@link SessionServerFrame__Output} 事件帧
 */
export function makeFrame(
  partial: Partial<SessionServerFrame__Output> & {
    seq: string;
    event: NonNullable<SessionServerFrame__Output['event']>;
  },
): SessionServerFrame__Output {
  return {
    sessionId: 'sess-1',
    timestampUnixMs: '1700000020000',
    turnId: 'turn-2',
    ...partial,
  };
}
