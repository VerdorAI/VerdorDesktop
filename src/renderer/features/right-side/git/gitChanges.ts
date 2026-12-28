/**
 * `[Renderer]` Git 变更文件分组（冲突 / 已暂存 / 未暂存）、状态简写与稳定条目标识纯辅助模块。
 *
 * @remarks
 * 对应设计见 `design/0009`；供 `RightGitPane`、`GitChangeRow`、`GitDiffSheet` 与虚拟列表扁平化工具共享一致的排序与分组口径。
 */

import type { GitDiffFilter } from '@/stores/workspace.store';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import type { EnrichedGitFile } from '../rightPaneUtils';
import { isGitConflict } from '@/stores/workspace/helpers';

// ==============================
// 导出分组类型与重导出冲突判定
// ==============================

export { isGitConflict };

/** 右侧 Git 变更列表的三类语义分组标识（合并冲突、已暂存、未暂存）。 */
export type GitGroup = 'conflicts' | 'staged' | 'unstaged';

// ==============================
// 私有分组构造辅助
// ==============================

function createGitGroup(id: GitGroup) {
  return {
    id,
    get title() {
      return rendererI18n.t(`rightSide:git.groups.${id}`, {
        lng: getActiveRendererLocale(),
      });
    },
  };
}

// ==============================
// 导出分组定义、状态简写与排序辅助
// ==============================

/** 按展示优先级排列的 Git 变更分组定义表（标题按当前界面语言动态求值）。 */
export const gitGroups: readonly { readonly id: GitGroup; readonly title: string }[] = [
  createGitGroup('conflicts'),
  createGitGroup('staged'),
  createGitGroup('unstaged'),
];

/**
 * 判定单个变更文件所属的展示分组（冲突优先于暂存状态）。
 *
 * @param file - 变更文件条目
 * @returns 所属分组标识 {@link GitGroup}
 */
export const gitGroup = (file: EnrichedGitFile): GitGroup =>
  isGitConflict(file.status) ? 'conflicts' : file.staged ? 'staged' : 'unstaged';

/**
 * 将原始 Git 状态码归一为单字母徽标（冲突 `'C'`、未跟踪 `'A'`、已知 `M/A/D/R` 取首字母、其余兜底 `'M'`）。
 *
 * @param status - Daemon 返回的原始状态码
 * @returns 单字母展示状态标识
 */
export function gitStatusLetter(status: string): string {
  return isGitConflict(status)
    ? 'C'
    : status === '??' || status === '?'
      ? 'A'
      : /^[MADR]/.test(status)
        ? status[0]
        : 'M';
}

/**
 * 生成兼顾暂存态与路径的变更文件唯一复合键（`${staged|unstaged}::${path}`），避免同文件同时存在暂存与未暂存修改时冲突。
 *
 * @param file - 包含 `path` 与 `staged` 的变更文件摘要
 * @returns 稳定条目标识字符串
 */
export const gitFileId = (file: Pick<EnrichedGitFile, 'path' | 'staged'>) =>
  `${file.staged ? 'staged' : 'unstaged'}::${file.path}`;

/**
 * 按「冲突 → 已暂存 → 未暂存」分组顺序及组内路径字典序过滤并排列变更文件列表。
 *
 * @param files - 待排序的变更文件集合
 * @param filter - 暂存状态筛选条件（`'all'` / `'staged'` / `'unstaged'`）
 * @returns 过滤并排序后的新变更文件数组
 */
export function orderedGitFiles(files: readonly EnrichedGitFile[], filter: GitDiffFilter): EnrichedGitFile[] {
  return gitGroups.flatMap(({ id }) => files
    .filter((file) => gitGroup(file) === id && (filter === 'all' || file.staged === (filter === 'staged')))
    .sort((a, b) => a.path.localeCompare(b.path)));
}
