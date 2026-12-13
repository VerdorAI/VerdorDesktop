import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { GitBranch, RefreshCw } from 'lucide-react';
import { AsyncActionButton, DiffViewer, EmptyState } from '@/components/common';
import { FileTypeColorIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link GitChangesTab} 组件属性。
 */
export interface GitChangesTabProps {
  /** 可选附加根容器类名。 */
  className?: string;
}

// ==============================
// 私有数据类型、常量与辅助函数
// ==============================

// 合并 Git 仓库变更列表与会话工具调用补丁信息后的单文件记录
interface EnrichedChangedFile {
  readonly path: string;      // 工作区相对文件路径
  readonly status: string;    // Git 变更状态码（M / A / D / R / ??）
  readonly staged: boolean;   // 是否处于已暂存状态
  readonly oldPath?: string;  // 重命名场景的源文件路径
  readonly added?: number;    // 工具调用统计的累计新增行数
  readonly removed?: number;  // 工具调用统计的累计删除行数
  readonly diffPatch?: string; // 捕获到的 Unified Diff 补丁文本
}

// Git 状态码到中文展示标签与色阶样式映射
const STATUS_BADGE_MAP: Record<string, { label: string; toneClass: string }> = {
  M: { label: '已修改', toneClass: 'text-amber' },            // 内容已编辑
  A: { label: '新增', toneClass: 'text-primary' },            // 新增跟踪文件
  D: { label: '删除', toneClass: 'text-destructive' },        // 已移除文件
  R: { label: '重命名', toneClass: 'text-muted-foreground' }, // 路径重命名
  '??': { label: '未跟踪', toneClass: 'text-muted-foreground' }, // 未跟踪文件
};

// 启发式判断工具调用输出是否包含 Unified Diff 格式片段
function looksLikeUnifiedDiff(text: string): boolean {
  if (!text) return false;
  return (
    text.includes('@@ ') ||
    text.includes('\n+++ ') ||
    text.includes('\n--- ') ||
    text.startsWith('diff --git ')
  );
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 工作区独立检查器的「变更 Diff」标签页，整合仓库状态列表与同步差异预览。
 *
 * @remarks
 * 依赖 {@link useWorkspaceStore} 与 {@link useSessionStore}：
 * - 通过相对路径或后缀匹配将 Git 变更与会话中实时编辑工具调用的 `+N/-M` 行数及 Unified Diff 补丁关联；
 * - 即使工作区 Git 状态尚未刷新，也会补充展示当前实时会话刚编辑过的文件条目；
 * - 下方同步挂载 `DiffViewer`（限定 `maxHeight={380}` 并支持展示模式切换）。
 *
 * @param props - 组件属性 {@link GitChangesTabProps}
 * @returns Git 变更与 Diff 审阅视图元素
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

  // 按相对路径或后缀映射汇聚会话编辑工具的增删行统计与 Unified Diff 补丁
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

    // 在 gitStatus 尚未触发增量刷新前，补充呈现当前会话刚写入的文件变更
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
      {/* 仓库分支与提交摘要顶栏 */}
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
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
          读取 Git 状态失败：{presentError(lastError).message}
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
          {/* 变更文件列表 */}
          <div
            role="listbox"
            aria-label="变更文件列表"
            className="max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background/50"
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

          {/* 联动 DiffViewer 差异预览 */}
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
