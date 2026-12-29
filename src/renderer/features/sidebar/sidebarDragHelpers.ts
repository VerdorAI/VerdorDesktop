/**
 * `[Renderer]` 侧边栏组件实体淡化拖拽重排纯算法、顺序归并与物理风阻姿态适配模块。
 *
 * @remarks
 * 本模块不依赖 React 渲染树，负责：
 * - **无抖动落点计算**：基于非拖拽兄弟项的真实中点计算置顶重排、跨区置顶/取消置顶与工作区分组重排目标位，
 *   对任意不等高分组与跨区边界在数学上消除往复震荡（ping-pong）；
 * - **跨视角顺序归并**：在多设备聚焦、搜索过滤或单组局部重排时，仅置换当前可见条目槽位，
 *   完整保留其他设备或隐藏分组的既有顺序；
 * - **物理拖拽手感复用**：直接复用 `@/components/label-drag/physics` 的风阻摇曳与支点算法，
 *   为宽幅侧栏实体卡片施加克制倾角比例（`±8.5°`），避免宽卡片过度甩动。
 */

import {
  computeSwayTransformOrigin,
  computeWindSwayState,
  type WindSwayInput,
  type WindSwayOutput,
} from '@/components/label-drag/physics';
import { parseScopedSessionKey } from '@/stores/ui.store';
import type { SidebarSectionId, SidebarSectionKind } from './projectTreeHelpers';

// ==============================
// 导出公共类型契约
// ==============================

/** 侧边栏拖拽实体类别：对话卡片或项目/工作区分组头。 */
export type SidebarDragKind = 'session' | 'workspace';

/** 对话卡片拖拽过程中的实时落点意图。 */
export type SidebarSessionDragIntent = 'reorder' | 'pin' | 'unpin' | 'none';

/** 单条置顶对话在虚拟列表中的垂直几何度量。 */
export interface SidebarPinnedRowGeometry {
  /** 跨设备唯一复合身份键（`${nodeId}::${sessionId}` 或裸 `sessionId`）。 */
  readonly scopedKey: string;
  /** 虚拟列表槽位行键（分组视图为 `${sectionId}::${scopedKey}`）。 */
  readonly rowKey: string;
  /** 相对列表内容容器顶部的偏移像素。 */
  readonly top: number;
  /** 单行占高（含行间距）。 */
  readonly height: number;
}

/** 单个工作区/兜底分组在虚拟列表中的垂直几何范围。 */
export interface SidebarSectionGeometry {
  readonly id: SidebarSectionId;
  readonly kind: SidebarSectionKind;
  readonly top: number;
  readonly height: number;
  /** 分组标题行底沿相对列表顶部的偏移像素（用于空置顶分组拖入组头置顶首条对话）。 */
  readonly headerBottom?: number;
}

/** 置顶区（含跨区置顶/取消置顶）实时落点判定结果。 */
export interface SidebarPinnedDropTarget {
  readonly intent: SidebarSessionDragIntent;
  /** 在置顶列表中的目标 0-based 插入下标；`unpin` 或 `none` 时为 `-1`。 */
  readonly insertIndex: number;
  /** 对应的可见置顶复合键预览序列。 */
  readonly nextVisibleKeys: readonly string[];
}

/** 工作区/兜底分组最小排序接口（供 `buildSidebarWorkspaceSections` 复用）。 */
export interface OrderableWorkspaceSection {
  readonly id: SidebarSectionId;
  readonly kind?: SidebarSectionKind;
}

// ==============================
// 私有常量与身份匹配辅助
// ==============================

/** 宽幅侧栏实体组件相对迷你纸签的摇曳倾角缩放系数与上限。 */
const SIDEBAR_CARD_SWAY_ROTATE_FACTOR = 0.36;
const SIDEBAR_CARD_SWAY_MAX_ROTATE_DEG = 8.5;
const SIDEBAR_CARD_SWAY_SKEW_FACTOR = 0.35;
const SIDEBAR_CARD_SWAY_MAX_SKEW_DEG = 1.5;
const SIDEBAR_CARD_LIFT_SCALE = 1.024;
const SIDEBAR_CARD_ARMED_SCALE = 1.015;

