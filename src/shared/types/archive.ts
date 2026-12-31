/**
 * `[Shared]` 会话归档、四阶段只读预检与快照生命周期共享协议类型与归一化工具（`design/0042`）。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型重导出与零运行时依赖的 Proto3 JSON / gRPC 归一化函数，
 * 严禁引入 Node、Electron 或 DOM 依赖。请求必须明确指定会话，响应保留完整预检风险、
 * 快照有效期、主项目提醒留痕与工作树处置信息。
 */

import type { ArchiveGitFileStat__Output } from '../gen/verdor/core/v1/ArchiveGitFileStat';
import type { ArchiveGitMountSnapshot__Output } from '../gen/verdor/core/v1/ArchiveGitMountSnapshot';
import type { ArchiveMainRepoNotice__Output } from '../gen/verdor/core/v1/ArchiveMainRepoNotice';
import {
  ArchiveRiskLevel,
  type ArchiveRiskLevel__Output,
} from '../gen/verdor/core/v1/ArchiveRiskLevel';
import type { ArchiveSessionPreviewItem__Output } from '../gen/verdor/core/v1/ArchiveSessionPreviewItem';
import type { ArchiveSessionRequest } from '../gen/verdor/core/v1/ArchiveSessionRequest';
import type { ArchiveSessionResponse__Output } from '../gen/verdor/core/v1/ArchiveSessionResponse';
import {
  ArchiveTempCloneAction,
  type ArchiveTempCloneAction__Output,
} from '../gen/verdor/core/v1/ArchiveTempCloneAction';
import type { ArchiveTempClonePreview__Output } from '../gen/verdor/core/v1/ArchiveTempClonePreview';
import type { ArchiveTempCloneSnapshot__Output } from '../gen/verdor/core/v1/ArchiveTempCloneSnapshot';
import {
  ArchiveWorktreeAction,
  type ArchiveWorktreeAction__Output,
} from '../gen/verdor/core/v1/ArchiveWorktreeAction';
import type { ArchiveWorktreePreview__Output } from '../gen/verdor/core/v1/ArchiveWorktreePreview';
import {
  ArchiveWorktreeState,
  type ArchiveWorktreeState__Output,
} from '../gen/verdor/core/v1/ArchiveWorktreeState';
import type { GetSessionArchiveSnapshotRequest } from '../gen/verdor/core/v1/GetSessionArchiveSnapshotRequest';
import type { GetSessionArchiveSnapshotResponse__Output } from '../gen/verdor/core/v1/GetSessionArchiveSnapshotResponse';
import type { ListSessionsResponse__Output } from '../gen/verdor/core/v1/ListSessionsResponse';
import type { PreviewArchiveSessionRequest } from '../gen/verdor/core/v1/PreviewArchiveSessionRequest';
import type { PreviewArchiveSessionResponse__Output } from '../gen/verdor/core/v1/PreviewArchiveSessionResponse';
import type { ReclaimArchivedWorktreeRequest } from '../gen/verdor/core/v1/ReclaimArchivedWorktreeRequest';
import type { ReclaimArchivedWorktreeResponse__Output } from '../gen/verdor/core/v1/ReclaimArchivedWorktreeResponse';
import type { SessionArchiveSnapshot__Output } from '../gen/verdor/core/v1/SessionArchiveSnapshot';
import type { SessionTagBinding__Output } from '../gen/verdor/core/v1/SessionTagBinding';
import type { UnarchiveSessionRequest } from '../gen/verdor/core/v1/UnarchiveSessionRequest';
import type { UnarchiveSessionResponse__Output } from '../gen/verdor/core/v1/UnarchiveSessionResponse';

