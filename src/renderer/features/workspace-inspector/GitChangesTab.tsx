import * as React from 'react';
import { GitBranch, RefreshCw } from 'lucide-react';
import { AsyncActionButton, DiffViewer, EmptyState } from '@/components/common';
import { FileTypeColorIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

export interface GitChangesTabProps {
  className?: string;
}

interface EnrichedChangedFile {
  readonly path: string;
  readonly status: string;
  readonly staged: boolean;
  readonly oldPath?: string;
  readonly added?: number;
  readonly removed?: number;
  readonly diffPatch?: string;
}

const STATUS_BADGE_MAP: Record<string, { label: string; toneClass: string }> = {
  M: { label: '已修改', toneClass: 'text-amber' },
  A: { label: '新增', toneClass: 'text-primary' },
  D: { label: '删除', toneClass: 'text-destructive' },
  R: { label: '重命名', toneClass: 'text-muted-foreground' },
  '??': { label: '未跟踪', toneClass: 'text-muted-foreground' },
};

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
 * Git changes list with multi-color `FileTypeColorIcon`, `+N/-M` tabular stats,
 * and synchronized `DiffViewer` preview.
 */
export const GitChangesTab: React.FC<GitChangesTabProps> = ({ className }) => {
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const loadingGit = useWorkspaceStore((s) => s.loadingGit);
  const selectedFilePath = useWorkspaceStore((s) => s.selectedFilePath);
  const selectFile = useWorkspaceStore((s) => s.selectFile);
  const loadWorkspaceGit = useWorkspaceStore((s) => s.loadWorkspaceGit);
  const lastError = useWorkspaceStore((s) => s.lastError);

  const session = useSessionStore((s) => s.view.session);
  const timelineItems = useSessionStore((s) => s.view.items);

  const targetRoot = session?.effectiveCwd || session?.workspaceRoot || workspaceRoot;

  // Correlate session edit tool calls (diffStats & unified patch outputs) by relative/suffix path
  const sessionEditMap = React.useMemo(() => {
    const map = new Map<string, { added: number; removed: number; patch?: string }>();
    for (const item of timelineItems) {
      if (item.kind !== 'tool_call') continue;
      const filePath = item.activity.filePath;
      if (!filePath) continue;
      const stats = item.diffStats ?? item.activity.diffStats;
      const prev = map.get(filePath);
      const nextPatch = looksLikeUnifiedDiff(item.output) ? item.output : prev?.patch;
      map.set(filePath, {
        added: (prev?.added ?? 0) + (stats?.added ?? 0),
        removed: (prev?.removed ?? 0) + (stats?.removed ?? 0),
        patch: nextPatch,
      });
    }
    return map;
  }, [timelineItems]);

  const files = React.useMemo<EnrichedChangedFile[]>(() => {
    const list: EnrichedChangedFile[] = [];
    const seen = new Set<string>();

    for (const change of gitStatus?.changes ?? []) {
      const matchedEdit =
        sessionEditMap.get(change.path) ??
        Array.from(sessionEditMap.entries()).find(
          ([k]) => k.endsWith(`/${change.path}`) || change.path.endsWith(`/${k}`),
        )?.[1];
      seen.add(change.path);
      list.push({
        path: change.path,
        status: change.status || 'M',
        staged: change.staged,
        oldPath: change.oldPath || undefined,
        added: matchedEdit?.added,
        removed: matchedEdit?.removed,
        diffPatch: matchedEdit?.patch,
      });
    }

    // Include edited files reported by the live session even if gitStatus hasn't refreshed yet
    for (const [editPath, info] of sessionEditMap.entries()) {
      const alreadyPresent = Array.from(seen).some(
        (p) => p === editPath || p.endsWith(`/${editPath}`) || editPath.endsWith(`/${p}`),
      );
      if (!alreadyPresent) {
        list.push({
          path: editPath,
          status: 'M',
          staged: false,
          added: info.added,
          removed: info.removed,
          diffPatch: info.patch,
        });
      }
    }

    return list;
  }, [gitStatus?.changes, sessionEditMap]);

  const activeFile = React.useMemo(() => {
    if (files.length === 0) return null;
    if (selectedFilePath) {
      const found = files.find(
        (f) =>
          f.path === selectedFilePath ||
          f.path.endsWith(`/${selectedFilePath}`) ||
          selectedFilePath.endsWith(`/${f.path}`),
      );
      if (found) return found;
    }
    return files[0];
  }, [files, selectedFilePath]);

  return (
    <div className={cn('space-y-3.5', className)}>
      {/* Repository status header */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
          <GitBranch className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          <span className="truncate font-mono font-medium text-foreground">
            {gitStatus?.branch || (gitStatus?.isGitRepo === false ? '非 Git 仓库' : '未加载分支')}
          </span>
          {gitStatus?.headCommit ? (
            <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground">
              {gitStatus.headCommit.slice(0, 7)}
            </span>
          ) : null}
          {gitStatus && (gitStatus.ahead > 0 || gitStatus.behind > 0) ? (
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular">
              ↑{gitStatus.ahead} ↓{gitStatus.behind}
            </span>
          ) : null}
        </div>

        <AsyncActionButton
          variant="ghost"
          size="icon-sm"
          loading={loadingGit}
          disabled={!targetRoot}
          aria-label="刷新 Git 变更状态"
          title="刷新工作区状态"
          onClick={async () => {
            if (targetRoot) await loadWorkspaceGit(targetRoot);
          }}
        >
          <RefreshCw className="size-3.5" strokeWidth={1.75} />
        </AsyncActionButton>
      </div>

      {lastError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive">
          读取 Git 状态失败：{lastError}
        </div>
      ) : null}

      {files.length === 0 ? (
        <EmptyState
          compact
          bordered
          title="当前工作区洁净"
          description={
            targetRoot
              ? '暂无未提交的文件改动。Agent 编辑代码后，变更列表与 Diff 将自动同步至此。'
              : '进入一个绑定工作区的对话后，可在此实时审阅代码差异。'
          }
        />
      ) : (
        <>
          {/* File list */}
          <div
            role="listbox"
            aria-label="变更文件列表"
            className="max-h-56 divide-y divide-border overflow-y-auto rounded-xl border border-border bg-background/50"
          >
            {files.map((file) => {
              const selected = activeFile?.path === file.path;
              const statusMeta = STATUS_BADGE_MAP[file.status] ?? {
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
                  onClick={() => selectFile(file.path)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 px-3 py-2 text-left tx-fast cursor-pointer',
                    selected ? 'bg-accent text-foreground' : 'hover:bg-accent/50',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FileTypeColorIcon filePath={file.path} size={15} className="shrink-0" />
                    <span className="truncate font-mono text-[12px] text-foreground">
                      {file.path}
                    </span>
                  </span>

                  <span className="flex shrink-0 items-center gap-2 font-mono text-[11.5px] tabular">
                    {hasStats ? (
                      <span className="inline-flex items-center gap-1">
                        <span className="text-primary">+{file.added ?? 0}</span>
                        <span className="text-destructive">-{file.removed ?? 0}</span>
                      </span>
                    ) : null}
                    <span className={cn('text-[11px] font-sans', statusMeta.toneClass)}>
                      {file.staged ? `${statusMeta.label}·暂存` : statusMeta.label}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {/* Synchronized DiffViewer */}
          {activeFile ? (
            <DiffViewer
              filePath={activeFile.path}
              diff={activeFile.diffPatch ?? ''}
              additions={activeFile.added}
              deletions={activeFile.removed}
              showModeToggle
              maxHeight={380}
            />
          ) : null}
        </>
      )}
    </div>
  );
};
GitChangesTab.displayName = 'GitChangesTab';
