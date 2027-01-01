/**
 * `[Renderer]` Git Diff 激活查看态判定、渐进异步加载目标规划与增量回调原地归约纯函数模块（BUG 0127）。
 *
 * @remarks
 * 严格将「是否处于激活态用户实际查看 Diff」与「收到单文件回调后如何原地补丁状态而不触发全局刷新」
 * 拆为纯函数，便于在 Store / 组件复用并直接编写确定性单测。
 */

import type {
  GetGitStatusResponse__Output,
  GitFileChange__Output,
  WorkspaceDiffChangedCallback__Output,
} from '@shared/types/index';
import type { FileDiffData, GitSubView } from '../workspace.store';
import { FILE_DIFF_CACHE_MAX_ENTRIES } from './diffScheduler';
import { fileDiffKey, splitGitChanges } from './helpers';

// ==============================
// 导出激活查看态判定与渐进加载规划
// ==============================

/** 计算 Diff 面板激活查看态所需的最小界面可见性输入。 */
export interface DiffViewActivityInput {
  /** 应用窗口/浏览器标签页当前是否可见（最小化或后台标签为 `false`）。 */
  readonly isWindowVisible: boolean;
  /** 右侧协作面板当前是否展开。 */
  readonly rightOpen: boolean;
  /** 当前 Git 面板是否处于 `changes` 子视图。 */
  readonly subView: GitSubView;
  /** Diff 详情 Sheet（覆盖态或大屏内嵌直显态）是否实际展示。 */
  readonly sheetOpen: boolean;
  /** 当前仓库根路径是否有效且为 Git 仓库。 */
  readonly hasActiveRepo: boolean;
}

/** Diff 激活查看态分级判定结果。 */
export interface DiffViewActivityState {
  /** 用户当前是否处于激活态实际查看 Git 变更列表。 */
  readonly listActive: boolean;
  /** 用户当前是否处于激活态实际查看 Diff 审阅视图（启用异步渐进加载与回调即时更新）。 */
  readonly sheetActive: boolean;
}

/**
 * 统一判定当前是否处于「激活态用户实际查看 Diff」状态。
 *
 * @remarks
 * 窗口不可见、右侧栏关闭、切换至 `history`/`checkpoints` 或非 Git 仓库时一律返回 `false`，
 * 避免后台无谓发起 Diff 请求或重型渲染。
 */
export function computeDiffViewActivity(input: DiffViewActivityInput): DiffViewActivityState {
  const listActive =
    input.isWindowVisible &&
    input.rightOpen &&
    input.subView === 'changes' &&
    input.hasActiveRepo;
  return {
    listActive,
    sheetActive: listActive && input.sheetOpen,
  };
}

/** 渐进异步加载目标文件项（最小描述）。 */
export interface ProgressiveDiffFileEntry {
  readonly path: string;
  readonly staged: boolean;
  readonly isBinary?: boolean;
}

/** 渐进异步加载规划输入。 */
export interface ProgressiveDiffSelectionInput {
  readonly root: string;
  readonly files: readonly ProgressiveDiffFileEntry[];
  readonly anchorIndex: number;
  readonly fileDiffCache: Readonly<Record<string, FileDiffData>>;
  /** 已由 `GitDiffSection` 负责高/普通优先加载的当前挂载窗口，跳过避免重复入队。 */
  readonly excludeWindow?: { readonly start: number; readonly end: number };
  /** 缓存总预算上限（含已命中缓存），默认预留 4 槽余量以避免与高频点选互踢 LRU 缓存。 */
  readonly maxEntries?: number;
  /** 本轮最多额外挑选的未缓存目标文件数（独立于已缓存数，避免周围已缓存满额导致后续预拉归零）。 */
  readonly maxTargets?: number;
  /** 可选过滤谓词（如跳过未手动展开的删除/超大文件门控项，避免白占目标配额）。 */
  readonly shouldSkip?: (file: ProgressiveDiffFileEntry) => boolean;
}

/**
 * 按「以当前聚焦锚点为中心由近及远」的顺序挑选尚未缓存的 Diff 文件，
 * 供低优温和调度器慢慢异步拉完，避免一次性并发请求全部文件。
 */