export type {
  ArchiveSessionRequest,
  ArchiveSessionResponse__Output,
  PreviewArchiveSessionRequest,
  PreviewArchiveSessionResponse__Output,
  ArchiveSessionPreviewItem__Output,
  ArchiveMainRepoNotice__Output,
  ArchiveTempCloneAction__Output,
  ArchiveTempClonePreview__Output,
  ArchiveTempCloneSnapshot__Output,
  ArchiveWorktreePreview__Output,
  UnarchiveSessionResponse__Output,
  GetSessionArchiveSnapshotResponse__Output,
  ReclaimArchivedWorktreeResponse__Output,
  ListSessionsResponse__Output,
  SessionArchiveSnapshot__Output,
  ArchiveGitMountSnapshot__Output,
  ArchiveGitFileStat__Output,
  ArchiveRiskLevel__Output,
  ArchiveWorktreeAction__Output,
  ArchiveWorktreeState__Output,
};
export { ArchiveRecoveryMode } from '../gen/verdor/core/v1/ArchiveRecoveryMode';
export { SessionArchiveFilter } from '../gen/verdor/core/v1/SessionArchiveFilter';
export { ArchiveRiskLevel, ArchiveTempCloneAction, ArchiveWorktreeAction, ArchiveWorktreeState };

// ==============================
// 导出归档通道聚合请求与响应契约
// ==============================

/** `[Shared]` 会话归档各阶段请求载荷聚合映射表（`design/0042`）。 */
export interface ArchiveRequest {
  preview: PreviewArchiveSessionRequest & { sessionIds: string[] };
  archive: ArchiveSessionRequest & { sessionId: string };
  unarchive: UnarchiveSessionRequest & { sessionId: string };
  snapshot: GetSessionArchiveSnapshotRequest & { sessionId: string };
  reclaim: ReclaimArchivedWorktreeRequest & { sessionId: string };
}

/** `[Shared]` 会话归档各阶段响应载荷聚合映射表（`design/0042`）。 */
export interface ArchiveResponse {
  list: ListSessionsResponse__Output;
  preview: PreviewArchiveSessionResponse__Output;
  archive: ArchiveSessionResponse__Output;
  unarchive: UnarchiveSessionResponse__Output;
  snapshot: GetSessionArchiveSnapshotResponse__Output;
  reclaim: ReclaimArchivedWorktreeResponse__Output;
}

// ==============================
// 导出 Proto3 JSON / gRPC 归档载荷归一化函数
// ==============================

const RISK_LEVEL_BY_NUM: readonly ArchiveRiskLevel__Output[] = [
  'ARCHIVE_RISK_LEVEL_UNSPECIFIED',
  'ARCHIVE_RISK_LEVEL_SAFE',
  'ARCHIVE_RISK_LEVEL_NOTICE',
  'ARCHIVE_RISK_LEVEL_WARNING',
  'ARCHIVE_RISK_LEVEL_DANGER',
];

const WORKTREE_ACTION_BY_NUM: readonly ArchiveWorktreeAction__Output[] = [
  'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
  'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
  'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE',
  'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT',
];

const WORKTREE_STATE_BY_NUM: readonly ArchiveWorktreeState__Output[] = [
  'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
  'ARCHIVE_WORKTREE_STATE_PRESENT',
  'ARCHIVE_WORKTREE_STATE_RECLAIMED',
  'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT',
  'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED',
];

/** 归一化归档风险等级枚举（兼容数字枚举值与省略零值）。 */
export function normalizeArchiveRiskLevel(raw: unknown): ArchiveRiskLevel__Output {
  if (typeof raw === 'number') {
    return RISK_LEVEL_BY_NUM[raw] ?? 'ARCHIVE_RISK_LEVEL_UNSPECIFIED';
  }
  if (typeof raw === 'string' && raw in ArchiveRiskLevel) {
    return raw as ArchiveRiskLevel__Output;
  }
  return 'ARCHIVE_RISK_LEVEL_UNSPECIFIED';
}

/** 归一化受管工作树归档处置动作枚举（兼容数字枚举值与省略零值）。 */
export function normalizeArchiveWorktreeAction(raw: unknown): ArchiveWorktreeAction__Output {
  if (typeof raw === 'number') {
    return WORKTREE_ACTION_BY_NUM[raw] ?? 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED';
  }
  if (typeof raw === 'string' && raw in ArchiveWorktreeAction) {
    return raw as ArchiveWorktreeAction__Output;
  }
  return 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED';
}

