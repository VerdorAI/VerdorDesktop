/**
 * `[Renderer]` 虚拟工作区成员匹配、项目库挂载对账与命令面板行聚合纯函数（`design/0016`、`design/0051`）。
 */

import type { ProjectMount__Output, RegisteredRepo__Output, WorkspacePreset__Output } from '@shared/types/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';

// ==============================
// 私有翻译与路径归一化辅助
// ==============================

type ProjectsTranslate = (key: string, options?: Record<string, unknown>) => string;

function defaultProjectsTranslate(key: string, options?: Record<string, unknown>): string {
  const result = rendererI18n.t(key, {
    ns: 'projects',
    lng: getActiveRendererLocale(),
    ...(options ?? {}),
  });
  return typeof result === 'string' ? result : String(result);
}

function pathKey(path: string) {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\/private(?=\/(?:tmp|var)(?:\/|$))/, '');
}

// ==============================
// 导出草稿排序与工作区行计算纯函数
// ==============================

/** 草稿顺序独立于项目库排序；缺失项由项目库刷新时统一提示。 */
export function orderedDraftRepos(ids: readonly string[], repos: readonly RegisteredRepo__Output[]) {
  const byId = new Map(repos.map((repo) => [repo.repoId, repo]));
  return ids.flatMap((id) => byId.get(id) ?? []);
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
  translate: ProjectsTranslate = defaultProjectsTranslate,
) {
  const visible = query || showAll ? presets : presets.slice(0, 5);
  return visible.flatMap((preset) => {
    const members = preset.repoIds.map((id) => {
      const repo = byId.get(id);
      const matches = Boolean(query && repo && `${repo.displayName} ${repo.originRootPath}`.toLowerCase().includes(query));
      const state = !repo ? 'removed' : invalid.has(id) ? 'invalid' : selected.has(id) ? 'selected' : 'pending';
      const status =
        state === 'removed'
          ? translate('popover.wsStatusRemoved')
          : state === 'invalid'
            ? translate('popover.wsStatusNeedsFix')
            : state === 'selected'
              ? translate('popover.wsStatusAdded')
              : translate('popover.wsStatusWillAdd');
      return { id, repo, matches, status, state };
    });
    const hits = members.filter((member) => member.matches);
    if (query && !hits.length && !preset.name.toLowerCase().includes(query)) return [];
    const count = members.filter((member) => member.state === 'pending').length;
    const removed = members.filter((member) => member.state === 'removed').length;
    const broken = members.filter((member) => member.state === 'invalid').length;
    const repair = removed > 0 || broken > 0;
    const summary = removed
      ? translate('popover.wsSummaryRemoved', { count: removed })
      : broken
        ? translate('popover.wsSummaryNeedsFix', { count: broken })
        : count
          ? translate('popover.wsSummaryPartial', { total: members.length, existing: members.length - count })
          : translate('popover.wsSummaryAllAdded', { total: members.length });
    return [{ preset, members, hits, count, repair, summary }];
  });
}
