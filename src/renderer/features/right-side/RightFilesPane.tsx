/**
 * `[Renderer]` 右侧协作面板工作区文件树与预览抽屉入口组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0016`、`design/0024`、`spec/0007` 与 `spec/0008`。
 */

import * as React from 'react';
import { AtSign, ChevronsDownUp, ChevronsRight, FilePlus2, LocateFixed, RefreshCw } from 'lucide-react';
import type { DirectoryEntry__Output, MentionCandidate__Output } from '@shared/types/index';
import { SearchFilterInput } from '@/components/common/SearchFilterInput';
import { FileTypeColorIcon } from '@/components/icons';
import { FileTree } from '@/components/ui/file-tree';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import {
  resolveActiveMountForSession,
  resolveSessionFocusWorkspaceRoot,
  resolveSessionMounts,
  useProjectStore,
} from '@/stores/project.store';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import {
  EXTERNAL_WORKSPACE_ROOT,
  tryNormalizeWorkspaceRelativePath,
  useWorkspaceStore,
  workspaceRelativePath,
} from '@/stores/workspace.store';
import { splitGitChanges } from '@/stores/workspace/helpers';
import { cn } from '@/lib/utils';
import { FileGitStatusBadge, normalizeFileGitStatus } from './files/FileGitStatusBadge';
import { FilePreviewSheet } from './files/FilePreviewSheet';
import { getFilePreviewKind } from './files/filePreview';
import { MountRepoSwitcher, UnmountedWorkspaceEmptyState } from './MountRepoSwitcher';
import { getFileBasename } from './rightPaneUtils';

export interface RightFilesPaneProps {
  paneIdx: 0 | 1;
  pane: RightPaneState;
  /** 是否处于大屏基础宽度内嵌直显双栏态。 */
  inlineDetail?: boolean;
  className?: string;
}

const EMPTY_DIRS: string[] = [];
const action = 'rounded p-1 text-muted-foreground hover:bg-accent hover:text-primary';