export function selectProgressiveDiffTargets(
  input: ProgressiveDiffSelectionInput,
): ProgressiveDiffFileEntry[] {
  const { root, files, fileDiffCache } = input;
  if (!root || files.length === 0) return [];
  const cap = Math.max(0, Math.min(files.length, input.maxEntries ?? FILE_DIFF_CACHE_MAX_ENTRIES - 4));
  const maxTargets =
    input.maxTargets !== undefined ? Math.max(0, Math.min(files.length, input.maxTargets)) : undefined;
  if (cap === 0 || maxTargets === 0) return [];

  const clampedAnchor = Math.max(0, Math.min(files.length - 1, input.anchorIndex));
  const orderedIndices: number[] = [];
  const visited = new Set<number>();

  // 优先紧随锚点向下与向上径向扩散，贴合用户自然审阅顺序。
  for (let offset = 0; orderedIndices.length < files.length; offset += 1) {
    const down = clampedAnchor + offset;
    if (down < files.length && !visited.has(down)) {
      visited.add(down);
      orderedIndices.push(down);
    }
    const up = clampedAnchor - offset;
    if (offset > 0 && up >= 0 && !visited.has(up)) {
      visited.add(up);
      orderedIndices.push(up);
    }
    if (down >= files.length && up < 0) break;
  }

  const targets: ProgressiveDiffFileEntry[] = [];
  let cachedCount = 0;
  const ex = input.excludeWindow;
  for (const idx of orderedIndices) {
    if (ex && idx >= ex.start && idx <= ex.end) continue;
    const file = files[idx]!;
    if (file.isBinary) continue;
    if (input.shouldSkip?.(file)) continue;
    const key = fileDiffKey(root, file.path, file.staged);
    const cached = fileDiffCache[key];
    if (cached && cached.source === 'daemon_rpc') {
      cachedCount += 1;
      continue;
    }
    if (cachedCount + targets.length >= cap) break;
    targets.push(file);
    if (maxTargets !== undefined && targets.length >= maxTargets) break;
  }
  return targets;
}

// ==============================
// 导出单文件回调原地归约与差集识别
// ==============================

/** 单个 (path, staged) 差异槽位标识。 */
export interface DiffSlotRef {
  readonly path: string;
  readonly staged: boolean;
}

/** 两次权威 `GetGitStatusResponse` 对比后的文件槽位差集。 */
export interface GitStatusSlotDelta {
  /** 已从对应暂存/未暂存集合中消失的槽位（提交/还原/删除/移动）。 */
  readonly removedSlots: readonly DiffSlotRef[];
  /** 新增或统计/状态发生变化的槽位（用于局部 SWR 刷新而非整仓清屏）。 */
  readonly changedSlots: readonly DiffSlotRef[];
  /** 当前最新状态中依然有效的槽位键集合（`staged::path` / `unstaged::path`）。 */
  readonly liveSlotKeys: ReadonlySet<string>;
}

function slotKeyOf(path: string, staged: boolean): string {
  return `${staged ? 'staged' : 'unstaged'}::${path}`;
}

function isSameSplitSlot(
  a: ReturnType<typeof splitGitChanges>[number] | undefined,
  b: ReturnType<typeof splitGitChanges>[number] | undefined,
): boolean {
  if (!a || !b) return a === b;
  return (
    a.path === b.path &&
    a.oldPath === b.oldPath &&
    a.staged === b.staged &&
    a.status === b.status &&
    a.additions === b.additions &&
    a.deletions === b.deletions &&
    a.hasStats === b.hasStats &&
    a.isBinary === b.isBinary &&
    a.stagedAdditions === b.stagedAdditions &&
    a.stagedDeletions === b.stagedDeletions &&
    a.hasStagedStats === b.hasStagedStats &&
    a.stagedIsBinary === b.stagedIsBinary
  );
}

/**
 * 对比前后两份权威 `GetGitStatusResponse`，精准识别已移除与发生变化的 `(path, staged)` 槽位，
 * 以便局部裁剪过期缓存或单文件 SWR 补拉，杜绝整仓 `invalidateDiffs` 闪刷。
 */
export function diffGitStatusSlots(
  prevStatus: GetGitStatusResponse__Output | null | undefined,
  nextStatus: GetGitStatusResponse__Output | null | undefined,
): GitStatusSlotDelta {
  const prevMap = new Map<string, ReturnType<typeof splitGitChanges>[number]>();
  for (const item of splitGitChanges(prevStatus?.changes ?? [])) {
    prevMap.set(slotKeyOf(item.path, item.staged), item);
  }
  const nextMap = new Map<string, ReturnType<typeof splitGitChanges>[number]>();
  for (const item of splitGitChanges(nextStatus?.changes ?? [])) {
    nextMap.set(slotKeyOf(item.path, item.staged), item);
  }

  const removedSlots: DiffSlotRef[] = [];
  const changedSlots: DiffSlotRef[] = [];

  for (const [key, prevItem] of prevMap) {
    if (!nextMap.has(key)) {
      removedSlots.push({ path: prevItem.path, staged: prevItem.staged });
    }
  }
  for (const [key, nextItem] of nextMap) {
    const prevItem = prevMap.get(key);
    if (!prevItem || !isSameSplitSlot(prevItem, nextItem)) {
      changedSlots.push({ path: nextItem.path, staged: nextItem.staged });
    }
  }

  return {
    removedSlots,
    changedSlots,
    liveSlotKeys: new Set(nextMap.keys()),
  };
}

/**
 * 将 `WorkspaceDiffChangedCallback` 原地合并进已缓存的 `GetGitStatusResponse`，
 * 未变化文件的 `GitFileChange` 保持原引用不变，避免触发列表全量重建。
 */