/** 归一化归档工作树状态枚举（含 `REMOVED_WITHOUT_SNAPSHOT` 与 `SNAPSHOT_EXPIRED`）。 */
export function normalizeArchiveWorktreeState(raw: unknown): ArchiveWorktreeState__Output {
  if (typeof raw === 'number') {
    return WORKTREE_STATE_BY_NUM[raw] ?? 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED';
  }
  if (typeof raw === 'string' && raw in ArchiveWorktreeState) {
    return raw as ArchiveWorktreeState__Output;
  }
  return 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED';
}

/** 归一化单条主项目直挂只读提醒载荷（兼容 camelCase 与 snake_case）。 */
export function normalizeArchiveMainRepoNotice(raw: unknown): ArchiveMainRepoNotice__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    mountKey: String(rec.mountKey ?? rec.mount_key ?? ''),
    repoId: String(rec.repoId ?? rec.repo_id ?? ''),
    mountAlias: String(rec.mountAlias ?? rec.mount_alias ?? ''),
    originRootPath: String(rec.originRootPath ?? rec.origin_root_path ?? ''),
    currentBranch: String(rec.currentBranch ?? rec.current_branch ?? ''),
    isDirty: (rec.isDirty ?? rec.is_dirty) === true,
    changedFileCount: Number(rec.changedFileCount ?? rec.changed_file_count ?? 0) || 0,
    untrackedFileCount: Number(rec.untrackedFileCount ?? rec.untracked_file_count ?? 0) || 0,
    statusUnavailable: (rec.statusUnavailable ?? rec.status_unavailable) === true,
  };
}

/** 归一化单条受管工作树预检项，补齐被 Proto3 JSON 省略的零值、布尔与数组。 */
export function normalizeArchiveWorktreePreview(raw: unknown): ArchiveWorktreePreview__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawSkipped = rec.skippedEntries ?? rec.skipped_entries;
  return {
    mountKey: String(rec.mountKey ?? rec.mount_key ?? ''),
    repoId: String(rec.repoId ?? rec.repo_id ?? ''),
    mountAlias: String(rec.mountAlias ?? rec.mount_alias ?? ''),
    originRootPath: String(rec.originRootPath ?? rec.origin_root_path ?? ''),
    worktreePath: String(rec.worktreePath ?? rec.worktree_path ?? ''),
    worktreeBranch: String(rec.worktreeBranch ?? rec.worktree_branch ?? ''),
    mainBranch: String(rec.mainBranch ?? rec.main_branch ?? ''),
    aheadCount: Number(rec.aheadCount ?? rec.ahead_count ?? 0) || 0,
    behindCount: Number(rec.behindCount ?? rec.behind_count ?? 0) || 0,
    isDirty: (rec.isDirty ?? rec.is_dirty) === true,
    changedFileCount: Number(rec.changedFileCount ?? rec.changed_file_count ?? 0) || 0,
    untrackedFileCount: Number(rec.untrackedFileCount ?? rec.untracked_file_count ?? 0) || 0,
    isShared: (rec.isShared ?? rec.is_shared) === true,
    dirMissing: (rec.dirMissing ?? rec.dir_missing) === true,
    canSnapshot: (rec.canSnapshot ?? rec.can_snapshot) === true,
    canForceRemove: (rec.canForceRemove ?? rec.can_force_remove) === true,
    riskLevel: normalizeArchiveRiskLevel(rec.riskLevel ?? rec.risk_level),
    riskReasonCode: String(rec.riskReasonCode ?? rec.risk_reason_code ?? ''),
    riskDetail: String(rec.riskDetail ?? rec.risk_detail ?? ''),
    skippedEntries: Array.isArray(rawSkipped)
      ? rawSkipped.filter((entry): entry is string => typeof entry === 'string')
      : [],
    recommendedAction: normalizeArchiveWorktreeAction(
      rec.recommendedAction ?? rec.recommended_action,
    ),
  };
}

