import * as React from 'react';
import { AtSign, ChevronsRight, RefreshCw, Search } from 'lucide-react';
import { AsyncActionButton, DiffViewer, EmptyState } from '@/components/common';
import { FileTypeColorIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

export interface RightFilesPaneProps {
  paneIdx: 0 | 1;
  pane: RightPaneState;
  className?: string;
}

interface WorkspaceFileEntry {
  readonly path: string;
  readonly gitStatus?: string;
  readonly diffPatch?: string;
  readonly previewText?: string;
}

function looksLikeUnifiedDiff(text: string): boolean {
  if (!text) return false;
  return (
    text.includes('@@ ') ||
    text.includes('\n+++ ') ||
    text.includes('\n--- ') ||
    text.startsWith('diff --git ')
  );
}

/**
 * Transitional `files` module slot inside Right Side:
 * - Aggregates paths from `useWorkspaceStore.completeMention`, `gitStatus.changes`,
 *   and active session tool calls
 * - Right-anchored filterable list with one-click `@` Composer injection
 * - Left-expanding read-only preview Sheet with `内容 | Diff` toggle
 */
export const RightFilesPane: React.FC<RightFilesPaneProps> = ({ paneIdx, pane, className }) => {
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const completeMention = useWorkspaceStore((s) => s.completeMention);
  const selectFile = useWorkspaceStore((s) => s.selectFile);
  const enqueueComposerQuote = useWorkspaceStore((s) => s.enqueueComposerQuote);

  const selectItemForSheet = useUiStore((s) => s.selectItemForSheet);
  const collapsePaneSheet = useUiStore((s) => s.collapsePaneSheet);
  const setPaneFsViewMode = useUiStore((s) => s.setPaneFsViewMode);
  const setPaneFsFilter = useUiStore((s) => s.setPaneFsFilter);
  const pushToast = useUiStore((s) => s.pushToast);

  const session = useSessionStore((s) => s.view.session);
  const timelineItems = useSessionStore((s) => s.view.items);

  const targetRoot = session?.effectiveCwd || session?.workspaceRoot || workspaceRoot;
  const [mentionPaths, setMentionPaths] = React.useState<string[]>([]);
  const [loadingMentions, setLoadingMentions] = React.useState(false);

  const fetchMentionFiles = React.useCallback(
    async (query: string) => {
      if (!targetRoot) {
        setMentionPaths([]);
        return;
      }
      setLoadingMentions(true);
      try {
        const candidates = await completeMention(targetRoot, query, 60);
        const paths = candidates
          .map((item) => item.path || item.label)
          .filter((val): val is string => Boolean(val && val.trim()));
        setMentionPaths(paths);
      } catch {
        setMentionPaths([]);
      } finally {
        setLoadingMentions(false);
      }
    },
    [completeMention, targetRoot],
  );

  React.useEffect(() => {
    const timer = setTimeout(() => {
      void fetchMentionFiles(pane.fsFilter.trim());
    }, 120);
    return () => clearTimeout(timer);
  }, [fetchMentionFiles, pane.fsFilter]);

  const sessionFileContextMap = React.useMemo(() => {
    const map = new Map<string, { patch?: string; preview?: string }>();
    for (const item of timelineItems) {
      if (item.kind !== 'tool_call') continue;
      const fp = item.activity.filePath;
      if (!fp) continue;
      const prev = map.get(fp);
      const isDiff = looksLikeUnifiedDiff(item.output);
      map.set(fp, {
        patch: isDiff ? item.output : prev?.patch,
        preview: !isDiff && item.output ? item.output : prev?.preview,
      });
    }
    return map;
  }, [timelineItems]);

  const entries = React.useMemo<WorkspaceFileEntry[]>(() => {
    const byPath = new Map<string, WorkspaceFileEntry>();

    for (const change of gitStatus?.changes ?? []) {
      const ctx = sessionFileContextMap.get(change.path);
      byPath.set(change.path, {
        path: change.path,
        gitStatus: change.status || 'M',
        diffPatch: ctx?.patch,
        previewText: ctx?.preview,
      });
    }

    for (const [fp, ctx] of sessionFileContextMap.entries()) {
      const existing = byPath.get(fp);
      if (existing) {
        byPath.set(fp, {
          ...existing,
          diffPatch: existing.diffPatch ?? ctx.patch,
          previewText: existing.previewText ?? ctx.preview,
        });
      } else {
        byPath.set(fp, {
          path: fp,
          diffPatch: ctx.patch,
          previewText: ctx.preview,
        });
      }
    }

    for (const candidatePath of mentionPaths) {
      if (!byPath.has(candidatePath)) {
        const ctx = sessionFileContextMap.get(candidatePath);
        byPath.set(candidatePath, {
          path: candidatePath,
          diffPatch: ctx?.patch,
          previewText: ctx?.preview,
        });
      }
    }

    const q = pane.fsFilter.trim().toLowerCase();
    return Array.from(byPath.values())
      .filter((entry) => !q || entry.path.toLowerCase().includes(q))
      .sort((a, b) => a.path.localeCompare(b.path));
  }, [gitStatus?.changes, mentionPaths, pane.fsFilter, sessionFileContextMap]);

  const activeEntry = React.useMemo<WorkspaceFileEntry | null>(() => {
    if (!pane.sheetOpen) return null;
    const selectedPath = pane.selectedItemPath;
    if (selectedPath) {
      const found = entries.find((e) => e.path === selectedPath);
      if (found) return found;
      const ctx = sessionFileContextMap.get(selectedPath);
      return {
        path: selectedPath,
        diffPatch: ctx?.patch,
        previewText: ctx?.preview,
      };
    }
    return entries[0] ?? null;
  }, [entries, pane.selectedItemPath, pane.sheetOpen, sessionFileContextMap]);

  const handleSelectFile = (filePath: string) => {
    if (pane.sheetOpen && pane.selectedItemPath === filePath) {
      collapsePaneSheet(paneIdx);
      return;
    }
    selectFile(filePath);
    selectItemForSheet(paneIdx, filePath);
  };

  const handleInjectAtQuote = (filePath: string) => {
    enqueueComposerQuote({
      filePath,
      label: `@${filePath}`,
      kind: 'file',
    });
    pushToast(`已将 @${filePath} 注入对话输入舱`);
  };

  return (
    <div
      data-slot="right-files-pane"
      className={cn('flex min-h-0 flex-1 overflow-hidden', className)}
    >
      {/* Left expanding read-only file / diff preview Sheet */}
      {pane.sheetOpen ? (
        <div
          data-slot="right-files-sheet"
          className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background"
        >
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/35 px-3 text-[12px]">
            <div className="flex min-w-0 items-center gap-2">
              {activeEntry ? (
                <FileTypeColorIcon filePath={activeEntry.path} size={14} className="shrink-0" />
              ) : null}
              <span className="truncate font-mono font-medium text-foreground">
                {activeEntry?.path ?? '未选择文件'}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <div className="inline-flex rounded-md bg-muted/80 p-0.5">
                <button
                  type="button"
                  onClick={() => setPaneFsViewMode(paneIdx, 'content')}
                  className={cn(
                    'h-6 rounded px-2 text-[11.5px] tx-fast cursor-pointer',
                    pane.fsViewMode === 'content'
                      ? 'bg-card font-medium text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  内容
                </button>
                <button
                  type="button"
                  onClick={() => setPaneFsViewMode(paneIdx, 'diff')}
                  className={cn(
                    'h-6 rounded px-2 text-[11.5px] tx-fast cursor-pointer',
                    pane.fsViewMode === 'diff'
                      ? 'bg-card font-medium text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Diff
                </button>
              </div>

              {activeEntry ? (
                <button
                  type="button"
                  onClick={() => handleInjectAtQuote(activeEntry.path)}
                  className="flex h-6 items-center gap-1 rounded-md border border-border bg-card px-2 font-mono text-[11px] text-foreground tx-fast cursor-pointer hover:border-primary/50 hover:text-primary"
                  title="向对话输入舱注入 @引用"
                >
                  <AtSign className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>引用</span>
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
            {!activeEntry ? (
              <EmptyState
                compact
                bordered
                title="请选择右侧文件"
                description="点击右侧文件列表项即可展开只读预览或 Diff 视图。"
              />
            ) : pane.fsViewMode === 'diff' ? (
              activeEntry.diffPatch ? (
                <DiffViewer filePath={activeEntry.path} diff={activeEntry.diffPatch} showModeToggle />
              ) : (
                <EmptyState
                  compact
                  bordered
                  title="该文件暂无已捕获 Diff"
                  description="当前会话未记录到该文件的补丁输出，可切回「内容」视图或先点击 @ 引用到对话。"
                />
              )
            ) : activeEntry.previewText ? (
              <pre className="rounded-xl border border-border bg-card p-3 font-mono text-[12px] leading-[1.65] whitespace-pre-wrap break-words text-foreground/90">
                {activeEntry.previewText}
              </pre>
            ) : (
              <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[12.5px] font-medium text-foreground">
                    {activeEntry.path}
                  </span>
                  {activeEntry.gitStatus ? (
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-amber">
                      {activeEntry.gitStatus}
                    </span>
                  ) : null}
                </div>
                <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                  当前工作区文件模块处于「后设计」过渡适配阶段（基于{' '}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11.5px]">
                    CompleteMention
                  </code>{' '}
                  与 Git 变更索引）。完整只读源码加载将在 Daemon 开放{' '}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11.5px]">
                    ReadWorkspaceFile
                  </code>{' '}
                  RPC 后自动启用。
                </p>
                <button
                  type="button"
                  onClick={() => handleInjectAtQuote(activeEntry.path)}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 font-mono text-[11.5px] text-foreground tx-fast cursor-pointer hover:border-primary/50 hover:text-primary"
                >
                  <AtSign className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>插入 @{activeEntry.path}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Right-anchored workspace file list */}
      <div
        data-slot="right-files-list"
        className={cn(
          'flex min-w-0 flex-col space-y-2 overflow-hidden p-3',
          pane.sheetOpen ? 'w-[280px] shrink-0 border-l border-border' : 'w-full flex-1',
        )}
      >
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="relative flex min-w-0 flex-1 items-center">
            <Search
              className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="text"
              value={pane.fsFilter}
              onChange={(e) => setPaneFsFilter(paneIdx, e.target.value)}
              placeholder="筛选文件路径…"
              aria-label="筛选文件路径"
              className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus:outline-none"
            />
          </div>
          <span className="shrink-0 rounded bg-muted px-1.5 py-1 text-[10px] text-muted-foreground">
            后设计
          </span>
          <AsyncActionButton
            variant="ghost"
            size="icon-sm"
            loading={loadingMentions}
            disabled={!targetRoot}
            aria-label="刷新文件列表"
            title="刷新文件列表"
            onClick={async () => {
              await fetchMentionFiles(pane.fsFilter.trim());
            }}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
          </AsyncActionButton>
        </div>

        <div className="flex shrink-0 items-center justify-between px-1 text-[11.5px] text-muted-foreground">
          <span>文件列表 · 点击展开左侧预览</span>
          <span className="font-mono tabular">{entries.length}</span>
        </div>

        {entries.length === 0 ? (
          <EmptyState
            compact
            bordered
            title="未检索到工作区文件"
            description={
              targetRoot
                ? '输入路径关键字过滤，或等待工作区索引同步。'
                : '进入绑定工作区的会话后即可浏览与 @ 引用文件。'
            }
          />
        ) : (
          <div
            role="listbox"
            aria-label="工作区文件列表"
            className="min-h-0 flex-1 space-y-0.5 overflow-y-auto rounded-xl border border-border bg-background/50 p-1.5"
          >
            {entries.map((entry) => {
              const selected = pane.sheetOpen && activeEntry?.path === entry.path;
              return (
                <div
                  key={entry.path}
                  className={cn(
                    'group flex items-center gap-1 rounded-lg px-2 py-1.5 tx-fast',
                    selected
                      ? 'bg-accent font-medium text-foreground'
                      : 'text-foreground/85 hover:bg-accent/55',
                  )}
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => handleSelectFile(entry.path)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left text-[12px] cursor-pointer"
                  >
                    <FileTypeColorIcon filePath={entry.path} size={14} className="shrink-0" />
                    <span className="truncate font-mono">{entry.path}</span>
                  </button>

                  {entry.gitStatus ? (
                    <span
                      className={cn(
                        'shrink-0 font-mono text-[10.5px]',
                        entry.gitStatus === 'A'
                          ? 'text-primary'
                          : entry.gitStatus === 'D'
                            ? 'text-destructive'
                            : 'text-amber',
                      )}
                    >
                      {entry.gitStatus}
                    </span>
                  ) : null}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleInjectAtQuote(entry.path);
                    }}
                    className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-70 tx-fast cursor-pointer hover:bg-background hover:text-primary group-hover:opacity-100"
                    title={`注入 @${entry.path} 到对话`}
                    aria-label={`引用 ${entry.path}`}
                  >
                    <AtSign className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
RightFilesPane.displayName = 'RightFilesPane';