/** 拖入置顶区底沿的向下容差（px），让用户拖近置顶底沿即可顺滑吸纳。 */
const PIN_ZONE_ENTER_PAD_PX = 18;
/** 拖出置顶区底沿触发取消置顶的向下阈值（px），防止贴底重排时误触发取消置顶。 */
const PIN_ZONE_EXIT_PAD_PX = 16;

function matchesPinnedEntry(entry: string, canonicalKey: string): boolean {
  if (entry === canonicalKey) return true;
  const parsedCanonical = parseScopedSessionKey(canonicalKey);
  const parsedEntry = parseScopedSessionKey(entry);
  // 仅当一方为裸 sessionId 且未绑定其他节点时视为同会话旧格式键，严禁跨节点误匹配。
  if (parsedEntry.nodeId && parsedCanonical.nodeId && parsedEntry.nodeId !== parsedCanonical.nodeId) {
    return false;
  }
  return Boolean(
    parsedCanonical.sessionId &&
      parsedEntry.sessionId === parsedCanonical.sessionId &&
      (!parsedEntry.nodeId || !parsedCanonical.nodeId),
  );
}

/**
 * 提取多设备工作区分组键 `ws:${nodeId}::${wsId}` 对应的无节点裸键 `ws:${wsId}`，用于跨形态顺序回退匹配。
 */
export function extractBareWorkspaceSectionId(sectionId: string): string | null {
  if (!sectionId.startsWith('ws:')) return null;
  const body = sectionId.slice(3);
  const sep = body.indexOf('::');
  if (sep <= 0) return null;
  const bareId = body.slice(sep + 2).trim();
  return bareId ? `ws:${bareId}` : null;
}

// ==============================
// 导出纯函数：跨视角顺序归并与工作区排序
// ==============================

/**
 * 按用户自定义拖拽顺序排列「分组」视图中的工作区与兜底分组。
 *
 * @remarks
 * - `customOrder` 为空时 100% 保持上游默认权重顺序；
 * - 已有自定义顺序时，新出现的未排位工作区默认插入在最后一个已排位工作区之后、尾部兜底组之前，
 *   避免新建工作区意外落到「自由对话」下方。
 */
export function orderWorkspaceSectionsByCustomOrder<
  W extends OrderableWorkspaceSection,
  F extends OrderableWorkspaceSection = W,
>(
  workspaceSections: readonly W[],
  fallbackSections: readonly F[],
  customOrder: readonly string[] = [],
): Array<W | F> {
  if (customOrder.length === 0) {
    return [...workspaceSections, ...fallbackSections];
  }

  const rankById = new Map<string, number>();
  customOrder.forEach((rawId, index) => {
    const id = rawId.trim();
    if (!id) return;
    if (!rankById.has(id)) {
      rankById.set(id, index);
    }
    // 仅当持久化键本身为无节点裸键（不含 `::`）时充当跨设备回退，严禁让 `ws:node1::x` 污染 `ws:node2::x`。
    if (!id.includes('::')) {
      const bare = extractBareWorkspaceSectionId(id);
      if (bare && !rankById.has(bare)) {
        rankById.set(bare, index);
      }
    }
  });

  const lookupRank = (sectionId: string): number | undefined => {
    const exact = rankById.get(sectionId);
    if (exact !== undefined) return exact;
    const bare = extractBareWorkspaceSectionId(sectionId);
    return bare ? rankById.get(bare) : undefined;
  };

  const ranked: Array<{
    readonly section: W | F;
    readonly rank: number;
    readonly isWorkspace: boolean;
  }> = [];
  const unrankedWorkspaces: W[] = [];
  const unrankedFallbacks: F[] = [];

  for (const section of workspaceSections) {
    const rank = lookupRank(section.id);
    if (rank !== undefined) {
      ranked.push({ section, rank, isWorkspace: true });
    } else {
      unrankedWorkspaces.push(section);
    }
  }
  for (const section of fallbackSections) {
    const rank = lookupRank(section.id);
    if (rank !== undefined) {
      ranked.push({ section, rank, isWorkspace: false });
    } else {
      unrankedFallbacks.push(section);
    }
  }

  if (ranked.length === 0) {
    return [...workspaceSections, ...fallbackSections];
  }

  ranked.sort((a, b) => a.rank - b.rank);

  const result: Array<W | F> = [];
  let lastRankedWorkspaceIdx = -1;
  for (let i = 0; i < ranked.length; i += 1) {
    if (ranked[i]!.isWorkspace) {
      lastRankedWorkspaceIdx = i;
    }
  }

  if (lastRankedWorkspaceIdx < 0) {
    // 仅有兜底组存在自定义顺序时，未排位工作区优先放在其上方（或跟随默认自然位置）。
    result.push(...unrankedWorkspaces);
    for (const entry of ranked) {
      result.push(entry.section);
    }
  } else {
    for (let i = 0; i < ranked.length; i += 1) {
      result.push(ranked[i]!.section);
      if (i === lastRankedWorkspaceIdx && unrankedWorkspaces.length > 0) {
        result.push(...unrankedWorkspaces);
      }
    }
  }
  result.push(...unrankedFallbacks);
  return result;
}