const TEMP_CLONE_ACTION_BY_NUM: readonly ArchiveTempCloneAction__Output[] = [
  'ARCHIVE_TEMP_CLONE_ACTION_UNSPECIFIED',
  'ARCHIVE_TEMP_CLONE_ACTION_CLEANUP_IF_CLEAN',
  'ARCHIVE_TEMP_CLONE_ACTION_KEEP_DIRECTORY',
  'ARCHIVE_TEMP_CLONE_ACTION_FORCE_DISCARD_AND_CLEANUP',
];

/** 归一化临时克隆归档处置动作枚举（兼容数字枚举值与省略零值）。 */
export function normalizeArchiveTempCloneAction(raw: unknown): ArchiveTempCloneAction__Output {
  if (typeof raw === 'number') {
    return TEMP_CLONE_ACTION_BY_NUM[raw] ?? 'ARCHIVE_TEMP_CLONE_ACTION_UNSPECIFIED';
  }
  if (typeof raw === 'string' && raw in ArchiveTempCloneAction) {
    return raw as ArchiveTempCloneAction__Output;
  }
  return 'ARCHIVE_TEMP_CLONE_ACTION_UNSPECIFIED';
}

/** 归一化单条临时克隆归档预检项（`design/0105`）。 */
export function normalizeArchiveTempClonePreview(raw: unknown): ArchiveTempClonePreview__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    mountId: String(rec.mountId ?? rec.mount_id ?? ''),
    mountAlias: String(rec.mountAlias ?? rec.mount_alias ?? ''),
    remoteUrl: String(rec.remoteUrl ?? rec.remote_url ?? ''),
    cloneRef: String(rec.cloneRef ?? rec.clone_ref ?? ''),
    cloneDepth: Number(rec.cloneDepth ?? rec.clone_depth ?? 0) || 0,
    activeBranch: String(rec.activeBranch ?? rec.active_branch ?? ''),
    headCommitSha: String(rec.headCommitSha ?? rec.head_commit_sha ?? ''),
    dirtyFileCount: Number(rec.dirtyFileCount ?? rec.dirty_file_count ?? 0) || 0,
    unpushedCommitCount: Number(rec.unpushedCommitCount ?? rec.unpushed_commit_count ?? 0) || 0,
    stashCount: Number(rec.stashCount ?? rec.stash_count ?? 0) || 0,
    inspectFailed: (rec.inspectFailed ?? rec.inspect_failed) === true,
    hasUnsavedChanges: (rec.hasUnsavedChanges ?? rec.has_unsaved_changes) === true,
    diskUsageBytes: String(rec.diskUsageBytes ?? rec.disk_usage_bytes ?? '0'),
    riskLevel: normalizeArchiveRiskLevel(rec.riskLevel ?? rec.risk_level),
    recommendedAction: normalizeArchiveTempCloneAction(
      rec.recommendedAction ?? rec.recommended_action,
    ),
  };
}

/** 归一化单条临时克隆归档持久化快照项（`design/0105`）。 */
export function normalizeArchiveTempCloneSnapshot(raw: unknown): ArchiveTempCloneSnapshot__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    mountId: String(rec.mountId ?? rec.mount_id ?? ''),
    mountAlias: String(rec.mountAlias ?? rec.mount_alias ?? ''),
    remoteUrl: String(rec.remoteUrl ?? rec.remote_url ?? ''),
    cloneRef: String(rec.cloneRef ?? rec.clone_ref ?? ''),
    cloneDepth: Number(rec.cloneDepth ?? rec.clone_depth ?? 0) || 0,
    activeBranch: String(rec.activeBranch ?? rec.active_branch ?? ''),
    headCommitSha: String(rec.headCommitSha ?? rec.head_commit_sha ?? ''),
    directoryCleaned: (rec.directoryCleaned ?? rec.directory_cleaned) === true,
    cleanupError: String(rec.cleanupError ?? rec.cleanup_error ?? ''),
  };
}

