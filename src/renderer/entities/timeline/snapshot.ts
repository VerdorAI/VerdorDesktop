/**
 * `[Renderer]` 会话全量快照水合器（Snapshot Hydrator）模块。
 *
 * @remarks
 * 将守护进程 `GetSessionSnapshot` 返回的持久化消息块、挂起审批列表与近期增量帧
 * 还原为结构化的 {@link SessionViewState}，物理隔离已提交历史回合 `committedTurns` 与
 * 当前活跃回合 `activeTurn`。
 */

import {
  normalizePendingApproval,
  type GetSessionSnapshotResponse__Output,
} from '@shared/types/index';
import { classifyActivityStep } from './classifier';
import { applySessionFrame, compareSeq, flattenTurns, parseTimestamp } from './reducer';
import type {
  RepoContext,
  SessionViewState,
  TimelineItem,
  TimelineTurn,
  ToolCallTimelineItem,
} from './types';

// ==============================
// 兼容重导出序号比较与回合扁平化工具
// ==============================

export { compareSeq, flattenTurns };

// ==============================
// 私有初始仓库上下文提取辅助
// ==============================

function extractInitialRepoContext(
  snapshot: GetSessionSnapshotResponse__Output,
): RepoContext | null {
  const rawRoot = snapshot.session?.effectiveCwd || snapshot.session?.workspaceRoot || '';
  if (!rawRoot) return null;
  const normalized = rawRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const segments = normalized.split('/').filter(Boolean);
  const repo = segments[segments.length - 1] || normalized;
  return {
    repo,
    ...(snapshot.session?.worktreeBranch ? { branch: snapshot.session.worktreeBranch } : {}),
    ...(snapshot.session?.worktreePath ? { worktreePath: snapshot.session.worktreePath } : {}),
  };
}

// ==============================
// 公开会话快照水合函数
// ==============================

/**
 * 从 `GetSessionSnapshotResponse` 响应中水合构建结构化的 {@link SessionViewState}。
 *
 * @remarks
 * 水合策略与边界契约：
 * - **物理回合隔离**：按 `turnId` 顺序归组全部持久化消息块；仅当 `session.turnStatus` 为
 *   `'TURN_STATUS_RUNNING'` 且匹配 `session.activeTurnId` 时将该轮置入 `activeTurn`，
 *   其余轮次全部冻结为不可变 `committedTurns`；
 * - **工具配对与活动分类**：将 `toolUse` 与后续匹配的 `toolResult` 配对合并为单个
 *   {@link ToolCallTimelineItem}，沿时间轴追踪仓库切换上下文（`git_switch_repo`）；
 * - **无持久化消息回放**：当 `snapshot.messages` 解析条目为空但存在 `snapshot.recentEvents` 时，
 *   先按 `BigInt` 序号升序排序后启用 `allowReplay = true` 逐帧重放至视图状态中。
 *
 * @param snapshot - 守护进程返回的会话全量快照响应对象
 * @returns 初始化完成的不可变 {@link SessionViewState}
 *
 * @example
 * ```ts
 * const viewState = hydrateSessionSnapshot(snapshotResponse);
 * ```
 */