/**
 * 将当前视角内重排/新增/移除后的可见置顶序列归并回全局 `pinnedSessionIds`。
 *
 * @remarks
 * 完整保留其他设备、搜索过滤外或其他工作区分组中不可见的置顶项既有位置，
 * 同时自动清理与规范复合键重复的旧裸 `sessionId` 条目并物化来自服务端 `session.pinned` 的隐式置顶项。
 */
export function mergeVisiblePinnedOrder(
  currentPinnedIds: readonly string[],
  visibleBeforeKeys: readonly string[],
  visibleAfterKeys: readonly string[],
): string[] {
  const afterUnique: string[] = [];
  const afterSeen = new Set<string>();
  for (const raw of visibleAfterKeys) {
    const k = raw.trim();
    if (!k || afterSeen.has(k)) continue;
    afterSeen.add(k);
    afterUnique.push(k);
  }

  const beforeUnique: string[] = [];
  const beforeSeen = new Set<string>();
  for (const raw of visibleBeforeKeys) {
    const k = raw.trim();
    if (!k || beforeSeen.has(k)) continue;
    beforeSeen.add(k);
    beforeUnique.push(k);
  }

  const removedKeys = beforeUnique.filter((k) => !afterSeen.has(k));
  const survivingBeforeKeys = beforeUnique.filter((k) => afterSeen.has(k));
  const afterOrderSet = new Set(afterUnique);

  // 第 1 步：遍历全局列表，剥离已取消置顶项及重复旧键，并标记当前可见保留项所占槽位。
  const slots: Array<{ readonly isVisibleSlot: boolean; readonly key: string }> = [];
  const consumedVisibleKeys = new Set<string>();

  for (const raw of currentPinnedIds) {
    const entry = raw.trim();
    if (!entry) continue;
    if (removedKeys.some((rk) => matchesPinnedEntry(entry, rk))) {
      continue;
    }
    const matchedSurviving = survivingBeforeKeys.find((sk) => matchesPinnedEntry(entry, sk));
    if (matchedSurviving) {
      if (consumedVisibleKeys.has(matchedSurviving)) {
        continue;
      }
      consumedVisibleKeys.add(matchedSurviving);
      slots.push({ isVisibleSlot: true, key: matchedSurviving });
      continue;
    }
    // 若某项是刚跨区插入的新置顶项，先移除其历史残留副本，待下方按精确落点插入。
    if (afterUnique.some((ak) => !beforeSeen.has(ak) && matchesPinnedEntry(entry, ak))) {
      continue;
    }
    slots.push({ isVisibleSlot: false, key: entry });
  }

  // 第 2 步：用可见重排结果回填既有可见槽位（仅针对原本已在全局表中的可见项，保持隐藏项相对位置不动）。
  const rankedExistingInAfter = afterUnique.filter((k) => consumedVisibleKeys.has(k));
  let existingCursor = 0;
  const merged: string[] = [];
  for (const slot of slots) {
    if (slot.isVisibleSlot) {
      const replacement = rankedExistingInAfter[existingCursor];
      if (replacement !== undefined) {
        merged.push(replacement);
        existingCursor += 1;
      }
    } else {
      merged.push(slot.key);
    }
  }

  // 第 3 步：将新增置顶项或来自服务端隐式置顶的可见项按精确相邻关系锚定插入。
  const unplaced = afterUnique.filter((k) => !consumedVisibleKeys.has(k));
  if (unplaced.length > 0) {
    for (let i = 0; i < afterUnique.length; i += 1) {
      const key = afterUnique[i]!;
      if (merged.includes(key)) continue;

      // 优先紧贴在它之前的最近已落位可见兄弟之后插入
      let inserted = false;
      for (let prevIdx = i - 1; prevIdx >= 0; prevIdx -= 1) {
        const prevKey = afterUnique[prevIdx]!;
        const anchorIdx = merged.indexOf(prevKey);
        if (anchorIdx >= 0) {
          merged.splice(anchorIdx + 1, 0, key);
          inserted = true;
          break;
        }
      }
      if (inserted) continue;

      // 若位于可见列表最前，紧贴在它之后的最近已落位可见兄弟之前插入
      for (let nextIdx = i + 1; nextIdx < afterUnique.length; nextIdx += 1) {
        const nextKey = afterUnique[nextIdx]!;
        const anchorIdx = merged.indexOf(nextKey);
        if (anchorIdx >= 0) {
          merged.splice(anchorIdx, 0, key);
          inserted = true;
          break;
        }
      }
      if (!inserted) {
        // 当前视角原本无置顶项时，新置顶条目默认落于最前。
        merged.unshift(key);
      }
    }
  }

  // 第 4 步：最终保序去重，确保与可见结果完全一致且无裸键脏重复。
  const finalResult: string[] = [];
  const finalSeen = new Set<string>();
  for (const entry of merged) {
    if (finalSeen.has(entry)) continue;
    // 若最终列表已包含某会话的规范复合键，则跳过同会话的裸 ID 残留。
    if (!afterOrderSet.has(entry) && afterUnique.some((ak) => ak !== entry && matchesPinnedEntry(entry, ak))) {
      continue;
    }
    finalSeen.add(entry);
    finalResult.push(entry);
  }
  return finalResult;
}

