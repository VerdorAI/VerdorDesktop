/**
 * `[Renderer]` 「项目 → 全部项目」极简项目库主画板（无 `Beta` 标识，`design/0076`、`design/0082`）。
 *
 * @remarks
 * - 列表行默认保持极简克制：左侧展示三态项目图标、名称、轻量分支与改动微标、统一全局标签胶囊（{@link TagPill}）、
 *   物理路径与简介，右侧仅保留「详情」与「移出」两项操作（零常驻复选框）；
 * - 顶栏提供按需「批量打标」开关，开启后显露多选框与吸顶批量打标条，支持批量追加或移除全局标签；
 * - 点击行内全局标签胶囊可直达「标签管理」对应标签的项目分栏，点击行主体或「详情」下钻进入 {@link ProjectDetailView}。
 */

import * as React from 'react';
import { useRouter } from '@tanstack/react-router';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckSquare,
  FolderPlus,
  GitBranch,
  Loader2,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Tags,
} from 'lucide-react';
import type { RegisteredRepo__Output, RepoTagRef__Output } from '@shared/types/index';
import { ContextualDeviceScopePill } from '@/components/common/ContextualDeviceScopePill';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import { TagPill } from '@/components/ui/tag-pill';
import { TagLucideIcon } from '@/components/ui/tag-registry';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import {
  isProjectServiceUnimplemented,
  resolveRepoTags,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  lookupCanvasRepoGit,
  useWorkspaceCanvasStore,
} from '@/stores/workspace-canvas.store';
import {
  makeNormalizedTagKey,
  ProjectDeviceBadge,
  repoRefsMatchNormalizedTagKey,
} from './projectDeviceHelpers';
import { RepoAvatar } from './RepoAvatar';

// ==============================
// 导出属性契约与私有筛选辅助
// ==============================

const MAX_INLINE_REPO_TAGS = 4;

interface LibraryFilterTagEntry {
  readonly key: string;
  readonly tagId: string;
  readonly name: string;
  readonly icon: string;
  readonly colorToken: string;
}

function tagFilterKeyForRef(ref: RepoTagRef__Output): string {
  return ref.tagId ? ref.tagId : `legacy:${ref.name.trim().toLowerCase()}`;
}

function useSafeRouter() {
  try {
    return useRouter({ warn: false });
  } catch {
    return undefined;
  }
}

/** {@link ProjectsLibraryView} 组件输入属性。 */
export interface ProjectsLibraryViewProps {
  readonly repos: readonly RegisteredRepo__Output[];
  /** 可选按 `repoId` 映射所属设备 ID（多设备混排时用于路由 RPC、Git 快照与展示设备微标）。 */
  readonly repoNodeById?: Readonly<Record<string, string>>;
  /** 多设备「全部设备」混排视角开关：为 true 时展示设备色点微标并按归一化标签名聚合筛选。 */
  readonly showDeviceBadges?: boolean;
  /** 顶栏上下文设备范围胶囊切换回调（同步 `/nodes/all/projects` 与 `/nodes/$nodeId/projects`）。 */
  readonly onScopeChange?: (nextScope: 'all' | string) => void;
  readonly loading: boolean;
  readonly unsupported: boolean;
  readonly sidebarOpen: boolean;
  readonly isElectron: boolean;
  readonly hasMacTrafficLights: boolean;
  readonly isNarrowViewport: boolean;
  readonly onExpandSidebar: () => void;
  readonly onRefresh: () => void;
  readonly onOpenAddProject: () => void;
  readonly onOpenDetail: (repoId: string, nodeId?: string) => void;
  readonly onRequestRemove: (repo: RegisteredRepo__Output, nodeId?: string) => void;
  /** 可选初始筛选的全局标签 ID（对应 URL `tagFilter`）。 */
  readonly initialTagFilter?: string;
  /** 可选点击行内标签胶囊直达「标签管理」对应标签的回调。 */
  readonly onOpenTagDetail?: (tagId: string) => void;
  /** 可选点击「管理标签 ↗」直达「标签管理」的回调。 */
  readonly onManageTags?: () => void;
  /** 可选由父级接管批量打标弹窗的回调；省略时在组件内联批量操作面板直接执行。 */
  readonly onRequestBatchTagRepos?: (repoIds: string[]) => void;
}

/**
 * `[Renderer]` 「项目 → 全部项目」极简已授权项目清单视图。
 */
