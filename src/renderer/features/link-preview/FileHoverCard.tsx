import * as React from 'react';
import type { SupportedLanguages } from '@pierre/diffs';
import { Check, Copy, FileCode2, FileDiff, PanelRightOpen, WrapText } from 'lucide-react';
import {
  PierreBoundary,
  PierreFile,
  PierrePatch,
  canRenderPierre,
  usePierreOptions,
} from '@/components/common/pierreDiffConfig';
import { cn } from '@/lib/utils';
import { formatProjectPathDisplay, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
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
 * {@link FileHoverCard} 本地工作区文件与 Diff 悬浮预览卡片的输入属性。
 */
export interface FileHoverCardProps {
  /** 解析后的目标文件路径与可选行号范围。 */
  readonly target: FileLinkTarget;
  /** 可选统一补丁（Unified Diff）文本；传入非空字符串时切换为 `@pierre/diffs` `<PatchDiff>` 渲染。 */
  readonly patch?: string;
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
  /** 可选受控自动换行状态；省略时默认绑定 `useUiStore.codeWrap`。 */
  readonly codeWrap?: boolean;
  /**
   * 点击卡片顶栏自动换行按钮时是否同步全局 `useUiStore.toggleCodeWrap`。
   * 设为 `false` 时仅在当前卡片内局部覆写换行模式。
   *
   * @defaultValue `true`
   */
  readonly syncGlobalWrap?: boolean;
  /** 可选受控自动换行变更回调（传入时优先回调外部状态而非修改全局 Store）。 */
  readonly onCodeWrapChange?: (wrap: boolean) => void;
  /** 是否以只读惰性态渲染（用于右键菜单内嵌预览）。 @defaultValue `false` */
  readonly inert?: boolean;
  /** 点击「在 Right Side 打开」时的回调；省略时自动调用 `useWorkspaceStore.getState().openRightSideForFile`。 */
  readonly onOpenInRightSide?: (filePath: string) => void;
  /** 追加至卡片根容器的自定义 CSS 类名。 */
  readonly className?: string;
}

// ==============================
// 私有高亮样式与补丁归一化辅助
// ==============================

function buildHighlightUnsafeCss(
  themeType: 'dark' | 'light',
  highlightStart?: number,
  highlightEnd?: number,
): string {
  const surface = themeType === 'dark' ? '#141518' : '#faf9f5';
  const baseCss = `
    :host {
      --diffs-font-size: 11.5px;
      --diffs-line-height: 18px;
      --diffs-bg: ${surface};
    }
  `;
  if (highlightStart === undefined || highlightStart < 1) {
    return baseCss;
  }
  const end = Math.max(highlightStart, highlightEnd ?? highlightStart);
  const bg = themeType === 'dark' ? 'rgba(91, 132, 196, 0.16)' : 'rgba(29, 60, 110, 0.10)';
  const border = themeType === 'dark' ? '#5b84c4' : '#1d3c6e';
  const selectors: string[] = [];
  const capEnd = Math.min(end, highlightStart + 40);
  for (let ln = highlightStart; ln <= capEnd; ln++) {
    selectors.push(`[data-line="${ln}"]`);
  }
  return `
    ${baseCss}
    ${selectors.join(', ')} {
      background: ${bg} !important;
      box-shadow: inset 3px 0 0 ${border};
    }
  `;
}

function extractPatchLines(patch: string): readonly string[] {
  return patch.replace(/\r\n/g, '\n').split('\n');
}

function extractFileBaseName(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || filePath;
}

// ==============================
// 导出本地文件与 Diff 悬浮预览组件
// ==============================

/**
 * `[Renderer]` 本地工作区代码文件与 Diff 悬浮预览卡片（`w-[min(540px,42vw)] max-h-[min(400px,48vh)]`）。
 *
 * @remarks
 * - **引擎复用**：严格复用 `@pierre/diffs/react` 的 `<File>` 与 `<PatchDiff>`（通过
 *   `components/common/pierreDiffConfig.tsx` 注入纸墨双主题），无 ShadowDOM 环境下平滑回退至轻量代码视图；
 * - **实时自动换行**：顶栏提供自动换行切换按钮（`wrap` / `scroll`），默认绑定 `useUiStore.codeWrap` 与
 *   `toggleCodeWrap`，并支持通过 `syncGlobalWrap={false}` 或 `codeWrap` / `onCodeWrapChange` 局部覆写；
 * - **行号高亮与居中定位**：当 `target.startLine` 存在时保留前置 120 行上下文并高亮目标行区间；
 * - **Hook 顺序合规**：全部 React Hook 均声明在组件顶层，无条件执行（遵循 `incidents/0004`）。
 */
export function FileHoverCard({
  target,
  patch,
  workspaceRoot,
  snippetSource,
  cache = defaultFileSnippetCache,
  codeWrap: controlledWrap,
  syncGlobalWrap = true,
  onCodeWrapChange,
  inert = false,
  onOpenInRightSide,
  className,
}: FileHoverCardProps) {
  const storeWorkspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const currentSession = useSessionStore((s) => s.view.session);
  const projectsById = useProjectStore((s) => s.projectsById);
  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const storeCodeWrap = useUiStore((s) => s.codeWrap);
  const toggleGlobalCodeWrap = useUiStore((s) => s.toggleCodeWrap);

  const resolvedRoot = workspaceRoot ?? storeWorkspaceRoot;
  const source = snippetSource ?? getFileSnippetSource();
  const hasPatch = Boolean(patch && patch.trim().length > 0);

  const [snippet, setSnippet] = React.useState<FileSnippetResult | null>(null);
  const [loading, setLoading] = React.useState(!hasPatch);
  const [copied, setCopied] = React.useState(false);
  const [localWrapOverride, setLocalWrapOverride] = React.useState<boolean | null>(null);

  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const targetRowRef = React.useRef<HTMLTableRowElement | null>(null);

  // 当全局或外部受控 codeWrap 变更时重置局部覆盖，确保与外部状态同步
  React.useEffect(() => {
    setLocalWrapOverride(null);
  }, [storeCodeWrap, controlledWrap]);

  const effectiveWrap =
    controlledWrap !== undefined
      ? controlledWrap
      : localWrapOverride !== null
        ? localWrapOverride
        : storeCodeWrap;

  const overflowMode: 'wrap' | 'scroll' = effectiveWrap ? 'wrap' : 'scroll';

  const pathDisplay = React.useMemo(
    () => formatProjectPathDisplay(target.filePath, currentSession, projectsById),
    [currentSession, projectsById, target.filePath],
  );
  const fileRefText = formatFileReference({
    ...target,
    filePath: pathDisplay.fullPath || target.filePath,
  });

  React.useEffect(() => {
    if (hasPatch) {
      setLoading(false);
      return;
    }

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
  }, [hasPatch, resolvedRoot, target.filePath, target.startLine, target.endLine, source, cache]);

  const previewWindow = React.useMemo(() => {
    if (hasPatch || !snippet) return null;
    return sliceFilePreviewWindow(snippet.content, target.startLine, target.endLine);
  }, [hasPatch, snippet, target.startLine, target.endLine]);

  // 挂载及窗口更新后，自动将高亮目标行滚动居中（降级表格视图场景）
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

  const relativeHighlightStart = React.useMemo(() => {
    if (!previewWindow || previewWindow.targetLine === undefined) return undefined;
    return Math.max(1, previewWindow.targetLine - previewWindow.startLine + 1);
  }, [previewWindow]);

  const relativeHighlightEnd = React.useMemo(() => {
    if (!previewWindow || previewWindow.highlightEndLine === undefined) {
      return relativeHighlightStart;
    }
    return Math.max(1, previewWindow.highlightEndLine - previewWindow.startLine + 1);
  }, [previewWindow, relativeHighlightStart]);

  const highlightUnsafeCss = React.useMemo(
    () => buildHighlightUnsafeCss(resolvedTheme, relativeHighlightStart, relativeHighlightEnd),
    [resolvedTheme, relativeHighlightStart, relativeHighlightEnd],
  );

  const basePierreOptions = usePierreOptions(true, highlightUnsafeCss);

  const pierreFileModel = React.useMemo(() => {
    if (!previewWindow || previewWindow.lines.length === 0) return null;
    return {
      name: extractFileBaseName(target.filePath),
      contents: previewWindow.lines.map((line) => line.text).join('\n'),
      lang: snippet?.language as SupportedLanguages | undefined,
    };
  }, [previewWindow, target.filePath, snippet?.language]);

  const pierreFileOptions = React.useMemo(
    () => ({
      ...basePierreOptions,
      overflow: overflowMode,
    }),
    [basePierreOptions, overflowMode],
  );

  const pierreDiffOptions = React.useMemo(
    () => ({
      ...basePierreOptions,
      diffStyle: 'unified' as const,
      hunkSeparators: 'line-info' as const,
      overflow: overflowMode,
    }),
    [basePierreOptions, overflowMode],
  );

  const normalizedPatch = React.useMemo(() => {
    if (!hasPatch || !patch) return '';
    const diffStart = patch.indexOf('diff --git ');
    return diffStart >= 0 ? patch.slice(diffStart) : patch;
  }, [hasPatch, patch]);

  const patchLines = React.useMemo(
    () => (hasPatch && normalizedPatch ? extractPatchLines(normalizedPatch) : []),
    [hasPatch, normalizedPatch],
  );

  const handleToggleWrap = React.useCallback(() => {
    const next = !effectiveWrap;
    if (onCodeWrapChange) {
      onCodeWrapChange(next);
      return;
    }
    if (syncGlobalWrap && controlledWrap === undefined) {
      toggleGlobalCodeWrap();
      return;
    }
    setLocalWrapOverride(next);
  }, [effectiveWrap, onCodeWrapChange, syncGlobalWrap, controlledWrap, toggleGlobalCodeWrap]);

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

  const pierreSupported = canRenderPierre();
  const wrapCellClass = effectiveWrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre';

  const fileFallbackView = previewWindow ? (
    <div
      ref={scrollContainerRef}
      data-slot="file-hover-scroll"
      data-overflow-mode={overflowMode}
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
                className={cn(line.highlighted ? 'bg-primary/14' : 'hover:bg-muted/35')}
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
                <td className={cn('px-2.5 align-top text-foreground', wrapCellClass)}>
                  {line.text.length > 0 ? line.text : ' '}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  ) : null;

  const patchFallbackView = (
    <div
      data-slot="file-hover-patch-scroll"
      data-overflow-mode={overflowMode}
      className="min-h-0 flex-1 overflow-auto py-1.5 font-mono text-[11.5px] leading-[1.6]"
    >
      {patchLines.map((line, idx) => {
        const isAdd = line.startsWith('+') && !line.startsWith('+++');
        const isDel = line.startsWith('-') && !line.startsWith('---');
        const isHunk = line.startsWith('@@');
        return (
          <div
            key={`${idx}-${line.slice(0, 12)}`}
            className={cn(
              'px-3',
              wrapCellClass,
              isAdd && 'bg-[var(--diff-add-bg)] text-[var(--diff-add-fg)]',
              isDel && 'bg-[var(--diff-del-bg)] text-[var(--diff-del-fg)]',
              isHunk && 'bg-muted/50 text-muted-foreground',
              !isAdd && !isDel && !isHunk && 'text-foreground/90',
            )}
          >
            {line.length > 0 ? line : ' '}
          </div>
        );
      })}
    </div>
  );

  return (
    <div
      data-slot="file-hover-card"
      data-mode={hasPatch ? 'diff' : 'file'}
      data-code-wrap={overflowMode}
      data-inert={inert ? 'true' : undefined}
      inert={inert || undefined}
      className={cn(
        'flex w-[min(540px,42vw)] max-h-[min(400px,48vh)] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-[var(--shadow-menu)]',
        inert && 'pointer-events-none select-none',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/45 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {hasPatch ? (
            <FileDiff className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
          ) : (
            <FileCode2 className="size-3.5 shrink-0 text-lapis" strokeWidth={1.75} />
          )}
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
          {!inert ? (
            <>
              <button
                type="button"
                data-slot="file-hover-wrap-toggle"
                aria-pressed={effectiveWrap}
                onClick={handleToggleWrap}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium tx-fast cursor-pointer',
                  effectiveWrap
                    ? hasPatch
                      ? 'bg-primary/14 text-primary'
                      : 'bg-lapis/14 text-lapis'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
                title={
                  effectiveWrap
                    ? '当前：自动换行 (wrap)，点击切换横向滚动'
                    : '当前：横向滚动 (scroll)，点击开启自动换行'
                }
              >
                <WrapText className="size-3" strokeWidth={1.8} />
                <span>{effectiveWrap ? '换行' : '不换行'}</span>
              </button>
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
                    <span>复制</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleOpenRightSide}
                data-open-diff="true"
                className="inline-flex h-6 items-center gap-1 rounded-md bg-secondary px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                title={hasPatch ? '在 Right Side 审阅 Diff' : '在 Right Side 打开'}
              >
                <PanelRightOpen className="size-3" strokeWidth={1.75} />
                <span>{hasPatch ? '审阅 Diff' : '在 Right Side 打开'}</span>
              </button>
            </>
          ) : (
            <span className="font-mono text-[10.5px] text-muted-foreground">
              {overflowMode}
              {hasPatch ? ' · Unified' : ''}
            </span>
          )}
        </div>
      </div>

      {hasPatch ? (
        <>
          {pierreSupported ? (
            <div
              data-slot="file-hover-pierre-host"
              data-overflow-mode={overflowMode}
              className="min-h-0 flex-1 overflow-auto bg-background/80"
            >
              <PierreBoundary key={`patch-${target.filePath}-${overflowMode}`} fallback={patchFallbackView}>
                <React.Suspense fallback={patchFallbackView}>
                  <PierrePatch
                    key={`pierre-patch-${resolvedTheme}-${overflowMode}`}
                    patch={normalizedPatch}
                    options={pierreDiffOptions}
                  />
                </React.Suspense>
              </PierreBoundary>
            </div>
          ) : (
            patchFallbackView
          )}
          <div className="flex items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-3 py-1 text-[11px] text-muted-foreground tabular">
            <span className="truncate font-mono">Unified Diff</span>
            <span className="shrink-0 font-mono">@pierre/diffs · {overflowMode}</span>
          </div>
        </>
      ) : loading ? (
        <div className="px-3 py-4 text-[12px] text-muted-foreground">正在读取代码片段…</div>
      ) : previewWindow && previewWindow.lines.length > 0 ? (
        <>
          {pierreSupported && pierreFileModel ? (
            <div
              data-slot="file-hover-pierre-host"
              data-overflow-mode={overflowMode}
              className="min-h-0 flex-1 overflow-auto bg-background/80"
            >
              <PierreBoundary
                key={`file-${target.filePath}-${previewWindow.startLine}-${overflowMode}`}
                fallback={fileFallbackView}
              >
                <React.Suspense fallback={fileFallbackView}>
                  <PierreFile
                    key={`pierre-file-${resolvedTheme}-${overflowMode}-${previewWindow.startLine}`}
                    file={pierreFileModel}
                    options={pierreFileOptions}
                  />
                </React.Suspense>
              </PierreBoundary>
            </div>
          ) : (
            fileFallbackView
          )}
          <div className="flex items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-3 py-1 text-[11px] text-muted-foreground tabular">
            <span>
              第 {previewWindow.startLine}–{previewWindow.endLine} 行 / 共 {previewWindow.totalLines}{' '}
              行
            </span>
            <span className="shrink-0 font-mono">
              @pierre/diffs · {overflowMode}
              {snippet?.language ? ` · ${snippet.language}` : ''}
            </span>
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