/**
 * 将当前视角内重排后的工作区/兜底分组 ID 序列归并回全局 `sidebarWorkspaceOrder`。
 */
export function mergeVisibleWorkspaceOrder(
  currentOrder: readonly string[],
  visibleBeforeIds: readonly string[],
  visibleAfterIds: readonly string[],
): string[] {
  const afterUnique: string[] = [];
  const afterSeen = new Set<string>();
  for (const raw of visibleAfterIds) {
    const id = raw.trim();
    if (!id || afterSeen.has(id)) continue;
    afterSeen.add(id);
    afterUnique.push(id);
  }
  if (currentOrder.length === 0) {
    return afterUnique;
  }

  const beforeSet = new Set(visibleBeforeIds.map((id) => id.trim()).filter(Boolean));
  const matchesVisible = (entry: string): string | null => {
    if (beforeSet.has(entry)) return entry;
    const bareEntry = extractBareWorkspaceSectionId(entry) ?? entry;
    for (const candidate of beforeSet) {
      if (candidate === entry) return candidate;
      const bareCandidate = extractBareWorkspaceSectionId(candidate);
      if (bareCandidate && bareCandidate === bareEntry && !entry.includes('::')) {
        return candidate;
      }
    }
    return null;
  };

  const slots: Array<{ readonly isVisibleSlot: boolean; readonly id: string }> = [];
  const consumedVisible = new Set<string>();
  for (const raw of currentOrder) {
    const entry = raw.trim();
    if (!entry) continue;
    const matched = matchesVisible(entry);
    if (matched) {
      if (consumedVisible.has(matched)) continue;
      consumedVisible.add(matched);
      slots.push({ isVisibleSlot: true, id: matched });
    } else {
      slots.push({ isVisibleSlot: false, id: entry });
    }
  }

  const rankedExisting = afterUnique.filter((id) => consumedVisible.has(id));
  let cursor = 0;
  const merged: string[] = [];
  for (const slot of slots) {
    if (slot.isVisibleSlot) {
      const replacement = rankedExisting[cursor];
      if (replacement !== undefined) {
        merged.push(replacement);
        cursor += 1;
      }
    } else {
      merged.push(slot.id);
    }
  }

  // 插入原本尚未登记在全局自定义顺序中的可见分组
  for (let i = 0; i < afterUnique.length; i += 1) {
    const id = afterUnique[i]!;
    if (merged.includes(id)) continue;
    let inserted = false;
    for (let prevIdx = i - 1; prevIdx >= 0; prevIdx -= 1) {
      const anchorIdx = merged.indexOf(afterUnique[prevIdx]!);
      if (anchorIdx >= 0) {
        merged.splice(anchorIdx + 1, 0, id);
        inserted = true;
        break;
      }
    }
    if (inserted) continue;
    for (let nextIdx = i + 1; nextIdx < afterUnique.length; nextIdx += 1) {
      const anchorIdx = merged.indexOf(afterUnique[nextIdx]!);
      if (anchorIdx >= 0) {
        merged.splice(anchorIdx, 0, id);
        inserted = true;
        break;
      }
    }
    if (!inserted) {
      merged.push(id);
    }
  }

  return merged;
}