export const ProjectsLibraryView: React.FC<ProjectsLibraryViewProps> = ({
  repos,
  repoNodeById,
  showDeviceBadges = false,
  onScopeChange,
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
  initialTagFilter,
  onOpenTagDetail,
  onManageTags,
  onRequestBatchTagRepos,
}) => {
  const { t } = useAppTranslation('projects');
  const router = useSafeRouter();
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const nodeKey = activeNodeId || 'default';

  const tagDefinitions = useSessionStore((s) => s.tagDefinitions);
  const loadTagDefinitions = useSessionStore((s) => s.loadTagDefinitions);
  const batchUpdateRepoTags = useProjectStore((s) => s.batchUpdateRepoTags);
  const repoGitByPath = useWorkspaceCanvasStore((s) => s.repoGitByPath);
  const setLastProjectsView = useWorkspaceCanvasStore((s) => s.setLastProjectsView);
  const pushToast = useUiStore((s) => s.pushToast);

  const [query, setQuery] = React.useState('');
  const [activeTagKey, setActiveTagKey] = React.useState<string>(() =>
    initialTagFilter?.trim() ? initialTagFilter.trim() : 'all',
  );
  const [bulkMode, setBulkMode] = React.useState(false);
  const [selectedRepoIds, setSelectedRepoIds] = React.useState<Set<string>>(() => new Set());
  const [inlineBatchPanelOpen, setInlineBatchPanelOpen] = React.useState(false);
  const [inlineBatchAction, setInlineBatchAction] = React.useState<'add' | 'remove'>('add');
  const [inlineBatchTagIds, setInlineBatchTagIds] = React.useState<string[]>([]);
  const [batchSubmitting, setBatchSubmitting] = React.useState(false);

  React.useEffect(() => {
    void loadTagDefinitions();
  }, [loadTagDefinitions]);

  React.useEffect(() => {
    if (initialTagFilter !== undefined) {
      setActiveTagKey(initialTagFilter.trim() || 'all');
    }
  }, [initialTagFilter]);

  const resolvedTagsByRepoId = React.useMemo(() => {
    const map = new Map<string, RepoTagRef__Output[]>();
    for (const repo of repos) {
      map.set(repo.repoId, resolveRepoTags(repo, tagDefinitions));
    }
    return map;
  }, [repos, tagDefinitions]);

  const filterTags = React.useMemo<readonly LibraryFilterTagEntry[]>(() => {
    const map = new Map<string, LibraryFilterTagEntry>();
    for (const repo of repos) {
      const refs = resolvedTagsByRepoId.get(repo.repoId) ?? [];
      for (const ref of refs) {
        // 多设备「全部设备」混排视角按归一化标签名（name.trim().toLowerCase()）跨设备聚合
        const key = showDeviceBadges ? makeNormalizedTagKey(ref.name) : tagFilterKeyForRef(ref);
        if (!map.has(key)) {
          map.set(key, {
            key,
            tagId: ref.tagId,
            name: ref.name,
            icon: ref.icon,
            colorToken: ref.colorToken,
          });
        }
      }
    }
    return Array.from(map.values());
  }, [repos, resolvedTagsByRepoId, showDeviceBadges]);

  React.useEffect(() => {
    if (activeTagKey === 'all') return;
    if (filterTags.some((item) => item.key === activeTagKey)) return;
    // 若 URL 传入的 initialTagFilter 为标签 ID 但该标签在当前已加载项目中不存在，回落「全部」
    if (repos.length > 0) {
      setActiveTagKey('all');
    }
  }, [activeTagKey, filterTags, repos.length]);

  // 项目清单变化时剔除已移除项目的勾选态
  React.useEffect(() => {
    const validIds = new Set(repos.map((r) => r.repoId));
    setSelectedRepoIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [repos]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return repos.filter((repo) => {
      const refs = resolvedTagsByRepoId.get(repo.repoId) ?? [];
      if (activeTagKey !== 'all') {
        const matchedTag = showDeviceBadges && activeTagKey.startsWith('norm:')
          ? repoRefsMatchNormalizedTagKey(refs, activeTagKey)
          : refs.some((ref) => tagFilterKeyForRef(ref) === activeTagKey);
        if (!matchedTag) {
          return false;
        }
      }
      if (!q) return true;
      return (
        repo.displayName.toLowerCase().includes(q) ||
        repo.originRootPath.toLowerCase().includes(q) ||
        (repo.description ?? '').toLowerCase().includes(q) ||
        refs.some((ref) => ref.name.toLowerCase().includes(q))
      );
    });
  }, [activeTagKey, query, repos, resolvedTagsByRepoId, showDeviceBadges]);

  const selectedIdsList = React.useMemo(
    () => Array.from(selectedRepoIds),
    [selectedRepoIds],
  );

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((repo) => selectedRepoIds.has(repo.repoId));

  const handleNavigateToTags = React.useCallback(() => {
    if (onManageTags) {
      onManageTags();
      return;
    }
    if (!router || !activeNodeId) return;
    setLastProjectsView(nodeKey, { view: 'tags' });
    void router.navigate({
      to: '/nodes/$nodeId/projects' as never,
      params: { nodeId: activeNodeId } as never,
      search: { view: 'tags' } as never,
    });
  }, [activeNodeId, nodeKey, onManageTags, router, setLastProjectsView]);

  const handleOpenTagDetail = React.useCallback(
    (tagId: string) => {
      if (!tagId) return;
      if (onOpenTagDetail) {
        onOpenTagDetail(tagId);
        return;
      }
      if (!router || !activeNodeId) return;
      setLastProjectsView(nodeKey, { view: 'tags' });
      void router.navigate({
        to: '/nodes/$nodeId/projects' as never,
        params: { nodeId: activeNodeId } as never,
        search: { view: 'tags', tag: tagId, tagTab: 'projects' } as never,
      });
    },
    [activeNodeId, nodeKey, onOpenTagDetail, router, setLastProjectsView],
  );

  const toggleBulkMode = React.useCallback(() => {
    setBulkMode((prev) => {
      const next = !prev;
      if (!next) {
        setSelectedRepoIds(new Set());
        setInlineBatchPanelOpen(false);
        setInlineBatchTagIds([]);
      }
      return next;
    });
  }, []);

  const toggleSelectRepo = React.useCallback((repoId: string) => {
    setSelectedRepoIds((prev) => {
      const next = new Set(prev);
      if (next.has(repoId)) next.delete(repoId);
      else next.add(repoId);
      return next;
    });
  }, []);

  const toggleSelectAllFiltered = React.useCallback(() => {
    setSelectedRepoIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const repo of filtered) next.delete(repo.repoId);
      } else {
        for (const repo of filtered) next.add(repo.repoId);
      }
      return next;
    });
  }, [allFilteredSelected, filtered]);

  const toggleInlineBatchTag = React.useCallback((tagId: string) => {
    setInlineBatchTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    );
  }, []);

  const handleApplyInlineBatchTags = React.useCallback(async () => {
    if (selectedIdsList.length === 0 || inlineBatchTagIds.length === 0 || batchSubmitting) return;
    setBatchSubmitting(true);
    try {
      const idsByNode = new Map<string, string[]>();
      for (const repoId of selectedIdsList) {
        const ownerNode = repoNodeById?.[repoId] || '';
        const list = idsByNode.get(ownerNode) ?? [];
        list.push(repoId);
        idsByNode.set(ownerNode, list);
      }
      let totalUpdated = 0;
      let totalSkipped = 0;
      for (const [ownerNode, nodeRepoIds] of idsByNode.entries()) {
        const result = await batchUpdateRepoTags(
          {
            repoIds: nodeRepoIds,
            ...(inlineBatchAction === 'add'
              ? { addTagIds: inlineBatchTagIds }
              : { removeTagIds: inlineBatchTagIds }),
          },
          ownerNode || undefined,
        );
        totalUpdated += result.updatedCount;
        totalSkipped += result.skippedLimitCount;
      }
      if (totalSkipped > 0) {
        pushToast(
          inlineBatchAction === 'add'
            ? t('tags.batchReposAddedPartialToast', {
                count: totalUpdated,
                skipped: totalSkipped,
              })
            : t('tags.batchReposRemovedPartialToast', {
                count: totalUpdated,
                skipped: totalSkipped,
              }),
          'warning',
        );
      } else {
        pushToast(
          inlineBatchAction === 'add'
            ? t('tags.batchReposAddedToast', { count: totalUpdated })
            : t('tags.batchReposRemovedToast', { count: totalUpdated }),
        );
      }
      setInlineBatchTagIds([]);
      setInlineBatchPanelOpen(false);
    } catch (err) {
      if (isProjectServiceUnimplemented(err)) {
        pushToast(t('tags.legacyUpgradeHint'), 'warning');
      } else {
        pushToast(presentError(err).message || t('tags.batchReposFailedToast'), 'error');
      }
    } finally {
      setBatchSubmitting(false);
    }
  }, [
    batchSubmitting,
    batchUpdateRepoTags,
    inlineBatchAction,
    inlineBatchTagIds,
    pushToast,
    repoNodeById,
    selectedIdsList,
    t,
  ]);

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
          <ContextualDeviceScopePill mode="scope" onScopeChange={onScopeChange} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="projects-library-bulk-toggle-btn"
            aria-pressed={bulkMode}
            disabled={unsupported || repos.length === 0}
            onClick={toggleBulkMode}
            className={cn(
              'h-[29px] shrink-0 text-[12.5px]',
              bulkMode
                ? 'border-emphasis/50 bg-emphasis/12 text-emphasis hover:bg-emphasis/18 hover:text-emphasis'
                : 'bg-background',
            )}
          >
            <CheckSquare className="size-3.5" strokeWidth={1.75} />
            <span>{bulkMode ? t('tags.exitBatchTagRepos') : t('tags.batchTagRepos')}</span>
          </Button>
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
              {/* 搜索与统一全局标签筛选条 */}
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

                <div
                  data-slot="projects-library-tag-filter-bar"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {filterTags.length > 0 ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setActiveTagKey('all')}
                        className={cn(
                          'h-5 cursor-pointer rounded-md border px-2 text-[11px] leading-none tx-fast',
                          activeTagKey === 'all'
                            ? 'border-emphasis bg-emphasis/12 font-medium text-emphasis'
                            : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
                        )}
                      >
                        {t('common.all')}
                      </button>
                      {filterTags.map((tagItem) => (
                        <TagPill
                          key={tagItem.key}
                          name={tagItem.name}
                          icon={tagItem.icon}
                          colorToken={tagItem.colorToken}
                          size="sm"
                          active={activeTagKey === tagItem.key}
                          dataSlot="projects-library-filter-tag"
                          onClick={() =>
                            setActiveTagKey((prev) => (prev === tagItem.key ? 'all' : tagItem.key))
                          }
                        />
                      ))}
                    </>
                  ) : null}

                  <button
                    type="button"
                    data-slot="projects-library-manage-tags-btn"
                    onClick={handleNavigateToTags}
                    className="inline-flex h-6 cursor-pointer items-center gap-0.5 rounded-md px-2 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                  >
                    <span>{t('tags.manageTagsShort')}</span>
                    <ArrowUpRight className="size-3" strokeWidth={1.85} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* 吸顶克制批量打标条（仅在开启「批量打标」模式时呈现） */}
              {bulkMode ? (
                <div
                  data-slot="projects-library-bulk-bar"
                  className="sticky top-0 z-[var(--z-local-float)] space-y-2.5 rounded-xl border border-emphasis/35 bg-card/95 px-3.5 py-2.5 shadow-sm backdrop-blur-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        data-slot="projects-library-bulk-select-all"
                        onClick={toggleSelectAllFiltered}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[12px] text-foreground tx-fast hover:bg-accent"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'inline-flex size-4 items-center justify-center rounded-sm border tx-fast',
                            allFilteredSelected
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-input bg-background text-transparent',
                          )}
                        >
                          <Check className="size-2.5" strokeWidth={2.5} />
                        </span>
                        <span>{allFilteredSelected ? t('tags.deselectAll') : t('tags.selectAllVisible')}</span>
                      </button>
                      <span className="text-[12px] font-medium text-foreground tabular-nums">
                        {t('tags.selectedReposCount', { count: selectedIdsList.length })}
                      </span>
                      {selectedIdsList.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRepoIds(new Set());
                            setInlineBatchPanelOpen(false);
                          }}
                          className="cursor-pointer rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                        >
                          {t('tags.clearSelection')}
                        </button>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2">
                      {onRequestBatchTagRepos ? (
                        <Button
                          type="button"
                          size="sm"
                          data-slot="projects-library-bulk-apply-trigger"
                          disabled={selectedIdsList.length === 0}
                          onClick={() => onRequestBatchTagRepos(selectedIdsList)}
                          className="h-7 px-2.5 text-[12px]"
                        >
                          <Tags className="size-3.5" strokeWidth={1.75} />
                          <span>{t('tags.batchApplyTrigger')}</span>
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          data-slot="projects-library-bulk-apply-trigger"
                          disabled={selectedIdsList.length === 0}
                          onClick={() => setInlineBatchPanelOpen((prev) => !prev)}
                          className="h-7 px-2.5 text-[12px]"
                        >
                          <Tags className="size-3.5" strokeWidth={1.75} />
                          <span>
                            {inlineBatchPanelOpen
                              ? t('tags.collapseTagPicker')
                              : t('tags.chooseTagsForBatch')}
                          </span>
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* 未由外部弹窗接管时，使用轻量内联批量标签面板原地完成追加 / 移除 */}
                  {!onRequestBatchTagRepos && inlineBatchPanelOpen && selectedIdsList.length > 0 ? (
                    <div
                      data-slot="projects-library-inline-batch-panel"
                      className="space-y-2.5 border-t border-border/65 pt-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-1 rounded-lg bg-muted/70 p-0.5">
                          <button
                            type="button"
                            onClick={() => setInlineBatchAction('add')}
                            className={cn(
                              'h-6 cursor-pointer rounded-md px-2.5 text-[11.5px] font-medium tx-fast',
                              inlineBatchAction === 'add'
                                ? 'bg-background text-foreground shadow-2xs'
                                : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            {t('tags.addTagsAction')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setInlineBatchAction('remove')}
                            className={cn(
                              'h-6 cursor-pointer rounded-md px-2.5 text-[11.5px] font-medium tx-fast',
                              inlineBatchAction === 'remove'
                                ? 'bg-background text-foreground shadow-2xs'
                                : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            {t('tags.removeTagsAction')}
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          {inlineBatchTagIds.length > 0 ? (
                            <span className="text-[11.5px] text-muted-foreground tabular-nums">
                              {t('tags.selectedTagsCount', { count: inlineBatchTagIds.length })}
                            </span>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            data-slot="projects-library-inline-batch-confirm"
                            disabled={batchSubmitting || inlineBatchTagIds.length === 0}
                            onClick={() => void handleApplyInlineBatchTags()}
                            className="h-7 px-2.5 text-[12px]"
                          >
                            {batchSubmitting ? (
                              <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
                            ) : null}
                            <span>
                              {inlineBatchAction === 'add'
                                ? t('tags.applyAddToRepos', { count: selectedIdsList.length })
                                : t('tags.applyRemoveFromRepos', { count: selectedIdsList.length })}
                            </span>
                          </Button>
                        </div>
                      </div>

                      {tagDefinitions.length > 0 ? (
                        <div className="flex max-h-[120px] flex-wrap gap-1.5 overflow-y-auto py-0.5">
                          {tagDefinitions.map((def) => {
                            const picked = inlineBatchTagIds.includes(def.tagId);
                            return (
                              <button
                                key={def.tagId}
                                type="button"
                                disabled={batchSubmitting}
                                aria-pressed={picked}
                                onClick={() => toggleInlineBatchTag(def.tagId)}
                                className={cn(
                                  'inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md border px-1.5 tx-fast',
                                  picked
                                    ? 'border-emphasis/65 bg-emphasis/12 text-foreground'
                                    : 'border-border/70 bg-background/80 text-muted-foreground hover:border-border hover:bg-muted/60',
                                )}
                              >
                                <TagLucideIcon
                                  name={def.icon}
                                  className="size-3 shrink-0"
                                  strokeWidth={1.85}
                                  aria-hidden="true"
                                />
                                <span className="max-w-[128px] truncate text-[11.5px] font-medium">
                                  {def.name}
                                </span>
                                {picked ? (
                                  <Check className="size-3 text-emphasis" strokeWidth={2.25} aria-hidden="true" />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
                          <span>{t('tags.noGlobalTagsForBatch')}</span>
                          <button
                            type="button"
                            onClick={handleNavigateToTags}
                            className="inline-flex cursor-pointer items-center gap-0.5 font-medium text-emphasis hover:underline"
                          >
                            <span>{t('tags.goCreateTag')}</span>
                            <ArrowUpRight className="size-3" strokeWidth={1.85} aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* 极简项目清单（无硬横线 divide-y，行尾仅保留「详情」「移出」） */}
              <section
                aria-label={t('library.listAria')}
                className="space-y-1 rounded-xl border border-border bg-card p-1.5 shadow-2xs"
              >
                {filtered.length === 0 ? (
                  <div className="px-4 py-10 text-center text-[13px] text-muted-foreground">
                    {t('library.noMatch')}
                  </div>
                ) : (
                  filtered.map((repo) => {
                    const checked = selectedRepoIds.has(repo.repoId);
                    const repoNodeId = repoNodeById?.[repo.repoId];
                    const repoDevice = repoNodeId ? devicesById[repoNodeId] : undefined;
                    const resolvedTags = resolvedTagsByRepoId.get(repo.repoId) ?? [];
                    const visibleTags = resolvedTags.slice(0, MAX_INLINE_REPO_TAGS);
                    const overflowTagCount = Math.max(0, resolvedTags.length - visibleTags.length);
                    const gitSnap = lookupCanvasRepoGit(
                      repoGitByPath,
                      repoNodeId || activeNodeId,
                      repo.originRootPath,
                    )?.status;
                    const branchLabel = repo.gitMeta?.currentBranch || gitSnap?.branch || '';
                    const changedCount = gitSnap?.changes?.length ?? 0;

                    return (
                      <div
                        key={repoNodeId ? `${repoNodeId}::${repo.repoId}` : repo.repoId}
                        data-slot="registered-repo-row"
                        data-repo-id={repo.repoId}
                        data-node-id={repoNodeId || undefined}
                        className={cn(
                          'flex items-center justify-between gap-4 rounded-lg px-3.5 py-3 tx-fast hover:bg-accent/55',
                          bulkMode && checked && 'bg-emphasis/8',
                        )}
                      >
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            if (bulkMode) toggleSelectRepo(repo.repoId);
                            else onOpenDetail(repo.repoId, repoNodeId);
                          }}
                          onKeyDown={(event) => {
                            if (event.target !== event.currentTarget) return;
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              if (bulkMode) toggleSelectRepo(repo.repoId);
                              else onOpenDetail(repo.repoId, repoNodeId);
                            }
                          }}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
                        >
                          {bulkMode ? (
                            <span
                              data-slot="registered-repo-select-checkbox"
                              aria-hidden="true"
                              className={cn(
                                'inline-flex size-4 shrink-0 items-center justify-center rounded-sm border tx-fast',
                                checked
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-input bg-background text-transparent',
                              )}
                            >
                              <Check className="size-3" strokeWidth={2.5} />
                            </span>
                          ) : null}

                          <RepoAvatar repo={repo} size="sm" />

                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[14px] font-medium text-foreground">
                                {repo.displayName}
                              </span>

                              {showDeviceBadges && repoDevice ? (
                                <ProjectDeviceBadge
                                  device={repoDevice}
                                  dataSlot="project-device-badge"
                                />
                              ) : null}

                              {branchLabel ? (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-muted-foreground">
                                  <GitBranch className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                                  <span className="max-w-[120px] truncate">{branchLabel}</span>
                                </span>
                              ) : null}

                              {changedCount > 0 ? (
                                <span className="shrink-0 rounded-sm bg-amber/12 px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-amber tabular-nums">
                                  {t('common.changedCount', { count: changedCount })}
                                </span>
                              ) : null}

                              {visibleTags.map((tag) => (
                                <TagPill
                                  key={tag.tagId || `legacy-${tag.name}`}
                                  name={tag.name}
                                  icon={tag.icon}
                                  colorToken={tag.colorToken}
                                  size="sm"
                                  dataSlot="registered-repo-tag-pill"
                                  title={
                                  tag.tagId
                                    ? t('tags.viewTagTitle', { name: tag.name })
                                    : tag.name
                                }
                                  onClick={
                                    tag.tagId
                                      ? (event) => {
                                          event.stopPropagation();
                                          handleOpenTagDetail(tag.tagId);
                                        }
                                      : undefined
                                  }
                                />
                              ))}

                              {overflowTagCount > 0 ? (
                                <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-muted px-1.5 font-mono text-[10.5px] leading-none text-muted-foreground tabular-nums">
                                  +{overflowTagCount}
                                </span>
                              ) : null}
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
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-slot="registered-repo-detail-btn"
                            aria-label={t('library.detailAria', { name: repo.displayName })}
                            onClick={() => onOpenDetail(repo.repoId, repoNodeId)}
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
                            onClick={() => onRequestRemove(repo, repoNodeId)}
                            className="h-7 shrink-0 whitespace-nowrap px-2.5 text-[12px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                          >
                            {t('common.remove')}
                          </Button>
                        </div>
                      </div>
                    );
                  })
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
