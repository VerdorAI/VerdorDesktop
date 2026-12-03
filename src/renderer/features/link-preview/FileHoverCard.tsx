import * as React from 'react';
import { Check, Copy, FileCode2, PanelRightOpen } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatProjectPathDisplay, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  defaultFileSnippetCache,
  formatFileReference,
  getFileSnippetSource,
  pathsMatch,
  sliceFilePreviewWindow,
  type FileSnippetCache,
  type FileSnippetResult,
  type FileSnippetSource,
} from './fileSnippetCache';
import type { FileLinkTarget } from './linkRouter';

// ==============================
// 重导出文件切片、缓存与数据源接口
// ==============================

export {
  FILE_PREVIEW_CACHE_MAX_BYTES,
  FILE_PREVIEW_CACHE_MAX_ENTRIES,
  FILE_PREVIEW_CACHE_TTL_MS,
  FILE_PREVIEW_CONTEXT_BEFORE_LINES,
  FILE_PREVIEW_MAX_CHARS,
  FILE_PREVIEW_MAX_LINES,
  FILE_PREVIEW_MAX_LINE_CHARS,
  FileSnippetCache,
  defaultFileSnippetCache,
  defaultSessionFileSnippetSource,
  formatFileReference,
  getFileSnippetSource,
  setFileSnippetSource,
  sliceFilePreviewWindow,
  type FilePreviewWindow,
  type FileSnippetReadParams,
  type FileSnippetResult,
  type FileSnippetSource,
  type SlicedFileLine,
} from './fileSnippetCache';

// ==============================
// 导出文件预览卡片组件属性
// ==============================

/**
 * {@link FileHoverCard} 本地工作区文件悬浮预览卡片的输入属性。
 */
export interface FileHoverCardProps {
  /** 解析后的目标文件路径与可选行号范围。 */
  readonly target: FileLinkTarget;
  /** 可选覆盖当前工作区根目录；省略时从 {@link useWorkspaceStore} 读取。 */
  readonly workspaceRoot?: string;
  /** 可选自定义文件片段数据源；省略时使用 {@link getFileSnippetSource} 全局活跃源。 */
  readonly snippetSource?: FileSnippetSource;
  /**
   * 覆盖默认的 15s / 64 / 1MiB 片段缓存实例。
   *
   * @defaultValue {@link defaultFileSnippetCache}
   */
  readonly cache?: FileSnippetCache;
  /** 点击「在 Right Side 打开」时的回调；省略时自动调用 `useWorkspaceStore.getState().openRightSideForFile`。 */
  readonly onOpenInRightSide?: (filePath: string) => void;
  /** 追加至卡片根容器的自定义 CSS 类名。 */
  readonly className?: string;
}

// ==============================
// 导出本地文件悬浮预览组件
// ==============================

/**
 * `[Renderer]` 本地工作区代码文件片段悬浮预览卡片（`w-[min(540px,42vw)] max-h-[min(400px,48vh)]`）。
 *
 * @remarks
 * - **行号高亮与居中定位**：当 `target.startLine` 存在时，保留前置 120 行上下文并在挂载或窗口变更后
 *   自动滚动使目标行居中显示；
 * - **工作区状态整合**：同步读取 {@link useWorkspaceStore} 中的 `gitStatus` 展示文件变更状态角标；
 * - **并发取消防护**：异步拉取片段期间若目标路径或源参数变更，通过 cleanup 取消令牌抛弃过期响应；
 * - **降级提示**：当会话缓存与自定义源均未命中正文时，展示引导用户点击「在 Right Side 打开」的友好提示。
 *
 * @param props - 卡片属性配置，详见 {@link FileHoverCardProps}
 * @returns 带代码行号视图、复制路径与右侧栏跳转动作的文件悬浮卡片
 */
