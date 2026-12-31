/**
 * `[Renderer]` 会话归档四阶段风险预检、TOCTOU 漂移判定与快照生命周期纯辅助函数（`design/0042`）。
 *
 * @remarks
 * 本模块收拢归档确认弹窗、归档箱列表、归档快照横幅与恢复向导共享的纯计算与状态归一化逻辑，
 * 不直接渲染 JSX，便于单测验证且保证多视图状态口径严格一致。
 */

import {
  extractStructuredErrorReason,
  isSubSessionActive,
  type ArchiveMainRepoNotice__Output,
  type ArchiveSessionPreviewItem__Output,
  type ArchiveSessionRequest,
  type ArchiveSessionResponse__Output,
  type ArchiveTempCloneAction__Output,
  type ArchiveTempClonePreview__Output,
  type ArchiveTempCloneSnapshot__Output,
  type ArchiveWorktreeAction__Output,
  type ArchiveWorktreePreview__Output,
  type ArchiveWorktreeState__Output,
  type SessionArchiveSnapshot__Output,
  type SessionSummary__Output as Session,
} from '@shared/types/index';
import { sessionQueue } from '@/features/approval/sessionQueue';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出常量与结构化错误判定
// ==============================

/** 单日毫秒数，用于归档代码快照剩余天数计算。 */
export const ARCHIVE_DAY_MS = 86_400_000;

/**
 * 归档提交期发生 TOCTOU 状态漂移时，应保持弹窗打开并自动刷新预检的结构化错误原因码集合。
 */
export const ARCHIVE_DRIFT_ERROR_REASONS: ReadonlySet<string> = new Set([
  'ARCHIVE_SNAPSHOT_PATCH_TOO_LARGE',
  'ARCHIVE_WORKTREE_CONFLICT',
  'ARCHIVE_WORKTREE_UNBORN_HEAD',
  'ARCHIVE_SNAPSHOT_NESTED_REPO',
  'ARCHIVE_SKIPPED_FILES_BLOCK_RECLAIM',
  'ARCHIVE_FORCE_CONFIRM_REQUIRED',
  'ARCHIVE_SNAPSHOT_UNSUPPORTED_FILE',
  'ARCHIVE_SNAPSHOT_FAILED',
  'ARCHIVE_WORKTREE_DIRTY',
  'ARCHIVE_WORKTREE_SHARED',
  'ARCHIVE_MOUNT_CHANGED',
  'ARCHIVE_TEMP_CLONE_DIRTY',
  'SESSION_BUSY_CONFIRM_REQUIRED',
  'SESSION_HAS_PENDING_DELIVERIES',
]);

/** 归档确认弹窗阶段 4 已知的受管工作树不可拍快照原因码白名单（对应 `chat:archive.modal.stage4.reasons.*`）。 */
export const KNOWN_WORKTREE_RISK_REASON_CODES: ReadonlySet<string> = new Set([
  'PATCH_TOO_LARGE',
  'MERGE_CONFLICT',
  'UNBORN_HEAD',
  'SKIPPED_LARGE_FILES',
  'NESTED_REPO',
  'GIT_ERROR',
]);

/** 判断归档提交异常是否属于可原地刷新预检重新决策的 TOCTOU 漂移错误。 */
export function isArchiveDriftError(error: unknown): boolean {
  const reason = extractStructuredErrorReason(error);
  if (reason && ARCHIVE_DRIFT_ERROR_REASONS.has(reason)) {
    return true;
  }
  return false;
}

/** 判断归档预检异常是否表明当前连接的旧版服务尚未实现 `PreviewArchiveSession`。 */
export function isUnimplementedPreviewError(error: unknown): boolean {
  const fields = error as { grpcCode?: unknown; code?: unknown; message?: unknown } | null;
  if (fields?.grpcCode === 12 || fields?.code === 12 || fields?.code === 'UNIMPLEMENTED') {
    return true;
  }
  const msg = String(fields?.message ?? error ?? '');
  return /\bUNIMPLEMENTED\b|unknown (service|method)|\bHTTP (?:404|501)\b/i.test(msg);
}

// ==============================
// 导出本地队列统计与旧版服务降级构造
// ==============================

/** 统计会话及其直属子会话在渲染层本机队列（`sessionQueue`）中尚未发送的消息数。 */
export function countLocalOnlyQueuedMessages(session: Session): number {
  const state = useSessionStore.getState();
  const family = [session, ...(state.subSessionsByParentId[session.sessionId] ?? [])];
  let total = 0;
  for (const item of family) {
    total += sessionQueue(item.sessionId).snapshot().length;
  }
  return total;
}

