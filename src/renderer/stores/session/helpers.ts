/**
 * `[Renderer]` 会话项目树分组纯选择器与 20ms 流式帧合流批处理器辅助模块。
 */

import type {
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import {
  createRendererStreamBatcher,
  type RendererStreamBatcher,
} from '@/entities/timeline/index';
import { extractProjectName } from '@/lib/format';
import { getSessionReadSeq, isSessionPinned } from '../ui/preferences-sidebar.slice';
import type { AggregatedSessionEntry, ProjectSessionGroup } from './types';

// ==============================
// 导出纯选择器与测试复位工具
// ==============================

/**
 * 多设备会话 5 级优先级排序上下文（`design/0082 §3.2`）：
 * 1. 待审批 / 待用户决策
 * 2. 运行中（`TURN_STATUS_RUNNING`）
 * 3. 未读已完成（`latestSeq > readSeq`）
 * 4. 置顶（复合键或服务端 `pinned`）
 * 5. 最近更新时间（`updatedUnixMs || createdUnixMs`）降序
 */
export interface SessionPrioritySortContext {
  readonly pendingApprovalBySession?: Readonly<Record<string, number>>;
  readonly pendingDecisionBySession?: Readonly<Record<string, number>>;
  readonly pinnedSessionIds?: readonly string[];
  readonly sessionReadSeq?: Readonly<Record<string, number>>;
}

function parseEntrySeq(seq?: string | number | null): number {
  if (typeof seq === 'number') return Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 0;
  if (typeof seq === 'string' && seq.trim()) {
    const n = Number.parseInt(seq, 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  return 0;
}

function parseEntryTimestamp(session: SessionSummary__Output): number {
  return Number.parseInt(session.updatedUnixMs || session.createdUnixMs || '0', 10) || 0;
}

function computeSessionPriorityTier(
  entry: AggregatedSessionEntry,
  ctx: SessionPrioritySortContext,
): number {
  const { nodeId, session } = entry;
  const sid = session.sessionId;
  const pendingApproval = (ctx.pendingApprovalBySession?.[sid] ?? 0) > 0;
  const pendingDecision =
    (ctx.pendingDecisionBySession?.[sid] ?? 0) > 0 || Boolean(session.waitingForDecision);
  if (pendingApproval || pendingDecision) return 1;
  if (session.turnStatus === 'TURN_STATUS_RUNNING') return 2;

  const latestSeq = parseEntrySeq(session.latestSeq);
  const localReadSeq = ctx.sessionReadSeq
    ? getSessionReadSeq(ctx.sessionReadSeq, nodeId, sid)
    : 0;
  const effectiveReadSeq = Math.max(localReadSeq, parseEntrySeq(session.lastReadSeq));
  if (latestSeq > 0 && latestSeq > effectiveReadSeq) return 3;

  const pinned =
    Boolean(session.pinned) ||
    (ctx.pinnedSessionIds ? isSessionPinned(ctx.pinnedSessionIds, nodeId, sid) : false);
  if (pinned) return 4;

  return 5;
}

/**
 * 对跨设备聚合会话条目按 5 级优先级稳定排序（同优先级按 `updatedUnixMs || createdUnixMs` 降序）。
 */
export function sortAggregatedSessionsByPriority(
  entries: readonly AggregatedSessionEntry[],
  ctx: SessionPrioritySortContext = {},
): AggregatedSessionEntry[] {
  return [...entries].sort((a, b) => {
    const tierA = computeSessionPriorityTier(a, ctx);
    const tierB = computeSessionPriorityTier(b, ctx);
    if (tierA !== tierB) return tierA - tierB;
    return parseEntryTimestamp(b.session) - parseEntryTimestamp(a.session);
  });
}

/**
 * 将平铺的会话列表按 `workspaceRoot` 聚合为左侧边栏「项目 → 对话」树形分组（`design/0006 §3.1`）。
 *
 * @remarks
 * - `workspaceRoot` 为空串或仅含空白字符的会话统一归入 `'未绑定工作区'` 分组；
 * - 每个分组内部先按 `updatedUnixMs || createdUnixMs` 降序排列，各项目分组之间再按组内最新活跃时间降序排列；
 * - 汇总每组内的 `pendingApprovalCount` 供项目行徽标展示。
 *
 * @param sessions - 守护进程返回的原始会话摘要列表
 * @param pendingApprovalBySession - 各会话 ID 对应的待审批计数映射表
 * @returns 按项目最近活跃时间降序排列的分组列表
 */
export function groupSessionsByProject(
  sessions: readonly SessionSummary__Output[],
  pendingApprovalBySession: Readonly<Record<string, number>> = {},
): ProjectSessionGroup[] {
  const byRoot = new Map<string, SessionSummary__Output[]>();

  for (const session of sessions) {
    const key = (session.workspaceRoot || '').trim() || '__unassigned__';
    let list = byRoot.get(key);
    if (!list) {
      list = [];
      byRoot.set(key, list);
    }
    list.push(session);
  }

  const groups: ProjectSessionGroup[] = [];
  for (const [workspaceRoot, groupSessions] of byRoot.entries()) {
    const sorted = [...groupSessions].sort((a, b) => {
      const ta = Number.parseInt(a.updatedUnixMs || a.createdUnixMs || '0', 10) || 0;
      const tb = Number.parseInt(b.updatedUnixMs || b.createdUnixMs || '0', 10) || 0;
      return tb - ta;
    });

    let pendingApprovalCount = 0;
    let latestUpdatedUnixMs = 0;
    for (const s of sorted) {
      pendingApprovalCount += pendingApprovalBySession[s.sessionId] ?? 0;
      const ts = Number.parseInt(s.updatedUnixMs || s.createdUnixMs || '0', 10) || 0;
      if (ts > latestUpdatedUnixMs) latestUpdatedUnixMs = ts;
    }

    groups.push({
      workspaceRoot: workspaceRoot === '__unassigned__' ? '' : workspaceRoot,
      projectName:
        workspaceRoot === '__unassigned__'
          ? '未绑定工作区'
          : extractProjectName(workspaceRoot),
      sessions: sorted,
      sessionCount: sorted.length,
      pendingApprovalCount,
      latestUpdatedUnixMs,
    });
  }

  return groups.sort((a, b) => b.latestUpdatedUnixMs - a.latestUpdatedUnixMs);
}

/**
 * 销毁并清空当前会话流式帧批处理器实例及挂起定时器，供单元测试清理或 Store 重置时调用。
 */
export function resetSessionBatcherForTests(): void {
  if (sessionFrameBatcher) {
    sessionFrameBatcher.dispose();
    sessionFrameBatcher = null;
  }
}

// ==============================
// 已删除会话近期记录（防路由重入与延迟 RPC 误触 NOT_FOUND）
// ==============================

const MAX_RECENTLY_DELETED_IDS = 64;
const recentlyDeletedSessionIds = new Set<string>();

/**
 * 记录刚刚删除或服务端确认不存在的会话 ID（保留有限上限避免长期膨胀）。
 */
export function markSessionRecentlyDeleted(sessionId: string): void {
  const clean = sessionId.trim();
  if (!clean) return;
  if (recentlyDeletedSessionIds.has(clean)) {
    recentlyDeletedSessionIds.delete(clean);
  }
  recentlyDeletedSessionIds.add(clean);
  while (recentlyDeletedSessionIds.size > MAX_RECENTLY_DELETED_IDS) {
    const oldest = recentlyDeletedSessionIds.values().next().value;
    if (!oldest) break;
    recentlyDeletedSessionIds.delete(oldest);
  }
}

/**
 * 清除指定会话的已删除标记（用于正常载入快照或 ID 重新激活场景）。
 */
export function clearSessionRecentlyDeleted(sessionId: string): void {
  const clean = sessionId.trim();
  if (clean) {
    recentlyDeletedSessionIds.delete(clean);
  }
}

/**
 * 清空全部近期已删除会话记录（供 `reset()` 与单元测试清理）。
 */
export function clearAllRecentlyDeletedSessions(): void {
  recentlyDeletedSessionIds.clear();
}

/**
 * 判断指定会话 ID 是否属于近期已删除/已失效会话。
 */
export function isSessionRecentlyDeleted(sessionId: string | null | undefined): boolean {
  const clean = (sessionId ?? '').trim();
  return clean.length > 0 && recentlyDeletedSessionIds.has(clean);
}

/**
 * 判断异常是否属于服务端明确返回的会话不存在（`NOT_FOUND`）错误。
 */
export function isSessionNotFoundError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && 'grpcCode' in error && error.grpcCode === 5) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (!message) return false;
  return (
    /\[gRPC\s+NOT_FOUND\]/i.test(message) ||
    /\bNOT_FOUND\b/i.test(message) && /\bsession\b/i.test(message) ||
    /\bsession\b.*\bnot found\b/i.test(message)
  );
}

// ==============================
// 内部帧批处理队列管理
// ==============================

// 全局单例流式批处理器（20ms 窗口合流），避免高频渲染帧抖动。
let sessionFrameBatcher: RendererStreamBatcher | null = null;

/**
 * 获取或懒初始化 20ms 窗口的会话流式帧合流批处理器。
 *
 * @internal
 */
export function getOrCreateSessionBatcher(
  applyFn: (frames: readonly SessionServerFrame__Output[]) => void,
): RendererStreamBatcher {
  if (!sessionFrameBatcher) {
    sessionFrameBatcher = createRendererStreamBatcher({
      windowMs: 20,
      onFlush: (frames) => {
        applyFn(frames);
      },
    });
  }
  return sessionFrameBatcher;
}

/**
 * 立即冲刷当前挂起的流式帧队列（若尚未初始化则安全空操作）。
 *
 * @internal
 */
export function flushSessionBatcher(): void {
  sessionFrameBatcher?.flush();
}