export function hydrateSessionSnapshot(
  snapshot: GetSessionSnapshotResponse__Output,
): SessionViewState {
  const flatItems: TimelineItem[] = [];
  const toolIndex = new Map<string, number>();
  let repoContext = extractInitialRepoContext(snapshot);

  for (const msg of snapshot.messages ?? []) {
    const ts = parseTimestamp(msg.createdUnixMs);
    const role = msg.role;
    const msgTurnId = msg.turnId || `snapshot-msg-${msg.messageId}`;

    for (let idx = 0; idx < (msg.blocks ?? []).length; idx++) {
      const block = msg.blocks[idx];
      if (!block) continue;

      if (block.block === 'text' && block.text) {
        flatItems.push({
          id: `${msg.messageId}-text-${idx}`,
          kind:
            role === 'MESSAGE_ROLE_USER'
              ? 'user'
              : role === 'MESSAGE_ROLE_SYSTEM'
                ? 'system'
                : 'assistant',
          turnId: msgTurnId,
          text: block.text.text,
          timestampUnixMs: ts,
        });
      } else if (block.block === 'thinking' && block.thinking) {
        flatItems.push({
          id: `${msg.messageId}-thinking-${idx}`,
          kind: 'thinking',
          turnId: msgTurnId,
          text: block.thinking.thinking,
          timestampUnixMs: ts,
        });
      } else if (block.block === 'toolUse' && block.toolUse) {
        const activity = classifyActivityStep(
          block.toolUse.toolName,
          block.toolUse.inputJson,
          '',
          repoContext,
        );
        const toolItem: ToolCallTimelineItem = {
          id: `tool-${block.toolUse.toolCallId}`,
          kind: 'tool_call',
          turnId: msgTurnId,
          toolCallId: block.toolUse.toolCallId,
          toolName: block.toolUse.toolName,
          inputJson: block.toolUse.inputJson,
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: ts,
          activity,
          ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
          ...(activity.git ? { gitEvent: activity.git } : {}),
        };
        if (activity.git?.kind === 'git_switch_repo') {
          repoContext = {
            repo: activity.git.switchRepo.toRepo,
            branch: activity.git.switchRepo.toBranch,
            worktreePath: activity.git.switchRepo.worktreePath,
          };
        }
        toolIndex.set(block.toolUse.toolCallId, flatItems.length);
        flatItems.push(toolItem);
      } else if (block.block === 'toolResult' && block.toolResult) {
        const existingIdx = toolIndex.get(block.toolResult.toolCallId);
        if (existingIdx !== undefined) {
          const prev = flatItems[existingIdx] as ToolCallTimelineItem;
          const activity = classifyActivityStep(
            prev.toolName,
            prev.inputJson,
            block.toolResult.output,
            repoContext,
          );
          flatItems[existingIdx] = {
            ...prev,
            output: block.toolResult.output,
            isError: block.toolResult.isError,
            status: 'completed',
            activity,
            ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
            ...(activity.git ? { gitEvent: activity.git } : {}),
          };
        } else {
          const activity = classifyActivityStep(
            block.toolResult.toolName,
            '',
            block.toolResult.output,
            repoContext,
          );
          flatItems.push({
            id: `tool-res-${block.toolResult.toolCallId}-${idx}`,
            kind: 'tool_call',
            turnId: msgTurnId,
            toolCallId: block.toolResult.toolCallId,
            toolName: block.toolResult.toolName,
            inputJson: '',
            output: block.toolResult.output,
            isError: block.toolResult.isError,
            status: 'completed',
            timestampUnixMs: ts,
            activity,
            ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
            ...(activity.git ? { gitEvent: activity.git } : {}),
          });
        }
      }
    }
  }

  // 按时间出现顺序将扁平条目分组为不可变回合
  const turnOrder: string[] = [];
  const turnItemsMap = new Map<string, TimelineItem[]>();
  for (const item of flatItems) {
    const key = item.turnId || '__snapshot__';
    let list = turnItemsMap.get(key);
    if (!list) {
      list = [];
      turnItemsMap.set(key, list);
      turnOrder.push(key);
    }
    list.push(item);
  }

  const sessionActiveTurnId = snapshot.session?.activeTurnId ?? '';
  const turnStatus = snapshot.session?.turnStatus ?? 'TURN_STATUS_UNSPECIFIED';
  const isLiveRunning = turnStatus === 'TURN_STATUS_RUNNING' && Boolean(sessionActiveTurnId);

  const committedTurns: TimelineTurn[] = [];
  let activeTurn: TimelineTurn | null = null;

  for (const tId of turnOrder) {
    const tItems = turnItemsMap.get(tId) ?? [];
    const startedUnixMs = tItems[0]?.timestampUnixMs ?? Date.now();
    const lastTs = tItems[tItems.length - 1]?.timestampUnixMs ?? startedUnixMs;

    if (isLiveRunning && tId === sessionActiveTurnId) {
      activeTurn = {
        turnId: tId,
        status: 'running',
        items: tItems,
        startedUnixMs,
      };
    } else {
      committedTurns.push({
        turnId: tId,
        status: 'completed',
        items: tItems,
        startedUnixMs,
        settledUnixMs: lastTs,
      });
    }
  }

  let state: SessionViewState = {
    session: snapshot.session ?? null,
    latestSeq: snapshot.latestSeq || snapshot.session?.latestSeq || '0',
    committedTurns,
    activeTurn,
    items: flattenTurns(committedTurns, activeTurn),
    pendingApprovals: (snapshot.pendingApprovals ?? []).map((item) =>
      normalizePendingApproval(item),
    ),
    activeTurnId: sessionActiveTurnId,
    turnStatus,
    capabilities: snapshot.session?.harnessCapabilities ?? null,
    lastError: null,
    sessionUsage: null,
    currentRepoContext: repoContext,
    configOptions: snapshot.session?.configOptions ?? [],
    lastFrameReceivedUnixMs: isLiveRunning ? Date.now() : undefined,
  };

  // 若尚无持久化消息但存在 recentEvents，按 BigInt seq 升序排序后重放还原实时进度
  if (flatItems.length === 0 && snapshot.recentEvents && snapshot.recentEvents.length > 0) {
    const sortedEvents = [...snapshot.recentEvents].sort((a, b) =>
      compareSeq(a.seq || '0', b.seq || '0'),
    );
    for (const frame of sortedEvents) {
      state = applySessionFrame(state, frame, true);
    }
    if (state.activeTurn?.status === 'running' && state.lastFrameReceivedUnixMs === undefined) {
      state = {
        ...state,
        lastFrameReceivedUnixMs: Date.now(),
      };
    }
  }

  return state;
}