/** 仅在旧版服务降级无预检响应时，统计当前活跃视图已同步的远端队列条数。 */
function countFallbackRemoteQueuedMessages(session: Session): number {
  const state = useSessionStore.getState();
  const family = [session, ...(state.subSessionsByParentId[session.sessionId] ?? [])];
  const queue = state.view.remoteQueue;
  if (!queue) return 0;
  return family.some((item) => item.sessionId === state.activeSessionId)
    ? queue.steering.length + queue.followUp.length
    : 0;
}

/** 归档成功后清理用户已明确确认放弃的前端本机待发队列。 */
export function clearLocalSessionQueues(session: Session): void {
  const state = useSessionStore.getState();
  const family = [session, ...(state.subSessionsByParentId[session.sessionId] ?? [])];
  for (const item of family) {
    const q = sessionQueue(item.sessionId);
    if (q.snapshot().length > 0) {
      q.update(() => []);
    }
  }
}

/** 在旧版服务不支持预检时，基于前端本地状态构造降级预检条目（仅覆盖阶段 1–2）。 */
export function buildLegacyPreviewItem(session: Session): ArchiveSessionPreviewItem__Output {
  const state = useSessionStore.getState();
  const ui = useUiStore.getState();
  const children = state.subSessionsByParentId[session.sessionId] ?? [];
  const isRunning =
    session.turnStatus === 'TURN_STATUS_RUNNING' ||
    (state.activeSessionId === session.sessionId && state.activeTurn?.status === 'running');

  let activeSubsessionCount = 0;
  let pendingApprovalCount = state.pendingApprovalBySession[session.sessionId] ?? 0;
  if (
    state.activeSessionId === session.sessionId &&
    state.view.pendingApprovals.length > pendingApprovalCount
  ) {
    pendingApprovalCount = state.view.pendingApprovals.length;
  }

  for (const child of children) {
    const childApprovals = state.pendingApprovalBySession[child.sessionId] ?? 0;
    pendingApprovalCount += childApprovals;
    if (
      child.turnStatus === 'TURN_STATUS_RUNNING' ||
      isSubSessionActive(child) ||
      childApprovals > 0
    ) {
      activeSubsessionCount += 1;
    }
  }

  const remoteQueued = countFallbackRemoteQueuedMessages(session);
  const pinned = Boolean(session.pinned) || ui.pinnedSessionIds.includes(session.sessionId);
  const busyOrQueued =
    isRunning ||
    activeSubsessionCount > 0 ||
    pendingApprovalCount > 0 ||
    remoteQueued > 0 ||
    countLocalOnlyQueuedMessages(session) > 0;

  return {
    sessionId: session.sessionId,
    title: session.title,
    pinned,
    alreadyArchived: Number(session.archivedUnixMs || 0) > 0,
    highestRisk: busyOrQueued ? 'ARCHIVE_RISK_LEVEL_WARNING' : 'ARCHIVE_RISK_LEVEL_SAFE',
    isRunning,
    activeSubsessionCount,
    pendingApprovalCount,
    pendingDeliveryCount: remoteQueued,
    sessionBackgroundTaskCount: 0,
    totalSubsessionCount: children.length,
    hasBrowserSession: false,
    mainRepos: [],
    worktrees: [],
    tempCloneMounts: [],
  };
}

// ==============================
// 导出工作树风险判定与默认处置推导
// ==============================

/** 判断受管工作树是否为可拍快照的常规独占工作树。 */
export function isNormalExclusiveWorktree(wt: ArchiveWorktreePreview__Output): boolean {
  return wt.canSnapshot && !wt.isShared && !wt.dirMissing;
}

/** 判断受管工作树是否为无法拍完整快照的异常独占工作树。 */
export function isUnsnapshotableWorktree(wt: ArchiveWorktreePreview__Output): boolean {
  return !wt.canSnapshot && !wt.dirMissing && !wt.isShared;
}

/** 返回受管工作树在弹窗打开或刷新后的默认安全处置动作。 */
export function getDefaultWorktreeAction(
  wt: ArchiveWorktreePreview__Output,
): ArchiveWorktreeAction__Output {
  if (wt.dirMissing || wt.isShared) {
    return 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE';
  }
  if (wt.canSnapshot) {
    return 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE';
  }
  return 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE';
}

