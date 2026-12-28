/**
 * `[Renderer]` 右侧 Git 与工作区文件面板共享的数据归并、状态映射与 Diff 嗅探纯辅助函数。
 *
 * @remarks
 * 对应设计见 `design/0009`、`design/0010` 与 `BUG 0136`；将 Daemon Git 状态与会话时间线编辑统计合并为
 * 统一展示条目，同时提供多仓共享的严格行数统计转换逻辑。
 */

import type { GetGitStatusResponse__Output } from '@shared/types/index';
import type { TimelineItem } from '@/entities/timeline/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';

// ==============================
// 私有类型与徽标构造辅助
// ==============================

// Daemon Git 状态响应中单条文件变更记录的别名
type GitFileChangeItem = GetGitStatusResponse__Output['changes'][number];

// ==============================
// 内部数据模型与状态常量
// ==============================

/**
 * 合并 Git 变更状态与会话内实时编辑工具统计后的展示条目。
 *
 * @internal
 */
export interface EnrichedGitFile {
  /** 工作区相对文件路径。 */
  readonly path: string;

  /** Git 单文件状态码（如 `'M'`、`'A'`、`'D'`、`'R'` 或 `'??'`）。 */
  readonly status: string;

  /** 是否已加入 Git 暂存区（Staged）。 */
  readonly staged: boolean;

  /** 重命名或移动场景下的原路径。 */
  readonly oldPath?: string;

  /** 新增行数（优先采用 Daemon `git diff --numstat` 统计，旧版降级取会话工具统计）。 */
  readonly added?: number;

  /** 删除行数（优先采用 Daemon `git diff --numstat` 统计，旧版降级取会话工具统计）。 */
  readonly removed?: number;

  /** 是否为二进制文件（跳过 `+N/-M` 文本行统计）。 */
  readonly isBinary?: boolean;

  /** 最近一次捕获到的 Unified Diff 补丁文本。 */
  readonly diffPatch?: string;
}

/**
 * 工作区文件列表中的聚合文件条目，兼顾只读文本与补丁预览。
 *
 * @internal
 */
export interface WorkspaceFileEntry {
  /** 工作区相对文件路径或候选展示路径。 */
  readonly path: string;

  /** 关联的 Git 状态标识（若文件存在未提交变更）。 */
  readonly gitStatus?: string;

  /** 捕获到的 Unified Diff 补丁文本。 */
  readonly diffPatch?: string;

  /** 会话工具输出的非 Diff 文本快照预览。 */
  readonly previewText?: string;
}

/**
 * Git 变更列表的暂存状态筛选维。
 *
 * @internal
 */
export type GitStageFilter = 'all' | 'staged' | 'unstaged';

// ==============================
// 私有徽标构造辅助
// ==============================

function createStatusBadge(key: string, toneClass: string) {
  return {
    get label() {
      return rendererI18n.t(`rightSide:git.status.${key}`, {
        lng: getActiveRendererLocale(),
      });
    },
    toneClass,
  };
}

// ==============================
// 导出状态徽标映射表
// ==============================

/**
 * Git 变更状态码到当前界面语言文案与样式色阶的只读映射表。
 *
 * @internal
 */
export const GIT_STATUS_BADGE_MAP: Readonly<
  Record<string, { label: string; toneClass: string }>
> = {
  M: createStatusBadge('M', 'text-amber'),
  A: createStatusBadge('A', 'text-emphasis'),
  D: createStatusBadge('D', 'text-destructive'),
  R: createStatusBadge('R', 'text-muted-foreground'),
  '??': createStatusBadge('??', 'text-emphasis'),
};

// ==============================
// 内部纯逻辑辅助函数
// ==============================

/**
 * 启发式判断工具调用输出文本是否为 Unified Diff 补丁格式。
 *
 * @internal
 * @param text - 待检测的工具输出文本
 * @returns 包含典型 Diff hunk 或文件头标记时返回 `true`
 */
