/**
 * `[Renderer]` 会话时间线工具调用（ToolCall）生命周期帧归约辅助模块。
 *
 * @remarks
 * 本模块作为时间线归约器的内部拆分单元（`@internal`），专门处理 `toolCallStarted`、
 * `toolCallDelta` 与 `toolCallCompleted` 三类事件帧的匹配创建、流式出力累加、
 * 活动步骤重新分类与仓库上下文迁移。
 */

import type {
  SessionServerFrame__Output,
  ToolEditProgressCallback__Output,
} from '@shared/types/index';
import { classifyActivityStep } from './classifier';
import { safeParseJson } from './diff-parser';
import {
  deriveNextRepoContext,
  ensureActiveTurn,
  isAllowedApprovalDecision,
  withUpdatedActiveTurn,
} from './reducer-helpers';
import { applySubagentToolCall, linkSubagentToParentTool } from './reducer-subagents';
import type { SessionViewState, ToolCallTimelineItem } from './types';

// ==============================
// 内部工具调用生命周期归约辅助（@internal）
// ==============================

const TOOL_PATH_ONLY_KEYS = new Set([
  'path',
  'file_path',
  'filepath',
  'target_file',
  'targetfile',
  'absolute_path',
  'absolutepath',
  'target_path',
  'targetpath',
  'file',
  'filename',
  'uri',
]);

function isStubToolInputJson(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '{}' || trimmed === 'null') {
    return true;
  }
  const obj = safeParseJson(trimmed);
  if (!obj) return true;
  const keys = Object.keys(obj);
  if (keys.length === 0) return true;
  return keys.every((k) => TOOL_PATH_ONLY_KEYS.has(k.trim().toLowerCase()));
}

/**
 * 合并先后到达的工具入参 JSON：严禁空对象或仅含路径的占位（如 `{"path":"..."}`）
 * 反向覆写已落位的完整编辑载荷（`BUG 0130`）。
 */
function mergeToolInputJson(previous: string, incoming: string): string {
  const incTrim = incoming.trim();
  if (!incTrim || incTrim === '{}' || incTrim === 'null') {
    return previous || incoming;
  }
  const prevTrim = previous.trim();
  if (!prevTrim || prevTrim === '{}' || prevTrim === 'null') {
    return incoming;
  }
  if (!isStubToolInputJson(prevTrim) && isStubToolInputJson(incTrim)) {
    return previous;
  }
  return incoming;
}

/**
 * 处理 `toolCallStarted` 事件帧：在活跃回合创建或覆写对应 `toolCallId` 的运行中工具条目。
 *
 * @internal
 */