export const RightFilesPane: React.FC<RightFilesPaneProps> = ({
  paneIdx,
  pane,
  inlineDetail = false,
  className,
}) => {
  const session = useSessionStore((state) => state.view.session);
  const projectsById = useProjectStore((state) => state.projectsById);
  const activeMountIdBySession = useProjectStore((state) => state.activeMountIdBySession);
  const setActiveMountForSession = useProjectStore((state) => state.setActiveMountForSession);
  const rightOpen = useUiStore((state) => state.rightOpen);
  const rowHeight = useUiStore((state) => state.resolvedFonts.fileTreeRowHeightPx);
  const mounts = React.useMemo(
    () => resolveSessionMounts(session, projectsById),
    [projectsById, session],
  );
  const activeMount = React.useMemo(
    () => resolveActiveMountForSession(session, projectsById, activeMountIdBySession),
    [activeMountIdBySession, projectsById, session],
  );
  // 仅当存在活跃会话且聚焦到真实挂载仓（或兼容旧单仓）时才允许读取文件系统，0 挂载与无会话一律为空态。
  const root = session
    ? resolveSessionFocusWorkspaceRoot(session, projectsById, activeMountIdBySession)
    : '';
  const directoryCache = useWorkspaceStore((state) => state.directoryCache);
  const expanded = useWorkspaceStore((state) => state.expandedDirs[root] ?? EMPTY_DIRS);
  const unsupported = useWorkspaceStore((state) => state.supportsFsRpc === false);
  const revealFileRequest = useWorkspaceStore((state) => state.revealFileRequest);
  const gitStatus = useWorkspaceStore((state) => state.gitStatusByRoot[root]);
  const [query, setQuery] = React.useState(pane.fsFilter.trim());
  const [found, setFound] = React.useState<MentionCandidate__Output[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [searchError, setSearchError] = React.useState<string | null>(null);
  const [treeError, setTreeError] = React.useState<string | null>(null);
  const requests = React.useRef(new Set<string>());
  const revealed = revealFileRequest && revealFileRequest.root === root ? revealFileRequest.path : null;
  const revealNonce = revealFileRequest && revealFileRequest.root === root ? revealFileRequest.nonce : undefined;
  const activeExternalTab = React.useMemo(
    () =>
      pane.selectedItemPath
        ? pane.openFileTabs.find(
            (tab) =>
              (tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT) &&
              tab.path === pane.selectedItemPath,
          ) ?? null
        : null,
    [pane.openFileTabs, pane.selectedItemPath],
  );
  const externalTabs = React.useMemo(
    () =>
      pane.openFileTabs.filter(
        (tab) => tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT,
      ),
    [pane.openFileTabs],
  );
  const isExternalSheet = Boolean(activeExternalTab);
  const selected =
    !isExternalSheet && pane.selectedItemPath && root
      ? tryNormalizeWorkspaceRelativePath(root, pane.selectedItemPath)
      : null;
  const activeSheetRoot = isExternalSheet ? EXTERNAL_WORKSPACE_ROOT : root;
  const activeSheetPath = isExternalSheet ? activeExternalTab!.path : selected;
  const search = Boolean(pane.fsFilter.trim());
  const flat = search || unsupported;
  const term = search ? query : '';
  const limit = search ? 200 : 300;
  const searchCached = useWorkspaceStore((state) => state.mentionsCache[`${root}::${term}::${limit}`]);
  const ws = useWorkspaceStore.getState;
  const ui = useUiStore.getState;
  const canPickLocalFile =
    getPlatformCapabilities().runtime === 'electron' &&
    typeof getVerdorClient().selectFile === 'function';
  const [isExternalDragOver, setIsExternalDragOver] = React.useState(false);

  React.useEffect(() => {
    if (!pane.fsFilter.trim() && query) {
      setQuery('');
    }
  }, [pane.fsFilter, query]);

  const openPathsForRoot = React.useMemo(() => {
    const paths = pane.openFileTabs
      .filter((tab) => !tab.isExternal && tab.root !== EXTERNAL_WORKSPACE_ROOT && (!tab.root || tab.root === root))
      .map((tab) => tab.path);
    if (selected && !paths.includes(selected)) {
      paths.push(selected);
    }
    return paths;
  }, [pane.openFileTabs, root, selected]);

  React.useEffect(() => {
    if (!root) return;
    ws().ensureWorkspaceWatch(root);
    if (!rightOpen) return;
    void ws().loadWorkspaceGit(root, { silent: Boolean(ws().gitStatusByRoot[root]) });
    void ws().revalidateWorkspaceFiles(root, openPathsForRoot);
  }, [root, rightOpen, ws]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (!root || !rightOpen || flat) return;
    let active = true;
    setTreeError(null);
    for (const dir of ['', ...expanded]) {
      const key = `${root}::${dir}`;
      if (directoryCache[key] || requests.current.has(key)) continue;
      requests.current.add(key);
      void ws().loadDirectory(root, dir).catch((error: unknown) => {
        if (active) setTreeError(String(error));
      }).finally(() => requests.current.delete(key));
    }
    return () => { active = false; };
  }, [root, rightOpen, expanded, directoryCache, flat, ws]);

  React.useEffect(() => {
    if (!root || !rightOpen || !flat || (search && term !== pane.fsFilter.trim())) return;
    if (searchCached) {
      setFound(searchCached);
      setSearching(false);
      setSearchError(null);
      return;
    }
    setSearching(true);
    setSearchError(null);
    let active = true;
    void ws().completeMention(root, term, limit).then((items) => {
      if (active) setFound(items);
    }, (error: unknown) => {
      if (active) { setFound([]); setSearchError(String(error)); }
    }).finally(() => {
      if (active) setSearching(false);
    });
    return () => { active = false; };
  }, [root, flat, search, term, limit, searchCached, pane.fsFilter, ws]);

  const searchPaths = React.useMemo(() => [...new Set(found
    .filter((candidate) => !/^(directory|dir|folder)$/i.test(candidate.kind))
    .map((candidate) => workspaceRelativePath(root, candidate.path))
    .filter((path) => path && !path.startsWith('/') && !path.split('/').includes('..')))], [found, root]);

  const directories = React.useMemo(() => {
    const prefix = `${root}::`;
    return Object.fromEntries(Object.entries(directoryCache)
      .filter(([key]) => key.startsWith(prefix)).map(([key, entries]) => [key.slice(prefix.length), entries]));
  }, [root, directoryCache]);

  const treeEntryGitStatusByPath = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const entries of Object.values(directories)) {
      for (const entry of entries) {
        if (!entry.isDir && normalizeFileGitStatus(entry.gitStatus)) {
          map.set(entry.path, entry.gitStatus);
        }
      }
    }
    return map;
  }, [directories]);

  const gitStatusByPath = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const change of gitStatus?.changes ?? []) {
      const normalized = normalizeFileGitStatus(change.status);
      if (!normalized) continue;
      const existing = map.get(change.path);
      // 同一文件存在多条最新变更记录时，保留合并冲突最高优先级。
      if (existing && normalizeFileGitStatus(existing) === 'C') continue;
      map.set(change.path, change.status);
    }
    // 合并目录树条目自带的 gitStatus，确保 gitStatus 尚在静默刷新时仍立即可见。
    for (const [entryPath, status] of treeEntryGitStatusByPath) {
      if (!map.has(entryPath)) {
        map.set(entryPath, status);
      }
    }
    return map;
  }, [treeEntryGitStatusByPath, gitStatus]);

  const quote = (path: string) => {
    ws().enqueueComposerQuote({ filePath: path, label: `@${path}`, kind: 'file' });
    ui().pushToast(`已引用 ${getFileBasename(path)}`);
  };

  const open = (path: string, targetMode: 'auto' | 'diff' = 'auto', pinned = false) => {
    const kind = getFilePreviewKind(path);
    const resolvedMode =
      targetMode === 'diff' ? 'diff' : kind === 'source' ? 'source' : 'render';
    ws().selectFile(path);
    ui().openFileTabInPane(paneIdx, root, path, { pinned, mode: resolvedMode });
    if (root) {
      ws().ensureWorkspaceWatch(root, { force: true });
    }
  };

  const openDiff = (path: string) => {
    open(path, 'diff', false);
  };

  const refreshFiles = () => {
    if (!root || refreshing) return;
    setRefreshing(true);
    void Promise.allSettled([
      ws().revalidateWorkspaceFiles(root, openPathsForRoot),
      ws().loadWorkspaceGit(root, { silent: true }),
    ]).finally(() => setRefreshing(false));
  };

  const locate = (path: string) => {
    ws().revealFileInTree(root, path);
    ui().setPaneFsFilter(paneIdx, '');
    setQuery('');
  };

  const selectedChanges = splitGitChanges(gitStatus?.changes.filter((entry) => entry.path === selected) ?? []);
  const selectedFallbackGitStatus = selected
    ? normalizeFileGitStatus(treeEntryGitStatusByPath.get(selected))
    : null;
  const hasSelectedDiff = selectedChanges.length > 0 || Boolean(selectedFallbackGitStatus);
  const handlePickExternalFile = React.useCallback(async () => {
    const client = getVerdorClient();
    if (typeof client.selectFile !== 'function') return;
    try {
      const picked = await client.selectFile();
      if (picked && picked.trim()) {
        ws().openRightSideForFile(picked.trim(), paneIdx);
      }
    } catch {
      ui().pushToast('打开本地文件选择器失败，请重试', 'error');
    }
  }, [paneIdx, ui, ws]);

  const hasDroppedFiles = (event: React.DragEvent): boolean =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files') ||
    (event.dataTransfer?.files?.length ?? 0) > 0;

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!hasDroppedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!isExternalDragOver) setIsExternalDragOver(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsExternalDragOver(false);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    setIsExternalDragOver(false);
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;
    event.preventDefault();
    const client = getVerdorClient();
    let opened = 0;
    for (const file of Array.from(files)) {
      const localPath = typeof client.getPathForFile === 'function' ? client.getPathForFile(file).trim() : '';
      if (localPath) {
        ws().openRightSideForFile(localPath, paneIdx);
        opened += 1;
      }
    }
    if (opened === 0) {
      ui().pushToast('当前浏览器环境暂不支持直接读取拖拽文件的本机路径', 'info');
    }
  };

  const renderQuote = (entry: Pick<DirectoryEntry__Output, 'isDir' | 'path'>) => entry.isDir ? null : (
    <button type="button" className={cn(action, 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
      title={`引用 ${entry.path}`} aria-label={`引用 ${entry.path}`}
      onPointerDown={(event) => { event.stopPropagation(); }}
      onMouseDown={(event) => { event.stopPropagation(); }}
      onClick={(event) => { event.stopPropagation(); quote(entry.path); }}>
      <AtSign className="size-3" />
    </button>
  );

  const isOverlaySheet = pane.sheetOpen && !inlineDetail;
  const showDetail = isOverlaySheet || inlineDetail;

  return (
    <div
      data-slot="right-files-pane"
      data-inline-detail={inlineDetail ? 'true' : 'false'}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        'flex min-h-0 flex-1 overflow-hidden',
        isExternalDragOver && 'ring-2 ring-inset ring-primary/50 bg-accent/15',
        className,
      )}
    >
      {showDetail && (
        activeSheetPath ? (
          <FilePreviewSheet
            key={`${activeSheetRoot}::${activeSheetPath}`}
            root={activeSheetRoot}
            path={activeSheetPath}
            isExternal={isExternalSheet}
            paneIdx={paneIdx}
            mode={pane.fsViewMode}
            hasDiff={isExternalSheet ? false : hasSelectedDiff}
            staged={!isExternalSheet && selectedChanges.length > 0 && selectedChanges.every((change) => change.staged)}
            onQuote={() => quote(activeSheetPath)}
            hideCollapseButton={!isOverlaySheet}
          />
        ) : (
          <div data-slot="right-files-sheet-empty" className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
            {isOverlaySheet ? (
              <div className="flex h-10 shrink-0 items-center justify-end border-b border-border px-2">
                <button type="button" className={action} title="收起预览" aria-label="收起预览"
                  onClick={() => ui().collapsePaneSheet(paneIdx)}>
                  <ChevronsRight className="size-4" />
                </button>
              </div>
            ) : null}
            <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
              在右侧选择文件即可查看内容
            </div>
          </div>
        )
      )}
      <div data-slot="right-files-list" className={cn('flex min-w-0 flex-col overflow-hidden',
        showDetail ? 'w-[280px] shrink-0 border-l border-border' : 'flex-1')}>
        <MountRepoSwitcher
          mounts={mounts}
          activeMountId={activeMount?.mountId ?? null}
          onSelectMount={(mountId) => {
            if (!session?.sessionId) return;
            ui().collapsePaneSheet(paneIdx);
            setActiveMountForSession(session.sessionId, mountId);
          }}
        />
        <div className="flex h-9 shrink-0 items-center justify-between gap-2 px-2 text-xs">
          <span className="truncate font-mono text-[length:var(--code-font-size)]" title={root}>
            {activeMount?.mountAlias || getFileBasename(root) || '未关联项目'}
          </span>
          <div className="flex shrink-0 items-center gap-0.5">
            {canPickLocalFile ? (
              <button
                type="button"
                data-slot="files-open-external-btn"
                className={action}
                title="打开外部文件"
                aria-label="打开外部文件"
                onClick={() => void handlePickExternalFile()}
              >
                <FilePlus2 className="size-3.5" strokeWidth={1.75} />
              </button>
            ) : null}
            <button
              type="button"
              data-slot="files-refresh-btn"
              className={action}
              title="刷新文件列表"
              aria-label="刷新文件列表"
              disabled={!root || refreshing}
              onClick={refreshFiles}
            >
              <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} strokeWidth={1.75} />
            </button>
            <button type="button" className={action} title="折叠全部" aria-label="折叠全部" disabled={!root || !expanded.length}
              onClick={() => ws().setExpandedDirs(root, [])}><ChevronsDownUp className="size-4" strokeWidth={1.75} /></button>
          </div>
        </div>
        {!root ? (
          <UnmountedWorkspaceEmptyState
            moduleLabel="工作区文件树与源码预览"
            onOpenExternalFile={canPickLocalFile ? () => void handlePickExternalFile() : undefined}
            externalTabsSlot={
              externalTabs.length > 0 ? (
                <div
                  data-slot="external-tabs-quick-list"
                  className="mt-2 w-full max-w-[260px] space-y-1 text-left"
                >
                  <div className="px-1 text-[11px] font-medium text-muted-foreground">
                    已打开外部文件
                  </div>
                  {externalTabs.map((tab) => (
                    <button
                      key={tab.path}
                      type="button"
                      title={tab.path}
                      onClick={() => ui().activateFileTabInPane(paneIdx, tab.root, tab.path)}
                      className="flex w-full items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-1 text-left text-[11.5px] text-foreground tx-fast cursor-pointer hover:bg-accent"
                    >
                      <FileTypeColorIcon filePath={tab.path} size={13} className="shrink-0" />
                      <span className="min-w-0 flex-1 truncate font-mono">{getFileBasename(tab.path)}</span>
                    </button>
                  ))}
                </div>
              ) : null
            }
          />
        ) : (
          <>
        <div className="px-2 pb-2">
          <SearchFilterInput aria-label="搜索工作区文件" placeholder="搜索文件…" value={pane.fsFilter} debounceMs={160}
            onChange={(value) => { ui().setPaneFsFilter(paneIdx, value); if (!value.trim()) setQuery(''); }}
            onDebouncedChange={(value) => setQuery(value.trim())} disabled={!root} />
        </div>
        {unsupported && <p className="px-3 pb-2 text-xs text-muted-foreground">当前 Daemon 仅支持路径补全。升级后可展开目录并预览文件。</p>}
        {flat ? (
          <div className="min-h-0 flex-1 overflow-auto">
            {searchError ? <p role="alert" className="p-3 text-xs text-destructive">{searchError}</p>
              : searching || search && query !== pane.fsFilter.trim() ? <p className="p-3 text-xs">正在搜索…</p>
              : !searchPaths.length ? <p className="p-3 text-xs text-muted-foreground">无匹配文件</p>
              : searchPaths.map((path) => (
                  <div
                    key={path}
                    data-slot="right-files-search-row"
                    data-entry-path={path}
                    title={path}
                    style={{ height: rowHeight }}
                    className={cn(
                      'group flex items-center gap-1.5 px-2 text-xs hover:bg-accent/55',
                      selected === path && 'bg-accent',
                    )}
                  >
                    <button
                      type="button"
                      data-slot="right-files-search-open-btn"
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                      onClick={() => open(path)}
                      onDoubleClick={() => open(path, 'auto', true)}
                    >
                      <FileTypeColorIcon filePath={path} size={14} className="shrink-0" />
                      <span className="min-w-0 flex-1 truncate font-mono text-[length:var(--code-font-size)]">{path}</span>
                    </button>
                    {!unsupported && (
                      <button
                        type="button"
                        className={action}
                        title="定位到目录树"
                        aria-label={`定位 ${path}`}
                        onPointerDown={(event) => { event.stopPropagation(); }}
                        onMouseDown={(event) => { event.stopPropagation(); }}
                        onClick={(event) => {
                          event.stopPropagation();
                          open(path);
                          locate(path);
                        }}
                      >
                        <LocateFixed className="size-3.5" />
                      </button>
                    )}
                    {renderQuote({ path, isDir: false })}
                    <FileGitStatusBadge
                      status={gitStatusByPath.get(path)}
                      filePath={path}
                      onClick={() => openDiff(path)}
                    />
                  </div>
              ))}
          </div>
        ) : (
          <>
            {treeError && <p role="alert" className="p-3 text-xs text-destructive">{treeError}</p>}
            {directories['']?.length === 0 && <p className="p-3 text-xs text-muted-foreground">工作区没有文件</p>}
            <FileTree
              key={root}
              directories={directories}
              expanded={expanded}
              selectedPath={selected}
              revealPath={revealed}
              revealNonce={revealNonce}
              gitStatusByPath={gitStatusByPath}
              onExpandedChange={(paths) => ws().setExpandedDirs(root, paths)}
              onOpen={(entry) => open(entry.path)}
              onPin={(entry) => open(entry.path, 'auto', true)}
              onOpenDiff={(entry) => openDiff(entry.path)}
              renderActions={renderQuote}
            />
          </>
        )}
          </>
        )}
      </div>
    </div>
  );
};
RightFilesPane.displayName = 'RightFilesPane';