// ==============================
// 导出纯函数：无震荡拖拽落点判定
// ==============================

/**
 * 在「状态 / 对话」视图下计算拖拽会话的置顶区重排、跨区置顶或跨区取消置顶落点。
 */
export function computeStatusPinnedDropTarget(params: {
  readonly pointerListY: number;
  readonly pinnedRows: readonly SidebarPinnedRowGeometry[];
  readonly draggingScopedKey: string;
  readonly wasOriginallyPinned: boolean;
  /** 当原本无置顶区且用户拖入顶部「拖到此处置顶」落槽时传入 `true`。 */
  readonly overEmptyPinDropZone?: boolean;
}): SidebarPinnedDropTarget {
  const {
    pointerListY,
    pinnedRows,
    draggingScopedKey,
    wasOriginallyPinned,
    overEmptyPinDropZone = false,
  } = params;

  const baseKeys = pinnedRows.map((row) => row.scopedKey);

  // 场景 A：当前尚无已置顶分组（仅支持从下方拖入顶部落槽触发置顶）
  if (pinnedRows.length === 0) {
    if (!wasOriginallyPinned && overEmptyPinDropZone) {
      return {
        intent: 'pin',
        insertIndex: 0,
        nextVisibleKeys: [draggingScopedKey],
      };
    }
    return {
      intent: 'none',
      insertIndex: -1,
      nextVisibleKeys: baseKeys,
    };
  }

  const lastRow = pinnedRows[pinnedRows.length - 1]!;
  const pinnedBottomY = lastRow.top + lastRow.height;

  // 场景 B：原本已置顶的会话
  if (wasOriginallyPinned) {
    if (pointerListY > pinnedBottomY + PIN_ZONE_EXIT_PAD_PX) {
      return {
        intent: 'unpin',
        insertIndex: -1,
        nextVisibleKeys: baseKeys.filter((k) => k !== draggingScopedKey),
      };
    }
    const others = pinnedRows.filter((row) => row.scopedKey !== draggingScopedKey);
    let insertIndex = 0;
    for (const row of others) {
      if (pointerListY > row.top + row.height / 2) {
        insertIndex += 1;
      }
    }
    const nextVisibleKeys = others.map((row) => row.scopedKey);
    nextVisibleKeys.splice(insertIndex, 0, draggingScopedKey);
    return {
      intent: 'reorder',
      insertIndex,
      nextVisibleKeys,
    };
  }

  // 场景 C：原本未置顶的会话，拖入已置顶区域任意位置即可按落点置顶
  if (pointerListY <= pinnedBottomY + PIN_ZONE_ENTER_PAD_PX) {
    const others = pinnedRows.filter((row) => row.scopedKey !== draggingScopedKey);
    let insertIndex = 0;
    for (const row of others) {
      if (pointerListY > row.top + row.height / 2) {
        insertIndex += 1;
      }
    }
    const nextVisibleKeys = others.map((row) => row.scopedKey);
    nextVisibleKeys.splice(insertIndex, 0, draggingScopedKey);
    return {
      intent: 'pin',
      insertIndex,
      nextVisibleKeys,
    };
  }

  return {
    intent: 'none',
    insertIndex: -1,
    nextVisibleKeys: baseKeys.filter((k) => k !== draggingScopedKey),
  };
}

