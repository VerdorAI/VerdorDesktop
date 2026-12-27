/**
 * `[Renderer]` 会话权威任务与步骤计划（`SessionPlanSnapshot`）槽位归约与水合辅助模块（`design/0075`）。
 *
 * @remarks
 * 本模块仅作为时间线归约器的内部拆分单元（`@internal`），严格按 `(subagentId, planId)` 槽位维护
 * 服务端下发的权威计划列表，执行基于 `uint64`（`BigInt`）`revision` 的单调去重更新，并在无实质变更时
 * 原引用返回（`===`），守护上层 `SessionChatPage.tsx` 的防重渲染边界。
 */

import type {
  PlanUpdatedEvent__Output,
  SessionPlanEntry__Output,
  SessionPlanSnapshot__Output,
} from '@shared/types/index';

// ==============================
// 公开槽位键与修订号比较辅助（@internal）
// ==============================

/**
 * 构造计划快照在单会话内的唯一槽位键（按 `(subagentId, planId)` 隔离主会话与外部子代理计划，`design/0075`）。
 *
 * @internal
 */
export function planSlotKey(subagentId?: string | null, planId?: string | null): string {
  return `${(subagentId ?? '').trim()}\u0000${(planId ?? '').trim()}`;
}

/**
 * 使用 `BigInt` 安全解析 Proto `uint64` 计划修订号字符串；非法值回退为 `0n`。
 *
 * @internal
 */
export function parsePlanRevision(raw?: string | number | null): bigint {
  if (raw === undefined || raw === null || raw === '') return 0n;
  try {
    const val = BigInt(String(raw).trim());
    return val > 0n ? val : 0n;
  } catch {
    return 0n;
  }
}

/**
 * 从快照全量 `plans` 列表按 `(subagentId, planId)` 槽位水合初始计划数组。
 *
 * @remarks
 * 若同一槽位在输入中重复出现，按 `revision` 单调去重保留修订号较高者（相等取后者）。
 *
 * @internal
 * @param incoming - 快照携带的原始计划快照数组
 * @returns 按槽位去重后的只读计划数组
 */
export function hydrateSessionPlans(
  incoming?: readonly SessionPlanSnapshot__Output[] | null,
): readonly SessionPlanSnapshot__Output[] {
  if (!incoming || incoming.length === 0) {
    return [];
  }
  const result: SessionPlanSnapshot__Output[] = [];
  const indexBySlot = new Map<string, number>();

  for (const snap of incoming) {
    if (!snap) continue;
    const key = planSlotKey(snap.subagentId, snap.planId);
    const existingIdx = indexBySlot.get(key);
    if (existingIdx === undefined) {
      indexBySlot.set(key, result.length);
      result.push(snap);
      continue;
    }
    const existing = result[existingIdx]!;
    if (parsePlanRevision(snap.revision) >= parsePlanRevision(existing.revision)) {
      result[existingIdx] = snap;
    }
  }
  return result;
}

/**
 * 将单条 `PlanUpdatedEvent` 增量帧按 `(subagentId, planId)` 槽位与 `revision` 单调去重归约至计划数组。
 *
 * @remarks
 * - 若 `incomingRev < existingRev`，判定为乱序旧帧，原引用返回 `prevPlans`；
 * - 若 `incomingRev === existingRev && existingRev > 0n && !ev.removed`，判定为重复非零修订帧，原引用返回 `prevPlans`；
 * - 若 `ev.removed === true`：存在槽位时将其移除，不存在时原引用返回 `prevPlans`；
 * - 若 `ev.removed === false`：存在槽位时原地替换，不存在时追加新槽位。
 *
 * @internal
 * @param prevPlans - 归约前的计划快照数组
 * @param ev - 服务端推送的 `planUpdated` 事件载荷
 * @returns 更新后的只读计划数组；无变化时严格返回 `prevPlans` 原引用
 */
export function applyPlanUpdatedToPlans(
  prevPlans: readonly SessionPlanSnapshot__Output[],
  ev: PlanUpdatedEvent__Output | null | undefined,
): readonly SessionPlanSnapshot__Output[] {
  if (!ev || !ev.plan) {
    return prevPlans;
  }
  const incoming = ev.plan;
  const targetKey = planSlotKey(incoming.subagentId, incoming.planId);
  const existingIdx = prevPlans.findIndex(
    (item) => planSlotKey(item.subagentId, item.planId) === targetKey,
  );
  const incomingRev = parsePlanRevision(incoming.revision);

  if (existingIdx >= 0) {
    const existing = prevPlans[existingIdx]!;
    const existingRev = parsePlanRevision(existing.revision);
    if (incomingRev < existingRev) {
      return prevPlans;
    }
    if (incomingRev === existingRev && existingRev > 0n && !ev.removed) {
      return prevPlans;
    }
    if (ev.removed) {
      return prevPlans.filter((_, idx) => idx !== existingIdx);
    }
    if (arePlanSnapshotsEqual(existing, incoming)) {
      return prevPlans;
    }
    return prevPlans.map((item, idx) => (idx === existingIdx ? incoming : item));
  }

  if (ev.removed) {
    return prevPlans;
  }
  return [...prevPlans, incoming];
}

