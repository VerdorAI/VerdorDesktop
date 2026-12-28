/**
 * `[Renderer]` 会话时间线工具调用（ToolCall）生命周期帧归约辅助模块（`design/0093`、`incidents/0015`、`incidents/0017`）。
 *
 * @remarks
 * 本模块作为时间线归约器的内部拆分单元（`@internal`），专门处理 `toolCallStarted`、
 * `toolCallDelta`、`toolCallCompleted` 与 `nativeToolUpdated` 事件帧的匹配创建、
 * 双语 512KB 有界头尾截断出力累加（`incidents/0017`）、跳过大输出 O(N²) 重分类（`incidents/0015`）
 * 与强类型内置工具元数据合并（`design/0093`）。
 */

import {
  isTaskStatusActive,
  mergeToolInvocationMeta,
  normalizeToolInvocationMeta,
  type BackgroundTaskSummary__Output,
  type SessionServerFrame__Output,
  type ToolEditProgressCallback__Output,
  type ToolInvocationMeta__Output,
} from '@shared/types/index';
import { classifyActivityStep } from './classifier';
import { safeParseJson } from './diff-parser';
import {
  appendBoundedToolOutput,
  deriveNextRepoContext,
  ensureActiveTurn,
  isAllowedApprovalDecision,
  withUpdatedActiveTurn,
} from './reducer-helpers';
import {
  applySubagentNativeToolUpdated,
  applySubagentToolCall,
  linkSubagentToParentTool,
} from './reducer-subagents';
import type { SessionViewState, TimelineTurn, ToolCallTimelineItem } from './types';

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

const GENERIC_PLACEHOLDER_TOOL_NAMES = new Set([
  'other',
  'tool',
  'execute',
  'read',
  'edit',
  'search',
  'think',
  'fetch',
  'move',
  'delete',
  'switch_mode',
]);

function isAskQuestionName(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return false;
  if (normalized.includes('askuserquestion') || normalized.includes('ask_user_question')) {
    return true;
  }
  const tail = normalized.split(/(?:__|[:./])/).filter(Boolean).at(-1) ?? normalized;
  return (
    tail === 'ask_question' ||
    tail === 'askuserquestion' ||
    tail === 'ask_user_question' ||
    tail === 'ask-user-question' ||
    tail === 'request_user_input' ||
    tail === 'requestuserinput'
  );
}

/**
 * 合并先后到达的工具名称：当旧名称为空或通用占位（如 ACP `other` / `ToolKind`）或新名称明确为
 * 交互提问工具时采用新名称，避免工具名后置富化被旧占位名吞掉。
 *
 * @internal
 */
export function resolveEnrichedToolName(previous: string, incoming: string): string {
  const prevTrim = previous.trim();
  const incTrim = incoming.trim();
  if (!incTrim) return previous;
  if (!prevTrim) return incoming;
  if (prevTrim === incTrim) return previous;
  if (
    GENERIC_PLACEHOLDER_TOOL_NAMES.has(prevTrim.toLowerCase()) ||
    (!isAskQuestionName(prevTrim) && isAskQuestionName(incTrim))
  ) {
    return incoming;
  }
  return previous;
}

/**
 * 合并先后到达的工具入参 JSON：严禁空对象或仅含路径的占位（如 `{"path":"..."}`）
 * 反向覆写已落位的完整编辑载荷（`BUG 0130`）。
 *
 * @internal
 */