/**
 * 在「分组（分项目）」视图单个分组内计算置顶会话拖拽重排与跨区置顶/取消置顶落点。
 */
export function computeWorkspaceSectionPinnedDropTarget(params: {
  readonly pointerListY: number;
  readonly pinnedRowsInSection: readonly SidebarPinnedRowGeometry[];
  readonly sectionTopY: number;
  /** 分组标题行底沿偏移（px），当本组尚无置顶项时用于判定拖入组头置顶首条对话。 */
  readonly sectionHeaderBottomY?: number;
  readonly draggingScopedKey: string;
  readonly wasOriginallyPinned: boolean;
}): SidebarPinnedDropTarget {
  const {
    pointerListY,
    pinnedRowsInSection,
    sectionTopY,
    sectionHeaderBottomY = sectionTopY + 26,
    draggingScopedKey,
    wasOriginallyPinned,
  } = params;

  const baseKeys = pinnedRowsInSection.map((row) => row.scopedKey);
  if (pinnedRowsInSection.length === 0) {
    // 该分组尚无置顶项时，支持将组内未置顶对话上拖至本组标题区置顶为首条。
    if (
      !wasOriginallyPinned &&
      pointerListY >= sectionTopY - 6 &&
      pointerListY <= sectionHeaderBottomY
    ) {
      return {
        intent: 'pin',
        insertIndex: 0,
        nextVisibleKeys: [draggingScopedKey],
      };
    }
    return {
      intent: 'none',
      insertIndex: -1,
      nextVisibleKeys: baseKeys,
    };
  }

  const lastRow = pinnedRowsInSection[pinnedRowsInSection.length - 1]!;
  const pinnedBottomY = lastRow.top + lastRow.height;

  if (wasOriginallyPinned) {
    if (pointerListY > pinnedBottomY + PIN_ZONE_EXIT_PAD_PX) {
      return {
        intent: 'unpin',
        insertIndex: -1,
        nextVisibleKeys: baseKeys.filter((k) => k !== draggingScopedKey),
      };
    }
    const others = pinnedRowsInSection.filter((row) => row.scopedKey !== draggingScopedKey);
    let insertIndex = 0;
    for (const row of others) {
      if (pointerListY > row.top + row.height / 2) {
        insertIndex += 1;
      }
    }
    const nextVisibleKeys = others.map((row) => row.scopedKey);
    nextVisibleKeys.splice(insertIndex, 0, draggingScopedKey);
    return {
      intent: 'reorder',
      insertIndex,
      nextVisibleKeys,
    };
  }

  // 分组视图中未置顶首行紧贴置顶末行（零组头间隔），严格要求指针真实越过置顶底沿向上进入置顶区，防点击手滑误置顶。
  if (pointerListY >= sectionTopY - 8 && pointerListY <= pinnedBottomY) {
    const others = pinnedRowsInSection.filter((row) => row.scopedKey !== draggingScopedKey);
    let insertIndex = 0;
    for (const row of others) {
      if (pointerListY > row.top + row.height / 2) {
        insertIndex += 1;
      }
    }
    const nextVisibleKeys = others.map((row) => row.scopedKey);
    nextVisibleKeys.splice(insertIndex, 0, draggingScopedKey);
    return {
      intent: 'pin',
      insertIndex,
      nextVisibleKeys,
    };
  }

  return {
    intent: 'none',
    insertIndex: -1,
    nextVisibleKeys: baseKeys.filter((k) => k !== draggingScopedKey),
  };
}