export function looksLikeUnifiedDiff(text: string): boolean {
  if (!text) return false;
  return (
    text.includes('@@ ') ||
    text.includes('\n+++ ') ||
    text.includes('\n--- ') ||
    text.startsWith('diff --git ')
  );
}

/**
 * 提取文件路径最后一段文件名，自动兼容正反斜杠路径分隔符。
 *
 * @internal
 * @param filePath - 工作区或绝对文件路径
 * @returns 文件基名
 */
export function getFileBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

/**
 * 从当前会话时间线中汇总每个文件的编辑行数统计与最新 Diff 补丁文本。
 *
 * @internal
 * @param timelineItems - 当前激活会话的时间线条目集合
 * @returns 以工具报告文件路径为键的编辑统计与补丁映射表
 */
export function buildSessionEditMap(
  timelineItems: readonly TimelineItem[],
): Map<string, { added: number; removed: number; patch?: string }> {
  const map = new Map<string, { added: number; removed: number; patch?: string }>();
  for (const item of timelineItems) {
    if (item.kind !== 'tool_call') continue;
    const filePath = item.activity.filePath;
    if (!filePath) continue;
    const stats = item.diffStats ?? item.activity.diffStats;
    const prev = map.get(filePath);
    const nextPatch = looksLikeUnifiedDiff(item.output) ? item.output : prev?.patch;
    map.set(filePath, {
      added: (prev?.added ?? 0) + (stats?.added ?? 0),
      removed: (prev?.removed ?? 0) + (stats?.removed ?? 0),
      patch: nextPatch,
    });
  }
  return map;
}

// ==============================
// 私有变更条目结构别名
// ==============================

type GitChangeLike = Pick<GitFileChangeItem, 'path' | 'status' | 'staged' | 'oldPath'> &
  Partial<Pick<GitFileChangeItem, 'additions' | 'deletions' | 'hasStats' | 'isBinary'>>;

// ==============================
// 导出变更归并与文件聚合纯函数
// ==============================

/**
 * 将 `splitGitChanges` 拆分后的 Git 变更记录规范映射为带展示行数的 {@link EnrichedGitFile} 列表（BUG 0136）。
 *
 * @remarks
 * 供多仓列表、分组、仓库头与顶栏汇总统一复用，不借用会话工具记录跨仓补数；
 * 严格区分二进制文件（`isBinary: true`）、无可用统计（`added`/`removed` 为 `undefined`）与真实零行变更（`0`/`0`）。
 *
 * @internal
 * @param changes - 经 `splitGitChanges` 拆分后的单仓 Git 变更条目集合
 * @returns 映射后的只读展示变更条目数组
 */
export function toEnrichedGitFiles(changes: readonly GitChangeLike[]): EnrichedGitFile[] {
  return changes.map((change) => {
    const hasServerStats = Boolean(change.hasStats);
    const isBinary = change.isBinary ? true : hasServerStats ? false : undefined;
    return {
      path: change.path,
      status: change.status || 'M',
      staged: change.staged,
      oldPath: change.oldPath || undefined,
      added: !isBinary && hasServerStats ? (change.additions ?? 0) : undefined,
      removed: !isBinary && hasServerStats ? (change.deletions ?? 0) : undefined,
      isBinary,
    };
  });
}

/**
 * 将 `gitStatus.changes` 与会话级编辑工具记录按路径前缀/后缀对齐归并。
 *
 * @internal
 * @param changes - Daemon 返回的 Git 工作区变更列表
 * @param sessionEditMap - 由 {@link buildSessionEditMap} 构建的会话级编辑映射
 * @returns 合并后的去重变更文件条目数组
 */