export function applyToolCallStarted(
  prev: SessionViewState,
  frame: SessionServerFrame__Output,
  nextLatestSeq: string,
  ts: number,
  turnId: string,
): SessionViewState {
  const ev = frame.toolCallStarted;
  if (!ev) return { ...prev, latestSeq: nextLatestSeq };
  if (ev.subagentId) {
    return applySubagentToolCall(
      prev,
      'started',
      {
        subagentId: ev.subagentId,
        toolCallId: ev.toolCallId,
        toolName: ev.toolName,
        inputJson: ev.inputJson,
        linkedSubagentId: ev.linkedSubagentId,
        parentToolCallId: ev.parentToolCallId,
        recognitionTier: ev.recognitionTier,
      },
      nextLatestSeq,
      ts,
    );
  }
  const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
  const nextItems = [...activeTurn.items];
  const existingIdx = nextItems.findIndex(
    (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
  );
  const existing = existingIdx >= 0 ? (nextItems[existingIdx] as ToolCallTimelineItem) : null;
  const effectiveToolName = ev.toolName || existing?.toolName || '';
  const incomingInput = ev.inputJson || '';
  const effectiveInputJson = mergeToolInputJson(existing?.inputJson || '', incomingInput);
  const effectiveOutput = existing?.output ?? '';
  const linkedSubagentId = ev.linkedSubagentId || existing?.linkedSubagentId || '';
  const parentToolCallId = ev.parentToolCallId || existing?.parentToolCallId || '';
  const recognitionTier = ev.recognitionTier || existing?.recognitionTier || '';
  const activity = classifyActivityStep(
    effectiveToolName,
    effectiveInputJson,
    effectiveOutput,
    prev.currentRepoContext,
    {
      previousFilePath: existing?.activity.filePath,
      ...(linkedSubagentId ? { linkedSubagentId } : {}),
      ...(recognitionTier ? { recognitionTier } : {}),
    },
  );
  const nextTool: ToolCallTimelineItem = {
    id: `tool-${ev.toolCallId}`,
    kind: 'tool_call',
    turnId: activeTurn.turnId,
    toolCallId: ev.toolCallId,
    toolName: effectiveToolName,
    inputJson: effectiveInputJson,
    output: effectiveOutput,
    isError: existing?.isError ?? false,
    status: existing?.status ?? 'running',
    ...(existing?.durationMs !== undefined ? { durationMs: existing.durationMs } : {}),
    timestampUnixMs: existing?.timestampUnixMs ?? ts,
    activity,
    ...(existing?.approvalGranted ? { approvalGranted: true } : {}),
    ...(existing?.approvalId ? { approvalId: existing.approvalId } : {}),
    ...(activity.diffStats
      ? { diffStats: activity.diffStats }
      : existing?.diffStats
        ? { diffStats: existing.diffStats }
        : {}),
    ...(existing?.liveEditProgress ? { liveEditProgress: existing.liveEditProgress } : {}),
    ...(activity.git ? { gitEvent: activity.git } : {}),
    ...(linkedSubagentId ? { linkedSubagentId } : {}),
    ...(parentToolCallId ? { parentToolCallId } : {}),
    ...(recognitionTier ? { recognitionTier } : {}),
  };
  if (existingIdx >= 0) {
    nextItems[existingIdx] = nextTool;
  } else {
    // 兼容极罕见乱序：若允许审批先于 toolCallStarted 到达且同 ID 唯一，则原地吸收横幅。
    const cleanTcId = ev.toolCallId.trim();
    const bannerIdx = cleanTcId
      ? nextItems.findIndex(
          (item) =>
            item.kind === 'approval_resolved' &&
            item.toolCallId.trim() === cleanTcId &&
            isAllowedApprovalDecision(item.decision),
        )
      : -1;
    if (bannerIdx >= 0) {
      const priorBanner = nextItems[bannerIdx];
      nextItems.splice(bannerIdx, 1);
      nextItems.push({
        ...nextTool,
        approvalGranted: true,
        ...(priorBanner?.kind === 'approval_resolved' ? { approvalId: priorBanner.approvalId } : {}),
      });
    } else {
      nextItems.push(nextTool);
    }
  }
  const nextExternalSubagents =
    linkedSubagentId && !linkedSubagentId.startsWith('meta:') && ev.toolCallId
      ? linkSubagentToParentTool(prev.externalSubagents, linkedSubagentId, ev.toolCallId, ts)
      : prev.externalSubagents;
  return withUpdatedActiveTurn(
    prev,
    committedTurns,
    { ...activeTurn, items: nextItems },
    {
      latestSeq: nextLatestSeq,
      currentRepoContext: deriveNextRepoContext(prev.currentRepoContext, nextTool),
      ...(nextExternalSubagents !== prev.externalSubagents
        ? { externalSubagents: nextExternalSubagents }
        : {}),
    },
  );
}

/**
 * 处理 `toolCallDelta` 事件帧：向已有工具条目的 `output` 追加增量输出并重算实时 `diffStats`。
 *
 * @internal
 */
export function applyToolCallDelta(
  prev: SessionViewState,
  frame: SessionServerFrame__Output,
  nextLatestSeq: string,
  ts: number,
  turnId: string,
): SessionViewState {
  const ev = frame.toolCallDelta;
  if (!ev) return { ...prev, latestSeq: nextLatestSeq };
  if (ev.subagentId) {
    return applySubagentToolCall(
      prev,
      'delta',
      {
        subagentId: ev.subagentId,
        toolCallId: ev.toolCallId,
        toolName: ev.toolName,
        outputDelta: ev.outputDelta,
        isError: ev.isStderr,
      },
      nextLatestSeq,
      ts,
    );
  }
  const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
  const nextItems = [...activeTurn.items];
  const existingIdx = nextItems.findIndex(
    (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
  );
  let updatedTool: ToolCallTimelineItem;
  if (existingIdx >= 0) {
    const cur = nextItems[existingIdx] as ToolCallTimelineItem;
    const nextOutput = cur.output + ev.outputDelta;
    const activity = classifyActivityStep(
      cur.toolName,
      cur.inputJson,
      nextOutput,
      prev.currentRepoContext,
      {
        previousFilePath: cur.activity.filePath,
        ...(cur.linkedSubagentId ? { linkedSubagentId: cur.linkedSubagentId } : {}),
        ...(cur.recognitionTier ? { recognitionTier: cur.recognitionTier } : {}),
      },
    );
    updatedTool = {
      ...cur,
      output: nextOutput,
      activity,
      ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
      ...(activity.git ? { gitEvent: activity.git } : {}),
    };
    nextItems[existingIdx] = updatedTool;
  } else {
    const activity = classifyActivityStep(
      ev.toolName,
      '',
      ev.outputDelta,
      prev.currentRepoContext,
    );
    updatedTool = {
      id: `tool-${ev.toolCallId}`,
      kind: 'tool_call',
      turnId: activeTurn.turnId,
      toolCallId: ev.toolCallId,
      toolName: ev.toolName,
      inputJson: '',
      output: ev.outputDelta,
      isError: ev.isStderr,
      status: 'running',
      timestampUnixMs: ts,
      activity,
      ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
      ...(activity.git ? { gitEvent: activity.git } : {}),
    };
    nextItems.push(updatedTool);
  }
  const nextExternalSubagents =
    updatedTool.linkedSubagentId &&
    !updatedTool.linkedSubagentId.startsWith('meta:') &&
    ev.toolCallId
      ? linkSubagentToParentTool(
          prev.externalSubagents,
          updatedTool.linkedSubagentId,
          ev.toolCallId,
          ts,
        )
      : prev.externalSubagents;
  const isSubagentTool =
    updatedTool.activity.verb === 'subagent' ||
    updatedTool.activity.verb === 'subsession' ||
    Boolean(updatedTool.linkedSubagentId);
  const isInPlaceToolDelta =
    existingIdx >= 0 && !isSubagentTool && nextExternalSubagents === prev.externalSubagents;
  return withUpdatedActiveTurn(
    prev,
    committedTurns,
    { ...activeTurn, items: nextItems },
    {
      latestSeq: nextLatestSeq,
      currentRepoContext: deriveNextRepoContext(prev.currentRepoContext, updatedTool),
      ...(nextExternalSubagents !== prev.externalSubagents
        ? { externalSubagents: nextExternalSubagents }
        : {}),
    },
    isInPlaceToolDelta ? { preserveItems: true } : undefined,
  );
}

/**
 * 处理 `toolCallCompleted` 事件帧：收敛工具条目为完成态，写入最终输出、错误标记与执行耗时。
 *
 * @internal
 */
export function applyToolCallCompleted(
  prev: SessionViewState,
  frame: SessionServerFrame__Output,
  nextLatestSeq: string,
  ts: number,
  turnId: string,
): SessionViewState {
  const ev = frame.toolCallCompleted;
  if (!ev) return { ...prev, latestSeq: nextLatestSeq };
  if (ev.subagentId) {
    return applySubagentToolCall(
      prev,
      'completed',
      {
        subagentId: ev.subagentId,
        toolCallId: ev.toolCallId,
        toolName: ev.toolName,
        output: ev.output,
        isError: ev.isError,
        durationMs: ev.durationMs,
      },
      nextLatestSeq,
      ts,
    );
  }
  const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
  const nextItems = [...activeTurn.items];
  const existingIdx = nextItems.findIndex(
    (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
  );
  const durationMs = Number.parseInt(ev.durationMs || '0', 10) || undefined;
  let updatedTool: ToolCallTimelineItem;
  if (existingIdx >= 0) {
    const cur = nextItems[existingIdx] as ToolCallTimelineItem;
    const nextOutput = ev.output || cur.output;
    const linkedSubagentId = ev.linkedSubagentId || cur.linkedSubagentId || '';
    const activity = classifyActivityStep(
      cur.toolName,
      cur.inputJson,
      nextOutput,
      prev.currentRepoContext,
      {
        previousFilePath: cur.activity.filePath,
        ...(linkedSubagentId ? { linkedSubagentId } : {}),
        ...(cur.recognitionTier ? { recognitionTier: cur.recognitionTier } : {}),
      },
    );
    const { liveEditProgress: _clearedLiveProgress, ...curWithoutLive } = cur;
    updatedTool = {
      ...curWithoutLive,
      output: nextOutput,
      isError: ev.isError,
      status: 'completed',
      durationMs,
      activity,
      ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
      ...(activity.git ? { gitEvent: activity.git } : {}),
      ...(linkedSubagentId ? { linkedSubagentId } : {}),
    };
    nextItems[existingIdx] = updatedTool;
  } else {
    const linkedSubagentId = ev.linkedSubagentId || '';
    const activity = classifyActivityStep(
      ev.toolName,
      '',
      ev.output,
      prev.currentRepoContext,
      linkedSubagentId ? { linkedSubagentId } : undefined,
    );
    updatedTool = {
      id: `tool-${ev.toolCallId}`,
      kind: 'tool_call',
      turnId: activeTurn.turnId,
      toolCallId: ev.toolCallId,
      toolName: ev.toolName,
      inputJson: '',
      output: ev.output,
      isError: ev.isError,
      status: 'completed',
      durationMs,
      timestampUnixMs: ts,
      activity,
      ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
      ...(activity.git ? { gitEvent: activity.git } : {}),
      ...(linkedSubagentId ? { linkedSubagentId } : {}),
    };
    nextItems.push(updatedTool);
  }
  const nextExternalSubagents =
    updatedTool.linkedSubagentId &&
    !updatedTool.linkedSubagentId.startsWith('meta:') &&
    ev.toolCallId
      ? linkSubagentToParentTool(
          prev.externalSubagents,
          updatedTool.linkedSubagentId,
          ev.toolCallId,
          ts,
        )
      : prev.externalSubagents;
  return withUpdatedActiveTurn(
    prev,
    committedTurns,
    { ...activeTurn, items: nextItems },
    {
      latestSeq: nextLatestSeq,
      currentRepoContext: deriveNextRepoContext(prev.currentRepoContext, updatedTool),
      ...(nextExternalSubagents !== prev.externalSubagents
        ? { externalSubagents: nextExternalSubagents }
        : {}),
    },
  );
}

/**
 * 将 `CallbackService` 推送的瞬时 `ToolEditProgressCallback` 就地合并到当前运行中的工具条目上。
 *
 * @remarks
 * 不修改 `latestSeq`、不重建 `committedTurns`，仅更新匹配 `toolCallId` 且仍处于 `running` 态的
 * 工具条目的 `liveEditProgress`、`diffStats` 及缺失的目标文件路径。
 *
 * @internal
 */
export function applyToolEditProgressCallback(
  prev: SessionViewState,
  cb: ToolEditProgressCallback__Output,
): SessionViewState {
  if (!prev.activeTurn || !cb.toolCallId || cb.subagentId) {
    return prev;
  }
  const activeTurn = prev.activeTurn;
  const existingIdx = activeTurn.items.findIndex(
    (item) =>
      item.kind === 'tool_call' &&
      item.toolCallId === cb.toolCallId &&
      item.status === 'running',
  );
  if (existingIdx < 0) {
    return prev;
  }
  const cur = activeTurn.items[existingIdx] as ToolCallTimelineItem;
  const targetPath = cb.targetPath?.trim() || cur.activity.filePath || '';
  const addedLines = Math.max(0, Number(cb.addedLines) || 0);
  const removedLines = Math.max(0, Number(cb.removedLines) || 0);
  const streamedBytes = Number.parseInt(String(cb.streamedBytes || '0'), 10) || 0;
  const elapsedMs = Number.parseInt(String(cb.elapsedMs || '0'), 10) || 0;

  let nextActivity = cur.activity;
  if (targetPath && !cur.activity.filePath) {
    nextActivity = classifyActivityStep(
      cur.toolName || cb.toolName,
      JSON.stringify({ path: targetPath }),
      cur.output,
      prev.currentRepoContext,
      {
        previousFilePath: targetPath,
        ...(cur.linkedSubagentId ? { linkedSubagentId: cur.linkedSubagentId } : {}),
        ...(cur.recognitionTier ? { recognitionTier: cur.recognitionTier } : {}),
      },
    );
  }

  const nextDiffStats =
    addedLines > 0 || removedLines > 0
      ? { added: addedLines, removed: removedLines }
      : cur.diffStats;

  const updatedTool: ToolCallTimelineItem = {
    ...cur,
    activity: nextActivity,
    ...(nextDiffStats ? { diffStats: nextDiffStats } : {}),
    liveEditProgress: {
      ...(targetPath ? { targetPath } : {}),
      addedLines,
      removedLines,
      streamedBytes,
      elapsedMs,
      previewSnippet: cb.previewSnippet || '',
      previewTruncated: Boolean(cb.previewTruncated),
    },
  };

  const nextItems = [...activeTurn.items];
  nextItems[existingIdx] = updatedTool;
  return withUpdatedActiveTurn(
    prev,
    prev.committedTurns,
    { ...activeTurn, items: nextItems },
    {},
    { preserveItems: true },
  );
}
