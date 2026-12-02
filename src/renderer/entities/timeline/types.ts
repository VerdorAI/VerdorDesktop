import type {
  ApprovalDecisionKind,
  HarnessCapabilities__Output,
  PendingApproval__Output,
  SessionSummary__Output,
} from '@shared/types/index';

export type ActivityVerbKind =
  | 'thinking'
  | 'read'
  | 'search'
  | 'edit'
  | 'exec'
  | 'git_commit'
  | 'git_push'
  | 'git_switch_repo'
  | 'approval'
  | 'tool';

export interface ActivityVerbLabel {
  readonly active: string;
  readonly done: string;
}

export const ACTIVITY_VERB_LABELS: Readonly<Record<ActivityVerbKind, ActivityVerbLabel>> =
  Object.freeze({
    thinking: { active: '思考中', done: '已思考' },
    read: { active: '读取中', done: '已读取' },
    search: { active: '检索中', done: '已检索' },
    edit: { active: '编辑中', done: '已编辑' },
    exec: { active: '执行中', done: '已执行' },
    git_commit: { active: '提交中', done: '已提交' },
    git_push: { active: '推送中', done: '已推送' },
    git_switch_repo: { active: '切换仓库中', done: '已切换仓库' },
    approval: { active: '等待审批', done: '已审批' },
    tool: { active: '调用中', done: '已调用' },
  });

export interface DiffStats {
  readonly added: number;
  readonly removed: number;
}

export interface GitCommitMetadata {
  readonly hash: string;
  readonly shortHash: string;
  readonly summary: string;
  readonly repo?: string;
  readonly branch?: string;
  readonly filesChanged?: number;
  readonly insertions?: number;
  readonly deletions?: number;
}

export interface GitPushCommitEntry {
  readonly shortHash: string;
  readonly summary: string;
  readonly filesChanged?: number;
}

export interface GitPushMetadata {
  readonly remote: string;
  readonly branch: string;
  readonly commitCount: number;
  readonly commits: readonly GitPushCommitEntry[];
}

export interface GitSwitchRepoMetadata {
  readonly fromRepo?: string;
  readonly toRepo: string;
  readonly fromBranch?: string;
  readonly toBranch?: string;
  readonly worktreePath?: string;
}

export type GitEventMetadata =
  | { readonly kind: 'git_commit'; readonly commit: GitCommitMetadata }
  | { readonly kind: 'git_push'; readonly push: GitPushMetadata }
  | { readonly kind: 'git_switch_repo'; readonly switchRepo: GitSwitchRepoMetadata };

export interface ActivityStepMeta {
  readonly verb: ActivityVerbKind;
  readonly verbLabel: ActivityVerbLabel;
  readonly target: string;
  readonly filePath?: string;
  readonly diffStats?: DiffStats;
  readonly git?: GitEventMetadata;
}

export interface RepoContext {
  readonly repo: string;
  readonly branch?: string;
  readonly worktreePath?: string;
}

export interface ToolCallTimelineItem {
  readonly id: string;
  readonly kind: 'tool_call';
  readonly turnId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly inputJson: string;
  readonly output: string;
  readonly isError: boolean;
  readonly status: 'running' | 'completed';
  readonly durationMs?: number;
  readonly timestampUnixMs: number;
  readonly activity: ActivityStepMeta;
  readonly diffStats?: DiffStats;
  readonly gitEvent?: GitEventMetadata;
}

export interface MessageTimelineItem {
  readonly id: string;
  readonly kind: 'user' | 'assistant' | 'thinking' | 'steer' | 'follow_up' | 'system' | 'slash';
  readonly turnId: string;
  readonly text: string;
  readonly clientId?: string;
  readonly mentions?: readonly string[];
  readonly isError?: boolean;
  readonly command?: string;
  readonly timestampUnixMs: number;
}

export interface ApprovalResolvedBannerItem {
  readonly id: string;
  readonly kind: 'approval_resolved';
  readonly turnId: string;
  readonly approvalId: string;
  readonly toolCallId: string;
  readonly decision: ApprovalDecisionKind | string;
  readonly resolvedByClientId: string;
  readonly reason?: string;
  readonly timestampUnixMs: number;
}

export type TimelineItem =
  | MessageTimelineItem
  | ToolCallTimelineItem
  | ApprovalResolvedBannerItem;

export type TimelineTurnStatus = 'running' | 'completed' | 'aborted' | 'failed';

/**
 * Immutable Turn unit. Committed turns preserve reference identity (`===`)
 * while `activeTurn` streams incremental frames so React.memo skips history re-renders.
 */
export interface TimelineTurn {
  readonly turnId: string;
  readonly status: TimelineTurnStatus;
  readonly items: readonly TimelineItem[];
  readonly startedUnixMs: number;
  readonly settledUnixMs?: number;
}

export interface SessionUsageSummary {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly costUsd: number;
}

export interface SessionViewState {
  readonly session: SessionSummary__Output | null;
  readonly latestSeq: string;
  readonly committedTurns: readonly TimelineTurn[];
  readonly activeTurn: TimelineTurn | null;
  /** Flattened view of committedTurns + activeTurn kept for compatibility & virtual lists. */
  readonly items: readonly TimelineItem[];
  readonly pendingApprovals: readonly PendingApproval__Output[];
  readonly activeTurnId: string;
  readonly turnStatus: string;
  readonly capabilities: HarnessCapabilities__Output | null;
  readonly lastError: string | null;
  readonly sessionUsage: SessionUsageSummary | null;
  readonly currentRepoContext: RepoContext | null;
}

export function createEmptySessionViewState(): SessionViewState {
  return {
    session: null,
    latestSeq: '0',
    committedTurns: [],
    activeTurn: null,
    items: [],
    pendingApprovals: [],
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_UNSPECIFIED',
    capabilities: null,
    lastError: null,
    sessionUsage: null,
    currentRepoContext: null,
  };
}
