/**
 * `[Renderer]` 面向 `ui.sdui@v1` 的只读脱敏宿主活动上下文（`$host`）实时派生模块。
 *
 * @remarks
 * 承接 `design/0091` §工作方式.3.1 与 `spec/0005`：
 * - 严格仅暴露当前归属 `nodeId` 已水合的聚合脱敏活动摘要（`$host.activityState`、
 *   `$host.pendingApprovalCount`、`$host.runningSessionCount`、`$host.reducedMotion`），
 *   绝不泄露对话标题、提示词正文、文件路径或凭据；
 * - 按 `waiting > failed > review > running > idle` 五级优先级从既有 `useSessionStore` 与
 *   `useUiStore` 零额外轮询 RPC 实时归约。
 */

import * as React from 'react';
import type { SessionSummary__Output } from '@shared/types/index';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { getSessionReadSeq, useUiStore } from '@/stores/ui.store';

// ==============================
// 导出 `$host` 只读脱敏活动摘要类型与纯归约器
// ==============================

/** 工作台只读脱敏聚合活动态（按优先级：`waiting > failed > review > running > idle`）。 */
export type SduiHostActivityState = 'waiting' | 'failed' | 'review' | 'running' | 'idle';

/** 注入至 SDUI 表达式与原语的只读 `$host` 上下文快照。 */
export interface SduiHostActivitySnapshot {
  /** 当前归属设备节点聚合活动态。 */
  readonly activityState: SduiHostActivityState;
  /** 当前归属设备节点累计待审批 / 待用户决策项数量。 */
  readonly pendingApprovalCount: number;
  /** 当前归属设备节点正在运行中的会话数量。 */
  readonly runningSessionCount: number;
  /** 当前宿主界面是否处于减弱/关闭动效模式。 */
  readonly reducedMotion: boolean;
}

/** {@link deriveHostActivitySnapshot} 的纯函数输入集合。 */
export interface DeriveHostActivityInput {
  /** 目标归属节点 ID（空串时兼容单节点模式）。 */
  readonly nodeId?: string;
  /** 目标归属节点下已水合的会话摘要列表。 */
  readonly sessions: readonly SessionSummary__Output[];
  /** 按会话 ID 记录的待审批计数表。 */
  readonly pendingApprovalBySession?: Readonly<Record<string, number>>;
  /** 按会话 ID 记录的待决策计数表。 */
  readonly pendingDecisionBySession?: Readonly<Record<string, number>>;
  /** 本地已读序列号表。 */
  readonly sessionReadSeq?: Readonly<Record<string, number>>;
  /** 当前是否处于减弱或关闭动效模式。 */
  readonly reducedMotion: boolean;
}

// ==============================
// 私有序列号与状态解析辅助
// ==============================