export function mergeToolInputJson(previous: string, incoming: string): string {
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
  const incomingMeta = normalizeToolInvocationMeta(ev.toolMeta) ?? null;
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
        toolMeta: incomingMeta,
      },
      nextLatestSeq,
      ts,
    );
  }
  // 若目标 toolCallId 不在 activeTurn，而属于已结算历史轮次的延迟工具名/入参富化帧（如 ask_question 补全 questions），
  // 直接在对应历史轮次原位合并，绝不通过 ensureActiveTurn 伪造运行中幽灵轮次。
  if (
    ev.toolCallId &&
    (!prev.activeTurn ||
      !prev.activeTurn.items.some(
        (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
      ))
  ) {
    for (let tIdx = prev.committedTurns.length - 1; tIdx >= 0; tIdx -= 1) {
      const turn = prev.committedTurns[tIdx];
      if (!turn) continue;
      const itemIdx = turn.items.findIndex(
        (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
      );
      if (itemIdx < 0) continue;
      const existing = turn.items[itemIdx] as ToolCallTimelineItem;
      const effectiveToolName = resolveEnrichedToolName(existing.toolName, ev.toolName || '');
      const effectiveInputJson = mergeToolInputJson(existing.inputJson || '', ev.inputJson || '');
      const linkedSubagentId = ev.linkedSubagentId || existing.linkedSubagentId || '';
      const parentToolCallId = ev.parentToolCallId || existing.parentToolCallId || '';
      const recognitionTier = ev.recognitionTier || existing.recognitionTier || '';
      const mergedMeta = mergeToolInvocationMeta(existing.toolMeta, incomingMeta);
      if (
        effectiveToolName === existing.toolName &&
        effectiveInputJson === existing.inputJson &&
        linkedSubagentId === (existing.linkedSubagentId || '') &&
        parentToolCallId === (existing.parentToolCallId || '') &&
        recognitionTier === (existing.recognitionTier || '') &&
        mergedMeta === existing.toolMeta
      ) {
        return { ...prev, latestSeq: nextLatestSeq };
      }
      const activity = classifyActivityStep(
        effectiveToolName,
        effectiveInputJson,
        existing.output,
        prev.currentRepoContext,
        {
          previousFilePath: existing.activity.filePath,
          ...(linkedSubagentId ? { linkedSubagentId } : {}),
          ...(recognitionTier ? { recognitionTier } : {}),
        },
      );
      const updatedTool: ToolCallTimelineItem = {
        ...existing,
        toolName: effectiveToolName,
        inputJson: effectiveInputJson,
        activity,
        ...(activity.diffStats
          ? { diffStats: activity.diffStats }
          : existing.diffStats
            ? { diffStats: existing.diffStats }
            : {}),
        ...(activity.git ? { gitEvent: activity.git } : {}),
        ...(linkedSubagentId ? { linkedSubagentId } : {}),
        ...(parentToolCallId ? { parentToolCallId } : {}),
        ...(recognitionTier ? { recognitionTier } : {}),
        ...(mergedMeta ? { toolMeta: mergedMeta } : {}),
      };
      const nextTurnItems = [...turn.items];
      nextTurnItems[itemIdx] = updatedTool;
      const nextCommitted = [...prev.committedTurns];
      nextCommitted[tIdx] = { ...turn, items: nextTurnItems };
      const nextExternalSubagents =
        linkedSubagentId && !linkedSubagentId.startsWith('meta:')
          ? linkSubagentToParentTool(prev.externalSubagents, linkedSubagentId, ev.toolCallId, ts)
          : prev.externalSubagents;
      return withUpdatedActiveTurn(prev, nextCommitted, prev.activeTurn, {
        latestSeq: nextLatestSeq,
        currentRepoContext: deriveNextRepoContext(prev.currentRepoContext, updatedTool),
        ...(nextExternalSubagents !== prev.externalSubagents
          ? { externalSubagents: nextExternalSubagents }
          : {}),
      });
    }
  }

  const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
  const nextItems = [...activeTurn.items];
  const existingIdx = nextItems.findIndex(
    (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
  );
  const existing = existingIdx >= 0 ? (nextItems[existingIdx] as ToolCallTimelineItem) : null;
  const effectiveToolName = resolveEnrichedToolName(existing?.toolName || '', ev.toolName || '');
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
  const mergedMeta = mergeToolInvocationMeta(existing?.toolMeta, incomingMeta);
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
    ...(mergedMeta ? { toolMeta: mergedMeta } : {}),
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
    const nextOutput = appendBoundedToolOutput(cur.output, ev.outputDelta);
    // BUG 0198: 避免 toolCallDelta 对不断增长的 output 做 O(N²) 全量 classifyActivityStep 重算；
    // 仅在尚未命中有效分类或小型 Git/编辑进度输出时增量重分类，完整最终分类由 toolCallCompleted 兜底。
    const shouldReclassifyOnDelta =
      nextOutput.length <= 16_384 &&
      (cur.activity.verb === 'tool' ||
        cur.activity.verb === 'edit' ||
        cur.activity.verb === 'git_commit' ||
        cur.activity.verb === 'git_push' ||
        cur.activity.verb === 'git_switch_repo' ||
        Boolean(cur.activity.git));
    const activity = shouldReclassifyOnDelta
      ? classifyActivityStep(
          cur.toolName,
          cur.inputJson,
          nextOutput,
          prev.currentRepoContext,
          {
            previousFilePath: cur.activity.filePath,
            ...(cur.linkedSubagentId ? { linkedSubagentId: cur.linkedSubagentId } : {}),
            ...(cur.recognitionTier ? { recognitionTier: cur.recognitionTier } : {}),
          },
        )
      : cur.activity;
    updatedTool = {
      ...cur,
      output: nextOutput,
      activity,
      ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
      ...(activity.git ? { gitEvent: activity.git } : {}),
    };
    nextItems[existingIdx] = updatedTool;
  } else {
    const initialOutput = appendBoundedToolOutput('', ev.outputDelta);
    const activity = classifyActivityStep(
      ev.toolName,
      '',
      initialOutput,
      prev.currentRepoContext,
    );
    updatedTool = {
      id: `tool-${ev.toolCallId}`,
      kind: 'tool_call',
      turnId: activeTurn.turnId,
      toolCallId: ev.toolCallId,
      toolName: ev.toolName,
      inputJson: '',
      output: initialOutput,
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
 * @remarks
 * 原位匹配优先顺序（`design/0081`）：
 * 1. 当前 `activeTurn` 内存在同 `toolCallId` 的工具条目 -> 原位更新；若已标记 `userStopped`，保持中性手动终止态（`status: 'aborted'`, `isError: false`）；
 * 2. 若 `activeTurn` 未命中，则逆序扫描 `committedTurns` 查找原始 `toolCallId` 段落并原位更新，绝不跨轮新建重复或失败的命令卡片；
 * 3. 均未命中时才在活跃回合追加兜底条目。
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
  const incomingMeta = normalizeToolInvocationMeta(ev.toolMeta) ?? null;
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
        toolMeta: incomingMeta,
      },
      nextLatestSeq,
      ts,
    );
  }

  const durationMs = Number.parseInt(ev.durationMs || '0', 10) || undefined;
  const buildMergedTool = (cur: ToolCallTimelineItem): ToolCallTimelineItem => {
    const nextToolName = resolveEnrichedToolName(cur.toolName, ev.toolName || '');
    const nextOutput = ev.output || cur.output;
    const linkedSubagentId = ev.linkedSubagentId || cur.linkedSubagentId || '';
    const mergedMeta = mergeToolInvocationMeta(cur.toolMeta, incomingMeta);
    const activity = classifyActivityStep(
      nextToolName,
      cur.inputJson,
      nextOutput,
      prev.currentRepoContext,
      {
        previousFilePath: cur.activity.filePath,
        ...(linkedSubagentId ? { linkedSubagentId } : {}),
        ...(cur.recognitionTier ? { recognitionTier: cur.recognitionTier } : {}),
        ...(ev.isError ? { isError: true } : {}),
      },
    );
    const { liveEditProgress: _clearedLiveProgress, ...curWithoutLive } = cur;
    const keepUserStopped = Boolean(cur.userStopped);
    const resolvedDuration = durationMs ?? cur.durationMs;
    return {
      ...curWithoutLive,
      toolName: nextToolName,
      output: nextOutput,
      isError: keepUserStopped ? false : ev.isError,
      status: keepUserStopped ? 'aborted' : 'completed',
      ...(keepUserStopped ? { userStopped: true } : {}),
      ...(resolvedDuration !== undefined ? { durationMs: resolvedDuration } : {}),
      activity,
      ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
      ...(activity.git ? { gitEvent: activity.git } : {}),
      ...(linkedSubagentId ? { linkedSubagentId } : {}),
      ...(mergedMeta ? { toolMeta: mergedMeta } : {}),
    };
  };

  // 1. 若已在 prev.activeTurn 中存在同 toolCallId，直接在原活跃回合原位收敛。
  if (prev.activeTurn) {
    const activeIdx = prev.activeTurn.items.findIndex(
      (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
    );
    if (activeIdx >= 0) {
      const updatedTool = buildMergedTool(prev.activeTurn.items[activeIdx] as ToolCallTimelineItem);
      const nextItems = [...prev.activeTurn.items];
      nextItems[activeIdx] = updatedTool;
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
        prev.committedTurns,
        { ...prev.activeTurn, items: nextItems },
        {
          latestSeq: nextLatestSeq,
          currentRepoContext: deriveNextRepoContext(prev.currentRepoContext, updatedTool),
          ...(nextExternalSubagents !== prev.externalSubagents
            ? { externalSubagents: nextExternalSubagents }
            : {}),
        },
      );
    }
  }

  // 2. 若属于早前已提交回合中的异步/后台工具调用，逆序原位更新对应历史段落，绝不新建重复失败卡片。
  if (ev.toolCallId) {
    for (let tIdx = prev.committedTurns.length - 1; tIdx >= 0; tIdx -= 1) {
      const turn = prev.committedTurns[tIdx];
      if (!turn) continue;
      const itemIdx = turn.items.findIndex(
        (item) => item.kind === 'tool_call' && item.toolCallId === ev.toolCallId,
      );
      if (itemIdx < 0) continue;

      const updatedTool = buildMergedTool(turn.items[itemIdx] as ToolCallTimelineItem);
      const nextTurnItems = [...turn.items];
      nextTurnItems[itemIdx] = updatedTool;
      const nextCommitted = [...prev.committedTurns];
      nextCommitted[tIdx] = { ...turn, items: nextTurnItems };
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
      return withUpdatedActiveTurn(prev, nextCommitted, prev.activeTurn, {
        latestSeq: nextLatestSeq,
        currentRepoContext: deriveNextRepoContext(prev.currentRepoContext, updatedTool),
        ...(nextExternalSubagents !== prev.externalSubagents
          ? { externalSubagents: nextExternalSubagents }
          : {}),
      });
    }
  }

  // 3. 均未命中既有工具段落时，按既有兜底逻辑挂入当前活跃回合。
  const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
  const nextItems = [...activeTurn.items];
  const linkedSubagentId = ev.linkedSubagentId || '';
  const activity = classifyActivityStep(
    ev.toolName,
    '',
    ev.output,
    prev.currentRepoContext,
    linkedSubagentId ? { linkedSubagentId } : undefined,
  );
  const updatedTool: ToolCallTimelineItem = {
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
    ...(incomingMeta ? { toolMeta: incomingMeta } : {}),
  };
  nextItems.push(updatedTool);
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
 * 将用户手动直停的后台任务摘要（`statusReason === 'stopped_by_user'`）按 `toolCallId`
 * 原位收敛至既有 Timeline 对应工具段落（同时覆盖 `activeTurn` 与 `committedTurns`），绝不新建条目。
 *
 * @internal
 */
export function applyBackgroundTaskUpdatedToTimeline(
  prev: SessionViewState,
  task: BackgroundTaskSummary__Output | null | undefined,
  ts?: number,
): SessionViewState {
  if (!task) return prev;
  const cleanTcId = (task.toolCallId || '').trim();
  if (!cleanTcId) return prev;
  if (isTaskStatusActive(task.status)) return prev;
  if ((task.statusReason || '').trim().toLowerCase() !== 'stopped_by_user') {
    return prev;
  }

  const createdMs = Number(task.createdUnixMs) || 0;
  const finishedMs = Number(task.finishedUnixMs) || Number(task.updatedUnixMs) || ts || 0;
  const taskDurationMs =
    createdMs > 0 && finishedMs > createdMs ? finishedMs - createdMs : undefined;

  const patchTurn = (turn: TimelineTurn): { turn: TimelineTurn; changed: boolean } => {
    let changed = false;
    const nextItems = turn.items.map((item) => {
      if (item.kind !== 'tool_call' || item.toolCallId !== cleanTcId) {
        return item;
      }
      const fallbackDuration =
        ts && item.timestampUnixMs > 0 && ts > item.timestampUnixMs
          ? ts - item.timestampUnixMs
          : undefined;
      const nextDuration = item.durationMs ?? taskDurationMs ?? fallbackDuration;
      if (
        item.status === 'aborted' &&
        !item.isError &&
        item.userStopped === true &&
        item.liveEditProgress === undefined &&
        item.durationMs === nextDuration
      ) {
        return item;
      }
      changed = true;
      const { liveEditProgress: _clearedLiveProgress, ...rest } = item;
      return {
        ...rest,
        status: 'aborted' as const,
        isError: false,
        userStopped: true,
        ...(nextDuration !== undefined ? { durationMs: nextDuration } : {}),
      };
    });
    return changed ? { turn: { ...turn, items: nextItems }, changed: true } : { turn, changed: false };
  };

  let activeChanged = false;
  let nextActive = prev.activeTurn;
  if (prev.activeTurn) {
    const res = patchTurn(prev.activeTurn);
    if (res.changed) {
      nextActive = res.turn;
      activeChanged = true;
    }
  }

  let nextCommitted: TimelineTurn[] | null = null;
  for (let i = 0; i < prev.committedTurns.length; i += 1) {
    const turn = prev.committedTurns[i];
    if (!turn) continue;
    const res = patchTurn(turn);
    if (res.changed) {
      if (!nextCommitted) {
        nextCommitted = [...prev.committedTurns];
      }
      nextCommitted[i] = res.turn;
    }
  }

  if (!activeChanged && !nextCommitted) {
    return prev;
  }
  return withUpdatedActiveTurn(prev, nextCommitted ?? prev.committedTurns, nextActive, {});
}

/**
 * 批量将快照或 `watchAttached` 携带的 `sessionTasks` 中的用户手动终止状态水合至对应 Timeline 段落。
 *
 * @internal
 */
export function applySessionTasksToTimeline(
  prev: SessionViewState,
  tasks: readonly BackgroundTaskSummary__Output[] | null | undefined,
): SessionViewState {
  if (!tasks || tasks.length === 0) return prev;
  let state = prev;
  for (const task of tasks) {
    state = applyBackgroundTaskUpdatedToTimeline(state, task);
  }
  return state;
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

/**
 * 处理 `nativeToolUpdated` 离散跃迁帧：按 `toolCallId`（或 `nativeExecutionId`）原位合并
 * 强类型 `toolMeta` 并施加终态单调锁；携带 `subagentId` 时旁路路由至对应子代理，绝不污染主时间线；
 * 当 `synthetic === true` 且未找到已有卡片时，原位创建只读合成卡片（`design/0093`）。
 *
 * @internal
 */
export function applyNativeToolUpdated(
  prev: SessionViewState,
  frame: SessionServerFrame__Output,
  nextLatestSeq: string,
  ts: number,
  turnId: string,
): SessionViewState {
  const ev = frame.nativeToolUpdated;
  if (!ev) return { ...prev, latestSeq: nextLatestSeq };

  const rawMeta = normalizeToolInvocationMeta(ev.toolMeta) ?? null;
  const synthetic = Boolean(
    rawMeta?.synthetic || (ev as { readonly synthetic?: boolean }).synthetic,
  );
  const incomingMeta: ToolInvocationMeta__Output | null =
    rawMeta && synthetic && !rawMeta.synthetic ? { ...rawMeta, synthetic: true } : rawMeta;
  if (!incomingMeta) {
    return { ...prev, latestSeq: nextLatestSeq };
  }

  const cleanTcId = (ev.toolCallId || '').trim();
  const cleanExecId = (ev.nativeExecutionId || incomingMeta.nativeExecutionId || '').trim();

  if (ev.subagentId?.trim()) {
    return applySubagentNativeToolUpdated(
      prev,
      {
        subagentId: ev.subagentId,
        toolCallId: cleanTcId,
        nativeExecutionId: cleanExecId,
        toolMeta: incomingMeta,
        synthetic,
      },
      nextLatestSeq,
      ts,
    );
  }

  const findToolIndex = (items: readonly TimelineTurn['items'][number][]): number => {
    if (cleanTcId) {
      const byCallId = items.findIndex(
        (item) => item.kind === 'tool_call' && item.toolCallId === cleanTcId,
      );
      if (byCallId >= 0) return byCallId;
    }
    if (cleanExecId) {
      const byExecId = items.findIndex(
        (item) =>
          item.kind === 'tool_call' && item.toolMeta?.nativeExecutionId === cleanExecId,
      );
      if (byExecId >= 0) return byExecId;
    }
    return -1;
  };

  const patchTool = (cur: ToolCallTimelineItem): ToolCallTimelineItem => {
    const mergedMeta = mergeToolInvocationMeta(cur.toolMeta, incomingMeta);
    if (!mergedMeta || mergedMeta === cur.toolMeta) {
      return cur;
    }
    let nextStatus = cur.status;
    let nextIsError = cur.isError;
    if (cur.status === 'running') {
      if (mergedMeta.phase === 'NATIVE_TOOL_PHASE_CANCELLED') {
        nextStatus = 'aborted';
        nextIsError = false;
      } else if (
        mergedMeta.phase === 'NATIVE_TOOL_PHASE_FAILED' ||
        mergedMeta.phase === 'NATIVE_TOOL_PHASE_DENIED'
      ) {
        nextStatus = 'completed';
        nextIsError = true;
      } else if (mergedMeta.phase === 'NATIVE_TOOL_PHASE_SUCCEEDED') {
        nextStatus = 'completed';
        nextIsError = false;
      }
    }
    return {
      ...cur,
      status: nextStatus,
      isError: nextIsError,
      toolMeta: mergedMeta,
    };
  };

  // 1. 优先在活跃回合原位合并
  if (prev.activeTurn) {
    const activeIdx = findToolIndex(prev.activeTurn.items);
    if (activeIdx >= 0) {
      const cur = prev.activeTurn.items[activeIdx] as ToolCallTimelineItem;
      const updated = patchTool(cur);
      if (updated === cur) {
        return { ...prev, latestSeq: nextLatestSeq };
      }
      const nextItems = [...prev.activeTurn.items];
      nextItems[activeIdx] = updated;
      return withUpdatedActiveTurn(
        prev,
        prev.committedTurns,
        { ...prev.activeTurn, items: nextItems },
        { latestSeq: nextLatestSeq },
      );
    }
  }

  // 2. 逆序查找已提交回合原位合并（严守终态单调锁，不将终态工具倒写回 running）
  for (let tIdx = prev.committedTurns.length - 1; tIdx >= 0; tIdx -= 1) {
    const turn = prev.committedTurns[tIdx];
    if (!turn) continue;
    const itemIdx = findToolIndex(turn.items);
    if (itemIdx < 0) continue;
    const cur = turn.items[itemIdx] as ToolCallTimelineItem;
    const updated = patchTool(cur);
    if (updated === cur) {
      return { ...prev, latestSeq: nextLatestSeq };
    }
    const nextTurnItems = [...turn.items];
    nextTurnItems[itemIdx] = updated;
    const nextCommitted = [...prev.committedTurns];
    nextCommitted[tIdx] = { ...turn, items: nextTurnItems };
    return withUpdatedActiveTurn(prev, nextCommitted, prev.activeTurn, {
      latestSeq: nextLatestSeq,
    });
  }

  // 3. 未命中既有条目时：仅在 synthetic === true 下原位创建只读合成卡片
  if (!synthetic) {
    return { ...prev, latestSeq: nextLatestSeq };
  }

  const syntheticCallId = cleanTcId || cleanExecId || `synthetic-${frame.seq || ts}`;
  const toolName = incomingMeta.canonicalName || incomingMeta.nativeAction || 'native_tool';
  const phase = incomingMeta.phase;
  const syntheticStatus: ToolCallTimelineItem['status'] =
    phase === 'NATIVE_TOOL_PHASE_CANCELLED'
      ? 'aborted'
      : phase === 'NATIVE_TOOL_PHASE_SUCCEEDED' ||
          phase === 'NATIVE_TOOL_PHASE_FAILED' ||
          phase === 'NATIVE_TOOL_PHASE_DENIED'
        ? 'completed'
        : 'running';
  const syntheticIsError =
    phase === 'NATIVE_TOOL_PHASE_FAILED' || phase === 'NATIVE_TOOL_PHASE_DENIED';

  const makeSyntheticItem = (targetTurnId: string): ToolCallTimelineItem => ({
    id: `tool-${syntheticCallId}`,
    kind: 'tool_call',
    turnId: targetTurnId,
    toolCallId: syntheticCallId,
    toolName,
    inputJson: '',
    output: '',
    isError: syntheticIsError,
    status: syntheticStatus,
    timestampUnixMs: ts,
    activity: classifyActivityStep(toolName, '', '', prev.currentRepoContext),
    toolMeta: incomingMeta,
  });

  if (turnId && prev.activeTurn?.turnId !== turnId) {
    for (let tIdx = prev.committedTurns.length - 1; tIdx >= 0; tIdx -= 1) {
      const turn = prev.committedTurns[tIdx];
      if (!turn || turn.turnId !== turnId) continue;
      const nextCommitted = [...prev.committedTurns];
      nextCommitted[tIdx] = {
        ...turn,
        items: [...turn.items, makeSyntheticItem(turn.turnId)],
      };
      return withUpdatedActiveTurn(prev, nextCommitted, prev.activeTurn, {
        latestSeq: nextLatestSeq,
      });
    }
  }

  const { committedTurns, activeTurn } = ensureActiveTurn(prev, turnId, ts);
  return withUpdatedActiveTurn(
    prev,
    committedTurns,
    {
      ...activeTurn,
      items: [...activeTurn.items, makeSyntheticItem(activeTurn.turnId)],
    },
    { latestSeq: nextLatestSeq },
  );
}