/** 判断临时克隆归档预检项是否存在未保存改动（未提交、未推送、储藏）或状态检测失败。 */
export function isDirtyOrFailedTempClone(tc: ArchiveTempClonePreview__Output): boolean {
  return Boolean(
    tc.hasUnsavedChanges ||
      tc.inspectFailed ||
      tc.dirtyFileCount > 0 ||
      tc.unpushedCommitCount > 0 ||
      tc.stashCount > 0,
  );
}

/**
 * 推导单条临时克隆挂载在归档确认弹窗打开或刷新后的默认安全处置动作（`design/0105`）。
 *
 * @remarks
 * 严格遵循 Fail-Closed 保护原则：存在未保存改动或探测失败时默认保留目录（`KEEP_DIRECTORY`），
 * 仅确认干净时默认自动清理目录（`CLEANUP_IF_CLEAN`）。
 */
export function defaultTempCloneAction(
  tc: ArchiveTempClonePreview__Output,
): ArchiveTempCloneAction__Output {
  if (isDirtyOrFailedTempClone(tc)) {
    return 'ARCHIVE_TEMP_CLONE_ACTION_KEEP_DIRECTORY';
  }
  return 'ARCHIVE_TEMP_CLONE_ACTION_CLEANUP_IF_CLEAN';
}

/**
 * 校验当前临时克隆处置选择中，是否存在选中「强制丢弃并清理」但未完成高危二次确认的条目。
 *
 * @param tempCloneMounts - 预检返回的临时克隆条目列表
 * @param selectedActions - 按 `mountId` 索引的选定处置动作映射
 * @param confirmed - 全局二次确认布尔值，或按 `mountId` 索引的勾选状态映射
 * @returns 返回 `true` 时应锁定确认按钮阻断提交
 */
export function hasTempCloneForceDiscardMissingConfirm(
  tempCloneMounts: readonly ArchiveTempClonePreview__Output[],
  selectedActions: Readonly<Record<string, ArchiveTempCloneAction__Output>>,
  confirmed: boolean | Readonly<Record<string, boolean>>,
): boolean {
  for (const tc of tempCloneMounts) {
    const action = selectedActions[tc.mountId] ?? defaultTempCloneAction(tc);
    if (action !== 'ARCHIVE_TEMP_CLONE_ACTION_FORCE_DISCARD_AND_CLEANUP') {
      continue;
    }
    const isConfirmed =
      typeof confirmed === 'boolean' ? confirmed : Boolean(confirmed[tc.mountId]);
    if (!isConfirmed) {
      return true;
    }
  }
  return false;
}

/** 从归档快照中筛选归档时已清理目录、恢复时支持一键重新克隆的临时克隆条目。 */
export function getCleanedTempCloneSnapshots(
  snapshot?: SessionArchiveSnapshot__Output | null,
): readonly ArchiveTempCloneSnapshot__Output[] {
  return (snapshot?.tempCloneMounts ?? []).filter((item) => item.directoryCleaned === true);
}

/** 判断预检会话是否存在运行中回合、活跃子会话或待处理审批。 */
export function isPreviewSessionBusy(item: ArchiveSessionPreviewItem__Output): boolean {
  return item.isRunning || item.activeSubsessionCount > 0 || item.pendingApprovalCount > 0;
}

/** 判断批量归档条目是否已置顶（应自动跳过）。 */
export function isBatchItemPinned(
  item: ArchiveSessionPreviewItem__Output,
  pinnedSessionIds: readonly string[],
): boolean {
  return item.pinned || pinnedSessionIds.includes(item.sessionId);
}

/** 判断批量归档条目是否含高风险工作树、脏临时克隆、运行态或待发送队列。 */
export function isBatchItemRisky(
  item: ArchiveSessionPreviewItem__Output,
  localQueueCount: number,
): boolean {
  return (
    isPreviewSessionBusy(item) ||
    item.pendingDeliveryCount + localQueueCount > 0 ||
    item.highestRisk === 'ARCHIVE_RISK_LEVEL_DANGER' ||
    item.worktrees.some(isUnsnapshotableWorktree) ||
    (item.tempCloneMounts ?? []).some(isDirtyOrFailedTempClone)
  );
}

/** 判断批量归档条目是否含主项目未提交改动或状态不可读提醒。 */
export function hasBatchItemNotice(item: ArchiveSessionPreviewItem__Output): boolean {
  return (
    item.mainRepos.some((repo) => repo.isDirty || repo.statusUnavailable) ||
    item.sessionBackgroundTaskCount > 0 ||
    item.hasBrowserSession
  );
}

