/**
 * `[Renderer]` Git 只读提交历史纯 TypeScript 泳道布局算法模块（`design/0070`）。
 *
 * @remarks
 * 本模块不依赖 React、DOM 或 Node 运行时，专责将 `git log --topo-order` / `--date-order`
 * 返回的提交序列自顶向下映射为可跨页无缝续接的泳道节点与上下半行 Bézier 连线描述符：
 * - **上下半行垂直切线不变量**：上半行（`y: 0 -> 22`）仅承载 `'pass'`、`'incoming'` 与 `'merge-in'`，
 *   下半行（`y: 22 -> 44`）仅承载 `'pass'`、`'outgoing'` 与 `'fork-out'`，跨行无缝衔接；
 * - **搜索降级**：`linearMode: true` 时强制单列 `lane = 0`、`maxLane = 0` 且不保留跨行 `activeLanes`；
 * - **槽位复用重着色**：Merge/Octopus 为次父分配新槽（含复用刚释放的 `commitLane`）时，
 *   强制重绑 `laneColors[slot] = nextColorSlot` 防止沿用旧主干颜色；
 * - **渲染钳制**：逻辑 `activeLanes` 保持无损，导出布局坐标统一通过 {@link clampLane}
 *   收拢至 `[0, MAX_RENDERED_LANES - 1]`（第 7 列溢出指示槽），避免圆点被裁出窄栏视口；
 * - **分页截断一致**：仅在 `options?.hasMore === false`（默认 `false`）时把本批仍悬空于 `activeLanes`
 *   的父链所属提交标记为 `isTruncatedParent: true`，确保单次全量调用与多页增量续接逐行严格相等。
 */

import type { GitCommitSummary__Output } from '@shared/types/index';

// ==============================
// 导出布局常量
// ==============================

/** 单条泳道列宽（px），配合 `MAX_RENDERED_LANES = 8` 控制窄栏泳道区总宽紧凑可控。 */
export const LANE_WIDTH = 12;

/** 单条提交行固定高度（px），须与 `@tanstack/react-virtual` `estimateSize` 严格一致。 */
export const ROW_HEIGHT = 44;

/** 常规渲染最大泳道列数（索引 `0..7`；超出部分通过 {@link clampLane} 收拢至第 `7` 列溢出槽）。 */
export const MAX_RENDERED_LANES = 8;

// ==============================
// 导出布局数据类型
// ==============================

/** 提交行内单条 SVG 连线/曲线语义描述符。 */
export interface GraphCurveSegment {
  /** 起点泳道列号（已钳制在 `0..MAX_RENDERED_LANES - 1`）。 */
  readonly fromLane: number;
  /** 终点泳道列号（已钳制在 `0..MAX_RENDERED_LANES - 1`）。 */
  readonly toLane: number;
  /** 语义调色槽号（`0..7`，映射 `--git-lane-0..7`）。 */
  readonly colorSlot: number;
  /** 线段类别：穿行、上直入、上汇入、首父下连、次父分叉下连。 */
  readonly kind: 'pass' | 'incoming' | 'outgoing' | 'merge-in' | 'fork-out';
}

/** 单条提交对应的泳道渲染布局结果。 */
export interface CommitGraphRowLayout {
  /** 提交完整哈希。 */
  readonly hash: string;
  /** 当前提交圆点所在泳道列号（已钳制在 `0..MAX_RENDERED_LANES - 1`）。 */
  readonly lane: number;
  /** 当前提交节点及首父延展线使用的语义调色槽号（`0..7`）。 */
  readonly colorSlot: number;
  /** 本行实际占用的最大泳道列索引（已钳制在 `0..MAX_RENDERED_LANES - 1`）。 */
  readonly maxLane: number;
  /** 是否为多父合并提交（按去重后的父哈希数 `> 1` 判定）。 */
  readonly isMerge: boolean;
  /** 是否为无父节点的根提交。 */
  readonly isRoot: boolean;
  /** 末页仍存在未在本批及后续出现的悬空父哈希时为 `true`（浅克隆/历史截断提示）。 */
  readonly isTruncatedParent: boolean;
  /** 本行需绘制的全部垂直线与 Bézier 曲线段。 */
  readonly segments: readonly GraphCurveSegment[];
}