export function applyWorkspaceDiffCallbackToGitStatus(
  prevStatus: GetGitStatusResponse__Output | null | undefined,
  cb: WorkspaceDiffChangedCallback__Output,
): GetGitStatusResponse__Output | null {
  if (!prevStatus) {
    if (!cb.hasGitSummary && (!cb.fileUpdates || cb.fileUpdates.length === 0)) {
      return null;
    }
    const changesByPath = new Map<string, GitFileChange__Output>();
    for (const update of cb.fileUpdates ?? []) {
      if (!update.removed && update.change && update.change.path) {
        changesByPath.set(update.change.path, update.change);
      }
    }
    const changes = [...changesByPath.values()].sort((a, b) => a.path.localeCompare(b.path));
    return {
      isGitRepo: true,
      branch: cb.branch || '',
      headCommit: cb.headCommit || '',
      dirty: changes.length > 0,
      ahead: cb.ahead ?? 0,
      behind: cb.behind ?? 0,
      changes,
      unpushedCommits: [],
    };
  }

  const updates = cb.fileUpdates ?? [];
  const changesByPath = new Map<string, GitFileChange__Output>();
  for (const existing of prevStatus.changes ?? []) {
    changesByPath.set(existing.path, existing);
  }

  let mutated = false;
  // 按路径分组处理更新：若同路径有非 removed 的权威 change，则优先写入该权威 change；
  // 仅当该路径的现有槽位全部被标记 removed 时，才从 changesByPath 中移除整条记录。
  const authoritativeChangeByPath = new Map<string, GitFileChange__Output>();
  const removedSlotsByPath = new Map<string, Set<boolean>>();

  for (const update of updates) {
    const p = update.relativePath || update.change?.path || '';
    if (!p) continue;
    if (!update.removed && update.change) {
      authoritativeChangeByPath.set(p, update.change);
    } else if (update.removed) {
      let set = removedSlotsByPath.get(p);
      if (!set) {
        set = new Set<boolean>();
        removedSlotsByPath.set(p, set);
      }
      set.add(Boolean(update.staged));
    }
  }

  for (const [p, nextChange] of authoritativeChangeByPath) {
    const prevChange = changesByPath.get(p);
    if (!prevChange || !isSameRawGitChange(prevChange, nextChange)) {
      changesByPath.set(p, nextChange);
      mutated = true;
    }
  }

  for (const [p, removedStagedFlags] of removedSlotsByPath) {
    if (authoritativeChangeByPath.has(p)) continue;
    const prevChange = changesByPath.get(p);
    if (!prevChange) continue;
    const prevSplit = splitGitChanges([prevChange]);
    const remaining = prevSplit.filter((slot) => !removedStagedFlags.has(slot.staged));
    if (remaining.length === 0) {
      changesByPath.delete(p);
      mutated = true;
    }
  }

  const nextBranch = cb.hasGitSummary ? cb.branch : prevStatus.branch;
  const nextHeadCommit = cb.hasGitSummary ? cb.headCommit : prevStatus.headCommit;
  const nextAhead = cb.hasGitSummary ? cb.ahead : prevStatus.ahead;
  const nextBehind = cb.hasGitSummary ? cb.behind : prevStatus.behind;
  const summaryChanged =
    nextBranch !== prevStatus.branch ||
    nextHeadCommit !== prevStatus.headCommit ||
    nextAhead !== prevStatus.ahead ||
    nextBehind !== prevStatus.behind;

  if (!mutated && !summaryChanged) {
    return prevStatus;
  }

  const nextChanges = mutated
    ? [...changesByPath.values()].sort((a, b) => a.path.localeCompare(b.path))
    : prevStatus.changes;
  return {
    ...prevStatus,
    branch: nextBranch,
    headCommit: nextHeadCommit,
    ahead: nextAhead,
    behind: nextBehind,
    dirty: nextChanges.length > 0,
    changes: nextChanges,
  };
}

/** 判断两份 {@link FileDiffData} 内容是否完全等价，用于原地更新短路避免无谓重渲染。 */
export function isSameFileDiffData(
  a: FileDiffData | undefined,
  b: FileDiffData | undefined,
): boolean {
  if (!a || !b) return a === b;
  return (
    a.filePath === b.filePath &&
    a.oldPath === b.oldPath &&
    a.staged === b.staged &&
    a.unifiedDiff === b.unifiedDiff &&
    a.additions === b.additions &&
    a.deletions === b.deletions &&
    a.hunkCount === b.hunkCount &&
    a.isBinary === b.isBinary &&
    a.truncated === b.truncated &&
    a.source === b.source
  );
}

function isSameRawGitChange(a: GitFileChange__Output, b: GitFileChange__Output): boolean {
  return (
    a.path === b.path &&
    a.status === b.status &&
    a.staged === b.staged &&
    a.oldPath === b.oldPath &&
    a.additions === b.additions &&
    a.deletions === b.deletions &&
    a.hasStats === b.hasStats &&
    a.isBinary === b.isBinary &&
    a.stagedAdditions === b.stagedAdditions &&
    a.stagedDeletions === b.stagedDeletions &&
    a.hasStagedStats === b.hasStagedStats &&
    a.stagedIsBinary === b.stagedIsBinary
  );
}