/** 批量归档分桶统计结果。 */
export type BatchBucketKind = 'safe' | 'notice' | 'danger' | 'pinned';

/** 批量归档单条分类摘要。 */
export interface ClassifiedBatchItem {
  readonly item: ArchiveSessionPreviewItem__Output;
  readonly session: Session;
  readonly bucket: BatchBucketKind;
  readonly localQueueCount: number;
}

/** 对批量归档候选列表执行四桶分类统计。 */
export function classifyBatchItems(
  items: readonly ArchiveSessionPreviewItem__Output[],
  sessionsById: ReadonlyMap<string, Session>,
  pinnedSessionIds: readonly string[],
): {
  readonly classified: readonly ClassifiedBatchItem[];
  readonly counts: Readonly<Record<BatchBucketKind, number>>;
} {
  const counts: Record<BatchBucketKind, number> = {
    safe: 0,
    notice: 0,
    danger: 0,
    pinned: 0,
  };
  const classified: ClassifiedBatchItem[] = [];

  for (const item of items) {
    if (item.alreadyArchived) continue;
    const session = sessionsById.get(item.sessionId);
    if (!session) continue;
    const localQueueCount = countLocalOnlyQueuedMessages(session);
    let bucket: BatchBucketKind;
    if (isBatchItemPinned(item, pinnedSessionIds)) {
      bucket = 'pinned';
    } else if (isBatchItemRisky(item, localQueueCount)) {
      bucket = 'danger';
    } else if (hasBatchItemNotice(item)) {
      bucket = 'notice';
    } else {
      bucket = 'safe';
    }
    counts[bucket] += 1;
    classified.push({ item, session, bucket, localQueueCount });
  }

  return { classified, counts };
}

/** 规范化阶段 4 不可拍快照原因码，用于查询冻结词典键。 */
export function normalizeRiskReasonCode(code: string | undefined): string {
  const trimmed = (code ?? '').trim().toUpperCase();
  if (KNOWN_WORKTREE_RISK_REASON_CODES.has(trimmed)) {
    return trimmed;
  }
  return 'GIT_ERROR';
}

/** 汇总单条主项目提醒列表的脏改动总数。 */
export function sumMainRepoDirtyCount(mainRepos: readonly ArchiveMainRepoNotice__Output[]): number {
  let total = 0;
  for (const repo of mainRepos) {
    if (repo.isDirty) {
      total += Math.max(1, repo.changedFileCount + repo.untrackedFileCount);
    }
  }
  return total;
}

// ==============================
// 导出归档后置 Toast 推导
// ==============================

/** 归档成功后的 Toast 类型与严重等级。 */
export interface ArchiveOutcomeToast {
  readonly kind:
    | 'removed'
    | 'removed_forever'
    | 'kept'
    | 'forced'
    | 'remove_busy'
    | 'default';
  readonly severity: 'info' | 'warning';
}

