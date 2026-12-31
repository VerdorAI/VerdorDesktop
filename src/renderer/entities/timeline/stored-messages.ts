/**
 * `[Renderer]` 持久化消息转时间线回合共享转换器（`design/0093`、`incidents/0016`）。
 *
 * @remarks
 * 供 `snapshot.ts`（首屏快照水合与历史分页懒加载）与 `reducer-turns.ts`（`sessionRedone` 历史回合恢复）
 * 共享调用；采用 `incidents/0016` 单遍预配对算法，保证每对 `toolUse` + `toolResult` 仅执行一次
 * `classifyActivityStep` 并完整保留合并后的 `toolMeta`、`isError`、`diffStats` 与 `gitEvent`。
 */

import {
  mergeToolInvocationMeta,
  normalizeQuickShellContentBlock,
  normalizeToolInvocationMeta,
  type QuickShellContentBlock__Output,
  type StoredMessage__Output,
  type ToolInvocationMeta__Output,
} from '@shared/types/index';
import { classifyActivityStep } from './classifier';
import { parseTimestamp } from './reducer-helpers';
import { resolveEnrichedToolName } from './reducer-tools';
import { readRequestedModel } from './requested-model';
import { completedSubSessionId } from './subsession-notice';
import {
  toTimelineAttachments,
  type RepoContext,
  type TimelineItem,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from './types';

interface TurnSegmentAttribution {
  segmentId?: number;
  segmentProviderId?: string;
  segmentHarnessKind?: string;
}

function readMessageSegmentAttribution(msg: StoredMessage__Output): TurnSegmentAttribution | null {
  const raw = msg as unknown as Record<string, unknown>;
  const rawSegId = raw.segmentId ?? raw.segment_id;
  const parsedSegId =
    typeof rawSegId === 'number'
      ? rawSegId
      : typeof rawSegId === 'string' && rawSegId.trim()
        ? Number.parseInt(rawSegId, 10)
        : 0;
  const segmentId =
    Number.isFinite(parsedSegId) && parsedSegId > 0 ? Math.floor(parsedSegId) : undefined;

  const rawProviderId = raw.segmentProviderId ?? raw.segment_provider_id;
  const segmentProviderId =
    typeof rawProviderId === 'string' && rawProviderId.trim()
      ? rawProviderId.trim()
      : undefined;

  const rawHarnessKind = raw.segmentHarnessKind ?? raw.segment_harness_kind;
  const harnessStr = typeof rawHarnessKind === 'string' ? rawHarnessKind.trim() : '';
  const segmentHarnessKind =
    harnessStr && harnessStr !== 'HARNESS_KIND_UNSPECIFIED' ? harnessStr : undefined;

  if (!segmentId && !segmentProviderId && !segmentHarnessKind) return null;
  return {
    ...(segmentId !== undefined ? { segmentId } : {}),
    ...(segmentProviderId ? { segmentProviderId } : {}),
    ...(segmentHarnessKind ? { segmentHarnessKind } : {}),
  };
}

/** 将按时间序排列的持久化 `StoredMessage[]` 转换为时间线回合数组、扁平项列表、子会话完成映射与最终仓库上下文。 */
export function storedMessagesToTurns(
  messages: readonly StoredMessage__Output[],
  initialRepoContext: RepoContext | null,
): {
  turns: TimelineTurn[];
  flatItems: TimelineItem[];
  subSessionCompletions: Map<string, string>;
  repoContext: RepoContext | null;
} {
  const subSessionCompletions = new Map<string, string>();
  const requestedModels = new Map<string, TimelineTurn['requestedModel']>();
  const segmentAttributions = new Map<string, TurnSegmentAttribution>();
  const flatItems: TimelineItem[] = [];
  const toolIndex = new Map<string, number>();
  // BUG 0199: 预先索引同快照内可配对的 toolResult（含 toolMeta 与 isError），
  // 跳过 MESSAGE_ROLE_USER 且仅配对已先见 toolUse 的 toolCallId，
  // 既使每条正常 toolUse + toolResult 仅执行一次 classifyActivityStep，又防止乱序 toolResult 重复消费生成双卡。
  const prematchedToolResults = new Map<
    string,
    { toolName: string; output: string; isError: boolean; toolMeta: ToolInvocationMeta__Output | null }
  >();
  const seenToolUseIds = new Set<string>();
  for (const msg of messages) {
    if (msg.role === 'MESSAGE_ROLE_USER') continue;
    for (const block of msg.blocks ?? []) {
      if (block?.block === 'toolUse' && block.toolUse?.toolCallId) {
        seenToolUseIds.add(block.toolUse.toolCallId);
      } else if (
        block?.block === 'toolResult' &&
        block.toolResult?.toolCallId &&
        seenToolUseIds.has(block.toolResult.toolCallId)
      ) {
        const tcId = block.toolResult.toolCallId;
        const prevPrematched = prematchedToolResults.get(tcId);
        const resultMeta = normalizeToolInvocationMeta(block.toolResult.toolMeta) ?? null;
        prematchedToolResults.set(tcId, {
          toolName: resolveEnrichedToolName(
            prevPrematched?.toolName ?? '',
            block.toolResult.toolName || '',
          ),
          output: block.toolResult.output,
          isError: block.toolResult.isError,
          toolMeta: mergeToolInvocationMeta(prevPrematched?.toolMeta, resultMeta) ?? null,
        });
      }
    }
  }
  const consumedToolResultIds = new Set<string>();
  let repoContext = initialRepoContext;

  for (const msg of messages) {
    const ts = parseTimestamp(msg.createdUnixMs);
    const role = msg.role;
    const msgTurnId = msg.turnId || `snapshot-msg-${msg.messageId}`;
    const requestedModel = readRequestedModel(msg);
    if (requestedModel) requestedModels.set(msgTurnId, requestedModel);
    const segAttr = readMessageSegmentAttribution(msg);
    if (segAttr) {
      const prevAttr = segmentAttributions.get(msgTurnId);
      segmentAttributions.set(msgTurnId, {
        segmentId: prevAttr?.segmentId ?? segAttr.segmentId,
        segmentProviderId: prevAttr?.segmentProviderId ?? segAttr.segmentProviderId,
        segmentHarnessKind: prevAttr?.segmentHarnessKind ?? segAttr.segmentHarnessKind,
      });
    }

    // 用户消息可能同时包含文本块、多个附件块或纯快捷终端执行块（P0-15：无文本块时也必须水合）。
    if (role === 'MESSAGE_ROLE_USER') {
      const textParts: string[] = [];
      const attachmentBlocks = [];
      const quickShellBlocks: QuickShellContentBlock__Output[] = [];
      for (const block of msg.blocks ?? []) {
        if (!block) continue;
        if (block.block === 'text' && block.text) {
          textParts.push(block.text.text);
        } else if (block.block === 'attachment' && block.attachment) {
          attachmentBlocks.push(block.attachment);
        } else if (block.block === 'quickShell' && block.quickShell) {
          quickShellBlocks.push(normalizeQuickShellContentBlock(block.quickShell));
        }
      }
      const attachments = toTimelineAttachments(attachmentBlocks);
      if (textParts.length > 0 || attachments.length > 0) {
        flatItems.push({
          id: textParts.length > 0 ? `${msg.messageId}-text-0` : `${msg.messageId}-attachment-0`,
          kind: 'user',
          turnId: msgTurnId,
          text: textParts.join('\n'),
          ...(attachments.length > 0 ? { attachments } : {}),
          timestampUnixMs: ts,
        });
      }
      for (let qIdx = 0; qIdx < quickShellBlocks.length; qIdx += 1) {
        const qsBlock = quickShellBlocks[qIdx]!;
        const qsTurnId = msg.turnId || `qs-turn-${qsBlock.taskId || msg.messageId}`;
        flatItems.push({
          id: msg.messageId
            ? qIdx === 0
              ? `qs-${msg.messageId}`
              : `qs-${msg.messageId}-${qIdx}`
            : `qs-${qsBlock.taskId}`,
          kind: 'quick_shell',
          turnId: qsTurnId,
          messageId: msg.messageId || '',
          block: qsBlock,
          timestampUnixMs: ts,
        });
      }
      continue;
    }

    for (let idx = 0; idx < (msg.blocks ?? []).length; idx++) {
      const block = msg.blocks[idx];
      if (!block) continue;

      if (block.block === 'quickShell' && block.quickShell) {
        const qsBlock = normalizeQuickShellContentBlock(block.quickShell);
        const qsTurnId = msg.turnId || `qs-turn-${qsBlock.taskId || msg.messageId}`;
        flatItems.push({
          id: msg.messageId
            ? idx === 0
              ? `qs-${msg.messageId}`
              : `qs-${msg.messageId}-${idx}`
            : `qs-${qsBlock.taskId}`,
          kind: 'quick_shell',
          turnId: qsTurnId,
          messageId: msg.messageId || '',
          block: qsBlock,
          timestampUnixMs: ts,
        });
      } else if (block.block === 'text' && block.text) {
        const childId = role === 'MESSAGE_ROLE_SYSTEM' && completedSubSessionId(block.text.text);
        if (childId) {
          subSessionCompletions.set(childId, block.text.text);
          continue;
        }
        flatItems.push({
          id: `${msg.messageId}-text-${idx}`,
          kind: role === 'MESSAGE_ROLE_SYSTEM' ? 'system' : 'assistant',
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
        const useMeta = normalizeToolInvocationMeta(block.toolUse.toolMeta) ?? null;
        const matchedResult = prematchedToolResults.get(block.toolUse.toolCallId);
        const effectiveToolName = matchedResult
          ? resolveEnrichedToolName(block.toolUse.toolName, matchedResult.toolName)
          : block.toolUse.toolName;
        const mergedMeta = matchedResult
          ? (mergeToolInvocationMeta(useMeta, matchedResult.toolMeta) ?? null)
          : useMeta;
        const activity = classifyActivityStep(
          effectiveToolName,
          block.toolUse.inputJson,
          matchedResult ? matchedResult.output : '',
          repoContext,
          matchedResult?.isError ? { isError: true } : undefined,
        );
        if (matchedResult) {
          consumedToolResultIds.add(block.toolUse.toolCallId);
        }
        const toolItem: ToolCallTimelineItem = {
          id: `tool-${block.toolUse.toolCallId}`,
          kind: 'tool_call',
          turnId: msgTurnId,
          toolCallId: block.toolUse.toolCallId,
          toolName: effectiveToolName,
          inputJson: block.toolUse.inputJson,
          output: matchedResult ? matchedResult.output : '',
          isError: matchedResult ? matchedResult.isError : false,
          status: matchedResult ? 'completed' : 'running',
          timestampUnixMs: ts,
          activity,
          ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
          ...(activity.git ? { gitEvent: activity.git } : {}),
          ...(mergedMeta ? { toolMeta: mergedMeta } : {}),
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
        if (consumedToolResultIds.has(block.toolResult.toolCallId)) {
          continue;
        }
        const resultMeta = normalizeToolInvocationMeta(block.toolResult.toolMeta) ?? null;
        const existingIdx = toolIndex.get(block.toolResult.toolCallId);
        if (existingIdx !== undefined) {
          const prev = flatItems[existingIdx] as ToolCallTimelineItem;
          const nextToolName = resolveEnrichedToolName(
            prev.toolName,
            block.toolResult.toolName || '',
          );
          const mergedMeta = mergeToolInvocationMeta(prev.toolMeta, resultMeta) ?? null;
          const activity = classifyActivityStep(
            nextToolName,
            prev.inputJson,
            block.toolResult.output,
            repoContext,
            block.toolResult.isError ? { isError: true } : undefined,
          );
          flatItems[existingIdx] = {
            ...prev,
            toolName: nextToolName,
            output: block.toolResult.output,
            isError: block.toolResult.isError,
            status: 'completed',
            activity,
            ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
            ...(activity.git ? { gitEvent: activity.git } : {}),
            ...(mergedMeta ? { toolMeta: mergedMeta } : {}),
          };
        } else {
          const activity = classifyActivityStep(
            block.toolResult.toolName,
            '',
            block.toolResult.output,
            repoContext,
            block.toolResult.isError ? { isError: true } : undefined,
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
            ...(resultMeta ? { toolMeta: resultMeta } : {}),
          });
        }
      }
    }
  }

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

  const turns: TimelineTurn[] = turnOrder.map((tId) => {
    const tItems = turnItemsMap.get(tId) ?? [];
    const startedUnixMs = tItems[0]?.timestampUnixMs ?? Date.now();
    const lastTs = tItems[tItems.length - 1]?.timestampUnixMs ?? startedUnixMs;
    const segAttr = segmentAttributions.get(tId);
    return {
      turnId: tId,
      requestedModel: requestedModels.get(tId),
      ...(segAttr?.segmentId !== undefined ? { segmentId: segAttr.segmentId } : {}),
      ...(segAttr?.segmentProviderId ? { segmentProviderId: segAttr.segmentProviderId } : {}),
      ...(segAttr?.segmentHarnessKind ? { segmentHarnessKind: segAttr.segmentHarnessKind } : {}),
      status: 'completed',
      items: tItems,
      startedUnixMs,
      settledUnixMs: lastTs,
    };
  });

  return { turns, flatItems, repoContext, subSessionCompletions };
}
