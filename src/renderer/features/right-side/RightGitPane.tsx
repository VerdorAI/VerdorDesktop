import * as React from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronsRight,
  GitBranch,
  MessageSquareQuote,
  RefreshCw,
} from 'lucide-react';
import { AsyncActionButton, DiffViewer, EmptyState } from '@/components/common';
import { FileTypeColorIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  GIT_STATUS_BADGE_MAP,
  buildSessionEditMap,
  getFileBasename,
  mergeGitChangeFiles,
  type EnrichedGitFile,
  type GitStageFilter,
} from './rightPaneUtils';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link RightGitPane} 组件属性。
 */
export interface RightGitPaneProps {
  /** 所属右侧面板索引（`0` 为主面板，`1` 为分栏副面板）。 */
  paneIdx: 0 | 1;

  /** 当前面板运行时状态快照，提供 `sheetOpen` 与选中项路径。 */
  pane: RightPaneState;

  /** 可选附加根容器类名。 */
  className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 右侧面板内置「Git 变更与 Diff 审阅」模块槽位。
 *
 * @remarks
 * 交互布局与状态来源：
 * - **双区协作结构**：右侧锚定仓库状态条、可选暂存筛选与变更文件列表（基础态占满宽度，展开 Sheet 后固定为 `w-[280px] shrink-0`）；
 *   左侧仅在 `pane.sheetOpen === true` 时挂载 `DiffViewer` 详情 Sheet；
 * - **会话变更对齐**：通过 {@link mergeGitChangeFiles} 将 `useWorkspaceStore.gitStatus.changes` 与
 *   `useSessionStore` 时间线中的编辑工具补丁及行数统计对齐关联，并支持一键将当前 Diff 引用注入对话输入舱；
 * - **数据懒加载与防重复**：切换 `targetRoot` 时自动触发 `loadWorkspaceGit(targetRoot)` 并使用 `lastLoadedRef` 避免重复拉取。
 *
 * @param props - 组件属性 {@link RightGitPaneProps}
 * @returns Git 模块视图元素
 */
export const RightGitPane: React.FC<RightGitPaneProps> = ({ paneIdx, pane, className }) => {
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const loadingGit = useWorkspaceStore((s) => s.loadingGit);
  const lastError = useWorkspaceStore((s) => s.lastError);
  const loadWorkspaceGit = useWorkspaceStore((s) => s.loadWorkspaceGit);
  const selectFile = useWorkspaceStore((s) => s.selectFile);
  const enqueueComposerQuote = useWorkspaceStore((s) => s.enqueueComposerQuote);

  const selectItemForSheet = useUiStore((s) => s.selectItemForSheet);
  const collapsePaneSheet = useUiStore((s) => s.collapsePaneSheet);
  const pushToast = useUiStore((s) => s.pushToast);

  const session = useSessionStore((s) => s.view.session);
  const timelineItems = useSessionStore((s) => s.view.items);

  const [stageFilter, setStageFilter] = React.useState<GitStageFilter>('all');
  const targetRoot = session?.effectiveCwd || session?.workspaceRoot || workspaceRoot;

  const lastLoadedRef = React.useRef<string>('');
  React.useEffect(() => {
    if (!targetRoot || lastLoadedRef.current === targetRoot) return;
    lastLoadedRef.current = targetRoot;
    void loadWorkspaceGit(targetRoot);
  }, [targetRoot, loadWorkspaceGit]);

  const sessionEditMap = React.useMemo(
    () => buildSessionEditMap(timelineItems),
    [timelineItems],
  );

  const allFiles = React.useMemo<EnrichedGitFile[]>(
    () => mergeGitChangeFiles(gitStatus?.changes ?? [], sessionEditMap),
    [gitStatus?.changes, sessionEditMap],
  );

  const hasStaged = React.useMemo(() => allFiles.some((f) => f.staged), [allFiles]);

  const visibleFiles = React.useMemo(() => {
    if (!hasStaged || stageFilter === 'all') return allFiles;
    if (stageFilter === 'staged') return allFiles.filter((f) => f.staged);
    return allFiles.filter((f) => !f.staged);
  }, [allFiles, hasStaged, stageFilter]);

  const activeFile = React.useMemo<EnrichedGitFile | null>(() => {
    if (!pane.sheetOpen) return null;
    const targetPath = pane.selectedItemPath;
    if (targetPath) {
      const exact = allFiles.find(
        (f) =>
          f.path === targetPath ||
          f.path.endsWith(`/${targetPath}`) ||
          targetPath.endsWith(`/${f.path}`),
      );
      if (exact) return exact;
      return {
        path: targetPath,
        status: 'M',
        staged: false,
      };
    }
    return visibleFiles[0] ?? null;
  }, [allFiles, pane.selectedItemPath, pane.sheetOpen, visibleFiles]);

  const handleSelectFile = (filePath: string) => {
    if (pane.sheetOpen && pane.selectedItemPath === filePath) {
      collapsePaneSheet(paneIdx);
      return;
    }
    selectFile(filePath);
    selectItemForSheet(paneIdx, filePath);
  };

  const handleQuoteActiveFile = () => {
    if (!activeFile) return;
    const baseName = getFileBasename(activeFile.path);
    enqueueComposerQuote({
      filePath: activeFile.path,
      label: `Git:${baseName}`,
      snippet: activeFile.diffPatch?.slice(0, 800),
      kind: 'code',
    });
    pushToast(`已将 ${baseName} 引用到对话输入舱`);
  };

  return (
    <div
      data-slot="right-git-pane"
      className={cn('flex min-h-0 flex-1 overflow-hidden', className)}
    >
      {/* 左侧 Diff 详情 Sheet，严格仅在 sheetOpen === true 时挂载 */}
      {pane.sheetOpen ? (
        <div
          data-slot="right-git-sheet"
          className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background"
        >
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/35 px-3 text-[12px]">
            <div className="flex min-w-0 items-center gap-2">
              {activeFile ? (
                <FileTypeColorIcon filePath={activeFile.path} size={14} className="shrink-0" />
              ) : null}
              <span className="truncate font-mono font-medium text-foreground">
                {activeFile?.path ?? '未选择文件'}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {activeFile ? (
                <button
                  type="button"
                  onClick={handleQuoteActiveFile}
                  className="flex h-6 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11.5px] text-foreground tx-fast cursor-pointer hover:border-primary/50 hover:text-primary"
                  title="引用到对话"
                >
                  <MessageSquareQuote className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>引用到对话</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => collapsePaneSheet(paneIdx)}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                title="收起详情"
                aria-label="收起详情"
              >
                <ChevronsRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto p-3 select-text">
            {activeFile ? (
              activeFile.diffPatch ? (
                <DiffViewer
                  filePath={activeFile.path}
                  diff={activeFile.diffPatch}
                  additions={activeFile.added}
                  deletions={activeFile.removed}
                  showModeToggle
                />
              ) : (
                <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[12.5px] font-medium text-foreground">
                      {activeFile.path}
                    </span>
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                      {GIT_STATUS_BADGE_MAP[activeFile.status]?.label ?? activeFile.status}
                    </span>
                  </div>
                  <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                    当前会话尚未捕获该文件的结构化补丁，且 Daemon 暂未开启按需全量{' '}
                    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11.5px]">
                      GetFileDiff
                    </code>{' '}
                    RPC。可通过引用到对话或终端执行{' '}
                    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11.5px]">
                      git diff
                    </code>{' '}
                    查看完整差异。
                  </p>
                </div>
              )
            ) : (
              <EmptyState
                compact
                bordered
                title="请选择右侧变更文件"
                description="点击右侧锚定列表中的任意文件即可在此审阅 Diff 详情。"
              />
            )}
          </div>
        </div>
      ) : null}

      {/* 右侧锚定 Git 变更文件列表 */}
      <div
        data-slot="right-git-list"
        className={cn(
          'flex min-w-0 flex-col space-y-2 overflow-hidden p-3',
          pane.sheetOpen ? 'w-[280px] shrink-0 border-l border-border' : 'w-full flex-1',
        )}
      >
        {/* 仓库分支、HEAD 提交摘要与刷新控制栏 */}
        <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-border bg-muted/45 px-2.5 py-1.5 text-[12px]">
          <div className="flex min-w-0 items-center gap-1.5 font-mono font-medium text-foreground">
            <GitBranch className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
            <span className="truncate">
              {gitStatus?.branch || (gitStatus?.isGitRepo === false ? '非 Git 仓库' : '未加载分支')}
            </span>
            {gitStatus?.headCommit ? (
              <span className="shrink-0 text-[11px] font-normal text-muted-foreground">
                {gitStatus.headCommit.slice(0, 7)}
              </span>
            ) : null}
            {gitStatus && gitStatus.ahead > 0 ? (
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-primary tabular">
                <ArrowUp className="size-3" strokeWidth={1.75} aria-hidden="true" />
                {gitStatus.ahead}
              </span>
            ) : null}
            {gitStatus && gitStatus.behind > 0 ? (
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground tabular">
                <ArrowDown className="size-3" strokeWidth={1.75} aria-hidden="true" />
                {gitStatus.behind}
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <span className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
              后设计
            </span>
            <AsyncActionButton
              variant="ghost"
              size="icon-sm"
              loading={loadingGit}
              disabled={!targetRoot}
              aria-label="刷新 Git 状态"
              title="刷新 Git 状态"
              onClick={async () => {
                if (targetRoot) await loadWorkspaceGit(targetRoot);
              }}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
            </AsyncActionButton>
          </div>
        </div>

        {/* 存在已暂存改动时展示「全部 / 已暂存 / 未暂存」切换条 */}
        {hasStaged ? (
          <div className="flex shrink-0 items-center gap-1 rounded-lg bg-muted/50 p-0.5 text-[11.5px]">
            {(
              [
                ['all', '全部'],
                ['staged', '已暂存'],
                ['unstaged', '未暂存'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setStageFilter(value)}
                className={cn(
                  'flex-1 rounded-md px-2 py-1 tx-fast cursor-pointer',
                  stageFilter === value
                    ? 'bg-card font-medium text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}

        {lastError ? (
          <div className="shrink-0 rounded-lg border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive">
            读取 Git 状态失败：{lastError}
          </div>
        ) : null}

        <div className="flex shrink-0 items-center justify-between px-1 text-[11.5px] text-muted-foreground">
          <span>变更列表 · 点击展开左侧 Diff</span>
          <span className="font-mono tabular">{visibleFiles.length}</span>
        </div>

        {visibleFiles.length === 0 ? (
          <EmptyState
            compact
            bordered
            title="当前工作区洁净"
            description={
              targetRoot
                ? '暂无未提交文件改动。Agent 编辑代码后变更列表将自动同步至此。'
                : '进入已绑定工作区的对话后，可在此实时审阅差异。'
            }
          />
        ) : (
          <div
            role="listbox"
            aria-label="Git 变更文件列表"
            className="min-h-0 flex-1 divide-y divide-border overflow-y-auto rounded-xl border border-border bg-background/50"
          >
            {visibleFiles.map((file) => {
              const selected = pane.sheetOpen && activeFile?.path === file.path;
              const statusMeta = GIT_STATUS_BADGE_MAP[file.status] ?? {
                label: file.status,
                toneClass: 'text-muted-foreground',
              };
              const hasStats =
                (file.added !== undefined && file.added > 0) ||
                (file.removed !== undefined && file.removed > 0);

              return (
                <button
                  key={`${file.path}-${file.staged ? 's' : 'u'}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => handleSelectFile(file.path)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 px-3 py-2 text-left tx-fast cursor-pointer',
                    selected ? 'bg-accent font-medium text-foreground' : 'hover:bg-accent/55',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FileTypeColorIcon filePath={file.path} size={14} className="shrink-0" />
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-[12px] text-foreground">
                        {getFileBasename(file.path)}
                      </span>
                      <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                        {file.path}
                      </span>
                    </span>
                  </span>

                  <span className="flex shrink-0 flex-col items-end gap-0.5 font-mono text-[11px] tabular">
                    {hasStats ? (
                      <span className="inline-flex items-center gap-1">
                        <span className="text-primary">+{file.added ?? 0}</span>
                        <span className="text-destructive">-{file.removed ?? 0}</span>
                      </span>
                    ) : null}
                    <span className={cn('font-sans text-[10.5px]', statusMeta.toneClass)}>
                      {file.staged ? `${statusMeta.label}·暂存` : statusMeta.label}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
RightGitPane.displayName = 'RightGitPane';
