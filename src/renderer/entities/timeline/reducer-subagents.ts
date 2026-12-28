/**
 * `[Renderer]` 外部 ACP 只读子代理状态与隔离活动流归约辅助模块（`design/0038`、`design/0093`、`incidents/0017`）。
 *
 * @remarks
 * 本模块仅作为时间线归约器的内部拆分单元（`@internal`），负责合并快照/握手中的
 * `ExternalSubagentSnapshot`、处理 `subagentUpdated` / `subagentMessage` / 子代理 `nativeToolUpdated` 实时帧，
 * 并将带 `subagentId` 的子流式文本、思考与工具调用（含共享 512KB 双语头尾截断，`incidents/0017`）
 * 安全旁路归入对应子代理的标准 `TimelineItem[]` 与摘要缓冲，使只读子代理对话视图可 100% 复用 `MessageTurn` 渲染，
 * 同时严禁任何外部子代理事件污染父会话主正文时间线。
 */

import {
  mergeToolInvocationMeta,
  normalizeToolInvocationMeta,
  type ExternalSubagentSnapshot__Output,
  type SessionServerFrame__Output,
  type ToolInvocationMeta__Output,
} from '@shared/types/index';
import { classifyActivityStep, isAsyncSubagentSpawnTool } from './classifier';
import { appendBoundedToolOutput, parseTimestamp } from './reducer-helpers';
import { selectAuthoritativeSubagentModel } from './subagentModel';
import {
  tChat,
  type ExternalSubagentActivityStep,
  type ExternalSubagentState,
  type MessageTimelineItem,
  type SessionViewState,
  type TimelineItem,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from './types';

// ==============================
// 私有容量预算与裁剪辅助
// ==============================

const MAX_SUBAGENT_ACTIVITIES = 60;
const MAX_SUBAGENT_ITEMS = 240;
const MAX_SUBAGENT_TEXT_LEN = 4000;
const MAX_ACTIVITY_DETAIL_LEN = 1200;

function trimTail(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(text.length - maxLen);
}

function trimHead(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen)}…`;
}

function clampActivities(
  activities: readonly ExternalSubagentActivityStep[],
): ExternalSubagentActivityStep[] {
  if (activities.length <= MAX_SUBAGENT_ACTIVITIES) {
    return [...activities];
  }
  return activities.slice(activities.length - MAX_SUBAGENT_ACTIVITIES);
}

function clampTimelineItems(items: readonly TimelineItem[]): TimelineItem[] {
  if (items.length <= MAX_SUBAGENT_ITEMS) {
    return [...items];
  }
  return items.slice(items.length - MAX_SUBAGENT_ITEMS);
}

function createPlaceholderSubagent(subagentId: string, ts: number): ExternalSubagentState {
  return {
    subagentId,
    parentSubagentId: '',
    parentToolCallId: subagentId.startsWith('meta:') ? subagentId.slice('meta:'.length) : '',
    recognitionTier: subagentId.startsWith('meta:') ? 'meta_transcript' : 'acp_native',
    title: '',
    description: '',
    state: 'running',
    canCancel: false,
    cwd: '',
    modelId: '',
    modelProvider: '',
    createdUnixMs: ts,
    updatedUnixMs: ts,
    activities: [],
    items: [],
    latestText: '',
  };
}

function mergeSnapshotIntoState(
  existing: ExternalSubagentState | undefined,
  snap: ExternalSubagentSnapshot__Output,
  fallbackTs: number,
): ExternalSubagentState {
  const subagentId = (snap.subagentId || '').trim();
  const parsedUpdated = Number.parseInt(snap.updatedUnixMs || '0', 10);
  const updatedUnixMs =
    Number.isFinite(parsedUpdated) && parsedUpdated > 0
      ? parsedUpdated
      : existing?.updatedUnixMs || fallbackTs;
  const createdUnixMs =
    existing?.createdUnixMs && updatedUnixMs
      ? Math.min(existing.createdUnixMs, updatedUnixMs)
      : existing?.createdUnixMs || updatedUnixMs || fallbackTs;

  return {
    subagentId,
    parentSubagentId: snap.parentSubagentId || existing?.parentSubagentId || '',
    parentToolCallId: snap.parentToolCallId || existing?.parentToolCallId || '',
    recognitionTier: snap.recognitionTier || existing?.recognitionTier || '',
    title: snap.title || existing?.title || '',
    description: snap.description || existing?.description || '',
    state: snap.state !== undefined && snap.state !== '' ? snap.state : (existing?.state ?? ''),
    canCancel: snap.canCancel,
    cwd: snap.cwd || existing?.cwd || '',
    modelId: selectAuthoritativeSubagentModel(existing?.modelId, snap.modelId),
    modelProvider: (snap.modelProvider || existing?.modelProvider || '').trim(),
    createdUnixMs,
    updatedUnixMs,
    activities: existing?.activities ?? [],
    items: existing?.items ?? [],
    latestText: existing?.latestText ?? '',
  };
}

function upsertSubagent(
  list: readonly ExternalSubagentState[],
  subagentId: string,
  ts: number,
  updater: (current: ExternalSubagentState) => ExternalSubagentState,
): ExternalSubagentState[] {
  const cleanId = subagentId.trim();
  if (!cleanId) return [...list];
  const idx = list.findIndex((item) => item.subagentId === cleanId);
  if (idx >= 0) {
    const next = [...list];
    next[idx] = updater(next[idx]);
    return next;
  }
  return [...list, updater(createPlaceholderSubagent(cleanId, ts))];
}

function appendOrUpdateSubagentMessageItem(
  items: readonly TimelineItem[],
  turnId: string,
  itemId: string,
  kind: 'user' | 'thinking' | 'assistant',
  content: string,
  append: boolean,
  ts: number,
): TimelineItem[] {
  const next = [...items];
  const existingIdx = next.findIndex((entry) => entry.kind === kind && entry.id === itemId);
  if (existingIdx >= 0) {
    const prev = next[existingIdx] as MessageTimelineItem;
    next[existingIdx] = {
      ...prev,
      text: append ? prev.text + content : content,
    };
    return clampTimelineItems(next);
  }
  next.push({
    id: itemId,
    kind,
    turnId,
    text: content,
    timestampUnixMs: ts,
  });
  return clampTimelineItems(next);
}

function mergeUniqueActivities(
  primary: readonly ExternalSubagentActivityStep[],
  secondary: readonly ExternalSubagentActivityStep[],
): ExternalSubagentActivityStep[] {
  const combined: ExternalSubagentActivityStep[] = [...primary];
  const byId = new Map<string, number>();
  combined.forEach((step, idx) => {
    byId.set(step.id, idx);
  });
  for (const step of secondary) {
    const existingIdx = byId.get(step.id);
    if (existingIdx !== undefined) {
      const cur = combined[existingIdx];
      combined[existingIdx] =
        step.timestampUnixMs >= cur.timestampUnixMs
          ? {
              ...cur,
              ...step,
              detail: step.detail || cur.detail,
              inputJson: step.inputJson || cur.inputJson,
            }
          : cur;
    } else {
      byId.set(step.id, combined.length);
      combined.push(step);
    }
  }
  combined.sort((a, b) => a.timestampUnixMs - b.timestampUnixMs);
  return clampActivities(combined);
}

function remapSubagentTimelineItem(
  item: TimelineItem,
  targetSubagentId: string,
): TimelineItem {
  const targetTurnId = `subagent-turn-${targetSubagentId}`;
  if (item.kind === 'tool_call') {
    return {
      ...item,
      id: `sub-tool-${targetSubagentId}-${item.toolCallId}`,
      turnId: targetTurnId,
    };
  }
  return {
    ...item,
    turnId: targetTurnId,
  };
}

function mergeUniqueTimelineItems(
  primary: readonly TimelineItem[],
  secondary: readonly TimelineItem[],
  targetSubagentId: string,
): TimelineItem[] {
  const combined: TimelineItem[] = primary.map((item) =>
    remapSubagentTimelineItem(item, targetSubagentId),
  );
  const byKey = new Map<string, number>();
  const itemKey = (entry: TimelineItem): string =>
    entry.kind === 'tool_call' ? `tool:${entry.toolCallId}` : `${entry.kind}:${entry.id}`;

  combined.forEach((entry, idx) => {
    byKey.set(itemKey(entry), idx);
  });

  for (const rawEntry of secondary) {
    const entry = remapSubagentTimelineItem(rawEntry, targetSubagentId);
    const key = itemKey(entry);
    const existingIdx = byKey.get(key);
    if (existingIdx !== undefined) {
      const cur = combined[existingIdx];
      if (cur.kind === 'tool_call' && entry.kind === 'tool_call') {
        const mergedMeta = mergeToolInvocationMeta(cur.toolMeta, entry.toolMeta);
        combined[existingIdx] = {
          ...cur,
          ...entry,
          inputJson: entry.inputJson && entry.inputJson !== '{}' ? entry.inputJson : cur.inputJson,
          output: entry.output || cur.output,
          status:
            cur.status === 'completed' || entry.status === 'completed' ? 'completed' : 'running',
          durationMs: entry.durationMs ?? cur.durationMs,
          timestampUnixMs: Math.min(cur.timestampUnixMs, entry.timestampUnixMs),
          ...(mergedMeta ? { toolMeta: mergedMeta } : {}),
        };
      }
      continue;
    }
    byKey.set(key, combined.length);
    combined.push(entry);
  }
  combined.sort((a, b) => a.timestampUnixMs - b.timestampUnixMs);
  return clampTimelineItems(combined);
}

function isSyntheticSubagentAliasId(id: string): boolean {
  return id.startsWith('meta:') || id.startsWith('agy-subagent:');
}

function extractAgySubagentShard(id: string): { readonly tcId: string; readonly shard: string } | null {
  if (!id.startsWith('agy-subagent:')) return null;
  const rest = id.slice('agy-subagent:'.length).trim();
  const colonIdx = rest.lastIndexOf(':');
  if (colonIdx <= 0) return null;
  const tcId = rest.slice(0, colonIdx).trim();
  const shard = rest.slice(colonIdx + 1).trim();
  if (!tcId || !/^\d+$/.test(shard)) return null;
  return { tcId, shard };
}

function extractParentToolCallIdFromAlias(id: string): string {
  if (id.startsWith('meta:')) {
    return id.slice('meta:'.length).trim();
  }
  if (id.startsWith('agy-subagent:')) {
    const sharded = extractAgySubagentShard(id);
    if (sharded) return sharded.tcId;
    return id.slice('agy-subagent:'.length).trim();
  }
  return '';
}

function isMultiInstanceSpawnToolInput(inputJson: string | undefined): boolean {
  if (!inputJson || !inputJson.trim()) return false;
  try {
    const parsed = JSON.parse(inputJson) as Record<string, unknown>;
    if (typeof parsed.n === 'number' && parsed.n > 1) return true;
    if (Array.isArray(parsed.tasks) && parsed.tasks.length > 1) return true;
  } catch {
    // 忽略非 JSON 输入
  }
  return false;
}

/**
 * 将临时 `meta:<parentToolCallId>` 或单实例合成 `agy-subagent:<parentToolCallId>` 别名条目中已累积的
 * 思考/文本/工具流无损归并到规范 L1 子代理条目中，
 * 避免 L2/合成流先到、L1 `SessionReference`/`subagent_update` 后到时产生双卡片或视图空屏；
 * 对同 `tcId` 下并行多实例分片别名（`agy-subagent:<tcId>:<idx>`）禁止仅凭裸 `parentToolCallId` 多对一坍缩。
 */
function reconcileSubagentAliases(
  list: readonly ExternalSubagentState[],
): ExternalSubagentState[] {
  if (list.length <= 1) return [...list];

  // 收集所有非合成别名（规范 L1/协议）条目按 parentToolCallId 建立的唯一索引；同 tcId 对应多个规范实例时不建立单值归并映射
  const canonicalByParentTc = new Map<string, string>();
  const canonicalCountByParentTc = new Map<string, number>();
  const shardsByTc = new Map<string, Set<string>>();

  for (const item of list) {
    const id = item.subagentId.trim();
    if (!id) continue;
    const sharded = extractAgySubagentShard(id);
    if (sharded) {
      let set = shardsByTc.get(sharded.tcId);
      if (!set) {
        set = new Set<string>();
        shardsByTc.set(sharded.tcId, set);
      }
      set.add(sharded.shard);
    }
    if (isSyntheticSubagentAliasId(id)) continue;
    const ptc = (item.parentToolCallId || '').trim();
    if (ptc) {
      const nextCount = (canonicalCountByParentTc.get(ptc) ?? 0) + 1;
      canonicalCountByParentTc.set(ptc, nextCount);
      if (nextCount === 1) {
        canonicalByParentTc.set(ptc, id);
      } else {
        canonicalByParentTc.delete(ptc);
      }
    }
  }
  if (canonicalByParentTc.size === 0) {
    return [...list];
  }

  const absorbedMetaIds = new Set<string>();
  const aliasesByCanonical = new Map<string, ExternalSubagentState[]>();

  for (const item of list) {
    const id = item.subagentId.trim();
    if (!isSyntheticSubagentAliasId(id)) continue;
    const sharded = extractAgySubagentShard(id);
    if (
      sharded &&
      ((shardsByTc.get(sharded.tcId)?.size ?? 0) > 1 || Number(sharded.shard) > 1)
    ) {
      continue;
    }
    const ptc = (item.parentToolCallId || extractParentToolCallIdFromAlias(id)).trim();
    const canonicalId = ptc ? canonicalByParentTc.get(ptc) : undefined;
    if (!canonicalId || canonicalId === id) continue;
    absorbedMetaIds.add(id);
    const bucket = aliasesByCanonical.get(canonicalId) ?? [];
    bucket.push(item);
    aliasesByCanonical.set(canonicalId, bucket);
  }

  if (absorbedMetaIds.size === 0) {
    return [...list];
  }

  const next: ExternalSubagentState[] = [];
  for (const item of list) {
    const id = item.subagentId.trim();
    if (absorbedMetaIds.has(id)) continue;
    const aliases = aliasesByCanonical.get(id);
    if (!aliases || aliases.length === 0) {
      next.push(item);
      continue;
    }
    let merged = item;
    for (const alias of aliases) {
      const nextActivities = mergeUniqueActivities(alias.activities, merged.activities);
      const nextItems = mergeUniqueTimelineItems(alias.items, merged.items, id);
      const createdUnixMs =
        alias.createdUnixMs && merged.createdUnixMs
          ? Math.min(alias.createdUnixMs, merged.createdUnixMs)
          : merged.createdUnixMs || alias.createdUnixMs;
      const updatedUnixMs = Math.max(merged.updatedUnixMs || 0, alias.updatedUnixMs || 0);
      const mergedNormState = (merged.state || '').trim().toLowerCase();
      const aliasNormState = (alias.state || '').trim().toLowerCase();
      const aliasTs = alias.updatedUnixMs || 0;
      const mergedTs = merged.updatedUnixMs || 0;
      let nextState = merged.state;
      if (!mergedNormState && aliasNormState) {
        nextState = alias.state;
      } else if (mergedNormState === 'unknown' && aliasNormState && aliasNormState !== 'unknown') {
        nextState = alias.state;
      } else if (aliasNormState && aliasNormState !== 'unknown' && aliasTs > mergedTs) {
        // 同毫秒交接（superseded）优先信任规范 L1 条目；仅严格更新时间戳的非 unknown 别名状态可推进主条目状态（含终态与复燃运行态，BUG 0195）。
        nextState = alias.state;
      }
      merged = {
        ...merged,
        parentToolCallId: merged.parentToolCallId || alias.parentToolCallId,
        title: merged.title || alias.title,
        description: merged.description || alias.description,
        state: nextState,
        modelId: selectAuthoritativeSubagentModel(alias.modelId, merged.modelId),
        modelProvider: (merged.modelProvider || alias.modelProvider || '').trim(),
        createdUnixMs,
        updatedUnixMs,
        activities: nextActivities,
        items: nextItems,
        latestText: merged.latestText || alias.latestText,
      };
    }
    next.push(merged);
  }
  return next;
}

/**
 * 解析流式事件的实际目标子代理 ID：
 * 若入站事件携带 `meta:<tcID>`，而当前状态中已有非 `meta:` 的 L1 子代理通过 `parentToolCallId`
 * 或父工具 `linkedSubagentId` 绑定到同一 `tcID`，则直接归入该规范 L1 子代理 ID。
 */
function resolveCanonicalSubagentId(
  prev: SessionViewState,
  rawSubagentId: string,
  parentToolCallId?: string,
): string {
  const cleanId = rawSubagentId.trim();
  if (!cleanId) return '';
  if (!isSyntheticSubagentAliasId(cleanId)) return cleanId;

  const tcId = (parentToolCallId || extractParentToolCallIdFromAlias(cleanId)).trim();
  if (!tcId) return cleanId;

  const sharded = extractAgySubagentShard(cleanId);
  if (sharded) {
    if (Number(sharded.shard) > 1) return cleanId;
    for (const sub of prev.externalSubagents) {
      const otherShard = extractAgySubagentShard(sub.subagentId.trim());
      if (otherShard && otherShard.tcId === sharded.tcId && otherShard.shard !== sharded.shard) {
        return cleanId;
      }
    }
    for (const item of prev.items) {
      if (item.kind === 'tool_call' && item.toolCallId === tcId) {
        if (isMultiInstanceSpawnToolInput(item.inputJson)) {
          return cleanId;
        }
        break;
      }
    }
  }

  let matchedCanonical = '';
  for (const sub of prev.externalSubagents) {
    if (!sub.subagentId || isSyntheticSubagentAliasId(sub.subagentId)) continue;
    if (sub.parentToolCallId === tcId) {
      if (matchedCanonical && matchedCanonical !== sub.subagentId) {
        // 同一父工具下存在多个规范子代理实例时，禁止凭裸 parentToolCallId 盲目吞并
        return cleanId;
      }
      matchedCanonical = sub.subagentId;
    }
  }
  if (matchedCanonical) {
    return matchedCanonical;
  }
  for (const item of prev.items) {
    if (item.kind !== 'tool_call') continue;
    if (item.toolCallId !== tcId) continue;
    const linked = (item.linkedSubagentId || item.activity.subagent?.childId || '').trim();
    if (linked && !isSyntheticSubagentAliasId(linked)) {
      return linked;
    }
  }
  return cleanId;
}

/**
 * 当父工具调用通过 `linkedSubagentId` 关联到 L1 子代理时，将其 `parentToolCallId` 写入对应条目，
 * 并自动合并早前暂存于 `meta:<parentToolCallId>` 中的全部思考、文本与工具步骤。
 *
 * @internal
 */
export function linkSubagentToParentTool(
  list: readonly ExternalSubagentState[],
  linkedSubagentId: string,
  parentToolCallId: string,
  ts: number,
): readonly ExternalSubagentState[] {
  const cleanLinked = linkedSubagentId.trim();
  const cleanTc = parentToolCallId.trim();
  if (!cleanLinked || !cleanTc || cleanLinked.startsWith('meta:')) {
    return list;
  }
  const existingLinked = list.find((item) => item.subagentId === cleanLinked);
  const hasMetaAlias = list.some(
    (item) =>
      item.subagentId === `meta:${cleanTc}` ||
      item.subagentId === `agy-subagent:${cleanTc}` ||
      (isSyntheticSubagentAliasId(item.subagentId) && item.parentToolCallId === cleanTc),
  );
  if (!existingLinked && !hasMetaAlias) {
    return list;
  }
  if (existingLinked && existingLinked.parentToolCallId === cleanTc && !hasMetaAlias) {
    return list;
  }
  const updated = upsertSubagent(list, cleanLinked, ts, (cur) => ({
    ...cur,
    parentToolCallId: cur.parentToolCallId || cleanTc,
    recognitionTier: cur.recognitionTier || 'acp_native',
  }));
  return reconcileSubagentAliases(updated);
}

// ==============================
// 内部快照合并与子流归约入口（@internal）
// ==============================

/**
 * 将 `GetSessionSnapshot` 或 `WatchAttached` 携带的 `externalSubagents` 快照数组幂等合并至既有列表。
 *
 * @internal
 */
export function mergeExternalSubagentSnapshots(
  existing: readonly ExternalSubagentState[],
  incoming: readonly ExternalSubagentSnapshot__Output[] | undefined | null,
  fallbackTs: number,
): ExternalSubagentState[] {
  if (!incoming || incoming.length === 0) {
    return existing.length === 0 ? [] : reconcileSubagentAliases(existing);
  }
  const byId = new Map<string, ExternalSubagentState>();
  const order: string[] = [];
  for (const item of existing) {
    if (!item.subagentId) continue;
    byId.set(item.subagentId, item);
    order.push(item.subagentId);
  }
  for (const rawSnap of incoming) {
    const id = (rawSnap?.subagentId || '').trim();
    if (!id) continue;
    const prev = byId.get(id);
    const merged = mergeSnapshotIntoState(prev, rawSnap, fallbackTs);
    if (!prev) {
      order.push(id);
    }
    byId.set(id, merged);
  }
  return reconcileSubagentAliases(order.map((id) => byId.get(id)!));
}

/**
 * 处理 `subagentUpdated` 事件帧：更新或注册指定外部子代理快照并保留已有隔离活动流。
 *
 * @internal
 */
export function applySubagentUpdated(
  prev: SessionViewState,
  frame: SessionServerFrame__Output,
  nextLatestSeq: string,
  ts: number,
): SessionViewState {
  const snap = frame.subagentUpdated?.subagent;
  if (!snap || !snap.subagentId?.trim()) {
    return { ...prev, latestSeq: nextLatestSeq };
  }
  const nextList = mergeExternalSubagentSnapshots(prev.externalSubagents, [snap], ts);
  return {
    ...prev,
    latestSeq: nextLatestSeq,
    externalSubagents: nextList,
  };
}

/**
 * 处理 `subagentMessage` 事件帧：将父子跨会话消息归入对应子代理的标准时间线条目与摘要列表。
 *
 * @internal
 */
export function applySubagentMessage(
  prev: SessionViewState,
  frame: SessionServerFrame__Output,
  nextLatestSeq: string,
  ts: number,
): SessionViewState {
  const ev = frame.subagentMessage;
  if (!ev) return { ...prev, latestSeq: nextLatestSeq };
  let targetId = (ev.senderSubagentId || ev.recipientSubagentId || '').trim();
  const stepId = `msg-${ev.messageId || ts}`;
  if (!targetId && ev.messageId) {
    const owner = prev.externalSubagents.find((sub) =>
      sub.activities.some((act) => act.kind === 'message' && act.id === stepId),
    );
    if (owner) {
      targetId = owner.subagentId;
    }
  }
  targetId = resolveCanonicalSubagentId(prev, targetId);
  if (!targetId) {
    return { ...prev, latestSeq: nextLatestSeq };
  }
  const fromParent = !ev.senderSubagentId && Boolean(ev.recipientSubagentId);
  const directionLabel = fromParent
    ? tChat('subagent.directionFromParent')
    : ev.recipientSubagentId
      ? tChat('subagent.directionPeer')
      : tChat('subagent.directionToParent');
  const subTurnId = `subagent-turn-${targetId}`;

  const nextList = upsertSubagent(prev.externalSubagents, targetId, ts, (cur) => {
    const nextActivities = [...cur.activities];
    const existingIdx = nextActivities.findIndex(
      (item) => item.kind === 'message' && item.id === stepId,
    );
    if (existingIdx >= 0) {
      const old = nextActivities[existingIdx];
      const nextDetail = ev.isChunk
        ? trimTail((old.detail || '') + ev.content, MAX_ACTIVITY_DETAIL_LEN)
        : trimHead(ev.content, MAX_ACTIVITY_DETAIL_LEN);
      nextActivities[existingIdx] = {
        ...old,
        label: directionLabel,
        detail: nextDetail,
        timestampUnixMs: ts,
      };
    } else if (ev.content) {
      nextActivities.push({
        id: stepId,
        kind: 'message',
        label: directionLabel,
        detail: trimHead(ev.content, MAX_ACTIVITY_DETAIL_LEN),
        timestampUnixMs: ts,
      });
    }

    const nextItems = ev.content
      ? appendOrUpdateSubagentMessageItem(
          cur.items,
          subTurnId,
          `sub-${stepId}`,
          fromParent ? 'user' : 'assistant',
          ev.content,
          Boolean(ev.isChunk),
          ts,
        )
      : cur.items;

    const createdUnixMs =
      ts > 0 && cur.createdUnixMs > 0
        ? Math.min(cur.createdUnixMs, ts)
        : cur.createdUnixMs || ts;
    const updatedUnixMs = Math.max(cur.updatedUnixMs || 0, ts);

    return {
      ...cur,
      createdUnixMs,
      updatedUnixMs,
      activities: clampActivities(nextActivities),
      items: nextItems,
      latestText:
        ev.senderSubagentId && ev.content
          ? ev.isChunk
            ? trimTail(cur.latestText + ev.content, MAX_SUBAGENT_TEXT_LEN)
            : trimTail(ev.content, MAX_SUBAGENT_TEXT_LEN)
          : cur.latestText,
    };
  });

  return {
    ...prev,
    latestSeq: nextLatestSeq,
    externalSubagents: nextList,
  };
}

/**
 * 旁路归约带有 `subagentId` 的思考或文本增量帧至标准 `TimelineItem[]`，绝不污染父会话主正文时间线。
 *
 * @internal
 */
export function applySubagentStreamDelta(
  prev: SessionViewState,
  subagentId: string,
  kind: 'thinking' | 'text',
  rawItemId: string,
  delta: string,
  nextLatestSeq: string,
  ts: number,
): SessionViewState {
  if (!subagentId.trim() || !delta) {
    return { ...prev, latestSeq: nextLatestSeq };
  }
  const cleanSubId = resolveCanonicalSubagentId(prev, subagentId);
  const stepId = `${kind}-${rawItemId || 'default'}`;
  const subTurnId = `subagent-turn-${cleanSubId}`;
  const timelineKind: 'thinking' | 'assistant' = kind === 'thinking' ? 'thinking' : 'assistant';
  const timelineItemId = `sub-${timelineKind}-${cleanSubId}-${rawItemId || 'default'}`;

  const nextList = upsertSubagent(prev.externalSubagents, cleanSubId, ts, (cur) => {
    const nextActivities = [...cur.activities];
    const last = nextActivities[nextActivities.length - 1];
    if (last && last.kind === kind && last.id === stepId) {
      nextActivities[nextActivities.length - 1] = {
        ...last,
        detail: trimTail((last.detail || '') + delta, MAX_ACTIVITY_DETAIL_LEN),
        timestampUnixMs: ts,
      };
    } else {
      nextActivities.push({
        id: stepId,
        kind,
        label: kind === 'thinking' ? tChat('subagent.thinking') : tChat('subagent.outputProgress'),
        detail: trimTail(delta, MAX_ACTIVITY_DETAIL_LEN),
        timestampUnixMs: ts,
      });
    }

    const nextItems = [...cur.items];
    const lastTimelineItem = nextItems[nextItems.length - 1];
    if (
      lastTimelineItem &&
      lastTimelineItem.kind === timelineKind &&
      lastTimelineItem.id === timelineItemId
    ) {
      nextItems[nextItems.length - 1] = {
        ...lastTimelineItem,
        text: lastTimelineItem.text + delta,
      };
    } else {
      nextItems.push({
        id: timelineItemId,
        kind: timelineKind,
        turnId: subTurnId,
        text: delta,
        timestampUnixMs: ts,
      });
    }

    const createdUnixMs =
      ts > 0 && cur.createdUnixMs > 0
        ? Math.min(cur.createdUnixMs, ts)
        : cur.createdUnixMs || ts;
    const updatedUnixMs = Math.max(cur.updatedUnixMs || 0, ts);

    return {
      ...cur,
      createdUnixMs,
      updatedUnixMs,
      activities: clampActivities(nextActivities),
      items: clampTimelineItems(nextItems),
      latestText:
        kind === 'text' ? trimTail(cur.latestText + delta, MAX_SUBAGENT_TEXT_LEN) : cur.latestText,
    };
  });

  return {
    ...prev,
    latestSeq: nextLatestSeq,
    externalSubagents: nextList,
  };
}

/**
 * 旁路归约带有 `subagentId` 的工具调用开始/增量/完成事件帧至标准 `ToolCallTimelineItem` 与摘要流。
 *
 * @internal
 */
export function applySubagentToolCall(
  prev: SessionViewState,
  phase: 'started' | 'delta' | 'completed',
  payload: {
    readonly subagentId: string;
    readonly toolCallId: string;
    readonly toolName: string;
    readonly inputJson?: string;
    readonly outputDelta?: string;
    readonly output?: string;
    readonly isError?: boolean;
    readonly durationMs?: string;
    readonly linkedSubagentId?: string;
    readonly parentToolCallId?: string;
    readonly recognitionTier?: string;
    readonly toolMeta?: ToolInvocationMeta__Output | null;
  },
  nextLatestSeq: string,
  ts: number,
): SessionViewState {
  const subagentId = resolveCanonicalSubagentId(prev, payload.subagentId, payload.parentToolCallId);
  if (!subagentId) return { ...prev, latestSeq: nextLatestSeq };
  const stepId = `tool-${payload.toolCallId}`;
  const subTurnId = `subagent-turn-${subagentId}`;

  const nextList = upsertSubagent(prev.externalSubagents, subagentId, ts, (cur) => {
    const nextActivities = [...cur.activities];
    const existingIdx = nextActivities.findIndex(
      (item) => item.kind === 'tool_call' && item.toolCallId === payload.toolCallId,
    );
    const existing = existingIdx >= 0 ? nextActivities[existingIdx] : null;

    const nextItems = [...cur.items];
    const existingToolIdx = nextItems.findIndex(
      (entry) => entry.kind === 'tool_call' && entry.toolCallId === payload.toolCallId,
    );
    const existingTool =
      existingToolIdx >= 0 ? (nextItems[existingToolIdx] as ToolCallTimelineItem) : null;

    const effectiveToolName =
      payload.toolName || existingTool?.toolName || existing?.toolName || 'tool';
    const incomingInput = payload.inputJson || '';
    const hasMeaningfulInput = incomingInput.trim().length > 0 && incomingInput.trim() !== '{}';
    const effectiveInput = hasMeaningfulInput
      ? incomingInput
      : existingTool?.inputJson || existing?.inputJson || incomingInput;
    const effectiveFullOutput =
      phase === 'completed'
        ? payload.output || existingTool?.output || ''
        : phase === 'delta'
          ? appendBoundedToolOutput(existingTool?.output || '', payload.outputDelta || '')
          : existingTool?.output || '';
    const linkedSubagentId = payload.linkedSubagentId || existingTool?.linkedSubagentId || '';
    const parentToolCallId = payload.parentToolCallId || existingTool?.parentToolCallId || '';
    const recognitionTier = payload.recognitionTier || existingTool?.recognitionTier || '';

    const shouldReclassifySubagentDelta =
      phase !== 'delta' ||
      !existingTool ||
      (effectiveFullOutput.length <= 16_384 &&
        (existingTool.activity.verb === 'tool' ||
          existingTool.activity.verb === 'edit' ||
          existingTool.activity.verb === 'git_commit' ||
          existingTool.activity.verb === 'git_push' ||
          existingTool.activity.verb === 'git_switch_repo' ||
          Boolean(existingTool.activity.git)));
    const activity = shouldReclassifySubagentDelta
      ? classifyActivityStep(
          effectiveToolName,
          effectiveInput,
          effectiveFullOutput,
          prev.currentRepoContext,
          // 子代理内部工具自身可能携带 recognitionTier="acp_native"（标识归属通道而非再次委派），
          // 仅当存在 linkedSubagentId（嵌套子子代理）时才按链接子代理强制归类。
          { linkedSubagentId, previousFilePath: existingTool?.activity.filePath },
        )
      : existingTool.activity;
    const isRunning =
      phase === 'completed' ? false : (existingTool?.status ?? existing?.status ?? 'running') === 'running';
    const verbText = isRunning ? activity.verbLabel.active : activity.verbLabel.done;
    const targetText = activity.target ? ` ${activity.target}` : '';
    const parsedDuration =
      phase === 'completed'
        ? Number.parseInt(payload.durationMs || '0', 10) || undefined
        : existingTool?.durationMs ?? existing?.durationMs;

    const nextStep: ExternalSubagentActivityStep = {
      id: stepId,
      kind: 'tool_call',
      toolCallId: payload.toolCallId,
      toolName: effectiveToolName,
      ...(effectiveInput ? { inputJson: effectiveInput } : {}),
      label: `${verbText}${targetText}`.trim(),
      ...(effectiveFullOutput ? { detail: trimHead(effectiveFullOutput, MAX_ACTIVITY_DETAIL_LEN) } : {}),
      status: phase === 'completed' ? 'completed' : 'running',
      isError:
        phase === 'completed'
          ? Boolean(payload.isError)
          : Boolean(existing?.isError || payload.isError),
      ...(parsedDuration !== undefined ? { durationMs: parsedDuration } : {}),
      timestampUnixMs: existing?.timestampUnixMs ?? ts,
    };

    if (existingIdx >= 0) {
      nextActivities[existingIdx] = nextStep;
    } else {
      nextActivities.push(nextStep);
    }

    const incomingMeta = normalizeToolInvocationMeta(payload.toolMeta) ?? null;
    const mergedMeta = mergeToolInvocationMeta(existingTool?.toolMeta, incomingMeta);

    const nextToolItem: ToolCallTimelineItem = {
      id: `sub-tool-${subagentId}-${payload.toolCallId}`,
      kind: 'tool_call',
      turnId: subTurnId,
      toolCallId: payload.toolCallId,
      toolName: effectiveToolName,
      inputJson: effectiveInput,
      output: effectiveFullOutput,
      isError:
        phase === 'completed'
          ? Boolean(payload.isError)
          : Boolean(existingTool?.isError || payload.isError),
      status: phase === 'completed' ? 'completed' : 'running',
      ...(parsedDuration !== undefined ? { durationMs: parsedDuration } : {}),
      timestampUnixMs: existingTool?.timestampUnixMs ?? ts,
      activity,
      ...(activity.diffStats ? { diffStats: activity.diffStats } : {}),
      ...(activity.git ? { gitEvent: activity.git } : {}),
      ...(linkedSubagentId ? { linkedSubagentId } : {}),
      ...(parentToolCallId ? { parentToolCallId } : {}),
      ...(recognitionTier ? { recognitionTier } : {}),
      ...(mergedMeta ? { toolMeta: mergedMeta } : {}),
    };

    if (existingToolIdx >= 0) {
      nextItems[existingToolIdx] = nextToolItem;
    } else {
      nextItems.push(nextToolItem);
    }

    const createdUnixMs =
      ts > 0 && cur.createdUnixMs > 0
        ? Math.min(cur.createdUnixMs, ts)
        : cur.createdUnixMs || ts;
    const updatedUnixMs = Math.max(cur.updatedUnixMs || 0, ts);

    return {
      ...cur,
      createdUnixMs,
      updatedUnixMs,
      activities: clampActivities(nextActivities),
      items: clampTimelineItems(nextItems),
    };
  });

  return {
    ...prev,
    latestSeq: nextLatestSeq,
    externalSubagents: nextList,
  };
}

/**
 * 旁路归约带有 `subagentId` 的 `nativeToolUpdated` 帧至对应子代理条目，绝不污染父主时间线（`design/0093`）。
 *
 * @internal
 */
export function applySubagentNativeToolUpdated(
  prev: SessionViewState,
  payload: {
    readonly subagentId: string;
    readonly toolCallId: string;
    readonly nativeExecutionId: string;
    readonly toolMeta: ToolInvocationMeta__Output | null;
    readonly synthetic: boolean;
  },
  nextLatestSeq: string,
  ts: number,
): SessionViewState {
  const subagentId = resolveCanonicalSubagentId(prev, payload.subagentId);
  if (!subagentId || !payload.toolMeta) {
    return { ...prev, latestSeq: nextLatestSeq };
  }
  const cleanTcId = payload.toolCallId.trim();
  const cleanExecId = (payload.nativeExecutionId || payload.toolMeta.nativeExecutionId || '').trim();
  const subTurnId = `subagent-turn-${subagentId}`;
  const incomingMeta = payload.toolMeta;

  const nextList = upsertSubagent(prev.externalSubagents, subagentId, ts, (cur) => {
    const nextItems = [...cur.items];
    let targetIdx = cleanTcId
      ? nextItems.findIndex((entry) => entry.kind === 'tool_call' && entry.toolCallId === cleanTcId)
      : -1;
    if (targetIdx < 0 && cleanExecId) {
      targetIdx = nextItems.findIndex(
        (entry) =>
          entry.kind === 'tool_call' && entry.toolMeta?.nativeExecutionId === cleanExecId,
      );
    }

    if (targetIdx >= 0) {
      const existing = nextItems[targetIdx] as ToolCallTimelineItem;
      const mergedMeta = mergeToolInvocationMeta(existing.toolMeta, incomingMeta);
      const nextStatus =
        existing.status !== 'running'
          ? existing.status
          : mergedMeta?.phase === 'NATIVE_TOOL_PHASE_CANCELLED'
            ? 'aborted'
            : mergedMeta?.phase === 'NATIVE_TOOL_PHASE_SUCCEEDED' ||
                mergedMeta?.phase === 'NATIVE_TOOL_PHASE_FAILED' ||
                mergedMeta?.phase === 'NATIVE_TOOL_PHASE_DENIED'
              ? 'completed'
              : existing.status;
      const nextIsError =
        existing.status !== 'running'
          ? existing.isError
          : mergedMeta?.phase === 'NATIVE_TOOL_PHASE_FAILED' ||
              mergedMeta?.phase === 'NATIVE_TOOL_PHASE_DENIED'
            ? true
            : existing.isError;
      nextItems[targetIdx] = {
        ...existing,
        status: nextStatus,
        isError: nextIsError,
        ...(mergedMeta ? { toolMeta: mergedMeta } : {}),
      };
      return {
        ...cur,
        updatedUnixMs: Math.max(cur.updatedUnixMs || 0, ts),
        items: clampTimelineItems(nextItems),
      };
    }

    if (!payload.synthetic) {
      return cur;
    }

    const syntheticTcId = cleanTcId || cleanExecId || `synthetic-${ts}`;
    const toolName = incomingMeta.canonicalName || incomingMeta.nativeAction || 'native_tool';
    const activity = classifyActivityStep(toolName, '', '', prev.currentRepoContext);
    const phase = incomingMeta.phase;
    const status: ToolCallTimelineItem['status'] =
      phase === 'NATIVE_TOOL_PHASE_CANCELLED'
        ? 'aborted'
        : phase === 'NATIVE_TOOL_PHASE_SUCCEEDED' ||
            phase === 'NATIVE_TOOL_PHASE_FAILED' ||
            phase === 'NATIVE_TOOL_PHASE_DENIED'
          ? 'completed'
          : 'running';
    const isError =
      phase === 'NATIVE_TOOL_PHASE_FAILED' || phase === 'NATIVE_TOOL_PHASE_DENIED';
    const syntheticItem: ToolCallTimelineItem = {
      id: `sub-tool-${subagentId}-${syntheticTcId}`,
      kind: 'tool_call',
      turnId: subTurnId,
      toolCallId: syntheticTcId,
      toolName,
      inputJson: '',
      output: '',
      isError,
      status,
      timestampUnixMs: ts,
      activity,
      toolMeta: incomingMeta,
    };
    nextItems.push(syntheticItem);
    const nextActivities: ExternalSubagentActivityStep[] = [
      ...cur.activities,
      {
        id: `tool-${syntheticTcId}`,
        kind: 'tool_call',
        toolCallId: syntheticTcId,
        toolName,
        label: toolName,
        status: status === 'running' ? 'running' : 'completed',
        isError,
        timestampUnixMs: ts,
      },
    ];
    return {
      ...cur,
      updatedUnixMs: Math.max(cur.updatedUnixMs || 0, ts),
      activities: clampActivities(nextActivities),
      items: clampTimelineItems(nextItems),
    };
  });

  return {
    ...prev,
    latestSeq: nextLatestSeq,
    externalSubagents: nextList,
  };
}

/**
 * 辅助判断快照 `recentEvents` 中的事件帧是否归属外部子代理更新或子代理隔离流。
 *
 * @internal
 */
export function isExternalSubagentFrame(frame: SessionServerFrame__Output): boolean {
  if (frame.event === 'subagentUpdated' || frame.event === 'subagentMessage') {
    return true;
  }
  if (frame.event === 'textDelta' && Boolean(frame.textDelta?.subagentId)) return true;
  if (frame.event === 'thinkingDelta' && Boolean(frame.thinkingDelta?.subagentId)) return true;
  if (frame.event === 'toolCallStarted' && Boolean(frame.toolCallStarted?.subagentId)) return true;
  if (frame.event === 'toolCallDelta' && Boolean(frame.toolCallDelta?.subagentId)) return true;
  if (frame.event === 'toolCallCompleted' && Boolean(frame.toolCallCompleted?.subagentId)) return true;
  if (frame.event === 'nativeToolUpdated' && Boolean(frame.nativeToolUpdated?.subagentId)) return true;
  return false;
}

// ==============================
// 公开只读子代理对话回合构造辅助
// ==============================

/**
 * 将外部子代理（L1/L2）或其父委派工具调用（L3）构造为标准 {@link TimelineTurn}，
 * 以便只读子代理对话视图 100% 复用主对话的 `<MessageTurn />` 组件渲染。
 */
export function buildSubagentTimelineTurn(params: {
  readonly subagentId: string;
  readonly externalSubagent?: ExternalSubagentState | null;
  readonly parentTool?: ToolCallTimelineItem | null;
  readonly isParentTurnRunning?: boolean;
}): TimelineTurn {
  const { subagentId, externalSubagent, parentTool, isParentTurnRunning = false } = params;
  const turnId = `subagent-turn-${subagentId}`;
  const rawState = (externalSubagent?.state || '').trim().toLowerCase();
  const isRunning =
    rawState === 'running' ||
    rawState === 'in_progress' ||
    rawState === 'pending' ||
    rawState === 'active' ||
    rawState === 'starting' ||
    rawState === 'requires_action' ||
    (!externalSubagent &&
      (parentTool?.status === 'running' ||
        (parentTool != null &&
          !parentTool.isError &&
          isParentTurnRunning &&
          isAsyncSubagentSpawnTool(parentTool.toolName, parentTool.inputJson))));
  const status: TimelineTurn['status'] = isRunning
    ? 'running'
    : rawState === 'cancelled'
      ? 'aborted'
      : rawState === 'failed' || rawState === 'error' || parentTool?.isError
        ? 'failed'
        : 'completed';

  const startedUnixMs =
    externalSubagent?.createdUnixMs || parentTool?.timestampUnixMs || Date.now();
  const settledUnixMs = isRunning
    ? undefined
    : externalSubagent?.updatedUnixMs || parentTool?.timestampUnixMs || startedUnixMs;

  const subItems: TimelineItem[] = [...(externalSubagent?.items ?? [])];
  const promptText = (
    parentTool?.activity.subagent?.prompt ||
    externalSubagent?.description ||
    ''
  ).trim();

  // 若子代理流尚未包含首条指令消息，将委派 Prompt 作为只读对话的起始任务块，复用主对话用户消息卡片视觉。
  const hasLeadingUser = subItems.length > 0 && subItems[0].kind === 'user';
  if (promptText && !hasLeadingUser) {
    subItems.unshift({
      id: `sub-prompt-${subagentId}`,
      kind: 'user',
      turnId,
      text: promptText,
      timestampUnixMs: startedUnixMs,
    });
  }

  // 若子代理流尚无独立助手正文（例如 L3 工具实时输出增量 / 同步返回，或仅输出了工具调用与思考步骤但总结在父工具返回中），
  // 及时将 latestText 或 parentTool.output 补充为可读正文，避免运行中只剩发送指令或完成后缺失总结。
  const hasAssistantBody = subItems.some((entry) => entry.kind === 'assistant');
  if (!hasAssistantBody) {
    const fallbackText =
      externalSubagent?.latestText?.trim() || extractFallbackResultMarkdown(parentTool?.output || '');
    if (fallbackText) {
      subItems.push({
        id: `sub-result-${subagentId}`,
        kind: 'assistant',
        turnId,
        text: fallbackText,
        timestampUnixMs: settledUnixMs ?? externalSubagent?.updatedUnixMs ?? parentTool?.timestampUnixMs ?? startedUnixMs,
      });
    }
  }

  return {
    turnId,
    status,
    items: subItems,
    startedUnixMs,
    ...(settledUnixMs !== undefined ? { settledUnixMs } : {}),
  };
}

function extractFallbackResultMarkdown(rawOutput: string): string {
  const trimmed = (rawOutput || '').trim();
  if (!trimmed) return '';
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      const directText = [
        rec.summary,
        rec.result,
        rec.message,
        rec.output,
        rec.text,
        rec.progress,
        rec.content,
        rec.detail,
        rec.error,
      ].find((v): v is string => typeof v === 'string' && v.trim().length > 0);
      if (directText) return directText.trim();
      const keys = Object.keys(rec);
      const onlyMeta =
        keys.length > 0 &&
        keys.every((k) =>
          /^(?:conversationId|conversation_id|subagentId|subagent_id|sessionId|session_id|subSessionId|agentId|agent_id|status|accepted|started|ok)$/i.test(
            k,
          ),
        );
      if (onlyMeta) {
        return '';
      }
      return `\`\`\`json\n${JSON.stringify(parsed, null, 2)}\n\`\`\``;
    }
  } catch {
    // 非 JSON 文本原样按 Markdown 展示
  }
  return trimmed;
}

export { parseTimestamp };