/**
 * 基于非拖拽分组真实中点计算工作区分组重排目标下标（对任意不等高分组数学无震荡）。
 */
export function computeWorkspaceSectionReorderTarget(
  pointerListY: number,
  sections: readonly SidebarSectionGeometry[],
  draggingSectionId: SidebarSectionId,
): readonly SidebarSectionId[] {
  const others = sections.filter((section) => section.id !== draggingSectionId);
  let insertIndex = 0;
  for (const section of others) {
    if (pointerListY > section.top + section.height / 2) {
      insertIndex += 1;
    }
  }
  const nextOrder = others.map((section) => section.id);
  nextOrder.splice(insertIndex, 0, draggingSectionId);
  return nextOrder;
}

// ==============================
// 导出物理拖拽感复用与实体节点克隆净化辅助
// ==============================

export { computeSwayTransformOrigin };

/**
 * 复用 `label-drag/physics.ts` 空气阻力 + 自然微风引擎，并为宽幅侧栏实体组件收敛安全倾角。
 */
export function computeSidebarCardSwayState(input: WindSwayInput): WindSwayOutput {
  const base = computeWindSwayState(input);
  if (input.effectiveMode !== 'full') {
    return base;
  }
  const rotateDeg = Math.max(
    -SIDEBAR_CARD_SWAY_MAX_ROTATE_DEG,
    Math.min(SIDEBAR_CARD_SWAY_MAX_ROTATE_DEG, base.rotateDeg * SIDEBAR_CARD_SWAY_ROTATE_FACTOR),
  );
  const skewXDeg = Math.max(
    -SIDEBAR_CARD_SWAY_MAX_SKEW_DEG,
    Math.min(SIDEBAR_CARD_SWAY_MAX_SKEW_DEG, base.skewXDeg * SIDEBAR_CARD_SWAY_SKEW_FACTOR),
  );
  return {
    rotateDeg,
    skewXDeg,
    scale: input.isOverDropZone ? SIDEBAR_CARD_ARMED_SCALE : SIDEBAR_CARD_LIFT_SCALE,
    liftIntensity: base.liftIntensity,
  };
}

/**
 * 克隆真实侧栏组件 DOM 作为淡化拖拽实体：
 * - 剔除所有 `id`、悬停操作按钮组与组头快捷按钮，避免重复 ID 或残影控件；
 * - 保持组件原本的品牌图标、标题、项目微标与标签排印 100% 原样呈现。
 */
export function sanitizeSidebarDragClone(sourceEl: HTMLElement): HTMLElement {
  const clone = sourceEl.cloneNode(true) as HTMLElement;
  clone.removeAttribute('id');
  clone.removeAttribute('data-hover-session-id');
  clone.removeAttribute('data-hover-session-key');
  clone.removeAttribute('data-hover-row-key');
  clone.removeAttribute('data-sidebar-drag-source');
  clone.removeAttribute('data-sidebar-drag-unpinning');
  clone.removeAttribute('data-kb-focus');
  clone.removeAttribute('data-actions-active');
  clone.setAttribute('aria-hidden', 'true');
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  clone.querySelectorAll('[data-kb-focus], [data-actions-active]').forEach((el) => {
    el.removeAttribute('data-kb-focus');
    el.removeAttribute('data-actions-active');
  });
  clone
    .querySelectorAll(
      '[data-slot="session-hover-actions"], [data-slot="sidebar-workspace-new-chat"], [data-slot="sidebar-earlier-archive-btn"], [data-slot="sidebar-mark-all-read"]',
    )
    .forEach((el) => el.remove());
  clone.querySelectorAll('button, [tabindex]').forEach((el) => {
    el.setAttribute('tabindex', '-1');
  });
  return clone;
}
