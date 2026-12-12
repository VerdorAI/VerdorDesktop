import type { ProjectMount__Output, RegisteredRepo__Output, WorkspacePreset__Output } from '@shared/types/index';

/** 草稿顺序独立于项目库排序；缺失项由项目库刷新时统一提示。 */
export function orderedDraftRepos(ids: readonly string[], repos: readonly RegisteredRepo__Output[]) {
  const byId = new Map(repos.map((repo) => [repo.repoId, repo]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

function pathKey(path: string) {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\/private(?=\/(?:tmp|var)(?:\/|$))/, '');
}

/** 同一仓库可挂载多个工作树：逐项保留挂载，工作区计数只认一次。 */
export function projectSelection(
  repos: readonly RegisteredRepo__Output[],
  draftIds: readonly string[],
  mounts: readonly ProjectMount__Output[] | null,
) {
  const byId = new Map(repos.map((repo) => [repo.repoId, repo]));
  const byPath = new Map(repos.map((repo) => [pathKey(repo.originRootPath), repo]));
  const selected = new Set(mounts ? [] : draftIds);
  const invalid = new Set<string>();
  const linked = mounts?.filter((mount) => mount.status !== 'detached').map((mount) => {
    const repo = mount.repoId ? byId.get(mount.repoId) : byPath.get(pathKey(mount.originRootPath));
    const repoId = repo?.repoId || mount.repoId;
    selected.add(repoId);
    if (mount.status === 'missing' || (repo && pathKey(repo.originRootPath) !== pathKey(mount.originRootPath))) {
      invalid.add(repoId);
    }
    return { repo, mount, repoId };
  });
  return { byId, selected, invalid, linked };
}

/** 先计算完整成员状态，再做本地检索。操作始终携带原始工作区及版本。 */
export function workspaceRows(
  presets: readonly WorkspacePreset__Output[],
  { byId, selected, invalid }: ReturnType<typeof projectSelection>,
  query: string,
  showAll: boolean,
) {
  const visible = query || showAll ? presets : presets.slice(0, 5);
  return visible.flatMap((preset) => {
    const members = preset.repoIds.map((id) => {
      const repo = byId.get(id);
      const matches = Boolean(query && repo && `${repo.displayName} ${repo.originRootPath}`.toLowerCase().includes(query));
      const status = !repo ? '已移出项目库' : invalid.has(id) ? '需修复' : selected.has(id) ? '已加入' : '将新增';
      return { id, repo, matches, status };
    });
    const hits = members.filter((member) => member.matches);
    if (query && !hits.length && !preset.name.toLowerCase().includes(query)) return [];
    const count = members.filter((member) => member.status === '将新增').length;
    const removed = members.filter((member) => !member.repo).length;
    const broken = members.filter((member) => member.status === '需修复').length;
    const repair = removed > 0 || broken > 0;
    const summary = removed ? `${removed} 个项目已移出项目库` : broken ? `${broken} 个项目需修复`
      : `${members.length} 个项目 · ${count ? `已有 ${members.length - count} 个` : '已全部加入'}`;
    return [{ preset, members, hits, count, repair, summary }];
  });
}
