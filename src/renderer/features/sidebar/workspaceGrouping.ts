/**
 * `[Renderer]` 侧边栏虚拟工作区匹配权重计算与多对多分组纯函数模块。
 *
 * @remarks
 * 本模块不依赖 React 或 DOM，保持 100% 纯函数确定性可测：
 * - **单条卡片主归属权重规则**：对同节点上的每个虚拟工作区 $W$ 计算与会话有效挂载集合的交集数 $k$，
 *   按「命中项目数 $k$ 降序 → 工作区覆盖率 $k/|R(W)|$ 降序 → 置顶工作区 `pinned` 优先 →
 *   更新时间降序 → 名称与 ID 字典序」确定唯一主代表工作区；若会话另挂载区外额外项目 $e > 0$，
 *   徽标追加 `+e` 提示，否则直接展示工作区名；
 * - **分组视图多对多入组规则**：任意虚拟工作区只要命中会话中至少 1 个项目（$k \ge 1$），
 *   该分组即展示该会话（不因主归属偏向某工作区而隐藏其他关联工作区下的展示）；
 *   未命中任何虚拟工作区的会话按是否挂载项目拆分为「其他项目」与「自由对话」两个兜底组，空组不渲染。
 */

import type {
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { resolveSessionMounts } from '@/stores/project.store';

// ==============================
// 导出公共匹配结果类型
// ==============================

/** 单条会话与某个虚拟工作区的命中度量结果。 */
export interface SessionWorkspaceMatch {
  /** 命中的虚拟工作区预设对象。 */
  readonly preset: WorkspacePreset__Output;
  /** 会话挂载与该虚拟工作区的交集仓库数（始终 `>= 1`）。 */
  readonly matchedCount: number;
  /** 该虚拟工作区包含的去重仓库总数（始终 `>= 1`）。 */
  readonly presetRepoCount: number;
  /** 会话挂载中不属于该虚拟工作区的额外项目数（`>= 0`）。 */
  readonly extraMountCount: number;
  /** 该工作区的命中覆盖率（`matchedCount / presetRepoCount`）。 */
  readonly coverage: number;
}

/** 单条会话解析出的去重仓库标识集合与挂载总数。 */
export interface ResolvedSessionRepoInfo {
  /** 归一化后的唯一仓库 ID 集合（优先 `mount.repoId`，缺失时按规范路径反查 `registeredRepos` 补齐）。 */
  readonly repoIds: ReadonlySet<string>;
  /** 会话实际挂载的总项目数（包含未登记于 `registeredRepos` 的遗留或手动挂载项）。 */
  readonly totalMountCount: number;
}

// ==============================
// 私有路径规范化与比较器辅助
// ==============================

function normalizeFsPath(rawPath: string | null | undefined): string {
  const trimmed = (rawPath ?? '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function parsePresetUpdatedMs(preset: Pick<WorkspacePreset__Output, 'updatedUnixMs' | 'createdUnixMs'>): number {
  return Number.parseInt(preset.updatedUnixMs || preset.createdUnixMs || '0', 10) || 0;
}

/**
 * 构建路径到已登记仓库 ID 的只读索引，供缺失 `mount.repoId` 的老会话或单仓回退反查。
 */
export function buildRepoIdByPathMap(
  registeredRepos: readonly RegisteredRepo__Output[] = [],
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const repo of registeredRepos) {
    const id = (repo.repoId ?? '').trim();
    const norm = normalizeFsPath(repo.originRootPath);
    if (id && norm && !map.has(norm)) {
      map.set(norm, id);
    }
  }
  return map;
}

// ==============================
// 导出核心纯函数：仓库提取与虚拟工作区权重匹配
// ==============================

/**
 * 提取单条会话的有效挂载仓库 ID 集合与总挂载项目数。
 */
export function resolveSessionRepoInfo(
  session: SessionSummary__Output,
  projectsById: Readonly<Record<string, ProjectSummary__Output>> = {},
  registeredRepos: readonly RegisteredRepo__Output[] = [],
  repoIdByPath?: ReadonlyMap<string, string>,
): ResolvedSessionRepoInfo {
  const mounts = resolveSessionMounts(session, projectsById);
  const pathIndex = repoIdByPath ?? (registeredRepos.length > 0 ? buildRepoIdByPathMap(registeredRepos) : null);
  const repoIds = new Set<string>();
  const uniqueMountKeys = new Set<string>();

  for (const mount of mounts) {
    const explicitRepoId = (mount.repoId ?? '').trim();
    const originNorm = normalizeFsPath(mount.originRootPath);
    const activeNorm = normalizeFsPath(mount.activeTargetPath);
    const resolvedId =
      explicitRepoId ||
      (originNorm ? pathIndex?.get(originNorm) ?? '' : '') ||
      (activeNorm ? pathIndex?.get(activeNorm) ?? '' : '');

    if (resolvedId) {
      repoIds.add(resolvedId);
      uniqueMountKeys.add(`repo:${resolvedId}`);
    } else {
      const fallbackKey = originNorm || activeNorm || (mount.mountId ?? '').trim() || (mount.mountAlias ?? '').trim();
      if (fallbackKey) {
        uniqueMountKeys.add(`path:${fallbackKey}`);
      }
    }
  }

  // 兼容存量未绑定虚拟项目（无 projectId）但存有 workspaceRoot 的单仓旧会话
  if (mounts.length === 0 && !session.projectId && session.workspaceRoot) {
    const rootNorm = normalizeFsPath(session.workspaceRoot);
    const resolvedId = rootNorm ? pathIndex?.get(rootNorm) ?? '' : '';
    if (resolvedId) {
      repoIds.add(resolvedId);
      uniqueMountKeys.add(`repo:${resolvedId}`);
    } else if (rootNorm) {
      uniqueMountKeys.add(`path:${rootNorm}`);
    }
  }

  return {
    repoIds,
    totalMountCount: Math.max(uniqueMountKeys.size, repoIds.size),
  };
}

/**
 * 计算单条会话与节点虚拟工作区清单的全部命中结果，并按确定性权重降序排列。
 *
 * @remarks
 * 权重优先级严格为：
 * 1. `matchedCount` 降序（谁命中的项目多，谁权重大）；
 * 2. `coverage` 降序（命中项目占工作区总项目比例更高者更专属、权重大）；
 * 3. `preset.pinned` 优先（用户置顶的工作区优先）；
 * 4. `updatedUnixMs` 降序 → `name` 字典序 → `workspaceId` 字典序（保证确定性全序）。
 */
export function matchSessionWorkspacePresets(
  session: SessionSummary__Output,
  projectsById: Readonly<Record<string, ProjectSummary__Output>> = {},
  workspacePresets: readonly WorkspacePreset__Output[] = [],
  registeredRepos: readonly RegisteredRepo__Output[] = [],
  repoIdByPath?: ReadonlyMap<string, string>,
): SessionWorkspaceMatch[] {
  if (workspacePresets.length === 0) return [];
  const { repoIds, totalMountCount } = resolveSessionRepoInfo(
    session,
    projectsById,
    registeredRepos,
    repoIdByPath,
  );
  if (repoIds.size === 0) return [];

  const matches: SessionWorkspaceMatch[] = [];
  for (const preset of workspacePresets) {
    const name = (preset.name ?? '').trim();
    if (!name) continue;
    const presetRepoSet = new Set<string>();
    for (const rawId of preset.repoIds ?? []) {
      const id = (rawId ?? '').trim();
      if (id) presetRepoSet.add(id);
    }
    if (presetRepoSet.size === 0) continue;

    let matchedCount = 0;
    for (const id of repoIds) {
      if (presetRepoSet.has(id)) {
        matchedCount += 1;
      }
    }
    if (matchedCount === 0) continue;

    const extraMountCount = Math.max(0, totalMountCount - matchedCount);
    matches.push({
      preset,
      matchedCount,
      presetRepoCount: presetRepoSet.size,
      extraMountCount,
      coverage: matchedCount / presetRepoSet.size,
    });
  }

  if (matches.length <= 1) return matches;

  matches.sort((a, b) => {
    if (a.matchedCount !== b.matchedCount) {
      return b.matchedCount - a.matchedCount;
    }
    if (Math.abs(a.coverage - b.coverage) > 1e-9) {
      return b.coverage - a.coverage;
    }
    const pinnedA = Boolean(a.preset.pinned);
    const pinnedB = Boolean(b.preset.pinned);
    if (pinnedA !== pinnedB) {
      return pinnedA ? -1 : 1;
    }
    const tsDiff = parsePresetUpdatedMs(b.preset) - parsePresetUpdatedMs(a.preset);
    if (tsDiff !== 0) return tsDiff;
    const nameDiff = (a.preset.name ?? '').localeCompare(b.preset.name ?? '');
    if (nameDiff !== 0) return nameDiff;
    return (a.preset.workspaceId ?? '').localeCompare(b.preset.workspaceId ?? '');
  });

  return matches;
}

/**
 * 格式化主代表虚拟工作区徽标文案：
 * 会话挂载全部落在主工作区内时直出 `工作区名`，若同时存在区外额外项目则显示 `工作区名 +N`。
 */
export function formatPrimaryWorkspaceBadgeLabel(match: SessionWorkspaceMatch): string {
  const name = match.preset.name.trim();
  return match.extraMountCount > 0 ? `${name} +${match.extraMountCount}` : name;
}
