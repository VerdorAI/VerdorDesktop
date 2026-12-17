/** 设置 → 项目与工作树：管理当前设备的有序项目组合（设计 0051 §2.1）。 */
import * as React from 'react';
import { Layers, Plus } from 'lucide-react';
import type { RegisteredRepo__Output as Repo, WorkspacePreset__Output as Preset } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { useProjectStore } from '@/stores/project.store';
import { SettingsCheckbox, SettingsGroupCard, SettingsRow } from './SettingRow';

interface WorkspacePresetsCardProps {
  focused: boolean;
  onAddFolder: () => void;
}

type Draft = Pick<Preset, 'workspaceId' | 'revision' | 'name' | 'repoIds'>;
const inputClass =
  'h-8.5 w-full min-w-0 select-text rounded-md border border-input bg-background/85 px-3 text-[13px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary/65 focus:bg-background focus:outline-none';

function matches(repo: Repo | undefined, term: string) {
  return repo && [repo.displayName, repo.originRootPath, ...(repo.tags ?? [])].some((value) =>
    value.toLowerCase().includes(term),
  );
}

/** 仅省略不会造成同名歧义的前缀；同名项目保留完整目录。 */
function projectPaths(repos: Repo[]) {
  const counts = new Map<string, number>();
  for (const repo of repos) counts.set(repo.displayName, (counts.get(repo.displayName) ?? 0) + 1);
  return new Map(repos.map(({ repoId, displayName, originRootPath }) => {
    const parts = originRootPath.split(/[\\/]/);
    const short = counts.get(displayName) === 1 && parts.length > 4;
    return [repoId, short ? `…/${parts.slice(-3).join('/')}` : originRootPath];
  }));
}