/** 归一化单条会话四阶段归档预检项。 */
export function normalizeArchiveSessionPreviewItem(raw: unknown): ArchiveSessionPreviewItem__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawMainRepos = rec.mainRepos ?? rec.main_repos;
  const rawWorktrees = rec.worktrees;
  const rawTempClones = rec.tempCloneMounts ?? rec.temp_clone_mounts;
  return {
    sessionId: String(rec.sessionId ?? rec.session_id ?? ''),
    title: String(rec.title ?? ''),
    pinned: rec.pinned === true,
    alreadyArchived: (rec.alreadyArchived ?? rec.already_archived) === true,
    highestRisk: normalizeArchiveRiskLevel(rec.highestRisk ?? rec.highest_risk),
    isRunning: (rec.isRunning ?? rec.is_running) === true,
    activeSubsessionCount:
      Number(rec.activeSubsessionCount ?? rec.active_subsession_count ?? 0) || 0,
    pendingApprovalCount: Number(rec.pendingApprovalCount ?? rec.pending_approval_count ?? 0) || 0,
    pendingDeliveryCount: Number(rec.pendingDeliveryCount ?? rec.pending_delivery_count ?? 0) || 0,
    sessionBackgroundTaskCount:
      Number(rec.sessionBackgroundTaskCount ?? rec.session_background_task_count ?? 0) || 0,
    totalSubsessionCount: Number(rec.totalSubsessionCount ?? rec.total_subsession_count ?? 0) || 0,
    hasBrowserSession: (rec.hasBrowserSession ?? rec.has_browser_session) === true,
    mainRepos: Array.isArray(rawMainRepos) ? rawMainRepos.map(normalizeArchiveMainRepoNotice) : [],
    worktrees: Array.isArray(rawWorktrees)
      ? rawWorktrees.map(normalizeArchiveWorktreePreview)
      : [],
    tempCloneMounts: Array.isArray(rawTempClones)
      ? rawTempClones.map(normalizeArchiveTempClonePreview)
      : [],
  };
}

/** 归一化 `SessionService.PreviewArchiveSession` 响应（补齐空数组与保留天数零值）。 */
export function normalizePreviewArchiveSessionResponse(
  raw: unknown,
): PreviewArchiveSessionResponse__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawItems = rec.items;
  return {
    items: Array.isArray(rawItems) ? rawItems.map(normalizeArchiveSessionPreviewItem) : [],
    snapshotRetentionDays:
      Number(rec.snapshotRetentionDays ?? rec.snapshot_retention_days ?? 0) || 0,
  };
}

/** 归一化单条工作树归档快照挂载记录（完整透传有效期、清理时间与跳过原因）。 */
export function normalizeArchiveGitMountSnapshot(raw: unknown): ArchiveGitMountSnapshot__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawFiles = rec.changedFiles ?? rec.changed_files;
  const rawSkipped = rec.skippedLargeFiles ?? rec.skipped_large_files;
  return {
    mountKey: String(rec.mountKey ?? rec.mount_key ?? ''),
    repoId: String(rec.repoId ?? rec.repo_id ?? ''),
    mountAlias: String(rec.mountAlias ?? rec.mount_alias ?? ''),
    originRootPath: String(rec.originRootPath ?? rec.origin_root_path ?? ''),
    capturedTargetPath: String(rec.capturedTargetPath ?? rec.captured_target_path ?? ''),
    isWorktree: (rec.isWorktree ?? rec.is_worktree) === true,
    mainBranch: String(rec.mainBranch ?? rec.main_branch ?? ''),
    mainHeadCommit: String(rec.mainHeadCommit ?? rec.main_head_commit ?? ''),
    mergeBaseCommit: String(rec.mergeBaseCommit ?? rec.merge_base_commit ?? ''),
    worktreeBranch: String(rec.worktreeBranch ?? rec.worktree_branch ?? ''),
    headCommit: String(rec.headCommit ?? rec.head_commit ?? ''),
    headCommitSubject: String(rec.headCommitSubject ?? rec.head_commit_subject ?? ''),
    aheadCount: Number(rec.aheadCount ?? rec.ahead_count ?? 0) || 0,
    behindCount: Number(rec.behindCount ?? rec.behind_count ?? 0) || 0,
    wasDirty: (rec.wasDirty ?? rec.was_dirty) === true,
    pinnedHeadRef: String(rec.pinnedHeadRef ?? rec.pinned_head_ref ?? ''),
    pinnedWorktreeRef: String(rec.pinnedWorktreeRef ?? rec.pinned_worktree_ref ?? ''),
    hasCommittedPatch: (rec.hasCommittedPatch ?? rec.has_committed_patch) === true,
    hasUncommittedPatch: (rec.hasUncommittedPatch ?? rec.has_uncommitted_patch) === true,
    patchBundleBytes: String(rec.patchBundleBytes ?? rec.patch_bundle_bytes ?? '0'),
    changedFiles: Array.isArray(rawFiles)
      ? rawFiles.map((file) => {
          const f = (file && typeof file === 'object' ? file : {}) as Record<string, unknown>;
          return {
            path: String(f.path ?? ''),
            oldPath: String(f.oldPath ?? f.old_path ?? ''),
            status: String(f.status ?? ''),
            staged: f.staged === true,
            additions: Number(f.additions ?? 0) || 0,
            deletions: Number(f.deletions ?? 0) || 0,
            isBinary: (f.isBinary ?? f.is_binary) === true,
          };
        })
      : [],
    skippedLargeFiles: Array.isArray(rawSkipped)
      ? rawSkipped.filter((entry): entry is string => typeof entry === 'string')
      : [],
    currentWorktreeState: normalizeArchiveWorktreeState(
      rec.currentWorktreeState ?? rec.current_worktree_state,
    ),
    snapshotExpiresUnixMs: String(rec.snapshotExpiresUnixMs ?? rec.snapshot_expires_unix_ms ?? '0'),
    snapshotPurgedUnixMs: String(rec.snapshotPurgedUnixMs ?? rec.snapshot_purged_unix_ms ?? '0'),
    snapshotSkipReason: String(rec.snapshotSkipReason ?? rec.snapshot_skip_reason ?? ''),
  };
}