export function FileHoverCard({
  target,
  workspaceRoot,
  snippetSource,
  cache = defaultFileSnippetCache,
  onOpenInRightSide,
  className,
}: FileHoverCardProps) {
  const storeWorkspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const currentSession = useSessionStore((s) => s.view.session);
  const projectsById = useProjectStore((s) => s.projectsById);
  const resolvedRoot = workspaceRoot ?? storeWorkspaceRoot;
  const source = snippetSource ?? getFileSnippetSource();

  const [snippet, setSnippet] = React.useState<FileSnippetResult | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [copied, setCopied] = React.useState(false);

  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const targetRowRef = React.useRef<HTMLTableRowElement | null>(null);

  const pathDisplay = React.useMemo(
    () => formatProjectPathDisplay(target.filePath, currentSession, projectsById),
    [currentSession, projectsById, target.filePath],
  );
  const fileRefText = formatFileReference({
    ...target,
    filePath: pathDisplay.fullPath || target.filePath,
  });

  React.useEffect(() => {
    let cancelled = false;
    const cacheKey = `${resolvedRoot}\n${target.filePath}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) {
      setSnippet(cached);
      setLoading(false);
      return;
    }

    setLoading(true);
    void source
      .readFileSnippet({
        workspaceRoot: resolvedRoot,
        filePath: target.filePath,
        startLine: target.startLine,
        endLine: target.endLine,
      })
      .then((res) => {
        if (cancelled) return;
        cache.set(cacheKey, res);
        setSnippet(res);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setSnippet(null);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [resolvedRoot, target.filePath, target.startLine, target.endLine, source, cache]);

  const previewWindow = React.useMemo(() => {
    if (!snippet) return null;
    return sliceFilePreviewWindow(snippet.content, target.startLine, target.endLine);
  }, [snippet, target.startLine, target.endLine]);

  // 挂载及窗口更新后，自动将高亮目标行滚动居中
  React.useEffect(() => {
    const container = scrollContainerRef.current;
    const row = targetRowRef.current;
    if (!container || !row) return;

    if (typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
      return;
    }

    const rowTop = row.offsetTop;
    const rowHeight = row.offsetHeight || 20;
    container.scrollTop = Math.max(0, rowTop - container.clientHeight / 2 + rowHeight / 2);
  }, [previewWindow?.targetLine, previewWindow?.startLine]);

  const gitChange = React.useMemo(() => {
    if (!gitStatus?.changes) return null;
    return gitStatus.changes.find((change) => pathsMatch(change.path, target.filePath)) ?? null;
  }, [gitStatus, target.filePath]);

  const handleOpenRightSide = React.useCallback(() => {
    if (onOpenInRightSide) {
      onOpenInRightSide(target.filePath);
      return;
    }
    useWorkspaceStore.getState().openRightSideForFile(target.filePath);
  }, [onOpenInRightSide, target.filePath]);

  const handleCopyPathRef = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(fileRefText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // 无头浏览器或受限沙箱测试环境下忽略剪贴板权限拒绝
    }
  }, [fileRefText]);

  return (
    <div
      data-slot="file-hover-card"
      className={cn(
        'flex w-[min(540px,42vw)] max-h-[min(400px,48vh)] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-[var(--shadow-menu)]',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/45 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileCode2 className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
          <span
            className="truncate font-mono text-[12px] font-medium text-foreground"
            title={fileRefText}
          >
            {pathDisplay.displayPath || target.filePath}
          </span>
          {target.startLine !== undefined ? (
            <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground tabular">
              L{target.startLine}
              {target.endLine && target.endLine !== target.startLine ? `-L${target.endLine}` : ''}
            </span>
          ) : null}
          {gitChange ? (
            <span className="shrink-0 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-primary">
              {gitChange.status}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void handleCopyPathRef()}
            className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            title="复制路径引用"
          >
            {copied ? (
              <>
                <Check className="size-3 text-primary" strokeWidth={1.75} />
                <span className="text-primary">已复制</span>
              </>
            ) : (
              <>
                <Copy className="size-3" strokeWidth={1.75} />
                <span>复制路径引用</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleOpenRightSide}
            data-open-diff="true"
            className="inline-flex h-6 items-center gap-1 rounded-md bg-secondary px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
            title="在 Right Side 打开"
          >
            <PanelRightOpen className="size-3" strokeWidth={1.75} />
            <span>在 Right Side 打开</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="px-3 py-4 text-[12px] text-muted-foreground">正在读取代码片段…</div>
      ) : previewWindow && previewWindow.lines.length > 0 ? (
        <>
          <div
            ref={scrollContainerRef}
            data-slot="file-hover-scroll"
            className="min-h-0 flex-1 overflow-auto py-1.5 font-mono text-[12px] leading-[1.6]"
          >
            <table className="w-full border-collapse">
              <tbody>
                {previewWindow.lines.map((line) => {
                  const isTargetRow = previewWindow.targetLine === line.lineNumber;
                  return (
                    <tr
                      key={line.lineNumber}
                      ref={isTargetRow ? targetRowRef : undefined}
                      data-line-number={line.lineNumber}
                      data-highlighted={line.highlighted ? 'true' : undefined}
                      className={cn(
                        line.highlighted
                          ? 'bg-primary/14'
                          : 'hover:bg-muted/35',
                      )}
                    >
                      <td
                        aria-hidden="true"
                        className={cn(
                          'w-[1%] min-w-[3.4ch] select-none px-2.5 text-right align-top text-[11px] tabular',
                          line.highlighted
                            ? 'font-medium text-primary'
                            : 'text-muted-foreground/65',
                        )}
                      >
                        {line.lineNumber}
                      </td>
                      <td className="px-2.5 align-top whitespace-pre text-foreground">
                        {line.text.length > 0 ? line.text : ' '}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-3 py-1 text-[11px] text-muted-foreground tabular">
            <span>
              第 {previewWindow.startLine}–{previewWindow.endLine} 行 / 共 {previewWindow.totalLines}{' '}
              行
            </span>
            {snippet?.language ? <span className="font-mono">{snippet.language}</span> : null}
          </div>
        </>
      ) : (
        <div className="space-y-1.5 px-3 py-3 text-[12px] text-muted-foreground">
          <p className="text-foreground/90">当前会话缓存中暂无该文件的完整正文快照。</p>
          <p className="text-[11.5px] text-muted-foreground">
            点击右上角「在 Right Side 打开」可在工作区文件面板直接浏览与高亮定位。
          </p>
        </div>
      )}
    </div>
  );
}
