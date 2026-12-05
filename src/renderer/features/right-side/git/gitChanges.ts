import type { GitDiffFilter } from '@/stores/workspace.store';
import type { EnrichedGitFile } from '../rightPaneUtils';
import { isGitConflict } from '@/stores/workspace/helpers';

export { isGitConflict };

export type GitGroup = 'conflicts' | 'staged' | 'unstaged';

export const gitGroups = [
  { id: 'conflicts', title: '合并冲突' },
  { id: 'staged', title: '已暂存变更' },
  { id: 'unstaged', title: '未暂存与未跟踪' },
] as const;

export const gitGroup = (file: EnrichedGitFile): GitGroup =>
  isGitConflict(file.status) ? 'conflicts' : file.staged ? 'staged' : 'unstaged';

export function gitStatusLetter(status: string): string {
  return isGitConflict(status)
    ? 'C'
    : status === '??' || status === '?'
      ? 'A'
      : /^[MADR]/.test(status)
        ? status[0]
        : 'M';
}

export const gitFileId = (file: Pick<EnrichedGitFile, 'path' | 'staged'>) =>
  `${file.staged ? 'staged' : 'unstaged'}::${file.path}`;

export function orderedGitFiles(files: readonly EnrichedGitFile[], filter: GitDiffFilter): EnrichedGitFile[] {
  return gitGroups.flatMap(({ id }) => files
    .filter((file) => gitGroup(file) === id && (filter === 'all' || file.staged === (filter === 'staged')))
    .sort((a, b) => a.path.localeCompare(b.path)));
}