/**
 * 在 `watchAttached` 附着事件到达时按 `(subagentId, planId)` 槽位同步权威计划列表。
 *
 * @remarks
 * - 当 `incoming` 非空时：以服务端附着快照按槽位同步，同时保护客户端已收到的更高 `revision`
 *   不被低版本附着帧倒退覆盖；若同步后与 `prevPlans` 逐项等价，则严格原引用返回 `prevPlans`；
 * - 当 `incoming` 为空时：若 `prevPlans` 本身为空直接返回原引用；若客户端此前已观测到服务端计划、
 *   当前无紧随重放帧（`!hasIncomingReplay`）且 `watchLatestSeq` 严格大于本地所有计划修订号，
 *   说明断线期间计划已被服务端清空或回退，收敛为空数组 `[]`；否则保留 `prevPlans` 原引用。
 *
 * @internal
 * @param prevPlans - 附着前的本地计划列表
 * @param incoming - `WatchAttachedEvent.plans` 数组
 * @param options - 附着上下文（服务端通道观测状态、是否存在紧随重放帧、附着最新序号）
 * @returns 同步后的计划列表；无变化时严格返回 `prevPlans` 原引用
 */
export function syncWatchAttachedPlans(
  prevPlans: readonly SessionPlanSnapshot__Output[],
  incoming: readonly SessionPlanSnapshot__Output[] | null | undefined,
  options: {
    readonly hasServerPlans: boolean;
    readonly hasIncomingReplay: boolean;
    readonly watchLatestSeq: string;
  },
): readonly SessionPlanSnapshot__Output[] {
  const dedupedIncoming = hydrateSessionPlans(incoming);

  if (dedupedIncoming.length === 0) {
    if (prevPlans.length === 0) {
      return prevPlans;
    }
    if (!options.hasServerPlans || options.hasIncomingReplay) {
      return prevPlans;
    }
    const watchSeq = parsePlanRevision(options.watchLatestSeq);
    if (watchSeq === 0n) {
      return prevPlans;
    }
    let maxLocalRev = 0n;
    for (const item of prevPlans) {
      const rev = parsePlanRevision(item.revision);
      if (rev > maxLocalRev) {
        maxLocalRev = rev;
      }
    }
    return maxLocalRev > 0n && watchSeq > maxLocalRev ? [] : prevPlans;
  }

  const prevBySlot = new Map<string, SessionPlanSnapshot__Output>();
  for (const item of prevPlans) {
    prevBySlot.set(planSlotKey(item.subagentId, item.planId), item);
  }

  const nextPlans: SessionPlanSnapshot__Output[] = [];
  const seenSlots = new Set<string>();
  for (const snap of dedupedIncoming) {
    const key = planSlotKey(snap.subagentId, snap.planId);
    seenSlots.add(key);
    const existing = prevBySlot.get(key);
    if (existing) {
      const existingRev = parsePlanRevision(existing.revision);
      const incomingRev = parsePlanRevision(snap.revision);
      if (existingRev > incomingRev) {
        nextPlans.push(existing);
        continue;
      }
      if (arePlanSnapshotsEqual(existing, snap)) {
        nextPlans.push(existing);
        continue;
      }
    }
    nextPlans.push(snap);
  }

  const watchSeq = parsePlanRevision(options.watchLatestSeq);
  for (const existing of prevPlans) {
    const key = planSlotKey(existing.subagentId, existing.planId);
    if (seenSlots.has(key)) continue;
    const existingRev = parsePlanRevision(existing.revision);
    if (options.hasIncomingReplay || (watchSeq > 0n && existingRev > watchSeq)) {
      nextPlans.push(existing);
    }
  }

  if (
    nextPlans.length === prevPlans.length &&
    nextPlans.every((item, idx) => item === prevPlans[idx])
  ) {
    return prevPlans;
  }
  return nextPlans;
}

// ==============================
// 私有深等价比较辅助
// ==============================

function arePlanEntriesEqual(
  a: SessionPlanEntry__Output,
  b: SessionPlanEntry__Output,
): boolean {
  if (a === b) return true;
  if (
    a.id !== b.id ||
    a.content !== b.content ||
    a.activeLabel !== b.activeLabel ||
    a.description !== b.description ||
    a.status !== b.status ||
    a.priority !== b.priority ||
    a.owner !== b.owner ||
    a.blockedBy.length !== b.blockedBy.length
  ) {
    return false;
  }
  for (let i = 0; i < a.blockedBy.length; i += 1) {
    if (a.blockedBy[i] !== b.blockedBy[i]) return false;
  }
  return true;
}

function arePlanSnapshotsEqual(
  a: SessionPlanSnapshot__Output,
  b: SessionPlanSnapshot__Output,
): boolean {
  if (a === b) return true;
  if (
    a.planId !== b.planId ||
    a.subagentId !== b.subagentId ||
    a.kind !== b.kind ||
    a.title !== b.title ||
    a.explanation !== b.explanation ||
    a.markdownContent !== b.markdownContent ||
    a.filePath !== b.filePath ||
    a.turnId !== b.turnId ||
    a.revision !== b.revision ||
    a.updatedUnixMs !== b.updatedUnixMs ||
    a.entries.length !== b.entries.length
  ) {
    return false;
  }
  for (let i = 0; i < a.entries.length; i += 1) {
    if (!arePlanEntriesEqual(a.entries[i]!, b.entries[i]!)) {
      return false;
    }
  }
  return true;
}