/** 跨页增量计算泳道时传递的不可变游标状态。 */
export interface GraphCursorState {
  /** 当前正等待匹配的父提交哈希槽位数组（逻辑索引即列号，未钳制）。 */
  readonly activeLanes: readonly (string | null)[];
  /** 各槽位当前绑定的语义调色槽号（`0..7`），与 `activeLanes` 等长。 */
  readonly laneColors: readonly number[];
  /** 下一次分配新分支或次父分叉槽位时使用的循环调色槽号（`0..7`）。 */
  readonly nextColorSlot: number;
}

/** {@link appendCommitsToGraphLayout} 的行为控制选项。 */
export interface AppendGraphLayoutOptions {
  /** 是否仍有后续分页待拉取；仅当显式或默认为 `false` 时判定 `isTruncatedParent`。 */
  readonly hasMore?: boolean;
  /** 是否启用搜索线性降级模式（`true` 时强制 `lane = 0`、`maxLane = 0` 且不泄漏跨行 `activeLanes`）。 */
  readonly linearMode?: boolean;
}

/** {@link appendCommitsToGraphLayout} 返回的新增行布局与可续接游标。 */
export interface AppendGraphLayoutResult {
  /** 本批次提交计算出的行布局列表，与输入 `commits` 一一对应。 */
  readonly layouts: CommitGraphRowLayout[];
  /** 本批次结束后的不可变泳道游标，供下一页直接续算。 */
  readonly cursor: GraphCursorState;
}

/** 布局算法所需的最小提交摘要输入结构（兼容完整 {@link GitCommitSummary__Output}）。 */
export type CommitGraphInput = Pick<GitCommitSummary__Output, 'hash' | 'parentHashes'>;

// ==============================
// 导出纯布局算法函数
// ==============================

/**
 * 将逻辑泳道列索引钳制至可渲染范围 `[0, MAX_RENDERED_LANES - 1]`。
 *
 * @remarks
 * 当并发分支超过 {@link MAX_RENDERED_LANES} 时，所有 `lane >= 8` 的节点与连线均收拢到
 * 第 `7` 列（溢出指示槽），保证提交圆点与文本摘要在窄栏中始终完整可见。
 */
export function clampLane(lane: number): number {
  if (!Number.isFinite(lane) || lane <= 0) {
    return 0;
  }
  return Math.min(Math.trunc(lane), MAX_RENDERED_LANES - 1);
}

/**
 * 构造初始空白泳道游标状态（用于新仓库、切换分支/筛选或刷新重置）。
 */
export function createInitialGraphCursor(): GraphCursorState {
  return {
    activeLanes: [],
    laneColors: [],
    nextColorSlot: 0,
  };
}

/**
 * 从既有 {@link GraphCursorState} 出发，增量计算本批提交的泳道行布局与下一游标状态。
 *
 * @remarks
 * 函数严格保持纯函数与不可变语义，不会修改 `prevState` 及其内部数组。
 *
 * @param prevState - 上一页输出的游标状态（首页传入 {@link createInitialGraphCursor}）
 * @param commits - 当前页按拓扑或时间序排列的提交摘要列表
 * @param options - 分页与搜索降级选项（`hasMore` 默认 `false`，`linearMode` 默认 `false`）
 * @returns 本批提交对应的行布局数组与更新后的不可变游标
 */
