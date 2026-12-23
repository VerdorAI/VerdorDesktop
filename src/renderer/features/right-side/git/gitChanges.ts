import type { GitDiffFilter } from '@/stores/workspace.store';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import type { EnrichedGitFile } from '../rightPaneUtils';
import { isGitConflict } from '@/stores/workspace/helpers';

export { isGitConflict };

export type GitGroup = 'conflicts' | 'staged' | 'unstaged';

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

export const gitGroups: readonly { readonly id: GitGroup; readonly title: string }[] = [
  createGitGroup('conflicts'),
  createGitGroup('staged'),
  createGitGroup('unstaged'),
];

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