/** 由 ProjectsSection 以设备为 key 挂载；项目库卡片负责同时刷新全量候选。 */
export const WorkspacePresetsCard: React.FC<WorkspacePresetsCardProps> = ({ focused, onAddFolder }) => {
  const repos = useProjectStore((s) => s.registeredRepos);
  const loadingRepos = useProjectStore((s) => s.loadingRepos);
  const presets = useProjectStore((s) => s.workspacePresets);
  const loading = useProjectStore((s) => s.loadingPresets);
  const unsupported = useProjectStore((s) => s.presetsUnsupported);
  const loadError = useProjectStore((s) => s.presetError);
  const load = useProjectStore((s) => s.loadWorkspacePresets);
  const reloadRepos = useProjectStore((s) => s.loadRegisteredRepos);
  const save = useProjectStore((s) => s.saveWorkspacePreset);
  const remove = useProjectStore((s) => s.deleteWorkspacePreset);
  const [query, setQuery] = React.useState('');
  const [filter, setFilter] = React.useState('');
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const mounted = React.useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, [load]);

  const byId = React.useMemo(() => new Map(repos.map((repo) => [repo.repoId, repo])), [repos]);
  const paths = React.useMemo(() => projectPaths(repos), [repos]);
  const selected = new Set(draft?.repoIds);
  const term = query.trim().toLowerCase();
  const candidateTerm = filter.trim().toLowerCase();
  const candidates = repos.filter((repo) => !selected.has(repo.repoId) && matches(repo, candidateTerm));
  const visible = presets.filter((preset) => preset.name.toLowerCase().includes(term)
    || preset.repoIds.some((id) => matches(byId.get(id), term)));
  const name = draft?.name.trim() ?? '';
  const duplicate = presets.some((p) => p.workspaceId !== draft?.workspaceId && p.name.toLowerCase() === name.toLowerCase());
  const invalidName = Array.from(name).length > 64 || /\p{Cc}/u.test(name);
  const missing = draft?.repoIds.some((id) => !byId.has(id));
  const current = presets.find((p) => p.workspaceId === draft?.workspaceId);
  const stale = Boolean(draft?.workspaceId && !loading && !loadError && current?.revision !== draft.revision);
  const disabled = busy || loading || loadingRepos || stale || unsupported || Boolean(loadError);

  function open(next: Draft | null, confirmDelete = false) {
    setDraft(next);
    setDeleting(confirmDelete);
    setFilter('');
    setError('');
  }

  async function submit() {
    if (!draft || disabled) return;
    const { workspaceId, revision: expectedRevision, repoIds } = draft;
    if (!deleting && (!name || invalidName || duplicate || !repoIds.length || missing)) return;
    setBusy(true);
    setError('');
    try {
      if (deleting) {
        if (!await remove({ workspaceId, expectedRevision })) {
          setError('工作区可能已被删除，请核对最新清单。');
          if (mounted.current) await load();
          return;
        }
      } else {
        await save({ workspaceId, expectedRevision, name, repoIds });
      }
      open(null);
      setQuery('');
    } catch {
      // 不重放写请求，也不把新版本号自动套到旧表单上；先释放提交锁再后台刷新，避免锁死界面（BUG 0115）。
      if (!mounted.current) return;
      setError(deleting ? '未能确认删除结果，请核对后重试。' : '未能确认保存结果，请核对工作区名称和项目后重试。');
      void Promise.allSettled([load(), reloadRepos()]);
    } finally {
      setBusy(false);
    }
  }

  function renderProject(id: string) {
    const repo = byId.get(id);
    const checked = selected.has(id);
    return (
      <label key={id} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 tx-fast hover:bg-accent/60">
        <SettingsCheckbox
          checked={checked}
          data-repo-id={id}
          disabled={busy}
          onChange={() => {
            if (!draft) return;
            setDraft({ ...draft, repoIds: checked ? draft.repoIds.filter((item) => item !== id) : [...draft.repoIds, id] });
          }}
        />
        <span className="min-w-0 break-all">
          {repo?.displayName ?? '已移出项目库'}
          <span className="block text-xs text-muted-foreground" title={repo?.originRootPath}>
            {repo ? paths.get(id) : '取消勾选后可重新选择项目'}
          </span>
        </span>
      </label>
    );
  }

  return (
    <SettingsGroupCard rowId="settings-row-projects-workspaces" focused={focused} dataSlot="settings-projects-workspaces-card">
      <SettingsRow title={<span className="inline-flex items-center gap-2"><Layers className="size-4 text-primary" />虚拟工作区</span>}
        description="把常用项目存为一组，以后可以一起加入对话。">
        {!draft && !unsupported && !loadError && (
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => repos.length
            ? open({ workspaceId: '', revision: '0', name: '', repoIds: [] }) : onAddFolder()}>
            <Plus className="size-3.5" />{repos.length ? '新建工作区' : '先添加项目文件夹'}
          </Button>
        )}
      </SettingsRow>
      <div className="space-y-3 pt-1 text-sm">
        {unsupported ? <p className="text-[13px] text-muted-foreground">请更新此设备上的 Verdor 以使用虚拟工作区。</p>
          : loadError ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3.5 py-2.5 text-[13px]">
              无法加载工作区，请检查设备连接。
              <Button size="sm" variant="outline" disabled={loading || busy} onClick={() => void load()}>重试</Button>
            </div>
          ) : (loading || loadingRepos) && <p role="status" className="text-[13px] text-muted-foreground">正在加载工作区…</p>}
        {draft ? (
          <div className="space-y-3 rounded-xl border border-border/65 bg-card/60 p-4">
            {deleting ? (
              <p className="break-all">删除『{draft.name}』？项目文件夹和已加入的对话不受影响。</p>
            ) : (
              <>
                <input className={inputClass} autoFocus aria-label="工作区名称" placeholder="工作区名称" value={draft.name}
                  disabled={busy} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
                {(duplicate || invalidName) && <p role="alert" className="text-destructive">
                  {duplicate ? '已有同名工作区，请换一个名称。' : '名称最多 64 个字符，不能包含控制字符。'}
                </p>}
                <p className="font-medium">已选 {selected.size} 项</p>
                <div className="max-h-48 overflow-y-auto">{draft.repoIds.map(renderProject)}</div>
                <p className="font-medium">可选项目</p>
                <input type="search" className={inputClass} aria-label="搜索可选项目" placeholder="搜索名称、路径或标签…"
                  value={filter} onChange={(event) => setFilter(event.target.value)} />
                <div className="max-h-56 overflow-y-auto">
                  {candidates.map((repo) => renderProject(repo.repoId))}
                  {!candidates.length && <p className="text-muted-foreground">{!repos.length ? '请先添加项目文件夹。' : candidateTerm ? '没有匹配的项目。' : '已选全部项目。'}</p>}
                </div>
              </>
            )}
            {stale ? (
              <div role="alert" className="space-y-2">
                {current ? <>
                  <p className="break-all">工作区已被修改。最新内容：{current.name} · {current.repoIds.map((id) => byId.get(id)?.displayName ?? '已移出项目库').join('、')}</p>
                  <Button variant="outline" size="sm" onClick={() => open(current, deleting)}>载入最新内容</Button>
                </> : <p>该工作区已被删除。</p>}
              </div>
            ) : error && <p role="alert" className="text-destructive">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => open(null)}>取消</Button>
              <Button size="sm" variant={deleting ? 'destructive' : 'default'} onClick={submit}
                disabled={disabled || (!deleting && (!name || invalidName || duplicate || !selected.size || missing))}>
                {busy ? '处理中…' : deleting ? '确认删除' : '保存'}
              </Button>
            </div>
          </div>
        ) : !unsupported && !loadError && !loading && !loadingRepos && presets.length > 0 && (
          <div className="space-y-2 rounded-xl border border-border/65 bg-card/55 p-3">
            <input type="search" className={inputClass} aria-label="搜索工作区或项目" placeholder="搜索工作区或项目…"
              value={query} onChange={(event) => setQuery(event.target.value)} />
            {!visible.length && <p className="px-1 py-2 text-[12.5px] text-muted-foreground">没有匹配的工作区。</p>}
            {visible.map((preset) => {
              const lost = preset.repoIds.filter((id) => !byId.has(id)).length;
              const names = preset.repoIds.slice(0, 2).map((id) => byId.get(id)?.displayName).join('、');
              return (
                <div key={preset.workspaceId} className="flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-2 tx-fast hover:bg-accent/60">
                  <div className="min-w-0 flex-1 basis-32">
                    <p className="break-all text-[13.5px] font-medium text-foreground">{preset.name}</p>
                    <p className="truncate text-[12px] text-muted-foreground">{preset.repoIds.length} 个项目 · {lost
                      ? `${lost} 个项目已移出项目库` : `${names}${preset.repoIds.length > 2 ? ' 等' : ''}`}</p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => open(preset)}>{lost ? '修复' : '编辑'}</Button>
                  <Button variant="ghost" size="sm" onClick={() => open(preset, true)}>删除</Button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SettingsGroupCard>
  );
};
