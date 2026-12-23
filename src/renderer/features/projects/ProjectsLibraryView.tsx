/**
 * `[Renderer]` 「项目 → 全部项目」极简项目库主画板（无 `Beta` 标识，`design/0076`）。
 *
 * @remarks
 * - 列表行严格保持克制纯净：左侧展示三态项目图标、名称、标签、物理路径与简介，
 *   右侧仅保留「详情」与「移出」两项操作（不展示所属工作区胶囊或行内加入浮层）；
 * - 点击行主体或「详情」按钮下钻进入设置同源工艺的 {@link ProjectDetailView}。
 */

import * as React from 'react';
import { AlertTriangle, FolderPlus, PanelLeftOpen, RefreshCw, Search, Tag } from 'lucide-react';
import type { RegisteredRepo__Output } from '@shared/types/index';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { RepoAvatar } from './RepoAvatar';

// ==============================
// 导出属性契约与极简项目库视图
// ==============================

/** {@link ProjectsLibraryView} 组件输入属性。 */
export interface ProjectsLibraryViewProps {
  readonly repos: readonly RegisteredRepo__Output[];
  readonly loading: boolean;
  readonly unsupported: boolean;
  readonly sidebarOpen: boolean;
  readonly isElectron: boolean;
  readonly hasMacTrafficLights: boolean;
  readonly isNarrowViewport: boolean;
  readonly onExpandSidebar: () => void;
  readonly onRefresh: () => void;
  readonly onOpenAddProject: () => void;
  readonly onOpenDetail: (repoId: string) => void;
  readonly onRequestRemove: (repo: RegisteredRepo__Output) => void;
}

/**
 * `[Renderer]` 「项目 → 全部项目」极简已授权项目清单视图。
 */