export function appendCommitsToGraphLayout(
  prevState: GraphCursorState,
  commits: readonly CommitGraphInput[],
  options?: AppendGraphLayoutOptions,
): AppendGraphLayoutResult {
  const linearMode = Boolean(options?.linearMode);
  const hasMore = options?.hasMore ?? false;

  if (linearMode) {
    const layouts: CommitGraphRowLayout[] = commits.map((commit) => {
      const uniqueParents = dedupeParents(commit.parentHashes);
      return {
        hash: commit.hash,
        lane: 0,
        colorSlot: 0,
        maxLane: 0,
        isMerge: uniqueParents.length > 1,
        isRoot: uniqueParents.length === 0,
        isTruncatedParent: false,
        segments: [],
      };
    });
    return {
      layouts,
      cursor: createInitialGraphCursor(),
    };
  }

  const activeLanes: (string | null)[] = [...prevState.activeLanes];
  const laneColors: number[] = [...prevState.laneColors];
  let nextColorSlot = normalizeColorSlot(prevState.nextColorSlot);

  const layouts: CommitGraphRowLayout[] = [];
  const batchParents: string[][] = [];

  for (const commit of commits) {
    const hash = commit.hash;
    const uniqueParents = dedupeParents(commit.parentHashes);
    const isRoot = uniqueParents.length === 0;
    const isMerge = uniqueParents.length > 1;
    batchParents.push(uniqueParents);

    // 1. 收集所有当前正等待该提交哈希的槽位（可能因多分支汇入存在多个）。
    const incomingLanes: number[] = [];
    for (let i = 0; i < activeLanes.length; i += 1) {
      if (activeLanes[i] === hash) {
        incomingLanes.push(i);
      }
    }

    let commitLane: number;
    let colorSlot: number;
    let hasIncomingTop = false;

    if (incomingLanes.length > 0) {
      commitLane = incomingLanes[0]!;
      colorSlot = normalizeColorSlot(laneColors[commitLane] ?? 0);
      hasIncomingTop = true;
    } else {
      commitLane = findFreeSlot(activeLanes);
      colorSlot = nextColorSlot;
      nextColorSlot = (nextColorSlot + 1) % MAX_RENDERED_LANES;
      ensureSlot(activeLanes, laneColors, commitLane);
      laneColors[commitLane] = colorSlot;
    }

    const segments: GraphCurveSegment[] = [];
    const seenPassClampedLanes = new Set<number>();

    // 2. 记录上半行穿行线（非 commitLane 且未命中当前提交哈希的活跃槽位）。
    for (let i = 0; i < activeLanes.length; i += 1) {
      if (i === commitLane) continue;
      const waitingHash = activeLanes[i];
      if (waitingHash === null || waitingHash === hash) continue;
      const clampedPass = clampLane(i);
      if (seenPassClampedLanes.has(clampedPass)) continue;
      seenPassClampedLanes.add(clampedPass);
      segments.push({
        fromLane: clampedPass,
        toLane: clampedPass,
        colorSlot: normalizeColorSlot(laneColors[i] ?? 0),
        kind: 'pass',
      });
    }

    const clampedCommitLane = clampLane(commitLane);

    // 3. 记录主入边与多路汇入边，并释放其余已汇入槽位。
    if (hasIncomingTop) {
      segments.push({
        fromLane: clampedCommitLane,
        toLane: clampedCommitLane,
        colorSlot,
        kind: 'incoming',
      });
    }
    for (let idx = 1; idx < incomingLanes.length; idx += 1) {
      const mergeLane = incomingLanes[idx]!;
      segments.push({
        fromLane: clampLane(mergeLane),
        toLane: clampedCommitLane,
        colorSlot: normalizeColorSlot(laneColors[mergeLane] ?? colorSlot),
        kind: 'merge-in',
      });
      activeLanes[mergeLane] = null;
    }

    // 4. 先释放当前提交槽位，再按保序去重后的父列表分配下半行去向。
    activeLanes[commitLane] = null;

    if (!isRoot) {
      const firstParent = uniqueParents[0]!;
      const existingFirstSlot = activeLanes.indexOf(firstParent);
      if (existingFirstSlot !== -1) {
        // 首父已被其他槽位等待：弯折汇入既有槽位并保持 commitLane 为空（已释放）。
        segments.push({
          fromLane: clampedCommitLane,
          toLane: clampLane(existingFirstSlot),
          colorSlot,
          kind: 'outgoing',
        });
      } else {
        // 首父原地延续 commitLane 与既有分支颜色。
        activeLanes[commitLane] = firstParent;
        laneColors[commitLane] = colorSlot;
        segments.push({
          fromLane: clampedCommitLane,
          toLane: clampedCommitLane,
          colorSlot,
          kind: 'outgoing',
        });
      }

      // 次父（Merge / Octopus）：复用既有等待槽或分配空闲槽并强制重绑新调色槽。
      for (let pIdx = 1; pIdx < uniqueParents.length; pIdx += 1) {
        const secondaryParent = uniqueParents[pIdx]!;
        const existingSlot = activeLanes.indexOf(secondaryParent);
        if (existingSlot !== -1) {
          segments.push({
            fromLane: clampedCommitLane,
            toLane: clampLane(existingSlot),
            colorSlot: normalizeColorSlot(laneColors[existingSlot] ?? nextColorSlot),
            kind: 'fork-out',
          });
        } else {
          const targetSlot = findFreeSlot(activeLanes);
          ensureSlot(activeLanes, laneColors, targetSlot);
          const newColor = nextColorSlot;
          nextColorSlot = (nextColorSlot + 1) % MAX_RENDERED_LANES;
          activeLanes[targetSlot] = secondaryParent;
          laneColors[targetSlot] = newColor;
          segments.push({
            fromLane: clampedCommitLane,
            toLane: clampLane(targetSlot),
            colorSlot: newColor,
            kind: 'fork-out',
          });
        }
      }
    }

    // 5. 裁剪尾部连续空槽，回收无效列宽。
    while (activeLanes.length > 0 && activeLanes[activeLanes.length - 1] === null) {
      activeLanes.pop();
      laneColors.pop();
    }

    let maxLane = clampedCommitLane;
    for (const seg of segments) {
      if (seg.fromLane > maxLane) maxLane = seg.fromLane;
      if (seg.toLane > maxLane) maxLane = seg.toLane;
    }
    if (activeLanes.length > 0) {
      const clampedTail = clampLane(activeLanes.length - 1);
      if (clampedTail > maxLane) maxLane = clampedTail;
    }

    layouts.push({
      hash,
      lane: clampedCommitLane,
      colorSlot,
      maxLane,
      isMerge,
      isRoot,
      isTruncatedParent: false,
      segments,
    });
  }

  // 仅当末页确认无更多历史（hasMore === false）时，将仍悬空等待的父节点归属提交标为截断。
  if (!hasMore && activeLanes.length > 0) {
    const danglingParents = new Set<string>();
    for (const waiting of activeLanes) {
      if (waiting) {
        danglingParents.add(waiting);
      }
    }
    if (danglingParents.size > 0) {
      for (let i = 0; i < layouts.length; i += 1) {
        const parents = batchParents[i]!;
        if (parents.some((parentHash) => danglingParents.has(parentHash))) {
          layouts[i] = { ...layouts[i]!, isTruncatedParent: true };
        }
      }
    }
  }

  return {
    layouts,
    cursor: {
      activeLanes,
      laneColors,
      nextColorSlot,
    },
  };
}

// ==============================
// 私有辅助函数
// ==============================

function dedupeParents(parentHashes: readonly string[] | undefined): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  if (!parentHashes) {
    return unique;
  }
  for (const parent of parentHashes) {
    if (parent && !seen.has(parent)) {
      seen.add(parent);
      unique.push(parent);
    }
  }
  return unique;
}

function findFreeSlot(activeLanes: readonly (string | null)[]): number {
  const freeIdx = activeLanes.indexOf(null);
  return freeIdx !== -1 ? freeIdx : activeLanes.length;
}

function ensureSlot(
  activeLanes: (string | null)[],
  laneColors: number[],
  slot: number,
): void {
  while (activeLanes.length <= slot) {
    activeLanes.push(null);
    laneColors.push(0);
  }
}

function normalizeColorSlot(slot: number): number {
  if (!Number.isFinite(slot)) return 0;
  return ((Math.trunc(slot) % MAX_RENDERED_LANES) + MAX_RENDERED_LANES) % MAX_RENDERED_LANES;
}