export function mergeGitChangeFiles(
  changes: readonly GitChangeLike[],
  sessionEditMap: ReadonlyMap<string, { added: number; removed: number; patch?: string }>,
): EnrichedGitFile[] {
  const list: EnrichedGitFile[] = [];
  const seen = new Set<string>();

  for (const change of changes) {
    const matchedEdit =
      sessionEditMap.get(change.path) ??
      Array.from(sessionEditMap.entries()).find(
        ([k]) => k.endsWith(`/${change.path}`) || change.path.endsWith(`/${k}`),
      )?.[1];
    seen.add(change.path);
    const hasServerStats = Boolean(change.hasStats);
    const isBinary = change.isBinary ? true : hasServerStats ? false : undefined;
    list.push({
      path: change.path,
      status: change.status || 'M',
      staged: change.staged,
      oldPath: change.oldPath || undefined,
      added: isBinary ? undefined : hasServerStats ? (change.additions ?? 0) : matchedEdit?.added,
      removed: isBinary ? undefined : hasServerStats ? (change.deletions ?? 0) : matchedEdit?.removed,
      isBinary,
      diffPatch: matchedEdit?.patch,
    });
  }

  for (const [editPath, info] of sessionEditMap.entries()) {
    const alreadyPresent = Array.from(seen).some(
      (p) => p === editPath || p.endsWith(`/${editPath}`) || editPath.endsWith(`/${p}`),
    );
    if (!alreadyPresent) {
      list.push({
        path: editPath,
        status: 'M',
        staged: false,
        added: info.added,
        removed: info.removed,
        diffPatch: info.patch,
      });
    }
  }

  return list;
}

/**
 * 从当前会话时间线提取文件关联的补丁或只读输出预览文本。
 *
 * @internal
 * @param timelineItems - 当前激活会话的时间线条目集合
 * @returns 按文件路径索引的补丁与文本预览映射表
 */
export function buildSessionFileContextMap(
  timelineItems: readonly TimelineItem[],
): Map<string, { patch?: string; preview?: string }> {
  const map = new Map<string, { patch?: string; preview?: string }>();
  for (const item of timelineItems) {
    if (item.kind !== 'tool_call') continue;
    const fp = item.activity.filePath;
    if (!fp) continue;
    const prev = map.get(fp);
    const isDiff = looksLikeUnifiedDiff(item.output);
    map.set(fp, {
      patch: isDiff ? item.output : prev?.patch,
      preview: !isDiff && item.output ? item.output : prev?.preview,
    });
  }
  return map;
}

/**
 * 聚合 Git 变更、会话工具上下文与 Mention 自动补全候选路径，并按关键字过滤排序。
 *
 * @internal
 * @param params - 包含 Git 变更、Mention 候选路径、会话文件上下文及过滤词的输入对象
 * @returns 按字典序排列且满足关键字筛选的 {@link WorkspaceFileEntry} 数组
 */
export function mergeWorkspaceFileEntries(params: {
  changes: readonly GitFileChangeItem[];
  mentionPaths: readonly string[];
  sessionFileContextMap: ReadonlyMap<string, { patch?: string; preview?: string }>;
  filterQuery: string;
}): WorkspaceFileEntry[] {
  const byPath = new Map<string, WorkspaceFileEntry>();

  for (const change of params.changes) {
    const ctx = params.sessionFileContextMap.get(change.path);
    byPath.set(change.path, {
      path: change.path,
      gitStatus: change.status || 'M',
      diffPatch: ctx?.patch,
      previewText: ctx?.preview,
    });
  }

  for (const [fp, ctx] of params.sessionFileContextMap.entries()) {
    const existing = byPath.get(fp);
    if (existing) {
      byPath.set(fp, {
        ...existing,
        diffPatch: existing.diffPatch ?? ctx.patch,
        previewText: existing.previewText ?? ctx.preview,
      });
    } else {
      byPath.set(fp, {
        path: fp,
        diffPatch: ctx.patch,
        previewText: ctx.preview,
      });
    }
  }

  for (const candidatePath of params.mentionPaths) {
    if (!byPath.has(candidatePath)) {
      const ctx = params.sessionFileContextMap.get(candidatePath);
      byPath.set(candidatePath, {
        path: candidatePath,
        diffPatch: ctx?.patch,
        previewText: ctx?.preview,
      });
    }
  }

  const q = params.filterQuery.trim().toLowerCase();
  return Array.from(byPath.values())
    .filter((entry) => !q || entry.path.toLowerCase().includes(q))
    .sort((a, b) => a.path.localeCompare(b.path));
}