export const ProjectsLibraryView: React.FC<ProjectsLibraryViewProps> = ({
  repos,
  loading,
  unsupported,
  sidebarOpen,
  isElectron,
  hasMacTrafficLights,
  isNarrowViewport,
  onExpandSidebar,
  onRefresh,
  onOpenAddProject,
  onOpenDetail,
  onRequestRemove,
}) => {
  const { t } = useAppTranslation('projects');
  const [query, setQuery] = React.useState('');
  const [activeTag, setActiveTag] = React.useState<string>('all');

  const allTags = React.useMemo(() => {
    const set = new Set<string>();
    for (const repo of repos) {
      for (const tag of repo.tags ?? []) {
        const trimmed = tag.trim();
        if (trimmed) set.add(trimmed);
      }
    }
    return Array.from(set);
  }, [repos]);

  React.useEffect(() => {
    if (activeTag !== 'all' && !allTags.includes(activeTag)) {
      setActiveTag('all');
    }
  }, [activeTag, allTags]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return repos.filter((repo) => {
      if (activeTag !== 'all' && !(repo.tags ?? []).includes(activeTag)) {
        return false;
      }
      if (!q) return true;
      return (
        repo.displayName.toLowerCase().includes(q) ||
        repo.originRootPath.toLowerCase().includes(q) ||
        (repo.description ?? '').toLowerCase().includes(q) ||
        (repo.tags ?? []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [activeTag, query, repos]);

  return (
    <section
      data-slot="projects-library-view"
      aria-label={t('library.allProjects')}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-sidebar text-foreground select-none"
    >
      {/* 1. 单层无硬底线顶栏（正式能力，不贴 Beta 标签） */}
      <header
        data-slot="projects-library-topbar"
        style={isElectron ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
        className={cn(
          'flex shrink-0 items-center justify-between gap-3 bg-sidebar pr-4.5 pl-4',
          isElectron ? 'verdor-drag-region h-[52px]' : 'h-12',
          hasMacTrafficLights && isNarrowViewport && 'pl-[92px]',
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {isNarrowViewport ? (
            <button
              type="button"
              onClick={onExpandSidebar}
              aria-label={t('common.expandSidebar')}
              title={t('common.expandSidebarTitle', { shortcut: '⌘\\' })}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : null}

          <h1 className="truncate text-[15px] font-medium text-foreground">{t('library.allProjects')}</h1>
          <span className="shrink-0 whitespace-nowrap text-[12px] text-muted-foreground tabular-nums">
            {t('library.authorizedCount', { count: repos.length })}
          </span>
        </div>

        <div
          className="flex shrink-0 items-center gap-2"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading || unsupported}
            onClick={onRefresh}
            className="h-[29px] shrink-0 bg-background text-[12.5px]"
          >
            <RefreshCw className={cn('size-3.5', loading && 'spin-slow')} strokeWidth={1.75} />
            <span>{t('common.refresh')}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            data-slot="projects-library-add-btn"
            disabled={unsupported}
            onClick={onOpenAddProject}
            className="h-[29px] shrink-0 text-[12.5px]"
          >
            <FolderPlus className="size-3.5" strokeWidth={1.75} />
            <span>{t('library.addProject')}</span>
          </Button>
          <WindowControls size="topbar" withDivider />
        </div>
      </header>

      {/* 2. 圆角无缝主画布 */}
      <div
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-background px-7 py-6 pb-14',
          sidebarOpen && 'rounded-tl-xl',
        )}
      >
        <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4">
          <p className="text-[12.5px] leading-relaxed text-muted-foreground">
            {t('library.intro')}
          </p>

          {unsupported ? (
            <div
              role="status"
              data-slot="project-library-unsupported"
              className="flex items-start gap-2.5 rounded-xl border border-amber/35 bg-amber/8 p-4 text-[13px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
              <div className="min-w-0 space-y-1">
                <div className="font-medium">{t('library.unsupportedTitle')}</div>
                <p className="text-[12.5px] text-muted-foreground">
                  {t('library.unsupportedDesc')}
                </p>
              </div>
            </div>
          ) : repos.length === 0 && !loading ? (
            <div
              data-slot="projects-library-empty"
              className="mx-auto flex min-h-[340px] max-w-[420px] flex-col items-center justify-center gap-3 text-center"
            >
              <h2 className="text-[17px] font-medium text-foreground">{t('library.emptyTitle')}</h2>
              <p className="text-[13px] leading-relaxed text-muted-foreground">
                {t('library.emptyDesc')}
              </p>
              <Button type="button" size="sm" onClick={onOpenAddProject}>
                <FolderPlus className="size-3.5" strokeWidth={1.75} />
                <span>{t('library.addFolderBtn')}</span>
              </Button>
            </div>
          ) : (
            <>
              {/* 搜索与标签筛选工具条 */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex w-full max-w-[280px] items-center">
                  <Search
                    className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={t('library.searchPlaceholder')}
                    aria-label={t('library.searchAria')}
                    className="h-8 w-full select-text rounded-lg border border-input bg-background pl-8 pr-3 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus-visible:outline-none"
                  />
                </div>

                {allTags.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setActiveTag('all')}
                      className={cn(
                        'h-[26px] cursor-pointer rounded-full border px-2.5 text-[11.5px] tx-fast',
                        activeTag === 'all'
                          ? 'border-primary bg-primary/12 font-medium text-primary'
                          : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      {t('common.all')}
                    </button>
                    {allTags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setActiveTag(tag)}
                        className={cn(
                          'h-[26px] cursor-pointer rounded-full border px-2.5 text-[11.5px] tx-fast',
                          activeTag === tag
                            ? 'border-primary bg-primary/12 font-medium text-primary'
                            : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
                        )}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* 极简项目清单（无硬横线 divide-y，仅保留「详情」「移出」） */}
              <section
                aria-label={t('library.listAria')}
                className="space-y-1 rounded-xl border border-border bg-card p-1.5 shadow-2xs"
              >
                {filtered.length === 0 ? (
                  <div className="px-4 py-10 text-center text-[13px] text-muted-foreground">
                    {t('library.noMatch')}
                  </div>
                ) : (
                  filtered.map((repo) => (
                    <div
                      key={repo.repoId}
                      data-slot="registered-repo-row"
                      data-repo-id={repo.repoId}
                      className="flex items-center justify-between gap-4 rounded-lg px-3.5 py-3 tx-fast hover:bg-accent/55"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenDetail(repo.repoId)}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 text-left"
                      >
                        <RepoAvatar repo={repo} size="sm" />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-[14px] font-medium text-foreground">
                              {repo.displayName}
                            </span>
                            {(repo.tags ?? []).map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex max-w-full items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                              >
                                <Tag className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                                <span className="truncate">{tag}</span>
                              </span>
                            ))}
                          </div>
                          <div
                            className="truncate font-mono text-[12px] text-muted-foreground select-text"
                            title={repo.originRootPath}
                          >
                            {repo.originRootPath}
                          </div>
                          {repo.description ? (
                            <p className="truncate text-[12.5px] text-muted-foreground/90">
                              {repo.description}
                            </p>
                          ) : null}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-slot="registered-repo-detail-btn"
                          aria-label={t('library.detailAria', { name: repo.displayName })}
                          onClick={() => onOpenDetail(repo.repoId)}
                          className="h-7 shrink-0 whitespace-nowrap bg-background px-2.5 text-[12px]"
                        >
                          {t('library.detail')}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-slot="registered-repo-remove-btn"
                          aria-label={t('library.removeAria', { name: repo.displayName })}
                          onClick={() => onRequestRemove(repo)}
                          className="h-7 shrink-0 whitespace-nowrap px-2.5 text-[12px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                        >
                          {t('common.remove')}
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </section>
  );
};
ProjectsLibraryView.displayName = 'ProjectsLibraryView';