/** 根据提交请求与服务端回执推导最贴切的工作树处置反馈 Toast。 */
export function resolveArchiveOutcomeToast(params: {
  readonly request?: ArchiveSessionRequest;
  readonly response?: ArchiveSessionResponse__Output | void;
  readonly selectedActions?: Readonly<Record<string, ArchiveWorktreeAction__Output>>;
  readonly hasWorktrees?: boolean;
  readonly snapshotRetentionDays: number;
}): ArchiveOutcomeToast {
  const { request, response, selectedActions, hasWorktrees, snapshotRetentionDays } = params;
  const actionsList = selectedActions
    ? Object.values(selectedActions)
    : request?.worktreeAction && request.worktreeAction !== 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED'
      ? [request.worktreeAction]
      : [];

  const requestedForce = actionsList.includes(
    'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT',
  );
  const requestedRemove = actionsList.includes('ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE');
  const requestedKeep =
    Boolean(hasWorktrees) &&
    actionsList.length > 0 &&
    !requestedForce &&
    !requestedRemove &&
    actionsList.every((act) => act === 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE');

  const worktreeMounts = (response?.snapshot?.gitMounts ?? []).filter((m) => m.isWorktree);
  const intendedRemoveBusy =
    (requestedRemove || requestedForce) &&
    worktreeMounts.some((m) => {
      const targetAct =
        selectedActions?.[m.mountKey] ??
        request?.mountWorktreeActions?.[m.mountKey] ??
        request?.worktreeAction;
      const wantedGone =
        targetAct === 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE' ||
        targetAct === 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT';
      return wantedGone && m.currentWorktreeState === 'ARCHIVE_WORKTREE_STATE_PRESENT';
    });

  if (intendedRemoveBusy) {
    return { kind: 'remove_busy', severity: 'warning' };
  }
  if (requestedForce) {
    return { kind: 'forced', severity: 'info' };
  }
  if (requestedRemove && (hasWorktrees || response?.worktreeReclaimed)) {
    return {
      kind: snapshotRetentionDays === 0 ? 'removed_forever' : 'removed',
      severity: 'info',
    };
  }
  if (requestedKeep) {
    return { kind: 'kept', severity: 'info' };
  }
  return { kind: 'default', severity: 'info' };
}

// ==============================
// 导出快照有效期与归档箱展示状态判定
// ==============================

/** 归档箱与横幅统一的 5 态工作树生命周期分类。 */
export type ArchiveDisplayLifecycle =
  | 'reclaimed_valid'
  | 'snapshot_expired'
  | 'removed_without_snapshot'
  | 'present'
  | 'main_only';

/** 根据到期毫秒时间戳计算距离自动释放的剩余天数；`0` 或无效值返回 `null`（长期保留/无快照）。 */
export function computeSnapshotDaysRemaining(
  expiresUnixMs: string | number | undefined,
  nowMs = Date.now(),
): number | null {
  const ms = Number(expiresUnixMs ?? 0);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const diff = ms - nowMs;
  if (diff <= 0) return 0;
  return Math.max(1, Math.ceil(diff / ARCHIVE_DAY_MS));
}

/** 根据归档时间与过期时间反推保留天数，缺失时回退节点当前配置。 */
export function resolveSnapshotRetentionDaysLabel(
  archivedUnixMs: string | number | undefined,
  expiresUnixMs: string | number | undefined,
  fallbackDays: number,
): number {
  const archived = Number(archivedUnixMs ?? 0);
  const expires = Number(expiresUnixMs ?? 0);
  if (Number.isFinite(archived) && Number.isFinite(expires) && archived > 0 && expires > archived) {
    return Math.max(1, Math.round((expires - archived) / ARCHIVE_DAY_MS));
  }
  return fallbackDays > 0 ? fallbackDays : 30;
}

/** 格式化到期日期字符串。 */
export function formatArchiveDate(unixMs: string | number | undefined, locale: string): string {
  const ms = Number(unixMs ?? 0);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  return new Date(ms).toLocaleDateString(locale);
}

/** 结合会话摘要与可选快照载荷推导归档展示状态。 */
export function resolveArchiveDisplayLifecycle(
  session: Session,
  snapshot?: SessionArchiveSnapshot__Output | null,
): ArchiveDisplayLifecycle {
  const worktreeMounts = (snapshot?.gitMounts ?? []).filter((m) => m.isWorktree);
  const state = session.archiveWorktreeState;
  const purgedMs = Number(snapshot?.snapshotPurgedUnixMs ?? 0);

  if (
    state === 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED' ||
    purgedMs > 0 ||
    worktreeMounts.some(
      (m) =>
        m.currentWorktreeState === 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED' ||
        Number(m.snapshotPurgedUnixMs ?? 0) > 0,
    )
  ) {
    return 'snapshot_expired';
  }

  if (
    state === 'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT' ||
    (worktreeMounts.length > 0 &&
      worktreeMounts.every(
        (m) => m.currentWorktreeState === 'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT',
      ))
  ) {
    return 'removed_without_snapshot';
  }

  if (
    state === 'ARCHIVE_WORKTREE_STATE_RECLAIMED' ||
    worktreeMounts.some((m) => m.currentWorktreeState === 'ARCHIVE_WORKTREE_STATE_RECLAIMED')
  ) {
    return 'reclaimed_valid';
  }

  if (
    state === 'ARCHIVE_WORKTREE_STATE_PRESENT' ||
    worktreeMounts.some((m) => m.currentWorktreeState === 'ARCHIVE_WORKTREE_STATE_PRESENT')
  ) {
    return 'present';
  }

  return 'main_only';
}

/** 判断归档状态是否应弹出二模恢复向导（无快照可还原，严禁提供 1:1 还原选项）。 */
export function isTwoModeRestoreState(state: ArchiveWorktreeState__Output): boolean {
  return (
    state === 'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT' ||
    state === 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED'
  );
}

/** 判断归档状态是否应弹出三模恢复向导（目录已移除且 30 天快照有效）。 */
export function isThreeModeRestoreState(state: ArchiveWorktreeState__Output): boolean {
  return state === 'ARCHIVE_WORKTREE_STATE_RECLAIMED';
}