function parseSeqNumber(seq?: string | number | null): number {
  if (typeof seq === 'number') return Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 0;
  if (typeof seq === 'string' && seq.trim()) {
    const parsed = Number.parseInt(seq, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

function isSessionArchived(session: SessionSummary__Output): boolean {
  const archivedMs = Number.parseInt(String(session.archivedUnixMs ?? '0'), 10);
  return Number.isFinite(archivedMs) && archivedMs > 0;
}

// ==============================
// 导出纯函数与 React 响应式 Hook
// ==============================

/**
 * 纯函数：按 `waiting > failed > review > running > idle` 归约单节点脱敏活动上下文。
 *
 * @param input - 归属节点已水合会话与已读状态输入
 * @returns 不可变只读 `$host` 快照对象
 */
export function deriveHostActivitySnapshot(
  input: DeriveHostActivityInput,
): SduiHostActivitySnapshot {
  let pendingApprovalCount = 0;
  let runningSessionCount = 0;
  let hasFailed = false;
  let hasUnreadReview = false;

  const nodeId = (input.nodeId ?? '').trim();

  for (const session of input.sessions) {
    if (!session || isSessionArchived(session)) continue;
    const sid = session.sessionId;
    const approvals = Math.max(0, input.pendingApprovalBySession?.[sid] ?? 0);
    const decisions = Math.max(0, input.pendingDecisionBySession?.[sid] ?? 0);
    const waitingSelf = session.waitingForDecision ? 1 : 0;
    pendingApprovalCount += Math.max(approvals + decisions, waitingSelf);

    const turnStatus = String(session.turnStatus ?? '').toUpperCase();
    if (turnStatus === 'TURN_STATUS_RUNNING') {
      runningSessionCount += 1;
    } else if (turnStatus === 'TURN_STATUS_FAILED' || turnStatus === 'TURN_STATUS_ERROR') {
      hasFailed = true;
    }

    const latestSeq = parseSeqNumber(session.latestSeq);
    const localReadSeq = input.sessionReadSeq
      ? getSessionReadSeq(input.sessionReadSeq, nodeId, sid)
      : 0;
    const serverReadSeq = parseSeqNumber(session.lastReadSeq);
    const effectiveReadSeq = Math.max(localReadSeq, serverReadSeq);
    if (latestSeq > 0 && latestSeq > effectiveReadSeq && turnStatus !== 'TURN_STATUS_RUNNING') {
      hasUnreadReview = true;
    }
  }

  let activityState: SduiHostActivityState = 'idle';
  if (pendingApprovalCount > 0) {
    activityState = 'waiting';
  } else if (hasFailed) {
    activityState = 'failed';
  } else if (hasUnreadReview) {
    activityState = 'review';
  } else if (runningSessionCount > 0) {
    activityState = 'running';
  }

  return Object.freeze({
    activityState,
    pendingApprovalCount,
    runningSessionCount,
    reducedMotion: Boolean(input.reducedMotion),
  });
}

/**
 * 将宿主权威 `$host` 快照只读合入 SDUI 视图状态字典（绝不修改原状态且禁止插件伪造覆盖 `$host`）。
 *
 * @param state - 插件视图局部状态字典
 * @param hostSnapshot - 宿主派生的脱敏活动快照
 * @returns 供 `safeExpr` 与节点渲染器只读求值的合成状态对象
 */
export function mergeSduiHostState(
  state: Record<string, unknown>,
  hostSnapshot: SduiHostActivitySnapshot,
): Record<string, unknown> {
  return {
    ...state,
    $host: hostSnapshot,
  };
}

/**
 * `[Renderer]` 订阅指定连接节点（默认当前聚焦节点）的实时只读 `$host` 脱敏活动摘要。
 *
 * @param nodeId - 可选目标归属设备节点 ID
 * @param override - 可选外部注入覆写（供独立窗口壳或单元测试直传，避免反向拉取主工作台 Store）
 * @returns 实时 `$host` 脱敏快照
 */
export function useSduiHostActivity(
  nodeId?: string,
  override?: Partial<SduiHostActivitySnapshot>,
): SduiHostActivitySnapshot {
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId ?? '');
  const resolvedNodeId = (nodeId ?? '').trim() || focusedNodeId;

  const sessions = useSessionStore((s) => {
    if (resolvedNodeId && s.sessionsByNode[resolvedNodeId]) {
      return s.sessionsByNode[resolvedNodeId];
    }
    return s.sessions;
  });
  const pendingApprovalBySession = useSessionStore((s) => s.pendingApprovalBySession);
  const pendingDecisionBySession = useSessionStore((s) => s.pendingDecisionBySession);
  const sessionReadSeq = useUiStore((s) => s.sessionReadSeq);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);

  const reducedMotion = resolvedMotionMode !== 'full';

  return React.useMemo(() => {
    const derived = deriveHostActivitySnapshot({
      nodeId: resolvedNodeId,
      sessions,
      pendingApprovalBySession,
      pendingDecisionBySession,
      sessionReadSeq,
      reducedMotion,
    });
    if (!override) return derived;
    return Object.freeze({
      activityState: override.activityState ?? derived.activityState,
      pendingApprovalCount: override.pendingApprovalCount ?? derived.pendingApprovalCount,
      runningSessionCount: override.runningSessionCount ?? derived.runningSessionCount,
      reducedMotion: override.reducedMotion ?? derived.reducedMotion,
    });
  }, [
    override,
    pendingApprovalBySession,
    pendingDecisionBySession,
    reducedMotion,
    resolvedNodeId,
    sessionReadSeq,
    sessions,
  ]);
}