/** 归一化 `SessionArchiveSnapshot`（双端统一补齐有效期、清理时间戳与主项目提醒留痕）。 */
export function normalizeArchiveSnapshot(
  raw: unknown,
): SessionArchiveSnapshot__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const rawTags = rec.frozenTags ?? rec.frozen_tags;
  const rawMounts = rec.gitMounts ?? rec.git_mounts;
  const rawNotices = rec.mainRepoNotices ?? rec.main_repo_notices;
  const rawTempClones = rec.tempCloneMounts ?? rec.temp_clone_mounts;
  return {
    sessionId: String(rec.sessionId ?? rec.session_id ?? ''),
    archivedUnixMs: String(rec.archivedUnixMs ?? rec.archived_unix_ms ?? '0'),
    archiveReason: String(rec.archiveReason ?? rec.archive_reason ?? ''),
    frozenTitle: String(rec.frozenTitle ?? rec.frozen_title ?? ''),
    turnCount: Number(rec.turnCount ?? rec.turn_count ?? 0) || 0,
    messageCount: Number(rec.messageCount ?? rec.message_count ?? 0) || 0,
    frozenLatestSeq: String(rec.frozenLatestSeq ?? rec.frozen_latest_seq ?? '0'),
    lastAssistantExcerpt: String(rec.lastAssistantExcerpt ?? rec.last_assistant_excerpt ?? ''),
    frozenTags: Array.isArray(rawTags) ? (rawTags as SessionTagBinding__Output[]) : [],
    gitMounts: Array.isArray(rawMounts) ? rawMounts.map(normalizeArchiveGitMountSnapshot) : [],
    archivedSubsessionCount:
      Number(rec.archivedSubsessionCount ?? rec.archived_subsession_count ?? 0) || 0,
    snapshotExpiresUnixMs: String(rec.snapshotExpiresUnixMs ?? rec.snapshot_expires_unix_ms ?? '0'),
    snapshotPurgedUnixMs: String(rec.snapshotPurgedUnixMs ?? rec.snapshot_purged_unix_ms ?? '0'),
    mainRepoNotices: Array.isArray(rawNotices)
      ? rawNotices.map(normalizeArchiveMainRepoNotice)
      : [],
    tempCloneMounts: Array.isArray(rawTempClones)
      ? rawTempClones.map(normalizeArchiveTempCloneSnapshot)
      : [],
  };
}
